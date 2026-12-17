import { injectNightLights } from './NightLighting';
import * as THREE from 'three';
import { SEA_FLOOR_Y, WORLD_SIZE, worldSettings } from './WorldSettings';
import type { TerrainSystem } from './TerrainSystem';
import { injectCaustics } from '../scene/WaterEffects';
import { LocalWaterRipples, WATER_DETAIL_GLSL, WATER_RIPPLE_GLSL, emitWaterRipple, rippleUniforms, updateWaterDetails } from '../scene/WaterDetails';
import { useLocalWaterRipples } from '../scene/WaterRippleSim';
import { waterSettings } from './WaterSettings';
import { riverWorld } from './rivers/RiverWorld';
import {
  WATER_LIGHT_GLSL,
  WATER_NORMAL_GLSL,
  OUTER_SEA_SURFACE_GLSL,
  SEA_SURFACE_GLSL,
  setWaterBoatHull,
  WATER_SURFACE_GLSL,
  setWaterTerrain,
  updateWaterSurface,
  waterSurfaceUniforms,
} from './WaterSurface';

/** The sea planes follow the camera and stay well beyond the visible horizon. */
const OCEAN_SIZE = 4000;
const HALF = WORLD_SIZE / 2;
/** Re-upload the bed heights and the shore field at most this often while the terrain is being sculpted (s). */
const HEIGHT_REFRESH = 0.25;

const OUTER_HALF = OCEAN_SIZE / 2;

interface StripBox {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  visible: boolean;
}

function createWaterMaterial(mode: 'island' | 'outer-opaque' | 'outer-boat', uOpacity: { value: number }): THREE.MeshLambertMaterial {
  // Seen from below when diving: the underside of the surface must show too
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => `sea-water-${mode}`;
  mat.onBeforeCompile = (shader) => {
    injectNightLights(shader);
    Object.assign(shader.uniforms, waterSurfaceUniforms, rippleUniforms);
    shader.uniforms.uOpacity = uOpacity;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeaW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    const mapBody = mode === 'island'
      ? `mat2 seaWaveGrad = wsWaveGrad(vSeaW.xz);
if (wsInsideBoat(vSeaW)) discard;
vec4 estuary = texture2D(uEstuary, wsBedUv(vSeaW.xz)) * wsInIsland(vSeaW.xz);
if (estuary.a >= 0.5) discard;
diffuseColor = wsSeaSurface(vSeaW, seaWaveGrad, estuary.rg, uOpacity, wsPondTint(vSeaW.xz));`
      : mode === 'outer-boat'
        ? `mat2 seaWaveGrad = wsWaveGrad(vSeaW.xz);
if (wsInsideBoat(vSeaW)) discard;
diffuseColor = wsOuterSurface(vSeaW, seaWaveGrad, uOpacity);`
        : `mat2 seaWaveGrad = wsWaveGrad(vSeaW.xz);
diffuseColor = wsOuterSurface(vSeaW, seaWaveGrad, uOpacity);`;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSeaW;
uniform float uOpacity;
${WATER_DETAIL_GLSL}
${WATER_RIPPLE_GLSL}
${WATER_SURFACE_GLSL}
${mode === 'island' ? SEA_SURFACE_GLSL : OUTER_SEA_SURFACE_GLSL}`
      )
      .replace('#include <map_fragment>', mapBody)
      .replace('#include <normal_fragment_maps>', WATER_NORMAL_GLSL)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${WATER_LIGHT_GLSL}`);
  };
  return mat;
}

function layoutOuterStrips(
  meshes: THREE.Mesh[],
  boxes: StripBox[],
  holeHalf: number,
  centerX: number,
  centerZ: number
): void {
  const minX = centerX - OUTER_HALF;
  const maxX = centerX + OUTER_HALF;
  const minZ = centerZ - OUTER_HALF;
  const maxZ = centerZ + OUTER_HALF;

  const rects: [number, number, number, number][] = [
    // North & South full-width bands outside [-holeHalf, +holeHalf]
    [minX, maxX, minZ, Math.min(-holeHalf, maxZ)],
    [minX, maxX, Math.max(holeHalf, minZ), maxZ],
    // West & East bands spanning [-holeHalf, +holeHalf] in Z
    [minX, Math.min(-holeHalf, maxX), Math.max(-holeHalf, minZ), Math.min(holeHalf, maxZ)],
    [Math.max(holeHalf, minX), maxX, Math.max(-holeHalf, minZ), Math.min(holeHalf, maxZ)],
  ];

  for (let i = 0; i < 4; i++) {
    const [x0, x1, z0, z1] = rects[i];
    const mesh = meshes[i];
    const box = boxes[i];
    const visible = x1 > x0 && z1 > z0;
    mesh.visible = visible;
    box.x0 = x0;
    box.x1 = x1;
    box.z0 = z0;
    box.z1 = z1;
    box.visible = visible;
    if (visible) {
      mesh.position.set((x0 + x1) * 0.5, 0, (z0 + z1) * 0.5);
      mesh.scale.set(x1 - x0, 1, z1 - z0);
    }
  }
}

/**
 * The sea: opaque island-zone water (`[-HALF, +HALF]^2`, with `discard` only for the boat hull
 * and river estuaries) surrounded by 4 pure-opaque outer ocean strips (zero `discard`, preserving
 * hardware Early-Z across the open sea), plus matching pure-opaque outer sea-bed strips.
 *
 * If the player sails the boat outside the island boundary, only the overlapped outer strip
 * temporarily switches to the boat-cutout material; all other strips stay pure opaque.
 */
export class WaterSystem {
  public readonly mesh: THREE.Mesh;
  private readonly outerMeshes: THREE.Mesh[] = [];
  private readonly outerBoxes: StripBox[] = [];
  private readonly seabed: THREE.Group;
  private readonly seabedStrips: THREE.Mesh[] = [];
  private readonly seabedBoxes: StripBox[] = [];
  private readonly material: THREE.MeshLambertMaterial;
  private readonly outerOpaqueMaterial: THREE.MeshLambertMaterial;
  private readonly outerBoatMaterial: THREE.MeshLambertMaterial;
  private readonly uOpacity = { value: 1 };
  private terrain: TerrainSystem | null = null;
  private boatHull: THREE.Object3D | null = null;
  private terrainRevision = -1;
  private terrainLevel = NaN;
  private heightTimer = 0;
  private oceanCenterX = 0;
  private oceanCenterZ = 0;
  private localRipples?: LocalWaterRipples;
  private rainRingCredit = 0;
  /** The terrain's sand texture, for the open-sea bed (set with the terrain). */
  private readonly bedSand = { value: null as THREE.Texture | null };

  constructor(private readonly scene: THREE.Scene) {
    const islandGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 1, 1);
    islandGeo.rotateX(-Math.PI / 2);
    this.material = createWaterMaterial('island', this.uOpacity);
    this.outerOpaqueMaterial = createWaterMaterial('outer-opaque', this.uOpacity);
    this.outerBoatMaterial = createWaterMaterial('outer-boat', this.uOpacity);

    this.mesh = new THREE.Mesh(islandGeo, this.material);
    this.mesh.name = 'Water';
    scene.add(this.mesh);

    const unitPlane = new THREE.PlaneGeometry(1, 1, 1, 1);
    unitPlane.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(unitPlane, this.outerOpaqueMaterial);
      strip.name = `WaterOuter_${i}`;
      strip.frustumCulled = false;
      this.mesh.add(strip);
      this.outerMeshes.push(strip);
      this.outerBoxes.push({ x0: 0, x1: 0, z0: 0, z1: 0, visible: false });
    }
    layoutOuterStrips(this.outerMeshes, this.outerBoxes, HALF, 0, 0);

    // Past the map edge the bed continues the terrain's own sea floor seamlessly without `discard`:
    // 4 pure-opaque outer strips around the island with a 5 cm overlap under the terrain edge.
    const bedMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    bedMat.customProgramCacheKey = () => 'sea-bed-opaque';
    bedMat.onBeforeCompile = (shader) => {
      injectNightLights(shader);
      injectCaustics(shader);
      shader.uniforms.uBedSand = this.bedSand;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uBedSand;')
        .replace(
          '#include <map_fragment>',
          `diffuseColor.rgb *= texture2D(uBedSand, vCauPos.xz * 0.5).rgb
  * mix(1.0, 0.62, smoothstep(uCausticsSea, uCausticsSea - 1.5, vCauPos.y));`
        );
    };
    this.seabed = new THREE.Group();
    this.seabed.name = 'SeaBed';
    // Slightly above the terrain floor: the 5 cm cutout overlap hides the square map-edge seam
    // without two nearly coplanar surfaces fighting in the depth buffer.
    this.seabed.position.y = SEA_FLOOR_Y + 0.03;
    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(unitPlane, bedMat);
      strip.name = `SeaBed_${i}`;
      strip.frustumCulled = false;
      this.seabed.add(strip);
      this.seabedStrips.push(strip);
      this.seabedBoxes.push({ x0: 0, x1: 0, z0: 0, z1: 0, visible: false });
    }
    layoutOuterStrips(this.seabedStrips, this.seabedBoxes, HALF - 0.05, 0, 0);
    scene.add(this.seabed);
  }

  /** The terrain whose heights give the water its depth colour and shore lines. */
  public setTerrain(terrain: TerrainSystem): void {
    this.terrain = terrain;
    this.terrainRevision = -1;
    this.bedSand.value = terrain.sandLayer;
  }

  public setBoatHull(hull: THREE.Object3D | null): void {
    this.boatHull = hull;
    setWaterBoatHull(hull);
  }

  /** The opaque sea can occlude land across it, as long as it also clears the camera's near plane. */
  public terrainOcclusionLevel(camera: THREE.PerspectiveCamera): number | null {
    if (!this.mesh.visible || this.material.transparent || waterSettings.transparent) return null;
    const seaLevel = this.mesh.position.y;
    const { x, y, z } = camera.position;
    // Only use the plane when it covers the camera's view, even after a teleport or camera cut.
    const offset = Math.max(Math.abs(x - this.oceanCenterX), Math.abs(z - this.oceanCenterZ));
    if (offset + camera.far >= OUTER_HALF) return null;
    const p = camera.projectionMatrix.elements;
    const nearReach = camera.near * Math.hypot(1, (1 + Math.abs(p[8])) / p[0], (1 + Math.abs(p[9])) / p[5]);
    if (Math.abs(y - seaLevel) <= nearReach + 0.01) return null;
    const inlandLevel = riverWorld.riverSurfaceAt(x, z);
    if (inlandLevel > seaLevel && y < inlandLevel) return null;
    return seaLevel;
  }

  public update(dt: number, camera?: THREE.Vector3, rain = 0, rippleFocus = camera): void {
    const ws = waterSettings;
    setWaterBoatHull(this.boatHull);
    updateWaterSurface(dt);
    this.uOpacity.value = ws.opacity;
    if (this.material.transparent !== ws.transparent) {
      // The opaque/blended variants are different programs, so all sea materials must be rebuilt
      for (const m of [this.material, this.outerOpaqueMaterial, this.outerBoatMaterial]) {
        m.transparent = ws.transparent;
        m.needsUpdate = true;
      }
    }
    if (useLocalWaterRipples()) {
      this.localRipples ??= new LocalWaterRipples(this.scene, waterSurfaceUniforms.uWsFoamCol);
      if (rippleFocus && rain > 0.02 && ws.rippleSimRain) this.emitRainRings(dt, rain, rippleFocus);
      else this.rainRingCredit = 0;
    } else {
      this.rainRingCredit = 0;
    }
    updateWaterDetails(dt, this.localRipples);
    this.mesh.position.y = worldSettings.waterLevel;
    const bedY = this.terrain?.seaFloorY ?? SEA_FLOOR_Y;
    this.seabed.position.y = bedY + 0.03;
    waterSurfaceUniforms.uWsSeaFloorY.value = bedY;
    if (camera) {
      this.oceanCenterX = camera.x;
      this.oceanCenterZ = camera.z;
      layoutOuterStrips(this.outerMeshes, this.outerBoxes, HALF, camera.x, camera.z);
      layoutOuterStrips(this.seabedStrips, this.seabedBoxes, HALF - 0.05, camera.x, camera.z);
    }
    const boatBounds = waterSurfaceUniforms.uWsBoatBounds.value;
    const boatRadius = boatBounds.z;
    for (let i = 0; i < 4; i++) {
      const box = this.outerBoxes[i];
      const overlapsBoat =
        box.visible &&
        boatRadius > 0 &&
        boatBounds.x + boatRadius > box.x0 &&
        boatBounds.x - boatRadius < box.x1 &&
        boatBounds.y + boatRadius > box.z0 &&
        boatBounds.y - boatRadius < box.z1;
      const targetMat = overlapsBoat ? this.outerBoatMaterial : this.outerOpaqueMaterial;
      if (this.outerMeshes[i].material !== targetMat) {
        this.outerMeshes[i].material = targetMat;
      }
    }
    this.heightTimer -= dt;
    const level = worldSettings.waterLevel;
    if (this.terrain && (this.terrain.revision !== this.terrainRevision || level !== this.terrainLevel) && this.heightTimer <= 0) {
      this.heightTimer = HEIGHT_REFRESH;
      const changes = this.terrain.takeWaterHeightChanges();
      const local = this.terrainRevision >= 0 && this.terrainLevel === level;
      this.terrainRevision = this.terrain.revision;
      this.terrainLevel = level;
      setWaterTerrain(this.terrain.heights, level, local ? changes ?? undefined : undefined);
    }
  }

  private emitRainRings(dt: number, rain: number, focus: THREE.Vector3): void {
    const terrain = this.terrain;
    if (!terrain) return;
    this.rainRingCredit += dt * rain * Math.min(36, 14 * waterSettings.rippleSimRainAmount);
    const drops = Math.floor(this.rainRingCredit);
    this.rainRingCredit -= drops;
    const range = Math.min(8, waterSettings.rippleSimArea * 0.5);
    for (let i = 0; i < drops; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const distance = Math.sqrt(Math.random()) * range;
      const x = focus.x + Math.cos(angle) * distance;
      const z = focus.z + Math.sin(angle) * distance;
      if (riverWorld.waterLevelAt(x, z) - terrain.getHeight(x, z) < 0.02) continue;
      emitWaterRipple(x, z, 0.25 * waterSettings.rippleSimRainStrength, 0.2 + Math.random() * 0.2, 0.3);
    }
  }

  public dispose(): void {
    this.localRipples?.dispose();
  }
}

import * as THREE from 'three';
import { injectNightLights } from './NightLighting';
import { withVertexLightingQuality } from './VertexLightingQuality';
import { WORLD_HALF, WORLD_SIZE, isMobileDevice, worldSettings } from './WorldSettings';
import { riverWorld } from './rivers/RiverWorld';
import { PUDDLE_SHORE_CLEARANCE, TERRAIN_CHUNK, TERRAIN_CHUNKS, type TerrainSystem } from './TerrainSystem';
import { PAVING_FLAG } from '../terrain/PavingRules';
import { GRASSY_TILES, TerrainTileType } from '../terrain/types/TerrainTypes';

// Blade tints of the other grassy tiles (sRGB in, linear out: what the grass shader works in)
const DRY_GRASS_COL = new THREE.Color('#9c8646');
const DRY_GRASS_TIP = new THREE.Color('#d8c780');
const BIRCH_GRASS_COL = new THREE.Color('#6aa636');
const glsl = (c: THREE.Color) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
import { vegetationRevision, vegetationSettings as veg } from './VegetationSettings';
import { GrassTrail, TRAIL_HALF, TRAIL_SIZE } from './GrassTrail';
import { NOISE_TEX_GLSL, noiseTexUniform } from './NoiseTexture';
import { userSettings } from '../config/userSettings';

const N = WORLD_SIZE;
const V = N + 1;
const S = TERRAIN_CHUNK + 1;
/** Redo changed parts of the height / density textures at most this often while editing (s). */
const REFRESH = 0.1;
/** Up to this many changed rows go up as row ranges; more and the whole texture is re-sent. */
const MAX_RANGE_ROWS = 96;

/** An inclusive rect of 1 m vertices, empty while x0 > x1. */
interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const emptyRect = (): Rect => ({ x0: V, z0: V, x1: -1, z1: -1 });
const isEmpty = (r: Rect) => r.x0 > r.x1 || r.z0 > r.z1;
function grow(r: Rect, x0: number, z0: number, x1: number, z1: number): void {
  r.x0 = Math.max(0, Math.min(r.x0, Math.floor(x0)));
  r.z0 = Math.max(0, Math.min(r.z0, Math.floor(z0)));
  r.x1 = Math.min(V - 1, Math.max(r.x1, Math.ceil(x1)));
  r.z1 = Math.min(V - 1, Math.max(r.z1, Math.ceil(z1)));
}

/** Patch size, blade count, height, width, wind and shading come live from VegetationSettings. */

/**
 * 3D grass: one draw call of single-triangle blades on every grass tile near the camera.
 *
 * - The blades never move on the CPU: their roots lie on a fixed square patch, and the vertex
 *   shader wraps each root (`mod`) into the square around the camera, so a blade keeps its world
 *   spot while the patch "rolls" along with the view. Only a few uniforms are written per frame.
 * - Each blade sits on the ground (a half-float copy of the terrain heights), takes the terrain's
 *   own grass colour at its root and the ground's normal (straight up) for lighting, so the field
 *   blends into the terrain with no seam; the base is darker, the tip lighter.
 * - Where it grows: a byte density per 1 m vertex, built on the CPU from the tiles (grass only),
 *   the slope (rock on steep ground), and blockers (building pieces incl. floors and paths, wells,
 *   hay, boulders — baked by StaticShadows). The shader adds the beach / river-bank rule the
 *   terrain uses, so no blade stands on sand or under water.
 * - The baked static shadows (trees, buildings) darken the blades as they darken the ground.
 * - Trampling (GrassTrail.ts): the player, pets and the moped push the blades aside; they come
 *   back up slowly, so a fading trail follows them through the field.
 * - Wind: two noise octaves bend the tips (stronger in storms).
 * - Blades turn to face the camera, and shrink to nothing near the patch edge (no hard border).
 */
export class GrassField {
  public readonly mesh: THREE.Mesh;
  public enabled = true;

  private readonly heightData = new Uint16Array(V * V);
  private readonly heightTex: THREE.DataTexture;
  /**
   * R = density, G = baked shade, B = dry (yellow) grass share, A = birch-grove (light) grass
   * share, per 1 m vertex.
   */
  private readonly data = new Uint8Array(V * V * 4);
  /** Share of white-flowered meadow (FLOWER_GRASS) around each 1 m vertex: some blades there flower. */
  private readonly flowerData = new Uint8Array(V * V);
  private readonly flowerTex: THREE.DataTexture;
  /** Blocked by buildings / props (0..255), per 1 m vertex: only the density reads it. */
  private readonly blocked = new Uint8Array(V * V);
  private readonly dataTex: THREE.DataTexture;
  // A hidden field may receive more edits before the renderer consumes its full upload.
  private dataFullPending = true;

  private readonly uniforms = {
    uNoiseTex: noiseTexUniform,
    uGrClipPlanes: { value: new THREE.Matrix4() },
    uGrCenter: { value: new THREE.Vector2() },
    uGrTime: { value: 0 },
    uGrWind: { value: 0.3 },
    uGrSea: { value: worldSettings.waterLevel },
    uGrHeight: { value: null as THREE.Texture | null },
    uGrData: { value: null as THREE.Texture | null },
    uGrFlower: { value: null as THREE.Texture | null },
    uGrRiver: { value: riverWorld.texture as THREE.Texture },
    uGrColor: { value: null as THREE.Texture | null },
    uGrSize: { value: veg.grassPatch },
    uGrHeightK: { value: veg.grassHeight },
    uGrWidth: { value: veg.grassWidth },
    uGrWindK: { value: veg.grassWind },
    uGrShadeA: { value: veg.grassBaseShade },
    uGrShadeB: { value: veg.grassTipShade },
    uGrBendLight: { value: veg.grassBendLight },
    uGrTrail: { value: null as THREE.Texture | null },
    uGrTrailC: { value: new THREE.Vector2() },
    uGrTrailK: { value: veg.grassTrail },
    uGrSnow: { value: 0 },
    uGrGroundMask: { value: null as THREE.Texture | null },
    uGrTiles: { value: null as THREE.Texture | null },
    uGrPuddleFill: { value: 0 },
  };
  /** 0..1 fallen snow (WeatherSystem.snowCover): blades sink into it, frost over and barely sway. */
  public snowCover = 0;
  /** Seconds for footprints in the snow to fill back in (short while it snows, long otherwise). */
  public printFill = 600;
  private readonly trail = new GrassTrail();
  /** Blades rebuilt this long after the patch / density sliders stop moving (s). */
  private grassRevision = vegetationRevision.grass;
  private rebuildIn = -1;

  /** Vertices whose height / density must be redone (only the changed area, never the island). */
  private readonly heightRect = emptyRect();
  private readonly densityRect = emptyRect();
  /** Rows of the data texture to re-send (shade and density), or everything. */
  private readonly uploadRect = emptyRect();
  private readonly grassFrustum = new THREE.Frustum();
  private readonly grassProjection = new THREE.Matrix4();
  private terrainRevision = -1;
  private tileRevision = -1;
  private timer = 0;

  constructor(scene: THREE.Scene, private readonly terrain: TerrainSystem) {
    this.heightTex = new THREE.DataTexture(this.heightData, V, V, THREE.RedFormat, THREE.HalfFloatType);
    this.dataTex = new THREE.DataTexture(this.data, V, V, THREE.RGBAFormat);
    this.flowerTex = new THREE.DataTexture(this.flowerData, V, V, THREE.RedFormat);
    this.dataTex.onUpdate = () => { this.dataFullPending = false; };
    this.flowerTex.unpackAlignment = 1; // 1 byte per texel, rows of odd width
    for (const t of [this.heightTex, this.dataTex, this.flowerTex]) {
      t.magFilter = t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      t.colorSpace = THREE.NoColorSpace;
    }
    this.uniforms.uGrHeight.value = this.heightTex;
    this.uniforms.uGrData.value = this.dataTex;
    this.uniforms.uGrFlower.value = this.flowerTex;
    this.uniforms.uGrColor.value = terrain.grassLayer;
    this.uniforms.uGrGroundMask.value = terrain.groundMaskTexture;
    this.uniforms.uGrTiles.value = terrain.tileTexture;
    this.uniforms.uGrTrail.value = this.trail.texture;
    terrain.setSnowTrail(this.trail.texture, this.trail.center);

    // The terrain reports exactly what changed; the first update builds everything once
    terrain.onHeightsDirty = (x0, z0, x1, z1) => {
      grow(this.heightRect, x0, z0, x1, z1);
      grow(this.densityRect, x0 - 1, z0 - 1, x1 + 1, z1 + 1); // slopes read the neighbours
    };
    terrain.onTilesDirty = (x0, z0, x1, z1) => grow(this.densityRect, x0, z0, x1 + 1, z1 + 1); // cells -> vertices
    this.terrainRevision = terrain.revision;
    this.tileRevision = terrain.tileRevision;
    grow(this.heightRect, 0, 0, V - 1, V - 1);
    grow(this.densityRect, 0, 0, V - 1, V - 1);

    const geo = this.buildGeometry();
    this.mesh = new THREE.Mesh(geo, this.buildMaterial());
    this.mesh.name = 'Grass';
    this.mesh.renderOrder = 0;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.onBeforeRender = (_renderer, _scene, camera) => this.updateClipPlanes(camera);

    this.syncVisibility();
    scene.add(this.mesh);
  }

  // ---------------------------------------------------------------- per frame

  public syncVisibility(): void {
    this.mesh.visible = this.enabled && veg.grassEnabled && this.snowCover < 0.85 &&
      userSettings.graphicsQuality !== 'performance';
  }

  /** Call once per frame before update(), then addPusher() for each body walking through the grass. */
  public clearPushers(): void {
    this.trail.clearPushers();
  }

  /** A body at (x, y, z) (y = its lowest point) parting the blades within `radius` m, if it stands on the ground. */
  public addPusher(x: number, y: number, z: number, radius: number): void {
    if (userSettings.graphicsQuality === 'performance' && this.snowCover <= 0) return;
    if (veg.grassTrail <= 0 || !this.terrain.isInside(x, z)) return;
    const g = this.terrain.getHeight(x, z);
    if (y - g > 0.45 || y - g < -0.6) return; // jumping, or swimming above a sunken meadow
    this.trail.addPusher(x, z, radius);
  }

  /** `wind` 0..1 (calm .. storm); `focus`: where the trampling is tracked (the player). */
  public update(dt: number, camera: THREE.Camera, wind: number, focus?: THREE.Vector3): void {
    this.syncVisibility();
    if (!this.enabled || !veg.grassEnabled) return;
    const u = this.uniforms;
    const performanceMode = userSettings.graphicsQuality === 'performance';
    // The trail also carves footprints into the snow (terrain), so it runs even with the blades buried
    if (focus && (!performanceMode || this.snowCover > 0)) {
      this.trail.update(dt, focus, veg.grassTrailRecover, this.printFill);
      u.uGrTrailC.value.copy(this.trail.center);
    }
    if (performanceMode) return;
    u.uGrTrailK.value = veg.grassTrail;
    if (vegetationRevision.grass !== this.grassRevision) {
      this.grassRevision = vegetationRevision.grass;
      this.rebuildIn = 0.3;
    }
    if (this.rebuildIn >= 0 && (this.rebuildIn -= dt) < 0) {
      const old = this.mesh.geometry;
      const next = this.buildGeometry();
      this.mesh.geometry = next;
      old.dispose();
      u.uGrSize.value = veg.grassPatch;
    }
    const PATCH = u.uGrSize.value;
    u.uGrHeightK.value = veg.grassHeight;
    u.uGrWidth.value = veg.grassWidth;
    u.uGrWindK.value = veg.grassWind;
    u.uGrShadeA.value = veg.grassBaseShade;
    u.uGrShadeB.value = veg.grassTipShade;
    u.uGrBendLight.value = veg.grassBendLight;
    u.uGrTime.value += dt;
    u.uGrSea.value = worldSettings.waterLevel;
    u.uGrSnow.value = this.snowCover;
    u.uGrPuddleFill.value = this.terrain.puddleFill;
    const windTarget = (0.25 + wind * 0.75) * (1 - this.snowCover * 0.7);
    u.uGrWind.value += (windTarget - u.uGrWind.value) * (1 - Math.exp(-dt * 0.5));
    // The patch sits a little ahead of the camera, where the view actually looks
    const e = camera.matrixWorld.elements;
    const fx = -e[8], fz = -e[10];
    const fl = Math.hypot(fx, fz) || 1;
    u.uGrCenter.value.set(camera.position.x + (fx / fl) * PATCH * 0.28, camera.position.z + (fz / fl) * PATCH * 0.28);

    // Safety net: a change that bypassed the callbacks redoes everything once
    const t = this.terrain;
    if (t.revision !== this.terrainRevision || t.tileRevision !== this.tileRevision) {
      if (isEmpty(this.heightRect) && isEmpty(this.densityRect)) {
        grow(this.heightRect, 0, 0, V - 1, V - 1);
        grow(this.densityRect, 0, 0, V - 1, V - 1);
      }
      this.terrainRevision = t.revision;
      this.tileRevision = t.tileRevision;
    }
    this.timer -= dt;
    if (this.timer <= 0 && (!isEmpty(this.heightRect) || !isEmpty(this.densityRect))) {
      this.timer = REFRESH;
      if (!isEmpty(this.heightRect)) this.uploadHeights(this.heightRect);
      if (!isEmpty(this.densityRect)) this.rebuildDensity(this.densityRect);
    }
    this.flushData();
  }

  // ---------------------------------------------------------------- baked inputs (StaticShadows)

  /** A chunk's baked shade and blockers ((CHUNK+1)^2 bytes each, row-major from its -X/-Z corner). */
  public setChunk(chunkIndex: number, shade: Uint8Array, block: Uint8Array): void {
    const cx = chunkIndex % TERRAIN_CHUNKS, cz = (chunkIndex - cx) / TERRAIN_CHUNKS;
    const gx = cx * TERRAIN_CHUNK, gz = cz * TERRAIN_CHUNK;
    const d = this.data;
    let changedBlock = false;
    for (let z = 0; z < S; z++) {
      const row = (gz + z) * V + gx;
      for (let x = 0; x < S; x++) {
        d[(row + x) * 4 + 1] = shade[z * S + x];
        if (this.blocked[row + x] !== block[z * S + x]) {
          this.blocked[row + x] = block[z * S + x];
          changedBlock = true;
        }
      }
    }
    if (changedBlock) grow(this.densityRect, gx, gz, gx + S - 1, gz + S - 1);
    grow(this.uploadRect, gx, gz, gx + S - 1, gz + S - 1);
  }

  /** Converts the changed heights to half floats (the R16F texture itself is small enough to re-send). */
  private uploadHeights(r: Rect): void {
    const h = this.terrain.heights;
    const out = this.heightData;
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let z = r.z0; z <= r.z1; z++) {
      for (let i = z * V + r.x0, e = z * V + r.x1; i <= e; i++) out[i] = toHalf(h[i]);
    }
    this.heightTex.needsUpdate = true;
    Object.assign(r, emptyRect());
  }

  /** Grass density of the vertices in `r`: grass tiles around them, not too steep, not blocked. */
  private rebuildDensity(r: Rect): void {
    const h = this.terrain.heights;
    const tiles = this.terrain.tiles;
    const d = this.data;
    const dryT = TerrainTileType.DRY_GRASS;
    const birchT = TerrainTileType.BIRCH_GRASS;
    const flowerT = TerrainTileType.FLOWER_GRASS;
    for (let z = r.z0; z <= r.z1; z++) {
      for (let x = r.x0; x <= r.x1; x++) {
        // Share of the (up to) four cells around this vertex that grow grass, and which kind
        let g = 0, n = 0, dry = 0, birch = 0, flower = 0;
        for (let dz = -1; dz <= 0; dz++) {
          const cz = z + dz;
          if (cz < 0 || cz >= N) continue;
          for (let dx = -1; dx <= 0; dx++) {
            const cx = x + dx;
            if (cx < 0 || cx >= N) continue;
            n++;
            const t = tiles[cz * N + cx];
            if (GRASSY_TILES.has(t)) {
              g++;
              if (t === dryT) dry++;
              else if (t === birchT) birch++;
              else if (t === flowerT) flower++;
            }
          }
        }
        let v = n ? g / n : 0;
        if (v > 0) {
          // Steep ground turns to rock in the terrain shader: no grass there either
          const hx = h[z * V + Math.min(x + 1, N)] - h[z * V + Math.max(x - 1, 0)];
          const hz = h[Math.min(z + 1, N) * V + x] - h[Math.max(z - 1, 0) * V + x];
          const up = 2 / Math.sqrt(hx * hx + hz * hz + 4);
          const k = THREE.MathUtils.clamp((up - 0.62) / 0.18, 0, 1);
          v *= k * k * (3 - 2 * k);
        }
        const o = (z * V + x) * 4;
        d[o] = (v * (255 - this.blocked[z * V + x]) + 0.5) | 0;
        d[o + 2] = g ? ((dry / g) * 255 + 0.5) | 0 : 0;
        d[o + 3] = g ? ((birch / g) * 255 + 0.5) | 0 : 0;
        this.flowerData[z * V + x] = g ? ((flower / g) * 255 + 0.5) | 0 : 0;
      }
    }
    grow(this.uploadRect, r.x0, r.z0, r.x1, r.z1);
    Object.assign(r, emptyRect());
  }

  /** Sends the changed rows of the density / shade texture (all of it after a big change). */
  private flushData(): void {
    const r = this.uploadRect;
    if (isEmpty(r)) return;
    const tex = this.dataTex;
    const fl = this.flowerTex;
    if (!this.dataFullPending && r.z1 - r.z0 + 1 <= MAX_RANGE_ROWS) {
      const count = r.x1 - r.x0 + 1;
      for (let z = r.z0; z <= r.z1; z++) {
        tex.addUpdateRange((z * V + r.x0) * 4, count * 4);
        // Three's WebGL uploader uses four range units per texel even for R8.
        fl.addUpdateRange((z * V + r.x0) * 4, count * 4);
      }
    } else {
      this.dataFullPending = true;
      tex.clearUpdateRanges();
      fl.clearUpdateRanges();
    }
    tex.needsUpdate = true;
    fl.needsUpdate = true;
    Object.assign(r, emptyRect());
  }

  // ---------------------------------------------------------------- mesh

  private updateClipPlanes(camera: THREE.Camera): void {
    this.grassProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(this.mesh.matrixWorld);
    this.grassFrustum.setFromProjectionMatrix(this.grassProjection, camera.coordinateSystem, camera.reversedDepth);

    // Expand the side planes by the maximum blade size, including flowers and full wind bend.
    const maxHeight = this.uniforms.uGrHeightK.value * 1.45 * 1.3;
    const maxWidth = this.uniforms.uGrWidth.value * 1.3 * 1.25 * 1.65;
    const reach = Math.max(maxHeight * 1.4, maxWidth);
    const clip = this.uniforms.uGrClipPlanes.value.elements;
    for (let i = 0; i < 4; i++) {
      const { normal: { x, y, z }, constant } = this.grassFrustum.planes[i];
      clip[i * 4] = x;
      clip[i * 4 + 1] = y;
      clip[i * 4 + 2] = z;
      clip[i * 4 + 3] = constant + reach * Math.hypot(x, z) + Math.max(y * maxHeight, -y * 0.03) + 0.02;
    }
  }

  private buildGeometry(): THREE.InstancedBufferGeometry {
    const BLADES = Math.max(10, Math.round(veg.grassBlades));
    const count = BLADES * BLADES;
    const cell = veg.grassPatch / BLADES;
    const halfPatch = veg.grassPatch * 0.5;
    const blades: { x: number; z: number; r0: number; r1: number; r2: number; distSq: number }[] = [];
    for (let iz = 0; iz < BLADES; iz++) {
      for (let ix = 0; ix < BLADES; ix++) {
        const x = (ix + Math.random()) * cell;
        const z = (iz + Math.random()) * cell;
        const dx = x - halfPatch;
        const dz = z - halfPatch;
        blades.push({
          x,
          z,
          r0: Math.random(),
          r1: Math.random(),
          r2: Math.random(),
          distSq: dx * dx + dz * dz,
        });
      }
    }
    // Order blades roughly center-out to improve Early-Z and cache locality
    blades.sort((a, b) => a.distSq - b.distSq);

    const roots = new Float32Array(count * 2);
    const rnd = new Float32Array(count * 3);
    for (let b = 0; b < count; b++) {
      const { x, z, r0, r1, r2 } = blades[b];
      roots[b * 2] = x;
      roots[b * 2 + 1] = z;
      rnd[b * 3] = r0;
      rnd[b * 3 + 1] = r1;
      rnd[b * 3 + 2] = r2;
    }
    const geo = new THREE.InstancedBufferGeometry();
    // The shader uses gl_VertexID to place the three corners of each blade near its root.
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geo.setAttribute('aGrRoot', new THREE.InstancedBufferAttribute(roots, 2));
    geo.setAttribute('aGrRnd', new THREE.InstancedBufferAttribute(rnd, 3));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    return geo;
  }

  private buildMaterial(): THREE.Material {
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const lite = isMobileDevice();
    if (lite) mat.defines = { TERRAIN_LITE: '' };
    mat.customProgramCacheKey = () => (lite ? 'grass-field-lite' : 'grass-field');
    const half = (WORLD_HALF + 0.5).toFixed(1);
    const size = V.toFixed(1);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
#if defined(QUALITY_VERTEX_LIGHTING) && !defined(TERRAIN_LITE)
  #define TERRAIN_LITE
#endif
attribute vec2 aGrRoot;
attribute vec3 aGrRnd;
uniform mat4 uGrClipPlanes;
uniform vec2 uGrCenter;
uniform float uGrTime;
uniform float uGrWind;
uniform float uGrSea;
uniform sampler2D uGrHeight;
uniform sampler2D uGrData;
uniform sampler2D uGrFlower;
uniform sampler2D uGrGroundMask;
uniform sampler2D uGrTiles;
uniform float uGrPuddleFill;
uniform sampler2D uGrRiver;
uniform sampler2D uGrColor;
uniform float uGrSize;
uniform float uGrHeightK;
uniform float uGrWidth;
uniform float uGrWindK;
uniform sampler2D uGrTrail;
uniform vec2 uGrTrailC;
uniform float uGrTrailK;
uniform float uGrSnow;
varying vec3 vGrCol;
varying float vGrTip;
varying float vGrShade;
varying float vGrBend;
varying float vGrFlower;
${NOISE_TEX_GLSL}
// Clumps and gusts: the shared noise texture's blue channel (one fetch instead of four hashes)
float grNoise(vec2 p) { return texNoise4(p).b; }`
        )
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace(
          '#include <begin_vertex>',
          `// Wrap the blade's fixed root into the square around the patch centre
float GR_SIZE = uGrSize;
vec2 grLocal = mod(aGrRoot - uGrCenter + GR_SIZE * 0.5, GR_SIZE) - GR_SIZE * 0.5;
vec2 grRoot = uGrCenter + grLocal;
float grR = length(grLocal);
// Thin out distant blades in the outer ring (up to ~72% culled) before any texture fetch
float grEdge = 1.0 - smoothstep(GR_SIZE * 0.22, GR_SIZE * 0.49, grR);
float grThin = smoothstep(GR_SIZE * 0.20, GR_SIZE * 0.45, grR);
float grKeepProb = mix(1.0, 0.28, grThin);
float grKeepRoll = fract(aGrRnd.y * 53.7 + aGrRnd.z * 19.3);
float grKeepScale = clamp((grKeepProb - grKeepRoll) / 0.12, 0.0, 1.0);
if (grEdge <= 0.0 || grKeepScale <= 0.0) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
vec2 grUv = (grRoot + ${half}) / ${size};
vec4 grD = texture2D(uGrData, grUv);
// All three vertices share the root. A zero-height blade cannot contribute any pixels.
if (grD.r <= 0.02) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
float grY = texture2D(uGrHeight, grUv).r;
// All vertices of an off-screen blade can skip the tile and wind lookups.
if (any(lessThan(vec4(grRoot.x, grY, grRoot.y, 1.0) * uGrClipPlanes, vec4(0.0)))) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
// Match TerrainSystem's exact cell rules so grass never pokes out of sidewalks/paving curbs or asphalt edges
vec2 grTp = grRoot + ${WORLD_HALF.toFixed(1)} - 0.5;
vec2 grTf = fract(grTp);
ivec2 grT0 = ivec2(floor(grTp));
ivec2 grTMax = ivec2(${N - 1});
int grCa = int(texelFetch(uGrTiles, clamp(grT0, ivec2(0), grTMax), 0).r * 255.0 + 0.5);
int grCb = int(texelFetch(uGrTiles, clamp(grT0 + ivec2(1, 0), ivec2(0), grTMax), 0).r * 255.0 + 0.5);
int grCc = int(texelFetch(uGrTiles, clamp(grT0 + ivec2(0, 1), ivec2(0), grTMax), 0).r * 255.0 + 0.5);
int grCd = int(texelFetch(uGrTiles, clamp(grT0 + ivec2(1, 1), ivec2(0), grTMax), 0).r * 255.0 + 0.5);
float grCurbMargin = max(0.08, uGrWidth * 1.8);
float grCurbMarginSq = grCurbMargin * grCurbMargin;
vec2 grD0 = max(grTf - 0.5, 0.0);
vec2 grD1 = max(0.5 - grTf, 0.0);
bool grPaveClear =
  ((grCa & ${PAVING_FLAG}) != 0 && dot(grD0, grD0) < grCurbMarginSq) ||
  ((grCb & ${PAVING_FLAG}) != 0 && dot(vec2(grD1.x, grD0.y), vec2(grD1.x, grD0.y)) < grCurbMarginSq) ||
  ((grCc & ${PAVING_FLAG}) != 0 && dot(vec2(grD0.x, grD1.y), vec2(grD0.x, grD1.y)) < grCurbMarginSq) ||
  ((grCd & ${PAVING_FLAG}) != 0 && dot(grD1, grD1) < grCurbMarginSq);
if (grPaveClear) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
int grCellCode = grTf.y < 0.5 ? (grTf.x < 0.5 ? grCa : grCb) : (grTf.x < 0.5 ? grCc : grCd);
int grCellId = grCellCode & ${PAVING_FLAG - 1};
int grIdA = (grCa & ${PAVING_FLAG}) != 0 ? grCellId : (grCa & ${PAVING_FLAG - 1});
int grIdB = (grCb & ${PAVING_FLAG}) != 0 ? grCellId : (grCb & ${PAVING_FLAG - 1});
int grIdC = (grCc & ${PAVING_FLAG}) != 0 ? grCellId : (grCc & ${PAVING_FLAG - 1});
int grIdD = (grCd & ${PAVING_FLAG}) != 0 ? grCellId : (grCd & ${PAVING_FLAG - 1});
float grAsphW =
  (grIdA == ${TerrainTileType.ASPHALT_ROAD} ? (1.0 - grTf.x) * (1.0 - grTf.y) : 0.0) +
  (grIdB == ${TerrainTileType.ASPHALT_ROAD} ? grTf.x * (1.0 - grTf.y) : 0.0) +
  (grIdC == ${TerrainTileType.ASPHALT_ROAD} ? (1.0 - grTf.x) * grTf.y : 0.0) +
  (grIdD == ${TerrainTileType.ASPHALT_ROAD} ? grTf.x * grTf.y : 0.0);
float grAsph = 0.0;
if (grAsphW > 0.01) {
#ifdef TERRAIN_LITE
  float grBorderN = (sin(grRoot.x * 0.37 + sin(grRoot.y * 0.23) * 2.0) * sin(grRoot.y * 0.41 + grRoot.x * 0.11)) * 0.3;
#else
  float grBorderN = textureLod(uGrColor, grRoot * 0.061, 0.0).a - 0.5;
#endif
  bool grOnPaintedGrass = grCellId == ${TerrainTileType.DRY_GRASS} || grCellId == ${TerrainTileType.BIRCH_GRASS} || grCellId == ${TerrainTileType.FLOWER_GRASS};
  grAsph = grOnPaintedGrass
    ? smoothstep(0.32, 0.46, grAsphW - grBorderN * 0.45)
    : smoothstep(0.20, 0.31, grAsphW + grBorderN * 0.45);
  if (grAsph >= 0.999) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
}
vGrShade = grD.g;
// Same sand rule as the terrain: none on the beach, the river gravel or under water
vec2 grRiver = texture2D(uGrRiver, grUv).rg;
float grWaterY = grRiver.g > 0.5 ? max(uGrSea, grRiver.r) : uGrSea;
float grBeach = (grRiver.g > 0.5 && grWaterY > uGrSea + 0.3)
  ? smoothstep(grWaterY + 0.32, grWaterY + 0.08, grY) * smoothstep(0.8, 0.97, grRiver.g)
  : smoothstep(grWaterY + 0.55, grWaterY + 0.15, grY);
float grDens = grD.r * (1.0 - grBeach);
float grPool = uGrPuddleFill > 0.02 && grY > grWaterY + ${PUDDLE_SHORE_CLEARANCE}
  ? texture2D(uGrGroundMask, grUv).g * smoothstep(0.02, 0.2, uGrPuddleFill)
  : 0.0;
// Height: per blade, clumps of taller and shorter grass, thinning out at density borders
float grClump = grNoise(grRoot * 0.21) * 0.7 + grNoise(grRoot * 0.73 + 5.3) * 0.3;
float grH = uGrHeightK * mix(0.5, 1.0, aGrRnd.x) * (0.45 + grClump * 1.0)
  * smoothstep(0.02, 0.95, grDens) * grEdge * grKeepScale * (1.0 - grPool) * (1.0 - grAsph);
// Snow: blades sink into it (the short ones vanish), the clumps first poke out where it is thin
float grSnowK = uGrSnow * smoothstep(-0.2, 0.25, uGrSnow * 1.6 - 0.55 + (grClump - 0.5) * 1.2);
grH *= clamp(1.0 - grSnowK * 1.25, 0.0, 1.0);
// White flowers: on the flowered meadow about one blade in thirty stands a little taller and
// carries a flower at its tip (none under snow); same value on all three vertices of a blade
float grFlowerRoll = fract(aGrRnd.x * 91.7 + aGrRnd.z * 37.3);
vGrFlower = 0.0;
if (grFlowerRoll < 0.035 && grSnowK < 0.25) {
  vGrFlower = grFlowerRoll < 0.035 * texture2D(uGrFlower, grUv).r ? 1.0 : 0.0;
}
grH *= 1.0 + vGrFlower * 0.3;
if (grH <= 0.03) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
int grVi = gl_VertexID;
vGrTip = grVi == 2 ? 1.0 : 0.0;
vGrBend = 0.0;
vec3 transformed = vec3(grRoot.x, grY - 0.03, grRoot.y);
{
  // Turn to face the camera, with a little random yaw
  vec2 grDir = normalize(grRoot - cameraPosition.xz + 1e-4);
  float grA = (aGrRnd.y - 0.5) * 0.9;
  vec2 grSide = vec2(-grDir.y, grDir.x);
  grSide = vec2(grSide.x * cos(grA) - grSide.y * sin(grA), grSide.x * sin(grA) + grSide.y * cos(grA));
  // Widen surviving distant blades slightly so thinning keeps visual density
  float grW = uGrWidth * mix(0.7, 1.3, aGrRnd.z) * min(1.0, grH * 4.0) * (1.0 + vGrFlower * 0.5) * mix(1.0, 1.65, grThin);
  if (grVi == 0) transformed.xz -= grSide * grW;
  else if (grVi == 1) transformed.xz += grSide * grW;
  else {
    // Tip: a resting lean and the wind (two noise octaves drifting along it)
    vec2 grWindDir = vec2(0.8, 0.6);
    float grGust = grNoise(grRoot * 0.09 - grWindDir * uGrTime * 0.9) * 0.75 + grNoise(grRoot * 0.37 - grWindDir * uGrTime * 2.1) * 0.25;
    vec2 grBend = grWindDir * (grGust - 0.25) * uGrWind * uGrWindK * 1.3;
    grBend += grDir * (aGrRnd.y - 0.5) * 0.5 + grSide * (aGrRnd.z - 0.5) * 0.4;
    grBend += grWindDir * sin(uGrTime * (2.5 + aGrRnd.x * 2.0) + aGrRnd.y * 6.28) * 0.06 * uGrWind * uGrWindK;
    // Trampled: pushed away from the feet, lower the closer they were (fades back up on the CPU)
    vec2 grTrailD = abs(grRoot - uGrTrailC);
    float grTramp = 0.0;
    if (uGrTrailK > 0.0 && max(grTrailD.x, grTrailD.y) < ${TRAIL_HALF.toFixed(2)}) {
      vec2 grPush = texture2D(uGrTrail, grRoot / ${TRAIL_SIZE.toFixed(1)}).rg * (255.0 / 127.0) - (128.0 / 127.0);
      grBend += grPush * uGrTrailK * 1.6;
      grTramp = min(length(grPush) * uGrTrailK, 1.0);
    }
    float grB = length(grBend);
    if (grB > 1.4) grBend *= 1.4 / grB;
    // Keep the blade's length: the more it bends, the lower the tip
    transformed.xz += grBend * grH;
    float grDrop = min(dot(grBend, grBend), 1.0);
    transformed.y += grH * (1.0 - 0.35 * grDrop - 0.45 * grTramp);
    // How low the tip is bent (past the resting lean): lights the tip up, fading toward the root
    vGrBend = smoothstep(0.04, 0.9, grDrop);
  }
}
// The terrain's own grass colour at the root (a coarse mip: the average tone, no speckle)
vec3 grCol = textureLod(uGrColor, grRoot * 0.5, 3.0).rgb;
// Dry (yellow, straw tips) and birch-grove (light lime) grass, blended at the tile borders
grCol = mix(grCol, mix(${glsl(DRY_GRASS_COL)}, ${glsl(DRY_GRASS_TIP)}, vGrTip * aGrRnd.x), grD.b);
grCol = mix(grCol, ${glsl(BIRCH_GRASS_COL)}, grD.a);
vGrCol = grCol * mix(0.9, 1.1, aGrRnd.z);
// Frosted under snow: pale blue-white, the tips the most (per vertex, nothing extra per pixel)
if (grSnowK > 0.001) vGrCol = mix(vGrCol, vec3(0.6, 0.66, 0.74), min(1.0, grSnowK * 1.8) * (0.45 + 0.5 * vGrTip));`
        );
      injectNightLights(shader, { perVertex: true, ground: true });
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vGrCol;
varying float vGrTip;
varying float vGrShade;
varying float vGrBend;
varying float vGrFlower;
uniform float uGrShadeA;
uniform float uGrShadeB;
uniform float uGrBendLight;`
        )
        // Darker at the base (dense blades shade each other), sunlit and a touch warmer at the tip
        .replace(
          '#include <map_fragment>',
          // A flowering blade: the tip turns into a white head with a faint yellow eye at its very point
          'vec3 grC = vGrCol;\n' +
          'if (vGrFlower > 0.5) grC = mix(grC, mix(vec3(0.92, 0.93, 0.88), vec3(0.95, 0.8, 0.3), smoothstep(0.95, 0.98, vGrTip)), smoothstep(0.84, 0.88, vGrTip));\n' +
          'diffuseColor.rgb *= grC * mix(uGrShadeA, uGrShadeB, vGrTip) * mix(vec3(1.0), vec3(1.06, 1.05, 0.9), vGrTip) * (1.0 + uGrBendLight * vGrBend);'
        )
        // Lit like the ground under it (normal straight up), on both faces
        .replace(
          '#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);'
        )
        .replace(
          '#include <lights_fragment_end>',
          '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= 1.0 - vGrShade;\nreflectedLight.indirectDiffuse *= 1.0 - vGrShade * 0.3;'
        );
    };
    return withVertexLightingQuality(mat, true);
  }
}

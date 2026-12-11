import * as THREE from 'three';
import { inheritVertexLightingQuality } from '../world/VertexLightingQuality';
import { unpatchedShaderHooks } from './BuildCutaway';
import type { BuildingManager } from './BuildingManager';
import type { BakedLamp } from '../world/GroundLight';
import { HALF_SIZE, WALL_THICKNESS } from './config/BuildingConstants';
import { DEFAULT_ROOF_CONFIG } from './ProceduralRoofSystem';
import { faceNormal, solveRoofShape } from './RoofGeometry';
import { describeWallSeg, type WallSeg } from './continuous/WallJoints';
import { injectWallCornerTrim } from './WallCornerTrim';
import { BuildingPieceType, isGlassRoofPiece, isProceduralRoofPiece, isSolidWallPiece, type BuiltPiece } from './types/BuildingTypes';

const CELL = 0.20;
const BRICK = 16;
const PADDED = BRICK + 2;
const BULB_RANGE = 1.8;
const BULB_COLOR = new THREE.Color(0.040, 0.025, 0.014);
const MAX_IRRADIANCE = 4;
const PADDING = CELL * 1.1;
const BIN = 3.2;
const NO_BULBS: readonly THREE.Vector3[] = [];
const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

const uniforms = {
  uBuildingNightBakeReady: { value: true },
  uGarlandFacadeNight: { value: 0 },
  uGarlandFacadeIndex: { value: null as THREE.Data3DTexture | null },
  uGarlandFacadeNormal: { value: null as THREE.Data3DTexture | null },
  uGarlandFacadeLight: { value: null as THREE.Data3DTexture | null },
  uGarlandFacadeMin: { value: new THREE.Vector3() },
  uGarlandFacadeIndexSize: { value: new THREE.Vector3(1, 1, 1) },
  uGarlandFacadeSize: { value: new THREE.Vector3(1, 1, 1) },
};

/** One brick lookup, followed by filtered light and receiver normal within the padded brick. */
const FACADE_GLSL = `
uniform float uGarlandFacadeNight;
uniform highp sampler3D uGarlandFacadeIndex;
uniform highp sampler3D uGarlandFacadeLight;
uniform highp sampler3D uGarlandFacadeNormal;
uniform vec3 uGarlandFacadeMin;
uniform vec3 uGarlandFacadeIndexSize;
uniform vec3 uGarlandFacadeSize;
vec3 garlandFacadeLight(vec3 p, vec3 n) {
  if (uGarlandFacadeNight <= 0.001) return vec3(0.0);
  vec3 up = viewMatrix[1].xyz;
  vec3 q = p - viewMatrix[3].xyz;
  vec3 xz = viewMatrix[0].xyz;
  vec3 zz = viewMatrix[2].xyz;
  vec3 wp = vec3(dot(xz, q), dot(up, q), dot(zz, q)) * ${(1 / CELL).toFixed(3)};
  vec3 cell = floor(wp / ${BRICK.toFixed(1)});
  vec3 index = cell - uGarlandFacadeMin;
  if (any(lessThan(index, vec3(0.0))) || any(greaterThanEqual(index, uGarlandFacadeIndexSize))) return vec3(0.0);
  vec4 brick = texelFetch(uGarlandFacadeIndex, ivec3(index), 0);
  if (brick.a < 0.5) return vec3(0.0);
  vec3 base = floor(brick.rgb * 255.0 + 0.5) * ${PADDED.toFixed(1)};
  vec3 local = wp - cell * ${BRICK.toFixed(1)} + 1.0;
  vec3 uv = (base + local) / uGarlandFacadeSize;
  vec4 receiver = texture(uGarlandFacadeNormal, uv);
  vec3 normalSum = receiver.xyz * 2.0 - receiver.a;
  vec3 worldNormal = vec3(dot(xz, n), dot(up, n), dot(zz, n));
  float alignment = dot(worldNormal, normalSum) * inversesqrt(max(dot(normalSum, normalSum), 1e-8));
  if (alignment <= 0.35) return vec3(0.0);
  vec3 light = texture(uGarlandFacadeLight, uv).rgb;
  return light * light * ${MAX_IRRADIANCE.toFixed(1)} * uGarlandFacadeNight * smoothstep(0.35, 0.8, alignment);
}`;

export function injectGarlandFacadeLight(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n#define GARLAND_FACADE\n${FACADE_GLSL}`)
    .replace('#include <opaque_fragment>',
      'outgoingLight += diffuseColor.rgb * garlandFacadeLight(-vViewPosition, normal);\n#include <opaque_fragment>');
}

const materials = new WeakMap<THREE.Material, THREE.Material>();
const cornerMaterials = new WeakMap<THREE.Material, THREE.Material>();
const exteriorMaterials = new WeakMap<THREE.Material, THREE.Material>();
const baseMaterials = new WeakMap<THREE.Material, THREE.Material>();

export function garlandFacadeBase(material: THREE.Material): THREE.Material | undefined {
  return baseMaterials.get(material);
}

/** Material twins preserve paint, texture-array batching and the house's dither transitions. */
export function garlandFacadeMaterial(base: THREE.Material, cornerTrim = false, skipInteriorShade = false): THREE.Material {
  if (!(base as THREE.MeshLambertMaterial).isMeshLambertMaterial) return base;
  const original = baseMaterials.get(base);
  if (original && !cornerTrim && (!skipInteriorShade || base.defines?.SKIP_INTERIOR_SHADE === 1)) return base;
  if (original) base = original;
  const alreadyExterior = base.defines?.SKIP_INTERIOR_SHADE === 1;
  const useExteriorCache = skipInteriorShade && !alreadyExterior;
  const cache = cornerTrim ? cornerMaterials : useExteriorCache ? exteriorMaterials : materials;
  let material = cache.get(base);
  if (!material) {
    material = base.clone();
    if (base.defines || useExteriorCache) {
      material.defines = { ...(base.defines ?? {}), ...(useExteriorCache ? { SKIP_INTERIOR_SHADE: 1 } : {}) };
    }
    material.onBeforeCompile = (shader, renderer) => {
      unpatchedShaderHooks(base).compile.call(base, shader, renderer);
      injectGarlandFacadeLight(shader);
      if (cornerTrim) injectWallCornerTrim(shader);
    };
    material.customProgramCacheKey = () => {
      const { key: baseKey, compile } = unpatchedShaderHooks(base);
      const key = baseKey === THREE.Material.prototype.customProgramCacheKey ? compile.toString() : baseKey.call(base);
      return `${key}|garland-facade${cornerTrim ? '|wall-corner-trim' : ''}${useExteriorCache ? '|skip-interior' : ''}`;
    };
    inheritVertexLightingQuality(base, material);
    cache.set(base, material);
    baseMaterials.set(material, base);
  }
  return material;
}

function texture(data: Uint8Array, x: number, y: number, z: number, filter: THREE.MagnificationTextureFilter): THREE.Data3DTexture {
  const volume = new THREE.Data3DTexture(data, x, y, z);
  volume.magFilter = filter;
  volume.minFilter = filter;
  volume.needsUpdate = true;
  return volume;
}

interface Brick {
  x: number;
  y: number;
  z: number;
  light: Uint8Array;
  normal: Uint8Array;
  distance: Float32Array;
}

interface Receiver {
  points: THREE.Vector3[];
  normal: THREE.Vector3;
}

interface BakeSource extends BakedLamp {
  garland: boolean;
  walls: readonly WallSeg[];
}

function receiversFor(piece: BuiltPiece, buildings: BuildingManager): Receiver[] {
  if (isSolidWallPiece(piece.type)) {
    const wall = describeWallSeg(piece);
    const sign = buildings.wallPaintingSystem.isOuterFace(piece.id, 'left') ? 1 : -1;
    const normal = new THREE.Vector3(wall.left.x * sign, 0, wall.left.y * sign);
    const point = (p: THREE.Vector2, y: number) =>
      new THREE.Vector3(p.x, y, p.y).addScaledVector(normal, WALL_THICKNESS / 2);
    return [{ normal, points: [
      point(wall.p1, wall.yBase), point(wall.p2, wall.yBase),
      point(wall.p2, wall.yTop), point(wall.p1, wall.yTop),
    ] }];
  }

  const world = (points: THREE.Vector3[]) => points.map((p) => p.clone().applyQuaternion(piece.quaternion).add(piece.position));
  const face = (points: THREE.Vector3[], normal = faceNormal(points)): Receiver =>
    ({ points: world(points), normal: normal.clone().applyQuaternion(piece.quaternion) });
  if (piece.type === BuildingPieceType.WOOD_ROOF_26) {
    const top = [
      new THREE.Vector3(-HALF_SIZE, -0.45, -HALF_SIZE), new THREE.Vector3(HALF_SIZE, -0.45, -HALF_SIZE),
      new THREE.Vector3(HALF_SIZE, 0.45, HALF_SIZE), new THREE.Vector3(-HALF_SIZE, 0.45, HALF_SIZE),
    ];
    const normal = faceNormal(top);
    return [face(top.map((p) => p.addScaledVector(normal, 0.06)), normal)];
  }
  if (!piece.roofConfig || !isProceduralRoofPiece(piece.type) || isGlassRoofPiece(piece.type)) return [];

  const shape = solveRoofShape({ ...DEFAULT_ROOF_CONFIG, ...piece.roofConfig });
  return [
    ...shape.top.map((points) => face(points)),
    ...(shape.dormers?.top ?? []).map((points) => face(points)),
    ...shape.attic.map(({ pts, out }) => face(pts, out)),
  ];
}

/** Test the segment from the receiver to a light against nearby solid walls. */
function blocked(pos: THREE.Vector3, x: number, y: number, z: number, walls: readonly WallSeg[]): boolean {
  const dx = pos.x - x, dz = pos.z - z;
  for (const wall of walls) {
    const wx = wall.p1.x - x, wz = wall.p1.y - z;
    const det = dx * wall.dir.y - dz * wall.dir.x;
    if (Math.abs(det) < 1e-5) continue;
    const t = (wx * wall.dir.y - wz * wall.dir.x) / det;
    if (t < 0.03 || t > 0.97) continue;
    const along = (wx * dz - wz * dx) / det;
    if (along < -0.025 || along > wall.halfW * 2 + 0.025) continue;
    const height = y + t * (pos.y - y);
    if (height >= wall.yBase && height <= wall.yTop) return true;
  }
  return false;
}

function insidePaddedPolygon(x: number, y: number, points: readonly THREE.Vector2[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * dx / dy) inside = !inside;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq < 1e-8) continue;
    const t = THREE.MathUtils.clamp(((x - a.x) * dx + (y - a.y) * dy) / lengthSq, 0, 1);
    if ((x - a.x - t * dx) ** 2 + (y - a.y - t * dy) ** 2 <= PADDING ** 2) return true;
  }
  return inside;
}

/** World-space lightmap shared by detailed buildings and their distant shells. */
export class BuildingNightLightBaker {
  private readonly bricks = new Map<string, Brick>();
  private revision = -1;
  private roofRevision = -1;
  private bulbs?: readonly THREE.Vector3[];
  private lamps?: readonly BakedLamp[];
  private geometryKey = '';

  constructor(private readonly maxTextureSize: number) {}

  public update(buildings: BuildingManager, lamps: readonly BakedLamp[], night: number, bulbs = NO_BULBS): void {
    const changedLights = this.bulbs !== bulbs || this.lamps !== lamps;
    if (changedLights || this.revision !== buildings.revision ||
        this.roofRevision !== buildings.roofMapRevision) {
      this.bake(buildings, bulbs, lamps, changedLights);
      this.bulbs = bulbs;
      this.lamps = lamps;
      this.revision = buildings.revision;
      this.roofRevision = buildings.roofMapRevision;
    }
    uniforms.uGarlandFacadeNight.value = uniforms.uGarlandFacadeLight.value ? night : 0;
  }

  private bake(buildings: BuildingManager, bulbs: readonly THREE.Vector3[], lamps: readonly BakedLamp[], changedLights: boolean): void {
    const bins = new Map<string, Array<BakedLamp & { garland: boolean }>>();
    const insert = (light: BakedLamp, garland: boolean) => {
      const { x, y, z } = light.pos;
      const id = key(Math.floor(x / BIN), Math.floor(y / BIN), Math.floor(z / BIN));
      const bin = bins.get(id);
      const source = { ...light, garland };
      if (bin) bin.push(source);
      else bins.set(id, [source]);
    };
    for (const bulb of bulbs) insert({ pos: bulb, range: BULB_RANGE, color: BULB_COLOR }, true);
    for (const lamp of lamps) insert(lamp, false);
    const candidates = new Map<BuiltPiece, BakeSource[]>();
    const ball = new THREE.Sphere();
    for (const lights of bins.values()) {
      const origin = lights[0].pos;
      const radius = Math.max(...lights.map((light) => light.pos.distanceTo(origin) + light.range));
      const near = buildings.getPiecesTouchingRadius(origin, radius + PADDING);
      const walls = near.filter((piece) => isSolidWallPiece(piece.type)).map(describeWallSeg);
      const sources = lights.map((light) => ({ ...light, walls }));
      for (const piece of near) {
        if (!piece.worldBoundingBox) continue;
        if (!isSolidWallPiece(piece.type) && piece.type !== BuildingPieceType.WOOD_ROOF_26 &&
            (!isProceduralRoofPiece(piece.type) || isGlassRoofPiece(piece.type))) continue;
        for (const source of sources) {
          ball.center.copy(source.pos);
          ball.radius = source.range + PADDING;
          if (!piece.worldBoundingBox.intersectsSphere(ball)) continue;
          const list = candidates.get(piece);
          if (list) list.push(source);
          else candidates.set(piece, [source]);
        }
      }
    }
    const geometryKey = JSON.stringify([...candidates.keys()].map((piece) => [
      piece.id, piece.type, piece.position.toArray(), piece.quaternion.toArray(), piece.roofConfig,
      isSolidWallPiece(piece.type) && buildings.wallPaintingSystem.isOuterFace(piece.id, 'left'),
    ]));
    if (!changedLights && this.geometryKey === geometryKey) return;
    for (const [piece, sources] of candidates) {
      for (const face of receiversFor(piece, buildings)) this.bakeFace(face, sources);
    }
    this.upload();
    this.bricks.clear();
    this.geometryKey = geometryKey;
  }

  private bakeFace({ points, normal }: Receiver, sources: readonly BakeSource[]): void {
    if (normal.lengthSq() < 0.5) return;
    const bounds = new THREE.Box3().setFromPoints(points);
    const lights = sources.filter(({ pos, range, garland }) => {
      const facing = normal.dot(pos) - normal.dot(points[0]);
      return bounds.distanceToPoint(pos) <= range + PADDING &&
        (garland && normal.y > 0.15 ? facing > -0.15 : facing > 0.015);
    });
    if (lights.length === 0) return;

    // Walk columns along the dominant normal axis, so even a large slope visits only its surface.
    const nx = Math.abs(normal.x), ny = Math.abs(normal.y), nz = Math.abs(normal.z);
    const depth = ny >= nx && ny >= nz ? 1 : nx >= nz ? 0 : 2;
    const u = (depth + 1) % 3, v = (depth + 2) % 3;
    const outline = points.map((point) => new THREE.Vector2(point.getComponent(u), point.getComponent(v)));
    const plane = normal.dot(points[0]);
    const normalDepth = normal.getComponent(depth);
    const thickness = PADDING / Math.abs(normalDepth);
    const voxel = new THREE.Vector3();
    const sample = new THREE.Vector3();
    const energy = new THREE.Color();
    for (let iv = Math.floor((bounds.min.getComponent(v) - PADDING) / CELL);
      iv <= Math.floor((bounds.max.getComponent(v) + PADDING) / CELL); iv++) {
      const pv = (iv + 0.5) * CELL;
      for (let iu = Math.floor((bounds.min.getComponent(u) - PADDING) / CELL);
        iu <= Math.floor((bounds.max.getComponent(u) + PADDING) / CELL); iu++) {
        const pu = (iu + 0.5) * CELL;
        if (!insidePaddedPolygon(pu, pv, outline)) continue;
        const pd = (plane - normal.getComponent(u) * pu - normal.getComponent(v) * pv) / normalDepth;
        sample.setComponent(u, pu).setComponent(v, pv).setComponent(depth, pd);
        energy.setRGB(0, 0, 0);
        for (const { pos, range, color, walls, garland } of lights) {
          const dx = pos.x - sample.x, dy = pos.y - sample.y, dz = pos.z - sample.z;
          const distanceSq = dx * dx + dy * dy + dz * dz;
          if (distanceSq >= range * range) continue;
          const cosine = (normal.x * dx + normal.y * dy + normal.z * dz) / Math.sqrt(Math.max(0.01, distanceSq));
          const facing = garland ? Math.max(0, 0.18 + 0.82 * cosine) : Math.max(0, (cosine + 0.25) / 1.25);
          if (facing <= 0 || blocked(pos, sample.x, sample.y, sample.z, walls)) continue;
          const strength = facing * (1 - distanceSq / (range * range)) ** 2;
          energy.r += color.r * strength;
          energy.g += color.g * strength;
          energy.b += color.b * strength;
        }
        if (Math.max(energy.r, energy.g, energy.b) < MAX_IRRADIANCE / (255 * 255)) continue;
        voxel.setComponent(u, iu).setComponent(v, iv);
        for (let id = Math.ceil((pd - thickness) / CELL - 0.5); id <= Math.floor((pd + thickness) / CELL - 0.5); id++) {
          voxel.setComponent(depth, id);
          this.write(voxel, normal, energy, Math.abs((id + 0.5) * CELL - pd) * Math.abs(normalDepth));
        }
      }
    }
  }

  private write({ x, y, z }: THREE.Vector3, normal: THREE.Vector3, light: THREE.Color, distance: number): void {
    const bx = Math.floor(x / BRICK), by = Math.floor(y / BRICK), bz = Math.floor(z / BRICK);
    const id = key(bx, by, bz);
    let brick = this.bricks.get(id);
    if (!brick) {
      brick = {
        x: bx, y: by, z: bz,
        light: new Uint8Array(BRICK ** 3 * 4),
        normal: new Uint8Array(BRICK ** 3 * 4),
        distance: new Float32Array(BRICK ** 3).fill(Infinity),
      };
      this.bricks.set(id, brick);
    }
    const cell = ((z - bz * BRICK) * BRICK + y - by * BRICK) * BRICK + x - bx * BRICK;
    if (distance >= brick.distance[cell]) return;
    brick.distance[cell] = distance;
    const i = cell * 4;
    brick.light[i] = Math.round(255 * Math.sqrt(Math.min(1, light.r / MAX_IRRADIANCE)));
    brick.light[i + 1] = Math.round(255 * Math.sqrt(Math.min(1, light.g / MAX_IRRADIANCE)));
    brick.light[i + 2] = Math.round(255 * Math.sqrt(Math.min(1, light.b / MAX_IRRADIANCE)));
    brick.normal[i] = Math.round(127.5 * (normal.x + 1));
    brick.normal[i + 1] = Math.round(127.5 * (normal.y + 1));
    brick.normal[i + 2] = Math.round(127.5 * (normal.z + 1));
    brick.normal[i + 3] = 255;
  }

  private upload(): void {
    this.clearTextures();
    uniforms.uBuildingNightBakeReady.value = true;
    const bricks = [...this.bricks.values()];
    if (!bricks.length) return;
    const min = new THREE.Vector3(Infinity, Infinity, Infinity);
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    const coord = new THREE.Vector3();
    for (const { x, y, z } of bricks) {
      coord.set(x, y, z);
      min.min(coord);
      max.max(coord);
    }
    const size = max.sub(min).addScalar(1);
    const columns = Math.ceil(Math.cbrt(bricks.length));
    const rows = Math.ceil(Math.sqrt(bricks.length / columns));
    const depth = Math.ceil(bricks.length / (columns * rows));
    const width = columns * PADDED, height = rows * PADDED;
    if (Math.max(size.x, size.y, size.z, width, height, depth * PADDED) > this.maxTextureSize) {
      uniforms.uBuildingNightBakeReady.value = false;
      return;
    }
    const index = new Uint8Array(size.x * size.y * size.z * 4);
    const atlas = new Uint8Array(width * height * depth * PADDED * 4);
    const normals = new Uint8Array(atlas.length);
    bricks.forEach((brick, slot) => {
      const sx = slot % columns, sy = Math.floor(slot / columns) % rows, sz = Math.floor(slot / (columns * rows));
      const i = (((brick.z - min.z) * size.y + brick.y - min.y) * size.x + brick.x - min.x) * 4;
      index.set([sx, sy, sz, 255], i);
      // Copy the core and sample neighbouring bricks for the one-voxel filtering apron.
      for (let z = -1; z <= BRICK; z++) {
        for (let y = -1; y <= BRICK; y++) {
          for (let x = -1; x <= BRICK; x++) {
            const ox = Math.floor(x / BRICK), oy = Math.floor(y / BRICK), oz = Math.floor(z / BRICK);
            const source = ox || oy || oz ? this.bricks.get(key(brick.x + ox, brick.y + oy, brick.z + oz)) : brick;
            if (!source) continue;
            const from = (((z - oz * BRICK) * BRICK + y - oy * BRICK) * BRICK + x - ox * BRICK) * 4;
            const to = (((sz * PADDED + z + 1) * height + sy * PADDED + y + 1) * width + sx * PADDED + x + 1) * 4;
            for (let c = 0; c < 4; c++) {
              atlas[to + c] = source.light[from + c];
              normals[to + c] = source.normal[from + c];
            }
          }
        }
      }
    });
    uniforms.uGarlandFacadeMin.value.copy(min);
    uniforms.uGarlandFacadeIndexSize.value.copy(size);
    uniforms.uGarlandFacadeSize.value.set(width, height, depth * PADDED);
    uniforms.uGarlandFacadeIndex.value = texture(index, size.x, size.y, size.z, THREE.NearestFilter);
    uniforms.uGarlandFacadeLight.value = texture(atlas, width, height, depth * PADDED, THREE.LinearFilter);
    uniforms.uGarlandFacadeNormal.value = texture(normals, width, height, depth * PADDED, THREE.LinearFilter);
  }

  private clearTextures(): void {
    uniforms.uGarlandFacadeIndex.value?.dispose();
    uniforms.uGarlandFacadeLight.value?.dispose();
    uniforms.uGarlandFacadeNormal.value?.dispose();
    uniforms.uGarlandFacadeIndex.value = null;
    uniforms.uGarlandFacadeLight.value = null;
    uniforms.uGarlandFacadeNormal.value = null;
    uniforms.uGarlandFacadeNight.value = 0;
  }

  public dispose(): void {
    this.clearTextures();
    this.bricks.clear();
  }
}

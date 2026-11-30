import * as THREE from 'three';
import { inheritVertexLightingQuality } from '../world/VertexLightingQuality';
import { unpatchedShaderHooks } from './BuildCutaway';
import type { BuildingManager } from './BuildingManager';
import { WALL_THICKNESS } from './config/BuildingConstants';
import { DEFAULT_ROOF_CONFIG } from './ProceduralRoofSystem';
import { solveBaseRoofShape } from './RoofGeometry';
import { describeWallSeg, type WallSeg } from './continuous/WallJoints';
import { isGlassRoofPiece, isProceduralRoofPiece, isSolidWallPiece, type BuiltPiece } from './types/BuildingTypes';

const CELL = 0.20;
const BRICK = 16;
const PADDED = BRICK + 2;
const RANGE = 1.8;
const RANGE_SQ = RANGE * RANGE;
const PEAK = 0.040;
const MAX_IRRADIANCE = 0.16;
const SIDE_REACH = CELL * 1.1;
const BIN = 3.2;
const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

const uniforms = {
  uGarlandFacadeNight: { value: 0 },
  uGarlandFacadeIndex: { value: null as THREE.Data3DTexture | null },
  uGarlandFacadeLight: { value: null as THREE.Data3DTexture | null },
  uGarlandFacadeMin: { value: new THREE.Vector3() },
  uGarlandFacadeIndexSize: { value: new THREE.Vector3(1, 1, 1) },
  uGarlandFacadeSize: { value: new THREE.Vector3(1, 1, 1) },
};

/** The brick index is one nearest lookup. The atlas is one trilinear lookup within a padded brick. */
const FACADE_GLSL = `
uniform float uGarlandFacadeNight;
uniform highp sampler3D uGarlandFacadeIndex;
uniform highp sampler3D uGarlandFacadeLight;
uniform vec3 uGarlandFacadeMin;
uniform vec3 uGarlandFacadeIndexSize;
uniform vec3 uGarlandFacadeSize;
vec3 garlandFacadeLight(vec3 p, vec3 n) {
  vec3 up = viewMatrix[1].xyz;
  if (uGarlandFacadeNight <= 0.001 || abs(dot(up, n)) > 0.25) return vec3(0.0);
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
  vec4 light = texture(uGarlandFacadeLight, (base + local) / uGarlandFacadeSize);
  vec2 face = vec2(dot(xz, n), dot(zz, n));
  vec4 sides = max(vec4(face.x, -face.x, face.y, -face.y), 0.0);
  return vec3(1.0, 0.62, 0.34) * (dot(light, sides) * ${MAX_IRRADIANCE.toFixed(3)} * uGarlandFacadeNight);
}`;

export function injectGarlandFacadeLight(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n#define GARLAND_FACADE\n${FACADE_GLSL}`)
    .replace('#include <opaque_fragment>',
      'outgoingLight += diffuseColor.rgb * garlandFacadeLight(-vViewPosition, normal);\n#include <opaque_fragment>');
}

const materials = new WeakMap<THREE.Material, THREE.Material>();
const baseMaterials = new WeakMap<THREE.Material, THREE.Material>();

export function garlandFacadeBase(material: THREE.Material): THREE.Material | undefined {
  return baseMaterials.get(material);
}

/** Material twins preserve paint, texture-array batching and the house's dither transitions. */
export function garlandFacadeMaterial(base: THREE.Material): THREE.Material {
  if (baseMaterials.has(base) || !(base as THREE.MeshLambertMaterial).isMeshLambertMaterial) return base;
  let material = materials.get(base);
  if (!material) {
    material = base.clone();
    if (base.defines) material.defines = { ...base.defines };
    material.onBeforeCompile = (shader, renderer) => {
      unpatchedShaderHooks(base).compile.call(base, shader, renderer);
      injectGarlandFacadeLight(shader);
    };
    material.customProgramCacheKey = () => {
      const { key: baseKey, compile } = unpatchedShaderHooks(base);
      const key = baseKey === THREE.Material.prototype.customProgramCacheKey ? compile.toString() : baseKey.call(base);
      return `${key}|garland-facade`;
    };
    inheritVertexLightingQuality(base, material);
    materials.set(base, material);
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
  data: Uint8Array;
}

interface BulbBin {
  x: number;
  y: number;
  z: number;
  bulbs: THREE.Vector3[];
}

interface Receiver {
  piece: BuiltPiece;
  ax: number;
  az: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  width: number;
  yBase: number;
  yTop: number;
  outline?: THREE.Vector2[];
}

function receiversFor(piece: BuiltPiece, buildings: BuildingManager): Receiver[] {
  if (isSolidWallPiece(piece.type)) {
    const wall = describeWallSeg(piece);
    const sign = buildings.wallPaintingSystem.isOuterFace(piece.id, 'left') ? 1 : -1;
    const nx = wall.left.x * sign, nz = wall.left.y * sign;
    return [{
      piece, nx, nz, tx: wall.dir.x, tz: wall.dir.y,
      ax: wall.p1.x + nx * WALL_THICKNESS / 2, az: wall.p1.y + nz * WALL_THICKNESS / 2,
      width: wall.halfW * 2, yBase: wall.yBase, yTop: wall.yTop,
    }];
  }

  const shape = solveBaseRoofShape({ ...DEFAULT_ROOF_CONFIG, ...piece.roofConfig });
  const receivers: Receiver[] = [];
  for (const { pts, out } of shape.attic) {
    const normal = out.clone().applyQuaternion(piece.quaternion);
    const horizontal = Math.hypot(normal.x, normal.z);
    if (horizontal < 0.97) continue;
    const nx = normal.x / horizontal, nz = normal.z / horizontal;
    const tx = nz, tz = -nx;
    const points = pts.map((p) => p.clone().applyQuaternion(piece.quaternion).add(piece.position));
    const origin = points[0];
    const outline = points.map((p) => new THREE.Vector2((p.x - origin.x) * tx + (p.z - origin.z) * tz, p.y));
    const start = Math.min(...outline.map((p) => p.x)), end = Math.max(...outline.map((p) => p.x));
    if (end - start < 0.05) continue;
    for (const point of outline) point.x -= start;
    receivers.push({
      piece, nx, nz, tx, tz, ax: origin.x + start * tx, az: origin.z + start * tz,
      width: end - start, yBase: Math.min(...outline.map((p) => p.y)),
      yTop: Math.max(...outline.map((p) => p.y)), outline,
    });
  }
  return receivers;
}

/** Height interval of a vertical roof panel at a column of the lightmap. */
function receiverSpan(face: Receiver, along: number): [number, number] {
  if (!face.outline) return [face.yBase, face.yTop];
  const u = THREE.MathUtils.clamp(along, 0.0001, face.width - 0.0001);
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < face.outline.length; i++) {
    const a = face.outline[i], b = face.outline[(i + 1) % face.outline.length];
    if ((a.x > u) === (b.x > u)) continue;
    const y = THREE.MathUtils.lerp(a.y, b.y, (u - a.x) / (b.x - a.x));
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  return [low, high];
}

/** Test one line to the wall's closest point per bulb. Other walls block spill into a room. */
function blocked(bulb: THREE.Vector3, x: number, y: number, z: number, walls: readonly WallSeg[]): boolean {
  const dx = bulb.x - x, dz = bulb.z - z;
  for (const wall of walls) {
    const wx = wall.p1.x - x, wz = wall.p1.y - z;
    const det = dx * wall.dir.y - dz * wall.dir.x;
    if (Math.abs(det) < 1e-5) continue;
    const t = (wx * wall.dir.y - wz * wall.dir.x) / det;
    if (t < 0.03 || t > 0.97) continue;
    const along = (wx * dz - wz * dx) / det;
    if (along < -0.025 || along > wall.halfW * 2 + 0.025) continue;
    const height = y + t * (bulb.y - y);
    if (height >= wall.yBase && height <= wall.yTop) return true;
  }
  return false;
}

/** World-space lightmap for exterior wall planes. Only bricks touched by facade light are allocated. */
export class GarlandFacadeBaker {
  private readonly bricks = new Map<string, Brick>();
  private readonly bins = new Map<string, BulbBin>();
  private revision = -1;
  private roofRevision = -1;
  private bulbs?: readonly THREE.Vector3[];
  private wallKey = '';

  public hide(): void {
    uniforms.uGarlandFacadeNight.value = 0;
  }

  public update(buildings: BuildingManager, bulbs: readonly THREE.Vector3[], night: number): void {
    const changedBulbs = this.bulbs !== bulbs;
    if (changedBulbs) this.indexBulbs(bulbs);
    if (changedBulbs || this.revision !== buildings.revision || this.roofRevision !== buildings.roofMapRevision) {
      this.revision = buildings.revision;
      this.roofRevision = buildings.roofMapRevision;
      const faces = this.facadeCandidates(buildings).flatMap((piece) => receiversFor(piece, buildings));
      const wallKey = faces.map(({ piece, ax, az, tx, tz, nx, nz, width, yBase, yTop, outline }) =>
        `${piece.id}:${ax},${az},${tx},${tz},${nx},${nz},${width},${yBase},${yTop},${outline?.map((p) => p.toArray()).join('/') ?? ''}`).join(';');
      if (changedBulbs || wallKey !== this.wallKey) {
        this.wallKey = wallKey;
        this.bake(buildings, faces);
      }
    }
    uniforms.uGarlandFacadeNight.value = uniforms.uGarlandFacadeLight.value ? night : 0;
  }

  private indexBulbs(bulbs: readonly THREE.Vector3[]): void {
    this.bulbs = bulbs;
    this.bins.clear();
    for (const bulb of bulbs) {
      const x = Math.floor(bulb.x / BIN), y = Math.floor(bulb.y / BIN), z = Math.floor(bulb.z / BIN);
      const id = key(x, y, z);
      const bin = this.bins.get(id);
      if (bin) bin.bulbs.push(bulb);
      else this.bins.set(id, { x, y, z, bulbs: [bulb] });
    }
  }

  private facadeCandidates(buildings: BuildingManager): BuiltPiece[] {
    const pieces = new Map<string, BuiltPiece>();
    const center = new THREE.Vector3();
    const radius = Math.sqrt(3) * BIN / 2 + RANGE + SIDE_REACH + 0.5;
    for (const { x, y, z } of this.bins.values()) {
      center.set((x + 0.5) * BIN, (y + 0.5) * BIN, (z + 0.5) * BIN);
      for (const piece of buildings.getPiecesTouchingRadius(center, radius)) {
        if (isSolidWallPiece(piece.type) || (isProceduralRoofPiece(piece.type) && !isGlassRoofPiece(piece.type) && piece.roofConfig)) {
          pieces.set(piece.id, piece);
        }
      }
    }
    return [...pieces.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  private bake(buildings: BuildingManager, faces: readonly Receiver[]): void {
    for (const face of faces) {
      const { piece, ax, az, nx, nz, tx, tz, width, yBase, yTop } = face;
      const bx = ax + tx * width, bz = az + tz * width;
      const minX = Math.min(ax, bx), maxX = Math.max(ax, bx);
      const minZ = Math.min(az, bz), maxZ = Math.max(az, bz);
      const lamps: THREE.Vector3[] = [];
      const ext = RANGE + SIDE_REACH;
      let blockers: WallSeg[] | undefined;
      for (let z = Math.floor((minZ - ext) / BIN); z <= Math.floor((maxZ + ext) / BIN); z++) {
        for (let y = Math.floor((yBase - ext) / BIN); y <= Math.floor((yTop + ext) / BIN); y++) {
          for (let x = Math.floor((minX - ext) / BIN); x <= Math.floor((maxX + ext) / BIN); x++) {
            for (const bulb of this.bins.get(key(x, y, z))?.bulbs ?? []) {
              const dx = bulb.x - ax, dz = bulb.z - az;
              const facing = dx * nx + dz * nz;
              if (facing <= 0.025 || facing >= RANGE || bulb.y < yBase - RANGE || bulb.y > yTop + RANGE) continue;
              const u = THREE.MathUtils.clamp(dx * tx + dz * tz, 0, width);
              const [low, high] = receiverSpan(face, u);
              // Meet the existing wall bake at the same height and plane where the attic starts.
              const py = THREE.MathUtils.clamp(bulb.y - 0.45, low, high);
              const px = ax + u * tx, pz = az + u * tz;
              if ((bulb.x - px) ** 2 + (bulb.z - pz) ** 2 >= RANGE_SQ) continue;
              blockers ??= buildings.getPiecesTouchingRadius(new THREE.Vector3(ax + tx * width / 2, (yBase + yTop) / 2, az + tz * width / 2),
                Math.hypot(width / 2, (yTop - yBase) / 2) + RANGE + 1.5)
                .filter((other) => other !== piece && isSolidWallPiece(other.type)).map(describeWallSeg);
              if (!blocked(bulb, px, py, pz, blockers)) lamps.push(bulb);
            }
          }
        }
      }
      if (lamps.length === 0) continue;
      for (let iz = Math.floor((minZ - SIDE_REACH) / CELL); iz <= Math.floor((maxZ + SIDE_REACH) / CELL); iz++) {
        const z = (iz + 0.5) * CELL;
        for (let ix = Math.floor((minX - SIDE_REACH) / CELL); ix <= Math.floor((maxX + SIDE_REACH) / CELL); ix++) {
          const x = (ix + 0.5) * CELL;
          const depth = (x - ax) * nx + (z - az) * nz;
          const along = (x - ax) * tx + (z - az) * tz;
          if (Math.abs(depth) > SIDE_REACH || along < -SIDE_REACH || along > width + SIDE_REACH) continue;
          const wx = x - depth * nx, wz = z - depth * nz;
          const [low, high] = receiverSpan(face, along);
          for (let iy = Math.floor((low - CELL) / CELL); iy <= Math.floor((high + CELL) / CELL); iy++) {
            const y = (iy + 0.5) * CELL;
            let light = 0;
            for (const bulb of lamps) {
              const dx = bulb.x - wx, dy = bulb.y - y, dz = bulb.z - wz;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 >= RANGE_SQ) continue;
              const falloff = 1 - d2 / RANGE_SQ;
              const facing = (dx * nx + dz * nz) / Math.sqrt(Math.max(0.04, d2));
              light += PEAK * falloff * falloff * (0.18 + 0.82 * facing);
            }
            if (light >= MAX_IRRADIANCE / 255) this.write(ix, iy, iz, nx, nz, light);
          }
        }
      }
    }
    this.upload();
    this.bricks.clear();
  }

  private write(x: number, y: number, z: number, nx: number, nz: number, light: number): void {
    const bx = Math.floor(x / BRICK), by = Math.floor(y / BRICK), bz = Math.floor(z / BRICK);
    const id = key(bx, by, bz);
    let brick = this.bricks.get(id);
    if (!brick) {
      brick = { x: bx, y: by, z: bz, data: new Uint8Array(BRICK ** 3 * 4) };
      this.bricks.set(id, brick);
    }
    const i = (((z - bz * BRICK) * BRICK + y - by * BRICK) * BRICK + x - bx * BRICK) * 4;
    const strength = Math.min(255, light * (255 / MAX_IRRADIANCE));
    const xSide = i + Number(nx < 0), zSide = i + 2 + Number(nz < 0);
    brick.data[xSide] = Math.max(brick.data[xSide], Math.round(strength * Math.abs(nx)));
    brick.data[zSide] = Math.max(brick.data[zSide], Math.round(strength * Math.abs(nz)));
  }

  private upload(): void {
    this.clearTextures();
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
    const index = new Uint8Array(size.x * size.y * size.z * 4);
    const columns = Math.ceil(Math.cbrt(bricks.length));
    const rows = Math.ceil(Math.sqrt(bricks.length / columns));
    const depth = Math.ceil(bricks.length / (columns * rows));
    const width = columns * PADDED, height = rows * PADDED;
    const atlas = new Uint8Array(width * height * depth * PADDED * 4);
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
            for (let c = 0; c < 4; c++) atlas[to + c] = source.data[from + c];
          }
        }
      }
    });
    uniforms.uGarlandFacadeMin.value.copy(min);
    uniforms.uGarlandFacadeIndexSize.value.copy(size);
    uniforms.uGarlandFacadeSize.value.set(width, height, depth * PADDED);
    uniforms.uGarlandFacadeIndex.value = texture(index, size.x, size.y, size.z, THREE.NearestFilter);
    uniforms.uGarlandFacadeLight.value = texture(atlas, width, height, depth * PADDED, THREE.LinearFilter);
  }

  private clearTextures(): void {
    uniforms.uGarlandFacadeIndex.value?.dispose();
    uniforms.uGarlandFacadeLight.value?.dispose();
    uniforms.uGarlandFacadeIndex.value = null;
    uniforms.uGarlandFacadeLight.value = null;
    uniforms.uGarlandFacadeNight.value = 0;
  }

  public dispose(): void {
    this.clearTextures();
    this.bricks.clear();
    this.bins.clear();
  }
}

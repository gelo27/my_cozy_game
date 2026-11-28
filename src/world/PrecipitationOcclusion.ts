import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { isMobileDevice, WORLD_LIMIT } from './WorldSettings';
import { riverWorld } from './rivers/RiverWorld';

const OPEN_SKY = -1e4;
const CELL_SIZE = 1;
const CHUNK_CELLS = 32;
const MIN_SHELTER_HALF_SIZE = 0.6;
// A world-space range keeps the cached height independent of camera elevation.
const RAY_TOP = WORLD_LIMIT * 2;
const RAY_LENGTH = RAY_TOP * 2;
const RAY_FLAGS =
  RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;

interface HeightChunk {
  x: number;
  z: number;
  heights: Float32Array;
}

/** Lazy world-space roof cache and a toroidal texture of the cells around the camera. */
export class PrecipitationOcclusion {
  public readonly texture: THREE.DataTexture;
  public readonly cellSize = CELL_SIZE;
  public readonly size: number;

  private readonly heights: Float32Array;
  private readonly castBudget: number;
  private readonly chunkLimit: number;
  private readonly chunks = new Map<string, HeightChunk>();
  private readonly activeChunks: HeightChunk[] = [];
  private readonly sampleOrder: number[];
  private readonly pending: number[] = [];
  private pendingIndex = 0;
  private minX = Infinity;
  private minZ = Infinity;
  private minChunkX = 0;
  private minChunkZ = 0;
  private chunksAcross = 0;
  private rebuildWindow = true;
  private readyAtStep = 1;
  private readonly ray = new RAPIER.Ray({ x: 0, y: RAY_TOP, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly shelterCache = new WeakMap<RAPIER.Collider, boolean>();
  private readonly isShelter = (collider: RAPIER.Collider): boolean => {
    let large = this.shelterCache.get(collider);
    if (large === undefined) {
      large = PrecipitationOcclusion.isLarge(collider);
      this.shelterCache.set(collider, large);
    }
    return large;
  };

  constructor(private readonly physics: PhysicsWorld, boxSize: number) {
    const mobile = isMobileDevice();
    this.size = Math.ceil(boxSize / CELL_SIZE);
    this.castBudget = mobile ? 40 : 120;
    this.chunkLimit = mobile ? 64 : 128;
    const n = this.size * this.size;
    this.sampleOrder = Array.from({ length: n }, (_, i) => i);
    const center = (this.size - 1) / 2;
    const distance = (i: number) => (i % this.size - center) ** 2 + (Math.floor(i / this.size) - center) ** 2;
    this.sampleOrder.sort((a, b) => distance(a) - distance(b));
    this.heights = new Float32Array(n).fill(OPEN_SKY);
    this.texture = new THREE.DataTexture(this.heights, this.size, this.size, THREE.RedFormat, THREE.FloatType);
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.needsUpdate = true;
    physics.onStaticGeometryChanged = (x0, z0, x1, z1) => this.invalidate(x0, z0, x1, z1);
  }

  private invalidate(minX: number, minZ: number, maxX: number, maxZ: number): void {
    // The modified colliders enter Rapier's query BVH on the next successful physics step.
    this.readyAtStep = this.physics.stepCount + 1;
    const x0 = Math.floor(minX / CELL_SIZE);
    const z0 = Math.floor(minZ / CELL_SIZE);
    const x1 = Math.floor(maxX / CELL_SIZE);
    const z1 = Math.floor(maxZ / CELL_SIZE);
    for (const chunk of this.chunks.values()) {
      const left = Math.max(0, x0 - chunk.x);
      const right = Math.min(CHUNK_CELLS - 1, x1 - chunk.x);
      if (left > right) continue;
      const bottom = Math.max(0, z0 - chunk.z);
      const top = Math.min(CHUNK_CELLS - 1, z1 - chunk.z);
      for (let z = bottom; z <= top; z++) {
        chunk.heights.fill(NaN, z * CHUNK_CELLS + left, z * CHUNK_CELLS + right + 1);
      }
    }
    if (x1 >= this.minX && z1 >= this.minZ && x0 < this.minX + this.size && z0 < this.minZ + this.size) {
      this.rebuildWindow = true;
    }
  }

  public update(center: THREE.Vector3): void {
    const world = this.physics.world;
    if (!world) return;
    const minX = Math.floor(center.x / CELL_SIZE - this.size / 2 + 0.5);
    const minZ = Math.floor(center.z / CELL_SIZE - this.size / 2 + 0.5);
    let dirty = false;
    if (this.rebuildWindow || minX !== this.minX || minZ !== this.minZ) {
      dirty = this.syncWindow(minX, minZ);
    }

    if (this.physics.stepCount >= this.readyAtStep) {
      let budget = this.castBudget;
      while (this.pendingIndex < this.pending.length && budget-- > 0) {
        const i = this.pending[this.pendingIndex];
        const x = this.minX + i % this.size;
        const z = this.minZ + Math.floor(i / this.size);
        const h = this.cast(x, z, world);
        if (h === null) break;
        const chunk = this.activeChunk(x, z);
        chunk.heights[this.chunkIndex(chunk, x, z)] = h;
        dirty = this.writeTexel(x, z, h) || dirty;
        this.pendingIndex++;
      }
    }
    if (dirty) this.texture.needsUpdate = true;
  }

  private syncWindow(minX: number, minZ: number): boolean {
    const oldX = this.minX;
    const oldZ = this.minZ;
    this.minX = minX;
    this.minZ = minZ;
    this.minChunkX = Math.floor(minX / CHUNK_CELLS);
    this.minChunkZ = Math.floor(minZ / CHUNK_CELLS);
    const maxChunkX = Math.floor((minX + this.size - 1) / CHUNK_CELLS);
    const maxChunkZ = Math.floor((minZ + this.size - 1) / CHUNK_CELLS);
    this.chunksAcross = maxChunkX - this.minChunkX + 1;
    this.activeChunks.length = 0;
    for (let z = this.minChunkZ; z <= maxChunkZ; z++) {
      for (let x = this.minChunkX; x <= maxChunkX; x++) {
        const key = `${x}:${z}`;
        const chunk = this.chunks.get(key) ?? {
          x: x * CHUNK_CELLS,
          z: z * CHUNK_CELLS,
          heights: new Float32Array(CHUNK_CELLS ** 2).fill(NaN),
        };
        this.chunks.delete(key);
        this.chunks.set(key, chunk);
        this.activeChunks.push(chunk);
      }
    }
    while (this.chunks.size > this.chunkLimit) {
      const oldest = this.chunks.keys().next().value;
      if (oldest !== undefined) this.chunks.delete(oldest);
    }

    this.pending.length = 0;
    this.pendingIndex = 0;
    let dirty = false;
    for (const i of this.sampleOrder) {
      const x = minX + i % this.size;
      const z = minZ + Math.floor(i / this.size);
      const chunk = this.activeChunk(x, z);
      const h = chunk.heights[this.chunkIndex(chunk, x, z)];
      if (Number.isNaN(h)) {
        this.pending.push(i);
        // Keep the old value for dirty cells that stayed in the window, but never reuse an
        // aliased texel from the opposite edge of the toroidal texture.
        if (x >= oldX && x < oldX + this.size && z >= oldZ && z < oldZ + this.size) continue;
      }
      dirty = this.writeTexel(x, z, Number.isNaN(h) ? OPEN_SKY : h) || dirty;
    }
    this.rebuildWindow = false;
    return dirty;
  }

  public heightAt(x: number, z: number): number | null {
    const cx = Math.floor(x / CELL_SIZE);
    const cz = Math.floor(z / CELL_SIZE);
    if (cx < this.minX || cz < this.minZ || cx >= this.minX + this.size || cz >= this.minZ + this.size) return null;
    const chunk = this.activeChunk(cx, cz);
    const h = chunk.heights[this.chunkIndex(chunk, cx, cz)];
    return Number.isNaN(h) ? null : h;
  }

  private activeChunk(x: number, z: number): HeightChunk {
    const cx = Math.floor(x / CHUNK_CELLS) - this.minChunkX;
    const cz = Math.floor(z / CHUNK_CELLS) - this.minChunkZ;
    return this.activeChunks[cz * this.chunksAcross + cx];
  }

  private chunkIndex(chunk: HeightChunk, x: number, z: number): number {
    return (z - chunk.z) * CHUNK_CELLS + x - chunk.x;
  }

  private writeTexel(x: number, z: number, height: number): boolean {
    const n = this.size;
    const i = (((z % n) + n) % n) * n + (((x % n) + n) % n);
    const h = Math.fround(height);
    if (this.heights[i] === h) return false;
    this.heights[i] = h;
    return true;
  }

  private cast(x: number, z: number, world: RAPIER.World): number | null {
    const wx = (x + 0.5) * CELL_SIZE;
    const wz = (z + 0.5) * CELL_SIZE;
    this.ray.origin.x = wx;
    this.ray.origin.z = wz;
    try {
      const hit = world.castRay(this.ray, RAY_LENGTH, true, RAY_FLAGS, undefined, undefined, undefined, this.isShelter);
      const water = riverWorld.riverSurfaceAt(wx, wz);
      const surface = hit ? RAY_TOP - hit.timeOfImpact : OPEN_SKY;
      return water > surface ? water : surface;
    } catch {
      // A transient query failure must not permanently bake an open column.
      return null;
    }
  }

  private static isLarge(c: RAPIER.Collider): boolean {
    switch (c.shapeType()) {
      case RAPIER.ShapeType.Cuboid:
      case RAPIER.ShapeType.RoundCuboid: {
        const e = c.halfExtents();
        return Math.max(e.x, e.z) >= MIN_SHELTER_HALF_SIZE;
      }
      case RAPIER.ShapeType.Cylinder:
      case RAPIER.ShapeType.RoundCylinder:
      case RAPIER.ShapeType.Ball:
      case RAPIER.ShapeType.Capsule:
      case RAPIER.ShapeType.Cone:
        return c.radius() >= MIN_SHELTER_HALF_SIZE;
      default:
        return true;
    }
  }
}

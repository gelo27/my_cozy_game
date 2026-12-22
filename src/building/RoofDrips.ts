import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { COLLISION_GROUPS } from '../config/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { emitWaterRipple } from '../scene/WaterDetails';
import type { TerrainSystem } from '../world/TerrainSystem';
import { riverWorld } from '../world/rivers/RiverWorld';
import type { BuildingManager } from './BuildingManager';
import { BAY_EAVE_Y, BAY_FOOTPRINT, HALF_SIZE } from './config/BuildingConstants';
import { GreenhouseRoofGenerator } from './GreenhouseRoofGenerator';
import { DEFAULT_ROOF_CONFIG } from './ProceduralRoofSystem';
import { solveRoofShape } from './RoofGeometry';
import { BuildingPieceType, isGlassRoofPiece, type BuiltPiece } from './types/BuildingTypes';

const ACTIVE_RADIUS = 25;
const ACTIVE_RADIUS_SQ = ACTIVE_RADIUS ** 2;
const SCAN_INTERVAL = 0.5;
const EMITTER_SPACING = 0.85;
const RAIN_THRESHOLD = 0.025;
const MAX_SPAWNS_PER_FRAME = 4;
const GRAVITY = 9.81;
/** Seconds of rain that soak a roof, and seconds it keeps dripping once the rain stops. */
const SOAK_TIME = 20;
const DRAIN_TIME = 180;
/** Share of drip spots on the ground that hollow out into a little pool once the roof is soaked. */
const POOL_SHARE = 0.45;
const POOL_WETNESS = 0.35;
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const RAY_FLAGS =
  RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
const TERRAIN_MEMBERSHIP = COLLISION_GROUPS.ENVIRONMENT | COLLISION_GROUPS.TERRAIN;
const isAboveGround = (collider: RAPIER.Collider) => (collider.collisionGroups() >>> 16) !== TERRAIN_MEMBERSHIP;

type DripEdge = [a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3];

/** The supported roof profiles have level eaves, all at the lowest height of the outline. */
function eaveEdges(outline: THREE.Vector3[], underside: (p: THREE.Vector3) => THREE.Vector3): DripEdge[] {
  let area = 0;
  let lowest = Infinity;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    area += a.x * b.z - b.x * a.z;
    lowest = Math.min(lowest, a.y);
  }
  const edges: DripEdge[] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    if (a.y - lowest > 1e-5 || b.y - lowest > 1e-5) continue;
    const out = new THREE.Vector3(b.z - a.z, 0, a.x - b.x).normalize().multiplyScalar(Math.sign(area));
    edges.push([underside(a), underside(b), out]);
  }
  return edges;
}

function roofEdges(piece: BuiltPiece): DripEdge[] {
  if (piece.roofConfig) {
    const cfg = { ...DEFAULT_ROOF_CONFIG, ...piece.roofConfig };
    if (isGlassRoofPiece(piece.type)) return GreenhouseRoofGenerator.dripEdges(cfg);
    const shape = solveRoofShape(cfg);
    const edges = eaveEdges(shape.outline, (p) => shape.under?.get(p) ?? p.clone().addScaledVector(DOWN, shape.drop));
    for (const { pts: [a, b, bottomB, bottomA], out } of shape.dormers?.fascia ?? []) {
      if (Math.abs(a.y - b.y) < 1e-5) edges.push([bottomA, bottomB, out]);
    }
    return edges;
  }
  if (piece.type === BuildingPieceType.WOOD_ROOF_26) {
    const y = -0.45 - 0.07, z = -HALF_SIZE - 0.06;
    return [[new THREE.Vector3(-HALF_SIZE, y, z), new THREE.Vector3(HALF_SIZE, y, z), new THREE.Vector3(0, 0, -1)]];
  }
  if (piece.type === BuildingPieceType.WOOD_WALL_WINDOW_BAY) {
    const outline = BAY_FOOTPRINT.map(([x, z]) => new THREE.Vector3(x, BAY_EAVE_Y, z));
    const edges = eaveEdges(outline, (p) => p);
    edges.pop(); // The closing edge is against the wall.
    return edges;
  }
  return [];
}

interface Emitter {
  origin: THREE.Vector3;
  nextDrop: number;
  surfaceVersion: number;
  groundY: number;
  solidY: number;
  distanceSq: number;
  /** Water gathers under this spot: after a good rain its drops splash. */
  pool: boolean;
}

interface Drop {
  emitter: Emitter | null;
  age: number;
  growTime: number;
  size: number;
}

/** One shared draw for nearby roof runoff, with cached collision queries per emitter. */
export class RoofDrips {
  private readonly mesh: THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly drops: Drop[] = [];
  private readonly active: Emitter[] = [];
  private emitters = new WeakMap<BuiltPiece, Emitter[]>();
  private count = 0;
  private rainTime = 0;
  /** 0..1 water still held by roofs (and, for the drip audio, by leaves). */
  private wet = 0;
  /** Told where each drop lands and on what. */
  public onLand: ((x: number, y: number, z: number, surface: 'water' | 'wood' | 'ground') => void) | null = null;
  private scanTimer = 0;
  private roofRevision = -1;
  private buildingRevision = -1;
  private terrainRevision = -1;
  private obstacleRevision = -1;
  private surfaceVersion = 0;
  private readyAtStep = 0;
  private readonly collisionGroups: number;
  private readonly transform = new THREE.Matrix4();
  private readonly colorDay = new THREE.Color(0xb3c9d5);
  private readonly colorNight = new THREE.Color(0x607d96);

  constructor(
    scene: THREE.Scene,
    private readonly buildings: BuildingManager,
    private readonly terrain: TerrainSystem,
    private readonly physics: PhysicsWorld,
    mobile: boolean,
  ) {
    const capacity = mobile ? 32 : 64;
    const geometry = new THREE.SphereGeometry(1, 5, 4);
    const material = new THREE.MeshBasicMaterial({ color: this.colorDay });
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < capacity; i++) this.drops.push({ emitter: null, age: 0, growTime: 0, size: 0 });
    this.collisionGroups = physics.packCollisionGroups(COLLISION_GROUPS.ENVIRONMENT, COLLISION_GROUPS.ENVIRONMENT);
    scene.add(this.mesh);
  }

  public get wetness(): number {
    return this.wet;
  }

  public update(dt: number, cameraPosition: THREE.Vector3, rain: number, night: number, inCave: boolean, obstacleRevision: number): void {
    const raining = rain > RAIN_THRESHOLD;
    this.wet = raining ? Math.min(1, this.wet + (dt * rain) / SOAK_TIME) : Math.max(0, this.wet - dt / DRAIN_TIME);
    // After the rain the eaves drain: drops come rarer and rarer
    const flow = raining ? rain : this.wet * this.wet * 0.1;
    if (inCave) {
      this.clear();
      this.scanTimer = 0;
      return;
    }
    if (flow <= 0.001 && this.count === 0) {
      this.scanTimer = 0;
      return;
    }
    if (this.roofRevision !== this.buildings.roofMapRevision) {
      this.roofRevision = this.buildings.roofMapRevision;
      this.emitters = new WeakMap();
      this.active.length = 0;
      this.clear();
      this.scanTimer = 0;
    }
    if (this.buildingRevision !== this.buildings.revision || this.terrainRevision !== this.terrain.revision || this.obstacleRevision !== obstacleRevision) {
      this.buildingRevision = this.buildings.revision;
      this.terrainRevision = this.terrain.revision;
      this.obstacleRevision = obstacleRevision;
      this.surfaceVersion++;
      // Modified colliders enter Rapier's query index on the next successful physics step.
      this.readyAtStep = this.physics.stepCount + 1;
      // Discard drops in flight so no impact uses the old collision height.
      this.clear();
    }

    this.scanTimer -= dt;
    if (flow > 0.001) {
      this.rainTime += dt * flow;
      if (this.scanTimer <= 0) this.scan(cameraPosition);
      if (this.physics.stepCount >= this.readyAtStep) this.spawn(cameraPosition);
    }

    let visible = 0;
    for (let i = this.count - 1; i >= 0; i--) {
      const drop = this.drops[i];
      const { origin, solidY, groundY } = drop.emitter!;
      drop.age += dt;
      const fallTime = Math.max(0, drop.age - drop.growTime);
      const surfaceY = riverWorld.waterLevelAt(origin.x, origin.z);
      const y = origin.y - 0.5 * GRAVITY * fallTime * fallTime;
      const size = drop.size * Math.min(1, drop.age / drop.growTime);
      const halfHeight = size * (1.15 + Math.min(4, fallTime * 5));
      if (y - halfHeight * 2 <= Math.max(solidY, surfaceY)) {
        const onWater = surfaceY > solidY && surfaceY < origin.y;
        const onGround = !onWater && solidY <= groundY + 0.025;
        const puddle = onGround && this.terrain.hasPuddleAt(origin.x, origin.z, this.terrain.getTile(Math.floor(origin.x), Math.floor(origin.z)));
        this.onLand?.(origin.x, onWater ? surfaceY : solidY, origin.z, onWater || puddle || (onGround && drop.emitter!.pool && this.wet > POOL_WETNESS) ? 'water' : onGround ? 'ground' : 'wood');
        if (onWater) {
          emitWaterRipple(origin.x, origin.z, 0.25, 0.42, 0.55);
        } else if (puddle) {
          emitWaterRipple(origin.x, origin.z, 0.18, 0.28, 0.4);
        }
        this.drops[i] = this.drops[--this.count];
        this.drops[this.count] = drop;
        drop.emitter = null;
        continue;
      }
      this.transform.makeScale(size, halfHeight, size).setPosition(origin.x, y - halfHeight, origin.z);
      this.mesh.setMatrixAt(visible++, this.transform);
    }
    this.mesh.count = visible;
    this.mesh.visible = visible > 0;
    if (visible > 0) {
      this.mesh.material.color.copy(this.colorDay).lerp(this.colorNight, night);
      this.mesh.instanceMatrix.clearUpdateRanges();
      this.mesh.instanceMatrix.addUpdateRange(0, visible * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private scan(cameraPosition: THREE.Vector3): void {
    this.scanTimer = SCAN_INTERVAL;
    this.active.length = 0;
    for (const piece of this.buildings.getPiecesTouchingRadius(cameraPosition, ACTIVE_RADIUS + 2)) {
      let emitters = this.emitters.get(piece);
      if (!emitters) {
        emitters = [];
        for (const [a, b, out] of roofEdges(piece)) {
          const length = a.distanceTo(b);
          if (length < 0.12) continue;
          const stations = Math.ceil(length / EMITTER_SPACING);
          for (let i = 0; i < stations; i++) {
            const origin = a.clone().lerp(b, (i + THREE.MathUtils.randFloat(0.2, 0.8)) / stations)
              .addScaledVector(out, 0.03).addScaledVector(UP, 0.015)
              .applyQuaternion(piece.quaternion).add(piece.position);
            emitters.push({ origin, nextDrop: this.rainTime + Math.random() * 1.25, surfaceVersion: -1, groundY: 0, solidY: 0, distanceSq: 0, pool: Math.random() < POOL_SHARE });
          }
        }
        this.emitters.set(piece, emitters);
      }
      for (const emitter of emitters) {
        emitter.distanceSq = emitter.origin.distanceToSquared(cameraPosition);
        if (emitter.distanceSq <= ACTIVE_RADIUS_SQ) this.active.push(emitter);
      }
    }
    this.active.sort((a, b) => a.distanceSq - b.distanceSq);
  }

  private spawn(cameraPosition: THREE.Vector3): void {
    let budget = MAX_SPAWNS_PER_FRAME;
    for (const emitter of this.active) {
      if (this.count === this.drops.length || budget === 0) break;
      const { origin } = emitter;
      if (emitter.nextDrop > this.rainTime || origin.distanceToSquared(cameraPosition) > ACTIVE_RADIUS_SQ) continue;
      emitter.nextDrop = this.rainTime + THREE.MathUtils.randFloat(0.7, 2.5);
      budget--;
      if (emitter.surfaceVersion !== this.surfaceVersion) this.sampleSurface(emitter);
      if (origin.y - Math.max(emitter.solidY, riverWorld.waterLevelAt(origin.x, origin.z)) < 0.09) continue;
      const drop = this.drops[this.count++];
      drop.emitter = emitter;
      drop.age = 0;
      drop.growTime = THREE.MathUtils.randFloat(0.16, 0.38);
      drop.size = THREE.MathUtils.randFloat(0.014, 0.023);
    }
  }

  private sampleSurface(emitter: Emitter): void {
    const { origin } = emitter;
    emitter.groundY = this.terrain.getHeight(origin.x, origin.z);
    const depth = origin.y - emitter.groundY;
    const hit = depth > 0
      ? this.physics.castRay(origin, DOWN, depth, true, RAY_FLAGS, this.collisionGroups, undefined, isAboveGround)
      : null;
    emitter.solidY = hit ? origin.y - hit.timeOfImpact : emitter.groundY;
    emitter.surfaceVersion = this.surfaceVersion;
  }

  private clear(): void {
    while (this.count > 0) this.drops[--this.count].emitter = null;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}

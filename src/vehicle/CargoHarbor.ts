import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { audioEngine } from '../audio/AudioEngine';
import { COLLISION_GROUPS } from '../config/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { emitWaterRipple } from '../scene/WaterDetails';
import type { BridgeSystem } from '../world/BridgeSystem';
import type { MovingSearchlight } from '../world/NightLighting';
import { BRIDGE_LANDING_LIFT, MAX_BRIDGES, PIER_DEFAULTS, bridgeSpan, type BridgeDef } from '../world/BridgeTypes';
import { pierOverlaps } from '../world/PierEdges';
import type { TerrainSystem } from '../world/TerrainSystem';
import { worldSettings } from '../world/WorldSettings';
import { CargoShipModel, SHIP_CRATES, SHIP_DRAUGHT, SHIP_HALF_LENGTH, SHIP_HALF_WIDTH, type CargoShipAsset } from './CargoShipModel';

export const HARBOR_PIER_ID = 'bridge_harbor';
/** Items the ship takes on one trip, and what it pays over the mailbox shop's price. */
export const SHIP_CAPACITY = 120;
export const SHIP_PRICE_BONUS = 1.2;

/** Flat east shore by the village: the bank drops straight into deep water. */
const PIER_SITE = { ax: 203, bx: 212, z: 38, width: 3, deck: 1.1 };

const MAX_SPEED = 5.5;
const ACCEL = 0.14;
const AWAY_SECONDS = 60;
/** Gap between the fenders and the pier. */
const BERTH_GAP = 0.1;
const ITEMS_PER_CRATE = SHIP_CAPACITY / SHIP_CRATES;

export type ShipPhase = 'moored' | 'leaving' | 'away' | 'arriving';

export interface HarborSave {
  phase: ShipPhase;
  /** Metres sailed from the berth. */
  distance: number;
  /** Seconds until the ship heads back (while away). */
  timer: number;
  cargo: Record<string, number>;
  /** Coins the ship brings (or still holds) for its last cargo. */
  earnings: number;
}

const PHASES: readonly string[] = ['moored', 'leaving', 'away', 'arriving'];

export function isHarborSave(value: unknown): value is HarborSave {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const amount = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  return PHASES.includes(String(v.phase)) && amount(v.distance) && amount(v.timer) && amount(v.earnings) &&
    typeof v.cargo === 'object' && v.cargo !== null && !Array.isArray(v.cargo) && Object.values(v.cargo).every(amount);
}

interface Lane {
  berth: THREE.Vector2;
  /** Along the pier edge (the ship's heading at the berth) and out to sea. */
  along: THREE.Vector2;
  out: THREE.Vector2;
}

/** Bezier lane along the pier edge that bends out to sea; `u` 0..1, x along, y out. */
function lanePoint(u: number, target: THREE.Vector2): THREE.Vector2 {
  const v = 1 - u;
  return target.set(3 * v * v * u * 60 + 3 * v * u * u * 120 + u ** 3 * 150, u ** 3 * 300);
}

/** Lane length table: distance from the berth -> `u`. */
const LANE_STEPS = 128;
const laneDistance = new Float32Array(LANE_STEPS + 1);
{
  const a = new THREE.Vector2(), b = new THREE.Vector2();
  lanePoint(0, a);
  for (let i = 1; i <= LANE_STEPS; i++) {
    lanePoint(i / LANE_STEPS, b);
    laneDistance[i] = laneDistance[i - 1] + a.distanceTo(b);
    a.copy(b);
  }
}
export const LANE_LENGTH = laneDistance[LANE_STEPS];

function laneU(distance: number): number {
  const d = Math.min(LANE_LENGTH, Math.max(0, distance));
  let i = 1;
  while (i < LANE_STEPS && laneDistance[i] < d) i++;
  return (i - 1 + (d - laneDistance[i - 1]) / (laneDistance[i] - laneDistance[i - 1])) / LANE_STEPS;
}

export interface HarborFrame {
  night: number;
  player: THREE.Vector3;
  boat: THREE.Vector3;
  camera: THREE.Vector3;
}

/**
 * The cargo ship and its T-shaped pier. The ship lies alongside the pier head, takes crops and other
 * goods, sails off to sell them and comes back with the coins. The pier is an ordinary bridge the
 * editor can move or delete: the berth follows it, and without a usable berth the ship stays away.
 */
export class CargoHarbor {
  public readonly model: CargoShipModel;
  public phase: ShipPhase = 'moored';
  public onNotify: (key: 'arrived' | 'aboard' | 'blocked', coins: number) => void = () => {};
  /** Hands coins to the player; returns how many fitted in the purse. */
  public pay: (coins: number) => number = () => 0;
  /** Bumped on every change the panel or a prompt shows. */
  public revision = 0;
  private readonly body: RAPIER.RigidBody;
  private readonly cargo = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private earnings = 0;
  private distance = 0;
  private speed = 0;
  private timer = 0;
  private yaw = 0;
  private elapsed = 0;
  private rippleTimer = 0;
  private lane: Lane | null = null;
  private laneKey = '';
  private readonly position = new THREE.Vector3();
  private enabled = true;
  private warned = false;

  constructor(
    scene: THREE.Scene,
    private readonly physics: PhysicsWorld,
    private readonly terrain: TerrainSystem,
    private readonly bridges: BridgeSystem,
    asset: CargoShipAsset,
  ) {
    this.model = new CargoShipModel(asset);
    scene.add(this.model.group);
    const { rapier, world } = physics;
    this.body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased());
    this.body.userData = { isVehicle: true, type: 'ship' };
    const geometry = this.model.hullGeometry;
    // The real shape, so the player can climb over the rail and walk the deck
    world.createCollider(
      rapier.ColliderDesc.trimesh(new Float32Array(geometry.getAttribute('position').array), new Uint32Array(geometry.index!.array))
        .setFriction(0.8)
        .setCollisionGroups(physics.packCollisionGroups(
          COLLISION_GROUPS.DYNAMIC_PROPS, COLLISION_GROUPS.DYNAMIC_PROPS | COLLISION_GROUPS.CHARACTER)),
      this.body,
    );
    this.refreshLane();
    this.place(true);
  }

  // ---------------------------------------------------------------- pier

  /** Builds the default pier in worlds that never had a harbour. */
  public ensurePier(): void {
    if (this.bridges.get(HARBOR_PIER_ID)) return;
    const { ax, bx, z, width, deck } = PIER_SITE;
    // The landing clears the ground across its whole width
    const ground = Math.max(...[-0.5, -0.25, 0, 0.25, 0.5].map((side) => this.terrain.getHeight(ax, z + side * width)));
    const level = worldSettings.waterLevel;
    // The shore was reshaped or flooded: leave the player's own landscape alone
    if (ground < level + 0.5 || ground > level + 5 || this.terrain.getHeight(bx, z) > level) return;
    const def: BridgeDef = {
      ...PIER_DEFAULTS, id: HARBOR_PIER_ID, width,
      a: { x: ax, y: ground + BRIDGE_LANDING_LIFT, z },
      b: { x: bx, y: level + deck, z },
      platform: { overhang: 5.2, depth: 3.5 },
    };
    const others = this.bridges.serialize();
    if (others.length >= MAX_BRIDGES || others.some((other) => other.kind && pierOverlaps(def, other))) return;
    this.bridges.set(def.id, def);
  }

  private refreshLane(): void {
    const key = `${this.bridges.revision}|${this.terrain.revision}|${worldSettings.waterLevel}`;
    if (key === this.laneKey) return;
    this.laneKey = key;
    this.lane = null;
    const def = this.bridges.get(HARBOR_PIER_ID);
    if (!def) return;
    const span = bridgeSpan(def.a, def.b);
    const out = new THREE.Vector2((def.b.x - def.a.x) / span, (def.b.z - def.a.z) / span);
    const reach = (def.platform?.depth ?? 0) + SHIP_HALF_WIDTH + BERTH_GAP;
    const lane: Lane = {
      out, along: new THREE.Vector2(-out.y, out.x),
      berth: new THREE.Vector2(def.b.x, def.b.z).addScaledVector(out, reach),
    };
    const p = new THREE.Vector2();
    const depth = worldSettings.waterLevel - SHIP_DRAUGHT - 0.3;
    const clear = (along: number, away: number) => {
      const x = lane.berth.x + lane.along.x * along + lane.out.x * away;
      const z = lane.berth.y + lane.along.y * along + lane.out.y * away;
      return !this.terrain.isInside(x, z) || this.terrain.getHeight(x, z) < depth;
    };
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 48; i++) {
        lanePoint(i / 48, p);
        for (const beam of [-SHIP_HALF_WIDTH, SHIP_HALF_WIDTH]) if (!clear(p.x * side, p.y + beam)) return;
      }
    }
    this.lane = lane;
  }

  // ---------------------------------------------------------------- cargo

  /** The ship lies at a usable berth, ready to load. */
  public get moored(): boolean {
    return this.phase === 'moored' && !!this.lane;
  }

  public get loaded(): number {
    let n = 0;
    for (const amount of this.cargo.values()) n += amount;
    return n;
  }

  public list(): { itemId: string; amount: number }[] {
    return [...this.cargo].map(([itemId, amount]) => ({ itemId, amount }));
  }

  /** Takes up to `n` aboard; returns how many fitted. */
  public load(itemId: string, n: number): number {
    const add = this.moored ? Math.min(Math.floor(n), SHIP_CAPACITY - this.loaded) : 0;
    if (add <= 0) return 0;
    this.cargo.set(itemId, (this.cargo.get(itemId) ?? 0) + add);
    this.changed();
    return add;
  }

  public unload(itemId: string, n: number): number {
    const have = this.cargo.get(itemId) ?? 0;
    const off = this.moored ? Math.min(Math.floor(n), have) : 0;
    if (off <= 0) return 0;
    if (off === have) this.cargo.delete(itemId);
    else this.cargo.set(itemId, have - off);
    this.changed();
    return off;
  }

  /** Casts off with the cargo aboard; `earnings` coins come back with the ship. */
  public depart(earnings: number, player: THREE.Vector3): boolean {
    if (!this.moored || this.loaded === 0) return false;
    if (this.isAboard(player)) {
      this.onNotify('aboard', 0);
      return false;
    }
    this.phase = 'leaving';
    this.earnings += Math.max(0, Math.round(earnings));
    this.speed = 0;
    this.model.setCrates(this.crateCount, true);
    audioEngine.at(this.position, 25).playShipHorn();
    this.changed();
    return true;
  }

  private get crateCount(): number {
    return Math.ceil(this.loaded / ITEMS_PER_CRATE);
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    if (this.phase === 'moored') this.model.setCrates(this.crateCount);
    this.revision++;
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- places

  public getPosition(target = new THREE.Vector3()): THREE.Vector3 {
    return target.copy(this.position);
  }

  /** The ship is somewhere on the water in view (not over the horizon). */
  public get visible(): boolean {
    return this.model.group.visible;
  }

  private toLocal(p: THREE.Vector3): { x: number; z: number } {
    const dx = p.x - this.position.x, dz = p.z - this.position.z;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
  }

  private isAboard(p: THREE.Vector3): boolean {
    const { x, z } = this.toLocal(p);
    return this.visible && Math.abs(x) < SHIP_HALF_WIDTH && Math.abs(z) < SHIP_HALF_LENGTH + 0.2 && p.y > this.position.y;
  }

  /** The spot at the ship's side nearest the player, when close enough to use it from the pier or the deck. */
  public accessPoint(player: THREE.Vector3): THREE.Vector3 | null {
    if (!this.lane || (this.phase === 'moored' && !this.visible)) return null;
    const { berth, along } = this.lane;
    const dx = player.x - berth.x, dz = player.z - berth.y;
    const a = dx * along.x + dz * along.y;
    const o = dx * this.lane.out.x + dz * this.lane.out.y;
    if (Math.abs(a) > SHIP_HALF_LENGTH || o > SHIP_HALF_WIDTH || o < -SHIP_HALF_WIDTH - 2.4) return null;
    if (player.y < worldSettings.waterLevel + 0.6 || player.y > worldSettings.waterLevel + 6) return null;
    const side = Math.max(-SHIP_HALF_WIDTH, o);
    return new THREE.Vector3(berth.x + along.x * a + this.lane.out.x * side, player.y, berth.y + along.y * a + this.lane.out.y * side);
  }

  /** Seconds until the ship is back at its berth. */
  public get secondsToReturn(): number {
    const trip = (metres: number) => {
      const ramp = MAX_SPEED ** 2 / (2 * ACCEL);
      return metres > ramp ? (metres - ramp) / MAX_SPEED + MAX_SPEED / ACCEL : Math.sqrt(2 * metres / ACCEL);
    };
    if (this.phase === 'moored') return 0;
    if (this.phase === 'arriving') return trip(this.distance);
    if (this.phase === 'away') return this.timer + trip(LANE_LENGTH);
    return trip(LANE_LENGTH) - trip(this.distance) + AWAY_SECONDS + trip(LANE_LENGTH);
  }

  // ---------------------------------------------------------------- sailing

  private advance(dt: number, blocked: boolean): void {
    if (this.phase === 'away') {
      this.timer -= dt;
      if (this.timer > 0 || !this.lane) return;
      this.phase = 'arriving';
      this.distance = LANE_LENGTH;
      this.revision++;
      return;
    }
    if (this.phase === 'moored') return;
    // The same speed law both ways: slow by the pier, cruising in open water
    const allowed = blocked ? 0 : Math.min(MAX_SPEED, 0.12 + Math.sqrt(2 * ACCEL * this.distance));
    this.speed = allowed < this.speed ? Math.max(allowed, this.speed - (blocked ? 1.2 : 1) * dt) : Math.min(allowed, this.speed + 0.4 * dt);
    if (this.phase === 'leaving') {
      this.distance += this.speed * dt;
      if (this.distance < LANE_LENGTH) return;
      this.distance = LANE_LENGTH;
      this.phase = 'away';
      this.timer = AWAY_SECONDS;
      this.cargo.clear();
      this.model.setCrates(0, true);
      this.changed();
      return;
    }
    this.distance -= this.speed * dt;
    if (this.distance > 0) return;
    this.moor();
    audioEngine.at(this.position, 25).playShipHorn();
  }

  private moor(): void {
    this.distance = 0;
    this.speed = 0;
    this.phase = 'moored';
    const coins = this.earnings;
    this.settle();
    this.onNotify('arrived', coins);
    this.changed();
  }

  /** Pays out what fits in the purse; the rest waits aboard. */
  private settle(): void {
    if (this.earnings > 0) this.earnings = Math.max(0, this.earnings - this.pay(this.earnings));
  }

  /** Sleeping: the voyage goes on. */
  public fastForward(seconds: number): void {
    if (this.phase === 'moored' || !this.lane) return;
    if (seconds >= this.secondsToReturn) {
      this.cargo.clear();
      this.moor();
    } else {
      for (let t = 0; t < seconds; t += 0.25) this.advance(0.25, false);
    }
    this.place(true);
  }

  /** Before physics.step(). */
  public update(dt: number, frame: HarborFrame): void {
    this.elapsed += dt;
    this.refreshLane();
    if (dt > 0) {
      const blocked = this.boatAhead(frame.boat);
      if (blocked && !this.warned) this.onNotify('blocked', 0);
      this.warned = blocked;
      this.advance(dt, blocked);
      if (this.phase === 'moored') this.settle();
    }
    this.place(false);
    if (this.speed > 0.4 && this.visible && frame.camera.distanceToSquared(this.position) < 80 * 80) this.ripple(dt);
    this.model.animate(dt, this.elapsed, this.speed, frame.night);
  }

  /** The searchlight's beam for the night lighting; null by day and while the ship is away. */
  public updateSearchlight(night: number): MovingSearchlight | null {
    return this.visible ? this.model.updateSearchlight(night) : null;
  }

  /** The player's motorboat lies in the way: stop instead of running it over. */
  private boatAhead(boat: THREE.Vector3): boolean {
    if (this.phase !== 'arriving' && this.phase !== 'leaving') return false;
    const { x, z } = this.toLocal(boat);
    return Math.abs(x) < SHIP_HALF_WIDTH + 1.6 && z > 0 && z < SHIP_HALF_LENGTH + 5 + this.speed * 3;
  }

  private ripple(dt: number): void {
    this.rippleTimer -= dt;
    if (this.rippleTimer > 0) return;
    this.rippleTimer = 0.3;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    for (const z of [5.4, -6.2]) {
      emitWaterRipple(this.position.x + sin * z, this.position.z + cos * z, 0.35 + this.speed * 0.1, 3);
    }
  }

  private place(teleport: boolean): void {
    const { lane } = this;
    const visible = !!lane && this.phase !== 'away';
    this.model.group.visible = visible;
    if (visible !== this.enabled) {
      this.enabled = visible;
      this.body.setEnabled(visible);
      teleport = true;
    }
    if (!lane) return;
    const side = this.phase === 'arriving' ? -1 : 1;
    const u = laneU(this.distance), eps = 1e-3;
    const p = lanePoint(u, new THREE.Vector2());
    const from = lanePoint(Math.max(0, u - eps), new THREE.Vector2());
    const to = lanePoint(Math.min(1, u + eps), new THREE.Vector2()).sub(from);
    // Coming in runs the mirrored lane backwards, so the ship always sails bow first
    const ta = to.x, to2 = to.y * side;
    this.position.set(
      lane.berth.x + lane.along.x * p.x * side + lane.out.x * p.y,
      worldSettings.waterLevel,
      lane.berth.y + lane.along.y * p.x * side + lane.out.y * p.y,
    );
    this.yaw = Math.atan2(lane.along.x * ta + lane.out.x * to2, lane.along.y * ta + lane.out.y * to2);

    const t = this.elapsed;
    this.model.group.position.copy(this.position);
    this.model.group.rotation.y = this.yaw;
    this.model.body.position.y = Math.sin(t * 0.9) * 0.025;
    this.model.body.rotation.set(Math.sin(t * 0.7) * 0.005 - this.speed * 0.002, 0, Math.sin(t * 0.8 + 1) * 0.009);
    const half = this.yaw / 2;
    const rotation = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    if (teleport) {
      this.body.setTranslation(this.position, true);
      this.body.setRotation(rotation, true);
    } else {
      this.body.setNextKinematicTranslation(this.position);
      this.body.setNextKinematicRotation(rotation);
    }
  }

  // ---------------------------------------------------------------- saves

  public serialize(): HarborSave {
    return {
      phase: this.phase, distance: +this.distance.toFixed(2), timer: +this.timer.toFixed(1),
      cargo: Object.fromEntries(this.cargo), earnings: this.earnings,
    };
  }

  /** After the bridges were restored. Worlds saved before the harbour get the pier once. */
  public deserialize(data?: HarborSave): void {
    if (!data) this.ensurePier();
    this.phase = data?.phase ?? 'moored';
    this.distance = this.phase === 'moored' ? 0 : Math.min(LANE_LENGTH, data?.distance ?? 0);
    this.timer = data?.timer ?? 0;
    this.earnings = Math.round(data?.earnings ?? 0);
    this.speed = 0;
    this.cargo.clear();
    let room = SHIP_CAPACITY;
    for (const [id, amount] of Object.entries(data?.cargo ?? {})) {
      const n = Math.min(room, Math.floor(amount));
      if (n > 0) this.cargo.set(id, n);
      room -= Math.max(0, n);
    }
    this.changed();
    this.model.setCrates(this.crateCount, true);
    this.refreshLane();
    this.place(true);
  }

  public dispose(): void {
    this.model.dispose();
  }
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld, NPC_GHOST_COLLIDERS } from '../physics/PhysicsWorld';
import { CharacterModel } from '../character/CharacterModel';
import { appearanceSeed, residentAppearance } from '../character/CharacterAppearance';
import { CHARACTER_CONFIG, COLLISION_GROUPS, WATER_PHYSICS_CONFIG } from '../config/constants';
import { GridNavigator, NavDoor, PathPoint } from '../navigation/GridNavigator';
import { emitWaterRipple } from '../scene/WaterDetails';
import { riverWorld } from '../world/rivers/RiverWorld';
import { npcSwimDepth, npcSwimFeet, npcWaterLevel } from './NPCWater';
import type { NpcAnimationView } from './NpcAnimationView';
import { NpcTraffic, TrafficAgent, TrafficContact } from './NpcTraffic';

/** How villagers use doors (BuildingManager behind it). */
export interface DoorControl {
  isOpen(id: string): boolean;
  toggle(id: string, from: THREE.Vector3): void;
}

export const NPC_FEET = CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT + CHARACTER_CONFIG.CAPSULE_RADIUS;
export const NPC_WALK = 4.2;
export const NPC_RUN = 6.6;
/** NPC separation is shared by route agents and controllers through NpcTraffic. */
const NPC_COLLIDERS = new Set<number>();
// ...and through open door leaves (see NPC_GHOST_COLLIDERS)
const notNpc = (c: RAPIER.Collider): boolean => !NPC_COLLIDERS.has(c.handle) && !NPC_GHOST_COLLIDERS.has(c.handle);
/** Everything but the player: villagers never block or shove the player, nor the other way round. */
const NPC_FILTER = 0xffff & ~COLLISION_GROUPS.CHARACTER;

/** Re-plan when the goal moved this far from the last planned one (m)... */
const REPLAN_MOVE = 1.2;
/** Searches in a row allowed to return nothing while looking for the way to another floor. */
const SEARCH_TRIES = 40;
/** ...but not more often than this (s). */
const REPLAN_MIN_INTERVAL = 0.35;

/**
 * A villager body: a kinematic Rapier character controller (autostep for stairs, snap to
 * ground, slides along walls) steered along paths from GridNavigator, opening doors on the way.
 * Planning is event-driven, not per frame: only when the goal moved enough, the path ran out, or the
 * agent got stuck. When stuck it forgets the cached cells around itself (the world may have
 * changed) and re-plans. Subclasses decide where to go (`drive`).
 */
export class NPCAgent {
  /**
   * Set by the engine: one of this villager's feet planted (from the walk / run clip, like the
   * player's). The engine culls by distance before asking for the ground (`groundUnder`).
   */
  public static onFootstep: ((intensity: number, agent: NPCAgent) => void) | null = null;
  public readonly model: CharacterModel;
  public readonly name: string;
  public animationView: NpcAnimationView | null = null;
  private poseInterval: number | null = null;
  /** Debug: draws the current path when enabled. */
  public debugLine: THREE.Line | null = null;
  /**
   * Shared planning budget: returns false when another agent already planned this frame, so a crowd
   * never runs several A* searches in one frame (the agent keeps walking and asks again next frame).
   */
  public planGate: (() => boolean) | null = null;
  /** A* node budget per search (smaller for agents that only make short trips). */
  protected planNodes = 2500;
  /** Physics cell samples per search (uncached ground); fewer = cheaper searches, more of them partial. */
  protected planSamples = 160;
  /** A partial plan is continued this long after it was made (s), walking it meanwhile. */
  protected partialRetry = 0.05;

  private readonly controller?: {
    body: RAPIER.RigidBody;
    collider: RAPIER.Collider;
    kcc: RAPIER.KinematicCharacterController;
  };
  private readonly routePosition = new THREE.Vector3();
  private readonly traffic: NpcTraffic;
  private readonly trafficAgent: TrafficAgent;
  private readonly trafficStep = new THREE.Vector3();
  private readonly bypassDirection = new THREE.Vector3();
  private bypassClearTime = 0;
  private bypassSide = 1;
  private readonly trafficContact: TrafficContact = {};
  private readonly retreatHeading = new THREE.Vector3();
  private readonly pullout = new THREE.Vector3();
  private pullingAside = false;
  private pulloutWait = 0;
  private blockedByTraffic = 0;
  protected trafficWait = 0;
  private yielding = false;
  /** Controller query groups: the player's capsule is not an obstacle. */
  private readonly moveGroups: number;
  protected path: PathPoint[] = [];
  protected pathIndex = 0;
  protected stuckTime = 0;
  private searchTries = 0;
  protected speed = 0;
  /** Doors it opened itself, closed again once everyone has walked away. */
  private openedDoors = new Map<string, NavDoor>();
  private lastGoal = new THREE.Vector3(Infinity, 0, Infinity);
  private replanTimer = 0;
  /** The last plan stopped at the sample budget: finish planning a few frames later. */
  private partial = false;
  private vy = 0;
  protected grounded = false;
  protected isSwimming = false;
  private swimTime = 0;
  private rippleTime = 0;
  /** Drawn height of the body: eases up over steps instead of popping (null = not placed yet). */
  private visualY: number | null = null;
  /** Walking speed the animation sees: smoothed, so a one-frame snag doesn't flick it to idle. */
  private animSpeed = 0;

  /** Dresses the model in the layered look (skin, clothing atlas, hairstyle) chosen by seed. */
  protected applyAppearance(seed: number, feminine = false): void {
    void this.model.setAppearance(residentAppearance(seed, feminine))
      .catch((error) => console.warn(`[NPC] ${this.name}: appearance failed:`, error));
  }

  protected static readonly _v = new THREE.Vector3();
  private static readonly _feet = new THREE.Vector3();
  private static readonly _dir = new THREE.Vector3();
  private static readonly _swimVelocity = new THREE.Vector3();

  constructor(
    protected readonly physics: PhysicsWorld,
    protected readonly scene: THREE.Scene,
    protected readonly nav: GridNavigator,
    spawn: THREE.Vector3,
    name: string,
    protected readonly doors: DoorControl | null = null,
    color = 0xd8e8ff,
    movement: 'controller' | 'route' = 'controller',
    traffic = NpcTraffic.for(nav)
  ) {
    this.name = name;
    this.model = new CharacterModel(color);
    this.applyAppearance(appearanceSeed(name));
    scene.add(this.model.group);
    this.model.onFootstep = (intensity) => NPCAgent.onFootstep?.(intensity, this);

    this.moveGroups = physics.packCollisionGroups(COLLISION_GROUPS.DYNAMIC_PROPS, NPC_FILTER);
    this.routePosition.set(spawn.x, spawn.y + NPC_FEET, spawn.z);
    this.traffic = traffic;
    this.trafficAgent = this.traffic.add(this.routePosition);
    this.model.group.position.copy(this.routePosition);
    if (movement === 'route') return;

    const rapier = physics.rapier;
    const body = physics.world.createRigidBody(
      rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + NPC_FEET + 0.05, spawn.z)
    );
    const collider = physics.world.createCollider(
      rapier.ColliderDesc.capsule(CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT, CHARACTER_CONFIG.CAPSULE_RADIUS).setCollisionGroups(
        physics.packCollisionGroups(COLLISION_GROUPS.DYNAMIC_PROPS, NPC_FILTER)
      ),
      body
    );
    NPC_COLLIDERS.add(collider.handle);
    const kcc = physics.world.createCharacterController(0.02);
    kcc.enableAutostep(0.45, 0.15, true);
    kcc.enableSnapToGround(0.4);
    kcc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    kcc.setMinSlopeSlideAngle((60 * Math.PI) / 180);
    kcc.setApplyImpulsesToDynamicBodies(false);
    this.controller = { body, collider, kcc };
  }

  /** Capsule centre. */
  public getPosition(target = new THREE.Vector3()): THREE.Vector3 {
    const t = this.controller?.body.translation() ?? this.routePosition;
    return target.set(t.x, t.y, t.z);
  }

  /** Point on the ground under the capsule. */
  public getFeet(target = new THREE.Vector3()): THREE.Vector3 {
    const t = this.controller?.body.translation() ?? this.routePosition;
    return target.set(t.x, t.y - NPC_FEET, t.z);
  }

  /**
   * One movement step toward `goal` (feet level; null stands still) at `targetSpeed`.
   * `other` is where the player is: doors this agent opened stay open while they are close to one.
   * `look` is faced while standing (null keeps the current facing).
   */
  protected drive(dt: number, goal: THREE.Vector3 | null, targetSpeed: number, other: THREE.Vector3, look: THREE.Vector3 | null = null): void {
    const pos = this.getPosition(NPCAgent._v);
    if (!this.controller) {
      this.driveRoute(dt, goal, targetSpeed, other, look);
      return;
    }
    this.yielding = false;
    this.traffic.move(this.trafficAgent, pos.x, pos.y, pos.z);
    const { body, kcc, collider } = this.controller;
    const level = npcWaterLevel(pos.x, pos.y, pos.z);
    this.updateSwimming(pos, level);
    let moveX = 0;
    let moveZ = 0;
    if (goal) {
      const dir = this.steer(pos, goal, dt);
      if (dir) {
        moveX = dir.x;
        moveZ = dir.z;
      } else {
        targetSpeed = 0;
      }
    } else {
      targetSpeed = 0;
      this.clearPath();
    }

    this.updateDoors(pos, other);

    if (this.isSwimming && targetSpeed > 0) {
      const water = WATER_PHYSICS_CONFIG;
      const sprinting = targetSpeed > NPC_WALK + 0.5;
      const pace = targetSpeed / (sprinting ? NPC_RUN : NPC_WALK);
      const ratio = sprinting ? water.SWIM_SPRINT_SPEED_RATIO : water.SWIM_WALK_SPEED_RATIO;
      targetSpeed = pace * water.SWIM_BASE_SPEED * ratio;
    }

    // Standing on the ground with nowhere to go: no controller query (most of a crowd, most of the time)
    if (targetSpeed === 0 && this.speed === 0 && this.grounded && !this.isSwimming && this.stuckTime === 0) {
      this.traffic.followDoor(this.trafficAgent, undefined, false);
      this.trafficWait = 0;
      this.model.group.position.set(pos.x, this.smoothY(pos.y, dt), pos.z);
      this.animSpeed = 0;
      this.animate(dt, 0, look ? Math.atan2(look.x - pos.x, look.z - pos.z) : null);
      return;
    }

    // Accelerate / brake smoothly
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * (targetSpeed > this.speed ? 6 : 10));
    if (targetSpeed === 0 && this.speed < 0.05) this.speed = 0;

    if (this.isSwimming) {
      this.swimTime += dt;
      const water = WATER_PHYSICS_CONFIG;
      const bob = Math.sin(this.swimTime * 2.1) * 0.035;
      const lift = water.SWIM_GLIDE_LIFT * THREE.MathUtils.smoothstep(this.speed, 0.4, 2.5);
      const surfaceY = level - water.SWIM_SURFACE_OFFSET + lift + bob;
      const targetVy = THREE.MathUtils.clamp((surfaceY - pos.y) * 9, -3, 3);
      this.vy = THREE.MathUtils.lerp(this.vy, targetVy, 1 - Math.exp(-10 * dt));
    } else {
      this.vy = this.grounded ? -1 : Math.max(this.vy - 25 * dt, -30);
    }
    const wp = this.path[this.pathIndex];
    const travel = wp?.door ? Math.min(this.speed * dt, Math.hypot(wp.x - pos.x, wp.z - pos.z)) : this.speed * dt;
    const step = this.avoidTraffic(pos, moveX * travel, moveZ * travel, dt, wp);
    const desired = { x: step.x, y: this.vy * dt, z: step.z };
    kcc.computeColliderMovement(collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.moveGroups, notNpc);
    let m = kcc.computedMovement();
    this.grounded = !this.isSwimming && kcc.computedGrounded();
    // Autostep misses low edges like a floor slab's lip; when blocked, retry the move lifted by a step
    const wantXZ = Math.hypot(desired.x, desired.z);
    if (wantXZ > 0.02 && Math.hypot(m.x, m.z) < wantXZ * 0.25) {
      kcc.computeColliderMovement(collider, { x: desired.x, y: 0.2, z: desired.z }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.moveGroups, notNpc);
      const lifted = kcc.computedMovement();
      if (Math.hypot(lifted.x, lifted.z) > wantXZ * 0.5) m = lifted;
    }
    const fraction = this.traffic.fraction(this.trafficAgent, pos.x, pos.y, pos.z, m.x, m.y, m.z);
    if (fraction < 1) {
      this.yielding = true;
      m = { x: m.x * fraction, y: m.y, z: m.z * fraction };
    }
    this.trafficWait = this.yielding ? this.trafficWait + dt : 0;
    body.setNextKinematicTranslation({ x: pos.x + m.x, y: pos.y + m.y, z: pos.z + m.z });
    this.traffic.move(this.trafficAgent, pos.x + m.x, pos.y + m.y, pos.z + m.z);

    // Stuck: wanted to walk, barely moved
    const moved = Math.hypot(m.x, m.z);
    if (!this.yielding && wantXZ > 0.02 && moved < wantXZ * 0.25) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);
    if (this.stuckTime > 0.8 && this.path.length) {
      // The cache may be outdated (something was just built here): resample and re-plan
      this.nav.invalidateAround(pos, 2);
      this.path = [];
    }

    // Face movement, or `look` while standing
    const invDt = 1 / Math.max(dt, 1e-4);
    const hs = moved * invDt;
    let faceAngle: number | null = null;
    if (moved > 0.002) faceAngle = Math.atan2(m.x, m.z);
    else if (look && !this.yielding) faceAngle = Math.atan2(look.x - pos.x, look.z - pos.z);

    this.model.group.position.set(pos.x + m.x, this.smoothY(pos.y + m.y, dt), pos.z + m.z);
    // Blocked for a frame at a corner or a step: keeps the walk going instead of a hitch to idle
    this.animSpeed += (hs - this.animSpeed) * Math.min(1, dt * (hs > this.animSpeed ? 14 : 10));
    if (this.isSwimming) {
      NPCAgent._swimVelocity.set(m.x * invDt, 0, m.z * invDt);
      this.rippleTime -= dt;
      if (this.rippleTime <= 0 && pos.distanceToSquared(other) < 25 * 25 &&
          Number.isNaN(riverWorld.caveLevelAt(pos.x, pos.y, pos.z))) {
        const moving = this.animSpeed > 0.5;
        emitWaterRipple(pos.x + m.x, pos.z + m.z, moving ? 0.45 : 0.25, moving ? 2.3 : 1.4);
        this.rippleTime = moving ? WATER_PHYSICS_CONFIG.SWIM_STROKE_RIPPLE_INTERVAL : 1.3;
      }
    }
    this.animate(dt, this.animSpeed, faceAngle);
  }

  /**
   * The drawn height follows the body, but climbs a step (autostep, a curb, the lifted retry)
   * over a few frames: no little hop. Going down and big changes (teleports) follow at once.
   */
  private driveRoute(dt: number, goal: THREE.Vector3 | null, pace: number, other: THREE.Vector3, look: THREE.Vector3 | null): void {
    const p = this.routePosition;
    this.yielding = false;
    const startX = p.x, startZ = p.z;
    if (goal) this.updatePath(p, goal, dt);
    else this.clearPath();
    if (!this.path[this.pathIndex]) {
      this.resetRetreat();
      this.trafficAgent.headingX = this.trafficAgent.headingZ = 0;
    }
    this.traffic.followDoor(this.trafficAgent, this.path[this.pathIndex]?.door, !this.pathDone);
    this.updateDoors(p, other);
    if (this.isSwimming) pace *= WATER_PHYSICS_CONFIG.SWIM_BASE_SPEED * WATER_PHYSICS_CONFIG.SWIM_WALK_SPEED_RATIO / NPC_WALK;
    this.speed += (pace - this.speed) * Math.min(1, dt * 6);
    let remaining = this.speed * dt;
    while (remaining > 0 && this.pathIndex < this.path.length) {
      const wp = this.path[this.pathIndex];
      const dx = wp.x - p.x, dz = wp.z - p.z;
      const distance = Math.hypot(dx, dz);
      const step = Math.min(remaining, distance);
      const t = distance > 0 ? step / distance : 1;
      const adjusted = this.avoidTraffic(p, dx * t, dz * t, dt, wp);
      const x = p.x + adjusted.x, z = p.z + adjusted.z;
      // A background step can cross several cells. Check the whole traversed segment
      // against current navigation data, including edits made since the route was planned.
      const door = wp.door ?? this.path[this.pathIndex - 1]?.door;
      if (this.yielding && adjusted.lengthSq() < 1e-10) break;
      const y = this.nav.routeHeight(p.x, p.z, p.y - NPC_FEET, x, z, door, this.yielding || wp.precise);
      if (!Number.isFinite(y)) {
        this.clearPath();
        this.replanTimer = 0;
        break;
      }
      const heightChange = y + NPC_FEET - p.y;
      const fraction = Math.abs(heightChange) < 0.0001 ? 1 :
        this.traffic.fraction(this.trafficAgent, p.x, p.y, p.z, adjusted.x, heightChange, adjusted.z);
      p.set(p.x + adjusted.x * fraction, p.y + (y + NPC_FEET - p.y) * fraction, p.z + adjusted.z * fraction);
      this.traffic.move(this.trafficAgent, p.x, p.y, p.z);
      if (fraction < 1 || this.yielding) {
        this.yielding = true;
        break;
      }
      remaining -= step;
      if (distance > step) break;
      this.pathIndex++;
    }
    this.trafficWait = this.yielding ? this.trafficWait + dt : 0;
    const dx = p.x - startX, dz = p.z - startZ;
    const moved = Math.hypot(dx, dz);
    if (moved > 0) {
      const water = npcWaterLevel(p.x, p.y, p.z);
      this.isSwimming = Math.abs(p.y - NPC_FEET - npcSwimFeet(water)) < 0.03;
    } else if (!this.yielding) this.speed = 0;
    this.grounded = !this.isSwimming;
    if (this.isSwimming) NPCAgent._swimVelocity.set(dx / dt, 0, dz / dt);
    this.model.group.position.set(p.x, this.smoothY(p.y, dt), p.z);
    const hs = moved / Math.max(dt, 0.0001);
    this.animSpeed += (hs - this.animSpeed) * Math.min(1, dt * (hs > this.animSpeed ? 14 : 10));
    this.animate(dt, this.animSpeed, moved > 0.002 ? Math.atan2(dx, dz) :
      look && !this.yielding ? Math.atan2(look.x - p.x, look.z - p.z) : null);
  }

  private avoidTraffic(pos: THREE.Vector3, dx: number, dz: number, dt: number, wp?: PathPoint): THREE.Vector3 {
    const step = this.trafficStep.set(dx, 0, dz);
    const door = wp?.door;
    this.traffic.followDoor(this.trafficAgent, door, !!wp);
    if (!wp || dx * dx + dz * dz < 1e-10) return step;
    const feet = pos.y - NPC_FEET;
    const distance = Math.hypot(dx, dz);
    const look = door ? distance : Math.min(0.85, Math.hypot(wp.x - pos.x, wp.z - pos.z));
    const scale = Math.max(1, look / distance);
    const headingX = dx / distance, headingZ = dz / distance;
    this.trafficAgent.headingX = headingX;
    this.trafficAgent.headingZ = headingZ;
    const ahead = this.traffic.fraction(this.trafficAgent, pos.x, pos.y, pos.z, dx * scale, 0, dz * scale, this.trafficContact);
    const clear = Math.min(1, ahead * scale);
    if (door) {
      this.resetRetreat();
      this.bypassDirection.set(0, 0, 0);
      this.bypassSide = 1;
      this.bypassClearTime = 0;
      const side = Math.sign((wp.x - door.x) * door.nx + (wp.z - door.z) * door.nz);
      const waitingSide = this.traffic.enter(this.trafficAgent, door, wp.doorExit ? side : -side, feet);
      if (waitingSide) {
        this.yielding = true;
        const depth = (pos.x - door.x) * door.nx + (pos.z - door.z) * door.nz;
        const lateral = (pos.x - door.x) * door.nz - (pos.z - door.z) * door.nx;
        const preferred = Math.abs(lateral) > 0.1 ? Math.sign(lateral) : waitingSide;
        for (const sign of [preferred, -preferred]) {
          const outward = waitingSide * Math.max(0.85, Math.abs(depth)) - depth;
          const across = sign * (door.half + 0.45) - lateral;
          step.set(door.nx * outward + door.nz * across, 0, door.nz * outward - door.nx * across);
          step.clampLength(0, Math.min(distance, 0.25));
          if (this.trafficStepClear(pos, step)) return step;
        }
        return step.set(0, 0, 0);
      }
    } else {
      const stride = Math.min(distance, 0.25);
      if (this.pulloutWait > 0) {
        this.pulloutWait -= dt;
        if (this.pulloutWait <= 0) {
          this.clearPath();
          this.replanTimer = 0;
        }
        this.yielding = true;
        return step.set(0, 0, 0);
      }
      if (this.trafficAgent.retreating) return this.retreatFromTraffic(pos, stride);
      const blocker = this.trafficContact.agent;
      const alignment = blocker ? headingX * blocker.headingX + headingZ * blocker.headingZ : 0;
      if (blocker?.retreating && alignment > 0.5) {
        // The line behind a yielding agent must also back up to make room.
        return this.startRetreat(pos, stride, blocker.headingX, blocker.headingZ);
      }
      if (clear < 0.25 && alignment < -0.5) this.blockedByTraffic += dt;
      else this.blockedByTraffic = 0;
      if (blocker && this.blockedByTraffic >= 0.45) {
        const acrossX = headingX - blocker.headingX;
        const acrossZ = headingZ - blocker.headingZ;
        // Opposite headings use the same dominant axis to decide which direction has priority.
        if ((Math.abs(acrossX) > Math.abs(acrossZ) ? acrossX : acrossZ) < 0) {
          return this.startRetreat(pos, stride, headingX, headingZ);
        }
      }
      const detouring = this.bypassDirection.lengthSq() > 0;
      if (ahead === 1 && !detouring) return step;
      this.bypassClearTime = ahead === 1 ? this.bypassClearTime + dt : 0;
      if (ahead === 1 && (look < 0.45 || this.bypassClearTime >= 0.55)) {
        // Finishing a waypoint takes precedence over continuing to turn around it.
        this.bypassDirection.set(0, 0, 0);
        this.bypassClearTime = 0;
        return step;
      }
      if (detouring) {
        // A clear ray for one tick at the edge of another NPC is not the end of the pass.
        // Keep turning toward the route only once there has been room for several frames.
        if (this.bypassClearTime >= 0.16) {
          step.copy(this.bypassDirection).lerp(NPCAgent._dir.set(dx / distance, 0, dz / distance),
            1 - Math.exp(-10 * dt)).normalize();
          if (step.dot(NPCAgent._dir) > 0.995) {
            this.bypassDirection.set(0, 0, 0);
            this.bypassSide = 1;
            this.bypassClearTime = 0;
            return step.set(dx, 0, dz);
          }
        } else {
          step.copy(this.bypassDirection);
        }
        step.multiplyScalar(stride);
        if (this.trafficStepClear(pos, step)) {
          this.bypassDirection.copy(step).normalize();
          this.yielding = true;
          return step;
        }
        // A wall or another NPC closed the lane. Fall back to a safe forward step
        // before selecting a new side, so we don't dart left and right in place.
        this.bypassDirection.set(0, 0, 0);
        this.bypassClearTime = 0;
        this.bypassSide *= -1;
      } else {
        // Both agents prefer their own right, so head-on encounters use opposite sides.
        for (const sign of [this.bypassSide, -this.bypassSide]) {
          // Leave room for a sidestep if a diagonal turn would close the gap at contact.
          for (const forward of [0.55, 0.12]) {
            step.set(forward * dx + sign * dz, 0, forward * dz - sign * dx).setLength(0.4);
            if (!this.trafficStepClear(pos, step)) continue;
            this.bypassDirection.copy(step).normalize();
            this.bypassSide = sign;
            this.yielding = true;
            return step.setLength(stride);
          }
        }
      }
    }
    if (clear < 1) this.yielding = true;
    return step.set(dx * clear, 0, dz * clear);
  }

  private startRetreat(pos: THREE.Vector3, stride: number, x: number, z: number): THREE.Vector3 {
    this.trafficAgent.retreating = true;
    this.retreatHeading.set(x, 0, z).normalize();
    this.bypassDirection.set(0, 0, 0);
    return this.retreatFromTraffic(pos, stride);
  }

  private retreatFromTraffic(pos: THREE.Vector3, stride: number): THREE.Vector3 {
    this.yielding = true;
    this.trafficAgent.headingX = this.retreatHeading.x;
    this.trafficAgent.headingZ = this.retreatHeading.z;
    const step = this.trafficStep;
    if (!this.pullingAside) {
      for (const side of [1, -1]) {
        step.set(side * this.retreatHeading.z, 0, -side * this.retreatHeading.x).multiplyScalar(0.85);
        if (!this.nav.snap(pos.x + step.x, pos.z + step.z, pos.y - NPC_FEET)) continue;
        if (!this.trafficStepClear(pos, step)) continue;
        this.pullout.copy(pos).add(step);
        this.pullingAside = true;
        break;
      }
    }
    if (this.pullingAside) {
      step.set(this.pullout.x - pos.x, 0, this.pullout.z - pos.z);
      if (step.lengthSq() < 0.03 * 0.03) {
        this.resetRetreat();
        this.pulloutWait = 1.1;
        return step.set(0, 0, 0);
      }
      step.clampLength(0, stride);
      if (this.trafficStepClear(pos, step)) return step;
      this.pullingAside = false;
    }
    step.copy(this.retreatHeading).multiplyScalar(-stride);
    return this.trafficStepClear(pos, step) ? step : step.set(0, 0, 0);
  }

  private resetRetreat(): void {
    this.trafficAgent.retreating = false;
    this.pullingAside = false;
    this.pulloutWait = 0;
    this.blockedByTraffic = 0;
  }

  private trafficStepClear(pos: THREE.Vector3, step: THREE.Vector3): boolean {
    return this.traffic.fraction(this.trafficAgent, pos.x, pos.y, pos.z, step.x, 0, step.z) === 1 &&
      Number.isFinite(this.nav.routeHeight(pos.x, pos.z, pos.y - NPC_FEET, pos.x + step.x, pos.z + step.z, undefined, true));
  }

  private smoothY(y: number, dt: number): number {
    const v = this.visualY;
    this.visualY = v === null || y < v || y - v > 0.6 ? y : v + (y - v) * Math.min(1, dt * 12);
    return this.visualY;
  }

  private updateSwimming(pos: THREE.Vector3, level: number): void {
    let swimming = false;
    // Test the real floor so bridges, piers and wading depths keep their footing.
    if (pos.y <= level + 0.45) {
      const r = NPCAgent._ray;
      r.origin.x = pos.x; r.origin.y = pos.y; r.origin.z = pos.z;
      r.dir.x = 0; r.dir.y = -1; r.dir.z = 0;
      const limit = npcSwimDepth(pos.x, pos.y, pos.z, this.isSwimming);
      const hit = this.physics.world.castRay(r, Math.max(0, pos.y - level + limit), true,
        RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.moveGroups, undefined, undefined, notNpc);
      swimming = !hit;
    }
    if (swimming === this.isSwimming) return;
    this.isSwimming = swimming;
    if (swimming) {
      this.controller?.kcc.disableSnapToGround();
      this.grounded = false;
      this.swimTime = 0;
      this.rippleTime = 0;
    } else {
      this.controller?.kcc.enableSnapToGround(0.4);
    }
    this.vy = 0;
  }

  /** Plays the locomotion clip for horizontal speed `hs`. */
  protected animate(dt: number, hs: number, faceAngle: number | null, allowBaked = true): void {
    this.poseInterval = allowBaked
      ? this.animationView?.poseInterval(this.model.group.position, this.poseInterval, !this.controller) ?? null
      : null;
    this.model.updateAnimation(
      dt,
      {
        isGrounded: this.grounded,
        isMoving: hs > 0.25,
        isSprinting: hs > NPC_WALK + 0.5,
        isCrouching: false,
        isDashing: false,
        speed: hs,
        isSwimming: this.isSwimming,
        velocity3D: this.isSwimming ? NPCAgent._swimVelocity : undefined,
        verticalVelocity: this.grounded ? 0 : this.vy,
      },
      faceAngle,
      0,
      this.poseInterval
    );
  }

  /** True once the current path is used up (arrived, or no route this frame). */
  protected get pathDone(): boolean {
    return this.pathIndex >= this.path.length && !this.partial;
  }

  protected planRoute(feet: THREE.Vector3, goal: THREE.Vector3): PathPoint[] {
    return this.nav.findPath(feet, goal, this.planNodes, this.planSamples);
  }

  /** Direction (unit, horizontal) toward the next waypoint, planning when needed. */
  private steer(pos: THREE.Vector3, goal: THREE.Vector3, dt: number): THREE.Vector3 | null {
    this.updatePath(pos, goal, dt);
    const wp = this.path[this.pathIndex];
    return wp ? NPCAgent._dir.set(wp.x - pos.x, 0, wp.z - pos.z).normalize() : null;
  }

  protected get crossingDoor(): boolean {
    return !!this.path[this.pathIndex]?.doorExit;
  }

  private updatePath(pos: THREE.Vector3, goal: THREE.Vector3, dt: number): void {
    this.replanTimer -= dt;
    const needPlan =
      this.pathIndex >= this.path.length || this.partial || (this.replanTimer <= 0 && goal.distanceTo(this.lastGoal) > REPLAN_MOVE);
    if (needPlan && !this.crossingDoor && this.replanTimer <= 0 && (!this.planGate || this.planGate())) {
      this.replanTimer = REPLAN_MIN_INTERVAL;
      this.lastGoal.copy(goal);
      const level = this.isSwimming ? npcWaterLevel(pos.x, pos.y, pos.z) : NaN;
      const feet = NPCAgent._feet.set(pos.x, this.isSwimming ? npcSwimFeet(level) : pos.y - NPC_FEET, pos.z);
      this.path = this.planRoute(feet, goal);
      this.pathIndex = 0;
      // Partial (budget hit): walk it now, finish planning a few frames later...
      this.partial = this.nav.lastPartial;
      if (this.partial && this.path.length === 0 && this.nav.lastSearching && ++this.searchTries <= SEARCH_TRIES) {
        // Goal on another floor, no way up found yet: stand and keep searching for a moment
        this.replanTimer = this.partialRetry;
      } else if (this.partial) {
        const end = this.path[this.path.length - 1];
        if (!end || Math.hypot(end.x - feet.x, end.z - feet.z) < 1.5) {
          // ...unless it got nowhere: the goal is unreachable (e.g. on furniture), and
          // searching the whole window again every few frames would eat the frame budget
          this.partial = false;
          this.replanTimer = 2;
        } else {
          this.replanTimer = this.partialRetry;
        }
      }
      if (this.path.length) this.searchTries = 0;
      this.updateDebugLine(feet);
    }
    let wp = this.path[this.pathIndex];
    // Line the capsule up with the centre of the doorway before steering through the jambs.
    while (wp && Math.hypot(wp.x - pos.x, wp.z - pos.z) < (this.controller ? (wp.door ? 0.08 : 0.35) : 0.0001)) {
      wp = this.path[++this.pathIndex];
    }
  }

  /** Forgets the current route (the next drive plans a new one). */
  protected clearPath(): void {
    this.traffic.release(this.trafficAgent);
    this.resetRetreat();
    this.trafficAgent.headingX = this.trafficAgent.headingZ = 0;
    this.trafficWait = 0;
    this.bypassDirection.set(0, 0, 0);
    this.bypassClearTime = 0;
    this.bypassSide = 1;
    this.path = [];
    this.pathIndex = 0;
    this.partial = false;
    this.stuckTime = 0;
    this.searchTries = 0;
    this.lastGoal.set(Infinity, 0, Infinity);
  }

  protected closeOpenedDoors(): void {
    if (!this.doors) return;
    const position = this.getPosition();
    for (const id of this.openedDoors.keys()) {
      if (!this.traffic.doorBusy(id) && this.doors.isOpen(id)) this.doors.toggle(id, position);
    }
    this.openedDoors.clear();
  }

  /** Opens a closed door just ahead on the path; closes the ones it opened once left behind. */
  private updateDoors(pos: THREE.Vector3, other: THREE.Vector3): void {
    if (!this.doors) return;
    for (let i = this.pathIndex; i < Math.min(this.path.length, this.pathIndex + 2); i++) {
      const d = this.path[i].door;
      if (!d || Math.hypot(d.x - pos.x, d.z - pos.z) > 1.6 || this.doors.isOpen(d.id)) continue;
      this.doors.toggle(d.id, pos);
      this.openedDoors.set(d.id, d);
    }
    for (const [id, d] of this.openedDoors) {
      if (Math.hypot(d.x - pos.x, d.z - pos.z) < 2.5 || Math.hypot(d.x - other.x, d.z - other.z) < 2.5) continue;
      if (this.path.some((p, i) => i >= this.pathIndex && p.door?.id === id)) continue;
      if (this.traffic.doorBusy(id)) continue;
      if (this.doors.isOpen(id)) this.doors.toggle(id, pos);
      this.openedDoors.delete(id);
    }
  }

  /** Moves the capsule onto a ground point (feet level) at once. */
  private static readonly _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  /**
   * Nothing solid between two floor points, tested at waist height (above a bed or a step, below a
   * door's header): a spot behind a wall is not one it got to.
   */
  protected lineClear(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, height = 1): boolean {
    const r = NPCAgent._ray;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.05) return true;
    r.origin.x = a.x; r.origin.y = a.y + height; r.origin.z = a.z;
    r.dir.x = dx / len; r.dir.y = dy / len; r.dir.z = dz / len;
    const hit = this.physics.world.castRay(r, len, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.moveGroups, undefined, undefined, notNpc);
    return !hit;
  }

  /** What the agent stands on (one short ray down; for footstep surfaces), or null. */
  public groundUnder(): RAPIER.Collider | null {
    const r = NPCAgent._ray;
    const t = this.controller?.body.translation() ?? this.routePosition;
    r.origin.x = t.x; r.origin.y = t.y - NPC_FEET + 0.3; r.origin.z = t.z;
    r.dir.x = 0; r.dir.y = -1; r.dir.z = 0;
    const hit = this.physics.world.castRay(r, 0.8, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, this.moveGroups, undefined, undefined, notNpc);
    return hit ? hit.collider : null;
  }

  protected placeAt(p: { x: number; y: number; z: number }): void {
    this.controller?.body.setTranslation({ x: p.x, y: p.y + NPC_FEET + 0.05, z: p.z }, true);
    this.controller?.body.setNextKinematicTranslation({ x: p.x, y: p.y + NPC_FEET + 0.05, z: p.z });
    this.routePosition.set(p.x, p.y + NPC_FEET + 0.05, p.z);
    this.traffic.move(this.trafficAgent, this.routePosition.x, this.routePosition.y, this.routePosition.z);
    this.model.group.position.copy(this.routePosition);
    this.visualY = null;
    this.grounded = false;
    this.isSwimming = false;
    this.controller?.kcc.enableSnapToGround(0.4);
    this.clearPath();
    this.vy = 0;
  }

  public setEditorPosition(feet: THREE.Vector3): void {
    this.placeAt({ x: feet.x, y: feet.y - 0.05, z: feet.z });
  }

  private updateDebugLine(from: THREE.Vector3): void {
    if (!this.debugLine) return;
    const pts = [from, ...this.path].map((p) => new THREE.Vector3(p.x, p.y + 0.15, p.z));
    this.debugLine.geometry.setFromPoints(pts);
  }

  /** Shows the planned path as a line (dev tool). */
  /** Frees the physics body (subclasses that can be removed). */
  protected disposeBody(): void {
    this.traffic.remove(this.trafficAgent);
    if (!this.controller) return;
    const { body, collider, kcc } = this.controller;
    NPC_COLLIDERS.delete(collider.handle);
    this.physics.world.removeCharacterController(kcc);
    this.physics.world.removeRigidBody(body);
  }

  public setDebug(on: boolean): void {
    if (on && !this.debugLine) {
      this.debugLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff3366, depthTest: false }));
      this.debugLine.renderOrder = 999;
      this.debugLine.frustumCulled = false;
      this.scene.add(this.debugLine);
    } else if (!on && this.debugLine) {
      this.scene.remove(this.debugLine);
      this.debugLine.geometry.dispose();
      this.debugLine = null;
    }
  }
}

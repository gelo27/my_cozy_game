import * as THREE from 'three';
import { interactionFocus } from '../gameplay/InteractionFocus';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { VehicleModel } from './VehicleModel';
import { type VehicleAsset, ZAZ_DIMENSIONS } from './VehicleAsset';
import { InputManager } from '../input/InputManager';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { CharacterController } from '../character/CharacterController';
import { COLLISION_GROUPS } from '../config/constants';

/** Tuning for a relaxed, forgiving farm-truck feel (not a racing sim). */
export const VEHICLE_CONFIG = {
  MASS: 900,
  ENGINE_FORCE: 1850,
  REVERSE_FORCE: 1300,
  HILL_GRAVITY_COMPENSATION: 0.90,
  MAX_SPEED_KMH: 55,
  MAX_REVERSE_KMH: 18,
  BRAKE: 78,
  HANDBRAKE: 95,
  PARK_BRAKE: 55,
  ROLLING_BRAKE: 15,
  COAST_DAMPING: 0.8, // body drag with no throttle: from 50 km/h to a stop in ~3 s
  MAX_STEER: 0.6,
  MIN_STEER_AT_SPEED: 0.3, // steer limit at top speed, keeps the truck stable
  STEER_SPEED: 8.0, // how fast the wheels turn toward the input (1/s)
  STEER_RETURN_SPEED: 10.0, // how fast they re-centre when the input is released
  WHEEL_RADIUS: ZAZ_DIMENSIONS.wheelRadius,
  SUSPENSION_REST: 0.24,
  SUSPENSION_TRAVEL: 0.17,
  SUSPENSION_STIFFNESS: 150, // Keeps the short suspension away from its compression limit.
  SUSPENSION_COMPRESSION: 4.4,
  SUSPENSION_RELAXATION: 5.2,
  FRICTION_SLIP: 4.0,
  SIDE_FRICTION: 1.4,
  INTERACT_RADIUS: 3.2,
  CAMERA_FOLLOW_DELAY: 1.2, // seconds after the last mouse move before the camera swings behind
} as const;

// Chassis-space wheel connection points (forward = +Z). FL, FR, RL, RR
const WHEEL_CONNECTIONS = [ZAZ_DIMENSIONS.frontAxle, ZAZ_DIMENSIONS.rearAxle].flatMap(
  ([x, y, z]) => [-x, x].map((sideX) => new THREE.Vector3(sideX, y + VEHICLE_CONFIG.SUSPENSION_REST, z)),
);
const CURB_PROBE_DISTANCES = [0.10, 0.20, 0.30];

/**
 * Drivable truck built on Rapier's native ray-cast vehicle controller.
 * Suspension, tyre friction and steering are solved in WASM; this class only maps input to
 * wheel forces and syncs visuals, with zero per-frame allocations.
 */
export class VehicleController {
  public readonly model: VehicleModel;
  public body!: RAPIER.RigidBody;
  public collider!: RAPIER.Collider;
  public isPlayerInside = false;
  public isPlayerNear = false;
  public speedKmh = 0;
  public engineLoad = 0;
  public reversing = false;

  private controller!: RAPIER.DynamicRayCastVehicleController;
  private steer = 0;
  private throttle = 0;
  private steerInput = 0;
  private handbrake = false;
  private coasting = false;
  private disposed = false;
  private slowDriveTime = 0;
  private curbProbeDelay = 0;
  private readonly previousRotation = new THREE.Quaternion();
  private readonly renderRotation = new THREE.Quaternion();
  private readonly wheelPose = WHEEL_CONNECTIONS.map((p) => ({ y: p.y - VEHICLE_CONFIG.SUSPENSION_REST, steer: 0, spin: 0 }));
  private readonly previousWheelPose = this.wheelPose.map((wheel) => ({ ...wheel }));
  private upsideDownTime = 0;
  private lastMouseTime = -Infinity;
  private elapsed = 0;
  private readonly spawnPosition: THREE.Vector3;
  private readonly spawnYaw: number;
  private readonly groundFlags: RAPIER.QueryFilterFlags;
  private readonly groundGroups: number;
  private readonly curbHub = new THREE.Vector3();
  private readonly curbProbe = new THREE.Vector3();
  private readonly curbImpulse = new THREE.Vector3();
  private readonly curbDirection = new THREE.Vector3();

  private static readonly _v = new THREE.Vector3();
  private static readonly _q = new THREE.Quaternion();
  private static readonly _up = new THREE.Vector3();
  private static readonly _down = new THREE.Vector3(0, -1, 0);

  constructor(private readonly physics: PhysicsWorld, scene: THREE.Scene, asset: VehicleAsset, spawn: THREE.Vector3, spawnYaw = 0) {
    this.spawnPosition = spawn.clone();
    this.spawnYaw = spawnYaw;
    this.groundFlags = physics.rapier.QueryFilterFlags.ONLY_FIXED | physics.rapier.QueryFilterFlags.EXCLUDE_SENSORS;
    this.groundGroups = physics.packCollisionGroups(COLLISION_GROUPS.DYNAMIC_PROPS, COLLISION_GROUPS.ENVIRONMENT);
    this.model = new VehicleModel(
      asset,
      WHEEL_CONNECTIONS.map((p) => new THREE.Vector3(p.x, p.y - VEHICLE_CONFIG.SUSPENSION_REST, p.z))
    );
    try {
      this.createPhysics();
      this.resetVisualPose();
      scene.add(this.model.group);
    } catch (error) {
      if (this.controller) physics.world.removeVehicleController(this.controller);
      if (this.body) {
        physics.unregisterInterpolatedBody(this.body);
        physics.removeRigidBody(this.body);
      }
      this.model.dispose();
      throw error;
    }
  }

  private createPhysics(): void {
    const { rapier, world } = this.physics;
    const q = VehicleController._q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.spawnYaw);
    this.body = world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(this.spawnPosition.x, this.spawnPosition.y, this.spawnPosition.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.1)
        .setAngularDamping(0.6)
        .setCcdEnabled(true)
    );
    this.body.userData = { isVehicle: true, type: 'vehicle' };
    this.physics.registerInterpolatedBody(this.body);

    // Give the ray-cast wheels room to reach a rise before a bumper touches it.
    // A single convex hull keeps collision cheap and preserves the full-length bumper silhouette.
    const edgeRadius = 0.05;
    const back = ZAZ_DIMENSIONS.bodyMin[2] + edgeRadius;
    const front = ZAZ_DIMENSIONS.bodyMax[2] - edgeRadius;
    const profile = [[back, 0.40], [-0.67, 0.24], [0.67, 0.24], [front, 0.40], [front, 0.65], [back, 0.65]];
    const hull = new Float32Array(profile.flatMap(([z, y]) => [-0.57, 0.57].map((x) => [x, y, z])).flat());
    const chassis = rapier.ColliderDesc.roundConvexHull(hull, edgeRadius);
    if (!chassis) throw new Error('Could not create the ZAZ chassis collider');
    this.collider = world.createCollider(
      chassis
        // Low centre of mass keeps it planted in turns; inertia tuned for a light, responsive yaw
        .setMassProperties(
          VEHICLE_CONFIG.MASS,
          { x: 0, y: -0.45 * ZAZ_DIMENSIONS.scale, z: (front + back) / 2 },
          { x: 1400, y: 1150, z: 320 },
          { x: 0, y: 0, z: 0, w: 1 }
        )
        .setFriction(0.15)
        .setFrictionCombineRule(rapier.CoefficientCombineRule.Min)
        .setCollisionGroups(
          this.physics.packCollisionGroups(
            COLLISION_GROUPS.DYNAMIC_PROPS,
            COLLISION_GROUPS.ENVIRONMENT | COLLISION_GROUPS.DYNAMIC_PROPS | COLLISION_GROUPS.CHARACTER
          )
        ),
      this.body
    );

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    const down = { x: 0, y: -1, z: 0 };
    const axle = { x: -1, y: 0, z: 0 };
    WHEEL_CONNECTIONS.forEach((p, i) => {
      this.controller.addWheel(p, down, axle, VEHICLE_CONFIG.SUSPENSION_REST, VEHICLE_CONFIG.WHEEL_RADIUS);
      this.controller.setWheelMaxSuspensionTravel(i, VEHICLE_CONFIG.SUSPENSION_TRAVEL);
      this.controller.setWheelSuspensionStiffness(i, VEHICLE_CONFIG.SUSPENSION_STIFFNESS);
      this.controller.setWheelSuspensionCompression(i, VEHICLE_CONFIG.SUSPENSION_COMPRESSION);
      this.controller.setWheelSuspensionRelaxation(i, VEHICLE_CONFIG.SUSPENSION_RELAXATION);
      this.controller.setWheelMaxSuspensionForce(i, VEHICLE_CONFIG.MASS * 60);
      this.controller.setWheelFrictionSlip(i, VEHICLE_CONFIG.FRICTION_SLIP);
      this.controller.setWheelSideFrictionStiffness(i, VEHICLE_CONFIG.SIDE_FRICTION);
    });
  }

  public getPosition(target = new THREE.Vector3()): THREE.Vector3 {
    const t = this.body.translation();
    return target.set(t.x, t.y, t.z);
  }

  public getRenderPosition(): THREE.Vector3 {
    return this.model.group.position;
  }

  public notifyMouseLook(): void {
    this.lastMouseTime = this.elapsed;
  }

  /** Reads input once per frame. The actual drive and suspension run on fixed physics ticks. */
  public update(dt: number, input: InputManager, camera: ThirdPersonCamera, character: CharacterController): boolean {
    this.elapsed += dt;
    const m = input.movement;

    if (!this.isPlayerInside) {
      // Cheap squared-distance proximity test, no allocations
      const cp = character.body.translation();
      const t = this.body.translation();
      const dx = cp.x - t.x, dy = cp.y - t.y, dz = cp.z - t.z;
      this.isPlayerNear = dx * dx + dy * dy + dz * dz < VEHICLE_CONFIG.INTERACT_RADIUS ** 2;
      // Competes with the other E targets (InteractionFocus); the bias makes up for the body's size
      if (this.isPlayerNear) interactionFocus.offer('truck', t, 1.5);
      const focused = this.isPlayerNear && interactionFocus.allows('truck');
      this.model.setPromptVisible(focused);
      if (focused && m.interactJustPressed) this.enter(character, camera);
      if (!this.isPlayerInside) return false;
    } else if (m.interactJustPressed) {
      this.exit(character, camera);
      return false;
    }

    if (m.reset || this.body.translation().y < -30) {
      this.resetUpright();
    }

    this.throttle = m.forward;
    this.steerInput = m.right;
    this.handbrake = m.jump;
    this.followCamera(dt, camera);
    return true;
  }

  public step(dt: number, canDrive = true): void {
    const r = this.body.rotation();
    this.previousRotation.set(r.x, r.y, r.z, r.w);
    for (let i = 0; i < this.wheelPose.length; i++) Object.assign(this.previousWheelPose[i], this.wheelPose[i]);
    if (this.isPlayerInside && canDrive) {
      this.drive(dt, this.throttle, this.steerInput, this.handbrake);
      this.sampleWheels(dt);
      return;
    }
    if (this.body.isSleeping()) return;
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelEngineForce(i, 0);
      this.controller.setWheelBrake(i, VEHICLE_CONFIG.PARK_BRAKE);
    }
    this.controller.updateVehicle(dt, this.groundFlags, this.groundGroups);
    this.sampleWheels(dt);
  }

  private drive(dt: number, throttle: number, steerInput: number, handbrake: boolean): void {
    const c = this.controller;
    const r = this.body.rotation();
    const rotation = VehicleController._q.set(r.x, r.y, r.z, r.w);
    const forward = VehicleController._v.set(0, 0, 1).applyQuaternion(rotation);
    const velocity = this.body.linvel();
    const speed = forward.x * velocity.x + forward.y * velocity.y + forward.z * velocity.z;
    this.speedKmh = Math.abs(speed) * 3.6;

    // Steering eases in and narrows with speed so the truck never snaps around
    const speedT = Math.min(this.speedKmh / VEHICLE_CONFIG.MAX_SPEED_KMH, 1);
    const maxSteer = THREE.MathUtils.lerp(VEHICLE_CONFIG.MAX_STEER, VEHICLE_CONFIG.MIN_STEER_AT_SPEED, speedT);
    const targetSteer = -steerInput * maxSteer;
    const rate = Math.abs(steerInput) < 0.05 ? VEHICLE_CONFIG.STEER_RETURN_SPEED : VEHICLE_CONFIG.STEER_SPEED;
    this.steer += (targetSteer - this.steer) * (1 - Math.exp(-rate * dt));
    c.setWheelSteering(0, this.steer);
    c.setWheelSteering(1, this.steer);

    let engine = 0;
    let brake = 0;
    if (handbrake) {
      brake = VEHICLE_CONFIG.HANDBRAKE;
    } else if (throttle > 0.05) {
      if (speed < -0.7) brake = VEHICLE_CONFIG.BRAKE;
      else if (this.speedKmh < VEHICLE_CONFIG.MAX_SPEED_KMH) engine = VEHICLE_CONFIG.ENGINE_FORCE * throttle * (1 - speedT * 0.6);
    } else if (throttle < -0.05) {
      if (speed > 0.7) brake = VEHICLE_CONFIG.BRAKE;
      else if (this.speedKmh < VEHICLE_CONFIG.MAX_REVERSE_KMH) engine = VEHICLE_CONFIG.REVERSE_FORCE * throttle;
    } else {
      // Engine braking; at a crawl hold it firmly so the parked truck doesn't creep downhill
      brake = this.speedKmh < 2 ? VEHICLE_CONFIG.PARK_BRAKE : VEHICLE_CONFIG.ROLLING_BRAKE;
    }
    // Keep the throttle audible at the speed limiter, but not when braking.
    this.reversing = speed < -0.7 || (Math.abs(speed) <= 0.7 && throttle < -0.05);
    const climb = Math.max(0, forward.y * Math.sign(throttle));
    this.engineLoad = brake || Math.abs(throttle) <= 0.05 ? 0 : Math.min(1, Math.abs(throttle) * (0.78 + climb));
    if (engine) {
      const uphillForce = VEHICLE_CONFIG.MASS * Math.abs(this.physics.getGravity()) * climb / 4;
      engine += Math.sign(engine) * uphillForce * Math.abs(throttle) * VEHICLE_CONFIG.HILL_GRAVITY_COMPENSATION;
    }

    // Rapier's wheel brake barely slows a rolling truck, so coasting also adds body drag
    const coasting = Math.abs(throttle) <= 0.05 && !handbrake;
    if (coasting !== this.coasting) {
      this.coasting = coasting;
      this.body.setLinearDamping(coasting ? VEHICLE_CONFIG.COAST_DAMPING : 0.1);
    }

    if (engine !== 0 && this.body.isSleeping()) this.body.wakeUp();
    for (let i = 0; i < 4; i++) {
      c.setWheelEngineForce(i, engine);
      c.setWheelBrake(i, brake);
    }
    c.updateVehicle(dt, this.groundFlags, this.groundGroups);
    this.assistOverLowCurb(dt, engine, rotation, speed, velocity.y);
    this.model.setBrakeLights(handbrake || brake === VEHICLE_CONFIG.BRAKE);

    // Auto-right after a rollover instead of leaving the player stuck
    const up = VehicleController._up.set(0, 1, 0).applyQuaternion(rotation);
    this.upsideDownTime = up.y < 0.3 ? this.upsideDownTime + dt : 0;
    if (this.upsideDownTime > 2) this.resetUpright();
  }

  /** A ray-cast tyre has no leading edge. Give the leading axle a short lift onto a confirmed low rise. */
  private assistOverLowCurb(dt: number, engine: number, rotation: THREE.Quaternion, speed: number, verticalSpeed: number): void {
    this.curbProbeDelay = Math.max(0, this.curbProbeDelay - dt);
    if (!engine || Math.abs(speed) > 0.65 || Math.abs(verticalSpeed) > 0.6) {
      this.slowDriveTime = 0;
      return;
    }
    this.slowDriveTime += dt;
    if (this.slowDriveTime < 0.18 || this.curbProbeDelay > 0) return;
    this.curbProbeDelay = 0.15;

    const first = engine > 0 ? 0 : 2;
    const direction = this.curbDirection.set(0, 0, Math.sign(engine)).applyQuaternion(rotation);
    direction.y = 0;
    direction.normalize();
    const chassis = this.body.translation();
    for (let offset = 0; offset < 4; offset++) {
      const i = (first + offset) % 4;
      const opposite = i < 2 ? 2 : 0;
      if (!this.controller.wheelIsInContact(opposite) && !this.controller.wheelIsInContact(opposite + 1)) continue;
      const hub = this.curbHub.copy(WHEEL_CONNECTIONS[i]);
      hub.y -= this.controller.wheelSuspensionLength(i) ?? VEHICLE_CONFIG.SUSPENSION_REST;
      hub.applyQuaternion(rotation).add(chassis);
      const treadY = hub.y - VEHICLE_CONFIG.WHEEL_RADIUS;
      for (const ahead of CURB_PROBE_DISTANCES) {
        const probe = this.curbProbe.copy(hub).addScaledVector(direction, ahead);
        probe.y = treadY + 0.55;
        const hit = this.physics.castRay(probe, VehicleController._down, 0.6, true,
          this.groundFlags, this.groundGroups, this.collider);
        if (!hit) continue;
        const rise = probe.y - hit.timeOfImpact - treadY;
        if (rise < 0.07 || rise > 0.29) continue;
        const impulse = this.curbImpulse.copy(direction).multiplyScalar(VEHICLE_CONFIG.MASS * 1.45);
        impulse.y = VEHICLE_CONFIG.MASS * Math.min(2.25, 1.35 + rise * 4);
        // Use the centre of the affected axle so the assist doesn't roll the car sideways.
        hub.set(0, WHEEL_CONNECTIONS[i].y, WHEEL_CONNECTIONS[i].z).applyQuaternion(rotation).add(chassis);
        this.body.applyImpulseAtPoint(impulse, hub, true);
        this.slowDriveTime = 0;
        this.curbProbeDelay = 0.55;
        return;
      }
    }
  }

  private followCamera(dt: number, camera: ThirdPersonCamera): void {
    if (this.elapsed - this.lastMouseTime < VEHICLE_CONFIG.CAMERA_FOLLOW_DELAY || this.speedKmh < 6) return;
    const r = this.body.rotation();
    const fwd = VehicleController._v.set(0, 0, 1).applyQuaternion(VehicleController._q.set(r.x, r.y, r.z, r.w));
    const behindYaw = Math.atan2(fwd.x, fwd.z) + Math.PI;
    let delta = behindYaw - camera.targetYaw;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    camera.targetYaw += delta * (1 - Math.exp(-2.0 * dt));
  }

  /** Reuse the suspension ray hit, including the collider, without another physics query. */
  public wheelGround(index: number, point: THREE.Vector3): RAPIER.Collider | null {
    if (!this.controller.wheelIsInContact(index) || !this.controller.wheelContactPoint(index, point)) return null;
    return this.controller.wheelGroundObject(index);
  }

  private sampleWheels(dt: number): void {
    const r = this.body.rotation();
    const fwd = VehicleController._v.set(0, 0, 1).applyQuaternion(VehicleController._q.set(r.x, r.y, r.z, r.w));
    const lv = this.body.linvel();
    let speed = this.body.isSleeping() ? 0 : lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
    if (Math.abs(speed) < 0.05) speed = 0;
    for (let i = 0; i < this.wheelPose.length; i++) {
      const susp = this.controller.wheelSuspensionLength(i) ?? VEHICLE_CONFIG.SUSPENSION_REST;
      const wheel = this.wheelPose[i];
      wheel.y = WHEEL_CONNECTIONS[i].y - susp;
      wheel.steer = this.controller.wheelSteering(i) ?? 0;
      wheel.spin += (speed / VEHICLE_CONFIG.WHEEL_RADIUS) * dt;
    }
  }

  /** Renders the chassis and wheel samples at the same point between fixed physics ticks. */
  public syncVisuals(): void {
    const alpha = this.physics.interpolationAlpha;
    this.physics.getInterpolatedBodyPosition(this.body, this.model.group.position);
    const r = this.body.rotation();
    this.renderRotation.set(r.x, r.y, r.z, r.w);
    this.model.group.quaternion.copy(this.previousRotation).slerp(this.renderRotation, alpha);
    const lerp = THREE.MathUtils.lerp;
    for (let i = 0; i < this.wheelPose.length; i++) {
      const current = this.wheelPose[i];
      const previous = this.previousWheelPose[i];
      this.model.setWheel(i, lerp(previous.y, current.y, alpha),
        lerp(previous.steer, current.steer, alpha), lerp(previous.spin, current.spin, alpha));
    }
    this.model.flushWheels();
  }

  private resetVisualPose(): void {
    this.physics.resetBodyInterpolation(this.body);
    const r = this.body.rotation();
    this.previousRotation.set(r.x, r.y, r.z, r.w);
    for (let i = 0; i < this.wheelPose.length; i++) {
      const wheel = this.wheelPose[i];
      wheel.y = WHEEL_CONNECTIONS[i].y - VEHICLE_CONFIG.SUSPENSION_REST;
      wheel.steer = wheel.spin = 0;
      Object.assign(this.previousWheelPose[i], wheel);
    }
    this.syncVisuals();
  }

  public resetUpright(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    const fwd = VehicleController._v.set(0, 0, 1).applyQuaternion(VehicleController._q.set(r.x, r.y, r.z, r.w));
    const yaw = Math.atan2(fwd.x, fwd.z);
    const y = t.y < -30 ? this.spawnPosition.y : t.y + 1.2;
    const pos = t.y < -30 ? this.spawnPosition : VehicleController._v.set(t.x, y, t.z);
    this.place(pos, yaw);
  }

  public place(pos: THREE.Vector3, yaw: number): void {
    const q = VehicleController._q.setFromAxisAngle(VehicleController._up.set(0, 1, 0), yaw);
    this.body.setTranslation(pos, true);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.upsideDownTime = 0;
    this.slowDriveTime = this.curbProbeDelay = 0;
    this.steer = 0;
    this.model.setBrakeLights(false);
    this.resetVisualPose();
  }

  private enter(character: CharacterController, camera: ThirdPersonCamera): void {
    this.isPlayerInside = true;
    this.isPlayerNear = false;
    this.model.setPromptVisible(false);
    if (character.carryAbility?.isHolding) character.carryAbility.dropObject();
    if (character.carryAbility) character.carryAbility.enabled = false;

    // Park the on-foot body out of the simulation while driving
    character.model.group.visible = false;
    character.collider.setEnabled(false);
    character.body.setBodyType(this.physics.rapier.RigidBodyType.KinematicPositionBased, true);
    character.body.setTranslation({ x: 0, y: -200, z: 0 }, true);
    this.body.wakeUp();

    camera.targetDistance = 7.5;
    camera.heightOffset = 1.6;
  }

  public exit(character: CharacterController, camera: ThirdPersonCamera): void {
    this.isPlayerInside = false;
    this.speedKmh = 0;
    this.engineLoad = 0;
    this.reversing = false;
    this.model.setBrakeLights(false);

    // Step out of the driver (left) door
    const t = this.body.translation();
    const r = this.body.rotation();
    const left = VehicleController._v.set(-1, 0, 0).applyQuaternion(VehicleController._q.set(r.x, r.y, r.z, r.w));
    const clearance = ZAZ_DIMENSIONS.bodyMax[0] + 0.65;
    const exitPos = new THREE.Vector3(t.x + left.x * clearance, t.y + 1.0, t.z + left.z * clearance);

    character.body.setBodyType(this.physics.rapier.RigidBodyType.Dynamic, true);
    character.collider.setEnabled(true);
    character.model.group.visible = true;
    if (character.carryAbility) character.carryAbility.enabled = true;
    character.respawn(exitPos);

    camera.targetDistance = 4.2;
    camera.heightOffset = 0.75;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.physics.world.removeVehicleController(this.controller);
    this.physics.unregisterInterpolatedBody(this.body);
    this.physics.removeRigidBody(this.body);
    this.model.dispose();
  }
}

import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS_CONFIG, COLLISION_GROUPS } from '../config/constants';

// Thread-safe WASM loader lock
let rapierInitPromise: Promise<void> | null = null;

interface InterpolatedBodyPose {
  body: RAPIER.RigidBody;
  previousPosition: THREE.Vector3;
  currentPosition: THREE.Vector3;
}

/** A displacement this large in one fixed tick is treated as a teleport, not motion. */
const INTERPOLATION_TELEPORT_DISTANCE_SQ = 4.0;

export class PhysicsWorld {
  public world!: RAPIER.World;
  public rapier!: typeof RAPIER;
  private initialized: boolean = false;
  /** Set before disposal so an in-flight WASM initialization cannot recreate the world. */
  private disposed = false;
  /** Accumulates render-frame time and advances Rapier only in fixed-size steps. */
  private accumulator = 0;
  /** Bodies whose render transforms need fixed-step interpolation (currently the player). */
  private readonly interpolatedBodies = new Map<number, InterpolatedBodyPose>();
  private currentGravityY: number = PHYSICS_CONFIG.GRAVITY;
  public stepCount = 0;
  public onStaticGeometryChanged: ((minX: number, minZ: number, maxX: number, maxZ: number) => void) | null = null;
  private readonly staticColliderBounds = new Map<number, THREE.Box3>();
  private readonly worldBounds = new THREE.Box3();
  private readonly boundsMatrix = new THREE.Matrix4();
  private readonly boundsPosition = new THREE.Vector3();
  private readonly boundsRotation = new THREE.Quaternion();

  public async init(): Promise<void> {
    if (this.initialized || this.disposed) return;

    if (!rapierInitPromise) {
      rapierInitPromise = RAPIER.init().catch((error) => {
        // Allow a later attempt to initialize Rapier after a transient WASM load failure.
        rapierInitPromise = null;
        throw error;
      });
    }
    await rapierInitPromise;

    // dispose() may run while the shared Rapier WASM promise is pending (for example,
    // during React StrictMode's development-only mount/unmount check).
    if (this.disposed || this.initialized) return;

    this.rapier = RAPIER;
    const gravity = new RAPIER.Vector3(0, this.currentGravityY, 0);
    this.world = new RAPIER.World(gravity);
    this.accumulator = 0;
    this.initialized = true;
  }

  /** One reusable ray: casts run many times a frame and Rapier copies it into WASM on each call. */
  private scratchRay: RAPIER.Ray | null = null;
  private rayFor(origin: THREE.Vector3, direction: THREE.Vector3): RAPIER.Ray {
    if (!this.scratchRay) this.scratchRay = new this.rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    const r = this.scratchRay;
    r.origin.x = origin.x; r.origin.y = origin.y; r.origin.z = origin.z;
    r.dir.x = direction.x; r.dir.y = direction.y; r.dir.z = direction.z;
    return r;
  }

  public isInitialized(): boolean {
    return this.initialized && !!this.world;
  }

  public setGravity(y: number): void {
    if (!Number.isFinite(y)) return;
    this.currentGravityY = y;
    if (this.world) {
      this.world.gravity = { x: 0, y: y, z: 0 };
    }
  }

  public getGravity(): number {
    return this.currentGravityY;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.initialized = false;
    this.accumulator = 0;
    this.interpolatedBodies.clear();
    this.staticColliderBounds.clear();
    this.onStaticGeometryChanged = null;
    this.scratchRay = null;
    if (this.world) {
      try {
        this.world.free();
      } catch {
        // Ignore if already freed
      }
      this.world = undefined as any;
    }
  }

  /**
   * Starts tracking a rigid body's last two simulated positions. Register after creating the body.
   * This is deliberately opt-in: the game has many physics bodies that are not rendered as
   * independently moving character roots.
   */
  public registerInterpolatedBody(body: RAPIER.RigidBody): void {
    if (!body || !this.world || !this.initialized) return;
    try {
      if (!body.isValid()) return;
      const p = body.translation();
      const position = new THREE.Vector3(p.x, p.y, p.z);
      this.interpolatedBodies.set(body.handle, {
        body,
        previousPosition: position.clone(),
        currentPosition: position,
      });
    } catch {
      // A body may be removed while a scene is being torn down.
    }
  }

  /** Remove a body from render interpolation before its rigid body is destroyed. */
  public unregisterInterpolatedBody(body: RAPIER.RigidBody): void {
    if (!body) return;
    this.interpolatedBodies.delete(body.handle);
  }

  /**
   * Reset both samples after a deliberate teleport/respawn so the render transform cannot travel
   * through the space between the old and new positions.
   */
  public resetBodyInterpolation(body: RAPIER.RigidBody): void {
    if (!body || !this.world || !this.initialized) return;
    try {
      if (!body.isValid()) return;
      const p = body.translation();
      const state = this.interpolatedBodies.get(body.handle);
      if (state) {
        state.previousPosition.set(p.x, p.y, p.z);
        state.currentPosition.set(p.x, p.y, p.z);
      } else {
        this.registerInterpolatedBody(body);
      }
    } catch {
      // Ignore a body that became invalid during a reset.
    }
  }

  /**
   * Returns the render-only position between the previous and current fixed physics poses.
   * Gameplay, collision queries and authoritative transforms must continue using body.translation().
   */
  public getInterpolatedBodyPosition(body: RAPIER.RigidBody, out: THREE.Vector3): THREE.Vector3 {
    if (!body) return out;
    try {
      if (!body.isValid()) return out;
      const state = this.interpolatedBodies.get(body.handle);
      if (!state) {
        const p = body.translation();
        return out.set(p.x, p.y, p.z);
      }
      const fixedStep = PHYSICS_CONFIG.FIXED_TIMESTEP;
      const alpha = THREE.MathUtils.clamp(this.accumulator / fixedStep, 0, 1);
      return out.copy(state.previousPosition).lerp(state.currentPosition, alpha);
    } catch {
      return out;
    }
  }

  /**
   * Advances Rapier with a fixed timestep. Render frames may be shorter or longer than one
   * physics tick; the accumulator keeps the simulation rate independent of the display refresh.
   * Catch-up work is capped to MAX_SUB_STEPS to avoid a spiral of death after a long frame.
   */
  public step(dt: number, beforeStep?: (fixedDt: number) => void): void {
    if (!this.world || !this.initialized || !Number.isFinite(dt) || dt <= 0) return;

    const fixedStep = PHYSICS_CONFIG.FIXED_TIMESTEP;
    const maxSubSteps = Math.max(1, Math.floor(PHYSICS_CONFIG.MAX_SUB_STEPS));
    if (!Number.isFinite(fixedStep) || fixedStep <= 0) return;

    this.accumulator = Math.min(this.accumulator + dt, fixedStep * maxSubSteps);

    try {
      let steps = 0;
      while (this.accumulator + 1e-8 >= fixedStep && steps < maxSubSteps) {
        // Snapshot the last completed pose before advancing one physics tick.
        for (const [handle, state] of this.interpolatedBodies) {
          try {
            if (!state.body.isValid()) {
              this.interpolatedBodies.delete(handle);
              continue;
            }
            state.previousPosition.copy(state.currentPosition);
          } catch {
            this.interpolatedBodies.delete(handle);
          }
        }

        this.world.timestep = fixedStep;
        beforeStep?.(fixedStep);
        this.world.step();
        this.stepCount++;

        // Save the new completed pose. Large one-tick jumps are teleports (for example respawn),
        // so snap both samples instead of interpolating through the world.
        for (const [handle, state] of this.interpolatedBodies) {
          try {
            if (!state.body.isValid()) {
              this.interpolatedBodies.delete(handle);
              continue;
            }
            const p = state.body.translation();
            state.currentPosition.set(p.x, p.y, p.z);
            if (state.previousPosition.distanceToSquared(state.currentPosition) > INTERPOLATION_TELEPORT_DISTANCE_SQ) {
              state.previousPosition.copy(state.currentPosition);
            }
          } catch {
            this.interpolatedBodies.delete(handle);
          }
        }

        this.accumulator -= fixedStep;
        steps++;
      }
      if (this.accumulator < 1e-8) this.accumulator = 0;
    } catch (err) {
      console.warn('[PhysicsWorld] Step error:', err);
      // Do not retain a large backlog after an exceptional physics step.
      this.accumulator = Math.min(this.accumulator, fixedStep);
    }
  }

  public createStaticBox(
    position: THREE.Vector3,
    size: THREE.Vector3,
    rotation: THREE.Euler = new THREE.Euler(),
    group: number = COLLISION_GROUPS.ENVIRONMENT
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const bodyDesc = this.rapier.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z);
    const quat = new THREE.Quaternion().setFromEuler(rotation);
    bodyDesc.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = this.rapier.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
      .setFriction(0.6)
      .setRestitution(0.0)
      .setCollisionGroups(this.packCollisionGroups(group, 0xffff));

    const collider = this.createStaticCollider(colliderDesc, body);
    return { body, collider };
  }

  public createStaticCylinder(
    position: THREE.Vector3,
    radius: number,
    height: number,
    rotation: THREE.Euler = new THREE.Euler(),
    group: number = COLLISION_GROUPS.ENVIRONMENT
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const bodyDesc = this.rapier.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z);
    const quat = new THREE.Quaternion().setFromEuler(rotation);
    bodyDesc.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });

    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = this.rapier.ColliderDesc.cylinder(height / 2, radius)
      .setFriction(0.6)
      .setRestitution(0.0)
      .setCollisionGroups(this.packCollisionGroups(group, 0xffff));

    const collider = this.createStaticCollider(colliderDesc, body);
    return { body, collider };
  }

  public removeRigidBody(body: RAPIER.RigidBody): void {
    if (!this.world || !this.initialized || !body) return;
    try {
      if (body.isValid()) {
        this.forEachStaticCollider(body, (handle, bounds) => {
          this.notifyStaticBounds(body, bounds);
          this.staticColliderBounds.delete(handle);
        });
        this.world.removeRigidBody(body);
      }
    } catch (err) {
      console.warn('[PhysicsWorld] removeRigidBody error:', err);
    }
  }

  public removeCollider(collider: RAPIER.Collider): void {
    if (!this.world || !this.initialized || !collider) return;
    try {
      if (collider.isValid()) {
        this.removeStaticCollider(collider, true);
      }
    } catch (err) {
      console.warn('[PhysicsWorld] removeCollider error:', err);
    }
  }

  /** Track local bounds so fixed geometry edits can invalidate spatial caches without a world scan. */
  public createStaticCollider(desc: RAPIER.ColliderDesc, body: RAPIER.RigidBody): RAPIER.Collider {
    const collider = this.world.createCollider(desc, body);
    if (desc.isSensor || !body.isFixed()) return collider;
    const shape = desc.shape;
    const bounds = new THREE.Box3();
    if (shape instanceof RAPIER.Cuboid) {
      const { x, y, z } = shape.halfExtents;
      bounds.min.set(-x, -y, -z);
      bounds.max.set(x, y, z);
    } else if (shape instanceof RAPIER.Cylinder) {
      const { radius, halfHeight } = shape;
      bounds.min.set(-radius, -halfHeight, -radius);
      bounds.max.set(radius, halfHeight, radius);
    } else if (shape instanceof RAPIER.TriMesh || shape instanceof RAPIER.ConvexPolyhedron) {
      bounds.setFromArray(shape.vertices);
    }
    if (!bounds.isEmpty()) bounds.applyMatrix4(this.poseMatrix(desc.translation, desc.rotation));
    this.staticColliderBounds.set(collider.handle, bounds);
    this.notifyStaticBounds(body, bounds);
    return collider;
  }

  public removeStaticCollider(collider: RAPIER.Collider, wakeUp: boolean): void {
    const bounds = this.staticColliderBounds.get(collider.handle);
    const body = bounds ? collider.parent() : null;
    if (bounds && body) this.notifyStaticBounds(body, bounds);
    this.world.removeCollider(collider, wakeUp);
    this.staticColliderBounds.delete(collider.handle);
  }

  public moveStaticBody(body: RAPIER.RigidBody, position: RAPIER.Vector | null, rotation: RAPIER.Rotation | null, wakeUp: boolean): void {
    const notify = (_handle: number, bounds: THREE.Box3) => this.notifyStaticBounds(body, bounds);
    this.forEachStaticCollider(body, notify);
    if (position) body.setTranslation(position, wakeUp);
    if (rotation) body.setRotation(rotation, wakeUp);
    this.forEachStaticCollider(body, notify);
  }

  private forEachStaticCollider(body: RAPIER.RigidBody, visit: (handle: number, bounds: THREE.Box3) => void): void {
    if (!body.isFixed()) return;
    const count = body.numColliders();
    for (let i = 0; i < count; i++) {
      const handle = body.collider(i).handle;
      const bounds = this.staticColliderBounds.get(handle);
      if (bounds) visit(handle, bounds);
    }
  }

  private poseMatrix(position: RAPIER.Vector, rotation: RAPIER.Rotation): THREE.Matrix4 {
    this.boundsPosition.set(position.x, position.y, position.z);
    this.boundsRotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
    return this.boundsMatrix.makeRotationFromQuaternion(this.boundsRotation).setPosition(this.boundsPosition);
  }

  private notifyStaticBounds(body: RAPIER.RigidBody, local: THREE.Box3): void {
    if (!this.onStaticGeometryChanged) return;
    if (local.isEmpty()) {
      this.onStaticGeometryChanged(-Infinity, -Infinity, Infinity, Infinity);
      return;
    }
    const bounds = this.worldBounds.copy(local).applyMatrix4(this.poseMatrix(body.translation(), body.rotation()));
    this.onStaticGeometryChanged(bounds.min.x, bounds.min.z, bounds.max.x, bounds.max.z);
  }

  public createStaticTrimesh(
    position: THREE.Vector3,
    vertices: Float32Array,
    indices: Uint32Array,
    group: number = COLLISION_GROUPS.ENVIRONMENT,
    flags?: RAPIER.TriMeshFlags,
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    // Safely copy Float32Array and Uint32Array to guarantee they are fresh, non-pooled views 
    // starting at byte offset 0 in WebAssembly memory.
    const cleanVertices = new Float32Array(vertices);
    const cleanIndices = new Uint32Array(indices);

    const colliderDesc = this.rapier.ColliderDesc.trimesh(cleanVertices, cleanIndices, flags)
      .setFriction(0.6)
      .setCollisionGroups(this.packCollisionGroups(group, 0xffff));

    const bodyDesc = this.rapier.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z);
    const body = this.world.createRigidBody(bodyDesc);
    try {
      return { body, collider: this.createStaticCollider(colliderDesc, body) };
    } catch (error) {
      this.world.removeRigidBody(body);
      throw error;
    }
  }

  public createDynamicProp(
    position: THREE.Vector3,
    type: 'box' | 'sphere' | 'cylinder',
    size: THREE.Vector3 | number | { radius: number; height: number },
    mass: number = 15.0
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const bodyDesc = this.rapier.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setLinearDamping(0.3)
      .setAngularDamping(0.5);

    const body = this.world.createRigidBody(bodyDesc);
    let colliderDesc: RAPIER.ColliderDesc;

    if (type === 'sphere') {
      const radius = typeof size === 'number' ? size : (size as THREE.Vector3).x;
      colliderDesc = this.rapier.ColliderDesc.ball(radius);
    } else if (type === 'cylinder') {
      const cyl = size as { radius: number; height: number };
      const r = typeof cyl.radius === 'number' ? cyl.radius : 0.5;
      const h = typeof cyl.height === 'number' ? cyl.height : 1.0;
      colliderDesc = this.rapier.ColliderDesc.cylinder(h / 2, r);
    } else {
      const s = size as THREE.Vector3;
      colliderDesc = this.rapier.ColliderDesc.cuboid(s.x / 2, s.y / 2, s.z / 2);
    }

    colliderDesc.setMass(mass).setFriction(0.5).setRestitution(0.3)
      .setCollisionGroups(this.packCollisionGroups(COLLISION_GROUPS.DYNAMIC_PROPS, 0xffff));

    const collider = this.world.createCollider(colliderDesc, body);
    return { body, collider };
  }

  /**
   * Finds the nearest dynamic rigid body to a given origin point within maxRadius
   */
  public findNearestDynamicBody(
    origin: THREE.Vector3,
    maxRadius: number,
    excludeBody?: RAPIER.RigidBody
  ): RAPIER.RigidBody | null {
    if (!this.world || !this.initialized) return null;

    let nearestBody: RAPIER.RigidBody | null = null;
    let minDistanceSq = maxRadius * maxRadius;
    const excludeHandle = (excludeBody && typeof excludeBody.handle === 'number') ? excludeBody.handle : -1;

    try {
      this.world.forEachRigidBody((body: RAPIER.RigidBody) => {
        try {
          if (!body || !body.isValid() || !body.isDynamic()) return;
          if ((body as any).isVehicle || (body.userData as any)?.isVehicle) return;
          // Bodies that must not be picked up (a felled tree's falling top, ...)
          if ((body.userData as { noCarry?: boolean } | undefined)?.noCarry) return;
          if (excludeHandle !== -1 && body.handle === excludeHandle) {
            return;
          }

          const pos = body.translation();
          if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return;

          const dx = pos.x - origin.x;
          const dy = pos.y - origin.y;
          const dz = pos.z - origin.z;
          const distSq = dx * dx + dy * dy + dz * dz;

          if (distSq < minDistanceSq) {
            minDistanceSq = distSq;
            nearestBody = body;
          }
        } catch {
          // Safe guard per body handle
        }
      });
    } catch (err) {
      console.warn('[PhysicsWorld] findNearestDynamicBody error:', err);
    }

    return nearestBody;
  }

  /**
   * Helper to pack 16-bit membership and 16-bit filter into 32-bit Rapier collision groups
   */
  public packCollisionGroups(membership: number, filter: number): number {
    return ((membership & 0xffff) << 16) | (filter & 0xffff);
  }

  /**
   * Casts a single ray against the physics world
   */
  public castRay(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxToi: number,
    solid: boolean = true,
    filterFlags?: number,
    filterGroups?: number,
    excludeCollider?: RAPIER.Collider,
    filterPredicate?: (collider: RAPIER.Collider) => boolean
  ): RAPIER.RayColliderHit | null {
    if (!this.world || !this.initialized) return null;

    if (
      !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z) ||
      !Number.isFinite(direction.x) || !Number.isFinite(direction.y) || !Number.isFinite(direction.z) ||
      direction.lengthSq() < 0.000001
    ) {
      return null;
    }

    let validExcludeCollider: RAPIER.Collider | undefined = excludeCollider;
    if (validExcludeCollider) {
      try {
        if (!validExcludeCollider.isValid() || typeof validExcludeCollider.handle !== 'number') {
          validExcludeCollider = undefined;
        }
      } catch {
        validExcludeCollider = undefined;
      }
    }

    try {
      const ray = this.rayFor(origin, direction);

      return this.world.castRay(
        ray,
        maxToi,
        solid,
        filterFlags,
        filterGroups,
        validExcludeCollider,
        undefined,
        filterPredicate
      );
    } catch {
      return null;
    }
  }

  /**
   * Casts a ray and also computes the normal at the hit point
   */
  public castRayAndGetNormal(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxToi: number,
    excludeCollider?: RAPIER.Collider,
    filterGroups?: number,
    out?: { hit: RAPIER.RayColliderHit | null; normal: THREE.Vector3; point: THREE.Vector3 }
  ): { hit: RAPIER.RayColliderHit; normal: THREE.Vector3; point: THREE.Vector3 } | null {
    if (!this.world || !this.initialized) return null;

    if (
      !Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z) ||
      !Number.isFinite(direction.x) || !Number.isFinite(direction.y) || !Number.isFinite(direction.z) ||
      direction.lengthSq() < 0.000001
    ) {
      return null;
    }

    let validExcludeCollider: RAPIER.Collider | undefined = excludeCollider;
    if (validExcludeCollider) {
      try {
        if (!validExcludeCollider.isValid() || typeof validExcludeCollider.handle !== 'number') {
          validExcludeCollider = undefined;
        }
      } catch {
        validExcludeCollider = undefined;
      }
    }

    try {
      const ray = this.rayFor(origin, direction);

      const hit = this.world.castRayAndGetNormal(
        ray,
        maxToi,
        true,
        undefined,
        filterGroups,
        validExcludeCollider
      );

      if (!hit || !hit.normal) return null;
      if (!Number.isFinite(hit.normal.x) || !Number.isFinite(hit.normal.y) || !Number.isFinite(hit.normal.z)) return null;

      // With `out` the point / normal vectors are the caller's scratch ones (valid until its next cast)
      const point = (out ? out.point : new THREE.Vector3()).set(
        origin.x + direction.x * hit.timeOfImpact,
        origin.y + direction.y * hit.timeOfImpact,
        origin.z + direction.z * hit.timeOfImpact
      );

      const normal = (out ? out.normal : new THREE.Vector3()).set(hit.normal.x, hit.normal.y, hit.normal.z);
      if (normal.lengthSq() > 0.000001) {
        normal.normalize();
      } else {
        normal.set(0, 1, 0);
      }

      if (out) {
        out.hit = hit;
        return out as { hit: RAPIER.RayColliderHit; normal: THREE.Vector3; point: THREE.Vector3 };
      }
      return { hit, normal, point };
    } catch {
      return null;
    }
  }
}

/**
 * Colliders villagers walk through but the player does not: open door leaves. A swung-open leaf
 * stands across the walkway beside the doorway and NPCs would circle around it; most games simply
 * let NPCs pass through it. Read by the NPC movement filter and the navigator's samples.
 */
export const NPC_GHOST_COLLIDERS = new Set<number>();

import * as THREE from 'three';
import { IAbility, CharacterContext } from './IAbility';
import { CHARACTER_CONFIG } from '../../config/constants';

/** m/s pushed into the ground on ice, where gravity is off (keeps the capsule in contact). */
const ICE_STICK = 0.8;
const SKATE_PIVOT_SPEED = 0.65;
const SKATE_START_PHASE = 0.9;

export class MovementAbility implements IAbility {
  public name = 'Movement';
  public enabled = true;

  private tempDir = new THREE.Vector3();
  private tempTangent = new THREE.Vector3();
  // Scratch values: this runs every frame, so nothing here may allocate
  private readonly vCur = new THREE.Vector3();
  private readonly vH = new THREE.Vector3();
  private readonly vDelta = new THREE.Vector3();
  private readonly hCur = new THREE.Vector2();
  private readonly hTarget = new THREE.Vector2();
  private readonly hDelta = new THREE.Vector2();
  private readonly imp = { x: 0, y: 0, z: 0 };
  private skatePhase = SKATE_START_PHASE;
  private wasSkating = false;
  private shoreStepTime = 0;

  public resetSkating(): void {
    this.skatePhase = SKATE_START_PHASE;
    this.wasSkating = false;
    this.shoreStepTime = 0;
  }

  public update(dt: number, context: CharacterContext): void {
    if (!this.enabled || context.isClimbing || context.isSwimming) {
      this.resetSkating();
      return;
    }

    const { input, ground, cameraForward, cameraRight, currentVelocity, body } = context;

    // 1. Calculate camera-relative desired movement vector
    this.tempDir.set(0, 0, 0);
    if (Math.abs(input.forward) > 0.001 || Math.abs(input.right) > 0.001) {
      this.tempDir
        .addScaledVector(cameraForward, input.forward)
        .addScaledVector(cameraRight, input.right);
      
      // Zero out vertical component and normalize
      this.tempDir.y = 0;
      if (this.tempDir.lengthSq() > 0.001) {
        this.tempDir.normalize();
      }
    }

    const hasInput = this.tempDir.lengthSq() > 0.001;

    // 2. Determine target base speed
    let targetSpeed = context.walkSpeed;
    if (context.isCrouching) {
      targetSpeed = context.crouchSpeed;
    } else if (context.isSprinting) {
      targetSpeed = context.sprintSpeed;
    }
    targetSpeed *= context.groundSpeed;

    // 3. Grounded vs Airborne movement
    const isJumping = context.isJumping;
    const walkingSurface = ground.isGrounded && ground.isWalkableSlope && !isJumping;
    const skating = walkingSurface && context.isOnIce && !context.isDashing;
    if (this.wasSkating && walkingSurface && !context.isOnIce && Math.hypot(currentVelocity.x, currentVelocity.z) > 3.4) {
      this.shoreStepTime = CHARACTER_CONFIG.SKATE_SHORE_STEP_TIME;
    } else if (!walkingSurface || context.isOnIce || context.isDashing) {
      this.shoreStepTime = 0;
    }
    this.wasSkating = skating;
    context.skateShoreStep = this.shoreStepTime / CHARACTER_CONFIG.SKATE_SHORE_STEP_TIME;
    this.shoreStepTime = Math.max(0, this.shoreStepTime - dt);

    if (walkingSurface && context.isOnIce) {
      // Dash already wrote its impulse into the body. Resume skating after the dash finishes.
      if (skating) this.updateOnIce(dt, context, hasInput, targetSpeed);
    } else if (walkingSurface) {
      // --- GROUNDED ON WALKABLE SURFACE (AND NOT CURRENTLY JUMPING UPWARD) ---
      if (hasInput) {
        body.setGravityScale(1.0, true);

        // Project movement direction onto the surface plane so running up/down slopes is smooth
        this.tempTangent.copy(this.tempDir);
        // Tangent = Dir - (Dir . Normal) * Normal
        const dot = this.tempTangent.dot(ground.normal);
        this.tempTangent.addScaledVector(ground.normal, -dot);
        if (this.tempTangent.lengthSq() > 0.0001) {
          this.tempTangent.normalize();
        } else {
          this.tempTangent.copy(this.tempDir);
        }

        context.targetVelocity.copy(this.tempTangent).multiplyScalar(targetSpeed);

        // Smooth acceleration curve from standstill (acceleration) & turning skid response
        const currentVel = this.vCur.set(currentVelocity.x, currentVelocity.y, currentVelocity.z);
        const currentHVel = this.vH.set(currentVelocity.x, 0, currentVelocity.z);
        const currentHSpeed = currentHVel.length();

        let accelRate: number = CHARACTER_CONFIG.GROUND_ACCELERATION;
        if (currentHSpeed < 0.5) {
          // Ramp acceleration up smoothly from standstill
          accelRate = CHARACTER_CONFIG.INITIAL_ACCELERATION;
        } else if (currentHVel.lengthSq() > 0.1 && context.targetVelocity.lengthSq() > 0.1) {
          // Check if turning sharply / reversing direction
          const hLen = currentHVel.length();
          if (hLen > 0.0001) {
            const normHVel = currentHVel.multiplyScalar(1 / hLen);
            const dirDot = normHVel.dot(this.tempTangent);
            if (dirDot < -0.2) {
              // Reversing direction - apply strong turning/skid acceleration rate
              accelRate = CHARACTER_CONFIG.TURNING_DECELERATION;
            }
          }
        }

        const deltaVel = this.vDelta.subVectors(context.targetVelocity, currentVel);
        // Limit max velocity change per frame
        const maxDelta = THREE.MathUtils.lerp(accelRate, 12, context.skateShoreStep) * dt;
        const dLen = deltaVel.length();
        if (dLen > maxDelta) {
          if (dLen > 0.0001) {
            deltaVel.multiplyScalar(maxDelta / dLen);
          }
        }

        // Apply impulse (mass * deltaVel)
        const mass = body.mass();
        const impulse = deltaVel.multiplyScalar(mass);
        if (Number.isFinite(impulse.x) && Number.isFinite(impulse.y) && Number.isFinite(impulse.z)) {
          this.imp.x = impulse.x; this.imp.y = impulse.y; this.imp.z = impulse.z;
          body.applyImpulse(this.imp as any, true);
          context.appliedImpulse.add(impulse);
        }
      } else {
        // --- NO INPUT: BRAKING & SLOPE ANTI-SLIDE ---
        const currentVel = this.vCur.set(currentVelocity.x, currentVelocity.y, currentVelocity.z);
        const currentSpeed = currentVel.length();

        // Immediately disable gravity drift on walkable slopes so gravity cannot pull the character downhill
        body.setGravityScale(0.0, true);

        if (currentSpeed > CHARACTER_CONFIG.SLOPE_MIN_VELOCITY_THRESHOLD) {
          const rate = THREE.MathUtils.lerp(CHARACTER_CONFIG.GROUND_DECELERATION * 1.5, 18, context.skateShoreStep);
          const decel = Math.min(currentSpeed, rate * dt);
          const deltaV = this.vDelta.copy(currentVel).multiplyScalar(-decel / currentSpeed);

          const mass = body.mass();
          const brakeImpulse = deltaV.multiplyScalar(mass);
          if (Number.isFinite(brakeImpulse.x) && Number.isFinite(brakeImpulse.y) && Number.isFinite(brakeImpulse.z)) {
            this.imp.x = brakeImpulse.x; this.imp.y = brakeImpulse.y; this.imp.z = brakeImpulse.z;
            body.applyImpulse(this.imp, true);
          }

          // If remaining speed after this frame will be minimal, instantly lock to zero
          if (currentSpeed - decel < CHARACTER_CONFIG.SLOPE_MIN_VELOCITY_THRESHOLD) {
            body.setLinvel({ x: 0, y: 0, z: 0 }, true);
            body.resetForces(true);
          }
        } else {
          // Completely stationary on walkable ground: lock in place
          body.setLinvel({ x: 0, y: 0, z: 0 }, true);
          body.resetForces(true);
        }

        context.targetVelocity.set(0, 0, 0);
      }
    } else if (ground.isGrounded && !ground.isWalkableSlope && !isJumping) {
      // --- STEEP SLOPE: Let gravity slide character naturally with partial steering ---
      body.setGravityScale(1.0, true);
      if (hasInput) {
        const mass = body.mass();
        const airPush = this.vDelta.copy(this.tempDir).multiplyScalar(CHARACTER_CONFIG.AIR_ACCELERATION * 0.4 * dt * mass);
        if (Number.isFinite(airPush.x) && Number.isFinite(airPush.z)) {
          this.imp.x = airPush.x; this.imp.y = 0; this.imp.z = airPush.z;
          body.applyImpulse(this.imp, true);
        }
      }
    } else {
      // --- AIRBORNE OR ASCENDING IN JUMP ---
      body.setGravityScale(1.0, true);
      if (hasInput) {
        // Air control: steer horizontal velocity towards target direction
        const currentHVel = this.hCur.set(currentVelocity.x, currentVelocity.z);
        const trickSpeed = context.skateJumpDirection ? currentHVel.length() : targetSpeed;
        const targetHVel = this.hTarget.set(this.tempDir.x * trickSpeed, this.tempDir.z * trickSpeed);

        const deltaH = this.hDelta.subVectors(targetHVel, currentHVel);
        const maxAirDelta = CHARACTER_CONFIG.AIR_ACCELERATION * context.airControl * dt;

        const dhLen = deltaH.length();
        if (dhLen > maxAirDelta) {
          if (dhLen > 0.0001) {
            deltaH.multiplyScalar(maxAirDelta / dhLen);
          }
        }

        const mass = body.mass();
        const ax = deltaH.x * mass, az = deltaH.y * mass;
        if (Number.isFinite(ax) && Number.isFinite(az)) {
          this.imp.x = ax; this.imp.y = 0; this.imp.z = az;
          body.applyImpulse(this.imp, true);
        }
      } else {
        // Gentle horizontal air drag only
        const currentHVel = this.hCur.set(currentVelocity.x, currentVelocity.z);
        const chLen = currentHVel.length();
        if (chLen > 0.1) {
          const airDecel = Math.min(chLen, (context.skateJumpDirection ? 0.45 : CHARACTER_CONFIG.AIR_DECELERATION) * dt);
          currentHVel.multiplyScalar(-airDecel / chLen);
          const mass = body.mass();
          if (Number.isFinite(currentHVel.x) && Number.isFinite(currentHVel.y)) {
            this.imp.x = currentHVel.x * mass; this.imp.y = 0; this.imp.z = currentHVel.y * mass;
            body.applyImpulse(this.imp, true);
          }
        }
      }
    }
  }

  /** Carve along the surface, losing more speed as the turn approaches a reversal. */
  private updateOnIce(dt: number, context: CharacterContext, hasInput: boolean, targetSpeed: number): void {
    const { ground, body, currentVelocity } = context;
    context.isSkating = true;
    // Integrate only the component of gravity along the surface.
    body.setGravityScale(0.0, true);
    const n = ground.normal;
    const velocity = this.vCur.copy(currentVelocity).projectOnPlane(n);
    const slopePull = Math.abs(context.gravity) * CHARACTER_CONFIG.SKATE_SLOPE_PULL;
    velocity.addScaledVector(this.tempTangent.set(0, -1, 0).addScaledVector(n, n.y), slopePull * dt);
    const speed = velocity.length();
    const direction = this.vH.copy(this.tempDir).projectOnPlane(n).normalize();
    const angle = hasInput && speed > SKATE_PIVOT_SPEED
      ? Math.atan2(this.vDelta.crossVectors(velocity, direction).dot(n), velocity.dot(direction))
      : 0;
    const brakeHeld = context.input.crouch || context.isCrouching;
    const turnAngle = Math.abs(angle);
    const brake = brakeHeld ? 1 : THREE.MathUtils.smoothstep(turnAngle, 1.05, 2.8)
      * THREE.MathUtils.smoothstep(speed, SKATE_PIVOT_SPEED, 2.3);
    const reversal = THREE.MathUtils.smoothstep(turnAngle, 2.1, 2.8);
    const traction = (1 - brake) * (1 - reversal);
    const strength = Math.min(1, Math.hypot(context.input.forward, context.input.right));
    const drive = hasInput ? strength * traction : 0;
    const cruise = targetSpeed * CHARACTER_CONFIG.SKATE_SPEED_MULTIPLIER * strength;
    const deceleration = CHARACTER_CONFIG.SKATE_GLIDE_DECELERATION;
    let nextSpeed = speed + THREE.MathUtils.clamp((drive > 0 ? cruise : 0) - speed,
      -deceleration * dt, CHARACTER_CONFIG.SKATE_ACCELERATION * traction * dt);
    nextSpeed = Math.max(0, nextSpeed - CHARACTER_CONFIG.SKATE_BRAKE_DECELERATION * brake * dt);

    if (drive > 0.12) {
      const cadence = THREE.MathUtils.clamp(1.8 + speed * 0.11, 1.8, 2.85);
      const phase = this.skatePhase + cadence * dt;
      if (Math.floor(phase) > Math.floor(this.skatePhase)) {
        context.skatePush = drive;
        if (nextSpeed < cruise + CHARACTER_CONFIG.SKATE_PUSH_SPEED) {
          nextSpeed = Math.min(cruise + CHARACTER_CONFIG.SKATE_PUSH_SPEED, nextSpeed + drive * CHARACTER_CONFIG.SKATE_PUSH_SPEED);
        }
      }
      this.skatePhase = phase % 2;
    } else {
      this.skatePhase = SKATE_START_PHASE;
    }
    context.skatePhase = this.skatePhase;
    context.skateDrive = drive;
    context.skateBrake = brake;
    context.targetVelocity.copy(direction).multiplyScalar(cruise * traction);

    if (hasInput && drive > 0 && speed <= SKATE_PIVOT_SPEED) {
      velocity.copy(direction).multiplyScalar(nextSpeed);
    } else if (speed > 0) {
      const turn = CHARACTER_CONFIG.SKATE_TURN_RATE * dt * THREE.MathUtils.clamp(6 / speed, 0.65, 1.6)
        * (1 - Math.max(brake, reversal) * 0.94);
      velocity.applyAxisAngle(n, THREE.MathUtils.clamp(angle, -turn, turn)).multiplyScalar(nextSpeed / speed);
    }

    if (Number.isFinite(velocity.x) && Number.isFinite(velocity.y) && Number.isFinite(velocity.z)) {
      context.appliedImpulse.addScaledVector(this.vDelta.subVectors(velocity, currentVelocity), body.mass());
      body.setLinvel(velocity.addScaledVector(n, -ICE_STICK), true);
    }
  }
}

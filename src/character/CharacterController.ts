import * as THREE from 'three';
import { seedTreeType } from '../gathering/TreeNursery';
import { flowerPlanting } from '../world/FlowerSpecies';
import type { GroundAim, GroundAimHit } from '../gathering/GroundAim';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { CharacterModel, AnimationState } from './CharacterModel';
import { PLAYER_APPEARANCE } from './CharacterAppearance';
import { InputManager } from '../input/InputManager';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { CHARACTER_CONFIG, COLLISION_GROUPS } from '../config/constants';
import { Ragdoll } from './Ragdoll';
import { IAbility, CharacterContext, GroundInfo } from './abilities/IAbility';
import { MovementAbility } from './abilities/MovementAbility';
import { JumpAbility } from './abilities/JumpAbility';
import { SprintAbility } from './abilities/SprintAbility';
import { CrouchAbility } from './abilities/CrouchAbility';
import { DashAbility } from './abilities/DashAbility';
import { CarryAbility } from './abilities/CarryAbility';
import { WallClimbAbility } from './abilities/WallClimbAbility';
import { SwimAbility } from './abilities/SwimAbility';
import { OxygenAbility } from './abilities/OxygenAbility';
import { BuildAbility } from './abilities/BuildAbility';
import { FarmingAbility } from './abilities/FarmingAbility';
import { GatheringAbility } from './abilities/GatheringAbility';
import { ForestZone } from '../forest/ForestZone';
import { PropTreeField } from '../gathering/PropTreeField';
import { RockField } from '../gathering/RockField';
import { BuildingManager } from '../building/BuildingManager';
import { PreviewGhostRenderer } from '../building/PreviewGhostRenderer';
import { PieceSelectionSystem } from '../building/PieceSelectionSystem';
import { ParticleManager } from '../particles/ParticleManager';
import { WaterEffects } from '../scene/WaterEffects';
import { WaterParticleSystem } from '../particles/WaterParticleSystem';
import { FarmingManager } from '../farming/FarmingManager';
import { InventoryManager } from '../inventory/InventoryManager';

export interface CharacterTelemetry {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  speed: number;
  appliedImpulse: THREE.Vector3;
  targetVelocity: THREE.Vector3;
  groundNormal: THREE.Vector3;
  slopeAngleDeg: 0 | number;
  isGrounded: boolean;
  isWalkableSlope: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  isDashing: boolean;
  isClimbing: boolean;
  isHoldingObject: boolean;
  isAiming: boolean;
  isSwimming: boolean;
  swimDepth: number;
  oxygen: number;
  maxOxygen: number;
  oxygenRatio: number;
  isUnderwater: boolean;
  isDrowning: boolean;
  justRefilled: boolean;
  activeWeapon: number;
  canMantle: boolean;
  isMantling: boolean;
  coyoteTimeActive: boolean;
  isBuildModeActive: boolean;
  selectedBuildingPiece: string;
}

export interface GroundRayDebugInfo {
  id: string;
  name: string;
  origin: THREE.Vector3;
  target: THREE.Vector3;
  hitPoint: THREE.Vector3 | null;
  hitNormal: THREE.Vector3 | null;
  isHit: boolean;
  distance: number;
}

const DOWN_DIR = new THREE.Vector3(0, -1, 0);
const PROBE_OFFSETS = [
  { id: 'center', name: 'Center Ray', dx: 0, dz: 0 },
  { id: 'front', name: 'Front Ray', dx: 1, dz: 0 },
  { id: 'back', name: 'Back Ray', dx: -1, dz: 0 },
  { id: 'left', name: 'Left Ray', dx: 0, dz: 1 },
  { id: 'right', name: 'Right Ray', dx: 0, dz: -1 },
];

export class CharacterController {
  public body!: RAPIER.RigidBody;
  public collider!: RAPIER.Collider;
  public model: CharacterModel;
  public spawnPosition: THREE.Vector3;
  public particleManager: ParticleManager | null = null;

  // Abilities container (modular architecture)
  public abilities: IAbility[] = [];
  public swimAbility!: SwimAbility;
  public oxygenAbility!: OxygenAbility;
  private jumpAbility!: JumpAbility;
  public carryAbility!: CarryAbility;
  public wallClimbAbility!: WallClimbAbility;

  // Ground detection state & 5 Raycast visualizer info
  public groundInfo: GroundInfo = {
    isGrounded: false,
    distance: 0,
    normal: new THREE.Vector3(0, 1, 0),
    slopeAngleDeg: 0,
    isWalkableSlope: true,
    surfaceHitPoint: new THREE.Vector3(),
  };

  public groundRaysDebug: GroundRayDebugInfo[] = [];
  /** Set by DebugRenderer: the ray list (5 entries + 10 vectors a frame) is garbage when nobody draws it. */
  public collectGroundRaysDebug = false;
  private readonly probeScratch = new THREE.Vector3();
  private readonly avgNormalScratch = new THREE.Vector3();
  private readonly closestScratch = new THREE.Vector3();
  private readonly rayOut = { hit: null as RAPIER.RayColliderHit | null, normal: new THREE.Vector3(), point: new THREE.Vector3() };
  private readonly moveDirScratch = new THREE.Vector3();

  /** Updates groundInfo in place (it is read by reference all over, a new object per frame is garbage). */
  private setGroundInfo(grounded: boolean, distance: number, nx: number, ny: number, nz: number, slope: number, walkable: boolean, px: number, py: number, pz: number): void {
    const g = this.groundInfo;
    g.isGrounded = grounded;
    g.distance = distance;
    g.normal.set(nx, ny, nz);
    g.slopeAngleDeg = slope;
    g.isWalkableSlope = walkable;
    g.surfaceHitPoint.set(px, py, pz);
  }

  private wasGrounded: boolean = false;
  /** Collider under the feet from the last ground probe (null in the air). */
  public groundCollider: RAPIER.Collider | null = null;
  /**
   * Step sounds: called on every foot plant (intensity ~0.35..1) and on landing (intensity > 1),
   * with the point on the ground and the collider it belongs to.
   */
  public onFootstep: ((intensity: number, point: THREE.Vector3, collider: RAPIER.Collider | null) => void) | null = null;
  private previousYVelocity: number = 0;
  /**
   * Fall damage: called on touching down after a fall, with the height dropped (metres, the
   * lower of the measured drop from the highest point in the air and the height the impact speed
   * implies) and the impact speed (m/s). Not called for landings in water or off a climb.
   */
  public onHardLanding: ((fallHeight: number, impactSpeed: number) => void) | null = null;
  /** Highest body Y since the feet last touched ground / water / a wall being climbed. */
  private fallPeakY = Number.NaN;

  // Real-time tweakable parameters
  public walkSpeed: number = CHARACTER_CONFIG.WALK_SPEED;
  public sprintSpeed: number = CHARACTER_CONFIG.SPRINT_SPEED;
  public crouchSpeed: number = CHARACTER_CONFIG.CROUCH_SPEED;
  public jumpForce: number = CHARACTER_CONFIG.JUMP_IMPULSE;
  public jumpCutMultiplier: number = CHARACTER_CONFIG.JUMP_CUT_MULTIPLIER;
  public airControl: number = CHARACTER_CONFIG.AIR_CONTROL_FACTOR;
  private onIce = false;
  /** Brake pressure on the ice, or null when neither skate is in use. */
  public skateContact: number | null = null;
  public skatePush = 0;
  private skateSpinTime = 0;
  private readonly movementAbility = new MovementAbility();
  /** The engine samples the terrain using the current ground probe. */
  public sampleGround?: (point: THREE.Vector3 | null, collider: RAPIER.Collider | null) => void;
  /** Share of the usual speed on the ground underfoot (set by the engine: mud, puddles). */
  public groundSpeed = 1;
  public setIceContact(onIce: boolean): void {
    this.onIce = onIce;
  }
  public maxWalkableSlope: number = CHARACTER_CONFIG.MAX_WALKABLE_SLOPE_DEG;

  public get allowSteepSlopeJump(): boolean {
    return this.jumpAbility.allowSteepSlopeJump;
  }
  public set allowSteepSlopeJump(val: boolean) {
    this.jumpAbility.allowSteepSlopeJump = val;
  }

  public get allowWallClimb(): boolean {
    return this.wallClimbAbility ? this.wallClimbAbility.enabled : true;
  }
  public set allowWallClimb(val: boolean) {
    if (this.wallClimbAbility) {
      this.wallClimbAbility.enabled = val;
    }
  }

  // Telemetry for Debug Panel
  public telemetry: CharacterTelemetry = {
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    speed: 0,
    appliedImpulse: new THREE.Vector3(),
    targetVelocity: new THREE.Vector3(),
    groundNormal: new THREE.Vector3(0, 1, 0),
    slopeAngleDeg: 0,
    isGrounded: false,
    isWalkableSlope: true,
    isSprinting: false,
    isCrouching: false,
    isDashing: false,
    isClimbing: false,
    isHoldingObject: false,
    activeWeapon: 0,
    isAiming: false,
    isSwimming: false,
    swimDepth: 0,
    oxygen: 100,
    maxOxygen: 100,
    oxygenRatio: 1.0,
    isUnderwater: false,
    isDrowning: false,
    justRefilled: false,
    canMantle: false,
    isMantling: false,
    coyoteTimeActive: false,
    isBuildModeActive: false,
    selectedBuildingPiece: '',
  };

  private tempVelocity = new THREE.Vector3();
  private tempImpulse = new THREE.Vector3();
  private tempTargetVelocity = new THREE.Vector3();
  public forestZone: any = null;
  private equippedInventoryItem: string | null = null;
  private holdingHammer = false;
  public buildAbility!: BuildAbility;
  public farmingAbility!: FarmingAbility;
  public gatheringAbility!: GatheringAbility;
  /** Holds the player back (spider webs): may change the velocity, returns true if it did. */
  public restraint: ((vel: THREE.Vector3, dt: number) => boolean) | null = null;
  /** Crosshair-on-the-ground for the shovel and planting (wired by the engine). */
  public groundAim: GroundAim | null = null;
  private readonly aimPlayerPos = new THREE.Vector3();
  /** Reused render-only player position; never used by physics or gameplay queries. */
  private readonly renderPositionScratch = new THREE.Vector3();
  private readonly restraintVel = new THREE.Vector3();

  constructor(
    private physics: PhysicsWorld,
    private scene: THREE.Scene,
    spawnPos: THREE.Vector3 = new THREE.Vector3(0, 3, 0),
    particleManager?: ParticleManager
  ) {
    this.spawnPosition = spawnPos.clone();
    this.model = new CharacterModel();
    void this.model.setAppearance(PLAYER_APPEARANCE).catch((error) => console.warn('[Character] appearance failed:', error));
    this.model.faceAnimation.idleGlances = true;
    this.model.onFootstep = (intensity) => this.onFootstep?.(intensity, this.groundInfo.surfaceHitPoint, this.groundCollider);
    this.scene.add(this.model.group);
    if (particleManager) {
      this.particleManager = particleManager;
    }

    this.createPhysicsBody(spawnPos);
    this.initAbilities();
  }

  private createPhysicsBody(pos: THREE.Vector3): void {
    // Create Rapier Dynamic Rigid Body
    const bodyDesc = this.physics.rapier.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      // Lock rotations so character remains vertical (does not topple like a physics ragdoll)
      .lockRotations()
      .setLinearDamping(0.2)
      .setAngularDamping(0.0)
      .setCcdEnabled(true); // Continuous collision detection to prevent tunneling

    this.body = this.physics.world.createRigidBody(bodyDesc);
    this.body.lockRotations(true, true);

    // Create Capsule Collider (Half-height = 0.45m, Radius = 0.30m -> Total height 1.50m)
    const colliderDesc = this.physics.rapier.ColliderDesc.capsule(
      CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT,
      CHARACTER_CONFIG.CAPSULE_RADIUS
    )
      .setMass(CHARACTER_CONFIG.MASS)
      // Movement handles traction, so surface friction must not slow jumps along walls.
      .setFriction(0.0)
      .setFrictionCombineRule(this.physics.rapier.CoefficientCombineRule.Min)
      .setRestitution(0.0)
      .setCollisionGroups(
        this.physics.packCollisionGroups(
          COLLISION_GROUPS.CHARACTER,
          COLLISION_GROUPS.ENVIRONMENT | COLLISION_GROUPS.DYNAMIC_PROPS | COLLISION_GROUPS.TRIGGERS
        )
      );

    this.collider = this.physics.world.createCollider(colliderDesc, this.body);
    this.physics.registerInterpolatedBody(this.body);
  }

  private initAbilities(): void {
    this.swimAbility = new SwimAbility();
    this.abilities.push(this.swimAbility);

    this.oxygenAbility = new OxygenAbility();
    this.abilities.push(this.oxygenAbility);

    this.abilities.push(new SprintAbility());
    this.abilities.push(new CrouchAbility());
    this.abilities.push(new DashAbility());
    this.abilities.push(this.movementAbility);

    this.carryAbility = new CarryAbility();
    this.carryAbility.getFacingDirection = () => this.getFacingDirection();
    this.carryAbility.getFacingAngle = () => this.getFacingAngle();
    this.abilities.push(this.carryAbility);

    this.wallClimbAbility = new WallClimbAbility();
    this.abilities.push(this.wallClimbAbility);

    this.jumpAbility = new JumpAbility();
    this.jumpAbility.onJumpTriggered = () => {
      this.model.triggerJumpLaunch();
      if (!this.onIce && this.particleManager && CHARACTER_CONFIG.FOOT_DUST_ENABLED) {
        this.particleManager.emitJumpDust(this.getFeetPosition());
      }
    };
    this.abilities.push(this.jumpAbility);

    this.buildAbility = new BuildAbility();
    this.abilities.push(this.buildAbility);

    this.farmingAbility = new FarmingAbility();
    this.abilities.push(this.farmingAbility);

    this.gatheringAbility = new GatheringAbility();
    this.abilities.push(this.gatheringAbility);
  }

  public setFarmingSystems(farming: FarmingManager, inventory: InventoryManager): void {
    if (this.farmingAbility) {
      this.farmingAbility.setManagers(farming, inventory);
    }
    this.equippedInventoryItem = inventory.getEquippedItemId();
    if (this.equippedInventoryItem) {
      this.model.equipToolOrProp(this.equippedInventoryItem);
    }
    // Automatically update character model's in-hand item when equipped tool/seed changes
    inventory.subscribe((state) => {
      this.equippedInventoryItem = state.equippedItemId;
      this.syncHeldItem();
    });
  }

  /** The hotbar item is in the hand, except in build mode, where the player holds a hammer. */
  private syncHeldItem(): void {
    this.holdingHammer = !!this.buildAbility?.isBuildModeActive;
    this.model.equipToolOrProp(this.holdingHammer ? 'hammer' : this.equippedInventoryItem);
  }

  public setGatheringSystems(forest: ForestZone, rocks: RockField, inventory: InventoryManager, propTrees: PropTreeField | null = null): void {
    this.gatheringAbility.setSystems(forest, rocks, inventory, propTrees);
    // The weapon-slot axe [6] chops the same trees
    this.setForestZone(forest);
  }

  public setBuildingSystems(manager: BuildingManager, ghostRenderer: PreviewGhostRenderer, pieceSelectionSystem?: PieceSelectionSystem): void {
    if (this.buildAbility) {
      this.buildAbility.setBuildingSystems(manager, ghostRenderer, pieceSelectionSystem);
    }
  }

  public setWaterSystems(waterEffects: WaterEffects, waterParticles: WaterParticleSystem): void {
    if (this.swimAbility) {
      this.swimAbility.waterEffects = waterEffects;
      this.swimAbility.waterParticles = waterParticles;
    }
    if (this.oxygenAbility) {
      this.oxygenAbility.waterParticles = waterParticles;
    }
    this.model.applyCausticsProjection(waterEffects);
  }

  public setForestZone(forestZone: any): void {
    this.forestZone = forestZone;
  }

  public getFacingDirection(): THREE.Vector3 {
    const angle = this.model.group.rotation.y;
    return new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle)).normalize();
  }

  public getFacingAngle(): number {
    return this.model.group.rotation.y;
  }

  public getFeetPosition(): THREE.Vector3 {
    if (!this.body || !this.body.isValid() || !this.physics.isInitialized()) {
      return this.spawnPosition.clone();
    }
    try {
      const t = this.body.translation();
      return new THREE.Vector3(t.x, t.y - 0.75, t.z);
    } catch {
      return this.spawnPosition.clone();
    }
  }

  /**
   * Multi-raycast ground detection:
   * Probes central point and 4 cardinal offsets around the capsule perimeter (5 rays total)
   */
  private updateGroundDetection(): void {
    const translation = this.body.translation();
    const linvel = this.body.linvel();
    if (
      !translation ||
      !Number.isFinite(translation.x) ||
      !Number.isFinite(translation.y) ||
      !Number.isFinite(translation.z)
    ) {
      return;
    }
    const centerOrigin = translation;
    const debug = this.collectGroundRaysDebug;

    const radius = CHARACTER_CONFIG.GROUND_RAY_OFFSET_RADIUS;
    const rayLength = CHARACTER_CONFIG.GROUND_RAY_LENGTH;

    // Filter group: only hit environment and static/dynamic surfaces, exclude character
    const filterGroup = this.physics.packCollisionGroups(
      COLLISION_GROUPS.CHARACTER,
      COLLISION_GROUPS.ENVIRONMENT | COLLISION_GROUPS.DYNAMIC_PROPS
    );

    let hitsCount = 0;
    let minDistance = Infinity;
    const avgNormal = this.avgNormalScratch.set(0, 0, 0);
    const closestPoint = this.closestScratch.set(0, 0, 0);
    let closestCollider: RAPIER.Collider | null = null;
    if (debug || this.groundRaysDebug.length) this.groundRaysDebug = [];

    // Only skip ground check if character is actively launching upward in a jump
    if (this.jumpAbility.isJumping && linvel.y > 1.2) {
      this.setGroundInfo(false, Infinity, 0, 1, 0, 0, true, 0, 0, 0);

      // Still populate ray debug origins and targets for wireframe rendering
      if (debug) for (const probe of PROBE_OFFSETS) {
        const probeOrigin = new THREE.Vector3(
          centerOrigin.x + probe.dx * radius,
          centerOrigin.y,
          centerOrigin.z + probe.dz * radius
        );
        const probeTarget = new THREE.Vector3(probeOrigin.x, probeOrigin.y - rayLength, probeOrigin.z);
        this.groundRaysDebug.push({
          id: probe.id,
          name: probe.name,
          origin: probeOrigin,
          target: probeTarget,
          hitPoint: null,
          hitNormal: null,
          isHit: false,
          distance: Infinity,
        });
      }
      return;
    }

    for (const probe of PROBE_OFFSETS) {
      // The cast doesn't keep the origin: one scratch vector unless the debug view keeps them
      const probeOrigin = (debug ? new THREE.Vector3() : this.probeScratch).set(
        centerOrigin.x + probe.dx * radius,
        centerOrigin.y,
        centerOrigin.z + probe.dz * radius
      );

      const hitResult = this.physics.castRayAndGetNormal(
        probeOrigin,
        DOWN_DIR,
        rayLength,
        this.collider,
        filterGroup,
        debug ? undefined : this.rayOut
      );

      const isWalkableHit = hitResult && hitResult.normal.y > 0.35;

      if (isWalkableHit && hitResult) {
        hitsCount++;
        avgNormal.add(hitResult.normal);
        if (hitResult.hit.timeOfImpact < minDistance) {
          minDistance = hitResult.hit.timeOfImpact;
          closestPoint.copy(hitResult.point);
          closestCollider = hitResult.hit.collider;
        }

        if (debug) this.groundRaysDebug.push({
          id: probe.id,
          name: probe.name,
          origin: probeOrigin,
          target: new THREE.Vector3(probeOrigin.x, probeOrigin.y - rayLength, probeOrigin.z),
          hitPoint: hitResult.point,
          hitNormal: hitResult.normal,
          isHit: true,
          distance: hitResult.hit.timeOfImpact,
        });
      } else if (debug) {
        this.groundRaysDebug.push({
          id: probe.id,
          name: probe.name,
          origin: probeOrigin,
          target: new THREE.Vector3(probeOrigin.x, probeOrigin.y - rayLength, probeOrigin.z),
          hitPoint: null,
          hitNormal: null,
          isHit: false,
          distance: Infinity,
        });
      }
    }

    if (hitsCount > 0) {
      if (avgNormal.lengthSq() > 0.001) {
        avgNormal.normalize();
      } else {
        avgNormal.set(0, 1, 0);
      }
      
      // Calculate angle with global up vector (0, 1, 0)
      const dotUp = THREE.MathUtils.clamp(avgNormal.y, -1, 1);
      const slopeAngleRad = Math.acos(dotUp);
      const slopeAngleDeg = THREE.MathUtils.radToDeg(slopeAngleRad);

      // Rapier's float32 normals can round a slope at the limit slightly above it.
      const isWalkable = slopeAngleDeg <= this.maxWalkableSlope + 1e-4;

      this.setGroundInfo(true, minDistance, avgNormal.x, avgNormal.y, avgNormal.z, slopeAngleDeg, isWalkable, closestPoint.x, closestPoint.y, closestPoint.z);
      this.groundCollider = closestCollider;
    } else {
      this.setGroundInfo(false, Infinity, 0, 1, 0, 0, true, 0, 0, 0);
    }
  }

  /**
   * Main per-frame update loop
   */
  private lockedMovement: InputManager['movement'] | null = null;

  /** A copy of this frame's input with every way of moving cleared (actions like E still pass). */
  private lockMovement(src: InputManager['movement']): InputManager['movement'] {
    const m = Object.assign(this.lockedMovement ?? (this.lockedMovement = { ...src }), src);
    m.forward = 0;
    m.right = 0;
    m.jump = false;
    m.jumpJustPressed = false;
    m.sprint = false;
    m.crouch = false;
    m.dash = false;
    return m;
  }

  /** Fainted: the body is a ragdoll until the next respawn. */
  private ragdoll: Ragdoll | null = null;
  private readonly ragdollPos = new THREE.Vector3();

  public get isRagdoll(): boolean {
    return !!this.ragdoll?.active;
  }

  /**
   * Goes limp: the capsule leaves the simulation and the model's parts become a physics ragdoll
   * carrying on with the current velocity. Lasts until respawn(). False if the model isn't loaded.
   */
  public startRagdoll(): boolean {
    if (!this.body || !this.physics.isInitialized() || this.isRagdoll) return false;
    this.ragdoll ??= new Ragdoll(this.physics);
    if (this.carryAbility?.isHolding) this.carryAbility.dropObject();
    const v = this.body.linvel();
    // Start the ragdoll from the exact pose currently shown on screen, not the latest physics tick.
    this.physics.getInterpolatedBodyPosition(this.body, this.renderPositionScratch);
    this.model.group.position.copy(this.renderPositionScratch);
    if (!this.ragdoll.start(this.model, new THREE.Vector3(v.x, v.y, v.z))) return false;
    this.collider.setEnabled(false);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setBodyType(this.physics.rapier.RigidBodyType.KinematicPositionBased, true);
    this.stunTimer = 0;
    return true;
  }

  private stopRagdoll(): void {
    if (!this.ragdoll?.active) return;
    this.ragdoll.stop();
    this.body.setBodyType(this.physics.rapier.RigidBodyType.Dynamic, true);
    this.collider.setEnabled(true);
  }

  public update(dt: number, input: InputManager, camera: ThirdPersonCamera): void {
    this.skateContact = null;
    this.skatePush = 0;
    if (!this.body || !this.body.isValid() || !this.physics.isInitialized()) return;

    // Limp: the parts move on their own; the (parked) capsule follows the torso for the camera
    if (this.ragdoll?.active) {
      this.ragdoll.update(dt);
      const p = this.ragdoll.torsoPosition(this.ragdollPos);
      this.body.setNextKinematicTranslation({ x: p.x, y: p.y + 0.3, z: p.z });
      this.telemetry.position.set(p.x, p.y + 0.3, p.z);
      this.telemetry.velocity.set(0, 0, 0);
      this.telemetry.speed = 0;
      return;
    }

    try {
      // 1. Respawn / Reset check
      if (input.movement.reset || this.body.translation().y < -50.0) {
        this.respawn();
        return;
      }

      // 2. Perform ground raycasts
      this.updateGroundDetection();
      const hasGround = this.groundInfo.isGrounded;
      this.sampleGround?.(hasGround ? this.groundInfo.surfaceHitPoint : null, hasGround ? this.groundCollider : null);
      const landingFromSkateJump = !this.wasGrounded && hasGround && this.onIce && this.jumpAbility.skateJumpDirection !== 0;

      // 3. Read current velocity from Rapier body
      const linvel = this.body.linvel();
      this.tempVelocity.set(linvel.x, linvel.y, linvel.z);
      this.tempImpulse.set(0, 0, 0);
      this.tempTargetVelocity.set(0, 0, 0);

      // Check for landing impact to trigger particles and Squash & Stretch
      if (!this.wasGrounded && this.groundInfo.isGrounded) {
        this.model.triggerLandingSquash(this.previousYVelocity * (landingFromSkateJump ? 0.55 : 1));
        this.model.triggerLand(this.previousYVelocity, Math.hypot(linvel.x, linvel.z));
        // Landing thud on the surface: harder falls are louder
        if (this.previousYVelocity < -2.5) {
          const intensity = Math.min(1.6, 0.7 + -this.previousYVelocity * 0.08) * (landingFromSkateJump ? 0.7 : 1);
          this.onFootstep?.(intensity, this.groundInfo.surfaceHitPoint, this.groundCollider);
        }
        if (!this.onIce && Math.abs(this.previousYVelocity) > 1.2 && this.particleManager && CHARACTER_CONFIG.FOOT_DUST_ENABLED) {
          this.particleManager.emitLandDust(this.getFeetPosition(), this.previousYVelocity);
        }
        // Fall damage: both the drop and the impact speed must say it was a real fall, so a
        // teleport or a physics pop doesn't hurt, and a slide down a slope (slow) doesn't either
        const impact = -this.previousYVelocity;
        if (impact > 0 && !Number.isNaN(this.fallPeakY) && !this.telemetry.isSwimming && !this.telemetry.isClimbing) {
          const drop = this.fallPeakY - this.body.translation().y;
          const g = Math.abs(this.physics.getGravity()) || 22;
          const height = Math.min(drop, (impact * impact) / (2 * g));
          if (height > 0) this.onHardLanding?.(height, impact);
        }
      }
      // Track the top of the fall: reset whenever something holds the player up
      {
        const y = this.body.translation().y;
        if (this.groundInfo.isGrounded || this.telemetry.isSwimming || this.telemetry.isClimbing || Number.isNaN(this.fallPeakY)) {
          this.fallPeakY = y;
        } else if (y > this.fallPeakY) {
          this.fallPeakY = y;
        }
      }
      this.wasGrounded = this.groundInfo.isGrounded;
      this.previousYVelocity = linvel.y;
      // A fatal landing turned the player into a ragdoll: nothing else moves the capsule now
      if (this.ragdoll?.active) return;

      // Harvesting (while the hold bar fills and the pick-up plays) and watering root the player:
      // movement, jumping and dashing are ignored until the action's animation has finished
      // A knockback (a pest's hit) also takes the controls away for a moment
      if (this.stunTimer > 0) this.stunTimer = Math.max(0, this.stunTimer - dt);
      const actionLocked = this.model.isActionLocked() || !!this.farmingAbility?.isHarvestHolding || this.stunTimer > 0;
      const move = actionLocked ? this.lockMovement(input.movement) : input.movement;

      const cameraForward = camera.getForwardVector();
      const cameraRight = camera.getRightVector();
      const cameraPosition = camera.getPosition();
      const cameraWorldDirection = camera.getWorldDirection();

      // The shovel or flowers in hand: aimed at the ground at once (crosshair, closer camera), like the
      // slingshot with RMB (the state checks use last frame's, the abilities that set them run below)
      const held = this.equippedInventoryItem;
      const groundTool = held === 'shovel' || held === 'dynamite' || !!flowerPlanting(held) || !!seedTreeType(held);
      const isGroundAiming = groundTool && !this.telemetry.isSwimming && !this.telemetry.isClimbing
        && !this.carryAbility?.isHolding && !this.buildAbility?.isBuildModeActive && !this.stunTimer;
      let groundAim: GroundAimHit | null = null;
      if (isGroundAiming && this.groundAim) {
        const bt = this.body.translation();
        groundAim = this.groundAim.update(cameraPosition, cameraWorldDirection, this.aimPlayerPos.set(bt.x, bt.y, bt.z));
      }

      // 4. Build Context and execute modular abilities
      const context: CharacterContext = {
        body: this.body,
        collider: this.collider,
        physics: this.physics,
        input: move,
        ground: this.groundInfo,
        cameraForward,
        cameraRight,
        cameraPosition,
        cameraWorldDirection,
        camera,
        currentVelocity: this.tempVelocity,
        targetVelocity: this.tempTargetVelocity,
        appliedImpulse: this.tempImpulse,
        isSprinting: false,
        isCrouching: false,
        isDashing: false,
        isJumping: this.jumpAbility.isJumping,
        isClimbing: this.wallClimbAbility ? this.wallClimbAbility.isClimbing : false,
        isHoldingObject: this.carryAbility ? this.carryAbility.isHolding : false,
        isSwimming: false,
        swimDepth: 0,
        oxygen: this.oxygenAbility ? this.oxygenAbility.currentOxygen : 100,
        maxOxygen: this.oxygenAbility ? this.oxygenAbility.maxOxygen : 100,
        oxygenRatio: this.oxygenAbility ? this.oxygenAbility.currentOxygen / this.oxygenAbility.maxOxygen : 1.0,
        isUnderwater: this.oxygenAbility ? this.oxygenAbility.isUnderwater : false,
        isDrowning: this.oxygenAbility ? this.oxygenAbility.isDrowning : false,
        canMantle: this.swimAbility ? this.swimAbility.canMantle : false,
        isMantling: this.swimAbility ? this.swimAbility.isMantling : false,
        isBuildModeActive: this.buildAbility ? this.buildAbility.isBuildModeActive : false,
        activeWeapon: this.model.activeWeapon,
        isAiming: false,
        groundAim,
        isGroundAiming,
        particleManager: this.particleManager,
        model: this.model,
        forestZone: this.forestZone,
        walkSpeed: this.walkSpeed,
        sprintSpeed: this.sprintSpeed,
        crouchSpeed: this.crouchSpeed,
        jumpForce: this.jumpForce,
        jumpCutMultiplier: this.jumpCutMultiplier,
        airControl: this.airControl,
        isOnIce: this.onIce,
        isSkating: false,
        skateDrive: 0,
        skateBrake: 0,
        skatePhase: 0,
        skatePush: 0,
        skateShoreStep: 0,
        skateJumpDirection: this.jumpAbility.skateJumpDirection,
        groundSpeed: this.groundSpeed,
        gravity: this.physics.getGravity(),
      };

      for (const ability of this.abilities) {
        ability.update(dt, context);
      }
      const building = !!this.buildAbility?.isBuildModeActive;
      if (building !== this.holdingHammer) this.syncHeldItem();
      // Something holding the player back (a spider web): it gets the last word on the velocity
      if (this.restraint) {
        const lv = this.body.linvel();
        this.restraintVel.set(lv.x, lv.y, lv.z);
        if (this.restraint(this.restraintVel, dt)) this.body.setLinvel(this.restraintVel, true);
      }
      // Aiming the slingshot: RMB held with it in hand, on foot (not swimming, climbing, carrying or building)
      context.isAiming = (!!move.aim && this.model.activeWeapon === 15 && !context.isSwimming && !context.isClimbing
        && !context.isHoldingObject && !context.isBuildModeActive && !actionLocked)
        // Shovel / planting: the aim holds through the dig swing (the camera doesn't jump out and back)
        || (isGroundAiming && !context.isSwimming && !context.isClimbing);

      // 5. Update Locomotion Dust Particles
      if (this.particleManager && CHARACTER_CONFIG.FOOT_DUST_ENABLED) {
        this.particleManager.updateLocomotionDust(
          dt,
          this.getFeetPosition(),
          this.tempVelocity,
          this.groundInfo.isGrounded && !this.onIce,
          context.isSprinting
        );
      }

      // 6. Synchronize the visible mannequin with the interpolated physics pose.
      // The body itself remains authoritative for all gameplay and collision calculations.
      const trans = this.body.translation();
      this.physics.getInterpolatedBodyPosition(this.body, this.renderPositionScratch);
      this.model.group.position.copy(this.renderPositionScratch);

      // Compute target facing rotation angle based on movement or input
      let targetFacingAngle: number | null = null;
      const isMovingInput = Math.abs(move.forward) > 0.01 || Math.abs(move.right) > 0.01;
      const skating = context.isSkating && !context.isJumping && !context.isClimbing && !context.isSwimming;
      const skateJump = context.skateJumpDirection !== 0;
      this.skateSpinTime = skateJump ? this.skateSpinTime + dt : 0;
      const spinDuration = THREE.MathUtils.clamp(1.55 * this.jumpForce / Math.abs(context.gravity), 0.16, 0.6);
      const skateSpin = context.skateJumpDirection * 2 * Math.PI * THREE.MathUtils.smoothstep(this.skateSpinTime, 0, spinDuration);
      const visualVelocity = skating || skateJump ? this.body.linvel() : linvel;
      const horizontalSpeed = Math.hypot(visualVelocity.x, visualVelocity.z);

      if (context.isAiming && this.model.activeWeapon === 15) {
        // Aiming the slingshot: the body turns with the view, so the shot leaves where the crosshair is.
        // The shovel / planting aim leaves the body free: it turns to the spot only to act.
        targetFacingAngle = Math.atan2(cameraForward.x, cameraForward.z);
      } else if (context.isClimbing && this.wallClimbAbility) {
        const wallNorm = this.wallClimbAbility.wallNormal;
        if (wallNorm.lengthSq() > 0.001) {
          targetFacingAngle = Math.atan2(-wallNorm.x, -wallNorm.z);
        }
      } else if (this.gatheringAbility?.swingFacing != null && !isMovingInput) {
        // Chopping / mining: keep facing the tree or rock being struck (like the pickaxe always did)
        targetFacingAngle = this.gatheringAbility.swingFacing;
      } else if ((skating || skateJump || context.skateShoreStep > 0) && horizontalSpeed > 0.2) {
        targetFacingAngle = Math.atan2(visualVelocity.x, visualVelocity.z);
      } else if (this.lockFacing !== null && !isMovingInput && !context.isSwimming && !context.isHoldingObject) {
        // Locked onto an enemy: standing still the player turns to face it (moving, they face where
        // they run; an axe swing still turns them to the enemy, since the camera looks at it)
        targetFacingAngle = this.lockFacing;
      } else if (this.model.activeWeapon === 6 && this.model.axeSwingProgress > 0) {
        // Face where the camera looks while swinging the axe
        targetFacingAngle = Math.atan2(cameraForward.x, cameraForward.z);
      } else if (isMovingInput) {
        // Naturally face the movement direction when walking/running (in normal mode, build mode, and paint mode)
        const moveDir = this.moveDirScratch.set(0, 0, 0)
          .addScaledVector(cameraForward, move.forward)
          .addScaledVector(cameraRight, move.right);
        targetFacingAngle = Math.atan2(moveDir.x, moveDir.z);
      } else if (context.isSwimming && (linvel.x * linvel.x + linvel.z * linvel.z) > 0.02) {
        targetFacingAngle = Math.atan2(linvel.x, linvel.z);
      }

      const isClimbingMoving = context.isClimbing && (Math.abs(move.forward) > 0.05 || Math.abs(move.right) > 0.05);

      camera.isAiming = context.isAiming;
      camera.isBuilding = this.buildAbility ? this.buildAbility.isBuildModeActive : false;

      const animState: AnimationState = {
        isGrounded: this.groundInfo.isGrounded && !skateJump,
        isMoving: context.isSwimming
          ? (horizontalSpeed > 0.15 || Math.abs(linvel.y) > 0.15)
          : horizontalSpeed > 0.25,
        isSprinting: context.isSprinting,
        isCrouching: context.isCrouching,
        isDashing: context.isDashing,
        isSkating: skating || (landingFromSkateJump && !skateJump && !context.isClimbing && !context.isSwimming),
        skateDrive: skating ? context.skateDrive : 0,
        skateBrake: skating ? context.skateBrake : 0,
        skatePhase: context.skatePhase,
        skateShoreStep: context.isJumping ? 0 : context.skateShoreStep,
        skateSpin: skateJump ? skateSpin : undefined,
        isClimbing: context.isClimbing,
        isClimbingMoving: isClimbingMoving,
        isHoldingObject: this.carryAbility.isHolding,
        isSwimming: context.isSwimming,
        swimDepth: context.swimDepth,
        activeWeapon: this.model.activeWeapon,
        isAiming: context.isAiming,
        speed: horizontalSpeed,
        verticalVelocity: linvel.y,
        velocity3D: this.tempVelocity,
      };

      this.model.updateAnimation(dt, animState, targetFacingAngle);
      if (skating && horizontalSpeed > 0.4) {
        this.skateContact = context.skateBrake;
        this.skatePush = context.skatePush;
      }

      // 7. Update Telemetry
      this.telemetry.position.set(trans.x, trans.y, trans.z);
      this.telemetry.velocity.set(visualVelocity.x, visualVelocity.y, visualVelocity.z);
      this.telemetry.speed = horizontalSpeed;
      this.telemetry.appliedImpulse.copy(this.tempImpulse);
      this.telemetry.targetVelocity.copy(this.tempTargetVelocity);
      this.telemetry.groundNormal.copy(this.groundInfo.normal);
      this.telemetry.slopeAngleDeg = this.groundInfo.slopeAngleDeg;
      this.telemetry.isGrounded = this.groundInfo.isGrounded;
      this.telemetry.isWalkableSlope = this.groundInfo.isWalkableSlope;
      this.telemetry.isSprinting = context.isSprinting;
      this.telemetry.isCrouching = context.isCrouching;
      this.telemetry.isDashing = context.isDashing;
      this.telemetry.isClimbing = context.isClimbing;
      this.telemetry.isHoldingObject = this.carryAbility.isHolding;
      this.telemetry.activeWeapon = this.model.activeWeapon;
      this.telemetry.isAiming = context.isAiming;
      this.telemetry.isSwimming = context.isSwimming;
      this.telemetry.swimDepth = context.swimDepth;
      this.telemetry.oxygen = context.oxygen;
      this.telemetry.maxOxygen = context.maxOxygen;
      this.telemetry.oxygenRatio = context.oxygenRatio;
      this.telemetry.isUnderwater = context.isUnderwater;
      this.telemetry.isDrowning = context.isDrowning;
      this.telemetry.justRefilled = this.oxygenAbility ? this.oxygenAbility.justRefilled : false;
      this.telemetry.canMantle = this.swimAbility ? this.swimAbility.canMantle : false;
      this.telemetry.isMantling = this.swimAbility ? this.swimAbility.isMantling : false;
      this.telemetry.isBuildModeActive = this.buildAbility ? this.buildAbility.isBuildModeActive : false;
      this.telemetry.selectedBuildingPiece = this.buildAbility ? this.buildAbility.getTelemetry().selectedPieceName : '';
    } catch (err) {
      console.warn('[CharacterController] update error:', err);
    }
  }

  /** Seconds the player stays knocked back without control. */
  public stunTimer = 0;

  /** Yaw towards the locked-on enemy (set by the engine each frame; null when not locked). */
  public lockFacing: number | null = null;

  /** Throws the player away from a hit (horizontal direction `dir`) and stuns them briefly. */
  public knockback(dir: THREE.Vector3, power: number, stunSeconds = 0.5): void {
    if (!this.body || !this.physics.isInitialized() || this.isRagdoll) return;
    const len = Math.hypot(dir.x, dir.z) || 1;
    this.body.setGravityScale(1.0, true);
    this.body.setLinvel({ x: (dir.x / len) * power, y: 3.2 + power * 0.25, z: (dir.z / len) * power }, true);
    this.stunTimer = Math.max(this.stunTimer, stunSeconds);
    this.model.triggerLandingSquash(-6);
  }

  public respawn(customPos?: THREE.Vector3): void {
    this.clearSkating();
    this.jumpAbility?.reset();
    if (!this.body || !this.physics.isInitialized()) return;
    try {
      this.stopRagdoll();
      if (this.carryAbility) {
        this.carryAbility.dropObject();
      }
      if (this.oxygenAbility) {
        this.oxygenAbility.reset();
      }
      const p = customPos || this.spawnPosition;
      if (Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)) {
        this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, true);
        this.physics.resetBodyInterpolation(this.body);
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setGravityScale(1.0, true);
        this.model.group.position.set(p.x, p.y, p.z);
        // A teleport is not a fall
        this.previousYVelocity = 0;
        this.fallPeakY = Number.NaN;
      }
    } catch (err) {
      console.warn('[CharacterController] respawn error:', err);
    }
  }

  public clearSkating(): void {
    this.skateContact = null;
    this.skatePush = this.skateSpinTime = 0;
    this.movementAbility.resetSkating();
    if (this.jumpAbility) this.jumpAbility.skateJumpDirection = 0;
  }

  /** Keep the visible player attached to Rapier while gameplay input/animation is paused in the editor. */
  public syncEditorVisual(dt: number): void {
    if (!this.body || !this.body.isValid() || !this.physics.isInitialized() || this.ragdoll?.active) return;
    this.updateGroundDetection();
    this.physics.getInterpolatedBodyPosition(this.body, this.renderPositionScratch);
    this.model.group.position.copy(this.renderPositionScratch);
    const v = this.body.linvel();
    this.tempVelocity.set(v.x, v.y, v.z);
    this.model.updateAnimation(Math.min(dt, 0.05), {
      isGrounded: this.groundInfo.isGrounded,
      isMoving: false,
      isSprinting: false,
      isCrouching: false,
      isDashing: false,
      isClimbing: false,
      isHoldingObject: false,
      isSwimming: this.telemetry.isSwimming,
      swimDepth: this.telemetry.swimDepth,
      activeWeapon: this.model.activeWeapon,
      isAiming: false,
      speed: 0,
      verticalVelocity: v.y,
      velocity3D: this.tempVelocity,
    }, null);
  }

  /** Position of the visible character root for camera/rendering; gameplay should use getPosition(). */
  public getRenderPosition(): THREE.Vector3 {
    if (!this.body || !this.physics.isInitialized()) {
      return this.renderPositionScratch.copy(this.spawnPosition);
    }
    return this.physics.getInterpolatedBodyPosition(this.body, this.renderPositionScratch);
  }

  public getPosition(): THREE.Vector3 {
    if (!this.body || !this.physics.isInitialized()) {
      return this.spawnPosition.clone();
    }
    try {
      const t = this.body.translation();
      return new THREE.Vector3(t.x, t.y, t.z);
    } catch {
      return this.spawnPosition.clone();
    }
  }
}

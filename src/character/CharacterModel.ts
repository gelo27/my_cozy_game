import { FishingPose } from '../gameplay/fishing/FishingPose';
import type { RodState } from '../gameplay/fishing/FishingPose';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CHARACTER_CONFIG } from '../config/constants';
import { createTool, loadToolModel, type ToolModelId } from './ToolModels';
import { DIG_DURATION, DIG_HAND_SLIDE, DIG_TOP_HAND, digPoseWeight, sampleDigPose, type DigPose } from './DigPose';
import { FarmingMeshGenerator } from '../farming/FarmingMeshGenerator';
import { BakedLocomotion } from './BakedLocomotion';
import { applyFaceShader, FaceAnimation } from './FaceAnimation';
import { applyHairShader, CharacterHair } from './CharacterHair';
import { CharacterHat } from './CharacterHat';
import { CharacterAccessories } from './CharacterAccessories';
import { applyClothingShader, CLOTHING_OVERLAY, CLOTHING_PIECES, loadCharacterClothing, type CharacterClothingId } from './CharacterClothing';
import type { NpcAtlasRegion, NpcRenderPart } from './NpcAppearance';
import { preloadCharacterAppearance, type CharacterAppearance } from './CharacterAppearance';

export interface AnimationState {
  isGrounded: boolean;
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  isDashing: boolean;
  isSkating?: boolean;
  skateDrive?: number;
  skateBrake?: number;
  skatePhase?: number;
  skateShoreStep?: number;
  skateSpin?: number;
  isClimbing?: boolean;
  isClimbingMoving?: boolean;
  isHoldingObject?: boolean;
  isSwimming?: boolean;
  swimDepth?: number;
  activeWeapon?: number;
  isAiming?: boolean;
  speed: number;
  verticalVelocity: number;
  velocity3D?: THREE.Vector3;
}

/** Handlebar the rider holds: both grips in world space and the bars' turn (rad, + towards +X). */
export interface BarHold {
  right: THREE.Vector3;
  left: THREE.Vector3;
  steer: number;
}

/** Blocky character (6-bone rig, clips named in CAPS: locomotion, jump phases, swimming, tool use). */
const MODEL_URL = `${import.meta.env.BASE_URL}models/character.glb`;

/** Riding with a handlebar: torso pitch (rad), shares of the bar angle the torso and head turn by. */
const RIDE_TORSO_LEAN = 0.1;
const RIDE_TORSO_TWIST = 0.55;
const RIDE_HEAD_TURN = 0.35;
/** Where the palm sits along the arm, shoulder 0 to fingertips 1. */
const RIDE_PALM = 0.9;

/** Bone that holds tools in the source rig (the Axe/Pickaxe previews are parented to it). */
const TOOL_HAND_BONE = 'arm_1_left';
/** Grip point along the arm bone, matching the tool previews in Blender (bone tail - 0.1). */
const TOOL_GRIP_OFFSET = new THREE.Vector3(0, 1.25, 0);
/** Slingshot fork tips (the top ends of its arms) in the slingshot's own space. */
const SLING_TIP_X = 0.081;
const SLING_TIP_Y = 0.266;
const SLING_TIP_Z = 0.06;
/** How far back (m, world) a full draw pulls the pouch. */
const SLING_PULL = 0.3;
const SLING_Z = new THREE.Vector3(0, 0, 1);
const slingTmpA = new THREE.Vector3();
const slingTmpB = new THREE.Vector3();

/** Leg bones whose meshes are sampled to measure how fast each clip moves the feet over the ground. */
const LEG_BONES = ['leg_1_right', 'leg_1_left'];
const SKATE_BLADE_Y = -0.033;
const SKATE_BLADE_HEIGHT = 0.023;
/** Ground speed fallbacks (m/s) measured on the exported clips, used if measuring fails. */
const FALLBACK_GROUND_SPEED = { WALK: 0.63, RUN: 2.9 };
/** WALK is stretched up to this playback rate before RUN takes over. */
const MAX_WALK_TIME_SCALE = 2.0;
/** Speed band (m/s) around the WALK/RUN switch so the clip does not flicker. */
const GAIT_HYSTERESIS = 0.2;
const MAX_LOCOMOTION_TIME_SCALE = 4.0;
/**
 * The RUN clip has a short stride, so matching the feet exactly makes jogging / sprinting look frantic.
 * Above this playback rate only RUN_RATE_ABOVE_KNEE of the extra speed goes into cadence (feet slide a little).
 */
const RUN_RATE_KNEE = 1.3;
const RUN_RATE_ABOVE_KNEE = 0.45;

type LocomotionClip =
  | 'IDLE' | 'WALK' | 'RUN' | 'JUMP_AIR' | 'FALL'
  | 'SWIM_IDLE' | 'SWIM_SURFACE' | 'SWIM_UNDERWATER';
type OneShotClip = 'CHOP' | 'MINE' | 'WATER' | 'JUMP_START' | 'LAND' | 'PICKUP_ONE_HAND';

const LOOPING_CLIPS: LocomotionClip[] = ['IDLE', 'WALK', 'RUN', 'JUMP_AIR', 'FALL', 'SWIM_IDLE', 'SWIM_SURFACE', 'SWIM_UNDERWATER'];
const ONE_SHOT_CLIPS: OneShotClip[] = ['CHOP', 'MINE', 'WATER', 'JUMP_START', 'LAND', 'PICKUP_ONE_HAND'];
/** Older exports lack some clips: play the closest one instead. */
const CLIP_FALLBACKS: Partial<Record<LocomotionClip | OneShotClip, string>> = {
  JUMP_AIR: 'FALL',
  SWIM_IDLE: 'IDLE',
  SWIM_SURFACE: 'WALK',
  SWIM_UNDERWATER: 'WALK',
  WATER: 'PICKUP_ONE_HAND',
};

const LOCOMOTION_FADE = 0.2;
const SWIM_FADE = 0.35;
const ONE_SHOT_FADE = 0.08;
const AXE_SWING_DURATION = 0.6;
/** Name of a modelled tool under the weapon pivot (its grip). */
const TOOL_GRIP_NAME = 'ToolGrip';
/** Weapon ids (activeWeapon) drawn with a model of their own. */
const MODELLED_TOOLS: Partial<Record<number, ToolModelId>> = { 6: 'axe', 12: 'pickaxe', 14: 'shovel', 17: 'hammer' };
/** Wrist tip (rad) through the CHOP / MINE clip: the head comes down level with the fist on the strike. */
const TOOL_SWING_TILT = 0.6;
const MINE_SWING_DURATION = 0.7;
/** JUMP_START skips its crouch (physics already launched the body) and plays the push-off at 1x. */
const JUMP_START_SKIP = 0.12;
const LAND_DURATION = 0.5;
/** LAND opens with the arms raised (the JUMP_AIR pose), so it needs a softer blend in. */
const LAND_FADE = 0.15;
/** A jump keeps the arms-up JUMP_AIR pose; FALL only takes over when dropping this fast (m/s, long falls). */
const JUMP_TO_FALL_SPEED = -9;
/** Leaving the ground without jumping keeps the ground clip this long, so bumps and slopes do not flash FALL. */
const FALL_DELAY = 0.25;
/** Default watering clip length (s); the WATER clip is ~3.2s at 1x. */
const WATERING_DURATION = 2.0;
/** One-hand pick-up after a harvest (the clip is ~1.9 s at 1x; a little brisker reads better). */
const PICKUP_DURATION = 1.3;
/** Part of the WATER clip (fraction of its length) where the can is tipped and water flows. */
const WATER_POUR_WINDOW: [number, number] = [0.2, 0.8];
/** Speed (m/s) at which the swim stroke clips play at 1x. */
const SWIM_CLIP_SPEED = 2.5;
/** Within this depth (m) of the surface the character swims on top of the water. */
const SURFACE_SWIM_DEPTH = 0.5;
/** Body pitch (rad) while swimming on the surface: legs lower, head up. */
const SURFACE_SWIM_PITCH = -0.32;

export class CharacterModel {
  public readonly faceAnimation = new FaceAnimation();
  public readonly hair = new CharacterHair();
  public readonly hat = new CharacterHat(this.hair);
  public readonly accessories = new CharacterAccessories(this.hat.material);
  public group: THREE.Group;
  public leanVisualEntity: THREE.Group;
  public squashGroup: THREE.Group;

  // Custom Model & Materials
  private customModelGroup: THREE.Group;
  private materials: THREE.Material[] = [];
  /** Body materials: skin tone times the model's COLOR_0 shading, with the clothing atlas blended over it. */
  private readonly clothingMaterials = new Set<THREE.MeshLambertMaterial>();
  private clothingId: CharacterClothingId | null = null;
  private clothingTexture: THREE.Texture | null = null;
  private clothingRequest = 0;
  private readonly skinTone = new THREE.Color(0xb98554);
  private readonly npcParts: NpcRenderPart[] = [];
  private readonly npcAccessories = new Map<string, NpcRenderPart>();

  public get clothing(): CharacterClothingId | null {
    return this.clothingId;
  }

  public get skinColor(): string {
    return `#${this.skinTone.getHexString()}`;
  }

  public setSkinColor(color: THREE.ColorRepresentation): void {
    this.skinTone.set(color);
    for (const material of this.clothingMaterials) material.color.copy(this.skinTone);
  }

  /** Layered look (skin + clothing atlas + hairstyle): the default for the player and residents. */
  public setAppearance(appearance: CharacterAppearance): Promise<void> {
    this.setSkinColor(appearance.skin);
    this.hair.setColor(appearance.hairColor);
    this.faceAnimation.lashes = appearance.lashes;
    return Promise.all([
      this.setClothing(appearance.clothing),
      this.hair.setStyle(appearance.hair),
    ]).then(() => undefined);
  }

  /** Select a shared clothing atlas; null leaves bare skin. */
  public async setClothing(id: CharacterClothingId | null): Promise<void> {
    const request = ++this.clothingRequest;
    const texture = id === null ? null : await loadCharacterClothing(id);
    if (request !== this.clothingRequest) return;
    const oldPiece = this.clothingId && CLOTHING_PIECES[this.clothingId];
    const piece = id && CLOTHING_PIECES[id];
    this.clothingId = id;
    this.clothingTexture = texture;
    this.applyClothingMaterials();
    if (oldPiece && oldPiece !== piece) void this.accessories.set(oldPiece, false);
    // The outfit is complete without its piece, so a failed download must not undo the change.
    if (piece) await this.accessories.set(piece, true).catch((error) => console.warn(`[CharacterModel] ${piece} failed:`, error));
  }

  private applyClothingMaterials(): void {
    for (const material of this.clothingMaterials) {
      // USE_MAP is compiled in, so the program must rebuild when the atlas appears or goes.
      if (!material.map !== !this.clothingTexture) material.needsUpdate = true;
      material.map = this.clothingTexture;
      material.color.copy(this.skinTone);
    }
  }

  public get npcRenderParts(): readonly NpcRenderPart[] {
    return this.npcParts;
  }

  public setNpcPartAtlas(meshName: string, atlas: NpcAtlasRegion | null): boolean {
    const part = this.npcParts.find(({ mesh }) => mesh.name === meshName);
    if (!part) return false;
    part.atlas = atlas ?? undefined;
    return true;
  }

  /** Adds one rigid mesh to a named joint. Pass null to clear the accessory slot. */
  public setNpcAccessory(slot: string, joint: string, mesh: THREE.Mesh | null, atlas?: NpcAtlasRegion): boolean {
    const parent = this.rig?.getObjectByName(joint);
    if (mesh && (!parent || mesh.parent)) return false;
    const old = this.npcAccessories.get(slot);
    if (old) {
      old.mesh.removeFromParent();
      this.npcParts.splice(this.npcParts.indexOf(old), 1);
      this.npcAccessories.delete(slot);
    }
    if (mesh && parent) {
      parent.add(mesh);
      const part = { mesh, atlas };
      this.npcAccessories.set(slot, part);
      this.npcParts.push(part);
    }
    return true;
  }

  // Three.js Animation Mixer & clip state machine
  private mixer: THREE.AnimationMixer | null = null;
  private actions: Map<string, THREE.AnimationAction> = new Map();
  private currentLocomotion: LocomotionClip | null = null;
  private oneShot: THREE.AnimationAction | null = null;
  private bakedLocomotion: BakedLocomotion | null = null;
  private bakedPoseInterval: number | null = null;
  private bakedPoseRemaining = 0;
  public restingOnGround = false;
  private groundRestWeight = 0;
  private mixerPoseUntil = 0;
  /** Clip times (s) where a foot touches down, per gait clip (measured from the clip itself). */
  private readonly footPlants = new Map<LocomotionClip, number[]>();
  private gaitClip: LocomotionClip | null = null;
  private gaitTime = 0;
  /** Called when a foot touches the ground while walking/running; intensity ~0.35 sneak, 0.6 walk, 1 run. */
  public onFootstep: ((intensity: number) => void) | null = null;
  // Ground speed (m/s) at which each clip's feet stay planted, measured once the model loads
  private static gaitCalibration?: { walk: number; run: number; plants: Map<LocomotionClip, number[]> };
  private walkGroundSpeed: number = FALLBACK_GROUND_SPEED.WALK;
  private runGroundSpeed: number = FALLBACK_GROUND_SPEED.RUN;

  // Weapon / tool mount attachment pivot
  public weaponPivot: THREE.Group;
  /** Marks the fishing rod's tip (attached while the rod is in hand). */
  private fishingPose?: FishingPose;

  private currentFacingAngle: number = 0;

  /** Seated on a scooter: thighs forward, hands on the handlebar (layered over IDLE). */
  public isRiding = false;
  /** Set while the hands are on a handlebar; the arms then follow its grips. */
  public barHold: BarHold | null = null;
  private skatePhase = 0;
  private skatePoseWeight = 0;
  private skatePushWeight = 0;
  private skateBrakeWeight = 0;
  private skates: THREE.Group[] | null = null;
  private rig: THREE.Object3D | null = null;
  private bodyPartCache: { bone: THREE.Object3D; min: THREE.Vector3; max: THREE.Vector3 }[] | null = null;

  /**
   * The rig's rigid parts (body, head, arms, legs): each bone with the box (in its own space) of
   * the meshes it carries, held tools left out. Null until the model has loaded.
   */
  public bodyParts(): { bone: THREE.Object3D; min: THREE.Vector3; max: THREE.Vector3 }[] | null {
    if (!this.rig) return null;
    if (this.bodyPartCache) return this.bodyPartCache;
    this.rig.updateMatrixWorld(true);
    const parts: { bone: THREE.Object3D; min: THREE.Vector3; max: THREE.Vector3 }[] = [];
    const toBone = new THREE.Matrix4();
    const box = new THREE.Box3();
    const piece = new THREE.Box3();
    for (const name of ['body', 'head_1', 'arm_1_right', 'arm_1_left', 'leg_1_right', 'leg_1_left']) {
      const bone = this.rig.getObjectByName(name);
      if (!bone) continue;
      const inv = bone.matrixWorld.clone().invert();
      box.makeEmpty();
      const visit = (o: THREE.Object3D) => {
        for (const child of o.children) {
          // Other parts, things worn and the tool in hand are not this part
          if ((child as THREE.Bone).isBone || child === this.weaponPivot || this.hat.owns(child) || this.accessories.owns(child)) continue;
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh) {
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            box.union(piece.copy(mesh.geometry.boundingBox!).applyMatrix4(toBone.multiplyMatrices(inv, mesh.matrixWorld)));
          }
          visit(child);
        }
      };
      visit(bone);
      if (!box.isEmpty()) parts.push({ bone, min: box.min.clone(), max: box.max.clone() });
    }
    this.bodyPartCache = parts;
    return parts;
  }

  private readonly restParts = new Map<string, { q: THREE.Quaternion; p: THREE.Vector3 }>();

  /** A rigid part's bone in the rest pose (T-pose), in the rig's own frame. */
  public partRest(name: string): { q: THREE.Quaternion; p: THREE.Vector3 } | undefined {
    return this.restParts.get(name);
  }

  /** World rotation of the frame the rig hangs in (the rest pose is expressed in the rig's own frame). */
  public rigRestParentQuaternion(out: THREE.Quaternion): THREE.Quaternion {
    return this.rig?.parent ? this.rig.parent.getWorldQuaternion(out) : out.identity();
  }

  private limbTipCache: { bone: THREE.Object3D; tip: THREE.Vector3 }[] | null = null;

  /**
   * World positions of the ends of the limbs as animated last frame (hands and feet), in the order
   * right arm, left arm, right leg, left leg, written into `out` (4 vectors). The tip is the far end
   * of each part's box along its long axis. False until the model has loaded.
   */
  public limbTips(out: THREE.Vector3[]): boolean {
    const tips = this.limbTipRefs();
    if (!tips) return false;
    for (let i = 0; i < 4; i++) out[i].copy(tips[i].tip).applyMatrix4(tips[i].bone.matrixWorld);
    return true;
  }

  private limbTipRefs(): { bone: THREE.Object3D; tip: THREE.Vector3 }[] | null {
    if (!this.limbTipCache) {
      const parts = this.bodyParts();
      if (!parts) return null;
      const tips: { bone: THREE.Object3D; tip: THREE.Vector3 }[] = [];
      for (const name of ['arm_1_right', 'arm_1_left', 'leg_1_right', 'leg_1_left']) {
        const p = parts.find((q) => q.bone.name === name);
        if (!p) return null;
        const size = p.max.clone().sub(p.min);
        const axis = size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z';
        const tip = p.min.clone().add(p.max).multiplyScalar(0.5);
        tip[axis] = Math.abs(p.max[axis]) > Math.abs(p.min[axis]) ? p.max[axis] : p.min[axis];
        tips.push({ bone: p.bone, tip });
      }
      this.limbTipCache = tips;
    }
    return this.limbTipCache;
  }

  // Squash & Stretch Spring Physics (Feet-anchored, Mario Odyssey style)
  public currentSquashY: number = 1.0;
  private squashVelocity: number = 0;

  public activeWeapon: number = 0;
  public weaponRecoilKick: number = 0;
  /** How far the slingshot's band is drawn (0..1), set by gameplay; the band eases to it. */
  public slingDraw = 0;
  private slingDrawVis = 0;
  /** The slingshot's band parts (built with the slingshot, kept with it in the held-item cache). */
  private slingRig: {
    root: THREE.Group;
    tips: THREE.Vector3[];
    strands: THREE.Mesh[];
    pouch: THREE.Mesh;
    stone: THREE.Mesh;
  } | null = null;
  public axeSwingProgress: number = 0;
  public wateringProgress: number = 0;
  private wateringDuration: number = WATERING_DURATION;
  private swimAtSurface = true;
  /** Set by a jump, cleared on touching ground: picks JUMP_AIR over FALL while airborne. */
  private airborneFromJump = false;
  private airborneTime = 0;

  // Caustics projection callback holder
  private waterEffectsProjection: { applyProjectedCaustics: (mat: THREE.Material) => void } | null = null;

  // Shared GLTF model cache
  private static gltfCache: { scene: THREE.Group; animations: THREE.AnimationClip[] } | null = null;
  private static gltfLoadPromise: Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }> | null = null;

  constructor(private tintColor: number = 0xffffff) {
    this.group = new THREE.Group();
    this.group.name = 'CozyCharacterRoot';

    this.leanVisualEntity = new THREE.Group();
    this.leanVisualEntity.name = 'leanVisualEntity';
    this.group.add(this.leanVisualEntity);

    this.squashGroup = new THREE.Group();
    this.squashGroup.name = 'squashGroup';
    this.leanVisualEntity.add(this.squashGroup);

    this.customModelGroup = new THREE.Group();
    this.customModelGroup.name = 'CozyModelContainer';
    this.squashGroup.add(this.customModelGroup);

    // Initial weapon pivot in case accessed before GLTF binds
    this.weaponPivot = new THREE.Group();
    this.weaponPivot.name = 'WeaponMountPivot';
    this.customModelGroup.add(this.weaponPivot);

    // Load or instantiate custom character
    this.setupCharacterModel();
  }

  /**
   * Preloads the custom GLTF model into static cache
   */
  public static async preload(): Promise<void> {
    if (CharacterModel.gltfCache) return;
    if (CharacterModel.gltfLoadPromise) {
      await CharacterModel.gltfLoadPromise;
      return;
    }

    const loader = new GLTFLoader();
    CharacterModel.gltfLoadPromise = new Promise((resolve, reject) => {
      loader.load(
        MODEL_URL,
        (gltf) => {
          CharacterModel.gltfCache = {
            scene: gltf.scene,
            animations: gltf.animations,
          };
          resolve(CharacterModel.gltfCache);
        },
        undefined,
        (err) => {
          console.error(`[CharacterModel] Failed to load ${MODEL_URL}:`, err);
          reject(err);
        }
      );
    });

    await CharacterModel.gltfLoadPromise;
  }

  private setupCharacterModel(): void {
    if (CharacterModel.gltfCache) {
      this.initFromGLTF(CharacterModel.gltfCache);
    } else {
      CharacterModel.preload()
        .then(() => {
          if (CharacterModel.gltfCache) {
            this.initFromGLTF(CharacterModel.gltfCache);
          }
        })
        .catch((err) => {
          console.warn('[CharacterModel] Using fallback initialization:', err);
        });
    }
  }

  private initFromGLTF(data: { scene: THREE.Group; animations: THREE.AnimationClip[] }): void {
    // Clone character scene using SkeletonUtils to ensure deep skeleton cloning
    const cloned = cloneSkeleton(data.scene) as THREE.Group;
    cloned.name = 'CozyCharacterSkinned';

    // Fit the rest pose to the game capsule height (1.50m) with feet at the capsule bottom (-0.75m)
    const targetHeight = (CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT + CHARACTER_CONFIG.CAPSULE_RADIUS) * 2;
    cloned.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(cloned);
    const modelScale = targetHeight / Math.max(0.001, bounds.max.y - bounds.min.y);

    cloned.scale.setScalar(modelScale);
    const baseFeetOffset = -(CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT + CHARACTER_CONFIG.CAPSULE_RADIUS);
    cloned.position.set(0, baseFeetOffset - bounds.min.y * modelScale, 0);

    // Swap glTF PBR materials for cheap Lambert ones. The model carries no texture: body parts get
    // skin tone + clothing atlas (setClothing), the cap under head_mesh is the hair (CharacterHair).
    this.materials = [];
    this.clothingMaterials.clear();
    cloned.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;

      const origMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
      const isHair = mesh.parent?.name === 'head_mesh';
      const lambertMat = new THREE.MeshLambertMaterial({
        vertexColors: !!mesh.geometry.attributes.color,
        color: isHair ? (this.tintColor !== 0xffffff ? this.tintColor : origMat?.color?.getHex() ?? 0xffffff) : this.skinTone,
        map: isHair ? null : this.clothingTexture,
      });
      mesh.material = lambertMat;
      if (isHair) this.hair.tail.obstacles = () => this.bodyParts()?.filter(({ bone }) => bone.name === 'body' || bone.name.startsWith('arm_')) ?? null;
      if (isHair) this.hair.bind(mesh as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>);
      this.materials.push(lambertMat);
      this.waterEffectsProjection?.applyProjectedCaustics(lambertMat);
      const face = mesh.name === 'head_mesh' ? this.faceAnimation.bind(mesh, lambertMat) : undefined;
      if (isHair) {
        applyHairShader(lambertMat, this.skinTone, this.hair.tail);
      } else {
        lambertMat.defines = { ...lambertMat.defines, [CLOTHING_OVERLAY]: 1 };
        this.clothingMaterials.add(lambertMat);
        applyClothingShader(lambertMat);
      }
      this.npcParts.push({
        mesh, face, skin: isHair ? this.skinTone : undefined, tail: isHair ? this.hair.tail : undefined,
        batchableHook: !this.waterEffectsProjection ? lambertMat.onBeforeCompile : undefined,
      });
    });
    this.applyClothingMaterials();

    // After the hair is bound, so a hat picked before the model loaded tucks it in
    const head = cloned.getObjectByName('head_mesh');
    if (head) this.hat.bind(head as THREE.Mesh);
    const torso = cloned.getObjectByName('body')?.children.find((child) => (child as THREE.Mesh).isMesh);
    if (torso) this.accessories.bind(torso);
    this.materials.push(this.hat.material);
    this.waterEffectsProjection?.applyProjectedCaustics(this.hat.material);

    // Attach weapon pivot to the tool hand; tools are modelled in meters, so undo the model scale
    const toolHand = cloned.getObjectByName(TOOL_HAND_BONE);
    if (toolHand) {
      this.weaponPivot.parent?.remove(this.weaponPivot);
      this.weaponPivot.position.copy(TOOL_GRIP_OFFSET);
      this.weaponPivot.rotation.set(0, 0, 0);
      this.weaponPivot.scale.setScalar(1 / modelScale);
      toolHand.add(this.weaponPivot);
    }

    // Rest pose of the rigid parts (in the rig's own frame), the ragdoll's reference for joint limits
    cloned.updateMatrixWorld(true);
    this.restParts.clear();
    for (const name of ['body', 'head_1', 'arm_1_right', 'arm_1_left', 'leg_1_right', 'leg_1_left']) {
      const bone = cloned.getObjectByName(name);
      if (bone) this.restParts.set(name, { q: bone.getWorldQuaternion(new THREE.Quaternion()), p: bone.getWorldPosition(new THREE.Vector3()) });
    }

    this.setupAnimations(cloned, data.animations);
    this.bakedLocomotion = BakedLocomotion.bind(cloned, data.scene);

    // Clean previous children in container and add cloned model
    while (this.customModelGroup.children.length > 0) {
      this.customModelGroup.remove(this.customModelGroup.children[0]);
    }
    this.customModelGroup.add(cloned);
    this.rig = cloned;
    this.bodyPartCache = null;

    // Re-equip current weapon / prop if one was already set
    if (this.activeWeapon > 0) {
      this.reapplyEquippedWeapon();
    }
  }

  private setupAnimations(root: THREE.Object3D, clips: THREE.AnimationClip[]): void {
    this.mixer = new THREE.AnimationMixer(root);
    this.actions.clear();
    this.currentLocomotion = null;
    this.oneShot = null;

    const register = (name: LocomotionClip | OneShotClip, loop: THREE.AnimationActionLoopStyles) => {
      const fallback = CLIP_FALLBACKS[name];
      const clip = THREE.AnimationClip.findByName(clips, name) ?? (fallback ? THREE.AnimationClip.findByName(clips, fallback) : null);
      if (!clip) return;
      // A fallback clip gets its own copy so timeScale / loop settings do not clash with the original
      const own = clip.name === name ? clip : clip.clone();
      own.name = name;
      const action = this.mixer!.clipAction(own);
      action.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
      // One-shots hold their last frame so they can cross-fade back into locomotion instead of
      // vanishing at once (which briefly blends the rig towards its bind pose)
      action.clampWhenFinished = loop === THREE.LoopOnce;
      this.actions.set(name, action);
    };

    for (const name of LOOPING_CLIPS) register(name, THREE.LoopRepeat);
    for (const name of ONE_SHOT_CLIPS) register(name, THREE.LoopOnce);

    // When a one-shot (chop, watering) ends, blend back into the current locomotion clip
    this.mixer.addEventListener('finished', (e) => {
      if (e.action === this.oneShot) this.cancelOneShot();
    });

    if (!CharacterModel.gaitCalibration) {
      const walk = this.measureGroundSpeed(root, 'WALK') ?? FALLBACK_GROUND_SPEED.WALK;
      const run = this.measureGroundSpeed(root, 'RUN') ?? FALLBACK_GROUND_SPEED.RUN;
      CharacterModel.gaitCalibration = { walk, run, plants: new Map(this.footPlants) };
    }
    const gait = CharacterModel.gaitCalibration;
    this.walkGroundSpeed = gait.walk;
    this.runGroundSpeed = gait.run;
    for (const [clip, plants] of gait.plants) this.footPlants.set(clip, plants);

    this.playLocomotion('IDLE', true);
  }

  /**
   * Samples a looping gait clip and returns how fast (m/s, model scale) a planted foot moves backwards,
   * i.e. the movement speed at which the clip plays without foot sliding.
   * Only frames where a foot touches the ground count, so flight phases (both feet up) are ignored, and the
   * touching vertex is followed between frames, so the heel-to-toe roll of the rigid leg blocks is not
   * mistaken for movement.
   */
  private measureGroundSpeed(root: THREE.Object3D, name: LocomotionClip): number | null {
    const action = this.actions.get(name);
    if (!this.mixer || !action) return null;

    const feet = LEG_BONES.map((bone) => {
      let mesh: THREE.Mesh | null = null;
      root.getObjectByName(bone)?.traverse((o) => {
        if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
      });
      return mesh as THREE.Mesh | null;
    });
    if (feet.some((f) => !f)) return null;

    const tmp = new THREE.Vector3();
    /** Root-space y/z of every vertex of a leg mesh. */
    const vertices = (mesh: THREE.Mesh) => {
      const pos = mesh.geometry.attributes.position;
      const ys = new Float32Array(pos.count);
      const zs = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        tmp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        ys[i] = tmp.y;
        zs[i] = tmp.z;
      }
      return { ys, zs };
    };

    const duration = action.getClip().duration;
    const steps = 240;
    const dt = duration / steps;
    action.reset().setEffectiveWeight(1).play();

    const samples: { ys: Float32Array; zs: Float32Array }[][] = [];
    for (let i = 0; i < steps; i++) {
      action.time = i * dt;
      this.mixer.update(0);
      root.updateMatrixWorld(true);
      samples.push(feet.map((mesh) => vertices(mesh!)));
    }
    action.stop();

    // root has no parent yet, so matrixWorld already includes the model scale: values are in game meters
    const groundY = Math.min(...samples.map((frame) => Math.min(...frame.map((f) => Math.min(...f.ys)))));
    const groundedEps = 0.003;

    // Footstep moments: the frames where a foot comes down onto the ground (for the step sounds)
    const plants: number[] = [];
    for (let k = 0; k < feet.length; k++) {
      // Per-foot ground level: a clip whose feet bottom out at slightly different heights would
      // otherwise never register the higher foot, leaving one step sound per stride instead of two
      const mins = samples.map((frame) => Math.min(...frame[k].ys));
      const footGround = Math.min(...mins);
      const low = mins.map((m) => m < footGround + 0.012);
      for (let i = 0; i < steps; i++) if (low[i] && !low[(i - 1 + steps) % steps]) plants.push(i * dt);
    }
    // The heel-to-toe roll touches down several times per step: keep the first touch of each step
    plants.sort((x, y) => x - y);
    const minGap = duration * 0.2;
    const merged: number[] = [];
    for (const p of plants) if (!merged.length || p - merged[merged.length - 1] >= minGap) merged.push(p);
    if (merged.length > 1 && merged[0] + duration - merged[merged.length - 1] < minGap) merged.pop();
    this.footPlants.set(name, merged.length ? merged : [0, duration / 2]);

    // Track the material point touching the ground: the lowest vertex in one frame, followed into the next.
    // Summed over every frame a foot is down (cyclic sampling), that gives how fast planted feet move back.
    let distance = 0;
    let time = 0;
    for (let k = 0; k < feet.length; k++) {
      for (let i = 0; i < steps; i++) {
        const a = samples[i][k];
        const b = samples[(i + 1) % steps][k];
        let lowest = 0;
        for (let v = 1; v < a.ys.length; v++) if (a.ys[v] < a.ys[lowest]) lowest = v;
        if (a.ys[lowest] < groundY + groundedEps && b.ys[lowest] < groundY + groundedEps) {
          distance += a.zs[lowest] - b.zs[lowest];
          time += dt;
        }
      }
    }
    if (time <= 0) return null;
    const speed = distance / time;
    return speed > 0.05 ? speed : null;
  }

  private playLocomotion(name: LocomotionClip, restart: boolean = false): void {
    if (name === this.currentLocomotion && !restart) return;
    const next = this.actions.get(name);
    if (!next) return;

    this.resumeLiveLocomotion();
    const prev = this.currentLocomotion ? this.actions.get(this.currentLocomotion) : undefined;
    this.currentLocomotion = name;
    if (this.oneShot) return; // resumed when the one-shot finishes

    // Rolling between the upright and lying-flat swim poses needs a longer blend
    const swimBlend = name.startsWith('SWIM') || !!prev?.getClip().name.startsWith('SWIM');
    const fade = swimBlend ? SWIM_FADE : LOCOMOTION_FADE;
    this.keepLivePoseFor(fade);
    if (prev && prev !== next) prev.fadeOut(fade);
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
  }

  /** Stops the playing one-shot early and blends back into locomotion. */
  private cancelOneShot(): void {
    if (!this.oneShot) return;
    this.oneShot.fadeOut(LOCOMOTION_FADE);
    this.oneShot = null;
    const name = this.currentLocomotion;
    if (name) {
      this.currentLocomotion = null;
      this.playLocomotion(name, true);
    }
  }

  private isPlayingOneShot(name: OneShotClip): boolean {
    return !!this.oneShot && this.oneShot === this.actions.get(name);
  }

  /** Plays a full-body clip once, stretched to `duration` seconds, then returns to locomotion. */
  private playOneShot(name: OneShotClip, duration: number, startAt = 0, fade = ONE_SHOT_FADE): void {
    const action = this.actions.get(name);
    if (!action) return;
    this.resumeLiveLocomotion();
    this.keepLivePoseFor(fade);

    if (this.oneShot && this.oneShot !== action) this.oneShot.fadeOut(fade);
    const locomotion = this.currentLocomotion ? this.actions.get(this.currentLocomotion) : undefined;
    locomotion?.fadeOut(fade);

    action.reset();
    action.time = startAt;
    action.timeScale = (action.getClip().duration - startAt) / duration;
    action.setEffectiveWeight(1).fadeIn(fade).play();
    this.oneShot = action;
  }

  private keepLivePoseFor(duration: number): void {
    if (this.mixer) this.mixerPoseUntil = Math.max(this.mixerPoseUntil, this.mixer.time + duration);
  }

  private resumeLiveLocomotion(): void {
    if (this.bakedPoseInterval === null) return;
    this.bakedPoseInterval = null;
    this.bakedLocomotion?.invalidate();
    const mixer = this.mixer;
    const action = this.currentLocomotion ? this.actions.get(this.currentLocomotion) : undefined;
    if (!mixer || !action) return;
    const time = action.time;
    const rate = action.timeScale;
    // Reset the mixer's property bindings before it writes over the baked pose.
    mixer.stopAllAction();
    action.setEffectiveWeight(1).setEffectiveTimeScale(rate).play();
    action.time = time;
    mixer.update(0);
  }

  /** Zero suppresses pose writes while the clip clock keeps driving footsteps. */
  private updateBakedLocomotion(dt: number, interval: number | null): boolean {
    const name = this.currentLocomotion;
    const mixer = this.mixer;
    const baked = this.bakedLocomotion;
    if (interval === null || !mixer || !baked || this.oneShot || this.isRiding ||
      mixer.time < this.mixerPoseUntil || (name !== 'IDLE' && name !== 'WALK' && name !== 'RUN')) return false;
    const action = this.actions.get(name);
    if (!action) return false;
    const clip = action.getClip();
    const pose = baked.getClip(clip);
    if (!pose) return false;

    action.time = (action.time + dt * action.timeScale) % clip.duration;
    if (interval > 0) {
      this.bakedPoseRemaining -= dt;
      // Refresh on entry, then offset the deadlines so a crowd spreads its writes over frames.
      if (this.bakedPoseInterval !== interval) {
        baked.apply(pose, action.time / clip.duration);
        this.bakedPoseRemaining = interval * (1 + (this.group.id % 16) / 16);
      } else if (this.bakedPoseRemaining <= 0) {
        baked.apply(pose, action.time / clip.duration);
        this.bakedPoseRemaining = interval + this.bakedPoseRemaining % interval;
      }
    }
    this.bakedPoseInterval = interval;
    return true;
  }

  private selectLocomotion(state: AnimationState): LocomotionClip {
    if (state.isSwimming) {
      // Hysteresis so bobbing at the surface does not flip between the two strokes
      const depth = state.swimDepth ?? 0;
      if (this.swimAtSurface ? depth > SURFACE_SWIM_DEPTH + 0.15 : depth < SURFACE_SWIM_DEPTH - 0.1) {
        this.swimAtSurface = !this.swimAtSurface;
      }
      if (!state.isMoving) return 'SWIM_IDLE';
      return this.swimAtSurface ? 'SWIM_SURFACE' : 'SWIM_UNDERWATER';
    }
    this.swimAtSurface = true;
    if (state.isClimbing) {
      return state.isClimbingMoving ? 'WALK' : 'IDLE';
    }
    if (!state.isGrounded) {
      if (this.airborneFromJump) return state.verticalVelocity < JUMP_TO_FALL_SPEED ? 'FALL' : 'JUMP_AIR';
      if (state.verticalVelocity > 0) return 'JUMP_AIR';
      const onGroundClip = this.currentLocomotion === 'IDLE' || this.currentLocomotion === 'WALK' || this.currentLocomotion === 'RUN';
      if (onGroundClip && this.airborneTime < FALL_DELAY) return this.currentLocomotion!;
      return 'FALL';
    }
    if (state.isSkating || !state.isMoving) return 'IDLE';
    return this.selectGait(state.speed);
  }

  /** WALK for slow movement, RUN once WALK would have to play faster than MAX_WALK_TIME_SCALE. */
  private selectGait(speed: number): LocomotionClip {
    const switchSpeed = this.walkGroundSpeed * MAX_WALK_TIME_SCALE;
    if (this.currentLocomotion === 'RUN') {
      return speed < switchSpeed - GAIT_HYSTERESIS ? 'WALK' : 'RUN';
    }
    return speed > switchSpeed + GAIT_HYSTERESIS ? 'RUN' : 'WALK';
  }

  public triggerJumpSquash(): void {
    // Compress Y scale down immediately before jump launch
    this.squashVelocity = -6.5;
  }

  public triggerJumpLaunch(): void {
    // Stretch Y scale upward immediately upon takeoff
    this.squashVelocity = 9.0;
    // Push-off pose that ends in the JUMP_AIR pose; never cuts into a tool swing
    this.airborneFromJump = true;
    if (!this.oneShot || this.isPlayingOneShot('LAND')) {
      const clip = this.actions.get('JUMP_START')?.getClip();
      if (clip) {
        const skip = Math.min(JUMP_START_SKIP, clip.duration * 0.5);
        this.playOneShot('JUMP_START', clip.duration - skip, skip);
      }
    }
  }

  /** Recovery crouch after a real fall; skipped when landing on the move (and cancelled as soon as you move). */
  public triggerLand(impactSpeed: number, horizontalSpeed: number): void {
    if (impactSpeed > -3.0 || horizontalSpeed > 1.0) return;
    if (this.oneShot && !this.isPlayingOneShot('JUMP_START')) return;
    this.playOneShot('LAND', LAND_DURATION, 0, LAND_FADE);
  }

  public triggerLandingSquash(impactSpeed: number): void {
    const intensity = Math.min(Math.abs(impactSpeed) / 7.0, 1.8);
    this.squashVelocity = -5.5 * Math.max(0.6, intensity);
  }

  /**
   * Lays the slingshot's band out for a draw of `draw` (0..1): the pouch moves back towards the
   * player (in world terms, against the way they face) and the strands stretch to it.
   */
  private layoutSlingBand(draw: number, jitter = 0): void {
    const rig = this.slingRig;
    if (!rig) return;
    const pouch = rig.pouch.position;
    pouch.set(0, SLING_TIP_Y, SLING_TIP_Z);
    if (draw > 0.001 && rig.root.parent) {
      rig.root.updateWorldMatrix(true, false);
      const w = slingTmpA.copy(pouch);
      rig.root.localToWorld(w);
      const a = this.currentFacingAngle;
      w.x -= Math.sin(a) * SLING_PULL * draw + (Math.random() - 0.5) * jitter;
      w.z -= Math.cos(a) * SLING_PULL * draw + (Math.random() - 0.5) * jitter;
      w.y -= 0.03 * draw;
      rig.root.worldToLocal(pouch.copy(w));
    }
    rig.stone.visible = draw > 0.05;
    // The pouch turns to face back along the band
    rig.pouch.lookAt(rig.root.localToWorld(slingTmpB.set(0, SLING_TIP_Y, SLING_TIP_Z + 1)));
    // Thinner as they stretch
    const thick = 0.012 * (1 - 0.35 * draw);
    for (let i = 0; i < 2; i++) {
      const tip = rig.tips[i];
      const s = rig.strands[i];
      const d = slingTmpA.subVectors(pouch, tip);
      const len = d.length();
      s.position.copy(tip);
      s.quaternion.setFromUnitVectors(SLING_Z, d.divideScalar(len || 1));
      s.scale.set(thick, thick * 1.5, Math.max(1e-3, len));
    }
  }

  public triggerWeaponRecoil(intensity: number = 1.0): void {
    this.weaponRecoilKick = Math.min(this.weaponRecoilKick + intensity, 2.5);
  }

  public triggerAxeSwing(): void {
    this.axeSwingProgress = 1.0;
    this.playOneShot('CHOP', AXE_SWING_DURATION);
  }

  public triggerMineSwing(): void {
    this.axeSwingProgress = 1.0;
    this.playOneShot('MINE', MINE_SWING_DURATION);
  }

  /** One stroke of the shovel (DigPose). */
  public triggerDig(): void {
    this.digTime = 0;
  }

  public triggerWatering(duration: number = WATERING_DURATION): void {
    this.wateringProgress = duration;
    this.wateringDuration = duration;
    this.playOneShot('WATER', duration);
  }

  /** Bends down and picks the harvest up with one hand. */
  public triggerPickup(): void {
    this.playOneShot('PICKUP_ONE_HAND', PICKUP_DURATION);
  }

  /** True while an action that roots the player plays (watering, the harvest pick-up). */
  public isActionLocked(): boolean {
    // Chopping and mining root the player too, until the swing clip has played out
    return (
      this.digTime !== null ||
      this.isPlayingOneShot('WATER') ||
      this.isPlayingOneShot('PICKUP_ONE_HAND') ||
      this.isPlayingOneShot('CHOP') ||
      this.isPlayingOneShot('MINE')
    );
  }

  public isActivelyPouringWater(): boolean {
    if (this.activeWeapon !== 10 || this.wateringProgress <= 0) return false;
    const played = 1 - this.wateringProgress / this.wateringDuration;
    return played > WATER_POUR_WINDOW[0] && played < WATER_POUR_WINDOW[1];
  }

  public getWateringNozzleWorldPosition(target: THREE.Vector3): boolean {
    if (this.activeWeapon !== 10) return false;
    const nozzleAnchor = this.weaponPivot.getObjectByName('NozzleAnchor');
    if (nozzleAnchor) {
      nozzleAnchor.getWorldPosition(target);
      return true;
    }
    this.weaponPivot.getWorldPosition(target);
    return true;
  }

  private equippedPropId: string | null = null;

  public equipWeapon(type: number): void {
    this.activeWeapon = type;
    this.equippedPropId = null;
    this.reapplyEquippedWeapon();
  }

  public equipToolOrProp(itemId: string | null): void {
    // Inventory notifies on every change (water level, harvest, pickups); only react to a real swap
    if (itemId === this.equippedPropId && this.weaponPivot.children.length > 0) return;
    this.equippedPropId = itemId;
    this.wateringProgress = 0;

    if (!itemId) {
      this.activeWeapon = 0;
      this.reapplyEquippedWeapon();
      return;
    }

    if (itemId === 'axe') {
      this.activeWeapon = 6;
    } else if (itemId === 'pickaxe') {
      this.activeWeapon = 12;
    } else if (itemId === 'shovel') {
      this.activeWeapon = 14;
    } else if (itemId === 'watering_can') {
      this.activeWeapon = 10;
    } else if (itemId === 'fishing_rod') {
      this.activeWeapon = 13;
    } else if (itemId === 'slingshot') {
      this.activeWeapon = 15;
    } else if (itemId === 'dynamite') {
      this.activeWeapon = 16;
    } else if (itemId === 'hammer') {
      this.activeWeapon = 17;
    } else if (itemId.endsWith('_seed')) {
      this.activeWeapon = 11;
    } else {
      this.activeWeapon = 0;
    }

    this.reapplyEquippedWeapon();
  }

  // Held-item meshes are built once per item and reused, so swapping tools never allocates GPU memory
  private heldItemCache = new Map<string, THREE.Object3D[]>();

  private reapplyEquippedWeapon(): void {
    // Detach (not dispose) the previous item: it stays cached for the next swap
    while (this.weaponPivot.children.length > 0) {
      this.weaponPivot.remove(this.weaponPivot.children[0]);
    }

    const cacheKey = `${this.activeWeapon}:${this.activeWeapon === 11 ? this.equippedPropId : ''}`;
    const cached = this.heldItemCache.get(cacheKey);
    if (cached) {
      for (const child of cached) this.weaponPivot.add(child);
      return;
    }
    this.buildHeldItem();
    this.heldItemCache.set(cacheKey, [...this.weaponPivot.children]);
  }

  private buildHeldItem(): void {

    const toolId = MODELLED_TOOLS[this.activeWeapon];
    if (toolId) {
      const tool = createTool(toolId);
      if (tool) {
        tool.name = TOOL_GRIP_NAME;
        this.weaponPivot.add(tool);
        return;
      }
      // Until the model is in: the built-in one below, swapped for the model once it loads
      const weapon = this.activeWeapon;
      loadToolModel(toolId).then((model) => {
        if (!model) return;
        this.heldItemCache.delete(`${weapon}:`);
        if (this.activeWeapon === weapon) this.reapplyEquippedWeapon();
      });
    }

    if (this.activeWeapon === 6) {
      // Woodcutter's Axe
      const axeGroup = new THREE.Group();

      const handleGeo = new THREE.CylinderGeometry(0.025, 0.035, 0.85, 8);
      const handleMat = new THREE.MeshLambertMaterial({ color: 0x8b5a2b });
      const handleMesh = new THREE.Mesh(handleGeo, handleMat);
      handleMesh.position.set(0, 0.15, 0.05);
      handleMesh.rotation.x = Math.PI / 8;
      axeGroup.add(handleMesh);

      const wrapGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.25, 8);
      const wrapMat = new THREE.MeshLambertMaterial({ color: 0x4a2e1b });
      const wrapMesh = new THREE.Mesh(wrapGeo, wrapMat);
      axeGroup.add(wrapMesh);

      const headMat = new THREE.MeshLambertMaterial({ color: 0x475569 });
      const headGeo = new THREE.BoxGeometry(0.07, 0.16, 0.20);
      const headMesh = new THREE.Mesh(headGeo, headMat);
      headMesh.position.set(0, 0.48, 0.18);
      axeGroup.add(headMesh);

      const bladeMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
      const bladeGeo = new THREE.ConeGeometry(0.12, 0.24, 4);
      const bladeMesh = new THREE.Mesh(bladeGeo, bladeMat);
      bladeMesh.rotation.x = -Math.PI / 2;
      bladeMesh.rotation.y = Math.PI / 4;
      bladeMesh.position.set(0, 0.48, 0.32);
      axeGroup.add(bladeMesh);

      const buttGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.08, 8);
      const buttMesh = new THREE.Mesh(buttGeo, headMat);
      buttMesh.position.set(0, -0.22, -0.07);
      axeGroup.add(buttMesh);

      this.weaponPivot.add(axeGroup);
    } else if (this.activeWeapon === 12) {
      // Pickaxe: wooden handle with a curved iron head
      const pickGroup = new THREE.Group();
      const handle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025, 0.032, 0.8, 8),
        new THREE.MeshLambertMaterial({ color: 0x8b5a2b })
      );
      handle.position.set(0, 0.15, 0);
      pickGroup.add(handle);

      const ironMat = new THREE.MeshLambertMaterial({ color: 0x64748b });
      const head = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 6, 12, Math.PI * 0.8), ironMat);
      head.position.set(0, 0.42, 0);
      head.rotation.set(Math.PI / 2, 0, Math.PI * 0.1);
      pickGroup.add(head);

      const collar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.07), ironMat);
      collar.position.set(0, 0.55, 0);
      pickGroup.add(collar);

      this.weaponPivot.add(pickGroup);
    } else if (this.activeWeapon === 14) {
      // Shovel: long wooden shaft, D-grip on top, rounded steel spade blade below the hand
      const shovel = new THREE.Group();
      const wood = new THREE.MeshLambertMaterial({ color: 0x8b5a2b });
      const steel = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 1.0, 8), wood);
      shaft.position.set(0, 0.12, 0);
      shovel.add(shaft);
      const grip = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 6, 12), wood);
      grip.position.set(0, -0.42, 0);
      shovel.add(grip);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.1, 8), steel);
      collar.position.set(0, 0.64, 0);
      shovel.add(collar);
      // Blade at the far (+y) end, like the axe / pickaxe heads, so the MINE swing drives it into the soil
      const bladeGeo = new THREE.SphereGeometry(0.13, 10, 8);
      bladeGeo.scale(1, 1.45, 0.18);
      const blade = new THREE.Mesh(bladeGeo, steel);
      blade.position.set(0, 0.84, 0.0);
      shovel.add(blade);
      this.weaponPivot.add(shovel);
    } else if (this.activeWeapon === 10) {
      // Heartopia Watering Can
      const can = FarmingMeshGenerator.createWateringCan();
      can.position.set(0.01, -0.06, 0.08);
      can.rotation.set(0.04, 0, 0);
      this.weaponPivot.add(can);
    } else if (this.activeWeapon === 13) {
      this.fishingPose ??= new FishingPose();
      this.weaponPivot.add(this.fishingPose.mount);
    } else if (this.activeWeapon === 16) {
      // A small wrapped charge, reused through the held-item cache like the other tools
      const charge = new THREE.Group();
      const stickMat = new THREE.MeshLambertMaterial({ color: 0xc62828 });
      const stickGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.28, 8);
      for (let i = -1; i <= 1; i++) {
        const stick = new THREE.Mesh(stickGeo, stickMat);
        stick.position.set(i * 0.075, 0.03, 0.05);
        stick.rotation.z = Math.PI / 2;
        charge.add(stick);
      }
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.045, 0.16), new THREE.MeshLambertMaterial({ color: 0xd6b36b }));
      band.position.set(0, 0.03, 0.05);
      charge.add(band);
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.13, 5), new THREE.MeshLambertMaterial({ color: 0xe7d7a4 }));
      fuse.position.set(0, 0.17, 0.05);
      charge.add(fuse);
      const spark = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), new THREE.MeshBasicMaterial({ color: 0xffb52e }));
      spark.position.set(0, 0.24, 0.05);
      charge.add(spark);
      this.weaponPivot.add(charge);
    } else if (this.activeWeapon === 15) {
      // Slingshot: a forked hazel stick with a leather band (shared geometry is tiny, built once and cached)
      const sling = new THREE.Group();
      const wood = new THREE.MeshLambertMaterial({ color: 0x8b5a2b });
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.2, 6), wood);
      grip.position.set(0, 0.05, 0.06);
      sling.add(grip);
      const armGeo = new THREE.CylinderGeometry(0.016, 0.02, 0.15, 6);
      for (const sx of [-1, 1]) {
        const arm = new THREE.Mesh(armGeo, wood);
        arm.position.set(sx * 0.045, 0.2, 0.06);
        arm.rotation.z = -sx * 0.5;
        sling.add(arm);
      }
      // The band: two strands from the fork tips to a leather pouch that the draw pulls back
      const bandMat = new THREE.MeshLambertMaterial({ color: 0x5b3a1e });
      const strandGeo = new THREE.BoxGeometry(1, 1, 1);
      strandGeo.translate(0, 0, 0.5);
      const strands = [-1, 1].map(() => {
        const s = new THREE.Mesh(strandGeo, bandMat);
        sling.add(s);
        return s;
      });
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.026, 0.018), bandMat);
      sling.add(pouch);
      const stone = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 0), new THREE.MeshLambertMaterial({ color: 0x8d8478, flatShading: true }));
      stone.visible = false;
      pouch.add(stone);
      this.slingRig = {
        root: sling,
        tips: [new THREE.Vector3(-SLING_TIP_X, SLING_TIP_Y, SLING_TIP_Z), new THREE.Vector3(SLING_TIP_X, SLING_TIP_Y, SLING_TIP_Z)],
        strands,
        pouch,
        stone,
      };
      this.layoutSlingBand(0);
      this.weaponPivot.add(sling);
    } else if (this.activeWeapon === 11 && this.equippedPropId) {
      // Seed Pouch
      const seedPouch = new THREE.Group();
      const bagGeo = new THREE.SphereGeometry(0.08, 8, 8);
      bagGeo.scale(1, 1.2, 0.8);
      const bagMat = new THREE.MeshLambertMaterial({
        color: this.equippedPropId.includes('wheat')
          ? 0xeab308
          : this.equippedPropId.includes('carrot')
          ? 0xf97316
          : 0xef4444,
      });
      const bagMesh = new THREE.Mesh(bagGeo, bagMat);
      bagMesh.position.set(0, -0.08, 0.08);
      seedPouch.add(bagMesh);
      this.weaponPivot.add(seedPouch);
    }
  }

  /**
   * Main update loop driving character locomotion, skeletal clips, dynamic lean, and spring physics.
   */
  public updateAnimation(
    dt: number,
    state: AnimationState,
    targetMoveAngle: number | null,
    accelerationRatio: number = 0,
    bakedPoseInterval: number | null = null
  ): void {
    const working = this.isPlayingOneShot('CHOP') || this.isPlayingOneShot('MINE') ||
      this.digTime !== null || this.isPlayingOneShot('WATER') || state.isAiming || state.isClimbingMoving;
    this.faceAnimation.action = !state.isGrounded && !state.isSwimming && state.verticalVelocity < -9
      ? 'surprised' : working || state.isSprinting ? 'focused' :
        this.isPlayingOneShot('PICKUP_ONE_HAND') ? 'happy' : 'calm';
    let turnDelta = 0;

    // 1. Smooth model rotation to face movement or aiming direction
    if (targetMoveAngle !== null) {
      const diff = Math.atan2(
        Math.sin(targetMoveAngle - this.currentFacingAngle),
        Math.cos(targetMoveAngle - this.currentFacingAngle)
      );
      turnDelta = diff;
      const rotationSpeed = 16.0 * dt;
      const step = diff * Math.min(1.0, rotationSpeed);
      this.currentFacingAngle += step;
      this.group.rotation.y = this.currentFacingAngle;
    }

    // 2. Squash & Stretch Harmonic Spring Dynamics (Mario Odyssey style feet-anchored bounce)
    const stiffness = CHARACTER_CONFIG.SQUASH_SPRING_STIFFNESS;
    const damping = CHARACTER_CONFIG.SQUASH_SPRING_DAMPING;

    const displacement = 1.0 - this.currentSquashY;
    const springForce = displacement * stiffness;
    const dampingForce = -this.squashVelocity * damping;
    const acceleration = springForce + dampingForce;

    this.squashVelocity += acceleration * dt;
    this.currentSquashY += this.squashVelocity * dt;
    this.currentSquashY = THREE.MathUtils.clamp(this.currentSquashY, 0.55, 1.50);

    const scaleY = this.currentSquashY;
    const scaleXZ = 1.0 / Math.sqrt(Math.max(0.2, scaleY));
    this.squashGroup.scale.set(scaleXZ, scaleY, scaleXZ);

    // 3. Dynamic Lean Effect (Pitch into acceleration/sprint/dive and banking roll into turns)
    let targetPitchLean = 0;
    if (state.isSwimming) {
      const depth = state.swimDepth !== undefined ? state.swimDepth : 0;
      const surfaceFactor = THREE.MathUtils.clamp((0.5 - depth) / 0.35, 0, 1);

      const vel = state.velocity3D;
      const vx = vel ? vel.x : 0;
      const vy = vel ? vel.y : (state.verticalVelocity || 0);
      const vz = vel ? vel.z : 0;
      const moveSpeed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const isMoving = moveSpeed > 0.15;

      // The stroke clips already lie flat; underwater, tilt them to follow the swim direction
      let underwaterPitch = 0;
      if (isMoving) {
        const dirY = vy / Math.max(0.001, moveSpeed);
        underwaterPitch = -Math.asin(THREE.MathUtils.clamp(dirY, -0.999, 0.999));
      }
      // Swimming along the surface: hips sink and the head rises (negative pitch = head up); upright when idle
      const surfacePitch = isMoving ? SURFACE_SWIM_PITCH : 0;
      targetPitchLean = THREE.MathUtils.lerp(underwaterPitch, surfacePitch, surfaceFactor);
    } else if (state.isClimbing) {
      targetPitchLean = 0.15;
    } else if (state.isSkating) {
      targetPitchLean = THREE.MathUtils.lerp(state.isMoving ? 0.12 : 0.025, -0.07, state.skateBrake ?? 0);
    } else if (state.skateShoreStep) {
      targetPitchLean = 0.07 + 0.14 * Math.sin(state.skateShoreStep * Math.PI);
    } else if (state.isGrounded) {
      if (state.isDashing) {
        targetPitchLean = 0.26;
      } else if (state.isSprinting) {
        // The RUN clip already leans the torso; tilting the whole model on top lifts heels / sinks toes
        targetPitchLean = 0.05;
      } else if (state.isMoving) {
        targetPitchLean = 0;
      } else if (accelerationRatio < -0.1) {
        targetPitchLean = -0.10;
      }
    } else {
      targetPitchLean = state.verticalVelocity > 0 ? 0.08 : -0.06;
    }

    let targetRollLean = 0;
    if (!state.isClimbing && state.isMoving && Math.abs(turnDelta) > 0.02) {
      targetRollLean = THREE.MathUtils.clamp(
        -turnDelta * 0.35 * (state.isSprinting ? 1.4 : 1.0),
        -0.22,
        0.22
      );
    }
    if (state.isSkating) {
      targetRollLean = THREE.MathUtils.clamp(-turnDelta * 1.2, -0.28, 0.28);
    }

    const leanAlpha = 1.0 - Math.exp(-12.0 * dt);
    this.leanVisualEntity.rotation.x = THREE.MathUtils.lerp(
      this.leanVisualEntity.rotation.x,
      targetPitchLean,
      leanAlpha
    );
    this.leanVisualEntity.rotation.z = THREE.MathUtils.lerp(
      this.leanVisualEntity.rotation.z,
      targetRollLean,
      leanAlpha
    );

    // 4. Skeletal clip state machine & speed sync
    if (this.wateringProgress > 0) {
      this.wateringProgress = Math.max(0, this.wateringProgress - dt);
    }
    if (this.axeSwingProgress > 0) {
      this.axeSwingProgress = Math.max(0, this.axeSwingProgress - dt * 3.8);
    }
    this.weaponRecoilKick = THREE.MathUtils.lerp(this.weaponRecoilKick, 0, 1.0 - Math.exp(-22.0 * dt));
    // Nothing is held while swimming, diving or steering: the item in hand is put away until back on foot
    const handFree = !!state.isSwimming || this.barHold !== null;
    if (this.weaponPivot.visible === handFree) this.weaponPivot.visible = !handFree;
    if (handFree) {
      this.axeSwingProgress = 0;
      this.wateringProgress = 0;
    }
    // The tool sticks out forward from the fist; through a swing the wrist tips the head down along the arm
    if (MODELLED_TOOLS[this.activeWeapon]) {
      const grip = this.weaponPivot.getObjectByName(TOOL_GRIP_NAME);
      if (grip) {
        const swinging = this.isPlayingOneShot(this.activeWeapon === 6 ? 'CHOP' : 'MINE');
        const tilt = swinging ? TOOL_SWING_TILT : 0;
        grip.rotation.z += (tilt - grip.rotation.z) * (1 - Math.exp(-14 * dt));
      }
    }
    // Slingshot shot: the fork snaps forward and settles back; the band follows the draw
    if (this.activeWeapon === 15) {
      this.weaponPivot.rotation.x = -this.weaponRecoilKick * 0.35;
      // Pulled back steadily, let go in a snap
      const want = state.isSwimming ? 0 : this.slingDraw;
      const rate = want < this.slingDrawVis ? 45 : 18;
      this.slingDrawVis += (want - this.slingDrawVis) * (1 - Math.exp(-rate * dt));
      // At full stretch the hand trembles a little
      const shake = this.slingDraw >= 1 ? 0.012 : 0;
      this.weaponPivot.rotation.z = shake ? (Math.random() - 0.5) * shake * 2 : 0;
      this.layoutSlingBand(this.slingDrawVis, shake);
    } else if (this.weaponPivot.rotation.x !== 0 || this.weaponPivot.rotation.z !== 0) {
      this.weaponPivot.rotation.x = 0;
      this.weaponPivot.rotation.z = 0;
    }

    // Full-body one-shots that no longer fit once the situation changes
    if (this.isPlayingOneShot('LAND') && (state.isMoving || !state.isGrounded || state.isSwimming)) this.cancelOneShot();
    if (this.isPlayingOneShot('JUMP_START') && state.isSwimming) this.cancelOneShot();
    if (this.isPlayingOneShot('WATER') && state.isSwimming) {
      this.cancelOneShot();
      this.wateringProgress = 0;
    }

    if (state.isGrounded || state.isSwimming || state.isClimbing) {
      this.airborneTime = 0;
      // Ignore the first frames after takeoff, when the ground probe may still touch
      if (!this.isPlayingOneShot('JUMP_START')) this.airborneFromJump = false;
    } else {
      this.airborneTime += dt;
    }
    this.playLocomotion(this.selectLocomotion(state));

    // Play gait clips exactly as fast as the body moves, so planted feet do not slide
    const currentSpeed = Math.max(0, state.speed || 0);
    const walkAction = this.actions.get('WALK');
    const runAction = this.actions.get('RUN');
    if (walkAction) {
      walkAction.timeScale = THREE.MathUtils.clamp(currentSpeed / this.walkGroundSpeed, 0.3, MAX_LOCOMOTION_TIME_SCALE);
    }
    if (runAction) {
      const footLocked = currentSpeed / this.runGroundSpeed;
      const rate = footLocked <= RUN_RATE_KNEE ? footLocked : RUN_RATE_KNEE + (footLocked - RUN_RATE_KNEE) * RUN_RATE_ABOVE_KNEE;
      runAction.timeScale = THREE.MathUtils.clamp(rate, 0.3, MAX_LOCOMOTION_TIME_SCALE);
    }
    if (state.skateShoreStep === 1 && !this.oneShot && this.currentLocomotion === 'RUN' && runAction) {
      // Bring the first running foot down during the recovery step at the edge of the ice.
      const plant = this.footPlants.get('RUN')?.[0] ?? 0;
      const duration = runAction.getClip().duration;
      runAction.time = THREE.MathUtils.euclideanModulo(plant - 0.13 * runAction.timeScale, duration);
    }
    if (state.isSwimming) {
      const swimSpeed = state.velocity3D ? state.velocity3D.length() : currentSpeed;
      const strokeScale = THREE.MathUtils.clamp(swimSpeed / SWIM_CLIP_SPEED, 0.7, 1.8);
      for (const name of ['SWIM_SURFACE', 'SWIM_UNDERWATER'] as const) {
        const a = this.actions.get(name);
        if (a) a.timeScale = strokeScale;
      }
    }

    // Restore the previous frame's limb offsets before the mixer writes the next base pose.
    this.restoreLimbPose();
    if (!this.updateBakedLocomotion(dt, bakedPoseInterval)) {
      this.resumeLiveLocomotion();
      this.mixer?.update(dt);
    }
    this.detectFootsteps(state);
    if (this.isRiding) this.applyRidingPose();
    if (this.digTime !== null) this.updateDigPose(dt, state);
    if (state.isSkating || this.skates || state.skateSpin !== undefined) this.updateSkatingPose(dt, state);
    else if (this.restingOnGround || this.groundRestWeight > 0) this.updateGroundRestPose(dt, state, bakedPoseInterval !== 0);
    if (this.rig && this.digTime === null && bakedPoseInterval !== 0 && !this.isRiding && !state.isSkating && !this.groundRestWeight &&
        state.isGrounded && !state.isMoving && !state.isSwimming && !state.isClimbing && !this.oneShot) {
      this.updateSingingPose(dt);
    } else {
      this.songWeight = 0;
    }
  }

  private songWeight = 0;
  private songSway = 0;
  private songOpen = 0;
  private songPitch = 0;

  private updateSingingPose(dt: number): void {
    const pose = this.faceAnimation.singingPose();
    if (pose) {
      this.songWeight = 1;
      this.songSway = pose.sway;
      this.songOpen = pose.open + 0.22 * pose.eyeClose + 0.12 * pose.browLift;
      this.songPitch = 0.115 * pose.nod - 0.17 * pose.eyeClose - 0.09 * pose.browLift;
    } else {
      if (!this.songWeight) return;
      this.songWeight *= Math.exp(-14 * dt);
      if (this.songWeight < 0.005) this.songWeight = 0;
    }
    const sway = this.songSway * this.songWeight;
    const open = this.songOpen * this.songWeight;
    const pitch = this.songPitch * this.songWeight;
    const root = this.group.getWorldQuaternion(CharacterModel._rootQ);
    this.poseLimb('body', root, 0.32 * pitch, 0.105 * sway, -0.09 * sway);
    // Both legs are children of the torso. Counter its rotation to keep the stance stable.
    this.poseLimb('leg_1_right', root, -0.32 * pitch, -0.105 * sway, 0.09 * sway);
    this.poseLimb('leg_1_left', root, -0.32 * pitch, -0.105 * sway, 0.09 * sway);
    this.poseLimb('head_1', root, pitch, -0.085 * sway, 0.045 * sway);
    this.poseLimb('arm_1_right', root, -0.72 * open - 0.28 * sway, 0, 0.68 * open + 0.14 * sway);
    this.poseLimb('arm_1_left', root, -0.72 * open + 0.28 * sway, 0, -0.68 * open + 0.14 * sway);
  }

  /** Fires onFootstep each time the playing gait clip passes one of its foot-plant moments. */
  private detectFootsteps(state: AnimationState): void {
    const clip = this.currentLocomotion;
    const walking = (clip === 'WALK' || clip === 'RUN') && !this.oneShot && !this.isRiding &&
      state.isGrounded && !state.isSwimming && !state.isClimbing;
    const action = walking ? this.actions.get(clip!) : undefined;
    if (!action || !this.onFootstep) {
      this.gaitClip = null;
      return;
    }
    // Fire slightly ahead of the visual contact to cover audio output latency and the sound's own
    // attack, so the step is heard when the foot lands, not after it
    const d0 = action.getClip().duration;
    const t = (action.time + 0.06 * action.timeScale + d0) % d0;
    if (this.gaitClip === clip) {
      const prev = this.gaitTime;
      const d = action.getClip().duration;
      const plants = this.footPlants.get(clip!) ?? [0, d / 2];
      {
        for (const p of plants) {
          const crossed = prev <= t ? p > prev && p <= t : p > prev || p <= t; // the clip looped
          if (crossed) this.onFootstep(state.isCrouching ? 0.35 : clip === 'RUN' ? 1 : 0.6);
        }
      }
    }
    this.gaitClip = clip;
    this.gaitTime = t;
  }

  private static readonly _poseQ = new THREE.Quaternion();
  private static readonly _parentQ = new THREE.Quaternion();
  private static readonly _rootQ = new THREE.Quaternion();
  private static readonly _rootInv = new THREE.Quaternion();
  private static readonly _limbAngles = new THREE.Euler();

  private readonly limbBase = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly posedLimbs = new Set<THREE.Object3D>();

  private restoreLimbPose(): void {
    for (const bone of this.posedLimbs) bone.quaternion.copy(this.limbBase.get(bone)!);
    this.posedLimbs.clear();
    for (const arm of this.reachingArms) arm.bone.scale.copy(arm.scale);
    this.reachingArms.length = 0;
    if (this.digBody) {
      this.digBody.bone.position.copy(this.digBody.position);
      this.digBody = null;
    }
  }

  /** Seconds into the shovel stroke, null when not digging. */
  private digTime: number | null = null;
  private digGrip: THREE.Object3D | null = null;
  private digBody: { bone: THREE.Object3D; position: THREE.Vector3 } | null = null;
  private readonly digPose: DigPose = { lean: 0, twist: 0, drop: 0, shift: 0, x: 0, y: 0, z: 0, pitch: 0, yaw: 0, heel: 0 };
  private static readonly _digDir = new THREE.Vector3();
  private static readonly _digSide = new THREE.Vector3();
  private static readonly _digUp = new THREE.Vector3();
  private static readonly _digHand = new THREE.Vector3();
  private static readonly _digHip = new THREE.Vector3();
  private static readonly _digMat = new THREE.Matrix4();
  private static readonly _digQ = new THREE.Quaternion();

  /** Ends the stroke. The shovel is cached between swaps, so it is left lying in the hand as it was. */
  private endDig(): void {
    this.digTime = null;
    this.digGrip?.position.set(0, 0, 0);
    this.digGrip?.quaternion.identity();
    this.digGrip = null;
  }

  /** Layers the shovel stroke over the standing pose: feet planted, hands on the shaft, the blade on its path. */
  private updateDigPose(dt: number, state: AnimationState): void {
    this.digTime! += dt;
    const grip = this.activeWeapon === 14 ? this.weaponPivot.getObjectByName(TOOL_GRIP_NAME) : null;
    const tips = this.limbTipRefs();
    const body = this.rig?.getObjectByName('body');
    const t = this.digTime! / DIG_DURATION;
    if (t >= 1 || !grip || !tips || !this.rig || !body?.parent || state.isSwimming || this.isRiding) {
      this.endDig();
      return;
    }
    this.digGrip = grip;
    const w = digPoseWeight(t);
    const pose = sampleDigPose(t, this.digPose);
    this.group.updateWorldMatrix(true, true);
    const root = this.group.getWorldQuaternion(CharacterModel._rootQ);

    // Hips
    const hip = CharacterModel._digHip;
    this.digBody = { bone: body, position: body.position.clone() };
    body.getWorldPosition(hip);
    hip.add(CharacterModel._digHand.set(0, pose.drop * w, pose.shift * w).applyQuaternion(root));
    body.position.copy(body.parent.worldToLocal(hip));
    const lean = pose.lean * w, twist = pose.twist * w;
    this.poseLimb('body', root, lean, twist, 0);
    this.poseLimb('head_1', root, -lean * 0.3, -twist * 0.4, 0);
    for (const name of ['leg_1_right', 'leg_1_left', 'arm_1_right', 'arm_1_left']) this.poseLimb(name, root, 0, 0, 0);
    this.rig.updateWorldMatrix(false, true);

    // Feet: the one on the lower hand's side leads, the other stands behind and trails the throw
    const target = CharacterModel._digHand;
    for (const leg of [2, 3]) {
      const lead = leg === 3;
      target.set(lead ? -0.16 : 0.17, lead ? -0.75 : -0.75 + 0.1 * pose.heel, lead ? 0.13 : -0.13 - 0.2 * pose.heel);
      this.group.localToWorld(target);
      hip.setFromMatrixPosition(tips[leg].bone.matrixWorld);
      this.reachGrip(tips[leg], target.sub(hip).multiplyScalar(RIDE_PALM).add(hip), w);
    }

    const cp = Math.cos(pose.pitch);
    const dir = CharacterModel._digDir
      .set(Math.sin(pose.yaw) * cp, -Math.sin(pose.pitch), Math.cos(pose.yaw) * cp).applyQuaternion(root);
    const side = CharacterModel._digSide.set(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw)).applyQuaternion(root);
    const hand = this.group.localToWorld(CharacterModel._digHand.set(pose.x, pose.y, pose.z));
    // Without stretching: the shovel hangs on this arm and would be stretched along
    this.reachGrip(tips[1], hand, w, false);

    // The shaft points where the stroke wants it, whatever the arm's angle
    this.weaponPivot.updateWorldMatrix(true, false);
    const up = CharacterModel._digUp.crossVectors(side, dir);
    const want = CharacterModel._digQ.setFromRotationMatrix(CharacterModel._digMat.makeBasis(dir, up, side));
    want.premultiply(this.weaponPivot.getWorldQuaternion(CharacterModel._parentQ).invert());
    grip.quaternion.identity().slerp(want, w);
    grip.position.set(-DIG_HAND_SLIDE * w, 0, 0).applyQuaternion(grip.quaternion);

    this.weaponPivot.getWorldPosition(hand).addScaledVector(dir, -DIG_TOP_HAND);
    this.reachGrip(tips[0], hand, w);
  }

  private applyRidingPose(): void {
    if (!this.rig) return;
    // The seat has just moved the whole model: refresh its parents too, or the hands lag a frame
    this.rig.updateWorldMatrix(true, true);
    const root = this.group.getWorldQuaternion(CharacterModel._rootQ);
    const hold = this.barHold;
    // Shoulders lean to the bars and turn with them; the legs (children of the torso) stay put and
    // the head looks a little further into the turn
    const lean = hold ? RIDE_TORSO_LEAN : 0;
    const twist = hold ? hold.steer * RIDE_TORSO_TWIST : 0;
    if (hold) {
      this.poseLimb('body', root, lean, twist, 0);
      this.rig.updateWorldMatrix(false, true);
      this.poseLimb('head_1', root, -lean, hold.steer * RIDE_HEAD_TURN, 0);
    }
    this.poseLimb('leg_1_right', root, -1.05 - lean, -twist, 0);
    this.poseLimb('leg_1_left', root, -1.05 - lean, -twist, 0);
    this.poseLimb('arm_1_right', root, -1.15, 0, 0);
    this.poseLimb('arm_1_left', root, -1.15, 0, 0);
    const tips = hold && this.limbTipRefs();
    if (!tips) return;
    this.reachGrip(tips[0], hold.right);
    this.reachGrip(tips[1], hold.left);
  }

  private readonly reachingArms: { bone: THREE.Object3D; scale: THREE.Vector3 }[] = [];
  private static readonly _shoulder = new THREE.Vector3();
  private static readonly _palm = new THREE.Vector3();
  private static readonly _identityQ = new THREE.Quaternion();

  /**
   * Aims a one-piece arm at a grip and closes the fist on it. The arm has no elbow, so what is left
   * of the distance is taken up by its length, within limits that do not read as stretching.
   * `weight` eases the arm there from where it is.
   */
  private reachGrip(arm: { bone: THREE.Object3D; tip: THREE.Vector3 }, grip: THREE.Vector3, weight = 1, stretches = true): void {
    const { bone, tip } = arm;
    if (!bone.parent) return;
    bone.updateWorldMatrix(false, false);
    const shoulder = CharacterModel._shoulder.setFromMatrixPosition(bone.matrixWorld);
    const palm = CharacterModel._palm.copy(tip).multiplyScalar(RIDE_PALM).applyMatrix4(bone.matrixWorld).sub(shoulder);
    const toGrip = shoulder.subVectors(grip, shoulder);
    const stretch = stretches ? 1 + (THREE.MathUtils.clamp(toGrip.length() / palm.length(), 0.8, 1.25) - 1) * weight : 1;
    const turn = CharacterModel._poseQ.setFromUnitVectors(palm.normalize(), toGrip.normalize());
    if (weight < 1) turn.slerp(CharacterModel._identityQ, 1 - weight);
    const parent = bone.parent.getWorldQuaternion(CharacterModel._parentQ);
    bone.quaternion.premultiply(parent).premultiply(turn).premultiply(parent.invert());
    this.reachingArms.push({ bone, scale: bone.scale.clone() });
    const x = Math.abs(tip.x), y = Math.abs(tip.y), z = Math.abs(tip.z);
    bone.scale[x >= y && x >= z ? 'x' : y >= z ? 'y' : 'z'] *= stretch;
  }

  private updateGroundRestPose(dt: number, state: AnimationState, applyLimbs: boolean): void {
    const resting = this.restingOnGround && state.isGrounded && !state.isMoving && !state.isSwimming && !this.oneShot;
    this.groundRestWeight = THREE.MathUtils.damp(this.groundRestWeight, resting ? 1 : 0, 10, dt);
    if (this.groundRestWeight < 0.005) this.groundRestWeight = 0;
    const weight = this.groundRestWeight;
    this.customModelGroup.position.y = -0.31 * weight;
    if (!this.rig || !weight || !applyLimbs) return;
    this.rig.updateMatrixWorld(true);
    const root = this.group.getWorldQuaternion(CharacterModel._rootQ);
    this.poseLimb('leg_1_right', root, -1.4 * weight, 0.16 * weight, 0);
    this.poseLimb('leg_1_left', root, -1.4 * weight, -0.16 * weight, 0);
    this.poseLimb('arm_1_right', root, -0.48 * weight, 0, 0);
    this.poseLimb('arm_1_left', root, -0.48 * weight, 0, 0);
  }

  /** Apply model-space rotations independent of the rig's bone rolls. */
  private poseLimb(name: string, root: THREE.Quaternion, pitch: number, yaw: number, roll: number): void {
    const bone = this.rig?.getObjectByName(name);
    if (!bone?.parent) return;
    let base = this.limbBase.get(bone);
    if (!base) this.limbBase.set(bone, base = new THREE.Quaternion());
    base.copy(bone.quaternion);
    this.posedLimbs.add(bone);
    const rotation = CharacterModel._poseQ.setFromEuler(CharacterModel._limbAngles.set(pitch, yaw, roll));
    const parent = bone.parent.getWorldQuaternion(CharacterModel._parentQ);
    rotation.premultiply(root).multiply(CharacterModel._rootInv.copy(root).invert());
    bone.quaternion.premultiply(parent).premultiply(rotation).premultiply(parent.invert());
  }

  private updateSkatingPose(dt: number, state: AnimationState): void {
    if (!this.rig) return;
    const skating = !!state.isSkating && !this.isRiding;
    const onSkates = (skating || state.skateSpin !== undefined) && !this.isRiding;
    if (onSkates && !this.skates) this.skates = this.createSkates();
    for (const skate of this.skates ?? []) skate.visible = onSkates;

    const blend = 1 - Math.exp(-14 * dt);
    this.skatePoseWeight = THREE.MathUtils.lerp(this.skatePoseWeight, skating && !this.oneShot ? 1 : 0, blend);
    const drive = state.skateDrive ?? 0;
    this.skatePushWeight = THREE.MathUtils.lerp(this.skatePushWeight, drive, blend);
    this.skateBrakeWeight = THREE.MathUtils.lerp(this.skateBrakeWeight, state.skateBrake ?? 0, blend);
    const weight = this.skatePoseWeight;
    this.customModelGroup.position.y = onSkates ? 0.048 : 0;
    this.customModelGroup.rotation.y = state.skateSpin ?? 0;
    if (weight < 0.005 || this.oneShot || this.isRiding || state.skateSpin !== undefined) return;

    if (drive > 0.12) this.skatePhase = state.skatePhase ?? 0;
    const stride = Math.sin(this.skatePhase * Math.PI) * this.skatePushWeight;
    const brake = this.skateBrakeWeight;
    const root = this.group.getWorldQuaternion(CharacterModel._rootQ);
    this.poseLimb('leg_1_right', root, (-0.08 + 0.42 * Math.max(0, stride)) * weight,
      (0.12 + 0.22 * brake) * weight, (0.08 + 0.28 * Math.max(0, stride)) * weight);
    this.poseLimb('leg_1_left', root, (-0.08 + 0.42 * Math.max(0, -stride)) * weight,
      (-0.12 - 0.22 * brake) * weight, (-0.08 - 0.28 * Math.max(0, -stride)) * weight);
    this.poseLimb('arm_1_right', root, (-0.14 - 0.3 * stride) * weight, 0, (0.24 + 0.14 * brake) * weight);
    if (!state.activeWeapon) {
      this.poseLimb('arm_1_left', root, (-0.14 + 0.3 * stride) * weight, 0, (-0.24 - 0.14 * brake) * weight);
    }
  }

  public getSkateBladePositions(right: THREE.Vector3, left: THREE.Vector3): boolean {
    const rightSkate = this.skates?.[0];
    const leftSkate = this.skates?.[1];
    if (!rightSkate?.visible || !leftSkate?.visible || !this.group.visible) return false;
    const contactY = SKATE_BLADE_Y - SKATE_BLADE_HEIGHT / 2;
    rightSkate.localToWorld(right.set(0, contactY, 0));
    leftSkate.localToWorld(left.set(0, contactY, 0));
    return true;
  }

  private createSkates(): THREE.Group[] {
    if (!this.rig) return [];
    const scale = this.rig.scale.x;
    const mountGeometry = new THREE.BoxGeometry(0.11, 0.031, 0.24);
    const bladeGeometry = new THREE.BoxGeometry(0.026, SKATE_BLADE_HEIGHT, 0.28);
    const mountMaterial = new THREE.MeshLambertMaterial({ color: 0x365872 });
    const bladeMaterial = new THREE.MeshStandardMaterial({ color: 0xb9e7f4, metalness: 0.35, roughness: 0.24 });
    const skates: THREE.Group[] = [];
    for (const part of this.bodyParts() ?? []) {
      if (!LEG_BONES.includes(part.bone.name)) continue;
      const rest = this.partRest(part.bone.name)!;
      // Fit the mount under the sole in the upright rest pose, then attach it to the leg.
      const sole = new THREE.Box3(part.min, part.max).applyMatrix4(
        new THREE.Matrix4().compose(rest.p, rest.q, new THREE.Vector3(scale, scale, scale))
      );
      const skate = new THREE.Group();
      skate.quaternion.copy(rest.q).invert();
      sole.getCenter(skate.position);
      skate.position.y = sole.min.y;
      skate.position.sub(rest.p).applyQuaternion(skate.quaternion).divideScalar(scale);
      skate.scale.setScalar(1 / scale);
      const mount = new THREE.Mesh(mountGeometry, mountMaterial);
      mount.position.y = -0.009;
      const blade = new THREE.Mesh(bladeGeometry, bladeMaterial);
      blade.position.y = SKATE_BLADE_Y;
      skate.add(mount, blade);
      part.bone.add(skate);
      skates.push(skate);
    }
    return skates;
  }

  private readonly applyFishingBone = (name: string, rotation: THREE.Quaternion, weight: number) => {
    const bone = this.rig?.getObjectByName(name);
    if (!bone) return;
    let base = this.limbBase.get(bone);
    if (!base) this.limbBase.set(bone, base = new THREE.Quaternion());
    if (!this.posedLimbs.has(bone)) base.copy(bone.quaternion);
    this.posedLimbs.add(bone);
    bone.quaternion.slerp(rotation, weight);
  };

  /** Called after locomotion, before the line simulation samples the top guide. */
  public updateRodTip(dt: number, state: RodState, tension: number, out: THREE.Vector3): boolean {
    const pose = this.fishingPose;
    if (!pose || pose.mount.parent !== this.weaponPivot || !this.weaponPivot.visible) return false;
    pose.update(dt, state, tension, this.group, this.applyFishingBone);
    return this.getRodTip(out);
  }

  public getRodTip(out: THREE.Vector3): boolean {
    const pose = this.fishingPose;
    if (!pose || pose.mount.parent !== this.weaponPivot || !this.weaponPivot.visible) return false;
    pose.tip.getWorldPosition(out);
    return true;
  }

  public setFacingAngleInstant(angle: number): void {
    this.currentFacingAngle = angle;
    this.group.rotation.y = angle;
  }

  public applyCausticsProjection(waterEffects: { applyProjectedCaustics: (mat: THREE.Material) => void }): void {
    this.waterEffectsProjection = waterEffects;
    this.materials.forEach((material) => {
      material.customProgramCacheKey = THREE.Material.prototype.customProgramCacheKey;
      waterEffects.applyProjectedCaustics(material);
    });
    const head = this.npcParts.find((part) => part.face);
    if (head?.face && head.mesh.material instanceof THREE.MeshLambertMaterial) {
      const material = head.mesh.material;
      applyFaceShader(material, head.face.texture, head.face.frame);
    }
    for (const material of this.clothingMaterials) applyClothingShader(material);
    // The caustics hook above replaced the hair one (shaved-side fade and ponytail bend).
    for (const { mesh, skin, tail } of this.npcParts) {
      if (skin && mesh.material instanceof THREE.MeshLambertMaterial) applyHairShader(mesh.material, skin, tail);
    }
  }
}

// Pre-trigger background load so assets are cached immediately
CharacterModel.preload().catch(() => {});
preloadCharacterAppearance().catch(() => {});


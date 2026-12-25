import * as THREE from 'three';
import { Season, currentSeason } from '../world/Seasons';
import type { FlowerBeds } from '../gathering/FlowerBeds';
import type { PropInstance } from '../world/PropSystem';
import { CharacterController } from '../character/CharacterController';
import { InventoryManager } from '../inventory/InventoryManager';
import { InputManager } from '../input/InputManager';
import { PropSystem } from '../world/PropSystem';
import { WeatherSystem, WeatherType } from '../world/WeatherSystem';
import { FishingSystem, FishingState } from './FishingSystem';
import { PetSystem, Pet } from './PetSystem';
import type RAPIER from '@dimforge/rapier3d-compat';
import { PestSystem, PestKind, PestEnv } from './Pests';
import { SlingshotSystem } from './Slingshot';
import { LockOnSystem } from './LockOn';
import { hitFx } from './HitFeedback';
import { slingshotSounds } from '../audio/SlingshotSounds';
import type { NpcSongId } from '../audio/voices/npcSongs';
import { playerHealth } from './PlayerHealth';
import { fireFx } from '../world/FlameField';
import { riverWorld } from '../world/rivers/RiverWorld';
import { EnemyHealthBars } from './EnemyHealthBars';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../config/constants';
import { BuildingPieceType, BuiltPiece } from '../building/types/BuildingTypes';
import { worldSettings } from '../world/WorldSettings';
import { critterSounds } from './CritterSounds';
import { RECIPES, DISH_BUFF, Recipe, matchesRecipe } from './Recipes';
import { audioEngine } from '../audio/AudioEngine';
import { getNpcSpeechLanguage, NpcVoice } from '../audio/NpcVoice';
import { DialogueEngine, Intent, type DialogueAct } from '../npc/dialogue/DialogueEngine';
import { DialogueProsody } from '../audio/voices/DialogueProsody';
import { dialogueChoiceText, dialogueText } from '../npc/dialogue/DialogueText';
import { CrewSpeech } from '../npc/dialogue/CrewSpeech';
import { gameMinute, tomorrowRest } from '../npc/dialogue/AgreementBook';
import { ukSpeechText } from '../npc/dialogue/UkrainianMorphology';
import { CompanionNPC } from '../npc/CompanionNPC';
import { NpcAnimationView } from '../npc/NpcAnimationView';
import { MAX_WORKERS, WORKER_HIRE_COST, WorkerManager } from '../npc/WorkerManager';
import { CROP_DEFINITIONS, CROP_TYPES } from '../farming/types/FarmingTypes';
import { DISH_ORDER, WorkerNPC } from '../npc/WorkerNPC';
import { SongGroup } from '../npc/SongGroup';
import type { WorkerRole } from '../npc/TaskBoard';
import { FarmStorage, STORAGE_CHEST } from '../npc/FarmStorage';
import { t, dataName, getLang } from '../i18n/i18n';
import type { TKey } from '../i18n/en';
import { SHIP_CAPACITY, SHIP_PRICE_BONUS, type CargoHarbor } from '../vehicle/CargoHarbor';
import { interactionFocus, FOCUS_HELD, FOCUS_TOOL } from './InteractionFocus';
import { uiScreens } from '../ui/UiScreens';

/** Flour from one crate of wheat at the millstone (3 flour bake one loaf). */
const FLOUR_PER_CRATE = 3;

export type GameplayPanel = 'cook' | 'shop' | 'ship' | 'workers' | 'storage' | 'workerMenu' | 'workerDialogue' | null;

/** Coins a pest knocks out of the player's pockets per hit. */
const HIT_COIN_LOSS = 5;
/** Coins for beating a pest. */
const PEST_REWARD: Record<PestKind, number> = { hedgehog: 6, dragon: 15, shark: 20, spider: 8 };
/** Half-hearts each pest's blow takes. */
const PEST_HEART_DAMAGE = { hedgehog: 1, dragon: 2, shark: 2, spider: 1 } as const;
const PEST_HIT_MSG = { hedgehog: 'pest.hitHedgehog', dragon: 'pest.hitDragon', shark: 'pest.hitShark', spider: 'pest.hitSpider' } as const;
const PEST_DEFEAT_MSG = { hedgehog: 'pest.defeatedHedgehog', dragon: 'pest.defeatedDragon', shark: 'pest.defeatedShark', spider: 'pest.defeatedSpider' } as const;

/** Beds take sleepers from SLEEP_FROM in the evening until SLEEP_UNTIL in the morning. */
const SLEEP_FROM = 18;
const SLEEP_UNTIL = 5;
const SLEEP_HOURS = 8;
/** Sleep sequence (s): the screen goes dark, the clock jumps at SLEEP_SWAP, the morning fades in from SLEEP_FADE_IN. */
const SLEEP_SWAP = 0.7;
const SLEEP_FADE_IN = 2.4;
const SLEEP_END = 2.9;
/** A bed is in reach this far from its centre (m, horizontal). */
const BED_REACH = 1.9;

function isBed(piece: BuiltPiece): boolean {
  return piece.type === BuildingPieceType.FURN_BED_SINGLE || piece.type === BuildingPieceType.FURN_BED_DOUBLE;
}

/** Wraps an hour to 0..24 and formats it "HH:MM". */
function clockLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export interface GameplayPrompt {
  text: string;
  key: string;
  action: 'fish' | 'pet' | 'cook' | 'shop' | 'ship' | 'storage' | 'npc' | 'worker' | 'explore' | 'mill' | 'sleep' | 'flowers' | 'door' | 'curtain';
  secondary?: { text: string; key: string; action: 'treat' };
}

export interface GameplayHudState {
  fishing: FishingState | null;
  panel: GameplayPanel;
  buff: { label: string; secondsLeft: number } | null;
  weather: WeatherType;
  season: Season;
  /** 1-based day since the world began (the season no longer changes with days). */
  seasonDay: number;
  isNight: boolean;
  coins: number;
  pets: { name: string; kind: string; affection: number }[];
  /** Doorway fade (caves, lighthouse) and whether the player is underground. */
  fading: boolean;
  inCave: boolean;
  /** Asleep in a bed (the HUD shows the night overlay). */
  sleeping: boolean;
  /** Where the pause menu's respawn button takes the player. */
  respawnAt: 'bed' | 'spawn';
}

/** The exploration layer as gameplay sees it: its E-prompt and doorway state. */
export interface ExplorePort {
  prompt: { text: string; pos?: THREE.Vector3 } | null;
  fading: boolean;
  inCave: string | null;
  interact(): void;
}

/** Pets follow the player everywhere: they count this much (metres) farther than they stand. */
const PET_PENALTY = 0.8;

/** Falls up to this height (metres) are harmless (a jump is ~1.6 m, a storey ~3 m). */
const FALL_SAFE_HEIGHT = 4.5;
/** Each further this many metres of fall takes another half heart. */
const FALL_HALF_STEP = 2.5;
/** How long (ms) the fainted player lies as a ragdoll before waking at the bed. */
const FAINT_RAGDOLL_MS = 2800;

/**
 * Glue for the cosy-life activities: fishing, pets, cooking, the mailbox shop and food buffs.
 * Owns one-button interaction routing so the E key / touch button always does the obvious thing.
 */
export class GameplayManager {
  private readonly npcAnimationView = new NpcAnimationView();
  public readonly npcVoice = new NpcVoice();
  private songGroup?: SongGroup;
  public readonly dialogue = new DialogueEngine({
    when: () => this.workers ? tomorrowRest(worldSettings.day) : undefined,
    available: (worker) => this.workers !== null && !this.workers.agreements.pendingFor(worker.slot),
    accept: (members, due) => this.workers?.agreements.schedule(members, due,
      gameMinute(worldSettings.day, worldSettings.timeOfDay)) ?? false,
    cast: (worker) => this.fishing.npcCast(worker.getFeet(), (point) => worker.canCastAt(point)),
    fish: (members, casts) => {
      const now = gameMinute(worldSettings.day, worldSettings.timeOfDay);
      return this.workers?.agreements.schedule(members, now + 1, now, casts) ?? false;
    },
    reminder: (speaker, audience) => {
      const record = this.workers?.agreements.pendingFor(speaker.slot);
      if (record?.state === 'pending' && !record.participants[0].cast && audience.every((worker) => record.participants.some(({ slot }) => slot === worker.slot)) &&
          gameMinute(worldSettings.day, worldSettings.timeOfDay) < record.due) return record;
      return undefined;
    },
  }, {
    takeApple: () => this.inventory.removeItem('apple', 1),
    canFish: (worker) => !this.fishing.busy && this.inventory.hasItem('fishing_rod') &&
      worker.canTakeDialogueBreak() && !this.workers?.agreements.pendingFor(worker.slot) &&
      !!this.fishing.npcCast(worker.getFeet(), (point) => worker.canCastAt(point)),
    acquaintances: () => this.workers?.workers ?? [],
    plan: (worker) => {
      const record = this.workers?.agreements.pendingFor(worker.slot);
      if (!record || record.state !== 'pending') return undefined;
      return { due: record.due, fishing: !!record.participants[0].cast };
    },
    outing: (worker) => worker.outingPlace,
    goOuting: (worker) => worker.goOutWithPlayer(worldSettings.timeOfDay),
  }, (worker) => ({
    hour: worldSettings.timeOfDay,
    raining: this.weather.rainIntensity > 0.35,
    winter: worldSettings.season === 'winter',
    place: worker.leisureKind,
  }));
  private readonly dialogueProsody = new DialogueProsody();
  private readonly crewSpeech = new CrewSpeech<{ act: DialogueAct; worker: WorkerNPC }>();
  private npcGreetingTimer = 0;
  private npcAudioDriving = false;
  public panel: GameplayPanel = null;
  public prompt: GameplayPrompt | null = null;
  public readonly fishing: FishingSystem;
  public readonly pets: PetSystem;
  public readonly pests: PestSystem;
  public readonly slingshot: SlingshotSystem;
  /** Camera lock onto an enemy in a fight (Tab / middle mouse). */
  public readonly lockOn: LockOnSystem;
  /** Thin bars over enemies that were hit or are targeted. */
  public readonly healthBars: EnemyHealthBars;
  public companion: CompanionNPC | null = null;
  public workers: WorkerManager | null = null;

  public attachWorkers(workers: WorkerManager): void {
    this.workers = workers;
    workers.agreements.fishing = {
      waterAt: (point) => this.fishing.npcWaterAt(point),
      catchAt: (point, seed) => this.fishing.npcCatch(point, worldSettings.timeOfDay, this.weather.rainIntensity, seed),
    };
  }
  /** The cargo ship and its pier (wired by the engine). */
  public harbor: CargoHarbor | null = null;

  public attachHarbor(harbor: CargoHarbor): void {
    this.harbor = harbor;
    harbor.pay = (coins) => {
      const purse = this.inventory.getItem('coins');
      const paid = purse ? Math.min(coins, purse.maxStack - purse.count) : 0;
      if (paid > 0) {
        this.inventory.addItem('coins', paid);
        this.revision++;
      }
      return paid;
    };
    harbor.onNotify = (event, coins) => {
      if (event === 'aboard') this.onNotify(t('ship.getOff'), 'warning');
      else if (event === 'blocked') this.onNotify(t('ship.blocked'), 'warning');
      else this.onNotify(coins > 0 ? t('ship.paid', { n: coins }) : t('ship.arrived'), 'success');
    };
  }
  /** The storage chests' shared stock (workers' seeds, meals and yield). */
  public storage: FarmStorage | null = null;
  /** The farmhand the current 'worker' prompt is about. */
  private promptWorker: WorkerNPC | null = null;
  /** Where the current prompt's target stands (null: the player's own tool) and its focus bias */
  private promptAt: { at: THREE.Vector3 | null; bias: number } | null = null;
  /** The farmhand the radial job menu ('workerMenu' panel) is open for. */
  public menuWorker: WorkerNPC | null = null;
  public explore: ExplorePort | null = null;
  /** Flowers picked by hand with E (wired by the engine). */
  public flowers: FlowerBeds | null = null;
  /** The clump the current E prompt would pick (for its glow), null when the prompt is about something else. */
  public flowerTarget: PropInstance | null = null;
  /** Pets and the companion wait here instead of following (the cave mouth while the player is inside). */
  public anchorOverride: THREE.Vector3 | null = null;
  /** Bumped on any change the HUD should show immediately. */
  public revision = 0;

  private buff: { dishId: string; remaining: number; speed: number } | null = null;
  private baseSpeeds: { walk: number; sprint: number } | null = null;
  private promptTimer = 0;
  private readonly rodTip = new THREE.Vector3();
  private readonly castDir = new THREE.Vector3();
  /** The on-screen fishing button is held (touch). */
  private fishTouchHold = false;
  /** The cast button was released since the last fishing trip. */
  private fishArmed = true;
  private fishTapPending = false;
  private readonly tmp = new THREE.Vector3();
  private lastPlayerPos = new THREE.Vector3();
  private invulnerable = 0;
  private readonly aimTmp = new THREE.Vector3();
  private readonly eyeTmp = new THREE.Vector3();
  private readonly muzzle = new THREE.Vector3();
  /** Which button started the slingshot draw: letting go of it shoots. */
  private slingDrawKey: 'shoot' | 'interact' | null = null;

  /** Bed the player last slept in (they respawn beside it), or null for the starting point. */
  public respawnBed: THREE.Vector3 | null = null;
  /** Night (see nightIndex) of the last sleep: one sleep per night. */
  public lastSleepNight = -1;
  private sleep: { t: number; swapped: boolean; night: number; bed: THREE.Vector3 } | null = null;
  /** Bed in reach (refreshed with the prompt), for the sleep action. */
  private bedInReach: BuiltPiece | null = null;
  /** Where the slingshot aims (the camera's view); defaults to the way the player faces. */
  public aim: (out: THREE.Vector3) => THREE.Vector3 = (out) => out.copy(this.character.getFacingDirection());
  /** Where the view (crosshair) ray starts: the camera position. */
  public eye: (out: THREE.Vector3) => THREE.Vector3 = (out) => out.copy(this.character.getPosition());
  /** Runs the rest of the world forward by `seconds` of game time (crops, weather) while the player sleeps. */
  public onTimeSkip: (seconds: number) => void = () => {};
  /** After waking (autosave). */
  public onWake: () => void = () => {};
  /** Out of hearts: the engine takes the player back to their bed. */
  public onFaint: () => void = () => {};

  public onNotify: (text: string, type?: 'success' | 'info' | 'warning') => void = () => {};

  constructor(
    scene: THREE.Scene,
    private readonly character: CharacterController,
    private readonly inventory: InventoryManager,
    private readonly props: PropSystem,
    private readonly weather: WeatherSystem,
    terrain: ConstructorParameters<typeof FishingSystem>[1],
    private readonly particles?: ConstructorParameters<typeof PetSystem>[2]
  ) {
    window.setTimeout(() => void this.npcVoice.warmUp(), 1500);
    this.fishing = new FishingSystem(scene, terrain, particles);
    this.fishing.algae = props.algae;
    this.pets = new PetSystem(scene, terrain, particles);
    this.pests = new PestSystem(scene, terrain, particles);
    this.pests.port = {
      hurt: (from, power, kind) => this.hurtPlayer(from, power, kind),
      defeated: (kind) => {
        const n = PEST_REWARD[kind];
        this.inventory.addItem('coins', n);
        this.onNotify(t(PEST_DEFEAT_MSG[kind], { n }), 'success');
        this.revision++;
      },
      playerSwimming: () => !!this.character.swimAbility?.isSwimming,
    };
    this.slingshot = new SlingshotSystem(scene, this.pests, particles);
    this.lockOn = new LockOnSystem(scene, this.pests);
    hitFx.init(scene);
    this.healthBars = new EnemyHealthBars(scene, this.pests);
    fireFx.onBurnDamage = (halves) => this.burnPlayer(halves);
    character.onHardLanding = (height) => this.fallDamage(height);
  }

  /**
   * Physics queries for the pests and pebbles. One reused ray; dynamic bodies (the player, pets,
   * vehicles, loose props) and sensors are ignored, so only the static world blocks.
   */
  public attachPhysics(physics: PhysicsWorld): void {
    const R = physics.rapier;
    const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    const flags = R.QueryFilterFlags.EXCLUDE_SENSORS | R.QueryFilterFlags.EXCLUDE_DYNAMIC;
    const groups = physics.packCollisionGroups(0xffff, COLLISION_GROUPS.ENVIRONMENT);
    // Walking pests follow the heightmap themselves: for them only things standing on it count
    const notTerrain = (c: RAPIER.Collider) => ((c.collisionGroups() >>> 16) & COLLISION_GROUPS.TERRAIN) === 0;
    const cast = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, len: number, terrain: boolean): number => {
      if (!physics.isInitialized() || !(len > 1e-4)) return -1;
      ray.origin.x = ox;
      ray.origin.y = oy;
      ray.origin.z = oz;
      ray.dir.x = dx;
      ray.dir.y = dy;
      ray.dir.z = dz;
      try {
        const hit = physics.world.castRay(ray, len, true, flags, groups, undefined, undefined, terrain ? undefined : notTerrain);
        return hit ? hit.timeOfImpact : -1;
      } catch {
        return -1;
      }
    };
    const castNormal = (from: THREE.Vector3, dir: THREE.Vector3, len: number, normal: THREE.Vector3): number => {
      if (!physics.isInitialized() || !(len > 1e-4)) return -1;
      ray.origin.x = from.x;
      ray.origin.y = from.y;
      ray.origin.z = from.z;
      ray.dir.x = dir.x;
      ray.dir.y = dir.y;
      ray.dir.z = dir.z;
      try {
        const hit = physics.world.castRayAndGetNormal(ray, len, true, flags, groups);
        if (!hit) return -1;
        normal.set(hit.normal.x, hit.normal.y, hit.normal.z);
        return hit.timeOfImpact;
      } catch {
        return -1;
      }
    };
    const env: PestEnv = {
      cast: castNormal,
      blocked: (x, y, z, dx, dz, dist) => cast(x, y, z, dx, 0, dz, dist, false) >= 0,
      canSee: (from, to) => {
        const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d < 0.35) return true;
        // Stops just short of the target, so whatever it stands against does not count
        return cast(from.x, from.y, from.z, dx / d, dy / d, dz / d, d - 0.3, true) < 0;
      },
      sweep: (from, dir, len) => cast(from.x, from.y, from.z, dir.x, dir.y, dir.z, len, true),
    };
    this.pests.env = env;
    this.slingshot.env = env;
  }

  // ---------------------------------------------------------------- sleep & respawn

  /** Index of the current night: an evening and the early morning after it share one. */
  private nightIndex(): number {
    return worldSettings.timeOfDay >= SLEEP_FROM ? worldSettings.day : worldSettings.day - 1;
  }

  private canSleepNow(): boolean {
    const h = worldSettings.timeOfDay;
    return h >= SLEEP_FROM || h < SLEEP_UNTIL;
  }

  public get sleeping(): boolean {
    return !!this.sleep;
  }

  private findBedNear(pos: THREE.Vector3, reach: number): BuiltPiece | null {
    const bm = this.character.buildAbility?.buildingManager;
    if (!bm) return null;
    let best: BuiltPiece | null = null;
    let bestD = reach;
    for (const piece of bm.getPiecesNear(pos, reach + 1.5)) {
      if (!isBed(piece) || Math.abs(piece.position.y - pos.y) > 2.2) continue;
      const d = Math.hypot(piece.position.x - pos.x, piece.position.z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = piece;
      }
    }
    return best;
  }

  private trySleep(): void {
    const bed = this.bedInReach ?? this.findBedNear(this.character.getPosition(), BED_REACH);
    if (!bed || this.sleep) return;
    if (!this.canSleepNow()) {
      this.onNotify(t('sleep.tooEarly'), 'info');
      return;
    }
    if (this.lastSleepNight === this.nightIndex()) {
      this.onNotify(t('sleep.already'), 'info');
      return;
    }
    if (this.pests.nearestThreat(this.character.getPosition(), 14)) {
      this.onNotify(t('sleep.unsafe'), 'warning');
      return;
    }
    if (this.fishing.busy) this.fishing.cancel();
    this.sleep = { t: 0, swapped: false, night: this.nightIndex(), bed: bed.position.clone() };
    this.setPrompt(null);
    audioEngine.playBuildSelect();
    this.revision++;
  }

  private updateSleep(dt: number): void {
    const s = this.sleep;
    if (!s) return;
    const before = s.t;
    s.t += dt;
    if (!s.swapped && s.t >= SLEEP_SWAP) {
      // Behind the dark screen: the clock jumps SLEEP_HOURS and the world catches up
      s.swapped = true;
      const next = worldSettings.timeOfDay + SLEEP_HOURS;
      if (next >= 24) worldSettings.day++;
      worldSettings.timeOfDay = next % 24;
      const seconds = SLEEP_HOURS * Math.max(0, worldSettings.secondsPerHour);
      if (seconds > 0) {
        this.onTimeSkip(seconds);
        this.updateBuff(seconds);
      }
      this.lastSleepNight = s.night;
      playerHealth.refill();
      this.respawnBed = s.bed;
      this.revision++;
    }
    if (before < SLEEP_FADE_IN && s.t >= SLEEP_FADE_IN) this.revision++;
    if (s.t >= SLEEP_END) {
      this.sleep = null;
      this.invulnerable = 1;
      this.onNotify(t('sleep.woke', { time: clockLabel(worldSettings.timeOfDay) }), 'success');
      this.revision++;
      this.onWake();
    }
  }

  /** Where the pause menu's respawn button takes the player: onto their bed while it still stands. */
  public respawnTarget(fallback: THREE.Vector3): { pos: THREE.Vector3; atBed: boolean } {
    if (this.respawnBed) {
      const bed = this.findBedNear(this.respawnBed, 0.6);
      if (bed) return { pos: bed.position.clone().setY(bed.position.y + 1.4), atBed: true };
    }
    return { pos: fallback.clone(), atBed: false };
  }

  // ---------------------------------------------------------------- pests

  /** A rolling hedgehog or a fireball hit: knockback, a short stun and a few lost coins. */
  private hurtPlayer(from: THREE.Vector3, power: number, kind: PestKind): boolean {
    if (this.invulnerable > 0 || this.sleep) return false;
    this.invulnerable = 1.6;
    const pos = this.character.getPosition();
    this.tmp.set(pos.x - from.x, 0, pos.z - from.z);
    if (this.tmp.lengthSq() < 1e-4) this.tmp.copy(this.character.getFacingDirection()).negate();
    this.character.knockback(this.tmp, power, 0.55);
    critterSounds.ouch();
    // The view shakes with the blow: harder for a whole heart (sharks, dragon fire)
    hitFx.onShake?.(PEST_HEART_DAMAGE[kind] >= 2 ? 0.7 : 0.55);
    const lost = Math.min(HIT_COIN_LOSS, this.inventory.getItemCount('coins'));
    if (lost > 0) this.inventory.removeItem('coins', lost);
    this.revision++;
    // Sharks and dragon fire take a whole heart, the small pests half of one
    if (!this.takeDamage(PEST_HEART_DAMAGE[kind])) this.onNotify(t(PEST_HIT_MSG[kind], { n: lost }), 'warning');
    return true;
  }

  /** Burning (dragon fire, a campfire): half-hearts without knockback or lost coins. */
  private burnPlayer(halves: number): void {
    if (this.sleep) return;
    critterSounds.ouch();
    hitFx.onShake?.(0.35);
    this.revision++;
    this.takeDamage(halves);
  }

  /**
   * Landing after a fall: up to FALL_SAFE_HEIGHT nothing, then half a heart per FALL_HALF_STEP
   * metres more (a fall of ~17 m takes all three hearts). A hard landing staggers the player for
   * a moment and shakes the view; any landing in water is soft (the controller doesn't report it).
   */
  private fallDamage(height: number): void {
    if (this.sleep || height <= FALL_SAFE_HEIGHT) return;
    const halves = Math.ceil((height - FALL_SAFE_HEIGHT) / FALL_HALF_STEP);
    critterSounds.ouch();
    hitFx.onShake?.(Math.min(0.9, 0.45 + halves * 0.08));
    // Knees buckle: a short stun, longer for a harder fall
    this.character.stunTimer = Math.max(this.character.stunTimer, Math.min(1.2, 0.35 + halves * 0.12));
    this.revision++;
    this.takeDamage(halves);
  }

  /** Takes hearts; out of them the player faints and wakes at the bed. Returns true on fainting. */
  private takeDamage(halves: number): boolean {
    if (halves > 0 && playerHealth.halves > 0) this.character.model.faceAnimation.hurt(performance.now());
    if (!playerHealth.damage(halves)) return false;
    this.onNotify(t('health.fainted'), 'warning');
    fireFx.douse();
    // The player goes limp (a ragdoll carrying the blow on) and lies a moment before the screen fades
    const limp = this.character.startRagdoll();
    window.setTimeout(() => {
      playerHealth.refill();
      this.onFaint();
    }, limp ? FAINT_RAGDOLL_MS : 700);
    this.invulnerable = limp ? FAINT_RAGDOLL_MS / 1000 + 2 : 3;
    return true;
  }

  /** A burning player steps into water (ankle deep is enough) or swims: the fire goes out. */
  private douseInWater(pos: THREE.Vector3): void {
    if (!fireFx.playerBurning) return;
    if (this.character.swimAbility?.isSwimming) return fireFx.douse();
    const cave = riverWorld.caveLevelAt(pos.x, pos.y, pos.z);
    const level = Number.isNaN(cave) ? riverWorld.waterLevelAt(pos.x, pos.z) : cave;
    // Position is the capsule centre, the feet 0.75 m below it
    if (level - (pos.y - 0.75) > 0.1) fireFx.douse();
  }

  // ---------------------------------------------------------------- frame

  public update(dt: number, input: InputManager, isDriving: boolean, keysG: boolean, npcCamera: THREE.PerspectiveCamera | null = null, reduceNpcPoses = false): void {
    const pos = this.character.getPosition();
    const moving = pos.distanceToSquared(this.lastPlayerPos) > 0.0004;
    this.lastPlayerPos.copy(pos);
    const anchor = this.anchorOverride ?? pos;
    this.pets.update(dt, anchor, moving && !this.anchorOverride);
    this.npcAnimationView.update(npcCamera, reduceNpcPoses);
    const animationView = npcCamera ? this.npcAnimationView : null;
    if (this.companion) {
      this.companion.animationView = reduceNpcPoses ? animationView : null;
      this.companion.update(dt, anchor, !this.anchorOverride && !!this.character.swimAbility?.isSwimming);
    }
    this.npcAudioDriving = isDriving;
    this.npcVoice.updateListener(pos);
    this.workers?.update(dt, pos, animationView);
    this.songGroup?.update(dt);
    if (this.panel === 'workerDialogue' && !this.workerInDialogueRange(this.menuWorker, pos)) this.openPanel(null);
    const canHear = this.canHearAmbientNpc && !document.hidden;
    const inEarshot = (worker: WorkerNPC) => worker.cognitiveLod !== 'far' &&
      worker.getPosition().distanceToSquared(pos) < 64;
    if (!canHear) this.crewSpeech.clear();
    this.dialogue.updateVisits(this.workers?.workers ?? [], pos,
      canHear && !this.fishing.busy && !this.character.telemetry.isSwimming && !this.panel,
      !this.crewSpeech.reserved && this.npcVoice.ambientReady,
      (act, worker) => {
        this.promptTimer = 0;
        this.presentWorkerDialogue(act, worker, pos, false);
      });
    this.dialogue.update(dt, this.workers?.workers ?? [], canHear ? (act, worker) => {
      if (inEarshot(worker)) {
        this.crewSpeech.offer(act.conversation, { act, worker }, act.intent === Intent.Invite, this.npcVoice.ambientReady);
      }
    } : undefined);
    this.crewSpeech.update(dt, canHear && this.npcVoice.readyForCrewLine, (id) => this.dialogue.crewPlaybackState(id), ({ act, worker }) => {
      if (!inEarshot(worker) || worker.asleep || this.workers?.byId(worker.id) !== worker) return false;
      this.presentWorkerDialogue(act, worker, pos, false, true);
      return true;
    });
    if (this.panel === 'workerDialogue' && !this.dialogue.playerView) this.openPanel(null);
    this.npcGreetingTimer -= dt;
    if (this.npcGreetingTimer <= 0) {
      this.npcGreetingTimer = 1;
      if (!this.dialogue.approaching && !this.crewSpeech.reserved && this.npcVoice.ambientReady && this.canHearAmbientNpc) {
        const { day, timeOfDay } = worldSettings;
        const worker = this.workers?.nearest(pos, 4, (w) => !w.asleep && this.npcVoice.canGreet(w, day));
        if (worker) {
          this.npcVoice.greet(worker, worker.model.group.position, pos, day, timeOfDay);
        }
      }
    }
    this.updateBuff(dt);
    this.invulnerable -= dt;
    this.douseInWater(pos);
    if (!this.sleep) playerHealth.update(dt);
    this.updateSleep(dt);
    this.pests.update(dt, pos, !isDriving && !this.sleep, !!this.explore?.inCave);
    this.slingshot.update(dt);
    if (this.sleep) return this.cancelSlingDraw();

    const facing = this.character.getFacingDirection();
    if (isDriving || this.panel) {
      this.cancelSlingDraw();
      this.setPrompt(null);
      this.flowerTarget = null;
      if (this.fishing.busy) this.fishing.cancel();
      this.updateFishing(dt, pos, facing, input, false);
      return;
    }

    // Walking off ends the fishing (the landed fish still goes into the backpack)
    if (this.fishing.busy && moving && this.fishing.state.phase !== 'caught') this.fishing.cancel();

    this.promptTimer -= dt;
    if (this.promptTimer <= 0) {
      this.promptTimer = 0.1;
      this.setPrompt(this.computePrompt(pos, facing));
    }

    const m = input.movement;
    // The prompt competes with the doors, fields, trees and vehicles (InteractionFocus); a cast or a
    // fish on the line owns E outright
    if (this.fishing.busy) interactionFocus.offer('play', null, FOCUS_HELD);
    else if (this.prompt && this.promptAt) interactionFocus.offer('play', this.promptAt.at, this.promptAt.bias);
    const focused = interactionFocus.allows('play');
    // Nothing anywhere wants E: the slingshot may draw on it
    const ownedByOthers = interactionFocus.current !== null && !focused;
    // Swimming / diving: whatever is in hand is put away and can't be used
    const swimming = this.character.telemetry.isSwimming;
    if (swimming && this.fishing.busy) this.fishing.cancel();
    const equipped = swimming ? null : this.inventory.getEquippedItemId();
    if (equipped !== 'fishing_rod' && this.fishing.busy && this.fishing.state.phase !== 'caught') this.fishing.cancel();
    const pressed = m.interactJustPressed;

    // Slingshot: hold LMB / the touch tool button (or E, when nothing here wants it) to draw, release to shoot
    if (equipped === 'slingshot') slingshotSounds.ensure();
    if (this.updateSlingshot(pos, input, equipped === 'slingshot', ownedByOthers)) return;

    if (this.updateFishing(dt, pos, facing, input, equipped === 'fishing_rod')) return;
    if (keysG && focused && this.prompt?.secondary) this.runAction('treat');
    if (pressed && this.prompt && focused) this.runAction(this.prompt.action);
  }

  /** The touch fishing button (hold to cast / reel). */
  public setFishHold(down: boolean): void {
    // A press is remembered until the next frame: quick taps shorter than a frame still count
    if (down && !this.fishTouchHold) this.fishTapPending = true;
    this.fishTouchHold = down;
  }

  /**
   * Hold LMB / E / the touch button to charge a cast (the circle on the water shows where it goes),
   * release to cast, hold again to reel in. True while fishing owns the input.
   */
  private updateFishing(dt: number, pos: THREE.Vector3, facing: THREE.Vector3, input: InputManager, hasRod: boolean): boolean {
    const m = input.movement;
    const blocked = !hasRod || this.inventory.isInventoryOpen() || !!this.character.buildAbility?.isBuildModeActive;
    const hold = !blocked && (m.shoot || m.interact || this.fishTouchHold);
    const tap = !blocked && (m.shootJustPressed || m.interactJustPressed || this.fishTapPending);
    this.fishTapPending = false;
    // A new cast needs the button let go first (so the hold that landed a fish doesn't recast)
    if (!hold) this.fishArmed = true;

    // Casts go where the camera looks
    this.aim(this.castDir);
    this.castDir.y = 0;
    if (this.castDir.lengthSq() < 1e-4) this.castDir.copy(facing);
    this.castDir.normalize();

    const f = this.fishing;
    // Charging starts as soon as the held button points at water (turning to the water while holding works too)
    const wantsCast = m.shoot || this.fishTouchHold || (m.interact && this.prompt?.action === 'fish' && interactionFocus.allows('play'));
    if (!f.busy && !blocked && this.fishArmed && wantsCast && f.canAim(pos, this.castDir)) {
      this.fishArmed = false;
      f.beginAim();
    }
    if (f.busy) this.fishArmed = false;
    // Aiming: the angler turns to the cast
    if (f.state.phase === 'aim') this.character.model?.setFacingAngleInstant(Math.atan2(this.castDir.x, this.castDir.z));

    if (!this.character.model?.updateRodTip(dt, f.state, f.tension, this.rodTip)) {
      this.rodTip.copy(pos).addScaledVector(this.character.getFacingDirection(), 0.9);
      this.rodTip.y += 1.9;
    }
    const ev = f.update(dt, { player: pos, rodTip: this.rodTip, aimDir: this.castDir, hold, tap, rain: this.weather.rainIntensity });
    // (the rod's own sounds play in the fishing system); phones also feel the line
    if (ev) haptic(ev.type === 'bite' ? [40, 40, 90] : ev.type === 'escape' ? 160 : ev.type === 'snag' ? [30, 30, 30] : ev.type === 'caught' ? 50 : ev.type === 'unsnag' ? 25 : 0);
    if (ev?.type === 'cast' && this.dialogue.waitingToFish) {
      const seed = gameMinute(worldSettings.day, worldSettings.timeOfDay) * 31 + this.dialogue.waitingToFish.slot;
      this.dialogue.playerCast(pos, (point) => this.fishing.npcCatch(point, worldSettings.timeOfDay, this.weather.rainIntensity, seed));
    }
    if (ev?.type === 'noWater') this.onNotify(t('fishing.noWater'), 'info');
    else if (ev?.type === 'escape') this.onNotify(t('fishing.escaped'), 'warning');
    else if (ev?.type === 'snag') this.onNotify(t(ev.lostFish ? 'fishing.snagLost' : 'fishing.snagged'), 'warning');
    else if (ev?.type === 'caught') {
      this.inventory.addItem(ev.fishId, 1);
      const item = this.inventory.getItem(ev.fishId);
      audioEngine.playHarvest();
      this.onNotify(t('play.caught', { name: dataName('item', ev.fishId, item?.name ?? ev.fishId) }), 'success');
      this.revision++;
    }
    return f.busy;
  }

  /**
   * Whether something here should take E from the shovel: stations, the NPC, finds, or a pet the
   * player is facing up close. Pets sit around the player all the time, so a pet merely nearby
   * must not stop digging.
   */
  public hasActivityForShovel(pos: THREE.Vector3): boolean {
    if (this.fishing.busy || this.panel) return false;
    const facing = this.character.getFacingDirection();
    const p = this.computePrompt(pos, facing, true);
    if (!p) return false;
    if (p.action !== 'pet') return true;
    const pet = this.pets.nearest(pos, 1.7);
    if (!pet) return false;
    const dx = pet.group.position.x - pos.x;
    const dz = pet.group.position.z - pos.z;
    const len = Math.hypot(dx, dz) || 1;
    return (dx * facing.x + dz * facing.z) / len > 0.35;
  }

  private computePrompt(pos: THREE.Vector3, facing: THREE.Vector3, ignoreTools = false): GameplayPrompt | null {
    // The shovel's probe (ignoreTools) asks without changing what the HUD shows
    if (!ignoreTools) this.flowerTarget = null;
    if (!ignoreTools) this.promptAt = null;
    if (this.fishing.busy) return null;

    // Every activity in reach is a candidate; the nearest wins (favouring the one the player faces),
    // as InteractionFocus then does between this and the doors, fields, trees and vehicles
    let best: GameplayPrompt | null = null;
    let bestAt: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    let bestWorker: WorkerNPC | null = null;
    let bestClump: PropInstance | null = null;
    const fl = Math.hypot(facing.x, facing.z) || 1;
    const consider = (p: GameplayPrompt, at: THREE.Vector3 | null, bias = 0): boolean => {
      let score = -bias;
      if (at) {
        const dx = at.x - pos.x;
        const dz = at.z - pos.z;
        const d = Math.hypot(dx, dz);
        const dot = d > 1e-3 ? (dx * facing.x + dz * facing.z) / (d * fl) : 1;
        score += d + (1 - dot) * 0.6;
      }
      if (score >= bestScore) return false;
      bestScore = score;
      best = p;
      bestAt = at;
      return true;
    };

    // Chests, cave doorways and beach finds
    const ex = this.explore?.prompt;
    if (ex) consider({ text: ex.text, key: 'E', action: 'explore' }, ex.pos ?? null);

    const curtainedWindow = this.character.buildAbility?.buildingManager?.getNearbyCurtain(pos, facing);
    if (curtainedWindow?.curtain) {
      const { style, open } = curtainedWindow.curtain;
      const key = style === 'blinds'
        ? (open ? 'curtain.playCloseBlinds' : 'curtain.playOpenBlinds')
        : (open ? 'curtain.playClose' : 'curtain.playOpen');
      consider({ text: t(key), key: 'E', action: 'curtain' }, curtainedWindow.position);
    }

    // A bed: sleep through the night (once a night, evenings and early mornings only)
    this.bedInReach = this.findBedNear(pos, BED_REACH);
    if (this.bedInReach) {
      const text = !this.canSleepNow()
        ? t('sleep.tooEarly')
        : this.lastSleepNight === this.nightIndex()
          ? t('sleep.already')
          : t('sleep.go', { time: clockLabel(worldSettings.timeOfDay + SLEEP_HOURS) });
      consider({ text, key: 'E', action: 'sleep' }, this.bedInReach.position);
    }

    // The rod in hand aimed at water: a deliberate tool use
    if (!this.character.telemetry.isSwimming && this.inventory.getEquippedItemId() === 'fishing_rod' && this.fishing.canAim(pos, facing)) {
      consider({ text: t('play.cast'), key: 'E', action: 'fish' }, null, FOCUS_TOOL);
    }
    const chest = this.storage ? this.props.findNearest(STORAGE_CHEST, pos, 2.2) : null;
    if (chest) consider({ text: t('storage.open'), key: 'E', action: 'storage' }, chest.position);
    const fire = this.props.findNearest('campfire', pos, 2.6);
    if (fire) consider({ text: t('play.cook'), key: 'E', action: 'cook' }, fire.position);
    const mailbox = this.props.findNearest('mailbox', pos, 2.4);
    if (mailbox) consider({ text: t('play.shop'), key: 'E', action: 'shop' }, mailbox.position);
    const mill = this.props.findNearest('millstone', pos, 2.4);
    if (mill) {
      const crates = this.inventory.getItemCount('crate_wheat');
      consider({ text: crates > 0 ? t('play.mill', { n: FLOUR_PER_CRATE, have: crates }) : t('play.millNeed'), key: 'E', action: 'mill' }, mill.position);
    }

    const berth = this.harbor?.accessPoint(pos);
    if (berth) consider({ text: t(this.harbor!.moored ? 'ship.open' : 'ship.wait'), key: 'E', action: 'ship' }, berth);

    const npc = this.companion;
    if (npc) {
      const at = npc.getPosition(new THREE.Vector3());
      if (at.distanceTo(pos) < 2.6) consider({ text: t(npc.following ? 'npc.stay' : 'npc.follow', { name: npc.name }), key: 'E', action: 'npc' }, at);
    }
    const visitor = this.dialogue.visitor;
    const worker = this.workerInDialogueRange(visitor, pos) ? visitor : this.workers?.nearest(pos, 2.4);
    if (worker && consider({ text: t(worker === visitor ? 'worker.answer' : 'worker.talk', { name: worker.name }),
      key: 'E', action: 'worker' }, worker.getPosition(), worker === visitor ? 1.5 : 0)) bestWorker = worker;

    const clump = this.flowers?.findPickTarget(pos, facing);
    if (clump && consider({ text: t('flower.pick', { name: this.flowerName(clump) }), key: 'E', action: 'flowers' }, clump.position)) bestClump = clump;

    // Pets follow the player everywhere: they lose to anything else about as near
    const pet = this.pets.nearest(pos, 2.2);
    if (pet) {
      const hasTreat = this.inventory.hasItem('pet_treat');
      consider(
        {
          text: t('play.pet', { name: pet.name }),
          key: 'E',
          action: 'pet',
          secondary: hasTreat ? { text: t('play.treat'), key: 'G', action: 'treat' } : undefined,
        },
        pet.group.position,
        -PET_PENALTY
      );
    }

    if (!ignoreTools) {
      if (best && (best as GameplayPrompt).action === 'worker') this.promptWorker = bestWorker;
      if (best && (best as GameplayPrompt).action === 'flowers') this.flowerTarget = bestClump;
      this.promptAt = best ? { at: bestAt, bias: (best as GameplayPrompt).action === 'fish' ? FOCUS_TOOL : (best as GameplayPrompt).action === 'pet' ? -PET_PENALTY : 0 } : null;
    }
    return best;
  }

  private doorPromptCache: GameplayPrompt | null = null;

  /**
   * The prompt for the door in reach (shown while the door holds the interact focus). The same object
   * while its text stays, so the HUD re-renders only when the door opens or closes.
   */
  public doorPrompt(): GameplayPrompt | null {
    const door = this.character.buildAbility?.buildingManager?.getNearbyDoor(this.character.getPosition());
    if (!door) return null;
    const text = t(door.piece.isOpen ? 'door.close' : 'door.open');
    if (this.doorPromptCache?.text !== text) this.doorPromptCache = { text, key: 'E', action: 'door' };
    return this.doorPromptCache;
  }

  private setPrompt(p: GameplayPrompt | null): void {
    const a = this.prompt;
    if (a?.text === p?.text && a?.secondary?.text === p?.secondary?.text) return;
    // No revision bump: the prompt reaches the HUD on its own channel (promptStore), so it flipping
    // on every field edge doesn't push the whole HUD state into App
    this.prompt = p;
  }

  /** Also used by the on-screen buttons. */
  public runAction(action: GameplayPrompt['action'] | 'treat'): void {
    const pos = this.character.getPosition();
    if (action === 'fish') {
      // Fishing is driven by holding (LMB / E / the touch button, see updateFishing)
    } else if (action === 'explore') {
      this.explore?.interact();
      this.promptTimer = 0;
    } else if (action === 'npc' && this.companion) {
      const following = this.companion.toggleFollow();
      this.npcVoice.say(this.companion, following ? 'follow' : 'wait', this.companion.model.group.position, pos, true);
      this.onNotify(t(following ? 'npc.following' : 'npc.waiting', { name: this.companion.name }), 'info');
      this.promptTimer = 0;
    } else if (action === 'worker') {
      const w = this.promptWorker ?? this.workers?.nearest(pos, 2.4);
      if (w && this.workers) {
        if (w === this.dialogue.visitor && this.workerInDialogueRange(w, pos)) {
          this.openPanel('workerDialogue');
          if (this.panel === 'workerDialogue') {
            this.menuWorker = w;
            this.dialogue.start(w);
            w.recordConversation();
            w.talking = true;
          }
          this.promptTimer = 0;
          return;
        }
        // A radial menu of jobs (WorkerRadialMenu) instead of cycling through them
        this.openPanel('workerMenu');
        if (this.panel === 'workerMenu') {
          if (this.menuWorker && this.menuWorker !== w) this.menuWorker.talking = false;
          this.menuWorker = w;
          w.talking = true; // stops working while the menu is open
          w.recordConversation();
          if (!this.npcVoice.greet(w, w.model.group.position, pos, worldSettings.day, worldSettings.timeOfDay, true)) {
            audioEngine.at(w.getPosition()).playBuildSelect();
          }
        }
      }
      this.promptTimer = 0;
    } else if (action === 'pet') {
      this.pets.petNearest(pos);
    } else if (action === 'treat') {
      const pet: Pet | null = this.pets.nearest(pos, 2.2);
      if (pet && this.inventory.removeItem('pet_treat', 1)) {
        this.pets.feed(pet);
        this.onNotify(t('play.petHappy', { name: pet.name, n: Math.round(pet.affection) }), 'success');
      }
    } else if (action === 'cook' || action === 'shop' || action === 'storage') {
      this.openPanel(action);
    } else if (action === 'ship' && this.harbor) {
      if (this.harbor.moored) this.openPanel('ship');
      else this.onNotify(t('ship.away', { n: Math.max(1, Math.ceil(this.harbor.secondsToReturn / 60)) }), 'info');
    } else if (action === 'mill') {
      this.grindFlour(pos);
    } else if (action === 'sleep') {
      this.trySleep();
    } else if (action === 'flowers') {
      this.pickFlowers(pos);
    } else if (action === 'curtain') {
      const manager = this.character.buildAbility?.buildingManager;
      const curtainedWindow = manager?.getNearbyCurtain(pos, this.character.getFacingDirection());
      if (curtainedWindow && manager?.toggleWindowCurtain(curtainedWindow.id)) this.promptTimer = 0;
    } else if (action === 'door') {
      // The touch button (the E key reaches the door through BuildAbility)
      const bm = this.character.buildAbility?.buildingManager;
      const door = bm?.getNearbyDoor(pos);
      if (bm && door) bm.toggleDoor(door.piece.id, pos);
    }
    this.revision++;
  }

  private flowerName(clump: PropInstance): string {
    const id = this.flowers!.itemOf(clump);
    return dataName('item', id, this.inventory.getItem(id)?.name ?? id);
  }

  /** Pulls up the flower in reach (bare hands) and puts it in the backpack. */
  private pickFlowers(pos: THREE.Vector3): void {
    const clump = this.flowers?.findPickTarget(pos, this.character.getFacingDirection());
    if (!clump || this.character.model?.isActionLocked()) return;
    const dx = clump.position.x - pos.x, dz = clump.position.z - pos.z;
    if (dx * dx + dz * dz > 1e-3) this.character.model?.setFacingAngleInstant(Math.atan2(dx, dz));
    const item = this.flowers!.pick(clump.id);
    if (!item) return;
    this.inventory.addItem(item, 1);
    this.character.model?.triggerPickup();
    this.promptTimer = 0;
  }

  /**
   * The slingshot's draw: a press starts pulling the band, letting go of that same button shoots
   * with however far it got. True while the slingshot owns the input this frame.
   */
  private updateSlingshot(pos: THREE.Vector3, input: InputManager, inHand: boolean, ownedByOthers: boolean): boolean {
    const m = input.movement;
    const s = this.slingshot;
    const usable = inHand && !this.inventory.isInventoryOpen() && !this.character.buildAbility?.isBuildModeActive;
    if (!usable) {
      this.cancelSlingDraw();
      return false;
    }
    if (!s.isDrawing) {
      const byMouse = m.shootJustPressed;
      const byKey = !byMouse && m.interactJustPressed && interactionFocus.current === null && !ownedByOthers;
      if ((byMouse || byKey) && s.beginDraw()) this.slingDrawKey = byMouse ? 'shoot' : 'interact';
    }
    if (s.isDrawing) {
      const held = this.slingDrawKey === 'interact' ? m.interact : m.shoot;
      if (!held) this.shootSlingshot(pos);
    }
    if (this.character.model) this.character.model.slingDraw = s.isDrawing ? s.power : 0;
    return s.isDrawing;
  }

  private cancelSlingDraw(): void {
    if (this.slingshot.isDrawing) this.slingshot.cancelDraw();
    this.slingDrawKey = null;
    if (this.character.model) this.character.model.slingDraw = 0;
  }

  private shootSlingshot(pos: THREE.Vector3): void {
    this.slingDrawKey = null;
    // From the hand, chest high, a little in front of the body
    const aim = this.aim(this.aimTmp).normalize();
    this.muzzle.copy(pos).addScaledVector(this.character.getFacingDirection(), 0.35);
    this.muzzle.y += 0.45;
    const power = this.slingshot.power;
    // RMB aiming: to the crosshair (a pest right beside it pulls the shot on); otherwise at the
    // locked enemy, or bent a little towards a pest right on the line of sight
    const locked = this.lockOn.target;
    const yaw = this.character.telemetry.isAiming
      ? this.slingshot.releaseAimed(this.muzzle, this.eye(this.eyeTmp), aim)
      : this.slingshot.release(this.muzzle, aim, locked);
    if (yaw === null) return;
    this.character.model?.setFacingAngleInstant(yaw);
    this.character.model?.triggerWeaponRecoil(0.8 + 0.9 * power);
  }

  /** Millstone: one crate of wheat -> FLOUR_PER_CRATE flour, with a puff of flour dust. */
  private grindFlour(pos: THREE.Vector3): void {
    const mill = this.props.findNearest('millstone', pos, 2.4);
    if (!mill) return;
    if (!this.inventory.removeItem('crate_wheat', 1)) {
      this.onNotify(t('play.millNeed'), 'info');
      return;
    }
    this.inventory.addItem('flour', FLOUR_PER_CRATE);
    audioEngine.at(mill.position).playBuildPlace(false);
    this.particles?.emitBuildPuff(this.tmp.copy(mill.position).setY(mill.position.y + 0.7), false, 22);
    this.character.model?.triggerJumpSquash();
    this.onNotify(t('play.milled', { n: FLOUR_PER_CRATE, name: dataName('item', 'flour', 'Борошно') }), 'success');
    this.promptTimer = 0;
  }

  public recipeName(recipeId: string): string {
    const recipe = RECIPES.find((r) => r.id === recipeId);
    return dataName('recipe', recipeId, recipe?.name ?? recipeId);
  }

  // ---------------------------------------------------------------- farmhands

  /** Hires a farmhand for WORKER_HIRE_COST coins; it turns up next to the player. */
  public hireWorker(): boolean {
    const crew = this.workers;
    if (!crew) return false;
    if (crew.workers.length >= MAX_WORKERS) {
      this.onNotify(t('worker.full', { n: MAX_WORKERS }), 'warning');
      return false;
    }
    if (this.inventory.getItemCount('coins') < WORKER_HIRE_COST) {
      this.onNotify(t('worker.noCoins', { n: WORKER_HIRE_COST }), 'warning');
      return false;
    }
    const pos = this.character.getPosition();
    const facing = this.character.getFacingDirection();
    const w = crew.spawn(this.tmp.set(pos.x + facing.x * 2, 0, pos.z + facing.z * 2));
    if (!w) return false;
    this.inventory.removeItem('coins', WORKER_HIRE_COST);
    audioEngine.playBuildSelect();
    this.onNotify(t('worker.hired', { name: w.name }), 'success');
    this.revision++;
    return true;
  }

  /** Lets a farmhand go (no refund). */
  public dismissWorker(id: number): void {
    const w = this.workers?.byId(id);
    if (!w || !this.workers) return;
    if (this.promptWorker === w) this.promptWorker = null;
    if (w.singing) this.npcVoice.stopSong();
    this.workers.remove(w);
    this.onNotify(t('worker.dismissed', { name: w.name }), 'info');
    this.revision++;
  }

  // ---------------------------------------------------------------- storage chest

  /** Backpack -> chest (up to `n`); returns how many went in. */
  public storeItem(itemId: string, n: number): number {
    const st = this.storage;
    if (!st) return 0;
    const have = this.inventory.getItemCount(itemId);
    const moved = st.put(itemId, Math.min(n, have));
    if (moved > 0) this.inventory.removeItem(itemId, moved);
    return moved;
  }

  /** Chest -> backpack (up to `n`, as much as the stack in the backpack holds). */
  public takeItem(itemId: string, n: number): number {
    const st = this.storage;
    const item = this.inventory.getItem(itemId);
    if (!st || !item) return 0;
    const room = item.maxStack - item.count;
    const moved = Math.min(n, st.count(itemId), room);
    if (moved <= 0) return 0;
    st.take(itemId, moved);
    this.inventory.addItem(itemId, moved);
    return moved;
  }

  /** Everything the workers use from the backpack into the chest: cooked dishes and crop seeds. */
  public storeForWorkers(): number {
    let n = 0;
    for (const id of [...DISH_ORDER, ...CROP_TYPES.map((c) => CROP_DEFINITIONS[c].seedItemId)]) {
      const have = this.inventory.getItemCount(id);
      if (have > 0) n += this.storeItem(id, have);
    }
    if (n > 0) {
      const pos = this.playerPosition;
      const worker = this.workers?.nearest(pos, 4, (w) => !w.asleep);
      if (worker) this.npcVoice.say(worker, 'thanks', worker.model.group.position, pos, true);
    }
    return n;
  }

  /** Everything the workers brought (crops, wood, stone...) into the backpack. */
  public takeYield(): number {
    let n = 0;
    for (const { itemId, amount } of this.storage?.list() ?? []) {
      const cat = this.inventory.getItem(itemId)?.category;
      if (cat === 'crops' || cat === 'materials') n += this.takeItem(itemId, amount);
    }
    return n;
  }

  // ---------------------------------------------------------------- cargo ship

  /** What the ship pays for one item (better than the mailbox shop). */
  public shipPrice(itemId: string): number {
    return Math.round((this.inventory.getItem(itemId)?.sellPrice ?? 0) * SHIP_PRICE_BONUS);
  }

  /** From the farm's storage or the backpack onto the ship; returns how many went aboard. */
  public loadShip(from: 'storage' | 'backpack', itemId: string, n: number): number {
    const { harbor } = this;
    const source = from === 'storage' ? this.storage : this.inventory;
    if (!harbor || !source || this.shipPrice(itemId) <= 0) return 0;
    const have = from === 'storage' ? this.storage!.count(itemId) : this.inventory.getItemCount(itemId);
    const moved = harbor.load(itemId, Math.min(n, have));
    if (moved <= 0) return 0;
    if (from === 'storage') this.storage!.take(itemId, moved);
    else this.inventory.removeItem(itemId, moved);
    return moved;
  }

  /** Back ashore: to the storage, and what does not fit there to the backpack. */
  public unloadShip(itemId: string, n: number): number {
    const item = this.inventory.getItem(itemId);
    const { harbor, storage } = this;
    if (!harbor || !item) return 0;
    const off = harbor.unload(itemId, n);
    let left = off - (storage?.put(itemId, off) ?? 0);
    const pocket = Math.min(left, item.maxStack - item.count);
    if (pocket > 0) this.inventory.addItem(itemId, pocket);
    left -= Math.max(0, pocket);
    if (left > 0) harbor.load(itemId, left); // no room anywhere: it stays aboard
    return off - left;
  }

  /** Fills the hold with stored crops, dearest first (seeds, food and building materials stay). */
  public loadShipCrops(): number {
    const crops = (this.storage?.list() ?? [])
      .filter(({ itemId }) => this.inventory.getItem(itemId)?.category === 'crops')
      .sort((a, b) => this.shipPrice(b.itemId) - this.shipPrice(a.itemId));
    let n = 0;
    for (const { itemId, amount } of crops) n += this.loadShip('storage', itemId, amount);
    return n;
  }

  public get shipEarnings(): number {
    return (this.harbor?.list() ?? []).reduce((sum, { itemId, amount }) => sum + this.shipPrice(itemId) * amount, 0);
  }

  public get shipCapacity(): number {
    return SHIP_CAPACITY;
  }

  public sendShip(): void {
    const coins = this.shipEarnings;
    if (!this.harbor?.depart(coins, this.playerPosition)) return;
    this.openPanel(null);
    this.promptTimer = 0;
    this.onNotify(t('ship.sent', { n: coins }), 'success');
  }

  public openPanel(panel: GameplayPanel): void {
    // One screen at a time (UiScreens): a panel replaces the backpack, the map or the build mode
    if (panel && !this.panel && !uiScreens.request('panel')) return;
    if (this.panel === 'workerDialogue' && panel !== 'workerDialogue') {
      this.dialogue.close();
      this.npcVoice.stopDialogue();
    }
    this.panel = panel;
    if (panel !== 'workerMenu' && panel !== 'workerDialogue' && this.menuWorker) {
      this.menuWorker.talking = false; // back to work
      this.menuWorker = null;
    }
    this.revision++;
  }

  public startWorkerDialogue(): void {
    const worker = this.menuWorker;
    const pos = this.playerPosition;
    if (this.panel !== 'workerMenu' || !this.workerInDialogueRange(worker, pos)) return;
    const view = this.dialogue.start(worker);
    worker.talking = true;
    this.openPanel('workerDialogue');
    this.presentWorkerDialogue(view.act, worker, pos, true);
  }

  public answerWorkerDialogue(replyTo: number, intent: Intent): void {
    const worker = this.menuWorker;
    const pos = this.playerPosition;
    if (this.panel !== 'workerDialogue') return;
    if (!this.workerInDialogueRange(worker, pos)) {
      this.openPanel(null);
      return;
    }
    worker.talking = false;
    const view = this.dialogue.choose(worker, replyTo, intent);
    worker.talking = !worker.restingOnGround;
    if (view) this.presentWorkerDialogue(view.act, worker, pos, true, false, intent);
    else if (!this.dialogue.playerView) this.openPanel(null);
  }

  public dialogueActorName = (id: number, lang = getLang()): string | undefined => {
    const worker = this.workers?.workers.find((candidate) => candidate.slot + 1 === id);
    return worker ? t(`worker.name${worker.slot}` as TKey, undefined, lang) : undefined;
  };

  private workerInDialogueRange(worker: WorkerNPC | null, player: THREE.Vector3): worker is WorkerNPC {
    return !!worker && !worker.asleep && worker.activity !== 'toBed' && this.workers?.byId(worker.id) === worker &&
      worker.getPosition().distanceToSquared(player) <= 9 &&
      worker.canWitness({ x: player.x, y: player.y - 0.75, z: player.z });
  }

  private presentWorkerDialogue(act: DialogueAct, worker: WorkerNPC, player: THREE.Vector3, direct: boolean, continuation = false, choice?: Intent): void {
    const uiLang = getLang();
    const configured = getNpcSpeechLanguage();
    const voiceLang = configured === 'ru' ? uiLang : configured;
    const line = dialogueText(act, voiceLang, (id) => this.dialogueActorName(id, voiceLang), worldSettings.day);
    const spoken = voiceLang === 'uk' ? ukSpeechText(line) : line;
    const delivery = this.dialogueProsody.prepare(act, line, choice ? dialogueChoiceText(choice, voiceLang) : undefined);
    // The face says what the voice does
    const mood = delivery.intent === 'angry' ? 'focused' : delivery.intent === 'sad' || delivery.intent === 'confused' ||
      act.style === 'plain' || act.intent === Intent.DeclineRest ? 'calm' : 'happy';
    void this.npcVoice.speakDialogue(worker, spoken, voiceLang, worker.model.group.position, player, mood, delivery, direct,
      voiceLang === uiLang ? line : dialogueText(act, uiLang, this.dialogueActorName, worldSettings.day), continuation);
  }

  public clearWorkerDialogue(): void {
    if (this.panel === 'workerDialogue' || this.panel === 'workerMenu') this.openPanel(null);
    this.dialogue.clear();
    this.crewSpeech.clear();
    this.npcVoice.stopDialogue();
  }

  /** A job picked in the radial menu: the worker takes it and the menu closes. */
  public setWorkerRole(w: WorkerNPC, role: WorkerRole): void {
    if (!this.workers) return;
    if (w.singing) this.npcVoice.stopSong();
    const changed = w.role !== role;
    w.setRole(role);
    if (changed) this.npcVoice.say(w, Math.random() < 0.5 ? 'accept' : 'okay', w.model.group.position, this.playerPosition, true);
    else audioEngine.at(w.getPosition()).playBuildSelect();
    this.onNotify(t('worker.roleSet', { name: w.name, role: this.workers.roleLabel(role), energy: Math.round(w.energy) }), 'info');
    if (this.panel === 'workerMenu') this.openPanel(null);
  }

  public setWorkerSong(song: NpcSongId | null): void {
    const worker = this.menuWorker;
    if (!worker || this.workers?.byId(worker.id) !== worker || worker.asleep) return;
    this.openPanel(null);
    if (worker.singing || song) this.npcVoice.stopSong();
    if (!song) return;
    const group = this.songGroup = new SongGroup(worker, song);
    const lineup = group.gather(this.workers.workers, this.playerPosition);
    void this.npcVoice.sing(worker, worker.model.group.position, song, () => {
      group.stop();
      this.songGroup = undefined;
    }, lineup, group.backing).then((started) => {
      if (!started) this.onNotify(t('workers.songUnavailable'), 'info');
    });
  }

  /** Player position (the radial menu closes when the player walks away from the worker). */
  public get playerPosition(): THREE.Vector3 {
    return this.character.getPosition();
  }

  private get canHearAmbientNpc(): boolean {
    return !this.npcAudioDriving && !this.sleep && !this.anchorOverride && !this.explore?.inCave && !this.explore?.fading &&
      uiScreens.current === null && !audioEngine.isUnderwater;
  }

  public onWorkerJobDone(worker: WorkerNPC, listener: THREE.Vector3): void {
    if (this.dialogue.approaching || this.crewSpeech.reserved || !this.canHearAmbientNpc || !this.npcVoice.ambientReady || Math.random() >= 0.24) return;
    const roll = Math.random();
    this.npcVoice.say(worker, roll < 1 / 3 ? 'done' : roll < 2 / 3 ? 'ready' : 'finished', worker.model.group.position, listener);
  }

  // ---------------------------------------------------------------- cooking

  /** Recipes found on the island (locked ones start unknown). */
  public readonly knownRecipes = new Set<string>();

  public isRecipeKnown(recipe: Recipe): boolean {
    return !recipe.locked || this.knownRecipes.has(recipe.id);
  }

  public finishCooking(recipe: Recipe, ingredients: readonly string[]): boolean {
    if (this.panel !== 'cook' || !RECIPES.includes(recipe) || !this.isRecipeKnown(recipe)) return false;
    if (!matchesRecipe(recipe, ingredients) || !this.inventory.cookDish(recipe.dishId, ingredients)) return false;
    audioEngine.playHarvest();
    this.revision++;
    return true;
  }

  // ---------------------------------------------------------------- food buff

  public eat(dishId: string): void {
    const buff = DISH_BUFF[dishId];
    if (!buff || !this.inventory.removeItem(dishId, 1)) return;
    if (!this.baseSpeeds) this.baseSpeeds = { walk: this.character.walkSpeed, sprint: this.character.sprintSpeed };
    this.buff = { dishId, remaining: buff.seconds, speed: buff.speed };
    this.character.walkSpeed = this.baseSpeeds.walk * buff.speed;
    this.character.sprintSpeed = this.baseSpeeds.sprint * buff.speed;
    this.onNotify(t('play.ate', { pct: Math.round((buff.speed - 1) * 100), s: buff.seconds }), 'success');
    this.revision++;
  }

  private updateBuff(dt: number): void {
    if (!this.buff) return;
    this.buff.remaining -= dt;
    if (this.buff.remaining <= 0 && this.baseSpeeds) {
      this.character.walkSpeed = this.baseSpeeds.walk;
      this.character.sprintSpeed = this.baseSpeeds.sprint;
      this.buff = null;
      this.revision++;
    }
  }

  // ---------------------------------------------------------------- shop

  public sell(itemId: string, amount: number): void {
    const item = this.inventory.getItem(itemId);
    if (!item?.sellPrice) return;
    const n = Math.min(amount, item.count);
    if (n <= 0 || !this.inventory.removeItem(itemId, n)) return;
    this.inventory.addItem('coins', n * item.sellPrice);
    audioEngine.playHarvest();
    this.revision++;
  }

  public buy(itemId: string, amount: number): void {
    const item = this.inventory.getItem(itemId);
    if (!item?.buyPrice) return;
    const cost = item.buyPrice * amount;
    if (!this.inventory.removeItem('coins', cost)) {
      this.onNotify(t('play.noCoins'), 'warning');
      return;
    }
    this.inventory.addItem(itemId, amount);
    audioEngine.playBuildSelect();
    this.revision++;
  }

  // ---------------------------------------------------------------- HUD

  public getHudState(): GameplayHudState {
    const f = this.fishing.state;
    return {
      // No prompt here: it reaches the HUD through promptStore (it changes on every field edge)
      fishing: f.phase === 'idle' ? null : { ...f },
      panel: this.panel,
      buff: this.buff
        ? { label: dataName('item', this.buff.dishId, this.inventory.getItem(this.buff.dishId)?.name ?? ''), secondsLeft: Math.ceil(this.buff.remaining) }
        : null,
      weather: this.weather.weather,
      season: currentSeason(),
      seasonDay: worldSettings.day + 1,
      isNight: this.weather.isNight(),
      coins: this.inventory.getItemCount('coins'),
      pets: this.pets.pets.map((p) => ({ name: p.name, kind: p.kind, affection: Math.round(p.affection) })),
      fading: !!this.explore?.fading || this.sleepDark,
      inCave: !!this.explore?.inCave,
      sleeping: this.sleepDark,
      respawnAt: this.respawnTarget(this.tmp).atBed ? 'bed' : 'spawn',
    };
  }

  /** The night overlay is up (asleep, before the morning fades in). */
  private get sleepDark(): boolean {
    return !!this.sleep && this.sleep.t < SLEEP_FADE_IN;
  }

  public get hudKey(): string {
    // Cheap change detector for throttled HUD pushes
    return `${this.revision}|${this.fishing.revision}|${this.explore?.fading}|${this.explore?.inCave}|${this.weather.weather}|${getLang()}|${this.sleepDark}`;
  }

  public dispose(): void {
    this.dialogue.clear();
    this.npcVoice.clear();
    this.slingshot.dispose();
    this.lockOn.dispose();
    this.healthBars.dispose();
    this.tmp.set(0, 0, 0);
  }
}

/** A short vibration on phones that support it (no-op elsewhere). */
function haptic(pattern: number | number[]): void {
  if (pattern === 0 || typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* blocked (no user gesture yet): skip */
  }
}

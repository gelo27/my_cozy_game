import { mountTackle, waitingPose } from '../gameplay/fishing/FishingPose';
import * as THREE from 'three';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { GridNavigator } from '../navigation/GridNavigator';
import { audioEngine } from '../audio/AudioEngine';
import type { NpcSongId } from '../audio/voices/npcSongs';
import { DoorControl, NPCAgent } from './NPCAgent';
import { FarmTask, Items, TaskBoard, TaskKind, WorkerRole } from './TaskBoard';
import { CognitiveCore, DECISION_INTERVAL, type CognitiveLod, type NpcAction } from './cognition/CognitiveCore';
import { EventKind, WORK_EVENTS, type Point, type SemanticEvent } from './cognition/CognitiveMemory';
import { withinPerception } from './cognition/SemanticEventBus';
import { rosterGender } from '../audio/voices/CharacterVoice';
import { LEISURE_RANGE, type LeisureKind, type LeisurePlaces } from './LeisurePlaces';

/** A sleeping place: where the body lies and the walkable spot beside it to walk up to. */
export interface BedSpot {
  /** Bed piece id + slot (a double bed has two). */
  key: string;
  /** Middle of the lying body (the model's origin, world). */
  lie: THREE.Vector3;
  /** Yaw so the head points at the headboard. */
  yaw: number;
  /** Walkable ground next to the bed (feet level). */
  stand: { x: number; y: number; z: number };
  alternatives?: readonly { x: number; y: number; z: number }[];
}

export type WorkerActivity = 'work' | 'rest' | 'leisure' | 'toBed' | 'sleep';

/** A trip to a chest: seeds for a sowing job, unloading the yield, or a meal. */
export type WorkerErrand = 'fetch' | 'deliver' | 'eat';

/** The farm's usual day (in-game hours); everybody shifts it to their own rhythm (CognitiveCore.dayShift). */
export const WORKER_SCHEDULE = {
  /** Wakes from here, if rested enough. */
  wake: 6,
  /** Goes to bed from here. */
  sleep: 21,
};

/** Energy change per in-game hour (energy is 0..100). */
const ENERGY_RATE: Record<WorkerActivity, number> = {
  work: -6,
  rest: -1,
  leisure: -2.5,
  toBed: -2,
  sleep: 13,
};
const GROUND_REST_RATE = 12;
/** Satiety change per in-game hour (0..100): a full worker gets hungry after a working day. */
const HUNGER_RATE: Record<WorkerActivity, number> = {
  work: -6,
  rest: -3,
  leisure: -3,
  toBed: -2,
  sleep: -1.5,
};
/** How filling each dish is (satiety points). */
export const DISH_FOOD: Record<string, number> = {
  dish_bread: 35,
  dish_grilled_fish: 45,
  dish_salad: 45,
  dish_soup: 60,
  dish_mushroom_stew: 65,
  dish_fish_stew: 70,
  dish_seafood_platter: 80,
};
/** Cheapest first: a worker eats what it finds in this order. */
export const DISH_ORDER = Object.keys(DISH_FOOD);
const EMERGENCY_SNACK = 'apple';
const APPLE_FOOD = 24;
/** Considers a meal below this (and has a second dish while still below it)... */
export const HUNGRY = 40;
/** ...and works at half speed below this. */
export const STARVING = 15;

/** Sleeping on the ground restores this share of a bed's rate. */
const GROUND_SLEEP = 0.6;
/** Below this it drops everything and goes for a nap... */
const EXHAUSTED = 12;
/** ...which lasts until this much is back. */
const NAP_UNTIL = 60;
/** Mornings: wakes only with at least this much (otherwise sleeps in). */
const WAKE_MIN = 50;
/** Stops working below this and rests instead. */
const TIRED = 25;

const THINK_INTERVAL = 0.5;
/** The idle clip plays this long after lying down, then the pose holds (s). */
const SLEEP_POSE_BLEND = 0.5;
const WORK_RADIUS = 7;
const LEISURE_RADIUS = 4.5;
/** Walking speeds (m/s): an unhurried farm pace, a stroll in free time. */
const WORK_SPEED = 2.8;
const LEISURE_SPEED = 2.0;
/** Retry the bed approach after this long, even if the route keeps making partial progress. */
const ROUTE_GIVE_UP = 40;
const BED_DOOR_SEARCH = 14;
const FIELD_DOOR_SEARCH = 30;
// Ground sleepers extend past their feet. Leave enough room for someone to pass the frame.
const SLEEP_DOOR_CLEARANCE = 1.5;
/** Feet this close in height to a trip's standing spot are on its floor (an upper storey is ~2 m up). */
const SAME_FLOOR = 1.0;
/** Drops a work / leisure spot it could not reach in this long (s). */
const SPOT_GIVE_UP = 15;
/** Walking to a farm job or a chest may take longer than to a spot in the yard (s). */
const TASK_GIVE_UP = 60;
/** How long each field job takes on the spot (s, at full speed). */
const TASK_TIME: Record<'water' | 'harvest' | 'plant', number> = { water: 6, harvest: 5, plant: 7 };
/** Between axe / pickaxe blows (s, at full speed). */
const SWING_INTERVAL = 2.2;
/** The blow lands this long after the swing starts (matches the CHOP / MINE clips). */
const IMPACT_DELAY = 0.3;
/**
 * Apples: the first pick-up once they landed (s); stops looking for more after this long (s) when
 * none is left in reach; picks up what lies this close around it (m).
 */
const APPLE_FIRST_SWEEP = 1.6;
const APPLE_SETTLE = 3.5;
const APPLE_GATHER_MAX = 40;
const APPLE_REACH = 2;
/** A felled tree's wood comes when its top is gone; waits for it at most this long (s). */
const YIELD_WAIT = 15;
/** Unloading / taking seeds at a chest (s); one meal (s). */
const CHEST_TIME = 1.6;
const MEAL_TIME = 4;
/** Close enough to a chest to use it (m, to its centre). */
const CHEST_REACH = 1.8;
/** In a crowd things are passed over heads: after waiting this long (s), this much farther from the chest (m) will do. */
const CROWD_PATIENCE = 3;
const CROWD_REACH = 3;
/** Nobody sits down to rest this close to a chest: the others could not get at it (m). */
const CHEST_CLEARANCE = 4.5;
/** Gives up after standing this long without a route (s). */
const NO_ROUTE_GIVE_UP = 3;
/** How much a favourite job, practice and good company are worth when choosing work (m of walking). */
const TASTE_PULL = 14;
const SKILL_PULL = 8;
const COMPANY_PULL = 7;
/** Working within this distance of someone counts as working together (m). */
const COMPANY_RANGE = 12;
/** A practised hand is up to this much faster. */
const SKILL_SPEED = 0.25;
/** Stays up this long past bedtime to finish what it has in hand (h). */
const FINISH_UP = 0.5;
/** With no job for it on the board, looks again after this long (s). */
const JOB_CHECK = 3;
/** The next try at an empty chest waits twice as long, up to this (s). */
const MEAL_RETRY = 15;
const MEAL_RETRY_MAX = 60;
/** An outing may take a longer walk than a turn in the yard (s). */
const OUTING_GIVE_UP = 32;
/** Seats around one fire, and how far from it (m). */
const FIRE_SEATS = 6;
const FIRE_DISTANCE = 1.9;
/** Comes this close to a friend (m; conversations carry 3 m). */
const FRIEND_REACH = 1.7;
const EVENING = 18;
const NOON_BREAK = 12;
/** Between two jobs there is this long for a friend who has come over, and then not again for a while (s). */
const HOST_TIME = 6;
const HOST_REST = 90;
/** Name tags show within this distance of the player (m). */
const TAG_DIST = 28;

/** Tag icon per task / errand / activity (free time: just the name). */
const TASK_ICON: Record<TaskKind, string> = { water: '💧', harvest: '🌾', plant: '🌱', chop: '🪓', mine: '⛏️' };
const ERRAND_ICON: Record<WorkerErrand, string> = { fetch: '🌱', deliver: '📦', eat: '🍲' };
const LEISURE_ICON: Record<LeisureKind, string> = { friend: '👋', fire: '🔥', water: '🌊', shelter: '☔', stroll: '' };
const ACTIVITY_ICON: Record<WorkerActivity, string> = { work: '🧺', rest: '☕', leisure: '', toBed: '🌙', sleep: '💤' };

let zzzTexture: THREE.CanvasTexture | null = null;
function getZzzTexture(): THREE.CanvasTexture {
  if (zzzTexture) return zzzTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 30px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 5;
  g.strokeStyle = 'rgba(30,40,70,0.85)';
  g.fillStyle = '#ffffff';
  g.strokeText('z', 22, 42);
  g.fillText('z', 22, 42);
  g.font = 'bold 22px sans-serif';
  g.strokeText('z', 44, 20);
  g.fillText('z', 44, 20);
  zzzTexture = new THREE.CanvasTexture(c);
  zzzTexture.colorSpace = THREE.SRGBColorSpace;
  return zzzTexture;
}

/** Walkable spot next to each chest ("x,z" of the chest), shared by the crew; cleared with the nav cache. */
export const CHEST_STANDS = new Map<string, THREE.Vector3 | null>();

/** What a worker carries in its arms (one shared box, tinted by the load). */
const CARRY_GEO = new THREE.BoxGeometry(0.42, 0.3, 0.32);
const CARRY_MAT = {
  crate: new THREE.MeshLambertMaterial({ color: 0xb98a52 }),
  wood: new THREE.MeshLambertMaterial({ color: 0x7a5232 }),
  stone: new THREE.MeshLambertMaterial({ color: 0x8f8a84 }),
  seeds: new THREE.MeshLambertMaterial({ color: 0xd8c08a }),
};

/**
 * Name tag: a sprite above the head, redrawn only when its text changes. No plate: the
 * activity icons (and 🍽️ when hungry) on top, the name under them in white with a dark outline.
 */
class NameTag {
  public readonly sprite: THREE.Sprite;
  private readonly canvas = document.createElement('canvas');
  private readonly texture: THREE.CanvasTexture;
  private text = '';

  constructor(private readonly name: string, _tint: number) {
    this.canvas.width = 256;
    this.canvas.height = 128;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.texture, depthWrite: false, transparent: true }));
    // Centre of the sprite sits half its height above the anchor: the name lands just over the head
    this.sprite.center.set(0.5, 0.05);
    this.sprite.scale.set(1.5, 0.75, 1);
    this.sprite.renderOrder = 5;
  }

  public set(icon: string, hungry: boolean): void {
    const text = `${icon}|${hungry ? 1 : 0}`;
    if (text === this.text) return;
    this.text = text;
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, 256, 128);
    g.textAlign = 'center';
    g.textBaseline = 'middle';

    // Icons row
    const icons = [icon, hungry ? '🍽️' : ''].filter(Boolean).join(' ');
    if (icons) {
      g.font = '34px sans-serif';
      g.fillText(icons, 128, 50, 240);
    }

    // Name: dark outline, white fill
    g.font = 'bold 30px sans-serif';
    g.lineJoin = 'round';
    g.lineWidth = 7;
    g.strokeStyle = 'rgba(25,18,10,0.9)';
    g.strokeText(this.name, 128, 98, 240);
    g.fillStyle = '#ffffff';
    g.fillText(this.name, 128, 98, 240);
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
    this.sprite.material.dispose();
  }
}

/**
 * A farmhand with needs and a daily routine. Energy drains while awake (faster at work) and comes
 * back in bed; satiety drains all day and comes back with a meal from the storage chest (hungry
 * workers work slower). In work hours it takes jobs from the board: field jobs on the spot, trees
 * and rocks blow by blow; seeds come from a chest and the yield goes back to one. Decisions run
 * every THINK_INTERVAL, not per frame.
 */
export class WorkerNPC extends NPCAgent {
  public readonly cognition: CognitiveCore;
  public cognitiveLod: CognitiveLod = 'near';
  public decisionGate: (() => boolean) | null = null;
  public onSemanticEvent: ((event: SemanticEvent) => void) | null = null;
  public energy: number;
  /** Satiety 0..100. */
  public food: number;
  public activity: WorkerActivity = 'leisure';
  /** Where it lives without a bed, and the centre of its free time (feet level). */
  public readonly home: THREE.Vector3;
  /** Centre of the work area (feet level). */
  public workCenter: THREE.Vector3;
  /** Assigned by WorkerManager; null sleeps on the ground at home. */
  public bed: BedSpot | null = null;
  /** Which jobs it prioritizes on the board. */
  public role: WorkerRole = 'all';
  /** Shared job list (set by WorkerManager); without it work is just pottering around the yard. */
  public board: TaskBoard | null = null;
  /** Nearest storage chest (set by WorkerManager). */
  public findChest: ((from: THREE.Vector3) => THREE.Vector3 | null) | null = null;
  /** The rest of the crew, and the places to spend free time at (set by WorkerManager). */
  public peers: () => readonly WorkerNPC[] = () => [];
  public places: LeisurePlaces | null = null;
  /** The player promised something and never came (WorkerManager tells the player). */
  public onPromiseBroken: (() => void) | null = null;
  /** Hungry with nothing to eat in the chests (WorkerManager tells the player). */
  public onNoFood: (() => void) | null = null;
  /** The job it is walking to or doing. */
  public task: FarmTask | null = null;
  /** Trip to a chest under way. */
  public errand: WorkerErrand | null = null;
  /** The yield it is taking to a chest. */
  public carry: Items = [];
  /** Seeds taken for the sowing job. */
  public seeds: { itemId: string; amount: number } | null = null;
  /** Bed key it had in a loaded save (claimed on the next bed assignment). */
  public preferredBed: string | null = null;
  /** Jobs finished since it was hired. */
  public jobsDone = 0;

  /** Daytime nap (wakes at NAP_UNTIL instead of with the morning). */
  private napping = false;
  private target: THREE.Vector3 | null = null;
  /** What `target` is for: arrival is measured to this point (a field, trunk or chest centre). */
  private aim: THREE.Vector3 | null = null;
  private reach = 0.5;
  private targetSpeed = WORK_SPEED;
  /** Seconds to stay at the reached target before picking the next. */
  private dwell = 0;
  private stoopTimer = 0;
  private routeTime = 0;
  private retreatingToSleep = false;
  private bedApproach = 0;
  private wakeStand: BedSpot['stand'] | null = null;
  private noRouteTime = 0;
  private thinkTimer: number;
  private decisionTimer = 0;
  private mealRetry = 0;
  private mealMisses = 0;
  private outing: 'rest' | 'leisure' | null = null;
  /** What the current leisure outing is about. */
  private leisurePlan: { kind: LeisureKind; look: THREE.Vector3 | null; friend: WorkerNPC | null; sit: boolean; guest?: boolean } | null = null;
  private lastLeisure: LeisureKind | null = null;
  /** Counts down from HOST_TIME while waiting for a visitor to speak, then to -HOST_REST. */
  private hosting = -HOST_REST;
  /** Seconds until it looks for a job on the board again. */
  private jobCheck = 0;
  /** Free only because the farm has no job for it. */
  private idle = false;
  private restBreak = 0;
  private dialogueRestPartner: number | null = null;
  private restMeeting: { id: number; position: THREE.Vector3 } | null = null;
  private routingMeeting = false;
  public activeRestAgreement: number | null = null;
  public hasSnack = false;
  private readonly socialTrust = new Int8Array(30);
  private fishingTrip: { id: number | null; time: number; cast: THREE.Vector3; catchAt?: (cast: THREE.Vector3) => string | undefined } | null = null;
  private fishingGear: { line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>; bobber: THREE.Group } | null = null;
  public get isFishing(): boolean {
    return this.fishingTrip !== null;
  }

  public get activeMeeting(): number | null {
    return this.fishingTrip?.id ?? this.activeRestAgreement;
  }
  public onRestAgreementDone: ((id: number) => void) | null = null;
  private sleepingInBed = false;
  /** Restored asleep from a save, waiting for its bed. */
  private bedOnLoad = false;
  /** Seconds of the idle clip played since lying down (then the pose is frozen). */
  private sleepPoseTime = 0;
  /** Seconds left of doing the job / errand on the spot (0 = walking / idle). */
  private doing = 0;
  /** Trees / rocks: next blow in (s), the blow landing in (s), waiting for the felled tree's wood (s). */
  private swingTimer = 0;
  private impactIn = -1;
  private yieldWait = -1;
  /** Apple tree: picking up the fallen apples (s since it began, -1 when not) and the next sweep in (s). */
  private gatherT = -1;
  private gatherTick = 0;
  /** Meals eaten this visit to the chest. */
  private meals = 0;
  private readonly zzz: THREE.Sprite;
  private zzzPhase = Math.random() * 10;
  private readonly tag: NameTag;
  private readonly carryMesh: THREE.Mesh;
  public readonly renderLabels: readonly [THREE.Sprite, THREE.Sprite];

  private static readonly _p = new THREE.Vector3();
  private static readonly _d = new THREE.Vector3();

  constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    nav: GridNavigator,
    spawn: THREE.Vector3,
    name: string,
    doors: DoorControl | null,
    color: number,
    /** 0..1: spreads the thinking of a crowd over different frames. */
    stagger: number,
    /** Unique id (job claims). */
    public readonly id: number,
    /** Persistent name, colour and personality slot. */
    public readonly slot = id,
  ) {
    super(physics, scene, nav, spawn, name, doors, color, 'route');
    // The slot keeps a worker's look across respawns and spreads it evenly over the crew
    this.applyAppearance(slot + 1, rosterGender(slot + 1) === 'feminine');
    // Trips stay around the farm; a long search would only mean the spot is unreachable. Long
    // walks (to the forest) are planned in small, spaced-out pieces: no frame spikes on phones
    this.planNodes = 1000;
    this.planSamples = 60;
    this.partialRetry = 0.3;
    this.home = spawn.clone();
    this.workCenter = spawn.clone();
    this.cognition = new CognitiveCore(slot);
    this.energy = this.cognition.initialEnergy;
    this.food = this.cognition.initialFood;
    this.thinkTimer = stagger * THINK_INTERVAL;
    this.model.group.rotation.order = 'YXZ';
    this.zzz = new THREE.Sprite(new THREE.SpriteMaterial({ map: getZzzTexture(), depthWrite: false, transparent: true }));
    this.zzz.scale.setScalar(0.55);
    this.zzz.visible = false;
    this.tag = new NameTag(name, color);
    this.tag.sprite.visible = false;
    this.renderLabels = [this.tag.sprite, this.zzz];
    this.carryMesh = new THREE.Mesh(CARRY_GEO, CARRY_MAT.crate);
    this.carryMesh.position.set(0, -0.02, 0.34);
    this.carryMesh.visible = false;
    this.model.group.add(this.carryMesh);
    scene.add(this.zzz, this.tag.sprite);
  }

  public get asleep(): boolean {
    return this.activity === 'sleep';
  }

  public satisfyNeeds(): void {
    this.food = 100;
    this.energy = 100;
    this.cognition.satisfyNeeds();
  }

  public get restingOnGround(): boolean {
    return this.restBreak > 0 && !this.talking && !this.singing;
  }

  public get eatingApple(): boolean {
    return this.pendingMeal === EMERGENCY_SNACK;
  }

  /** Work speed: hungry workers are slower (1 fed, 0.75 hungry, 0.5 starving). */
  public get pace(): number {
    return this.food < STARVING ? 0.5 : this.food < HUNGRY ? 0.75 : 1;
  }

  private paceAt(kind: TaskKind): number {
    const { grumpy, cheerful } = this.mood;
    return this.pace * (1 + SKILL_SPEED * this.cognition.jobSkill(kind)) * (grumpy ? 0.9 : cheerful ? 1.05 : 1);
  }

  /**
   * `dt` may be several frames at once (far workers update less often); `hours` is the in-game
   * time that passed in it.
   */
  /** The player has the job menu open for this worker: it stops and waits. */
  public talking = false;
  public singing: NpcSongId | null = null;
  private songSpot: THREE.Vector3 | null = null;

  public get canJoinSong(): boolean {
    // A player-requested performance can pause ordinary work, deliveries and rest.
    // Unlike an unsolicited visit, it doesn't require an idle, empty-handed worker.
    return !this.asleep && this.activity !== 'toBed' && !this.talking && !this.singing &&
      !this.isSwimming && !this.fishingTrip;
  }

  public joinSong(song: NpcSongId, spot: THREE.Vector3, origin: THREE.Vector3, back: THREE.Vector3): void {
    // Preserve trips in progress. Release work already underway at a specific
    // location so it cannot finish remotely from the stage after the song.
    if (!this.target && this.busy) {
      this.endErrand();
      this.dropTask();
    }
    this.clearPath();
    // Keep each singer on their side of the lead if the ideal spot is inside a prop.
    const side = spot.clone().sub(origin).addScaledVector(back, -1.15).normalize();
    const valid = (p: Point) => {
      const dx = p.x - origin.x, dz = p.z - origin.z;
      return Math.abs(p.y - origin.y) < 0.9 && dx * side.x + dz * side.z > 0.75 &&
        dx * back.x + dz * back.z > 0.25 && this.lineClear(origin, p);
    };
    const floor = this.nav.snap(spot.x, spot.z, spot.y);
    const position = floor && valid(floor) ? floor : this.nav.nearestWalkable(spot, 3, valid);
    if (position) spot.set(position.x, position.y, position.z);
    this.songSpot = spot;
    this.singing = song;
    this.carryMesh.visible = false;
  }

  public get inSongPosition(): boolean {
    return !!this.songSpot && !this.isSwimming && this.grounded &&
      this.getFeet(WorkerNPC._p).distanceToSquared(this.songSpot) <= 0.42 ** 2;
  }

  public leaveSong(): void {
    if (this.songSpot) {
      this.clearPath();
      this.showCarry();
    }
    this.songSpot = null;
    this.singing = null;
  }
  private dialogueFocus: WorkerNPC | null = null;
  private playerVisit: THREE.Vector3 | null = null;

  public get canVisitPlayer(): boolean {
    return this.canTalkToWorker && !this.dialogueFocus && !this.restMeeting && !this.carry.length &&
      this.grounded && !this.restBreak && this.energy >= EXHAUSTED && !this.model.isActionLocked();
  }

  public get needsFoodHelp(): boolean {
    return this.food < HUNGRY && !this.hasSnack && this.mealRetry > 0;
  }

  public approachPlayer(feet: THREE.Vector3 | null): void {
    if (!feet) {
      if (this.playerVisit) this.clearPath();
      this.playerVisit = null;
      return;
    }
    if (!this.playerVisit) {
      this.clearPath();
      this.playerVisit = feet.clone();
    } else if (this.playerVisit.distanceToSquared(feet) > 0.25) this.playerVisit.copy(feet);
  }

  public acceptPlayerApple(): void {
    this.consumeMeal(EMERGENCY_SNACK);
    this.mealRetry = 0;
    this.model.triggerPickup();
  }

  public setDialogueFocus(other: WorkerNPC | null): void {
    this.dialogueFocus = other;
  }

  public update(dt: number, player: THREE.Vector3, hour: number, hours: number): void {
    this.model.faceAnimation.setLookTarget(null);
    this.model.restingOnGround = false;
    const rate = this.restingOnGround ? GROUND_REST_RATE :
      ENERGY_RATE[this.activity] * (this.activity === 'sleep' && !this.sleepingInBed ? GROUND_SLEEP : 1);
    this.energy = THREE.MathUtils.clamp(this.energy + rate * hours, 0, 100);
    this.food = THREE.MathUtils.clamp(this.food + HUNGER_RATE[this.activity] * hours, 0, 100);
    if (this.cognition.advance(hours, this.activity)) this.onPromiseBroken?.();
    this.decisionTimer -= dt;
    this.mealRetry -= dt;
    this.jobCheck -= dt;
    this.hosting = Math.max(-HOST_REST, this.hosting - dt);

    // While talking or singing, face the player and wait to make new plans.
    if ((this.talking || this.singing) && this.activity !== 'sleep') {
      if (this.songSpot && !this.inSongPosition) {
        this.updateTag(player);
        const locked = this.model.isActionLocked();
        this.drive(dt, locked ? null : this.songSpot, locked ? 0 : 4.5, player);
        return;
      }
      this.model.faceAnimation.setLookTarget(player, 0.53);
      this.updateTag(player);
      this.drive(dt, null, 0, player, this.model.isActionLocked() ? null : player);
      return;
    }

    this.thinkTimer -= dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer += THINK_INTERVAL;
      if (this.thinkTimer < 0) this.thinkTimer = THINK_INTERVAL;
      this.think(hour);
    }

    if (this.activity === 'sleep') {
      this.tag.sprite.visible = false;
      this.updateSleeping(dt);
      return;
    }
    this.updateTag(player);
    const focus = this.dialogueFocus && this.canTalkToWorker ? this.dialogueFocus.getPosition(WorkerNPC._d) : null;
    if (focus) this.model.faceAnimation.setLookTarget(focus);
    if (this.fishingTrip) {
      this.updateFishingTrip(dt, player);
      return;
    }
    if (this.restingOnGround) {
      this.model.restingOnGround = true;
      this.drive(dt, null, 0, player, focus);
      this.restBreak = Math.max(0, this.restBreak - dt);
      if (!this.restBreak) {
        if (this.dialogueRestPartner === null) this.feedback('rest', 0.5);
        else this.cognition.outcome('rest', 0.5, this.getFeet(WorkerNPC._p), this.dialogueRestPartner, 1);
        this.dialogueRestPartner = null;
        const agreement = this.activeRestAgreement;
        this.activeRestAgreement = null;
        if (agreement !== null) this.onRestAgreementDone?.(agreement);
      }
      return;
    }
    if (this.playerVisit && this.canVisitPlayer) {
      const nearby = this.getFeet(WorkerNPC._p).distanceToSquared(this.playerVisit) <= 1.65 ** 2;
      this.drive(dt, nearby ? null : this.playerVisit, LEISURE_SPEED, player, nearby ? player : null);
      return;
    }
    if (focus && !this.model.isActionLocked()) {
      this.drive(dt, null, 0, player, focus);
      return;
    }

    if (this.restMeeting && this.canAttendRestMeeting()) {
      if (!this.routingMeeting) {
        this.clearPath();
        this.routingMeeting = true;
      }
      this.drive(dt, this.atRestMeeting() ? null : this.restMeeting.position, LEISURE_SPEED, player);
      return;
    }
    this.stopMeetingRoute();

    const feet = this.getFeet(WorkerNPC._p);
    let goal: THREE.Vector3 | null = null;
    // Finishes bending down / pouring / swinging before it walks off (no pick-up on the move)
    if (this.target && this.model.isActionLocked()) {
      this.model.faceAnimation.setLookTarget(this.aim ?? this.task?.pos ?? null);
      this.drive(dt, null, 0, player);
      return;
    }
    if (this.target && this.leisure?.friend) this.followFriend(this.leisure.friend);
    if (this.target) {
      const aim = this.aim ?? this.target;
      // Height matters too: standing right under a bed upstairs is not being at it. Checked against
      // the target (a standing spot on the floor), not the aim (a chest, a crop: not at feet level)
      const sameFloor = !this.isSwimming && Math.abs(this.target.y - feet.y) < SAME_FLOOR;
      const d = sameFloor ? Math.hypot(aim.x - feet.x, aim.z - feet.z) : Infinity;
      if (this.task && d < 2.5) this.model.faceAnimation.setLookTarget(aim);
      const fieldTrip = !this.errand && this.task?.fieldId !== undefined;
      const inReach = d < this.reach;
      const stuckClose = this.pathDone && d < this.reach + 1.2 && this.stuckTime > 0.3;
      // A bed of crops can be within arm's reach on the other side of a wall.
      const crowded = !!this.errand && this.trafficWait > CROWD_PATIENCE && d < this.reach + CROWD_REACH;
      const arrived = (inReach || stuckClose || crowded) &&
        (fieldTrip ? this.lineClear(feet, aim) : inReach || this.lineClear(feet, this.target));
      // Give a short queue time to clear. A permanently blocked trip still expires.
      if (this.trafficWait === 0 || this.trafficWait > 4) this.routeTime += dt;
      // Standing with no route left while still far: there is no way there
      this.noRouteTime = this.pathDone && !arrived && this.speed < 0.1 ? this.noRouteTime + dt : 0;
      const hopeless = this.noRouteTime > NO_ROUTE_GIVE_UP;
      const longTrip = this.task || this.errand;
      if (this.activity !== 'toBed' && (hopeless || this.routeTime > (longTrip ? TASK_GIVE_UP : this.leisure ? OUTING_GIVE_UP : SPOT_GIVE_UP))) {
        // No way there: the next think picks another spot or job.
        this.giveUpTrip();
      } else if (this.activity === 'toBed') {
        if (this.updateBedTrip(feet, sameFloor && d < this.reach, hopeless || this.routeTime > ROUTE_GIVE_UP)) return;
        goal = this.target;
      } else if (arrived) {
        // Brakes to a stop first: the job / chest animation never starts while still sliding
        if (this.speed > 0.3) {
          this.drive(dt, null, 0, player);
          return;
        }
        this.target = null;
        this.aim = null;
        if (this.errand) this.startErrand();
        else if (this.gatherT >= 0) this.gatherTick = 0.2; // at a rolled-away apple: pick it up
        else if (this.task) this.startTask(this.task);
        else if (this.outing === 'rest') this.startRestBreak();
        else this.leisure?.friend?.welcome();
      } else {
        goal = this.target;
      }
    } else if (this.doing > 0 || this.impactIn >= 0 || this.yieldWait >= 0) {
      this.updateDoing(dt);
      const look = this.task && !this.errand ? this.task.pos : null;
      this.model.faceAnimation.setLookTarget(look);
      this.drive(dt, null, 0, player, look);
      return;
    } else if (this.dwell > 0) {
      this.dwell -= dt;
      const plan = this.leisure;
      if (this.dwell <= 0 && this.outing) {
        if (plan) this.cognition.enjoyed(plan.kind);
        if (plan?.guest && this.getFeet(WorkerNPC._p).distanceToSquared(player) < 36) {
          // Time spent together
          this.cognition.changePlayerTrust(4);
          this.cognition.temper.stir(-0.2);
        }
        this.feedback(this.outing, plan && plan.kind !== 'stroll' && plan.kind !== 'shelter' ? 0.5 : 0.25);
        this.outing = null;
      } else if (plan && plan.kind !== 'stroll') {
        const look = plan.friend ? plan.friend.getPosition(WorkerNPC._d) : plan.look;
        if (look) this.model.faceAnimation.setLookTarget(look);
        this.model.restingOnGround = plan.sit;
        this.drive(dt, null, 0, player, look);
        return;
      }
      if (this.activity === 'work' && !this.task) {
        this.stoopTimer -= dt;
        if (this.stoopTimer <= 0 && this.dwell > 1.5) {
          this.stoopTimer = 3 + Math.random() * 2;
          this.model.triggerPickup();
        }
      }
    }
    this.drive(dt, goal, this.targetSpeed * (this.task || this.errand ? 0.85 + 0.15 * this.pace : 1), player);
  }

  private updateTag(player: THREE.Vector3): void {
    const g = this.model.group.position;
    const near = Math.hypot(g.x - player.x, g.z - player.z) < TAG_DIST;
    this.tag.sprite.visible = near;
    if (!near) return;
    this.updateTagPosition();
    const mood = this.mood;
    this.model.faceAnimation.temper = mood.grumpy ? 'focused' : mood.cheerful ? 'happy' : 'calm';
    const icon = this.playerVisit ? '💬' : mood.level > 0.45 && !this.errand && !this.isFishing ? mood.reason === 'quarrel' ? '💢' : '😠' : this.isFishing ? '🎣' : this.errand
      ? this.eatingApple ? '🍎' : ERRAND_ICON[this.errand]
      : this.task && this.activity === 'work'
        ? this.task.apple ? '🍎' : TASK_ICON[this.task.kind]
        : this.leisure ? LEISURE_ICON[this.leisure.kind] : ACTIVITY_ICON[this.activity];
    this.tag.set(icon, this.food < HUNGRY);
  }

  public updateTagPosition(): void {
    if (!this.tag.sprite.visible) return;
    const p = this.model.group.position;
    this.tag.sprite.position.set(p.x, p.y + 1, p.z);
  }


  /** Picks the activity for the hour and the current energy and hunger. */
  private think(hour: number): void {
    const bedtime = WORKER_SCHEDULE.sleep + this.cognition.dayShift;
    const night = hour >= bedtime || hour < WORKER_SCHEDULE.wake + this.cognition.dayShift;
    if (this.activity === 'sleep') {
      if (!this.sleepingInBed && this.nav.doorwayAt(this.getFeet(WorkerNPC._p), SLEEP_DOOR_CLEARANCE)) {
        // Also recover sleepers that were saved at a threshold or now have a door beside them.
        this.wakeUp();
        this.goToBed();
      } else if (!night && this.energy >= (this.napping ? NAP_UNTIL : WAKE_MIN)) this.wakeUp();
      return;
    }
    if (this.activity === 'toBed') {
      if (night || this.energy < EXHAUSTED) return;
      this.wakeUp();
      this.clearPath();
    }
    // Pours out the can, brings the crate to the chest: nobody drops everything on the stroke of nine
    if (night && this.busy && this.energy >= EXHAUSTED && hour >= bedtime && hour < bedtime + FINISH_UP) return;
    if (night || this.energy < EXHAUSTED) {
      this.dropTask();
      this.endErrand();
      this.napping = !night;
      this.goToBed();
      return;
    }
    if (this.busy || this.restBreak > 0 || this.fishingTrip) return;
    if (this.food < HUNGRY && !this.task && this.takeApple()) {
      this.model.triggerPickup();
      this.consumeMeal(EMERGENCY_SNACK);
      this.releasePromise();
      return;
    }
    if (this.task) {
      // The player (or the rain) did it meanwhile, or the field / tree is gone
      if (this.board && !this.board.isValid(this.task, !!this.seeds)) {
        this.dropTask();
        this.target = null;
      }
      return;
    }
    // Deliveries are obligations. A hungry worker can unload on the meal trip.
    if (this.carry.length && (this.food >= HUNGRY || this.mealRetry > 0)) {
      this.goToChest('deliver');
      return;
    }
    if (this.playerVisit && this.canVisitPlayer && (this.food >= HUNGRY || this.mealRetry > 0)) return;
    const canWork = this.role !== 'off' && this.energy >= TIRED;
    if (this.leisure && !this.leisureInterrupted()) {
      // On an outing: sees it through, unless it went for want of work and a job has come up
      if (this.idle && canWork && this.jobCheck <= 0 && !this.dialogueFocus) this.takeJob();
      return;
    }
    if (this.hosting > 0) return;
    if (this.hosting <= -HOST_REST && this.food >= HUNGRY && !this.leisure && this.peers().some((peer) => peer.visits(this))) {
      // A friend has come over: there is always a minute for that
      this.endOuting();
      this.activity = 'leisure';
      this.idle = false;
      this.hosting = HOST_TIME;
      this.dwell = HOST_TIME;
      return;
    }
    if (this.decisionTimer > 0 || (this.decisionGate && !this.decisionGate())) return;
    this.decisionTimer = DECISION_INTERVAL[this.cognitiveLod];
    const action = this.cognition.decide({
      food: this.food, energy: this.energy, canWork: canWork && (!this.board || this.jobCheck <= 0),
      canEat: this.mealRetry <= 0, offHours: this.offHours(hour),
    });
    // Keep chatting through discretionary downtime, while food, deliveries and jobs still take priority.
    // A conversation is seen through to the end; the next job starts after it.
    if (this.dialogueFocus && !this.carry.length && (action !== 'eat' && (action !== 'work' || !!this.places))) return;
    if (action === 'eat') {
      this.outing = null;
      if (!this.board || !this.goToChest('eat')) this.failedMeal();
      else return;
    }
    if (this.carry.length) {
      this.goToChest('deliver');
      return;
    }
    if (action === 'eat' || (this.restMeeting && this.canAttendRestMeeting())) return;
    if (action !== this.activity) {
      this.activity = action;
      this.target = null;
      this.dwell = 0;
      this.outing = null;
    }
    // The job board dispatches work orders through the existing role and claim rules.
    this.idle = false;
    if (action === 'work') {
      if (this.takeJob()) return;
      // Nothing to do on the farm: the time is its own until a job turns up
      if (this.board) {
        this.activity = 'leisure';
        this.idle = true;
      }
    }
    if (!this.target && this.dwell <= 0) this.pickSpot(hour);
  }

  /** The evening is for friends and the fire, and there is a break around noon; keen workers may still prefer a job. */
  private offHours(hour: number): number {
    if (!this.places) return 0;
    const own = hour - this.cognition.dayShift;
    return own >= EVENING ? 1 : own >= NOON_BREAK && own < NOON_BREAK + 1 ? 0.6 : 0;
  }

  /** Claims a job and sets off for it; false when the board has none for it. */
  private takeJob(): boolean {
    this.jobCheck = JOB_CHECK;
    const task = this.board?.claim(this.id, this.role, this.getFeet(WorkerNPC._p), this.jobLeaning());
    if (!task) return false;
    this.jobCheck = 0;
    this.idle = false;
    this.activity = 'work';
    this.outing = null;
    this.target = null;
    this.aim = null;
    this.task = task;
    this.dwell = 0;
    // Seeds first, from the chest
    if (task.kind === 'plant' && !this.seeds) {
      if (!this.goToChest('fetch')) this.dropTask(true);
    } else {
      this.walkToTask(task);
    }
    return true;
  }

  /** The person's own order of jobs: what it likes and does well, next to those it gets along with. */
  private jobLeaning(): (task: FarmTask) => number {
    const company: { at: THREE.Vector3; pull: number }[] = [];
    for (const peer of this.peers()) {
      if (peer === this || !peer.task) continue;
      const bond = this.affinityFor(peer);
      if (Math.abs(bond) >= 0.06) company.push({ at: peer.task.pos, pull: THREE.MathUtils.clamp(bond * 3, -1, 1) * COMPANY_PULL });
    }
    return (task) => {
      let near = 0;
      for (const { at, pull } of company) {
        if (Math.hypot(at.x - task.pos.x, at.z - task.pos.z) > COMPANY_RANGE) continue;
        if (Math.abs(pull) > Math.abs(near)) near = pull;
      }
      return -TASTE_PULL * this.cognition.jobTaste(task.kind) - SKILL_PULL * this.cognition.jobSkill(task.kind) - near;
    };
  }

  /** -1..1: shared history first, natural sympathy while there is little of it. */
  public affinityFor(other: WorkerNPC): number {
    return THREE.MathUtils.clamp(this.trustFor(other.slot) + 0.25 * this.cognition.rapportWith(other.cognition), -1, 1);
  }

  // ---------------------------------------------------------------- free time

  private get leisure() {
    return this.outing === 'leisure' ? this.leisurePlan : null;
  }

  /** What it is spending its free time on (null when working, resting or just standing about). */
  public get leisureKind(): LeisureKind | null {
    return this.leisure?.kind ?? null;
  }

  public get leisureFriend(): string | null {
    return this.leisure?.friend?.name ?? null;
  }

  /** Hunger, or rain on someone out in the open, cuts an outing short. */
  private leisureInterrupted(): boolean {
    if (this.food < HUNGRY && this.mealRetry <= 0) return true;
    if (this.leisure?.kind === 'shelter' || !this.places?.raining()) return false;
    const feet = this.getFeet(WorkerNPC._p);
    if (this.places.sheltered(feet) || !this.places.shelters(this.home).length) return false;
    this.endOuting();
    return true;
  }

  private endOuting(): void {
    this.outing = null;
    this.target = null;
    this.aim = null;
    this.dwell = 0;
  }

  /** Walks off after a quarrel. */
  public leaveCompany(): void {
    if (this.outing) this.endOuting();
    this.lastLeisure = 'friend';
    this.decisionTimer = 0;
  }

  public get mood() {
    return this.cognition.moodFor(this.food, this.energy, !!this.places?.raining());
  }

  /** Where it could go and sit with the player right now. */
  public get outingPlace(): 'fire' | 'water' | undefined {
    if (!this.places || this.places.raining() || !this.canTakeDialogueBreak() || this.energy < TIRED) return undefined;
    const feet = this.getFeet(WorkerNPC._p);
    if (this.places.fires().some((at) => at.distanceTo(feet) <= LEISURE_RANGE)) return 'fire';
    return this.places.shores(this.home).length ? 'water' : undefined;
  }

  /** Goes to sit down with the player there. */
  public goOutWithPlayer(hour: number): boolean {
    const place = this.outingPlace;
    if (!place) return false;
    this.dropTask();
    this.endErrand();
    this.endOuting();
    if (!this.planLeisure(this.getFeet(new THREE.Vector3()), hour, place)) return false;
    this.activity = 'leisure';
    this.idle = false;
    this.leisurePlan!.guest = true;
    this.dwell += 20;
    return true;
  }

  /** A friend who came over is met standing still. */
  public welcome(): void {
    if (!this.canTalkToWorker || this.restBreak > 0 || this.restMeeting || this.playerVisit || this.carry.length ||
        this.activity !== 'leisure' || (this.leisure && this.leisure.kind !== 'stroll')) return;
    this.target = null;
    this.aim = null;
    this.dwell = Math.max(this.dwell, 8);
  }

  /** Has come over to see this person and is standing beside it. */
  private visits(host: WorkerNPC): boolean {
    return this.leisure?.friend === host && !this.target && this.getFeet(WorkerNPC._d).distanceToSquared(host.getFeet()) < 9;
  }

  private get visitable(): boolean {
    return !this.asleep && this.activity !== 'toBed' && !this.isSwimming && !this.fishingTrip && !this.singing;
  }

  /** The friend moves on: so does the visitor, as long as there is someone to visit. */
  private followFriend(friend: WorkerNPC): void {
    if (!friend.visitable || !this.peers().includes(friend)) {
      this.endOuting();
      return;
    }
    const feet = friend.getFeet(WorkerNPC._d);
    if (this.target!.distanceToSquared(feet) > 1) this.target!.copy(feet);
  }

  private findFriend(feet: THREE.Vector3, raining: boolean): { friend: WorkerNPC; bond: number; distance: number } | null {
    let best: { friend: WorkerNPC; bond: number; distance: number } | null = null;
    let high = -Infinity;
    for (const friend of this.peers()) {
      if (friend === this || !friend.visitable) continue;
      const at = friend.getFeet(WorkerNPC._d);
      const distance = at.distanceTo(feet);
      if (distance > LEISURE_RANGE || Math.abs(at.y - feet.y) > 5 || (raining && !this.places?.sheltered(at))) continue;
      const making = this.cognition.canReconcile(friend.slot);
      const bond = this.affinityFor(friend);
      if ((bond < -0.12 || this.cognition.quarrelWith(friend.slot)) && !making) continue;
      const score = bond + (making ? 0.4 : 0) + (friend.canTalkToWorker ? 0.3 : 0) - distance / 60;
      if (score > high) {
        high = score;
        best = { friend, bond, distance };
      }
    }
    return best;
  }

  private shelterSpot(): THREE.Vector3 | null {
    const spots = this.places?.shelters(this.home) ?? [];
    // Spread out under the roof; a few tries are enough, the walk itself is checked on the way
    for (let i = 0; i < Math.min(4, spots.length); i++) {
      const spot = spots[(this.slot + i * 3) % spots.length];
      const floor = this.nav.snap(spot.x, spot.z, spot.y) ?? this.nav.nearestWalkable(spot, 1, (p) => !!this.places?.sheltered(new THREE.Vector3(p.x, p.y, p.z)));
      if (floor) return new THREE.Vector3(floor.x, floor.y, floor.z);
    }
    return null;
  }

  /** Sets off for whatever it feels like most; false leaves it to a turn around the yard. */
  private planLeisure(feet: THREE.Vector3, hour: number, only?: LeisureKind): boolean {
    const places = this.places;
    const raining = !!places?.raining();
    const inTheDry = !raining || !!places?.sheltered(feet);
    const options: { kind: LeisureKind; appeal: number; go: () => boolean }[] = [];
    const add = (kind: LeisureKind, distance: number, extra: number, go: () => boolean, cosy = false) => options.push({
      kind, go, appeal: this.cognition.leisureAppeal(kind, cosy) + extra - distance * 0.008 - (kind === this.lastLeisure ? 0.3 : 0),
    });
    const set = (kind: LeisureKind, target: THREE.Vector3, reach: number, stay: number,
      look: THREE.Vector3 | null = null, friend: WorkerNPC | null = null, sit = false) => {
      this.setTrip(target, null, reach, LEISURE_SPEED);
      this.outing = 'leisure';
      this.leisurePlan = { kind, look, friend, sit };
      this.lastLeisure = kind;
      this.dwell = stay + Math.random() * 6;
      return true;
    };

    if (places && !inTheDry) add('shelter', 0, 0, () => {
      const spot = this.shelterSpot();
      return !!spot && set('shelter', spot, 0.9, 12);
    });
    const friend = this.findFriend(feet, raining);
    // Out of sorts, it would rather be left alone
    if (friend) add('friend', friend.distance, friend.bond * 0.5 - (this.mood.grumpy ? 0.4 : 0), () =>
      set('friend', friend.friend.getFeet(), FRIEND_REACH, 9, null, friend.friend));
    if (places && !raining) {
      const fire = places.fires().find((at) => at.distanceTo(feet) <= LEISURE_RANGE &&
        this.peers().filter((peer) => peer !== this && peer.leisure?.kind === 'fire').length < FIRE_SEATS &&
        // Not next to someone it is not talking to
        !this.peers().some((peer) => peer.leisure?.kind === 'fire' && !!this.cognition.quarrelWith(peer.slot)));
      if (fire) add('fire', fire.distanceTo(feet), 0, () => {
        const angle = this.slot * 2.4;
        const seat = this.nav.snap(fire.x + Math.cos(angle) * FIRE_DISTANCE, fire.z + Math.sin(angle) * FIRE_DISTANCE, fire.y) ??
          this.nav.nearestWalkable(fire, 5, (p) => Math.hypot(p.x - fire.x, p.z - fire.z) > 1.5);
        return !!seat && set('fire', new THREE.Vector3(seat.x, seat.y, seat.z), 0.6, 13, fire.clone(), null, true);
      }, hour >= EVENING || places.cold());
      const shores = places.shores(this.home);
      const shore = shores[(this.slot + Math.floor(this.cognition.minute / 360)) % shores.length];
      if (shore) add('water', shore.stand.distanceTo(feet), 0, () => {
        const bank = this.nav.snap(shore.stand.x, shore.stand.z, shore.stand.y) ??
          this.nav.nearestWalkable(shore.stand, 4, (p) => p.y > shore.water.y);
        return !!bank && set('water', new THREE.Vector3(bank.x, bank.y, bank.z), 1, 10, shore.water.clone(), null,
          this.cognition.jobTaste('water') > 0.4);
      });
    }
    add('stroll', 0, 0, () => false);
    options.sort((a, b) => b.appeal - a.appeal);
    for (const option of options) {
      if (only && option.kind !== only) continue;
      if (option.kind === 'stroll') break;
      if (option.go()) return true;
    }
    if (!only) this.lastLeisure = 'stroll';
    return false;
  }

  /** It has eaten something else meanwhile: the promised apple is no longer owed. */
  private releasePromise(): void {
    if (this.food >= HUNGRY) this.cognition.player.promise = 0;
  }

  public canWitness(location: Point): boolean {
    if (this.asleep) return false;
    const feet = this.getFeet(WorkerNPC._d);
    return withinPerception(feet, location) && this.lineClear(feet, location);
  }

  public get canTalkToWorker(): boolean {
    return !this.asleep && this.activity !== 'toBed' && !this.talking && !this.singing &&
      !this.isSwimming && !this.task && !this.busy && !this.fishingTrip;
  }

  public trustFor(slot: number): number {
    return (this.socialTrust[slot] ?? 0) / 100;
  }

  public adjustTrust(slot: number, change: number): void {
    if (slot === this.slot || !Number.isInteger(slot) || slot < 0 || slot >= this.socialTrust.length) return;
    this.socialTrust[slot] = THREE.MathUtils.clamp(this.socialTrust[slot] + change, -100, 100);
  }

  public serializeTrust(): [number, number][] {
    return Array.from(this.socialTrust.entries()).filter(([, value]) => value !== 0);
  }

  public restoreTrust(entries?: readonly [number, number][]): void {
    this.socialTrust.fill(0);
    for (const [slot, value] of entries ?? []) this.adjustTrust(slot, value);
  }

  public forgetTrust(slot: number): void {
    this.socialTrust[slot] = 0;
    this.cognition.clearConflict(slot);
  }

  public get canOfferApple(): boolean {
    return this.canTalkToWorker && this.food >= HUNGRY &&
      (this.hasSnack || this.carry.some((item) => item.itemId === EMERGENCY_SNACK && item.amount >= 1));
  }

  private takeApple(): boolean {
    if (this.hasSnack) {
      this.hasSnack = false;
      return true;
    }
    const index = this.carry.findIndex((item) => item.itemId === EMERGENCY_SNACK && item.amount >= 1);
    if (index === -1) return false;
    if (--this.carry[index].amount === 0) this.carry.splice(index, 1);
    this.showCarry();
    return true;
  }

  public giveAppleTo(recipient: WorkerNPC): boolean {
    if (recipient === this || !this.canOfferApple || !recipient.canTalkToWorker || recipient.hasSnack || recipient.food >= HUNGRY ||
        this.getFeet().distanceToSquared(recipient.getFeet()) > 3 ** 2 ||
        !this.canWitness(recipient.getFeet()) || !recipient.canWitness(this.getFeet()) || !this.takeApple()) return false;
    recipient.hasSnack = true;
    this.model.triggerPickup();
    recipient.model.triggerPickup();
    return true;
  }

  private addCarriedItem(itemId: string): void {
    const item = this.carry.find((entry) => entry.itemId === itemId);
    if (item) item.amount++;
    else this.carry.push({ itemId, amount: 1 });
    this.showCarry();
  }

  public canCastAt(cast: THREE.Vector3): boolean {
    return this.lineClear(this.getFeet(WorkerNPC._p), cast, 0.75);
  }

  public startFishingTrip(id: number | null, cast: THREE.Vector3, catchAt?: (cast: THREE.Vector3) => string | undefined): void {
    if (id !== null) this.cancelRestMeeting(id);
    this.target = null;
    this.aim = null;
    this.outing = null;
    this.activity = 'leisure';
    this.fishingTrip = { id, time: 12, cast, catchAt };
    this.model.equipToolOrProp('fishing_rod');
  }

  private updateFishingTrip(dt: number, player: THREE.Vector3): void {
    const trip = this.fishingTrip!;
    this.drive(dt, null, 0, player, trip.cast);
    const visible = this.model.group.visible;
    if (visible && this.model.updateRodTip(dt, waitingPose, 0, WorkerNPC._d)) {
      if (!this.fishingGear) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: 0xd1dfe5 }));
        line.frustumCulled = false;
        const bobber = new THREE.Group();
        void mountTackle(bobber, 'Float');
        this.scene.add(line, bobber);
        this.fishingGear = { line, bobber };
      }
      const { line, bobber } = this.fishingGear;
      line.visible = bobber.visible = true;
      bobber.position.copy(trip.cast);
      bobber.position.y += Math.sin(trip.time * 4) * 0.018;
      const positions = line.geometry.getAttribute('position');
      positions.setXYZ(0, WorkerNPC._d.x, WorkerNPC._d.y, WorkerNPC._d.z);
      positions.setXYZ(1, bobber.position.x, bobber.position.y, bobber.position.z);
      positions.needsUpdate = true;
    } else if (this.fishingGear) {
      this.fishingGear.line.visible = this.fishingGear.bobber.visible = false;
    }
    trip.time -= dt;
    if (trip.time > 0) return;
    this.stopFishingTrip();
    this.feedback('leisure', 0.5);
    if (trip.id !== null) this.onRestAgreementDone?.(trip.id);
    else {
      const fish = trip.catchAt?.(trip.cast);
      if (fish) this.receiveCatch(fish);
      this.cognition.changePlayerTrust(2);
    }
  }

  public receiveCatch(itemId: string): void {
    this.addCarriedItem(itemId);
    this.model.triggerPickup();
  }

  private stopFishingTrip(): void {
    if (!this.fishingTrip) return;
    this.fishingTrip = null;
    this.model.equipToolOrProp(null);
    const gear = this.fishingGear;
    if (!gear) return;
    this.scene.remove(gear.line, gear.bobber);
    gear.line.geometry.dispose();
    gear.line.material.dispose();
    this.fishingGear = null;
  }

  public canTakeDialogueBreak(): boolean {
    return this.canTalkToWorker && this.grounded && this.restBreak === 0 && this.carry.length === 0 &&
      this.energy >= EXHAUSTED && this.food >= STARVING &&
      !this.nav.doorwayAt(this.getFeet(WorkerNPC._p), SLEEP_DOOR_CLEARANCE);
  }

  private canAttendRestMeeting(): boolean {
    return this.canTalkToWorker && this.carry.length === 0 && this.energy >= EXHAUSTED && this.food >= STARVING;
  }

  private atRestMeeting(): boolean {
    if (!this.restMeeting) return false;
    const position = this.restMeeting.position;
    return this.getFeet(WorkerNPC._d).distanceToSquared(position) <= 0.65 ** 2 &&
      this.lineClear(WorkerNPC._d, position);
  }

  public goToRestMeeting(id: number, position: THREE.Vector3): void {
    if (this.restMeeting?.id !== id) this.restMeeting = { id, position };
  }

  public readyForRestMeeting(id: number): boolean {
    return this.restMeeting?.id === id && this.canTakeDialogueBreak() && this.atRestMeeting();
  }

  public cancelMeeting(id: number): void {
    this.cancelRestMeeting(id);
    if (this.fishingTrip?.id === id) this.stopFishingTrip();
  }

  public cancelRestMeeting(id: number): void {
    if (this.restMeeting?.id !== id) return;
    this.restMeeting = null;
    this.stopMeetingRoute();
  }

  private stopMeetingRoute(): void {
    if (!this.routingMeeting) return;
    this.routingMeeting = false;
    this.clearPath();
  }

  public takeDialogueBreak(partner: number, agreementId?: number): void {
    if (agreementId !== undefined) this.cancelRestMeeting(agreementId);
    this.activity = 'rest';
    this.startRestBreak();
    this.dialogueRestPartner = partner;
    this.activeRestAgreement = agreementId ?? null;
  }

  public observeEvent(event: SemanticEvent): void {
    this.cognition.observe(event);
  }

  public recordConversation(): void {
    this.observeEvent({
      kind: EventKind.Conversation, action: 0, actor: 0, location: this.getFeet(WorkerNPC._p), reward: 0,
    });
  }

  private feedback(action: NpcAction, reward: number, target?: string, kind?: TaskKind): void {
    // FNV-1a gives entity keys a stable 32-bit representation in personal memories.
    let key = target ? 2166136261 : 0;
    if (target) for (let i = 0; i < target.length; i++) key = Math.imul(key ^ target.charCodeAt(i), 16777619);
    const event = this.cognition.outcome(action, reward, this.getFeet(WorkerNPC._p), key >>> 0, kind ? WORK_EVENTS.indexOf(kind) + 1 : 0);
    if (reward > 0 && (action === 'work' || action === 'eat')) this.onSemanticEvent?.(event);
  }

  private failedMeal(notify = true): void {
    this.mealRetry = Math.min(MEAL_RETRY_MAX, MEAL_RETRY * 2 ** this.mealMisses++);
    this.feedback('eat', -0.7);
    if (notify) this.onNoFood?.();
  }

  /** In the middle of something on the spot or on the way to a chest. */
  private get busy(): boolean {
    return this.errand !== null || this.doing > 0 || this.impactIn >= 0 || this.yieldWait >= 0;
  }

  private startRestBreak(): void {
    this.restBreak = this.cognition.restDuration;
    this.dialogueRestPartner = null;
    this.outing = null;
    this.dwell = 0;
    this.target = null;
    this.aim = null;
  }

  /** Next place to walk to within the activity's area. */
  private pickSpot(hour: number): void {
    const work = this.activity === 'work';
    const feet = this.getFeet(new THREE.Vector3());
    const resting = this.activity === 'rest';
    if (this.activity === 'leisure' && !this.isSwimming && this.planLeisure(feet, hour)) return;
    if (resting && !this.isSwimming) {
      if (!this.grounded) return;
      const shelter = this.places?.raining() && !this.places.sheltered(feet) ? this.shelterSpot() : null;
      if (shelter) {
        this.setTrip(shelter, null, 0.9, LEISURE_SPEED);
        this.outing = 'rest';
        return;
      }
      const aside = this.asideFromChest(feet);
      if (aside) {
        this.setTrip(aside, null, 0.9, LEISURE_SPEED);
        this.outing = 'rest';
        return;
      }
      if (!this.nav.doorwayAt(feet, SLEEP_DOOR_CLEARANCE)) {
        this.startRestBreak();
        return;
      }
    }
    const centre = work ? this.workCenter : resting ? feet : this.home;
    const r = work ? WORK_RADIUS : this.activity === 'rest' ? 2 : LEISURE_RADIUS;
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * r;
    const spot = this.nav.snap(centre.x + Math.cos(a) * d, centre.z + Math.sin(a) * d, centre.y);
    // Not walkable, or the top of a bed / table / well: try again on the next think
    if (!spot || Math.abs(spot.y - centre.y) > 0.6) return;
    this.setTrip(new THREE.Vector3(spot.x, spot.y, spot.z), null, 0.5, work ? WORK_SPEED : LEISURE_SPEED);
    this.outing = this.activity === 'rest' || this.activity === 'leisure' ? this.activity : null;
    this.leisurePlan = { kind: 'stroll', look: null, friend: null, sit: false };
    this.dwell = work ? 5 + Math.random() * 5 : this.activity === 'rest' ? 8 + Math.random() * 8 : 3 + Math.random() * 7;
    this.stoopTimer = 0.6;
  }

  /** A place to sit down out of the way when standing at a chest. */
  private asideFromChest(feet: THREE.Vector3): THREE.Vector3 | null {
    const chest = this.findChest?.(feet);
    if (!chest || Math.abs(chest.y - feet.y) > SAME_FLOOR || Math.hypot(feet.x - chest.x, feet.z - chest.z) >= CHEST_CLEARANCE) return null;
    const outward = Math.atan2(feet.z - chest.z, feet.x - chest.x);
    for (let i = 0; i < 6; i++) {
      const angle = outward + (Math.random() - 0.5) * (1 + i);
      const distance = CHEST_CLEARANCE + 1.5 + Math.random() * 4;
      const spot = this.nav.snap(chest.x + Math.cos(angle) * distance, chest.z + Math.sin(angle) * distance, feet.y);
      if (spot && Math.abs(spot.y - feet.y) < 0.6 && !this.nav.doorwayAt(spot, SLEEP_DOOR_CLEARANCE)) return new THREE.Vector3(spot.x, spot.y, spot.z);
    }
    return null;
  }

  private setTrip(target: THREE.Vector3, aim: THREE.Vector3 | null, reach: number, speed = WORK_SPEED): void {
    this.target = target;
    this.aim = aim;
    this.reach = reach;
    this.targetSpeed = speed;
    this.routeTime = 0;
    this.noRouteTime = 0;
  }

  private walkToTask(task: FarmTask): void {
    const field = task.fieldId !== undefined;
    const reachesField = (spot: Point) => this.lineClear(spot, task.pos);
    const snapped = this.nav.snap(task.stand.x, task.stand.z, task.stand.y);
    const spot = snapped && (!field || reachesField(snapped))
      ? snapped : this.nav.nearestWalkable(task.stand, 3, field ? reachesField : undefined);
    if (field && !spot) {
      this.dropTask(true);
      this.target = null;
      this.aim = null;
      return;
    }
    const target = spot ? new THREE.Vector3(spot.x, spot.y, spot.z) : task.stand.clone();
    this.setTrip(target, task.pos, task.reach);
  }

  /** Starts a trip to the nearest chest; false when the farm has none. */
  private goToChest(errand: WorkerErrand): boolean {
    const chest = this.findChest?.(this.getFeet(WorkerNPC._p));
    if (!chest) {
      // No chest: the yield goes straight to the player's backpack
      if (errand === 'deliver') this.unload();
      return false;
    }
    this.errand = errand;
    this.meals = 0;
    this.dwell = 0;
    // Where to stand by it: found once per chest (a ground search is too slow to repeat every trip)
    const key = `${chest.x.toFixed(1)},${chest.z.toFixed(1)}`;
    let stand = CHEST_STANDS.get(key);
    if (stand === undefined) {
      const spot = this.nav.nearestWalkable(chest, 3);
      stand = spot ? new THREE.Vector3(spot.x, spot.y, spot.z) : null;
      CHEST_STANDS.set(key, stand);
    }
    this.setTrip(stand ? stand.clone() : chest.clone(), chest.clone(), CHEST_REACH);
    return true;
  }

  /** Arrived at the chest. */
  private startErrand(): void {
    // Learn about seed stocks only during a real visit to the chest.
    if (this.board?.store.hasChest) {
      this.cognition.player.seeds = this.board.hasPlantingSeeds === false ? this.cognition.minute + 180 : 0;
    }
    this.model.triggerPickup();
    if (this.errand === 'eat') {
      const store = this.board?.store;
      const dish = store && DISH_ORDER.find((d) => store.count(d) > 0);
      if (dish && store?.take(dish, 1)) this.pendingMeal = dish;
      else if (store?.take(EMERGENCY_SNACK, 1)) this.pendingMeal = EMERGENCY_SNACK;
      if (!this.pendingMeal) {
        this.endErrand();
        this.failedMeal();
        return;
      }
      this.doing = MEAL_TIME;
    } else {
      this.doing = CHEST_TIME;
    }
    // Anything carried goes in right away (whatever the trip was for)
    this.unload();
  }

  private pendingMeal: string | null = null;

  private consumeMeal(meal: string): void {
    const food = meal === EMERGENCY_SNACK ? APPLE_FOOD : DISH_FOOD[meal] ?? 30;
    this.food = Math.min(100, this.food + food);
    this.mealMisses = 0;
    this.feedback('eat', food / 80, meal);
    this.pendingMeal = null;
  }

  /** Done at the chest. */
  private finishErrand(): void {
    const errand = this.errand;
    if (errand === 'eat' && this.pendingMeal) {
      this.consumeMeal(this.pendingMeal);
      this.releasePromise();
      this.meals++;
      // Still hungry after a small dish: one more, if there is one (the others need theirs too)
      const more = this.food < HUNGRY && this.meals < 3 && this.board ? DISH_ORDER.find((d) => this.board!.store.count(d) > 0) : undefined;
      if (more && this.board!.store.take(more, 1)) {
        this.pendingMeal = more;
        this.doing = MEAL_TIME;
        this.model.triggerPickup();
        return;
      }
    }
    this.errand = null;
    if (errand === 'fetch' && this.task) {
      this.seeds = this.board?.takeSeeds() ?? null;
      if (this.seeds) {
        this.showCarry();
        this.walkToTask(this.task);
      } else {
        this.dropTask(false, -0.35);
      }
      return;
    }
    this.dwell = 1 + Math.random();
  }

  private endErrand(): void {
    if (this.errand === 'eat' && this.pendingMeal) {
      // Interrupted mid-meal: it was eaten anyway
      this.consumeMeal(this.pendingMeal);
    }
    if (this.errand) {
      this.errand = null;
      this.doing = 0;
      this.target = null;
      this.aim = null;
    }
  }

  /** Puts what it carries into the store (the backpack without a chest). */
  private unload(): void {
    if (this.carry.length && this.board) this.board.store.put(this.carry);
    this.carry = [];
    this.showCarry();
  }

  /** The trip failed (no way there): the job or the errand is dropped. */
  private giveUpTrip(): void {
    if (this.task && this.gatherT >= 0) {
      // An apple it could not get to: the job ends with what it has picked up
      this.target = null;
      this.aim = null;
      this.finishNatureTask(this.task);
      return;
    }
    if (this.errand) {
      // Can't reach the chest: hand over what it carries anyway, and try again later
      if (this.errand === 'deliver') this.unload();
      if (this.errand === 'eat') this.failedMeal(false);
      this.errand = null;
      if (this.task) this.dropTask(true);
    } else if (this.task) {
      this.dropTask(true);
    }
    if (this.outing) {
      this.feedback(this.outing, -0.6);
      this.outing = null;
    }
    this.target = null;
    this.aim = null;
    this.dwell = 0;
  }

  private startTask(task: FarmTask): void {
    if (!this.board?.isValid(task, !!this.seeds)) {
      this.dropTask();
      return;
    }
    if (task.kind === 'chop' || task.kind === 'mine' || task.apple) {
      // An apple tree is shaken with bare hands (a shove at the trunk), no tool
      this.model.equipToolOrProp(task.apple ? null : task.kind === 'mine' ? 'pickaxe' : 'axe');
      this.swingTimer = 0.4;
      this.doing = 1;
      return;
    }
    this.doing = TASK_TIME[task.kind] / this.paceAt(task.kind);
    if (task.kind === 'water') {
      this.model.equipToolOrProp('watering_can');
      this.model.triggerWatering(Math.min(this.doing, 6));
    } else {
      this.model.triggerPickup();
    }
  }

  /** Doing the job / errand on the spot. */
  private updateDoing(dt: number): void {
    if (this.errand) {
      this.doing -= dt;
      if (this.doing <= 0) {
        this.doing = 0;
        this.finishErrand();
      }
      return;
    }
    const task = this.task;
    if (!task) {
      this.doing = 0;
      this.impactIn = -1;
      this.yieldWait = -1;
      this.gatherT = -1;
      return;
    }
    if (task.kind === 'chop' || task.kind === 'mine' || task.apple) {
      this.updateSwinging(dt, task);
      return;
    }
    this.doing -= dt;
    // Planting: bend down now and then
    if (task.kind === 'plant' && this.doing > 1 && (this.doing % 2.5) < dt) this.model.triggerPickup();
    if (this.doing <= 0) this.finishTask();
  }

  /** Adds to what it carries (one entry per item). */
  private addCarry(items: Items): void {
    for (const it of items) {
      let amount = it.amount;
      if (it.itemId === EMERGENCY_SNACK && !this.hasSnack && amount >= 1) {
        this.hasSnack = true;
        amount--;
      }
      if (amount <= 0) continue;
      const have = this.carry.find((c) => c.itemId === it.itemId);
      if (have) have.amount += amount;
      else this.carry.push({ itemId: it.itemId, amount });
    }
    if (this.carry.length) this.showCarry();
  }

  private updateSwinging(dt: number, task: FarmTask): void {
    if (this.gatherT >= 0) {
      // The apples are down: picks up what lies in reach, then walks to the ones that rolled away
      this.gatherT += dt;
      this.gatherTick -= dt;
      if (this.gatherTick > 0) return;
      this.gatherTick = 1.1;
      const board = this.board;
      if (!board) return this.finishNatureTask(task);
      const feet = this.getFeet(WorkerNPC._p);
      const n = board.gatherApples(feet, APPLE_REACH, () => this.model.group.position, (items) => this.addCarry(items));
      if (n) {
        this.model.triggerPickup();
        return;
      }
      const next = this.gatherT < APPLE_GATHER_MAX ? board.nearestApple(task, feet) : null;
      if (next) {
        const spot = this.nav.snap(next.x, next.z, next.y);
        this.setTrip(spot ? new THREE.Vector3(spot.x, spot.y, spot.z) : next.clone(), next, APPLE_REACH * 0.7);
        return;
      }
      // Nothing left in sight once they had time to roll to a stop: done
      if (this.gatherT > APPLE_SETTLE) this.finishNatureTask(task);
      return;
    }
    if (this.yieldWait >= 0) {
      // The tree is down: wait for its top to settle (the wood comes through the sink)
      this.yieldWait -= dt;
      if (this.yieldWait < 0 || this.carry.length) this.finishNatureTask(task);
      return;
    }
    if (this.impactIn >= 0) {
      this.impactIn -= dt;
      if (this.impactIn >= 0) return;
      const feet = this.getFeet(WorkerNPC._p);
      const dir = WorkerNPC._d.set(task.pos.x - feet.x, 0, task.pos.z - feet.z);
      if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
      dir.normalize();
      const res = this.board?.strike(task, dir.clone(), (items) => this.addCarry(items)) ?? 'gone';
      if (res === 'gone') {
        this.feedback('work', -0.15, task.key, task.kind);
        this.finishNatureTask(task);
      } else if (res === 'felled' && task.apple) {
        this.jobsDone++;
        this.feedback('work', 0.85, task.key, task.kind);
        this.model.equipToolOrProp(null);
        this.gatherT = 0;
        this.gatherTick = APPLE_FIRST_SWEEP;
      } else if (res === 'felled') {
        this.jobsDone++;
        this.feedback('work', 0.85, task.key, task.kind);
        if (task.kind === 'chop' && !this.carry.length) this.yieldWait = YIELD_WAIT;
        else this.finishNatureTask(task);
      }
      return;
    }
    this.swingTimer -= dt;
    if (this.swingTimer > 0) return;
    if (this.board?.applesFalling(task)) {
      this.swingTimer = 0.3;
      return;
    }
    this.swingTimer = SWING_INTERVAL / this.paceAt(task.kind);
    const feet = this.getFeet(WorkerNPC._p);
    this.model.setFacingAngleInstant(Math.atan2(task.pos.x - feet.x, task.pos.z - feet.z));
    if (task.kind === 'chop') this.model.triggerAxeSwing();
    else this.model.triggerMineSwing();
    if (!task.apple) audioEngine.at(feet).playAxeSwing();
    this.impactIn = IMPACT_DELAY;
  }

  private finishNatureTask(task: FarmTask): void {
    this.board?.finish(task, this.id);
    this.task = null;
    this.doing = 0;
    this.impactIn = -1;
    this.yieldWait = -1;
    this.gatherT = -1;
    this.model.equipToolOrProp(null);
    this.showCarry();
    this.dwell = 0.8 + Math.random();
    this.stoopTimer = Infinity;
  }

  private finishTask(): void {
    const task = this.task;
    this.doing = 0;
    this.task = null;
    if (task?.kind === 'water') this.model.equipToolOrProp(null);
    if (task && this.board) {
      const got: Items = [];
      const ok = this.board.complete(task, this.id, this.seeds, got);
      this.feedback('work', ok ? 0.85 : -0.15, task.key, task.kind);
      if (ok) {
        this.jobsDone++;
        if (task.kind === 'plant') this.seeds = null;
      }
      this.carry.push(...got);
      // Seeds it did not sow go back with the next unload
      if (this.seeds) {
        this.carry.push(this.seeds);
        this.seeds = null;
      }
    }
    this.showCarry();
    // A short breath before the next job
    this.dwell = 2 + Math.random() * 2;
    this.stoopTimer = Infinity;
  }

  /** Lets go of the current job (`unreachable`: don't pick it again for a while). */
  private dropTask(unreachable = false, reward = unreachable ? -0.8 : 0): void {
    if (this.seeds) {
      this.carry.push(this.seeds);
      this.seeds = null;
    }
    if (this.errand === 'fetch') {
      this.errand = null;
      this.target = null;
      this.aim = null;
    }
    if (!this.task) {
      this.showCarry();
      return;
    }
    const kind = this.task.kind;
    if (reward) this.feedback('work', reward, this.task.key, kind);
    if (kind === 'water' || kind === 'chop' || kind === 'mine' || this.task.apple) this.model.equipToolOrProp(null);
    this.gatherT = -1;
    // A felled tree still drops its wood into the worker's arms when its top lands
    this.board?.release(this.task, this.id, unreachable);
    this.task = null;
    this.doing = 0;
    this.impactIn = -1;
    this.yieldWait = -1;
    this.showCarry();
  }

  /** The box in its arms while it carries something. */
  private showCarry(): void {
    const load = this.carry[0]?.itemId ?? this.seeds?.itemId;
    this.carryMesh.visible = !!load && !this.asleep;
    if (!load) return;
    this.carryMesh.material = load === 'wood' ? CARRY_MAT.wood : load === 'stone' || load.endsWith('_ore') ? CARRY_MAT.stone : load.endsWith('_seed') || load.endsWith('_seeds') ? CARRY_MAT.seeds : CARRY_MAT.crate;
  }

  /** Changes which jobs it takes; drops the current one if it no longer fits. */
  public setRole(role: WorkerRole): void {
    if (this.role === role) return;
    this.role = role;
    if (this.task && role !== 'all' && role !== this.task.kind) {
      this.dropTask();
      this.target = null;
      this.aim = null;
    }
  }

  private goToBed(): void {
    this.activity = 'toBed';
    this.stopFishingTrip();
    this.restBreak = 0;
    this.dialogueRestPartner = null;
    this.activeRestAgreement = null;
    this.outing = null;
    this.retreatingToSleep = false;
    // The day's yield is dropped off on the way (no carrying it to bed)
    this.unload();
    this.dwell = 0;
    this.bedApproach = 0;
    this.walkToBedApproach();
  }

  private walkToBedApproach(): void {
    const p = (this.bedApproach > 0 ? this.bed?.alternatives?.[this.bedApproach - 1] : this.bed?.stand) ?? this.home;
    this.setTrip(new THREE.Vector3(p.x, p.y, p.z), null, this.bed ? 0.32 : 0.5);
    this.clearPath();
  }

  protected planRoute(feet: THREE.Vector3, goal: THREE.Vector3) {
    if (!this.errand && this.task?.fieldId !== undefined && !this.lineClear(feet, goal)) {
      return this.nav.findPath(feet, goal, this.planNodes, this.planSamples, FIELD_DOOR_SEARCH, false, true);
    }
    if (this.activity !== 'toBed' || !this.bed || this.retreatingToSleep) return super.planRoute(feet, goal);
    // A bed can be just across a wall while the entrance is at the other end of the house.
    return this.nav.findPath(feet, goal, this.planNodes, this.planSamples, BED_DOOR_SEARCH, true);
  }

  private updateBedTrip(feet: THREE.Vector3, close: boolean, expired: boolean): boolean {
    const target = this.target!;
    if (close && !this.crossingDoor && this.lineClear(feet, target) &&
        !this.nav.doorBetween(feet, target, 'opening')) {
      if (this.bed && !this.retreatingToSleep) {
        // The approach must also be on the mattress side of any adjacent wall.
        const bedFloor = { x: this.bed.lie.x, y: this.bed.stand.y, z: this.bed.lie.z };
        if (this.lineClear(feet, bedFloor, 1.2)) {
          this.wakeStand = target.clone();
          this.fallAsleep(true);
          return true;
        }
        expired ||= this.routeTime >= NO_ROUTE_GIVE_UP;
      } else if (!this.nav.doorwayAt(feet, SLEEP_DOOR_CLEARANCE)) {
        if (this.bed) {
          this.retreatingToSleep = false;
          this.walkToBedApproach();
        } else {
          this.fallAsleep(false);
          return true;
        }
      } else {
        expired = true;
      }
    }
    if (!expired) return false;

    const doorway = this.nav.doorwayAt(feet, SLEEP_DOOR_CLEARANCE);
    this.bedApproach = (this.bedApproach + 1) % (1 + (this.bed?.alternatives?.length ?? 0));
    if (doorway && !this.isSwimming) {
      const clear = this.nav.doorwayEscape(feet, doorway, SLEEP_DOOR_CLEARANCE);
      if (clear) {
        this.setTrip(clear, null, 0.2);
        this.clearPath();
        this.retreatingToSleep = true;
        return false;
      }
    }
    // The house may become reachable when another villager moves or the building changes.
    // Retry while awake instead of treating the last reachable grid cell as a sleeping spot.
    this.retreatingToSleep = false;
    this.walkToBedApproach();
    return false;
  }

  /** Lies down: in the bed when it reached it (`inBed`), otherwise where it stands. */
  private fallAsleep(inBed: boolean): void {
    this.activity = 'sleep';
    this.target = null;
    this.aim = null;
    this.speed = 0;
    this.clearPath();
    this.carryMesh.visible = false;
    this.sleepingInBed = inBed && !!this.bed;
    const g = this.model.group;
    if (this.sleepingInBed && this.bed) {
      this.placeAt({ x: this.bed.lie.x, y: this.bed.stand.y, z: this.bed.lie.z });
      g.position.copy(this.bed.lie);
      this.model.setFacingAngleInstant(this.bed.yaw);
    } else {
      const f = this.getFeet(WorkerNPC._p);
      g.position.set(f.x, f.y + 0.14, f.z);
    }
    g.rotation.x = -Math.PI / 2;
    this.zzz.visible = true;
    this.tag.sprite.visible = false;
    this.model.faceAnimation.asleep = true;
    this.sleepPoseTime = 0;
  }

  private wakeUp(): void {
    this.bedOnLoad = false;
    this.activity = 'leisure';
    this.napping = false;
    this.model.group.rotation.x = 0;
    this.zzz.visible = false;
    this.model.faceAnimation.asleep = false;
    if (this.sleepingInBed && this.bed) this.placeAt(this.wakeStand ?? this.bed.stand);
    this.wakeStand = null;
    this.sleepingInBed = false;
    this.target = null;
    this.dwell = 1 + Math.random() * 2;
  }

  private updateSleeping(dt: number): void {
    const g = this.model.group;
    // Head end of the lying body: the model's up axis now points along the yaw
    const yaw = this.sleepingInBed && this.bed ? this.bed.yaw : g.rotation.y;
    this.zzzPhase += dt;
    const rise = (this.zzzPhase * 0.35) % 1;
    this.zzz.position.set(g.position.x - Math.sin(yaw) * 0.7, g.position.y + 0.45 + rise * 0.6, g.position.z - Math.cos(yaw) * 0.7);
    this.zzz.material.opacity = Math.sin(rise * Math.PI);
    // Blend into the idle pose, then hold it still (a sleeper doesn't sway)
    if (this.sleepPoseTime < SLEEP_POSE_BLEND) {
      this.sleepPoseTime += dt;
      this.animate(dt, 0, this.sleepingInBed && this.bed ? this.bed.yaw : null, false);
    }
  }

  /**
   * The player slept `hours`: the worker spends them in bed (if it is the night) and gets the
   * energy back.
   */
  public fastForward(hours: number, hour: number): void {
    this.stopFishingTrip();
    this.restBreak = 0;
    this.dialogueRestPartner = null;
    this.activeRestAgreement = null;
    this.model.restingOnGround = false;
    this.dropTask();
    this.endErrand();
    this.unload();
    if (this.activity !== 'sleep') {
      if (this.bed) this.placeAt(this.bed.stand);
      else {
        const doorway = this.nav.doorwayAt(this.home, SLEEP_DOOR_CLEARANCE);
        const spot = doorway ? this.nav.doorwayEscape(this.home, doorway, SLEEP_DOOR_CLEARANCE) : this.home;
        if (!spot) {
          this.goToBed();
          return;
        }
        this.placeAt(spot);
      }
      this.fallAsleep(true);
    }
    this.energy = Math.min(100, this.energy + ENERGY_RATE.sleep * (this.sleepingInBed ? 1 : GROUND_SLEEP) * hours);
    this.food = Math.max(0, this.food + HUNGER_RATE.sleep * hours);
    this.cognition.advance(hours, 'sleep');
    this.thinkTimer = 0;
    this.think(hour);
  }

  /** A loaded save had it asleep: lies down on the spot until its bed is found (setBed). */
  public restoreAsleep(): void {
    this.dropTask();
    if (this.nav.doorwayAt(this.getFeet(WorkerNPC._p), SLEEP_DOOR_CLEARANCE)) this.goToBed();
    else this.fallAsleep(false);
    this.bedOnLoad = true;
  }

  /** A loaded save: what it was carrying. */
  public restoreCarry(items: Items): void {
    this.carry = items.filter((i) => i && typeof i.itemId === 'string' && i.amount > 0);
    this.showCarry();
  }

  /** The bed was removed or reassigned: wake up if lying in it. */
  public setBed(bed: BedSpot | null): void {
    if (this.bed?.key === bed?.key) return;
    if (bed && this.bedOnLoad && !this.sleepingInBed) {
      // Restored from a save: straight into its bed
      this.bedOnLoad = false;
      this.bed = bed;
      this.placeAt(bed.stand);
      this.fallAsleep(true);
      return;
    }
    // Wake from the old bed first (it steps out beside that one)
    if (this.activity === 'sleep' && this.sleepingInBed) this.wakeUp();
    this.bed = bed;
    if (this.activity === 'toBed') this.goToBed();
  }

  /** Leaving the farm: what it carries goes into the store. */
  public dispose(returnItems = true): void {
    this.stopFishingTrip();
    this.dropTask();
    this.endErrand();
    if (returnItems) {
      if (this.hasSnack) {
        this.addCarriedItem(EMERGENCY_SNACK);
        this.hasSnack = false;
      }
      this.unload();
    }
    this.scene.remove(this.model.group, this.zzz, this.tag.sprite);
    this.zzz.material.dispose();
    this.tag.dispose();
    this.disposeBody();
    this.setDebug(false);
  }
}

import * as THREE from 'three';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { GridNavigator } from '../navigation/GridNavigator';
import { BuiltPiece, BuildingPieceType } from '../building/types/BuildingTypes';
import { worldSettings } from '../world/WorldSettings';
import { AgreementBook, gameMinute, type AgreementSave } from './dialogue/AgreementBook';
import { t } from '../i18n/i18n';
import { TKey } from '../i18n/en';
import { DoorControl } from './NPCAgent';
import type { NpcAnimationView } from './NpcAnimationView';
import { BedSpot, CHEST_STANDS, HUNGRY, WorkerActivity, WorkerErrand, WorkerNPC } from './WorkerNPC';
import { Items, TaskBoard, TaskKind, WORKER_ROLES, WorkerRole } from './TaskBoard';
import type { LeisureKind, LeisurePlaces } from './LeisurePlaces';
import type { CognitionSave } from './cognition/CognitiveCore';
import { SemanticEventBus } from './cognition/SemanticEventBus';

export const MAX_WORKERS = 30;
/** Coins a new farmhand costs to hire (the first ones come with the farm). */
export const WORKER_HIRE_COST = 40;

/** A farmhand in a world save. */
export interface WorkerSaveData {
  /** Name / colour slot. */
  slot: number;
  role: WorkerRole;
  energy: number;
  jobsDone: number;
  /** Feet position. */
  pos: [number, number, number];
  home: [number, number, number];
  asleep: boolean;
  /** Satiety 0..100 (older saves: none, full). */
  food?: number;
  /** What it was taking to a chest. */
  carry?: Items;
  /** Bed it slept in ("pieceId:slot"); it gets the same one back while it stands. */
  bed: string | null;
  cognition?: CognitionSave;
  trust?: [number, number][];
  snack?: boolean;
}

/** One row of the workers panel. */
export interface WorkerView {
  id: number;
  name: string;
  tint: number;
  energy: number;
  /** Satiety 0..100. */
  food: number;
  role: WorkerRole;
  activity: WorkerActivity;
  /** What it is doing, ready to show ("watering a field"). */
  doing: string;
  jobsDone: number;
  hasBed: boolean;
  /** The job it likes most. */
  favorite: TaskKind;
  /** What its mood is, when it is worth mentioning. */
  mood?: { cross: boolean; text: string };
}

const LOD_NEAR = 30;
const LOD_MID = 60;
const INTERACTION_RADIUS = 6;
const VIEW_MARGIN = 1.5;
/** Bed list refresh (s): beds are built and removed rarely. */
const BED_REFRESH = 4;
/** "No food in the chests" is said at most this often (ms). */
const NO_FOOD_NOTICE = 180000;
const DECISIONS_PER_FRAME = 4;

const TINTS = [0xffd9b0, 0xc8f0c0, 0xf0c8e0, 0xc0d8ff, 0xfff0a0, 0xe0c8ff, 0xb8f0f0, 0xffc8c0, 0xd8d8d8, 0xf8e0c8];

/** Width of the mattress (m) and the sleeping slots across it, per bed type. */
const BED_SLOTS: Partial<Record<BuildingPieceType, { width: number; slots: number[] }>> = {
  [BuildingPieceType.FURN_BED_SINGLE]: { width: 1.0, slots: [0] },
  [BuildingPieceType.FURN_BED_DOUBLE]: { width: 1.6, slots: [-0.4, 0.4] },
};
/**
 * Lying body: the model's origin is the middle of the 1.5 m body, so it goes this far from the bed
 * centre toward the footboard (+Z; the head ~0.55 m from it then rests on the pillow at -0.75), at
 * this height above the piece origin (m). Furniture origins sit at the middle of their box: beds
 * are 1 m tall, so the floor is 0.5 m below it and the blanket ~0.58 m above the floor.
 */
const LIE_CENTER_Z = -0.15;
const LIE_HEIGHT = 0.2;
const BED_HALF_HEIGHT = 0.5;

interface WorkerUpdateState {
  pending: number;
  interval: number;
  nextUpdate: number;
  inView: boolean;
  from: THREE.Vector3;
  to: THREE.Vector3;
  displayed: THREE.Vector3;
  blendDuration: number;
  blendElapsed: number;
}

/**
 * Spawning, bed assignment and simulation scheduling for the farmhands.
 * Workers accumulate elapsed time, and share a budget of one path search per frame.
 */
export class WorkerManager {
  public readonly workers: WorkerNPC[] = [];

  private plannedThisFrame = false;
  private decisionsLeft = DECISIONS_PER_FRAME;
  private firstWorker = 0;
  private readonly events = new SemanticEventBus();
  public readonly agreements = new AgreementBook();
  private agreementTimer = 0;
  private nextId = 0;
  private simulationTime = 0;
  private bedTimer = 0;
  /** When a save was loaded: beds are looked for often for a while after it. */
  private loadedAt = -Infinity;
  /** Frames until the navigation cache is dropped after a load (physics queries only see new colliders after a step). */
  private navResetIn = 0;
  private readonly updates: WorkerUpdateState[] = [];
  private spotCache = new Map<string, BedSpot>();
  private noFoodAt = -Infinity;
  /** Nearest storage chest to a point (set by the engine); null without chests. */
  public findChest: ((from: THREE.Vector3) => THREE.Vector3 | null) | null = null;
  /** Fires, shores and roofs to spend free time at (set by the settlement). */
  public places: LeisurePlaces | null = null;
  /** Messages for the player (hungry workers with nothing to eat, broken promises). */
  public onNotify: ((text: string) => void) | null = null;
  public onJobDone: ((worker: WorkerNPC, listener: THREE.Vector3) => void) | null = null;
  private readonly gate = (): boolean => {
    if (this.plannedThisFrame) return false;
    this.plannedThisFrame = true;
    return true;
  };
  private readonly allowDecision = (): boolean => {
    if (this.decisionsLeft <= 0) return false;
    this.decisionsLeft--;
    return true;
  };

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly scene: THREE.Scene,
    private readonly nav: GridNavigator,
    private readonly doors: DoorControl | null,
    private readonly getPieces: () => BuiltPiece[],
    private readonly groundHeight: (x: number, z: number) => number,
    /** Farm jobs; null keeps workers pottering around the work area. */
    public readonly board: TaskBoard | null,
    /** Default work area centre (the fields). */
    public workCenter: THREE.Vector3
  ) {}

  /** A new worker near `pos` (ground level); null at the cap. */
  public spawn(pos: THREE.Vector3, slot?: number): WorkerNPC | null {
    if (this.workers.length >= MAX_WORKERS) return null;
    // First free name / colour slot (names stay unique after someone leaves)
    const used = new Set(this.workers.map((x) => x.slot));
    let i = slot !== undefined && Number.isInteger(slot) && slot >= 0 && slot < MAX_WORKERS && !used.has(slot) ? slot : 0;
    while (used.has(i)) i++;
    const p = pos.clone();
    if (slot === undefined) p.y = this.groundHeight(p.x, p.z);
    const spot = this.nav.snap(p.x, p.z, p.y);
    if (spot) p.set(spot.x, spot.y, spot.z);
    const w = new WorkerNPC(this.physics, this.scene, this.nav, p, t(`worker.name${i}` as TKey), this.doors, TINTS[i % TINTS.length], i / MAX_WORKERS, this.nextId++, i);
    w.workCenter = this.workCenter.clone();
    w.board = this.board;
    w.planGate = this.gate;
    w.decisionGate = this.allowDecision;
    w.onSemanticEvent = (event) => this.events.emit(w, event, this.workers);
    w.onRestAgreementDone = (id) => this.agreements.complete(id, w, this.workers);
    w.findChest = (from) => this.findChest?.(from) ?? null;
    w.peers = () => this.workers;
    w.places = this.places;
    w.onPromiseBroken = () => this.onNotify?.(t('worker.promiseBroken', { name: w.name }));
    w.onNoFood = () => {
      const now = performance.now();
      if (now - this.noFoodAt < NO_FOOD_NOTICE) return;
      this.noFoodAt = now;
      this.onNotify?.(t('worker.noFood', { name: w.name }));
    };
    this.workers.push(w);
    this.updates.push({
      pending: 0, interval: 0, nextUpdate: 0, inView: true,
      from: new THREE.Vector3(), to: new THREE.Vector3(), displayed: new THREE.Vector3(),
      blendDuration: 0, blendElapsed: 0,
    });
    this.bedTimer = 0;
    return w;
  }

  public remove(w: WorkerNPC, returnItems = true): void {
    const i = this.workers.indexOf(w);
    if (i < 0) return;
    this.agreements.workerRemoved(w, this.workers);
    for (const worker of this.workers) worker.forgetTrust(w.slot);
    w.dispose(returnItems);
    this.workers.splice(i, 1);
    this.updates.splice(i, 1);
    this.bedTimer = 0;
  }

  public update(dt: number, player: THREE.Vector3, animationView: NpcAnimationView | null = null): void {
    this.plannedThisFrame = false;
    this.decisionsLeft = DECISIONS_PER_FRAME;
    this.events.beginFrame();
    this.simulationTime += dt;
    this.board?.update(dt);
    if (this.navResetIn > 0 && --this.navResetIn === 0) {
      this.nav.reset();
      this.spotCache.clear();
      CHEST_STANDS.clear();
      this.bedTimer = 0;
    }
    this.bedTimer -= dt;
    if (this.bedTimer <= 0) {
      this.bedTimer = performance.now() - this.loadedAt < 10000 ? 0.5 : BED_REFRESH;
      this.assignBeds();
    }
    const hour = worldSettings.timeOfDay;
    const sph = worldSettings.secondsPerHour;
    const workerCount = this.workers.length;
    for (let j = 0; j < workerCount; j++) {
      const i = (this.firstWorker + j) % workerCount;
      const w = this.workers[i];
      this.updateWorker(w, this.updates[i], dt, player, hour, sph, animationView);
    }
    // Rotate access to the shared budgets when many workers are due during the same frame.
    if (workerCount) this.firstWorker = (this.firstWorker + 1) % workerCount;
    this.events.flush(this.workers);
    this.agreementTimer -= dt;
    if (this.agreementTimer <= 0) {
      this.agreementTimer = 0.5;
      this.agreements.advance(gameMinute(worldSettings.day, hour), this.workers);
    }
  }

  private updateWorker(
    worker: WorkerNPC, state: WorkerUpdateState, dt: number, player: THREE.Vector3,
    hour: number, secondsPerHour: number, view: NpcAnimationView | null,
  ): void {
    const position = worker.model.group.position;
    // Bed assignment and fast-forward can move a worker outside its scheduled update.
    if (state.blendDuration > 0 && !position.equals(state.displayed)) state.blendDuration = 0;
    const simulatedPosition = state.blendDuration > 0 ? state.to : position;
    const distanceSq = (simulatedPosition.x - player.x) ** 2 + (simulatedPosition.z - player.z) ** 2;
    const near = distanceSq < LOD_NEAR ** 2;
    const far = distanceSq >= LOD_MID ** 2;
    const inView = view?.isWorkerInView(simulatedPosition, state.inView ? VIEW_MARGIN : 0) ?? true;
    const enteringView = inView && !state.inView;
    state.inView = inView;
    let interval = 0;
    if (!worker.talking && distanceSq >= INTERACTION_RADIUS ** 2) {
      if (!inView) interval = far || worker.asleep ? 1 / 6 : near ? 1 / 15 : 1 / 10;
      else if (worker.asleep) interval = near ? 1 / 30 : 1 / 10;
      else if (!near) interval = far ? 1 / 15 : 1 / 30;
    }

    state.pending += dt;
    const now = this.simulationTime;
    const faster = interval < state.interval;
    if (interval !== state.interval && interval > 0) {
      // Stable phase per slot, independent of frame rate and the order workers were hired.
      const phase = (worker.slot * 7 % MAX_WORKERS) / MAX_WORKERS;
      state.nextUpdate = (Math.floor(now / interval - phase) + 1 + phase) * interval;
    }
    state.interval = interval;
    if (state.pending > 0 && (interval === 0 || faster || enteringView || now + 1e-6 >= state.nextUpdate)) {
      const step = Math.min(state.pending, 0.25);
      const displayed = state.from.copy(position);
      position.copy(simulatedPosition);
      const wasAsleep = worker.asleep;
      worker.animationView = view;
      worker.cognitiveLod = near && (inView || distanceSq < INTERACTION_RADIUS ** 2) ? 'near' : far ? 'far' : 'mid';
      const jobsDone = worker.jobsDone;
      worker.update(step, player, hour, secondsPerHour > 0 ? step / secondsPerHour : 0);
      if (near && worker.jobsDone > jobsDone) this.onJobDone?.(worker, player);
      state.pending -= step;
      if (interval > 0 && now + 1e-6 >= state.nextUpdate) {
        state.nextUpdate += (Math.floor(Math.max(0, now - state.nextUpdate) / interval) + 1) * interval;
      }
      state.blendDuration = inView && !enteringView && interval > 0 && !wasAsleep && !worker.asleep &&
        displayed.distanceToSquared(position) < 4 && !displayed.equals(position) ? interval : 0;
      state.blendElapsed = 0;
      if (state.blendDuration > 0) state.to.copy(position);
    } else if (!inView && state.blendDuration > 0) {
      position.copy(state.to);
      state.blendDuration = 0;
    }

    if (state.blendDuration > 0) {
      position.lerpVectors(state.from, state.to, Math.min(1, state.blendElapsed / state.blendDuration));
      state.displayed.copy(position);
      state.blendElapsed += dt;
      worker.updateTagPosition();
    }
  }

  /** The player slept: everyone spends the hours in bed. */
  public fastForward(seconds: number): void {
    const sph = worldSettings.secondsPerHour;
    if (sph <= 0) return;
    this.assignBeds();
    for (const w of this.workers) w.fastForward(seconds / sph, worldSettings.timeOfDay);
  }

  public nearest(pos: THREE.Vector3, reach: number, eligible?: (worker: WorkerNPC) => boolean): WorkerNPC | null {
    let best: WorkerNPC | null = null;
    let bestD = reach;
    for (const w of this.workers) {
      const p = w.model.group.position;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d < bestD && Math.abs(p.y - pos.y) < 2.5 && (!eligible || eligible(w))) {
        bestD = d;
        best = w;
      }
    }
    return best;
  }

  public serialize(): WorkerSaveData[] {
    const r = (v: number) => +v.toFixed(2);
    return this.workers.map((w) => {
      const f = w.getFeet();
      return {
        slot: w.slot,
        role: w.role,
        energy: r(w.energy),
        food: r(w.food),
        carry: w.carry.length ? w.carry.map((c) => ({ ...c })) : undefined,
        jobsDone: w.jobsDone,
        pos: [r(f.x), r(f.y), r(f.z)],
        home: [r(w.home.x), r(w.home.y), r(w.home.z)],
        asleep: w.asleep,
        bed: w.bed?.key ?? null,
        cognition: w.cognition.serialize(),
        trust: w.serializeTrust(),
        snack: w.hasSnack || undefined,
      };
    });
  }

  /** Replaces the crew with the saved one (buildings must be loaded first, for the beds). */
  public deserialize(data: WorkerSaveData[], agreements?: AgreementSave): void {
    for (const w of [...this.workers]) this.remove(w, false);
    this.events.clear();
    this.agreements.restore(agreements);
    this.agreementTimer = 0;
    this.firstWorker = 0;
    const sleepers: WorkerNPC[] = [];
    for (const d of data.slice(0, MAX_WORKERS)) {
      const w = this.spawn(new THREE.Vector3(...d.pos), d.slot);
      if (!w) continue;
      if (d.asleep) sleepers.push(w);
      w.home.set(...d.home);
      w.energy = THREE.MathUtils.clamp(d.energy, 0, 100);
      w.food = THREE.MathUtils.clamp(d.food ?? 90, 0, 100);
      if (Array.isArray(d.carry)) w.restoreCarry(d.carry);
      w.jobsDone = d.jobsDone ?? 0;
      if (d.cognition) w.cognition.restore(d.cognition);
      w.restoreTrust(d.trust);
      w.hasSnack = d.snack === true;
      w.setRole(WORKER_ROLES.includes(d.role) ? d.role : 'all');
      w.preferredBed = d.bed;
    }
    // Sleepers lie down where they were saved and move into their bed as soon as it is found
    // (no walk there in the dark after loading)
    for (const w of sleepers) w.restoreAsleep();
    this.assignBeds();
    this.bedTimer = 0.5;
    this.loadedAt = performance.now();
    this.navResetIn = 3;
  }

  /** Rows for the workers panel. */
  public snapshot(): WorkerView[] {
    return this.workers.map((w) => ({
      id: w.id,
      name: w.name,
      tint: TINTS[w.slot % TINTS.length],
      energy: Math.round(w.energy),
      food: Math.round(w.food),
      role: w.role,
      activity: w.activity,
      doing: this.doingText(w),
      jobsDone: w.jobsDone,
      hasBed: !!w.bed,
      favorite: w.cognition.favoriteJob,
      mood: this.moodText(w),
    }));
  }

  public byId(id: number): WorkerNPC | null {
    return this.workers.find((w) => w.id === id) ?? null;
  }

  public get cognitiveEventStats() {
    return this.events.stats;
  }

  private moodText(w: WorkerNPC): WorkerView['mood'] {
    if (w.asleep) return undefined;
    const { grumpy, cheerful, reason } = w.mood;
    if (!grumpy) return cheerful ? { cross: false, text: t('worker.mood.cheerful') } : undefined;
    const quarrel = reason === 'quarrel' ? w.cognition.temper.lastQuarrel(w.cognition.minute) : undefined;
    const other = quarrel && this.workers.find((one) => one.slot === quarrel.slot);
    return { cross: true, text: reason !== 'quarrel' ? t(`worker.mood.${reason}`) :
      other ? t('worker.mood.quarrel', { name: other.name }) : t('worker.mood.none') };
  }

  /** What it is doing, ready to show ("watering a field", "having a meal"). */
  public doingText(w: WorkerNPC): string {
    if (w.isFishing) return t('worker.act.fishing');
    if (w.eatingApple) return t('worker.errand.apple');
    if (w.errand) return t(ERRAND_KEY[w.errand]);
    if (w.task && w.activity === 'work') return t(TASK_KEY[w.task.kind]);
    if (w.leisureKind && w.leisureKind !== 'stroll' && w.food >= HUNGRY) {
      return t(LEISURE_KEY[w.leisureKind], { name: w.leisureFriend ?? '' });
    }
    if (w.activity !== 'sleep' && w.food < HUNGRY) return t('worker.act.hungry', { activity: t(ACTIVITY_KEY[w.activity]) });
    return t(ACTIVITY_KEY[w.activity]);
  }

  /** "Petro · watering only · energy 72% · watering" */
  public status(w: WorkerNPC): string {
    return t('worker.status', { name: w.name, role: t(ROLE_KEY[w.role]), energy: Math.round(w.energy), activity: this.doingText(w) });
  }

  /** Next role in the list (talking to a worker); returns it. */
  public cycleRole(w: WorkerNPC): WorkerRole {
    const role = WORKER_ROLES[(WORKER_ROLES.indexOf(w.role) + 1) % WORKER_ROLES.length];
    w.setRole(role);
    return role;
  }

  public roleLabel(role: WorkerRole): string {
    return t(ROLE_KEY[role]);
  }

  public setDebug(on: boolean): void {
    for (const w of this.workers) w.setDebug(on);
  }

  // ---------------------------------------------------------------- beds

  /** Keeps workers in the beds they have while those stand; gives free ones to the rest, nearest first. */
  private assignBeds(): void {
    const spots: BedSpot[] = [];
    const live = new Set<string>();
    for (const piece of this.getPieces()) {
      const cfg = BED_SLOTS[piece.type];
      if (!cfg || piece.isConfirmed === false) continue;
      for (let s = 0; s < cfg.slots.length; s++) {
        const key = `${piece.id}:${s}`;
        live.add(key);
        let spot = this.spotCache.get(key);
        if (!spot || spot.lie.distanceToSquared(this.lieOf(piece, cfg.slots[s])) > 0.01) {
          spot = this.makeSpot(piece, key, cfg.width, cfg.slots[s]) ?? undefined;
          if (spot) this.spotCache.set(key, spot);
        }
        if (spot) spots.push(spot);
      }
    }
    for (const k of this.spotCache.keys()) if (!live.has(k)) this.spotCache.delete(k);

    const taken = new Set<string>();
    for (const w of this.workers) {
      if (w.bed && live.has(w.bed.key)) taken.add(w.bed.key);
      else if (w.bed) w.setBed(null);
    }
    // A loaded worker gets the bed it had back
    for (const w of this.workers) {
      const want = w.preferredBed;
      if (!want) continue;
      if (w.bed) {
        w.preferredBed = null;
        continue;
      }
      // Kept until that bed turns up (a loading world builds its pieces over a few frames)
      const spot = spots.find((s) => s.key === want);
      if (spot && !taken.has(spot.key)) {
        w.preferredBed = null;
        taken.add(spot.key);
        w.setBed(spot);
      }
    }
    for (const w of this.workers) {
      if (w.bed || w.preferredBed) continue;
      let best: BedSpot | null = null;
      let bestD = Infinity;
      for (const s of spots) {
        if (taken.has(s.key)) continue;
        const d = s.lie.distanceToSquared(w.home);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best) {
        taken.add(best.key);
        w.setBed(best);
      }
    }
  }

  private lieOf(piece: BuiltPiece, slotX: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(slotX, LIE_HEIGHT, LIE_CENTER_Z).applyQuaternion(piece.quaternion).add(piece.position);
  }

  private makeSpot(piece: BuiltPiece, key: string, width: number, slotX: number): BedSpot | null {
    const head = new THREE.Vector3(0, 0, -1).applyQuaternion(piece.quaternion);
    const yaw = Math.atan2(-head.x, -head.z);
    // Step out on the side of the slot (either side for a single bed), by the middle of the bed
    const side = slotX < 0 ? -1 : 1;
    const approaches: BedSpot['stand'][] = [];
    const sideOffset = width / 2 + 0.45;
    for (const [x, z] of [[side * sideOffset, 0.2], [-side * sideOffset, 0.2], [slotX, 1.5]]) {
      const p = new THREE.Vector3(x, 0, z).applyQuaternion(piece.quaternion).add(piece.position);
      p.y = piece.position.y - BED_HALF_HEIGHT;
      const y = this.nav.routeHeight(p.x, p.z, p.y, p.x, p.z, undefined, true);
      if (Math.abs(y - p.y) <= 0.35) approaches.push({ x: p.x, y, z: p.z });
    }
    const [stand, ...alternatives] = approaches;
    if (!stand) return null;
    return { key, lie: this.lieOf(piece, slotX), yaw, stand, alternatives };
  }
}

const ACTIVITY_KEY: Record<WorkerActivity, TKey> = {
  work: 'worker.act.work',
  rest: 'worker.act.rest',
  leisure: 'worker.act.leisure',
  toBed: 'worker.act.toBed',
  sleep: 'worker.act.sleep',
};

const LEISURE_KEY: Record<Exclude<LeisureKind, 'stroll'>, TKey> = {
  friend: 'worker.leisure.friend',
  fire: 'worker.leisure.fire',
  water: 'worker.leisure.water',
  shelter: 'worker.leisure.shelter',
};

const ROLE_KEY: Record<WorkerRole, TKey> = {
  all: 'worker.role.all',
  water: 'worker.role.water',
  harvest: 'worker.role.harvest',
  plant: 'worker.role.plant',
  chop: 'worker.role.chop',
  mine: 'worker.role.mine',
  off: 'worker.role.off',
};

const TASK_KEY: Record<TaskKind, TKey> = {
  water: 'worker.task.water',
  harvest: 'worker.task.harvest',
  plant: 'worker.task.plant',
  chop: 'worker.task.chop',
  mine: 'worker.task.mine',
};

const ERRAND_KEY: Record<WorkerErrand, TKey> = {
  fetch: 'worker.errand.fetch',
  deliver: 'worker.errand.deliver',
  eat: 'worker.errand.eat',
};

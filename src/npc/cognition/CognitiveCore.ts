import { CognitiveMemory, EventKind, isMemorySave, WORK_EVENTS, type MemorySave, type Point, type SemanticEvent } from './CognitiveMemory';
import { dayShift, jobTastes, rapport, skillFrom, type JobKind } from './Individuality';
import { isTemperSave, Temper, type Mood, type QuarrelCause, type TemperSave } from './Temper';
import type { LeisureKind } from '../LeisurePlaces';

export const TRAITS = [
  'diligence', 'ambition', 'persistence', 'orderliness', 'patience', 'responsibility',
  'comfortSeeking', 'caution', 'sensitivity', 'prudence', 'calmness', 'resilience',
  'playfulness', 'curiosity', 'sociability', 'openness', 'energy', 'spontaneity',
  'appetite', 'selfControl', 'adaptability', 'confidence', 'optimism', 'independence',
] as const;

export const NEEDS = ['comfort', 'social', 'fun', 'rest', 'curiosity', 'purpose'] as const;
type Need = typeof NEEDS[number];
export type Trait = typeof TRAITS[number];
export const ACTIONS = ['work', 'rest', 'leisure', 'eat'] as const;
export type NpcAction = typeof ACTIONS[number];
export type CognitiveLod = 'near' | 'mid' | 'far';
export const DECISION_INTERVAL: Record<CognitiveLod, number> = { near: 0.5, mid: 1, far: 2 };

interface DecisionContext {
  food: number;
  energy: number;
  canWork: boolean;
  canEat: boolean;
  /** 0..1: how much this hour belongs to the person rather than to the farm. */
  offHours?: number;
}

export interface CognitionSave {
  version: 1;
  minutes: number;
  needs: number[];
  preferences: number[];
  traits?: number[];
  lastAction: NpcAction | null;
  memory: MemorySave;
  player?: { version: 1; trust: number; next: number; promise: number; seeds: number; news: number };
  /** Jobs done well, by kind (WORK_EVENTS order). */
  jobs?: number[];
  temper?: TemperSave;
  speech?: { version: 1; tact: number; variants: [number, number][]; apologies: [number, number][] };
}

interface UtilityContext extends DecisionContext {
  needs: Record<Need, number>;
  workDrive: number;
  comfortDrive: number;
  leisureDrive: number;
  appetite: number;
}

const ACTION_REGISTRY: Record<NpcAction, { available: (c: DecisionContext) => boolean; score: (c: UtilityContext) => number }> = {
  work: {
    available: (c) => c.canWork,
    score: (c) => 0.28 + 0.45 * c.workDrive + 0.18 * c.needs.purpose - 0.36 * (1 - c.energy / 100),
  },
  rest: {
    available: () => true,
    score: (c) => 0.06 + 0.63 * (1 - c.energy / 100) + 0.18 * c.needs.rest +
      0.13 * c.needs.comfort + 0.2 * c.comfortDrive +
      severeFatigue(c.energy) * (0.2 + c.comfortDrive),
  },
  leisure: {
    available: () => true,
    score: (c) => 0.1 + 0.27 * c.leisureDrive + 0.19 * c.needs.fun + 0.13 * c.needs.curiosity + 0.14 * c.needs.social +
      0.34 * restlessness(c.needs) + 0.42 * (c.offHours ?? 0),
  },
  eat: {
    available: (c) => c.canEat && c.food < 40,
    score: (c) => (0.68 + 0.6 * (1 - c.food / 40) + 0.16 * c.appetite + 0.6 * clamp(1 - c.food / 30)) *
      (1 - severeFatigue(c.energy) * c.comfortDrive * 0.85),
  },
};

/** Watching the same work every day only satisfies curiosity so far. */
const FAMILIAR = 0.35;

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const severeFatigue = (energy: number) => clamp((45 - energy) / 30);
/** Free time put off for long enough starts to outweigh even a job the person likes. */
const restlessness = (n: Record<Need, number>) => clamp((0.4 * n.fun + 0.3 * n.social + 0.3 * n.curiosity - 0.55) / 0.45);

/** What a finished outing does for the needs behind it. */
const LEISURE_RELIEF: Record<LeisureKind, Partial<Record<Need, number>>> = {
  friend: { social: 0.4, fun: 0.3 },
  fire: { comfort: 0.45, fun: 0.3, social: 0.1 },
  water: { curiosity: 0.5, fun: 0.25, comfort: 0.1 },
  shelter: { comfort: 0.15, fun: 0.1 },
  stroll: { fun: 0.15, curiosity: 0.12 },
};
/** Trust lost when the player's promise runs out. */
const BROKEN_PROMISE = -10;
const JOBS_LIMIT = 1_000_000;
const valuesIn = (value: unknown, size: number, min: number, max: number): value is number[] =>
  Array.isArray(value) && value.length === size && value.every((v) => typeof v === 'number' && v >= min && v <= max);

function validSpeech(s: CognitionSave['speech']): boolean {
  if (s === undefined) return true;
  return !!s && s.version === 1 && Number.isInteger(s.tact) && Math.abs(s.tact) <= 12 &&
    Array.isArray(s.variants) && s.variants.length <= 150 &&
    s.variants.every((pair) => Array.isArray(pair) && pair.length === 2 &&
      Number.isInteger(pair[0]) && pair[0] > 0 && pair[0] <= 150 &&
      Number.isInteger(pair[1]) && pair[1] >= 0 && pair[1] <= 2) &&
    new Set(s.variants.map(([id]) => id)).size === s.variants.length &&
    Array.isArray(s.apologies) && s.apologies.length <= 30 &&
    s.apologies.every((entry) => Array.isArray(entry) && entry.length === 2 &&
      Number.isInteger(entry[0]) && entry[0] >= 0 && entry[0] < 30 &&
      Number.isFinite(entry[1]) && entry[1] >= 0 && entry[1] <= 0xffffffff + 360) &&
    new Set(s.apologies.map(([slot]) => slot)).size === s.apologies.length;
}

function validPlayer(p: CognitionSave['player']): boolean {
  return p === undefined || !!p && p.version === 1 && Number.isInteger(p.trust) && Math.abs(p.trust) <= 100 &&
    [p.next, p.promise, p.seeds, p.news].every((n) => Number.isFinite(n) && n >= 0 && n <= 0xffffffff + 1440);
}

export function isCognitionSave(value: unknown): value is CognitionSave {
  if (!value || typeof value !== 'object') return false;
  const save = value as Partial<CognitionSave>;
  return save.version === 1 && validPlayer(save.player) && validSpeech(save.speech) && typeof save.minutes === 'number' && save.minutes >= 0 && save.minutes <= 0xffffffff &&
    valuesIn(save.needs, NEEDS.length, 0, 1) && valuesIn(save.preferences, ACTIONS.length, -0.35, 0.35) &&
    (save.traits === undefined || valuesIn(save.traits, TRAITS.length, 0, 1)) &&
    (save.jobs === undefined || valuesIn(save.jobs, WORK_EVENTS.length, 0, JOBS_LIMIT) && save.jobs.every(Number.isInteger)) &&
    (save.temper === undefined || isTemperSave(save.temper)) &&
    (save.lastAction === null || ACTIONS.includes(save.lastAction!)) && isMemorySave(save.memory);
}

/** Stable identity is the worker's persistent slot. No locale strings or random runtime state seed it. */
export function personalityFor(slot: number): Float32Array {
  let seed = Math.imul(slot + 1, 0x9e3779b9) >>> 0;
  const traits = new Float32Array(TRAITS.length);
  for (let i = 0; i < traits.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    traits[i] = (seed >>> 0) / 0x100000000;
  }
  return traits;
}

function summarizeTraits(t: Float32Array) {
  const mean = (a: number, b: number) => t.subarray(a, b).reduce((sum, v) => sum + v, 0) / (b - a);
  return {
    workDrive: (t[0] + mean(0, 6)) / 2,
    comfortDrive: (t[6] + mean(6, 12)) / 2,
    leisureDrive: (t[12] + mean(12, 18)) / 2,
    appetite: (t[18] + 1 - t[19]) / 2,
    learningRate: 0.12 + 0.18 * (t[20] + t[21] + t[22]) / 3,
    inertia: 0.04 + 0.07 * (t[2] + t[23]) / 2,
    tastes: jobTastes((name) => t[TRAITS.indexOf(name)]),
    dayShift: dayShift((name) => t[TRAITS.indexOf(name)]),
  };
}

export class CognitiveCore {
  public readonly memory = new CognitiveMemory();
  public readonly traits: Float32Array;
  public readonly initialFood: number;
  public readonly initialEnergy: number;
  private readonly needs: Record<Need, number>;
  private readonly preferences = new Float64Array(ACTIONS.length);
  private readonly scores = new Float64Array(ACTIONS.length).fill(-Infinity);
  private personality: ReturnType<typeof summarizeTraits>;
  public readonly temper: Temper;
  private customTraits = false;
  private readonly jobs = new Array<number>(WORK_EVENTS.length).fill(0);
  private minutes = 0;
  public readonly player: NonNullable<CognitionSave['player']> = {
    version: 1, trust: 0, next: 0, promise: 0, seeds: 0, news: 0,
  };

  public changePlayerTrust(delta: number): void {
    this.player.trust = Math.max(-100, Math.min(100, this.player.trust + delta));
  }

  public get minute(): number { return this.minutes; }
  private lastAction: NpcAction | null = null;
  private lastOutcome: { action: NpcAction; reward: number } | null = null;

  constructor(private readonly slot: number) {
    const t = this.traits = personalityFor(slot);
    this.personality = summarizeTraits(t);
    this.temper = new Temper(t);
    this.initialFood = 80 + 20 * (1 - this.personality.appetite);
    this.initialEnergy = 70 + 25 * t[16];
    this.needs = {
      comfort: t[6] * 0.25, social: t[14] * 0.25, fun: t[12] * 0.25,
      rest: t[8] * 0.25, curiosity: t[13] * 0.25, purpose: t[1] * 0.25,
    };
  }

  public setNeed(need: Need, deficit: number): void {
    if (Number.isFinite(deficit)) this.needs[need] = clamp(deficit);
  }

  public satisfyNeeds(): void {
    for (const need of NEEDS) this.needs[need] = 0;
  }

  public setTrait(trait: Trait, value: number): void {
    if (!Number.isFinite(value)) return;
    this.traits[TRAITS.indexOf(trait)] = clamp(value);
    this.personality = summarizeTraits(this.traits);
    this.customTraits = true;
  }

  public resetTraits(): void {
    this.traits.set(personalityFor(this.slot));
    this.personality = summarizeTraits(this.traits);
    this.customTraits = false;
  }

  public setPreference(action: NpcAction, value: number): void {
    if (Number.isFinite(value)) this.preferences[ACTIONS.indexOf(action)] = clamp(value, -0.35, 0.35);
  }

  /** Time passes; true when the player let a promise to this person run out. */
  public advance(hours: number, activity: 'work' | 'rest' | 'leisure' | 'toBed' | 'sleep'): boolean {
    if (hours <= 0) return false;
    this.minutes = Math.min(0xffffffff, this.minutes + hours * 60);
    this.temper.advance(hours, activity === 'sleep');
    let broken = false;
    if (this.player.promise && this.minutes >= this.player.promise) {
      this.player.promise = 0;
      // Nobody can hand a sleeper anything: that one is forgotten rather than held against the player.
      broken = activity !== 'sleep';
      if (broken) {
        this.changePlayerTrust(BROKEN_PROMISE);
        this.temper.broken = this.minutes;
      }
    }
    const n = this.needs;
    const t = this.traits;
    n.comfort = clamp(n.comfort + hours * (activity === 'rest' || activity === 'sleep' ? -0.16 : 0.03 + 0.05 * t[6]));
    n.social = clamp(n.social + hours * (0.02 + 0.05 * t[14]));
    n.fun = clamp(n.fun + hours * (activity === 'leisure' ? -0.13 : 0.03 + 0.05 * t[12]));
    n.rest = clamp(n.rest + hours * (activity === 'rest' || activity === 'sleep' ? -0.20 : 0.04 + 0.05 * t[8]));
    n.curiosity = clamp(n.curiosity + hours * (activity === 'leisure' ? -0.12 : 0.02 + 0.045 * t[13]));
    n.purpose = clamp(n.purpose + hours * (activity === 'work' ? -0.05 : 0.025 + 0.05 * t[1]));
    return broken;
  }

  /** -1 (least liked) .. 1 (favourite). */
  public jobTaste(kind: JobKind): number {
    return this.personality.tastes[WORK_EVENTS.indexOf(kind)];
  }

  /** 0..1, grows with every job done well. */
  public jobSkill(kind: JobKind): number {
    return skillFrom(this.jobs[WORK_EVENTS.indexOf(kind)]);
  }

  public get favoriteJob(): JobKind {
    const { tastes } = this.personality;
    return WORK_EVENTS[tastes.indexOf(Math.max(...tastes))];
  }

  /** Job detail code (1..5) of the job it likes least. */
  public get leastLiked(): number {
    const { tastes } = this.personality;
    return tastes.indexOf(Math.min(...tastes)) + 1;
  }

  public moodFor(food: number, energy: number, raining = false): Mood {
    return this.temper.mood({ food, energy, raining, social: this.needs.social, minute: this.minutes });
  }

  /** Something the person would like from the player right now. `role` is its trade ('all' takes whatever comes). */
  public whim(role: JobKind | 'all' | 'off'): 'job' | 'company' | undefined {
    if (this.minutes < this.temper.whim) return undefined;
    if (role === 'all' ? this.temper.weariness > 0.55 : role !== 'off' && this.jobTaste(role) < -0.2 && this.temper.weariness > 0.35) return 'job';
    return this.needs.social > 0.6 && this.traits[14] + this.traits[17] > 1.05 ? 'company' : undefined;
  }

  /** Not on speaking terms with this person. */
  public quarrelWith(slot: number) {
    return this.temper.quarrelWith(slot, this.minutes);
  }

  /** `cooling` is how long it takes before an apology comes to mind (min). */
  public fellOut(slot: number, cause: QuarrelCause, cooling: number): void {
    this.temper.fellOut(slot, cause, this.minutes);
    this.temper.stir(0.3);
    this.apologies.set(slot, this.minutes + cooling);
  }

  /** Lets the anger go right away: the next chance to make up is as good as any. */
  public softened(slot: number): void {
    if (this.temper.quarrelWith(slot, this.minutes)) this.apologies.set(slot, this.minutes);
  }

  public madeUp(slot: number): void {
    this.temper.madeUp(slot);
    this.temper.stir(-0.25);
    this.apologies.delete(slot);
  }

  /** Hours this person's day is shifted by against the farm's. */
  public get dayShift(): number {
    return this.personality.dayShift;
  }

  /** -1..1 before the two have any history. */
  public rapportWith(other: CognitiveCore): number {
    return rapport(this.traits, other.traits);
  }

  /** How much this person feels like spending free time that way right now. */
  public leisureAppeal(kind: LeisureKind, cosy = false): number {
    const n = this.needs;
    const t = this.traits;
    switch (kind) {
      case 'friend': return 0.6 * n.social + 0.35 * t[14];
      case 'fire': return 0.45 * n.comfort + 0.3 * t[6] + (cosy ? 0.3 : 0);
      case 'water': return 0.5 * n.curiosity + 0.25 * t[13] + 0.15 * t[10];
      case 'shelter': return 2;
      default: return 0.18 + 0.2 * t[12] + 0.1 * n.fun;
    }
  }

  /** An outing went as planned. */
  public enjoyed(kind: LeisureKind): void {
    for (const need of NEEDS) this.needs[need] = clamp(this.needs[need] - (LEISURE_RELIEF[kind][need] ?? 0));
    this.temper.relaxed();
  }

  public get restDuration(): number {
    return 7 + 6 * this.personality.comfortDrive;
  }

  public decide(context: DecisionContext): NpcAction {
    const utility = { ...context, needs: this.needs, ...this.personality };
    let best: NpcAction = 'rest';
    let high = -Infinity;
    for (let i = 0; i < ACTIONS.length; i++) {
      const action = ACTIONS[i];
      const entry = ACTION_REGISTRY[action];
      const score = entry.available(context) ? entry.score(utility) + this.preferences[i] +
        (action === this.lastAction ? this.personality.inertia : 0) : -Infinity;
      this.scores[i] = score;
      if (score > high) {
        best = action;
        high = score;
      }
    }
    this.lastAction = best;
    return best;
  }

  public outcome(action: NpcAction, reward: number, location: Point, target?: number, detail?: number): SemanticEvent {
    const index = ACTIONS.indexOf(action);
    reward = clamp(reward, -1, 1);
    const job = action === 'work' && detail !== undefined ? WORK_EVENTS[detail - 1] : undefined;
    let felt = reward;
    if (job && reward > 0) {
      // The same finished job pleases one person more than another.
      felt = reward * (0.6 + 0.35 * this.jobTaste(job));
      this.jobs[detail! - 1] = Math.min(JOBS_LIMIT, this.jobs[detail! - 1] + 1);
      this.temper.worked(this.jobTaste(job));
    }
    // An empty chest says nothing about whether eating is a good idea.
    if (action !== 'eat' || reward > 0) {
      this.preferences[index] += this.personality.learningRate * (0.35 * felt - this.preferences[index]);
    }
    this.lastOutcome = { action, reward };
    if (action === 'work' && reward > 0) this.needs.purpose = clamp(this.needs.purpose - 0.2 * felt);
    const event = { kind: EventKind.Outcome, action: index + 1, actor: this.slot + 1, location, reward, target, detail };
    this.memory.record(event, this.minutes, false);
    return event;
  }

  public observe(event: SemanticEvent): void {
    this.memory.record(event, this.minutes, true);
    const n = this.needs;
    if (event.kind === EventKind.Conversation) n.social = clamp(n.social - 0.25);
    else n.curiosity = Math.max(Math.min(n.curiosity, FAMILIAR), n.curiosity - 0.04);
  }

  private tact = 0;
  private readonly variants = new Map<number, number>();
  private readonly apologies = new Map<number, number>();

  public nextPhrasing(intent: number): number {
    const previous = this.variants.get(intent);
    const choice = previous === undefined ? (this.slot * 7 + intent + Math.floor(this.traits[13] * 3)) % 3 : (previous + 1) % 3;
    this.variants.set(intent, choice);
    return choice;
  }

  public owesApology(slot: number): boolean {
    return this.apologies.has(slot);
  }

  public offended(slot: number): void {
    this.apologies.set(slot, this.minutes);
    this.tact = Math.min(12, this.tact + 2);
  }

  public canReconcile(slot: number): boolean {
    return this.minutes >= (this.apologies.get(slot) ?? Infinity);
  }

  public postponeApology(slot: number): void {
    if (this.apologies.has(slot)) this.apologies.set(slot, this.minutes + 360);
  }

  public clearConflict(slot: number): void {
    this.apologies.delete(slot);
  }

  public jokeWelcomed(): void {
    this.tact = Math.max(-12, this.tact - 1);
  }

  public get speechProfile() {
    return {
      polite: clamp(this.traits[4] * 0.5 + this.traits[8] * 0.5 + this.tact / 40),
      direct: clamp(this.traits[21] * 0.6 + this.traits[23] * 0.4 - this.tact / 50),
      talkative: (this.traits[14] + this.traits[17]) / 2,
      humor: clamp(this.traits[12] - this.tact / 40),
      expressive: (this.traits[22] + this.traits[17]) / 2,
      favorite: (this.slot + Math.floor(this.traits[13] * 4)) % 4,
    };
  }

  public get dialogueProfile() {
    return {
      id: this.slot + 1, minute: this.minutes, socialNeed: this.needs.social,
      sociability: this.traits[14], openness: this.traits[15], playfulness: clamp(this.traits[12] - this.tact / 40),
      confidence: this.traits[21], comfort: this.personality.comfortDrive,
    };
  }

  public debug(food: number, energy: number) {
    return {
      traits: TRAITS.map((name, i) => ({ name, value: this.traits[i] })),
      customTraits: this.customTraits,
      needs: { hunger: 1 - food / 100, energy: 1 - energy / 100, ...this.needs },
      action: this.lastAction,
      outcome: this.lastOutcome,
      scores: ACTIONS.map((action, i) => ({ action, score: this.scores[i], preference: this.preferences[i] })),
      memory: this.memory.counts,
      recent: this.memory.recent(),
      facts: this.memory.knownFacts(),
      jobs: WORK_EVENTS.map((kind, i) => ({ kind, taste: this.jobTaste(kind), done: this.jobs[i], skill: this.jobSkill(kind) })),
      dayShift: this.dayShift,
    };
  }

  public serialize(): CognitionSave {
    const temper = this.temper.serialize();
    return { version: 1, minutes: this.minutes, player: { ...this.player }, needs: NEEDS.map((n) => this.needs[n]),
      ...(this.customTraits ? { traits: Array.from(this.traits) } : {}),
      ...(this.jobs.some((n) => n > 0) ? { jobs: [...this.jobs] } : {}),
      ...(temper ? { temper } : {}),
      ...(this.tact || this.variants.size || this.apologies.size ? {
        speech: { version: 1 as const, tact: this.tact, variants: [...this.variants], apologies: [...this.apologies] },
      } : {}),
      preferences: Array.from(this.preferences), lastAction: this.lastAction, memory: this.memory.serialize() };
  }

  public restore(value: unknown): boolean {
    if (!isCognitionSave(value)) return false;
    if (value.traits) {
      this.traits.set(value.traits);
      this.personality = summarizeTraits(this.traits);
      this.customTraits = true;
    } else if (this.customTraits) this.resetTraits();
    this.tact = value.speech?.tact ?? 0;
    this.variants.clear();
    this.apologies.clear();
    for (const [id, variant] of value.speech?.variants ?? []) this.variants.set(id, variant);
    for (const [slot, after] of value.speech?.apologies ?? []) if (slot !== this.slot) this.apologies.set(slot, after);
    this.minutes = value.minutes;
    this.temper.restore(value.temper, this.slot);
    Object.assign(this.player, value.player ?? { version: 1, trust: 0, next: 0, promise: 0, seeds: 0, news: 0 });
    NEEDS.forEach((n, i) => { this.needs[n] = value.needs[i]; });
    this.preferences.set(value.preferences);
    this.lastAction = value.lastAction;
    this.lastOutcome = null;
    this.scores.fill(-Infinity);
    this.memory.restore(value.memory);
    // Saves from before skills existed: what the person remembers having done counts as practice.
    const practice = value.jobs ?? this.memory.jobsDoneBy(this.slot + 1, ACTIONS.indexOf('work') + 1);
    this.jobs.forEach((_, i) => { this.jobs[i] = practice[i]; });
    return true;
  }
}

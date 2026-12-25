/** What two people can fall out over (the order is saved). */
export const QUARREL_CAUSES = ['jealous', 'mess', 'idle', 'noise', 'boss', 'gloom', 'mood'] as const;
export type QuarrelCause = typeof QUARREL_CAUSES[number];
export type MoodReason = 'quarrel' | 'promise' | 'hunger' | 'tired' | 'job' | 'rain' | 'lonely' | 'none';

export interface Mood {
  /** -1 (radiant) .. 1 (furious). */
  level: number;
  grumpy: boolean;
  cheerful: boolean;
  /** What weighs on the person most. */
  reason: MoodReason;
}

export interface TemperSave {
  version: 1;
  stirred: number;
  drudgery: number;
  /** Game minutes: the player's last broken promise and last gift, and when the next whim may come (0: never). */
  broken: number;
  gift: number;
  whim: number;
  /** Stories told so far. */
  tales: number;
  quarrels: [slot: number, cause: number, minute: number][];
}

const GRUMPY = 0.18;
const CHEERFUL = -0.2;
/** A quarrel weighs on the mood for this long; the two keep away from each other until they make up or it fades (min). */
const QUARREL_MOOD = 960;
const QUARREL_LASTS = 4320;
const PROMISE_MOOD = 1440;
const GIFT_MOOD = 1440;
const MAX_MINUTE = 0xffffffff + 4320;
const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

export function isTemperSave(value: unknown): value is TemperSave {
  if (!value || typeof value !== 'object') return false;
  const s = value as TemperSave;
  const within = (n: unknown, min: number, max: number) => typeof n === 'number' && n >= min && n <= max;
  return s.version === 1 && within(s.stirred, -1, 1) && within(s.drudgery, 0, 1) &&
    [s.broken, s.gift, s.whim].every((n) => within(n, 0, MAX_MINUTE)) && Number.isInteger(s.tales) && within(s.tales, 0, 1e6) &&
    Array.isArray(s.quarrels) && s.quarrels.length <= 30 && s.quarrels.every((q) => Array.isArray(q) && q.length === 3 &&
      Number.isInteger(q[0]) && within(q[0], 0, 29) && Number.isInteger(q[1]) && within(q[1], 0, QUARREL_CAUSES.length - 1) &&
      within(q[2], 0, MAX_MINUTE));
}

/** The moody side of a person: what upsets it, who it is not talking to, what it craves. */
export class Temper {
  private stirred = 0;
  private drudgery = 0;
  public broken = 0;
  public gift = 0;
  public whim = 0;
  public tales = 0;
  private readonly quarrels = new Map<number, { cause: QuarrelCause; at: number }>();

  /** `traits` is the person's live TRAITS array. */
  constructor(private readonly traits: ArrayLike<number>) {}

  public advance(hours: number, asleep: boolean): void {
    const calm = hours * (asleep ? 0.3 : 0.08 + 0.1 * this.traits[10]);
    this.stirred = Math.sign(this.stirred) * Math.max(0, Math.abs(this.stirred) - calm);
    this.drudgery = clamp(this.drudgery - hours * (asleep ? 0.05 : 0.01));
  }

  /** A passing upset (above zero) or a kindness (below). */
  public stir(change: number): void {
    this.stirred = clamp(this.stirred + change, -1, 1);
  }

  /** `taste` is how much the person likes the job it has just done (-1..1). */
  public worked(taste: number): void {
    this.drudgery = clamp(this.drudgery - taste * (taste < 0 ? 0.06 : 0.1));
  }

  public relaxed(): void {
    this.drudgery = clamp(this.drudgery - 0.12);
    this.stir(-0.1);
  }

  /** 0..1: how sick the person is of the jobs it does not like. */
  public get weariness(): number { return this.drudgery; }

  public mood(c: { food: number; energy: number; social: number; raining: boolean; minute: number }): Mood {
    const t = this.traits;
    const fades = (at: number, span: number) => at ? Math.max(0, 1 - (c.minute - at) / span) : 0;
    const weights: [MoodReason, number][] = [
      ['quarrel', 0.55 * fades(this.lastQuarrel(c.minute)?.at ?? 0, QUARREL_MOOD)],
      ['promise', 0.4 * fades(this.broken, PROMISE_MOOD)],
      ['hunger', c.food < 40 ? 0.1 + 0.5 * (40 - c.food) / 40 : 0],
      ['tired', c.energy < 35 ? 0.3 * (35 - c.energy) / 35 : 0],
      ['job', 0.6 * Math.max(0, this.drudgery - 0.3)],
      ['rain', c.raining ? 0.2 * t[6] : 0],
      ['lonely', c.social > 0.75 ? 0.2 * t[14] : 0],
    ];
    const [reason, most] = weights.reduce((a, b) => b[1] > a[1] ? b : a);
    const upset = weights.reduce((sum, [, weight]) => sum + weight, 0);
    const level = clamp(upset * (0.65 + 0.7 * t[8]) + 0.6 * this.stirred - 0.18 * t[22] - 0.12 * t[10] -
      0.2 * fades(this.gift, GIFT_MOOD), -1, 1);
    return { level, grumpy: level > GRUMPY, cheerful: level < CHEERFUL, reason: most > 0.08 ? reason : 'none' };
  }

  // ------------------------------------------------------------------ quarrels

  public fellOut(slot: number, cause: QuarrelCause, minute: number): void {
    // Minute 0 would read as «never»
    this.quarrels.set(slot, { cause, at: Math.max(1, minute) });
  }

  public madeUp(slot: number): void {
    this.quarrels.delete(slot);
  }

  public quarrelWith(slot: number, minute: number): { cause: QuarrelCause; at: number } | undefined {
    const quarrel = this.quarrels.get(slot);
    if (quarrel && minute - quarrel.at >= QUARREL_LASTS) {
      this.quarrels.delete(slot);
      return undefined;
    }
    return quarrel;
  }

  public lastQuarrel(minute: number): { slot: number; cause: QuarrelCause; at: number } | undefined {
    let last: { slot: number; cause: QuarrelCause; at: number } | undefined;
    for (const slot of [...this.quarrels.keys()]) {
      const quarrel = this.quarrelWith(slot, minute);
      if (quarrel && (!last || quarrel.at > last.at)) last = { slot, ...quarrel };
    }
    return last;
  }

  // -------------------------------------------------------------------- saving

  public serialize(): TemperSave | undefined {
    if (!this.stirred && !this.drudgery && !this.broken && !this.gift && !this.whim && !this.tales && !this.quarrels.size) return undefined;
    return { version: 1, stirred: this.stirred, drudgery: this.drudgery, broken: this.broken, gift: this.gift, whim: this.whim,
      tales: this.tales, quarrels: [...this.quarrels].map(([slot, { cause, at }]) => [slot, QUARREL_CAUSES.indexOf(cause), at]) };
  }

  public restore(save: TemperSave | undefined, self: number): void {
    this.stirred = save?.stirred ?? 0;
    this.drudgery = save?.drudgery ?? 0;
    this.broken = save?.broken ?? 0;
    this.gift = save?.gift ?? 0;
    this.whim = save?.whim ?? 0;
    this.tales = save?.tales ?? 0;
    this.quarrels.clear();
    for (const [slot, cause, at] of save?.quarrels ?? []) if (slot !== self) this.quarrels.set(slot, { cause: QUARREL_CAUSES[cause], at });
  }
}

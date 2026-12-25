import type { WorkerNPC } from '../WorkerNPC';
import type { LeisureKind } from '../LeisurePlaces';
import { ACTIONS } from '../cognition/CognitiveCore';
import { EventKind, WORK_EVENTS } from '../cognition/CognitiveMemory';
import type { Mood, MoodReason, QuarrelCause } from '../cognition/Temper';
import { STORY_COUNT } from './TalkLines';

export type TalkTheme = 'favorite' | 'dislike' | 'mastery' | 'friend' | 'quarrel' | 'promise' | 'gift' | 'moody' |
  'rain' | 'winter' | 'fire' | 'water' | 'morning' | 'evening' | 'story';

/** What a line is about. Everything in it is true of the speaker at that moment. */
export interface TalkSubject {
  theme: TalkTheme;
  /** Job detail code (1..5). */
  job?: number;
  person?: number;
  story?: number;
  /** A story is told in two parts. */
  part?: 0 | 1;
  reason?: MoodReason;
  /** The speaker is an early bird (morning, evening). */
  early?: boolean;
  /** Said to the player it is about (promise, gift). */
  toPlayer?: boolean;
}

export type TalkTone = 'same' | 'other' | 'neutral' | 'curious' | 'laugh' | 'doubt';

/** What everybody can see around the speakers. */
export interface TalkScene {
  hour: number;
  raining: boolean;
  winter: boolean;
  place: LeisureKind | null;
}

const WORK_ACTION = ACTIONS.indexOf('work') + 1;
/** A disagreement needs at least this much difference in character. */
const CLASH = 0.45;
const NEWS_AGE = 1440;

/** Repeatable 0..1: the same conversation always goes the same way. */
export function roll(a: number, b: number): number {
  let x = Math.imul(a + 1, 2654435761) ^ Math.imul(b + 1, 2246822519);
  x = Math.imul(x ^ x >>> 15, 0x85ebca6b);
  return ((x ^ x >>> 13) >>> 0) / 0x100000000;
}

export function moodOf(worker: WorkerNPC, raining = false): Mood {
  return worker.cognition.moodFor(worker.food, worker.energy, raining);
}

const trust = (worker: WorkerNPC, slot: number) => worker.trustFor?.(slot) ?? 0;

export const subjectKey = (s: TalkSubject): string => `${s.theme}/${s.person ?? (s.theme === 'moody' ? s.reason : s.job) ?? ''}`;

/** How warmly `a` feels about `b`: their history and how well they suit each other. */
export function bond(a: WorkerNPC, b: WorkerNPC): number {
  return trust(a, b.slot) + 0.25 * a.cognition.rapportWith(b.cognition);
}

/** The next thing this person has to say; `recent` holds the keys of what it has talked about lately. Undefined when nothing new is left. */
export function pickSubject(worker: WorkerNPC, scene: TalkScene, crew: readonly WorkerNPC[], audience: readonly number[],
  recent: readonly string[], seed: number, toPlayer = false): TalkSubject | undefined {
  const mind = worker.cognition;
  const minute = mind.minute;
  const options: { subject: TalkSubject; weight: number }[] = [];
  const add = (weight: number, subject: TalkSubject) => {
    if (!recent.includes(subjectKey(subject))) options.push({ subject, weight });
  };
  const mood = moodOf(worker, scene.raining);
  if (mood.grumpy && mood.reason !== 'quarrel' && mood.reason !== 'promise') add(0.95, { theme: 'moody', reason: mood.reason, job: mind.leastLiked });
  if (mind.temper.broken && minute - mind.temper.broken < NEWS_AGE) add(1.1, { theme: 'promise', toPlayer });
  if (mind.temper.gift && minute - mind.temper.gift < NEWS_AGE) add(0.9, { theme: 'gift', toPlayer });
  const quarrel = mind.temper.lastQuarrel(minute);
  if (quarrel && !audience.includes(quarrel.slot + 1)) add(1.05, { theme: 'quarrel', person: quarrel.slot + 1 });

  if (scene.raining) add(0.8, { theme: 'rain' });
  else if (scene.winter) add(0.55, { theme: 'winter' });
  if (scene.place === 'fire') add(0.85, { theme: 'fire' });
  if (scene.place === 'water') add(0.85, { theme: 'water' });
  if (scene.hour < 9) add(0.6, { theme: 'morning', early: mind.dayShift <= 0 });
  if (scene.hour >= 19) add(0.6, { theme: 'evening', early: mind.dayShift <= 0 });

  add(0.65, { theme: 'favorite', job: WORK_EVENTS.indexOf(mind.favoriteJob) + 1 });
  add(0.5 + 0.4 * mind.temper.weariness, { theme: 'dislike', job: mind.leastLiked });
  const skills = WORK_EVENTS.map((kind) => mind.jobSkill(kind));
  const best = skills.indexOf(Math.max(...skills));
  if (skills[best] > 0.35) add(0.5, { theme: 'mastery', job: best + 1 });
  let friend: WorkerNPC | undefined;
  for (const other of crew) {
    if (other === worker || audience.includes(other.slot + 1) || trust(worker, other.slot) < 0.08) continue;
    if (!friend || trust(worker, other.slot) > trust(worker, friend.slot)) friend = other;
  }
  if (friend) add(0.65, { theme: 'friend', person: friend.slot + 1 });
  add(0.5 + 0.35 * mind.dialogueProfile.playfulness, nextStory(worker));
  if (!options.length) return undefined;

  return options.reduce((a, b, i) => {
    const score = b.weight * (0.45 + roll(seed, i * 7 + worker.slot));
    return score > a.score ? { subject: b.subject, score } : a;
  }, { subject: options[0].subject, score: -Infinity }).subject;
}

/** Everybody goes through all the stories, each from a different one. */
export function nextStory(worker: WorkerNPC): TalkSubject {
  return { theme: 'story', story: (worker.slot * 5 + worker.cognition.temper.tales) % STORY_COUNT, part: 0 };
}

/** What the listener truly thinks of it. */
export function replyTone(listener: WorkerNPC, s: TalkSubject, scene: TalkScene): TalkTone {
  const mind = listener.cognition;
  const t = mind.traits;
  const lean = (value: number, edge: number): TalkTone => value > edge ? 'same' : value < -edge ? 'other' : 'neutral';
  const job = WORK_EVENTS[(s.job ?? 1) - 1];
  switch (s.theme) {
    case 'favorite': return lean(mind.jobTaste(job), 0.35);
    case 'dislike': return lean(-mind.jobTaste(job), 0.35);
    case 'mastery': return mind.jobSkill(job) > 0.35 ? 'other' : 'same';
    case 'friend':
    case 'quarrel': return lean(trust(listener, s.person! - 1), 0.05);
    case 'moody': return t[14] + t[15] > 0.9 && !moodOf(listener, scene.raining).grumpy ? 'same' : 'other';
    case 'rain': return t[6] > 0.45 ? 'same' : 'other';
    case 'winter': return t[12] < 0.55 ? 'same' : 'other';
    case 'fire': return t[6] > 0.35 ? 'same' : 'other';
    case 'water': return t[13] > 0.35 ? 'same' : 'other';
    case 'morning':
    case 'evening': return (mind.dayShift <= 0) === s.early ? 'same' : 'other';
    case 'story': return s.part === 0 ? 'curious' : t[12] + t[22] > 0.75 ? 'laugh' : 'doubt';
    default: return 'same';
  }
}

/** The best reason `a` has to be cross with `b`, from their characters and what `a` has seen; undefined when there is none. */
export function quarrelCause(a: WorkerNPC, b: WorkerNPC, raining = false): { cause: QuarrelCause; job?: number; strength: number } | undefined {
  const x = a.cognition.traits;
  const y = b.cognition.traits;
  const clashes: { cause: QuarrelCause; job?: number; strength: number }[] = [
    { cause: 'mess', strength: x[3] - y[3] },
    { cause: 'idle', strength: x[0] - y[0] },
    { cause: 'noise', strength: y[12] - x[12] },
    { cause: 'boss', strength: x[23] + y[21] - 1 },
    { cause: 'gloom', strength: x[22] - y[22] },
  ];
  const wanted = WORK_EVENTS.indexOf(a.cognition.favoriteJob) + 1;
  const taken = a.cognition.memory.recent(24).some((e) => e.kind === EventKind.Outcome && e.actor === b.slot + 1 && e.action === WORK_ACTION &&
    e.detail === wanted && a.cognition.minute - e.minute <= 240);
  if (taken) clashes.push({ cause: 'jealous', job: wanted, strength: 0.5 + 0.4 * x[1] });
  const mood = moodOf(a, raining);
  if (mood.grumpy) clashes.push({ cause: 'mood', strength: CLASH + mood.level * 0.4 });
  const worst = clashes.reduce((p, q) => q.strength > p.strength ? q : p);
  return worst.strength >= CLASH ? worst : undefined;
}

/** How close the person is to saying it out loud. */
export function reproachHeat(a: WorkerNPC, b: WorkerNPC, strength: number, luck: number, raining = false): number {
  const t = a.cognition.traits;
  return 0.55 * moodOf(a, raining).level + 0.35 * strength + 0.25 * t[21] - 0.3 * t[4] - 0.5 * trust(a, b.slot) -
    0.2 * a.cognition.rapportWith(b.cognition) + 0.35 * luck;
}

/** Above zero the person answers a reproach with one of its own. */
export function snapHeat(b: WorkerNPC, a: WorkerNPC, luck: number, raining = false): number {
  const t = b.cognition.traits;
  return 0.5 * moodOf(b, raining).level + 0.4 * t[21] + 0.25 * (1 - t[4]) - 0.4 * t[15] - 0.5 * trust(b, a.slot) + 0.3 * luck - 0.1;
}

import { WORK_EVENTS } from './CognitiveMemory';
import type { Trait } from './CognitiveCore';

export type JobKind = typeof WORK_EVENTS[number];
type TraitOf = (name: Trait) => number;

/** The character traits that make each job a pleasure. */
const JOB_TRAITS: Record<JobKind, readonly Trait[]> = {
  water: ['patience', 'calmness', 'orderliness'],
  harvest: ['diligence', 'optimism', 'appetite'],
  plant: ['curiosity', 'responsibility', 'prudence'],
  chop: ['energy', 'confidence', 'spontaneity'],
  mine: ['persistence', 'resilience', 'independence'],
};
/** Jobs after which half of the skill is there. */
const SKILL_HALF = 60;
/** How much earlier / later than the farm's usual day someone may live (h). */
const EARLIEST = -0.75;
const LATEST = 1.25;
/** Traits that decide whether two people click (TRAITS indices: calmness, playfulness..spontaneity without energy). */
const RAPPORT = [10, 12, 13, 14, 15, 17];

const mean = (names: readonly Trait[], trait: TraitOf) => names.reduce((sum, name) => sum + trait(name), 0) / names.length;

/** -1..1 per job (WORK_EVENTS order), relative to the person: everybody has a favourite and a least liked one. */
export function jobTastes(trait: TraitOf): number[] {
  const raw = WORK_EVENTS.map((kind) => mean(JOB_TRAITS[kind], trait));
  const low = Math.min(...raw);
  const span = Math.max(...raw) - low;
  return raw.map((value) => span > 1e-6 ? 2 * (value - low) / span - 1 : 0);
}

/** 0..1 from the number of jobs done. */
export function skillFrom(jobs: number): number {
  return jobs / (jobs + SKILL_HALF);
}

/** Hours the person's day is shifted by: early birds below zero, night owls above. */
export function dayShift(trait: TraitOf): number {
  const early = mean(['energy', 'diligence', 'responsibility'], trait);
  const late = mean(['comfortSeeking', 'spontaneity', 'playfulness'], trait);
  return Math.max(EARLIEST, Math.min(LATEST, (late - early) * 1.8));
}

/** -1..1: how naturally two characters get along before they have any history. */
export function rapport(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const difference = RAPPORT.reduce((sum, i) => sum + Math.abs(a[i] - b[i]), 0) / RAPPORT.length;
  return Math.max(-1, 1 - 3 * difference);
}

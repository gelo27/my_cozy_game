/**
 * How frogs decide when to call (pure logic, no audio). There is no shared timer: a bold frog
 * starts, its neighbours get roused and answer, the chorus swells, the singers tire and drop out
 * one by one. A frog waits for a near neighbour of its kind to finish, warms up with a soft grunt,
 * and hushes (with those around it) when walked up to.
 */
import type { FrogKind } from './FrogSynth';

export interface Singer {
  kind: FrogKind;
  x: number;
  z: number;
  /** Its own character: how readily it starts, how loud it is, how long it lasts. */
  boldness: number;
  loudness: number;
  stamina: number;
  /** A toad's personal beat (s). */
  period: number;
  /** 0..1 how roused it is by the others. */
  arousal: number;
  fatigue: number;
  /** Calls made in the current bout (0 = silent). */
  bout: number;
  resting: boolean;
  due: number;
  busyUntil: number;
  scaredUntil: number;
  deferred: number;
  lastVariant: number;
  seen: number;
}

export interface Call {
  /** Index of a full take, or FULL_TAKES[kind] for the soft warm-up grunt. */
  variant: number;
  /** 0..1 relative to the species volume. */
  volume: number;
}

/** Full takes per species; kinds with a warm-up have one more take after these. */
export const FULL_TAKES: Record<FrogKind, number> = { marsh: 5, tree: 3, toad: 2 };
export const HAS_WARMUP: Record<FrogKind, boolean> = { marsh: true, tree: true, toad: false };

const TRAITS: Record<FrogKind, { gap: number; cost: number; rest: [number, number] }> = {
  marsh: { gap: 1.6, cost: 0.12, rest: [25, 70] },
  tree: { gap: 2.2, cost: 0.18, rest: [28, 75] },
  toad: { gap: 0, cost: 0.04, rest: [8, 28] },
};

export function createSinger(kind: FrogKind, x: number, z: number, now: number, R: () => number): Singer {
  const boldness = 0.25 + R() * 0.75;
  return {
    kind, x, z, boldness,
    loudness: 0.55 + R() * 0.45,
    stamina: 0.7 + R() * 0.7,
    period: 1.35 + R() * 0.95,
    arousal: 0, fatigue: 0, bout: 0, resting: false,
    due: now + 0.5 + R() * 14 * (1.3 - boldness),
    busyUntil: 0, scaredUntil: 0, deferred: 0, lastVariant: -1, seen: now,
  };
}

/** How strongly one frog hears another. */
function hearing(a: Singer, b: Singer): number {
  const d2 = (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  return 1 / (1 + d2 / 196);
}

/**
 * Lets every frog whose time has come call. `play` sounds the call and returns its length (s).
 * `level` 0..1 is how much the night favours singing.
 */
export function stepChorus(
  singers: readonly (Singer | null)[], now: number, level: number, R: () => number,
  play: (singer: Singer, call: Call) => number,
): void {
  for (const s of singers) {
    if (!s) continue;
    const dt = Math.max(0, now - s.seen);
    s.seen = now;
    s.arousal *= Math.exp(-dt / 7);
    s.fatigue *= Math.exp(-dt / 22);
    if (now < s.due) continue;
    if (s.resting) {
      if (s.fatigue > 0.35) {
        s.due = now + 1 + R() * 4;
        continue;
      }
      s.resting = false;
    }
    // Do not shout over a near neighbour of the same kind: wait for the gap and answer then
    if (s.deferred < 2) {
      let busy = 0;
      for (const o of singers) {
        if (o && o !== s && o.kind === s.kind && o.busyUntil > now + 0.15 && hearing(s, o) > 0.45) busy = Math.max(busy, o.busyUntil);
      }
      if (busy > 0 && R() < 0.75) {
        s.deferred++;
        s.due = busy + 0.06 + R() * 0.45;
        continue;
      }
    }
    const traits = TRAITS[s.kind];
    const warmup = s.bout === 0 && HAS_WARMUP[s.kind] && R() < 0.7;
    let variant = FULL_TAKES[s.kind];
    if (!warmup) {
      // Never the same take twice in a row
      variant = Math.floor(R() * (FULL_TAKES[s.kind] - (s.lastVariant < 0 ? 0 : 1)));
      if (s.lastVariant >= 0 && variant >= s.lastVariant) variant++;
      s.lastVariant = variant;
    }
    // A bout starts timidly and opens up
    const swell = warmup ? 0.45 : Math.min(1, 0.65 + 0.15 * s.bout);
    const length = play(s, { variant, volume: s.loudness * swell * (0.85 + R() * 0.3) });
    s.busyUntil = now + length;
    s.deferred = 0;
    s.bout++;
    s.fatigue += warmup ? traits.cost * 0.3 : traits.cost;

    const eager = 0.45 + 0.55 * level;
    if (s.fatigue > s.stamina || R() < 0.3 * (1 - s.arousal) ** 3) {
      // Done for now
      s.bout = 0;
      s.resting = true;
      s.due = now + length + (traits.rest[0] + R() * (traits.rest[1] - traits.rest[0])) / (0.6 + s.boldness * 0.6) / eager;
    } else if (s.kind === 'toad') {
      // Toads keep a steady beat of their own
      s.due = now + (s.period * (0.96 + R() * 0.08)) / (0.8 + 0.2 * eager);
    } else {
      // Irregular gaps, mostly short with a long one now and then; a roused frog calls sooner
      const gap = warmup ? 0.25 + R() * 0.7 : (traits.gap * -Math.log(1 - R() * 0.95) + 0.15) * (1 + s.fatigue) / (0.5 + 1.5 * s.arousal) / eager;
      s.due = now + length + gap;
    }

    // The call rouses the others; a silent one may be drawn in to answer
    for (const o of singers) {
      if (!o || o === s) continue;
      const near = hearing(s, o) * (o.kind === s.kind ? 1 : 0.4) * (warmup ? 0.4 : 1);
      o.arousal = Math.min(1, o.arousal + 0.22 * near);
      // Rested enough, even a resting frog cannot stay out of a chorus for long
      if (o.bout === 0 && o.fatigue < 0.2 && now >= o.scaredUntil && R() < 0.5 * near * o.boldness) {
        o.resting = false;
        o.due = Math.min(o.due, now + length * 0.5 + 0.2 + R() * 2);
      }
    }
  }
}

/** The player came too close to `frog`: it dives into silence, and those around it grow wary. */
export function startle(singers: readonly (Singer | null)[], frog: Singer, now: number, R: () => number): void {
  for (const s of singers) {
    if (!s) continue;
    const own = s === frog;
    if (!own && hearing(frog, s) < 0.6) continue;
    const quiet = now + (own ? 7 + R() * 9 * (1.4 - s.boldness) : 2 + R() * 5);
    s.scaredUntil = Math.max(s.scaredUntil, quiet);
    s.due = Math.max(s.due, quiet);
    s.arousal = 0;
    s.bout = 0;
  }
}

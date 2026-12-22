/**
 * Frog calls of a night lake, synthesized once into sample arrays (no files, no imports).
 * A frog's call is a train of short pulses, each ringing the vocal sac: the pulse rate gives the
 * croak its rattle, the ringing frequencies give the species its colour.
 */
export type FrogKind = 'marsh' | 'tree' | 'toad';

export const FROG_RATE = 22050;
/** Small seeded generator: a take always sounds the same, takes differ from each other. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Adds one pulse at `at` (s): a few damped resonances with a soft 0.6 ms onset. */
function pulse(out: Float32Array, at: number, amp: number, partials: readonly (readonly [number, number, number])[]): void {
  const start = Math.floor(at * FROG_RATE);
  const onset = FROG_RATE * 0.0006;
  for (const [hz, level, tau] of partials) {
    const n = Math.min(Math.floor(tau * 5 * FROG_RATE), out.length - start);
    const w = (2 * Math.PI * hz) / FROG_RATE;
    const decay = Math.exp(-1 / (tau * FROG_RATE));
    const c = Math.cos(w) * decay, s = Math.sin(w) * decay;
    let re = amp * level, im = 0;
    for (let i = 0; i < n; i++) {
      const nr = re * c - im * s;
      im = re * s + im * c;
      re = nr;
      out[start + i] += im * Math.min(1, i / onset);
    }
  }
}

/** A croaked syllable: pulses at `rate` Hz for `dur` s, swelling and fading, never quite regular. */
function syllable(
  out: Float32Array, R: () => number, at: number, dur: number, rate: number, rate1: number,
  amp: number, partials: readonly (readonly [number, number, number])[], bend = 0,
): void {
  for (let t = 0; t < dur;) {
    const k = t / dur;
    const env = Math.min(1, k / 0.18) * Math.min(1, (1 - k) / 0.3);
    const pitch = 1 + bend * k + (R() - 0.5) * 0.035;
    pulse(out, at + t, amp * (0.25 + 0.75 * env) * (0.8 + R() * 0.4), partials.map(([f, l, d]) => [f * pitch, l, d] as const));
    t += (1 / (rate + (rate1 - rate) * k)) * (0.92 + R() * 0.16);
  }
}

/** Marsh frog (Pelophylax): a drawn-out rattling "rrrreh", often followed by short "kek-kek". */
function marsh(R: () => number, variant: number): Float32Array {
  const out = new Float32Array(Math.floor(FROG_RATE * 1.6));
  const f = 0.88 + R() * 0.24;
  const body = [[620 * f, 0.55, 0.006], [1250 * f, 1, 0.0045], [2450 * f, 0.45, 0.0025]] as const;
  let t = 0.01;
  // Take 5 is the warm-up: one soft, low grunt
  if (variant === 5) {
    syllable(out, R, t, 0.12 + R() * 0.05, 30, 38, 1, body, -0.04);
    return out;
  }
  if (variant !== 3) {
    const dur = variant === 4 ? 0.7 : 0.3 + R() * 0.25;
    syllable(out, R, t, dur, 34 + R() * 8, 52 + R() * 8, 1, body, 0.1);
    t += dur + 0.09 + R() * 0.07;
  }
  const keks = [0, 2, 3, 5, 1][variant];
  for (let i = 0; i < keks; i++) {
    syllable(out, R, t, 0.055 + R() * 0.03, 62, 70, 0.8, body, 0.06);
    t += 0.13 + R() * 0.035;
  }
  return out;
}

/** Tree frog (Hyla): a loud quick run of bright "kra-kra-kra" that starts timidly. */
function tree(R: () => number, variant: number): Float32Array {
  const out = new Float32Array(Math.floor(FROG_RATE * 2.6));
  const f = 0.94 + R() * 0.12;
  const body = [[1050 * f, 0.6, 0.0032], [2250 * f, 1, 0.0028], [3300 * f, 0.2, 0.0016]] as const;
  // Take 3 is the warm-up: a couple of hesitant notes
  const count = variant === 3 ? 2 + Math.floor(R() * 2) : 7 + Math.floor(R() * 7);
  let t = 0.01;
  for (let i = 0; i < count; i++) {
    const loud = Math.min(1, 0.4 + i * 0.15);
    syllable(out, R, t, 0.065 + R() * 0.02, 105, 95, loud, body);
    t += 0.155 + R() * 0.012;
  }
  return out;
}

/** Fire-bellied toad (Bombina): a soft, hollow, mournful "oop" — nearly a pure tone. */
function toad(R: () => number): Float32Array {
  const dur = 0.24 + R() * 0.06;
  const out = new Float32Array(Math.floor(FROG_RATE * dur));
  const f = 470 + R() * 90;
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const k = i / out.length;
    phase += (2 * Math.PI * f * (1 + 0.035 * Math.sin(Math.PI * k) - 0.03 * k)) / FROG_RATE;
    const env = Math.min(1, k / 0.25) ** 1.5 * Math.min(1, (1 - k) / 0.55) ** 1.5;
    out[i] = env * (Math.sin(phase) + 0.1 * Math.sin(2 * phase) + 0.03 * Math.sin(3 * phase));
  }
  return out;
}

/** One take, peak-normalised and trimmed of its silent tail. */
export function renderFrog(kind: FrogKind, variant: number): Float32Array {
  const R = random(1009 + variant * 977 + (kind === 'marsh' ? 0 : kind === 'tree' ? 31 : 67));
  const out = kind === 'marsh' ? marsh(R, variant) : kind === 'tree' ? tree(R, variant) : toad(R);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  let end = out.length;
  while (end > 1 && Math.abs(out[end - 1]) < peak * 0.002) end--;
  const take = out.subarray(0, end);
  const k = 0.9 / (peak || 1);
  for (let i = 0; i < take.length; i++) take[i] *= k;
  return take.slice();
}

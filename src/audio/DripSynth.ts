/** Single water drops landing, synthesized once into sample arrays (no files, no imports). */
export type DripSurface = 'water' | 'wood' | 'ground';

export const DRIP_RATE = 32000;
export const DRIP_VARIANTS: Record<DripSurface, number> = { water: 12, wood: 5, ground: 5 };

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The slap of a drop: a very short burst of noise, low-passed to `cut` Hz. */
function splat(out: Float32Array, R: () => number, amp: number, tau: number, cut: number): void {
  const k = 1 - Math.exp((-2 * Math.PI * cut) / DRIP_RATE);
  let low = 0;
  const n = Math.min(out.length, Math.floor(tau * 6 * DRIP_RATE));
  for (let i = 0; i < n; i++) {
    low += k * (R() * 2 - 1 - low);
    out[i] += low * amp * Math.min(1, i / 12) * Math.exp(-i / (tau * DRIP_RATE));
  }
}

/** A damped tone from `at` (s): the knock of a drop on a board. */
function ring(out: Float32Array, at: number, hz: number, amp: number, tau: number): void {
  const start = Math.floor(at * DRIP_RATE);
  const n = Math.min(out.length - start, Math.floor(tau * 6 * DRIP_RATE));
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / DRIP_RATE;
    phase += (2 * Math.PI * hz) / DRIP_RATE;
    out[start + i] += Math.sin(phase) * amp * Math.min(1, i / 40) * Math.exp(-t / tau);
  }
}

/** A soft puff of noise between `lowCut` and `highCut` Hz, eased in over `attack` s so it never clicks. */
function puff(out: Float32Array, R: () => number, at: number, amp: number, attack: number, tau: number, lowCut: number, highCut: number): void {
  const start = Math.floor(at * DRIP_RATE);
  const n = Math.min(out.length - start, Math.floor((attack + tau * 6) * DRIP_RATE));
  const a = 1 - Math.exp((-2 * Math.PI * highCut) / DRIP_RATE), b = 1 - Math.exp((-2 * Math.PI * lowCut) / DRIP_RATE);
  let first = 0, high = 0, low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / DRIP_RATE;
    // Two low-pass steps: no harsh top
    first += a * (R() * 2 - 1 - first);
    high += a * (first - high);
    low += b * (high - low);
    out[start + i] += (high - low) * amp * Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / tau);
  }
}

/** The bubble that gives a drop its round "plup": low, wavering a little, rising slightly as it shrinks. */
function bubble(out: Float32Array, R: () => number, at: number, hz: number, amp: number, tau: number): void {
  const start = Math.floor(at * DRIP_RATE);
  const n = Math.min(out.length - start, Math.floor(tau * 6 * DRIP_RATE));
  let phase = 0, waver = 0;
  for (let i = 0; i < n; i++) {
    const t = i / DRIP_RATE;
    waver += 0.02 * (R() * 2 - 1 - waver);
    phase += (2 * Math.PI * hz * (1 + (0.08 * t) / tau + 0.2 * waver)) / DRIP_RATE;
    out[start + i] += Math.sin(phase) * amp * Math.min(1, t / 0.002) * Math.exp(-t / tau);
  }
}

/** A drop on water: a muffled slap, then a round bubble, and sometimes a smaller one after it. */
function water(out: Float32Array, R: () => number, variant: number): void {
  puff(out, R, 0, 0.9, 0.0015, 0.004 + R() * 0.003, 350, 2200 + R() * 1200);
  puff(out, R, 0.006, 0.25, 0.004, 0.014 + R() * 0.012, 300, 1600);
  const at = 0.008 + R() * 0.012, hz = 520 + R() * 850;
  bubble(out, R, at, hz, 0.42 + R() * 0.2, 0.009 + R() * 0.008);
  if (variant % 3 === 0) bubble(out, R, at + 0.025 + R() * 0.03, hz * (1.3 + R() * 0.5), 0.12, 0.006);
}

/** One drop on water ("plip"), wood ("tok") or wet ground and leaves ("pat"), peak-normalised. */
export function renderDrip(surface: DripSurface, variant: number): Float32Array {
  const R = random(419 + variant * 733 + (surface === 'water' ? 0 : surface === 'wood' ? 41 : 83));
  const out = new Float32Array(Math.floor(DRIP_RATE * 0.16));
  if (surface === 'water') {
    water(out, R, variant);
  } else if (surface === 'wood') {
    splat(out, R, 0.9, 0.0018, 4500);
    const f = 420 + R() * 380;
    ring(out, 0, f, 0.55, 0.009);
    ring(out, 0, f * (2.3 + R() * 0.3), 0.3, 0.005);
  } else {
    splat(out, R, 1, 0.004 + R() * 0.003, 1800 + R() * 1800);
    splat(out, R, 0.3, 0.014, 900);
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const k = 0.9 / (peak || 1);
  // Fade the last milliseconds so nothing clicks
  for (let i = 0; i < out.length; i++) out[i] *= k * Math.min(1, (out.length - i) / 200);
  return out;
}

/** Seconds of the looped "rain on water" bed. */
const BED_SECONDS = 4;

/**
 * The far drops too many to tell apart: a smooth, slowly breathing wash of muffled noise with a
 * few soft drops in it, as one seamless loop.
 */
export function renderRainBed(): Float32Array {
  const R = random(7919);
  const length = DRIP_RATE * BED_SECONDS, seam = DRIP_RATE >> 1;
  const raw = new Float32Array(length + seam);
  const a = 1 - Math.exp((-2 * Math.PI * 1800) / DRIP_RATE), b = 1 - Math.exp((-2 * Math.PI * 350) / DRIP_RATE);
  let first = 0, high = 0, low = 0;
  for (let i = 0; i < raw.length; i++) {
    first += a * (R() * 2 - 1 - first);
    high += a * (first - high);
    low += b * (high - low);
    const t = i / DRIP_RATE;
    raw[i] = (high - low) * (1 + 0.12 * Math.sin(2 * Math.PI * 0.75 * t) + 0.08 * Math.sin(2 * Math.PI * 1.75 * t + 1));
  }
  // Fold the overrun into the start, so the loop has no seam
  const out = raw.slice(0, length);
  for (let i = 0; i < seam; i++) {
    const k = i / seam;
    out[i] = raw[i] * Math.sqrt(k) + raw[length + i] * Math.sqrt(1 - k);
  }
  const takes = Array.from({ length: DRIP_VARIANTS.water }, (_, i) => renderDrip('water', i));
  for (let d = 0; d < 9 * BED_SECONDS; d++) {
    const take = takes[Math.floor(R() * takes.length)];
    const start = Math.floor(R() * length), speed = 0.9 + R() * 0.6, amp = 0.03 + R() * 0.06;
    for (let i = 0; i * speed < take.length; i++) out[(start + i) % length] += take[Math.floor(i * speed)] * amp;
  }
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < length; i++) out[i] *= 0.9 / (peak || 1);
  return out;
}

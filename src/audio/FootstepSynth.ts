/**
 * Footstep and swimming sound synthesis (pure: no audio context, so it also runs in the
 * sound-render worker). Playback lives in Footsteps.ts.
 */
/** What the player walks on; picks the footstep recipe. */
export type FootSurface =
  | 'grass' | 'dirt' | 'asphalt' | 'cobble' | 'sand' | 'snow'
  | 'leaves' | 'gravel' | 'ice' | 'mud'
  | 'wood' | 'stone' | 'tile' | 'carpet' | 'water'
  | 'concretePavers' | 'clinker' | 'graniteSetts' | 'sandstone' | 'limestone';

/**
 * Footsteps and swimming, synthesised once into short AudioBuffers (no files).
 *
 * Models (after the physically informed footstep work of Turchet, Serafin & Nordahl and Perry
 * Cook's PhISEM):
 * - A step is driven by a ground-reaction-force envelope: a sharp heel strike, then a weaker,
 *   slower roll onto the ball of the foot / toe push-off.
 * - Solid floors (wood, stone, tile, asphalt) = the shoe as an exciter (a short half-sine force
 *   pulse: the harder the floor, the shorter and brighter) ringing a few damped modal resonators of
 *   the floor, plus a whisper of grit under the sole.
 * - Granular ground (grass, gravel/dirt, sand, snow, carpet fibres) = PhISEM: at every sample
 *   a particle collision happens with a probability that follows the force envelope, each collision
 *   adds a quickly decaying noise burst, and the sum is coloured by a couple of 2-pole resonances
 *   (the "size" of the particles).
 * - Water (wading, strokes, lapping) = the shore's recipe: falling band-passed "plaps", a
 *   low-passed wash and a field of tiny upward-chirping bubbles (foam fizz).
 * - Real recorded / mixed footsteps carry almost no energy below ~150-300 Hz (the force itself is
 *   felt, not heard, and Foley is high-passed), so every recipe ends in a 24 dB/oct high-pass at
 *   its surface's corner. That is what removes the fake "bass thump".
 *
 * Runtime: every sound is rendered once at 24 kHz into a few MB of pre-rendered AudioBuffers,
 * pre-rendered one per browser idle slot. Playing a sound allocates only the one-shot
 * AudioBufferSourceNode Web Audio requires; gains come from a fixed pool of pre-connected voices
 * and the end handler is one shared function, so walking makes no JS garbage.
 */

/** Random takes per sound: more for steps (heard constantly), fewer for long, rare sounds. */
export const VARIANTS = 4;
export const VARIANTS_LONG = 2;
export const SYNTH_RATE = 24000;
export const VOICES = 12;
/** Villagers' footsteps: voices in the ring, and how far (m) they carry. */
export const OTHER_VOICES = 6;
export const OTHER_RANGE = 28;

export type Kind = FootSurface | 'wet' | 'stroke' | 'lap' | 'splash' | 'under' | 'exhale'
  | 'skateGlide' | 'skatePush' | 'skateBrake';
/** Pre-render order: what the player hears first comes first. */
export const WARM_ORDER: Kind[] = [
  'grass', 'dirt', 'wood', 'sand', 'stone', 'water', 'wet',
  'cobble', 'concretePavers', 'clinker', 'graniteSetts', 'sandstone', 'limestone',
  'asphalt', 'tile', 'carpet', 'snow', 'leaves', 'gravel', 'ice', 'mud',
  'skateGlide', 'skatePush', 'skateBrake',
  'stroke', 'lap', 'splash', 'under', 'exhale',
];

/** Relative loudness per surface (soft floors are quieter). */
export const SURFACE_GAIN: Record<FootSurface, number> = {
  grass: 0.7, dirt: 0.8, asphalt: 0.75, cobble: 0.8, sand: 0.65, snow: 0.8,
  leaves: 0.85, gravel: 0.85, ice: 0.6, mud: 0.8,
  wood: 0.72, stone: 0.75, tile: 0.7, carpet: 0.45, water: 1.25,
  concretePavers: 0.74, clinker: 0.82, graniteSetts: 0.86, sandstone: 0.72, limestone: 0.7,
};

export const R = Math.random;
export const rr = (a: number, b: number) => a + R() * (b - a);

// ------------------------------------------------------------------ DSP, in place on Float32Arrays

/** RBJ biquad, run in place. */
function biquad(x: Float32Array, sr: number, type: 'lp' | 'hp' | 'bp', f: number, q = 0.707): void {
  const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
  const cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'lp') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
  else if (type === 'hp') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; }
  const a0 = 1 + alpha;
  b0 /= a0; b1 /= a0; b2 /= a0;
  const c1 = (-2 * cos) / a0, c2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + b1 * x1 + b2 * x2 - c1 * y1 - c2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    x[i] = y;
  }
}

/** Ground reaction force of one step: heel strike, then the roll / toe push-off. */
interface Grf {
  heelAttack: number;
  heelDecay: number;
  toeAt: number;
  toeAmp: number;
  toeAttack: number;
  toeDecay: number;
}

function envPulse(x: number, a: number, d: number): number {
  return x < 0 ? 0 : x < a ? x / a : Math.exp(-(x - a) / d);
}

function grfAt(t: number, g: Grf): number {
  return envPulse(t, g.heelAttack, g.heelDecay) + g.toeAmp * envPulse(t - g.toeAt, g.toeAttack, g.toeDecay);
}

/** A 2-pole resonance (centre f, pole radius r) used by both models. */
interface Res { f: number; r: number; g: number }

/** Reused excitation buffer: rendering allocates only the outputs. */
let scratch = new Float32Array(SYNTH_RATE);
function scratchOf(n: number): Float32Array {
  if (scratch.length < n) scratch = new Float32Array(n);
  scratch.fill(0, 0, n);
  return scratch.subarray(0, n);
}

/** Runs `x` through parallel 2-pole resonators and ADDS the result to `out`. */
function resonate(x: Float32Array, out: Float32Array, sr: number, bank: Res[]): void {
  for (const m of bank) {
    const c1 = -2 * m.r * Math.cos((2 * Math.PI * m.f) / sr);
    const c2 = m.r * m.r;
    const norm = (1 - m.r) * 2 * m.g; // keeps narrow (high r) modes from exploding
    let y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const y = x[i] * norm - c1 * y1 - c2 * y2;
      y2 = y1; y1 = y;
      out[i] += y;
    }
  }
}

/** Pole radius for a mode that rings for `decay` seconds (time constant). */
const radius = (decay: number, sr: number) => Math.exp(-1 / (decay * sr));

/**
 * PhISEM (Cook): collisions happen with probability density·force, each adds energy to a noise
 * level that decays per sample; the noise is coloured by `bank`. Adds into `out`.
 */
function phisem(out: Float32Array, sr: number, g: Grf, density: number, soundDecay: number, bank: Res[], amp: number, start = 0): void {
  const x = scratchOf(out.length);
  const p = density / sr;
  let level = 0;
  for (let i = 0; i < x.length; i++) {
    const e = grfAt(i / sr - start, g);
    if (R() < p * e) level += e * (0.3 + R());
    level *= soundDecay;
    x[i] = (R() * 2 - 1) * level * amp;
  }
  resonate(x, out, sr, bank);
}

/** Shoe hits a solid floor: half-sine force pulses (heel, toe) ringing the floor's modes. */
function impact(out: Float32Array, sr: number, g: Grf, contactMs: number, modes: [number, number, number][], click: number): void {
  const x = scratchOf(out.length);
  const pulse = (at: number, ms: number, a: number) => {
    const s = Math.floor(at * sr);
    const n = Math.max(2, Math.round((ms / 1000) * sr));
    for (let i = 0; i < n && s + i < x.length; i++) x[s + i] += Math.sin((Math.PI * i) / n) * a;
  };
  pulse(0, contactMs, 1);
  pulse(g.toeAt, contactMs * 1.4, g.toeAmp);
  const bank: Res[] = modes.map(([f, decay, a]) => ({ f: f * rr(0.94, 1.06), r: radius(decay, sr), g: a * 40 }));
  resonate(x, out, sr, bank);
  // The direct contact noise ("click") is broadband but short
  if (click > 0) {
    for (let i = 0; i < out.length; i++) out[i] += x[i] * (R() * 2 - 1) * click;
  }
}

/** Minnaert bubble: a short sine gliding upward as it decays (the "bloop" of water). */
function bubble(out: Float32Array, sr: number, at: number, f0: number, dur: number, amp: number): void {
  const s = Math.floor(at * sr);
  const len = Math.min(Math.ceil(dur * sr), out.length - s);
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const k = i / len;
    ph += (2 * Math.PI * f0 * (1 + k * 0.8)) / sr;
    out[s + i] += Math.sin(ph) * Math.min(1, i / (0.002 * sr)) * Math.exp(-k * 4.5) * amp;
  }
}

/** Filtered noise with an attack / decay envelope (water swishes only). */
function swish(out: Float32Array, sr: number, at: number, attack: number, decay: number, f: number, q: number, amp: number): void {
  const x = scratchOf(out.length);
  const s = Math.floor(at * sr);
  for (let i = s; i < x.length; i++) {
    const t = (i - s) / sr;
    x[i] = (R() * 2 - 1) * (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
  }
  biquad(x, sr, 'bp', f, q);
  for (let i = 0; i < out.length; i++) out[i] += x[i] * amp;
}

/**
 * One slap of water (the shore's lap): white noise through a resonant band-pass whose centre
 * falls f*1.6 -> f*0.6 over 0.25 s (the "plap" drops in pitch), a quick attack, exponential decay.
 */
function plap(out: Float32Array, sr: number, at: number, f: number, dur: number, amp: number): void {
  const s = Math.floor(at * sr);
  const len = Math.min(Math.ceil(dur * sr), out.length - s);
  if (len <= 0) return;
  const attack = rr(0.015, 0.035);
  const damp = 1 / 1.4;
  // Per-sample multipliers instead of pow / exp / sin in the loop (the centre stays well below
  // sr/6, where 2 sin(pi f / sr) ~ 2 pi f / sr)
  const glideEnd = Math.floor(0.25 * sr);
  const glide = Math.pow(0.375, 1 / glideEnd);
  const decay = Math.exp(-9.2 / ((dur - attack) * sr));
  const atk = Math.floor(attack * sr);
  let c = (2 * Math.PI * Math.min(f * 1.6, sr * 0.15)) / sr;
  let env = 1;
  let low = 0, band = 0;
  for (let i = 0; i < len; i++) {
    if (i < glideEnd) c *= glide;
    const high = (R() * 2 - 1) - low - damp * band;
    band += c * high;
    low += c * band;
    // Quadratic rise to the peak, then exponentially down to -80 dB at `dur`
    let e: number;
    if (i < atk) e = (i / atk) * (i / atk);
    else e = env *= decay;
    out[s + i] += band * e * amp;
  }
}

/**
 * Fizzing foam (the shore's bubble field): many tiny bubbles, each ringing at its size's
 * resonance (500 Hz - 3.8 kHz) and chirping upward as it shrinks, their rate following a quick
 * swell and a slow decay over `dur`. Bigger bubbles are rarer, lower and louder.
 */
function fizz(out: Float32Array, sr: number, at: number, dur: number, rate: number, amp: number): void {
  const n = Math.round(rate * dur);
  for (let b = 0; b < n; b++) {
    // Density falls off over the fizz: place bubbles by an exponential-ish distribution
    const u = R();
    const when = at + dur * (u * u * 0.85 + u * 0.15);
    const fade = Math.exp(-3 * ((when - at) / dur));
    const size = Math.pow(R(), 2.2);
    const f0 = 3800 - size * 3300;
    const tau = 0.003 + size * 0.012;
    const a = (0.15 + size * 0.85) * rr(0.4, 1) * amp * fade;
    const start = Math.floor(when * sr);
    const len = Math.min(Math.floor(tau * 6 * sr), out.length - start);
    // Damped sine as a rotating phasor: the chirp is a slowly growing rotation step, the decay a
    // per-sample multiplier (no sin / exp per sample)
    let re = 0, im = a;
    let w = (2 * Math.PI * f0) / sr;
    const dw = (w * 0.1) / (tau * sr);
    const k = Math.exp(-1 / (tau * sr));
    let cw = 1, sw = 0;
    for (let i = 0; i < len; i++) {
      out[start + i] += im;
      // Exact rotation, re-tuned every 16 samples (bubbles reach w ~ 1 rad / sample at 24 kHz)
      if ((i & 15) === 0) { cw = Math.cos(w); sw = Math.sin(w); }
      const nr = (re * cw - im * sw) * k;
      im = (re * sw + im * cw) * k;
      re = nr;
      w += dw;
    }
  }
}

/** A soft body of moving water: noise low-passed with a cutoff sweeping f0 -> f1, swelling then fading. */
function wash(out: Float32Array, sr: number, at: number, dur: number, f0: number, f1: number, attack: number, amp: number): void {
  const s = Math.floor(at * sr);
  const len = Math.min(Math.ceil(dur * sr), out.length - s);
  let y1 = 0, y2 = 0;
  // One-pole coefficient ~ 2 pi fc / sr for fc << sr, swept geometrically
  let a = (2 * Math.PI * f0) / sr;
  const step = Math.pow(f1 / f0, 1 / len);
  for (let i = 0; i < len; i++) {
    const k = i / len;
    a *= step;
    // Two one-pole low-passes: a gentle 12 dB/oct, like the shore's biquad
    y1 += a * ((R() * 2 - 1) - y1);
    y2 += a * (y1 - y2);
    const env = k < attack ? k / attack : (1 - k) / (1 - attack);
    out[s + i] += y2 * env * amp;
  }
}

/**
 * High-pass (24 dB/oct) at `hp`, gentle low-pass at `lp` (a rubber sole and the air soften the
 * very top: this is what keeps steps from sounding harsh), peak-normalise and fade the tail.
 */
function finish(o: Float32Array, sr: number, hp: number, lp: number, peak = 0.9): Float32Array {
  if (hp > 0) {
    biquad(o, sr, 'hp', hp);
    biquad(o, sr, 'hp', hp);
  }
  if (lp > 0) biquad(o, sr, 'lp', lp, 0.6);
  let max = 0;
  for (let i = 0; i < o.length; i++) max = Math.max(max, Math.abs(o[i]));
  const k = max > 0 ? peak / max : 1;
  const fade = Math.floor(0.02 * sr);
  for (let i = 0; i < o.length; i++) o[i] *= k * (i > o.length - fade ? (o.length - i) / fade : 1);
  return o;
}

const grf = (heelAttack: number, heelDecay: number, toeAt: number, toeAmp: number, toeAttack: number, toeDecay: number): Grf =>
  ({ heelAttack, heelDecay, toeAt: toeAt * rr(0.85, 1.15), toeAmp: toeAmp * rr(0.8, 1.1), toeAttack, toeDecay });

const res = (f: number, r: number, g = 1): Res => ({ f, r, g });

/**
 * A shoe on hard outdoor ground (asphalt, paving, cobbles): a rubber sole does not "click" and
 * the ground barely rings, so a step is a short, soft "thup" of the heel (band-limited contact
 * noise), a quieter roll onto the toe, and the fine scrape of sand and grit under the sole.
 */
function soleOnHardGround(o: Float32Array, sr: number, p: number, grit: number): Grf {
  const g = grf(0.002, 0.022, 0.085, 0.6, 0.004, 0.03);
  swish(o, sr, 0, 0.002, 0.016, 850 * p, 0.55, 1);
  swish(o, sr, 0.001, 0.0015, 0.008, 1900 * p, 0.6, 0.35);
  swish(o, sr, g.toeAt, 0.004, 0.02, 950 * p, 0.55, 0.55 * g.toeAmp);
  phisem(o, sr, g, 650 * grit, 0.9, [res(2300 * p, 0.55), res(3600 * p, 0.5, 0.5)], 0.45 * grit);
  return g;
}

function renderStep(sr: number, surface: FootSurface): Float32Array {
  const long = surface === 'snow' || surface === 'sand' || surface === 'water' || surface === 'leaves' || surface === 'gravel' || surface === 'mud';
  const o = new Float32Array(Math.ceil(sr * (surface === 'water' ? 0.6 : long ? 0.38 : 0.28)));
  const p = rr(0.92, 1.1); // per-variant shoe / weight
  switch (surface) {
    case 'grass': {
      // Blades bend and snap: many tiny ticks; a soft swish of leaves around the shoe
      const g = grf(0.01, 0.05, 0.09, 0.75, 0.014, 0.06);
      phisem(o, sr, g, 2400, 0.94, [res(2600 * p, 0.7), res(4600 * p, 0.65, 0.6)], 1);
      phisem(o, sr, g, 900, 0.985, [res(1300 * p, 0.55, 0.6)], 0.4);
      return finish(o, sr, 300, 6000);
    }
    case 'dirt': {
      // Dirt path: a soft, dull press into packed earth and a few small pebbles crunching
      const g = grf(0.005, 0.04, 0.09, 0.65, 0.008, 0.045);
      swish(o, sr, 0, 0.005, 0.03, 600 * p, 0.5, 1);
      swish(o, sr, g.toeAt, 0.006, 0.03, 700 * p, 0.5, 0.5 * g.toeAmp);
      phisem(o, sr, g, 650, 0.92, [res(1500 * p, 0.6), res(2800 * p, 0.55, 0.5)], 0.75);
      phisem(o, sr, g, 1800, 0.85, [res(3200 * p, 0.45, 0.4)], 0.2); // dust
      return finish(o, sr, 180, 4200);
    }
    case 'sand': {
      // The foot sinks in: no impact, a soft hiss of sliding grains that swells and drags
      const g = grf(0.022, 0.08, 0.13, 0.7, 0.03, 0.09);
      phisem(o, sr, g, 7000, 0.88, [res(1700 * p, 0.55), res(3600 * p, 0.55, 0.6)], 1);
      return finish(o, sr, 260, 5500);
    }
    case 'snow': {
      // Compacting snow: slower, longer crunch of breaking bonds with a squeaky resonance
      const g = grf(0.016, 0.11, 0.15, 0.55, 0.02, 0.09);
      phisem(o, sr, g, 1600, 0.982, [res(950 * p, 0.86), res(2200 * p, 0.8, 0.8), res(3800 * p, 0.7, 0.4)], 1);
      return finish(o, sr, 220, 5500);
    }
    case 'leaves': {
      // Dry leaves: a dense, bright crackle of crumpling, and a soft rustle as they slide aside
      const g = grf(0.012, 0.07, 0.11, 0.8, 0.018, 0.08);
      phisem(o, sr, g, 3200, 0.9, [res(3400 * p, 0.55), res(5600 * p, 0.5, 0.7)], 1);
      phisem(o, sr, g, 1200, 0.97, [res(1800 * p, 0.5, 0.5)], 0.35);
      swish(o, sr, g.toeAt, 0.02, 0.07, 2600 * p, 0.4, 0.25 * g.toeAmp);
      return finish(o, sr, 400, 8000);
    }
    case 'gravel': {
      // Loose gravel: the stones shift and grind, a coarse crunch of fewer, louder grains
      const g = grf(0.008, 0.07, 0.11, 0.85, 0.012, 0.07);
      swish(o, sr, 0, 0.004, 0.025, 700 * p, 0.5, 0.5);
      phisem(o, sr, g, 900, 0.86, [res(1600 * p, 0.5), res(3000 * p, 0.55, 0.7), res(4800 * p, 0.5, 0.3)], 1);
      phisem(o, sr, g, 2600, 0.8, [res(3800 * p, 0.45, 0.4)], 0.25);
      return finish(o, sr, 220, 6000);
    }
    case 'mud': {
      // Mud: a soft, heavy press, the suck of the boot pulling free and a couple of wet pops
      const g = grf(0.012, 0.06, 0.14, 0.7, 0.02, 0.07);
      swish(o, sr, 0, 0.01, 0.05, 380 * p, 0.6, 1);
      phisem(o, sr, g, 1200, 0.975, [res(rr(700, 950) * p, 0.88), res(1900 * p, 0.6, 0.4)], 0.8);
      swish(o, sr, g.toeAt + 0.03, 0.015, 0.06, 520 * p, 0.9, 0.6 * g.toeAmp); // suction as the boot lifts
      for (let i = 0; i < 2; i++) bubble(o, sr, rr(0.05, 0.25), rr(500, 900) * p, 0.02, 0.18);
      return finish(o, sr, 140, 3800);
    }
    case 'ice': {
      // Ice: a firm, cold click with a short glassy ring, then the sole scraping a little
      const g = grf(0.0015, 0.018, 0.075, 0.5, 0.003, 0.025);
      swish(o, sr, 0, 0.0015, 0.01, 1500 * p, 0.6, 0.5);
      impact(o, sr, g, 1.1, [[3100 * p, 0.03, 0.3], [5200 * p, 0.02, 0.15]], 0.08);
      swish(o, sr, g.toeAt, 0.01, 0.05, 4200 * p, 0.5, 0.18 * g.toeAmp);
      return finish(o, sr, 300, 7500);
    }
    // Asphalt and cobbles sound alike under shoes; cobbles only have a bit more grit in the joints
    case 'asphalt':
      soleOnHardGround(o, sr, p, 1);
      return finish(o, sr, 200, 4500);
    case 'cobble':
      soleOnHardGround(o, sr, p * rr(0.95, 1.05), 1.4);
      return finish(o, sr, 200, 4500);
    case 'concretePavers': {
      // Concrete slabs: compact, dry heel contact with a restrained cementy grit in the joints.
      const g = grf(0.002, 0.021, 0.082, 0.58, 0.003, 0.028);
      swish(o, sr, 0, 0.002, 0.014, 920 * p, 0.58, 0.72);
      impact(o, sr, g, 1.25, [[1450 * p, 0.012, 0.2], [2750 * p, 0.009, 0.13]], 0.025);
      phisem(o, sr, g, 520, 0.88, [res(1900 * p, 0.42), res(3500 * p, 0.36, 0.35)], 0.22);
      return finish(o, sr, 190, 5000);
    }
    case 'clinker': {
      // Fired clay is harder and slightly more resonant than concrete: a crisp brick tap
      // followed by a muted toe knock, without the metallic ring of glazed tile.
      const g = grf(0.0018, 0.02, 0.078, 0.62, 0.003, 0.026);
      swish(o, sr, 0, 0.002, 0.015, 1050 * p, 0.62, 0.55);
      impact(o, sr, g, 1.45, [[1050 * p, 0.018, 0.22], [2150 * p, 0.014, 0.2], [3400 * p, 0.008, 0.07]], 0.04);
      phisem(o, sr, g, 420, 0.9, [res(2600 * p, 0.4)], 0.14);
      return finish(o, sr, 220, 5600);
    }
    case 'graniteSetts': {
      // Dense split granite gives a hard stone knock plus a coarse crunch as the sole shifts
      // over the narrow joints between the small setts.
      const g = soleOnHardGround(o, sr, p * rr(0.97, 1.04), 1.65);
      impact(o, sr, g, 1.05, [[1750 * p, 0.009, 0.18], [3150 * p, 0.006, 0.1]], 0.035);
      return finish(o, sr, 210, 5200);
    }
    case 'sandstone': {
      // Sandstone is porous and slightly dusty: a soft stone press with fine grains brushing
      // under the shoe instead of the sharper clack of granite or clinker.
      const g = grf(0.005, 0.035, 0.095, 0.62, 0.009, 0.045);
      swish(o, sr, 0, 0.006, 0.032, 620 * p, 0.52, 0.8);
      swish(o, sr, g.toeAt, 0.008, 0.034, 780 * p, 0.52, 0.42 * g.toeAmp);
      phisem(o, sr, g, 1350, 0.89, [res(1450 * p, 0.48), res(2700 * p, 0.42, 0.45)], 0.52);
      phisem(o, sr, g, 500, 0.92, [res(3400 * p, 0.35, 0.3)], 0.12);
      return finish(o, sr, 170, 4400);
    }
    case 'limestone': {
      // Cut limestone slabs have a light, dry tap with a short low-mid stone body and little grit.
      const g = grf(0.0025, 0.024, 0.086, 0.56, 0.004, 0.03);
      swish(o, sr, 0, 0.0025, 0.017, 820 * p, 0.55, 0.58);
      impact(o, sr, g, 1.3, [[1180 * p, 0.012, 0.16], [2380 * p, 0.01, 0.14], [3650 * p, 0.006, 0.04]], 0.018);
      phisem(o, sr, g, 300, 0.9, [res(2100 * p, 0.38, 0.25)], 0.1);
      return finish(o, sr, 190, 5000);
    }
    case 'stone': {
      // Flagstones / terracotta indoors: the sole's thup plus a short, dull stone knock
      const g = soleOnHardGround(o, sr, p, 0.6);
      impact(o, sr, g, 1.4, [[1300 * p, 0.008, 0.25], [2600 * p, 0.005, 0.12]], 0);
      return finish(o, sr, 200, 4800);
    }
    case 'tile': {
      // Glazed tile / marble: firmer contact and a short, clear ring
      const g = grf(0.0015, 0.02, 0.075, 0.6, 0.0025, 0.025);
      swish(o, sr, 0, 0.0015, 0.012, 1100 * p, 0.6, 0.6);
      impact(o, sr, g, 1.4, [[2300 * p, 0.02, 0.35], [3900 * p, 0.014, 0.2]], 0.05);
      return finish(o, sr, 260, 6500);
    }
    case 'wood': {
      // Boards in soft shoes: a dull, muffled "tup". Anything that rings (narrow or long-decaying
      // resonances) turns wood into sheet metal, so every band here is broad (low Q) and dies
      // within ~10-25 ms; the onset is rounded (no heel click) and the top is cut early.
      const g = grf(0.008, 0.04, 0.07, 0.75, 0.01, 0.04);
      const b = p * rr(0.9, 1.1);
      const knock = (at: number, a: number) => {
        swish(o, sr, at, 0.006, 0.01, 900 * p, 0.5, 0.15 * a); // soft sole pressing on the board
        swish(o, sr, at, 0.007, 0.025, 150 * b, 0.6, 1.4 * a); // dull thump of the floor
        swish(o, sr, at, 0.005, 0.018, 320 * b, 0.7, 1.2 * a); // the board's muffled body
        swish(o, sr, at, 0.004, 0.01, 650 * b, 0.8, 0.45 * a);
      };
      knock(0, 1);
      knock(g.toeAt, 0.5 * g.toeAmp);
      phisem(o, sr, g, 250, 0.85, [res(1800 * p, 0.4)], 0.04);
      return finish(o, sr, 90, 2000);
    }
    case 'carpet': {
      // Fibres compress: a muted brush, almost no ring
      const g = grf(0.012, 0.04, 0.08, 0.6, 0.015, 0.04);
      phisem(o, sr, g, 3500, 0.86, [res(1300 * p, 0.45), res(2600 * p, 0.4, 0.4)], 1);
      return finish(o, sr, 250, 3500);
    }
    case 'water': {
      // Wading: the foot slaps the water ("plap"), drags a little of it along, and the stirred
      // water fizzes as it settles (the same lap + foam as on the shore)
      plap(o, sr, 0, rr(320, 620) * p, rr(0.2, 0.32), 1);
      wash(o, sr, 0.02, 0.22, 220, 700, 0.3, 0.35);
      if (R() < 0.6) plap(o, sr, rr(0.09, 0.16), rr(450, 800) * p, 0.16, 0.35);
      fizz(o, sr, 0.04, rr(0.3, 0.5), 320, 0.4);
      return finish(o, sr, 120, 3200);
    }
  }
}

/** Extra layer while the ground is soaked by rain: a suction squelch and droplets. */
function renderWet(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 0.22));
  const g = grf(0.008, 0.04, 0.07, 0.5, 0.01, 0.04);
  phisem(o, sr, g, 1400, 0.97, [res(rr(800, 1100), 0.88), res(2200, 0.6, 0.4)], 1);
  for (let i = 0; i < 2; i++) bubble(o, sr, rr(0.01, 0.1), rr(700, 1300), 0.025, 0.08);
  return finish(o, sr, 250, 4500);
}

/**
 * Arm stroke at the surface: the hand pushes a body of water (a soft, low "sloosh" that swells
 * and fades), then thrown drops fall back with liquid plinks (strongly resonant, not hissy).
 */
function renderStroke(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 1.0));
  // The hand cuts in: a lap...
  plap(o, sr, 0, rr(380, 560), rr(0.18, 0.26), 0.8);
  // ...the arm pulls a body of water past the swimmer: a soft swell of wash...
  wash(o, sr, 0.03, rr(0.4, 0.5), 180, 620, 0.45, 0.6);
  // ...it leaves the water and the thrown drops fall back: a few small laps...
  const n = 2 + Math.floor(R() * 3);
  for (let k = 0; k < n; k++) plap(o, sr, rr(0.32, 0.5), rr(500, 900), rr(0.1, 0.18), rr(0.25, 0.45));
  // ...and the churned water fizzes away
  fizz(o, sr, 0.08, rr(0.6, 0.85), 300, 0.45);
  return finish(o, sr, 100, 2800, 0.8);
}

/** Calm water lapping at the body while floating still: a slow, low slosh and a few bloops. */
function renderLap(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 0.9));
  // A small wave rises against the body and slaps it, then fizzes off (the shore's lap, softer)
  wash(o, sr, 0, 0.35, 160, 480, 0.6, 0.5);
  plap(o, sr, rr(0.18, 0.24), rr(280, 480), rr(0.22, 0.34), 1);
  if (R() < 0.5) plap(o, sr, rr(0.3, 0.4), rr(400, 700), 0.14, 0.35);
  fizz(o, sr, 0.24, rr(0.4, 0.6), 240, 0.5);
  return finish(o, sr, 90, 2600, 0.6);
}

/** Jumping or falling in: the impact crack, the plunge and a cloud of bubbles. */
function renderSplash(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 1.05));
  phisem(o, sr, grf(0.003, 0.2, 0.15, 0.6, 0.05, 0.3), 9000, 0.97, [res(900, 0.5), res(2000, 0.55), res(3800, 0.5, 0.5)], 1);
  swish(o, sr, 0.01, 0.02, 0.18, 220, 0.8, 0.25); // the plunge has real low end, kept modest
  for (let i = 0; i < 16; i++) bubble(o, sr, rr(0.04, 0.7), rr(300, 1200), rr(0.03, 0.07), rr(0.04, 0.1));
  // Water thrown up falls back in laps, and the churned surface fizzes
  for (let i = 0; i < 4; i++) plap(o, sr, rr(0.25, 0.6), rr(400, 800), rr(0.12, 0.2), rr(0.15, 0.3));
  fizz(o, sr, 0.1, 0.9, 300, 0.25);
  return finish(o, sr, 90, 6000, 0.95);
}

/**
 * Underwater, moving: everything is dull and round. A slow, low push of water past the ears and,
 * now and then, one or two deep bubbles. Low-passed hard (sound in water reaches the ear through
 * the skull: highs are gone).
 */
function renderUnderStroke(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 1.1));
  swish(o, sr, 0, 0.3, 0.35, rr(180, 260), 0.5, 1);
  swish(o, sr, 0.1, 0.25, 0.3, rr(380, 480), 0.6, 0.25);
  for (let i = 0, n = Math.floor(R() * 3); i < n; i++) bubble(o, sr, rr(0.2, 0.8), rr(170, 320), rr(0.08, 0.14), rr(0.04, 0.07));
  return finish(o, sr, 50, 650, 0.7);
}

/** Exhaled bubbles rising past the face: deep, round and soft. */
function renderExhale(sr: number): Float32Array {
  const o = new Float32Array(Math.ceil(sr * 1.3));
  const n = 7 + Math.floor(R() * 6);
  for (let i = 0; i < n; i++) bubble(o, sr, Math.max(0, (i / n) * 1.0 + rr(-0.04, 0.04)), rr(170, 380) * (1 + (i / n) * 0.3), rr(0.06, 0.12), rr(0.12, 0.22));
  return finish(o, sr, 60, 900, 0.6);
}

/** Pressure-like underwater bed: deep slow rumble (looped; underwater the low end is real). */
export function renderUnderBed(sr: number): Float32Array {
  const len = Math.floor(sr * 4);
  const o = new Float32Array(len);
  let b = 0;
  for (let i = 0; i < len; i++) {
    b = (b + (R() * 2 - 1) * 0.02) * 0.995; // brown noise
    o[i] = b;
  }
  biquad(o, sr, 'lp', 160);
  biquad(o, sr, 'hp', 25);
  let max = 0;
  for (let i = 0; i < len; i++) max = Math.max(max, Math.abs(o[i]));
  const k = max > 0 ? 0.8 / max : 1;
  // Crossfade the ends so the loop is seamless
  const fade = Math.floor(sr * 0.25);
  for (let i = 0; i < fade; i++) {
    const w = i / fade;
    o[i] = o[i] * w + o[len - fade + i] * (1 - w);
  }
  for (let i = 0; i < len; i++) o[i] *= k;
  return o.subarray(0, len - fade);
}

/** A continuous blade hiss with a little fine ice chatter and a crossfaded loop seam. */
function renderSkateGlide(sr: number): Float32Array {
  const length = Math.floor(sr * 1.6);
  const fade = Math.floor(sr * 0.07);
  const raw = new Float32Array(length + fade);
  let roughness = 0;
  for (let i = 0; i < raw.length; i++) {
    roughness = roughness * 0.997 + R() * 0.003;
    raw[i] = (R() * 2 - 1) * (0.42 + roughness * 0.55);
  }
  biquad(raw, sr, 'hp', 790);
  biquad(raw, sr, 'lp', 5500, 0.85);
  const loop = raw.subarray(fade);
  for (let i = 0; i < fade; i++) {
    const angle = i / fade * Math.PI / 2;
    const end = length - fade + i;
    loop[end] = loop[end] * Math.cos(angle) + raw[i] * Math.sin(angle);
  }
  return loop;
}

function renderSkateContact(sr: number, braking: boolean): Float32Array {
  const out = new Float32Array(Math.floor(sr * (braking ? 0.36 : 0.2)));
  const pitch = rr(0.9, 1.12);
  if (braking) {
    const g = grf(0.017, 0.09, 0.09, 0.55, 0.008, 0.065);
    phisem(out, sr, g, 2900, 0.94, [res(1300 * pitch, 0.5), res(3200 * pitch, 0.58, 0.65)], 0.85);
    swish(out, sr, 0.006, 0.018, 0.095, 1950 * pitch, 0.72, 0.8);
  } else {
    const g = grf(0.004, 0.019, 0.052, 0.36, 0.01, 0.023);
    impact(out, sr, g, 0.85, [[2550 * pitch, 0.014, 0.23], [3850 * pitch, 0.01, 0.15]], 0.035);
    swish(out, sr, 0.017, 0.013, 0.047, 3650 * pitch, 0.63, 0.64);
  }
  return finish(out, sr, 520, 6700, 0.78);
}

export function render(kind: Kind, sr: number): Float32Array {
  switch (kind) {
    case 'wet': return renderWet(sr);
    case 'stroke': return renderStroke(sr);
    case 'lap': return renderLap(sr);
    case 'splash': return renderSplash(sr);
    case 'under': return renderUnderStroke(sr);
    case 'exhale': return renderExhale(sr);
    case 'skateGlide': return renderSkateGlide(sr);
    case 'skatePush': return renderSkateContact(sr, false);
    case 'skateBrake': return renderSkateContact(sr, true);
    default: return renderStep(sr, kind);
  }
}


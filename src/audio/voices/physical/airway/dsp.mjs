// Small signal toolkit of the airway voice. Biquads follow Web Audio conventions.
// Hisses of с, ш and ц carry most of their strength between 12 and 16 kHz; at a lower rate the voice sounds as if
// through an old microphone.
export const OUT_RATE = 48000;

/** Linear lookup into a 500 Hz planner curve. */
export const at = (curve, cr, t) => {
  const x = Math.max(0, t * cr), i = Math.min(curve.length - 1, Math.floor(x)), j = Math.min(curve.length - 1, i + 1);
  return curve[i] + (curve[j] - curve[i]) * Math.min(1, x - i);
};

export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

export class Biquad {
  constructor(type, rate) { this.type = type; this.rate = rate; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  set(freq, Q, gain = 0) {
    const w = 2 * Math.PI * Math.min(freq, this.rate * 0.499) / this.rate, c = Math.cos(w), s = Math.sin(w);
    let b0, b1, b2, a0, a1, a2;
    if (this.type === 'peaking') {
      const A = 10 ** (gain / 40), al = s / (2 * Q);
      b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = b1; a2 = 1 - al / A;
    } else if (this.type === 'bandpass') {
      const al = s / (2 * Q);
      b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al;
    } else if (this.type === 'highshelf') {
      const A = 10 ** (gain / 40), k = 2 * Math.sqrt(A) * s / (2 * Q);
      b0 = A * (A + 1 + (A - 1) * c + k); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - k);
      a0 = A + 1 - (A - 1) * c + k; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - k;
    } else {
      const al = s / (2 * 10 ** (Q / 20)), k = this.type === 'lowpass' ? 1 - c : 1 + c;
      b0 = b2 = k / 2; b1 = this.type === 'lowpass' ? k : -k; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al;
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  pass(x, from, to) {
    const { b0, b1, b2, a1, a2 } = this;
    let { x1, x2, y1, y2 } = this;
    for (let i = from; i < to; i++) {
      const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = y;
      x[i] = y;
    }
    this.x1 = x1; this.x2 = x2; this.y1 = y1; this.y2 = y2;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

const kernels = new Map();
function kernel(ratio) {
  let table = kernels.get(ratio);
  if (table) return table;
  const half = 11 * Math.max(1, ratio), cut = 0.92 / Math.max(1, ratio);
  table = new Float64Array(Math.ceil(half * STEPS) + 2);
  for (let i = 0; i < table.length; i++) {
    const x = i / STEPS, a = Math.PI * x * cut;
    table[i] = x >= half ? 0 : cut * (a ? Math.sin(a) / a : 1) * (0.42 + 0.5 * Math.cos(Math.PI * x / half) + 0.08 * Math.cos(2 * Math.PI * x / half));
  }
  if (kernels.size > 40) kernels.clear();
  kernels.set(ratio, table);
  return table;
}
const STEPS = 512;

/** Windowed-sinc conversion from any higher rate, as far as the input has come. Returns the finished length. */
export function resampler(input, from, to, out) {
  const ratio = from / to, half = 11 * Math.max(1, ratio), table = kernel(ratio);
  let n = 0;
  return (ready, last) => {
    for (; n < out.length; n++) {
      const p = n * ratio, e = Math.min(input.length - 1, Math.floor(p + half));
      if (!last && e >= ready) break;
      let sum = 0;
      for (let i = Math.max(0, Math.ceil(p - half)); i <= e; i++) sum += input[i] * table[Math.round(Math.abs(i - p) * STEPS)];
      out[n] = sum;
    }
    return n;
  };
}

// Sound never reaches an ear straight from the lips alone: cheeks, chest and the nearest surfaces
// return a fine, irregular spray of echoes. Without it every fold cycle stands apart like a tap on a pipe.
const spray = (() => {
  const next = random(20261), taps = [];
  // Echoes closer than one cycle would colour the voice like a pipe, so they start later.
  for (let t = 0.0046; t < 0.05; t += 0.0005 + 0.0011 * Math.abs(next())) taps.push([Math.round(t * OUT_RATE), (next() > 0 ? 1 : -1) * Math.exp(-t / 0.016)]);
  const size = Math.sqrt(taps.reduce((s, [, g]) => s + g * g, 0));
  return taps.map(([d, g]) => [d, g / size]);
})();

const ALLPASS = [19, 31, 47, 71], LATE = 150;
export const closing = { space: 0.1, spread: 0.35, warmth: -1.5, presence: 2.5 };

const closingFilters = (bass, o) => [new Biquad('highpass', OUT_RATE).set(105, 0), new Biquad('peaking', OUT_RATE).set(220, 0.8, o.warmth + 3.5 * bass), new Biquad('peaking', OUT_RATE).set(3000, 0.7, o.presence)];

/** The closing chain: fold pulses spread over a few milliseconds without touching the spectrum, as the uneven
 * hollows of a real head do, then the nearest echoes, rumble filter, warmth, presence and soft limiter.
 * Takes `input` in order and returns how many samples of `out` are final. */
export function finisher(input, out, bass, scale, options = {}) {
  const o = { ...closing, ...options }, size = input.length, stages = ALLPASS.map(() => new Float32Array(size)), kept = new Float32Array(size);
  const [hp, warm, presence] = closingFilters(bass, o);
  let taken = 0, scattered = 0, given = 0;
  return (ready, last) => {
    for (; taken < ready; taken++) input[taken] *= scale;
    stages.forEach((next, k) => {
      const from = k ? stages[k - 1] : input, delay = ALLPASS[k];
      for (let i = scattered; i < ready; i++) next[i] = -o.spread * from[i] + (i >= delay ? from[i - delay] + o.spread * next[i - delay] : 0);
    });
    scattered = ready;
    // Most of a pulse leaves this late; pull it back so that sounds keep their places.
    const end = last ? size : Math.max(given, ready - LATE);
    kept.set(stages.at(-1).subarray(given + LATE, Math.min(size, end + LATE)), given);
    out.set(kept.subarray(given, end), given);
    for (const [delay, gain] of spray) { const g = gain * o.space; for (let i = Math.max(given, delay); i < end; i++) out[i] += g * kept[i - delay]; }
    for (let i = given; i < end; i++) out[i] = Math.tanh(1.5 * presence.run(warm.run(hp.run(out[i])))) / 1.5;
    return given = end;
  };
}

/** The same chain inside the engine. It also brings the sound to its final strength, `gain`. */
export function engineFinisher({ x, v, filters }, bass, scale, options, gain) {
  const o = { ...closing, ...options }, size = v.RAW.length;
  filters(x.bfin(), 0, closingFilters(bass, o));
  let scattered = 0, given = 0;
  return (ready, last) => {
    ALLPASS.forEach((delay, k) => x.allpass(k, scattered, ready, delay, o.spread, k ? 1 : scale));
    scattered = ready;
    const end = last ? size : Math.max(given, ready - LATE);
    v.KEPT.set(v.S3.subarray(given + LATE, Math.min(size, end + LATE)), given);
    v.SAMPLES.set(v.KEPT.subarray(given, end), given);
    for (const [delay, size] of spray) x.echo(given, end, delay, size * o.space);
    x.tail(given, end, gain);
    return given = end;
  };
}

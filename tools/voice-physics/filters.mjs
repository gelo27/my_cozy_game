// The shipped filter chain in plain code, with either its fixed pulse or living vocal folds.
import { Biquad, OUT_RATE, at, random, resampler } from '../../src/audio/voices/physical/airway/dsp.mjs';
import { foldCycles } from '../../src/audio/voices/physical/airway/folds.mjs';
import { foldSource } from './pulse.mjs';

const OVER = 4;

function resample(input, from, to, length) {
  const out = new Float32Array(length);
  resampler(input, from, to, out)(input.length, true);
  return out;
}

/** The shipped closing chain: rumble filter, warmth, presence and soft limiter. */
export function finish(signal, bass) {
  const hp = new Biquad('highpass', OUT_RATE).set(65, 0), warm = new Biquad('peaking', OUT_RATE).set(220, 0.8, 2.5 + 3.5 * bass);
  const presence = new Biquad('peaking', OUT_RATE).set(3000, 0.9, 2);
  return signal.map(x => Math.tanh(1.5 * presence.run(warm.run(hp.run(x)))) / 1.5);
}

function fixedPulse(f0, cr, length, rate) {
  const Tp = 0.42, Tn = 0.14, H = 96, N = 1024;
  const flow = Float64Array.from({ length: N }, (_, n) => {
    const x = n / N;
    return x < Tp ? 0.5 * (1 - Math.cos(Math.PI * x / Tp)) : x < Tp + Tn ? Math.cos(Math.PI / 2 * (x - Tp) / Tn) : 0;
  });
  const table = new Float64Array(N);
  for (let k = 1; k <= H; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const d = flow[(n + 1) % N] - flow[(n - 1 + N) % N], a = 2 * Math.PI * k * n / N;
      re += d * Math.cos(a); im += d * Math.sin(a);
    }
    const s = Math.sin(Math.PI * k / (H + 1)) / (Math.PI * k / (H + 1));
    for (let n = 0; n < N; n++) table[n] += s * (re * Math.cos(2 * Math.PI * k * n / N) + im * Math.sin(2 * Math.PI * k * n / N));
  }
  const peak = table.reduce((m, v) => Math.max(m, Math.abs(v)), 0), wave = new Float32Array(length);
  for (let i = 0, phase = 0; i < length; i++) {
    const x = phase * N, j = Math.floor(x);
    wave[i] = (table[j % N] + (table[(j + 1) % N] - table[j % N]) * (x - j)) / peak;
    phase = (phase + at(f0, cr, i / rate) / rate) % 1;
  }
  return wave;
}

export function renderFilters(take, { folds, voice = folds ? 1.08 : 1, tilt = folds ? 1.5 : 1, seed = 1 }) {
  const { plan, timbre, chipmunk } = take, { curves: c, cr } = plan;
  const length = Math.ceil((plan.total + 0.05) * OUT_RATE), rate = OUT_RATE * OVER, noise = random(seed * 7919);
  let wave, open;
  if (folds) {
    const source = foldSource(foldCycles(take, seed), length * OVER, rate);
    wave = resample(source.wave, rate, OUT_RATE, length);
    open = source.open;
  } else wave = resample(fixedPulse(c.f0, cr, length * OVER, rate), rate, OUT_RATE, length);

  const make = type => new Biquad(type, OUT_RATE);
  const tiltF = make('lowpass'), asp = make('bandpass').set(1800, 0.6), fric = make('bandpass'), nz = make('peaking');
  const F = [0, 1, 2, 3].map(() => make('peaking')), f5 = make('peaking').set(Math.min(7000, 4600 * timbre), 10, 6);
  const BW = (chipmunk ? [240, 245, 275, 330] : [160, 200, 260, 330]).map(b => b * (1 + 0.35 * plan.high));
  const gains = [18, 17, 13, 9], out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / OUT_RATE;
    if (i % 8 === 0) {
      tiltF.set(at(c.tilt, cr, t) * tilt, 0);
      [c.f1, c.f2, c.f3, c.f4].forEach((f, k) => { const v = at(f, cr, t); F[k].set(v, Math.max(1.5, v / BW[k]), gains[k]); });
      nz.set(at(c.nzF, cr, t), 3, at(c.nzG, cr, t));
      fric.set(at(c.nf, cr, t), at(c.nq, cr, t));
    }
    const n = noise(), av = at(c.av, cr, t), voiced = Math.min(1, av * 3);
    // Breath noise comes in puffs while the folds are apart, not as a steady hiss.
    const puff = open ? 1 + voiced * (1.5 * open[i * OVER] - 0.95) : 1;
    const breath = at(c.ah, cr, t) + (open ? 0.012 * av : 0);
    let x = tiltF.run(wave[i] * av * 0.2 * voice + asp.run(n) * breath * 0.3 * puff);
    for (const f of F) x = f.run(x);
    out[i] = plan.gain * (nz.run(f5.run(x)) + fric.run(n) * at(c.af, cr, t) * 0.27 * (open ? 1 + 0.6 * voiced * (open[i * OVER] - 0.6) : 1));
  }
  return out;
}

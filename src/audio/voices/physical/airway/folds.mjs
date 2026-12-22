// Vocal fold behaviour, one cycle at a time. The planner supplies pitch, loudness and
// the open quotient. This adds what differs between neighbouring cycles of a real voice.
import { at, random } from './dsp.mjs';
import { creak } from './creak.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Cycle list: start time, period, open quotient, amplitude. */
export function foldCycles({ plan, basePitch }, seed, rough = 1, alert = 0, twin = 0) {
  const { curves: c, telemetry: m, cr, total } = plan;
  const next = random(seed), cycles = [];
  // After a stop the folds are struck by pent-up air and close firmly from the first cycle.
  const struck = plan.segs.filter(s => s.release || s.strike), eager = t => struck.some(s => t > s.t0 - 0.06 && t < s.t1 + 0.06) ? 1 - alert : 1;
  let t = 0, wander = 0, jitterMemory = 0, voicedFor = 0;
  while (t < total) {
    const f0 = at(c.f0, cr, t), av = at(c.av, cr, t), ahead = at(c.av, cr, t + 0.03), behind = at(c.av, cr, t - 0.02);
    voicedFor = av > 0.02 ? voicedFor + 1 / f0 : 0;
    // Folds come together over the first cycles and drift apart as the phrase fades.
    const firm = eager(t), attack = firm * Math.exp(-voicedFor / 0.022);
    const release = firm * clamp((behind - ahead) / 0.5, 0, 1) * clamp(1 - ahead / 0.35, 0, 1);
    const semitones = 12 * Math.log2(f0 / basePitch);
    const low = clamp((-semitones - 2) / 5, 0, 1);
    const effort = clamp((av - 0.7) / 0.5, -0.6, 1);
    wander += (next() - wander) * 0.08;
    jitterMemory = 0.35 * jitterMemory + next();
    const unsteady = 1 + 1.6 * attack + 1.8 * release + 1.2 * low;
    const oq = clamp(at(m.oq, cr, t) - 0.05 * effort + 0.012 * semitones * (semitones > 0 ? 0.5 : 0) +
      0.14 * attack + 0.17 * release + 0.10 * wander, 0.42, 0.88);
    const period = (1 + rough * 0.0032 * unsteady * jitterMemory) / f0;
    // Low, relaxed endings alternate slightly between stronger and weaker cycles.
    const pair = 1 + (cycles.length % 2 ? 1 : -1) * (rough * 0.07 * low + twin) * (1 - attack);
    const cycle = { t, period, oq, gain: pair * (1 + rough * 0.022 * unsteady * next()), loose: clamp(attack + release, 0, 1) };
    // Creak: slack folds meet hard, seldom and unevenly, one pulse often weaker than the next.
    const k = m.creak ? at(m.creak, cr, t) : 0;
    if (k > 0) {
      cycle.period = period / (1 - (1 - creak.pitch) * k) * (1 + creak.uneven * k * next());
      cycle.gain *= 1 + (cycles.length % 2 ? 1 : -1) * creak.unequal * k + 0.25 * k * next();
      cycle.oq = clamp(oq - creak.closed * k - 0.17 * release * k, 0.3, 0.88);
    }
    cycles.push(cycle);
    t += cycle.period;
  }
  return cycles;
}

/** Area between the folds (0..1) for the tract model, where airflow follows from pressure.
 * `fill` works it out cycle by cycle, as far as the simulation needs it. */
export function foldOpening(cycles, length, rate, { phase = 0, skew = 0.24 } = {}) {
  const area = new Float32Array(length);
  let next = 0;
  const fill = to => { while (next < cycles.length && cycles[next].t * rate <= to) open(cycles[next++]); };
  function open({ t, period, oq, gain, loose }) {
    // Each fold has a lower and an upper edge. Air pushes the lower one apart first, and it also comes back
    // first, so the gap is always as wide as the edge that lets less through.
    const lag = phase / 360, width = oq + lag, rise = width * (0.5 + skew / 2 - 0.07 * loose), fall = width - rise, sharp = 1 + 0.6 * loose;
    const edge = x => x <= 0 || x >= width ? 0 : x < rise ? 0.5 * (1 - Math.cos(Math.PI * x / rise)) : Math.cos(Math.PI / 2 * (x - rise) / fall) ** sharp;
    const end = Math.min(length, Math.ceil((t + period) * rate));
    for (let i = Math.max(0, Math.ceil(t * rate)); i < end; i++) {
      // The voice is struck at the moment the folds meet, so a cycle runs from closure to closure.
      // Timing it from the opening made that moment tremble and turned the overtones into hiss.
      const x = (i / rate - t) / period - (1 - oq);
      area[i] = x <= 0 ? 0 : gain * (lag ? Math.min(edge(x), edge(x + lag)) : edge(x));
    }
  }
  return { area, fill };
}

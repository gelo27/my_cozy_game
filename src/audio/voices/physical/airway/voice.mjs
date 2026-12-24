// A planned phrase in, finished sound out: the whole airway voice, piece by piece or in one call.
import { OUT_RATE, closing, engineFinisher, finisher } from './dsp.mjs';
import { openEngine } from './native/engine.mjs';
import { human, lively, releases } from './lively.mjs';
import { translate } from './languages.mjs';
import { bands } from './bands.mjs';
import { evener, husher, openness, steadiness, toner } from './tone.mjs';
import { mouthShapes, renderTract, settings, tractRate } from './tract.mjs';

/** Every number the voice can be adjusted with, by stage. */
export const defaults = { speech: human, airway: settings, tone: openness, loudness: steadiness, closing, bands, releases };

// Vowels reach the limiter well below its knee, since pressing on it flattens the peaks and makes the
// voice sound strained. The rest of the strength is added after it.
const INTO = 0.615, OUT = 1.70;

const overlay = (table, changes) => Object.fromEntries(Object.entries(table).map(([key, row]) =>
  [key, changes?.[key] ? row.map((v, i) => changes[key][i] ?? v) : row]));

/** A song is sung one phrase at a time. Preparing all of it first would delay the start and fill a phone's memory. */
function openSong(take, tuning) {
  const { plan } = take, { cr, N, segs, curves, telemetry } = plan, length = Math.ceil((plan.total + 0.05) * OUT_RATE), samples = new Float32Array(length);
  const parts = [], lastSound = segs.findLastIndex(s => s.type === 'ph');
  segs.forEach((s, i) => {
    const part = parts.at(-1), rest = s.type !== 'ph' && s.t1 - s.t0 >= 0.2;
    // The cut lies in the silence, after the last echo of one phrase and before the first breath of the next.
    if (!part || (rest && i < lastSound && part.segs.some(p => p.type === 'ph'))) {
      const from = part ? Math.round((s.t1 - 0.07) * cr) : 0;
      if (part) part.segs.push({ ...s, t1: from / cr });
      parts.push({ from, segs: part ? [{ ...s, t0: from / cr }] : [s] });
    } else part.segs.push(s);
  });
  const voiced = Float32Array.from(curves.f0).filter((_, i) => curves.av[i] > 0.1).sort(), register = { middle: voiced[voiced.length >> 1] ?? take.basePitch, lowest: voiced[0] ?? take.basePitch };
  const open = ({ from, segs: own }, k) => {
    const to = parts[k + 1]?.from ?? N, cut = curve => curve.subarray(from, to), cuts = table => Object.fromEntries(Object.entries(table).map(([key, v]) => [key, cut(v)]));
    const move = s => ({ ...s, t0: s.t0 - from / cr, t1: s.t1 - from / cr });
    return openLine({ ...take, register, plan: {
      ...plan, segs: own.map(move), N: to - from, total: parts[k + 1] ? (to - from) / cr : plan.total - from / cr, curves: cuts(curves), drawn: plan.drawn && cut(plan.drawn),
      telemetry: { areas: telemetry.areas.map(cut), oq: cut(telemetry.oq), velum: cut(telemetry.velum) },
    } }, { ...tuning, airway: { ...tuning.airway, seed: (tuning.airway?.seed ?? settings.seed) + k } });
  };
  function* pieces() {
    for (const [k, part] of parts.entries()) {
      const offset = Math.round(part.from / cr * OUT_RATE), end = parts[k + 1] ? Math.round(parts[k + 1].from / cr * OUT_RATE) : length;
      const first = part.segs.find(s => s.type === 'ph'), quiet = Math.min(end, offset + Math.floor(((first?.t0 ?? part.segs.at(-1).t1) - part.from / cr - 0.06) * OUT_RATE));
      if (!k && quiet > offset) yield quiet; // An introduction needs no work at all.
      const line = open(part, k);
      let done = 0;
      for (const ready of line.pieces()) {
        for (let i = done; i < ready && offset + i < length; i++) samples[offset + i] += line.samples[i];
        done = ready;
        const sure = Math.min(end, offset + ready);
        if (k || sure > quiet) yield sure;
      }
      yield end;
    }
  }
  return { segs: translate(take).plan.segs.map(named), length, samples, pieces };
}

const named = s => s.spoken ? { ...s, key: s.spoken } : s;

export const openAirway = (take, tuning = {}) => take.plan.isSong ? openSong(take, tuning) : openLine(take, tuning);

/** `tuning` holds only what differs from `defaults`. `pieces` fills `samples` in order and yields how many are final. */
function openLine(take, tuning) {
  const person = lively(translate(take), { ...tuning.speech, releases: overlay(releases, tuning.releases) }), { plan } = person;
  const airway = { ...settings, ...tuning.airway }, length = Math.ceil((plan.total + 0.05) * OUT_RATE);
  const samples = new Float32Array(length);
  function* pieces() {
    const engine = openEngine({ ...plan, total: plan.total + 0.05 }, tractRate(person.timbre), OUT_RATE, length), raw = engine?.v.RAW ?? new Float32Array(length);
    const tone = toner(raw, plan, overlay(bands, tuning.bands), tuning.tone, engine), even = evener(raw, plan, tuning.loudness, engine), hush = husher(raw, plan, tuning.loudness, engine);
    const finish = engine ? engineFinisher(engine, take.bass, INTO, tuning.closing, OUT * plan.gain) : finisher(raw, samples, take.bass, INTO, tuning.closing);
    let done = 0;
    for (const ready of renderTract(person, airway, mouthShapes(person, airway, engine), raw, engine)) {
      const last = ready === length, end = finish(hush(even(tone(ready), last), last), last);
      if (engine) samples.set(engine.v.SAMPLES.subarray(done, end), done);
      else for (let i = done; i < end; i++) {
        const v = samples[i] * OUT * plan.gain, size = Math.abs(v);
        samples[i] = size < 0.8 ? v : Math.sign(v) * (0.8 + 0.18 * Math.tanh((size - 0.8) / 0.18)); // Room for a rare high peak.
      }
      if (end > done) { if (!Number.isFinite(samples[end - 1])) throw Error('The airway voice produced no usable sound'); yield done = end; }
    }
    engine?.release();
  }
  return { segs: plan.segs.map(named), length, samples, pieces };
}

export function speakAirway(take, tuning) {
  const { pieces, samples, segs } = openAirway(take, tuning);
  for (const _ of pieces());
  return { samples, segs };
}

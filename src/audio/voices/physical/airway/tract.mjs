// One-dimensional simulation of the airway: lungs, vocal folds, 24 throat and mouth
// sections, a nasal branch, and sound leaving the lips, nostrils and throat walls.
// Units are centimetres, grams and seconds.
import { Biquad, OUT_RATE, at, random, resampler } from './dsp.mjs';
import { PARTING, contact } from './consonants.mjs';
import { foldCycles, foldOpening } from './folds.mjs';

const C = 35900, RHO = 1.14e-3, M = 24, SECTION = 17.5 / M;
const VELUM = 11, NOSE = 15;
const noseShape = [0, 0.9, 1.5, 2.2, 2.9, 3.3, 3.4, 3.2, 2.8, 2.3, 1.9, 1.7, 1.5, 1.2, 0.95];
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** A place where three tubes meet. Each of them adds to the common pressure by its share of the whole area. The
 * shares glide from sample to sample: moved in steps, they whistle against the airflow at the rate of the steps. */
const meeting = () => ({ a: 0, b: 0, c: 0, da: 0, db: 0, dc: 0 });
function meet(j, a, b, c, a2, b2, c2, steps) {
  const half = (a + b + c) / 2, half2 = (a2 + b2 + c2) / 2;
  j.a = a / half; j.b = b / half; j.c = c / half;
  j.da = (a2 / half2 - j.a) / steps; j.db = (b2 / half2 - j.b) / steps; j.dc = (c2 / half2 - j.c) / steps;
}
const slip = j => { j.a += j.da; j.b += j.db; j.c += j.dc; };
const ease = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// Two small pockets beside the larynx. They break up the even row of upper resonances a plain pipe has.
// Sounds whose jet strikes the teeth, and stops that hum through the neck while the mouth is shut.
const TOOTHED = new Set(['з', 'ц', 'ш', 'ж', 'ч', 'дж', 'дз']), MURMURING = new Set(['б', 'д', 'ґ', 'дж', 'дз']);

// For л the tongue tip blocks the middle of the mouth. Air runs past both its sides, and a blind
// hollow stays above the tongue. It opens here, this many sections behind the lips' end.
const TONGUE = 15;

const BLOCK = 3072; // About 50 ms. A multiple of every step the loops inside take.
const POCKET = 1, POCKET_LENGTH = 3, POCKET_AREA = 0.6;

// Airflow at the closed glottis for a unit flow at the lips. Its zeros are the resonances.
const GRID = 80, waves = new Map();
function wave(f) {
  const w = 2 * Math.PI * f, th = w * SECTION / C;
  return [w * 8 / (3 * Math.PI * C) / Math.sqrt(Math.PI), Math.cos(th), Math.sin(th), Math.cos(th * POCKET_LENGTH), Math.sin(th * POCKET_LENGTH) * POCKET_AREA];
}
for (let f = GRID; f <= 5760; f += GRID) waves.set(f, wave(f));
function glottalFlow(areas, f, trace) {
  const [load, c, s, pc, ps] = waves.get(f) ?? wave(f);
  let u = 1, p = load / Math.sqrt(areas[M - 1]);
  for (let i = M - 1; i >= 0; i--) {
    if (i === POCKET) { u = u * pc - p * ps; p *= pc; if (trace) for (let k = i + 1; k < M; k++) { trace[k] *= pc * pc; trace[M + k] *= pc * pc; } }
    const a = areas[i], q = p * c + s * u / a, v = u * c - p * a * s;
    if (trace) { // Kinetic minus potential energy tells how far widening this section moves the resonance.
      const moving = (u * u + v * v) / a, pressed = (p * p + q * q) * a;
      trace[i] = moving - pressed; trace[M + i] = moving + pressed;
    }
    u = v; p = q;
  }
  return u;
}
export function resonances(areas, count = 4) {
  const found = [];
  let a = glottalFlow(areas, GRID);
  for (let f = 2 * GRID; f <= 5760 && found.length < count; f += GRID) {
    const b = glottalFlow(areas, f);
    if (a * b < 0) {
      let lo = f - GRID, hi = f, l = a, h = b;
      for (let k = 0; k < 3; k++) { // False position with the Illinois correction.
        const m = (lo * h - hi * l) / (h - l), v = glottalFlow(areas, m);
        if (v * l > 0) { lo = m; l = v; h /= 2; } else { hi = m; h = v; l /= 2; }
      }
      found.push((lo * h - hi * l) / (h - l));
    }
    a = b;
  }
  while (found.length < count) found.push(5760);
  return found;
}

const BASIS = 10;
const basis = Array.from({ length: BASIS }, (_, k) => Float64Array.from({ length: M }, (_, i) => Math.cos(Math.PI * (k + 1) * (i + 0.5) / M)));
const bend = (areas, q, free) => areas.map((a, i) => {
  let s = 0;
  for (let k = 0; k < BASIS; k++) s += q[k] * basis[k][i];
  return clamp(a * Math.exp(clamp(s, -2.2, 2.2) * free[i]), 0.02, 14);
});
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) for (let r = i + 1; r < n; r++) {
    const m = A[r][i] / A[i][i];
    for (let c = i; c < n; c++) A[r][c] -= m * A[i][c];
    b[r] -= m * b[i];
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i] -= A[i][c] * b[c]; b[i] /= A[i][i]; }
  return b;
}

/** Bends an area profile gently until its resonances reach the planner's vowel targets. */
export function tune(areas, target, weight, free, q, rounds) {
  for (let round = 0; round < rounds; round++) {
    const shape = bend(areas, q, free), now = resonances(shape);
    // One pass per resonance tells how every section shifts it, so nothing has to be tried out.
    const J = basis.map(() => [0, 0, 0, 0]), pull = new Float64Array(2 * M);
    now.forEach((f, j) => {
      glottalFlow(shape, f, pull);
      let energy = 0;
      for (let i = 0; i < M; i++) energy += pull[M + i];
      for (let k = 0; k < BASIS; k++) { let d = 0; for (let i = 0; i < M; i++) d += pull[i] * basis[k][i] * free[i]; J[k][j] = d / energy; }
    });
    const A = J.map((row, a) => J.map((col, b) => row.reduce((s, v, j) => s + weight[j] * v * col[j], 0) + (a === b ? 0.0015 : 0)));
    const b = J.map((row, a) => row.reduce((s, v, j) => s + weight[j] * v * clamp(Math.log(target[j] / now[j]), -0.25, 0.25), 0) - 0.0015 * q[a]);
    solve(A, b).forEach((d, k) => { q[k] += clamp(d, -0.35, 0.35); });
  }
  return q;
}

// Weighted average over time. The tongue has mass, so no part of it may jump or tremble.
function settler(rows, reach) {
  const w = Array.from({ length: 2 * reach + 1 }, (_, k) => 1 + Math.cos(Math.PI * (k - reach) / (reach + 1)));
  const sum = w.reduce((x, y) => x + y, 0);
  return (i, count) => rows[i].map((_, j) => {
    let v = 0;
    for (let k = -reach; k <= reach; k++) v += w[k + reach] * rows[clamp(i + k, 0, count - 1)][j];
    return v / sum;
  });
}
const settle = (rows, reach) => { const calm = settler(rows, reach); return rows.map((_, i) => calm(i, rows.length)); };

/** Opening left at the tightest point of a consonant, from 1.4 (free) down to 0 (closed). */
function gripOf(s, t, next, snap, part) {
  const d = s.t1 - s.t0, first = t < (s.t0 + s.t1) / 2;
  if (s.c === 'P' || s.c === 'A') {
    const release = s.release ?? s.t0 + d * (s.c === 'A' ? PARTING : 0.6), shutting = s.release ? 0.75 * snap : 0.026, slot = s.c === 'A' ? 0.12 : 0;
    if (t < release) return 1.4 * (1 - ease((t - s.t0 + shutting) / (shutting + 0.006)));
    const open = slot ? s.t1 - (s.strike ? part : 0.010) : release;
    // The air behind a stop throws the lips or the tongue apart: the gap grows fastest at the very start.
    if (!slot) { const x = clamp((t - open) / snap, 0, 1); return 1.4 * x * (2 - x); }
    return slot * ease((t - release) / 0.006) + (1.4 - slot) * ease((t - open) / (s.strike ? 0.026 : 0.034));
  }
  // Before another closed consonant the mouth stays shut until that one has taken over.
  const hold = next && 'NPA'.includes(next.c) ? 0.022 : 0;
  if (s.c === 'N') return 1.4 * (first ? 1 - ease((t - s.t0 + 0.018) / 0.030) : ease((t - s.t1 - hold + 0.012) / 0.030));
  if (s.c === 'F') {
    const tight = s.key === 'г' ? 0.4 : 'зж'.includes(s.key) ? 0.18 : s.key === 'х' ? 0.2 : 0.13;
    return tight + (1.4 - tight) * (first ? 1 - ease((t - s.t0 + 0.020) / 0.030) : s.strike ? ease((t - s.t1 + part) / 0.026) : ease((t - s.t1 + 0.010) / 0.030));
  }
  const taps = d >= 0.085 ? 2 : 1;
  let gap = 1.4;
  for (let n = 0; n < taps; n++) gap = Math.min(gap, 0.06 + 1.34 * ease(Math.abs(t - s.t0 - d * (n + 0.5) / taps) / 0.015));
  return gap;
}

/** Planner curves -> mouth shape every 2 ms, with real closures and releases.
 * The grips are cheap and known for the whole phrase at once. The shapes themselves are worked out
 * by `fill` only as far as the sound has come, so the first syllable never waits for the last one. */
export function mouthShapes({ plan, timbre }, { calmBody, calmBend, lateral, channel, hollow, snap, part, palate, broad, slide, dorsum } = settings, engine) {
  const { curves: c, telemetry: m, cr, N, segs } = plan;
  const ph = segs.filter(s => s.type === 'ph'), grips = [], cursors = [], tights = [], frames = [];
  for (let i = 0, cursor = 0, last = 16; i < N; i++) {
    const t = i / cr, near = [];
    while (cursor < ph.length - 1 && t >= ph[cursor].t1) cursor++;
    for (let k = Math.max(0, cursor - 1); k <= Math.min(ph.length - 1, cursor + 1); k++) {
      const s = ph[k];
      if (s.isVowel || !'PANFT'.includes(s.c)) continue;
      const gap = gripOf(s, t, ph[k + 1]?.t0 - s.t1 < 0.01 ? ph[k + 1] : null, snap, part);
      const [place, wide] = contact(s, { palate, broad, slide, back: dorsum });
      if (gap < 1.399) near.push([place, gap, ('PNA'.includes(s.c) ? 1.1 : 1.5) * wide, s]);
    }
    let tightest = 1.4, place = -1, kind = null;
    for (const [idx, gap, , s] of near) if (gap < tightest) { tightest = gap; place = idx; kind = s; }
    if (place >= 0) last = place;
    grips.push(near); cursors.push(cursor); tights.push([tightest, place, kind]);
    frames.push({ place: last, teeth: TOOTHED.has(kind?.key), dark: 'кґхг'.includes(kind?.key ?? '-'), tightest, nasal: kind?.c === 'N', murmurs: MURMURING.has(kind?.key) });
  }

  function bodyAt(i) {
    const t = i / cr, cursor = cursors[i], raw = m.areasAt(i), body = raw.slice(), own = t >= ph[0].t0 && ph[cursor];
    // The planner's own pinch is replaced by the grips, so a release can really open.
    for (const s of [ph[cursor - 1], own, ph[cursor + 1]]) {
      if (!s || s.isVowel || !'PANFT'.includes(s.c)) continue;
      const lo = Math.max(0, Math.round(s.cIdx) - 4), hi = Math.round(s.cIdx) + 4;
      const left = raw[lo], right = hi > M - 1 ? Math.max(raw[M - 1], 1.1) : raw[hi];
      for (let j = lo; j <= Math.min(M - 1, hi); j++) body[j] = Math.max(body[j], left + (right - left) * (j - lo) / (hi - lo));
    }
    // Air slips past the sides of л and over the loose lip of в, so neither is a narrow slot.
    if (own?.c === 'L' && own.key !== 'й' && !own.narrow) for (let j = 0; j < M; j++) body[j] = Math.max(body[j], 0.65);
    if (lateral && own?.key === 'л') for (let j = TONGUE + 1; j <= TONGUE + hollow; j++) body[j] = channel;
    return body.map(Math.log);
  }

  if (engine) {
    const { x, v } = engine;
    engine.set({ CR: cr, N, CALMBODY: calmBody, CALMBEND: calmBend });
    for (let i = 0; i < N; i++) {
      const [tightest, place, kind] = tights[i], open = ease((tightest - 0.1) / 0.6);
      v.GN[i] = grips[i].length;
      grips[i].forEach(([idx, gap, width], k) => v.GRIP.set([idx, gap, width], i * 9 + k * 3));
      v.TIGHT[i] = tightest; v.PLACE[i] = place;
      v.SHUT[i] = !kind || 'FT'.includes(kind.c) ? 0 : kind.c === 'N' ? 1 : kind.c === 'A' ? 2 : 3;
      v.TARGET.set([c.f1[i] / timbre, c.f2[i] / timbre, c.f3[i] / timbre, c.f4[i] / timbre], i * 4);
      v.WEIGHT.set([open, 0.25 + 0.75 * open, 0.15 + 0.45 * open, 0.03 + 0.12 * open], i * 4);
    }
    x.shapes_init();
    let ready = 0;
    return { frames, areas: v.AREAS, fill(count) {
      for (const end = Math.min(N, count + calmBend + calmBody + 2); ready < end; ready++) v.LOGS.set(bodyAt(ready), ready * M);
      x.shapes(count);
    } };
  }

  const bodies = [], bends = [], frees = [], shapes = [], q = new Array(BASIS).fill(0);
  const calmLogs = settler(bodies, calmBody), calmBends = settler(bends, calmBend), areas = new Float64Array(N * M);
  function shape(i) {
    while (bodies.length < Math.min(N, i + calmBody + 1)) bodies.push(bodyAt(bodies.length));
    const logs = calmLogs(i, N), free = new Float64Array(M).fill(1), [tightest] = tights[i];
    for (const [idx, gap, width] of grips[i]) {
      // The grip fades in from nothing, whatever the size of the mouth around it.
      const hold = ease((1.4 - gap) / 0.8);
      for (let j = 0; j < M; j++) {
        const pinch = Math.exp(-(((j - idx) / width) ** 2)) * hold, goal = Math.log(Math.max(gap, 0.02));
        logs[j] = Math.min(logs[j], logs[j] + (goal - logs[j]) * pinch);
        free[j] = Math.min(free[j], 1 - pinch);
      }
    }
    const open = ease((tightest - 0.1) / 0.6), target = [c.f1, c.f2, c.f3, c.f4].map(f => f[i] / timbre);
    const weight = [open, 0.25 + 0.75 * open, 0.15 + 0.45 * open, 0.03 + 0.12 * open], own = logs.map(Math.exp);
    if (i % 2 === 0) tune(own, target, weight, free, q, i ? 1 : 12);
    bends.push(q.slice()); frees.push(free); shapes.push(own);
  }
  let done = 0;
  function fill(count) {
    for (; done < Math.min(N, count); done++) {
      while (shapes.length < Math.min(N, done + calmBend + 1)) shape(shapes.length);
      const [tightest, place, kind] = tights[done], row = bend(shapes[done], calmBends(done, N), frees[done]);
      // The last millimetre closes exponentially: cutting the airflow at once would click.
      // The tongue peels away from м and н more gently, since air never builds up behind it.
      const near = kind?.c === 'N' ? 0.5 : 0.16;
      if (tightest < near && !'FT'.includes(kind.c)) {
        const shut = near * Math.exp(-6 * (1 - tightest / near)) + (kind.c === 'A' ? tightest * 0.9 : 0);
        row[place] = Math.min(row[place], shut);
      }
      areas.set(row, done * M);
    }
  }
  return { frames, areas, fill };
}

/** One sample is exactly one section, so a shorter tract simply runs faster. */
export const tractRate = timbre => C / SECTION * timbre;

export const settings = { pressure: 8000, opening: 0.11, breath: 0.36, hiss: 0.41, wall: 3.5, loss: 0.6, damp: 0.06, edge: 1.9, drain: 0.08, nasal: 3.2, liquid: 2.1, buzz: 3, bar: 1, throat: 32, lateral: 1, hollow: 5, channel: 0.45, teeth: 2, snap: 0.05, part: 0.016, palate: 1, broad: 1.5, slide: 3, dorsum: 0.4, alert: 0.8, crisp: 1, gloss: 8, soft: 0.45, buzzHiss: 0.17, air: 15000, crown: 17, crownAt: 9000, crownHiss: 0.35, crownBuzz: 0.9, mist: 0.12, rough: 0.4, phase: 0, skew: 0.24, twin: 0, lively: 1, leak: 0.004, quick: -0.04, sharp: 0.24, burst: 0.25, hum: 6, calm: 0.9, zh: 0.6, gh: 1.7, body: 0.35, thud: 0.12, z: 0.9, zhHiss: 0.038, zHiss: 0.056, shHiss: 0.16, chHiss: 0.2, flow: 2, roll: 2.8, buzzLevel: 2, loose: 0.2, keen: 1.6, narrow: 1.2, follow: 1.2, calmBody: 5, calmBend: 4, seed: 1 };

// The planner lowers the voice itself in sonorants because its filters cannot lose energy.
// Here the closed mouth already does that, so the folds keep working almost as in a vowel.
// How far each sound carries next to a vowel, balanced against recordings of a real speaker.
const carry = (s, o) => s.c === 'N' ? o.hum : s.c === 'L' ? o.flow : s.c === 'T' ? o.roll : 'зжг'.includes(s.key) ? o.buzzLevel : 1;
const voiceEffort = (s, o) => s.c === 'N' ? o.nasal : s.c === 'L' ? o.liquid : s.c === 'F' ? (s.key === 'ж' ? o.zh : s.key === 'з' ? o.z : s.key === 'г' ? o.gh : 1) * o.buzz : s.c === 'P' || s.c === 'A' ? o.bar : vowelEffort[s.key] ?? 1;
// Narrow vowels let less sound out. Speakers push them a little so that they stay clear beside а.
const vowelEffort = { 'а': 0.84, 'е': 0.97, 'о': 1.08, 'у': 1.18, 'и': 1.18, 'і': 1.3 };
// The lips of в only come near each other, so it hums almost like a vowel and hardly hisses.
// Noise at the lips or the back of the tongue has no hard teeth to strike, so it needs more air.
const hissEffort = (s, o) => s.key === 'с' ? o.sharp : s.key === 'ц' ? 0.5 * o.sharp : s.c === 'P' && !'хфг'.includes(s.key) ? o.burst : 'хфг'.includes(s.key) ? o.soft : s.key === 'в' ? o.loose : s.key === 'дж' || s.key === 'дз' ? 0.7 * o.buzzHiss / 0.42 : s.key === 'ж' ? o.zhHiss : s.key === 'з' ? o.zHiss : s.key === 'ш' ? o.shHiss : s.key === 'ч' ? o.chHiss : s.c === 'A' ? 0.7 : 1;
function perSound({ segs, cr, N }, value, slide = 0.012) {
  const raw = new Float32Array(N).fill(1), out = new Float32Array(N), reach = Math.round(slide * cr);
  for (const s of segs) if (s.type === 'ph') raw.fill(value(s), Math.floor(s.t0 * cr), Math.ceil(s.t1 * cr));
  for (let i = 0; i < N; i++) {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += raw[clamp(i + k, 0, N - 1)];
    out[i] = sum / (2 * reach + 1);
  }
  return out;
}

// Hiss fades in and out inside the neighbouring vowels, so each of them takes the strength of the
// nearest hissing sound. A strength of its own would let a burst of noise out at every join.
function hissPerSound({ segs, cr, N }, o) {
  const own = segs.map(s => s.type === 'ph' && ('PAF'.includes(s.c) || s.key === 'в') ? hissEffort(s, o) * (s.faint ?? 1) : null), out = new Float32Array(N).fill(1);
  let last = null;
  segs.forEach((s, i) => {
    const next = own.slice(i).find(v => v !== null) ?? last ?? 1, mid = own[i] === null ? (s.t0 + s.t1) / 2 : s.t0;
    out.fill(last ?? next, Math.floor(s.t0 * cr), Math.ceil(mid * cr));
    out.fill(next, Math.floor(mid * cr), Math.ceil(s.t1 * cr));
    last = own[i] ?? last;
  });
  return out;
}

/** Simulates the phrase in order. After every block it yields how many samples of `out` are final. */
export function* renderTract(take, options = {}, shapes = mouthShapes(take, { ...settings, ...options }), sound, engine) {
  const o = { ...settings, ...options }, { plan, timbre } = take, { curves: c, telemetry: m, cr, N } = plan;
  const rate = tractRate(timbre), total = plan.total + 0.05, length = Math.ceil(total * rate);
  const cycles = foldCycles(take, o.seed, o.rough, o.alert, o.twin).map(k => ({ ...k, oq: k.oq - o.quick }));
  const full = 0.11 / o.opening; // Folds that open less let less sound out; the later steps expect the usual strength.
  const effort = perSound(plan, s => voiceEffort(s, o)), rush = hissPerSound(plan, o), level = perSound(plan, s => s.c === 'N' ? 1 : carry(s, o), 0.018), bright = perSound(plan, s => 'сцз'.includes(s.key) ? 1 : 0), airy = perSound(plan, s => s.key === 'у' ? 0.65 : 1, 0.02); // Pursed lips let less breath through.
  // The extra hum of м and н belongs to the closed mouth only. Any left over once it opens would burst into the vowel.
  // While closing it takes over early, as the mouth fades; while opening it lets go at once.
  const shut = shapes.frames.map((f, i, all) => [f.nasal ? 1 - ease(f.tightest / (all[Math.min(i + 2, N - 1)].tightest < f.tightest ? 0.9 : 0.3)) : 0]);
  settle(shut, 2).forEach(([x], i) => { if (i < N) level[i] = Math.max(level[i], 1 + (o.hum - 1) * Math.min(x, shut[i][0] + 0.1)); });
  // Neighbouring voiced sounds share one unbroken flow of voice, within a word and across words alike.
  const strength = Float32Array.from(effort, (v, i) => v * c.av[i]), voice = Float32Array.from(c.av), rings = s => s?.type === 'ph' && (s.isVowel || 'NLT'.includes(s.c) || 'зжг'.includes(s.key));
  const run = plan.segs.filter(s => s.t1 > s.t0);
  for (let k = 0; k + 1 < run.length; k++) {
    // A long vowel starts to fade well before its end, so the bridge has to reach back to its strong part.
    const s = run[k], next = run[k + 1];
    if (!rings(s) || !rings(next)) continue;
    const a = Math.round((s.t1 - Math.min(0.11, (s.t1 - s.t0) / 2)) * cr), b = Math.round((next.t0 + Math.min(0.11, (next.t1 - next.t0) / 2)) * cr);
    for (const row of [strength, voice]) {
      const x = Math.max(1e-3, row[a]), y = Math.max(1e-3, row[b]);
      for (let i = a; i <= b; i++) row[i] = Math.max(row[i], x * (y / x) ** ease((i - a) / (b - a)));
    }
  }
  // A laugh breaking into the words cuts the voice off even where the bridge just filled it in.
  if (m.cut) for (let i = 0; i < N; i++) if (m.cut[i]) { strength[i] *= 1 - m.cut[i]; voice[i] *= 1 - m.cut[i]; }
  // While the mouth shuts for м or н the voice is still as strong as in the vowel. Raised by the full hum
  // it would thump at every join, so the sum of both never passes the loudness of the hum itself.
  if (o.calm) for (const s of plan.segs) if (s.c === 'N' && s.t1 > s.t0) {
    const centre = Math.round((s.t0 + s.t1) / 2 * cr), most = o.calm * strength[centre] * level[centre];
    for (let i = Math.max(0, Math.floor((s.t0 - 0.04) * cr)); i < Math.min(N, (s.t1 + 0.04) * cr); i++) if (level[i] > 1) level[i] = Math.max(0.5, Math.min(level[i], most / Math.max(1e-3, strength[i])));
  }
  // Within a syllable the overtones swell and fade more than the voice itself: folds that are
  // just starting or letting go close softly. Strength is judged against the loudest moment nearby.
  const vigour = new Float32Array(N).fill(1), near = Math.round(0.07 * cr);
  if (o.follow) for (let i = 0; i < N; i++) {
    let top = 1e-3;
    for (let k = Math.max(0, i - near); k <= Math.min(N - 1, i + near); k++) top = Math.max(top, voice[k]);
    vigour[i] = Math.max(0.2, voice[i] / top) ** o.follow;
  }
  // After a release the pressure behind the lips or tongue is gone at once, so the vowel starts bright.
  for (const s of plan.segs) if (s.release || s.strike) for (let i = Math.ceil((s.release ?? s.strike) * cr); i < Math.min(N, (s.t1 + 0.06) * cr); i++) {
    const fresh = o.crisp * (1 - ease((i / cr - s.t1 - 0.03) / 0.03));
    vigour[i] = Math.max(vigour[i], fresh);
  }
  // The vowel before a stop stays bright until the mouth shuts. Its last moments already tell which stop is coming.
  for (const s of plan.segs) if (s.release) for (let i = Math.max(0, Math.ceil((s.t0 - 0.06) * cr)); i < s.t0 * cr; i++) vigour[i] = Math.max(vigour[i], o.crisp * ease((i / cr - s.t0 + 0.06) / 0.03));
  // With the mouth shut and the folds still going, the neck itself hums. That low murmur is what makes б differ from п.
  const neck = settle(shapes.frames.map((f, i) => [f.murmurs ? 1 - ease(f.tightest / 0.3) : 0]), 2).map(([x]) => 1 + o.throat * x);
  // The soft palate moves more slowly than the tongue and starts early, colouring vowels beside м and н.
  const palate = new Float32Array(N), reach = Math.round(0.045 * cr);
  for (let i = 0; i < N; i++) {
    let s = 0, w = 0;
    for (let k = -reach; k <= reach; k++) { const g = 1 + Math.cos(Math.PI * k / (reach + 1)); s += g * m.velum[clamp(i + k, 0, N - 1)]; w += g; }
    palate[i] = s / w;
  }

  const aside = perSound(plan, s => s.key === 'л' ? 1 : 0, 0.016), round = perSound(plan, s => s.key === 'о' || s.key === 'у' ? 2 : 1, 0.02);
  const struck = perSound(plan, s => s.c === 'P' ? 1 : 0), hissing = perSound(plan, s => s.key === 'з' || s.key === 'ж' || s.key === 'в' ? o.crownBuzz : 'PAF'.includes(s.c) && s.key !== 'г' ? 1 : 0);

  if (engine) {
    const { x, v } = engine;
    engine.set({
      RATE: rate, LEN: length, LOSS: o.loss, DAMP: o.damp, WALL: o.wall, MIST: o.mist, LIVELY: o.lively, LATERAL: o.lateral, HOLLOW: o.hollow, DRAIN: o.drain, KEEN: o.keen, NARROW: o.narrow,
      BODY: o.body, THUD: o.thud, EDGE: o.edge, LEAK: o.leak, OPENING: o.opening, PRESS: o.pressure, BREATH: o.breath, HISS: o.hiss, AIR: o.air, CROWN: o.crown, CROWNAT: o.crownAt, CROWNHISS: o.crownHiss,
      GLOSS: o.gloss, SCALE: plan.gain * rate / 48000 * 0.01 * full, TIMBRE: timbre, SKEW: o.skew ?? 0.24, PHASE: o.phase ?? 0, TEETHN: o.teeth,
    });
    engine.fill({ STRENGTH: strength, VOICE: voice, LEVEL: level, AIRY: airy, TILT: c.tilt, VIGOUR: vigour, AH: c.ah, AF: c.af, RUSH: rush, OQ: m.oq, ASIDE: aside, NF: c.nf, NQ: c.nq, BRIGHT: bright, STRUCK: struck, PALATE: palate, NECK: neck, ROUND: round, HISSING: hissing });
    if (m.dim) engine.fill({ DIM: m.dim }); else engine.omit('DIM');
    shapes.frames.forEach((f, i) => { v.TEETH[i] = f.teeth ? 1 : 0; v.DARK[i] = f.dark ? 1 : 0; v.PLACE[i] = f.place; });
    x.tract_init(((o.noise ?? o.seed) * 104729) >>> 0);
    x.rs_init(rate / OUT_RATE);
    let next = 0;
    for (let from = 0; from < length; from += BLOCK) {
      const stop = Math.min(length, from + BLOCK);
      for (; next < cycles.length && cycles[next].t * rate <= stop; next++) { const k = cycles[next]; x.fold(k.t, k.period, k.oq, k.gain, k.loose); }
      shapes.fill(Math.ceil((stop + 12) / rate * cr) + 3);
      x.tract(from, stop);
      yield x.resample(stop, stop === length ? 1 : 0, v.RAW.length);
    }
    return;
  }

  const folds = foldOpening(cycles, length, rate, o), opening = folds.area, noise = random((o.noise ?? o.seed) * 104729);
  const mistTone = new Biquad('highpass', rate).set(8000, 0), mistEdge = new Biquad('highpass', rate).set(8000, 2), hiss = new Biquad('bandpass', rate), hollowHiss = new Biquad('bandpass', rate).set(1500, 1.6), breathTone = new Biquad('bandpass', rate).set(2200, 0.35);
  const zipper = new Biquad('lowpass', rate);
  // One spare zero at the end spares the inner loop a bounds check.
  const R = new Float64Array(M + 1), L = new Float64Array(M + 1), Rn = new Float64Array(NOSE), Ln = new Float64Array(NOSE);
  shapes.fill(1);
  const A = shapes.areas.slice(0, M), An = Float64Array.from(noseShape); An[0] = 1e-4;
  const loss = new Float64Array(M), lossN = new Float64Array(NOSE), r = new Float64Array(M), rn = new Float64Array(NOSE);
  for (let i = 1; i < NOSE - 1; i++) rn[i] = (An[i] - An[i + 1]) / (An[i] + An[i + 1]);
  for (let i = 0; i < NOSE; i++) lossN[i] = 1 - 0.018;
  // Soft walls and sideways waves swallow high overtones: neighbouring points of a travelling wave
  // blend a little, which damps in proportion to frequency squared and delays nothing.
  // Weighting by the narrower area keeps the energy from ever growing.
  const ahead = new Float64Array(M), behind = new Float64Array(M), stay = new Float64Array(M), aheadN = new Float64Array(NOSE), behindN = new Float64Array(NOSE);
  for (let i = 1; i < NOSE; i++) { const g = o.damp * 1.5 * Math.min(An[i - 1], An[i]); aheadN[i - 1] = i > 1 ? g / An[i - 1] : 0; behindN[i] = i > 1 ? g / An[i] : 0; }
  // The pocket's walls are soft. Hard ones would cut the same overtones out of every sound, like a pipe.
  const pocketArea = POCKET_AREA * 0.85;
  const Rp = new Float64Array(POCKET_LENGTH), Lp = new Float64Array(POCKET_LENGTH);
  const Rs = new Float64Array(o.hollow), Ls = new Float64Array(o.hollow);
  const end = () => ({ x: 0, y: 0, b0: 0, b1: 0, a1: 0 });
  const lip = end(), nostril = end();
  const radiate = (e, area) => { // Reflection from a piston in a baffle: resistance beside inductance.
    const res = 128 / (9 * Math.PI ** 2), l = 8 * Math.sqrt(area / Math.PI) / (3 * Math.PI * C) * 2 * rate * timbreScale;
    const a0 = l * res + res + l;
    e.b0 = (l * res - res - l) / a0; e.b1 = (-l * res - res + l) / a0; e.a1 = (-l * res + res - l) / a0;
  };
  const timbreScale = 1 / timbre;
  const reflect = (e, x) => { const y = e.b0 * x + e.b1 * e.x - e.a1 * e.y; e.x = x; e.y = y; return y; };
  radiate(nostril, An[NOSE - 1]);

  const atVelum = meeting(), atTongue = meeting(), atPocket = meeting();
  const portAt = x => { const i = Math.floor(x); return palate[i] + (palate[Math.min(N - 1, i + 1)] - palate[i]) * (x - i); };
  const neckAt = x => { const i = Math.floor(x); return 0.00035 * o.wall * (neck[i] + ((neck[i + 1] ?? neck[i]) - neck[i]) * (x - i)); };
  const out = new Float64Array(length), STEP = 12, goal = new Float64Array(M), dr = new Float64Array(M);
  const flat = shapes.areas;
  let mouth = 1, dMouth = 0, mouthOpen = 1, noseOpen = true;
  let puffing = 1, dark = false, sideOpen = false, teeth = 0, mist = 0, wall = 0, dWall = 0, dAv = 0, av = 0, ah = 0, af = 0, port = 0, place = 16, lastLip = 0, lastNose = 0, throat = 0, throat2 = 0, impedance = 1, dImpedance = 0, deep = 0, dNose = 0, spread = 0, oq = 0.6;
  // Flow derivative per second, back to the size the rest of the chain expects.
  const air = new Biquad('lowpass', rate).set(o.air, -2);
  // Rounded lips hide the upper overtones more than in a real mouth, whose cheeks and lips also ring.
  const gloss = new Biquad('peaking', rate);
  // Waves shorter than the mouth is wide no longer run along it, and one row of sections loses them. A live voice
  // keeps its overtones up to 15 kHz, so they get their strength back here. Hisses need only a part of that.
  const crown = new Biquad('highshelf', rate);
  const scale = plan.gain * rate / 48000 * 0.01, dry = new Float32Array(length), convert = resampler(dry, rate, OUT_RATE, sound);
  let loud = 0, slope = 0;
  for (let from = 0; from < length; from += BLOCK) {
  const stop = Math.min(length, from + BLOCK);
  folds.fill(stop);
  shapes.fill(Math.ceil((stop + STEP) / rate * cr) + 3);
  for (let n = from; n < stop; n++) {
    if (n % STEP === 0) {
      const t = n / rate, x = Math.min(N - 1.001, t * cr), i = Math.floor(x), f = x - i;
      const a = shapes.frames[i];
      // Where the mouth will be when this step ends, even if that lies in the next frame.
      const later = Math.min(N - 1.001, x + STEP / rate * cr), i2 = Math.floor(later), g = later - i2;
      const here = i * M, there = here + M, here2 = i2 * M, there2 = here2 + M;
      for (let j = 0; j < M; j++) { const x0 = flat[here + j], x2 = flat[here2 + j]; A[j] = x0 + (flat[there + j] - x0) * f; goal[j] = x2 + (flat[there2 + j] - x2) * g; }
      // Glide between shapes sample by sample. Steps would click against the steady airflow.
      for (let j = 0; j < M - 1; j++) {
        r[j] = (A[j] - A[j + 1]) / (A[j] + A[j + 1]);
        dr[j] = ((goal[j] - goal[j + 1]) / (goal[j] + goal[j + 1]) - r[j]) / STEP;
      }
      wall = neckAt(x); dWall = (neckAt(later) - wall) / STEP;
      mist = o.mist * at(airy, cr, t) / Math.max(1, at(level, cr, t)); // Hums are raised later; their breath must not rise with them.
      puffing = Math.min(1.5, (at(voice, cr, t) / 0.7) ** o.lively);
      mouthOpen = Math.min(1, shapes.frames[i].tightest / 1.2);
      mouth = A[M - 1]; dMouth = (goal[M - 1] - mouth) / STEP;
      for (let j = 0; j < M; j++) loss[j] = 1 - o.loss * Math.min(0.05, 0.0032 + 0.0030 / Math.sqrt(A[j]));
      for (let j = 1; j < M; j++) { const g = o.damp * Math.min(A[j - 1], A[j]); ahead[j - 1] = g / A[j - 1]; behind[j] = g / A[j]; }
      ahead[M - 1] = 0;
      av = at(strength, cr, t); dAv = (at(strength, cr, t + STEP / rate) - av) / STEP; zipper.set(at(c.tilt, cr, t) * o.edge * at(vigour, cr, t), -3); ah = at(c.ah, cr, t); af = at(c.af, cr, t) * at(rush, cr, t); oq = at(m.oq, cr, t);
      // Between phrases nothing sounds, so nothing is computed.
      if (av + ah + af < 1e-6) {
        let e = 0;
        for (let j = 0; j < M; j++) e = Math.max(e, Math.abs(R[j]), Math.abs(L[j]));
        for (let j = 0; j < NOSE; j++) e = Math.max(e, Math.abs(Rn[j]), Math.abs(Ln[j]));
        if (e < 0.05) { for (const x of [R, L, Rn, Ln, Rp, Lp]) x.fill(0); lip.x = lip.y = nostril.x = nostril.y = lastLip = lastNose = throat = throat2 = 0; n += STEP - 1; continue; }
      }
      port = portAt(x);
      const nose = 1e-4 + 1.6 * port ** 1.5, nose2 = 1e-4 + 1.6 * portAt(later) ** 1.5;
      rn[0] = (nose - An[1]) / (nose + An[1]); dNose = ((nose2 - An[1]) / (nose2 + An[1]) - rn[0]) / STEP;
      // With the palate shut and the last hum gone, the nose has nothing to do.
      if (port > 1e-4) noseOpen = true;
      else if (noseOpen) { let e = 0; for (let q = 0; q < NOSE; q++) e = Math.max(e, Math.abs(Rn[q]), Math.abs(Ln[q])); if (e < 0.02) { noseOpen = false; Rn.fill(0); Ln.fill(0); lastNose = 0; } }
      place = a.place; teeth = a.teeth ? o.teeth : 0; dark = a.dark; // The jet strikes the teeth and hisses there, not at the tongue.
      const side = o.lateral * at(aside, cr, t), side2 = o.lateral * at(aside, cr, t + STEP / rate);
      if (Math.max(side, side2) > 1e-3) sideOpen = true; else if (sideOpen) { sideOpen = false; Rs.fill(0); Ls.fill(0); }
      // Turbulent air in front of a narrowing drains the small cavity there.
      for (let j = place + 1; j < M; j++) loss[j] *= 1 - o.drain * Math.min(1, af * 2);
      for (let j = 0; j < M; j++) { stay[j] = (1 - ahead[j] - behind[j]) * loss[j]; ahead[j] *= loss[j]; behind[j] *= loss[j]; }
      radiate(lip, A[M - 1]);
      hiss.set(at(c.nf, cr, t) * (at(c.nf, cr, t) > 5000 ? o.keen : 1), Math.max(0.5, at(c.nq, cr, t) * (at(c.nf, cr, t) > 5000 ? o.narrow : 0.55)));
      deep = o.body * at(bright, cr, t) + o.thud * at(struck, cr, t); // The jet of с and ц also rustles softly below its whistle, and a burst thuds.
      if (dark) hollowHiss.set(at(c.nf, cr, t), 1.6);
      // Folds stand apart for voiceless breath and stay slightly open in soft voices.
      spread = o.leak + 0.02 * clamp(oq - 0.55, 0, 0.3) + 0.10 * ease(ah * 8) * (1 - ease(av * 6));
      meet(atVelum, A[VELUM], A[VELUM + 1], nose, goal[VELUM], goal[VELUM + 1], nose2, STEP);
      meet(atPocket, A[POCKET], A[POCKET + 1], pocketArea, goal[POCKET], goal[POCKET + 1], pocketArea, STEP);
      if (sideOpen) meet(atTongue, A[TONGUE], A[TONGUE + 1], side, goal[TONGUE], goal[TONGUE + 1], side2, STEP);
      impedance = RHO * C / A[0]; dImpedance = (RHO * C / goal[0] - impedance) / STEP;
    }
    av += dAv;
    // Airflow through the folds reacts to the pressure the throat sends back.
    const back = L[0] * stay[0] + L[1] * ahead[0], z = impedance += dImpedance, lung = o.pressure * av * av;
    // Real folds close like a zip, not all at once, which rounds the edge of every pulse.
    const Ag = o.opening * Math.max(0, zipper.run(opening[n])) + spread, drive = lung - 2 * back;
    const k2 = 0.5 * RHO * 1.2 / (Ag * Ag), k1 = z + 1.2e-2 * 1.8e-2 / (Ag ** 3) * 0.3;
    const u = Math.sign(drive) * (Math.sqrt(k1 * k1 + 4 * k2 * Math.abs(drive)) - k1) / (2 * k2);
    const white = noise(), voiced = Math.min(1, av * 3);
    const puff = 1 - voiced + voiced * (0.15 + 1.5 * opening[n]);
    // Breath leaving an open mouth: faint, above 7 kHz, in time with the folds. Without it the mouth sounds covered.
    out[n] += mistEdge.run(mistTone.run(white)) * Math.min(1.2, av) * puffing * (0.25 + opening[n]) * mouthOpen * mist;
    const soft = breathTone.run(white), gust = soft * (ah + 0.02 * av) * puff * 900 * o.breath;
    const into = back + z * u + gust;

    // Scattering between neighbouring sections.
    // The long cavity in front of к and х lets only its own pitch through.
    const raw = hiss.run(white) + deep * soft, hissNow = (dark ? 2 * hollowHiss.run(raw) : raw) * af * 5200 * o.hiss * (1 + 0.8 * voiced * (opening[n] - 0.5));
    const spot = Math.min(M - 1, place + 1 + teeth);
    let before = R[0], here = R[0], lastL = L[0], right = here * stay[0] + R[1] * ahead[0];
    R[0] = into;
    for (let j = 0; j < M - 1; j++) {
      const plain = j <= POCKET ? POCKET : noseOpen && j <= VELUM ? VELUM : sideOpen && j <= TONGUE ? TONGUE : M - 1;
      for (; j < plain; j++) {
        const k = j + 1, a = ahead[k], b = behind[k], c0 = stay[k], l = L[k];
        const left = l * c0 + lastL * b + L[k + 1] * a, was = here;
        here = R[k]; lastL = l;
        const w = (r[j] += dr[j]) * (right - left);
        L[j] = left + w;
        const next = here * c0 + was * b + R[k + 1] * a;
        R[k] = right + w; right = next;
      }
      if (j === M - 1) break;
      const k = j + 1, a = ahead[k], b = behind[k], c0 = stay[k], l = L[k];
      const left = l * c0 + lastL * b + L[k + 1] * a;
      before = here; here = R[k]; lastL = l;
      const nextRight = here * c0 + before * b + R[k + 1] * a;
      if (j === VELUM) {
        slip(atVelum); rn[0] += dNose;
        const nose = Ln[0] * lossN[0], p = atVelum.a * right + atVelum.b * left + atVelum.c * nose;
        L[j] = p - right; R[k] = p - left;
        // Nasal branch.
        let rr = Rn[0] * lossN[0], was = Rn[0], now = Rn[0], wasL = Ln[0]; Rn[0] = p - nose;
        for (let q = 0; q < NOSE - 1; q++) {
          const m = q + 1, x = Ln[m], end = m < NOSE - 1;
          const l2 = (x + behindN[m] * (wasL - x) + (end ? aheadN[m] * (Ln[m + 1] - x) : 0)) * lossN[m];
          was = now; now = Rn[m]; wasL = x;
          const next = (now + behindN[m] * (was - now) + (end ? aheadN[m] * (Rn[m + 1] - now) : 0)) * lossN[m], w = rn[q] * (rr - l2);
          Rn[m] = rr + w; Ln[q] = l2 + w; rr = next;
        }
        const reflected = reflect(nostril, rr), uN = (rr - reflected) * An[NOSE - 1] / (RHO * C);
        Ln[NOSE - 1] = reflected;
        out[n] += uN - lastNose; lastNose = uN;
      } else if (j === TONGUE) {
        slip(atTongue);
        const side = Ls[0] * 0.98, p = atTongue.a * right + atTongue.b * left + atTongue.c * side, last = o.hollow - 1;
        L[j] = p - right; R[k] = p - left;
        const end = Rs[last] * 0.98;
        for (let q = last; q > 0; q--) Rs[q] = Rs[q - 1];
        for (let q = 0; q < last; q++) Ls[q] = Ls[q + 1];
        Rs[0] = p - side; Ls[last] = end;
      } else {
        slip(atPocket);
        const side = Lp[0] * 0.93, p = atPocket.a * right + atPocket.b * left + atPocket.c * side;
        L[j] = p - right; R[k] = p - left;
        const end = Rp[POCKET_LENGTH - 1] * 0.93;
        for (let q = POCKET_LENGTH - 1; q > 0; q--) Rp[q] = Rp[q - 1];
        for (let q = 0; q < POCKET_LENGTH - 1; q++) Lp[q] = Lp[q + 1];
        Rp[0] = p - side; Lp[POCKET_LENGTH - 1] = end;
      }
      right = nextRight;
    }
    R[spot] += hissNow;
    const reflected = reflect(lip, right), uL = (right - reflected) * (mouth += dMouth) / (RHO * C);
    L[M - 1] = reflected;
    out[n] += uL - lastLip; lastLip = uL;
    // The voice bar of б, д, ґ reaches the air through the throat walls.
    throat += (into + back - throat) * 0.035; throat2 += (throat - throat2) * 0.035;
    out[n] += throat2 * (wall += dWall);
  }
  for (let n = from; n < stop; n++) {
    if (n % 64 === 0) {
      const t = n / rate, dim = m.dim ? 1 - 0.62 * at(m.dim, cr, t) : 1;
      air.set(o.air * dim + 3800 * at(bright, cr, t) * Math.min(1, 3 * at(c.af, cr, t)), -2);
      crown.set(o.crownAt, 0.8, o.crown * dim * (1 - (1 - o.crownHiss) * at(hissing, cr, t) - o.crownHiss * at(struck, cr, t)));
      gloss.set(3300, 0.55, o.gloss * (at(round, cr, t) - 1));
      loud = at(level, cr, t) * scale; slope = (at(level, cr, t + 64 / rate) * scale - loud) / 64;
    }
    dry[n] = gloss.run(crown.run(air.run(out[n]))) * loud * full;
    loud += slope;
  }
  yield convert(stop, stop === length);
  }
}

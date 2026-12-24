// Last touches on the airway voice: a tone that does not ring like a pipe, and steady syllable loudness.
import { bands } from './bands.mjs';
import { Biquad, OUT_RATE } from './dsp.mjs';
import { shout } from './shout.mjs';
import { breathDepth, breathDip } from './laugh.mjs';

export const BANDS = [240, 480, 900, 1500, 2500, 3500, 4800, 7000];
const WIDTH = [1.3, 1.3, 1.3, 1.5, 1.9, 2.1, 2, 1.6];

/** A filter that changes nothing, for the empty places in a row of four. */
const plain = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

/** A plain tube has the same strong upper resonances in every vowel. Soft cheeks, lips and
 * throat damp them differently for each sound; the gains per band were measured on recordings. */
// What the model lacks against a live voice in every sound alike: the open ring just above 1 kHz,
// the sparkle near 4 kHz and the air above 8 kHz. Without them the voice comes as if through cloth.
// A tube rings a little too much near 7 kHz, and a microphone hears hardly anything above 17 kHz.
export const openness = { ring: 4.5, sparkle: 3.5, air: 5, dip: -3, top: 17000, floor: 0.8, size: 1 };
/** Works on `signal` in place, in order, up to the sample it is given. */
export function toner(signal, { segs, curves }, gains = bands, options = {}, engine) {
  const o = { ...openness, ...options };
  const step = 48, count = Math.ceil(signal.length / step) + 1, reach = Math.round(0.02 * OUT_RATE / step);
  const rows = BANDS.map(() => new Float32Array(count));
  for (const s of segs) {
    const g = s.type === 'ph' && gains[s.tone ?? s.key];
    if (g) rows.forEach((row, b) => row.fill(g[b], Math.floor(s.t0 * OUT_RATE / step), Math.ceil(s.t1 * OUT_RATE / step)));
  }
  // The colour of one syllable melts into the next, with no edge in between.
  const sung = segs.filter(s => s.hue), hues = BANDS.map(() => new Float32Array(count)), middle = s => (s.t0 + s.t1) / 2 * OUT_RATE / step;
  sung.forEach((s, i) => {
    const n = sung[i + 1] ?? s, a = i ? middle(s) : 0, b = sung[i + 1] ? middle(n) : count;
    for (let k = Math.ceil(a); k < Math.min(count, b); k++) { const x = ease((k - a) / (b - a)); hues.forEach((row, j) => { row[k] = s.hue[j] + (n.hue[j] - s.hue[j]) * x; }); }
  });
  // The last number is how much louder or softer the sound is as a whole.
  const whole = new Float32Array(count);
  for (const s of segs) if (s.type === 'ph' && gains[s.key]?.[8]) whole.fill(gains[s.key][8], Math.floor(s.t0 * OUT_RATE / step), Math.ceil(s.t1 * OUT_RATE / step));
  const span = Math.round(0.02 * OUT_RATE / step), gain = whole.map((_, n) => { let v = 0; for (let k = -span; k <= span; k++) v += whole[Math.min(count - 1, Math.max(0, n + k))]; return 10 ** (v / (2 * span + 1) / 20); });
  const weights = Array.from({ length: 2 * reach + 1 }, (_, k) => 1 + Math.cos(Math.PI * (k - reach) / (reach + 1))), sum = weights.reduce((a, b) => a + b, 0);
  const filters = BANDS.map(() => new Biquad('peaking', OUT_RATE));
  const [ring, sparkle, air, dip] = [[1200 * o.size, 1.6, o.ring], [4400 * o.size, 2.8, o.sparkle], [11500, 1, o.air], [6800, 1, o.dip]].map(b => new Biquad('peaking', OUT_RATE).set(...b));
  const top = new Biquad('lowpass', OUT_RATE).set(o.top, -3);
  // Puffs of air leave a rumble below the voice itself, which a live recording does not have. The border follows the speaker's lowest notes.
  const notes = [...curves.f0].filter((_, i) => curves.av[i] > 0.1).sort((a, b) => a - b), lowest = notes[Math.floor(notes.length * 0.03)] ?? 100;
  const rumble = o.floor ? [-5.3, 2.3].map(q => new Biquad('highpass', OUT_RATE).set(Math.max(30, lowest * o.floor), q)) : [];
  if (engine) {
    const { x, v } = engine;
    rows.forEach((row, b) => v.TROWS.set(row, b * count)); hues.forEach((row, b) => v.HUES.set(row, b * count));
    v.GAIN.set(gain); v.GAIN[count] = gain[count - 1];
    engine.filters(x.btone(), 0, [...(rumble.length ? rumble : [plain, plain]), ...filters.map(() => plain), ring, sparkle, air, dip, top, plain]);
    let done = 0;
    return ready => done = x.tone(done, ready, count, o.size);
  }
  let n = 0;
  return ready => {
    while (n < ready) {
      const k = Math.floor(n / step), end = Math.min(ready, (k + 1) * step);
      if (n % step === 0) filters.forEach((filter, b) => {
        let v = 0;
        for (let j = -reach; j <= reach; j++) v += weights[j + reach] * (rows[b][k + j] ?? 0);
        filter.set(Math.min(10500, BANDS[b] * o.size), WIDTH[b], v / sum + hues[b][k]);
      });
      for (let i = n; i < end; i++) signal[i] *= gain[k] + (gain[k + 1] - gain[k]) * (i / step - k);
      for (const filter of rumble) filter.pass(signal, n, end);
      for (const filter of filters) filter.pass(signal, n, end);
      for (const filter of [ring, sparkle, air, dip, top]) filter.pass(signal, n, end);
      n = end;
    }
    return n;
  };
}

export const steadiness = { burst: 3, keep: 0.05, most: 10, room: -13.5 };

const USUAL = -17.5; // dB, how loud the ear finds a typical vowel straight from the tract.

/** Roughly how loud the ear finds a sample: low hum counts less, the 1-4 kHz range a little more. */
function earing() {
  const hp = new Biquad('highpass', OUT_RATE).set(420, -3), ear = new Biquad('peaking', OUT_RATE).set(2600, 0.7, 2.5);
  return x => ear.run(hp.run(x));
}

// dB for a word that is only a hum (plain level) or only a hiss (as the ear hears it).
const carried = { hum: -19, hiss: -25 };

/** Brings every syllable to the strength the speaker meant it to have. Chance swings of the mouth shape go.
 * A syllable only has to be compared with the next one, so the sound can leave one syllable behind the simulation.
 * Works on `signal` in place and returns how many samples are final. */
export function evener(signal, { segs }, options = {}, engine) {
  const o = { ...steadiness, ...options }, size = signal.length, win = Math.round(0.012 * OUT_RATE);
  const ear = earing(), power = engine?.v.POW ?? new Float64Array(size + 1);
  engine?.x.ear_init();
  const level = t => { const i = Math.round(t * OUT_RATE), a = Math.max(0, i - win), b = Math.min(size, i + win); return 10 * Math.log10((power[b] - power[a]) / Math.max(1, b - a) + 1e-12); };
  const spots = segs.filter(s => s.isVowel || s.carries).map(s => ({ s, t: (s.t0 + s.t1) / 2, half: (s.t1 - s.t0) * 0.3, gain: 0, lift: 0 }));
  // Raising a quiet syllable must not raise the burst before it as well, or it pops out like a click.
  const bursts = segs.filter(s => s.release && 'птк'.includes(s.key)), filled = filler(signal, segs), heard = [];
  if (engine) {
    spots.forEach((s, i) => engine.v.SPOTS.set([s.t, s.half, 0, 0], i * 4));
    bursts.forEach((s, i) => engine.v.BURSTS.set([s.t0, s.release], i * 2));
  }
  let known = 0, weighed = 0, given = 0, k = 0, j = 0;
  function weigh({ s }, spot) {
    if (s.carries) { // A word without vowels has nothing to be compared with. It gets a fixed level of its own.
      const a = Math.round((s.t0 + 0.02) * OUT_RATE), b = Math.max(a + 1, Math.min(size, Math.round((s.t1 - 0.02) * OUT_RATE)));
      let sum = 1e-12;
      for (let i = a; i < b; i++) sum += signal[i] ** 2;
      const own = s.carries === 'hum' ? 10 * Math.log10(sum / (b - a)) : 10 * Math.log10((power[b] - power[a]) / (b - a) + 1e-12);
      spot.gain = Math.max(-20, Math.min(14, carried[s.carries] - own));
      return;
    }
    const levels = [];
    for (let t = s.t0 + 0.008; t < s.t1; t += 0.004) levels.push(level(t));
    levels.sort((a, b) => b - a);
    const own = levels[Math.floor(levels.length * 0.2)] ?? USUAL;
    // A note that is whistled instead of sung has no voice to raise.
    if (own < USUAL - 40) { spot.gain = spots[weighed - 2]?.gain ?? 0; return; }
    // The voice's usual level is learned on the way. Until then a typical one stands in for part of it.
    // A whisper has no voice to learn the usual level from.
    if (!s.whispered) { heard.push(own); heard.sort((a, b) => a - b); }
    const middle = heard.length ? (heard[Math.floor(heard.length * 0.6)] * heard.length + USUAL * 2) / (heard.length + 2) : USUAL;
    const lift = Math.min(o.most, Math.max(-o.most, o.keep * (own - middle) + middle + s.effort - own));
    // The ear hardly counts a deep note, but its wave still needs room. Pressed against the limit it crackles.
    const a = Math.round(s.t0 * OUT_RATE), b = Math.min(size, Math.round(s.t1 * OUT_RATE));
    let sum = 0;
    for (let i = a; i < b; i++) sum += signal[i] ** 2;
    const room = Math.min(0, o.room - 10 * Math.log10(sum / Math.max(1, b - a) + 1e-12) - (lift - middle + USUAL));
    let loud = s.loud ?? 0;
    // Extra force for a shout, a marked word or an angry or frightened line must not press the wave against the limiter. Only a shout goes past the knee.
    if ((s.shouted || s.marked || s.feel) && loud > 0) {
      let top = 1e-3;
      for (let i = a; i < b; i++) top = Math.max(top, Math.abs(signal[i]));
      loud = Math.max(0, Math.min(loud, 20 * Math.log10((s.shouted ? shout.peak : 0.74) / top) - (lift - middle + USUAL + room)));
    }
    s.plain = 10 * Math.log10(sum / Math.max(1, b - a) + 1e-12) + lift - middle + USUAL + room + loud;
    spot.lift = lift + room; // Against this voice itself, which is what the limit for bursts means.
    spot.gain = lift - middle + USUAL + room + loud; // Against one fixed level, the same for every line.
  }
  return (ready, last) => {
    if (engine && ready > known) { engine.x.ear(0, known, ready); known = ready; }
    for (; known < ready; known++) power[known + 1] = power[known] + ear(signal[known]) ** 2;
    while (weighed < spots.length && (last || Math.round(spots[weighed].s.t1 * OUT_RATE) + win <= known)) weigh(spots[weighed], spots[weighed++]);
    const next = spots[weighed], end = !next || last ? ready : weighed ? Math.min(ready, Math.floor((spots[weighed - 1].t + spots[weighed - 1].half) * OUT_RATE)) : 0;
    if (engine && end > given) {
      spots.slice(0, weighed).forEach((s, i) => engine.v.SPOTS.set([s.gain, s.lift], i * 4 + 2));
      if (spots.length) engine.x.even(given, end, spots.length, bursts.length, o.burst);
      given = end;
    }
    for (; given < end; given++) {
      if (!spots.length) continue;
      const t = given / OUT_RATE;
      while (k < spots.length - 1 && t > spots[k + 1].t - spots[k + 1].half) k++;
      const a = spots[k], b = spots[k + 1];
      let g = a.gain, lift = a.lift;
      if (b && t > a.t + a.half) { const x = ease((t - a.t - a.half) / (b.t - b.half - a.t - a.half)); g += (b.gain - a.gain) * x; lift += (b.lift - a.lift) * x; }
      while (j < bursts.length && t > bursts[j].release + 0.025) j++;
      if (lift > o.burst && bursts[j] && t > bursts[j].t0) g += (o.burst - lift) * ease((t - bursts[j].t0) / 0.02) * (1 - ease((t - bursts[j].release - 0.008) / 0.017));
      signal[given] *= 10 ** (g / 20);
    }
    return filled(given, last);
  };
}

// How far below its vowel each voiceless sound stays, in dB. The teeth and the palate make some of them ring
// by chance as loudly as the vowel itself, and such a jet of noise is all the listener notices.
const below = { 'ш': 12, 'ч': 12, 'дж': 10, 'ц': 9.5, 'дз': 11, 'с': 10, 'к': 13, 'т': 14, 'х': 14, 'h': 13, 'ф': 16, 'п': 15 };

// The same for voiced sounds, by the plain height of the wave. The hum behind a closed mouth is a trace of the
// voice, and a ringing й or н beside a thin vowel must not jump out of the word.
const humming = { 'б': -9, 'д': -9, 'ґ': -9 }, RINGING = 0.5, EDGE = 1.5;

/** Holds hisses, bursts and hums under the vowel they belong to. Weak ones are left as they are.
 * The strength of each vowel (`plain`) comes from the evener, which hands a consonant over after both its vowels. */
export function husher(signal, { segs }, { calm = 1 } = {}, engine) {
  const hop = Math.round(OUT_RATE / 1000), size = signal.length, steps = Math.ceil(size / hop) + 1, win = 5, wide = 7, hold = 3, soft = 4, look = wide + hold + soft + 1;
  const cap = new Float32Array(steps).fill(Infinity), power = engine?.v.POWH ?? new Float64Array(size + 1), raw = engine?.v.HRAW ?? new Float32Array(steps), gain = engine?.v.HGAIN ?? new Float32Array(steps);
  const ear = earing(), run = segs.filter(s => s.t1 > s.t0);
  run.forEach((s, i) => {
    const depth = calm && s.type === 'ph' && (s.carries === 'hiss' ? 3 : breathDepth(s) || below[s.key]);
    if (!depth) return;
    const near = [run.slice(0, i).findLast(v => v.isVowel), run.slice(i + 1).find(v => v.isVowel)].filter(Boolean).map(v => v.effort ?? 0), push = run.slice(i + 1).find(v => v.isVowel)?.loud ?? run.slice(0, i).findLast(v => v.isVowel)?.loud ?? 0;
    const most = USUAL - depth * calm + (near.length ? Math.min(1.5, Math.max(-5, Math.max(...near))) : 0) + 0.7 * push, next = run[i + 1];
    // Before another consonant or a pause the last air of a burst still comes out after the mouth has moved on.
    const opens = next?.isVowel ? s.strike ?? s.t1 - 0.004 : s.t1 + 0.018, end = next?.isVowel ? 0.016 : 0.04;
    for (let k = Math.max(0, Math.floor((s.t0 - 0.002) * 1000)); k < Math.min(steps, (s.t1 + end) * 1000); k++) {
      const t = k / 1000;
      // Where the voice comes in, the limit opens up along with it.
      const open = Math.max(ease((s.t0 + 0.008 - t) / 0.008), ease((t - opens) / (next?.isVowel ? 0.014 : 0.022)));
      cap[k] = Math.min(cap[k], most - breathDip(s, t) + open * (depth + 8));
    }
  });
  const level = engine?.v.PLAIN ?? new Float64Array(size + 1), vowelBy = (i, way) => { for (let n = 1; n < 4; n++) { const v = run[i + way * n]; if (!v || v.type !== 'ph') return; if (v.isVowel) return v; } };
  /** The highest plain level a voiced sound may have at this moment. */
  function ceiling(t, i) {
    const s = run[i];
    if (!s || s.type !== 'ph' || below[s.key]) return Infinity;
    if (s.isVowel) return (t < s.t0 + 0.035 && run[i - 1]?.type === 'ph') || (t > s.t1 - 0.035 && run[i + 1]?.type === 'ph') ? (s.plain ?? Infinity) + 2 * EDGE : Infinity;
    const near = Math.max(vowelBy(i, -1)?.plain ?? -Infinity, vowelBy(i, 1)?.plain ?? -Infinity);
    if (near === -Infinity) return Infinity;
    const depth = humming[s.key];
    if (depth === undefined) return near + RINGING;
    const shut = (run[i - 1]?.type === 'ph' ? ease((t - s.t0) / 0.012) : 1) * (1 - ease((t - (s.release ?? s.t1 - 0.006)) / 0.012));
    return near + EDGE + (depth - EDGE) * shut;
  }
  let known = 0, judged = 0, shaped = 0, given = 0, at = 0;
  return (ready, last) => {
    if (engine && ready > known) { engine.x.ear(1, known, ready); known = ready; }
    for (; known < ready; known++) { power[known + 1] = power[known] + ear(signal[known]) ** 2; level[known + 1] = level[known] + signal[known] ** 2; }
    const sure = last ? steps : Math.floor(ready / hop);
    for (; judged < (last ? steps : sure - wide); judged++) {
      const a = Math.max(0, (judged - win) * hop), b = Math.min(ready, (judged + win) * hop);
      raw[judged] = cap[judged] === Infinity || b <= a ? 0 : Math.min(0, cap[judged] - 10 * Math.log10((power[b] - power[a]) / (b - a) + 1e-12));
      const t = judged / 1000;
      while (at < run.length - 1 && t >= run[at].t1) at++;
      const most = calm ? ceiling(t, at) : Infinity, c = Math.max(0, (judged - wide) * hop), d = Math.min(ready, (judged + wide) * hop);
      if (most < Infinity && d > c) raw[judged] = Math.min(raw[judged], most - 10 * Math.log10((level[d] - level[c]) / (d - c) + 1e-12));
    }
    const settled = last ? steps : judged - hold - soft;
    if (engine && settled > shaped) {
      engine.x.hshape(shaped, settled, steps); shaped = settled;
      if (last) gain[steps] = gain[steps - 1];
    }
    for (; shaped < settled; shaped++) {
      let sum = 0, weight = 0;
      for (let k = -soft; k <= soft; k++) {
        let least = 0;
        for (let q = -hold; q <= hold; q++) least = Math.min(least, raw[shaped + k + q] ?? 0);
        const w = 1 + Math.cos(Math.PI * k / (soft + 1));
        sum += w * least; weight += w;
      }
      gain[shaped] = 10 ** (sum / weight / 20);
    }
    const end = last ? ready : Math.max(given, Math.min(ready, (sure - look) * hop));
    if (engine && end > given) { engine.x.hgain(given, end); given = end; }
    for (; given < end; given++) { const k = Math.floor(given / hop), f = given / hop - k; signal[given] *= gain[k] + ((gain[k + 1] ?? gain[k]) - gain[k]) * f; }
    return given;
  };
}

/** Where a vowel meets м or н the sound may sink for a moment while the mouth shuts and the nose is still
 * opening. Such a hollow is heard as a hiccup, so it is found in the finished sound and gently filled. */
function filler(signal, segs, allowed = 2.5, width = 0.032) {
  const run = segs.filter(s => s.t1 > s.t0), half = Math.round(0.008 * OUT_RATE), around = 0.1;
  const joins = run.flatMap((s, i) => { const next = run[i + 1]; return next && (s.isVowel && next.c === 'N' || s.c === 'N' && next.isVowel) ? [s.t1] : []; });
  const level = t => {
    let sum = 1e-12;
    for (let c = Math.round(t * OUT_RATE), i = Math.max(0, c - half); i < Math.min(signal.length, c + half); i++) sum += signal[i] ** 2;
    return 10 * Math.log10(sum / (2 * half));
  };
  function mend(join) {
    let low = Infinity, spot = join;
    for (let t = join - 0.03; t <= join + 0.03; t += 0.004) { const v = level(t); if (v < low) { low = v; spot = t; } }
    let before = -Infinity, after = -Infinity;
    for (let t = 0.02; t <= 0.06; t += 0.004) { before = Math.max(before, level(spot - t)); after = Math.max(after, level(spot + t)); }
    const lift = Math.min(6, Math.min(before, after) - low - allowed);
    if (lift <= 0) return;
    for (let k = Math.max(0, Math.round((spot - width) * OUT_RATE)); k < Math.min(signal.length, (spot + width) * OUT_RATE); k++)
      signal[k] *= 10 ** (lift * (0.5 + 0.5 * Math.cos(Math.PI * (k / OUT_RATE - spot) / width)) / 20);
  }
  let i = 0;
  return (ready, last) => {
    while (i < joins.length && (last || (joins[i] + around) * OUT_RATE <= ready)) mend(joins[i++]);
    return i < joins.length ? Math.max(0, Math.min(ready, Math.floor((joins[i] - around) * OUT_RATE))) : ready;
  };
}

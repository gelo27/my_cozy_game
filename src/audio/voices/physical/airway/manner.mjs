// What makes a line sound spoken by somebody rather than read out: "е-е…" while thinking, the word the speaker means (*завтра*), quick small words, a smile or sadness on the lips and
// a whisper (~тихо~).
import { isCall, isLaugh } from './calls.mjs';
import { random } from './dsp.mjs';

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

export const manner = {
  // Small words pass quicker. The marked word is longer, higher and stronger, and what follows it stays low.
  light: 0.9, stress: 1.16, rise: 3, peak: 5, fall: 1.6, effort: 1.6, loud: 2, after: 2.5, weaker: 2.5,
  // A thinking sound: seconds of its vowel and its м, semitones under the voice, dB, and how central the vowel turns.
  filler: { vowel: 0.36, hum: 0.26, pitch: -1.6, sink: 0.9, effort: -2.5, blur: 0.35 },
  // A whisper: dB against the voice and strength of the air.
  whisper: { loud: -8, air: 2.6, hue: [5, 5, 4, 1.5, -1, -2.5, -3.5, -4] },
};

// Lips and larynx of each kind of line. Spread lips shorten the mouth (smile > 0), pushed-out lips and a low
// larynx lengthen it; bright: overtones, air: breath in the voice, lax: openness of the folds.
const faces = {
  bouncy: { smile: 0.04, bright: 1.05 }, excited: { smile: 0.05, bright: 1.08 }, tender: { smile: 0.025, air: 1.15 },
  sarcastic: { smile: 0.02 }, sad: { smile: -0.035, bright: 0.86, air: 1.35, lax: 0.04 }, quiet: { smile: -0.02, bright: 0.92, air: 1.2 },
  // Anger and fear, measured on CREMA-D actors whose emotion listeners recognised by voice alone, against the same
  // actor's neutral take of the same sentence. lift: semitones the whole voice rises (less in a voice that is
  // already high), range: how much of the melody's swing is kept, loud: dB, pop: strength of the bursts,
  // tremble: semitones of the quick shake of a frightened voice, hue: dB per band of BANDS on every vowel. Brightness
  // has to be given as hue: the evener brings each syllable back to its own colour, whatever the source does.
  // Anger: pressed folds, a raised, hard voice and strong consonants.
  angry: { lift: 5, loud: 3, lax: -0.1, pop: 1.3, hue: [-2, -1.5, -0.5, 2.5, 3.5, 3.5, 3, 2] },
  // Fear: high, narrow and a little shaky, but hardly brighter than calm speech.
  scared: { lift: 7, range: 0.75, loud: 2, air: 1.1, tremble: 0.18 },
  // Through laughter: smiling, higher and breathy. The jerks of the laugh itself are in through.mjs.
  laughing: { smile: 0.05, lift: 3, range: 1.15, air: 1.3, bright: 1.05 },
  // Through tears: lips pulled down, a higher, shaking, breathy and darker voice.
  crying: { smile: -0.04, lift: 4, range: 1.2, air: 1.4, lax: 0.05, loud: -1, tremble: 0.45, hue: [1, 1, 0, -1, -2, -2, -2, -2] },
};
export const faceOf = style => faces[style] ?? {};
const highVoice = basePitch => Math.min(1, Math.max(0, (basePitch - 224) / 220));

const plainText = w => (w?.text ?? '').toLowerCase().replace(/[-‑–]/g, '');
// е-е, еее, ееем, э-э, uh, um, erm. «Ну» counts only when it trails off: «Ну… добре».
const thinking = /^(?:[еэ]+м*|u+h+|u+m+|e+r+m*|a+h*m+)$/u;
const isFiller = (s, after) => s.type === 'ph' && Boolean(s.w) && (thinking.test(plainText(s.w)) || (/^н[уy]+$/u.test(plainText(s.w)) && after?.kind === 'ellipsis'));

/** Marks the thinking sounds and the word the writer marked. */
export function prepare(segs) {
  const out = [];
  const pauseAfter = i => segs.slice(i + 1).find(n => n.type === 'pause' || (n.type === 'ph' && n.w !== segs[i].w));
  let focused = false;
  // The vowel that carries a marked word: its stressed one, or the first one of a little word such as «я».
  const carrier = new Map();
  for (const s of segs) if (s.w?.focus && s.isVowel && !isCall(s) && (s.isStressed || !carrier.has(s.w))) if (s.isStressed || !segs.some(n => n.w === s.w && n.isStressed)) carrier.set(s.w, s);
  segs.forEach((s, i) => {
    if (s.type === 'pause') focused = false;
    const after = pauseAfter(i);
    if (isFiller(s, after?.type === 'pause' ? after : null)) { out.push({ ...s, filler: true }); return; }
    // A word written between * marks carries the sentence. A filler or a call has its own tune.
    // What follows it in the same phrase loses its own accents.
    const ahead = !focused && s.isVowel && s.isStressed && [...carrier.values()].some(v => v.t0 > s.t0 && !segs.slice(i, segs.indexOf(v)).some(n => n.type === 'pause'));
    const own = carrier.get(s.w) === s ? { ...s, marked: true } : ahead ? { ...s, beforeMark: true } : s.w?.focus && s.type === 'ph' ? { ...s, markedWord: true } : focused && s.type === 'ph' ? { ...s, afterMark: true } : s;
    if (own.marked) focused = true;
    out.push(own);
  });
  return out;
}

/** How much longer a sound lasts. Before normalisation (`light`) and after it (`own`). */
export const lightLength = s => s.w?.isFunc && !s.isStressed && !s.w.focus && !isCall(s) ? manner.light : 1;
export function ownLength(s, d) {
  if (s.filler) return Math.max(d, s.isVowel ? manner.filler.vowel : s.c === 'N' && s.wordFinal ? manner.filler.hum : d);
  return s.marked ? d * manner.stress : s.markedWord && s.isVowel ? d * 1.05 : d;
}

/** The level tune of a filler, in semitones over the voice. */
export const fillerTune = x => manner.filler.pitch - manner.filler.sink * ease(x);

/** Whispered words and the face of the line, in the curves the tract is driven with. */
export function mannerOut(segs, c, oq, cr, N, style, basePitch = 224, seed = 1) {
  const span = (a, b, set) => { for (let k = Math.max(0, Math.ceil(a * cr)); k < Math.min(N, b * cr); k++) set(k, k / cr); };
  const face = faceOf(style);
  // The marked word is said with more force, past what the evener would give an ordinary stressed vowel.
  for (const s of segs) if (s.marked) s.loud = (s.loud ?? 0) + manner.loud;
  if (face.loud || face.hue) for (const s of segs) if (s.isVowel && !isLaugh(s)) {
    s.loud = (s.loud ?? 0) + (face.loud ?? 0); s.feel = true;
    if (face.hue) s.hue = (s.hue ?? face.hue.map(() => 0)).map((v, b) => v + face.hue[b]);
  }
  if (face.lift || face.range) feel(c, cr, N, face, basePitch, seed);
  if (face.bright || face.air || face.lax) for (const s of segs) if (s.isVowel && !isLaugh(s)) span(s.t0, s.t1, k => {
    c.tilt[k] *= face.bright ?? 1; c.ah[k] *= face.air ?? 1; oq[k] = Math.min(0.84, oq[k] + (face.lax ?? 0));
  });
  // A whisper: the folds stay apart and only air passes. It flows strongest through vowels and weaker
  // through м, н, л and р. Voiced hisses and stops lose their voice and keep their own noise.
  const all = style === 'whisper', quiet = new Float32Array(N), flow = new Float32Array(N);
  for (const s of segs) if (s.type === 'ph' && (all || s.whisper)) {
    const a = Math.max(0, Math.round(s.t0 * cr)), b = Math.min(N, Math.round(s.t1 * cr));
    quiet.fill(1, Math.max(0, a - Math.round(0.02 * cr)), Math.min(N, b + Math.round(0.03 * cr)));
    flow.fill(s.isVowel ? 1 : 'NLT'.includes(s.c) ? 0.45 : 0, a, b);
  }
  if (all || segs.some(s => s.whisper)) {
    const blur = (row, w) => { const out = new Float32Array(N); for (let i = 0; i < N; i++) { let v = 0, n = 0; for (let k = Math.max(0, i - w); k <= Math.min(N - 1, i + w); k++) { v += row[k]; n++; } out[i] = v / n; } return out; };
    const soft = blur(quiet, 6), air = blur(flow, 5);
    for (let i = 0; i < N; i++) if (soft[i]) {
      const q = soft[i];
      c.ah[i] += (Math.max(c.ah[i], manner.whisper.air * air[i]) - c.ah[i]) * q;
      c.av[i] *= 1 - q;
      oq[i] += (0.84 - oq[i]) * q;
    }
    // Air alone colours a vowel mostly high up. A little of its body is given back below.
    for (const s of segs) if (s.isVowel && (all || s.whisper)) { s.loud = (s.loud ?? 0) + manner.whisper.loud; s.whispered = true; s.hue = (s.hue ?? manner.whisper.hue.map(() => 0)).map((v, b) => v + manner.whisper.hue[b]); }
  }
}

/** The pitch of a moved voice: raised as a whole, its swing narrowed, and in fear shaken a few times a second. */
function feel(c, cr, N, face, basePitch, seed) {
  let sum = 0, n = 0;
  for (let i = 0; i < N; i++) if (c.av[i] > 0.1) { sum += Math.log2(c.f0[i]); n++; }
  const centre = n ? sum / n : Math.log2(basePitch), lift = (face.lift ?? 0) * (1 - 0.3 * highVoice(basePitch)) / 12, keep = face.range ?? 1;
  const next = random(seed), shake = face.tremble ?? 0, every = Math.round(cr * 0.08);
  let phase = 0, rate = 6, depth = 1;
  for (let i = 0; i < N; i++) {
    if (shake && i % every === 0) { rate = 6 + 1.5 * next(); depth = 0.75 + 0.25 * next(); } // No two shakes alike.
    phase += 2 * Math.PI * rate / cr;
    const wave = shake ? shake * depth * Math.sin(phase) : 0;
    c.f0[i] = 2 ** (centre + (Math.log2(c.f0[i]) - centre) * keep + lift + wave / 12);
    if (shake) c.av[i] *= 1 + 0.5 * wave;
  }
}

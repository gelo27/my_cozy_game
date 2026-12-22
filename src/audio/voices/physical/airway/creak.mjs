// A falling phrase often ends in creak: the folds slacken, close hard and meet at long, uneven intervals,
// about half as often as in the voice before it. Live speakers do it at most ends of conversational sentences
// (CREMA-D, men and women alike: three ends in four) and much less when they read aloud (Lada: one in eight).
import { random } from './dsp.mjs';
import { isRest } from './phrase.mjs';
import { isCall, isHeld, isLaugh, isScream } from './calls.mjs';

export const creak = {
  // Share of falling phrase ends that creak, for a low and a high voice, by language.
  often: { en: [0.45, 0.3], uk: [0.25, 0.15], ru: [0.25, 0.15] }, low: 224, high: 444,
  // How the mood of a line changes that share.
  mood: { sad: 1.6, quiet: 1.4, tender: 1.15, sarcastic: 1.2, bouncy: 0.5, excited: 0, surprised: 0, confused: 0, scared: 0, whisper: 0, laughing: 0, crying: 1.5 },
  length: [0.05, 0.09], into: 0.025, // Seconds of creak before the voice ends (the fading trace after it creaks too), and how long the folds take to slacken.
  fall: 1, // Semitones the end must lie under the phrase's middle: a rising end is a question and never creaks.
  // In the folds: pitch against the voice before it, how uneven the intervals are, how unequal the pulses, how much more closed.
  pitch: 0.48, uneven: 0.22, unequal: 0.35, closed: 0.16,
};

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const voicedTail = s => s.type === 'ph' && (s.isVowel || 'NLT'.includes(s.c));

/** How far each moment of the phrase has sunk into creak, 0..1, on the curve clock. Undefined when none does. */
export function creakCurve(segs, f0, cr, N, { lang = 'uk', basePitch, style, seed }) {
  const [low, high] = creak.often[lang] ?? creak.often.uk, x = Math.min(1, Math.max(0, (basePitch - creak.low) / (creak.high - creak.low)));
  const share = (low + (high - low) * x) * (creak.mood[style] ?? 1);
  if (share <= 0) return undefined;
  const next = random(seed), curve = new Float32Array(N), log = t => Math.log2(f0[Math.min(N - 1, Math.max(0, Math.round(t * cr)))]);
  let start = 0, any = false;
  segs.forEach((s, i) => {
    if (!isRest(s) || i === 0) return;
    const phrase = segs.slice(start, i), vowels = phrase.filter(v => v.isVowel);
    start = i + 1;
    const chance = (next() + 1) / 2, last = vowels.at(-1);
    if (!last || chance >= share) return;
    if (isCall(last) || isLaugh(last) || isHeld(last) || isScream(last) || last.shouted || last.filler || last.whisper || last.whispered || last.cut || last.trails || last.sigh || last.outraged) return;
    // The voice ends with the last vowel or the м, н, л, р right after it.
    let end = last.t1;
    for (const n of phrase.slice(phrase.indexOf(last) + 1)) { if (!voicedTail(n)) break; end = n.t1; }
    const middle = vowels.map(v => log((v.t0 + v.t1) / 2)).sort((a, b) => a - b)[vowels.length >> 1];
    if (12 * (middle - log(Math.max(last.t0, end - 0.03))) < creak.fall) return;
    const span = creak.length[0] + (creak.length[1] - creak.length[0]) * (next() + 1) / 2, from = Math.max(last.t0 + 0.03, end - span);
    for (let k = Math.max(0, Math.floor((from - 0.01) * cr)); k < Math.min(N, Math.ceil((end + 0.15) * cr)); k++) curve[k] = Math.max(curve[k], ease((k / cr - from) / creak.into));
    any = true;
  });
  return any ? curve : undefined;
}

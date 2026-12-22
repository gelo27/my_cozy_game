// How the writer's signs are said (phonetics/textMarks.ts) and how some punctuation ends a phrase:
//   «Я… не знаю»   the voice thins out and breathes, and the tune hangs instead of falling;
//   «Я хот— ні»    the word stops dead: the folds shut, no fading, no fall, a short pause;
//   «Ти що?!»      outrage: the tune shoots up at the end, the voice is pressed and louder;
//   «я-я-я»        each start is short and a little higher, and the folds shut before the next one;
//   «ех…», *зітхає* a long breath out with a voice that sinks and dies in it;
//   «~~тремчу~~»   pitch and loudness shake several times a second.
import { random } from './dsp.mjs';
import { isRest } from './phrase.mjs';
import { isCall, isLaugh } from './calls.mjs';

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

export const marks = {
  // length: the last vowel before «…», fade: how much of the voice it loses, air: breath in it, hang: lowest semitones of its tune.
  trail: { length: 1.35, fade: 0.55, air: 0.3, hang: -1.2 },
  // length: of the last sound of a broken word, pause: seconds after it at most.
  cut: { length: 0.75, pause: 0.13 },
  // rise: semitones the end shoots up, loud: dB, tight: closure of the folds, hue: dB per band (brighter, as anger is).
  outrage: { rise: 3, loud: 2.5, tight: 0.9, hue: [-1, -1, 0, 1.5, 2.5, 2.5, 2, 1.5] },
  // length: of each start, gap: seconds of shut folds after it, lift: semitones.
  stutter: { length: 0.55, gap: 0.085, lift: 1.5 },
  // vowel and breath: least seconds, from and to: semitones over the sigh, air: strength of the breath.
  sigh: { vowel: 0.36, breath: 0.34, from: 1.5, to: -5, air: 0.8, loud: -4 },
  // depth: semitones, rate: shakes a second, loud: share of the voice that shakes with it. Quick enough to be heard
  // inside one syllable: a slower shake only bends the tune.
  tremble: { depth: 0.8, rate: 9, loud: 0.35 },
  // Through laughter one vowel in a phrase is laughed: it breaks into pulses on bursts of breath, each pulse lower.
  laughed: { length: 1.45, least: 0.26, beat: 0.13, gap: 0.055, hop: 2.6, step: 1.3, breath: 0.75, cut: 0.8, chance: 0.8 },
};

/** Marks what the phrase endings and the writer's signs ask of each sound. Works on copies. */
export function markPhrases(segs, style, seed) {
  const out = segs.map(s => ({ ...s })), next = random(seed);
  let start = 0;
  out.forEach((s, i) => {
    if (!isRest(s) && i < out.length - 1) return;
    const phrase = out.slice(start, i + (isRest(s) ? 0 : 1)), vowels = phrase.filter(v => v.isVowel && !isCall(v)), kind = isRest(s) ? s.kind : null;
    start = i + 1;
    if (kind === 'ellipsis' && vowels.length) { for (const v of vowels) v.trailPhrase = true; vowels.at(-1).trails = true; }
    if (kind === 'surprised_question') for (const v of phrase) if (v.type === 'ph') v.outraged = true;
    // A sigh: «ех…», «ох.», never «ах!» or «ох?», which are surprise.
    if (kind !== 'excl' && kind !== 'excl_strong' && kind !== 'question' && kind !== 'surprised_question')
      for (const v of phrase) if (v.type === 'ph' && v.w?.reaction?.style === 'sigh') v.sigh = true;
    // Through laughter: the longest stressed vowel of most phrases is laughed.
    if (style === 'laughing' && vowels.length >= 2 && (next() + 1) / 2 < marks.laughed.chance) {
      const own = vowels.filter(v => v.isStressed && !isLaugh(v) && !v.sigh);
      const best = own.sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0))[0];
      if (best) best.laughed = true;
    }
  });
  // The broken word: its last sound, and every vowel in it, for the tune.
  out.forEach((s, i) => { if (s.cut && s.type === 'ph' && !(out[i + 1]?.type === 'ph' && out[i + 1].cut)) s.cutEnd = true; });
  return out;
}

/** Length of a sound after the signs. `i` is its place in `segs`. */
export function markedLength(segs, i, d) {
  const s = segs[i], before = segs.slice(0, i).findLast(n => n.type === 'ph');
  if (s.type !== 'ph') {
    // The folds shut between the starts of a stutter, and a broken word is followed at once by the next.
    if (before?.stutter === 'part' && !isRest(s)) return marks.stutter.gap;
    if (before?.stutter === 'part' && isRest(s)) return Math.max(d, marks.stutter.gap);
    if (before?.cutEnd && isRest(s)) return Math.min(d, marks.cut.pause);
    return d;
  }
  if (s.stutter === 'part') return s.isVowel ? Math.max(0.045, d * marks.stutter.length) : d * 0.8;
  if (s.cutEnd) return d * marks.cut.length;
  if (s.sigh) return Math.max(d, s.isVowel ? marks.sigh.vowel : marks.sigh.breath);
  if (s.laughed) return Math.max(d * marks.laughed.length, marks.laughed.least);
  if (s.trails && !s.filler) return d * marks.trail.length;
  return d;
}

/** The tune of a vowel after the signs: [centre, step in, step out]. */
export function markedTune(s, role, tune) {
  if (s.trailPhrase && /^(nucleus|after)/.test(role ?? '')) { tune[0] = Math.max(tune[0], marks.trail.hang); tune[1] *= 0.4; tune[2] = Math.max(tune[2] * 0.3, -0.5); }
  return tune;
}

/** Shapes the curves the tract is driven with. Returns where the voice must stop even between ringing sounds. */
export function marksOut(segs, c, oq, cr, N, cut, seed) {
  const span = (a, b, set) => { for (let k = Math.max(0, Math.ceil(a * cr)); k < Math.min(N, b * cr); k++) set(k, k / cr); };
  const stop = cut ?? new Float32Array(N), next = random(seed);
  let stopped = false;
  const shut = (a, b) => { // The folds close: no voice, no breath, and the tract may not bridge it.
    stopped = true;
    span(a - 0.012, b + 0.012, (k, t) => {
      const x = Math.min(ease((t - a + 0.012) / 0.012), 1 - ease((t - b) / 0.012));
      c.av[k] *= 1 - x; c.ah[k] *= 1 - x; stop[k] = Math.max(stop[k], x);
    });
  };
  segs.forEach((s, i) => {
    const d = s.t1 - s.t0, nextSound = segs.slice(i + 1).find(n => n.type === 'ph');
    // «…» and a broken word: the voice does not fall away at the end, it hangs where it is.
    if ((s.trails || (s.cut && s.isVowel)) && d > 0.04) {
      const hold = c.f0[Math.min(N - 1, Math.round((s.t0 + 0.2 * d) * cr))] * 2 ** (-0.4 / 12);
      span(s.t0 + 0.2 * d, s.t1 + 0.04, k => { c.f0[k] = Math.min(Math.max(c.f0[k], hold), hold * 2 ** (1.2 / 12)); });
    }
    if (s.trails) span(s.t0, s.t1 + 0.03, (k, t) => {
      const x = ease(((t - s.t0) / d - 0.3) / 0.7);
      c.av[k] *= 1 - marks.trail.fade * x; c.ah[k] = Math.max(c.ah[k], marks.trail.air * x * (1 - ease((t - s.t1) / 0.03))); oq[k] = Math.min(0.84, oq[k] + 0.1 * x);
    });
    if (s.cutEnd) {
      // Pressed shut at once: the folds close for a moment before the silence.
      span(s.t1 - 0.03, s.t1, k => { oq[k] = Math.min(oq[k], 0.45); });
      shut(s.t1 - 0.006, nextSound ? Math.max(s.t1, nextSound.t0 - 0.02) : s.t1 + 0.1);
    }
    if (s.stutter === 'part' && nextSound && nextSound.stutter) {
      span(s.t0 - 0.02, s.t1, (k, t) => { c.f0[k] *= 2 ** (marks.stutter.lift * ease((t - s.t0 + 0.02) / 0.02) / 12); });
      if (!(nextSound.w === s.w)) { span(s.t1 - 0.02, s.t1, k => { oq[k] = Math.min(oq[k], 0.5); }); shut(s.t1 - 0.004, nextSound.t0 - 0.008); }
    }
    if (s.outraged && s.isVowel) {
      s.loud = (s.loud ?? 0) + marks.outrage.loud; s.feel = true;
      s.hue = (s.hue ?? marks.outrage.hue.map(() => 0)).map((v, b) => v + marks.outrage.hue[b]);
      span(s.t0, s.t1, k => { oq[k] *= marks.outrage.tight; });
    }
    if (s.sigh && s.isVowel) sigh(s, segs.slice(i + 1).filter(n => n.type === 'ph' && n.w === s.w && n.t0 >= s.t1));
  });
  // ?!: from the last stressed vowel to the end the tune shoots up.
  let start = 0;
  segs.forEach((s, i) => {
    if (!isRest(s)) return;
    const phrase = segs.slice(start, i);
    start = i + 1;
    if (s.kind !== 'surprised_question') return;
    const vowels = phrase.filter(v => v.isVowel), from = vowels.findLast(v => v.isStressed) ?? vowels.at(-1);
    if (!from) return;
    const a = from.t0 - 0.03, b = Math.max(a + 0.05, vowels.at(-1).t1);
    span(a, s.t0 + 0.05, (k, t) => { c.f0[k] *= 2 ** (marks.outrage.rise * ease((t - a) / (b - a)) / 12); });
  });
  // ~~…~~: a shake that never repeats exactly.
  let phase = 0, rate = marks.tremble.rate, depth = 1;
  const every = Math.round(0.08 * cr), shaking = new Float32Array(N);
  for (const s of segs) if (s.tremble && s.type === 'ph') span(s.t0 - 0.02, s.t1 + 0.02, k => { shaking[k] = 1; });
  for (let i = 0, w = 0; i < N; i++) {
    w += (shaking[i] - w) * 0.05;
    if (i % every === 0) { rate = marks.tremble.rate * (1 + 0.2 * next()); depth = 0.75 + 0.25 * next(); }
    phase += 2 * Math.PI * rate / cr;
    if (w < 1e-3) continue;
    const wave = w * depth * Math.sin(phase);
    c.f0[i] *= 2 ** (marks.tremble.depth * wave / 12); c.av[i] *= 1 + marks.tremble.loud * wave;
  }
  function sigh(v, breath) {
    const o = marks.sigh, end = breath.at(-1)?.t1 ?? v.t1, a = v.t0;
    let top = 0;
    span(a, v.t1, k => { top = Math.max(top, c.av[k]); });
    const pitch = c.f0[Math.min(N - 1, Math.round(a * cr))];
    v.loud = (v.loud ?? 0) + o.loud;
    span(a, end + 0.02, (k, t) => {
      const x = (t - a) / (end - a), y = (t - a) / (v.t1 - a);
      c.f0[k] = pitch * 2 ** ((o.from + (o.to - o.from) * ease(x)) / 12);
      oq[k] = Math.min(0.84, oq[k] + 0.2);
      if (t < v.t1) {
        // The voice swells for a moment, then sinks into the breath.
        c.av[k] = top * ease(y / 0.15) * (1 - ease((y - 0.15) / 0.85)) ** 1.3;
        c.ah[k] = Math.max(c.ah[k], o.air * (0.45 + 0.55 * ease(y)));
      } else {
        c.av[k] = 0;
        c.ah[k] = Math.max(c.ah[k], o.air) * (1 - ease((t - v.t1) / (end - v.t1)));
      }
    });
  }
  return stopped || cut ? stop : undefined;
}

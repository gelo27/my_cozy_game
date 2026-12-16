import { captions, trioScore, type Trio } from './PamPam';
import type { UtterancePlan } from './articulatory/planner';

// W.mp3, 30.400–32.000. One cell is a sixteenth at 150 BPM (100 ms).
const first = 'оC#4 - іEb4 іEb4 аEb4 - іEb4 оC#4';
const hook = first + ' оC#4 іEb4 іEb4 іEb4 аEb4 - іEb4 .';
const cut = first + ' оC#4 іEb4 іEb4 іEb4 оC#4 оC#4 оC#4 іEb4';
const double = first + ' ' + first;
const rest = Array(16).fill('.').join(' ');
const pulse = 'Eb3 . . . Eb3 . . . Eb3 . . . Eb3 . . .';
const bounce = 'Eb3 . Bb3 . Eb3 . Bb3 . Eb3 . Bb3 . Eb3 . Bb3 .';
const bars: Trio[] = [
  [hook, rest, rest],
  [rest, hook, rest],
  [hook, rest, 'Eb3 . . . . . . . Eb3 . . . . . . .'],
  [rest, hook, pulse],
  [hook, rest, pulse],
  [double, rest, bounce],
  ['оC#4 - іEb4 іEb4 оC#4 - іEb4 іEb4 оC#4 - оC#4 - оC#4 - оC#4 -', rest, pulse],
  [rest, rest, rest],
  // Exposed vocal pickup, then the alternating hook and stutter over vocal bass.
  [hook, rest, rest],
  [cut, rest, rest],
  [hook, rest, pulse],
  [cut, rest, pulse],
  [rest, hook, pulse],
  [rest, cut, pulse],
  [hook, rest, bounce],
  [cut, rest, bounce],
  [rest, hook, bounce],
  [rest, cut, bounce],
  [hook, rest, bounce],
  [hook, rest, rest],
];

export function oiiaTrio() {
  const part = (voice: 0 | 1 | 2) => {
    const score = trioScore(voice, [{
      bars, tempo: bars.map(() => 150 * 2), // trioScore counts eighth notes at double tempo
      levels: [1, 1, 0.74],
    }], 16, 0);
    return voice === 2 ? score : { ...score, style: 'oiia', vibrato: false, legato: false };
  };
  const song = part(0);
  return { song, lines: captions(song.text), backing: [part(1), part(2)] };
}

// Re-articulate consecutive vowels instead of gliding over a repeated pitch.
// Short releases leave air before the next attack, including between identical і's.
export function shapeOiia({ segs, curves: c, cr }: UtterancePlan) {
  c.av.fill(0);
  c.ah.fill(0);
  c.af.fill(0);
  for (const s of segs) {
    if (!s.isVowel) continue;
    const long = s.dur > 0.15;
    const beat = Math.round((s.t0 - segs[0].t0) * 10) % 16;
    const muted = beat === 8 && s.key === 'о' && !long;
    const end = long ? (s.key === 'о' ? 0.124 : 0.173) : 0.076;
    for (let i = Math.ceil(s.t0 * cr); i < s.t1 * cr; i++) {
      const t = i / cr - s.t0;
      const gate = Math.max(0, Math.min(1, t / 0.006, (end - t) / 0.022));
      const level = s.key === 'о' ? (long ? 0.46 : 0.55) : s.key === 'і' ? 1.06 - 5 * t : 0.87 - 0.6 * t;
      c.av[i] = gate * level;
      if (s.key === 'о') {
        c.f0[i] = long ? 278 + 34 * Math.min(1, t / 0.09) : muted ? 270 : 277;
        c.f1[i] = long ? 506 : muted ? 294 : 410;
        c.f2[i] = long ? 900 : muted ? 1350 : 1110;
      } else if (s.key === 'і') {
        c.f0[i] = 308 + 4 * Math.sin(50 * t);
        c.f1[i] = 395;
        c.f2[i] = 2750;
        c.f3[i] = 3190;
      } else {
        c.f0[i] = 312 + 12 * Math.sin(32 * t);
        c.f1[i] = 946;
        c.f2[i] = 1580;
      }
    }
  }
}

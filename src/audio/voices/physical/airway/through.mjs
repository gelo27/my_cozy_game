// Speech mixed with another state of the body: words said through laughter or through tears.
// Through laughter people do not chop every word: they smile, breathe more, laugh outright between clauses (the
// planner puts a «хе-хе» in a line that has none) and now and then laugh a vowel itself, «ва-а-адав», the voice
// breaking on bursts of breath at the laugh's own falling pitch (Trouvain; Nwokah et al.: speech-laughs are
// higher, breathier and pulsed at the rate of laughter, and they come in short islands, not over whole sentences).
// Through tears the voice shakes and now and then cracks upwards into a thin, high note, and in the pauses the
// breath is drawn in jerks, a sob ending with a catch in the throat.
import { random } from './dsp.mjs';
import { isRest } from './phrase.mjs';
import { isCall, isLaugh } from './calls.mjs';
import { marks } from './marks.mjs';

const ease = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

export const through = {
  // chance: share of stressed vowels where the voice cracks, crack: semitones up, hold: seconds of the cracked note;
  // sob: jerks of breath drawn in a pause, each `pull` seconds, how strong, and the catch at the end of the last.
  crying: { chance: 0.35, crack: 7, hold: 0.11, sob: 3, pull: 0.075, air: 1.5, catch: 0.022, room: 0.15 },
};

/** Breaks the vowels of a laughing speaker into pulses, or gives a crying one cracks and sobs. Returns where the
 * voice is cut off, 0..1: the tract bridges dips between ringing sounds, and these breaks must survive it. */
export function throughOut(segs, c, oq, cr, N, style, seed) {
  if (style === 'laughing') return laughing(segs, c, oq, cr, N, random(seed));
  if (style === 'crying') crying(segs, c, oq, cr, N, random(seed));
}

const spoken = s => s.isVowel && !isCall(s) && !isLaugh(s);

function laughing(segs, c, oq, cr, N, next) {
  const o = marks.laughed, cut = new Float32Array(N);
  // A laughed vowel: the voice keeps breaking on bursts of breath, «ва-а-адав», and each pulse comes out lower than
  // the one before, as the bursts of a laugh do. One such vowel a phrase; the rest of the words are only smiled.
  for (const s of segs) {
    if (!s.laughed) continue;
    const beat = o.beat * (1 + 0.1 * next());
    for (let n = 0, at = s.t0 + 0.07 + 0.02 * next(); at < s.t1 - 0.05; n++, at += beat * (1 + 0.12 * next())) {
      const a = at, b = at + o.gap * (0.85 + 0.15 * next()), lift = o.hop - o.step * n;
      for (let k = Math.max(0, Math.floor((a - 0.01) * cr)); k < Math.min(N, Math.ceil((b + beat) * cr)); k++) {
        const t = k / cr, x = (t - a) / (b - a), shut = x > 0 && x < 1 ? Math.sin(Math.PI * x) : 0;
        if (t < s.t1) {
          cut[k] = Math.max(cut[k], o.cut * ease(shut * 1.6));
          c.ah[k] = Math.max(c.ah[k], o.breath * ease(shut * 1.4));
          oq[k] = Math.min(0.84, oq[k] + 0.15 * shut);
        }
        // The pulse after the burst sets in at its own height and sinks a little.
        if (t >= b && t < s.t1 + 0.03) c.f0[k] *= 2 ** (lift * (0.7 + 0.3 * Math.exp(-(t - b) / 0.05)) * ease((t - b) / 0.015) / 12);
      }
    }
  }
  return cut;
}

function crying(segs, c, oq, cr, N, next) {
  const o = through.crying;
  // The voice cracks upwards into a thin note on some stressed vowels.
  for (const s of segs) {
    if (!spoken(s) || !s.isStressed || (next() + 1) / 2 > o.chance) continue;
    const d = s.t1 - s.t0, a = s.t0 + d * (0.25 + 0.3 * (next() + 1) / 2), b = Math.min(s.t1 + 0.02, a + o.hold);
    for (let k = Math.max(0, Math.floor(a * cr)); k < Math.min(N, Math.ceil(b * cr)); k++) {
      const t = k / cr, up = ease((t - a) / 0.012) * (1 - ease((t - b + 0.02) / 0.02));
      c.f0[k] *= 2 ** (o.crack * up / 12);
      oq[k] = Math.min(0.84, oq[k] + 0.15 * up); // A thin, falsetto-like voice: the folds hardly close.
      c.ah[k] += 0.4 * up;
    }
  }
  // In a long enough pause the breath is drawn in jerks: a sob, closed by a catch in the throat.
  segs.forEach((s, i) => {
    if (!isRest(s) || i === 0 || s.t1 - s.t0 < o.room) return;
    // Inside a line the sob fills the end of the pause, before the next words. After the last words it follows them.
    const last = i === segs.length - 1, room = last ? Math.min(s.t1 - s.t0, 0.5) : s.t1 - s.t0;
    const count = Math.max(1, Math.min(o.sob, Math.floor((room - 0.1) / o.pull))), start = last ? s.t0 + 0.1 : s.t1 - 0.04 - count * o.pull;
    for (let n = 0; n < count; n++) {
      const a = start + n * o.pull * (1 + 0.15 * next()), strong = o.air * (n === count - 1 ? 1 : 0.7 + 0.2 * next());
      for (let k = Math.max(0, Math.floor(a * cr)); k < Math.min(N, Math.ceil((a + o.pull) * cr)); k++) {
        const x = (k / cr - a) / o.pull;
        c.ah[k] = Math.max(c.ah[k], strong * ease(x / 0.15) * (1 - ease((x - 0.55) / 0.45)));
      }
      // The last jerk stops with the folds snapping shut on the drawn breath: a short, high "ик".
      if (n === count - 1) for (let k = Math.max(0, Math.floor((a + o.pull * 0.8) * cr)); k < Math.min(N, Math.ceil((a + o.pull * 0.8 + o.catch) * cr)); k++) {
        const x = (k / cr - a - o.pull * 0.8) / o.catch, bump = Math.sin(Math.PI * Math.min(1, Math.max(0, x)));
        c.av[k] = Math.max(c.av[k], 0.35 * bump);
        c.f0[k] = Math.max(c.f0[k], c.f0[k] * 1.5);
        oq[k] = Math.min(oq[k], 0.5);
      }
    }
  });
}

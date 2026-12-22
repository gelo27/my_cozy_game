// Two exclamation marks: the sentence is shouted. A shout is not a louder recording of a calm voice. The pitch
// rises and stays up, the jaw drops, the folds slam shut, so the overtones gain most, and vowels are held longer.
import { isLaugh, isScream } from './calls.mjs';

// Semitones up, how much of the sinking melody is left, dB, openness of the folds, overtones, breath and jaw
// against usual speech, lengths of stressed and
// other vowels, the height above which the pitch hardly climbs any more, and the highest wave the limiter takes cleanly.
export const shout = { height: 4.5, accent: 1.3, sink: 0.45, loud: 5, tight: 0.9, bright: 1.02, breath: 0.4, jaw: 1.12, stressed: 1.3, vowel: 1.12, close: 0.35, ceiling: 5, peak: 0.98 };

// Nobody shouts a shh, a sigh or a hum.
const quiet = new Set(['shush', 'scoff', 'sigh', 'hum']);

/** Marks every sound of a shouted sentence, back to the end of the sentence before it. */
export function markShouts(segs) {
  if (!segs.some(s => s.shout)) return segs;
  let loud = false;
  return segs.toReversed().map(s => {
    if (s.type === 'pause' && (s.shout || s.kind !== 'comma')) loud = Boolean(s.shout);
    return loud && s.type === 'ph' && !quiet.has(s.w?.reaction?.style) && !isScream(s) ? { ...s, shouted: true } : s;
  }).toReversed();
}

/** How much longer a shouted sound lasts. A laugh keeps its own beat. */
export const shoutLength = s => !s.shouted || !s.isVowel || isLaugh(s) ? 1 : s.isStressed ? shout.stressed : shout.vowel;

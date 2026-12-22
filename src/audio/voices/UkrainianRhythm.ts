import type { Segment, WordMeta } from './physical/phonetics/ukrainian';

/**
 * Duration multipliers that depend on the place of a sound in its word and phrase:
 * weak syllables shrink away from the stress, long words and phrases are spoken
 * faster, and the last word slows down towards the boundary.
 */
export function ukrainianRhythm(segs: readonly Segment[]): Map<Segment, number> {
  const result = new Map<Segment, number>();
  let start = 0;
  for (let end = 0; end <= segs.length; end++) {
    if (end < segs.length && segs[end].type !== 'pause') continue;
    const phrase = segs.slice(start, end).filter(s => s.type === 'ph' && s.w && !s.w.reaction);
    start = end + 1;
    if (!phrase.length) continue;
    const words = new Map<WordMeta, Segment[]>();
    for (const s of phrase) {
      const sounds = words.get(s.w!);
      if (sounds) sounds.push(s);
      else words.set(s.w!, [s]);
    }
    const syllables = phrase.filter(s => s.isVowel).length;
    const pace = 1 - Math.min(0.1, Math.max(0, syllables - 8) * 0.009);
    const closing = !segs[end] || segs[end].kind !== 'comma' ? 1 : 0.5;
    const last = phrase[phrase.length - 1].w;
    for (const [word, sounds] of words) {
      const vowels = sounds.filter(s => s.isVowel);
      const stress = vowels.findIndex(s => s.isStressed);
      const compact = 1 - Math.min(0.12, Math.max(0, vowels.length - 2) * 0.035);
      let syllable = 0;
      for (const s of sounds) {
        let scale = pace;
        if (s.isVowel) {
          const distance = syllable++ - stress;
          scale *= compact;
          // Function words are already reduced by the planner.
          if (stress >= 0 && !word.isFunc) {
            scale *= distance === 0 ? 1.12 : distance === -1 ? 0.95 : distance < -1 ? 0.84 : 0.88;
          }
        } else if (s.wordInitial && !word.isFunc) scale *= 1.05;
        if (word === last) {
          const stressed = Math.max(0, sounds.indexOf(vowels[stress]));
          const index = sounds.indexOf(s);
          if (index >= stressed) {
            const progress = (index - stressed + 1) / (sounds.length - stressed);
            scale *= 1 + (s.isVowel ? 0.3 : 0.18) * progress * closing;
          }
        }
        result.set(s, scale);
      }
    }
  }
  return result;
}

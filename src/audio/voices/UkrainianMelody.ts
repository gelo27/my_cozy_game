import type { PhraseMeta, Segment, WordMeta } from './physical/phonetics/ukrainian';

export interface MelodyMood {
  /** Width of the pitch movements, 1 for neutral speech. */
  range: number;
  /** Register in semitones. */
  shift: number;
  /** Added to the closing pitch: positive sounds open, negative resigned. */
  end: number;
  /** Stable number from -1 to 1 that varies repeated sentences. */
  take: number;
}

export type MelodyPoint = [time: number, semitones: number];

export function interpolatePitch(points: readonly MelodyPoint[], t: number): number {
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [a, y] = points[i - 1], [b, z] = points[i];
    if (t > b) continue;
    const u = (t - a) / (b - a);
    return y + (z - y) * u * u * (3 - 2 * u);
  }
  return points[points.length - 1][1];
}

const questionWord = /^(хто|що|де|куди|звідки|звідкіля|коли|чому|навіщо|нащо|скільки|наскільки|доки|відколи|як|як(ий|а|е|і|у|ого|ої|ому|ій|ою|им|их|ими)|котр(ий|а|е|і|у|ого|ої|ому|ій|ою|им|их|ими)|чи(й|я|є|ї|ю|його|єї|йому|їм|їх)|к(ого|ому|им)|ч(ого|ому|им))$/;

/** The question word may follow a particle or a preposition: «а про що…», «о котрій…». */
export function ukrainianQuestionWord(words: readonly WordMeta[]): WordMeta | undefined {
  for (const word of words.slice(0, 3)) {
    if (questionWord.test(word.text)) return word;
    if (!word.isFunc && !/^(але|отже|то|ну|біля|після|через|щодо)$/.test(word.text)) return undefined;
  }
  return undefined;
}

interface Accent { vowel: Segment; weight: number }

/**
 * Builds the pitch of one phrase from its stressed vowels, nucleus and closing
 * punctuation, so unseen sentences need no contour of their own.
 */
export function ukrainianMelody(phrases: readonly PhraseMeta[], index: number, mood: MelodyMood,
  prominence: (word: WordMeta) => number): MelodyPoint[] {
  const ph = phrases[index];
  const nucleus = ph.nucleus!;
  const words: WordMeta[] = [];
  for (const { w } of ph.segs) if (w && words[words.length - 1] !== w) words.push(w);
  const asks = ph.kind === 'question' || ph.kind === 'surprised_question';
  const wh = asks ? ukrainianQuestionWord(words) : undefined;
  // «Чай чи кава?» rises on the first option and closes on the last one.
  const or = asks && !wh ? words.findIndex((w, i) => i > 0 && w.text === 'чи') : -1;
  const exclaims = ph.kind.startsWith('excl');
  const continues = ph.kind === 'comma';

  const accents: Accent[] = [];
  for (const vowel of ph.segs) {
    if (!vowel.isVowel || !vowel.w) continue;
    const asking = vowel.w === wh && (vowel.isStressed || (vowel.w.nSyll ?? 1) === 1);
    if (vowel === nucleus || asking || vowel.isStressed && !vowel.w.isFunc) {
      accents.push({ vowel, weight: vowel === nucleus ? Math.max(1, prominence(vowel.w)) : asking ? 1.2 : prominence(vowel.w) });
    }
  }
  const centre = accents.findIndex(a => a.vowel === nucleus);
  const choice = or > 0 ? accents.reduce((last, a, i) => i < centre && words.indexOf(a.vowel.w!) < or ? i : last, -1) : -1;
  // Long phrases alternate stronger and lighter beats between the first accent and the nucleus.
  for (let i = centre - 2, light = true; i > 0; i--, light = !light) {
    if (light && accents[i].vowel.w !== wh) accents[i].weight *= 0.72;
  }

  // A clause after a comma continues the descent. A new sentence regains most of the height.
  let level = 0;
  for (let i = 1; i <= index; i++) level = phrases[i - 1].kind === 'comma' ? level - 0.45 : level * 0.5 - 0.15;
  level = Math.max(-1.1, level) + (exclaims ? 0.5 : 0);
  const span = Math.max(0.05, nucleus.t0 - ph.t0);
  const floor = (t: number) => level + 0.5 - 1.5 * Math.min(1, Math.max(0, (t - ph.t0) / span)) * Math.min(1, span / 0.7);
  const vary = (i: number) => 1 + 0.12 * Math.sin(mood.take * 5 + i * 2.4);

  const points: MelodyPoint[] = [];
  const add = (t: number, value: number) => {
    while (points.length > 1 && points[points.length - 1][0] > t - 0.015) points.pop();
    if (!points.length || t > points[0][0] + 0.015) points.push([t, value]);
    else points[0][1] = value;
  };
  add(ph.t0, floor(ph.t0) + 0.35);

  accents.forEach(({ vowel: v, weight }, i) => {
    const onset = v.t0 - 0.015;
    const base = floor(v.t0);
    if (i > centre) {
      // Information after the focus stays low, with only a trace of the accent.
      if (!asks && !continues) add(v.t0 + v.dur * 0.5, level - 1.7 + 0.5 * weight);
      return;
    }
    if (i < centre && i !== choice) {
      const height = (i === 0 ? 2.9 : 2.2) * weight * vary(i) * (exclaims ? 1.15 : asks && !wh ? 0.75 : 1);
      add(onset, base);
      add(v.t0 + v.dur * (v.isFinalVowel || v.wordFinal ? 0.7 : 0.88), base + height);
      return;
    }
    const last = v.isFinalVowel;
    const strength = vary(i);
    if (i === choice || asks && !wh && or < 0) {
      // Yes/no questions differ from statements by a steep rise on the stressed vowel.
      add(onset, base - 0.5);
      add(v.t0 + v.dur * (last ? 0.82 : 0.68), level + (ph.kind === 'surprised_question' ? 5.6 : 4.5) * strength);
      if (i !== choice && !last) add(v.t1 + 0.09, level + 0.7);
      return;
    }
    if (continues) {
      add(onset, base - 0.3);
      add(v.t0 + v.dur * 0.85, level + (ph.list ? 1.8 : 2.4) * strength);
      return;
    }
    // A focus before the end of the phrase, or the only word, needs a peak of its own.
    const single = accents.length === 1;
    const peak = accents[i].vowel.w === wh ? 3.6 : i < accents.length - 1 ? 3.3 : exclaims ? 3.2 :
      single ? 2.3 : ph.kind === 'ellipsis' ? 0.9 : 2;
    add(onset - 0.03, base + (single ? 0.2 : 0.5));
    add(v.t0 + v.dur * (last ? 0.26 : 0.36), Math.max(base + 0.8, level + peak * weight * strength - (single ? 0 : 0.35)));
    add(v.t1 + (last ? -0.01 : 0.02), level + (exclaims ? -0.6 : ph.kind === 'ellipsis' ? -0.9 : -1.8));
  });

  const close = asks
    ? wh || or > 0 ? -2.1 : nucleus.isFinalVowel ? 3.7 : -0.4
    : continues ? (nucleus.isFinalVowel ? 2 : 1.1) : exclaims ? -2.2 : ph.kind === 'ellipsis' ? -1.2 : -3;
  add(ph.t1, level + close + mood.end);
  return points.map(([t, value]) => {
    const pitch = mood.shift + value * mood.range;
    // Lively speakers and surprised questions add up. Ease the top instead of squeaking.
    return [t, pitch > 4.5 ? 4.5 + 2 * Math.tanh((pitch - 4.5) / 2) : pitch];
  });
}

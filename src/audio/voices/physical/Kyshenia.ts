import { parseSong } from './phonetics/ukrainian';
import { createSongMix } from './SongMix';

// C major, 4/4. The strings play the quick offbeats while the singer holds the vowels.
const bpm = 118;
const chords = {
  C: [36, 43, 60, 64, 67], G7: [43, 38, 59, 65, 67],
  F: [41, 36, 60, 65, 69], D7: [38, 45, 60, 62, 66],
  Am: [45, 40, 60, 64, 69], E7: [40, 35, 59, 62, 68],
};
type Bar = [keyof typeof chords, ...string[]];
const hook = ['Ой, кишенечко моя,', 'хто тут сіяв — ти чи я?'];
export const lyrics = [
  'Ніс я зернята у поле', 'рано-вранці по росі.',
  'Сунув руку до кишені —', 'пальці вилізли усі!',
  ...hook,
  'Я хотів один рядок,', 'а засіяв весь куток!',
  'Влітку вийшов я за хату,', 'аж гудуть довкола бджоли!',
  'Там, де я губив зернята,', 'квітнуть соняхи до школи!',
  '«Куме, чуєш? До весни', 'збережи мені штани!',
  'Маю маку повну жменю,', 'та цілісіньку кишеню!»',
  ...hook,
  'Ми хотіли два рядки —', 'зацвіли усі стежки!',
];

const refrain: Bar[] = [
  ['F', 'Ой A4 1.5', 'ки G4 0.75', '+ше́ F4 1', '+неч D4 0.75'],
  ['C', '+ко E4 0.75', 'мо F4 0.75', '+я́ G4 1.5', '- 1'],
  ['D7', 'хто A4 1.5', 'тут G4 0.75', 'сі́ F#4 1', '+яв D4 0.75'],
  ['G7', 'ти G4 1', 'чи F4 0.75', 'я́ D4 1.25', '- 1'],
];

const intro: Bar = ['C', '- 4'];
const turn: Bar = ['G7', '- 4'];
const stop: Bar = ['G7', 'збе C4 0.75', '+ре D4 0.75', '+жи́ G4 1.75', 'ме F4 0.75'];
export const bars: Bar[] = [
  intro,
  ['C', 'Ніс E4 1', 'я C4 0.75', 'зер D4 0.75', '+ня́ E4 1.5'],
  ['F', '+та F4 0.75', 'у E4 0.75', 'по́ A4 1', '+ле F4 0.75', '- 0.75'],
  ['G7', 'ра́ G4 1.25', '+но F4 0.75', 'вра́н D4 1.25', '+ці B3 0.75'],
  ['C', 'по C4 0.75', 'ро D4 0.75', '+сі́ E4 1.5', '- 1'],
  ['C', 'Су́ E4 1.25', '+нув C4 0.75', 'ру́ G4 1.25', '+ку E4 0.75'],
  ['F', 'до F4 0.75', 'ки E4 0.75', '+ше́ A4 1', '+ні F4 0.75', '- 0.75'],
  ['G7', 'па́ль G4 1.25', '+ці F4 0.75', 'ви́ D4 1.25', '+ліз B3 0.75'],
  ['C', '+ли C4 0.75', 'у D4 0.75', '+сі́ C4 1.5', '- 1'],
  ...refrain,
  ['C', 'Я E4 0.75', 'хо D4 0.75', '+ті́в G4 1.75', 'о E4 0.75'],
  ['F', '+ди́н A4 1', 'ря G4 0.75', '+до́к F4 1.25', '- 1'],
  ['G7', 'а D4 0.75', 'за E4 0.75', '+сі́ G4 1.75', '+яв F4 0.75'],
  ['C', 'весь E4 1', 'ку D4 0.75', '+то́к C4 1.5', '- 0.75'],
  turn,
  ['C', 'Влі́т E4 1.25', '+ку C4 0.75', 'ви́й G4 1.25', '+шов E4 0.75'],
  ['F', 'я F4 0.75', 'за E4 0.75', 'ха́ A4 1', '+ту F4 0.75', '- 0.75'],
  ['G7', 'аж G4 0.75', 'гу F4 0.75', '+ду́ть D4 1.75', 'дов B3 0.75'],
  ['C', '+ко́ E4 1', '+ла D4 0.75', 'бджо́ G4 0.75', '+ли E4 0.75', '- 0.75'],
  ['C', 'Там E4 1.25', 'де C4 0.75', 'я G4 1.25', 'гу E4 0.75'],
  ['F', '+би́в F4 1', 'зер E4 0.75', '+ня́ A4 0.75', '+та F4 0.75', '- 0.75'],
  ['G7', 'кві́т G4 1.25', '+нуть F4 0.75', 'со́ D4 1.25', '+ня B3 0.75'],
  ['C', '+хи C4 0.75', 'до D4 0.75', 'шко́ E4 1', '+ли C4 0.75', '- 0.75'],
  ['Am', 'Ку́ A3 1', '+ме C4 0.75', 'чу́ E4 1.5', '+єш C4 0.75'],
  ['E7', 'До B3 0.75', 'вес C4 0.75', '+ни́ B3 1.5', '- 1'],
  stop,
  ['C', '+ні́ E4 1', 'шта D4 0.75', '+ни́ C4 1.25', '- 1'],
  ['F', 'Ма́ A4 1.25', '+ю F4 0.75', 'ма́ A4 1.25', '+ку F4 0.75'],
  ['C', 'по́в G4 1', '+ну E4 0.75', 'жме́ G4 0.75', '+ню E4 0.75', '- 0.75'],
  ['D7', 'та D4 0.75', 'ці E4 0.75', '+лі́ F#4 1.75', '+сінь A4 0.75'],
  ['G7', '+ку G4 0.75', 'ки F4 0.75', '+ше́ D4 1', '+ню B3 0.75', '- 0.75'],
  ...refrain,
  ['C', 'Ми E4 0.75', 'хо D4 0.75', '+ті́ G4 1.75', '+ли E4 0.75'],
  ['F', 'два A4 1', 'ряд G4 0.75', '+ки́ F4 1.25', '- 1'],
  ['G7', 'за D4 0.75', '+цві E4 0.75', '+ли́ G4 1.75', 'у F4 0.75'],
  ['C', '+сі́ E4 1', 'стеж D4 0.75', '+ки́ C4 1.5', '- 0.75'],
  ['C', '- 4'],
];

/** How strong the singer is beside the band. */
export const KYSHENIA_VOICE = 0.56;

export function kysheniaScore() {
  const score = bars.flatMap(([, ...lead]) => lead).join('\n');
  return { ...parseSong(score, bpm, 0, true), style: 'dance', legato: true };
}

export function mixKyshenia(ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number): void {
  const instrument = createSongMix(ctx, vocal, output, KYSHENIA_VOICE);
  const bass = instrument('upright', Object.values(chords).flatMap(c => c.slice(0, 2)));
  const mandolin = instrument('mandolin', [...Object.values(chords).flatMap(c => c.slice(2)), 71, 72, 74, 76]);
  const shaker = instrument('shaker', [60]);
  const beat = 60 / bpm;
  bars.forEach((bar, i) => {
    const [root, fifth, ...strings] = chords[bar[0]];
    const time = start + i * 4 * beat;
    const strum = (at: number, level: number) => strings.forEach((key, n) => mandolin(key, at + n * 0.014, level));
    bass(root, time, 0.31);
    if (i === bars.length - 1) {
      strum(time, 0.12);
      mandolin(72, time + beat * 0.5, 0.16);
      bass(root, time + beat, 0.28);
      strum(time + beat, 0.14);
      return;
    }
    if (bar === stop) return;
    bass(fifth, time + 2 * beat, 0.25);
    if (bar === intro || bar === turn) {
      const fill = bar === intro ? [64, 67, 72, 76, 74, 72, 67] : [67, 71, 74, 71, 67, 65, 62];
      fill.forEach((key, n) => mandolin(key, time + n * beat / 2, 0.19));
      return;
    }
    strum(time + beat, 0.095);
    strum(time + 3 * beat, 0.085);
    if (refrain.includes(bar)) strum(time + 3.5 * beat, 0.055);
    for (let n = 0; n < 4; n++) shaker(60, time + (n + 0.5) * beat, n % 2 ? 0.04 : 0.027);
  });
}

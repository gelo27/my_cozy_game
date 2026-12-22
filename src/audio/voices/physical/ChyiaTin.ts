import { createSongMix } from './SongMix';
import { parseSong } from './phonetics/ukrainian';

// 4/4, D minor. Durations in the speech studio are measured in quarter notes.
const bpm = 86;
const chords = {
  Dm: [50, 57, 62, 65], DmC: [48, 57, 62, 65], Bb: [46, 53, 58, 62],
  F: [41, 53, 57, 60], C: [48, 55, 60, 64], Gm: [43, 55, 58, 62],
  A7: [45, 55, 61, 64], Asus: [45, 52, 55, 62],
};
type Bar = [chord: keyof typeof chords, ...lead: string[]];

const refrain = ['Чия це тінь, чия це тінь', 'на дорогу лягає?'];
export const lyrics = [
  'Тату, навіщо ти садиш горіх', 'там, де ні хати, ні тину?',
  'Батько всміхнувся і витер чоло.', '«Сядьмо під грушею, сину».',
  ...refrain,
  'Хто посадив цю грушу колись,', 'вже ніхто не згадає.',
  'Срібло на скронях. Розрісся горіх,', 'неба закрив половину.',
  'Голос чужий, а слова як тоді.', '«Сядьмо під деревом, сину».',
  ...refrain,
  'То мене батько крізь стільки літ', 'за плечі обіймає.',
  'За плечі обіймає…',
];

// The question comes back unchanged. Only the adult narrator knows the answer.
const question: Bar[] = [
  ['F', '+я́ A4 1.5', 'це G4 0.5', 'тінь F4 1.5', 'чи C4 0.5'],
  ['C', '+я́ G4 1.5', 'це F4 0.5', 'тінь E4 1.5', '- 0.5'],
  ['Gm', 'на D4 0.5', 'до E4 0.5', '+ро́ F4 1.5', '+гу E4 0.5', 'ля D4 1'],
  ['Dm', '+га́ F4 1.75', '+є D4 1.25', '- 1'],
];

export const bars: Bar[] = [
  ['Dm', '- 4'],
  ['Dm', 'Та́ D4 1', '+ту A3 0.5', 'на C4 0.5', '+ві́ F4 1', '+що E4 0.5', 'ти D4 0.5'],
  ['Bb', 'са́ F4 1', '+диш D4 0.5', 'го C4 0.5', '+рі́х D4 1.5', '- 0.5'],
  ['Gm', 'там G4 1', 'де F4 0.5', 'ні E4 0.5', 'ха́ D4 1', '+ти Bb3 0.5', 'ні D4 0.5'],
  ['A7', 'ти́ E4 1.75', '+ну C#4 1.25', '- 1'],
  ['Dm', 'Ба́ть D4 1', '+ко A3 0.5', 'всмі C4 0.5', '+хну́в F4 1', '+ся E4 0.5', 'і D4 0.5'],
  ['C', 'ви́ G4 1', '+тер E4 0.5', 'чо D4 0.5', '+ло́ E4 1.5', '- 0.5'],
  ['Bb', 'Ся́дь F4 1', '+мо D4 0.5', 'під C4 0.5', 'гру́ D4 1', '+ше C4 0.5', '+ю Bb3 0.5'],
  ['Dm', 'си́ A3 1.75', '+ну D4 1', '- 0.75', 'Чи C4 0.5'],
  ...question,
  ['Bb', 'Хто F4 1', 'по D4 0.5', '+са F4 0.5', '+ди́в Bb4 1.5', 'цю A4 0.5'],
  ['Gm', 'гру́ G4 1', '+шу F4 0.5', 'ко E4 0.5', '+ли́сь D4 1.5', '- 0.5'],
  ['A7', 'вже E4 0.5', 'ні D4 0.5', '+хто́ C#4 1.5', 'не E4 0.5', 'зга F4 1'],
  ['Dm', '+да́ E4 1.5', '+є D4 1.5', '- 1'],
  ['DmC', '- 4'],
  ['Dm', 'Срі́б D4 1', '+ло A3 0.5', 'на C4 0.5', 'скро́ F4 1', '+нях E4 0.5', 'Роз D4 0.5'],
  ['Bb', '+рі́ F4 1', '+сся D4 0.5', 'го C4 0.5', '+рі́х D4 1.5', '- 0.5'],
  ['Gm', 'не́ G4 1', '+ба F4 0.5', 'за E4 0.5', '+кри́в D4 1', 'по Bb3 0.5', '+ло D4 0.5'],
  ['A7', '+ви́ E4 1.75', '+ну C#4 1.25', '- 1'],
  ['Dm', 'Го́ D4 1', '+лос A3 0.5', 'чу C4 0.5', '+жи́й F4 1', 'а E4 0.5', 'сло D4 0.5'],
  ['C', '+ва́ G4 1', 'як E4 0.5', 'то F4 0.5', '+ді́ G4 1.5', '- 0.5'],
  ['Bb', 'Ся́дь F4 1', '+мо D4 0.5', 'під C4 0.5', 'де́ D4 1', '+ре C4 0.5', '+вом Bb3 0.5'],
  ['Dm', 'си́ A3 1.75', '+ну D4 1', '- 0.75', 'Чи C4 0.5'],
  ...question,
  ['Bb', 'То F4 0.5', 'ме D4 0.5', '+не́ F4 1', 'ба́ть Bb4 1.5', '+ко A4 0.5'],
  ['Gm', 'крізь F4 0.5', 'сті́ль G4 1', '+ки F4 0.5', 'літ D4 1.5', '- 0.5'],
  ['Asus', 'за A3 0.5', 'пле́ D4 1.5', '+чі C4 0.5', 'о D4 0.5', '+бій E4 1'],
  ['Bb', '+ма́ F4 1.75', '+є D4 1.5', '- 0.75'],
  ['A7', 'За A3 0.5', 'пле́ E4 1.5', '+чі D4 0.5', 'о C#4 0.5', '+бій E4 1'],
  ['Dm', '+ма́ D4 2.25', '+є D4 1.75'],
  ['Dm', '- 4'],
];

/** How strong the singer is beside the guitar. */
export const TIN_VOICE = 0.65;

export function chyiaTinScore() {
  const score = bars.flatMap(([, ...lead]) => lead).join('\n');
  return { ...parseSong(score, bpm, 0, true), style: 'lullaby', legato: true };
}

/** Keep the singer, room reflections and strings in one positional buffer. */
export function mixChyiaTin(ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number): void {
  const roots = [...new Set(Object.values(chords).flat())];
  const instrument = createSongMix(ctx, vocal, output, TIN_VOICE);
  const guitar = instrument('guitar', roots);
  const eighth = 30 / bpm;
  bars.forEach(([chord], bar) => {
    const last = bar === bars.length - 1;
    const pattern = last ? [0, 1, 2, 3] : bar % 2 ? [0, 1, 2, 1, 3, 1, 2, 1] : [0, 2, 1, 2, 3, 2, 1];
    pattern.forEach((string, beat) => {
      const time = start + bar * 8 * eighth + beat * (last ? 0.045 : eighth);
      guitar(chords[chord][string], time, [0.21, 0.12, 0.14, 0.17][string]);
    });
  });
}

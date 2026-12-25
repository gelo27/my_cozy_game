import type { NpcSpeechLanguage } from '../../../config/userSettings';
import type { ParsedSong } from './phonetics/ukrainian';
import { createSongMix } from './SongMix';
import { singWords } from './SongTranslations';

// Ukrainian folk song, in print since 1897. B minor, 4/4. A bar holds eight pulses and one sung line:
// "-" holds a note, "." is a rest. He complains, she teases.
const verse = [
  'B3 D4 B3 D4 F#4 F#4 E4 D4', 'C#4 E4 C#4 E4 G4 G4 F#4 E4',
  'B3 D4 B3 D4 F#4 E4 D4 .', 'F#4 F#4 F#4 A#3 B3 B3 B3 .',
];
const refrain = [
  'D4 - D4 F#4 A4 A4 G4 F#4', 'A4 - E4 E4 G4 F#4 E4 .',
  'B3 - B3 D4 F#4 F#4 E4 D4', verse[3],
];
// The second voice keeps a third below the tune.
const second = [
  'A3 - A3 D4 F#4 F#4 E4 D4', 'E4 - C#4 C#4 E4 D4 C#4 .',
  'F#3 - F#3 B3 D4 D4 C#4 B3', 'C#4 C#4 C#4 C#4 D4 D4 D4 .',
];
const chords = {
  Bm: [35, 42, 59, 62, 66], Fs7: [42, 37, 58, 61, 64, 66],
  D: [38, 45, 57, 62, 66], A7: [45, 40, 57, 61, 64, 67],
};
/** One chord for each half of the bar. */
type Harmony = [keyof typeof chords, keyof typeof chords];
const verseChords: Harmony[] = [['Bm', 'Bm'], ['Fs7', 'Fs7'], ['Bm', 'Bm'], ['Fs7', 'Bm']];
const refrainChords: Harmony[] = [['D', 'D'], ['A7', 'A7'], ['Bm', 'Bm'], ['Fs7', 'Bm']];

// One syllable per note, as in SongTranslations.
interface Words { days: [string, string][]; gone: string; tricked: string; his: string[]; hers: string[]; hey: string }
const words: Record<NpcSpeechLanguage, Words> = {
  uk: {
    days: [
      ['Ти ка-за́-ла в_по-не-ді́-лок,', 'пі́-дем ра́-зом по бар-ві́-нок.'],
      ['Ти ка-за́-ла у се́-ре-ду,', 'пі́-дем ра́-зом по че́-ре-ду.'],
      ['Ти ка-за́-ла у су-бо́-ту,', 'пі́-дем ра́-зом на ро-бо́-ту.'],
    ],
    gone: 'Я прий-шо́в, те-бе́ не-ма́,', tricked: 'під-ма-ну́-ла, під-ве-ла́!',
    his: ['Ти_ж ме-не́ під-ма-ну́-ла,', 'ти_ж ме-не́ під-ве-ла́,', 'ти_ж ме-не́, мо-ло-до́-го,', 'з_у-ма́ ро́-зу-му зве-ла́!'],
    hers: ['Я_ж те-бе́ під-ма-ну́-ла,', 'я_ж те-бе́ під-ве-ла́,', 'я_ж те-бе́, мо-ло-до́-го,', 'з_у-ма́ ро́-зу-му зве-ла́!'],
    hey: 'Гей!',
  },
  en: {
    days: [
      ['Come on Món-day, so you tóld me,', 'in the flów-ers you would hóld me.'],
      ['Come on Wédnes-day, herd the cát-tle,', 'we will láugh and sing and prát-tle.'],
      ['Come on Sát-ur-day for lá-bor,', 'hélp me as a friénd-ly néigh-bor.'],
    ],
    gone: 'I came rún-ning, no one thére,', tricked: 'you have trícked me, that’s not fáir!',
    his: ['Oh, how you trícked me, fóoled me,', 'oh, how you lét me dówn,', 'I was so yóung, so trúst-ing,', 'now I rún a-round the tówn!'],
    hers: ['Oh, how I trícked you, fóoled you,', 'oh, how I lét you dówn,', 'you were so yóung, so trúst-ing,', 'now you rún a-round the tówn!'],
    hey: 'Hey!',
  },
  ru: {
    days: [
      ['Ты ска-за́-ла: в_по-не-де́ль-ник', 'по-гу-ля́-ем, мой без-де́ль-ник.'],
      ['Ты ска-за́-ла мне, что в_сре́-ду', 'вме́-сте мы пой-дём к_со-се́-ду.'],
      ['Ты ска-за́-ла, что в_су-ббо́-ту', 'вме́-сте вы́й-дем на ра-бо́-ту.'],
    ],
    gone: 'Я при-шёл, ты не при-шла́,', tricked: 'об-ма-ну́-ла, под-ве-ла́!',
    his: ['Ты_ж ме-ня́ об-ма-ну́-ла,', 'ты_ж ме-ня́ под-ве-ла́,', 'ты_ж ме-ня́, мо-ло-до́-го,', 'с_у-ма́ ра́-зу-ма све-ла́!'],
    hers: ['Я_ж те-бя́ об-ма-ну́-ла,', 'я_ж те-бя́ под-ве-ла́,', 'я_ж те-бя́, мо-ло-до́-го,', 'с_у-ма́ ра́-зу-ма све-ла́!'],
    hey: 'Эй!',
  },
};

type Sung = [pulses: string, line: string] | null;
interface Bar {
  bpm: number;
  harmony: Harmony;
  sung: [Sung, Sung];
  /** How much of the band plays: only a pulse, an oom-pah or everybody with the drum. An echo lasts half a bar. */
  band: 'pulse' | 'polka' | 'full' | 'tune' | 'echo' | 'end';
}
const pulsesOf = (bar: Bar) => bar.band === 'echo' ? 4 : 8;

const intro = ['D5 - D5 F#5 A5 A5 G5 F#5', 'F#5 F#5 F#5 A#4 B4 - B4 -'];
const turn = 'B4 D5 F#5 E5 D5 C#5 B4 -';
const echoes = ['F#5 F#5 E5 D5', 'G5 G5 F#5 E5'];

/** Each verse is a little faster than the one before it. */
function arrange(w: Words): Bar[] {
  const all = (i: number, line: string, bpm: number, band: Bar['band']): Bar =>
    ({ bpm, band, harmony: refrainChords[i], sung: [[refrain[i], line], [second[i], line]] });
  const day = (n: number, bpm: number): Bar[] => [
    ...[...w.days[n], w.gone].map((line, i): Bar => ({
      bpm, band: n ? 'polka' : 'pulse', harmony: verseChords[i],
      sung: [[verse[i], line], null],
    })),
    all(3, w.tricked, bpm, 'polka'),
  ];
  const play = (bpm: number, harmony: Harmony, sung: Bar['sung'] = [null, null]): Bar => ({ bpm, band: 'tune', harmony, sung });
  // The dulcimer mocks the first two lines. The pause also lets the opening phrase be ready sooner.
  const mocked = (bars: Bar[]) => bars.flatMap((bar, i): Bar[] => i < 2 ? [bar, { ...bar, band: 'echo', sung: [null, null] }] : [bar]);
  const shout = (key: string): Sung => ['. . . . . . ' + key + ' -', w.hey];
  return [
    play(70, ['D', 'D']), play(70, ['Fs7', 'Bm']),
    ...mocked(day(0, 70)), ...w.his.map((line, i) => all(i, line, 72, 'full')),
    play(73, ['Bm', 'Fs7'], [null, shout('F#4')]),
    ...day(1, 73),
    ...w.hers.map((line, i): Bar => ({ bpm: 73, band: 'polka', harmony: refrainChords[i], sung: [null, [refrain[i], line]] })),
    play(75, ['Bm', 'Fs7'], [shout('F#4'), null]),
    ...day(2, 75),
    // The quarrel: line against line, then both together.
    { ...all(0, w.his[0], 77, 'full'), sung: [[refrain[0], w.his[0]], null] },
    { ...all(1, w.hers[1], 77, 'full'), sung: [null, [refrain[1], w.hers[1]]] },
    { ...all(2, w.his[2], 77, 'full'), sung: [[refrain[2], w.his[2]], null] },
    all(3, w.his[3], 77, 'full'),
    { bpm: 62, band: 'pulse', harmony: ['Fs7', 'Bm'], sung: [
      ['G4 G4 F#4 A#3 B3 C#4 B3 -', w.his[3]], ['E4 E4 C#4 C#4 D4 E4 D4 -', w.his[3]],
    ] },
    { bpm: 73, band: 'end', harmony: ['Bm', 'Bm'], sung: [
      ['- - . . F#4 - . .', w.hey], ['- - . . D4 - . .', w.hey],
    ] },
  ];
}

const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (key: string) => 12 * (Number(key.at(-1)) + 1) + steps[key[0]] + (key[1] === '#' ? 1 : 0);

/** Seconds of breath after a line that fills its bar. */
const BREATH = 0.21;
const isStressed = (syllable: string) => /[\u0301ё]/u.test(syllable);

/**
 * Stressed syllables take time from their neighbours, as in real singing. Equal ones sound like a machine,
 * and the voice only swings on a long vowel. Each half of the bar still begins together with the band.
 */
function part(bars: Bar[], voice: 0 | 1, language: NpcSpeechLanguage) {
  const notes: ParsedSong['notes'] = [], lines: string[] = [];
  const rest = (duration: number) => {
    const last = notes.at(-1);
    if (last && last.midi === undefined) last.duration += duration;
    else notes.push({ duration });
  };
  for (const bar of bars) {
    const pulse = 30 / bar.bpm, sung = bar.sung[voice];
    if (!sung) { rest(pulsesOf(bar) * pulse); continue; }
    const [pulses, line] = sung, syllables = line.split(/[\s-]+/u), held: { key: string; at: number; length: number }[] = [];
    lines.push(line);
    pulses.split(' ').forEach((key, at) => {
      const last = held.at(-1);
      if (key === '-' && !last) notes.at(-1)!.duration += pulse;
      else if (last && (key === '-' || key === '.' && last.key === '.')) last.length++;
      else held.push({ key, at, length: 1 });
    });
    const breath = held.at(-1)!.key !== '.' && syllables.length > 1 ? BREATH : 0;
    let syllable = 0;
    for (const half of held.some(n => n.at === 4) ? [held.filter(n => n.at < 4), held.filter(n => n.at >= 4)] : [held]) {
      const tones = half.filter(n => n.key !== '.').map(n => {
        const stressed = isStressed(syllables[syllable++]);
        return { ...n, stressed, weight: n.length * (stressed ? 1.35 : 0.9) };
      });
      const room = tones.reduce((sum, n) => sum + n.length, 0) * pulse - (half.includes(held.at(-1)!) ? breath : 0);
      const unit = room / tones.reduce((sum, n) => sum + n.weight, 0);
      for (const n of half) {
        const tone = tones.find(t => t.at === n.at);
        if (!tone) rest(n.length * pulse);
        else notes.push({ midi: midi(n.key), duration: tone.weight * unit, line: lines.length, accent: tone.stressed ? 1 : 0.9 });
      }
    }
    if (breath) rest(breath);
  }
  const song: ParsedSong = { text: '', notes, transpose: 0, vibrato: true, style: 'dance', legato: true };
  // The English pronunciation knows its own stress; the marks here only shape the rhythm.
  const sung = singWords(song, language === 'en' ? lines.map(line => line.replaceAll('\u0301', '')) : lines, language);
  return { song: sung.song, lines: sung.lines.map(line => line.replace(/(ума) (?=р)/u, '$1-')) };
}

export function pidmanula(language: NpcSpeechLanguage) {
  const bars = arrange(words[language]);
  const [lead, ...others] = ([0, 1] as const).map(voice => part(bars, voice, language));
  return { ...lead, backing: others.map(o => o.song), backingLines: others.map(o => o.lines) };
}

/** How strong each singer is beside the band. The loudness of a line does not depend on the note, so the balance is set here. */
export const PIDMANULA_VOICES = [0.54, 0.5];

export function mixPidmanula(ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number): void {
  const instrument = createSongMix(ctx, vocal, output, PIDMANULA_VOICES[0]);
  // In the order in which the bars ask for them.
  const tunes = [...intro, ...echoes, turn, turn].map(tune => tune.split(' '));
  const strings = Object.values(chords).flatMap(c => c.slice(2));
  const bass = instrument('upright', Object.values(chords).flatMap(c => c.slice(0, 2)));
  const dulcimer = instrument('dulcimer', [...strings, ...tunes.flat().filter(key => key !== '-').map(midi)]);
  const mandolin = instrument('mandolin', strings);
  const drum = instrument('drum', [43]);
  const shaker = instrument('shaker', [60]);
  let time = start, tune = 0;
  for (const bar of arrange(words.uk)) {
    const { bpm, harmony, band } = bar, pulse = 30 / bpm, length = pulsesOf(bar);
    const chord = (at: number) => chords[harmony[at < 4 ? 0 : 1]];
    const strum = (at: number, level: number, play = mandolin) =>
      chord(at).slice(2).forEach((key, n) => play(key, time + at * pulse + n * 0.011, level));
    if (band === 'end') {
      bass(35, time, 0.3);
      strum(0, 0.1, dulcimer);
      // The last chord lands together with the shout.
      bass(35, time + 4 * pulse, 0.32);
      strum(4, 0.13);
      strum(4, 0.1, dulcimer);
      drum(43, time + 4 * pulse, 0.3);
    } else {
      const quiet = band === 'pulse' || band === 'echo';
      for (let beat = 0; beat < length; beat += 2) {
        if (!quiet || beat % 4 === 0) bass(chord(beat)[beat % 4 ? 1 : 0], time + beat * pulse, beat % 4 ? 0.23 : 0.3);
        if (quiet) { if (beat % 4) strum(beat, 0.085); }
        else strum(beat + 1, band === 'full' ? 0.085 : 0.07);
        if (band === 'full') drum(43, time + beat * pulse, beat % 4 ? 0.13 : 0.22);
        if (!quiet) shaker(60, time + (beat + 1) * pulse, beat % 4 ? 0.045 : 0.03);
      }
      if (band === 'full') strum(0, 0.045, dulcimer);
      if (band === 'tune' || band === 'echo') tunes[tune++].forEach((key, n) => { if (key !== '-') dulcimer(midi(key), time + n * pulse, 0.17); });
    }
    time += length * pulse;
  }
}

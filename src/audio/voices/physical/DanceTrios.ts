import { lionTrio } from './LionTrio';
import { vocalTracks } from './VocalTrios';
import { captions, trioScore, type Trio } from './PamPam';

// A slash gives the singer a syllable. Bare pitches keep the group's usual "пам".
const silent = '. . . . . . . .';
const hum = 'mD4 - - - mA3 - - -';

// Sixteenth-note grid. The second singer takes over the end of each riff.
const riff = [
  'B3 - - . D4 - . B3 . B3 E4 - B3 . A3 .',
  'B3 - - . F#4 - . B3 . B3 G4 - F#4 - D4 .',
  'B3 . F#4 - - . B4 - B3 A3 . A3 F#3 . C#4 .',
  'B3 - - - . . . . . . . . . . . .',
];
const mute = silent + ' ' + silent;
const engine = 'B3 . . . F#3 . . . B3 . . . F#3 . . .';
const jump = '. . дін/D4 . . . . . . . . . . . . .';
const buzz = '. . . . . . . . бам/B3 . бі/D4 бі/E4 бам/F#4 - . .';
const axel: Trio[] = [
  [riff[0], mute, mute],
  [riff[1], '. . . . . . . . . . . . . . . дін/F#4', mute],
  [riff[2], mute, engine],
  [riff[3], buzz, 'B3 . . . . . . . . . . . . . . .'],
  [jump, riff[0], engine],
  ['. . . . . дін/D4 . . . . . . . . . .', riff[1], 'G3 . . . D3 . . . G3 . . . D3 . . .'],
  [mute, riff[2], 'A3 . . . E3 . . . A3 . . . E3 . . .'],
  [buzz, riff[3], engine],
  ['дін/B4 . . . дін/F#4 . . . . . . . . . . .', buzz, engine],
  ['бі/D4 бі/E4 бам/F#4 - . . . . бі/D4 бі/E4 бам/F#4 - . . . .',
    '. . . . бі/B3 бі/D4 бам/E4 - . . . . бі/B3 бі/D4 бам/E4 -', engine],
  ['дін/B4 - . . . . . . . . . . . . . .', mute, 'B3 - . . . . . . . . . . . . . .'],
  [riff[0], mute, engine],
  [riff[1], 'mD4 - - - . . . . mB3 - - - . . . .', 'G3 . . . D3 . . . G3 . . . D3 . . .'],
  ['B3 . F#4 - - . B4 - . . . . . . . .', '. . . . . . . . B3 A3 . A3 F#3 . C#4 .', 'A3 . . . E3 . . . A3 . . . E3 . . .'],
  ['B3 - - . . . . . дін/B4 . . . . . . .', 'F#4 - - . . . . . дін/D4 . . . . . . .', 'B3 - - . . . . . B3 . . . . . . .'],
];

// A descending bass anchors the four-bar keyboard figure. The voice on the
// offbeats answers in the gaps, then takes the tune over the sustained upper line.
const blueTune = [
  'да/F4 - ба/A3 ді/D4 да/F4 - ба/G4 -',
  'ді/C4 - да/E4 - бай/F4 - - .',
  'да/D4 - ба/F4 ді/A4 да/Bb4 - ба/D4 -',
  'ді/A4 - дай/G4 - - . . .',
];
const blueBass = ['D3 . A3 . D3 . A3 .', 'C3 . G3 . C3 . G3 .', 'Bb3 . F3 . Bb3 . F3 .', 'G3 . D3 . G3 . C3 .'];
const blue: Trio[] = [
  ['і/E4 -', '. .', '. .'],
  ['да/F4 ба/A3 ді/D4 да/F4 ба/G4 ді/C4 да/E4 бай/F4', silent, silent],
  ['. да/D4 ба/F4 ді/A4 да/Bb4 ба/D4 ді/A4 дай/G4', 'mF4 - - - E4 - . .', 'mBb3 - - - G3 - . .'],
  [silent, 'да/F4 ба/A3 ді/D4 да/F4 ба/G4 ді/C4 да/E4 бай/F4', 'D3 . A3 . C3 . G3 .'],
  ['. . . . да/Bb4 ба/D4 ді/A4 дай/G4', '. да/D4 ба/F4 ді/A4 . . . .', 'Bb3 . F3 . G3 . C3 .'],
  [hum, blueTune[0], blueBass[0]],
  ['. . . . . . ба/G4 ді/A4', blueTune[1], blueBass[1]],
  ['mF4 - - - . . . .', blueTune[2], blueBass[2]],
  ['. . . . да/D4 ба/E4 ді/F4 .', blueTune[3], blueBass[3]],
  ['F4 - A3 D4 F4 - E4 .', '. . . . . . . A3', 'mD3 - - - A3 . . .'],
  ['C4 - E4 . D4 - - .', '. . . . . . C4 D4', 'C3 - . G3 D3 - . .'],
  ['. . ба/F4 ді/G4 да/A4 - - .', 'A3 C4 . . . . . .', 'Bb3 . . . F3 . . .'],
  ['G4 - - . . . і/E4 -', 'E4 - - . . . . .', 'C3 - - . . . . .'],
  [blueTune[0], 'D4 - F3 A3 D4 - E4 -', blueBass[0]],
  [blueTune[1], 'A3 - C4 - D4 - . .', blueBass[1]],
  [blueTune[2], 'Bb3 - D4 F4 F4 - Bb3 -', blueBass[2]],
  [blueTune[3], 'F4 - E4 - - . . .', blueBass[3]],
  ['дай/D4 - - - . . . .', 'A3 - - - . . . .', 'D3 - - - . . . .'],
];

const calls = [
  'ма/G4 і/F#4 а/G4 хі/G4 - - . .', 'ма/G4 і/F#4 а/G4 ху/G4 - - . .',
  'ма/G4 і/F#4 а/G4 ха/F#4 - - . .', 'ма/G4 і/F#4 а/G4 ха/F#4 - ха/E4 - .',
];
const bass = ['C3 . G3 . C3 . G3 .', 'G3 . D3 . G3 . D3 .', 'D3 . A3 . D3 . A3 .', 'E3 . B3 . E3 . B3 .'];
const chorus = [
  'G4 - F#4 G4 - E4 . .', 'ну/E4 ма/F#4 ну/E4 ма/D4 єй/B3 - - .',
  'ну/G4 ма/B4 ну/A4 ма/G4 єй/D4 - - .', 'ну/D4 ма/A4 ну/G4 ма/F#4 ну/G4 ма/F#4 єй/E4 .',
  'G4 - F#4 G4 - E4 . .', 'E4 F#4 E4 D4 B3 - - .',
  'G4 B4 A4 F#4 A4 - F#4 .', 'G4 - E4 - - - . .',
];
const dragostea: Trio[] = [
  [calls[0], silent, silent],
  [silent, calls[1], 'mG3 - - - . . . .'],
  [silent, silent, calls[2]],
  [calls[3], 'D4 - D4 - B3 - . .', 'E3 . . . B3 . . .'],
  [chorus[0], '. . . . . . E4 .', bass[0]],
  [chorus[1], silent, bass[1]],
  [silent, chorus[2], bass[2]],
  [chorus[3], silent, bass[3]],
  [chorus[4], 'mE4 - - - . . . .', bass[0]],
  [chorus[5], '. . . . . . D4 .', bass[1]],
  [chorus[6], 'D4 - - . . . D4 .', bass[2]],
  [chorus[7], 'B3 - G3 - - . . .', bass[3]],
  [silent, calls[0], bass[0]],
  [calls[1], '. . . . . D4 E4 .', bass[1]],
  [calls[2], 'D4 . D4 - . . . .', bass[2]],
  [calls[3], 'B3 . B3 - B3 - . .', 'E3 . . . E3 - . .'],
];
// Ievan polkka, traditional Finnish tune in D minor. Two 2/4 measures per row.
// The offbeat singer joins on the repeat, then answers the upper strain in thirds.
const ievaTune = [
  'ра/D4 - - та/D4 ді/D4 - рі/E4 - дай/F4 - ра/D4 - та/D4 - да/F4 -',
  'ті/E4 - ра/C4 - та/C4 - рі/E4 - да/F4 рі/E4 ді/D4 ра/C4 дай/D4 - па/A3 -',
  'ром/D4 - - по/D4 ді/D4 - рі/E4 - дай/F4 - ра/D4 - дам/D4 - - .',
  'лі/G4 - ля/A4 лі/G4 да/F4 - рі/E4 - дай/D4 - - - дам/D4 - . .',
  'я/A4 - - ла/F4 лі/F4 - рай/A4 - я/G4 - ла/E4 - лі/E4 - ра/F4 -',
  'лі/G4 - ля/A4 лі/G4 да/F4 - рі/E4 - ра/D4 - та/E4 - ді/F4 - рі/G4 -',
  'я/A4 - - ла/F4 лі/F4 - рай/A4 - я/G4 - ла/E4 - лі/E4 - ра/F4 -',
  'лі/G4 - ля/A4 лі/G4 да/F4 - рі/E4 - дай/D4 - - - гей/D4 - . .',
];
const bounce = 'бум/D3 - . . па/A3 . . . бум/D3 - . . па/A3 . . .';
const turn = 'бум/C3 - . . па/G3 . . . бум/D3 - . . па/A3 . . .';
const resolve = 'бум/A3 - . . па/E3 . . . бум/D3 - - . дам/D3 - . .';
const upbeat = '. . та/F4 . . . та/F4 . . . та/F4 . . . та/F4 .';
const reply = '. . та/E4 . . . та/E4 . . . та/F4 . . . та/F4 .';
const high = 'mF4 - - - . . та/F4 . mE4 - - - . . та/E4 .';
const steps = 'бум/D3 - . . па/A3 . . . бум/C3 - . . па/G3 . . .';
const finish = '. . та/E4 . . . та/C#4 . дай/F4 - - - гей/F4 - . .';
const ieva: Trio[] = [
  [ievaTune[0], mute, mute],
  [ievaTune[1], mute, turn],
  [ievaTune[2], '. . . . . . . . . . . . . . та/A3 .', bounce],
  [ievaTune[3], finish, resolve],
  [ievaTune[0], upbeat, bounce],
  [ievaTune[1], reply, turn],
  [ievaTune[2], upbeat, bounce],
  [ievaTune[3], finish, resolve],
  [ievaTune[4], high, steps],
  [ievaTune[5], reply, turn],
  [ievaTune[6], high, steps],
  [ievaTune[7], finish, resolve],
  [ievaTune[4], 'я/F4 - - ла/D4 лі/D4 - рай/F4 - я/E4 - ла/C4 - лі/C4 - ра/D4 -', steps],
  [ievaTune[5], 'mE4 - - - . . . . ра/A3 - та/C4 - ді/D4 - рі/E4 -', turn],
  [ievaTune[6], high, steps],
  [ievaTune[7], finish, resolve],
];

const tracks = {
  uk_ieva: { bars: ieva, bpm: 134, cells: 16 },
  ...vocalTracks,
  uk_axel: { bars: axel, bpm: 138, cells: 16 },
  uk_blue: { bars: blue, bpm: 128, cells: 8 },
  uk_dragostea: { bars: dragostea, bpm: 130, cells: 8 },
};

// Triplet subdivisions. Write the parts in C, then lift the reprise from E to F.
const lonely: Trio[] = [
  ['ло/C4 - - лі/G4 - - - - . я/E4 мі/F4 ста/G4',
    '. . . . . . ма/E4 - . . . .', '. . . . . . mC3 - - - - .'],
  ['ло/B3 - - лі/G4 - - - - . па/E4 ра/F4 па/G4',
    'у/E4 - - - - . о/B3 - . . . .', 'mE3 - - - - . бум/B3 - . . . .'],
  ['ма/A3 - - мі/F4 - - - - . па/F4 ра/G4 па/A4',
    '. . . . . . а/C4 - - - - .', 'mF3 - - - - . о/C3 - - . . .'],
  ['G4 - - - - - - - . . . .',
    '. . . у/D4 - - - . . па/E4 ра/D4 C4', 'mG3 - - - - . mB3 - - . . .'],
  ['а/E4 - - па/G4 - ра/A4 G4 - . па/E4 ра/D4 па/C4',
    'mC4 - - - - . о/E4 - - - . .', 'о/C3 - - . . . mG3 - - - - .'],
  ['па/E4 - - а/G4 - - а/Bb4 - - а/G4 - .',
    '. . . ма/C4 - - - - . па/E4 - .', 'mC3 - - - . . о/Bb3 - - - - .'],
  ['па/A4 - - ра/G4 - па/F4 ма/Ab4 - - а/F4 - .',
    'у/C4 - - - - . о/C4 - - - - .', 'mF3 - - - - . а/Ab3 - - - - .'],
  ['ра/E4 - па/D4 G4 - - - - . . . .',
    'mB3 - - - - . о/D4 - . па/F4 ра/Eb4 Db4', 'о/G3 - - - - . mAb3 - - - - .'],
  ['ло/C4 - - лі/G4 - - - - . я/E4 мі/F4 ста/G4',
    'а/E4 - - - - . па/C4 ра/D4 E4 - . .', 'mC3 - - - - . о/G3 - - - - .'],
  ['ло/B3 - - лі/G4 - - - - . па/E4 ра/F4 па/G4',
    '. . . у/E4 - - - - . . . .', 'о/E3 - - - - . mB3 - - - . .'],
  ['ма/A3 - - мі/F4 - - - - . па/F4 ра/G4 па/A4',
    'у/C4 - - - - . ма/A3 - . а/C4 - .', 'mF3 - - - - . о/C3 - - - . .'],
  ['а/G4 - - - - - - . . па/E4 ра/D4 па/B3',
    '. . . а/D4 - - о/B3 - - - . .', 'mG3 - - - - . о/D3 - - - - .'],
  ['C4 - - - - - - - - - . .',
    'у/E4 - - - - . mG3 - - . . .', 'mC3 - - - - - - - - - - .'],
];
const lonelyTempo = [56, 56, 56, 54, 58, 58, 58, 54, 56, 56, 56, 53, 48];

function lonelyTrio() {
  const change = lonelyTempo.slice(0, 8).reduce((seconds, bpm) => seconds + 240 / bpm, 0);
  const part = (voice: 0 | 1 | 2) => {
    const song = trioScore(voice, [{
      bars: lonely, tempo: lonelyTempo.map(bpm => bpm * 1.5), levels: [1, 0.58, 0.66],
    }], 12, 0);
    let time = 0;
    for (const note of song.notes) {
      if (note.midi !== undefined) note.midi += time < change - 1e-6 ? 4 : 5;
      time += note.duration;
    }
    return song;
  };
  const song = part(0);
  return { song, lines: captions(song.text), backing: [part(1), part(2)] };
}

export function danceTrio(id: keyof typeof tracks | 'uk_lion' | 'uk_lonely') {
  if (id === 'uk_lonely') return lonelyTrio();
  if (id === 'uk_lion') return lionTrio();
  const { bars, bpm, cells } = tracks[id];
  const tempo = bars.map((_, i) => (typeof bpm === 'number' ? bpm : bpm[i]) * cells / 8);
  const levels = id === 'uk_happy' ? [1, 0.58, 0.85] : [1, 1.12, 0.96];
  const part = (voice: 0 | 1 | 2) => {
    const score = trioScore(voice, [{ bars, tempo, levels }], cells, id === 'uk_happy' ? 0.27 : 0);
    if (id === 'uk_happy' && voice === 0) score.style = 'whistled';
    return score;
  };
  const song = part(0);
  return { song, lines: captions(song.text), backing: [part(1), part(2)] };
}

import type { Trio } from './PamPam';

const rest = '. . . . . . . .';

// Folk tune in A minor. The low singer takes the answering strain in half-time.
const a = 'E4 - B3 C4 D4 - C4 B3';
const b = 'A3 - A3 C4 E4 - D4 C4';
const c = 'B3 - - C4 D4 - E4 -';
const d = 'C4 - A3 - A3 - . .';
const e = 'D4 - - F4 A4 - G4 F4';
const f = 'E4 - - C4 E4 - D4 C4';
const am = 'A3 . E3 . A3 . E3 .';
const dominant = 'E3 . B3 . E3 . B3 .';
const korobeiniki: Trio[] = [
  [a, rest, dominant], [b, '. . E4 . . . A3 .', am],
  [c, 'mG#3 - - - B3 - . .', dominant], [d, '. . E4 . . . B3 C4', am],
  [e, 'mA3 - - - D4 - . .', 'D3 . A3 . D3 . A3 .'],
  [f, '. . A3 . . . E3 .', am],
  ['B3 - B3 C4 D4 - E4 -', 'G#3 - . . B3 - . .', dominant], [d, rest, 'A3 - . . A3 - . .'],
  ['mG4 - - - mE4 - - -', rest, 'E4 - - - C4 - - -'],
  [rest, 'mG#3 - - - A3 - - -', 'D4 - - - B3 - - -'],
  ['C4 - - - A3 - - -', 'mE3 - - - mE3 - - -', 'A3 . . . E3 . . .'],
  ['G#3 - B3 - E4 - . .', 'E3 - G#3 - B3 - . .', 'E3 . B3 . E3 . . .'],
  [a, 'B3 - G#3 A3 B3 - A3 G#3', dominant],
  [rest, b, am], [c, 'G#3 - - A3 B3 - G#3 -', dominant],
  [d, 'E4 - C4 - C4 - . .', am],
  [e, 'A3 - - D4 F4 - E4 D4', 'D3 . A3 . D3 . A3 .'],
  [f, 'C4 - - A3 C4 - B3 A3', am],
  ['B3 - B3 C4 D4 - E4 -', 'G#3 - . . B3 - . .', dominant],
  ['C4 - A3 . A4 - . .', 'A3 - E3 . E4 - . .', 'A3 - . . A3 - . .'],
];

// The whistle occupies the lead slot. Its opening half note is followed by
// two quarters and a swung chromatic approach, in the recording's B major.
const whistle = [
  'у/B4 - - - у/G#4 - у/F#4 -',
  'у/G#4 у/D4 у/D#4 - у/F#4 у/D#4 у/C#4 у/B3',
  'у/C#4 у/D#4 у/C#4 - - - - .',
  '. . . . у/F#4 у/D#4 у/C#4 у/B3',
  'у/C#4 у/D#4 у/C#4 - - - - .',
  '. . . . у/D#4 у/C#4 у/B3 у/G#3',
  'у/B3 - - - - . . .',
  rest,
];
const happyBass = ['B3', 'B3', 'C#3', 'C#3', 'E3', 'E3', 'B3', 'B3'];
const happyLead = [
  ...whistle,
  'D#4 D#4 C#4 D#4 C#4 D#4 D#4 F#4',
  'mF#4 - - . . . . .',
  'D#4 C#4 C#4 B3 C#4 B3 D#4 B3',
  'C#4 - - . . . . .',
  'D#4 - B3 B3 - - . .',
  '. . . . D#4 - B3 B3',
  'mB3 - - - - . . .',
  rest,
  ...whistle,
];
const happy: Trio[] = happyLead.map((lead, i) => {
  const root = happyBass[i % 8];
  const chord = ['D#4', 'D#4', 'E4', 'E4', 'G#3', 'G#3', 'D#4', 'D#4'][i % 8];
  const offbeat = '. . па/' + chord + ' . . . па/' + chord + ' .';
  const bass = 'дум/' + root + ' - . ду/' + root + ' . . дум/' + root + ' .';
  return [lead, i < 2 ? rest : offbeat, bass];
});
happy[23] = [rest, 'mD#4 - - . . . . .', 'дум/B3 - - . . . . .'];

// E major. Two short pickup notes lead into the downbeat. The lead always
// finishes the complete phrase before the echo takes over.
const empty = rest + ' ' + rest;
const pickup = 'ді/G#4 ба/G4';
const run = 'ді/G#4 - да/E4 - ді/E4 - ду/C#4 ду/C#4 ду/A3 - ду/B3 - . .';
const up = 'ді/G#4 - да/E4 - ді/D#4 да/E4 - - ду/F#4 - - - . .';
const high = 'ді/G#4 - да/E4 - ді/E4 - да/E4 - ді/B4 да/A4 - ду/E4 - . . ду/C#4';
const close = 'ду/B3 - да/E4 - ді/F#4 ді/G#4 да/E4 - - - . . . .';
const first = run + ' ' + pickup;
const second = up + ' ' + pickup;
const jump = 'E3 . . . B3 . . . E3 . . . B3 . . .';
const hop = 'B3 . . . F#3 . . . B3 . . . F#3 . . .';
const reply = '. . . . . . . . . . . . бі/B3 . бі/E4 .';
const hampster: Trio[] = [
  [pickup, '. .', '. .'],
  [first, empty, empty], [second, empty, hop],
  [high, empty, jump], [close + ' ' + pickup, empty, jump],
  [first, 'mB3 - - - - - - - . . . . . . . .', jump],
  [second, reply, hop], [high, empty, jump],
  [close + ' . .', rest + ' . . . . . . ' + pickup, jump],
  [reply, first, jump], [empty, second, hop],
  [empty, high, jump], [rest + ' . . . . . . ' + pickup, close + ' . .', jump],
  [first, reply, jump], [second, empty, hop], [high, reply, jump],
  [close + ' . .', 'B3 - E4 - D#4 D#4 B3 - - - . . . . . .', 'B3 . . . B3 . E3 - - - . . . . . .'],
];

export const vocalTracks = {

  uk_korobeiniki: { bars: korobeiniki, bpm: [126, 126, 128, 128, 132, 132, 134, 134, 126, 126, 128, 132, 138, 140, 142, 144, 146, 148, 150, 134], cells: 8 },
  uk_happy: { bars: happy, bpm: 138, cells: 8 },
  uk_hampster: { bars: hampster, bpm: 136, cells: 16 },
};

import { parseSong } from './phonetics/ukrainian';

// Three voices, eight pulses per bar. "-" holds a note, "." leaves space for another singer.
export type Trio = [string, string, string];

const opening: Trio[] = [
  ['F4 A4 G4 . . . . .', '. . . C4 E4 D4 . .', '. . . . . . F3 A3'],
  ['. F4 - . A4 - . G4', '. . D4 - . F4 - .', 'C4 - . A3 - . C4 -'],
  ['A4 - . G4 - . F4 -', '. F4 - . E4 - . D4', 'F3 - C4 - . A3 - .'],
  ['mE4 - - - G4 - . .', 'C4 . D4 . E4 - D4 C4', '. G3 . Bb3 C4 - . .'],
];
const theme: Trio[] = [
  ['A4 - G4 F4 . . C4 D4', 'F4 - E4 D4 A3 C4 . .', 'C4 - . A3 F3 - . A3'],
  ['F#4 - A4 - - . . .', 'D4 - F#4 - - E4 D4 C4', 'A3 . D4 - - . A3 .'],
  ['G4 - F4 D4 . . D4 F4', 'D4 - D4 Bb3 Bb3 D4 . .', 'Bb3 - . G3 D3 - . G3'],
  ['E4 - D4 C4 G4 - . .', 'C4 - Bb3 A3 E4 - D4 C4', 'G3 . . G3 C4 - . .'],
];
// The middle voice turns the opening third upside down, over a sustained top line.
const middle: Trio[] = [
  ['mF4 - - - . . A4 -', 'F4 D4 E4 - . C4 D4 -', 'F3 - . C4 . A3 - .'],
  ['. . mG4 - - - . .', 'E4 - . C#4 E4 G4 F4 E4', 'mA3 - - E3 . . A3 -'],
  ['. F4 - E4 . . mF4 -', 'D4 - A3 . C4 D4 F4 -', 'D3 - . . A3 - . D3'],
  ['G4 - . . . . . .', 'E4 - D4 C4 - . . .', 'C3 - . . . C3 E3 G3'],
];

// Leave the bass alone for the pickup. The upper voices answer in soft thirds.
const bassSolo: Trio[] = [
  ['. . . . mF4 - - -', '. . . . mD4 - - -', 'Bb3 - A3 F3 D3 - F3 .'],
  ['. . . Eb4 - . . .', '. . . C4 - . . .', 'G3 Bb3 C4 - . Bb3 G3 Eb3'],
  ['mD4 - - - . F4 - .', 'mBb3 - - - . D4 - .', 'F3 - A3 Bb3 D4 - C4 Bb3'],
  ['E4 - - . . . . .', 'C4 - - . . . . .', 'G3 - - . . . G3 Bb3'],
];

// The three-note call starts low, passes up through the trio, then overlaps.
const chase: Trio[] = [
  ['. . . . F4 A4 G4 -', '. . C4 E4 D4 - . E4', 'A3 C4 Bb3 - . C4 . .'],
  ['. F#4 A4 G4 . F#4 - .', 'D4 - . E4 D4 - C4 .', 'D3 . A3 . D4 . A3 F#3'],
  ['G4 - . Bb4 - A4 G4 F4', 'D4 - F4 G4 - F4 E4 D4', 'G3 Bb3 D4 - . D3 F3 G3'],
  ['E4 . G4 - . . . C4', 'C4 . E4 - . . C4 .', 'G3 . Bb3 - . G3 . .'],
];

// Stretch the opening into a cadence. A quiet, offbeat answer follows the false stop.
const coda: Trio[] = [
  ['F4 - - A4 - - G4 -', 'C4 . D4 F4 - E4 - .', 'F3 - A3 - C4 - E3 -'],
  ['F4 - E4 D4 . . G4 -', 'D4 - C4 Bb3 . E4 - .', 'Bb3 - . F3 G3 - C4 -'],
  ['A4 - - . . . . .', 'F4 - - . . . mC4 -', 'C4 - - . . A3 - .'],
  ['mF4 - - . F4 - . .', 'mD4 - - . C4 - . .', 'Bb3 - G3 . F3 - . .'],
];

const sections = [
  { bars: opening, tempo: [92, 92, 92, 92], levels: [1, 1.12, 1.18] },
  { bars: theme, tempo: [94, 94, 94, 94], levels: [1, 0.91, 0.95] },
  { bars: middle, tempo: [94, 94, 92, 90], levels: [0.67, 1.32, 1.05] },
  { bars: bassSolo, tempo: [88, 88, 90, 90], levels: [0.58, 0.76, 1.4] },
  { bars: chase, tempo: [92, 94, 96, 98], levels: [1, 1.12, 1.16] },
  { bars: coda, tempo: [94, 92, 88, 82], levels: [0.91, 1, 1.08] },
];

// Happy Birthday in E-flat, 3/4. Solo pickup, hummed answers, then full harmony.
const birthday: Trio[] = [
  ['Bb3 Bb3', '. .', '. .'],
  ['C4 - Bb3 - Eb4 -', 'mG3 - - - Bb3 -', '. . . . mG3 -'],
  ['D4 - - . Bb3 Bb3', 'Bb3 - . F3 . .', 'mF3 - - - . .'],
  ['C4 - Bb3 - F4 -', 'mAb3 - - - D4 -', 'F3 - . . Bb3 -'],
  ['Eb4 - - . Bb3 Bb3', 'G3 - . Bb3 . .', 'Eb3 - - . . .'],
  ['Bb4 - G4 - Eb4 -', 'G4 - Eb4 - Bb3 -', 'Eb3 - Bb3 - G3 -'],
  ['D4 - C4 - - .', 'mBb3 - Ab3 - - .', 'G3 - Ab3 - - .'],
  ['Ab4 Ab4', 'F4 F4', '. .'],
  ['G4 - Eb4 - F4 -', 'Eb4 - Bb3 - D4 -', 'Bb3 - G3 - Bb3 -'],
  ['Eb4 - - - - .', 'Bb3 - - - - .', 'G3 - - - - .'],
  ['. .', '. .', '. .'],
];

export function trioScore(part: 0 | 1 | 2, arrangement: typeof sections, meter: number, swing = 0.08) {
  const score: string[] = [];
  const timing: { duration: number; accent: number }[] = [];
  for (const { bars, tempo, levels } of arrangement) {
    bars.forEach((row, bar) => {
      const pulses = row[part].split(' ');
      if ((pulses.length !== meter && pulses.length !== 2) || !tempo[bar]) throw Error('Invalid Pam pam bar: ' + row[part]);
      // Delay offbeats slightly, keeping all three singers on the same downbeats.
      const time = (pulse: number) => (pulse + (pulse % 2) * swing) * 30 / tempo[bar];
      for (let start = 0; start < pulses.length;) {
        const token = pulses[start];
        let end = start + 1;
        while (pulses[end] === (token === '.' ? '.' : '-')) end++;
        const syllable = token.startsWith('m') ? 'ммм ' + token.slice(1)
          : token.includes('/') ? token.replace('/', ' ')
          : /^[оіа]/u.test(token) ? token[0] + ' ' + token.slice(1)
          : 'пам ' + token;
        score.push((token === '.' ? '-' : syllable) + ' ' + (end - start) / 2);
        const emphasis = start === 0 ? 1 : end - start > 1 ? 0.96 : 0.83;
        timing.push({ duration: time(end) - time(start), accent: levels[part] * emphasis });
        start = end;
      }
    });
  }
  const song = parseSong(score.join('\n'), 92, 0, true);
  song.notes.forEach((note, i) => Object.assign(note, timing[i]));
  return { ...song, style: 'dance', legato: true };
}

export function pamPamScore(part: 0 | 1 | 2 = 0) {
  return trioScore(part, sections, 8);
}

export function birthdayScore(part: 0 | 1 | 2 = 0) {
  return trioScore(part, [{
    bars: birthday, tempo: [96, 96, 96, 98, 98, 94, 90, 94, 88, 80, 80], levels: [1, 0.93, 0.94],
  }], 6);
}

export const captions = (text: string) => text.split('\n').map(line => line[0].toUpperCase() + line.slice(1).replaceAll(' ', '-'));

export const lyrics = captions(pamPamScore().text);
export const birthdayLyrics = captions(birthdayScore().text);

import { oiiaTrio } from './Oiia';
import { captions, trioScore, type Trio } from './PamPam';

// Each column is a singer. A held note can run across the next singer's pickup.
function section(bars: Trio[], tempo: number[], levels: [number, number, number]) {
  return { bars, tempo, levels };
}

// Joplin. The descending introduction goes around the trio. The next soloist
// starts the chromatic pickup while the previous one is still holding the tonic.
const rag = [
  section([
    ['D4 E4 C4 A3 - B3 G3 -', '. . . . . . D4 E4', '. . . . . . . .'],
    ['. . . . . . . .', 'C4 A3 - B3 G3 - . .', '. . . . D4 E4 C4 A3'],
    ['. . . . G4 - D3 D#3', '. . . . B3 - . .', 'A3 B3 A3 Ab3 G3 - - .'],
  ], [125, 125, 120], [0.96, 1.28, 1.42]),
  section([
    ['E3 C4 - E3 C4 - E3 C4', '. . G3 . . . Bb3 .', 'mC3 - - . G3 . . .'],
    ['mC4 - - - . C4 D4 D#4', '. A3 . A3 . . . .', 'F3 . C3 . E3 . . .'],
    ['E4 C4 D4 E4 - B3 D4 -', '. . G3 . . . G3 .', 'C3 . . . G3 . . .'],
    ['C4 - - - - - - .', '. . . . . . D3 D#3', 'C3 . G3 . C3 - . .'],
  ], [132, 132, 134, 132], [1, 0.78, 0.9]),
  section([
    ['. . G4 . . . E4 .', 'E3 C4 - E3 C4 - E3 C4', 'C3 . . . G3 . . .'],
    ['mF4 - - . . . . .', 'mC4 - - - - . A3 G3', 'F3 . C3 . F3 . . .'],
    ['. . . . . F#4 . .', 'F#3 A3 C4 E4 - D4 C4 A3', 'D3 . . . A3 . . .'],
    ['. B3 . D4 . . . .', 'D4 - - - - - - .', 'G3 . . . . . D3 D#3'],
  ], [134, 134, 136, 132], [0.55, 1.32, 1.05]),
  section([
    ['. . . E4 . . . G4', '. . G3 . . . Bb3 .', 'E3 C4 - E3 C4 - E3 C4'],
    ['. A4 . . . C4 D4 D#4', 'F3 . C3 . F3 . . .', 'mC4 - - - - - . .'],
    ['E4 C4 D4 E4 - . . .', '. . . . . B3 D4 -', 'C3 . . . G3 . . .'],
    ['. . . . . . C4 D4', 'C4 - - - . . . .', 'C3 . G3 . C3 . . .'],
  ], [134, 134, 136, 136], [0.88, 1, 1.44]),
  section([
    ['E4 C4 D4 E4 - . . .', '. . . . C4 C4 D4 C4', 'C3 . G3 . Bb3 . . .'],
    ['. . . . . C4 D4 C4', 'E4 C4 D4 E4 - - . .', 'F3 . A3 . Ab3 . . .'],
    ['. . . . . B3 D4 -', '. . . . . G3 B3 -', 'E4 C4 D4 E4 - - . .'],
    ['C4 - - . G4 . C4 .', 'G3 - - . E4 . G3 .', 'C3 - - . C4 . E3 .'],
    ['. .', '. .', '. .'],
  ], [138, 140, 138, 115, 115], [0.93, 1.19, 1.36]),
];

// Mozart, in G minor. Keep the turns straight and let the lower pair mark the beat.
const march = [
  section([
    ['A3 G3 F#3 G3 Bb3 - . .', '. . . . D3 . G3 .', '. . . . G3 - . .'],
    ['. . . . mG4 - . .', 'C4 Bb3 A3 Bb3 D4 - . .', '. . . . G3 . Bb3 .'],
    ['Eb4 D4 C#4 D4 A4 G4 F#4 G4', '. . . . . . . .', 'mG3 - - - D3 . . .'],
    ['. . . . Bb4 - G4 -', 'A4 G4 F#4 G4 D4 - Bb3 -', 'D3 . . . G3 . D3 .'],
    ['Bb4 - A4 G4 F4 G4 . .', 'D4 - . . . . A4 G4', 'G3 . D3 . . . F3 .'],
    ['. . A4 G4 F4 E4 D4 -', 'F4 G4 . . . . A3 -', '. . C3 . . . D3 -'],
    ['. D4 . D4 . . . .', 'A3 . A3 . F#3 - . .', 'D3 . . . D3 - . .'],
  ], [146, 146, 150, 150, 150, 148, 140], [1, 1.16, 0.94]),
  section([
    ['D4 Eb4 F4 - . . . .', '. . Bb3 . F4 G4 F4 Eb4', 'Bb3 . . . F3 . . .'],
    ['D4 - C4 D4 Eb4 - . .', 'Bb3 - . . C4 - . .', 'Bb3 . . . F3 . A3 .'],
    ['F4 - F4 G4 F4 Eb4 D4 -', 'Bb3 . . . . . Bb3 -', 'Bb3 . F3 . . . Bb3 .'],
    ['C4 Bb3 C4 - . . . .', '. . A3 . D4 D4 Eb4 D4', 'F3 . . . Bb3 . . .'],
    ['C4 Bb3 A3 Bb3 C4 - . .', '. . . . A3 - . .', 'F3 . . . F3 . A3 .'],
    ['D4 D4 Eb4 D4 C4 Bb3 A3 -', 'Bb3 . . . . . F#3 -', 'Bb3 . . . . . D3 -'],
  ], [146, 146, 148, 148, 148, 144], [0.92, 1.2, 0.9]),
  section([
    ['. . . . Bb3 - . .', '. . . . G3 . D4 .', 'A3 G3 F#3 G3 . . . .'],
    ['. . . . D4 - . .', 'C4 Bb3 A3 Bb3 . . Bb3 .', 'G3 . . . G3 . . .'],
    ['Eb4 D4 C#4 D4 A4 G4 F#4 G4', '. . . . . . . .', 'mG3 - - - D3 . . .'],
    ['. . . . Bb4 - G4 A4', 'A4 G4 F#4 G4 D4 - Bb3 C4', 'D3 . . . G3 . D3 .'],
    ['Bb4 A4 G4 F#4 G4 - . .', '. . . . . D4 Eb4 C4', 'G3 . . . G3 . . .'],
    ['Bb3 A3 G3 A3 G3 - . .', '. . . . D4 - . .', 'D3 . . . G3 - . .'],
    ['G4 . D4 . G4 - . .', 'Bb3 . A3 . Bb3 - . .', 'G3 . D3 . G3 - . .'],
  ], [150, 150, 152, 152, 150, 144, 130], [1, 1.15, 1.12]),
];

// Offenbach. Two passes of the galop with a change of soloist and a faster finish.
const galop = [
  section([
    ['Bb3 - Bb3 - C4 Eb4 D4 C4', '. . . . . . . .', 'Bb3 . F3 . . . . .'],
    ['F4 - F4 - . . . .', '. . . . F4 G4 D4 Eb4', 'Bb3 . F3 . Bb3 . . .'],
    ['. . . . C4 Eb4 D4 C4', 'C4 - C4 - . . . .', 'F3 . C3 . F3 . . .'],
    ['Bb3 Bb4 A4 G4 . . . .', '. . . . F4 Eb4 D4 C4', 'Bb3 . . . F3 . . .'],
    ['. . . . C4 Eb4 D4 C4', '. . . . . . . .', 'Bb3 - Bb3 - . . . .'],
    ['F4 - F4 - F4 G4 D4 Eb4', 'D4 . D4 . . . . .', 'Bb3 . F3 . Bb3 . . .'],
    ['. . . . C4 Eb4 D4 C4', 'C4 - C4 - . . . .', 'F3 . C3 . F3 . . .'],
    ['Bb3 G4 Eb4 F4 Bb3 - Bb4 -', '. . C4 D4 F3 - F4 -', 'Bb3 . F3 . Bb3 - D4 -'],
  ], [134, 136, 138, 140, 142, 144, 146, 146], [1, 1.28, 1.19]),
  section([
    ['. . F4 . . . . .', '. D4 . . . D4 . .', 'Bb3 . . . Bb3 . F3 .'],
    ['F4 . . . . . . .', 'C4 . . . . . . .', 'F3 . . . . . . .'],
  ], [146, 138], [0.88, 1, 1.1]),
  section([
    ['. . . . . . . .', 'Bb3 - Bb3 - C4 Eb4 D4 C4', 'Bb3 . F3 . Bb3 . . .'],
    ['. . . . F4 G4 D4 Eb4', 'F4 - F4 - . . . .', 'Bb3 . F3 . Bb3 . . .'],
    ['C4 - C4 - . . . .', '. A3 . A3 . . . .', '. . . . C4 Eb4 D4 C4'],
    ['Bb3 Bb4 A4 G4 F4 Eb4 D4 C4', '. . . . D4 C4 Bb3 A3', 'Bb3 . . . F3 . . .'],
    ['Bb3 . Bb3 . . . . .', '. D4 . D4 C4 Eb4 D4 C4', 'Bb3 . F3 . Bb3 . . .'],
    ['F4 - F4 - F4 G4 D4 Eb4', 'D4 - D4 - . . . .', 'Bb3 . F3 . Bb3 . . .'],
    ['. . . . C4 Eb4 D4 C4', '. . . . . . . .', 'C4 - C4 - . . . .'],
    ['Bb3 G4 Eb4 F4 Bb3 - Bb4 -', '. Eb4 C4 D4 F3 - F4 -', 'Bb3 . F3 . Bb3 - D4 -'],
    ['. . F4 . Bb4 - . .', '. . D4 . F4 - . .', '. . F3 . Bb3 - . .'],
  ], [150, 152, 154, 156, 158, 160, 162, 156, 132], [1, 1.21, 1.26]),
];

// Shchedryk, transposed to D minor. Hand the ostinato down as the descant rises.
const bell = 'F4 - E4 F4 D4 -';
const breath = 'F4 - E4 F4 D4 .';
const lowBell = 'F3 - E3 F3 D3 -';
const quiet = '. . . . . .';
const shchedryk = [
  section([
    [bell, quiet, quiet],
    [bell, quiet, quiet],
    [bell, 'mA3 - - - - -', quiet],
    [breath, 'mBb3 - - - A3 -', quiet],
    [bell, 'mA3 - - - - -', 'D3 - . . A3 .'],
    [bell, 'G3 - A3 - Bb3 -', 'G3 - . . D3 .'],
    [bell, 'A3 - G3 A3 F3 -', 'D3 - . . A3 .'],
    [breath, 'A3 - C#4 - A3 -', 'A3 - . . A3 .'],
  ], [128, 128, 132, 132, 136, 136, 136, 136], [0.84, 0.92, 0.94]),
  section([
    ['A4 - G4 A4 F4 -', bell, 'D3 - . . A3 .'],
    ['A4 - G4 A4 F4 -', bell, 'C3 - . . A3 .'],
    ['Bb4 - A4 Bb4 G4 -', 'G4 - F4 G4 E4 -', 'G3 - . . Bb3 .'],
    ['A4 - - - . .', bell, 'A3 - G3 - F3 -'],
    ['D4 E4 F4 G4 A4 Bb4', 'mA3 - - - - -', lowBell],
    ['A4 - G4 F4 E4 .', 'C#4 - D4 - C#4 -', 'A3 - . . E3 .'],
    ['D4 E4 F4 G4 A4 Bb4', 'mD4 - - - - -', lowBell],
    ['A4 - G4 F4 E4 .', 'C#4 - D4 - C#4 .', 'A3 - . . A3 .'],
  ], [138, 138, 140, 140, 142, 142, 144, 144], [0.99, 1, 1.15]),
  section([
    ['A4 - G4 A4 F4 -', bell, lowBell],
    ['Bb4 - A4 Bb4 G4 -', 'G4 - F4 G4 E4 -', 'G3 - F3 G3 E3 -'],
    ['A4 - G4 F4 E4 -', 'F4 - E4 D4 C#4 -', 'A3 - . . A3 .'],
    ['D4 - - . . .', 'A3 - - . . .', 'D3 - - . . .'],
  ], [144, 144, 138, 126], [1, 1.08, 1.24]),
  section([
    [quiet, 'mA3 - - - - -', lowBell],
    [quiet, bell, 'mD3 - - - - -'],
    [bell, 'mA3 - - - - -', quiet],
    [breath, quiet, quiet],
    ['mD4 - - - - .', 'mA3 - - - - .', 'mD3 - - - - .'],
    [quiet, quiet, quiet],
  ], [132, 132, 128, 118, 108, 120], [0.71, 0.88, 1]),
];

const arrangements = { uk_shchedryk: shchedryk, uk_entertainer: rag, uk_turkish: march, uk_cancan: galop };

export function classicTrio(id: keyof typeof arrangements | 'uk_oiia') {
  if (id === 'uk_oiia') return oiiaTrio();
  const part = (voice: 0 | 1 | 2) => trioScore(voice, arrangements[id], id === 'uk_shchedryk' ? 6 : 8, id === 'uk_entertainer' ? 0.065 : 0);
  const song = part(0);
  return { song, lines: captions(song.text), backing: [part(1), part(2)] };
}

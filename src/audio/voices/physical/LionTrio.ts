import { parseSong } from './phonetics/ukrainian';
import type { UtterancePlan } from './articulatory/planner';
import { captions } from './PamPam';

// Eight pulses per section. Only the two exposed chant sections speed up.
const lengths = [7.97, 7.58, 7.12, 6.96, 7.84, 7.78, 7.97, 7.86];
type Event = [start: number, syllable?: string, pitch?: string, level?: number];
type Phrase = Event[];
const silence: Phrase = [[0]];

const opening: Phrase = [
  [0, 'ві', 'F4'], [3.79, 'ві', 'G4'], [4.05, 'і', 'Ab4'], [4.29, 'а', 'C4'],
  [4.59, 'мам', 'C4'], [5.02, 'ма', 'C4'], [5.35, 'ве', 'C4'], [7.67],
];
const falsetto: Phrase = [
  [0, 'ві', 'C5'], [2.34, 'і', 'Bb4'], [2.87, 'і', 'C5'], [3.32, 'і', 'Bb4'],
  [3.88, 'і', 'Ab4'], [4.27, 'а', 'C4'], [4.59, 'мам', 'C4'],
  [5.02, 'ма', 'C4'], [5.34, 'ве', 'C4'], [7.64],
];
const verse = (high: boolean): Phrase => [
  [0, 'па', high ? 'C5' : 'F4'], [0.5, 'ра', high ? 'Ab4' : 'G4'],
  [1, 'пам', high ? 'G4' : 'Ab4'], [1.29, 'па', high ? 'Ab4' : 'G4'],
  [1.77, 'ра', high ? 'C5' : 'Ab4'], [2, 'пам', 'Bb4'],
  [2.5, 'па', 'Ab4'], [2.82, 'ра', 'G4'], [3.22, 'пам', 'F4'],
  [3.78, 'па', 'G4'], [4.08, 'пам', 'Ab4'], [4.47, 'па', 'G4'],
  [4.98, 'пам', 'F4'], [5.52, 'па', 'Ab4'], [5.98, 'пам', 'G4'], [7.47],
];

// A single /m/ joins the vowels in ві-ма. Keep the consonants short even
// under the final falsetto, where the pulse follows the slower soloist.
const pitches = ['Ab3', 'Bb3', 'Ab3', 'G3'];
function chant(block: number, level: number): Phrase {
  const notes: Phrase = [];
  const pulse = lengths[block] / 8;
  for (let i = 0; i < 8; i++) {
    const key = pitches[Math.floor(i / 2)];
    const gain = level * (i % 2 ? 0.91 : 1);
    const at = (t: number) => i + t / pulse;
    const lift = i % 2 ? 0.012 : 0;
    notes.push([i, 'а', key, gain * 0.69], [at(0.093), 'ві', key, gain],
      [at(0.317 - lift), 'ма', key, gain * 0.83],
      [at(0.474 - lift), 'ве', key, gain * 0.92], [at(0.699 - lift)]);
  }
  return notes;
}

// The lead owns the consonants. Two distinct vowel lines open into a chord
// on the stressed syllables, with staggered breaths and independent releases.
function harmony(block: number, low: boolean): Phrase {
  const notes: Phrase = [[0]];
  const keys = low ? ['F3', 'F3', 'F3', 'C3'] : ['C4', 'Db4', 'C4', 'Eb4'];
  const pulse = lengths[block] / 8;
  for (let i = 0; i < 8; i++) {
    const key = keys[Math.floor(i / 2)];
    const at = (seconds: number) => i + seconds / pulse;
    const lean = [0, 0.014, -0.009, 0.006][(block + i) % 4];
    const gain = (block >= 6 ? 0.38 : 0.61) * (i % 2 ? 0.86 : 1);
    if (low) {
      notes.push([at(0.022 + lean), 'о', key, gain * 0.94], [at(0.29 + lean)]);
      if (i % 4 !== 3) notes.push([at(0.403 - lean), 'а', key, gain * 0.82], [at(0.628 - lean)]);
    } else {
      if (i % 4 !== 1) notes.push([at(0.151 - lean), 'і', key, gain], [at(0.364 + lean)]);
      notes.push([at(0.51 + lean), 'е', key, gain * 0.95], [at(0.73 + lean)]);
    }
  }
  return notes;
}
const hum: Phrase = [[0, 'ммм', 'F3', 0.67], [2, 'ммм', 'Bb3', 0.6], [4, 'ммм', 'F3', 0.64], [6, 'ммм', 'C3', 0.6], [7.8]];
const echo: Phrase = [[0], [1.9, 'у', 'C5', 0.58], [2.6, 'у', 'Bb4', 0.6], [3.3, 'у', 'Ab4', 0.5],
  [4.1], [5.2, 'у', 'Ab4', 0.52], [5.7, 'у', 'Bb4', 0.54], [6.4, 'у', 'C5', 0.55], [7.54]];
const parts: Phrase[][] = [
  [opening, opening, chant(2, 1), chant(3, 1), verse(false), verse(true), falsetto, falsetto],
  [silence, silence, harmony(2, false), harmony(3, false), silence, echo, chant(6, 0.65), chant(7, 0.58)],
  [silence, hum, harmony(2, true), harmony(3, true), hum, hum, harmony(6, true), harmony(7, true)],
];

function singer(voice: number) {
  const score: string[] = [];
  const timing: { duration: number; accent: number; octave: number }[] = [];
  parts[voice].forEach((phrase, block) => {
    const scale = lengths[block] / 8;
    phrase.forEach(([start, syllable, pitch, accent = 1], i) => {
      const duration = ((phrase[i + 1]?.[0] ?? 8) - start) * scale;
      // The text parser accepts C3–B4. Raise only the high C after syllabification.
      const high = pitch === 'C5';
      score.push(pitch ? syllable + ' ' + (high ? 'C4' : pitch) + ' 1' : '- 1');
      timing.push({ duration, accent, octave: high ? 12 : 0 });
    });
  });
  const song = parseSong(score.join('\n'), 120, 0, true);
  song.notes.forEach((note, i) => {
    const { duration, accent, octave } = timing[i];
    note.duration = duration;
    note.accent = accent;
    if (note.midi !== undefined) note.midi += octave - 0.24;
  });
  return { ...song, style: voice === 0 ? 'lion' : 'dance', legato: true };
}

export function lionTrio() {
  const song = singer(0);
  const lines = captions(song.text).map(line => line.replace('А-ві-ма-ве', 'А-вім-ма-ве'));
  return { song, lines, backing: [singer(1), singer(2)] };
}

// Pitch landmarks from the isolated first call, in seconds and Hz. One /i/
// carries the whole run, so no consonants or glottal attacks split the slides.
const contour = [
  [0, 205], [0.13, 292], [0.32, 347], [0.49, 351], [0.63, 389],
  [0.82, 386], [0.96, 406], [1.29, 407], [1.43, 389], [1.7, 386],
  [1.82, 408], [2.03, 406], [2.13, 457], [2.46, 450], [2.63, 404],
  [2.86, 410], [3.04, 384], [3.28, 386], [3.44, 347], [3.79, 342],
];

// The high /i/ loses energy as it moves above the first formant. Compensate
// for that dip and keep the low pickup quieter than the peak of the run.
const swell = [0.42, 0.41, 0.57, 0.76, 1, 0.81, 0.72, 1.23, 1.49, 1.65, 1.46, 1.1, 0.78, 0.54, 0.41, 0.53, 1];

export function shapeLionCall(plan: UtterancePlan) {
  const { curves, cr, segs } = plan;
  for (const block of [0, 1]) {
    const start = segs[0].t0 + (block === 0 ? 0 : lengths[0]);
    const scale = lengths[block] / 8;
    for (let i = Math.ceil(start * cr), k = 1; i < (start + 3.79 * scale) * cr; i++) {
      const t = (i / cr - start) / scale;
      while (k < contour.length - 1 && t > contour[k][0]) k++;
      const j = Math.floor(t * 4);
      curves.av[i] *= swell[j] + (swell[j + 1] - swell[j]) * (t * 4 - j);
      const [a, low] = contour[k - 1], [b, high] = contour[k];
      const u = (t - a) / (b - a);
      curves.f0[i] = low + (high - low) * u * u * (3 - 2 * u) + 2 * Math.sin(34 * t);
    }
  }
  // Shape the exposed calls independently of the sustained solo.
  const chantStart = segs[0].t0 + lengths[0] + lengths[1];
  const chantEnd = chantStart + lengths[2] + lengths[3];
  let call = 0;
  for (const seg of segs) {
    if (seg.t0 < chantStart - 0.001 || seg.t0 >= chantEnd - 0.001) continue;
    if (seg.type === 'pause') {
      call++;
      continue;
    }
    const stress = seg.key === 'і' ? 1 : seg.key === 'е' ? 0.9 : 0.75;
    for (let i = Math.ceil(seg.t0 * cr); i < seg.t1 * cr; i++) {
      const phase = (i / cr - seg.t0) / seg.dur;
      const bend = seg.key === 'і' ? 0.32 * Math.sin(Math.PI * phase)
        : seg.key === 'е' ? -0.65 * phase : 0;
      curves.f0[i] *= 2 ** ((bend + 0.07 * Math.sin(call * 2.4)) / 12);
      curves.av[i] *= stress * (call % 2 ? 0.93 : 1);
    }
  }
  for (const seg of segs) {
    if (!seg.isVowel || seg.dur < 1) continue;
    for (let i = Math.ceil(seg.t0 * cr); i < seg.t1 * cr; i++) {
      const t = i / cr - seg.t0;
      if (seg.key === 'е') {
        curves.f0[i] = 256 + 4 * Math.min(1, t * 2) * Math.sin(t * 35);
        // Hold the vowel until the last breath, then release before the rest.
        const release = Math.min(1, (seg.t1 - i / cr) / 0.16);
        curves.av[i] = Math.max(curves.av[i], 1.03 * Math.min(1, t / 0.1) * release);
      } else if (seg.key === 'і' && (seg.songMidi ?? 0) > 71) {
        curves.av[i] *= 1.45;
      }
      curves.av[i] *= (0.88 + 0.11 * Math.sin(Math.PI * t / seg.dur)) * (1 + 0.055 * Math.sin(35 * t));
    }
  }
}

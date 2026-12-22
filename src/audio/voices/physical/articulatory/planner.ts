import { interpolatePitch, ukrainianQuestionWord } from '../../UkrainianMelody';
import { ukrainianRhythm } from '../../UkrainianRhythm';
import {
  FULL_SOFT,
  INTENTS,
  IOT_GLIDE_MIN,
  IntentKey,
  MIN_DURATION,
  PHONEMES,
  ParsedSong,
  PhraseMeta,
  SONG_DELIVERY,
  Segment,
  WH_WORDS,
  type WordMeta,
  rnd,
  textToSegments,
  type ContourStyle,
  whisperedLetters
} from '../phonetics/ukrainian';
import {
  RU_FULL_SOFT,
  RU_MIN_DURATION,
  RU_WH_WORDS,
  detectTextLanguage,
  ruTextToSegments
} from '../phonetics/russian';
import {
  EN_FUNC_WORDS,
  EN_MIN_DURATION,
  EN_WH_WORDS,
  connectEnglishSpeech,
  enTextToSegments
} from '../phonetics/english';
import type { DialogueDelivery } from '../../DialogueProsody';
import type { SpeechProsody } from './SpeechProsody';
import { hasLaugh, readTextMarks, withChuckle } from '../phonetics/textMarks';

export type SpeechLanguage = 'auto' | 'uk' | 'ru' | 'en';

class Track {
  private p: Array<[number, number]> = [];
  private def: number;
  constructor(def = 0) {
    this.def = def;
  }
  add(t: number, v: number): this {
    this.p.push([t, v]);
    return this;
  }
  sample(N: number, cr: number): Float32Array {
    const out = new Float32Array(N);
    if (!this.p.length) {
      out.fill(this.def);
      return out;
    }
    const q = this.p.map((a, i) => [a[0], a[1], i]).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const t = i / cr;
      while (j < q.length - 1 && q[j + 1][0] <= t) j++;
      if (t <= q[0][0]) {
        out[i] = q[0][1];
        continue;
      }
      if (j >= q.length - 1) {
        out[i] = q[q.length - 1][1];
        continue;
      }
      const t0 = q[j][0], t1 = q[j + 1][0];
      const s = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
      const e = s * s * (3 - 2 * s);
      out[i] = q[j][1] + (q[j + 1][1] - q[j][1]) * e;
    }
    return out;
  }
}

export interface SynthOptions {
  basePitch: number;
  speed: number;
  timbre: number;
  expressiveness: number;
  robotMode: boolean;
  chipmunkMode: boolean;
  oqBase: number;
  breathiness: number;
  nasalBias: number;
}

export interface UtteranceCurves {
  f0: Float32Array;
  f1: Float32Array;
  f2: Float32Array;
  f3: Float32Array;
  f4: Float32Array;
  av: Float32Array;
  ah: Float32Array;
  af: Float32Array;
  nf: Float32Array;
  nq: Float32Array;
  tilt: Float32Array;
  nzF: Float32Array;
  nzG: Float32Array;
}

export interface UtteranceTelemetry {
  oq: Float32Array;
  ta: Float32Array;
  velum: Float32Array;
  trill: Float32Array;
  cIdx: Float32Array;
  areas: Float32Array[];
}

export interface UtterancePlan {
  empty?: boolean;
  lang: 'uk' | 'ru' | 'en';
  segs: Segment[];
  cr: number;
  N: number;
  speechEnd: number;
  total: number;
  gain: number;
  isSong: boolean;
  /** A melody drawn by hand that singing follows instead of the written notes. */
  drawn?: Float32Array;
  isRap?: boolean;
  /** How the line is meant: joy, sadness, a whisper and so on. */
  style?: ContourStyle;
  high: number;
  curves: UtteranceCurves;
  telemetry: UtteranceTelemetry;
}

export function registerInfo(basePitch: number, timbre: number) {
  const score = Math.log2(basePitch / 130) + Math.log2(timbre);
  return {
    bass: Math.max(0, Math.min(1, -score / 0.6)),
    high: Math.max(0, Math.min(1, (score - 0.45) / 0.7))
  };
}

function hashTextSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

function smoothNoise(N: number, cr: number, cutoff: number, sigma: number, seed = 1): Float32Array {
  const out = new Float32Array(N);
  const a = 1 - Math.exp(-2 * Math.PI * cutoff / cr);
  let state = (seed >>> 0) || 1;
  const nextRand = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let y = 0, sum = 0;
  for (let i = 0; i < N; i++) {
    y += ((nextRand() * 2 - 1) - y) * a;
    out[i] = y;
    sum += y;
  }
  const mean = N > 0 ? sum / N : 0;
  let s2 = 0;
  for (let i = 0; i < N; i++) {
    const centered = out[i] - mean;
    out[i] = centered;
    s2 += centered * centered;
  }
  const rms = Math.sqrt(s2 / Math.max(1, N)) || 1;
  for (let i = 0; i < N; i++) out[i] *= sigma / rms;
  return out;
}

function segmentAutoText(rawText: string): { segs: Segment[]; primaryLang: 'uk' | 'ru' | 'en' } {
  const spans: Array<{ text: string; charOffset: number }> = [];
  const boundaryRe = /[.!?…\n]+(?:\s+|$)/g;
  let lastIdx = 0;
  let charOffset = 0;
  let match: RegExpExecArray | null;
  while ((match = boundaryRe.exec(rawText)) !== null) {
    const endIdx = match.index + match[0].length;
    const chunk = rawText.slice(lastIdx, endIdx);
    if (chunk) {
      spans.push({ text: chunk, charOffset });
      charOffset += Array.from(chunk).length;
    }
    lastIdx = endIdx;
  }
  if (lastIdx < rawText.length) {
    const chunk = rawText.slice(lastIdx);
    if (chunk) spans.push({ text: chunk, charOffset });
  }
  if (spans.length <= 1) {
    const lang = detectTextLanguage(rawText);
    const segs = lang === 'en' ? enTextToSegments(rawText) : lang === 'ru' ? ruTextToSegments(rawText) : textToSegments(rawText);
    for (const s of segs) if (s.w && !s.w.lang) s.w.lang = lang;
    return { segs, primaryLang: lang };
  }

  const allSegs: Segment[] = [];
  let primaryLang: 'uk' | 'ru' | 'en' | null = null;
  for (let i = 0; i < spans.length; i++) {
    const { text: chunk, charOffset: offset } = spans[i];
    if (!chunk.trim()) continue;
    const chunkLang = detectTextLanguage(chunk);
    if (!primaryLang) primaryLang = chunkLang;
    const chunkSegs = chunkLang === 'en'
      ? enTextToSegments(chunk)
      : chunkLang === 'ru'
        ? ruTextToSegments(chunk)
        : textToSegments(chunk);
    if (!chunkSegs.length) continue;
    for (const s of chunkSegs) {
      if (s.srcIdx >= 0) s.srcIdx += offset;
      if (s.repeatSrc) s.repeatSrc = s.repeatSrc.map(idx => idx + offset);
      if (s.w && !s.w.lang) s.w.lang = chunkLang;
    }
    allSegs.push(...chunkSegs);
  }
  return { segs: allSegs, primaryLang: primaryLang ?? detectTextLanguage(rawText) };
}

function formantTargets(
  segs: Segment[],
  i: number,
  robotMode: boolean,
  fast: number,
  isRu: boolean,
  isEn: boolean
): [number, number, number, number] {
  const s = segs[i];
  let f1 = s.f1 ?? 500, f2 = s.f2 ?? 1500, f3 = s.f3 ?? 2500, f4 = s.f4 ?? 3500;
  if (s.isVowel) {
    if (!robotMode) {
      if (isEn) {
        if (s.songMidi !== undefined && s.key === 'ax') {
          f1 = 545;
          f2 = 1420;
        }
        const isReduced = s.key === 'ax' || s.key === 'axr';
        if (!isReduced) {
          const keep = (s.key === 'iy' || s.key === 'uw' || s.key === 'er' || s.key === 'ae' || s.key === 'aa') ? 0.72 : 1;
          const r = (s.isStressed ? 0 : (s.w?.isFunc ? 0.16 : 0.06) * (1 + fast)) * keep * (s.songMidi !== undefined ? 0.35 : 1);
          f1 += (500 - f1) * r;
          f2 += (1460 - f2) * r;
          f3 += (2480 - f3) * r;
          if (s.isStressed && s.songMidi === undefined) {
            f1 += (f1 - 500) * 0.06;
            f2 += (f2 - 1460) * 0.06;
          }
        }
      } else if (isRu) {
        // Reduced Russian vowels (ɐ, ə, ɪ, ɛ) already carry their reduction targets
        const isReduced = s.key === 'ɐ' || s.key === 'ə' || s.key === 'ɪ' || s.key === 'ɛ';
        if (!isReduced) {
          const keep = (s.key === 'ы' || s.key === 'и') ? 0.50 : 1;
          const r = (s.isStressed ? 0 : (s.w?.isFunc ? 0.20 : 0.08) * (1 + fast)) * keep * (s.songMidi !== undefined ? 0.35 : 1);
          f1 += (510 - f1) * r;
          f2 += (1450 - f2) * r;
          f3 += (2520 - f3) * r;
          if (s.isStressed && s.songMidi === undefined) {
            f1 += (f1 - 510) * 0.08;
            f2 += (f2 - 1450) * 0.08;
          }
        }
      } else {
        const keep = (s.key === 'и' || s.key === 'і') ? 0.45 : 1;
        const r = (s.isStressed ? 0 : (s.w?.isFunc ? 0.22 : 0.10) * (1 + 1.1 * (fast || 0))) * keep * (s.songMidi !== undefined ? 0.35 : 1);
        f1 += (520 - f1) * r;
        f2 += (1500 - f2) * r;
        f3 += (2550 - f3) * r;
        if (s.isStressed && s.songMidi === undefined) {
          f1 += (f1 - 520) * 0.07;
          f2 += (f2 - 1500) * 0.07;
        }
      }
    }
  } else {
    const nx = segs[i + 1];
    if (isEn) {
      if (s.key === 'hh' && nx?.isVowel) {
        return [nx.f1 ?? f1, nx.f2 ?? f2, nx.f3 ?? f3, f4];
      }
      if (s.key === 'k' || s.key === 'g') {
        const vowel = nx?.isVowel ? nx : segs[i - 1];
        if (vowel?.isVowel) {
          const place = Math.min(2380, 1080 + 0.55 * (vowel.f2 ?? 1350));
          return [f1, place - 120, place + 180, f4];
        }
      }
      if (nx?.isVowel) {
        const blend = (s.key === 'w' || s.key === 'y' || s.key === 'r')
          ? 0.08
          : s.key === 'dl' ? 0.12 : 0.22;
        f2 += ((nx.f2 ?? 1500) - f2) * blend;
        f3 += ((nx.f3 ?? 2500) - f3) * blend * 0.45;
      }
      return [f1, f2, f3, f4];
    }

    if (s.soft && s.key !== 'й') {
      const strength = isRu
        ? (RU_FULL_SOFT.has(s.key || '') ? 0.67 : 0.42)
        : (FULL_SOFT.has(s.key || '') ? 0.59 : 0.34);
      const targetF2 = isRu ? 2380 : 2340;
      const targetF3 = isRu ? 3000 : 2950;
      f2 += (targetF2 - f2) * strength;
      f3 += (targetF3 - f3) * strength * (isRu ? 0.52 : 0.48);
      f1 *= 1 - (isRu ? 0.12 : 0.10) * strength;
    }
    if (s.key === 'к' || (isRu && s.key === 'г')) {
      const vowel = nx?.isVowel ? nx : segs[i - 1];
      if (vowel?.isVowel) {
        const minPalatal = isRu && s.soft ? 2260 : 0;
        const place = Math.max(minPalatal, Math.min(2420, 1120 + 0.57 * (vowel.f2 ?? 1250)));
        return [f1, place - 120, place + 180, f4];
      }
    }
    if (nx?.isVowel) {
      const blend = s.iotGlide
        ? 0.045
        : s.soft
          ? (isRu ? 0.08 : 0.10)
          : isRu && s.key === 'л'
            ? 0.20 // Preserve Russian dark velarized [ɫ]
            : s.c === 'L' ? 0.35 : 0.26;
      f2 += ((nx.f2 ?? 1500) - f2) * blend;
      f3 += ((nx.f3 ?? 2500) - f3) * blend * 0.5;
      if (!isRu && s.key === 'в' && !s.soft && (nx.key === 'о' || nx.key === 'у')) f2 *= 0.90;
    }
  }
  return [f1, f2, f3, f4];
}

function areaTargets(segs: Segment[], i: number, fast: number): number[] {
  const s = segs[i];
  const baseAreas = (s.areas ?? PHONEMES['а'].areas).slice();

  if (s.isVowel) {
    const keep = (s.key === 'и' || s.key === 'і' || s.key === 'ы') ? 0.5 : 1.0;
    const red = (s.isStressed ? 0 : (s.w?.isFunc ? 0.22 : 0.10) * (1 + fast)) * keep * (s.songMidi !== undefined ? 0.35 : 1);
    if (red > 0.001) {
      for (let m = 0; m < 24; m++) baseAreas[m] += (2.5 - baseAreas[m]) * red;
    }
    return baseAreas;
  }

  if (s.soft && s.key !== 'й') {
    const iAreas = PHONEMES['і'].areas;
    const strength = FULL_SOFT.has(s.key || '') ? 0.52 : 0.30;
    for (let m = 3; m < 20; m++) {
      if (s.cIdx !== undefined && Math.abs(m - s.cIdx) <= 1 && (s.c === 'P' || s.c === 'A' || s.c === 'F' || s.c === 'N')) continue;
      baseAreas[m] += (iAreas[m] - baseAreas[m]) * strength;
    }
  }

  const nx = segs[i + 1]?.isVowel ? segs[i + 1] : (segs[i - 1]?.isVowel ? segs[i - 1] : null);
  if (nx && nx.areas) {
    const blend = s.c === 'P' || s.c === 'A' ? 0.45 : 0.35;
    for (let m = 0; m < 24; m++) {
      if (s.cIdx !== undefined && Math.abs(m - s.cIdx) <= 2) continue;
      baseAreas[m] += (nx.areas[m] - baseAreas[m]) * blend;
    }
  }
  return baseAreas;
}

function songTranspose(song: ParsedSong, basePitch: number): number {
  return song.transpose === 'auto' ? (basePitch < 170 ? -12 : 0) : song.transpose;
}

function songSegments(
  song: ParsedSong,
  basePitch: number,
  delivery: { consonant: number; accents: number[] } | null,
  lang: 'uk' | 'ru' | 'en'
): Segment[] {
  const phones = (
    lang === 'en'
      ? enTextToSegments(song.text, { isSong: true })
      : lang === 'ru'
        ? ruTextToSegments(song.text, { isSong: true })
        : textToSegments(song.text, { isSong: true })
  ).filter(s => s.type === 'ph');
  const minDurTable = lang === 'en' ? EN_MIN_DURATION : lang === 'ru' ? RU_MIN_DURATION : MIN_DURATION;
  const octave = songTranspose(song, basePitch);
  const segments: Segment[] = [];
  let index = 0, noteIndex = 0;

  const pushNote = (note: ParsedSong['notes'][number], sounds: Segment[], checkRepeat: boolean) => {
    // A closed-mouth hum sustains the nasal itself, without inserting a vowel.
    if (song.text.slice(note.from, note.to) === 'ммм' && sounds[0]?.key === 'м') {
      segments.push({ ...sounds[0], songMidi: (note.midi ?? 60) + octave, dur: note.duration });
      noteIndex++;
      return;
    }
    const vowel = sounds.find(s => s.isVowel);
    if (!vowel || (checkRepeat && sounds.some(s => s.repeatSrc?.some(source => source >= (note.to ?? 0))))) {
      throw Error('Перевірте поділ у рядку ' + note.line + '. Тримайте африкати та довгі приголосні в одному складі.');
    }
    const midi = (note.midi ?? 60) + octave;
    if (delivery) vowel.songAccent = note.accent ?? delivery.accents[noteIndex % delivery.accents.length];
    noteIndex++;
    let consonantTime = 0;
    for (const s of sounds) {
      s.songMidi = midi;
      s.songRap = Boolean(note.rap);
      if (s.isVowel) continue;
      const minimum = s.iotGlide ? IOT_GLIDE_MIN : (minDurTable[s.key || 'а'] ?? 0.04);
      s.dur = Math.max(minimum, (s.dur0 ?? 0.07) * (delivery?.consonant ?? 0.78)) * Math.min(1.38, s.durMul);
      consonantTime += s.dur;
    }
    // Leave a singable vowel even in short syllables with consonant clusters.
    const vowelFloor = song.legato ? Math.min(0.20, note.duration * 0.6) : 0;
    const budget = Math.min(note.duration * 0.54, note.duration - vowelFloor);
    const scale = consonantTime ? Math.min(1, budget / consonantTime) : 1;
    for (const s of sounds) if (!s.isVowel) s.dur *= scale;
    vowel.dur = note.duration - consonantTime * scale;
    segments.push(...sounds);
  };

  for (let ni = 0; ni < song.notes.length; ni++) {
    const note = song.notes[ni];
    if (note.midi === undefined) {
      segments.push({ type: 'pause', kind: 'period', dur: note.duration, durMul: 1, char: '—', srcIdx: -1, t0: 0, t1: 0 });
      continue;
    }

    if (lang === 'en') {
      const wordNotes = [note];
      while (
        ni + 1 < song.notes.length
        && song.notes[ni + 1].midi !== undefined
        && song.notes[ni + 1].from === wordNotes[wordNotes.length - 1].to
      ) {
        ni++;
        wordNotes.push(song.notes[ni]);
      }

      if (wordNotes.length > 1) {
        const wordEnd = wordNotes[wordNotes.length - 1].to ?? 0;
        const wordPhones: Segment[] = [];
        while (index < phones.length && phones[index].srcIdx < wordEnd) wordPhones.push(phones[index++]);
        const vowelIdxs: number[] = [];
        wordPhones.forEach((p, idx) => { if (p.isVowel) vowelIdxs.push(idx); });

        if (vowelIdxs.length === wordNotes.length) {
          const splits = new Array<number>(wordNotes.length + 1);
          splits[0] = 0;
          splits[wordNotes.length] = wordPhones.length;
          for (let j = 1; j < wordNotes.length; j++) {
            const gapStart = vowelIdxs[j - 1] + 1;
            const gapEnd = vowelIdxs[j];
            const gapLen = gapEnd - gapStart;
            if (gapLen <= 0) {
              splits[j] = gapEnd;
            } else if (gapLen === 1) {
              // Place single intervocalic consonant in the following syllable's onset
              splits[j] = gapStart;
            } else {
              const boundarySrc = wordNotes[j].from ?? 0;
              let split = gapEnd;
              for (let pIdx = gapStart; pIdx < gapEnd; pIdx++) {
                if (wordPhones[pIdx].srcIdx >= boundarySrc) {
                  split = pIdx;
                  break;
                }
              }
              const nextFirstChar = song.text[boundarySrc] || '';
              if (split === gapEnd && /^[bcdfghjklmnpqrstvwxyz]/i.test(nextFirstChar)) {
                split = gapEnd - 1;
              }
              splits[j] = split;
            }
          }
          for (let j = 0; j < wordNotes.length; j++) {
            pushNote(wordNotes[j], wordPhones.slice(splits[j], splits[j + 1]), false);
          }
          continue;
        }

        // Fallback when vowel count differs from orthographic note count: slice by srcIdx
        let localIdx = 0;
        for (let j = 0; j < wordNotes.length; j++) {
          const wn = wordNotes[j];
          const sounds: Segment[] = [];
          while (localIdx < wordPhones.length && wordPhones[localIdx].srcIdx < (wn.to ?? 0)) {
            sounds.push(wordPhones[localIdx++]);
          }
          pushNote(wn, sounds, false);
        }
        continue;
      }
    }

    const sounds: Segment[] = [];
    while (index < phones.length && phones[index].srcIdx < (note.to ?? 0)) sounds.push(phones[index++]);
    pushNote(note, sounds, true);
  }
  return segments;
}

export function planUtterance(
  text: string,
  opts: SynthOptions,
  { intent = 'auto', song = null, lang = 'auto', intonation = 1, prosody, dialogue }: {
    intent?: IntentKey; song?: ParsedSong | null; lang?: SpeechLanguage; intonation?: number; prosody?: SpeechProsody; dialogue?: DialogueDelivery;
  } = {}
): UtterancePlan {
  // Signs in the line («:)», «я-я-я», «хот—», «~~…~~», «*зітхає*») say how it is spoken. A face overrides the intent.
  if (!song) {
    const mood = readTextMarks(text).mood;
    if (mood) intent = mood;
    if (intent === 'laughing' && !hasLaugh(text)) text = withChuckle(text, lang === 'auto' ? detectTextLanguage(text) : lang);
  }
  const marks = song ? null : readTextMarks(text);
  if (marks) text = marks.text;
  const delivery = Object.hasOwn(INTENTS, intent) ? INTENTS[intent] : INTENTS.auto;
  const cStyle = delivery.contourStyle ?? 'neutral';
  const robot = opts.robotMode;
  const chipmunk = opts.chipmunkMode;
  const ex = robot ? 0 : opts.expressiveness;
  const rate = 1 / (opts.speed * delivery.pace);
  const tm = opts.timbre;
  const cr = 500;
  const reg = registerInfo(opts.basePitch, opts.timbre);
  const fast = Math.max(0, Math.min(1, (opts.speed * delivery.pace - 1.05) / 0.5));
  const songDelivery = song && song.style && Object.hasOwn(SONG_DELIVERY, song.style) ? SONG_DELIVERY[song.style] : null;

  const autoSegs = !song && lang === 'auto' ? segmentAutoText(text) : null;
  const resolvedLang: 'uk' | 'ru' | 'en' = lang === 'en'
    ? 'en'
    : lang === 'ru'
      ? 'ru'
      : lang === 'uk'
        ? 'uk'
        : (autoSegs ? autoSegs.primaryLang : detectTextLanguage(song ? song.text : text));
  const isRu = resolvedLang === 'ru';
  const isEn = resolvedLang === 'en';
  const ukDialogue = dialogue && !song && resolvedLang === 'uk';

  const segs = song
    ? songSegments(song, opts.basePitch, songDelivery, resolvedLang)
    : (autoSegs
        ? autoSegs.segs
        : (isEn ? enTextToSegments(text) : isRu ? ruTextToSegments(text) : textToSegments(text)));
  const N0 = segs.length;
  if (!song && text.includes('~')) {
    const quiet = whisperedLetters(text);
    for (const s of segs) if (s.type === 'ph' && quiet.has(s.srcIdx)) s.whisper = true;
  }
  if (marks) for (const s of segs as (Segment & { cut?: boolean; stutter?: 'part' | 'word'; tremble?: boolean })[]) if (s.type === 'ph') {
    if (marks.cut.has(s.srcIdx)) s.cut = true;
    const stutter = marks.stutter.get(s.srcIdx);
    if (stutter) s.stutter = stutter;
    if (marks.tremble.has(s.srcIdx)) s.tremble = true;
  }

  const emptyCurves: UtteranceCurves = {
    f0: new Float32Array(2), f1: new Float32Array(2), f2: new Float32Array(2),
    f3: new Float32Array(2), f4: new Float32Array(2), av: new Float32Array(2),
    ah: new Float32Array(2), af: new Float32Array(2), nf: new Float32Array(2),
    nq: new Float32Array(2), tilt: new Float32Array(2), nzF: new Float32Array(2),
    nzG: new Float32Array(2)
  };
  const emptyTelemetry: UtteranceTelemetry = {
    oq: new Float32Array(2), ta: new Float32Array(2), velum: new Float32Array(2),
    trill: new Float32Array(2), cIdx: new Float32Array(2),
    areas: Array.from({ length: 24 }, () => new Float32Array(2))
  };

  if (!N0) {
    return {
      segs, lang: resolvedLang, empty: true, cr, N: 2, speechEnd: 0, total: 0.1, gain: 1,
      isSong: false, high: reg.high, curves: emptyCurves, telemetry: emptyTelemetry
    };
  }

  const prosodyByWord = new Map<WordMeta, SpeechProsody[number]>();
  if (dialogue && !song) prosody = dialogue.planWords(segs);
  if (prosody && !song) {
    for (const { w } of segs) {
      if (w && !prosodyByWord.has(w)) prosodyByWord.set(w, prosody[prosodyByWord.size]);
    }
  }

  const pauseOverrides = new Map<Segment, number>();
  if (dialogue && !song) {
    segs.forEach((s, i) => {
      const word = segs[i - 1]?.w;
      if (!word || s.type === 'ph') return;
      const duration = prosodyByWord.get(word)?.pauseAfter;
      if (duration === undefined) return;
      // A short lead-in to the English focus shouldn't reset pitch or start a new phrase.
      if (s.type === 'gap' && word.lang === 'en' && !robot && duration < 0.06) {
        pauseOverrides.set(s, duration * 0.55);
        return;
      }
      if (s.type === 'gap' && !ukDialogue) {
        s.type = 'pause';
        s.kind = 'comma';
      }
      pauseOverrides.set(s, duration);
    });
  }

  // --- 1. Фразова структура: тип завершальної паузи, фінальна голосна, "хвіст" ---
  let kindAhead = 'period', found = false;
  for (let i = N0 - 1; i >= 0; i--) {
    const s = segs[i];
    if (s.type === 'pause') {
      kindAhead = s.kind || 'period';
      found = false;
      continue;
    }
    s.phraseKind = kindAhead;
    if (s.type === 'ph') {
      if (s.w?.reaction && s.wordFinal) {
        const closesPhrase = segs[i + 1]?.type === 'pause';
        s.w.reactionKind = closesPhrase ? kindAhead : 'comma';
      }
      if (!found) {
        if (s.isVowel) { s.isFinalVowel = true; found = true; }
        else s.isTail = true;
      }
    }
  }

  const focused = new Map<Segment, Segment>();
  let focus: Segment | null = null;
  for (const s of segs) {
    if (s.type === 'pause') {
      if (focus) { focus.isFocus = true; focused.set(s, focus); }
      focus = null;
    } else if (s.w && (s.isVowel || s.isReactionCore) &&
      (s.w.focus || prosodyByWord.get(s.w)?.focus) && (!focus || (focus.w === s.w && s.isStressed))) {
      focus = s;
    }
  }

  if (!song && !robot) connectEnglishSpeech(segs);

  // --- 2. Тривалості ---
  const PAUSE: Record<string, number> = {
    comma: 0.15,
    period: 0.34,
    question: 0.36,
    surprised_question: 0.36,
    excl: 0.34,
    excl_strong: 0.35,
    ellipsis: 0.55
  };
  const flexibleRate = rate < 1 ? rate * rate : rate;
  const rhythm = ukDialogue ? ukrainianRhythm(segs) : null;
  segs.forEach((s, i) => {
    if (song) return;
    if (s.type === 'pause') {
      const pMul = s.kind === 'comma' ? delivery.comma : (delivery.pauseMul ?? 1);
      s.dur = (s.implicit ? 0.10 : (PAUSE[s.kind || 'period'] ?? 0.34)) * Math.pow(rate, 0.75) * pMul;
      if (dialogue && i < segs.length - 1) {
        s.dur = Math.min(0.6, (pauseOverrides.get(s) ?? s.dur) * dialogue.pauseScale);
      }
      // The next speaker controls the turn gap. Keep only the voice release here.
      if (dialogue && i === segs.length - 1) s.dur = 0.055;
    } else if (s.type === 'gap') {
      const previousWord = segs[i - 1]?.w;
      const gapScale = previousWord ? prosodyByWord.get(previousWord)?.gapAfter ?? 1 : 1;
      s.dur = pauseOverrides.get(s) ?? (s.func ? 0.009 : chipmunk ? 0.026 : 0.019) * rate * gapScale;
      const left = segs[i - 1], right = segs[i + 1];
      if (!robot && previousWord?.lang === 'en' && right?.w?.lang === 'en' &&
          !previousWord.reaction && !right.w.reaction && !pauseOverrides.has(s) && gapScale <= 1.3) {
        if (right.isVowel && !left.isVowel) s.dur *= 0.35;
        else if (left.c === 'P' && right.c === 'P') s.dur *= 0.25;
        else if (s.func) s.dur *= 0.70;
      }
    } else {
      let d = (s.dur0 ?? 0.08) * s.durMul;
      const segLang = s.w?.lang ?? resolvedLang;
      const segIsRu = segLang === 'ru';
      const segIsEn = segLang === 'en';
      const segMinDurTable = segIsEn ? EN_MIN_DURATION : segIsRu ? RU_MIN_DURATION : MIN_DURATION;
      if (s.w?.reaction) {
        if (s.isReactionCore && (s.w.reactionKind === 'excl' || s.w.reactionKind === 'excl_strong')) d *= 0.98;
        if (s.isReactionCore && s.w.reactionKind === 'ellipsis') d *= 1.18;
        if (s.isReactionCore && s.w.reaction.style === 'surprise' && s.w.reactionKind === 'surprised_question') d *= 1.10;
        if (s.isReactionCore && s.isFocus) d *= chipmunk ? 1.18 : 1.14;
        if (!s.isReactionCore && s.wordFinal && (s.isVowel || s.c === 'L' || s.c === 'N' || s.c === 'F')) {
          d *= s.w.reactionKind === 'ellipsis' ? 1.28 : 1.16;
        }
      } else if (s.isVowel) {
        if (segIsEn) {
          // English stress-timed rhythm: strong stressed syllables vs compressed schwa & weak function words
          if (s.isStressed || s.isFocus) d *= 1.24;
          else if (s.w?.isFunc) d *= 0.64 * (1 - 0.14 * fast);
          else if (s.key === 'ax' || s.key === 'axr') d *= 0.72 * (1 - 0.14 * fast);
          else d *= 0.84 * (1 - 0.14 * fast);
        } else if (segIsRu) {
          // Russian quantitative rhythm: broad stressed vowel vs compressed pretonic & schwa
          if (s.isStressed || s.isFocus) d *= 1.24;
          else if (s.w?.isFunc) d *= 0.68 * (1 - 0.14 * fast);
          else if (s.key === 'ə') d *= 0.74 * (1 - 0.14 * fast);
          else if (s.isPretonic || s.key === 'ɐ' || s.key === 'ɪ' || s.key === 'ɛ') d *= 0.85 * (1 - 0.14 * fast);
          else d *= 0.82 * (1 - 0.14 * fast);
        } else {
          d *= s.isStressed || s.isFocus ? 1.15 : (s.w?.isFunc ? 0.72 : 0.90) * (1 - 0.16 * fast);
        }
        const enDialogue = segIsEn && dialogue && !robot;
        if (s.isFinalVowel && enDialogue) d *= s.isStressed ? 1.13 : 1.07;
        else if (s.isFinalVowel) d *= ukDialogue ? (s.isStressed ? 1.12 : 1.06) : s.phraseKind === 'comma' ? 1.16 : 1.28;
        else if (s.wordFinal && !s.w?.isFunc) d *= 1.05;
        if (chipmunk) d *= 1.06;
        if (s.isFocus) d *= ukDialogue || enDialogue ? 1.09 : chipmunk ? 1.25 : 1.20;
        if (!robot) {
          d *= (s.isStressed || s.isFocus || s.isFinalVowel)
            ? (delivery.vowelDur ?? 1)
            : (delivery.unstressedDur ?? 1);
        }
      } else if (s.isTail) {
        d *= 1.09;
      } else if (segIsEn && !robot && s.w?.isFunc && !s.w.focus && !prosodyByWord.get(s.w)?.focus) {
        d *= 0.84;
      }
      const vowel = s.isVowel && s.w ? prosodyByWord.get(s.w)?.vowels : undefined;
      if (vowel) {
        const ending = s.isFinalVowel ? vowel.phraseFinal : undefined;
        const stress = s.isStressed || s.isFocus ? vowel.stressed : vowel.unstressed;
        d *= ending ?? stress ?? vowel.scale ?? 1;
      }
      if (rhythm) d *= rhythm.get(s) ?? 1;
      if (!robot) d *= 1 + (rnd(i) - 0.5) * 0.10;
      const minimum = (s.iotGlide ? IOT_GLIDE_MIN : (segMinDurTable[s.key || 'а'] ?? 0.04)) * Math.min(1.65, s.durMul);
      s.dur = minimum + Math.max(0, d - minimum) * flexibleRate;
    }
  });

  const LEAD = 0.04;
  let t = LEAD;
  segs.forEach(s => { s.t0 = t; t += s.dur; s.t1 = t; });
  const speechEnd = t, total = t + 0.12;
  const N = Math.ceil(total * cr) + 2;

  // --- 3. Фрази ---
  const phrases: PhraseMeta[] = [];
  let curP: PhraseMeta | null = null;
  segs.forEach(s => {
    if (s.type === 'pause') {
      if (curP) { curP.pause = s; phrases.push(curP); curP = null; }
    } else {
      if (!curP) curP = { segs: [], pause: null, t0: 0, t1: 0, kind: 'period', focus: null, nucleus: undefined, wh: false, wc: 0 };
      curP.segs.push(s);
    }
  });
  if (curP) phrases.push(curP);

  phrases.forEach(ph => {
    const a = ph.segs[0], b = ph.segs[ph.segs.length - 1];
    ph.t0 = a.t0; ph.t1 = b.t1;
    ph.kind = ph.pause ? (ph.pause.kind || 'period') : 'period';
    ph.focus = (ph.pause ? focused.get(ph.pause) : null) || null;
    const findLastSeg = (pred: (s: Segment) => boolean): Segment | undefined => {
      for (let i = ph.segs.length - 1; i >= 0; i--) {
        if (pred(ph.segs[i])) return ph.segs[i];
      }
      return undefined;
    };
    const first = ph.segs.find(s => s.type === 'ph');
    const phLang = first?.w?.lang ?? resolvedLang;
    ph.lang = phLang;
    let nuc = ph.focus || findLastSeg(s => Boolean(s.isStressed && !s.w?.isFunc)) || findLastSeg(s => Boolean(s.isVowel));
    if (!ph.focus && phLang === 'en' && nuc?.w && (nuc.w.text === 'there' || nuc.w.text === 'here')) {
      const earlier = findLastSeg(s => Boolean(s.isStressed && !s.w?.isFunc && s.w !== nuc!.w));
      if (earlier) {
        nuc.isStressed = false;
        nuc = earlier;
      }
    }
    ph.nucleus = nuc;
    const phWhDict = phLang === 'en' ? EN_WH_WORDS : phLang === 'ru' ? RU_WH_WORDS : WH_WORDS;
    ph.wh = !!(first?.w && phWhDict.has(first.w.text));
    if (dialogue && first?.w && /^(а|і|ну|и|но|в|во|на|о|об|с|к|у|от|до|из|за|по|для|and|but|so|at|in|on|for|with|to|from|about)$/.test(first.w.text)) {
      const next = ph.segs.find(s => s.w && s.w !== first.w);
      if (next?.w && phWhDict.has(next.w.text)) ph.wh = true;
    }
    if (ukDialogue && phLang === 'uk') {
      ph.wh = Boolean(ukrainianQuestionWord([...new Set(ph.segs.flatMap(s => s.w ? [s.w] : []))]));
    }
    const settles = ph.wh || phLang !== 'uk' && /^(or|или)$/.test(first?.w?.text ?? '');
    const span = Math.max(0.05, ph.t1 - ph.t0);
    ph.wc = new Set(ph.segs.filter(s => s.type === 'ph' && s.w).map(s => s.w)).size;
    ph.segs.forEach(s => { s.phrase = ph; if (settles) s.settles = true; s.p = Math.min(1, Math.max(0, ((s.t0 + s.t1) / 2 - ph.t0) / span)); });
  });

  phrases.forEach((ph, i) => {
    const pv = phrases[i - 1], nx = phrases[i + 1];
    if (ph.kind === 'comma' && ph.wc <= 2 && ((pv && pv.kind === 'comma' && pv.wc <= 2) || (nx && nx.wc <= 2))) ph.list = 'mid';
  });
  phrases.forEach((ph, i) => {
    const pv = phrases[i - 1];
    if (!ph.list && ph.wc <= 2 && pv && pv.list === 'mid') ph.list = 'last';
  });

  // --- 4. Рівні гучності сегментів ---
  segs.forEach(s => {
    if (s.type !== 'ph') return;
    const lvl = song
      ? (s.isVowel
          ? (s.isStressed ? 1.0 : (s.w?.isFunc ? 0.93 : 0.96))
          : s.c === 'N'
            ? Math.min(0.22, (s.av || 0.12) * 1.45)
            : s.c === 'L'
              ? Math.min(0.42, (s.av || 0.28) * 1.12)
              : (s.av || 0))
      : (s.isVowel
          ? (s.isFocus ? 1.08 : s.isStressed ? (s.phrase?.focus ? 0.94 : 1.0) : s.w?.isFunc ? 0.72 : (s.key === 'ə' ? 0.78 : 0.84))
          : s.isReactionCore ? (s.isFocus ? 0.80 : 0.68) : (s.av || 0));
    const excitedReaction = s.w?.reactionKind === 'excl' || s.w?.reactionKind === 'excl_strong' || s.w?.reactionKind === 'surprised_question';
    const rStyle = s.w?.reaction?.style;
    const reactionGain = s.w?.reaction
      ? (s.isVowel
          ? (excitedReaction ? 1.07 : s.w.reaction.breath ? 0.78 : 0.92)
          : (rStyle === 'shush' || rStyle === 'scoff' ? 1.06 : 0.85))
      : 1;
    const emotionLvl = !song && !robot
      ? (s.isVowel
          ? ((cStyle === 'angry' || cStyle === 'excited') && (s.isStressed || s.isFocus)
              ? 1.08
              : (cStyle === 'sad' || cStyle === 'quiet') && (s.isStressed || s.isFocus)
                ? 0.94
                : 1)
          : (!s.isReactionCore ? (delivery.burstMul ?? 1) : 1))
      : 1;
    // Words already mentioned in the conversation are spoken a little more quietly.
    const prominence = ukDialogue && s.w && !s.w.isFunc ? prosodyByWord.get(s.w)?.prominence ?? 1 : 1;
    s.level = lvl * emotionLvl * reactionGain * (1 - delivery.decay * (s.p ?? 0) * ex) *
      (0.8 + 0.2 * Math.min(1, prominence));
  });

  // --- 5. Контур F0 (у півтонах відносно базової висоти) ---
  const F0 = new Track(0);
  const directF0 = !song && ex > 0 ? new Float32Array(N) : null;
  const directMask = !song && ex > 0 ? new Uint8Array(N) : null;
  const LIGHT_PRE_PARTICLES = new Set(['ось', 'вже', 'тут', 'там', 'ще', 'вот', 'уже', 'здесь', 'there', 'here']);

  if (!song && ex > 0) {
    for (const ph of phrases) {
      const kind = ph.kind;
      const lp = ph.list;
      const { nucleus } = ph;
      if (!nucleus) continue;
      const phLang = ph.lang ?? resolvedLang;
      const phIsRu = phLang === 'ru';
      const phIsEn = phLang === 'en';
      const yesNo = (kind === 'question' || kind === 'surprised_question') && !ph.wh;
      const range = Math.min(ex * delivery.range, chipmunk ? 1.25 : 1.90);
      const limit = chipmunk ? 4.8 : 11.5;
      const reactionLimit = chipmunk ? 5.6 : 12.0;
      const pitchShift = delivery.pitch * (chipmunk ? 0.55 : 1) * Math.min(1.25, ex);
      const slopeMul = delivery.slopeMul ?? 1;
      const stressLift = delivery.stressLift ?? 1;
      const baseline = (p: number) => pitchShift + (0.9 * (slopeMul <= 0.3 ? 0.55 : 1) - 2.55 * slopeMul * p) * range;

      // Russian IK-3 for yes/no questions vs GenAm low-rise question contour
      const isRuIk3 = phIsRu && yesNo;
      const isEnRise = phIsEn && yesNo;
      const accent = (phIsEn
        ? ({ period: 2.6, question: yesNo ? -0.6 : 3.0, surprised_question: 4.2, excl: 3.3, excl_strong: 3.9, comma: 2.0, ellipsis: 1.4 }[kind] ?? 2.5)
        : phIsRu
          ? ({ period: 2.5, question: yesNo ? 4.3 : 3.3, surprised_question: 5.2, excl: 3.3, excl_strong: 3.9, comma: 2.2, ellipsis: 1.4 }[kind] ?? 2.5)
          : ({ period: 2.6, question: yesNo ? 3.1 : 2.6, surprised_question: 4.6, excl: 3.2, excl_strong: 3.8, comma: 2.1, ellipsis: 1.4 }[kind] ?? 2.5)) * (lp === 'mid' ? 0.90 : lp === 'last' ? 1.08 : 1);

      const isUkNonFinalYesNo = !phIsRu && !phIsEn && yesNo && !nucleus.isFinalVowel;
      const baseEndMap: Record<string, number> = {
        period: (phIsRu || phIsEn) ? -3.0 : -2.7,
        question: isEnRise
          ? 4.0
          : isRuIk3
            ? (nucleus.isFinalVowel ? 3.4 : -1.1)
            : (yesNo ? (isUkNonFinalYesNo ? 1.65 : (ph.focus && !ph.focus.isFinalVowel ? 1.8 : 3.3)) : ((phIsRu || phIsEn) ? -2.3 : -1.9)),
        surprised_question: isRuIk3 && !nucleus.isFinalVowel ? 1.8 : 5.0,
        excl: -0.95,
        excl_strong: -0.65,
        comma: lp === 'mid' ? 1.05 : ((phIsRu || phIsEn) ? 1.40 : 1.20),
        ellipsis: -1.25
      };
      let rawEnd = baseEndMap[kind] ?? -2.0;
      if (kind === 'period' && delivery.periodEndOverride !== undefined) {
        rawEnd = delivery.periodEndOverride;
      } else if (kind === 'comma') {
        if (cStyle === 'confused') rawEnd = 2.4;
        else if (cStyle === 'surprised') rawEnd = 2.2;
        else if (cStyle === 'sad') rawEnd = -0.35;
        else if (cStyle === 'angry') rawEnd = -0.25;
        else if (cStyle === 'bouncy' || cStyle === 'excited') rawEnd += 0.55;
      } else if (kind === 'excl' || kind === 'excl_strong') {
        if (cStyle === 'angry') rawEnd = -2.4;
        else if (cStyle === 'sad') rawEnd = -2.2;
        else if (cStyle === 'surprised') rawEnd = kind === 'excl_strong' ? 2.4 : 2.1;
        else if (cStyle === 'bouncy' || cStyle === 'excited') rawEnd = kind === 'excl_strong' ? -0.35 : -0.55;
      } else if (kind === 'question' && !yesNo) {
        if (cStyle === 'confused') rawEnd = 1.9;
        else if (cStyle === 'surprised') rawEnd = 2.6;
        else if (cStyle === 'angry') rawEnd = -2.6;
      }
      // Keep the question peak on the stressed vowel. Let the following weak syllables settle.
      if (ukDialogue && kind === 'question') rawEnd = yesNo ? (nucleus.isFinalVowel ? 2.1 : -0.45) : -1.65;
      if (phIsEn && kind === 'question') {
        if (yesNo) rawEnd = 2.65;
        else if (dialogue && cStyle === 'confused') rawEnd = -1.4;
      }
      const end = pitchShift + (rawEnd + delivery.end + (lp === 'last' ? -0.7 : 0)) * range;
      const hasReaction = ph.segs.some(s => Boolean(s.w?.reaction));

      if (!hasReaction && directF0 && directMask) {
        const span = Math.max(0.05, ph.t1 - ph.t0);
        const firstPh = ph.segs.find(s => s.type === 'ph');
        const startsUnstressed = Boolean(firstPh && (!firstPh.isStressed || firstPh.w?.isFunc));
        const reset = dialogue ? (ph === phrases[0] ? dialogue.opening : 0.48) : 0;
        const startLift = reset + (startsUnstressed ? 0.16 : 0.72) * (slopeMul <= 0.3 ? 0.55 : 1);
        const pNuc = Math.max(0.18, nucleus.p ?? 0.5);
        const decl = (p: number) => pitchShift + (startLift - 1.55 * slopeMul * Math.min(p, pNuc)) * range;

        const isFallingEnd = end <= decl(pNuc);
        let nucCrest = isRuIk3 && !nucleus.isFinalVowel
          ? 0.56
          : cStyle === 'angry'
            ? delivery.crest
            : cStyle === 'excited'
              ? 0.38
              : cStyle === 'bouncy'
                ? 0.44
                : cStyle === 'surprised'
                  ? 0.32
                  : (cStyle === 'sarcastic' || cStyle === 'confused')
                    ? 0.68
                    : delivery.crest;
        if (nucleus.isFinalVowel && isFallingEnd && !yesNo && cStyle !== 'surprised' && cStyle !== 'confused') {
          nucCrest = Math.min(nucCrest, 0.45);
        }
        // Leave room for the low-to-high glide within the last voiced syllable.
        if (phIsEn && kind === 'question') nucCrest = Math.min(nucCrest, yesNo ? 0.37 : 0.46);
        const tNucPeak = nucleus.t0 + nucCrest * nucleus.dur;
        const declAtPeak = decl((tNucPeak - ph.t0) / span);

        interface AccentGesture {
          tPeak: number;
          riseW: number;
          fallW: number;
          amp: number;
          scoopT?: number;
          scoopAmp?: number;
        }
        const gestures: AccentGesture[] = [];
        let preCount = 0;

        for (let si = 0; si < ph.segs.length; si++) {
          const s = ph.segs[si];
          if (!s.isVowel) continue;
          const primary = s === nucleus;
          if (!primary && !s.isStressed) continue;

          const tPeak = primary ? tNucPeak : (s.t0 + 0.46 * s.dur);
          let amp = 0;
          if (primary) {
            if (isEnRise) amp = -0.85 * range;
            else if (cStyle === 'angry') amp = (accent + 0.85) * range;
            else if (cStyle === 'surprised') amp = accent * 1.18 * range;
            else if (cStyle === 'sarcastic') amp = accent * 1.05 * range;
            else if (cStyle === 'confused') amp = Math.max(accent * 0.82, 2.0) * range;
            else if (cStyle === 'sad') amp = accent * 0.58 * range;
            else amp = accent * range;
            if (phIsEn && dialogue && !yesNo) amp *= kind === 'comma' ? 0.64 : 0.82;
          } else {
            const lightParticle = Boolean(s.w && (s.w.nSyll ?? 0) <= 1 && LIGHT_PRE_PARTICLES.has(s.w.text));
            const downstep = Math.pow(0.84, preCount++);
            let preAmp = (ph.focus ? 0.48 : 0.68) * stressLift * range * downstep * (lightParticle ? 0.60 : 1.0);
            if (cStyle === 'sad') preAmp *= 0.65;
            else if (cStyle === 'angry') preAmp *= 1.15;
            if (dialogue && ph.focus && tPeak > tNucPeak) preAmp *= 0.46;
            amp = Math.min(preAmp, Math.max(0.85, Math.abs(accent) * 0.68 * range));
          }

          let prevPh: Segment | undefined;
          for (let k = si - 1; k >= 0; k--) {
            if (ph.segs[k].type === 'ph') { prevPh = ph.segs[k]; break; }
          }
          const prevVoiced = Boolean(prevPh && prevPh.w === s.w && (prevPh.isVowel || prevPh.c === 'N' || prevPh.c === 'L' || prevPh.c === 'T'));
          const minRise = phIsEn ? (primary ? 0.115 : 0.085) : 0.052;
          const riseW = Math.max(minRise, (tPeak - s.t0) + (prevVoiced ? 0.032 : 0.014));
          const fallW = primary
            ? (isRuIk3 && !s.isFinalVowel
                ? 0.068
                : s.isFinalVowel
                  ? Math.max(0.055, (s.t1 - tPeak) + (isFallingEnd ? 0 : 0.025))
                  : Math.max(0.095, (s.t1 - tPeak) + 0.070))
            : Math.max(0.075, (s.t1 - tPeak) + 0.055);

          const wantsScoop = primary && amp > 1.2 && (
            cStyle === 'bouncy' || cStyle === 'excited' || cStyle === 'sarcastic' || cStyle === 'confused' || (yesNo && !isEnRise)
          );
          const scoopAmp = wantsScoop
            ? ((cStyle === 'sarcastic' || cStyle === 'confused') ? 0.85 * range : 0.45 * range)
            : 0;
          gestures.push({
            tPeak, riseW, fallW, amp,
            scoopT: wantsScoop ? s.t0 - 0.008 : undefined,
            scoopAmp,
          });
        }

        const i0 = Math.max(0, Math.floor(ph.t0 * cr));
        const i1 = Math.min(N - 1, Math.ceil(ph.t1 * cr));
        // Pitch changes over final /s/, /t/, etc. are inaudible.
        let pitchEnd = ph.t1;
        if (phIsEn) {
          for (let j = ph.segs.length - 1; j >= 0; j--) {
            const tail = ph.segs[j];
            if (!tail.isTail || tail.c === 'N' || tail.c === 'L' || tail.av) break;
            pitchEnd = tail.t0;
          }
        }
        const postSpan = Math.max(0.05, pitchEnd - tNucPeak);
        const melody = ukDialogue && !phIsEn
          ? dialogue.melody(phrases, phrases.indexOf(ph), w => prosodyByWord.get(w)?.prominence ?? 1) : null;
        // The previous turn colours only the start of the reply.
        const opening = ph === phrases[0] ? dialogue?.opening ?? 0 : 0;
        for (let idx = i0; idx <= i1; idx++) {
          const t = idx / cr;
          if (melody) {
            directF0[idx] = pitchShift + interpolatePitch(melody, t) + opening * Math.max(0, 1 - (t - ph.t0) / 0.5);
            directMask[idx] = 1;
            continue;
          }
          const p = Math.min(1, Math.max(0, (t - ph.t0) / span));
          let baseVal = decl(p);
          if (t > tNucPeak) {
            const u = Math.min(1, (t - tNucPeak) / postSpan);
            const e = u * u * (3 - 2 * u);
            baseVal = declAtPeak + (end - declAtPeak) * e;
          }
          let bump = 0;
          for (const g of gestures) {
            if (t >= g.tPeak - g.riseW && t <= g.tPeak) {
              const u = (t - (g.tPeak - g.riseW)) / g.riseW;
              bump += g.amp * 0.5 * (1 - Math.cos(Math.PI * u));
            } else if (t > g.tPeak && t <= g.tPeak + g.fallW) {
              const u = (t - g.tPeak) / g.fallW;
              bump += g.amp * 0.5 * (1 + Math.cos(Math.PI * u));
            }
            if (g.scoopT !== undefined && g.scoopAmp) {
              const dt = Math.abs(t - g.scoopT);
              if (dt < 0.045) bump -= g.scoopAmp * 0.5 * (1 + Math.cos(Math.PI * dt / 0.045));
            }
          }
          directF0[idx] = Math.max(-limit, Math.min(limit, baseVal + bump));
          directMask[idx] = 1;
        }
        const phIdx = phrases.indexOf(ph);
        const leadFloor = phIdx === 0 ? 0 : Math.max(0, i0 - Math.ceil(0.05 * cr));
        for (let idx = i0 - 1; idx >= leadFloor && !directMask[idx]; idx--) {
          directF0[idx] = directF0[i0];
          directMask[idx] = 1;
        }
        const nextPh = phrases[phIdx + 1];
        const tailCeil = !nextPh
          ? N - 1
          : Math.min(N - 1, Math.floor((nextPh.t0 - 0.02) * cr), Math.ceil((ph.t1 + 0.08) * cr));
        for (let idx = i1 + 1; idx <= tailCeil && !directMask[idx]; idx++) {
          directF0[idx] = directF0[i1];
          directMask[idx] = 1;
        }
        continue;
      }

      const add = (time: number, value: number) => F0.add(time, Math.max(-limit, Math.min(limit, value)));
      const addRx = (time: number, value: number) => F0.add(time, Math.max(-reactionLimit, Math.min(reactionLimit, value)));
      add(ph.t0, baseline(0));

      for (const s of ph.segs) {
        const w = s.w;
        if (w?.reaction) {
          if (s.wordInitial && w.reactionCore && w.reactionEnd) {
            const vowel = w.reactionCore;
            const last = w.reactionEnd;
            const rKind = w.reactionKind || 'period';
            const rxStyle = w.reaction.style;
            const mood = delivery.reaction || (
              rKind === 'excl' || rKind === 'excl_strong' || rKind === 'surprised_question'
                ? 'lively'
                : rKind === 'ellipsis' ? 'trailing' : 'soft'
            );
            const [start, peak, finish] = w.reaction[mood];
            const localRange = range * (chipmunk ? 0.74 : 1);
            const base = baseline(vowel.p ?? 0.5);

            if (rxStyle === 'laugh') {
              const laughVowels = ph.segs.filter(seg => seg.w === w && seg.isVowel);
              const lKind = w.laughKind ?? w.reaction.laughKind ?? 'open';
              const nV = Math.max(1, laughVowels.length);
              laughVowels.forEach((lv, k) => {
                const lastV = k === nV - 1;
                let sOff = start;
                let pOff = peak;
                let fOff = finish;
                let crestPos = 0.35;
                if (lKind === 'giggle') {
                  const hop = k % 2 === 0 ? 0.65 : -0.35;
                  const drop = k * 0.42;
                  sOff = start + 2.4 + hop - drop * 0.4;
                  pOff = peak + 3.0 + hop - drop * 0.5;
                  fOff = finish + 1.4 - drop * 0.5;
                  crestPos = 0.40;
                } else if (lKind === 'deep') {
                  const drop = k * 1.45;
                  sOff = start - 2.2 - drop * 0.65;
                  pOff = peak - 1.8 - drop * 0.9;
                  fOff = finish - 2.2 - drop * 0.85;
                  crestPos = 0.30;
                } else if (lKind === 'chuckle') {
                  const drop = k * 0.85;
                  sOff = start * 0.7 - drop * 0.5;
                  pOff = peak * 0.72 - drop * 0.75;
                  fOff = finish * 0.8 - drop * 0.7;
                  crestPos = 0.36;
                } else if (lKind === 'snicker') {
                  const drop = k * 0.9;
                  sOff = start * 0.75 - drop * 0.5;
                  pOff = peak * 0.8 - drop * 0.8;
                  fOff = finish - drop * 0.7;
                  crestPos = 0.42;
                } else if (lKind === 'maniacal') {
                  const progress = nV > 1 ? k / (nV - 1) : 0;
                  const arc = k === 1 ? 1.4 : progress > 0.6 ? -(progress - 0.5) * 6.2 : 0.4;
                  const zig = (k % 2 === 0 ? 0.85 : -0.75);
                  sOff = start + arc + zig * 0.5;
                  pOff = peak + 1.2 + arc + zig;
                  fOff = finish + arc * 0.8 - (lastV ? 1.8 : 0);
                  crestPos = 0.32;
                } else {
                  const stepDrop = k * 1.1;
                  sOff = start - stepDrop * 0.6;
                  pOff = peak - stepDrop;
                  fOff = finish - stepDrop * 0.75;
                }
                addRx(lv.t0, base + sOff * localRange);
                addRx(lv.t0 + lv.dur * crestPos, base + pOff * localRange);
                addRx(lv.t1, base + fOff * localRange);
              });
              continue;
            }

            if (rxStyle === 'shush' || rxStyle === 'scoff') {
              continue;
            }

            const kindBoost = rKind === 'surprised_question' ? 0.85 : rKind === 'excl_strong' ? 0.65 : 0;
            const crest = peak + kindBoost + (vowel.isFocus ? 0.45 : 0);
            const final = (
              rKind === 'surprised_question' && !w.reaction.breath
                ? Math.max(finish, 4.7)
                : rKind === 'question' && !w.reaction.breath
                  ? Math.max(finish, 2.8)
                  : finish
            ) + delivery.end * 0.45;

            addRx(s.t0, base + start * localRange);
            if ((rxStyle === 'surprise' || rxStyle === 'joy') && vowel.dur > 0.11) {
              addRx(vowel.t0 + vowel.dur * 0.09, base + (start - 0.35) * localRange);
            } else {
              addRx(vowel.t0 + vowel.dur * 0.12, base + start * localRange);
            }
            const crestRatio = rxStyle === 'surprise' || rxStyle === 'pain'
              ? 0.36 + (delivery.crest - 0.58) * 0.55
              : 0.42 + (delivery.crest - 0.58) * 0.65;
            addRx(vowel.t0 + vowel.dur * crestRatio, base + crest * localRange);
            addRx(vowel.t0 + vowel.dur * 0.86, base + (0.24 * crest + 0.76 * final) * localRange);
            addRx(last.t1, base + final * localRange);
          }
          continue;
        }
        if (!s.isVowel) continue;
        const base = baseline(s.p ?? 0.5);
        const primary = s === nucleus;
        let val = base;
        if (primary) val += accent * range;
        else if (s.isStressed) val += (ph.focus ? 0.52 : 0.92) * stressLift * range;
        if (chipmunk && (s.key === 'і' || s.key === 'у' || s.key === 'и')) val += 0.23 * range;

        if (isRuIk3 && primary && !s.isFinalVowel && cStyle !== 'angry' && cStyle !== 'sad' && cStyle !== 'sarcastic') {
          // Sharp IK-3 rise + immediate post-nuclear fall
          add(s.t0 + 0.08 * s.dur, base);
          add(s.t0 + 0.56 * s.dur, val);
          add(s.t1 + 0.02, base - 0.6 * range);
        } else if (cStyle === 'angry' && (primary || s.isStressed)) {
          const peakBoost = primary ? 1.15 : 0.75;
          add(s.t0 + 0.05 * s.dur, base + 0.45 * range);
          add(s.t0 + delivery.crest * s.dur, val + peakBoost * range);
          add(s.t1, primary && s.isFinalVowel ? end : base - 1.05 * range);
        } else if (cStyle === 'sarcastic' && primary) {
          add(s.t0 + 0.14 * s.dur, base - 1.15 * range);
          add(s.t0 + delivery.crest * s.dur, base + accent * 1.15 * range);
          add(s.t1, s.isFinalVowel ? end : base - 0.55 * range);
        } else if (cStyle === 'confused' && primary) {
          add(s.t0 + 0.14 * s.dur, base - 0.85 * range);
          add(s.t0 + delivery.crest * s.dur, base + Math.max(accent * 0.85, 2.2) * range);
          if (s.isFinalVowel) add(s.t1, end);
        } else if (cStyle === 'surprised' && primary) {
          add(s.t0 + 0.06 * s.dur, base + 0.4 * range);
          add(s.t0 + delivery.crest * s.dur, base + accent * 1.25 * range);
          add(s.t1, s.isFinalVowel ? end : base + accent * 0.70 * range);
        } else if ((cStyle === 'bouncy' || cStyle === 'excited') && (primary || s.isStressed)) {
          add(s.t0 + 0.10 * s.dur, base - 0.25 * range);
          add(s.t0 + delivery.crest * s.dur, val);
          add(s.t1, s.isFinalVowel ? end : (0.62 * val + 0.38 * base));
        } else if (cStyle === 'sad' && (primary || s.isStressed)) {
          add(s.t0 + 0.18 * s.dur, base + (primary ? accent * 0.58 : 0.55 * stressLift) * range);
          add(s.t1, s.isFinalVowel ? end : base - 0.70 * range);
        } else if (cStyle === 'tender' && (primary || s.isStressed)) {
          add(s.t0 + 0.10 * s.dur, base - 0.20 * range);
          add(s.t0 + delivery.crest * s.dur, val);
          if (s.isFinalVowel) add(s.t1, end);
        } else {
          if (primary) add(s.t0 + 0.10 * s.dur, base);
          add(s.t0 + (primary ? delivery.crest : 0.45) * s.dur, val);
          if (s.isFinalVowel) add(s.t1, end);
        }
      }
      if (!ph.segs[ph.segs.length - 1]?.w?.reaction) add(ph.t1, end);
    }
  }

  // --- 6. Асиметричні переходи формант і незалежні переходи гучності ---
  const before = new Float32Array(N0 + 1);
  const after = new Float32Array(N0 + 1);
  const amplitude = new Float32Array(N0 + 1);
  for (let i = 1; i < N0; i++) {
    const a = segs[i - 1], b = segs[i];
    let lead = 0.018, trail = 0.016, fade = 0.010;
    let fadeSpan = Math.min(a.dur, b.dur);
    if (a.type === 'pause' || b.type === 'pause') {
      lead = trail = 0.013; fade = 0.011;
    } else if (a.type === 'gap' || b.type === 'gap') {
      const linked = !song && !robot && (a.type === 'gap' ? a : b).dur < 0.012 &&
        (a.type === 'gap' ? b : a).w?.lang === 'en';
      lead = trail = linked ? 0.017 : 0.009;
      fade = linked ? 0.012 : 0.006;
      // A tiny word gap shouldn't force an almost instantaneous gain change.
      if (linked) fadeSpan = (a.type === 'gap' ? b : a).dur;
    } else if (a.isVowel && b.isVowel) {
      lead = 0.023; trail = 0.026; fade = 0.016;
    } else if (b.isVowel) {
      lead = a.soft || a.key === 'й' ? 0.028 : (a.c === 'P' || a.c === 'A' ? 0.008 : 0.018);
      trail = a.soft ? 0.024 : 0.015;
    } else if (a.isVowel) {
      lead = b.c === 'P' || b.c === 'A' ? 0.018 : 0.024;
      trail = b.soft ? 0.018 : 0.010;
    }
    if (a.type === 'ph' && b.type === 'ph' && !(a.isVowel && b.isVowel)
      && (['N', 'L', 'T'].includes(a.c || '') || ['N', 'L', 'T'].includes(b.c || ''))) {
      lead *= 1.38; trail *= 1.32;
    }
    if (isEn && (a.key === 'r' || b.key === 'r')) {
      lead *= 0.78;
      trail *= 0.78;
    }
    lead *= 1 + 0.22 * reg.bass; trail *= 1 + 0.22 * reg.bass;
    before[i] = Math.min(lead * Math.sqrt(rate), 0.43 * a.dur);
    after[i] = Math.min(trail * Math.sqrt(rate), 0.43 * b.dur);
    amplitude[i] = Math.min(fade, 0.32 * fadeSpan);
  }

  // --- 7. Доріжки параметрів ---
  const T = {
    f1: new Track(500), f2: new Track(1500), f3: new Track(2500), f4: new Track(3500),
    av: new Track(0), ah: new Track(0), af: new Track(0), nf: new Track(3000), nq: new Track(1),
    tilt: new Track(3500), nzF: new Track(1200), nzG: new Track(0),
    oq: new Track(opts.oqBase), ta: new Track(0.014), velum: new Track(0),
    trill: new Track(0), cIdx: new Track(16),
    areas: Array.from({ length: 24 }, () => new Track(2.5))
  };
  (['av', 'ah', 'af', 'nzG', 'velum', 'trill'] as const).forEach(k => T[k].add(0, 0));
  if (LEAD > 0.014) {
    (['av', 'ah', 'af'] as const).forEach(k => T[k].add(LEAD - 0.012, 0));
  }

  for (let i = 0; i < N0; i++) {
    const s = segs[i];
    const aA = s.t0 + amplitude[i], bA = s.t1 - amplitude[i + 1];
    const aF = s.t0 + after[i], bF = s.t1 - before[i + 1];
    const both = (tr: Track, a: number, b: number, v: number) => { tr.add(a, v); tr.add(b, v); };

    if (s.type === 'pause') {
      both(T.av, aA, bA, 0); both(T.af, aA, bA, 0); both(T.ah, aA, bA, 0);
      both(T.velum, aA, bA, 0); both(T.trill, aA, bA, 0);
      continue;
    }
    if (s.type === 'gap') {
      const p = segs[i - 1], n = segs[i + 1];
      const mid = (s.t0 + s.t1) / 2;
      T.av.add(mid, Math.min(p?.level || 0, n?.level || 0) * (s.func ? 0.88 : 0.70));
      T.af.add(mid, 0);
      T.ah.add(mid, 0);
      T.trill.add(mid, 0);
      continue;
    }

    const segLang = s.w?.lang ?? resolvedLang;
    const sIsRu = segLang === 'ru';
    const sIsEn = segLang === 'en';
    const f = formantTargets(segs, i, robot, fast, sIsRu, sIsEn);
    if (!song && !robot && s.isVowel) {
      if (cStyle === 'bouncy' || cStyle === 'excited') {
        const rounded = s.key === 'у' || s.key === 'о' || s.key === 'uw' || s.key === 'ow';
        f[1] *= rounded ? 1.012 : 1.028;
        f[2] *= 1.020;
      } else if (cStyle === 'sad') {
        f[0] *= 0.97;
        f[1] *= 0.975;
      } else if (cStyle === 'surprised' && (s.isStressed || s.isFocus)) {
        f[0] *= 1.055;
      } else if (cStyle === 'angry' && (s.isStressed || s.isFocus)) {
        f[0] *= 1.035;
      }
    }
    const aVec = areaTargets(segs, i, fast);
    const previous = segs[i - 1];
    const nextSegForFormants = segs[i + 1];

    // Dynamic American English diphthongs, rhotic F3 sweeps & nasal /æ/ tensing
    const enDiphthongs: Record<string, { f1: [number, number]; f2: [number, number]; f3: [number, number] }> = {
      'ey': { f1: [520, 350], f2: [1900, 2230], f3: [2580, 2880] },
      'ay': { f1: [nextSegForFormants && ['p', 't', 'k', 'f', 'th', 's', 'sh', 'ch'].includes(nextSegForFormants.key || '') ? 645 : 735, 410], f2: [1230, 2060], f3: [2500, 2720] },
      'oy': { f1: [530, 370], f2: [880, 2040], f3: [2450, 2700] },
      'aw': { f1: [720, 420], f2: [1320, 860], f3: [2480, 2340] },
      'ow': { f1: [510, 355], f2: [1030, 740], f3: [2420, 2320] }
    };

    if (sIsEn && s.isVowel && s.key && Object.hasOwn(enDiphthongs, s.key)) {
      const dph = enDiphthongs[s.key];
      const nucHold = song ? 0.52 : 0.28;
      const glideEndFrac = song ? 0.90 : 0.84;
      const nucEnd = Math.max(aF, s.t0 + s.dur * nucHold);
      const glideEnd = Math.max(nucEnd, Math.min(bF, s.t0 + s.dur * glideEndFrac));
      T.f1.add(aF, dph.f1[0] * tm); T.f1.add(nucEnd, dph.f1[0] * tm); T.f1.add(glideEnd, dph.f1[1] * tm); T.f1.add(bF, dph.f1[1] * tm);
      T.f2.add(aF, dph.f2[0] * tm); T.f2.add(nucEnd, dph.f2[0] * tm); T.f2.add(glideEnd, dph.f2[1] * tm); T.f2.add(bF, dph.f2[1] * tm);
      T.f3.add(aF, dph.f3[0] * tm); T.f3.add(nucEnd, dph.f3[0] * tm); T.f3.add(glideEnd, dph.f3[1] * tm); T.f3.add(bF, dph.f3[1] * tm);
    } else if (sIsEn && s.isVowel && s.key === 'ae' && nextSegForFormants && ['m', 'n', 'ng'].includes(nextSegForFormants.key || '')) {
      // GenAm nasal /æ/ raising & glide (man, can, hand)
      const mid = Math.max(aF, s.t0 + s.dur * 0.55);
      T.f1.add(aF, 550 * tm); T.f1.add(mid, 675 * tm); T.f1.add(bF, 685 * tm);
      T.f2.add(aF, 1940 * tm); T.f2.add(mid, 1740 * tm); T.f2.add(bF, 1690 * tm);
      both(T.f3, aF, bF, f[2] * tm);
    } else if (sIsEn && s.isVowel && s.key === 'uw') {
      // GenAm slightly fronted -> rounded [ʉu]
      const glide = Math.max(aF, s.t0 + s.dur * 0.65);
      both(T.f1, aF, bF, f[0] * tm);
      T.f2.add(aF, 1120 * tm); T.f2.add(glide, 830 * tm); T.f2.add(bF, 800 * tm);
      both(T.f3, aF, bF, f[2] * tm);
    } else if (sIsEn && s.isVowel && (s.key === 'er' || s.key === 'axr')) {
      // GenAm deep rhotic F3 glide
      const settle = Math.max(aF, s.t0 + s.dur * 0.55);
      both(T.f1, aF, bF, f[0] * tm);
      both(T.f2, aF, bF, f[1] * tm);
      T.f3.add(aF, 1720 * tm); T.f3.add(settle, 1550 * tm); T.f3.add(bF, 1540 * tm);
    } else {
      if (s.isReactionCore && s.w?.reaction && !robot && s.w.reaction.jawOpen) {
        const crestT = Math.max(aF, Math.min(bF, s.t0 + s.dur * 0.36));
        const jawAdd = s.w.reaction.jawOpen * Math.min(1.25, 0.5 + 0.5 * ex);
        T.f1.add(aF, f[0] * tm);
        T.f1.add(crestT, (f[0] + jawAdd) * tm);
        T.f1.add(bF, (f[0] + jawAdd * 0.28) * tm);
      } else {
        both(T.f1, aF, bF, f[0] * tm);
      }

      if (s.isReactionCore && s.w?.reaction && !robot && s.w.reaction.f2Glide) {
        const [f2Start, f2End] = s.w.reaction.f2Glide;
        const holdT = Math.max(aF, s.t0 + s.dur * 0.30);
        const glideT = Math.max(holdT, Math.min(bF, s.t0 + s.dur * 0.85));
        T.f2.add(aF, f2Start * tm);
        T.f2.add(holdT, f2Start * tm);
        T.f2.add(glideT, f2End * tm);
        T.f2.add(bF, f2End * tm);
        both(T.f3, aF, bF, f[2] * tm);
      } else if (s.isVowel && (previous?.key === 'к' || (sIsRu && previous?.key === 'г') || (sIsEn && (previous?.key === 'k' || previous?.key === 'g')))) {
        const releaseFormants = formantTargets(segs, i - 1, robot, fast, sIsRu, sIsEn);
        const settle = s.t0 + Math.min(0.044, s.dur * 0.52);
        T.f2.add(s.t0, (0.72 * releaseFormants[1] + 0.28 * f[1]) * tm);
        T.f3.add(s.t0, (0.72 * releaseFormants[2] + 0.28 * f[2]) * tm);
        T.f2.add(settle, f[1] * tm); T.f2.add(bF, f[1] * tm);
        T.f3.add(settle, (sIsEn && nextSegForFormants?.key === 'r' ? 1620 : f[2]) * tm);
        T.f3.add(bF, (sIsEn && nextSegForFormants?.key === 'r' ? 1600 : f[2]) * tm);
      } else if (sIsRu && s.key === 'ы') {
        // Characteristic Russian 'ы' [ɨ]: starts retracted (~1160 Hz) and glides forward (~1520 Hz)
        const entry = s.t0 + Math.min(0.008, s.dur * 0.12);
        const settle = Math.max(aF, Math.min(bF, s.t0 + s.dur * 0.52));
        T.f2.add(entry, 1150 * tm);
        T.f2.add(settle, 1510 * tm);
        T.f2.add(bF, 1480 * tm);
        both(T.f3, aF, bF, f[2] * tm);
      } else if (s.iotation && s.key !== 'і' && s.key !== 'и') {
        const softSet = sIsRu ? RU_FULL_SOFT : FULL_SOFT;
        const front = s.iotation === 'glide'
          ? (sIsRu ? 0.64 : 0.61)
          : softSet.has(previous?.key || '') ? (sIsRu ? 0.59 : 0.53) : (sIsRu ? 0.42 : 0.36);
        const entry = s.t0 + Math.min(0.010, s.dur * 0.13);
        const settle = Math.max(aF, Math.min(bF, s.t0 + 0.042, s.t0 + s.dur * 0.51));
        const onset = f[1] + (2280 - f[1]) * front;
        T.f2.add(entry, onset * tm);
        T.f2.add(settle, f[1] * tm);
        T.f2.add(bF, f[1] * tm);
        both(T.f3, aF, bF, f[2] * tm);
      } else if (sIsRu && s.isVowel && previous && !previous.isVowel && previous.soft && s.key !== 'и' && s.key !== 'ɪ') {
        // Audible Russian palatal offglide after soft consonant (e.g., мать, дядя, люк, лёгкий)
        const entry = s.t0 + Math.min(0.010, s.dur * 0.14);
        const settle = Math.max(aF, Math.min(bF, s.t0 + 0.040, s.t0 + s.dur * 0.48));
        const onset = f[1] + (2260 - f[1]) * 0.48;
        T.f2.add(entry, onset * tm);
        T.f2.add(settle, f[1] * tm);
        T.f2.add(bF, f[1] * tm);
        both(T.f3, aF, bF, f[2] * tm);
      } else {
        both(T.f2, aF, bF, f[1] * tm);
        if (sIsEn && s.isVowel && nextSegForFormants?.key === 'r') {
          const midR = Math.max(aF, s.t0 + s.dur * 0.45);
          T.f3.add(aF, f[2] * tm);
          T.f3.add(midR, (0.55 * f[2] + 0.45 * 1620) * tm);
          T.f3.add(bF, 1620 * tm);
        } else {
          both(T.f3, aF, bF, f[2] * tm);
        }
      }
    }
    both(T.f4, aF, bF, f[3] * tm);

    const noiseCenter = (s.key === 'к' || (sIsRu && s.key === 'г') || (sIsEn && (s.key === 'k' || s.key === 'g')))
      ? 0.5 * (f[1] + f[2])
      : (s.nf || 2500);
    both(T.nf, aF, bF, noiseCenter * (0.55 + 0.45 * tm));
    both(T.nq, aF, bF, s.nq || 1);

    const rx = s.w?.reaction;
    const prevSeg = segs[i - 1], nextSeg = segs[i + 1];
    const beforePause = !nextSeg || nextSeg.type === 'pause';
    const dur = s.dur;
    const isRxFinalTail = Boolean(rx && !robot && (s.wordFinal || (s.isReactionCore && !nextSeg?.isVowel && nextSeg?.c !== 'L' && nextSeg?.c !== 'N')));

    if (rx?.tiltRange && !robot) {
      const brightScale = 0.7 + 0.3 * tm;
      T.tilt.add(aA, rx.tiltRange[0] * brightScale);
      if (isRxFinalTail && beforePause) {
        T.tilt.add(s.t0 + dur * 0.62, rx.tiltRange[1] * brightScale);
        T.tilt.add(s.t1, rx.tiltRange[1] * brightScale * 0.78);
      } else {
        T.tilt.add(bA, rx.tiltRange[1] * brightScale);
      }
    } else {
      const emotionTilt = !song && !robot ? (delivery.tiltMul ?? 1) : 1;
      const tl = (song
        ? (s.isVowel ? (s.isStressed ? 4350 : 4150) : 4000)
        : (s.isVowel ? (s.isStressed ? 4300 : 3500) : 3800)
      ) * (robot ? 1.3 : 1) * (0.7 + 0.3 * tm) * emotionTilt;
      if (sIsEn && !song && !robot && s.isVowel && !rx) {
        // The vowel brightens into stress, then relaxes towards its release.
        const strong = s.isStressed || s.isFocus;
        T.tilt.add(aA, tl * 0.91);
        T.tilt.add(aA + (bA - aA) * 0.38, tl * (strong ? 1.02 : 0.95));
        T.tilt.add(bA, tl * (s.isFinalVowel ? 0.78 : 0.89));
      } else if (song && !robot && s.isVowel && beforePause && !s.songRap && dur > 0.18) {
        T.tilt.add(aA, tl);
        T.tilt.add(Math.max(aA, bA - Math.min(0.12, dur * 0.32)), tl);
        T.tilt.add(bA, tl * 0.84);
      } else {
        both(T.tilt, aA, bA, tl);
      }
    }
    both(T.nzF, aF, bF, (s.nz || 1200) * tm);
    both(T.nzG, aA, bA, s.nz ? -16 : 0);

    for (let m = 0; m < 24; m++) both(T.areas[m], aF, bF, aVec[m]);
    both(T.cIdx, aF, bF, s.cIdx ?? 16);
    both(T.trill, aA, bA, rx?.style === 'shiver' && s.isReactionCore ? 1.0 : (s.trill || 0));
    both(T.velum, aA, bA, s.velum || 0);
    if (rx?.oqRange && !robot) {
      const oqShift = opts.oqBase - 0.58 + delivery.oqShift * 0.5;
      const oqStart = Math.max(0.42, Math.min(0.82, rx.oqRange[0] + oqShift));
      const oqEnd = Math.max(0.42, Math.min(0.82, rx.oqRange[1] + oqShift));
      T.oq.add(aA, oqStart);
      if (isRxFinalTail && beforePause) {
        T.oq.add(s.t0 + dur * 0.60, oqEnd);
        T.oq.add(s.t1, Math.min(0.84, oqEnd + 0.11));
      } else {
        T.oq.add(bA, oqEnd);
      }
    } else {
      const segOq = robot ? 0.52 : (opts.oqBase + delivery.oqShift + (s.isVowel ? (s.isStressed ? -0.04 : 0.02) : 0.03));
      const clampedOq = Math.max(0.42, Math.min(0.82, segOq));
      if (song && !robot && s.isVowel && beforePause && !s.songRap && dur > 0.18) {
        T.oq.add(aA, clampedOq);
        T.oq.add(Math.max(aA, bA - Math.min(0.12, dur * 0.32)), clampedOq);
        T.oq.add(bA, Math.min(0.82, clampedOq + 0.08));
      } else {
        both(T.oq, aA, bA, clampedOq);
      }
    }
    const segTa = robot ? 0.009 : Math.max(0.007, 0.014 + delivery.taShift * 0.7 + (s.isFinalVowel ? 0.006 : 0));
    both(T.ta, aA, bA, Math.max(0.007, Math.min(0.068, segTa)));

    const lvl = s.level ?? 0.8;
    const noiseLevel = (s.af || 0) * (song && !rx ? 1.15 : (!song && !robot ? (delivery.burstMul ?? 1) : 1));

    // Special expressive reaction styles (shush, scoff, shiver, laugh)
    if (rx && !robot) {
      if (rx.style === 'shush' && !s.isVowel) {
        T.av.add(aA, 0); T.av.add(bA, 0);
        if (s.key === 'т' || s.key === 'п' || s.key === 'ц') {
          T.af.add(s.t0, 0); T.af.add(s.t0 + dur * 0.45, 0); T.af.add(s.t0 + dur * 0.72, noiseLevel * 0.7); T.af.add(s.t1, 0);
          both(T.ah, aA, bA, 0);
        } else {
          T.af.add(s.t0, 0);
          T.af.add(s.t0 + dur * 0.14, noiseLevel * 1.15);
          T.af.add(s.t0 + dur * 0.62, noiseLevel * 0.92);
          T.af.add(s.t0 + dur * 0.86, noiseLevel * 0.36);
          T.af.add(s.t1, 0);
          T.ah.add(s.t0, 0.03);
          T.ah.add(s.t0 + dur * 0.45, 0.09);
          T.ah.add(s.t1, 0);
        }
        continue;
      }
      if (rx.style === 'scoff' && (s.key === 'ф' || s.key === 'f' || s.key === 'х' || s.key === 'hh')) {
        both(T.av, aA, bA, 0);
        T.af.add(s.t0, 0);
        T.af.add(s.t0 + dur * 0.10, noiseLevel * 1.32);
        T.af.add(s.t0 + dur * 0.48, noiseLevel * 0.82);
        T.af.add(s.t0 + dur * 0.80, noiseLevel * 0.28);
        T.af.add(s.t1, 0);
        T.ah.add(s.t0, 0.05);
        T.ah.add(s.t0 + dur * 0.24, 0.19);
        T.ah.add(s.t0 + dur * 0.72, 0.08);
        T.ah.add(s.t1, 0);
        continue;
      }
      if (rx.style === 'shiver' && s.isReactionCore) {
        const pulses = Math.max(4, Math.round(dur * 24));
        T.av.add(s.t0, lvl * 0.35);
        for (let p = 0; p < pulses; p++) {
          const pt = s.t0 + (p + 0.5) * (dur / pulses);
          const fadeEnv = p >= pulses - 2 ? 0.65 : 1;
          T.av.add(pt - (dur / pulses) * 0.25, lvl * 1.05 * fadeEnv);
          T.av.add(pt, lvl * 0.38 * fadeEnv);
        }
        T.av.add(s.t1, lvl * 0.02);
        T.af.add(s.t0, 0.02); T.af.add(s.t0 + dur * 0.72, 0.06); T.af.add(s.t1, 0);
        T.ah.add(s.t0, 0.04); T.ah.add(s.t0 + dur * 0.5, 0.09); T.ah.add(s.t1, 0);
        continue;
      }
      if (rx.style === 'laugh') {
        const lKind = s.w?.laughKind ?? rx.laughKind ?? 'open';
        const isSnicker = lKind === 'snicker';
        const isChuckle = lKind === 'chuckle';
        const isGiggle = lKind === 'giggle';
        const isDeep = lKind === 'deep';
        const isManiacal = lKind === 'maniacal';
        if (s.isVowel) {
          const peakMul = isSnicker ? 0.76 : isChuckle ? 0.84 : isGiggle ? 0.96 : isManiacal ? 1.18 : isDeep ? 1.14 : 1.12;
          const peakAt = isSnicker ? 0.38 : isGiggle ? 0.18 : 0.22;
          const midHold = s.wordFinal ? (isDeep ? 0.68 : 0.60) : (isGiggle ? 0.56 : 0.68);
          const midMul = s.wordFinal ? 0.58 : (isGiggle ? 0.68 : 0.84);
          const endMul = s.wordFinal ? 0.02 : (isGiggle || isManiacal ? 0.06 : 0.14);
          const breathBase = isSnicker ? 0.15 : isChuckle ? 0.11 : isGiggle ? 0.07 : 0.04;
          const breathFinal = isSnicker ? 0.16 : isChuckle ? 0.13 : isManiacal ? 0.14 : 0.09;

          T.av.add(s.t0, lvl * (isSnicker ? 0.08 : 0.22));
          T.av.add(s.t0 + dur * peakAt, lvl * peakMul);
          T.av.add(s.t0 + dur * midHold, lvl * midMul);
          T.av.add(s.t1, lvl * endMul);
          both(T.af, aA, bA, 0);
          T.ah.add(s.t0, breathBase);
          T.ah.add(s.t0 + dur * 0.58, s.wordFinal ? breathFinal : breathBase * 0.75);
          T.ah.add(s.t1, s.wordFinal ? 0 : breathBase * 0.5);
        } else if (s.c === 'N' || s.c === 'L') {
          T.av.add(s.t0, lvl * 0.75);
          T.av.add(s.t0 + dur * 0.5, lvl * 0.95);
          T.av.add(s.t1, lvl * 0.65);
          both(T.af, aA, bA, 0);
          both(T.ah, aA, bA, 0.02);
        } else if (s.c === 'P') {
          const vb = s.vb || 0;
          const rel = s.t0 + dur * 0.50;
          T.av.add(aA, vb); T.av.add(rel, vb); T.av.add(bA, 0);
          T.af.add(aA, 0); T.af.add(rel, 0); T.af.add(rel + (s.t1 - rel) * 0.35, noiseLevel * 0.95); T.af.add(s.t1, 0);
          T.ah.add(aA, 0); T.ah.add(rel, 0); T.ah.add(rel + (s.t1 - rel) * 0.5, isSnicker ? 0.22 : 0.14); T.ah.add(s.t1, 0);
        } else {
          const fricMul = isSnicker ? 1.15 : isChuckle ? 0.85 : isDeep ? 0.55 : 0.72;
          const aspPeak = isSnicker ? 0.30 : isChuckle ? 0.28 : isGiggle ? 0.20 : 0.25;
          both(T.av, aA, bA, 0);
          T.af.add(s.t0, 0); T.af.add(s.t0 + dur * 0.42, noiseLevel * fricMul); T.af.add(s.t1, 0);
          T.ah.add(s.t0, 0.06); T.ah.add(s.t0 + dur * 0.45, aspPeak); T.ah.add(s.t1, 0.06);
        }
        continue;
      }
    }

    if (s.isReactionCore && rx) {
      const breath = rx.breath;
      const nextVoiced = Boolean(nextSeg && nextSeg.w === s.w && (nextSeg.isVowel || nextSeg.c === 'L' || nextSeg.c === 'N' || nextSeg.c === 'T'));
      const carriesVoice = !s.wordFinal && nextVoiced && !breath;
      const isSharp = rx.style === 'surprise' || rx.style === 'pain' || rx.style === 'joy';
      const isTrailing = s.w?.reactionKind === 'ellipsis' || rx.style === 'sigh' || rx.style === 'hum';
      const attackFrac = isSharp ? 0.13 : 0.22;
      const bc = rx.breathCurve || (breath ? [0.02, 0.05, 0.11] : [0, 0, 0]);
      const breathScale = Math.min(1.4, 0.6 + 0.4 * ex);

      T.av.add(s.t0, lvl * (s.wordInitial ? (isSharp ? 0.24 : 0.14) : 0.42));
      T.av.add(s.t0 + dur * attackFrac, lvl * (isSharp ? 1.06 : 1.0));
      if (carriesVoice) {
        const handoff = nextSeg?.isVowel ? 0.72 : 0.48;
        T.av.add(s.t0 + dur * 0.72, lvl * 0.90);
        T.av.add(s.t1, lvl * handoff);
      } else if (isTrailing) {
        T.av.add(s.t0 + dur * 0.46, lvl * (breath ? 0.80 : 0.92));
        T.av.add(s.t0 + dur * 0.76, lvl * 0.36);
        T.av.add(s.t1, lvl * 0.015);
      } else {
        const holdFrac = dur > 0.26 ? 0.66 : 0.56;
        T.av.add(s.t0 + dur * holdFrac, lvl * (breath ? 0.78 : 0.94));
        T.av.add(s.t0 + dur * 0.83, lvl * 0.42);
        T.av.add(s.t1, lvl * 0.018);
      }
      both(T.af, aA, bA, 0);
      T.ah.add(s.t0, bc[0] * breathScale);
      T.ah.add(s.t0 + dur * 0.48, bc[1] * breathScale);
      if (s.wordFinal || beforePause) {
        const peakBreath = Math.max(bc[1], bc[2], breath ? 0.08 : 0.03) * breathScale;
        T.ah.add(s.t0 + dur * 0.76, peakBreath);
        T.ah.add(s.t1, 0);
      } else {
        T.ah.add(s.t1, bc[2] * breathScale);
      }
      continue;
    }

    // Smooth continuation & release for trailing segments inside reaction words
    if (rx && !robot && !s.isReactionCore && (s.wordFinal || (prevSeg?.isReactionCore && s.isVowel))) {
      const afterCore = Boolean(prevSeg?.isReactionCore);
      if (s.isVowel) {
        T.av.add(s.t0, lvl * (afterCore ? 0.72 : 0.35));
        T.av.add(s.t0 + dur * 0.30, lvl * (afterCore ? 0.86 : 0.96));
        T.av.add(s.t0 + dur * 0.64, lvl * 0.55);
        T.av.add(s.t1, lvl * 0.02);
        both(T.af, aA, bA, 0);
        T.ah.add(s.t0, 0.01);
        T.ah.add(s.t0 + dur * 0.70, rx.breath ? 0.09 : 0.04);
        T.ah.add(s.t1, 0);
        continue;
      }
      if ((s.c === 'L' || s.c === 'N' || s.c === 'T') && s.wordFinal) {
        T.av.add(s.t0, lvl * (afterCore ? 1.08 : 0.85));
        T.av.add(s.t0 + dur * 0.45, lvl * 0.82);
        T.av.add(s.t1, lvl * 0.02);
        T.af.add(s.t0, noiseLevel * 0.7); T.af.add(s.t0 + dur * 0.6, noiseLevel * 0.4); T.af.add(s.t1, 0);
        T.ah.add(s.t0, s.ah || 0); T.ah.add(s.t0 + dur * 0.6, 0.03); T.ah.add(s.t1, 0);
        continue;
      }
    }

    switch (s.c) {
      case 'V': {
        const endBreath = !song && !robot && s.isFinalVowel && (s.phraseKind === 'period' || s.phraseKind === 'ellipsis');
        if (songDelivery) {
          const attackEnd = Math.min(bA, aA + Math.min(songDelivery.attack, dur * 0.24));
          const release = Math.min(songDelivery.release, dur * 0.23);
          const held = lvl * (s.songAccent ?? 1);
          let endsAtPause = false;
          let k = i + 1;
          while (k < N0 && segs[k].type === 'ph' && !segs[k].isVowel) k++;
          endsAtPause = k >= N0 || segs[k].type === 'pause';

          T.av.add(aA, held * (songDelivery.attack > 0.03 ? 0.55 : s.songRap ? 0.68 : 0.76));
          T.av.add(attackEnd, held);
          if (!s.songRap && dur > 0.28) {
            // Natural vocal bloom on sustained singing vowels
            const bloomT = Math.max(attackEnd, Math.min(bA - release, s.t0 + dur * 0.38));
            T.av.add(bloomT, held * 1.03);
          }
          if (beforePause && !s.songRap) {
            const relDur = Math.min(Math.max(songDelivery.release * 2.4, 0.095), dur * 0.42);
            const relStart = Math.max(attackEnd, bA - relDur);
            T.av.add(relStart, held * songDelivery.sustain);
            T.av.add(relStart + (bA - relStart) * 0.55, held * 0.42);
            T.av.add(bA, held * 0.035);
            both(T.af, aA, bA, 0);
            T.ah.add(aA, 0);
            T.ah.add(relStart, 0.006);
            T.ah.add(relStart + (bA - relStart) * 0.65, 0.034);
            T.ah.add(s.t1, 0);
          } else {
            T.av.add(Math.max(attackEnd, bA - release), held * songDelivery.sustain);
            T.av.add(bA, held * (s.songRap ? (endsAtPause ? 0.14 : 0.42) : endsAtPause ? 0.38 : (songDelivery.release > 0.04 ? 0.42 : 0.78)));
            both(T.af, aA, bA, 0);
            if (s.songRap && endsAtPause && !robot) {
              T.ah.add(aA, 0);
              T.ah.add(Math.max(aA, bA - release), 0.01);
              T.ah.add(bA, 0.045);
              T.ah.add(s.t1, 0);
            } else {
              both(T.ah, aA, bA, 0);
            }
          }
          break;
        }
        const afterPause = !prevSeg || prevSeg.type === 'pause';
        if (!song && !robot && afterPause) {
          if (delivery.softOnset) {
            T.av.add(aA, lvl * 0.08);
            T.av.add(aA + Math.min(0.055, dur * 0.45), lvl);
          } else if (cStyle === 'angry' || cStyle === 'excited') {
            T.av.add(aA, lvl * 0.68);
            T.av.add(aA + Math.min(0.018, dur * 0.22), lvl * 1.15);
            T.av.add(aA + Math.min(0.050, dur * 0.50), lvl);
          } else {
            T.av.add(aA, lvl * 0.22);
            T.av.add(aA + Math.min(0.032, dur * 0.32), lvl);
          }
        } else if (!song && !robot && s.isStressed && !afterPause && dur > 0.07) {
          const boost = (cStyle === 'angry' || cStyle === 'excited') ? 1.18 : delivery.softOnset ? 1.04 : 1.10;
          T.av.add(aA, lvl); T.av.add(aA + 0.018, lvl * boost); T.av.add(aA + 0.055, lvl);
        } else {
          T.av.add(aA, lvl);
        }
        if (song && s.dur > 0.16) {
          T.av.add(s.t0 + 0.40 * s.dur, lvl);
          T.av.add(bA, beforePause ? lvl * 0.04 : lvl * 0.88);
          both(T.af, aA, bA, 0);
          both(T.ah, aA, bA, 0);
          break;
        }
        if (endBreath) T.av.add(s.t0 + 0.55 * dur, lvl);
        if (!song && !robot && beforePause) {
          const relSpan = Math.min(s.durMul >= 1.6 ? 0.14 : 0.085, dur * 0.45);
          T.av.add(Math.max(aA, bA - relSpan), lvl * (endBreath ? 0.78 : 0.88));
          T.av.add(Math.max(aA, bA - relSpan * 0.35), lvl * 0.36);
          T.av.add(bA, lvl * 0.03);
        } else {
          T.av.add(bA, endBreath ? lvl * 0.7 : lvl);
        }
        both(T.af, aA, bA, 0);
        if (endBreath) {
          T.ah.add(aA, 0.02);
          T.ah.add(Math.max(aA, bA - 0.02), 0.10);
          T.ah.add(s.t1, 0);
        } else {
          both(T.ah, aA, bA, 0);
        }
        break;
      }
      case 'N':
      case 'L': {
        if ((song || !robot) && beforePause && dur > 0.035) {
          T.av.add(aA, lvl);
          T.av.add(aA + (bA - aA) * 0.55, lvl * (song ? 0.75 : 0.78));
          T.av.add(bA, lvl * (song ? 0.04 : 0.16));
          T.af.add(aA, noiseLevel); T.af.add(bA, song ? 0 : noiseLevel * 0.3);
          T.ah.add(aA, s.ah || 0); T.ah.add(bA, 0);
        } else {
          both(T.av, aA, bA, lvl);
          both(T.af, aA, bA, noiseLevel);
          both(T.ah, aA, bA, s.ah || 0);
        }
        break;
      }
      case 'T': {
        const taps = dur >= 0.085 ? 2 : 1;
        T.av.add(aA, lvl);
        for (let k = 0; k < taps; k++) {
          const c = s.t0 + dur * (k + 0.5) / taps;
          T.av.add(c - 0.007, lvl); T.av.add(c, lvl * 0.3); T.av.add(c + 0.007, lvl);
          T.f1.add(c - 0.008, f[0] * tm); T.f1.add(c, f[0] * tm * 0.70); T.f1.add(c + 0.008, f[0] * tm);
          T.f2.add(c, f[1] * tm * 1.06);
        }
        T.av.add(bA, beforePause ? lvl * (song ? 0.06 : 0.22) : lvl);
        both(T.af, aA, bA, 0);
        both(T.ah, aA, bA, s.ah || 0);
        break;
      }
      case 'F': {
        if ((song || rx || !robot) && beforePause) {
          T.av.add(aA, lvl); T.av.add(Math.max(aA, bA - dur * 0.35), lvl * 0.65); T.av.add(bA, lvl * (song || rx ? 0.03 : 0.20));
        } else {
          both(T.av, aA, bA, lvl);
        }
        const fade = Math.min(0.014, dur * 0.24);
        if (s.key === 'ж') {
          const attack = Math.min(0.018, dur * 0.22);
          T.af.add(s.t0, 0);
          T.af.add(s.t0 + attack, noiseLevel);
          T.af.add(s.t1 - Math.min(0.011, dur * 0.16), noiseLevel * 0.90);
          T.af.add(s.t1, 0);
          both(T.ah, aA, bA, 0);
        } else if (rx?.breath) {
          T.af.add(s.t0, 0);
          T.af.add(s.t0 + dur * 0.24, noiseLevel * 0.67);
          T.af.add(s.t0 + dur * 0.60, noiseLevel * 0.38);
          T.af.add(s.t1, 0);
          T.ah.add(s.t0, 0.075);
          T.ah.add(s.t0 + dur * 0.28, 0.15);
          T.ah.add(s.t0 + dur * 0.65, 0.075);
          T.ah.add(s.t1, 0);
        } else {
          T.af.add(s.t0, 0); T.af.add(s.t0 + fade, noiseLevel);
          T.af.add(s.t1 - (beforePause ? Math.max(fade, dur * 0.28) : fade), noiseLevel * (beforePause ? 0.65 : 1));
          T.af.add(s.t1, 0);
          both(T.ah, aA, bA, s.ah || 0);
        }
        break;
      }
      case 'P': {
        if (s.key === 'dx') {
          // American alveolar flap [ɾ]: very fast voiced tap with tiny release
          const mid = s.t0 + dur * 0.5;
          T.av.add(aA, lvl * 0.8); T.av.add(mid, lvl * 0.42); T.av.add(bA, lvl * 0.85);
          T.af.add(aA, 0); T.af.add(mid, noiseLevel * 0.6); T.af.add(bA, 0);
          both(T.ah, aA, bA, 0);
          break;
        }
        const velar = s.key === 'к' || (sIsRu && s.key === 'г') || (sIsEn && (s.key === 'k' || s.key === 'g'));
        const release = s.t0 + dur * (velar ? 0.60 : 0.48);
        const burst = s.t1 - release;
        const next = segs[i + 1];
        const clustered = next?.c === 'P' || next?.c === 'A';
        const amplitude = noiseLevel * (clustered ? 0.58 * (1 - 0.3 * fast) : 1);
        const vb = s.vb || 0;
        const aspiration = sIsEn ? (s.ah || 0) : (s.ah || 0) * (s.w?.isLatin ? 0.85 : 0.28);
        T.av.add(aA, vb); T.av.add(release, vb); T.av.add(bA, 0);
        T.af.add(aA, 0); T.af.add(release, 0);
        T.af.add(release + 0.23 * burst, amplitude);
        T.af.add(release + (velar ? 0.66 : 0.53) * burst, amplitude * (velar ? 0.49 : 0.34));
        T.af.add(s.t1, 0);
        T.ah.add(aA, 0); T.ah.add(release, 0);
        T.ah.add(release + 0.45 * burst, aspiration);
        T.ah.add(s.t1, 0);
        break;
      }
      case 'A': {
        const release = s.t0 + dur * 0.39;
        const frication = s.t1 - release;
        T.av.add(aA, s.vb || 0);
        T.av.add(release, s.vb || 0);
        T.av.add(release + 0.24 * frication, lvl);
        T.av.add(bA, lvl * 0.55);
        T.af.add(aA, 0); T.af.add(release, 0);
        T.af.add(release + 0.22 * frication, noiseLevel);
        T.af.add(s.t1 - 0.26 * frication, noiseLevel * 0.80);
        T.af.add(s.t1, 0);
        both(T.ah, aA, bA, 0);
        break;
      }
    }
  }

  // --- 8. Вибірка кривих ---
  const f0st = song ? null : F0.sample(N, cr);
  if (f0st && directF0 && directMask) {
    for (let i = 0; i < N; i++) {
      if (directMask[i]) f0st[i] = directF0[i];
    }
  }
  const z = new Float32Array(N);
  const baseSeed = hashTextSeed(song ? song.text : text);
  const driftScale = !song && !robot ? ((cStyle === 'sad' || cStyle === 'confused') ? 1.25 : cStyle === 'angry' ? 0.85 : 0.9) : 1;
  const drift = song || robot ? z : smoothNoise(N, cr, 2.5, 0.16 * (0.45 + 0.55 * Math.min(ex, 1.5)) * driftScale, baseSeed ^ 0x1357);
  const jitScale = !song && !robot ? (delivery.jitterMul ?? 1) : 1;
  const jit = song || robot ? z : smoothNoise(N, cr, 70, 0.06 * jitScale, baseSeed ^ 0x2468);

  const onset = new Float32Array(N), tailW = new Float32Array(N), longEnd = new Float32Array(N);
  const microF0 = new Float32Array(N);
  const IF0: Record<string, number> = {
    'і': 0.55, 'iy': 0.55, 'у': 0.45, 'uw': 0.45, 'и': 0.30, 'ih': 0.30, 'ы': 0.30, 'ɪ': 0.30,
    'а': -0.25, 'aa': -0.25, 'ae': -0.22, 'ah': -0.18, 'о': -0.05, 'е': 0
  };
  const VOICELESS_SET = new Set(['п', 'т', 'к', 'ф', 'с', 'ш', 'х', 'ц', 'ч', 'p', 't', 'k', 'f', 'th', 's', 'sh', 'ch', 'hh']);
  const VOICED_SET = new Set(['б', 'д', 'ґ', 'з', 'ж', 'дж', 'дз', 'b', 'd', 'g', 'v', 'dh', 'z', 'zh', 'jh']);

  segs.forEach((sg, idx) => {
    if (sg.type !== 'ph') return;
    if (sg.isVowel) {
      const a0 = Math.max(0, Math.floor(sg.t0 * cr)), a1 = Math.min(N - 1, Math.ceil((sg.t0 + 0.035) * cr));
      for (let i = a0; i <= a1; i++) onset[i] = Math.max(onset[i], 1 - (i - a0) / (a1 - a0 + 1));
      const closes = sg.isFinalVowel || segs[idx + 1]?.type === 'pause';
      const b0 = Math.max(0, Math.floor((sg.t1 - Math.min(0.12, sg.dur * 0.6)) * cr)), b1 = Math.min(N - 1, Math.ceil(sg.t1 * cr));
      for (let i = b0; i <= b1; i++) {
        const r = (i - b0) / (b1 - b0 + 1);
        if (closes) { onset[i] = Math.max(onset[i], r); tailW[i] = Math.max(tailW[i], r); }
        if (sg.wordFinal && sg.w && (sg.w.nSyll ?? 0) >= 3) longEnd[i] = Math.max(longEnd[i], r);
      }
      if (!song && !robot && ex > 0) {
        const if0 = (IF0[sg.key || ''] ?? 0) * Math.min(1, ex);
        if (if0 !== 0) {
          const v0 = Math.max(0, Math.floor(sg.t0 * cr)), v1 = Math.min(N - 1, Math.ceil(sg.t1 * cr));
          for (let i = v0; i <= v1; i++) {
            const frac = (i / cr - sg.t0) / Math.max(0.01, sg.dur);
            microF0[i] += if0 * Math.sin(Math.PI * Math.min(1, Math.max(0, frac)));
          }
        }
      }
    }
    if (!song && !robot && ex > 0 && (sg.isVowel || sg.c === 'N' || sg.c === 'L')) {
      const prev = segs[idx - 1];
      if (prev?.type === 'ph' && !prev.isVowel && prev.key) {
        const delta = VOICELESS_SET.has(prev.key) ? 0.90 : VOICED_SET.has(prev.key) ? -0.45 : 0;
        if (delta !== 0) {
          const rampStart = sg.t0 - 0.008;
          const rampSpan = 0.012;
          const m0 = Math.max(0, Math.floor(rampStart * cr));
          const m1 = Math.min(N - 1, Math.ceil((sg.t0 + 0.11) * cr));
          const scale = Math.min(1.1, ex);
          for (let i = m0; i <= m1; i++) {
            const t = i / cr;
            const u = Math.min(1, Math.max(0, (t - rampStart) / rampSpan));
            const rise = 0.5 * (1 - Math.cos(Math.PI * u));
            microF0[i] += delta * scale * rise * Math.exp(-Math.max(0, t - sg.t0) / 0.030);
          }
        }
      }
    }
  });

  const fastJ = song || robot ? z : smoothNoise(N, cr, 130, 1, baseSeed ^ 0x369c);
  const fastS = robot ? z : smoothNoise(N, cr, 130, 1, baseSeed ^ 0x48be);
  const shim = robot ? z : smoothNoise(N, cr, 50, 0.03, baseSeed ^ 0x5adf);
  const clamp = (arr: Float32Array, lo: number, hi: number, def: number) => {
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      arr[i] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;
    }
    return arr;
  };

  const hasRap = Boolean(song && segs.some(s => s.songRap));
  const f0 = new Float32Array(N);
  if (song) {
    let cursor = 0;
    const baseMidi = segs.find(s => s.songMidi !== undefined)?.songMidi ?? 60;
    let midiCurve: Float32Array | null = null;
    let rapDrift: Float32Array | null = null;
    if (hasRap) {
      const SongMidi = new Track(baseMidi);
      for (let idx = 0; idx < N0; idx++) {
        const s = segs[idx];
        if (s.type !== 'ph' || s.songMidi === undefined) continue;
        const m = s.songMidi;
        if (!s.songRap) {
          SongMidi.add(s.t0 + Math.min(0.008, s.dur * 0.2), m);
          SongMidi.add(s.t1 - Math.min(0.008, s.dur * 0.2), m);
          continue;
        }
        if (!s.isVowel) continue;
        const isFunc = isEn && s.w?.text ? EN_FUNC_WORDS.has(s.w.text) : Boolean(s.w?.isFunc);
        let fwd = idx + 1;
        while (fwd < N0 && segs[fwd].type === 'ph' && !segs[fwd].isVowel) fwd++;
        const endsAtPause = fwd >= N0 || segs[fwd].type === 'pause';
        let bwd = idx - 1;
        while (bwd >= 0 && segs[bwd].type === 'ph' && !segs[bwd].isVowel) bwd--;
        const startsAfterPause = bwd < 0 || segs[bwd].type === 'pause';
        const prominent = (Boolean(s.isStressed) && !isFunc) || s.dur >= 0.28;
        if (prominent && endsAtPause) {
          SongMidi.add(s.t0, m + (startsAfterPause ? 1.1 : 0.5));
          SongMidi.add(s.t0 + s.dur * 0.24, m + 1.8);
          SongMidi.add(s.t1, m - 2.6);
        } else if (prominent) {
          SongMidi.add(s.t0, m - 0.4);
          SongMidi.add(s.t0 + s.dur * 0.28, m + 1.2);
          SongMidi.add(s.t1, m - 0.8);
        } else {
          SongMidi.add(s.t0, m - 0.2);
          SongMidi.add(s.t0 + s.dur * 0.45, m + 0.2);
          SongMidi.add(s.t1, m - 0.4);
        }
      }
      midiCurve = SongMidi.sample(N, cr);
      rapDrift = robot ? z : smoothNoise(N, cr, 3.2, 0.16, baseSeed ^ 0x6ce1);
    } else if (song.legato) {
      // Glide at syllable boundaries, keeping the centre of each note in tune.
      const melody = new Track(baseMidi);
      let time = segs[0].t0;
      const transpose = songTranspose(song, opts.basePitch);
      for (const note of song.notes) {
        if (note.midi !== undefined) {
          const glide = Math.min(0.055, note.duration * 0.18);
          melody.add(time + glide, note.midi + transpose);
          melody.add(time + note.duration - glide, note.midi + transpose);
        }
        time += note.duration;
      }
      midiCurve = melody.sample(N, cr);
    }

    let pitch = baseMidi;
    for (let i = 0; i < N; i++) {
      const time = i / cr;
      while (cursor < N0 - 1 && time >= segs[cursor].t1) cursor++;
      const s = segs[cursor];
      pitch = midiCurve ? midiCurve[i] : (s.songMidi ?? pitch);
      const age = time - s.t0;
      const depth = chipmunk ? 0.12 : 0.20;
      const fade = Math.max(0, Math.min(1, (age - 0.18) / 0.13, (s.t1 - time) / 0.05));
      const vibrato = !s.songRap && song.vibrato && !robot && s.isVowel && s.dur > 0.30
        ? Math.sin(2 * Math.PI * 5.2 * age + 1.4 * Math.sin(2 * Math.PI * 0.37 * age)) * depth * fade * (0.7 + 0.3 * Math.min(1, age / 0.6))
        : 0;
      const driftAmt = s.songRap && rapDrift ? rapDrift[i] : 0;
      f0[i] = 440 * Math.pow(2, (pitch - 69 + vibrato + driftAmt) / 12);
    }
  } else {
    let cursor = 0;
    const fastJDepth = chipmunk ? 0.075 : 0.095;
    for (let i = 0; i < N; i++) {
      const time = i / cr;
      while (cursor < N0 - 1 && time >= segs[cursor].t1) cursor++;
      const s = segs[cursor];
      let rxMod = 0;
      if (!robot && s.w?.reaction) {
        const age = time - s.t0;
        if (s.isReactionCore && s.w.reaction.style === 'shiver') {
          const env = Math.min(1, age / 0.03, (s.t1 - time) / 0.04);
          rxMod = Math.sin(2 * Math.PI * 22 * age) * (chipmunk ? 0.65 : 1.1) * Math.max(0, env);
        } else if (s.w.reaction.style === 'laugh' && s.isVowel && s.w.laughKind === 'maniacal' && ex > 0) {
          const env = Math.max(0, Math.min(1, age / 0.025, (s.t1 - time) / 0.03));
          rxMod = Math.sin(2 * Math.PI * 10.5 * age) * (chipmunk ? 0.24 : 0.46) * env * Math.min(1.2, ex);
        } else if (s.w.reaction.vibrato && s.isVowel && (s.isReactionCore || s.wordFinal) && s.dur > 0.16 && ex > 0) {
          const env = Math.max(0, Math.min(1, (age - 0.05) / 0.07, (s.t1 - time) / 0.05));
          rxMod = Math.sin(2 * Math.PI * 5.6 * age) * (chipmunk ? 0.14 : 0.28) * env * Math.min(1.2, ex);
        }
      } else if (!robot && s.isVowel && ((s.durMul >= 1.65 && s.dur > 0.22) || (delivery.tremor && (s.isStressed || s.isFinalVowel) && s.dur > 0.22)) && ex > 0) {
        const age = time - s.t0;
        const env = Math.max(0, Math.min(1, (age - 0.05) / 0.07, (s.t1 - time) / 0.05));
        const depth = s.durMul >= 1.65
          ? (chipmunk ? 0.12 : 0.24)
          : (delivery.tremor ?? 0) * (chipmunk ? 0.55 : 1);
        const rateHz = cStyle === 'sad' ? 6.1 : 5.4;
        rxMod = Math.sin(2 * Math.PI * rateHz * age) * depth * env * Math.min(1.2, ex);
      }
      f0[i] = opts.basePitch * Math.pow(2, (f0st![i] * intonation + microF0[i] + drift[i] + jit[i] + rxMod + fastJ[i] * fastJDepth * (0.12 + onset[i])) / 12);
    }
    clamp(f0, 50, 600, opts.basePitch);
  }

  const f1 = clamp(T.f1.sample(N, cr), 150, 6500, 1000);
  const f2 = clamp(T.f2.sample(N, cr), 150, 6500, 1000);
  const f3 = clamp(T.f3.sample(N, cr), 150, 6500, 1000);
  const f4 = clamp(T.f4.sample(N, cr), 150, 6500, 1000);

  const av = T.av.sample(N, cr);
  for (let i = 0; i < N; i++) av[i] *= 1 + shim[i] + fastS[i] * (song ? 0.02 : 0.045) * (0.12 + onset[i]);
  clamp(av, 0, 1.5, 0);
  if (dialogue && !song) dialogue.shape(phrases, cr, opts.basePitch, f0, av);
  const rawAv = (!song && !robot && (delivery.breathAdd || delivery.voiceScale !== undefined))
    ? av.slice()
    : av;
  if (!song && !robot && delivery.voiceScale !== undefined) {
    for (let i = 0; i < N; i++) av[i] *= delivery.voiceScale;
  }

  const ah = clamp(T.ah.sample(N, cr), 0, 1.5, 0);
  const af = clamp(T.af.sample(N, cr), 0, 2, 0);
  const nf = clamp(T.nf.sample(N, cr), 300, 9000, 3000);
  const nq = clamp(T.nq.sample(N, cr), 0.3, 12, 1);
  const tilt = clamp(T.tilt.sample(N, cr), 1500, 9000, 3500);
  if (!robot) for (let i = 0; i < N; i++) tilt[i] *= 1 - 0.2 * reg.high + 0.08 * reg.bass;

  {
    const t0i = Math.floor(speechEnd * cr), len = Math.max(2, Math.round(0.07 * cr));
    for (let i = 0; i < N; i++) {
      let g = 1;
      if (i >= t0i) { const x = Math.min(1, (i - t0i) / len); g = 1 - x * x * (3 - 2 * x); }
      if (i < 6) g = Math.min(g, i / 6);
      if (g < 1) { av[i] *= g; rawAv[i] *= g; ah[i] *= g; af[i] *= g; }
    }
  }

  if (!robot) {
    const ref = song ? 261.6 : opts.basePitch, k = song ? 0.016 : 0.03;
    for (let i = 0; i < N; i++) {
      const st = 12 * Math.log2(f0[i] / ref);
      tilt[i] *= Math.max(0.70, Math.min(1.04, 1 - k * Math.max(0, st) + 0.01 * Math.max(0, -st)));
    }
  }

  if (!song && !robot) {
    if (delivery.breathAdd) {
      const isWhisper = cStyle === 'whisper';
      const breathAmt = delivery.breathAdd * (isWhisper ? 1 : Math.min(1.25, 0.45 + 0.55 * ex));
      for (let i = 0; i < N; i++) {
        if (rawAv[i] > 0.005) {
          ah[i] = Math.min(1.5, ah[i] + rawAv[i] * breathAmt);
        }
      }
    }
    const quiet = delivery.gain < 0.8 && cStyle !== 'whisper' ? 0.35 : 0;
    for (let i = 0; i < N; i++) {
      const st = 12 * Math.log2(f0[i] / opts.basePitch);
      const low = Math.max(0, Math.min(1, (-st - 1.5) / 4));
      const w = Math.min(1, 0.7 * low + 0.55 * longEnd[i] + 0.35 * tailW[i] + quiet);
      const voiced = Math.min(1, av[i] * 3);
      ah[i] = Math.min(1.5, ah[i] + w * voiced * 0.06);
      tilt[i] *= 1 - 0.16 * w * voiced;
    }
  }

  const nzF = clamp(T.nzF.sample(N, cr), 300, 4000, 1200);
  const nzG = clamp(T.nzG.sample(N, cr), -30, 0, 0);

  const breathDiff = Math.abs(opts.breathiness - 1.0) > 0.001;
  const oqDiff = Math.abs(opts.oqBase - 0.58) > 0.001;
  const extraNasal = (!song && !robot ? (delivery.nasalAdd ?? 0) : 0) + opts.nasalBias;
  const nasalDiff = extraNasal > 0.001;
  if (breathDiff || oqDiff || nasalDiff) {
    const tiltFactor = oqDiff ? Math.max(0.65, Math.min(1.35, 1 - (opts.oqBase - 0.58) * 1.4)) : 1;
    const extraBreath = opts.breathiness > 1.0 ? (opts.breathiness - 1.0) * 0.06 : 0;
    for (let i = 0; i < N; i++) {
      if (breathDiff) {
        const voiced = Math.min(1, av[i] * 3);
        ah[i] = Math.max(0, Math.min(1.5, ah[i] * opts.breathiness + extraBreath * voiced));
      }
      if (oqDiff) tilt[i] = Math.max(1200, Math.min(9000, tilt[i] * tiltFactor));
      if (nasalDiff) nzG[i] = Math.max(-28, nzG[i] - extraNasal * 24);
    }
  }

  const oq = clamp(T.oq.sample(N, cr), 0.40, 0.84, opts.oqBase);
  const ta = clamp(T.ta.sample(N, cr), 0.006, 0.072, 0.014);
  const velum = clamp(T.velum.sample(N, cr), 0, 1, 0);
  if (nasalDiff) {
    for (let i = 0; i < N; i++) velum[i] = Math.min(1, velum[i] + extraNasal * 0.85);
  }
  const trill = clamp(T.trill.sample(N, cr), 0, 1, 0);
  const cIdx = clamp(T.cIdx.sample(N, cr), 1, 23, 16);
  const areas = T.areas.map(tr => clamp(tr.sample(N, cr), 0.02, 8.8, 2.5));

  return {
    segs,
    lang: resolvedLang,
    cr,
    N,
    speechEnd,
    total,
    gain: delivery.gain,
    isSong: !!song,
    isRap: hasRap,
    style: song ? undefined : cStyle,
    high: reg.high,
    curves: { f0, f1, f2, f3, f4, av, ah, af, nf, nq, tilt, nzF, nzG },
    telemetry: { oq, ta, velum, trill, cIdx, areas }
  };
}

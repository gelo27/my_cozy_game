import type { PreparedSongPlan } from './SongPlanner';
import type { NpcSpeechLanguage } from '../../../config/userSettings';
import { versions, singWords, vocalCaption } from './SongTranslations';
import { NPC_SONGS, type NpcSongId } from '../npcSongs';
import { chyiaTinScore, mixChyiaTin, TIN_VOICE, lyrics as tinLyrics } from './ChyiaTin';
import { kysheniaScore, mixKyshenia, KYSHENIA_VOICE, lyrics as kysheniaLyrics } from './Kyshenia';
import { pidmanula, mixPidmanula, PIDMANULA_VOICES } from './Pidmanula';
import { shapeLionCall } from './LionTrio';
import { shapeOiia } from './Oiia';
import { forgetNotes } from './SongMix';
import { danceTrio } from './DanceTrios';
import { classicTrio } from './ClassicTrios';
import { birthdayLyrics, birthdayScore, pamPamScore, lyrics as pamLyrics } from './PamPam';
import { planUtterance, registerInfo, type UtterancePlan } from './articulatory/planner';
import type { DialogueDelivery } from '../DialogueProsody';
import type { CharacterVoice } from '../CharacterVoice';
import { airwayTuning, npcVoiceEngine, type NpcVoiceEngine } from '../AirwayTuning';
import { airwayPerson } from '../AirwayVoices';
import { speakInWorker } from './AirwayVoiceClient';
import { groupLyricCues, lyricCues, renderAirwaySong, type SongBand } from './airwaySong';
import { scheduleWhistle } from './Whistle';
import type { VoiceStream } from '../VoiceStream';
import type { SpeechProsody } from './articulatory/SpeechProsody';
import { CHOIR_SONGS, choirScore, type IntentKey, type ParsedSong } from './phonetics/ukrainian';
import { speechVisemes, type VisemeCue } from '../SpeechViseme';
import { singingExpressions, singingGestures, type SingingTrack } from '../SingingExpression';

// Speech graph adapted from PhysicalSpeechEngine in the Acoustic Speech Synthesis Studio export.
function createGlottalWave(ctx: OfflineAudioContext, openQuotient?: number): PeriodicWave {
  const N = 1024, H = 96;
  // Round the closing edge more for softer speakers, retaining enough high
  // harmonics to excite the upper formants even at high fundamental pitches.
  const softness = openQuotient === undefined ? 0 : Math.max(0.08, Math.min(0.36, 0.22 + (openQuotient - 0.58) * 1.4));
  const Tp = 0.42, Tn = 0.14 + softness * 0.08;
  const flow = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const x = n / N;
    if (x < Tp) flow[n] = 0.5 * (1 - Math.cos((Math.PI * x) / Tp));
    else if (x < Tp + Tn) {
      const closing = Math.cos(((Math.PI / 2) * (x - Tp)) / Tn);
      flow[n] = closing * (1 - softness + softness * closing);
    }
    else flow[n] = 0;
  }
  const d = new Float32Array(N);
  for (let n = 0; n < N; n++) d[n] = flow[(n + 1) % N] - flow[(n - 1 + N) % N];
  const real = new Float32Array(H + 1), imag = new Float32Array(H + 1);
  for (let k = 1; k <= H; k++) {
    let re = 0, im = 0;
    for (let n = 0; n < N; n++) {
      const a = (2 * Math.PI * k * n) / N;
      re += d[n] * Math.cos(a);
      im += d[n] * Math.sin(a);
    }
    const sigma = Math.sin((Math.PI * k) / (H + 1)) / ((Math.PI * k) / (H + 1));
    real[k] = (re * 2) / N * sigma;
    imag[k] = (im * 2) / N * sigma;
  }
  return ctx.createPeriodicWave(real, imag);
}

function createNoiseBuffer(ctx: OfflineAudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = sr * 3;
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function scheduleVoice(ctx: OfflineAudioContext, destination: AudioNode, plan: UtterancePlan, timbre: number, chipmunk: boolean, oqBase = 0.58): void {
  const { curves: c, cr, N } = plan;
  const englishSpeech = plan.lang === 'en' && !plan.isSong;
  const automation: Array<[AudioParam, Float32Array]> = [];
  const scale = (arr: Float32Array, k: number) => {
    const o = new Float32Array(arr.length);
    for (let i = 0; i < arr.length; i++) o[i] = arr[i] * k;
    return o;
  };
  const curve = (param: AudioParam, arr: Float32Array) => {
    param.value = arr[0];
    automation.push([param, arr]);
  };
  const peak = (Q: number, gain: number) => {
    const f = ctx.createBiquadFilter();
    f.type = 'peaking';
    f.Q.value = Q;
    f.gain.value = gain;
    return f;
  };

  const out = ctx.createGain();
  out.gain.value = plan.gain;
  out.connect(destination);

  // Sources: glottal pulse + noise
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(createGlottalWave(ctx, englishSpeech ? oqBase : undefined));
  curve(osc.frequency, c.f0);

  const noise = ctx.createBufferSource();
  noise.buffer = createNoiseBuffer(ctx);
  noise.loop = true;

  const voiceGain = ctx.createGain();
  voiceGain.gain.value = 0;
  curve(voiceGain.gain, scale(c.av, 0.20));

  const aspFilter = ctx.createBiquadFilter();
  aspFilter.type = 'bandpass';
  aspFilter.frequency.value = 1800;
  aspFilter.Q.value = 0.6;
  const aspGain = ctx.createGain();
  aspGain.gain.value = 0;
  curve(aspGain.gain, scale(c.ah, 0.30));

  const srcMix = ctx.createGain();
  osc.connect(voiceGain);
  voiceGain.connect(srcMix);
  noise.connect(aspFilter);
  aspFilter.connect(aspGain);
  aspGain.connect(srcMix);

  // Spectral tilt + formant cascade F1-F5
  const tilt = ctx.createBiquadFilter();
  tilt.type = 'lowpass';
  tilt.Q.value = 0;
  curve(tilt.frequency, c.tilt);

  const BW = (chipmunk ? [240, 245, 275, 330] : [160, 200, 260, 330]).map(
    b => b * (1 + 0.35 * (plan.high || 0))
  );
  const F = [peak(4, 18), peak(7, 17), peak(9, 13), peak(10, 9)];
  const formantFreqs = [c.f1, c.f2, c.f3, c.f4];
  if (englishSpeech) {
    // In /r/ and r-colored vowels F3 approaches F2. The cascaded filters
    // otherwise amplify the same harmonics twice during that transition.
    const gain = new Float32Array(N);
    for (let k = 0; k < N; k++) {
      const distance = (c.f3[k] - c.f2[k]) / (BW[1] + BW[2]);
      gain[k] = 13 - 4.5 * Math.exp(-distance * distance * 2);
    }
    curve(F[2].gain, gain);
  }
  F.forEach((f, i) => {
    const fr = formantFreqs[i];
    const q = new Float32Array(fr.length);
    for (let k = 0; k < fr.length; k++) q[k] = Math.max(1.5, fr[k] / BW[i]);
    curve(f.frequency, fr);
    curve(f.Q, q);
  });
  const f5 = peak(10, 6);
  f5.frequency.value = Math.min(7000, 4600 * timbre);

  // Nasal antiresonance
  const nz = ctx.createBiquadFilter();
  nz.type = 'peaking';
  nz.Q.value = 3;
  curve(nz.frequency, c.nzF);
  curve(nz.gain, c.nzG);

  srcMix.connect(tilt);
  tilt.connect(F[0]);
  F[0].connect(F[1]);
  F[1].connect(F[2]);
  F[2].connect(F[3]);
  F[3].connect(f5);
  if (plan.isSong) {
    const singingPresence = peak(1.3, 3.2);
    singingPresence.frequency.value = 2850;
    f5.connect(singingPresence).connect(nz);
  } else {
    f5.connect(nz);
  }
  nz.connect(out);

  // Fricatives & bursts - separate path
  const fricFilter = ctx.createBiquadFilter();
  fricFilter.type = 'bandpass';
  curve(fricFilter.frequency, c.nf);
  curve(fricFilter.Q, c.nq);
  const fricGain = ctx.createGain();
  curve(fricGain.gain, scale(c.af, 0.27));
  noise.connect(fricFilter).connect(fricGain).connect(out);

  const stepsPerBlock = 16384;
  for (const [param, samples] of automation) {
    for (let first = 0; first < N - 1; first += stepsPerBlock) {
      const last = Math.min(first + stepsPerBlock, N - 1);
      const duration = (last - first) / cr - (last < N - 1 ? 1e-6 : 0);
      param.setValueCurveAtTime(samples.subarray(first, last + 1), first / cr, duration);
    }
  }
  osc.start();
  noise.start(0, Math.random() * 1.5);
}

export interface LyricCue {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** The backing singer who has this line, counted from one. Without it the lead sings. */
  readonly singer?: number;
}

export interface BackingPerformance {
  delay: number;
  visemes: readonly VisemeCue[];
  expression: SingingTrack;
}

export interface RenderedStudioVoice {
  readonly backingParts?: BackingPerformance[];
  readonly speechEnd?: number;
  /** Present while `buffer` is still being filled. */
  readonly stream?: VoiceStream;
  readonly buffer: AudioBuffer;
  readonly visemes: readonly VisemeCue[];
  readonly songExpressions?: SingingTrack;
  readonly lyrics?: readonly LyricCue[];
}

function studioArrangement(id: Exclude<NpcSongId, 'uk_pidmanula'>) {
  switch (id) {
    case 'uk_lion':
    case 'uk_lonely':
    case 'uk_korobeiniki':
    case 'uk_happy':
    case 'uk_hampster':
    case 'uk_ieva':
    case 'uk_axel':
    case 'uk_blue':
    case 'uk_dragostea': return danceTrio(id);
    case 'uk_shchedryk':
    case 'uk_oiia':
    case 'uk_entertainer':
    case 'uk_turkish':
    case 'uk_cancan': return classicTrio(id);
    case 'uk_birthday': return { song: birthdayScore(), lines: birthdayLyrics,
      backing: [birthdayScore(1), birthdayScore(2)] };
    case 'uk_pam': return { song: pamPamScore(), lines: pamLyrics,
      backing: [pamPamScore(1), pamPamScore(2)] };
    case 'uk_tin': return { song: chyiaTinScore(), mix: mixChyiaTin, lines: tinLyrics };
    case 'uk_kyshenia': return { song: kysheniaScore(), mix: mixKyshenia, lines: kysheniaLyrics };
    default: {
      const song = choirScore(CHOIR_SONGS[id], 'lead');
      return { song, lines: song.text.replace(/\u0301/g, '').replace(/(лучше) е/gi, '$1е').split('\n') };
    }
  }
}

export function localizedArrangement(id: NpcSongId, language: NpcSpeechLanguage) {
  if (id === 'uk_pidmanula') return { ...pidmanula(language), lang: language };
  const base = studioArrangement(id);
  const translation = versions[id]?.[language];
  if (translation) return { ...base, ...singWords(base.song, translation, language), lang: language };
  // Wordless scores use Ukrainian phoneme spelling, including for shaped calls.
  const lang = NPC_SONGS[id].lang;
  return { ...base, lang, lines: lang === language ? base.lines : base.lines.map(line => vocalCaption(line, language)) };
}

const BANDS: Partial<Record<NpcSongId, SongBand>> = {
  uk_tin: { play: mixChyiaTin, voice: TIN_VOICE },
  uk_kyshenia: { play: mixKyshenia, voice: KYSHENIA_VOICE },
  uk_pidmanula: { play: mixPidmanula, voice: PIDMANULA_VOICES, simulated: true },
};

type ScoreIndex = { song: number; lines: number; lang: NpcSpeechLanguage; backing?: number; backingLines?: number };
type ScoreLibrary = { scores: Record<NpcSongId, Record<NpcSpeechLanguage, ScoreIndex>>; pool: unknown[] };

export async function renderStudioSong(id: NpcSongId, language: NpcSpeechLanguage = NPC_SONGS[id].lang,
  signal?: AbortSignal, cast?: readonly (CharacterVoice | undefined)[]): Promise<RenderedStudioVoice | null> {
  const [data, { planSongInWorker }] = await Promise.all([
    import('../npcSongScores.json'), import('./SongPlannerClient'),
  ]);
  if (signal?.aborted) return null;
  const { scores, pool } = data.default as unknown as ScoreLibrary;
  const entry = scores[id]?.[language];
  if (!entry) return null;
  const song = pool[entry.song] as ParsedSong;
  const lines = pool[entry.lines] as string[];
  const backing = entry.backing === undefined ? undefined : pool[entry.backing] as ParsedSong[];
  const backingLines = entry.backingLines === undefined ? undefined : pool[entry.backingLines] as string[][];
  const band = BANDS[id];
  if (npcVoiceEngine() === 'airway') {
    const sung = await renderAirwaySong({ song, lang: entry.lang, lines, backing, backingLines, band, cast, signal }).catch(() => null);
    if (sung || signal?.aborted || band?.simulated) return sung;
  }
  const prepared = await planSongInWorker({ song, lang: entry.lang, backing }, signal);
  if (signal?.aborted) return null;
  return renderStudioVoice(song.text, entry.lang, true, { song, lines, backing, backingLines, mix: band?.play, prepared, signal });
}

export async function renderStudioVoice(
  text: string, lang: NpcSpeechLanguage, chipmunk: boolean,
  { song, intent, intonation, prosody, dialogue, character = dialogue?.character, mix, lines, backing, backingLines, prepared, signal,
    engine = npcVoiceEngine(), stream = false }: {
    /** Return as soon as playback can begin instead of when the whole line is ready. */
    stream?: boolean;
    engine?: NpcVoiceEngine;
    character?: CharacterVoice;
    backing?: ParsedSong[];
    backingLines?: readonly (readonly string[])[];
    prepared?: PreparedSongPlan; signal?: AbortSignal;
    song?: ParsedSong; intent?: IntentKey; intonation?: number; prosody?: SpeechProsody; dialogue?: DialogueDelivery;
    mix?: (ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number) => void;
    lines?: readonly string[];
  } = {},
): Promise<RenderedStudioVoice | null> {
  const planned = (character?: CharacterVoice, delivery = dialogue) => {
    const basePitch = (chipmunk ? 278 : 154) * 2 ** ((delivery?.pitch ?? character?.pitch ?? 0) / 12);
    const timbre = (chipmunk ? 1.24 : 1) * (character?.resonance ?? 1), oqBase = character?.oqBase ?? 0.58;
    const plan = prepared?.lead ?? planUtterance(text, {
      basePitch, timbre, speed: delivery?.speed ?? character?.pace ?? 1, expressiveness: chipmunk ? 1.35 : 1, robotMode: false, chipmunkMode: chipmunk,
      oqBase, breathiness: character?.breathiness ?? 1, nasalBias: 0,
    }, { lang, song, intent: delivery?.intent ?? intent,
      intonation: (delivery?.intonation ?? intonation ?? 1) * (character?.expression ?? 1), prosody, dialogue: delivery });
    return { plan, timbre, basePitch, oqBase, bass: registerInfo(basePitch, timbre).bass };
  };

  const sampleRate = 24000;
  // Songs of the airway go through renderStudioSong. The deeper studio voice keeps the filter engine.
  if (engine === 'airway' && chipmunk && !song) {
    const person = airwayPerson(character, airwayTuning());
    const take = planned(person.character, dialogue && {
      ...dialogue, character: person.character,
      pitch: person.character.pitch + dialogue.pitch - dialogue.character.pitch,
      speed: dialogue.speed * person.character.pace / dialogue.character.pace,
    });
    if (take.plan.empty) return null;
    const spoken = await speakInWorker(take, person.tuning).catch(() => null);
    if (signal?.aborted) return null;
    if (spoken) {
      if (!stream && !await spoken.stream.complete) return null;
      const end = spoken.segs.at(-1);
      return { buffer: spoken.stream.buffer, stream: spoken.stream, speechEnd: end?.type === 'pause' ? end.t0 : end?.t1, visemes: speechVisemes(spoken.segs) };
    }
  }
  const { plan, timbre, basePitch } = planned(character);
  if (plan.empty) return null;
  const ctx = new OfflineAudioContext(1, Math.ceil((plan.total + 0.05) * sampleRate), sampleRate);
  const highPass = ctx.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = 65;
  highPass.Q.value = 0;
  const warm = ctx.createBiquadFilter();
  warm.type = 'peaking';
  warm.frequency.value = 220;
  warm.Q.value = 0.8;
  warm.gain.value = 2.5 + 3.5 * registerInfo(basePitch, timbre).bass;
  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3000;
  presence.Q.value = 0.9;
  presence.gain.value = backing ? -1.5 : 2;
  const limiter = ctx.createWaveShaper();
  limiter.curve = Float32Array.from({ length: 2048 }, (_, i) => Math.tanh((i / 2047 * 2 - 1) * 1.5) / 1.5);
  limiter.oversample = '2x';
  highPass.connect(warm).connect(presence);
  if (mix) mix(ctx, presence, limiter, plan.segs[0].t0);
  else if (backing) {
    // Leave headroom before the nonlinear stage and soften stacked plosive bursts.
    const trim = ctx.createGain();
    trim.gain.value = 0.55;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 5500;
    soften.Q.value = -3;
    presence.connect(trim).connect(soften).connect(limiter);
  } else presence.connect(limiter);
  limiter.connect(ctx.destination);

  if (song?.style === 'lion') shapeLionCall(plan);
  if (song?.style === 'oiia') shapeOiia(plan);
  if (song?.style === 'whistled') scheduleWhistle(ctx, highPass, plan);
  scheduleVoice(ctx, highPass, plan, timbre, chipmunk, character?.oqBase);
  const backingParts: BackingPerformance[] = [];
  for (const [i, part] of (backing ?? []).entries()) {
    if (prepared) await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) return null;
    const tone = timbre * (i === 0 ? 0.97 : 0.93);
    const harmony = prepared?.parts?.[i] ?? planUtterance(part.text, {
      basePitch: basePitch * (i === 0 ? 0.94 : 0.82), timbre: tone, speed: 1, expressiveness: 0.9,
      robotMode: false, chipmunkMode: chipmunk, oqBase: 0.61, breathiness: 1, nasalBias: 0,
    }, { lang, song: part });
    if (harmony.empty) continue;
    if (part.style === 'oiia') shapeOiia(harmony);
    const level = ctx.createGain();
    level.gain.value = i === 0 ? 0.72 : 0.64;
    // Slightly separate the consonants without moving the lead or its visemes.
    const offset = ctx.createDelay(0.03);
    offset.delayTime.value = i === 0 ? 0.009 : 0.017;
    backingParts.push({
      delay: offset.delayTime.value,
      visemes: speechVisemes(harmony.segs),
      expression: { face: singingExpressions(harmony.segs), gestures: singingGestures(part, harmony.segs[0].t0) },
    });
    level.connect(offset).connect(highPass);
    scheduleVoice(ctx, level, harmony, tone, chipmunk);
  }
  if (signal?.aborted) return null;
  const buffer = await ctx.startRendering();
  if (mix) forgetNotes();
  if (signal?.aborted) return null;
  const last = plan.segs.at(-1);
  return { buffer, speechEnd: last?.type === 'pause' ? last.t0 : last?.t1,
    backingParts: backing ? backingParts : undefined,
    visemes: speechVisemes(plan.segs),
    songExpressions: song ? {
      face: singingExpressions(plan.segs),
      gestures: singingGestures(song, plan.segs[0].t0),
    } : undefined,
    lyrics: lines && (song && backing && backingLines
      ? groupLyricCues([song, ...backing], [lines, ...backingLines], plan.segs[0].t0) : lyricCues(plan.segs, lines)) };
}

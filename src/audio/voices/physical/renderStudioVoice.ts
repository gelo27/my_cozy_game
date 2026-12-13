import type { NpcSpeechLanguage } from '../../../config/userSettings';
import { NPC_SONGS, type NpcSongId } from '../npcSongs';
import { chyiaTinScore, mixChyiaTin, lyrics as tinLyrics } from './ChyiaTin';
import { kysheniaScore, mixKyshenia, lyrics as kysheniaLyrics } from './Kyshenia';
import { planUtterance, registerInfo, type UtterancePlan } from './articulatory/planner';
import type { DialogueDelivery } from '../DialogueProsody';
import type { SpeechProsody } from './articulatory/SpeechProsody';
import { CHOIR_SONGS, choirScore, type IntentKey, type ParsedSong } from './phonetics/ukrainian';
import { speechVisemes, type VisemeCue } from '../SpeechViseme';
import { singingExpressions, type SingingExpressionCue } from '../SingingExpression';

// Speech graph adapted from PhysicalSpeechEngine in the Acoustic Speech Synthesis Studio export.
function createGlottalWave(ctx: OfflineAudioContext): PeriodicWave {
  const N = 1024, H = 96, Tp = 0.42, Tn = 0.14;
  const flow = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    const x = n / N;
    if (x < Tp) flow[n] = 0.5 * (1 - Math.cos((Math.PI * x) / Tp));
    else if (x < Tp + Tn) flow[n] = Math.cos(((Math.PI / 2) * (x - Tp)) / Tn);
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

function scheduleVoice(ctx: OfflineAudioContext, destination: AudioNode, plan: UtterancePlan, timbre: number, chipmunk: boolean): void {
  const { curves: c, cr, N } = plan;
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
  osc.setPeriodicWave(createGlottalWave(ctx));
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
}

export interface RenderedStudioVoice {
  readonly buffer: AudioBuffer;
  readonly visemes: readonly VisemeCue[];
  readonly songExpressions?: readonly SingingExpressionCue[];
  readonly lyrics?: readonly LyricCue[];
}

function studioArrangement(id: NpcSongId) {
  switch (id) {
    case 'uk_tin': return { song: chyiaTinScore(), mix: mixChyiaTin, lines: tinLyrics };
    case 'uk_kyshenia': return { song: kysheniaScore(), mix: mixKyshenia, lines: kysheniaLyrics };
    default: return { song: choirScore(CHOIR_SONGS[id], 'lead') };
  }
}

export function renderStudioSong(id: NpcSongId): Promise<RenderedStudioVoice | null> {
  const arrangement = studioArrangement(id);
  return renderStudioVoice(arrangement.song.text, NPC_SONGS[id].lang, true, arrangement);
}

export async function renderStudioVoice(
  text: string, lang: NpcSpeechLanguage, chipmunk: boolean,
  { song, intent, intonation, prosody, dialogue, mix, lines }: {
    song?: ParsedSong; intent?: IntentKey; intonation?: number; prosody?: SpeechProsody; dialogue?: DialogueDelivery;
    mix?: (ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number) => void;
    lines?: readonly string[];
  } = {},
): Promise<RenderedStudioVoice | null> {
  const basePitch = (chipmunk ? 278 : 154) * 2 ** ((dialogue?.pitch ?? 0) / 12);
  const timbre = chipmunk ? 1.24 : 1;
  const plan = planUtterance(text, {
    basePitch, timbre, speed: dialogue?.speed ?? 1, expressiveness: chipmunk ? 1.35 : 1, robotMode: false, chipmunkMode: chipmunk,
    oqBase: 0.58, breathiness: 1, nasalBias: 0,
  }, { lang, song, intent: dialogue?.intent ?? intent, intonation: dialogue?.intonation ?? intonation, prosody, dialogue });
  if (plan.empty) return null;

  const sampleRate = 24000;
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
  presence.gain.value = 2;
  const limiter = ctx.createWaveShaper();
  limiter.curve = Float32Array.from({ length: 2048 }, (_, i) => Math.tanh((i / 2047 * 2 - 1) * 1.5) / 1.5);
  limiter.oversample = '2x';
  highPass.connect(warm).connect(presence);
  if (mix) mix(ctx, presence, limiter, plan.segs[0].t0);
  else presence.connect(limiter);
  limiter.connect(ctx.destination);

  scheduleVoice(ctx, highPass, plan, timbre, chipmunk);
  // Each sung line is separated by a rest. Use the actual phoneme clock for captions.
  const cues: LyricCue[] = [];
  if (lines) {
    let start: number | undefined;
    for (const seg of plan.segs) {
      if (seg.type !== 'pause') {
        start ??= seg.t0;
      } else if (start !== undefined) {
        cues.push({ start, end: Math.min(seg.t1, seg.t0 + 0.6), text: lines[cues.length] });
        start = undefined;
      }
    }
  }
  const buffer = await ctx.startRendering();
  return { buffer, visemes: speechVisemes(plan.segs), songExpressions: song ? singingExpressions(plan.segs) : undefined,
    lyrics: lines ? cues : undefined };
}

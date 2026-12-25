import type { NpcSpeechLanguage } from '../../../config/userSettings';
import { airwayTuning } from '../AirwayTuning';
import { airwaySinger } from '../AirwayVoices';
import { characterVoice, type CharacterVoice } from '../CharacterVoice';
import { singingExpressions, singingGestures } from '../SingingExpression';
import { speechVisemes } from '../SpeechViseme';
import { VoiceStream } from '../VoiceStream';
import { singInWorker } from './AirwayVoiceClient';
import { registerInfo, type UtterancePlan } from './articulatory/planner';
import { shapeLionCall } from './LionTrio';
import { shapeOiia } from './Oiia';
import type { ParsedSong } from './phonetics/ukrainian';
import type { BackingPerformance, LyricCue, RenderedStudioVoice } from './renderStudioVoice';
import { forgetNotes, ROOM, roomImpulse } from './SongMix';
import { planSongInWorker } from './SongPlannerClient';
import { scheduleWhistle } from './Whistle';
import { OUT_RATE } from './airway/dsp.mjs';

const RATE = OUT_RATE, STRETCH = 8, NEUTRAL_TIMBRE = 1.24;
/** Seconds between the parts, so that their consonants do not land on the same sample. */
const DELAYS = [0, 0.009, 0.017], LEVELS = [0.9, 0.5, 0.45];

export interface SongBand {
  /** Never leave the simulated voice: a slow device collects a longer start instead. */
  simulated?: boolean;
  play(ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, start: number): void;
  /** How strong the singer is beside the instruments. A group has one value for each singer. */
  voice: number | readonly number[];
}

/** Each sung line is separated by a rest. The actual phoneme clock serves the captions. */
export function lyricCues(segs: UtterancePlan['segs'], lines: readonly string[]): LyricCue[] {
  const cues: LyricCue[] = [];
  let start: number | undefined;
  for (const seg of segs) {
    if (seg.type !== 'pause') start ??= seg.t0;
    else if (start !== undefined) {
      cues.push({ start, end: Math.min(seg.t1, seg.t0 + 0.6), text: lines[cues.length] });
      start = undefined;
    }
  }
  if (start !== undefined) cues.push({ start, end: segs.at(-1)!.t1, text: lines[cues.length] });
  return cues;
}

/** Singers with words of their own. A line they share is shown once, under the first of them. */
export function groupLyricCues(songs: readonly ParsedSong[], lines: readonly (readonly string[])[], start: number): LyricCue[] {
  const cues: LyricCue[] = [];
  songs.forEach((song, singer) => {
    const own: { start: number; end: number; text: string; singer?: number }[] = [];
    let time = start, current = 0;
    for (const { midi, line = 0, duration } of song.notes) {
      if (midi !== undefined && line !== current) own.push({ start: time, end: time, text: lines[singer][line - 1], singer: singer || undefined });
      time += duration;
      if (midi !== undefined) { own.at(-1)!.end = time; current = line; }
    }
    // Lines that only touch belong to two turns. Rounding must not make them look shared.
    cues.push(...own.filter(cue => !cues.some(c => Math.min(c.end, cue.end) - Math.max(c.start, cue.start) > 0.05)));
  });
  cues.sort((a, b) => a.start - b.start);
  return cues.map((cue, i) => ({ ...cue, end: Math.min(cue.end + 0.6, cues[i + 1]?.start ?? Infinity) }));
}

/** A part far below a girl's voice moves up an octave. The harmony stays the same. */
function fitRegister(plan: UtterancePlan, voice: CharacterVoice) {
  const notes = plan.segs.filter(s => s.isVowel && s.songMidi !== undefined).map(s => s.songMidi!).sort((a, b) => a - b);
  if (voice.gender === 'masculine' || !notes.length || notes[notes.length >> 1] >= 54) return;
  for (const s of plan.segs) if (s.songMidi !== undefined) s.songMidi += 12;
  for (let i = 0; i < plan.curves.f0.length; i++) plan.curves.f0[i] *= 2;
}

/** Calls drawn by hand keep their own melody. Their vowels were drawn for the neutral mouth. */
function draw(plan: UtterancePlan, style: string | undefined, lead: boolean, timbre: number) {
  if (style === 'lion' && lead) shapeLionCall(plan);
  else if (style === 'oiia') {
    shapeOiia(plan);
    const { f1, f2, f3 } = plan.curves;
    for (const s of plan.segs) if (s.isVowel) for (let i = Math.ceil(s.t0 * plan.cr); i < s.t1 * plan.cr; i++) {
      for (const f of [f1, f2, f3]) f[i] *= timbre / NEUTRAL_TIMBRE;
    }
  } else return;
  plan.drawn = plan.curves.f0;
}

/** Renders the band stretch by stretch, so the song does not wait for its last bars. */
function bandFor(plan: UtterancePlan, length: number, band: SongBand, signal: AbortSignal) {
  const bed = new Float32Array(length), stretches: Promise<void>[] = [];
  for (let from = 0; from < length; from += STRETCH * RATE) {
    stretches.push((stretches.at(-1) ?? Promise.resolve()).then(async () => {
      if (signal.aborted) return;
      const ctx = new OfflineAudioContext(1, Math.min(STRETCH * RATE, length - from), RATE);
      band.play(ctx, ctx.createGain(), ctx.destination, plan.segs[0].t0 - from / RATE);
      bed.set((await ctx.startRendering()).getChannelData(0), from);
    }));
  }
  void stretches.at(-1)!.then(forgetNotes, forgetNotes);
  return (until: number) => stretches[Math.ceil(until / (STRETCH * RATE)) - 1].then(() => bed);
}

/** A whistle replaces part of the lead. Those notes are taken out of the sung part. */
async function renderWhistle(plan: UtterancePlan, length: number): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, length, RATE);
  const gain = ctx.createGain();
  gain.gain.value = 0.55;
  gain.connect(ctx.destination);
  scheduleWhistle(ctx, gain, plan);
  return (await ctx.startRendering()).getChannelData(0);
}

/** Adds the parts up as they grow and hands the finished sound to `stream` in order. */
class Choir {
  private readonly parts: { samples: Float32Array; ready: number }[];
  private taken = 0;
  private queue: Promise<void> = Promise.resolve();
  private room?: AudioBuffer;
  /** Everybody together before the room answers. Kept only beside a band. */
  private readonly sung?: Float32Array;

  public constructor(private readonly stream: VoiceStream, private readonly singers: number, private readonly bed?: (until: number) => Promise<Float32Array>, private readonly voice?: SongBand['voice']) {
    if (voice) this.sung = new Float32Array(stream.buffer.length);
    this.parts = Array.from({ length: singers }, () => ({ samples: new Float32Array(stream.buffer.length), ready: 0 }));
  }

  public add(singer: number, samples: Float32Array): void {
    const part = this.parts[singer], fits = samples.subarray(0, part.samples.length - part.ready);
    part.samples.set(fits, part.ready);
    part.ready += fits.length;
    this.mix(Math.min(...this.parts.map(p => p.ready)));
  }

  /** All parts are over: whatever they left is silence. */
  public async finish(): Promise<void> {
    this.mix(this.stream.buffer.length, true);
    await this.queue;
  }

  private mix(ready: number, last = false): void {
    const from = this.taken;
    if (ready - from < (last ? 1 : this.voice ? RATE : RATE / 5)) return;
    this.taken = ready;
    this.queue = this.queue.then(async () => {
      const out = new Float32Array(ready - from);
      this.parts.forEach(({ samples }, i) => {
        const late = Math.round(DELAYS[i] * RATE), level = (typeof this.voice === 'object' ? this.voice[i] : this.voice) ?? (this.singers > 1 ? LEVELS[i] : 1);
        for (let n = Math.max(0, late - from); n < out.length; n++) out[n] += level * samples[from + n - late];
      });
      if (this.sung) { this.sung.set(out, from); await this.reflect(out, from, this.sung); }
      const bed = await this.bed?.(ready);
      // The same soft ceiling as in the filter engine.
      for (let n = 0; n < out.length; n++) out[n] = Math.tanh((out[n] + (bed?.[from + n] ?? 0)) * 1.5) / 1.5;
      this.stream.add(out);
    });
  }

  private async reflect(out: Float32Array, from: number, sung: Float32Array): Promise<void> {
    const before = Math.min(from, RATE), ctx = new OfflineAudioContext(1, before + out.length, RATE);
    const dry = ctx.createBuffer(1, before + out.length, RATE);
    dry.copyToChannel(sung.subarray(from - before, from + out.length) as Float32Array<ArrayBuffer>, 0);
    const source = ctx.createBufferSource(), room = ctx.createConvolver();
    source.buffer = dry;
    room.buffer = this.room ??= roomImpulse(ctx);
    source.connect(room).connect(ctx.destination);
    source.start();
    const wet = (await ctx.startRendering()).getChannelData(0);
    for (let n = 0; n < out.length; n++) out[n] += ROOM * wet[before + n];
  }
}

/** Seconds of sound that show the real pace. A phrase is worked out before its first sound, so less looks slower than it is. */
const PROOF = 6;

/** When the rest of a song surely arrives in time. A slow device collects a longer start. */
function headStart(stream: VoiceStream, patient = false): Promise<boolean> {
  return new Promise(resolve => {
    let first = 0, began = 0;
    const off = stream.subscribe(() => {
      const made = stream.ready / RATE, now = performance.now() / 1000;
      if (stream.finished) { off(); resolve(made > 0); return; }
      if (!began) { began = now; first = made; return; }
      if (made - first < 0.6) return;
      const pace = 1.3 * (now - began) / (made - first), left = stream.buffer.duration - made;
      if (made >= 0.6 + Math.max(0, left * (pace - 1))) { off(); resolve(true); }
      // Waiting for such a device would take longer than a listener has patience for.
      else if (!patient && made - first > PROOF && pace > 2.5) { off(); resolve(false); }
    });
  });
}

/** The lead and two backing voices. Nobody is known for an empty place, so a worker of the fitting register lends a voice. */
const castOf = (cast: readonly (CharacterVoice | undefined)[], parts: number) => Array.from({ length: parts }, (_, i) =>
  cast[i] ?? [characterVoice(2), characterVoice(4), characterVoice(1)][i]);

/** Sings with the simulated airway. Resolves as soon as playback can begin, or with nothing if this device cannot keep up. */
export async function renderAirwaySong({ song, lang, lines, backing = [], backingLines, band, cast = [], signal }: {
  song: ParsedSong; lang: NpcSpeechLanguage; lines: readonly string[]; backing?: ParsedSong[]; band?: SongBand;
  /** What the backing singers sing, if they have words of their own. */
  backingLines?: readonly (readonly string[])[];
  cast?: readonly (CharacterVoice | undefined)[]; signal?: AbortSignal;
}): Promise<RenderedStudioVoice | null> {
  const people = castOf(cast, backing.length + 1).map(own => airwaySinger(own, airwayTuning()));
  const singers = people.map(({ character: c }) => ({
    basePitch: 278 * 2 ** (c.pitch / 12), timbre: NEUTRAL_TIMBRE * c.resonance, oqBase: c.oqBase, breathiness: c.breathiness,
  }));
  const { lead, parts = [] } = await planSongInWorker({ song, lang, backing, singers }, signal);
  const plans = [lead, ...parts];
  if (signal?.aborted || plans.some(plan => plan.empty)) return null;
  plans.forEach((plan, i) => {
    draw(plan, (i ? backing[i - 1] : song).style, i === 0, singers[i].timbre);
    if (i) fitRegister(plan, people[i].character);
  });

  const length = Math.ceil((lead.total + 0.05) * RATE), stream = new VoiceStream(length, RATE);
  const whistle = song.style === 'whistled' ? renderWhistle(lead, length) : undefined;
  const stop = new AbortController();
  signal?.addEventListener('abort', () => stop.abort(), { once: true });
  const bed = band ? bandFor(lead, length, band, stop.signal) : whistle && (() => whistle);
  const choir = new Choir(stream, plans.length, bed, band?.voice);
  const begun = headStart(stream, band?.simulated);
  void Promise.all(plans.map((plan, i) => singInWorker(i, {
    plan, timbre: singers[i].timbre, basePitch: singers[i].basePitch, oqBase: singers[i].oqBase,
    bass: registerInfo(singers[i].basePitch, singers[i].timbre).bass,
  }, people[i].tuning, samples => choir.add(i, samples), stop.signal)))
    .then(() => choir.finish())
    .then(() => stream.end(true), () => { stop.abort(); stream.end(false); });
  if (!await begun || stream.finished && !await stream.complete || signal?.aborted) { stop.abort(); return null; }

  const last = lead.segs.at(-1);
  return {
    buffer: stream.buffer, stream, speechEnd: last?.type === 'pause' ? last.t0 : last?.t1,
    visemes: speechVisemes(lead.segs),
    songExpressions: { face: singingExpressions(lead.segs), gestures: singingGestures(song, lead.segs[0].t0) },
    backingParts: backing.length ? parts.map((plan, i): BackingPerformance => ({
      delay: DELAYS[i + 1], visemes: speechVisemes(plan.segs),
      expression: { face: singingExpressions(plan.segs), gestures: singingGestures(backing[i], plan.segs[0].t0) },
    })) : undefined,
    lyrics: backingLines ? groupLyricCues([song, ...backing], [lines, ...backingLines], lead.segs[0].t0) : lyricCues(lead.segs, lines),
  };
}

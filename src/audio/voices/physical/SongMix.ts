import { PATCHES } from '../../music/patches';
import { synthesize } from '../../music/synth';

/** Share of the room in a sung line that has instruments around it. */
export const ROOM = 0.32;

export function roomImpulse(ctx: OfflineAudioContext): AudioBuffer {
  const { ir } = synthesize({ patches: [], sr: ctx.sampleRate, irSr: ctx.sampleRate, space: 'room' });
  const impulse = ctx.createBuffer(1, ir![0].length, ctx.sampleRate);
  impulse.getChannelData(0).set(ir![0]);
  return impulse;
}

/** One positional mix per song. Reuse each synthesized pitch across all its bars. */
export function createSongMix(ctx: OfflineAudioContext, vocal: AudioNode, output: AudioNode, level = 0.65) {
  const impulse = roomImpulse(ctx);
  const lead = ctx.createGain();
  lead.gain.value = level;
  vocal.connect(lead).connect(output);
  const room = ctx.createConvolver();
  room.buffer = impulse;
  const reflections = ctx.createGain();
  reflections.gain.value = ROOM;
  lead.connect(room).connect(reflections).connect(output);

  return function instrument(name: string, pitches: number[]) {
    const roots = [...new Set(pitches)];
    const { samples } = synthesize({
      patches: [{ name, synth: { ...PATCHES[name].synth, roots } }], sr: ctx.sampleRate,
    });
    const notes = new Map(samples.map(({ data, sr, rootFreq }, i) => {
      const buffer = ctx.createBuffer(1, data.length, sr);
      buffer.getChannelData(0).set(data);
      const rate = 440 * 2 ** ((roots[i] - 69) / 12) / rootFreq;
      return [roots[i], { buffer, rate }] as const;
    }));
    return (pitch: number, time: number, volume: number) => {
      const note = notes.get(pitch)!;
      const source = ctx.createBufferSource();
      source.buffer = note.buffer;
      source.playbackRate.value = note.rate;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain).connect(output);
      source.start(time);
    };
  };
}

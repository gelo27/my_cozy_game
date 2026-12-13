import { audioEngine } from './AudioEngine';

import opening from './mallard-opening.wav?inline';

// The first quack from the approved opening, mono PCM16 at 24 kHz.
// Inline the tiny clip so the first takeoff never waits for an audio fetch.
export function renderMallard(ctx: AudioContext) {
  const wav = atob(opening.slice(opening.indexOf(',') + 1));
  const pcm = new DataView(Uint8Array.from(wav, c => c.charCodeAt(0)).buffer);
  const buffer = ctx.createBuffer(1, pcm.getUint32(40, true) / 2, pcm.getUint32(24, true));
  const data = buffer.getChannelData(0);
  let peak = 1;
  for (let i = 0; i < data.length; i++) {
    data[i] = pcm.getInt16(44 + i*2, true);
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < data.length; i++) data[i] /= peak;
  return buffer;
}

let openingBuffer: AudioBuffer | undefined;
type Position = { x: number; y: number; z: number };
let chatter: GainNode | undefined;

export function mallardAlarm(hen: Position, drake: Position) {
  const ctx = audioEngine.context;
  if (!ctx) return;
  const now = ctx.currentTime;
  // Takeoff can interrupt an already scheduled series of quiet calls.
  if (chatter) {
    chatter.gain.cancelScheduledValues(now);
    chatter.gain.setTargetAtTime(0, now, .005);
    chatter = undefined;
  }
  // One shared clock. Leave at least 50 ms of silence after each note
  // even at the slowest playback rate, including the longer first drake call.
  play(ctx, hen, false, 1, now + .035, [0, .59, 1.17]);
  play(ctx, drake, true, 1, now + .035, [.28, .87]);
}

export function mallardCall(pos: Position, male: boolean, level: number) {
  const ctx = audioEngine.context;
  if (!ctx || audioEngine.isUnderwater || chatter) return;
  play(ctx, pos, male, level, ctx.currentTime + .035);
}

function play(ctx: AudioContext, pos: Position, male: boolean, level: number, start: number, alarm?: number[]) {
  const pan = audioEngine.createPanner(pos, 4, 38, 'ambient', true);
  if (!pan) return;
  const gain = ctx.createGain();
  gain.connect(pan);
  if (!alarm) chatter = gain;
  const count = alarm ? alarm.length : male ? 1 + Math.floor(Math.random()*2) : 2 + Math.floor(Math.random()*3);
  let time = start;
  for (let i = 0; i < count; i++) {
    const buffer = openingBuffer ??= renderMallard(ctx);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const pitch = (male ? .945 : 1) - i*.006 + (Math.random()-.5)*.024;
    source.playbackRate.value = pitch;
    if (alarm) time = start + alarm[i];
    gain.gain.setValueAtTime(level*(male ? .049 : .071)*Math.pow(.91,i), time);
    source.connect(gain);
    if (i === count-1) source.onended = () => {
      if (chatter === gain) chatter = undefined;
      gain.disconnect();
      pan.disconnect();
    };
    source.start(time);
    if (!alarm) time += Math.max(buffer.duration/pitch + .048, .32 + Math.random()*.12);
  }
}

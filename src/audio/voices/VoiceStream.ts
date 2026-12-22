const JOIN = 120; // Samples over which one piece hands over to the next (5 ms).

/** A voice cut off in the middle of a wave clicks, so it fades for a few cycles first. */
export const RELEASE = 0.03;
export function fadeOut({ gain, context: { currentTime } }: GainNode): void {
  gain.setValueAtTime(1, currentTime);
  gain.linearRampToValueAtTime(0, currentTime + RELEASE * 0.8);
}

/** A line whose sound is still arriving. The buffer has its full length from the start and fills up in order. */
export class VoiceStream {
  public ready = 0;
  public finished = false;
  public readonly buffer: AudioBuffer;
  public readonly complete: Promise<boolean>;
  private settle!: (whole: boolean) => void;
  private readonly listeners = new Set<() => void>();

  public constructor(length: number, sampleRate: number) {
    this.buffer = new AudioBuffer({ length, sampleRate, numberOfChannels: 1 });
    this.complete = new Promise(resolve => { this.settle = resolve; });
  }

  public add(samples: Float32Array<ArrayBuffer>): void {
    this.buffer.copyToChannel(samples, 0, this.ready);
    this.ready += samples.length;
    for (const listener of this.listeners) listener();
  }

  public end(whole: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.settle(whole);
    for (const listener of [...this.listeners]) listener();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Plays a stream while it fills. Neighbouring pieces overlap and cross over, so no seam can be heard. */
export function playStream(ctx: BaseAudioContext, stream: VoiceStream, output: AudioNode, start: number) {
  const { sampleRate } = stream.buffer, data = stream.buffer.getChannelData(0), sources = new Set<AudioBufferSourceNode>(), fader = ctx.createGain();
  fader.connect(output);
  let from = 0, origin = start, stopped = false;
  const player = { context: ctx, onended: null as ((event?: Event) => void) | null, stop, disconnect };

  function schedule() {
    // The tail of every piece waits for the next one, which repeats it while taking over.
    const last = stream.finished, end = last ? stream.ready : stream.ready - JOIN;
    if (stopped || end - from <= (last ? 0 : 2 * JOIN)) { if (last) finish(); return; }
    const first = from === 0, length = end - from + (last ? 0 : JOIN);
    const piece = ctx.createBuffer(1, length, sampleRate), out = piece.getChannelData(0);
    out.set(data.subarray(from, from + length));
    for (let i = 0; i < JOIN; i++) {
      if (!first) out[i] *= i / JOIN;
      if (!last) out[length - JOIN + i] *= 1 - i / JOIN;
    }
    // If the sound comes too late, the rest of the line moves back as a whole and nothing is skipped.
    origin = Math.max(origin, ctx.currentTime + 0.005 - from / sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = piece;
    source.connect(fader);
    source.onended = () => { sources.delete(source); source.disconnect(); finish(); };
    sources.add(source);
    source.start(origin + from / sampleRate);
    from = end;
  }
  function finish() {
    if (stopped || !stream.finished || sources.size) return;
    unsubscribe();
    player.onended?.();
  }
  function stop() {
    stopped = true;
    unsubscribe();
    for (const source of sources) source.stop(ctx.currentTime + RELEASE);
    fadeOut(fader);
  }
  function disconnect() {
    for (const source of sources) source.disconnect();
    fader.disconnect();
    sources.clear();
  }
  const unsubscribe = stream.subscribe(schedule);
  schedule();
  return player as Pick<AudioBufferSourceNode, 'onended' | 'stop' | 'disconnect' | 'context'>;
}

/** Plays a finished sound. It can be cut off without a click, like a stream. */
export function playBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, output: AudioNode, start: number, offset: number, duration: number, rate: number) {
  const source = ctx.createBufferSource(), fader = ctx.createGain();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  source.connect(fader).connect(output);
  source.start(start, offset, duration);
  const player = {
    context: ctx, onended: null as ((event?: Event) => void) | null,
    stop: () => { fadeOut(fader); source.stop(ctx.currentTime + RELEASE); },
    disconnect: () => { source.disconnect(); fader.disconnect(); },
  };
  source.onended = () => player.onended?.();
  return player as Pick<AudioBufferSourceNode, 'onended' | 'stop' | 'disconnect' | 'context'>;
}

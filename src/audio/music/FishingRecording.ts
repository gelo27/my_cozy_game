import type { CompiledSong } from './SongFormat';

/** Stream the stereo mix through the game's mixer, without a full-length PCM buffer. */
export class FishingRecording {
  static readonly id = 'fishing_float';
  static readonly seconds = 119.77;
  private readonly audio = new Audio();
  private readonly source: MediaElementAudioSourceNode;
  private readonly out: GainNode;
  private timeout = 0;
  private started = false;
  done = false;

  constructor(private ctx: AudioContext, readonly song: CompiledSong, target: AudioNode) {
    this.source = ctx.createMediaElementSource(this.audio);
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.source.connect(this.out).connect(target);
  }

  get remaining(): number {
    return Math.max(0, (this.audio.duration || FishingRecording.seconds) - this.audio.currentTime);
  }

  start(fallback: () => void): void {
    const fail = () => {
      if (this.done) return;
      this.release();
      fallback();
    };
    this.audio.onerror = fail;
    this.audio.onwaiting = () => {
      if (this.done || this.ctx.state !== 'running') return;
      window.clearTimeout(this.timeout);
      this.timeout = window.setTimeout(fail, 12000);
    };
    this.audio.onended = () => this.release();
    this.audio.onplaying = () => {
      if (this.done) return;
      window.clearTimeout(this.timeout);
      if (this.started) return;
      this.started = true;
      const now = this.ctx.currentTime;
      this.out.gain.setValueAtTime(0, now);
      this.out.gain.linearRampToValueAtTime(this.song.gain, now + 2);
    };
    // HTML media has its own clock. Follow the same pause and visibility policy as Web Audio.
    const sync = () => {
      if (this.done) return this.release();
      window.clearTimeout(this.timeout);
      if (this.ctx.state !== 'running') {
        this.audio.pause();
        return;
      }
      this.timeout = window.setTimeout(fail, 12000);
      void this.audio.play().catch((error) => {
        if (error.name !== 'AbortError') fail();
      });
    };
    this.sync = sync;
    this.ctx.addEventListener('statechange', sync);
    this.audio.preload = 'none';
    this.audio.src = new URL('./fishing-day.mp3', import.meta.url).href;
    sync();
  }

  private sync!: () => void;

  fadeOut(seconds: number): void {
    if (this.done) return;
    if (!this.started || this.ctx.state !== 'running') return this.release();
    this.done = true;
    const gain = this.out.gain;
    const now = this.ctx.currentTime;
    const level = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, now);
    gain.linearRampToValueAtTime(0, now + seconds);
    window.clearTimeout(this.timeout);
    this.timeout = window.setTimeout(() => this.release(), seconds * 1000);
  }

  private release(): void {
    this.done = true;
    window.clearTimeout(this.timeout);
    this.ctx.removeEventListener('statechange', this.sync);
    this.audio.onended = this.audio.onerror = this.audio.onplaying = this.audio.onwaiting = null;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.source.disconnect();
    this.out.disconnect();
  }
}

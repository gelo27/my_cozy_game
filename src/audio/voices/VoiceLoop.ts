import { audioEngine } from '../AudioEngine';
import type { RenderedStudioVoice } from './physical/renderStudioVoice';

const GAP = 0.6, FADE = 0.03, SETTLE = 90;

export interface LoopState { playing: boolean; rendering: boolean; failed: boolean; took?: number }

/** Repeats one line and swaps in a new rendering at the same spot as soon as it is ready. */
export class VoiceLoop {
  private render?: () => Promise<RenderedStudioVoice | null>;
  private current?: { source: AudioBufferSourceNode; gain: GainNode; start: number; duration: number };
  private timer?: number;
  private busy = false;
  private stale = false;
  private session = 0;

  public constructor(private readonly onChange: (state: LoopState) => void) {}

  public get active(): boolean { return !!this.render; }

  public start(render: () => Promise<RenderedStudioVoice | null>): void {
    this.stop();
    this.render = render;
    void this.refresh();
  }

  /** Call after any change. A fast drag becomes one rendering at a time, always ending on the latest values. */
  public update(render = this.render): void {
    if (!this.render) return;
    this.render = render;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.refresh(), SETTLE);
  }

  public stop(): void {
    this.session++;
    this.render = undefined;
    this.stale = false;
    window.clearTimeout(this.timer);
    this.release();
    this.onChange({ playing: false, rendering: false, failed: false });
  }

  private async refresh(): Promise<void> {
    if (!this.render) return;
    if (this.busy) { this.stale = true; return; }
    this.busy = true;
    this.stale = false;
    const session = this.session, started = performance.now();
    this.onChange({ playing: !!this.current, rendering: true, failed: false });
    const voice = await this.render().catch(() => null);
    this.busy = false;
    if (session === this.session) {
      const played = !!voice && this.play(voice.buffer);
      if (!played) this.release();
      this.onChange({ playing: played, rendering: false, failed: !played, took: performance.now() - started });
    }
    if (this.stale) void this.refresh();
  }

  private play(speech: AudioBuffer): boolean {
    const ctx = audioEngine.context, output = audioEngine.channel('voice');
    if (!ctx || !output || !audioEngine.canPlayVoice) return false;
    const buffer = ctx.createBuffer(1, speech.length + Math.round(GAP * speech.sampleRate), speech.sampleRate);
    buffer.copyToChannel(speech.getChannelData(0), 0);
    const now = ctx.currentTime, old = this.current;
    const offset = old ? (now - old.start) % old.duration % buffer.duration : 0;
    const gain = ctx.createGain(), source = ctx.createBufferSource();
    gain.gain.setValueAtTime(old ? 0 : 1, now);
    gain.gain.linearRampToValueAtTime(1, now + FADE);
    source.buffer = buffer;
    source.loop = true;
    source.connect(gain).connect(output);
    source.start(now, offset);
    this.release();
    this.current = { source, gain, start: now - offset, duration: buffer.duration };
    return true;
  }

  private release(): void {
    const old = this.current;
    this.current = undefined;
    if (!old) return;
    const now = old.source.context.currentTime;
    old.gain.gain.cancelScheduledValues(now);
    old.gain.gain.setValueAtTime(old.gain.gain.value, now);
    old.gain.gain.linearRampToValueAtTime(0, now + FADE);
    old.source.onended = () => old.gain.disconnect();
    old.source.stop(now + FADE);
  }
}

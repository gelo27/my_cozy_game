import type { Vector3 } from 'three';
import { audioEngine } from './AudioEngine';
import { renderFireworkSound, type FireworkSound } from './FireworkSynth';
import { SfxBank } from './SfxRender';
import burstUrl from './firework-burst.wav?url';

export class FireworkSounds {
  private bank?: SfxBank<FireworkSound>;
  private burst?: AudioBuffer;
  private readonly voices = new Set<AudioBufferSourceNode>();

  public warm(): void {
    const ctx = audioEngine.context;
    if (!ctx || this.bank) return;
    this.bank = new SfxBank<FireworkSound>(ctx, 'firework',
      { lift: 3, chrysanthemum: 1, willow: 1 },
      ['lift'], renderFireworkSound);
    this.bank.warm();
    // The final isolated report in the supplied recording includes its outdoor reflections.
    void fetch(burstUrl).then(async (response) => {
      if (response.ok) this.burst = await ctx.decodeAudioData(await response.arrayBuffer());
    }).catch(() => { /* The procedural burst covers unavailable or undecodable audio. */ });
  }

  public play(kind: FireworkSound, position: Vector3, listener: Vector3, flightTime: number, radius: number): void {
    const ctx = audioEngine.context;
    const lift = kind === 'lift';
    const distance = position.distanceTo(listener);
    const range = lift ? 105 : 220;
    if (!ctx || distance >= range) return;
    // A previous volley's quiet echoes can overlap the next launch.
    if (this.voices.size >= 12) {
      const oldest = this.voices.values().next().value;
      if (oldest) {
        oldest.stop();
        this.voices.delete(oldest);
      }
    }
    this.warm();
    const reference = lift ? 6 : 22;
    const panner = audioEngine.createPanner(position, reference, range, 'sfx', true);
    if (!panner || !this.bank) return;
    const source = ctx.createBufferSource();
    const recording = lift ? undefined : this.burst;
    source.buffer = recording ?? this.bank.get(kind);
    source.playbackRate.value = lift ? source.buffer.duration / flightTime
      : (1.05 - radius * 0.005) * (0.985 + Math.random() * 0.03);
    const gain = ctx.createGain();
    gain.gain.value = (lift ? 0.31 : 0.48) / Math.sqrt(1 + this.voices.size);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 11000 / (1 + distance * 0.018);
    filter.Q.value = -3;
    source.connect(filter).connect(gain);
    const start = ctx.currentTime + distance / 343;
    const bus = audioEngine.channel('sfx');
    let direct: GainNode | undefined;
    let reflections: GainNode | undefined;
    if (recording && bus) {
      // A PannerNode folds stereo to mono. Crossfade once into the recorded stereo field
      // after the pressure front, matching the panner's linear distance attenuation.
      const rate = source.playbackRate.value;
      const front = start + 0.035 / rate;
      const tail = start + 0.19 / rate;
      const attenuation = Math.min(1, (range - distance) / (range - reference));
      direct = ctx.createGain();
      reflections = ctx.createGain();
      direct.gain.setValueAtTime(1, front).linearRampToValueAtTime(0, tail);
      reflections.gain.setValueAtTime(0, start).setValueAtTime(0, front)
        .linearRampToValueAtTime(attenuation * Math.SQRT1_2, tail);
      gain.connect(direct).connect(panner);
      gain.connect(reflections).connect(bus);
    } else {
      gain.connect(panner);
    }
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      direct?.disconnect();
      reflections?.disconnect();
      panner.disconnect();
    };
    source.start(start);
  }

  public stop(): void {
    for (const source of this.voices) source.stop();
    this.voices.clear();
  }
}

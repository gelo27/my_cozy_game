import { audioEngine, type SoundPos } from './AudioEngine';
import { DRIP_RATE, DRIP_VARIANTS, renderDrip, renderRainBed, type DripSurface } from './DripSynth';

/** Panners shared by all drops: a drop that finds them all busy is simply not heard. */
const VOICES = 8;
/** Drops are heard up to this far (m), at full loudness within REF. */
const RANGE = 18;
const REF = 2;
const VOLUME: Record<DripSurface, number> = { water: 0.24, wood: 0.13, ground: 0.09 };
/** Trees drip onto the ground around them: at most this many count at once. */
const MAX_TREES = 8;
/** Rain on water: drops are tried this often (per second in full rain) within RAIN_RADIUS (m). */
const RAIN_TRIES = 12;
const RAIN_RADIUS = 9;
/** Loudness of the seething bed in full rain with water all around. */
const BED_VOLUME = 0.1;

export interface DripTree {
  x: number;
  z: number;
  /** Crown radius (m). */
  radius: number;
}

interface Voice {
  panner: PannerNode;
  gain: GainNode;
  busyUntil: number;
}

/**
 * The sound of water drops: roof runoff reports each landing (see RoofDrips), and wet trees
 * patter on for a while after the rain. A fixed pool of panners and a few tiny buffers.
 */
export class DripAudio {
  private voices: Voice[] | null = null;
  private readonly takes = new Map<string, AudioBuffer>();
  private nextTree = 0;
  private bed: { source: AudioBufferSourceNode; gain: GainNode; panner: PannerNode } | null = null;
  private bedBuffer: AudioBuffer | null = null;
  /** Tries owed to the current frame, the share of them that hit water, and where those were. */
  private owed = 0;
  private share = 0;
  private readonly centre = { x: 0, y: 0, z: 0 };

  /** A drop lands at `pos`; `level` 0..1 (quieter while the rain itself is loud). */
  public drop(pos: SoundPos, surface: DripSurface, level = 1, pitch = 1): void {
    const ctx = audioEngine.context;
    if (!ctx || audioEngine.isUnderwater) return;
    const l = ctx.listener;
    if (l.positionX && (pos.x - l.positionX.value) ** 2 + (pos.z - l.positionZ.value) ** 2 > RANGE * RANGE) return;
    const t = ctx.currentTime;
    const voice = this.pool(ctx)?.find((v) => v.busyUntil <= t);
    if (!voice) return;
    const source = ctx.createBufferSource();
    source.buffer = this.take(ctx, surface, Math.floor(Math.random() * DRIP_VARIANTS[surface]));
    // Drops differ in size: heavier ones sound lower and louder
    const rate = pitch * (0.8 + Math.random() * 0.45);
    source.playbackRate.value = rate;
    audioEngine.setPannerPos(voice.panner, pos);
    voice.gain.gain.setValueAtTime(VOLUME[surface] * level * (0.4 + Math.random() * 0.6) / rate, t);
    voice.busyUntil = t + source.buffer.duration / rate + 0.02;
    source.connect(voice.gain);
    source.onended = () => source.disconnect();
    source.start(t + 0.005);
  }

  /**
   * Rain falling into water round `around`: single splashes where drops land nearby, over a soft
   * bed placed amid that water. `rain` 0..1; `water` gives the surface height, or null on land.
   */
  public rainOnWater(dt: number, around: SoundPos, rain: number, water: (x: number, z: number) => number | null): void {
    const ctx = audioEngine.context;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (rain > 0.03) {
      this.owed = Math.min(this.owed + dt * RAIN_TRIES * rain, 4);
      for (; this.owed >= 1; this.owed--) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * RAIN_RADIUS;
        const x = around.x + Math.cos(a) * r, z = around.z + Math.sin(a) * r;
        const y = water(x, z);
        this.share += ((y === null ? 0 : 1) - this.share) * 0.04;
        if (y === null) continue;
        this.centre.x += (x - this.centre.x) * 0.15;
        this.centre.y = y;
        this.centre.z += (z - this.centre.z) * 0.15;
        // Raindrops are lighter than the gobs off a roof
        this.drop({ x, y, z }, 'water', 0.7, 1.05);
      }
    } else {
      this.share = 0;
    }
    const level = audioEngine.isUnderwater ? 0 : BED_VOLUME * rain * Math.min(1, this.share * 2);
    if (level > 0.002) {
      if (!this.bed) this.bed = this.startBed(ctx);
      if (!this.bed) return;
      audioEngine.setPannerPos(this.bed.panner, this.centre);
      this.bed.gain.gain.setTargetAtTime(level, t, 0.4);
    } else if (this.bed) {
      const { source, gain, panner } = this.bed;
      this.bed = null;
      gain.gain.setTargetAtTime(0, t, 0.3);
      source.onended = () => panner.disconnect();
      source.stop(t + 1.5);
    }
  }

  private startBed(ctx: AudioContext) {
    const panner = audioEngine.createPanner(this.centre, 6, 30, 'ambient', true);
    if (!panner) return null;
    if (!this.bedBuffer) {
      const samples = renderRainBed();
      this.bedBuffer = ctx.createBuffer(1, samples.length, DRIP_RATE);
      this.bedBuffer.getChannelData(0).set(samples);
    }
    const source = ctx.createBufferSource();
    source.buffer = this.bedBuffer;
    source.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(panner);
    source.start();
    return { source, gain, panner };
  }

  /**
   * Patter under wet trees. `wetness` 0..1 is how much water the leaves still hold; `land` tells
   * what lies under a point.
   */
  public trees(trees: readonly DripTree[], wetness: number, land: (x: number, z: number) => { y: number; surface: DripSurface }): void {
    const ctx = audioEngine.context;
    if (!ctx || wetness < 0.03 || trees.length === 0) return;
    const t = ctx.currentTime;
    if (t < this.nextTree) return;
    const count = Math.min(trees.length, MAX_TREES);
    // Irregular (Poisson) gaps, thinning out as the leaves dry
    const perSecond = count * 0.6 * wetness * wetness;
    this.nextTree = t + Math.min(6, -Math.log(1 - Math.random()) / perSecond);
    const tree = trees[Math.floor(Math.random() * trees.length)];
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * tree.radius;
    const x = tree.x + Math.cos(a) * r, z = tree.z + Math.sin(a) * r;
    const { y, surface } = land(x, z);
    this.drop({ x, y, z }, surface, 0.8);
  }

  private pool(ctx: AudioContext): Voice[] | null {
    if (this.voices) return this.voices;
    const voices: Voice[] = [];
    for (let i = 0; i < VOICES; i++) {
      const panner = audioEngine.createPanner({ x: 0, y: -1000, z: 0 }, REF, RANGE, 'ambient', true);
      if (!panner) return null;
      const gain = ctx.createGain();
      gain.connect(panner);
      voices.push({ panner, gain, busyUntil: 0 });
    }
    return (this.voices = voices);
  }

  private take(ctx: AudioContext, surface: DripSurface, variant: number): AudioBuffer {
    const key = `${surface}${variant}`;
    let buffer = this.takes.get(key);
    if (!buffer) {
      const samples = renderDrip(surface, variant);
      buffer = ctx.createBuffer(1, samples.length, DRIP_RATE);
      buffer.getChannelData(0).set(samples);
      this.takes.set(key, buffer);
    }
    return buffer;
  }
}

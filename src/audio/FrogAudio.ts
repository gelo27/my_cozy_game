import * as THREE from 'three';
import { audioEngine } from './AudioEngine';
import { FROG_RATE, renderFrog, type FrogKind } from './FrogSynth';
import { createSinger, startle, stepChorus, type Call, type Singer } from './FrogChorus';

/** What the frog chorus reads each frame. */
export interface FrogState {
  listener: THREE.Vector3;
  /** The player's feet: a frog stepped close to falls silent. */
  player: THREE.Vector3;
  /** 0..1 how much frogs want to sing (night, season, weather, not underground). */
  level: number;
  underRoof: boolean;
  /** Water surface height where a frog could sit (shallow, still, fresh, not frozen), else null. */
  habitat: (x: number, z: number) => number | null;
}

/** At most this many frogs sound at once; each is one panner and, while calling, one buffer. */
const FROGS = 7;
/** Frogs are heard from this far (m), at full loudness within FROG_REF. */
const RANGE = 70;
const REF = 5;
/** New frogs are looked for within this radius (m), this many random spots per search. */
const SEARCH = 48;
const SAMPLES = 48;
/** Walking this close (m) to a frog silences it. */
const SHY = 4.5;

const VOLUME: Record<FrogKind, number> = { marsh: 0.19, tree: 0.14, toad: 0.12 };
/** Which species takes which place in the chorus. */
const ROSTER: FrogKind[] = ['marsh', 'toad', 'marsh', 'tree', 'marsh', 'toad', 'tree'];

interface Frog extends Singer {
  pos: THREE.Vector3;
  /** Its own voice: a bigger frog is deeper. */
  pitch: number;
  gain: GainNode;
  muffle: BiquadFilterNode;
  panner: PannerNode;
}

/**
 * A night chorus on still fresh water: frogs sit at fixed spots in the shallows around the
 * listener; when each one calls is decided by FrogChorus. By day, away from water or in winter nothing exists and nothing runs.
 */
export class FrogAudio {
  private readonly frogs: (Frog | null)[] = new Array(FROGS).fill(null);
  private readonly takes = new Map<string, AudioBuffer>();
  private searchTimer = 0;
  private readonly last = new THREE.Vector3();

  public update(s: FrogState, dt: number): void {
    const ctx = audioEngine.context;
    if (!ctx) return;
    const t = ctx.currentTime;
    const moved = this.last.distanceToSquared(s.player) > (dt * 0.6) ** 2;
    this.last.copy(s.player);
    const on = s.level > 0.05;

    this.searchTimer -= dt;
    if (this.searchTimer <= 0) {
      this.searchTimer = 0.7;
      this.release(s, on);
      if (on) this.settle(ctx, s);
    }
    if (!on) return;

    if (moved) {
      for (const f of this.frogs) {
        if (!f || t < f.scaredUntil) continue;
        const dx = f.pos.x - s.player.x, dz = f.pos.z - s.player.z;
        if (dx * dx + dz * dz >= SHY * SHY || Math.abs(f.pos.y - s.player.y) >= 3) continue;
        // Cut the call short
        f.gain.gain.setTargetAtTime(0, t, 0.02);
        startle(this.frogs, f, t, Math.random);
      }
    }
    stepChorus(this.frogs, t, s.level, Math.random, (f, call) => this.sound(ctx, f as Frog, s, call, t + 0.03));
  }

  /** Frees the frogs left behind, on water that is gone, or all of them when the night is over. */
  private release(s: FrogState, on: boolean): void {
    for (let i = 0; i < FROGS; i++) {
      const f = this.frogs[i];
      if (!f) continue;
      if (on && f.pos.distanceToSquared(s.listener) < RANGE * RANGE && s.habitat(f.pos.x, f.pos.z) !== null) continue;
      const t = audioEngine.context!.currentTime;
      f.gain.gain.setTargetAtTime(0, t, 0.1);
      const { panner } = f;
      window.setTimeout(() => panner.disconnect(), 600);
      this.frogs[i] = null;
    }
  }

  /** Fills free places with frogs on suitable water nearby, spread a little apart. */
  private settle(ctx: AudioContext, s: FrogState): void {
    let free = this.frogs.indexOf(null);
    for (let i = 0; i < SAMPLES && free >= 0; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * (SEARCH - 3);
      const x = s.listener.x + Math.cos(a) * r, z = s.listener.z + Math.sin(a) * r;
      const y = s.habitat(x, z);
      if (y === null) continue;
      if (this.frogs.some((f) => f && (f.pos.x - x) ** 2 + (f.pos.z - z) ** 2 < 9)) continue;
      const kind = ROSTER[free];
      const panner = audioEngine.createPanner({ x, y: y + 0.1, z }, REF, RANGE, 'ambient', true);
      if (!panner) return;
      const gain = ctx.createGain();
      const muffle = ctx.createBiquadFilter();
      muffle.type = 'lowpass';
      muffle.Q.value = 0.5;
      gain.connect(muffle).connect(panner);
      this.frogs[free] = {
        ...createSinger(kind, x, z, ctx.currentTime, Math.random),
        gain, muffle, panner,
        pos: new THREE.Vector3(x, y + 0.1, z),
        pitch: 0.86 + Math.random() * 0.26,
      };
      free = this.frogs.indexOf(null);
    }
  }

  /** Sounds one call; returns its length (s). */
  private sound(ctx: AudioContext, f: Frog, s: FrogState, call: Call, at: number): number {
    const source = ctx.createBufferSource();
    source.buffer = this.take(ctx, f.kind, call.variant);
    source.playbackRate.value = f.pitch * (0.975 + Math.random() * 0.05);
    // Far frogs lose their highs to the air and the reeds
    const d = f.pos.distanceTo(s.listener);
    f.muffle.frequency.setValueAtTime(s.underRoof ? 900 : Math.max(1600, 9000 * Math.exp(-d / 40)), at);
    f.gain.gain.cancelScheduledValues(at);
    f.gain.gain.setValueAtTime(VOLUME[f.kind] * call.volume * s.level * (s.underRoof ? 0.3 : 1), at);
    source.connect(f.gain);
    source.onended = () => source.disconnect();
    source.start(at);
    return source.buffer.duration / source.playbackRate.value;
  }

  /** A take, rendered the first time it is needed (a few ms once, then shared by all frogs). */
  private take(ctx: AudioContext, kind: FrogKind, variant: number): AudioBuffer {
    const key = `${kind}${variant}`;
    let buffer = this.takes.get(key);
    if (!buffer) {
      const samples = renderFrog(kind, variant);
      buffer = ctx.createBuffer(1, samples.length, FROG_RATE);
      buffer.getChannelData(0).set(samples);
      this.takes.set(key, buffer);
    }
    return buffer;
  }
}

/** Four exhaust pulses per two crank revolutions. Unequal pulses add the
 * quieter half-orders between firing harmonics without extra oscillators. */
function exhaust(ctx: BaseAudioContext): PeriodicWave {
  const real = new Float32Array(81);
  const imag = new Float32Array(real.length);
  const strength = [1, 0.76, 0.93, 0.82];
  for (let i = 1; i < real.length; i++) {
    const h = i / 4;
    const amplitude = Math.min(1, h) / (1 + 0.12 * h * h);
    for (let j = 0; j < 4; j++) {
      const phase = 2 * Math.PI * h * j + 0.035 * h * h;
      real[i] += amplitude * strength[j] * Math.sin(phase);
      imag[i] += amplitude * strength[j] * Math.cos(phase);
    }
  }
  return ctx.createPeriodicWave(real, imag);
}

export class CarEngine {
  readonly motor: OscillatorNode;
  readonly air: AudioBufferSourceNode;
  readonly gain: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly airLevel: GainNode;
  private gear = 1;
  private shiftUntil = 0;
  private lastUpdate = -Infinity;

  constructor(ctx: BaseAudioContext, readonly panner: PannerNode, noise: AudioBuffer) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(panner);
    this.motor = ctx.createOscillator();
    this.motor.setPeriodicWave(exhaust(ctx));
    this.motor.frequency.value = 850 / 120;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 240;
    this.tone.Q.value = -3;
    this.motor.connect(this.tone).connect(this.gain);

    // Intake and rolling noise share the existing ambient buffer.
    this.air = ctx.createBufferSource();
    this.air.buffer = noise;
    this.air.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 760;
    band.Q.value = 0.65;
    this.airLevel = ctx.createGain();
    this.airLevel.gain.value = 0;
    this.air.connect(band).connect(this.airLevel).connect(this.gain);
    this.motor.start();
    this.air.start(0, Math.random() * noise.duration);
  }

  update(t: number, speed: number, load: number, reverse: boolean): void {
    // AudioParam smoothing runs on the audio thread between control ticks.
    if (t - this.lastUpdate < 1 / 30) return;
    this.lastUpdate = t;
    const previous = this.gear;
    // Separate up/down thresholds prevent hunting near a shift point.
    if (reverse || speed < 12) this.gear = 1;
    else if (speed >= 35) this.gear = 3;
    else if (speed >= 18 && this.gear === 1 || speed < 27 && this.gear === 3) this.gear = 2;
    if (this.gear > previous) this.shiftUntil = t + 0.16;
    const shifting = t < this.shiftUntil;
    const power = shifting ? 0 : load;
    const ratio = reverse ? 170 : this.gear === 1 ? 183 : this.gear === 2 ? 100 : 67;
    const idle = 850 + 24 * Math.sin(t * 9) + 13 * Math.sin(t * 15.7);
    const rpm = Math.min(4300, Math.max(idle + power * 940, speed * ratio + power * 210));
    const rev = (rpm - 800) / 3500;
    this.motor.frequency.setTargetAtTime(rpm / 120, t, shifting ? 0.065 : power ? 0.1 : 0.17);
    this.tone.frequency.setTargetAtTime(240 + 530 * rev + 720 * power, t, 0.07);
    this.airLevel.gain.setTargetAtTime(0.14 + 0.44 * power + 0.85 * Math.min(1, speed / 55), t, 0.1);
    this.gain.gain.setTargetAtTime(0.055 + 0.048 * rev + 0.051 * power, t, 0.065);
  }
}

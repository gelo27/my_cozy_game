export type FireworkSound = 'lift' | 'chrysanthemum' | 'willow';

const RATE = 24000;
const TAU = 2 * Math.PI;

function whistle(data: Float32Array, pitch: number, random: () => number) {
  let phase = 0, flutter = 0, air = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    const noise = 2 * random() - 1;
    flutter += (noise - flutter) * 0.016;
    air += (noise - air) * 0.56;
    // The second harmonic gives way to the third while the motor loses pressure.
    const fundamental = 1635 - 905 * t + 299 * t * t;
    phase += TAU / RATE * pitch * (fundamental + 145 * flutter + 8 * Math.sin(63 * t));
    const change = Math.min(1, Math.max(0, (t - 0.14) / 0.18));
    const swell = 0.86 + 0.15 * Math.cos(20 * t);
    const envelope = Math.min(1, i / 120) * Math.exp(-12 * Math.max(0, t - 0.74));
    const tone = (0.22 - 0.205 * change) * Math.sin(2 * phase)
      + (0.12 + 0.20 * change) * Math.sin(3 * phase)
      + 0.063 * ((1 - change) * Math.sin(4 * phase) + change * Math.sin(6 * phase));
    data[i] = envelope * (swell * tone + 0.14 * air + 0.09 * noise);
    // A short, diffuse return preserves the earlier pitch behind the falling whistle.
    if (i >= 1176) data[i] += 0.24 * data[i - 1176] + 0.15 * data[i - 691];
  }
}

function burst(data: Float32Array, pitch: number, random: () => number) {
  // One pressure front with a continuous diffuse tail.
  const frequency = pitch * (185 + random() * 95);
  let phase = 0, low = 0, mid = 0, air = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / RATE;
    const noise = 2 * random() - 1;
    air += (noise - air) * 0.78;
    mid += (air - mid) * 0.21;
    low += (mid - low) * 0.055;
    phase += TAU / RATE * frequency * (0.58 + 0.8 * Math.exp(-t * 84));
    const crack = (air - mid) * 2.2 * Math.exp(-t * 82);
    const thump = (Math.sin(phase) * 0.63 + mid * 2.8) * Math.exp(-t * 36);
    const returnNoise = (low * 0.8 + mid * 0.16) * Math.exp(-6.5 * i / data.length);
    data[i] = Math.min(1, i / 12) * (crack + thump + returnNoise);
  }
}

export function renderFireworkSound(kind: FireworkSound, index: number) {
  const lift = kind === 'lift';
  const willow = kind === 'willow';
  // The lift buffer is stretched to the actual flight (1.11–1.24 s for the presets).
  const duration = lift ? 1.17 : willow ? 1.45 : 1.2;
  const data = new Float32Array(Math.round(duration * RATE));
  let seed = (index + 1) * 17389 + kind.length;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const pitch = 0.97 + random() * 0.06;
  if (lift) whistle(data, pitch, random);
  else burst(data, pitch, random);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.tanh(data[i]) * Math.min(1, (data.length - 1 - i) / (0.025 * RATE));
  }
  return { data, rate: RATE };
}

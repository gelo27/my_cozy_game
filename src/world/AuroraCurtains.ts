import * as THREE from 'three';

// Coordinates on the plane one unit in front of the viewer facing the aurora.
export const AURORA_VIEW_SPAN = 1.6;
export const AURORA_HEIGHT = 1.6;
const WIDTH = 384;
const HEIGHT = 192;
type Fold = [x: number, base: number, thickness: number, brightness: number];

let texture: THREE.DataTexture | undefined;
let bakedSeed = -1;

function curtains(seed: number): Fold[][] {
  let state = seed;
  const jitter = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return seed === 0 ? 0 : state / 0x80000000 - 1;
  };
  const mirror = jitter() < 0 ? -1 : 1;
  // Follow each ribbon from its distant, dim tail through two turns to the foreground.
  const paths: Fold[][] = [
    [[-0.59, 0.075, 0.055, 0], [-0.19, 0.17, 0.067, 0.35],
     [-0.55, 0.34, 0.118, 0.84], [1.36, 1.27, 0.34, 0]],
    [[-0.12, 0.074, 0.042, 0], [0.16, 0.16, 0.05, 0.26],
     [-0.025, 0.29, 0.097, 0.85], [0.62, 0.46, 0.155, 0.74],
     [0.49, 0.36, 0.13, 0.26], [1.32, 0.27, 0.17, 0]],
  ];
  for (const path of paths) {
    const shift = jitter() * 0.11;
    const scale = 1 + jitter() * 0.22;
    for (const point of path) {
      point[0] = mirror * (point[0] + shift + jitter() * 0.05);
      point[1] *= scale;
      point[2] *= 1 + jitter() * 0.18;
    }
  }
  return paths;
}

function paintSpan(data: Uint8Array, a: Fold, b: Fold) {
  const dx = WIDTH / (2 * AURORA_VIEW_SPAN);
  const dy = HEIGHT / AURORA_HEIGHT;
  // Trace the fold in path order, including its vertical tangent at each turn.
  // Overlapping elliptical footprints let the light wrap around the outside.
  const length = Math.hypot((b[0] - a[0]) * dx, (b[1] - a[1]) * dy);
  const steps = Math.ceil(length / (0.16 * Math.min(a[2], b[2]) * dx));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const ease = t * t * (3 - 2 * t);
    const cx = WIDTH / 2 + THREE.MathUtils.lerp(a[0], b[0], ease) * dx - 0.5;
    const width = THREE.MathUtils.lerp(a[2], b[2], ease);
    // Sweep farther vertically near the tips of the short curls.
    const rise = a[3] === 0
      ? t * t * t
      : t + (t - ease) * Math.min(1.25, 0.42 / Math.abs(b[0] - a[0]));
    const cy = (THREE.MathUtils.lerp(a[1], b[1], rise) + 0.37 * width) * dy - 0.5;
    const gain = 255 * THREE.MathUtils.lerp(a[3], b[3], ease);
    const rx = width * dx * 0.74;
    const ry = width * dy;
    const left = Math.max(0, Math.ceil(cx - rx));
    const right = Math.min(WIDTH - 1, Math.floor(cx + rx));
    const bottom = Math.max(0, Math.ceil(cy - ry));
    const top = Math.min(HEIGHT - 1, Math.floor(cy + 2.6 * ry));
    for (let y = bottom; y <= top; y++) {
      const h = (y - cy) / ry;
      const coreY = h / (h < 0 ? 0.82 : 1.3);
      const veilY = h / (h < 0 ? 0.82 : 2.6);
      const brightness = gain * (1 - THREE.MathUtils.smoothstep(y, HEIGHT * 0.8, HEIGHT - 1));
      for (let x = left; x <= right; x++) {
        const r = (x - cx) / rx;
        const veil = 1 - r * r - veilY * veilY;
        if (veil <= 0) continue;
        const core = 1 - r * r - coreY * coreY;
        const i = (y * WIDTH + x) * 2;
        // Peak intensity stays independent of sample density near the turns.
        if (core > 0) data[i] = Math.max(data[i], (brightness * core * core + 0.5) | 0);
        data[i + 1] = Math.max(data[i + 1], (brightness * veil * veil + 0.5) | 0);
      }
    }
  }
}

export function auroraCurtainLookup(seed: number): THREE.DataTexture {
  if (texture && bakedSeed === seed) return texture;
  if (!texture) {
    texture = new THREE.DataTexture(new Uint8Array(WIDTH * HEIGHT * 2), WIDTH, HEIGHT, THREE.RGFormat);
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
  }
  const pixels = texture.image.data as Uint8Array;
  pixels.fill(0);
  for (const path of curtains(seed)) {
    for (let i = 1; i < path.length; i++) paintSpan(pixels, path[i - 1], path[i]);
  }
  texture.needsUpdate = true;
  bakedSeed = seed;
  return texture;
}

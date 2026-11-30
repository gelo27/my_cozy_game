import * as THREE from 'three';

export const AURORA_VIEW_SPAN = 2.15;
export const AURORA_MOBILE_ROWS = 3;
export const AURORA_ROWS = AURORA_MOBILE_ROWS * 2;
const SIZE = 384;
const FEATHER = 0.078;
const STEPS = 64;

interface Point {
  angle: number;
  depth: number;
  distance: number;
}

let texture: THREE.DataTexture | undefined;
let bakedSeed = -1;

function generateBranches(seed: number) {
  let state = (Math.imul(seed, 0x9e3779b9) ^ 0x1e3779b9) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const mirror = random() < 0.5 || seed === 0 ? -1 : 1;
  const turn = 0.31 + random() * 0.44;
  const curl = 0.36 + random() * 0.31;
  return [0, 1].flatMap((index) => {
    // The companion follows the same sweep, with a staggered turn and elevation.
    const offset = index * 0.29 + (random() - 0.5) * 0.14;
    const anchors = [-2.02 + index * 0.24, turn + offset,
      turn - curl + offset, 1.36 + random() * 0.53];
    const near = 1.35 + index * 0.10 + random() * 0.18;
    const far = 7.3 + index * 0.35 + random() * 1.5;
    const depthPower = 0.96 + random() * 0.38;
    const altitude = 0.95 + index * 0.86 + random() * 0.12;
    const phase = random() * Math.PI * 2;
    const rows: Point[][] = [];
    let previous: Point | undefined;
    let length = 0;

    // Each row is monotone in azimuth. At a turn, both rows meet at the
    // same distance and tangent, then return separate hits along the same ray.
    for (let branch = 0; branch < AURORA_MOBILE_ROWS; branch++) {
      const row: Point[] = [];
      for (let step = 0; step <= STEPS; step++) {
        const t = step / STEPS;
        const progress = (branch + t) / AURORA_MOBILE_ROWS;
        const ease = THREE.MathUtils.smoothstep(t, 0, 1);
        const angle = mirror * THREE.MathUtils.lerp(anchors[branch], anchors[branch + 1], ease);
        const depth = THREE.MathUtils.lerp(near, far, progress ** depthPower);
        if (previous) {
          length += Math.hypot(angle * depth - previous.angle * previous.depth, depth - previous.depth);
        }
        previous = { angle, depth, distance: length };
        row.push(previous);
      }
      rows.push(row[0].angle < row[STEPS].angle ? row : row.reverse());
    }
    return rows.map((hits) => ({ hits, length, altitude, phase, strength: index === 0 ? 1 : 0.68 }));
  });
}

export function auroraCurtainLookup(seed: number): THREE.DataTexture {
  if (texture && bakedSeed === seed) return texture;
  if (!texture) {
    const data = new Uint16Array(SIZE * AURORA_ROWS * 4);
    texture = new THREE.DataTexture(data, SIZE, AURORA_ROWS, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
  }
  const pixels = texture.image.data as Uint16Array;
  pixels.fill(0);
  const rows = generateBranches(seed);
  const half = THREE.DataUtils.toHalfFloat;

  for (const [row, { hits, length, altitude, phase, strength }] of rows.entries()) {
    const min = hits[0].angle;
    const max = hits[hits.length - 1].angle;
    let segment = 0;
    for (let i = 0; i < SIZE; i++) {
      const angle = ((i + 0.5) / SIZE * 2 - 1) * AURORA_VIEW_SPAN;
      const coverage = 1 - THREE.MathUtils.smoothstep(Math.max(min - angle, angle - max, 0), 0, FEATHER);
      if (coverage === 0) continue;
      while (segment < hits.length - 2 && hits[segment + 1].angle < angle) segment++;
      const a = hits[segment];
      const b = hits[segment + 1];
      const t = THREE.MathUtils.clamp((angle - a.angle) / Math.max(1e-6, b.angle - a.angle), 0, 1);
      // Interpolate the intersection of the ray with the segment in perspective.
      const inverseDepth = THREE.MathUtils.lerp(1 / a.depth, 1 / b.depth, t);
      const along = THREE.MathUtils.lerp(a.distance / a.depth, b.distance / b.depth, t) / inverseDepth;
      const ends = THREE.MathUtils.smoothstep(Math.min(along, length - along), 0, 1.3);
      const patches = Math.sin(along * 0.52 + phase) + 0.36 * Math.sin(along * 1.1 - phase);
      const brightness = THREE.MathUtils.lerp(0.72, 1, THREE.MathUtils.smoothstep(patches, -0.7, 0.75));
      const offset = (row * SIZE + i) * 4;
      pixels[offset] = half(inverseDepth);
      pixels[offset + 1] = half(along);
      pixels[offset + 2] = half(coverage * ends * brightness * strength);
      pixels[offset + 3] = half(altitude + 0.08 * Math.sin(along * 0.53 + phase));
    }
  }

  texture.needsUpdate = true;
  bakedSeed = seed;
  return texture;
}

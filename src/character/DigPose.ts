/**
 * The shovel stroke, keyed after Muybridge's "A man digging with a shovel" (1887): the shovel is
 * raised upright with the top hand high, driven in with the body's weight, levered back, and the
 * soil thrown to the side with a turn of the whole body.
 */

/** Seconds one stroke takes, when the blade bites into the soil and when the soil leaves it. */
export const DIG_DURATION = 1.35;
export const DIG_IMPACT = 0.4;
export const DIG_TOSS = 0.93;

/** How far (m) the lower hand slides down the shaft from where it carries the shovel. */
export const DIG_HAND_SLIDE = 0.1;
/** From the lower hand up the shaft to the T-handle, where the other hand is (m). */
export const DIG_TOP_HAND = 0.29;

/** A moment of the stroke, in the character's own frame (metres; +Z ahead, soles at y ≈ -0.75). */
export interface DigPose {
  /** Torso pitch and twist (rad, + turns towards +X). */
  lean: number;
  twist: number;
  /** Shift of the hips: down into the knees, and the weight between the feet. */
  drop: number;
  shift: number;
  /** The lower hand. */
  x: number;
  y: number;
  z: number;
  /** The shaft's angle below the horizon and its turn to the side (rad). */
  pitch: number;
  yaw: number;
  /** 0..1: the back foot comes off the ground behind, following the throw. */
  heel: number;
}

const FIELDS = ['lean', 'twist', 'drop', 'shift', 'x', 'y', 'z', 'pitch', 'yaw', 'heel'] as const;

const READY = [0.15, 0, -0.03, 0, -0.12, -0.08, 0.38, 0.9, -0.1, 0];
/** Time (0..1), then the values in the order of FIELDS. It ends where it began. */
const KEYS: [number, number[]][] = [
  [0.0, READY],
  [0.18, [-0.06, 0.1, 0.0, -0.05, -0.12, 0.01, 0.42, 1.36, 0, 0]],
  [DIG_IMPACT / DIG_DURATION, [0.35, 0.05, -0.04, 0.06, -0.08, -0.21, 0.44, 1.36, 0, 0]],
  [0.38, [0.42, 0.05, -0.07, 0.07, -0.08, -0.25, 0.45, 1.3, 0, 0]],
  [0.51, [0.26, 0.05, -0.07, -0.03, -0.14, -0.25, 0.42, 0.95, -0.25, 0]],
  [0.58, [0.2, -0.12, -0.05, -0.03, -0.18, -0.16, 0.41, 0.48, -0.65, 0.1]],
  [0.69, [0.08, -0.55, 0.0, 0.05, -0.3, 0.04, 0.35, -0.15, -1.1, 1]],
  [0.76, [0.06, -0.62, 0.0, 0.05, -0.3, 0.07, 0.34, -0.28, -1.25, 0.8]],
  [1.0, READY],
];

/** Slope at each key: smooth through the moves, level where a value turns around or holds. */
const SLOPES = KEYS.map(([, v], i) => v.map((_, n) => {
  if (i === 0 || i === KEYS.length - 1) return 0;
  const [t0, a] = KEYS[i - 1], [t1, b] = KEYS[i], [t2, c] = KEYS[i + 1];
  const s0 = (b[n] - a[n]) / (t1 - t0), s1 = (c[n] - b[n]) / (t2 - t1);
  return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1);
}));

/** The pose at `t` (0..1 of the stroke), written into `out`. */
export function sampleDigPose(t: number, out: DigPose): DigPose {
  let i = 1;
  while (i < KEYS.length - 1 && t > KEYS[i][0]) i++;
  const [t0, a] = KEYS[i - 1], [t1, b] = KEYS[i];
  const h = t1 - t0;
  const k = Math.min(1, Math.max(0, (t - t0) / h));
  const k2 = k * k, k3 = k2 * k;
  for (let n = 0; n < FIELDS.length; n++) {
    out[FIELDS[n]] = (2 * k3 - 3 * k2 + 1) * a[n] + (k3 - 2 * k2 + k) * h * SLOPES[i - 1][n]
      + (3 * k2 - 2 * k3) * b[n] + (k3 - k2) * h * SLOPES[i][n];
  }
  return out;
}

/** How much of the pose shows at `t`: eased in from the stance and back out into it. */
export function digPoseWeight(t: number): number {
  const smooth = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
  return smooth(t / 0.14) * smooth((1 - t) / 0.16);
}

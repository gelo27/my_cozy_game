import * as THREE from 'three';

/** Moving parts of a hairstyle, in hair-geometry space. */
export interface HairTailConfig {
  /** Rest centerline of the hanging tail, from the hair tie to the tip. */
  readonly nodes?: readonly [number, number, number][];
  /** Strands framing the face: separate mesh islands in front whose tips hang below this height. */
  readonly fringeBelow?: number;
  /**
   * Loose hair around the head instead of one separate tail: every vertex below the first node sways,
   * weighted by height, and the vertex shader keeps it from moving inwards. Nodes must be evenly spaced in height.
   */
  readonly loose?: boolean;
}

/** Segments of the simulated chain; the shader interpolates the bend between these nodes. */
export const HAIR_TAIL_SEGMENTS = 3;
/** Offsets handed to the shader: one per simulated chain node, then one shared by the front strands. */
export const HAIR_TAIL_OFFSETS = HAIR_TAIL_SEGMENTS + 1;
export const HAIR_TAIL_ATTRIBUTE = 'hairTailS';

export const HAIR_TAILS: Readonly<Record<string, HairTailConfig>> = {
  // High ponytail: rises from the tie, arcs back and hangs down the neck.
  Hair23: { fringeBelow: 1, nodes: [[0, 1.38, -0.38], [0, 1.45, -0.72], [0, 0.75, -0.73], [0, 0, -0.81]] },
  // Long waves: the whole lower half sways.
  Hair12: { loose: true, nodes: [[0, 0.85, -0.6], [0, 0.48, -0.65], [0, 0.11, -0.68], [0, -0.26, -0.72]] },
  // Half-up bun: the cap ends at 0.74, only the strands hanging below it sway.
  Hair22: { loose: true, nodes: [[0, 0.74, -0.6], [0, 0.52, -0.62], [0, 0.3, -0.64], [0, 0.08, -0.66]] },
  // Front strands only.
  Hair17: { fringeBelow: 1 },
  Hair19: { fringeBelow: 1 },
  Hair21: { fringeBelow: 0.5 },
};

/** Islands of the mesh whose centroid is this close to the chain belong to the tail (the tail and its tie). */
const ISLAND_RADIUS = 0.3;

/** Blender's baked occlusion darkens the tail where it rests near the head; a swinging tail keeps only a hint of it. */
const TAIL_LIGHT = 0.94;
const TAIL_OCCLUSION = 0.2;

/** Islands with more vertices are the scalp cap or a bang across the forehead, not a single strand. */
const FRINGE_MAX_VERTICES = 60;
/** A front strand this long (hair units) takes the full swing. */
const FRINGE_FULL_LENGTH = 0.8;

/** Geometry flag (`userData`) for hair that has a bendable tail; others compile the bend out of the shader. */
export const hasHairTail = (geometry: THREE.BufferGeometry | undefined) => !!geometry?.userData.hairTail;

/**
 * Splits the mesh into connected pieces and returns a lookup from vertex to piece id. Pieces that touch are
 * welded, so a strand and its separately modelled end cap count as one.
 */
export function hairIslands(geometry: THREE.BufferGeometry): (vertex: number) => number {
  const index = geometry.index!;
  const position = geometry.getAttribute('position');
  const point = new THREE.Vector3();
  const parent = Int32Array.from({ length: position.count }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < index.count; i += 3) {
    parent[root(index.getX(i))] = root(index.getX(i + 1));
    parent[root(index.getX(i))] = root(index.getX(i + 2));
  }

  const seen = new Map<string, number>();
  for (let i = 0; i < position.count; i++) {
    const key = point.fromBufferAttribute(position, i).toArray().map((v) => v.toFixed(3)).join();
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i); else parent[root(i)] = root(other);
  }
  return root;
}

/**
 * Adds the per-vertex `hairTailS` attribute to geometry with a tail: 0 for the static cap, rising to 1 at
 * the tip. Loose hair stores -weight and front strands -(2 + weight); negative values turn on the inward clamp in
 * the shader. Geometry without moving hair is left untouched.
 */
export function bakeHairTail(geometry: THREE.BufferGeometry, config?: HairTailConfig): void {
  const index = geometry.index;
  if (!config || !index || geometry.hasAttribute(HAIR_TAIL_ATTRIBUTE)) return;
  const position = geometry.getAttribute('position');
  const weights = new Float32Array(position.count);
  geometry.setAttribute(HAIR_TAIL_ATTRIBUTE, new THREE.BufferAttribute(weights, 1));
  geometry.userData.hairTail = true;

  const rest = config.nodes ?? [];
  if (config.loose) {
    const top = rest[0][1];
    const height = top - rest[rest.length - 1][1];
    for (let i = 0; i < position.count; i++) {
      weights[i] = -THREE.MathUtils.clamp((top - position.getY(i)) / height, 0, 1);
    }
    return;
  }

  const nodes = rest.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const point = new THREE.Vector3();
  const closest = new THREE.Vector3();
  const segment = new THREE.Vector3();
  const along = new THREE.Vector3();
  // Returns the chain parameter 0..1 of the nearest point and writes its distance to `distance[0]`.
  const distance = [Infinity];
  const project = (p: THREE.Vector3) => {
    let best = Infinity;
    let parameter = 0;
    for (let i = 0; i < nodes.length - 1; i++) {
      segment.subVectors(nodes[i + 1], nodes[i]);
      const f = THREE.MathUtils.clamp(along.subVectors(p, nodes[i]).dot(segment) / segment.lengthSq(), 0, 1);
      closest.copy(nodes[i]).addScaledVector(segment, f);
      const d = closest.distanceToSquared(p);
      if (d < best) { best = d; parameter = (i + f) / (nodes.length - 1); }
    }
    distance[0] = Math.sqrt(best);
    return parameter;
  };

  const root = hairIslands(geometry);
  const centroids = new Map<number, { sum: THREE.Vector3; count: number }>();
  for (let i = 0; i < position.count; i++) {
    const key = root(i);
    const entry = centroids.get(key) ?? { sum: new THREE.Vector3(), count: 0 };
    entry.sum.add(point.fromBufferAttribute(position, i));
    entry.count++;
    centroids.set(key, entry);
  }
  const tail = new Set<number>();
  for (const [key, { sum, count }] of centroids) {
    project(sum.divideScalar(count));
    if (distance[0] <= ISLAND_RADIUS) tail.add(key);
  }
  const color = geometry.getAttribute('color');
  const lift = (shade: number) => TAIL_LIGHT + (shade - TAIL_LIGHT) * TAIL_OCCLUSION;
  for (let i = 0; i < position.count; i++) {
    if (!tail.has(root(i))) continue;
    weights[i] = project(point.fromBufferAttribute(position, i));
    // Alpha above 1 marks the hair tie, which keeps its own color.
    if (color && !(color.itemSize > 3 && color.getW(i) > 1.5)) {
      color.setXYZ(i, lift(color.getX(i)), lift(color.getY(i)), lift(color.getZ(i)));
    }
  }

  if (config.fringeBelow === undefined) return;
  const strands = new Map<number, { top: number; bottom: number; tipZ: number }>();
  for (let i = 0; i < position.count; i++) {
    const key = root(i);
    if (tail.has(key)) continue;
    const y = position.getY(i);
    const strand = strands.get(key) ?? { top: -Infinity, bottom: Infinity, tipZ: 0 };
    strand.top = Math.max(strand.top, y);
    if (y < strand.bottom) { strand.bottom = y; strand.tipZ = position.getZ(i); }
    strands.set(key, strand);
  }
  for (let i = 0; i < position.count; i++) {
    const strand = strands.get(root(i));
    if (!strand || strand.bottom >= config.fringeBelow || strand.tipZ < 0) continue;
    const length = strand.top - strand.bottom;
    if (centroids.get(root(i))!.count > FRINGE_MAX_VERTICES) continue;
    const t = (strand.top - position.getY(i)) / length;
    // Roots stay on the scalp, and short strands swing less than long ones.
    weights[i] = -(2 + t * t * Math.min(1, length / FRINGE_FULL_LENGTH));
  }
}

const GRAVITY = 7;
const DAMPING = 2.4;
/** Rate the per-step spring and speed limits are tuned at; both scale with the step so motion matches at any fps. */
const REFERENCE_RATE = 60;
/** Spring back to the rest pose per node (1/s at the reference rate), stiffer near the tie so the root barely moves. */
const STIFFNESS = [11, 6, 3.5];
/** Loose hair rests on the neck and shoulders, so it is stiffer and swings less than a free tail. */
const LOOSE_STIFFNESS = [16, 10, 7];
const LOOSE_DAMPING = 6;
const LOOSE_MAX_OFFSET = 0.45;
/** Front strands share one damped spring at this point of the head. */
const FRINGE_REST = new THREE.Vector3(0, 0.6, 0.4);
const FRINGE_STIFFNESS = 9;
const FRINGE_DAMPING = 5;
const FRINGE_MAX_OFFSET = 0.28;
const MAX_STEP = 1 / 20;
/** Keeps nodes out of the head (box) and torso (slab) in hair-geometry space, with a little skin margin. */
const HEAD_MIN = new THREE.Vector3(-0.66, 0.2, -0.62);
const HEAD_MAX = new THREE.Vector3(0.66, 1.6, 0.62);
const BODY_X = 0.78;
const BODY_TOP = 0.3;
const BODY_Z = 0.5;
const MAX_OFFSET = 1.1;

/** Push of full storm wind (m/s^2). Loose hair and front strands are stiffer, so they need more to show it. */
const WIND_PUSH = 24;
const LOOSE_WIND = 1.8;
/** Weather wind shared by every head: strength 0..1 and whether a world point is out of it. */
let windStrength = 0;
let windSheltered: ((point: THREE.Vector3) => boolean) | undefined;

export function setHairWind(strength: number, sheltered?: (point: THREE.Vector3) => boolean): void {
  windStrength = THREE.MathUtils.clamp(strength, 0, 1);
  windSheltered = sheltered;
}

/**
 * Verlet chain for a hair tail. It simulates three nodes in world space (tie pinned to the head) and exposes
 * their displacement from the rest pose in hair space; the vertex shader bends the tail with those offsets,
 * so the cost per character is a handful of vector ops and no geometry is touched on the CPU.
 */
export class HairTail {
  /** Displacement of chain nodes 1..3, then of the front strands, from rest in hair-geometry space. */
  readonly offsets = Array.from({ length: HAIR_TAIL_OFFSETS }, () => new THREE.Vector3());
  private rest: THREE.Vector3[] = [];
  private readonly target = Array.from({ length: HAIR_TAIL_SEGMENTS + 1 }, () => new THREE.Vector3());
  private readonly position = Array.from({ length: HAIR_TAIL_SEGMENTS + 1 }, () => new THREE.Vector3());
  private readonly previous = Array.from({ length: HAIR_TAIL_SEGMENTS + 1 }, () => new THREE.Vector3());
  private readonly length = new Float32Array(HAIR_TAIL_SEGMENTS + 1);
  private readonly fringeTarget = new THREE.Vector3();
  private readonly fringe = new THREE.Vector3();
  private readonly fringePrevious = new THREE.Vector3();
  private readonly wind = new THREE.Vector3();
  /** 0 under a roof .. 1 in the open, eased so the wind does not switch on at a doorway. */
  private exposure = 0;
  private readonly inverse = new THREE.Matrix4();
  private readonly scratch = new THREE.Vector3();
  private config?: HairTailConfig;
  private active = false;
  private ready = false;
  /** Bend strength 0..1; ramps up after a restart so the tail eases in instead of popping. */
  private fade = 0;
  private last = 0;
  private lastStep = 0;

  get enabled() { return this.active; }

  configure(config: HairTailConfig | undefined) {
    if (config === this.config) return;
    this.config = config;
    this.active = !!config;
    this.rest = (config?.nodes ?? []).map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.ready = false;
    for (const offset of this.offsets) offset.set(0, 0, 0);
  }

  /** Far-away LOD: drop the swing and restart from the rest pose when the tail is simulated again. */
  sleep() {
    if (!this.ready) return;
    // Ease the swing out instead of snapping, then restart from rest.
    let size = 0;
    for (const offset of this.offsets) size = Math.max(size, offset.multiplyScalar(0.8).lengthSq());
    if (size > 1e-4) return;
    this.ready = false;
    for (const offset of this.offsets) offset.set(0, 0, 0);
  }

  /** Advances the chain to `now` (ms). Repeated calls within the same frame are ignored. */
  step(matrixWorld: THREE.Matrix4, now: number) {
    if (!this.active) return;
    const elapsed = (now - this.last) / 1000;
    if (this.ready && elapsed < 0.004) return;
    this.last = now;
    const { target, position, previous, rest, scratch, wind, fringe, fringePrevious, fringeTarget } = this;
    // Styles with front strands only have no chain.
    const count = rest.length;
    fringeTarget.copy(FRINGE_REST).applyMatrix4(matrixWorld);
    for (let i = 0; i < count; i++) target[i].copy(rest[i]).applyMatrix4(matrixWorld);

    if (!this.ready || elapsed > 0.5 || fringeTarget.distanceToSquared(fringe) > 4) {
      fringe.copy(fringeTarget);
      fringePrevious.copy(fringeTarget);
      this.exposure = windSheltered?.(fringeTarget) ? 0 : 1;
      for (let i = 0; i < count; i++) {
        position[i].copy(target[i]);
        previous[i].copy(target[i]);
        if (i > 0) this.length[i] = target[i].distanceTo(target[i - 1]);
      }
      this.ready = true;
      this.fade = 0;
      this.lastStep = 0;
      for (const offset of this.offsets) offset.set(0, 0, 0);
      return;
    }
    for (let i = 1; i < count; i++) this.length[i] = target[i].distanceTo(target[i - 1]);

    this.inverse.copy(matrixWorld).invert();
    const dt = Math.min(elapsed, MAX_STEP);
    this.fade = Math.min(1, this.fade + dt * 4);
    const substeps = dt > 1 / 45 ? 2 : 1;
    const h = dt / substeps;
    const loose = !!this.config?.loose;
    const damp = Math.exp(-(loose ? LOOSE_DAMPING : DAMPING) * h);
    // Verlet keeps velocity as a displacement per step, so rescale it when the step length changes.
    const carry = damp * (this.lastStep > 0 ? h / this.lastStep : 1);
    this.lastStep = h;
    const pace = h * REFERENCE_RATE;
    const stiffness = loose ? LOOSE_STIFFNESS : STIFFNESS;
    const maxOffset = loose ? LOOSE_MAX_OFFSET : MAX_OFFSET;
    this.blow(now / 1000, dt);
    const windScale = loose ? LOOSE_WIND : 1;
    if (count) for (let s = 0; s < substeps; s++) {
      position[0].copy(target[0]);
      previous[0].copy(target[0]);
      for (let i = 1; i < count; i++) {
        const p = position[i];
        const q = previous[i];
        const spring = (1 - Math.exp(-stiffness[i - 1] / REFERENCE_RATE)) * pace * pace;
        scratch.subVectors(p, q).multiplyScalar(s === 0 ? carry : damp);
        // A node never travels more than half a segment per reference step, which keeps hard turns and hitches stable.
        const speed = scratch.length();
        const limit = this.length[i] * (loose ? 1 : 0.5) * pace;
        if (speed > limit) scratch.multiplyScalar(limit / speed);
        q.copy(p);
        p.add(scratch);
        p.y -= GRAVITY * h * h;
        p.addScaledVector(wind, windScale * h * h);
        p.addScaledVector(scratch.subVectors(target[i], p), spring);
      }
      for (let iteration = 0; iteration < 2; iteration++) {
        for (let i = 1; i < count; i++) {
          scratch.subVectors(position[i], position[i - 1]);
          const distance = scratch.length();
          if (distance > 1e-6) position[i].copy(position[i - 1]).addScaledVector(scratch, this.length[i] / distance);
        }
        // One chain drives loose strands on all sides of the head; the shader collides them per vertex.
        if (!loose) for (let i = 1; i < count; i++) {
          scratch.copy(position[i]).applyMatrix4(this.inverse);
          if (this.collide(scratch)) position[i].copy(scratch).applyMatrix4(matrixWorld);
        }
      }
    }

    if (this.config?.fringeBelow !== undefined) {
      const fringeDamp = Math.exp(-FRINGE_DAMPING * h);
      const spring = (1 - Math.exp(-FRINGE_STIFFNESS / REFERENCE_RATE)) * pace * pace;
      for (let s = 0; s < substeps; s++) {
        scratch.subVectors(fringe, fringePrevious).multiplyScalar(fringeDamp * (s === 0 ? carry / damp : 1));
        fringePrevious.copy(fringe);
        fringe.add(scratch).addScaledVector(wind, LOOSE_WIND * h * h);
        fringe.addScaledVector(scratch.subVectors(fringeTarget, fringe), spring);
      }
      const offset = this.offsets[HAIR_TAIL_SEGMENTS].copy(fringe).applyMatrix4(this.inverse).sub(FRINGE_REST);
      const size = offset.length();
      if (size > 1e-6) offset.multiplyScalar(this.fade * FRINGE_MAX_OFFSET * Math.tanh(size / FRINGE_MAX_OFFSET) / size);
    } else {
      fringe.copy(fringeTarget);
    }

    for (let i = 1; i < count; i++) {
      const offset = this.offsets[i - 1].copy(position[i]).applyMatrix4(this.inverse).sub(rest[i]);
      const size = offset.length();
      // Loose hair saturates softly so it keeps moving at a run instead of sticking to the limit.
      if (loose && size > 1e-6) offset.multiplyScalar(maxOffset * Math.tanh(size / maxOffset) / size);
      else if (size > maxOffset) offset.setLength(maxOffset);
      if (this.fade < 1) offset.multiplyScalar(this.fade);
    }
  }

  /** Wind acceleration at this head: gusts roll across the world, so neighbours do not sway in step. */
  private blow(time: number, dt: number) {
    const { x, z } = this.fringeTarget;
    const open = windStrength > 0 && !windSheltered?.(this.fringeTarget);
    this.exposure += ((open ? 1 : 0) - this.exposure) * (1 - Math.exp(-dt * 3));
    const phase = x * 0.35 + z * 0.27;
    // Same heading as the weather wind on the flames, wandering slowly.
    const angle = 0.36 + Math.sin(time * 0.05) * 0.35;
    const push = WIND_PUSH * windStrength * this.exposure;
    const gust = push * (0.5 + 0.35 * Math.sin(time * 1.7 + phase) + 0.25 * Math.sin(time * 4.1 + phase * 2.3));
    const flutter = push * 0.3 * Math.sin(time * 2.9 + phase * 1.6);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    this.wind.set(c * gust - s * flutter, 0, s * gust + c * flutter);
  }

  /** Pushes a hair-space point out of the head and torso; returns whether it moved. */
  private collide(p: THREE.Vector3): boolean {
    let moved = false;
    if (p.x > HEAD_MIN.x && p.x < HEAD_MAX.x && p.y > HEAD_MIN.y && p.y < HEAD_MAX.y && p.z > HEAD_MIN.z && p.z < HEAD_MAX.z) {
      // Leave through the nearest face (no allocations).
      let depth = p.x - HEAD_MIN.x;
      let axis = 0;
      let value = HEAD_MIN.x;
      const consider = (d: number, a: number, v: number) => { if (d < depth) { depth = d; axis = a; value = v; } };
      consider(HEAD_MAX.x - p.x, 0, HEAD_MAX.x);
      consider(p.y - HEAD_MIN.y, 1, HEAD_MIN.y);
      consider(HEAD_MAX.y - p.y, 1, HEAD_MAX.y);
      consider(p.z - HEAD_MIN.z, 2, HEAD_MIN.z);
      consider(HEAD_MAX.z - p.z, 2, HEAD_MAX.z);
      if (axis === 0) p.x = value; else if (axis === 1) p.y = value; else p.z = value;
      moved = true;
    }
    if (p.y < BODY_TOP && Math.abs(p.x) < BODY_X && Math.abs(p.z) < BODY_Z) {
      p.z = p.z < 0 ? -BODY_Z : BODY_Z;
      moved = true;
    }
    return moved;
  }
}

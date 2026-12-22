import * as THREE from 'three';
import { HAIR_TAIL_ATTRIBUTE } from './HairTail';

/**
 * Tucks a hairstyle under a hat. The work is done once, when the hat is put on: hair above the rim is pressed
 * against the hat's lining, hair below it flares back to its own shape, and triangles nobody can see are dropped.
 * Rendering then costs less than the bare hairstyle, with no extra shader work.
 */

/** Directions sampled around the head: columns around it, rows from below the jaw to the crown. */
const COLUMNS = 96;
const ROWS = 60;
const LOWEST = -1.25;
const ROW_STEP = (Math.PI / 2 - LOWEST) / (ROWS - 1);
const COLUMN_STEP = (Math.PI * 2) / COLUMNS;
/** Middle of the head at rim height, in head space. */
const CENTER = new THREE.Vector3(0.01, 0.92, -0.02);

/** Hair keeps this far inside the lining. */
const LINING_GAP = 0.018;
/** Hair keeps at least this far outside the skin where it can be seen. */
const SKIN_GAP = 0.014;
/** Depth of the layer into which pressed hair is squeezed; strands keep their order in it. */
const PRESSED_DEPTH = 0.05;
/** The same for ponytails and braids, which stay round and sink their inner side into the head instead. */
const PRESSED_TAIL_DEPTH = 0.2;
/** The layer never gets thinner than this, or strands would flicker through each other. */
const MIN_DEPTH = 0.006;
/** How fast hair may widen again past the rim, per unit of distance from it. */
const FLARE = 1.1;
/** Parts of the hat further out than this are brims: they shade the hair but do not cover it. */
const BRIM_RADIUS = 0.85;
/** Triangles this many cells inside the rim are out of sight. */
const HIDDEN_CELLS = 3;
/** An edge is split where a straight one would miss the pressed shape by more than this. */
const BEND_TOLERANCE = 0.02;
/** Distance (rad around the head) from the rim at which a tail swings freely again. */
const SWING_FREE = 0.6;

/** What a hat leaves of the space around the head, by direction. */
export interface HatFit {
  /** Furthest distance from the head's middle that hair may reach. */
  readonly limit: Float32Array;
  /** Pressed hair stays outside this distance, just above the skin, so no bald patch shows at the rim. */
  readonly floor: Float32Array;
  /** Angular distance to the nearest covered direction; 0 under the hat. */
  readonly distance: Float32Array;
  readonly hidden: Uint8Array;
}

const cell = (row: number, column: number) => row * COLUMNS + (column + COLUMNS) % COLUMNS;

/** Distance from the head's middle to the first and the last surface in every sampled direction; Infinity where there is none. */
function castFromCenter(geometry: THREE.BufferGeometry): { inner: Float32Array; outer: Float32Array } {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const inner = new Float32Array(ROWS * COLUMNS).fill(Infinity);
  const outer = new Float32Array(ROWS * COLUMNS);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const bc = new THREE.Vector3();
  const ca = new THREE.Vector3();
  const directions = new Float32Array(ROWS * COLUMNS * 3);
  for (let row = 0; row < ROWS; row++) {
    const elevation = LOWEST + row * ROW_STEP;
    for (let column = 0; column < COLUMNS; column++) {
      const azimuth = column * COLUMN_STEP;
      directions.set([Math.cos(elevation) * Math.cos(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.sin(azimuth)],
        cell(row, column) * 3);
    }
  }
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i).sub(CENTER);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).sub(CENTER);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).sub(CENTER);
    normal.crossVectors(ab.subVectors(b, a), bc.subVectors(c, a));
    const plane = normal.dot(a);
    // A ray from the origin is inside the triangle when it lies on the same side of the three edge planes.
    ab.crossVectors(a, b);
    bc.crossVectors(b, c);
    ca.crossVectors(c, a);
    for (let k = 0; k < inner.length; k++) {
      const x = directions[k * 3];
      const y = directions[k * 3 + 1];
      const z = directions[k * 3 + 2];
      const u = ab.x * x + ab.y * y + ab.z * z;
      const v = bc.x * x + bc.y * y + bc.z * z;
      if (u * v < 0) continue;
      const w = ca.x * x + ca.y * y + ca.z * z;
      if (u * w < 0 || v * w < 0) continue;
      const slope = normal.x * x + normal.y * y + normal.z * z;
      if (Math.abs(slope) < 1e-9) continue;
      const distance = plane / slope;
      if (distance <= 1e-4) continue;
      if (distance < inner[k]) inner[k] = distance;
      if (distance > outer[k]) outer[k] = distance;
    }
  }
  for (let k = 0; k < outer.length; k++) outer[k] ||= Infinity;
  return { inner, outer };
}

/** Spreads values to neighbouring directions, growing by `growth(value)` per radian; keeps the smallest. */
function spread(field: Float32Array, growth: (value: number) => number): void {
  const relax = (row: number, column: number, fromRow: number, fromColumn: number) => {
    if (fromRow < 0 || fromRow >= ROWS) return;
    const from = field[cell(fromRow, fromColumn)];
    if (from === Infinity) return;
    const across = fromColumn === column ? 0 : COLUMN_STEP * Math.cos(LOWEST + row * ROW_STEP);
    const up = fromRow === row ? 0 : ROW_STEP;
    const value = from + growth(from) * Math.hypot(across, up);
    const k = cell(row, column);
    if (value < field[k]) field[k] = value;
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let row = 0; row < ROWS; row++) for (let column = 0; column < COLUMNS; column++) {
      relax(row, column, row, column - 1);
      for (let d = -1; d <= 1; d++) relax(row, column, row - 1, column + d);
    }
    for (let row = ROWS - 1; row >= 0; row--) for (let column = COLUMNS - 1; column >= 0; column--) {
      relax(row, column, row, column + 1);
      for (let d = -1; d <= 1; d++) relax(row, column, row + 1, column + d);
    }
  }
}

/** Measures the room under a hat. Both geometries are in head space. */
export function measureHat(hat: THREE.BufferGeometry, head: THREE.BufferGeometry): HatFit {
  const { inner: lining, outer: shell } = castFromCenter(hat);
  const { outer: skin } = castFromCenter(head);
  const limit = new Float32Array(lining.length);
  const distance = new Float32Array(lining.length);
  const floor = new Float32Array(lining.length);
  const hidden = new Uint8Array(lining.length);
  for (let row = 0; row < ROWS; row++) for (let column = 0; column < COLUMNS; column++) {
    // The smallest neighbour stands in for the cell, so blending between cells never reaches into the hat.
    let nearest = Infinity;
    let roof = Infinity;
    // The skin likewise takes its largest neighbour, so straight edges between vertices stay above it.
    let scalp = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (row + dr < 0 || row + dr >= ROWS) continue;
      const n = cell(row + dr, column + dc);
      nearest = Math.min(nearest, lining[n]);
      roof = Math.min(roof, shell[n]);
      if (skin[n] < Infinity) scalp = Math.max(scalp, skin[n]);
    }
    const k = cell(row, column);
    limit[k] = nearest - LINING_GAP;
    // Where the hat sits close to the skin, the hair runs halfway between that and the hat's outside.
    if (skin[k] < Infinity) floor[k] = Math.min(scalp + SKIN_GAP, Math.max(skin[k], (skin[k] + roof) / 2));
    distance[k] = lining[k] < BRIM_RADIUS ? 0 : Infinity;
    let inside = 1;
    for (let dr = -HIDDEN_CELLS; dr <= HIDDEN_CELLS && inside; dr++) for (let dc = -HIDDEN_CELLS; dc <= HIDDEN_CELLS; dc++) {
      // Rows run out at the crown, where every column meets.
      const r = Math.min(row + dr, ROWS - 1);
      if (r < 0 || !(lining[cell(r, column + dc)] < BRIM_RADIUS)) { inside = 0; break; }
    }
    hidden[k] = inside;
  }
  const room = limit.slice();
  spread(limit, (value) => value * FLARE);
  spread(distance, () => 1);
  for (let k = 0; k < limit.length; k++) limit[k] = Math.min(room[k], Math.max(limit[k], skin[k] === Infinity ? 0 : skin[k] + SKIN_GAP + PRESSED_DEPTH));
  return { limit, floor, distance, hidden };
}

/** Where a point lies in the grid of directions: its row and column (fractional) and distance from the middle. */
const place = { row: 0, column: 0, radius: 0 };
function locate(x: number, y: number, z: number) {
  const dx = x - CENTER.x;
  const dy = y - CENTER.y;
  const dz = z - CENTER.z;
  place.radius = Math.hypot(dx, dy, dz);
  place.row = THREE.MathUtils.clamp((Math.atan2(dy, Math.hypot(dx, dz)) - LOWEST) / ROW_STEP, 0, ROWS - 1);
  place.column = (Math.atan2(dz, dx) / COLUMN_STEP + COLUMNS) % COLUMNS;
  return place;
}

function sample(field: Float32Array): number {
  const row = Math.min(Math.floor(place.row), ROWS - 2);
  const column = Math.floor(place.column);
  const v = place.row - row;
  const u = place.column - column;
  const low = field[cell(row, column)] * (1 - u) + field[cell(row, column + 1)] * u;
  const high = field[cell(row + 1, column)] * (1 - u) + field[cell(row + 1, column + 1)] * u;
  // An unlimited corner leaves the point unlimited unless it has no weight.
  return Number.isNaN(low + high) ? Infinity : low * (1 - v) + high * v;
}

/** Returns a copy of the hairstyle shaped to fit under the hat. The caller disposes it. */
export function tuckHair(hair: THREE.BufferGeometry, fit: HatFit): THREE.BufferGeometry {
  const names = Object.keys(hair.attributes);
  const sizes = names.map((name) => hair.getAttribute(name).itemSize);
  const stride = sizes.reduce((sum, size) => sum + size, 0);
  const offsets = sizes.map((_, i) => sizes.slice(0, i).reduce((sum, size) => sum + size, 0));
  const P = offsets[names.indexOf('position')];
  const tail = names.indexOf(HAIR_TAIL_ATTRIBUTE);
  // Interleaved working copy: every new vertex is a plain average of two rows.
  const data: number[] = [];
  const source = hair.getAttribute('position').count;
  for (let i = 0; i < source; i++) {
    names.forEach((name, n) => {
      const attribute = hair.getAttribute(name);
      for (let c = 0; c < sizes[n]; c++) data.push(attribute.getComponent(i, c));
    });
  }
  /** Where each vertex ends up, three numbers apiece. */
  const pressed: number[] = [];
  const covered: boolean[] = [];
  const measure = (i: number) => {
    const p = i * stride + P;
    locate(data[p], data[p + 1], data[p + 2]);
    covered[i] = !!fit.hidden[cell(Math.round(place.row), Math.round(place.column))];
    // Positive weights mark separate tails; 2 is added for those beside the head.
    const weight = tail < 0 ? 0 : data[i * stride + offsets[tail]];
    const hanging = Math.min(1, Math.max(0, weight > 1.5 ? weight - 2 : weight) * 5);
    let start = sample(fit.limit) - PRESSED_DEPTH - (PRESSED_TAIL_DEPTH - PRESSED_DEPTH) * hanging;
    let depth = PRESSED_DEPTH + (PRESSED_TAIL_DEPTH - PRESSED_DEPTH) * hanging;
    const floor = sample(fit.floor);
    // Tails may sink in: the scalp hair behind them covers the skin.
    if (!hanging && start < floor) {
      depth = Math.max(start + depth - floor, MIN_DEPTH);
      start = floor;
    }
    const excess = place.radius - start;
    const scale = excess > 0 ? (start + depth * excess / (excess + depth)) / place.radius : 1;
    pressed[i * 3] = CENTER.x + (data[p] - CENTER.x) * scale;
    pressed[i * 3 + 1] = CENTER.y + (data[p + 1] - CENTER.y) * scale;
    pressed[i * 3 + 2] = CENTER.z + (data[p + 2] - CENTER.z) * scale;
  };
  for (let i = 0; i < source; i++) measure(i);

  let triangles: number[] = hair.index ? Array.from(hair.index.array) : Array.from({ length: source }, (_, i) => i);
  for (let pass = 0; pass < 4; pass++) {
    const middles = new Map<number, number>();
    const next: number[] = [];
    // Depends on the edge alone, so both triangles beside it agree and no gap opens.
    const split = (a: number, b: number): number => {
      if (covered[a] && covered[b]) return -1;
      const key = Math.min(a, b) * 1e6 + Math.max(a, b);
      let middle = middles.get(key);
      if (middle === undefined) {
        const fresh = data.length / stride;
        for (let c = 0; c < stride; c++) data.push((data[a * stride + c] + data[b * stride + c]) / 2);
        measure(fresh);
        const miss = Math.hypot(...[0, 1, 2].map((c) => pressed[fresh * 3 + c] - (pressed[a * 3 + c] + pressed[b * 3 + c]) / 2));
        middle = miss > BEND_TOLERANCE ? fresh : -1;
        if (middle < 0) data.length -= stride;
        middles.set(key, middle);
      }
      return middle;
    };
    for (let i = 0; i < triangles.length; i += 3) {
      let [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]];
      if (covered[a] && covered[b] && covered[c]) continue;
      let ab = split(a, b);
      let bc = split(b, c);
      let ca = split(c, a);
      const count = +(ab >= 0) + +(bc >= 0) + +(ca >= 0);
      if (count === 3) { next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca); continue; }
      if (count === 0) { next.push(a, b, c); continue; }
      // Turn the triangle until its first edge is split and, with two splits, its last one is whole.
      while (ab < 0 || (count === 2 && ca >= 0)) { [a, b, c] = [b, c, a]; [ab, bc, ca] = [bc, ca, ab]; }
      if (count === 1) next.push(a, ab, c, ab, b, c);
      else next.push(ab, b, bc, a, ab, bc, a, bc, c);
    }
    triangles = next;
  }

  const renumber = new Map<number, number>();
  const index: number[] = [];
  const kept: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    if (covered[triangles[i]] && covered[triangles[i + 1]] && covered[triangles[i + 2]]) continue;
    for (let c = 0; c < 3; c++) {
      const old = triangles[i + c];
      let fresh = renumber.get(old);
      if (fresh === undefined) { renumber.set(old, fresh = kept.length); kept.push(old); }
      index.push(fresh);
    }
  }
  for (const i of kept) {
    const p = i * stride + P;
    if (tail >= 0) {
      locate(data[p], data[p + 1], data[p + 2]);
      // Hair held by the hat stays put; the swing comes back below the rim.
      const free = THREE.MathUtils.smoothstep(sample(fit.distance), 0, SWING_FREE);
      const t = i * stride + offsets[tail];
      const weight = data[t];
      // Weights beyond 1.5 either way carry a mode in their whole part, see bakeHairTail.
      const mode = weight > 1.5 ? 2 : weight < -1.5 ? -2 : 0;
      data[t] = mode + (weight - mode) * free;
      for (let c = 1; c < 4; c++) data[t + c] *= free;
    }
    for (let c = 0; c < 3; c++) data[p + c] = pressed[i * 3 + c];
  }

  const result = new THREE.BufferGeometry();
  result.userData = { ...hair.userData };
  names.forEach((name, n) => {
    const array = new Float32Array(kept.length * sizes[n]);
    kept.forEach((old, i) => {
      for (let c = 0; c < sizes[n]; c++) array[i * sizes[n] + c] = data[old * stride + offsets[n] + c];
    });
    result.setAttribute(name, new THREE.BufferAttribute(array, sizes[n]));
  });
  result.setIndex(index);
  return result;
}

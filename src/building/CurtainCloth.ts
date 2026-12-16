import { MathUtils, Vector3 } from 'three';
import { CHARACTER_CONFIG } from '../config/constants';
import { WALL_THICKNESS, WINDOW_STOOL_DEPTH } from './config/BuildingConstants';

export const CLOTH_COLUMNS = 24;
export const CLOTH_ROWS = 8;
export const TIEBACK_TOP = 0.55;
export const TIEBACK_HEIGHT = 0.038;
// The cloth hangs on the -Z side. This plane clears the deepest interior trim and thus also the wall and glazing.
export const CURTAIN_PLANE_Z = -Math.max(WALL_THICKNESS / 2, WINDOW_STOOL_DEPTH) - 0.012;

const COLUMNS = 6;
const ROWS = 4;
const STRIDE = COLUMNS + 1;
const PANEL_NODES = STRIDE * (ROWS + 1);
const PANEL_VERTICES = (CLOTH_COLUMNS + 1) * (CLOTH_ROWS + 1);
const NODE_COUNT = 2 * PANEL_NODES;
const STEP = 1 / 60;
const MAX_STEPS = 3;
const STOP_AFTER = 1.4;
const RADIUS = CHARACTER_CONFIG.CAPSULE_RADIUS + 0.024;
const RADIUS_SQ = RADIUS * RADIUS;
const lerp = MathUtils.lerp;

/** Nearest-point queries in the unscaled local metres of a window. */
export class CurtainCapsule {
  public readonly center = new Vector3();
  public readonly halfAxis = new Vector3();
  private readonly separation = new Vector3();
  private inverseAxisLengthSq = 0;

  public setAxis(halfAxis: Vector3): void {
    this.halfAxis.copy(halfAxis);
    this.inverseAxisLengthSq = 1 / this.halfAxis.lengthSq();
  }

  public offsetFrom(x: number, y: number, z: number): Vector3 {
    const offset = this.separation.set(x, y, z).sub(this.center);
    const t = MathUtils.clamp(offset.dot(this.halfAxis) * this.inverseAxisLengthSq, -1, 1);
    return offset.addScaledVector(this.halfAxis, -t);
  }
}

const nodeVertices: number[] = [];
const links: [number, number][] = [];
for (let panel = 0; panel < 2; panel++) {
  for (let row = 0; row <= ROWS; row++) {
    for (let col = 0; col <= COLUMNS; col++) {
      const node = panel * PANEL_NODES + row * STRIDE + col;
      nodeVertices.push(panel * PANEL_VERTICES + row * (CLOTH_ROWS / ROWS) * (CLOTH_COLUMNS + 1) + col * (CLOTH_COLUMNS / COLUMNS));
      if (col < COLUMNS) links.push([node, node + 1]);
      if (row < ROWS) links.push([node, node + STRIDE]);
      if (row < ROWS && col < COLUMNS) links.push([node, node + STRIDE + 1], [node + 1, node + STRIDE]);
    }
  }
}

function makePins(italian: boolean): Uint8Array {
  const movable = new Uint8Array(NODE_COUNT).fill(1);
  for (let panel = 0; panel < 2; panel++) {
    const start = panel * PANEL_NODES;
    movable.fill(0, start, start + STRIDE);
    if (italian) movable[start + 2 * STRIDE + (panel === 0 ? 0 : COLUMNS)] = 0;
  }
  return movable;
}

const straightPins = makePins(false);
const italianPins = makePins(true);

interface Binding {
  topLeft: number;
  u: number;
  v: number;
}

const bindings: Binding[] = [];
for (const band of [false, true]) {
  for (let panel = 0; panel < 2; panel++) {
    const rows = band ? 1 : CLOTH_ROWS;
    for (let row = 0; row <= rows; row++) {
      const y = (band ? TIEBACK_TOP + row * TIEBACK_HEIGHT : row / rows) * ROWS;
      const top = Math.min(ROWS - 1, Math.floor(y));
      for (let col = 0; col <= CLOTH_COLUMNS; col++) {
        const x = col * COLUMNS / CLOTH_COLUMNS;
        const left = Math.min(COLUMNS - 1, Math.floor(x));
        bindings.push({ topLeft: (panel * PANEL_NODES + top * STRIDE + left) * 3, u: x - left, v: y - top });
      }
    }
  }
}

export function touchesCurtain(
  from: ArrayLike<number>, to: ArrayLike<number>, mix: number, width: number, height: number,
  italian: boolean, capsule: CurtainCapsule,
): boolean {
  const movable = italian ? italianPins : straightPins;
  for (let node = 0; node < NODE_COUNT; node++) {
    if (!movable[node]) continue;
    const i = nodeVertices[node] * 3;
    const x = lerp(from[i], to[i], mix) * width;
    const y = lerp(from[i + 1], to[i + 1], mix) * height;
    const z = lerp(from[i + 2], to[i + 2], mix);
    if (capsule.offsetFrom(x, y, z).lengthSq() < RADIUS_SQ) return true;
  }
  return false;
}

/** A 7×5 particle grid per panel, skinned onto the pleated render mesh. */
export class CurtainCloth {
  private readonly rest = new Float32Array(NODE_COUNT * 3);
  private readonly current = new Float32Array(NODE_COUNT * 3);
  private readonly previous = new Float32Array(NODE_COUNT * 3);
  private readonly displacement = new Float32Array(NODE_COUNT * 3);
  private readonly linkLengths = new Float32Array(links.length);
  private readonly movable: Uint8Array;
  private pose = -1;
  private accumulator = 0;
  private freeTime = 0;
  public sleeping = false;

  constructor(private readonly width: number, private readonly height: number, italian: boolean) {
    this.movable = italian ? italianPins : straightPins;
  }

  public setRest(from: ArrayLike<number>, to: ArrayLike<number>, mix: number): void {
    if (mix === this.pose) return;
    for (let node = 0; node < NODE_COUNT; node++) {
      const j = node * 3;
      const i = nodeVertices[node] * 3;
      this.setRestComponent(j, lerp(from[i], to[i], mix) * this.width);
      this.setRestComponent(j + 1, lerp(from[i + 1], to[i + 1], mix) * this.height);
      this.setRestComponent(j + 2, lerp(from[i + 2], to[i + 2], mix));
    }
    for (let edge = 0; edge < links.length; edge++) {
      const a = links[edge][0] * 3;
      const b = links[edge][1] * 3;
      this.linkLengths[edge] = Math.hypot(this.rest[a] - this.rest[b], this.rest[a + 1] - this.rest[b + 1], this.rest[a + 2] - this.rest[b + 2]);
    }
    this.pose = mix;
  }

  private setRestComponent(i: number, value: number): void {
    const change = value - this.rest[i];
    this.current[i] += change;
    this.previous[i] += change;
    this.rest[i] = value;
  }

  public advance(dt: number, collider: CurtainCapsule | null): number {
    this.accumulator = Math.min(MAX_STEPS * STEP, this.accumulator + dt);
    const steps = Math.floor(this.accumulator / STEP);
    this.accumulator -= steps * STEP;
    for (let step = 0; step < steps; step++) {
      const contact = this.step(collider);
      this.freeTime = contact ? 0 : this.freeTime + STEP;
    }
    if (steps && this.freeTime > 0.12) {
      this.sleeping = this.freeTime >= STOP_AFTER || this.current.every((value, i) =>
        Math.abs(value - this.rest[i]) < 0.0025 && Math.abs(value - this.previous[i]) < 0.0008);
    }
    return steps;
  }

  private step(collider: CurtainCapsule | null): boolean {
    const { current, previous, movable, rest } = this;
    for (let i = 0; i < current.length; i++) {
      const value = current[i];
      // Damped Verlet with a soft return to the hanging shape, so idle drapes keep their folds.
      current[i] += (value - previous[i]) * 0.89 + (rest[i] - value) * 0.031;
      previous[i] = value;
    }
    let contact = false;
    for (let pass = 0; pass < 3; pass++) {
      for (let edge = 0; edge < links.length; edge++) {
        const [left, right] = links[edge];
        const weight = movable[left] + movable[right];
        if (!weight) continue;
        const a = left * 3;
        const b = right * 3;
        const dx = current[b] - current[a];
        const dy = current[b + 1] - current[a + 1];
        const dz = current[b + 2] - current[a + 2];
        const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (length < 1e-6) continue;
        const correction = (length - this.linkLengths[edge]) / length * 0.78 / weight;
        const wa = correction * movable[left];
        const wb = correction * movable[right];
        current[a] += dx * wa;
        current[a + 1] += dy * wa;
        current[a + 2] += dz * wa;
        current[b] -= dx * wb;
        current[b + 1] -= dy * wb;
        current[b + 2] -= dz * wb;
      }
      for (let node = 0; node < NODE_COUNT; node++) {
        if (!movable[node]) continue;
        const i = node * 3;
        if (collider) {
          const offset = collider.offsetFrom(current[i], current[i + 1], current[i + 2]);
          const distanceSq = offset.lengthSq();
          if (distanceSq < RADIUS_SQ) {
            if (distanceSq < 1e-10) offset.set(0, 0, RADIUS);
            else offset.multiplyScalar(RADIUS / Math.sqrt(distanceSq) - 1);
            current[i] += offset.x;
            current[i + 1] += offset.y;
            current[i + 2] += offset.z;
            contact = true;
          }
        }
        // The wall takes priority when the player squeezes the cloth against the window.
        if (current[i + 2] > CURTAIN_PLANE_Z) {
          current[i + 2] = CURTAIN_PLANE_Z;
          previous[i + 2] = Math.min(previous[i + 2], CURTAIN_PLANE_Z);
        }
      }
    }
    return contact;
  }

  public skin(from: ArrayLike<number>, to: ArrayLike<number>, mix: number, destination: Float32Array): boolean {
    for (let i = 0; i < this.current.length; i += 3) {
      this.displacement[i] = (this.current[i] - this.rest[i]) / this.width;
      this.displacement[i + 1] = (this.current[i + 1] - this.rest[i + 1]) / this.height;
      this.displacement[i + 2] = this.current[i + 2] - this.rest[i + 2];
    }
    let changed = false;
    for (let vertex = 0; vertex < destination.length / 3; vertex++) {
      const { topLeft, u, v } = bindings[vertex];
      for (let axis = 0; axis < 3; axis++) {
        const i = vertex * 3 + axis;
        const a = topLeft + axis;
        const b = a + STRIDE * 3;
        const offset = lerp(lerp(this.displacement[a], this.displacement[a + 3], u),
          lerp(this.displacement[b], this.displacement[b + 3], u), v);
        const value = lerp(from[i], to[i], mix) + offset;
        // Pleat vertices between simulation nodes also obey the plane.
        const clipped = axis === 2 ? Math.min(value, CURTAIN_PLANE_Z) : value;
        if (Math.abs(destination[i] - clipped) < 0.00012) continue;
        destination[i] = clipped;
        changed = true;
      }
    }
    return changed;
  }
}

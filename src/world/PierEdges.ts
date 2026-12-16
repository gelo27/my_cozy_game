import { Vector3, type Ray } from 'three';
import { bridgeSpan, BRIDGE_RANGES, MIN_BRIDGE_SPAN, MAX_BRIDGE_SPAN, rampOffsets, type BridgeDef, type RampEnd } from './BridgeTypes';

export interface PierEdge {
  start: Vector3;
  end: Vector3;
  outward: Vector3;
}

export interface PierAnchor {
  point: Vector3;
  outward: Vector3;
  maxWidth?: number;
  grade?: number;
}

export type PierRailGaps = [left: [number, number][], right: [number, number][]];

export function pierEdges(def: BridgeDef): PierEdge[] {
  const { a, b, platform, width } = def;
  const span = bridgeSpan(a, b);
  const dx = (b.x - a.x) / span;
  const dz = (b.z - a.z) / span;
  const half = width / 2;
  // Follow the outside perimeter so that internal deck seams are never offered as edges.
  const outline = platform ? [
    [-half, 0], [-half, span], [-half - platform.overhang, span],
    [-half - platform.overhang, span + platform.depth], [half + platform.overhang, span + platform.depth],
    [half + platform.overhang, span], [half, span], [half, 0],
  ] : [[-half, 0], [-half, span], [half, span], [half, 0]];
  const points = outline.map(([x, z]) => {
    const t = Math.min(z / span, 1);
    const offset = rampOffsets(def.rampEnds, t, x);
    const along = z + offset.skew;
    return new Vector3(a.x + x * dz + along * dx, a.y + t * (b.y - a.y) + offset.crossfall,
      a.z - x * dx + along * dz);
  });
  return points.map((start, i) => {
    const end = points[(i + 1) % points.length];
    const outward = new Vector3(start.z - end.z, 0, end.x - start.x).normalize();
    return { start, end, outward };
  });
}

export function pickPierAnchor(ray: Ray, edges: readonly PierEdge[], width: number, from?: PierAnchor, fitRamp = false): PierAnchor | null {
  const onEdge = new Vector3();
  const onRay = new Vector3();
  const along = new Vector3();
  let best = (fitRamp ? 1.1 : 0.65) ** 2;
  let result: PierAnchor | null = null;
  for (const edge of edges) {
    const { start, end, outward } = edge;
    if (from && outward.dot(from.outward) > -0.99999) continue;
    const distance = ray.distanceSqToSegment(start, end, onRay, onEdge);
    if (distance > best || onRay.distanceToSquared(ray.origin) > 300 ** 2) continue;
    along.subVectors(end, start);
    const length = Math.hypot(along.x, along.z);
    if (fitRamp && length < BRIDGE_RANGES.width.min) continue;
    const inset = Math.min(0.5, width / (2 * length));
    let t: number;
    if (from) {
      const reach = (start.x - from.point.x) * from.outward.x + (start.z - from.point.z) * from.outward.z;
      if (reach < MIN_BRIDGE_SPAN || reach > MAX_BRIDGE_SPAN) continue;
      const x = from.point.x + from.outward.x * reach, z = from.point.z + from.outward.z * reach;
      t = ((x - start.x) * along.x + (z - start.z) * along.z) / length ** 2;
      if (t < inset - 1e-6 || t > 1 - inset + 1e-6) continue;
      // Snap to the crossing with the axis, only while aiming near that crossing.
      if (Math.hypot(x - onEdge.x, z - onEdge.z) > 0.85) continue;
    } else {
      const fraction = ((onEdge.x - start.x) * along.x + (onEdge.z - start.z) * along.z) / length ** 2;
      t = Math.max(inset, Math.min(1 - inset, fraction));
    }
    result = { point: start.clone().addScaledVector(along, t), outward };
    if (fitRamp) {
      result.maxWidth = 2 * length * Math.min(t, 1 - t);
      result.grade = along.y / length;
    }
    best = distance;
  }
  return result;
}

export function rampEndAt(anchor: PierAnchor, dx: number, dz: number, end: 'a' | 'b'): RampEnd | null {
  const normal = anchor.outward;
  const facing = normal.x * dx + normal.z * dz;
  if ((end === 'a' ? facing : -facing) <= 0.05) return null;
  // The tangent runs along the selected edge. Project it onto the ramp's local axes.
  return { skew: (normal.z * dx - normal.x * dz) / facing, crossfall: (anchor.grade ?? 0) / facing };
}

export function pierRailGaps(def: BridgeDef, neighbors: readonly PierEdge[]): PierRailGaps {
  const edges = pierEdges(def);
  const span = bridgeSpan(def.a, def.b);
  const dx = (def.b.x - def.a.x) / span, dz = (def.b.z - def.a.z) / span;
  const along = (point: Vector3) => (point.x - def.a.x) * dx + (point.z - def.a.z) * dz;
  const gaps = (side: PierEdge): [number, number][] => {
    const intervals: [number, number][] = [];
    for (const { start, end, outward } of neighbors) {
      if (side.outward.dot(outward) > -0.99999) continue;
      const distance = (start.x - side.start.x) * outward.x + (start.z - side.start.z) * outward.z;
      if (Math.abs(distance) > 0.025) continue;
      const first = along(start), last = along(end);
      const low = Math.max(0, Math.min(first, last)), high = Math.min(span, Math.max(first, last));
      if (high - low < 0.2) continue;
      const middle = (low + high) / 2;
      const neighborY = start.y + (end.y - start.y) * (middle - first) / (last - first);
      const sideY = def.a.y + (def.b.y - def.a.y) * middle / span;
      if (Math.abs(neighborY - sideY) <= 0.15) intervals.push([low, high]);
    }
    return intervals.sort((a, b) => a[0] - b[0]);
  };
  return [gaps(edges[0]), gaps(edges[edges.length - 2])];
}

function pierFootprints(def: BridgeDef): Vector3[][] {
  const points = pierEdges(def).map(({ start }) => start);
  if (!def.platform) return [points];
  return [[points[0], points[1], points[6], points[7]], [points[2], points[3], points[4], points[5]]];
}

function footprintsOverlap(a: Vector3[], b: Vector3[]): boolean {
  for (const deck of [a, b]) for (let i = 0; i < deck.length; i++) {
    const p = deck[i], q = deck[(i + 1) % deck.length];
    const dx = p.z - q.z, dz = q.x - p.x;
    const project = (v: Vector3) => dx * v.x + dz * v.z;
    const ours = a.map(project), theirs = b.map(project);
    const tolerance = 0.025 * Math.hypot(dx, dz);
    if (Math.max(...ours) <= Math.min(...theirs) + tolerance || Math.max(...theirs) <= Math.min(...ours) + tolerance) return false;
  }
  return true;
}

export function pierOverlaps(def: BridgeDef, other: BridgeDef): boolean {
  const ours = pierFootprints(def);
  const theirs = pierFootprints(other);
  const aHeight = ours.flat().map((p) => p.y), bHeight = theirs.flat().map((p) => p.y);
  if (Math.min(...aHeight) - def.thickness >= Math.max(...bHeight) ||
      Math.min(...bHeight) - other.thickness >= Math.max(...aHeight)) return false;
  return ours.some((a) => theirs.some((b) => footprintsOverlap(a, b)));
}

import { Vector3, type Ray } from 'three';
import { bridgeSpan, MIN_BRIDGE_SPAN, MAX_BRIDGE_SPAN, type BridgeDef } from './BridgeTypes';

export interface PierEdge {
  start: Vector3;
  end: Vector3;
  outward: Vector3;
}

export interface PierAnchor {
  point: Vector3;
  outward: Vector3;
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
  const points = outline.map(([x, z]) => new Vector3(
    a.x + x * dz + z * dx, a.y + Math.min(z / span, 1) * (b.y - a.y), a.z - x * dx + z * dz,
  ));
  return points.map((start, i) => {
    const end = points[(i + 1) % points.length];
    const outward = new Vector3(start.z - end.z, 0, end.x - start.x).normalize();
    return { start, end, outward };
  });
}

export function pickPierAnchor(ray: Ray, edges: readonly PierEdge[], width: number, from?: PierAnchor): PierAnchor | null {
  const onEdge = new Vector3();
  const onRay = new Vector3();
  const along = new Vector3();
  let best = 0.65 ** 2;
  let result: PierAnchor | null = null;
  for (const edge of edges) {
    const { start, end, outward } = edge;
    if (from && outward.dot(from.outward) > -0.99999) continue;
    const distance = ray.distanceSqToSegment(start, end, onRay, onEdge);
    if (distance > best || onRay.distanceToSquared(ray.origin) > 300 ** 2) continue;
    along.subVectors(end, start);
    const length = Math.hypot(along.x, along.z);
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
    best = distance;
  }
  return result;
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

interface DeckFootprint {
  center: Vector3;
  right: Vector3;
  forward: Vector3;
  halfWidth: number;
  halfLength: number;
}

function pierFootprints(def: BridgeDef): DeckFootprint[] {
  const { a, b, width, platform } = def;
  const length = bridgeSpan(a, b);
  const forward = new Vector3((b.x - a.x) / length, 0, (b.z - a.z) / length);
  const right = new Vector3(forward.z, 0, -forward.x);
  const rectangles = [{
    center: new Vector3((a.x + b.x) / 2, 0, (a.z + b.z) / 2),
    right, forward, halfWidth: width / 2, halfLength: length / 2,
  }];
  if (platform) {
    rectangles.push({
      center: new Vector3(b.x, 0, b.z).addScaledVector(forward, platform.depth / 2),
      right, forward, halfWidth: width / 2 + platform.overhang, halfLength: platform.depth / 2,
    });
  }
  return rectangles;
}

export function pierOverlaps(def: BridgeDef, other: BridgeDef): boolean {
  const bottom = (pier: BridgeDef) => Math.min(pier.a.y, pier.b.y) - pier.thickness;
  const top = (pier: BridgeDef) => Math.max(pier.a.y, pier.b.y);
  if (bottom(def) >= top(other) || bottom(other) >= top(def)) return false;
  const theirs = pierFootprints(other);
  const radius = (deck: DeckFootprint, axis: Vector3) =>
    deck.halfWidth * Math.abs(deck.right.dot(axis)) + deck.halfLength * Math.abs(deck.forward.dot(axis));
  return pierFootprints(def).some((ours) => theirs.some((deck) => {
    const difference = deck.center.clone().sub(ours.center);
    return [ours.right, ours.forward, deck.right, deck.forward].every((axis) =>
      Math.abs(difference.dot(axis)) < radius(ours, axis) + radius(deck, axis) - 0.025);
  }));
}

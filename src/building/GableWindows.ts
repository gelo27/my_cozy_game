import * as THREE from 'three';
import type { RoofShape } from './RoofGeometry';

type GableWall = RoofShape['attic'][number];

export interface GableWindow {
  points: THREE.Vector3[];
  triangles: number[][];
  parts: Array<{ pts: THREE.Vector3[]; mat: 1 | 3 }>;
}

export function sanitizeGableWindows(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = [...new Set(raw.filter((id): id is number => Number.isSafeInteger(id) && id >= 0))];
  return ids.length ? ids : undefined;
}

export function projectGablePoint(point: THREE.Vector3, out: THREE.Vector3): THREE.Vector2 {
  return new THREE.Vector2(point.x * out.z - point.z * out.x, point.y);
}

/** Fits one framed window to the centre of the gable, scaling it to the space under the pitch. */
export function fitGableWindow({ pts, out }: GableWall): GableWindow | null {
  const contour = pts.map((point) => projectGablePoint(point, out));
  const { min, max } = new THREE.Box2().setFromPoints(contour);
  const center = (min.x + max.x) / 2;
  const halfWidth = Math.min(0.48, (max.x - min.x) * 0.19);
  if (halfWidth < 0.1) return null;
  const left = center - halfWidth;
  const right = center + halfWidth;

  // The gable contour follows the roof profile from one eave to the other, then closes at its base.
  // Check the profile at both sides of the frame and at any bend between them.
  const heights = contour.filter((p) => p.x > left && p.x < right).map((p) => p.y);
  for (let i = 1; i < contour.length; i++) {
    const a = contour[i - 1], b = contour[i];
    if (a.x === b.x) continue;
    for (const x of [left, right]) {
      const t = (x - a.x) / (b.x - a.x);
      if (t >= 0 && t <= 1) heights.push(THREE.MathUtils.lerp(a.y, b.y, t));
    }
  }
  const clearance = Math.min(...heights);
  if (!Number.isFinite(clearance) || clearance < 0.24) return null;

  const height = Math.min(0.8, clearance * 0.76);
  const bottom = (clearance - height) * 0.45;
  const top = bottom + height;
  const frame = Math.min(0.065, height * 0.16, halfWidth * 0.22);
  const hole = [
    new THREE.Vector2(left + frame, bottom + frame),
    new THREE.Vector2(left + frame, top - frame),
    new THREE.Vector2(right - frame, top - frame),
    new THREE.Vector2(right - frame, bottom + frame),
  ];
  const across = new THREE.Vector3(out.z, 0, -out.x);
  const plane = pts[0].dot(out);
  const point = (x: number, y: number, offset: number) =>
    new THREE.Vector3(across.x * x, y, across.z * x).addScaledVector(out, plane + offset);
  const parts: GableWindow['parts'] = [];
  const rect = (x0: number, y0: number, x1: number, y1: number, offset: number, mat: 1 | 3) => {
    parts.push({ pts: [point(x0, y0, offset), point(x1, y0, offset), point(x1, y1, offset), point(x0, y1, offset)], mat });
  };
  rect(left + frame, bottom + frame, right - frame, top - frame, 0, 3);
  rect(left, bottom, right, bottom + frame, 0.022, 1);
  rect(left, top - frame, right, top, 0.022, 1);
  rect(left, bottom + frame, left + frame, top - frame, 0.022, 1);
  rect(right - frame, bottom + frame, right, top - frame, 0.022, 1);
  rect(center - frame / 3, bottom + frame, center + frame / 3, top - frame, 0.024, 1);
  const middle = (bottom + top) / 2;
  rect(left + frame, middle - frame / 3, right - frame, middle + frame / 3, 0.025, 1);
  return {
    points: [...pts, ...hole.map(({ x, y }) => point(x, y, 0))],
    triangles: THREE.ShapeUtils.triangulateShape(contour, [hole]),
    parts,
  };
}

/** Picks the nearest outward-facing gable along a roof-local ray. */
export function pickGable(shape: RoofShape, ray: THREE.Ray, maxDistance: number): GableWall | undefined {
  let nearest: GableWall | undefined;
  const hit = new THREE.Vector3();
  for (const wall of shape.attic) {
    if (wall.gableId === undefined || wall.out.dot(ray.direction) >= 0) continue;
    const contour = wall.pts.map((p) => projectGablePoint(p, wall.out));
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      if (!ray.intersectTriangle(wall.pts[a], wall.pts[b], wall.pts[c], false, hit)) continue;
      const distance = hit.distanceTo(ray.origin);
      if (distance >= maxDistance) continue;
      maxDistance = distance;
      nearest = wall;
    }
  }
  return nearest;
}

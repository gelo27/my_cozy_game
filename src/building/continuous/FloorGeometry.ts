import * as THREE from 'three';
import { BuiltPiece, BuildingPieceType } from '../types/BuildingTypes';
import { FLOOR_THICKNESS, MODULE_SIZE, WALL_THICKNESS } from '../config/BuildingConstants';
import { MeshBuffers } from './MeshBuffers';

/**
 * Emits merged wood floors: each slab in 0.5 m cells, with the parts under walls cut away (no
 * z-fighting with the wall bottoms, edges flush with wall faces and mitred corners) and side faces
 * only on exposed edges. Top and bottom (ceiling) faces are keyed `pieceId:top` / `pieceId:bottom`.
 */

/** Legacy ceiling paint scale, metres per repeat. */
const CEILING_REPEAT_METRES = 0.5;
const CELL = 0.5;

/** A wall's footprint, as a convex polygon, standing from yBase to yTop */
export interface WallObstacle {
  vertices: THREE.Vector2[];
  planes: Array<{ point: THREE.Vector2; normal: THREE.Vector2 }>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yBase: number;
  yTop: number;
}

export function createWallObstacle(
  startLeft: THREE.Vector2,
  startRight: THREE.Vector2,
  endLeft: THREE.Vector2,
  endRight: THREE.Vector2,
  yBase: number,
  yTop: number
): WallObstacle {
  return convexObstacle([
    startRight.clone(),
    endRight.clone(),
    endLeft.clone(),
    startLeft.clone(),
  ], yBase, yTop);
}

export function convexObstacle(verts: THREE.Vector2[], yBase: number, yTop: number): WallObstacle {
  let area = 0;
  for (let i = 0; i < verts.length; i++) {
    const next = (i + 1) % verts.length;
    area += verts[i].x * verts[next].y - verts[next].x * verts[i].y;
  }
  if (area < 0) {
    verts.reverse();
  }

  const planes: Array<{ point: THREE.Vector2; normal: THREE.Vector2 }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < verts.length; i++) {
    const pA = verts[i];
    const pB = verts[(i + 1) % verts.length];

    if (pA.x < minX) minX = pA.x;
    if (pA.x > maxX) maxX = pA.x;
    if (pA.y < minZ) minZ = pA.y;
    if (pA.y > maxZ) maxZ = pA.y;

    const edge = pB.clone().sub(pA);
    const norm = new THREE.Vector2(edge.y, -edge.x).normalize();
    planes.push({ point: pA.clone(), normal: norm });
  }

  return {
    vertices: verts,
    planes,
    minX,
    maxX,
    minZ,
    maxZ,
    yBase,
    yTop,
  };
}

export function clipPolygonByPlane(
  polygon: THREE.Vector2[],
  pointOnPlane: THREE.Vector2,
  keepNormal: THREE.Vector2
): THREE.Vector2[] {
  if (polygon.length === 0) return [];
  const output: THREE.Vector2[] = [];

  const isInside = (p: THREE.Vector2) => {
    return (p.x - pointOnPlane.x) * keepNormal.x + (p.y - pointOnPlane.y) * keepNormal.y >= -1e-5;
  };

  const lineIntersection = (p1: THREE.Vector2, p2: THREE.Vector2): THREE.Vector2 => {
    const d1 = (p1.x - pointOnPlane.x) * keepNormal.x + (p1.y - pointOnPlane.y) * keepNormal.y;
    const d2 = (p2.x - pointOnPlane.x) * keepNormal.x + (p2.y - pointOnPlane.y) * keepNormal.y;
    const denom = d1 - d2;
    if (Math.abs(denom) < 1e-7) return p1.clone();
    const t = Math.max(0, Math.min(1, d1 / denom));
    return new THREE.Vector2(
      p1.x + t * (p2.x - p1.x),
      p1.y + t * (p2.y - p1.y)
    );
  };

  for (let i = 0; i < polygon.length; i++) {
    const current = polygon[i];
    const prev = polygon[(i - 1 + polygon.length) % polygon.length];

    const currentIn = isInside(current);
    const prevIn = isInside(prev);

    if (currentIn) {
      if (!prevIn) {
        output.push(lineIntersection(prev, current));
      }
      output.push(current);
    } else if (prevIn) {
      output.push(lineIntersection(prev, current));
    }
  }

  return output;
}

export function subtractConvexPolygon(
  poly: THREE.Vector2[],
  obstacle: WallObstacle, minArea = 1e-5
): THREE.Vector2[][] {
  if (poly.length < 3) return [];

  // 1. Broadphase bounding box check
  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinZ = Infinity;
  let pMaxZ = -Infinity;
  for (const p of poly) {
    if (p.x < pMinX) pMinX = p.x;
    if (p.x > pMaxX) pMaxX = p.x;
    if (p.y < pMinZ) pMinZ = p.y;
    if (p.y > pMaxZ) pMaxZ = p.y;
  }

  if (
    pMaxX < obstacle.minX - 0.001 ||
    pMinX > obstacle.maxX + 0.001 ||
    pMaxZ < obstacle.minZ - 0.001 ||
    pMinZ > obstacle.maxZ + 0.001
  ) {
    return [poly];
  }

  // 2. Check if poly is completely outside any separating edge plane of the convex wall
  for (const pl of obstacle.planes) {
    const allOutside = poly.every(
      (p) => (p.x - pl.point.x) * pl.normal.x + (p.y - pl.point.y) * pl.normal.y >= -1e-5
    );
    if (allOutside) {
      return [poly];
    }
  }

  // 3. Exact CSG difference of convex polygons:
  // Peel off the parts of poly that lie outside each edge of the obstacle.
  const resultingPieces: THREE.Vector2[][] = [];
  let remainingInside: THREE.Vector2[] = poly;

  for (const pl of obstacle.planes) {
    if (remainingInside.length < 3) break;

    // Piece outside this edge plane (normal points outward)
    const outsidePiece = clipPolygonByPlane(remainingInside, pl.point, pl.normal);
    if (outsidePiece.length >= 3) {
      let pieceArea = 0;
      for (let k = 0; k < outsidePiece.length; k++) {
        const nextK = (k + 1) % outsidePiece.length;
        pieceArea += outsidePiece[k].x * outsidePiece[nextK].y - outsidePiece[nextK].x * outsidePiece[k].y;
      }
      if (Math.abs(pieceArea) * 0.5 > minArea) {
        resultingPieces.push(outsidePiece);
      }
    }

    // Remaining part inside this edge plane (pointing inward, -normal)
    const inwardNormal = pl.normal.clone().negate();
    remainingInside = clipPolygonByPlane(remainingInside, pl.point, inwardNormal);
  }

  // The final remainingInside is the portion completely engulfed inside the obstacle quad, so it is discarded.
  return resultingPieces;
}

function isPointInAnyFloor(
  pt: THREE.Vector2,
  floorY: number,
  allFloors: BuiltPiece[],
  wallObstacles: WallObstacle[]
): boolean {
  // Check if inside any wall obstacle at this Y level
  for (const w of wallObstacles) {
    if (floorY >= w.yBase - 0.05 && floorY <= w.yTop + 0.05) {
      if (
        pt.x >= w.minX - 0.001 &&
        pt.x <= w.maxX + 0.001 &&
        pt.y >= w.minZ - 0.001 &&
        pt.y <= w.maxZ + 0.001
      ) {
        const isInside = w.planes.every(
          (pl) => (pt.x - pl.point.x) * pl.normal.x + (pt.y - pl.point.y) * pl.normal.y <= 1e-4
        );
        if (isInside) {
          return false; // Inside a wall -> not an interior floor seam
        }
      }
    }
  }

  return allFloors.some((f) => isPointInFloor(pt, floorY, f));
}

/** Half size and (x, z) axes of floor slab `f` */
function slabFrame(f: BuiltPiece): { half: number; fR: THREE.Vector2; fF: THREE.Vector2; c: THREE.Vector2 } {
  const half = f.type === BuildingPieceType.WOOD_FLOOR_1X1 ? 0.5 : MODULE_SIZE / 2.0;
  const r3 = new THREE.Vector3(1, 0, 0).applyQuaternion(f.quaternion);
  const f3 = new THREE.Vector3(0, 0, 1).applyQuaternion(f.quaternion);
  return {
    half,
    fR: new THREE.Vector2(r3.x, r3.z).normalize(),
    fF: new THREE.Vector2(f3.x, f3.z).normalize(),
    c: new THREE.Vector2(f.position.x, f.position.z),
  };
}

/** True when (x, z) point `pt` lies inside the grid footprint of floor slab `f` at height `floorY` */
function isPointInFloor(pt: THREE.Vector2, floorY: number, f: BuiltPiece): boolean {
  if (Math.abs(f.position.y - floorY) > 0.05) return false;
  const { half, fR, fF, c } = slabFrame(f);
  const d = pt.clone().sub(c);
  return Math.abs(d.dot(fR)) <= half - 0.002 && Math.abs(d.dot(fF)) <= half - 0.002;
}

/** Most a slab edge grows to reach a wall's outer corner: half a wall, plus slack for mitres */
const MAX_CORNER_REACH = WALL_THICKNESS / 2 + 0.01;
/** Most slabs one way along a run of slab edges that agree on how far the run grows */
const MAX_RUN_SLABS = 8;

/** The floors and wall footprints around a slab, as the floor rebuild sees them */
export interface SlabSurroundings {
  floors: BuiltPiece[];
  walls: WallObstacle[];
}

/** Walls standing in (or ending in) slab `piece`, from bottom to top */
function wallsInSlab(piece: BuiltPiece, walls: WallObstacle[]): WallObstacle[] {
  const yBase = piece.position.y - FLOOR_THICKNESS / 2, yTop = piece.position.y + FLOOR_THICKNESS / 2;
  return walls.filter((w) => yTop > w.yBase + 0.005 && yBase < w.yTop - 0.005);
}

/**
 * How far (m) the edge of slab `piece` facing outward normal `n` (tangent `t`) grows outward to
 * end flush with the outer corner of the house beside it, or null when it must stay put. Walls
 * stand centred on the grid, so a house corner pokes half a wall past a slab ending on the grid
 * line. An edge against another slab (even in part) or with a wall along it never grows; a wall
 * that merely touches the edge at one end and pokes out by at most half its thickness sets the reach.
 */
function slabEdgeReach(piece: BuiltPiece, n: THREE.Vector2, t: THREE.Vector2, around: SlabSurroundings): number | null {
  const { half, c } = slabFrame(piece);
  const edgePoint = c.clone().addScaledVector(n, half);
  const floorY = piece.position.y;
  for (let s = -half + 0.125; s < half; s += 0.25) {
    const probe = edgePoint.clone().addScaledVector(t, s).addScaledVector(n, 0.02);
    if (around.floors.some((f) => f !== piece && isPointInFloor(probe, floorY, f))) return null;
  }
  let reach = 0;
  const along = (v: THREE.Vector2) => (v.x - edgePoint.x) * t.x + (v.y - edgePoint.y) * t.y;
  const out = (v: THREE.Vector2) => (v.x - edgePoint.x) * n.x + (v.y - edgePoint.y) * n.y;
  for (const w of wallsInSlab(piece, around.walls)) {
    const os = w.vertices.map(out), ts = w.vertices.map(along);
    const overlap = Math.min(Math.max(...ts), half) - Math.max(Math.min(...ts), -half);
    // Wall straddles the edge line where it meets the slab
    if (overlap <= 0.001 || Math.min(...os) > -0.001 || Math.max(...os) < 0.001) continue;
    // A wall running along this edge already closes it
    if (overlap > WALL_THICKNESS + 0.02) return null;
    // Only the part of the wall past the edge line counts, and only beside the slab: a mitred
    // corner that pokes out behind the slab (an upper storey narrower than the one below) does not
    const beyond = clipPolygonByPlane(w.vertices, edgePoint, n);
    if (beyond.length < 3) continue;
    const bt = beyond.map(along);
    if (Math.min(Math.max(...bt), half) - Math.max(Math.min(...bt), -half) <= 0.001) continue;
    const poke = Math.max(...beyond.map(out));
    if (poke <= MAX_CORNER_REACH) reach = Math.max(reach, poke);
  }
  return reach;
}

/** True when one of slab `f`'s axes lies along `n` */
function alignedWith(f: BuiltPiece, n: THREE.Vector2): boolean {
  const { fR, fF } = slabFrame(f);
  return Math.abs(Math.abs(fR.dot(n)) - 1) < 1e-3 || Math.abs(Math.abs(fF.dot(n)) - 1) < 1e-3;
}

/**
 * How far the edge of slab `piece` facing `n` grows. Slabs side by side whose edges run on in
 * one line grow together (by the most any of them reaches), so a row of slabs keeps a straight
 * edge; if any of them must stay put, none grows. `look` gives the surroundings of any slab.
 */
export function slabRunReach(piece: BuiltPiece, n: THREE.Vector2, t: THREE.Vector2, look: (f: BuiltPiece) => SlabSurroundings): number {
  const line = (f: BuiltPiece) => {
    const { half, c } = slabFrame(f);
    return c.dot(n) + half;
  };
  const edgeLine = line(piece);
  const members = [piece];
  for (const dir of [t, t.clone().negate()]) {
    let cur = piece;
    for (let k = 0; k < MAX_RUN_SLABS; k++) {
      const { half, c } = slabFrame(cur);
      const probe = c.clone().addScaledVector(n, half - 0.1).addScaledVector(dir, half + 0.1);
      const around = look(cur);
      const next = around.floors.find((f) => f !== cur && !members.includes(f) && isPointInFloor(probe, cur.position.y, f));
      if (!next || !alignedWith(next, n) || Math.abs(line(next) - edgeLine) > 0.01) break;
      // A wall on the seam parts the two slabs (a porch and the room behind it): the run ends there
      const seam = c.clone().addScaledVector(n, half - 0.1).addScaledVector(dir, half);
      if (wallsInSlab(cur, around.walls).some((w) => insideObstacle(seam, w))) break;
      members.push(next);
      cur = next;
    }
  }
  let reach = 0;
  for (const m of members) {
    const r = slabEdgeReach(m, n, t, look(m));
    if (r === null) return 0;
    reach = Math.max(reach, r);
  }
  return reach;
}

/** Footprint of a wall-like piece without solving its corners: its plain box. */
export function boxObstacle(piece: BuiltPiece, width: number, height: number, thickness: number): WallObstacle {
  const t = new THREE.Vector3(1, 0, 0).applyQuaternion(piece.quaternion);
  const dir = new THREE.Vector2(t.x, t.z).normalize();
  const left = new THREE.Vector2(-dir.y, dir.x);
  const c = new THREE.Vector2(piece.position.x, piece.position.z);
  const hw = width / 2;
  const ht = thickness / 2;
  const at = (a: number, b: number) => c.clone().addScaledVector(dir, a).addScaledVector(left, b);
  return createWallObstacle(at(-hw, ht), at(-hw, -ht), at(hw, ht), at(hw, -ht), piece.position.y - height / 2, piece.position.y + height / 2);
}

/** How far (m) a wall top may sit above a slab's top and still count as covered by it */
const COVER_TOLERANCE = 0.005;

/** True when the top of `wall` ends inside the slab running from `yBase` to `yTop` (the slab lies over it) */
export function slabCoversWallTop(yBase: number, yTop: number, wallTop: number): boolean {
  return wallTop > yBase + COVER_TOLERANCE && wallTop <= yTop + COVER_TOLERANCE;
}

/** Footprint of floor slab `piece`, standing from its bottom to its top */
export function floorObstacle(piece: BuiltPiece): WallObstacle {
  const is1x1 = piece.type === BuildingPieceType.WOOD_FLOOR_1X1;
  const half = is1x1 ? 0.5 : MODULE_SIZE / 2;
  const size = half * 2;
  return boxObstacle(piece, size, FLOOR_THICKNESS, size);
}

/** Pieces of convex polygon `poly` left outside every obstacle, counter-clockwise in (x, z) */
export function subtractObstacles(poly: THREE.Vector2[], obstacles: WallObstacle[]): THREE.Vector2[][] {
  let current: THREE.Vector2[][] = [ccw(poly)];
  for (const o of obstacles) {
    if (current.length === 0) break;
    const next: THREE.Vector2[][] = [];
    for (const p of current) for (const d of subtractConvexPolygon(p, o)) next.push(d);
    current = next;
  }
  return current.filter((p) => p.length >= 3 && Math.abs(signedArea(p)) >= 1e-4);
}

function signedArea(poly: THREE.Vector2[]): number {
  let area = 0;
  for (let k = 0; k < poly.length; k++) {
    const n = poly[(k + 1) % poly.length];
    area += poly[k].x * n.y - n.x * poly[k].y;
  }
  return area * 0.5;
}

function ccw(poly: THREE.Vector2[]): THREE.Vector2[] {
  return signedArea(poly) < 0 ? poly.slice().reverse() : poly;
}

function insideObstacle(pt: THREE.Vector2, w: WallObstacle): boolean {
  if (pt.x < w.minX - 0.001 || pt.x > w.maxX + 0.001 || pt.y < w.minZ - 0.001 || pt.y > w.maxZ + 0.001) return false;
  return w.planes.every((pl) => (pt.x - pl.point.x) * pl.normal.x + (pt.y - pl.point.y) * pl.normal.y <= 1e-4);
}

/**
 * Pieces [s0, s1, bottom] of the side face along slab edge pA -> pB (outward normal `n`), as
 * fractions of the edge: where the slab just inside the edge lies over a wall below, the face
 * starts at that wall's top instead of the slab's underside.
 */
function sideSpans(pA: THREE.Vector2, pB: THREE.Vector2, n: THREE.Vector2, covered: WallObstacle[], yBase: number): Array<[number, number, number]> {
  const p0 = pA.clone().addScaledVector(n, -0.005);
  const d = pB.clone().sub(pA);
  const spans: Array<[number, number, number]> = [];
  for (const w of covered) {
    let t0 = 0, t1 = 1;
    for (const pl of w.planes) {
      const num = (p0.x - pl.point.x) * pl.normal.x + (p0.y - pl.point.y) * pl.normal.y;
      const den = d.x * pl.normal.x + d.y * pl.normal.y;
      if (Math.abs(den) < 1e-9) {
        if (num > 1e-4) { t1 = -1; break; }
        continue;
      }
      const tc = -num / den;
      if (den > 0) t1 = Math.min(t1, tc);
      else t0 = Math.max(t0, tc);
    }
    if (t1 - t0 > 1e-4) spans.push([t0, t1, w.yTop]);
  }
  if (!spans.length) return [[0, 1, yBase]];
  const cuts = [...new Set([0, 1, ...spans.flatMap(([a, e]) => [a, e])])].sort((a, e) => a - e);
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s0 = cuts[i], s1 = cuts[i + 1];
    if (s1 - s0 < 1e-5) continue;
    const mid = (s0 + s1) / 2;
    let bottom = yBase;
    for (const [a, e, top] of spans) if (mid > a && mid < e) bottom = Math.max(bottom, top);
    out.push([s0, s1, bottom]);
  }
  return out;
}

export interface FloorStyleIndex {
  /** Material index of the slab's side edges */
  edge: number;
  faceKey: (pieceId: string, side: 'top' | 'bottom') => string;
}

/**
 * Emits floor slab `piece`. `neighbourFloors` are the floors around it (to tell inner seams from
 * exposed edges) and `walls` the wall footprints that may cut it.
 */
export function emitFloor(
  b: MeshBuffers, piece: BuiltPiece, neighbourFloors: BuiltPiece[], walls: WallObstacle[], style: FloorStyleIndex,
  look?: (f: BuiltPiece) => SlabSurroundings
): void {
  const is1x1 = piece.type === BuildingPieceType.WOOD_FLOOR_1X1;
  const half = is1x1 ? 0.5 : MODULE_SIZE / 2;
  const cells = Math.round((half * 2) / CELL);
  const halfH = FLOOR_THICKNESS / 2;
  const yBase = piece.position.y - halfH;
  const yTop = piece.position.y + halfH;

  // Walls standing in the slab cut its underside (the ceiling stops at the wall faces). Walls that
  // end inside it (their top flush with the slab's top: the storey below) are covered by the slab's
  // top, so the floor of the storey above runs on over them; only walls rising through it cut the top.
  const cutting = walls.filter((w) => yTop > w.yBase + 0.005 && yBase < w.yTop - 0.005);
  const rising = cutting.filter((w) => !slabCoversWallTop(yBase, yTop, w.yTop));
  const covered = cutting.filter((w) => slabCoversWallTop(yBase, yTop, w.yTop));
  const r3 = new THREE.Vector3(1, 0, 0).applyQuaternion(piece.quaternion);
  const f3 = new THREE.Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
  const fR = new THREE.Vector2(r3.x, r3.z).normalize();
  const fF = new THREE.Vector2(f3.x, f3.z).normalize();
  const c = new THREE.Vector2(piece.position.x, piece.position.z);
  const at = (lx: number, lz: number) => c.clone().addScaledVector(fR, lx).addScaledVector(fF, lz);

  // Exposed edges beside a house corner grow to meet its outer face: the corner of walls rising
  // through the slab (a porch) or ending in it (a balcony over the storey below). Without `look`
  // the slab stands alone: only its own surroundings are known.
  const own: SlabSurroundings = { floors: neighbourFloors, walls };
  const surroundings = look ?? ((f: BuiltPiece) => (f === piece ? own : { floors: [], walls: [] }));
  const reach = (n: THREE.Vector2, t: THREE.Vector2) => slabRunReach(piece, n, t, surroundings);
  const negR = fR.clone().negate(), negF = fF.clone().negate();
  const xMin = -half - reach(negR, fF), xMax = half + reach(fR, fF);
  const zMin = -half - reach(negF, fR), zMax = half + reach(fF, fR);

  const topPolys: THREE.Vector2[][] = [];
  const bottomPolys: THREE.Vector2[][] = [];
  for (let iz = 0; iz < cells; iz++) {
    for (let ix = 0; ix < cells; ix++) {
      const lx0 = ix === 0 ? xMin : -half + ix * CELL;
      const lx1 = ix === cells - 1 ? xMax : -half + (ix + 1) * CELL;
      const lz0 = iz === 0 ? zMin : -half + iz * CELL;
      const lz1 = iz === cells - 1 ? zMax : -half + (iz + 1) * CELL;
      const cell = [at(lx0, lz0), at(lx1, lz0), at(lx1, lz1), at(lx0, lz1)];
      const top = subtractObstacles(cell, rising);
      topPolys.push(...top);
      if (covered.length === 0) bottomPolys.push(...top);
      else for (const poly of top) bottomPolys.push(...subtractObstacles(poly, covered));
    }
  }

  b.beginGroup();
  for (const poly of topPolys) b.polygon(poly, yTop, true, 1);
  b.endGroup(style.faceKey(piece.id, 'top'), 0, true);

  b.beginGroup();
  for (const poly of bottomPolys) b.polygon(poly, yBase, false, CEILING_REPEAT_METRES);
  b.endGroup(style.faceKey(piece.id, 'bottom'), 0);

  // Side faces only on exposed edges (not against another slab, not inside a wall). Edges over a
  // covered wall stay out: the wall below already closes the slab there. Where an exposed edge
  // runs along the outer face of a wall below (a balcony grown to the corner of the storey under
  // it), its side face starts at that wall's top so it never lies over the wall's face.
  const polys = topPolys;
  b.beginGroup();
  for (const poly of polys) {
    for (let k = 0; k < poly.length; k++) {
      const pA = poly[k];
      const pB = poly[(k + 1) % poly.length];
      const edge = pB.clone().sub(pA);
      const len = edge.length();
      if (len < 1e-4) continue;
      const n = new THREE.Vector2(edge.y, -edge.x).normalize();
      const probe = pA.clone().add(pB).multiplyScalar(0.5).addScaledVector(n, 0.02);
      if (isPointInAnyFloor(probe, piece.position.y, neighbourFloors, walls)) continue;
      if (covered.some((w) => insideObstacle(probe, w))) continue;
      for (const [s0, s1, bottom] of sideSpans(pA, pB, n, covered, yBase)) {
        if (bottom >= yTop - 1e-4) continue;
        const a = pA.clone().lerp(pB, s0), e = pA.clone().lerp(pB, s1);
        b.quad(
          new THREE.Vector3(a.x, bottom, a.y),
          new THREE.Vector3(a.x, yTop, a.y),
          new THREE.Vector3(e.x, yTop, e.y),
          new THREE.Vector3(e.x, bottom, e.y),
          [s0 * len, bottom - yBase, s0 * len, FLOOR_THICKNESS, s1 * len, FLOOR_THICKNESS, s1 * len, bottom - yBase],
          new THREE.Vector3(n.x, 0, n.y)
        );
      }
    }
  }
  b.endGroup(null, style.edge);
}

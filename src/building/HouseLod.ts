import * as THREE from 'three';
import { DEFAULT_ROOF_STYLE } from './ProceduralRoofSystem';
import { fitAtticFaceUvs, solveBaseRoofShape } from './RoofGeometry';
import { fitGableWindow, projectGablePoint } from './GableWindows';
import { getRoofAtticFinish } from './RoofDressing';
import { describeWallSeg, type WallSeg } from './continuous/WallJoints';
import { HOUSE_GARLAND_TILE, HOUSE_TILE_INSET, HouseLodTextures } from './HouseLodTextures';
import { garlandEdges, garlandStripQuad } from './RoofGarlands';
import { HouseLodFade } from './HouseLodFade';
import { getWallSize, isGreenhousePiece, isSolidWallPiece, isWindowOrDoorPiece, pieceTraits, type BuiltPiece } from './types/BuildingTypes';
import { HALF_TIMBER_WALLPAPER_ID } from './textures/HalfTimberTextures';
import type { WallPaintingSystem } from './WallPaintingSystem';
import { RoofSnowAttributes, RoofSnowEdges } from './RoofSnow';
import { NO_WALL_CORNER, WALL_CORNER_DISTANCE, WALL_CORNER_MIN_TURN, isLapSiding, wallCornerDistances, type WallCornerEnds } from './WallCornerTrim';

const EDGE_TOLERANCE = 0.18;
const JOIN_TOLERANCE = 0.035;
const FADE_MS = 150;

interface Span {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface Edge {
  start: THREE.Vector2;
  direction: THREE.Vector2;
  normal: THREE.Vector2;
  length: number;
  walls: Array<Span & { piece: BuiltPiece; side: 'left' | 'right' }>;
  openings: Array<Span & { piece: BuiltPiece; face: 1 | -1; fullRight: number; fullWidth: number }>;
  foundations: Span[];
}

interface House {
  detail: THREE.Group;
  edges: Edge[];
  roofs: BuiltPiece[];
  bounds: THREE.Box3;
  shellKey: string;
  shell?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
}

function wallSpan(edge: Edge, seg: WallSeg): Span | undefined {
  if (Math.abs(edge.direction.dot(seg.dir)) < 0.995) return;
  const start = seg.p1.clone().sub(edge.start);
  const end = seg.p2.clone().sub(edge.start);
  const opening = isWindowOrDoorPiece(seg.piece.type);
  if (Math.abs(start.dot(edge.normal)) > (opening ? 0.35 : EDGE_TOLERANCE)) return;
  const a = start.dot(edge.direction), b = end.dot(edge.direction);
  const x0 = Math.max(0, Math.min(a, b)), x1 = Math.min(edge.length, Math.max(a, b));
  if (x1 - x0 < JOIN_TOLERANCE) return;
  return { x0, x1, y0: seg.yBase, y1: seg.yTop };
}

function coversEdge(edge: Edge, eave: number): boolean {
  const spans = [...edge.walls, ...edge.openings]
    .filter((span) => span.y1 >= eave - 1.25)
    .sort((a, b) => a.x0 - b.x0);
  let covered = 0;
  for (const span of spans) {
    if (span.x0 > covered + EDGE_TOLERANCE) break;
    covered = Math.max(covered, span.x1);
  }
  return covered >= edge.length - EDGE_TOLERANCE;
}

function isInside(edges: Edge[], x: number, z: number): boolean {
  let inside = false;
  for (const { start, direction, length } of edges) {
    const dx = x - start.x, dz = z - start.y;
    const along = dx * direction.x + dz * direction.y;
    if (along >= -EDGE_TOLERANCE && along <= length + EDGE_TOLERANCE &&
        Math.abs(dx * direction.y - dz * direction.x) <= EDGE_TOLERANCE) return true;
    const endZ = start.y + direction.y * length;
    if ((start.y > z) !== (endZ > z) && dx < dz * direction.x / direction.y) inside = !inside;
  }
  return inside;
}

function alongFoundation(edge: Edge, box: THREE.Box3): Span | undefined {
  let x0 = 0, x1 = edge.length;
  const clip = (start: number, direction: number, min: number, max: number) => {
    if (Math.abs(direction) < 0.001) return start >= min && start <= max;
    const a = (min - start) / direction, b = (max - start) / direction;
    x0 = Math.max(x0, Math.min(a, b));
    x1 = Math.min(x1, Math.max(a, b));
    return x1 - x0 > JOIN_TOLERANCE;
  };
  if (!clip(edge.start.x, edge.direction.x, box.min.x - JOIN_TOLERANCE, box.max.x + JOIN_TOLERANCE) ||
      !clip(edge.start.y, edge.direction.y, box.min.z - JOIN_TOLERANCE, box.max.z + JOIN_TOLERANCE)) return;
  return { x0, x1, y0: box.min.y, y1: box.max.y };
}

/** Distance-switched exterior meshes. Detail batches live in a per-house group across chunk boundaries. */
export class HouseLod {
  private textures?: HouseLodTextures;
  private readonly houses = new Map<string, House>();
  private readonly fades = new Map<House, HouseLodFade>();
  private owners = new Map<string, THREE.Group>();
  private readonly frustum = new THREE.Frustum();
  private readonly clipMatrix = new THREE.Matrix4();
  private readonly shellWindows = new Map<THREE.Group, { glow: THREE.BufferAttribute; shelter: THREE.BufferAttribute; offsets: Map<string, number> }>();

  constructor(private readonly root: THREE.Group, private readonly paint: WallPaintingSystem) {}

  public detailOf = (piece: BuiltPiece): THREE.Group | undefined => this.owners.get(piece.id);

  public updateWindowGlow(piece: BuiltPiece): void {
    const owner = this.owners.get(piece.id);
    const windows = owner && this.shellWindows.get(owner);
    const offset = windows?.offsets.get(piece.id);
    if (!windows || offset === undefined) return;
    const { glow } = windows;
    glow.array.fill(piece.windowGlowLevel ?? 0, offset, offset + 4);
    glow.addUpdateRange(offset, 4);
    glow.needsUpdate = true;
  }

  public updateWindowShelter(piece: BuiltPiece): void {
    const owner = this.owners.get(piece.id);
    const windows = owner && this.shellWindows.get(owner);
    const offset = windows?.offsets.get(piece.id);
    if (!windows || offset === undefined) return;
    const { shelter } = windows;
    shelter.array.fill(piece.glassSheltered ? 1 : 0, offset, offset + 4);
    shelter.addUpdateRange(offset, 4);
    shelter.needsUpdate = true;
  }

  /** Refresh only on committed geometry edits. Returns the pieces whose existing batches must move. */
  public rebuildLayout(pieces: Map<string, BuiltPiece>): BuiltPiece[] {
    for (const [house, fade] of this.fades) this.show(house, fade.targetShell);
    const oldOwners = this.owners;
    this.owners = new Map();
    const previous = new Map(this.houses);
    this.houses.clear();
    const all = Array.from(pieces.values());
    const segments = all.filter((p) => isSolidWallPiece(p.type) || (!isGreenhousePiece(p.type) && isWindowOrDoorPiece(p.type))).map(describeWallSeg);
    // An authored house roof takes precedence over smaller overlapping porch/roof pieces.
    const roofs = all.filter((p) => p.roofConfig && p.worldBoundingBox && !isGreenhousePiece(p.type));
    roofs.sort((a, b) => Number(!!b.roofConfig?.footprint) - Number(!!a.roofConfig?.footprint));
    for (const roof of roofs) {
      if (this.owners.has(roof.id)) continue;
      const existing = previous.get(roof.id);
      const house = this.findHouse(roof, all, segments, existing?.detail);
      if (!house) continue;
      if (existing?.shell && existing.shellKey === house.shellKey) {
        house.shell = existing.shell;
        existing.shell = undefined;
        previous.delete(roof.id);
      }
      this.houses.set(roof.id, house);
    }
    for (const [id, house] of previous) {
      this.disposeShell(house);
      if (!this.houses.has(id)) house.detail.removeFromParent();
    }
    return all.filter((piece) => oldOwners.get(piece.id) !== this.owners.get(piece.id));
  }

  private findHouse(roof: BuiltPiece, pieces: BuiltPiece[], segments: WallSeg[], reuse?: THREE.Group): House | undefined {
    const cfg = roof.roofConfig!;
    const loop = cfg.footprint ?? [[cfg.minX, cfg.minZ], [cfg.maxX, cfg.minZ], [cfg.maxX, cfg.maxZ], [cfg.minX, cfg.maxZ]];
    const points = loop.map(([x, z]) => new THREE.Vector3(x, 0, z).applyQuaternion(roof.quaternion).add(roof.position))
      .map(({ x, z }) => new THREE.Vector2(x, z));
    if (THREE.ShapeUtils.area(points) < 0) points.reverse();
    const edges: Edge[] = [];
    for (let i = 0; i < points.length; i++) {
      const start = points[i];
      const direction = points[(i + 1) % points.length].clone().sub(start);
      const length = direction.length();
      if (length < EDGE_TOLERANCE) continue;
      direction.multiplyScalar(1 / length);
      edges.push({ start, direction, length, normal: new THREE.Vector2(direction.y, -direction.x), walls: [], openings: [], foundations: [] });
    }
    if (edges.length < 3) return;
    const bounds = roof.worldBoundingBox!.clone();
    const baseY = roof.position.y;
    const exterior = new Set<BuiltPiece>();
    let bottom = baseY;
    for (const seg of segments) {
      if (this.owners.has(seg.piece.id) || seg.yBase > baseY + EDGE_TOLERANCE || seg.yTop < baseY - 12 ||
          !bounds.containsPoint(probe.set(seg.piece.position.x, bounds.max.y, seg.piece.position.z))) continue;
      if (seg.yTop > baseY + 0.35) continue;
      let match: { edge: Edge; span: Span } | undefined;
      for (const edge of edges) {
        const span = wallSpan(edge, seg);
        if (span) { match = { edge, span }; break; }
      }
      if (!match) continue;
      const { edge, span } = match;
      if (isSolidWallPiece(seg.piece.type)) {
        edge.walls.push({ ...span, piece: seg.piece, side: seg.left.dot(edge.normal) > 0 ? 'left' : 'right' });
        bottom = Math.min(bottom, span.y0);
      } else {
        const center = seg.piece.position;
        const along = (center.x - edge.start.x) * edge.direction.x + (center.z - edge.start.y) * edge.direction.y;
        edge.openings.push({ ...span, piece: seg.piece, face: seg.left.dot(edge.normal) > 0 ? 1 : -1,
          fullRight: along + seg.halfW, fullWidth: 2 * seg.halfW });
      }
      exterior.add(seg.piece);
    }
    // Open structures, incomplete construction and roofs that do not match the walls keep full detail.
    if (bottom === baseY || edges.some((edge) => !coversEdge(edge, baseY))) return;

    const detail = reuse ?? new THREE.Group();
    detail.name = `HouseLOD0_${roof.id}`;
    if (!reuse) this.root.add(detail);
    const house: House = { detail, edges, roofs: [roof], bounds, shellKey: '' };
    bounds.min.y = Math.min(bounds.min.y, bottom);
    this.owners.set(roof.id, detail);
    for (const piece of exterior) this.owners.set(piece.id, detail);
    for (const piece of pieces) {
      const box = piece.worldBoundingBox;
      if (!box || this.owners.has(piece.id) || isGreenhousePiece(piece.type) ||
          box.max.y < bottom - 0.35 || piece.position.y > baseY + EDGE_TOLERANCE ||
          !isInside(edges, piece.position.x, piece.position.z)) continue;
      const kind = pieceTraits(piece.type)?.kind;
      // A deck, wing, or second roof extending outside this footprint draws independently.
      if (kind !== 'wall' && kind !== 'door' && kind !== 'window' && kind !== 'doorway' &&
          ![box.min.x, box.max.x].every((x) => [box.min.z, box.max.z].every((z) => isInside(edges, x, z)))) continue;
      if (kind === 'wall' || isWindowOrDoorPiece(piece.type)) {
        const seg = describeWallSeg(piece);
        if (seg.yTop > baseY + 0.35 || ![seg.p1, seg.p2].every((p) => isInside(edges, p.x, p.y))) continue;
      }
      if (kind === 'roof') {
        if (!piece.roofConfig) continue;
        house.roofs.push(piece);
      }
      if (kind === 'foundation') {
        for (const edge of edges) {
          const span = alongFoundation(edge, box);
          if (span) edge.foundations.push(span);
        }
      }
      bounds.union(box);
      this.owners.set(piece.id, detail);
    }
    house.shellKey = JSON.stringify([
      edges.map(({ start, direction, length, walls, openings, foundations }) => [
        start.toArray(), direction.toArray(), length,
        walls.map(({ x0, x1, y0, y1, piece, side }) => [x0, x1, y0, y1, piece.id, side]),
        openings.map(({ x0, x1, y0, y1, piece, face, fullRight, fullWidth }) => [x0, x1, y0, y1, piece.id, face, fullRight, fullWidth]),
        foundations,
      ]),
      house.roofs.map((piece) => [piece.position.toArray(), piece.quaternion.toArray(), piece.roofStyle, piece.roofAtticFinish, piece.roofConfig]),
    ]);
    return house;
  }

  public invalidateShells(pieceIds: Iterable<string>): void {
    const changed = new Set<THREE.Group>();
    for (const id of pieceIds) {
      const owner = this.owners.get(id);
      if (owner) changed.add(owner);
    }
    for (const house of this.houses.values()) if (changed.has(house.detail)) this.disposeShell(house);
  }

  public revealDetail(): void {
    for (const house of this.houses.values()) this.show(house, false);
  }

  public update(camera: THREE.PerspectiveCamera, forceDetail: boolean, performanceMode: boolean, now: number | null = performance.now()): void {
    if (forceDetail) {
      this.revealDetail();
      return;
    }
    camera.updateMatrixWorld();
    this.clipMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.clipMatrix);
    const budget = performanceMode ? 1 : 2;
    // Finish or reverse active transitions before admitting new ones this frame.
    for (const [house, fade] of this.fades) {
      const target = this.wantsShell(house, camera, performanceMode, fade.targetShell);
      if (now === null || this.fades.size > budget || !this.frustum.intersectsBox(house.bounds) || house.bounds.containsPoint(camera.position)) {
        this.show(house, target);
        continue;
      }
      if (fade.targetShell === target) {
        const step = Math.max(0, now - fade.lastUpdate) / FADE_MS;
        fade.weight = THREE.MathUtils.clamp(fade.weight + (target ? step : -step), 0, 1);
      }
      fade.targetShell = target;
      fade.lastUpdate = now;
      if (fade.weight === (target ? 1 : 0)) this.show(house, target);
      else fade.apply(house.detail, house.shell!);
    }

    let built = false;
    for (const house of this.houses.values()) {
      if (this.fades.has(house)) continue;
      const wasShell = !house.detail.visible;
      const useShell = this.wantsShell(house, camera, performanceMode, wasShell);
      if (useShell === wasShell) continue;
      const inView = this.frustum.intersectsBox(house.bounds);
      const animate = inView && now !== null && !house.bounds.containsPoint(camera.position);
      if (animate && this.fades.size >= budget) continue;
      if (useShell && !house.shell) {
        if (!inView || built) continue;
        const textures = this.textures ??= new HouseLodTextures(this.paint);
        const windows = new Map<string, number>();
        const geometry = buildShell(house, this.paint, textures, windows);
        this.shellWindows.set(house.detail, {
          glow: geometry.getAttribute('houseGlow') as THREE.BufferAttribute,
          shelter: geometry.getAttribute('houseGlassShelter') as THREE.BufferAttribute,
          offsets: windows,
        });
        house.shell = new THREE.Mesh(geometry, textures.material);
        house.shell.name = house.detail.name.replace('LOD0', 'LOD1');
        house.shell.matrixAutoUpdate = false;
        this.root.add(house.shell);
        built = true;
      }
      if (animate && house.shell) {
        const fade = new HouseLodFade(useShell, wasShell ? 1 : 0, now);
        this.fades.set(house, fade);
        fade.apply(house.detail, house.shell);
        house.detail.visible = house.shell.visible = true;
      } else {
        this.show(house, useShell);
      }
    }
  }

  private wantsShell(house: House, camera: THREE.PerspectiveCamera, performanceMode: boolean, wasShell: boolean): boolean {
    const distance = house.bounds.distanceToPoint(camera.position);
    const minDistance = performanceMode ? 32 : 42;
    if (distance <= minDistance + (wasShell ? 0 : 5)) return false;
    const projectedHeight = (house.bounds.max.y - house.bounds.min.y) * camera.projectionMatrix.elements[5] / (2 * distance);
    return projectedHeight < (performanceMode ? 0.24 : 0.19) + (wasShell ? 0.025 : 0);
  }

  public clear(): void {
    for (const house of this.houses.values()) {
      this.disposeShell(house);
      house.detail.removeFromParent();
    }
    this.houses.clear();
    this.owners.clear();
  }

  public dispose(): void {
    this.clear();
    this.textures?.dispose();
  }

  private show(house: House, simplified: boolean): void {
    const fade = this.fades.get(house);
    if (fade) {
      fade.restore();
      this.fades.delete(house);
    }
    house.detail.visible = !simplified;
    if (house.shell) house.shell.visible = simplified;
  }

  private disposeShell(house: House): void {
    this.show(house, false);
    this.shellWindows.delete(house.detail);
    house.shell?.removeFromParent();
    house.shell?.geometry.dispose();
    house.shell = undefined;
  }
}

const probe = new THREE.Vector3();

function buildShell(house: House, paint: WallPaintingSystem, textures: HouseLodTextures, windows: Map<string, number>): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], layers: number[] = [], indices: number[] = [];
  const cornerDistances: number[] = [];
  const snow = new RoofSnowAttributes();
  const glowLevels = new Map<number, number>();
  const sheltered = new Set<number>();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  function face(points: THREE.Vector3[], normal: THREE.Vector3, layer: number, uv: THREE.Vector2[],
    triangles = [[0, 1, 2], [0, 2, 3]], snowData?: number[][], corners?: number[][]): void {
    const start = positions.length / 3;
    for (const [i, p] of points.entries()) {
      positions.push(p.x, p.y, p.z);
      normals.push(Math.round(normal.x * 127), Math.round(normal.y * 127), Math.round(normal.z * 127));
      layers.push(layer);
      snow.push(snowData?.[i]);
      cornerDistances.push(corners?.[i][0] ?? NO_WALL_CORNER, corners?.[i][1] ?? NO_WALL_CORNER);
    }
    for (const point of uv) uvs.push(point.x, point.y);
    for (const [a, b, c] of triangles) {
      const front = ab.subVectors(points[b], points[a]).cross(ac.subVectors(points[c], points[a])).dot(normal) > 0;
      indices.push(start + a, start + (front ? b : c), start + (front ? c : b));
    }
  }

  for (const [edgeIndex, edge] of house.edges.entries()) {
    const prev = house.edges[(edgeIndex + house.edges.length - 1) % house.edges.length];
    const next = house.edges[(edgeIndex + 1) % house.edges.length];
    const convexStart = prev.direction.cross(edge.direction) > WALL_CORNER_MIN_TURN;
    const convexEnd = edge.direction.cross(next.direction) > WALL_CORNER_MIN_TURN;
    const normal = new THREE.Vector3(edge.normal.x, 0, edge.normal.y);
    const panel = (span: Span, layer: number, tileWidth: number, tileHeight: number, originX = 0, originY = 0,
      inset = 0, offset = 0, corners?: WallCornerEnds) => {
      const at = (x: number, y: number) => new THREE.Vector3(edge.start.x + edge.direction.x * x, y, edge.start.y + edge.direction.y * x)
        .addScaledVector(normal, offset);
      const uv = (x: number, y: number) => new THREE.Vector2(
        inset + (1 - 2 * inset) * (x - originX) / tileWidth,
        inset + (1 - 2 * inset) * (y - originY) / tileHeight,
      );
      const distances = corners && [span.x0, span.x1, span.x1, span.x0].map(x => wallCornerDistances(x, corners));
      face([at(span.x0, span.y0), at(span.x1, span.y0), at(span.x1, span.y1), at(span.x0, span.y1)],
        normal, layer, [uv(span.x0, span.y0), uv(span.x1, span.y0), uv(span.x1, span.y1), uv(span.x0, span.y1)],
        undefined, undefined, distances);
    };
    const walls = edge.walls.map((wall) => ({ ...wall, finish: paint.getFaceWallpaper(wall.piece.id, wall.side) }));
    walls.sort((a, b) => a.y0 - b.y0 || a.y1 - b.y1 || a.x0 - b.x0);
    for (let i = 0; i < walls.length; i++) {
      const wall = walls[i];
      if (wall.finish === HALF_TIMBER_WALLPAPER_ID) {
        const [width, height] = getWallSize(wall.piece.type);
        const center = new THREE.Vector2(wall.piece.position.x, wall.piece.position.z).sub(edge.start).dot(edge.direction);
        panel(wall, textures.wall(wall.finish), -width, height, center + width / 2, wall.y0);
        continue;
      }
      while (i + 1 < walls.length) {
        const continuation = walls[i + 1];
        if (continuation.finish !== wall.finish || Math.abs(continuation.y0 - wall.y0) > JOIN_TOLERANCE ||
            Math.abs(continuation.y1 - wall.y1) > JOIN_TOLERANCE || continuation.x0 > wall.x1 + JOIN_TOLERANCE) break;
        wall.x1 = Math.max(wall.x1, continuation.x1);
        i++;
      }
      const { width, height } = paint.getTileSize(wall.finish);
      const overlaps = (other: Span) => Math.min(wall.y1, other.y1) - Math.max(wall.y0, other.y0) > JOIN_TOLERANCE;
      const trim = isLapSiding(wall.finish);
      const start = trim && convexStart && wall.x0 <= EDGE_TOLERANCE &&
        prev.walls.some(w => prev.length - w.x1 <= EDGE_TOLERANCE && overlaps(w));
      const end = trim && convexEnd && edge.length - wall.x1 <= EDGE_TOLERANCE &&
        next.walls.some(w => w.x0 <= EDGE_TOLERANCE && overlaps(w));
      const corners = start || end ? { start: start ? wall.x0 : undefined, end: end ? wall.x1 : undefined } : undefined;
      // Match LOD0's signed world-space U on the same outward-facing side.
      panel(wall, textures.wall(wall.finish), -width, height, -edge.start.dot(edge.direction), wall.y0, 0, 0, corners);
    }
    for (const span of edge.foundations) panel(span, textures.foundation, 2, 2);
    for (const [i, opening] of edge.openings.entries()) {
      const { piece, face, fullRight, fullWidth, y0, y1 } = opening;
      // A flat cutout sits just outside the wall so curved corners reveal the original finish.
      const offset = positions.length / 3;
      windows.set(piece.id, offset);
      if (piece.windowGlowLevel) glowLevels.set(offset, piece.windowGlowLevel);
      if (piece.glassSheltered) sheltered.add(offset);
      panel(opening, textures.opening(piece, face), -fullWidth, y1 - y0, fullRight, y0, HOUSE_TILE_INSET, 0.025 + i * 0.001);
    }
  }

  for (const roof of house.roofs) {
    const cfg = roof.roofConfig!;
    const shape = solveBaseRoofShape(cfg);
    const snowEdges = RoofSnowEdges.outline(shape.outline);
    const world = (points: THREE.Vector3[]) => points.map((p) => p.clone().applyQuaternion(roof.quaternion).add(roof.position));
    const layer = textures.roof(roof.roofStyle ?? DEFAULT_ROOF_STYLE);
    const uvScale = cfg.uvScale ?? 1;
    const inverseRotation = roof.quaternion.clone().invert();
    for (const slope of shape.top) {
      const points = world(slope);
      const polygon = slope.map((p) => new THREE.Vector2(p.x, p.z));
      const triangles = THREE.ShapeUtils.triangulateShape(polygon, []);
      if (!triangles.length) continue;
      const [a, b, c] = triangles[0];
      const normal = points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a])).normalize();
      if (normal.y < 0) normal.negate();
      const localNormal = normal.clone().applyQuaternion(inverseRotation);
      const across = new THREE.Vector3(localNormal.z, 0, -localNormal.x).normalize();
      const rise = new THREE.Vector3().crossVectors(localNormal, across).y;
      const uv = slope.map((p) => Math.abs(localNormal.y) > 0.985
        ? new THREE.Vector2(p.x * uvScale, p.z * uvScale)
        : new THREE.Vector2(p.dot(across) * uvScale, p.y / rise * uvScale));
      for (const triangle of triangles) {
        snowEdges.triangle(triangle.map((i) => ({ point: slope[i], uv: uv[i] })), (vertices, data) => {
          face(world(vertices.map(({ point }) => point)), normal, layer, vertices.map(({ uv }) => uv), [[0, 1, 2]], data);
        });
      }
    }
    const attic = getRoofAtticFinish(roof);
    for (const wall of shape.attic) {
      const { pts, out, gableId } = wall;
      const normal = out.clone().applyQuaternion(roof.quaternion);
      const contour = pts.map((p) => projectGablePoint(p, out));
      const window = gableId !== undefined && cfg.gableWindows?.includes(gableId) ? fitGableWindow(wall) : null;
      const points = window?.points ?? pts;
      const polygon = window ? points.map((p) => projectGablePoint(p, out)) : contour;
      const triangles = window?.triangles ?? THREE.ShapeUtils.triangulateShape(contour, []);
      const uv = attic.fitted ? fitAtticFaceUvs(polygon, contour) : polygon.map((p) => new THREE.Vector2(p.x / attic.width, p.y / attic.height));
      face(world(points), normal, textures.surface(attic.material), uv, triangles);
      for (const part of window?.parts ?? []) {
        face(world(part.pts), normal, textures.gableWindow(part.mat), part.pts.map((p) => projectGablePoint(p, out)));
      }
    }
    for (const edge of garlandEdges(roof)) {
      const { points, uv } = garlandStripQuad(edge);
      face(points, edge.out, HOUSE_GARLAND_TILE, uv);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Int8BufferAttribute(normals, 3, true));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute(WALL_CORNER_DISTANCE, new THREE.Float32BufferAttribute(cornerDistances, 2));
  snow.apply(geometry);
  geometry.setAttribute('houseTile', new THREE.Uint8BufferAttribute(layers, 1));
  const glow = new Uint8Array(layers.length);
  for (const [offset, level] of glowLevels) glow.fill(level, offset, offset + 4);
  geometry.setAttribute('houseGlow', new THREE.BufferAttribute(glow, 1).setUsage(THREE.DynamicDrawUsage));
  const shelter = new Uint8Array(layers.length);
  for (const offset of sheltered) shelter.fill(1, offset, offset + 4);
  geometry.setAttribute('houseGlassShelter', new THREE.BufferAttribute(shelter, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

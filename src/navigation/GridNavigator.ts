import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld, NPC_GHOST_COLLIDERS } from '../physics/PhysicsWorld';
import type { RoadClearance, RoadEdge, RoadGraph, RoadNode } from './RoadGraph';

/**
 * Pathfinding for agents in an open, player-buildable world.
 *
 * A pre-baked navmesh would go stale the moment the player builds a wall, so the walkable space is
 * a lazily sampled 2.5D grid built straight from the physics world:
 * - a cell (0.5 m) is sampled only when a search touches it: one downward ray finds the floor (terrain,
 *   building floor, stair step) and one box overlap checks there is body-sized headroom (no wall, tree,
 *   fence, closed door). Results are cached and the cache is dropped when the world revision changes
 *   (building placed/removed/door toggled, props moved), so new houses are respected instantly;
 * - cells are keyed by the floor level they were sampled from, so ground and upper floors coexist;
 * - neighbours connect only within a step height, or a steeper rise when a probe between them finds a
 *   continuous ramp (45° stair colliders), so stairs work while cliffs, ledges and walls don't; no
 *   corner cutting.
 *
 * Search, cheapest first (most open-world requests never reach A*):
 * 1. straight line: walk the segment through the grid; if clear, the path is just the target;
 * 2. A* (octile heuristic, binary heap) inside a window around start and goal, with a node budget.
 *    If the budget runs out the path to the node closest to the goal is returned (partial path),
 *    and the agent re-plans from there;
 * 3. string pulling: waypoints are dropped while the line of sight between neighbours is clear, so
 *    agents walk straight lines instead of grid zigzags.
 *
 * Doors: a 0.84 m doorway is narrower than two grid cells, so cell centres rarely fit through it. Cells
 * inside a door opening, within DOOR_BAND of its plane, are tested on the doorway's centre line with
 * the door's own colliders ignored, which makes doorways walkable whether the door is open or closed;
 * cells further out see the permanent frame. Door waypoints line up NPCs with the opening and tell
 * them which door to open. Near those waypoints, clearance is checked at the actual route positions.
 *
 * Cost control: cached cells are free, only new physics samples cost (~30 us each). Each findPath
 * call may take at most `sampleBudget` new samples; when it runs out the search returns the best
 * partial path and flags `lastPartial`, the agent starts walking and re-plans a moment later with
 * a warmer cache. So a cold search around a big house is spread over a few frames, never a spike.
 */

export interface NavConfig {
  cell: number;
  /** Clearance box half-width (agent radius, slightly less so 1 m doorways fit). */
  radius: number;
  height: number;
  maxStepUp: number;
  maxDrop: number;
  /** Lowest walkable floor (e.g. the water surface for agents that don't swim). */
  minFloorY: () => number;
  /** Traversable water height at the agent’s feet, or NaN for ordinary ground sampling. */
  waterPathHeight?: (x: number, z: number, refY: number, floorY: number) => number;
  /** Door openings, re-read when the revision changes. */
  doors?: () => NavDoor[];
  /**
   * Stair flights (their two walkable ends), re-read when the revision changes. Searches for a goal
   * on another floor head for the stairs instead of the spot right under / over the goal.
   */
  stairs?: () => NavStairs[];
  /** Small world edits since the last call: only the cells around them are forgotten. */
  edits?: () => { x: number; y: number; z: number; r: number }[];
  roads?: { graph: RoadGraph; ground: (x: number, z: number) => number; revision: () => string };
}

export interface NavDoor {
  id: string;
  /** Floor centre of the opening. */
  x: number;
  y: number;
  z: number;
  /** Horizontal normal of the door plane. */
  nx: number;
  nz: number;
  /** Clear half-width between the jambs. */
  half: number;
  /** Body holding the frame and leaf colliders (ignored when testing doorway cells). */
  body: RAPIER.RigidBody | null;
  /** A leaf that can be opened during traversal. */
  closedLeaf?: number;
}

export interface NavStairs {
  bottom: { x: number; y: number; z: number };
  top: { x: number; y: number; z: number };
}

/** A path waypoint; `door` is set on the points just before and after a doorway. */
export type PathPoint = THREE.Vector3 & { door?: NavDoor; doorExit?: boolean; precise?: boolean };

export interface RouteInspection {
  path: PathPoint[];
  source: 'direct' | 'roads' | 'grid' | 'none';
  roadLegs: { from: PathPoint; path: PathPoint[] }[];
  samples: number;
  ms: number;
  outcome: 'complete' | 'partial' | 'unreachable';
}

interface Cell {
  walkable: boolean;
  y: number;
}

interface Node {
  key: number;
  cx: number;
  cz: number;
  y: number;
  g: number;
  f: number;
  parent: Node | null;
  closed: boolean;
  heapIndex: number;
}

const SQRT2 = Math.SQRT2;
/** Steepest rise between neighbouring cells on a ramp (45° stairs: 0.5 m per cell, plus slack). */
const MAX_SLOPE_STEP = 0.62;
/**
 * Grid cells this close to the plane can represent a doorway even if their centres land by a jamb.
 * The actual approach and crossing are sampled separately against the frame.
 */
const DOOR_BAND = 0.4;
const DOOR_APPROACH = 0.7;
// Local detours along a wall. Keep the exact cylinder probes bounded.
const DOOR_DETOUR = 6;
/** Within this (m) of a goal on another floor, a partial search stops short instead of walking under it. */
const SEARCH_NEAR = 6;
const ROAD_MIN_DISTANCE = 18;
const DIRS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

export class GridNavigator {
  private cells = new Map<number, Cell>();
  /** Steep cell-to-cell climbs already checked for a continuous ramp (edge key → ok). */
  private slopes = new Map<number, boolean>();
  private revision: number | string = -1;
  private sampleWater = false;
  /** Open door leaves are no obstacle for villagers (they walk through them). */
  private readonly solid = (c: RAPIER.Collider): boolean => !NPC_GHOST_COLLIDERS.has(c.handle);
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly sightRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  private readonly box: RAPIER.Cuboid;
  private readonly doorClearance: RAPIER.Cylinder;
  private readonly identity = { x: 0, y: 0, z: 0, w: 1 };
  private readonly flags =
    RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS;
  /** Raw physics queries done (for profiling). */
  public samples = 0;
  /** True when the last findPath stopped early (budget) and returned a partial path. */
  public lastPartial = false;
  /**
   * With lastPartial: the search ran out of samples before returning a usable path.
   * Calling again continues with a warmer cache.
   */
  public lastSearching = false;
  private sampleLimit = Infinity;
  private roadProbeLimit = Infinity;
  private roadRevision?: string;
  private isolatedRoads?: RoadClearance;
  private inspection?: RouteInspection;
  private readonly structureEdits: THREE.Box3[] = [];
  private structureReset = false;
  private doors: NavDoor[] = [];
  private stairs: NavStairs[] = [];

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly getRevision: () => number | string,
    public readonly cfg: NavConfig
  ) {
    // Starts above step height so stairs and kerbs don't count as obstacles
    this.box = new RAPIER.Cuboid(cfg.radius, (cfg.height - cfg.maxStepUp) / 2, cfg.radius);
    this.doorClearance = new RAPIER.Cylinder(this.box.halfExtents.y, cfg.radius);
  }

  /** Forgets every cached cell (e.g. a save was loaded: cells sampled meanwhile saw a half-built world). */
  public reset(): void {
    this.cells.clear();
    this.slopes.clear();
    this.revision = -1;
    if (this.isolatedRoads) this.isolatedRoads = new WeakMap();
    else this.cfg.roads?.graph.invalidateAll();
  }

  public refreshRoadClearance(): void {
    const roads = this.cfg.roads;
    if (!roads) return;
    const revision = roads.revision();
    if (revision !== this.roadRevision) {
      this.roadRevision = revision;
      if (this.isolatedRoads) this.isolatedRoads = new WeakMap();
      else roads.graph.invalidateAll();
    }
    this.checkRevision();
  }

  public worldRevision(): number | string { return this.getRevision(); }

  public structureChanged(bounds: THREE.Box3): void {
    if (bounds.isEmpty()) return;
    const { min, max } = bounds;
    this.cfg.roads?.graph.invalidateBounds(min.x, min.z, max.x, max.z);
    if (this.structureReset) return;
    if (this.structureEdits.length >= 48) {
      this.structureEdits.length = 0;
      this.structureReset = true;
    } else {
      this.structureEdits.push(bounds);
    }
  }

  /** Fresh grid and per-edge clearance caches for an A/B run over the live world. */
  public forkForTest(useRoads: boolean): GridNavigator {
    const nav = new GridNavigator(this.physics, this.getRevision, {
      ...this.cfg,
      edits: undefined,
      roads: useRoads ? this.cfg.roads : undefined,
    });
    if (nav.cfg.roads) nav.isolatedRoads = new WeakMap();
    return nav;
  }

  public inspectPath(start: THREE.Vector3, goal: THREE.Vector3, nodes: number, budget: number): RouteInspection {
    const result: RouteInspection = { path: [], source: 'none', roadLegs: [], samples: 0, ms: 0, outcome: 'unreachable' };
    this.inspection = result;
    const samples = this.samples, time = performance.now();
    try {
      result.path = this.findPath(start, goal, nodes, budget);
      const end = result.path[result.path.length - 1];
      result.outcome = !this.lastPartial && end && end.distanceTo(goal) <= 0.9 ? 'complete'
        : this.lastPartial || end ? 'partial' : 'unreachable';
      return result;
    } finally {
      result.ms = performance.now() - time;
      result.samples = this.samples - samples;
      this.inspection = undefined;
    }
  }

  /** A door opened or closed: re-read the openings (which side the leaves stand on) and resample around it. */
  public doorToggled(p: THREE.Vector3): void {
    this.doors = this.cfg.doors?.() ?? [];
    this.invalidateAround(p, 2.5);
  }

  /** Forget cells around a point (e.g. when an agent got stuck on something the cache missed). */
  public invalidateAround(p: THREE.Vector3, radius: number): void {
    this.cfg.roads?.graph.invalidateAround(p.x, p.z, radius);
    const r = Math.ceil(radius / this.cfg.cell);
    const cx = this.toCell(p.x);
    const cz = this.toCell(p.z);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let lv = -3; lv <= 3; lv++) {
          const key = this.key(cx + dx, cz + dz, this.level(p.y) + lv) * 2;
          this.cells.delete(key);
          this.cells.delete(key + 1);
        }
      }
    }
    this.slopes.clear();
  }

  /**
   * Path from `start` to `goal` as world points (the first point is the next waypoint, the last is
   * the goal or the closest reachable point). Empty when no progress is possible.
   */
  public findPath(start: THREE.Vector3, goal: THREE.Vector3, maxNodes = 2500, sampleBudget = 160,
    doorSearchRadius = DOOR_DETOUR, preciseGoal = false, aroundEnclosure = false): PathPoint[] {
    if (this.cfg.roads) this.refreshRoadClearance();
    else this.checkRevision();
    this.lastPartial = false;
    this.lastSearching = false;
    this.sampleLimit = this.samples + sampleBudget;
    this.sampleWater = !!this.cfg.waterPathHeight;
    try {
      return this.plan(start, goal, maxNodes, true, doorSearchRadius, preciseGoal, aroundEnclosure);
    } finally {
      this.sampleLimit = Infinity;
      this.sampleWater = false;
    }
  }

  private plan(start: THREE.Vector3, goal: THREE.Vector3, maxNodes: number, useRoads = true,
    doorSearchRadius = DOOR_DETOUR, preciseGoal = false, aroundEnclosure = false): PathPoint[] {
    // An agent can stand safely beside the wall while the centre of its grid cell intersects it.
    const startNeedsExact = !this.snap(start.x, start.z, start.y);
    const s = this.routeEndpoint(start, startNeedsExact);
    if (!s) {
      // Pressed against a wall: the agent's own cell fails the clearance test, step off it first
      const free = this.nearestWalkable(start, 2);
      if (!free) return [];
      const off = new THREE.Vector3(free.x, free.y, free.z) as PathPoint;
      return [off, ...this.plan(off, goal, maxNodes, useRoads, doorSearchRadius, preciseGoal, aroundEnclosure)];
    }
    let g = this.routeEndpoint(goal, preciseGoal);
    if (!g) g = this.nearestWalkable(goal);
    if (!g) return [];
    const goalPt = new THREE.Vector3(g.x, g.y, g.z) as PathPoint;
    if (preciseGoal) goalPt.precise = true;

    // Try the aligned doorway route even if a straight line would hit the jamb.
    const direct = this.withDoorPoints(start.x, start.z, s.y, [goalPt]);
    if (startNeedsExact) direct[0].precise = true;
    // A route starting inside the frame may leave on the same side of its plane.
    // That leg still needs exact clearance instead of the grid's shifted door cells.
    if (direct.length === 1) {
      const door = this.doorwayAt(start, 0.25);
      if (door && Math.hypot(goalPt.x - door.x, goalPt.z - door.z) <= 2.5) {
        goalPt.door = door;
        goalPt.doorExit = true;
      }
    }
    if (this.legsClear(start.x, start.z, s.y, direct)) {
      if (this.inspection && useRoads) this.inspection.source = 'direct';
      return direct;
    }
    delete goalPt.door;
    delete goalPt.doorExit;

    // A path parallel to a wall can start in a blocked grid cell on either side.
    // Try the nearby opening explicitly before searching from those cell centres.
    if (direct.length === 1) {
      const door = this.doorBetween(start, goalPt, 'detour', doorSearchRadius);
      if (door) {
        const side = Math.sign((start.x - door.x) * door.nx + (start.z - door.z) * door.nz);
        const via = this.doorCrossing(start.x, start.z, door, side);
        if (startNeedsExact) via[0].precise = true;
        via.push(goalPt);
        if (this.legsClear(start.x, start.z, s.y, via)) {
          if (this.inspection && useRoads) this.inspection.source = 'direct';
          return via;
        }
      }
    }

    const roadPath = useRoads && this.tryRoadPath(s, goalPt);
    if (roadPath) return roadPath;
    if (aroundEnclosure) {
      const viaEntrance = this.planAroundEnclosure(start, goalPt, maxNodes, doorSearchRadius);
      if (viaEntrance) return viaEntrance;
    }

    // 2. A*
    if (this.inspection && useRoads) this.inspection.source = 'grid';
    const nodes = this.astar(s, g, maxNodes, doorSearchRadius);
    if (nodes.length === 0) return [];

    // 3. String pulling. Keep the doorway waypoints so agents align before crossing.
    const raw = nodes.map((n) => new THREE.Vector3(this.toWorld(n.cx), n.y, this.toWorld(n.cz)) as PathPoint);
    const pts = this.withDoorPoints(start.x, start.z, s.y, raw);
    const out: PathPoint[] = [];
    let ax = start.x, az = start.z, ay = s.y;
    let i = 0;
    while (i < pts.length) {
      let last = i;
      while (last < pts.length - 1 && !pts[last].door) last++;
      let j = last;
      // Smoothing checks only cells A* already sampled, so it never spends extra queries
      while (j > i && !this.lineWalkable(ax, az, ay, pts[j].x, pts[j].z, true, pts[j].y)) j--;
      out.push(pts[j]);
      // A doorway pair: straight through to the waypoint on the far side
      if (pts[j].door && pts[j + 1]?.door === pts[j].door) out.push(pts[++j]);
      ax = pts[j].x;
      az = pts[j].z;
      ay = pts[j].y;
      i = j + 1;
    }
    // A* stops at a cell centre. Reach the requested point within that cell
    // when the real final step is clear, e.g. at a tight bedside approach.
    if (this.toCell(ax) === this.toCell(goalPt.x) && this.toCell(az) === this.toCell(goalPt.z) &&
        Math.hypot(goalPt.x - ax, goalPt.z - az) > 0.001 && Math.abs(ay - goalPt.y) < 0.35 &&
        Math.abs(this.segmentHeight(ax, az, ay, goalPt.x, goalPt.z, false, undefined, undefined, undefined, true) - goalPt.y) < 0.35) {
      out.push(goalPt);
    }
    if (startNeedsExact && out.length) out[0].precise = true;
    return out;
  }

  /** For a job behind the long side of a building, head around to the entrance before aiming inside. */
  private planAroundEnclosure(start: THREE.Vector3, goal: PathPoint, maxNodes: number, radius: number): PathPoint[] | null {
    const candidates: { outside: PathPoint; inside: PathPoint; distance: number }[] = [];
    for (const door of this.doors) {
      if (Math.abs(start.y - door.y) >= 0.8 || Math.abs(goal.y - door.y) >= 0.8) continue;
      const side = Math.sign((goal.x - door.x) * door.nx + (goal.z - door.z) * door.nz);
      const startSide = Math.sign((start.x - door.x) * door.nx + (start.z - door.z) * door.nz);
      // The normal door detour already handles a start on the opposite side of its plane.
      if (!side || startSide !== side) continue;
      const outside = this.doorPoint(door, -side);
      const inside = this.doorPoint(door, side, true);
      const approach = start.distanceTo(outside);
      const departure = inside.distanceTo(goal);
      if (approach <= radius && departure <= radius) candidates.push({ outside, inside, distance: approach + departure });
    }
    candidates.sort((a, b) => a.distance - b.distance);
    for (const { outside, inside } of candidates.slice(0, 4)) {
      if (!this.sightClear(inside, goal) || this.sightClear(start, inside)) continue;
      const approach = this.plan(start, outside, maxNodes);
      if (this.lastPartial) return approach;
      const entry = approach.at(-1);
      if (!entry || entry.distanceToSquared(outside) > 0.04) continue;

      if (!this.legsClear(outside.x, outside.z, outside.y, [inside])) continue;
      const departure = this.plan(inside, goal, maxNodes, false, DOOR_DETOUR, !!goal.precise);
      if (!departure.length && !this.lastPartial) continue;
      approach[approach.length - 1] = outside;
      return [...approach, inside, ...departure];
    }
    return null;
  }

  private sightClear(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const ray = this.sightRay;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance < 0.05) return true;
    ray.origin.x = a.x;
    ray.origin.y = a.y + 1;
    ray.origin.z = a.z;
    ray.dir.x = dx / distance;
    ray.dir.y = dy / distance;
    ray.dir.z = dz / distance;
    this.samples++;
    return !this.physics.world.castRay(ray, distance, true, this.flags, undefined, undefined, undefined, this.solid);
  }

  private tryRoadPath(start: { x: number; y: number; z: number }, goal: PathPoint): PathPoint[] | null {
    const roads = this.cfg.roads;
    if (!roads || Math.hypot(start.x - goal.x, start.z - goal.z) < ROAD_MIN_DISTANCE) return null;
    const { graph, ground } = roads;
    const starts = graph.candidates(start), ends = graph.candidates(goal);
    if (!starts.length || !ends.length) return null;

    // Leave most cold samples available for the ordinary search if the road cannot be used.
    this.roadProbeLimit = this.samples + Math.floor(Math.max(0, this.sampleLimit - this.samples) * 0.45);
    const startPoint = new THREE.Vector3(start.x, start.y, start.z);
    const access = new Map<RoadNode, PathPoint[]>(), exits = new Map<RoadNode, PathPoint[]>();
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const route = graph.route(start, goal, starts, ends, this.isolatedRoads);
        if (!route.length) return null;
        const first = route[0].node, last = route[route.length - 1].node;
        if (route.length === 1) {
          starts.splice(starts.indexOf(first), 1);
          continue;
        }
        const entry = access.get(first) ?? this.roadConnector(startPoint, this.roadPoint(first, ground));
        if (!entry) {
          if (this.samples >= this.roadProbeLimit) return null;
          starts.splice(starts.indexOf(first), 1);
          continue;
        }
        access.set(first, entry);
        const lastPoint = this.roadPoint(last, ground);
        const exit = exits.get(last) ?? (lastPoint && this.roadConnector(lastPoint, goal));
        if (!exit) {
          if (this.samples >= this.roadProbeLimit) return null;
          ends.splice(ends.indexOf(last), 1);
          continue;
        }
        exits.set(last, exit);

        const path = entry.slice();
        const roadLegs: RouteInspection['roadLegs'] | undefined = this.inspection ? [] : undefined;
        let blocked = false;
        for (let i = 1; i < route.length; i++) {
          const from = route[i - 1].node, to = route[i].node, edge = route[i].edge!;
          const direction = edge.a === from ? 0 : 1;
          let crossing = graph.path(edge, direction, this.isolatedRoads);
          if (crossing === undefined) {
            crossing = this.roadCrossing(edge, from, to, ground);
            // A finite work budget is not evidence that a crossing is blocked.
            if (crossing === null && this.samples >= this.roadProbeLimit) return null;
            graph.remember(edge, direction, crossing, this.isolatedRoads);
          }
          if (!crossing) {
            blocked = true;
            break;
          }
          if (roadLegs) roadLegs.push({ from: path[path.length - 1], path: crossing });
          path.push(...crossing);
        }
        if (!blocked) {
          if (this.inspection) {
            this.inspection.source = 'roads';
            this.inspection.roadLegs = roadLegs!;
          }
          path.push(...exit);
          return path;
        }
      }
      return null;
    } finally {
      this.roadProbeLimit = Infinity;
    }
  }

  private roadCrossing(edge: RoadEdge, from: RoadNode, to: RoadNode, ground: (x: number, z: number) => number): PathPoint[] | null {
    const a = this.roadPoint(from, ground), b = this.roadPoint(to, ground);
    if (!a || !b) return null;
    const via = (portal: RoadEdge['portal']) => {
      const bends = Math.abs((portal.x - a.x) * (b.z - a.z) - (portal.z - a.z) * (b.x - a.x)) > 0.01;
      const mid = bends ? this.roadPoint(portal, ground) : null;
      if (bends && !mid) return null;
      const points = this.withDoorPoints(a.x, a.z, a.y, mid ? [mid, b] : [b]);
      return this.legsClear(a.x, a.z, a.y, points, ground) ? points : null;
    };
    const main = via(edge.portal);
    if (main) return main;
    for (const portal of edge.alternatePortals) {
      if (this.samples >= this.roadProbeLimit) break;
      const path = via(portal);
      if (path) return path;
    }
    return null;
  }

  private roadPoint(point: { x: number; z: number }, ground: (x: number, z: number) => number): PathPoint | null {
    const y = ground(point.x, point.z);
    if (!Number.isFinite(y)) return null;
    const cell = this.sample(this.toCell(point.x), this.toCell(point.z), y);
    return cell.walkable && Math.abs(cell.y - y) < 0.65 ? new THREE.Vector3(point.x, cell.y, point.z) : null;
  }

  private roadConnector(from: THREE.Vector3, to: PathPoint | null): PathPoint[] | null {
    if (!to) return null;
    const direct = this.withDoorPoints(from.x, from.z, from.y, [to]);
    if (this.legsClear(from.x, from.z, from.y, direct)) return direct;
    if (this.samples >= this.roadProbeLimit) return null;
    const limit = this.sampleLimit;
    this.sampleLimit = this.roadProbeLimit;
    try {
      const path = this.plan(from, to, 120, false);
      const end = path[path.length - 1];
      if (this.lastPartial || !end || end.distanceTo(to) > 0.55) return null;
      if (end.distanceToSquared(to) > 1e-6) {
        if (!this.lineWalkable(end.x, end.z, end.y, to.x, to.z, false, to.y)) return null;
        path.push(to);
      }
      return path;
    } finally {
      this.lastPartial = this.lastSearching = false;
      this.sampleLimit = limit;
    }
  }

  /** Inserts a waypoint pair (in front of and behind the door, on its centre line) at every doorway crossed. */
  private withDoorPoints(ax: number, az: number, ay: number, path: PathPoint[]): PathPoint[] {
    if (!this.doors.length) return path;
    const out: PathPoint[] = [];
    for (const p of path) {
      const crossings: { door: NavDoor; t: number; side: number }[] = [];
      for (const d of this.doors) {
        const sa = (ax - d.x) * d.nx + (az - d.z) * d.nz;
        const sb = (p.x - d.x) * d.nx + (p.z - d.z) * d.nz;
        if (Math.abs(sb) < 1e-6) continue;
        if (Math.abs(sa) < 1e-6) {
          // A grid node or a replanning agent can be exactly on the threshold.
          if (Math.abs(ay - d.y) < 0.8 && Math.hypot(ax - d.x, az - d.z) <= d.half) {
            crossings.push({ door: d, t: 0, side: -Math.sign(sb) });
          }
          continue;
        }
        if (sa * sb > 0) continue;
        // Where the segment crosses the door plane, measured along the door
        const t = sa / (sa - sb);
        if (Math.abs(ay + (p.y - ay) * t - d.y) >= 0.8) continue;
        const lx = ax + (p.x - ax) * t - d.x, lz = az + (p.z - az) * t - d.z;
        if (Math.abs(lx * d.nz - lz * d.nx) > d.half + 0.6) continue;
        crossings.push({ door: d, t, side: Math.sign(sa) });
      }
      crossings.sort((a, b) => a.t - b.t);
      for (const { door, side, t } of crossings) {
        // Replace an intermediate grid node on the plane with the aligned pair.
        // A route starting on the threshold only needs the exit.
        if (t === 0 && out.length) out.pop();
        if (p === path[0]) out.push(...this.doorCrossing(ax, az, door, side));
        else out.push(this.doorPoint(door, side), this.doorPoint(door, -side, true));
      }
      out.push(p);
      ax = p.x;
      az = p.z;
      ay = p.y;
    }
    return out;
  }

  // A fresh plan inside the aligned passage must not send the agent back to the entrance.
  private doorCrossing(x: number, z: number, d: NavDoor, side: number): PathPoint[] {
    const dx = x - d.x, dz = z - d.z;
    const exit = this.doorPoint(d, -side, true);
    if (Math.abs(dx * d.nx + dz * d.nz) < DOOR_APPROACH &&
        Math.abs(dx * d.nz - dz * d.nx) + this.cfg.radius <= d.half) return [exit];
    return [this.doorPoint(d, side), exit];
  }

  /** Waypoint on the door centre line, clear of the frame. */
  private doorPoint(d: NavDoor, side: number, exit = false): PathPoint {
    const off = DOOR_APPROACH * side;
    const p: PathPoint = new THREE.Vector3(d.x + d.nx * off, d.y, d.z + d.nz * off);
    p.door = d;
    p.doorExit = exit;
    return p;
  }

  private nearDoor(d: NavDoor, x: number, z: number, y: number, span = DOOR_DETOUR): boolean {
    const dx = x - d.x, dz = z - d.z;
    return Math.abs(y - d.y) < 0.8 &&
      Math.abs(dx * d.nx + dz * d.nz) <= DOOR_APPROACH + this.cfg.cell &&
      Math.abs(dx * d.nz - dz * d.nx) <= span;
  }

  private routeEndpoint(p: THREE.Vector3, precise = false) {
    if (precise) {
      const actual = this.query(p.x, p.z, p.y, this.doorClearance);
      return actual.walkable ? { x: p.x, y: actual.y, z: p.z } : null;
    }
    const cell = this.snap(p.x, p.z, p.y);
    if (cell || !this.doors.some(d => this.nearDoor(d, p.x, p.z, p.y))) return cell;
    const actual = this.query(p.x, p.z, p.y, this.doorClearance);
    return actual.walkable ? { x: p.x, y: actual.y, z: p.z } : null;
  }

  /** Is a standing or lying character here close enough to obstruct an opening? */
  public doorwayAt(p: { x: number; y: number; z: number }, padding: number): NavDoor | undefined {
    this.checkRevision();
    return this.doors.find(d => {
      const dx = p.x - d.x, dz = p.z - d.z;
      return Math.abs(p.y - d.y) < 0.8 &&
        Math.abs(dx * d.nx + dz * d.nz) <= padding &&
        Math.abs(dx * d.nz - dz * d.nx) <= d.half + padding;
    });
  }

  /** A clear floor position off the threshold, preferably on the current side. */
  public doorwayEscape(p: THREE.Vector3, door: NavDoor, padding: number): THREE.Vector3 | null {
    const depth = (p.x - door.x) * door.nx + (p.z - door.z) * door.nz;
    const side = Math.sign(depth) || 1;
    for (const direction of [side, -side]) {
      for (const lateral of [0, -0.6, 0.6]) {
        const depth = direction * (padding + 0.5);
        const x = door.x + door.nx * depth + door.nz * lateral;
        const z = door.z + door.nz * depth - door.nx * lateral;
        const y = this.routeHeight(p.x, p.z, p.y, x, z, door, true);
        if (!Number.isFinite(y) || Math.abs(y - p.y) > 0.6) continue;
        const target = new THREE.Vector3(x, y, z);
        if (!this.doorwayAt(target, padding)) return target;
      }
    }
    return null;
  }

  /** Nearest local doorway separating two floor positions, including approaches along the wall. */
  public doorBetween(a: THREE.Vector3, b: THREE.Vector3, mode: 'opening' | 'nearby' | 'detour' = 'nearby',
    detourRadius = DOOR_DETOUR): NavDoor | undefined {
    this.checkRevision();
    let best: NavDoor | undefined;
    let distance = Infinity;
    for (const d of this.doors) {
      if (Math.abs(b.y - d.y) >= 0.8 || Math.abs(a.y - d.y) >= 0.8) continue;
      const local = mode === 'detour' && Math.hypot(a.x - d.x, a.z - d.z) <= detourRadius &&
        Math.hypot(b.x - d.x, b.z - d.z) <= detourRadius;
      const span = mode === 'detour' ? DOOR_DETOUR : d.half + 2;
      if (!local && !this.nearDoor(d, a.x, a.z, a.y, span) && !this.nearDoor(d, b.x, b.z, b.y, span)) continue;
      const sa = (a.x - d.x) * d.nx + (a.z - d.z) * d.nz;
      const sb = (b.x - d.x) * d.nx + (b.z - d.z) * d.nz;
      if (sa * sb >= 0) continue;
      if (mode === 'opening') {
        const t = sa / (sa - sb);
        const x = a.x + (b.x - a.x) * t - d.x;
        const z = a.z + (b.z - a.z) * t - d.z;
        if (Math.abs(x * d.nz - z * d.nx) > d.half) continue;
      }
      const length = Math.hypot(a.x - d.x, a.z - d.z) + Math.hypot(b.x - d.x, b.z - d.z);
      if (length < distance) {
        best = d;
        distance = length;
      }
    }
    return best;
  }

  /** Check every leg, allowing the leaf of a door on the route to be opened. */
  private legsClear(ax: number, az: number, ay: number, pts: PathPoint[], ground?: (x: number, z: number) => number): boolean {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const door = p.door ?? pts[i - 1]?.door;
      if (!(Math.abs(this.segmentHeight(ax, az, ay, p.x, p.z, false, ground, door, door?.closedLeaf, p.precise) - p.y) < 0.6)) return false;
      ax = p.x;
      az = p.z;
      ay = p.y;
    }
    return true;
  }

  /** Walkable floor at (x, z) for an agent standing near height y, or null. */
  public snap(x: number, z: number, y: number): { x: number; z: number; y: number } | null {
    // Called on its own too (spawns, beds, work spots): cells cached before the world changed
    // (a save still loading its buildings) would answer for the old world
    this.checkRevision();
    const cx = this.toCell(x);
    const cz = this.toCell(z);
    const c = this.sample(cx, cz, y);
    return c.walkable ? { x, z, y: c.y } : null;
  }

  /** Closest walkable cell in growing rings around p (for unreachable goals). */
  public nearestWalkable(p: THREE.Vector3, maxRing = 6,
    accepts?: (spot: { x: number; z: number; y: number }) => boolean): { x: number; z: number; y: number } | null {
    this.checkRevision();
    const cx = this.toCell(p.x);
    const cz = this.toCell(p.z);
    for (let r = 1; r <= maxRing; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const c = this.sample(cx + dx, cz + dz, p.y);
          if (!c.walkable) continue;
          const spot = { x: this.toWorld(cx + dx), z: this.toWorld(cz + dz), y: c.y };
          if (!accepts || accepts(spot)) return spot;
        }
      }
    }
    return null;
  }

  /**
   * True when an agent can walk the straight segment (floor everywhere, no walls, small steps only).
   * With `by`, the walk must also end at that height: otherwise a goal upstairs would count as
   * reached by walking along the ground floor right under it.
   */
  public lineWalkable(ax: number, az: number, ay: number, bx: number, bz: number, cachedOnly = false, by?: number): boolean {
    const y = this.segmentHeight(ax, az, ay, bx, bz, cachedOnly);
    return Number.isFinite(y) && (by === undefined || Math.abs(y - by) < 0.6);
  }

  /** Floor under a worker's next short step, using the same clearance and water cells as planning. */
  public routeHeight(ax: number, az: number, ay: number, bx: number, bz: number, door?: NavDoor, precise = false): number {
    this.checkRevision();
    this.sampleWater = !!this.cfg.waterPathHeight;
    try {
      return this.segmentHeight(ax, az, ay, bx, bz, false, undefined, door, undefined, precise);
    } finally {
      this.sampleWater = false;
    }
  }

  private segmentHeight(ax: number, az: number, ay: number, bx: number, bz: number, cachedOnly: boolean,
    ground?: (x: number, z: number) => number, door?: NavDoor, skipLeaf?: number, precise = false): number {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const step = this.cfg.cell * 0.5;
    const n = Math.max(1, Math.ceil(len / step));
    let y = ay;
    let lastCx = this.toCell(ax), lastCz = this.toCell(az);
    let wasExact = precise || (!!door && this.nearDoor(door, ax, az, y));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const x = ax + dx * t, z = az + dz * t;
      const cx = this.toCell(x), cz = this.toCell(z);
      const exact = precise || (!!door && this.nearDoor(door, x, z, y));
      if (exact && this.samples >= this.roadProbeLimit) return NaN;
      if (!exact && !wasExact && i > 1 && cx === lastCx && cz === lastCz) continue;
      // Moving diagonally between cells: both side cells must be open too (no clipping corners)
      if (!exact && !wasExact && cx !== lastCx && cz !== lastCz) {
        if (
          !this.passable(this.sample(cx, lastCz, y, cachedOnly), y, lastCx, lastCz, cx, lastCz, cachedOnly) ||
          !this.passable(this.sample(lastCx, cz, y, cachedOnly), y, lastCx, lastCz, lastCx, cz, cachedOnly)
        ) return NaN;
      }
      const c = exact ? this.query(x, z, y, this.doorClearance, skipLeaf) : this.sample(cx, cz, y, cachedOnly);
      if (!this.passable(c, y, lastCx, lastCz, cx, cz, cachedOnly)) return NaN;
      if (ground && !(Math.abs(c.y - ground(exact ? x : this.toWorld(cx), exact ? z : this.toWorld(cz))) < 0.65)) return NaN;
      y = c.y;
      lastCx = cx;
      lastCz = cz;
      wasExact = exact;
    }
    return y;
  }

  // ------------------------------------------------------------------ A*

  private astar(s: { x: number; z: number; y: number }, g: { x: number; z: number; y: number }, maxNodes: number,
    doorSearchRadius: number): Node[] {
    const gcx = this.toCell(g.x);
    const gcz = this.toCell(g.z);
    const scx = this.toCell(s.x);
    const scz = this.toCell(s.z);
    // Search window: the bounding box of start/goal plus a margin to walk around buildings
    const margin = Math.max(40, Math.ceil(doorSearchRadius / this.cfg.cell));
    const minX = Math.min(scx, gcx) - margin, maxX = Math.max(scx, gcx) + margin;
    const minZ = Math.min(scz, gcz) - margin, maxZ = Math.max(scz, gcz) + margin;

    const nodes = new Map<number, Node>();
    const heap: Node[] = [];
    // Octile distance, but at least the cells a climb to the goal's height takes (a ramp rises at
    // most MAX_SLOPE_STEP per cell): right under a bed upstairs is not right next to it
    const cell = this.cfg.cell;
    const oct = (ax: number, az: number, bx: number, bz: number) => {
      const dx = Math.abs(ax - bx), dz = Math.abs(az - bz);
      return dx + dz + (SQRT2 - 2) * Math.min(dx, dz);
    };
    const offFloor = (y: number) => Math.abs(y - g.y) >= 1.2;
    // Stairs with an end near the start's or goal's height (only searched when they differ)
    const flights = offFloor(s.y) ? this.stairs : [];
    const h = (cx: number, cz: number, y: number) => {
      let est = Math.max(oct(cx, cz, gcx, gcz), Math.abs(y - g.y) / MAX_SLOPE_STEP);
      if (flights.length && offFloor(y)) {
        // On another floor than the goal: the way there leads over a flight of stairs that starts
        // on this floor, so estimate via the best such flight (not admissible, but it sends the
        // search straight to the stairs instead of flooding the floor under the goal)
        let via = Infinity;
        for (const f of flights) {
          for (const [a, b] of [[f.bottom, f.top], [f.top, f.bottom]]) {
            if (Math.abs(a.y - y) > 1.2) continue;
            const v = oct(cx, cz, a.x / cell, a.z / cell) + oct(a.x / cell, a.z / cell, b.x / cell, b.z / cell) + oct(b.x / cell, b.z / cell, gcx, gcz);
            if (v < via) via = v;
          }
        }
        if (via < Infinity) est = Math.max(est, via);
      }
      return est * 1.001; // tie-break toward goal
    };
    const start: Node = { key: this.key(scx, scz, this.level(s.y)), cx: scx, cz: scz, y: s.y, g: 0, f: h(scx, scz, s.y), parent: null, closed: false, heapIndex: -1 };
    nodes.set(start.key, start);
    this.push(heap, start);
    // Closest node overall, and closest on the goal's own floor (a partial path should end there)
    let best = start;
    let bestH = start.f;
    let bestOnFloor: Node | null = offFloor(s.y) ? null : start;
    let bestOnFloorH = start.f;
    let expanded = 0;
    // Stopped for new physics samples (a cold cache: calling again gets further), not for nodes
    let coldStop = false;

    while (heap.length > 0) {
      const cur = this.pop(heap);
      cur.closed = true;
      if (cur.cx === gcx && cur.cz === gcz && Math.abs(cur.y - g.y) < 1.2) return this.unwind(cur);
      const ch = cur.f - cur.g;
      if (ch < bestH) {
        bestH = ch;
        best = cur;
      }
      if (!offFloor(cur.y) && (!bestOnFloor || ch < bestOnFloorH)) {
        bestOnFloorH = ch;
        bestOnFloor = cur;
      }
      if (++expanded > maxNodes || this.samples >= this.sampleLimit) {
        this.lastPartial = true;
        coldStop = this.samples >= this.sampleLimit;
        break;
      }

      for (const [dx, dz, cost] of DIRS) {
        const nx = cur.cx + dx, nz = cur.cz + dz;
        if (nx < minX || nx > maxX || nz < minZ || nz > maxZ) continue;
        const c = this.sample(nx, nz, cur.y);
        if (!this.passable(c, cur.y, cur.cx, cur.cz, nx, nz)) continue;
        if (dx !== 0 && dz !== 0) {
          if (!this.passable(this.sample(cur.cx + dx, cur.cz, cur.y), cur.y, cur.cx, cur.cz, cur.cx + dx, cur.cz)) continue;
          if (!this.passable(this.sample(cur.cx, cur.cz + dz, cur.y), cur.y, cur.cx, cur.cz, cur.cx, cur.cz + dz)) continue;
        }
        const key = this.key(nx, nz, this.level(c.y));
        // Slight penalty for climbing keeps paths on flat ground when it's equally short
        const ng = cur.g + cost + Math.abs(c.y - cur.y) * 0.5;
        let n = nodes.get(key);
        if (!n) {
          n = { key, cx: nx, cz: nz, y: c.y, g: ng, f: ng + h(nx, nz, c.y), parent: cur, closed: false, heapIndex: -1 };
          nodes.set(key, n);
          this.push(heap, n);
        } else if (!n.closed && ng < n.g) {
          n.g = ng;
          n.f = ng + h(nx, nz, n.y);
          n.parent = cur;
          this.up(heap, n.heapIndex);
        }
      }
    }
    // Budget spent or goal unreachable: go as close as we got, on the goal's floor if we got there
    if (bestOnFloor) {
      if (bestOnFloor !== start) return this.unwind(bestOnFloor);
      // A wall can keep every sampled cell farther from the goal than the starting point.
      // Let the next budgeted search use the populated cache to look farther along it.
      if (coldStop) this.lastSearching = true;
      return [];
    }
    // Sample budget spent before the search found a way up (or down) to the goal's floor. From
    // afar, head for the closest node anyway (it nears the house). Close by, that node may be
    // right under / over the goal and lead nowhere: walk nothing yet and let the agent search on
    // (the cells sampled so far stay cached). Out of nodes instead, a retry would end the same
    // way: walk to the closest node (towards the stairs, by the heuristic) and plan from there
    if (coldStop && Math.hypot(best.cx - gcx, best.cz - gcz) * this.cfg.cell < SEARCH_NEAR) {
      this.lastSearching = true;
      return [];
    }
    return best === start ? [] : this.unwind(best);
  }

  private unwind(n: Node): Node[] {
    const out: Node[] = [];
    for (let c: Node | null = n; c && c.parent; c = c.parent) out.push(c);
    return out.reverse();
  }

  private push(heap: Node[], n: Node): void {
    n.heapIndex = heap.length;
    heap.push(n);
    this.up(heap, n.heapIndex);
  }

  private pop(heap: Node[]): Node {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      last.heapIndex = 0;
      this.down(heap, 0);
    }
    return top;
  }

  private up(heap: Node[], i: number): void {
    const n = heap[i];
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].f <= n.f) break;
      heap[i] = heap[p];
      heap[i].heapIndex = i;
      i = p;
    }
    heap[i] = n;
    n.heapIndex = i;
  }

  private down(heap: Node[], i: number): void {
    const n = heap[i];
    const len = heap.length;
    for (;;) {
      const l = i * 2 + 1;
      if (l >= len) break;
      const r = l + 1;
      const c = r < len && heap[r].f < heap[l].f ? r : l;
      if (heap[c].f >= n.f) break;
      heap[i] = heap[c];
      heap[i].heapIndex = i;
      i = c;
    }
    heap[i] = n;
    n.heapIndex = i;
  }

  // ------------------------------------------------------------------ sampling

  /**
   * Can an agent step from cell (fx, fz) at height fromY onto cell c at (tx, tz)?
   * Steps up to maxStepUp always pass. A steeper rise (a 45° stair ramp climbs 0.5 m per 0.5 m cell)
   * passes only when the floor halfway between the cells sits halfway up, i.e. it is a continuous
   * slope rather than a ledge; that costs one extra ray per such edge, cached.
   */
  private passable(c: Cell, fromY: number, fx: number, fz: number, tx: number, tz: number, cachedOnly = false): boolean {
    if (!c.walkable) return false;
    const dy = c.y - fromY;
    if (dy < -this.cfg.maxDrop) return false;
    if (dy <= this.cfg.maxStepUp) return true;
    if (dy > MAX_SLOPE_STEP) return false;
    return this.continuousSlope(fx, fz, fromY, tx, tz, c.y, cachedOnly);
  }

  private continuousSlope(fx: number, fz: number, fy: number, tx: number, tz: number, ty: number, cachedOnly: boolean): boolean {
    const edge = this.key(fx, fz, this.level(fy)) * 9 + (tx - fx + 1) * 3 + (tz - fz + 1);
    const key = edge * 2 + Number(this.sampleWater);
    const known = this.slopes.get(key);
    if (known !== undefined) return known;
    if (cachedOnly || this.samples >= this.roadProbeLimit) return false;
    const world = this.physics.world;
    if (!world) return false;
    this.samples++;
    const top = ty + 0.3;
    this.ray.origin.x = this.toWorld((fx + tx) / 2);
    this.ray.origin.y = top;
    this.ray.origin.z = this.toWorld((fz + tz) / 2);
    const hit = world.castRay(this.ray, ty - fy + 0.6, true, this.flags, undefined, undefined, undefined, this.solid);
    const mid = (fy + ty) / 2;
    const ok = !!hit && hit.timeOfImpact > 0.01 && Math.abs(top - hit.timeOfImpact - mid) < 0.15;
    this.slopes.set(key, ok);
    return ok;
  }

  private static readonly UNKNOWN: Cell = { walkable: false, y: 0 };

  private sample(cx: number, cz: number, refY: number, cachedOnly = false): Cell {
    // A swimming route can cross water even though a spawn or work spot needs a floor.
    const key = this.key(cx, cz, this.level(refY)) * 2 + Number(this.sampleWater);
    let c = this.cells.get(key);
    if (c) return c;
    if (cachedOnly || this.samples >= this.roadProbeLimit) return GridNavigator.UNKNOWN;
    c = this.query(this.toWorld(cx), this.toWorld(cz), refY);
    this.cells.set(key, c);
    return c;
  }

  private query(x: number, z: number, refY: number, shape?: RAPIER.Cylinder, skipLeaf?: number): Cell {
    const world = this.physics.world;
    if (!world) return { walkable: false, y: refY };
    this.samples++;
    // Only grid samples are shifted to fit the doorway. Precise samples keep the real position and frame.
    let exclude: RAPIER.RigidBody | undefined;
    if (!shape) for (const d of this.doors) {
      if (Math.abs(refY - d.y) > 1.5) continue;
      const rx = x - d.x, rz = z - d.z;
      const across = rx * d.nx + rz * d.nz;
      const along = rx * d.nz - rz * d.nx;
      if (Math.abs(across) > DOOR_BAND || Math.abs(along) > d.half) continue;
      const lim = Math.max(0, d.half - this.cfg.radius - 0.02);
      const a = Math.max(-lim, Math.min(lim, along));
      x = d.x + d.nz * a + d.nx * across;
      z = d.z - d.nx * a + d.nz * across;
      exclude = d.body ?? undefined;
      break;
    }
    const top = refY + this.cfg.maxStepUp + 0.6;
    this.ray.origin.x = x;
    this.ray.origin.y = top;
    this.ray.origin.z = z;
    const solid = skipLeaf === undefined ? this.solid : (c: RAPIER.Collider) => c.handle !== skipLeaf && this.solid(c);
    const hit = world.castRay(this.ray, this.cfg.maxStepUp + 0.6 + this.cfg.maxDrop + 3, true, this.flags, undefined, undefined, exclude, solid);
    // Started inside something (wall, trunk): not a floor or a clear swimming cell.
    if (hit && hit.timeOfImpact < 0.01) return { walkable: false, y: refY };
    const floorY = hit ? top - hit.timeOfImpact : -Infinity;
    const waterY = this.sampleWater ? this.cfg.waterPathHeight!(x, z, refY, floorY) : NaN;
    const y = Number.isFinite(waterY) ? waterY : floorY;
    if (!Number.isFinite(y) || (!Number.isFinite(waterY) && y < this.cfg.minFloorY())) {
      return { walkable: false, y: refY };
    }
    const half = (this.cfg.height - this.cfg.maxStepUp) / 2;
    const blocker = world.intersectionWithShape(
      { x, y: y + this.cfg.maxStepUp + half, z },
      this.identity,
      shape ?? this.box,
      this.flags,
      undefined,
      undefined,
      exclude,
      solid
    );
    return { walkable: !blocker, y };
  }

  private checkRevision(): void {
    const r = this.getRevision();
    const clearGrid = r !== this.revision || this.cells.size > 60000 || this.structureReset;
    if (clearGrid) {
      this.revision = r;
      this.cells.clear();
      this.slopes.clear();
    } else if (this.structureEdits.length) {
      this.slopes.clear();
      for (const bounds of this.structureEdits) this.forgetStructureCells(bounds);
    }
    if (clearGrid || this.structureEdits.length) {
      this.structureReset = false;
      this.structureEdits.length = 0;
      this.doors = this.cfg.doors?.() ?? [];
      this.stairs = this.cfg.stairs?.() ?? [];
    }
    // Small world edits (a tree felled, a prop placed) only forget the cells around them
    const edits = this.cfg.edits?.();
    if (edits) for (const e of edits) this.invalidateAround(GridNavigator._e.set(e.x, e.y, e.z), e.r);
  }

  private forgetStructureCells({ min, max }: THREE.Box3): void {
    // Include capsule clearance, the diagonal checks and the full vertical span of the floor ray.
    const padding = this.cfg.cell + this.cfg.radius;
    const x0 = this.toCell(min.x - padding), x1 = this.toCell(max.x + padding);
    const z0 = this.toCell(min.z - padding), z1 = this.toCell(max.z + padding);
    const y0 = this.level(min.y - this.cfg.height - 1), y1 = this.level(max.y + this.cfg.maxDrop + 4);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) * (y1 - y0 + 1) > 10000) {
      this.cells.clear();
      return;
    }
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          const key = this.key(x, z, y) * 2;
          this.cells.delete(key);
          this.cells.delete(key + 1);
        }
      }
    }
  }

  private static readonly _e = new THREE.Vector3();

  private toCell(v: number): number {
    return Math.floor(v / this.cfg.cell);
  }

  private toWorld(c: number): number {
    return (c + 0.5) * this.cfg.cell;
  }

  /** Floor level bucket so stacked floors (ground / upper storey) get separate cells. */
  private level(y: number): number {
    return Math.round(y) + 512;
  }

  private key(cx: number, cz: number, level: number): number {
    return (((cx + 32768) & 0xffff) * 65536 + ((cz + 32768) & 0xffff)) * 1024 + (level & 1023);
  }
}

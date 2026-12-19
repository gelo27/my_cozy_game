import { PAVING_TYPES } from '../terrain/PavingRules';
import { TerrainTileType } from '../terrain/types/TerrainTypes';
import type { PathPoint } from './GridNavigator';

const CHUNK = 16;
const ACCESS_RANGE = 14;
const ACCESS_CHOICES = 4;
const MAX_EXPANSIONS = 128;
const ROAD_TYPES = new Set<number>([TerrainTileType.ASPHALT_ROAD, ...PAVING_TYPES]);

interface Point {
  x: number;
  z: number;
}

export interface RoadNode extends Point {
  chunk: number;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  edges: Map<RoadNode, RoadEdge>;
}

export interface RoadEdge {
  a: RoadNode;
  b: RoadNode;
  portal: Point;
  alternatePortals: Point[];
  length: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  version: number;
  // Directions are independent because GridNavigator's climb and drop limits differ.
  paths: [PathPoint[] | null | undefined, PathPoint[] | null | undefined];
}

export type RoadClearance = WeakMap<RoadEdge, RoadEdge['paths']>;

interface RoadChunk {
  cells: (RoadNode | undefined)[];
  nodes: RoadNode[];
}

interface SearchNode {
  node: RoadNode;
  cost: number;
  score: number;
  parent?: SearchNode;
  edge?: RoadEdge;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** A sparse graph of paved rectangles and their shared borders. Only the local planner certifies a crossing. */
export class RoadGraph {
  private readonly chunks = new Map<number, RoadChunk>();
  private readonly dirty = new Set<number>();
  private readonly columns: number;
  private readonly half: number;
  private clearanceVersion = 0;
  public debugRevision = 0;
  public get pending(): boolean { return this.dirty.size > 0; }

  constructor(private readonly tiles: Uint8Array, private readonly size: number) {
    this.columns = Math.ceil(size / CHUNK);
    this.half = size / 2;
    this.tilesChanged(0, 0, size - 1, size - 1);
  }

  public tilesChanged(x0: number, z0: number, x1: number, z1: number): void {
    this.forChunks(x0, z0, x1, z1, (id) => {
      this.dirty.add(id);
    });
    this.debugRevision++;
  }

  /** Coalesces brush edits and bounds topology work even when an entire save is loaded. */
  public update(focusX: number, focusZ: number, deadline = Infinity, ensureProgress = false): void {
    if (!this.dirty.size) return;
    const limit = 12;
    let rebuilt = 0;
    const hasTime = () => rebuilt < limit && ((ensureProgress && rebuilt === 0) || performance.now() < deadline);
    if (!hasTime()) return;
    const x = focusX + this.half, z = focusZ + this.half;
    const rebuild = (id: number) => {
      if (this.dirty.has(id) && hasTime()) {
        this.rebuild(id);
        this.dirty.delete(id);
        rebuilt++;
      }
    };
    this.forChunks(x, z, x, z, rebuild);
    this.forChunks(x - CHUNK, z - CHUNK, x + CHUNK, z + CHUNK, rebuild);
    for (const id of this.dirty) {
      if (!hasTime()) break;
      rebuild(id);
    }
    if (rebuilt) this.debugRevision++;
  }

  public invalidateAll(): void {
    this.clearanceVersion++;
    this.debugRevision++;
  }

  public invalidateAround(x: number, z: number, radius: number): void {
    this.invalidateTiles(x + this.half - radius, z + this.half - radius, x + this.half + radius, z + this.half + radius);
  }

  public invalidateBounds(x0: number, z0: number, x1: number, z1: number): void {
    this.invalidateTiles(x0 + this.half, z0 + this.half, x1 + this.half, z1 + this.half);
  }

  public invalidateTiles(x0: number, z0: number, x1: number, z1: number): void {
    if (x1 - x0 >= this.size - 1 && z1 - z0 >= this.size - 1) {
      this.invalidateAll();
      return;
    }
    this.forChunks(x0 - 1, z0 - 1, x1 + 1, z1 + 1, (id) => {
      for (const node of this.chunks.get(id)?.nodes ?? []) {
        for (const edge of node.edges.values()) {
          if (edge.maxX >= x0 - this.half - 1 && edge.minX <= x1 - this.half + 1 &&
              edge.maxZ >= z0 - this.half - 1 && edge.minZ <= z1 - this.half + 1) this.clear(edge);
        }
      }
    });
    this.debugRevision++;
  }

  private clear(edge: RoadEdge): void {
    edge.paths[0] = edge.paths[1] = undefined;
  }

  public remember(edge: RoadEdge, direction: 0 | 1, path: PathPoint[] | null, isolated?: RoadClearance): void {
    if (isolated) {
      const paths = isolated.get(edge) ?? [undefined, undefined];
      paths[direction] = path;
      isolated.set(edge, paths);
      return;
    }
    if (edge.version !== this.clearanceVersion) {
      this.clear(edge);
      edge.version = this.clearanceVersion;
    }
    edge.paths[direction] = path;
    this.debugRevision++;
  }

  public path(edge: RoadEdge, direction: 0 | 1, isolated?: RoadClearance): PathPoint[] | null | undefined {
    if (isolated) return isolated.get(edge)?.[direction];
    return edge.version === this.clearanceVersion ? edge.paths[direction] : undefined;
  }

  public candidates(p: Point): RoadNode[] {
    const nearby: { node: RoadNode; cost: number }[] = [];
    this.forChunks(p.x + this.half - ACCESS_RANGE, p.z + this.half - ACCESS_RANGE,
      p.x + this.half + ACCESS_RANGE, p.z + this.half + ACCESS_RANGE, (id) => {
        if (this.dirty.has(id)) return;
        for (const node of this.chunks.get(id)?.nodes ?? []) {
          const dx = Math.max(node.x0 - p.x, p.x - node.x1, 0);
          const dz = Math.max(node.z0 - p.z, p.z - node.z1, 0);
          const gap = Math.hypot(dx, dz);
          if (gap > ACCESS_RANGE || node.edges.size === 0) continue;
          const cost = gap + distance(p, node) * 0.3;
          let index = nearby.findIndex((entry) => entry.cost > cost);
          if (index === -1) index = nearby.length;
          if (index >= ACCESS_CHOICES) continue;
          nearby.splice(index, 0, { node, cost });
          if (nearby.length > ACCESS_CHOICES) nearby.pop();
        }
      });
    return nearby.map(({ node }) => node);
  }

  public route(start: Point, goal: Point, starts: RoadNode[], ends: RoadNode[], isolated?: RoadClearance): SearchNode[] {
    const limit = distance(start, goal) * 1.65 + 6;
    const targets = new Set(ends);
    const best = new Map<RoadNode, SearchNode>();
    const open: SearchNode[] = [];
    for (const node of starts) {
      const cost = distance(start, node);
      const entry = { node, cost, score: cost + distance(node, goal) };
      best.set(node, entry);
      open.push(entry);
    }
    // The entire search is capped. A small open list also avoids maintaining a second heap.
    for (let i = 0; i < MAX_EXPANSIONS && open.length; i++) {
      let first = 0;
      for (let j = 1; j < open.length; j++) if (open[j].score < open[first].score) first = j;
      const current = open[first];
      open[first] = open[open.length - 1];
      open.pop();
      if (current.score > limit) break;
      if (best.get(current.node) !== current) continue;
      if (targets.has(current.node)) {
        const path = [current];
        for (let p = current.parent; p; p = p.parent) path.push(p);
        return path.reverse();
      }
      for (const [next, edge] of current.node.edges) {
        if (this.dirty.has(next.chunk) || this.path(edge, edge.a === current.node ? 0 : 1, isolated) === null) continue;
        const cost = current.cost + edge.length;
        const score = cost + distance(next, goal);
        if (score > limit || cost >= (best.get(next)?.cost ?? Infinity)) continue;
        const entry = { node: next, cost, score, parent: current, edge };
        best.set(next, entry);
        open.push(entry);
      }
    }
    return [];
  }

  public forDebug(x: number, z: number, radius: number, visit: (node: RoadNode) => void): void {
    this.forChunks(x + this.half - radius, z + this.half - radius, x + this.half + radius, z + this.half + radius, (id) => {
      if (this.dirty.has(id)) return;
      for (const node of this.chunks.get(id)?.nodes ?? []) {
        visit(node);
      }
    });
  }

  public isReady(node: RoadNode): boolean {
    return !this.dirty.has(node.chunk);
  }

  private forChunks(x0: number, z0: number, x1: number, z1: number, visit: (id: number) => void): void {
    const lastX = Math.min(this.columns - 1, Math.floor(x1 / CHUNK));
    const lastZ = Math.min(this.columns - 1, Math.floor(z1 / CHUNK));
    for (let z = Math.max(0, Math.floor(z0 / CHUNK)); z <= lastZ; z++) {
      for (let x = Math.max(0, Math.floor(x0 / CHUNK)); x <= lastX; x++) visit(z * this.columns + x);
    }
  }

  private rebuild(id: number): void {
    const previous = this.chunks.get(id);
    this.chunks.delete(id);
    for (const node of previous?.nodes ?? []) {
      for (const neighbor of node.edges.keys()) neighbor.edges.delete(node);
    }

    const gx = (id % this.columns) * CHUNK;
    const gz = Math.floor(id / this.columns) * CHUNK;
    const width = Math.min(CHUNK, this.size - gx), depth = Math.min(CHUNK, this.size - gz);
    const cells: RoadChunk['cells'] = [];
    const nodes: RoadNode[] = [];
    const free = (x: number, z: number) => !cells[z * CHUNK + x] && ROAD_TYPES.has(this.tiles[(gz + z) * this.size + gx + x]);
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        if (!free(x, z)) continue;
        let right = x + 1, bottom = z + 1;
        while (right < width && free(right, z)) right++;
        while (bottom < depth) {
          let col = x;
          while (col < right && free(col, bottom)) col++;
          if (col < right) break;
          bottom++;
        }
        const x0 = gx + x - this.half, z0 = gz + z - this.half;
        const x1 = gx + right - this.half, z1 = gz + bottom - this.half;
        const node: RoadNode = { chunk: id, x0, z0, x1, z1, x: (x0 + x1) / 2, z: (z0 + z1) / 2, edges: new Map() };
        nodes.push(node);
        for (let row = z; row < bottom; row++) {
          for (let col = x; col < right; col++) cells[row * CHUNK + col] = node;
        }
      }
    }
    if (!nodes.length) return;
    this.chunks.set(id, { cells, nodes });
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const node = cells[z * CHUNK + x];
        if (!node) continue;
        this.connect(node, x + 1 < width ? cells[z * CHUNK + x + 1] : this.cell(gx + x + 1, gz + z));
        this.connect(node, z + 1 < depth ? cells[(z + 1) * CHUNK + x] : this.cell(gx + x, gz + z + 1));
        if (x === 0) this.connect(node, this.cell(gx - 1, gz + z));
        if (z === 0) this.connect(node, this.cell(gx + x, gz - 1));
      }
    }
  }

  private cell(x: number, z: number): RoadNode | undefined {
    if (x < 0 || z < 0 || x >= this.size || z >= this.size) return;
    const id = Math.floor(z / CHUNK) * this.columns + Math.floor(x / CHUNK);
    return this.dirty.has(id) ? undefined : this.chunks.get(id)?.cells[(z % CHUNK) * CHUNK + x % CHUNK];
  }

  private connect(a: RoadNode, b?: RoadNode): void {
    if (!b || a === b || a.edges.has(b)) return;
    const x0 = Math.max(a.x0, b.x0), x1 = Math.min(a.x1, b.x1);
    const z0 = Math.max(a.z0, b.z0), z1 = Math.min(a.z1, b.z1);
    const at = (t: number) => ({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t });
    const portal = at(0.5);
    const alternatePortals = Math.max(x1 - x0, z1 - z0) >= 3 ? [at(0.2), at(0.8)] : [];
    const edge: RoadEdge = {
      a, b, portal, alternatePortals, length: distance(a, portal) + distance(portal, b),
      minX: Math.min(a.x, b.x, x0), maxX: Math.max(a.x, b.x, x1),
      minZ: Math.min(a.z, b.z, z0), maxZ: Math.max(a.z, b.z, z1),
      version: this.clearanceVersion, paths: [undefined, undefined],
    };
    a.edges.set(b, edge);
    b.edges.set(a, edge);
  }
}

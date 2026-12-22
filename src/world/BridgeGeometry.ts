import * as THREE from 'three';
import type { PierRailGaps } from './PierEdges';
import { bridgeHeight, bridgeSegments, bridgeSpan, rampOffsets, type BridgeDef } from './BridgeTypes';

type Vertex = [x: number, y: number, z: number];
type Ring = [Vertex, Vertex, Vertex, Vertex];
type Axis = 0 | 1 | 2;
/** Texture coordinates of a point on a face whose normal is closest to the given axis. */
type FaceUv = (point: Vertex, normal: Axis) => [u: number, v: number];

const WOOD_REPEAT = 1.8;
/** Layout of the pine texture: six boards per repeat, each row's butt joint shifted (see plankFloor). */
const BOARDS = 6;
const BOARD_SHIFT = 0.381966;
/** Part of a board clear of its dark bevelled edges and ends. */
const BOARD_CLEAR_WIDTH = 0.8;
const BOARD_CLEAR_LENGTH = 0.95;
const SUPPORT_CAP_HEIGHT = 0.17;

export interface BridgeSupport {
  z: number;
  offset: number;
  halfWidth: number;
  halfDepth: number;
  bottoms: [number, number];
}

export function sampleBridgeSupports(bridge: BridgeDef, groundHeight: (x: number, z: number) => number): BridgeSupport[] {
  const count = bridge.supportCount ?? 0;
  if (!count) return [];
  const { a, b, width } = bridge;
  const span = bridgeSpan(a, b);
  const alongX = (b.x - a.x) / span, alongZ = (b.z - a.z) / span;
  const spacing = span / (count + 1);
  const offset = width * 0.3;
  const halfWidth = THREE.MathUtils.clamp(width * 0.075, 0.075, 0.24);
  const halfDepth = Math.min(halfWidth, spacing * 0.28);
  const foot = (x: number, z: number, halfDepth: number) => {
    let lowest = Infinity;
    for (const dx of [-halfWidth, halfWidth]) {
      for (const dz of [-halfDepth, halfDepth]) {
        const cornerX = x + dx, cornerZ = z + dz;
        const offset = rampOffsets(bridge.rampEnds, cornerZ / span, cornerX);
        const warpedZ = cornerZ + offset.skew;
        lowest = Math.min(lowest, groundHeight(a.x + cornerX * alongZ + warpedZ * alongX,
          a.z - cornerX * alongX + warpedZ * alongZ) - offset.crossfall);
      }
    }
    return lowest - a.y - 0.15; // Sink the piles slightly into the bed on uneven ground.
  };
  const supportAt = (z: number, offset: number, halfDepth: number): BridgeSupport => ({
    z, offset, halfWidth, halfDepth, bottoms: [foot(-offset, z, halfDepth), foot(offset, z, halfDepth)],
  });
  const supports = Array.from({ length: count }, (_, i) => supportAt((i + 1) * spacing, offset, halfDepth));
  if (bridge.platform) {
    const { depth, overhang } = bridge.platform;
    const platformOffset = width / 2 + overhang - halfWidth - 0.15;
    for (const fraction of [0.25, 0.75]) {
      supports.push(supportAt(span + depth * fraction, platformOffset, Math.min(halfWidth, depth * 0.2)));
    }
  }
  return supports;
}

function ring(left: number, right: number, top: number, bottom: number, z: number): Ring {
  return [[left, top, z], [right, top, z], [right, bottom, z], [left, bottom, z]];
}

/**
 * Cut a solid timber from the inside of one board, grain running along `grain`, so that no plank
 * seams cross it. Pieces larger than a board are scaled to fit; `seed` varies the board and the cut.
 */
function timberUv(sections: Ring[], grain: Axis, seed: number): FaceUv {
  const points = sections.flat();
  const min = [0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis])));
  const size = [0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis])) - min[axis]);
  const row = seed % BOARDS;
  const width = Math.max(...size.filter((_, axis) => axis !== grain));
  const acrossScale = Math.min(1 / WOOD_REPEAT, BOARD_CLEAR_WIDTH / BOARDS / width);
  const alongScale = Math.min(1 / WOOD_REPEAT, BOARD_CLEAR_LENGTH / Math.max(...size));
  const slack = BOARD_CLEAR_LENGTH - size[grain] * alongScale;
  const start = (1 - BOARD_CLEAR_LENGTH) / 2 - row * BOARD_SHIFT + slack * ((seed * 0.618034) % 1);
  const middle = 1 - (row + 0.5) / BOARDS; // Canvas rows run down, texture V goes up.
  return (point, normal) => {
    // End faces have no lengthwise axis; lay the board flat on them.
    const along: Axis = normal !== grain ? grain : normal === 0 ? 2 : 0;
    const across = (3 - normal - along) as Axis;
    return [
      start + (point[along] - min[along]) * alongScale,
      middle + (point[across] - min[across] - size[across] / 2) * acrossScale,
    ];
  };
}

class WoodBuffers {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly uvs: number[] = [];
  private readonly indices: number[] = [];
  private timbers = 0;
  public readonly tint = new THREE.Color(0xd5b290);

  private vertex(point: Vertex, u: number, v: number): void {
    this.positions.push(...point);
    this.colors.push(this.tint.r, this.tint.g, this.tint.b);
    this.uvs.push(u, v);
  }

  private cap(section: Ring, reverse: boolean, faceUv?: FaceUv): void {
    const start = this.positions.length / 3;
    for (const point of section) {
      this.vertex(point, ...(faceUv?.(point, 2) ?? [point[0] / WOOD_REPEAT, point[1] / WOOD_REPEAT] as const));
    }
    if (reverse) this.indices.push(start, start + 2, start + 1, start, start + 3, start + 2);
    else this.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }

  /** Four hard-edged strips, each smooth along the curve. UVs follow the surface length. */
  public beam(sections: Ring[], distance: number[], deck = false, faceUv?: FaceUv): void {
    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4;
      const start = this.positions.length / 3;
      sections.forEach((section, index) => {
        const a = section[side];
        const b = section[next];
        const across = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const along = distance[index] / WOOD_REPEAT;
        if (faceUv) {
          const normal: Axis = side % 2 === 0 ? 1 : 0;
          this.vertex(a, ...faceUv(a, normal));
          this.vertex(b, ...faceUv(b, normal));
        } else if (deck && side === 0) {
          this.vertex(a, a[0] / WOOD_REPEAT, along);
          this.vertex(b, b[0] / WOOD_REPEAT, along);
        } else {
          this.vertex(a, along, 0);
          this.vertex(b, along, across / WOOD_REPEAT);
        }
        if (index === 0) return;
        const i = start + index * 2;
        this.indices.push(i - 2, i, i + 1, i - 2, i + 1, i - 1);
      });
    }
    this.cap(sections[0], false, faceUv);
    this.cap(sections[sections.length - 1], true, faceUv);
  }

  /** One seamless piece of wood; upright unless `grain` says otherwise. */
  public timber(sections: Ring[], grain: Axis = 1): void {
    this.beam(sections, sections.map(([corner]) => corner[2]), false, timberUv(sections, grain, this.timbers++));
  }

  public box(left: number, right: number, top: number, bottom: number, z0: number, z1: number, grain: Axis = 1): void {
    this.timber([ring(left, right, top, bottom, z0), ring(left, right, top, bottom, z1)], grain);
  }

  public geometry(warp?: (positions: number[]) => void): THREE.BufferGeometry {
    warp?.(this.positions);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** Weld the vertices across the four strips of a solid collision beam. */
function addCollisionBeam(sections: Ring[], positions: number[], indices: number[]): void {
  const start = positions.length / 3;
  sections.forEach((section, index) => {
    for (const vertex of section) positions.push(...vertex);
    if (index === 0) return;
    const current = start + index * 4;
    const previous = current - 4;
    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4;
      indices.push(previous + side, current + side, current + next, previous + side, current + next, previous + next);
    }
  });
  const end = start + 4 * (sections.length - 1);
  indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  indices.push(end, end + 2, end + 1, end, end + 3, end + 2);
}

/** Weld the stem and platform at B so a character can walk across the join. */
function addPierDeckCollision(
  half: number, wide: number, span: number, depth: number, height: number, thickness: number,
  positions: number[], indices: number[],
): void {
  const end = span + depth;
  const perimeter = [
    [-half, 0], [-half, span], [-wide, span], [-wide, end], [-half, end],
    [half, end], [wide, end], [wide, span], [half, span], [half, 0],
  ];
  for (const [x, z] of perimeter) positions.push(x, z === 0 ? 0 : height, z);
  for (const [x, z] of perimeter) positions.push(x, (z === 0 ? 0 : height) - thickness, z);
  const n = perimeter.length;
  for (const [a, b, c, d] of [[0, 1, 8, 9], [2, 3, 4, 1], [1, 4, 5, 8], [8, 5, 6, 7]]) {
    indices.push(a, b, c, a, c, d, n + a, n + c, n + b, n + a, n + d, n + c);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, n + i, n + j, i, n + j, j);
  }
}

/** Local X is across the deck, local +Z is from the first landing to the second. */
export function buildBridge(
  bridge: BridgeDef, withCollision: boolean, lod: 0 | 1 = 0, supports: readonly BridgeSupport[] = [], railGaps?: PierRailGaps,
) {
  const span = bridgeSpan(bridge.a, bridge.b);
  const detailed = lod === 0;
  const fullSegments = bridge.kind === undefined ? bridgeSegments(span) : 1;
  // Bound the error of the curved profile to about 4 cm, using the steeper eased curve.
  const coarseSegments = Math.max(1, Math.ceil(Math.PI * Math.sqrt(bridge.rise / 0.16)));
  const segments = detailed ? fullSegments : Math.min(fullSegments, coarseSegments);
  const half = bridge.width / 2;
  const { platform, railHeight, thickness } = bridge;
  const origin = new THREE.Vector3(bridge.a.x, bridge.a.y, bridge.a.z);
  const yaw = Math.atan2(bridge.b.x - bridge.a.x, bridge.b.z - bridge.a.z);
  const wood = new WoodBuffers();
  const collisionVertices: number[] = [];
  const collisionIndices: number[] = [];
  const distance = [0];
  const heights = Array.from({ length: segments + 1 }, (_, i) => bridgeHeight(bridge, i / segments));
  for (let i = 1; i <= segments; i++) {
    distance.push(distance[i - 1] + Math.hypot(span / segments, heights[i] - heights[i - 1]));
  }
  const profile = (left: number, right: number, top: number, bottom: number) =>
    heights.map((height, i) => ring(left, right, height + top, height + bottom, span * i / segments));
  const deckAt = (z: number) => {
    const sample = Math.min(z / span, 1) * segments;
    const i = Math.min(segments - 1, Math.floor(sample));
    return THREE.MathUtils.lerp(heights[i], heights[i + 1], sample - i);
  };

  const slab = profile(-half, half, 0, -thickness);
  wood.beam(slab, distance, true);
  if (platform) {
    const wide = half + platform.overhang;
    const height = heights[segments];
    const end = span + platform.depth;
    wood.beam([
      ring(-wide, wide, height, height - thickness, span),
      ring(-wide, wide, height, height - thickness, end),
    ], [distance[segments], distance[segments] + platform.depth], true);
    if (withCollision && detailed) {
      addPierDeckCollision(half, wide, span, platform.depth, height, thickness, collisionVertices, collisionIndices);
    }
  } else if (withCollision && detailed) {
    addCollisionBeam(slab, collisionVertices, collisionIndices);
  }

  wood.tint.setHex(0xb08b68);
  const postHalf = Math.min(0.12, bridge.width * 0.08);
  for (const side of [-1, 1]) {
    const x = side * (half - postHalf - 0.025);
    const lower = x - postHalf;
    const upper = x + postHalf;
    // Stringers hang from the underside: overlapping the slab would make their flush faces z-fight.
    if (detailed) {
      wood.beam(profile(x - postHalf * 1.18, x + postHalf * 1.18, -thickness, -thickness - 0.12), distance);
    }
    if (!bridge.railings || (bridge.railSides && !bridge.railSides[side === -1 ? 'left' : 'right'])) continue;
    const gaps = railGaps?.[side === -1 ? 0 : 1] ?? [];
    const runs: [number, number][] = [];
    let cursor = 0;
    for (const [start, end] of gaps) {
      if (start > cursor) runs.push([cursor, start]);
      cursor = Math.max(cursor, end);
    }
    if (cursor < span) runs.push([cursor, span]);
    for (const [start, end] of runs) {
      if (end - start <= 2 * (postHalf + 0.015)) continue;
      const railProfile = gaps.length
        ? (left: number, right: number, top: number, bottom: number) => [start, end].map((z) => {
          const y = deckAt(z);
          return ring(left, right, y + top, y + bottom, z);
        })
        : profile;
      const inset = postHalf + 0.015;
      // The visible rails stop at the centre of the end posts, so their ends never poke through.
      const railStations = [start + inset];
      for (let i = 1; i < segments; i++) {
        const z = span * i / segments;
        if (z > start + inset + 1e-3 && z < end - inset - 1e-3) railStations.push(z);
      }
      railStations.push(end - inset);
      const railDistance = [railStations[0]];
      for (let i = 1; i < railStations.length; i++) {
        const z = railStations[i], before = railStations[i - 1];
        railDistance.push(railDistance[i - 1] + Math.hypot(z - before, deckAt(z) - deckAt(before)));
      }
      const visibleRail = (halfWidth: number, top: number, bottom: number) => railStations.map((z) => {
        const y = deckAt(z);
        return ring(x - halfWidth, x + halfWidth, y + top, y + bottom, z);
      });

      const handrailHalf = postHalf * 0.72;
      const handrailDepth = Math.min(0.12, railHeight * 0.18);
      const baseRailTop = railHeight * 0.21;
      wood.beam(visibleRail(handrailHalf, railHeight, railHeight - handrailDepth), railDistance);
      if (detailed) {
        wood.beam(visibleRail(handrailHalf * 0.85, baseRailTop, baseRailTop - 0.065), railDistance);
      }
      if (withCollision && detailed) {
        addCollisionBeam(railProfile(x - handrailHalf, x + handrailHalf, railHeight, 0), collisionVertices, collisionIndices);
      }

      const bays = Math.ceil((end - start - 2 * inset) / (detailed ? 5.6 : 2.8));
      const spacing = (end - start - 2 * inset) / bays;
      for (let bay = 0; bay <= bays; bay++) {
        const z = start + inset + spacing * bay;
        const y = bridgeHeight(bridge, z / span);
        wood.box(lower, upper, y + railHeight + 0.10, y - thickness - 0.10, z - postHalf, z + postHalf);
        if (!detailed) continue;
        const capHalf = postHalf + 0.025;
        wood.box(x - capHalf, x + capHalf, y + railHeight + 0.15, y + railHeight + 0.10, z - capHalf, z + capHalf, 2);

        if (bay === bays) continue;
        const divisions = Math.ceil(spacing / 0.29);
        for (let k = 1; k < divisions; k++) {
          const at = z + spacing * k / divisions;
          const height = bridgeHeight(bridge, at / span);
          const radius = postHalf * 0.35;
          wood.box(x - radius, x + radius, height + railHeight - handrailDepth * 0.45,
            height + baseRailTop - 0.025, at - radius, at + radius);
        }
      }
    }
  }

  wood.tint.setHex(0x997554);
  for (const { z, offset, halfWidth, halfDepth, bottoms } of supports) {
    const z0 = z - halfDepth, z1 = z + halfDepth;
    const along = [z0];
    const step = span / segments;
    for (let i = Math.floor(z0 / step) + 1; i * step < z1; i++) {
      const at = i * step;
      if (at - z0 > 1e-6 && z1 - at > 1e-6) along.push(at);
    }
    along.push(z1);
    // Match every bend of the deck so that the cap stays underneath even on short, steep arches.
    const underside = along.map((at) => deckAt(at) - thickness);
    const deckHalfWidth = platform && z > span ? half + platform.overhang : half;
    const capWidth = Math.min(deckHalfWidth, offset + halfWidth + 0.07);
    const cap = along.map((at, i) => ring(-capWidth, capWidth,
      underside[i] + 0.025, underside[i] - SUPPORT_CAP_HEIGHT, at));
    wood.beam(cap, along);
    if (withCollision && detailed) addCollisionBeam(cap, collisionVertices, collisionIndices);

    // Meet the cap exactly: their front and back faces share a plane and would z-fight if they overlapped.
    const pileTop = underside.map((y) => y - SUPPORT_CAP_HEIGHT);
    const minPileTop = Math.min(...pileTop);
    for (const [i, bottom] of bottoms.entries()) {
      if (bottom >= minPileTop - 0.04) continue;
      const x = i === 0 ? -offset : offset;
      const pile = along.map((at, index) => ring(x - halfWidth, x + halfWidth, pileTop[index], bottom, at));
      wood.timber(pile);
      if (withCollision && detailed) addCollisionBeam(pile, collisionVertices, collisionIndices);
    }
  }

  const warp = bridge.rampEnds ? (positions: number[]) => {
    for (let i = 0; i < positions.length; i += 3) {
      const offset = rampOffsets(bridge.rampEnds, positions[i + 2] / span, positions[i]);
      positions[i + 1] += offset.crossfall;
      positions[i + 2] += offset.skew;
    }
  } : undefined;
  warp?.(collisionVertices);
  return {
    origin, yaw,
    geometry: wood.geometry(warp),
    collisionVertices,
    collisionIndices,
  };
}

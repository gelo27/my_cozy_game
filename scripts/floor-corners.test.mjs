import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Vector2, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, floors, MeshBuffers;

before(async () => {
  const noop = () => {};
  const context = new Proxy({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => target[key] ?? noop });
  globalThis.document = {
    documentElement: {},
    createElement: () => ({ getContext: () => context, toDataURL: () => '' }),
    createElementNS: () => ({ addEventListener: noop, removeEventListener: noop }),
  };
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ BuildingPieceType: types } = await server.ssrLoadModule('/src/building/types/BuildingTypes.ts'));
  floors = await server.ssrLoadModule('/src/building/continuous/FloorGeometry.ts');
  ({ MeshBuffers } = await server.ssrLoadModule('/src/building/continuous/MeshBuffers.ts'));
});

after(async () => {
  await server?.close();
  delete globalThis.document;
});

const T = 0.08; // half a wall
const v = (x, z) => new Vector2(x, z);

/** A 4 x 4 m house whose walls stand centred on the grid, mitred at the corners (x, z in -4..0) */
function houseWalls() {
  const wall = (pts) => floors.convexObstacle(pts, 0, 3);
  return [
    wall([v(-2 - T, T), v(2 + T, T), v(2 - T, -T), v(-2 + T, -T)]), // front, z = 0
    wall([v(-2 - T, T), v(-2 + T, -T), v(-2 + T, -4 + T), v(-2 - T, -4 - T)]), // left, x = -2
    wall([v(2 + T, T), v(2 + T, -4 - T), v(2 - T, -4 + T), v(2 - T, -T)]), // right, x = 2
  ];
}

const slab = (id, x, z, y = 0.06) => ({
  id, type: types.WOOD_FLOOR_2X2, position: new Vector3(x, y, z), quaternion: new Quaternion(),
});

/** x / z extent of the slab's top face */
function topExtent(piece, neighbours, walls) {
  const b = new MeshBuffers();
  // Every slab sees all the others, as the game does (the room behind the wall included)
  floors.emitFloor(b, piece, neighbours, walls, { edge: 0, faceKey: () => 'k' }, () => ({ floors: neighbours, walls }));
  const e = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < b.positions.length; i += 3) {
    if (Math.abs(b.positions[i + 1] - (piece.position.y + 0.06)) > 1e-6) continue;
    const x = b.positions[i], z = b.positions[i + 2];
    e.minX = Math.min(e.minX, x); e.maxX = Math.max(e.maxX, x);
    e.minZ = Math.min(e.minZ, z); e.maxZ = Math.max(e.maxZ, z);
  }
  return e;
}

test('a porch slab beside a house corner reaches the corner outer face', () => {
  const left = slab('l', -1, 1), right = slab('r', 1, 1);
  // The rooms behind the front wall continue the porch's side edges on the same grid lines
  const all = [left, right, slab('il', -1, -1), slab('ir', 1, -1)];
  const l = topExtent(left, all, houseWalls());
  const r = topExtent(right, all, houseWalls());
  assert.ok(Math.abs(l.minX - (-2 - T)) < 1e-6, `left porch starts at ${l.minX}`);
  assert.ok(Math.abs(r.maxX - (2 + T)) < 1e-6, `right porch ends at ${r.maxX}`);
  // The seam between the two slabs and the open front stay on the grid
  assert.ok(Math.abs(l.maxX) < 1e-6 && Math.abs(r.minX) < 1e-6);
  assert.ok(Math.abs(l.maxZ - 2) < 1e-6);
  // Cut flush with the wall's outer face at the back
  assert.ok(Math.abs(l.minZ - T) < 1e-6);
});

test('a slab inside the house keeps to the inner wall faces', () => {
  const inside = slab('i', -1, -1);
  const e = topExtent(inside, [inside], houseWalls());
  assert.ok(Math.abs(e.minX - (-2 + T)) < 1e-6, `inner slab starts at ${e.minX}`);
  assert.ok(Math.abs(e.maxZ - (-T)) < 1e-6, `inner slab ends at ${e.maxZ}`);
});

test('a free-standing slab stays on the grid', () => {
  const free = slab('f', 10, 10);
  const e = topExtent(free, [free], houseWalls());
  assert.deepEqual([e.minX, e.maxX, e.minZ, e.maxZ].map((n) => Math.round(n * 1e6) / 1e6), [9, 11, 9, 11]);
});

test('a balcony over the storey below reaches the corner of the walls it lies on', () => {
  // Slab top flush with the wall tops (y = 3): the walls end inside it
  const balcony = slab('b', -1, 1, 2.96), inside = slab('u', -1, -1, 2.96);
  const all = [balcony, inside, slab('b2', 1, 1, 2.96), slab('u2', 1, -1, 2.96)];
  const b = topExtent(balcony, all, houseWalls());
  assert.ok(Math.abs(b.minX - (-2 - T)) < 1e-6, `balcony starts at ${b.minX}`);
  assert.ok(Math.abs(b.minZ) < 1e-6, 'balcony runs on over the front wall top');
  // The slab over the room keeps to the grid: it must not overhang the wall faces below
  const u = topExtent(inside, all, houseWalls());
  assert.ok(Math.abs(u.minX - (-2)) < 1e-6, `upper slab starts at ${u.minX}`);
});

test('a porch in an inner corner keeps one straight front edge across its slabs', () => {
  // The house front (z = 0) meets a wing (x < -2) whose front runs at z = 2
  const wall = (pts) => floors.convexObstacle(pts, 0, 3);
  const walls = [
    wall([v(-2 + T, T), v(2 + T, T), v(2 - T, -T), v(-2 - T, -T)]), // house front
    wall([v(-2 + T, T), v(-2 + T, 2 + T), v(-2 - T, 2 - T), v(-2 - T, -T)]), // wing side, x = -2
    wall([v(-2 + T, 2 + T), v(-6, 2 + T), v(-6, 2 - T), v(-2 - T, 2 - T)]), // wing front, z = 2
    wall([v(2 + T, T), v(2 + T, -4 - T), v(2 - T, -4 + T), v(2 - T, -T)]), // house right side
  ];
  const left = slab('l', -1, 1), right = slab('r', 1, 1);
  const all = [left, right, slab('il', -1, -1), slab('ir', 1, -1)];
  const look = () => ({ floors: all, walls });
  const extent = (piece) => {
    const b = new MeshBuffers();
    floors.emitFloor(b, piece, all, walls, { edge: 0, faceKey: () => 'k' }, look);
    let maxZ = -Infinity, minX = Infinity, maxX = -Infinity;
    for (let i = 0; i < b.positions.length; i += 3) {
      if (Math.abs(b.positions[i + 1] - 0.12) > 1e-6) continue;
      maxZ = Math.max(maxZ, b.positions[i + 2]);
      minX = Math.min(minX, b.positions[i]); maxX = Math.max(maxX, b.positions[i]);
    }
    return { maxZ, minX, maxX };
  };
  const l = extent(left), r = extent(right);
  assert.ok(Math.abs(l.maxZ - r.maxZ) < 1e-6, `front edge steps: ${l.maxZ} vs ${r.maxZ}`);
  assert.ok(Math.abs(l.minX - (-2 + T)) < 1e-6, `left slab keeps to the wing face: ${l.minX}`);
  assert.ok(Math.abs(r.maxX - (2 + T)) < 1e-6, `right slab reaches the house corner: ${r.maxX}`);
});

test('a balcony grown over the corner below leaves that corner\'s wall face uncovered', () => {
  const balcony = slab('b', -1, 1, 2.96);
  const all = [balcony, slab('u', -1, -1, 2.96)];
  const walls = houseWalls();
  const b = new MeshBuffers();
  floors.emitFloor(b, balcony, all, walls, { edge: 0, faceKey: () => 'k' }, () => ({ floors: all, walls }));
  // On the plane of the corner's outer face (x = -2 - T, z up to T), nothing of the slab may sit
  // below the wall top (y = 3): that is where it would z-fight with the wall
  for (let i = 0; i < b.positions.length; i += 3) {
    const [x, y, z] = [b.positions[i], b.positions[i + 1], b.positions[i + 2]];
    if (Math.abs(x - (-2 - T)) < 1e-6 && z < T - 1e-6) assert.ok(y >= 3 - 1e-6, `slab face at y ${y}, z ${z}`);
  }
});

test('a corner poking out behind the slab does not grow it', () => {
  // An upper storey narrower than the balcony beside it: its corner at (-2, 0) points at the balcony
  const wall = (pts) => floors.convexObstacle(pts, 2.96, 6);
  const walls = [
    wall([v(-2 + T, T), v(-6, T), v(-6, -T), v(-2 - T, -T)]), // front, z = 0, x < -2
    wall([v(-2 + T, T), v(-2 - T, -T), v(-2 - T, -4), v(-2 + T, -4)]), // side, x = -2, z < 0
  ];
  const balcony = slab('b', -1, 1, 2.96);
  const e = topExtent(balcony, [balcony], walls);
  assert.ok(Math.abs(e.minX - (-2)) < 1e-6, `balcony starts at ${e.minX}`);
});

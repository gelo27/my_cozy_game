import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Box3, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server;
let RoadGraph, RoadGraphDebug, GridNavigator, TerrainTileType, NpcRouteTester, PhysicsWorld;

before(async () => {
  server = await createServer({
    configFile: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ RoadGraph } = await server.ssrLoadModule('/src/navigation/RoadGraph.ts'));
  ({ RoadGraphDebug } = await server.ssrLoadModule('/src/navigation/RoadGraphDebug.ts'));
  ({ GridNavigator } = await server.ssrLoadModule('/src/navigation/GridNavigator.ts'));
  ({ TerrainTileType } = await server.ssrLoadModule('/src/terrain/types/TerrainTypes.ts'));
  ({ NpcRouteTester } = await server.ssrLoadModule('/src/navigation/NpcRouteTester.ts'));
  ({ PhysicsWorld } = await server.ssrLoadModule('/src/physics/PhysicsWorld.ts'));
  await RAPIER.init();
});

test('a wide crossing uses a side portal and a building edit preserves unrelated clearance', () => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const box = (x, y, z, w, h, d) => world.createCollider(RAPIER.ColliderDesc.cuboid(w, h, d).setTranslation(x, y, z));
    box(0, -0.5, 0, 32, 0.5, 32);
    box(0, 1, 0, 0.5, 1, 6.5);
    const middleBlocker = box(0, 1, 10, 0.4, 1, 0.65);
    world.step();

    const { graph, paint, rebuild } = roadTiles();
    for (let x = -17; x <= 17; x++) {
      for (let z = 7; z <= 12; z++) paint(x, z, TerrainTileType.STONE_COBBLE);
      if (x >= -2 && x <= 2) paint(x, 1, TerrainTileType.ASPHALT_ROAD);
    }
    rebuild();
    const nav = new GridNavigator({ world }, () => 0, {
      cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2, minFloorY: () => -0.25,
      roads: { graph, ground: () => 0, revision: () => '0' },
    });
    const start = new Vector3(-17, 0, 5), goal = new Vector3(17, 0, 5);
    const find = (planner = nav) => planner.inspectPath(start, goal, 2500, 1000);
    const route = find();
    assert.equal(route.source, 'roads');
    assert.equal(route.outcome, 'complete');
    assert.ok(route.roadLegs.some((leg) => leg.path.some((p) => Math.abs(p.x) < 0.01 && Math.abs(p.z - 10) > 1.3)));
    assert.equal(find().samples, 0);

    const coldRoads = nav.forkForTest(true);
    const coldGrid = nav.forkForTest(false);
    assert.ok(find(coldRoads).samples > 0);
    assert.equal(find(coldGrid).source, 'grid');
    assert.equal(find().samples, 0, 'the benchmark does not invalidate or write live caches');

    const edges = new Set();
    graph.forDebug(0, 0, 24, (node) => {
      for (const edge of node.edges.values()) if (edge.portal.x === 0) edges.add(edge);
    });
    const paving = [...edges].find((edge) => edge.portal.z === 10);
    const distant = [...edges].find((edge) => edge.portal.z === 1.5);
    const direction = graph.path(paving, 0) ? 0 : 1;
    assert.ok(graph.path(paving, direction));
    graph.remember(distant, 0, null);
    const far = new Vector3(28, 0, 19);
    assert.ok(nav.snap(far.x, far.z, far.y));
    world.removeCollider(middleBlocker, false);
    world.step();
    nav.structureChanged(new Box3(new Vector3(-0.4, 0, 9.35), new Vector3(0.4, 2, 10.65)));
    assert.equal(graph.path(paving, direction), undefined);
    assert.equal(graph.path(distant, 0), null);
    const beforeSnap = nav.samples;
    assert.ok(nav.snap(far.x, far.z, far.y));
    assert.equal(nav.samples, beforeSnap);
    const unblocked = find();
    assert.equal(unblocked.source, 'roads');
    assert.ok(!unblocked.roadLegs.some((leg) => leg.path.some((p) => Math.abs(p.x) < 0.01 && Math.abs(p.z - 10) > 1.3)));
  } finally {
    world.free();
  }
});

test('editor route tester walks to the picked goal and schedules six isolated benchmark batches', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const { graph, rebuild } = roadTiles();
  rebuild();
  physics.world.createCollider(RAPIER.ColliderDesc.cuboid(32, 0.5, 32).setTranslation(0, -0.5, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2, minFloorY: () => -0.25,
    roads: { graph, ground: () => 0, revision: () => '0' },
  });
  let revision = 'start';
  const tester = new NpcRouteTester(scene, physics, nav, graph, { isOpen: () => false, toggle: () => false }, () => revision);
  try {
    tester.arm();
    tester.pick(new Vector3(-5, 0, 0));
    tester.pick(new Vector3(5, 0, 0));
    for (let frame = 0; frame < 600 && tester.status !== 'arrived'; frame++) tester.update(1 / 60);
    assert.equal(tester.status, 'arrived');
    assert.equal(tester.result.source, 'direct');
    tester.compare();
    tester.update(1 / 60);
    assert.equal(tester.benchmarkResults.length, 0);
    for (let frame = 1; frame < 164; frame++) tester.update(1 / 60);
    assert.equal(tester.benchmarking, false);
    assert.deepEqual(tester.benchmarkResults.map(({ count, mode }) => [count, mode]),
      [[1, 'roads'], [1, 'grid'], [10, 'roads'], [10, 'grid'], [30, 'roads'], [30, 'grid']]);
    assert.ok(tester.benchmarkResults.every((row) => row.cold.samples > 0 && row.warmAverageSamples === 0));
    tester.compare();
    revision = 'edited';
    tester.update(1 / 60);
    assert.equal(tester.status, 'changed');
  } finally {
    tester.dispose();
    physics.dispose();
  }
});

after(async () => server?.close());

function roadTiles() {
  const size = 64, half = size / 2;
  const tiles = new Uint8Array(size * size);
  const paint = (x, z, type) => { tiles[(z + half) * size + x + half] = type; };
  const graph = new RoadGraph(tiles, size);
  const rebuild = () => {
    graph.update(0, 0);
    graph.update(0, 0);
  };
  return { paint, graph, rebuild, half };
}

test('road updates defer on a busy frame and build the focus chunk first when progress is required', () => {
  const { graph, paint, rebuild } = roadTiles();
  paint(-24, -24, TerrainTileType.ASPHALT_ROAD);
  paint(24, 24, TerrainTileType.ASPHALT_ROAD);
  const ready = () => {
    const chunks = [];
    graph.forDebug(0, 0, 32, node => chunks.push(node.chunk));
    return chunks;
  };

  graph.update(24, 24, 0);
  assert.deepEqual(ready(), []);
  graph.update(24, 24, 0, true);
  assert.deepEqual(ready(), [15]);
  assert.equal(graph.pending, true);

  rebuild();
  assert.deepEqual(ready(), [0, 15]);
  assert.equal(graph.pending, false);
});

test('mixed paving joins across chunks and a repainted gap immediately disconnects the graph', () => {
  const { graph, paint, rebuild, half } = roadTiles();
  const { ASPHALT_ROAD, STONE_COBBLE, GRASS } = TerrainTileType;
  for (let x = -25; x <= 25; x++) paint(x, 2, x < 0 ? ASPHALT_ROAD : STONE_COBBLE);
  rebuild();

  const a = { x: -25, z: 2.5 }, b = { x: 25, z: 2.5 };
  const route = () => graph.route(a, b, graph.candidates(a).slice(0, 1), graph.candidates(b).slice(0, 1));
  assert.equal(route().length, 4, 'the straight strip compresses into one node per crossed chunk');
  paint(0, 2, GRASS);
  graph.tilesChanged(half, half + 2, half, half + 2);
  assert.equal(route().length, 0);
  rebuild();
  assert.equal(route().length, 0);

  paint(0, 2, STONE_COBBLE);
  graph.tilesChanged(half, half + 2, half, half + 2);
  rebuild();
  assert.equal(route().length, 4);

  const scene = new Scene();
  const overlay = new RoadGraphDebug(scene, graph, () => 0);
  assert.equal(scene.children[0].visible, false);
  overlay.toggle();
  overlay.update(new Vector3(), false);
  assert.equal(scene.children[0].visible, true);
  const [lines, points] = scene.children[0].children;
  assert.ok(lines.geometry.getAttribute('position').count > 0);
  assert.equal(points.geometry.getAttribute('position').count, 4);
  overlay.toggle();
  assert.equal(scene.children[0].visible, false);
  overlay.dispose();
  assert.equal(scene.children.length, 0);
});

test('NPC routes reuse verified road edges and recheck them after a collider changes', () => {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const box = (x, y, z, width, height, depth) => world.createCollider(
      RAPIER.ColliderDesc.cuboid(width, height, depth).setTranslation(x, y, z),
    );
    box(0, -0.5, 0, 32, 0.5, 32);
    box(0, 1, -1, 0.5, 1, 5);
    world.step();

    const { graph, paint, rebuild } = roadTiles();
    const { ASPHALT_ROAD, STONE_COBBLE } = TerrainTileType;
    for (let x = -17; x <= 17; x++) paint(x, 7, x < 0 ? ASPHALT_ROAD : STONE_COBBLE);
    for (let z = 0; z < 7; z++) {
      paint(-17, z, ASPHALT_ROAD);
      paint(17, z, STONE_COBBLE);
    }
    rebuild();

    const config = { cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2, minFloorY: () => -0.25 };
    const nav = new GridNavigator({ world }, () => 0, {
      ...config,
      roads: { graph, ground: () => 0, revision: () => '0' },
    });
    const start = new Vector3(-16.5, 0, 0.5), goal = new Vector3(17.5, 0, 0.5);
    const find = (budget = 60) => nav.findPath(start, goal, 1000, budget);
    let path;
    for (let i = 0; i < 8; i++) {
      path = find();
      if (!nav.lastPartial) break;
    }
    assert.equal(nav.lastPartial, false);
    assert.ok(path.at(-1).distanceTo(goal) < 0.01);
    assert.ok(path.some((p) => p.z >= 7));
    const samples = nav.samples;
    assert.deepEqual(find(), path);
    assert.equal(nav.samples, samples);
    let verified;
    graph.forDebug(0, 0, 32, (node) => {
      for (const edge of node.edges.values()) {
        if (edge.a !== node || edge.portal.x !== 0) continue;
        for (const direction of [0, 1]) if (graph.path(edge, direction)) verified = { edge, direction };
      }
    });
    assert.ok(verified);
    assert.ok(Number.isFinite(nav.routeHeight(-1, 7.5, 0, 1, 7.5)));

    const blocker = box(0, 1, 7.5, 0.5, 1, 1);
    world.step();
    nav.invalidateAround(new Vector3(0, 0, 7.5), 2);
    assert.ok(Number.isNaN(nav.routeHeight(-1, 7.5, 0, 1, 7.5)));
    assert.equal(graph.path(verified.edge, verified.direction), undefined);
    const blocked = find(160);
    assert.notDeepEqual(blocked, path);
    assert.equal(graph.path(verified.edge, verified.direction), null);

    world.removeCollider(blocker, false);
    world.step();
    nav.invalidateAround(new Vector3(0, 0, 7.5), 2);
    path = find(160);
    assert.equal(nav.lastPartial, false);
    assert.ok(path.at(-1).distanceTo(goal) < 0.01);
  } finally {
    world.free();
  }
});

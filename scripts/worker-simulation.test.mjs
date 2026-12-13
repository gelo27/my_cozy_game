import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Group, PerspectiveCamera, Scene, Sprite, Vector3 } from 'three';
import { createServer } from 'vite';

let server;
let WorkerManager, NpcAnimationView, NpcInstancedRenderer, TaskBoard, workerDrawDistanceSq;

before(async () => {
  server = await createServer({
    configFile: false,
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ WorkerManager } = await server.ssrLoadModule('/src/npc/WorkerManager.ts'));
  ({ NpcAnimationView } = await server.ssrLoadModule('/src/npc/NpcAnimationView.ts'));
  ({ NpcInstancedRenderer } = await server.ssrLoadModule('/src/npc/NpcInstancedRenderer.ts'));
  ({ workerDrawDistanceSq } = await server.ssrLoadModule('/src/npc/WorkerDrawDistance.ts'));
  ({ TaskBoard } = await server.ssrLoadModule('/src/npc/TaskBoard.ts'));
});

after(async () => { await server?.close(); });

function addWorker(manager, slot, z) {
  const position = new Vector3(0, 0, z);
  const worker = {
    slot,
    model: { group: { position } },
    calls: 0,
    elapsed: 0,
    update(dt) {
      this.calls++;
      this.elapsed += dt;
      position.x += dt;
    },
    updateTagPosition() {},
  };
  manager.workers.push(worker);
  manager.updates.push({
    pending: 0, interval: 0, nextUpdate: 0, inView: true,
    from: new Vector3(), to: new Vector3(), displayed: new Vector3(),
    blendDuration: 0, blendElapsed: 0,
  });
  return worker;
}

test('30 offscreen workers advance their clocks on staggered ticks and wake on camera turn', () => {
  const player = new Vector3();
  const manager = new WorkerManager(null, new Scene(), null, null, () => [], () => 0, null, player);
  const workers = Array.from({ length: 30 }, (_, slot) => addWorker(manager, slot, 15));
  const camera = new PerspectiveCamera(60, 1, 0.1, 200);
  const view = new NpcAnimationView();
  view.update(camera, false);
  let previous = 0;
  for (let frame = 0; frame < 120; frame++) {
    manager.update(1 / 60, player, view);
    const total = workers.reduce((sum, worker) => sum + worker.calls, 0);
    assert.ok(total - previous <= 9);
    previous = total;
  }
  for (const worker of workers) {
    assert.ok(worker.calls >= 29 && worker.calls <= 30);
    assert.ok(worker.elapsed >= 2 - 1 / 15 && worker.elapsed <= 2 + 1e-6);
  }
  const counts = workers.map((worker) => worker.calls);
  camera.lookAt(0, 0, 15);
  view.update(camera, false);
  manager.update(1 / 60, player, view);
  workers.forEach((worker, i) => assert.equal(worker.calls, counts[i] + 1));
});

test('a visible distant worker moves between simulation updates', () => {
  const player = new Vector3();
  const manager = new WorkerManager(null, new Scene(), null, null, () => [], () => 0, null, player);
  const worker = addWorker(manager, 0, -70);
  const view = new NpcAnimationView();
  view.update(new PerspectiveCamera(60, 1, 0.1, 200), false);
  let movedBetweenUpdates = false;
  for (let frame = 0; frame < 60; frame++) {
    const oldCalls = worker.calls;
    const oldX = worker.model.group.position.x;
    manager.update(1 / 60, player, view);
    if (worker.calls === oldCalls && worker.model.group.position.x > oldX) movedBetweenUpdates = true;
  }
  assert.ok(movedBetweenUpdates);
  assert.ok(worker.calls >= 14 && worker.calls <= 15);
});

test('decision budget rotates across a crowded frame and uses the current perception LOD', () => {
  const player = new Vector3();
  const manager = new WorkerManager(null, new Scene(), null, null, () => [], () => 0, null, player);
  const permitted = new Set();
  let decisions = 0;
  const workers = Array.from({ length: 30 }, (_, slot) => {
    const worker = addWorker(manager, slot, slot < 10 ? 5 : slot < 20 ? 40 : 75);
    worker.update = () => {
      if (manager.allowDecision()) {
        decisions++;
        permitted.add(slot);
      }
    };
    return worker;
  });
  for (let frame = 0; frame < 35; frame++) {
    decisions = 0;
    manager.update(0.25, player);
    assert.equal(decisions, 4);
  }
  assert.equal(permitted.size, 30);
  assert.equal(workers[0].cognitiveLod, 'near');
  assert.equal(workers[10].cognitiveLod, 'mid');
  assert.equal(workers[20].cognitiveLod, 'far');
});

test('worker models and labels leave the render pass at the active draw distance', () => {
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 1, 0.1, 200);
  const renderer = new NpcInstancedRenderer(scene, 1);
  const view = new NpcAnimationView();
  const group = new Group();
  const visibleLabel = new Sprite();
  const hiddenLabel = new Sprite();
  group.position.z = -75;
  hiddenLabel.visible = false;
  scene.add(group, visibleLabel, hiddenLabel);
  const workers = [{ model: { group, npcRenderParts: [] }, renderLabels: [visibleLabel, hiddenLabel] }];

  view.update(camera, true);
  assert.equal(view.isWorkerInView(group.position), false);
  renderer.prepare(camera, undefined, workers, workerDrawDistanceSq(true));
  assert.equal(group.visible, false);
  assert.equal(visibleLabel.visible, false);
  renderer.finish();
  assert.equal(group.visible, true);
  assert.equal(visibleLabel.visible, true);
  assert.equal(hiddenLabel.visible, false);

  view.update(camera, false);
  assert.equal(view.isWorkerInView(group.position), true);
  renderer.prepare(camera, undefined, workers, workerDrawDistanceSq(false));
  assert.equal(group.visible, true);
  renderer.finish();
  renderer.dispose();
});

test('miners take fallback work until an unclaimed and reachable mining job is available', () => {
  const origin = new Vector3();
  const field = { id: 'ripe-bed', center: origin, crop: { stage: 3 } };
  const fields = {
    getAll: () => [field],
    get: () => field,
    isSheltered: () => false,
  };
  const rock = { id: 7, position: new Vector3(60, 0, 0), radius: 1, isDepleted: false };
  let stone = 41;
  const board = new TaskBoard({ fields }, { count: () => stone }, () => false, () => origin);
  board.rocks = {
    byId: (id) => id === rock.id ? rock : null,
    forEachIntactNear: (_x, _z, _radius, visit) => visit(rock),
  };
  board.update(0);
  const fallback = board.claim(1, 'mine', origin);
  assert.equal(fallback?.kind, 'harvest');
  assert.equal(board.claim(2, 'mine', origin), null);

  stone = 39;
  board.update(5);
  const mine = board.claim(2, 'mine', origin);
  assert.equal(mine?.kind, 'mine');
  board.release(fallback, 1);
  assert.equal(board.claim(1, 'mine', origin)?.kind, 'harvest');
  board.release(fallback, 1);
  board.release(mine, 2);

  assert.equal(board.claim(1, 'off', origin), null);
  assert.equal(board.claim(1, 'mine', new Vector3(-40, 0, 0))?.kind, 'harvest');
  board.release(fallback, 1);
  assert.equal(board.claim(1, 'mine', origin)?.kind, 'mine');
  board.release(mine, 1, true);
  assert.equal(board.claim(1, 'mine', origin)?.kind, 'harvest');
  board.release(fallback, 1);
  board.update(30);
  assert.equal(board.claim(1, 'mine', origin)?.kind, 'mine');
});

test('field jobs track edits, rain, and seed availability without scanning all fields again', () => {
  const field = { id: 'bed', center: new Vector3(), crop: null };
  const byId = new Map([[field.id, field]]);
  let scans = 0;
  let raining = false;
  let sheltered = false;
  let seedStock = 0;
  const fields = {
    getAll() { scans++; return [...byId.values()]; },
    get: (id) => byId.get(id),
    isSheltered: () => sheltered,
  };
  const store = { hasChest: true, count: () => seedStock };
  const board = new TaskBoard({ fields }, store, () => raining, () => field.center);
  assert.equal(board.counts().plant, 0);
  seedStock = 100;
  const plant = board.claim(1, 'plant', field.center);
  assert.equal(plant?.kind, 'plant');
  assert.equal(board.claim(2, 'plant', field.center), null);
  seedStock = 0;
  assert.equal(board.isValid(plant, true), true);
  board.release(plant, 1);

  field.crop = { stage: 1, isWatered: false };
  fields.onWorkStateChanged(field.id);
  assert.equal(board.counts().water, 1);
  raining = true;
  assert.equal(board.counts().water, 0);
  sheltered = true;
  assert.equal(board.counts().water, 1);
  field.crop.isWatered = true;
  fields.onWorkStateChanged(field.id);
  assert.equal(board.counts().water, 0);
  field.crop.stage = 3;
  fields.onWorkStateChanged(field.id);
  assert.equal(board.counts().harvest, 1);
  byId.delete(field.id);
  fields.onWorkStateChanged(field.id);
  board.update(6);
  assert.equal(board.counts().harvest, 0);
  assert.equal(scans, 1);
});

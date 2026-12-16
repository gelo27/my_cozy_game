import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, BuildingManager, PhysicsWorld, GridNavigator, NPCAgent, NPC_WALK, CompanionNPC, NpcTraffic;
let WorkerNPC, WorkerManager, worldSettings, DialogueEngine, DialogueIntent, restUtility, EventKind, FishingSystem, waterLevelAt;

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
  ({ BuildingManager } = await server.ssrLoadModule('/src/building/BuildingManager.ts'));
  ({ PhysicsWorld } = await server.ssrLoadModule('/src/physics/PhysicsWorld.ts'));
  ({ GridNavigator } = await server.ssrLoadModule('/src/navigation/GridNavigator.ts'));
  ({ CompanionNPC } = await server.ssrLoadModule('/src/npc/CompanionNPC.ts'));
  ({ NPCAgent, NPC_WALK } = await server.ssrLoadModule('/src/npc/NPCAgent.ts'));
  ({ NpcTraffic } = await server.ssrLoadModule('/src/npc/NpcTraffic.ts'));
  ({ WorkerNPC } = await server.ssrLoadModule('/src/npc/WorkerNPC.ts'));
  ({ WorkerManager } = await server.ssrLoadModule('/src/npc/WorkerManager.ts'));
  ({ worldSettings } = await server.ssrLoadModule('/src/world/WorldSettings.ts'));
  ({ DialogueEngine, Intent: DialogueIntent, restUtility } = await server.ssrLoadModule('/src/npc/dialogue/DialogueEngine.ts'));
  ({ EventKind } = await server.ssrLoadModule('/src/npc/cognition/CognitiveMemory.ts'));
  ({ FishingSystem } = await server.ssrLoadModule('/src/gameplay/FishingSystem.ts'));
  ({ waterLevelAt } = await server.ssrLoadModule('/src/world/rivers/RiverWorld.ts'));
});

test('a local dialogue starts a real two-worker break and records both completed actions across save/load', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const { ColliderDesc } = physics.rapier;
  physics.world.createCollider(ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.createCollider(ColliderDesc.cuboid(3, 1, 0.12).setTranslation(1, 1, 1));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  const player = new Vector3(0, 0, -4);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, null, new Vector3());
  const previousHour = worldSettings.timeOfDay;
  try {
    worldSettings.timeOfDay = 12;
    let source;
    for (let slot = 12; slot < 28 && !source; slot++) {
      const candidate = crew.spawn(new Vector3(), slot);
      const p = candidate.cognition.dialogueProfile;
      if (p.sociability + p.socialNeed * 0.5 >= 0.48 && restUtility(p, 17) >= 0) source = candidate;
      else crew.remove(candidate);
    }
    assert.ok(source);
    const listener = crew.spawn(new Vector3(2, 0, 0), 29);
    const outsider = crew.spawn(new Vector3(0, 0, 2), 28);
    for (const w of crew.workers) {
      w.energy = 17;
      w.food = 90;
      w.cognition.setTrait('comfortSeeking', 1);
      w.cognition.setTrait('sociability', 1);
      w.cognition.setNeed('social', 1);
    }
    source.observeEvent({
      kind: EventKind.Outcome, actor: 1, action: 1, detail: 2,
      location: source.getFeet(), reward: 0.8,
    });
    assert.equal(source.canWitness(outsider.getFeet()), false);
    crew.update(1 / 60, player);
    const engine = new DialogueEngine();
    engine.update(1 / 60, crew.workers);
    assert.equal(engine.history.at(-1)?.act.intent, DialogueIntent.Invite);
    for (let i = 0; i < 23 * 30; i++) {
      crew.update(1 / 30, player);
      engine.update(1 / 30, crew.workers);
      if (engine.history.at(-1)?.act.intent === DialogueIntent.Agreement) break;
    }
    assert.equal(engine.history.at(-1)?.act.intent, DialogueIntent.Agreement);
    assert.equal(source.restingOnGround, true);
    assert.equal(listener.restingOnGround, true);
    assert.equal(outsider.cognition.memory.recent().some((event) => event.kind === EventKind.Report), false);
    engine.clear();
    for (let i = 0; i < 14 * 30; i++) crew.update(1 / 30, player);
    const saved = JSON.parse(JSON.stringify(crew.serialize()));
    crew.deserialize(saved);
    const [newSource, newListener] = crew.workers;
    assert.ok(newSource.cognition.memory.recent().some((entry) => entry.action === 2 && entry.detail === 1 && entry.target === listener.slot + 1));
    assert.ok(newListener.cognition.memory.recent().some((entry) => entry.action === 2 && entry.detail === 1 && entry.target === source.slot + 1));
    assert.ok(newListener.cognition.memory.recent().some((entry) => entry.kind === EventKind.Report && entry.confidence === 150));
  } finally {
    worldSettings.timeOfDay = previousHour;
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
});

test('two real workers leave a break and a delivery route to run behind the singer', async () => {
  const { SongGroup } = await server.ssrLoadModule('/src/npc/SongGroup.ts');
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(25, 0.1, 25).setTranslation(0, -0.1, 0));
  // A prop occupies the left singer's ideal position.
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(0.32, 1, 0.32).setTranslation(-1.15, 1, -1.15));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  const player = new Vector3(0, 0.75, 2);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, null, new Vector3());
  const hour = worldSettings.timeOfDay;
  try {
    worldSettings.timeOfDay = 12;
    const lead = crew.spawn(new Vector3());
    const left = crew.spawn(new Vector3(-6, 0, 2));
    const right = crew.spawn(new Vector3(16, 0, 3));
    crew.update(1 / 30, player);
    left.restBreak = 8;
    right.restoreCarry([{ itemId: 'wood', amount: 2 }]);
    right.errand = 'deliver';
    right.target = new Vector3(9, 0, 0);
    const group = new SongGroup(lead, 'uk_ieva');
    const ready = group.gather(crew.workers, player);
    assert.equal(left.singing, 'uk_ieva');
    assert.equal(right.singing, 'uk_ieva');
    for (let frame = 0; frame < 210; frame++) {
      crew.update(1 / 30, player);
      group.update(1 / 30);
    }
    const voices = await ready;
    assert.ok(voices[0] === left && voices[1] === right,
      'actual positions ' + [left, right].map(w => w.getFeet().toArray()).join(' / '));
    assert.ok(left.getFeet().x < 0 && right.getFeet().x > 0);
    assert.ok(voices.every(w => w.getFeet().z < 0));
    assert.ok(left.getFeet().distanceTo(new Vector3(-1.15, 0, -1.15)) > 0.5);
    group.stop();
    assert.equal(left.restBreak, 8);
    assert.equal(right.errand, 'deliver');
    assert.equal(right.carry[0].amount, 2);
    assert.ok(crew.workers.every(w => !w.singing));
  } finally {
    worldSettings.timeOfDay = hour;
    for (const worker of [...crew.workers]) crew.remove(worker, false);
    physics.dispose();
  }
});

test('a real worker walks to the visible player, speaks at conversation distance and releases navigation', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  const player = new Vector3(0, 0.75, 0);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, null, new Vector3());
  const hour = worldSettings.timeOfDay;
  try {
    worldSettings.timeOfDay = 12;
    const w = crew.spawn(new Vector3(5, 0, 0), 3);
    w.food = 90;
    w.energy = 90;
    w.observeEvent({ kind: EventKind.Outcome, actor: 1, action: 1, detail: 2, location: w.getFeet(), reward: 0.8 });
    const engine = new DialogueEngine();
    const spoken = [];
    engine.update(6, crew.workers);
    for (let i = 0; i < 300 && !engine.visitor; i++) {
      crew.update(1 / 30, player);
      engine.update(1 / 30, crew.workers);
      engine.updateVisits(crew.workers, player, true, true, (act) => spoken.push(act));
    }
    assert.equal(engine.visitor?.slot, w.slot);
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].intent, DialogueIntent.Report);
    assert.ok(w.getFeet().distanceTo(new Vector3()) <= 1.85);
    engine.updateVisits(crew.workers, player, false, false, () => assert.fail('paused'));
    assert.equal(engine.approaching, false);
    assert.equal(w.playerVisit, null);
  } finally {
    worldSettings.timeOfDay = hour;
    for (const w of [...crew.workers]) crew.remove(w);
    physics.dispose();
  }
});

test('saved workers walk back to a promised meeting and finish only unfinished participants after a second load', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  const player = new Vector3(0, 0, -5);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, null, new Vector3());
  const { day, timeOfDay, secondsPerHour } = worldSettings;
  const tick = () => crew.update(1 / 30, player);
  const outcomes = (worker, partner) => worker.cognition.memory.recent().filter(({ kind, action, detail, target }) =>
    kind === EventKind.Outcome && action === 2 && detail === 1 && target === partner);
  const reload = (moveAway = false) => {
    const save = JSON.parse(JSON.stringify({ workers: crew.serialize(), promises: crew.agreements.serialize() }));
    if (moveAway) for (const worker of save.workers) worker.pos[2] += 4;
    crew.deserialize(save.workers, save.promises);
    return crew.agreements.entries[0];
  };
  try {
    worldSettings.day = 5;
    worldSettings.timeOfDay = 9;
    worldSettings.secondsPerHour = 180;
    const a = crew.spawn(new Vector3(0, 0, 0), 0);
    const b = crew.spawn(new Vector3(2, 0, 0), 1);
    a.cognition.setTrait('comfortSeeking', 0);
    b.cognition.setTrait('comfortSeeking', 1);
    const due = 6 * 1440 + 600;
    assert.equal(crew.agreements.schedule([a, b], due, 5 * 1440 + 540), true);
    assert.equal(crew.agreements.schedule([a, b], due, 5 * 1440 + 540), false);
    let promise = reload(true);
    assert.equal(promise.state, 'pending');
    for (let i = 0; i < 30; i++) tick();
    assert.equal(promise.state, 'pending');
    assert.ok(crew.workers.every((worker) => worker.activeRestAgreement === null));
    worldSettings.day = 6;
    worldSettings.timeOfDay = 10;
    for (let i = 0; i < 30 * 16 && promise.completed.length === 0; i++) tick();
    assert.equal(promise.state, 'running');
    assert.deepEqual(promise.completed, [0]);
    assert.ok(crew.workers.every((worker) => worker.getFeet().z < 1));

    promise = reload();
    assert.deepEqual(promise.completed, [0]);
    for (let i = 0; i < 30 * 22 && promise.state !== 'fulfilled'; i++) {
      tick();
      assert.equal(crew.workers[0].activeRestAgreement, null);
    }
    assert.equal(promise.state, 'fulfilled');
    assert.deepEqual(promise.completed, [0, 1]);
    assert.equal(outcomes(crew.workers[0], 2).length, 1);
    assert.equal(outcomes(crew.workers[1], 1).length, 1);
    assert.equal(reload().state, 'fulfilled');

    assert.ok(crew.agreements.schedule(crew.workers, due + 1, due));
    worldSettings.timeOfDay = 14;
    for (let i = 0; i < 30; i++) tick();
    assert.equal(crew.agreements.entries.at(-1).state, 'expired');
    assert.ok(crew.agreements.schedule(crew.workers, due + 1440, due + 240));
    crew.remove(crew.workers[1]);
    crew.spawn(new Vector3(2, 0, 0), 1);
    assert.equal(crew.agreements.entries.at(-1).state, 'cancelled');
    assert.equal(crew.agreements.pendingFor(1), undefined);
  } finally {
    Object.assign(worldSettings, { day, timeOfDay, secondsPerHour });
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
});

test('NPC water checks reuse the fishing ground and species without touching the player rig', () => {
  let flooded = true;
  const terrain = {
    getHeight(x, z) {
      const level = waterLevelAt(x, z);
      return flooded && x >= 2.5 ? level - 1 : level + 0.3;
    },
  };
  const fishing = new FishingSystem(new Scene(), terrain);
  try {
    const shore = new Vector3(0, waterLevelAt(0, 0) + 0.3, 0);
    assert.equal(fishing.npcCast(shore, () => false), undefined);
    const cast = fishing.npcCast(shore, () => true);
    assert.ok(cast && cast.x >= 2.5);
    assert.equal(cast.y, waterLevelAt(cast.x, cast.z));
    assert.equal(fishing.npcCast(cast.clone().setY(cast.y - 1), () => true), undefined);
    const catches = Array.from({ length: 80 }, (_, index) => fishing.npcCatch(cast, 10, 0, index + 1));
    assert.ok(catches.includes('fish_carp'));
    assert.ok(catches.includes(undefined));
    assert.ok(catches.every((item) => [undefined, 'fish_carp', 'fish_perch', 'fish_catfish', 'fish_golden'].includes(item)));
    flooded = false;
    assert.equal(fishing.npcCast(shore, () => true), undefined);
    assert.equal(fishing.npcCatch(cast, 10, 0, 1), undefined);
    assert.equal(fishing.state.phase, 'idle');
    assert.equal(fishing.cameraShot, null);
  } finally {
    fishing.dispose();
  }
});

test('workers fish with rods after reload and a transferred apple and trust survive without duplicating items', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  const player = new Vector3(0, 0, -6);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, null, new Vector3());
  const { day, timeOfDay, secondsPerHour } = worldSettings;
  const tick = () => crew.update(1 / 30, player);
  const reload = () => {
    const snapshot = JSON.parse(JSON.stringify({ workers: crew.serialize(), promises: crew.agreements.serialize() }));
    crew.deserialize(snapshot.workers, snapshot.promises);
  };
  let catches = 0;
  let hasWater = true;
  crew.agreements.fishing = {
    waterAt: () => hasWater ? 0.2 : undefined,
    catchAt: () => { catches++; return 'fish_carp'; },
  };
  try {
    Object.assign(worldSettings, { day: 3, timeOfDay: 11, secondsPerHour: 180 });
    let a = crew.spawn(new Vector3(0, 0, 0), 0);
    let b = crew.spawn(new Vector3(2, 0, 0), 1);
    a.restoreCarry([{ itemId: 'apple', amount: 1 }]);
    b.food = 27;
    assert.equal(a.giveAppleTo(b), true);
    assert.equal(a.giveAppleTo(b), false);
    b.adjustTrust(a.slot, -8);
    const deposited = [];
    b.board = { store: { put: (items) => deposited.push(...items) } };
    reload();
    [a, b] = crew.workers;
    assert.deepEqual(deposited, []);
    assert.equal(a.carry.length, 0);
    assert.equal(b.hasSnack, true);
    assert.equal(b.trustFor(a.slot), -0.08);
    for (let i = 0; i < 30; i++) tick();
    assert.equal(b.hasSnack, false);
    assert.ok(b.food > 45);
    b.food = 90;

    worldSettings.timeOfDay = 12;
    const now = 3 * 1440 + 12 * 60;
    const casts = crew.workers.map((w) => w.getFeet().add(new Vector3(0, 0.2, 4)));
    assert.equal(crew.agreements.schedule(crew.workers, now + 1, now, casts), true);
    reload();
    worldSettings.timeOfDay = 12 + 1 / 60;
    for (let i = 0; i < 60 && !crew.workers.every((w) => w.activeMeeting === 1); i++) tick();
    assert.ok(crew.workers.every((w) => w.activeMeeting === 1));
    for (let i = 0; i < 20; i++) tick();
    assert.ok(crew.workers.every((w) => w.model.getRodTip(new Vector3())));
    assert.equal(catches, 0);
    reload();
    for (let i = 0; i < 30 * 20 && catches < 2; i++) tick();
    assert.equal(catches, 2);
    assert.equal(crew.agreements.entries[0].state, 'fulfilled');
    assert.ok(crew.workers.every((w) => w.carry.some((item) => item.itemId === 'fish_carp' && item.amount === 1)));
    reload();
    for (let i = 0; i < 30; i++) tick();
    assert.equal(catches, 2);

    hasWater = false;
    for (const w of crew.workers) w.restoreCarry([]);
    assert.equal(crew.agreements.schedule(crew.workers, now + 2, now + 1, casts), true);
    worldSettings.timeOfDay = 12 + 2 / 60;
    for (let i = 0; i < 60; i++) tick();
    assert.equal(crew.agreements.entries.at(-1).state, 'cancelled');
    assert.equal(catches, 2);
    crew.remove(crew.workers[0]);
    assert.equal(crew.workers[0].trustFor(0), 0);
  } finally {
    Object.assign(worldSettings, { day, timeOfDay, secondsPerHour });
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
});

test('a completed worker job reaches only witnesses with a clear local view and survives a crew reload', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const { ColliderDesc } = physics.rapier;
  physics.world.createCollider(ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.createCollider(ColliderDesc.cuboid(0.15, 1, 2).setTranslation(2, 1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  let work;
  let assigned = false;
  const board = {
    update() {}, release() {}, isValid: () => true, complete: () => true,
    claim() {
      if (assigned) return null;
      assigned = true;
      return work;
    },
  };
  const player = new Vector3(0, 0, -6);
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, board, new Vector3());
  try {
    const source = crew.spawn(new Vector3());
    const visible = crew.spawn(new Vector3(-3, 0, 0));
    const behindWall = crew.spawn(new Vector3(4, 0, 0));
    const distant = crew.spawn(new Vector3(12, 0, 0));
    const location = source.getFeet();
    work = { key: 'water:field', kind: 'water', pos: location.clone(), stand: location.clone(), reach: 1 };
    source.energy = 100;
    source.food = 100;
    assert.equal(visible.canWitness(location), true);
    assert.equal(behindWall.canWitness(location), false);
    assert.equal(distant.canWitness(location), false);
    for (let frame = 0; frame < 240 && source.jobsDone === 0; frame++) source.update(1 / 30, player, 12, 0);
    assert.equal(source.jobsDone, 1);
    crew.update(1 / 60, player);
    assert.equal(source.cognition.memory.recent()[0].witnessed, false);
    assert.equal(visible.cognition.memory.recent()[0].witnessed, true);
    assert.equal(behindWall.cognition.memory.counts.episodes, 0);
    assert.equal(distant.cognition.memory.counts.episodes, 0);

    const saves = JSON.parse(JSON.stringify(crew.serialize()));
    delete saves[3].cognition;
    crew.deserialize(saves);
    assert.deepEqual(crew.workers[0].cognition.serialize(), saves[0].cognition);
    assert.deepEqual(crew.workers[1].cognition.serialize(), saves[1].cognition);
    assert.equal(crew.workers[3].cognition.memory.counts.episodes, 0);
    assert.deepEqual(crew.workers[3].cognition.traits, distant.cognition.traits);
  } finally {
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
});

test('equally depleted workers can visibly sit down or take one emergency apple at the chest', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  physics.world.createCollider(physics.rapier.ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => [],
  });
  let apples = 2;
  let stockReads = 0;
  const board = { update() {}, store: {
    count: () => { stockReads++; return 0; },
    take: (id) => {
      if (id !== 'apple' || !apples) return false;
      apples--;
      return true;
    },
    put() {},
  } };
  const crew = new WorkerManager(physics, scene, nav, null, () => [], () => 0, board, new Vector3());
  const player = new Vector3(0, 0, -6);
  const previousHour = worldSettings.timeOfDay;
  try {
    worldSettings.timeOfDay = 20;
    let rest;
    let hungry;
    for (let slot = 0; slot < 30 && (!rest || !hungry); slot++) {
      const worker = crew.spawn(new Vector3(slot % 2 ? 0 : 8, 0, 0), slot);
      worker.energy = 23;
      worker.food = 0;
      const action = worker.cognition.decide({ food: 0, energy: 23, canWork: false, canEat: true });
      if (action === 'rest' && !rest) rest = worker;
      else if (action === 'eat' && !hungry) hungry = worker;
      else crew.remove(worker);
    }
    assert.ok(rest && hungry);
    rest.setEditorPosition(new Vector3(8, 0, 0));
    hungry.setEditorPosition(new Vector3(0, 0, 0));
    const chest = new Vector3(0, 0, 5);
    crew.findChest = () => chest;
    const restingAt = rest.getFeet();
    const restingEnergy = rest.energy;
    for (let frame = 0; frame < 30; frame++) crew.update(1 / 30, player);
    assert.equal(hungry.errand, 'eat');
    assert.equal(stockReads, 0);
    let sawApple = false;
    let sawRest = false;
    for (let frame = 0; frame < 240; frame++) {
      crew.update(1 / 30, player);
      sawApple ||= hungry.eatingApple;
      sawRest ||= rest.restingOnGround && rest.model.groundRestWeight > 0.5;
      if (hungry.food > 20) break;
    }
    assert.ok(sawRest, `activity=${rest.activity}, grounded=${rest.grounded}, target=${rest.target?.toArray()}, minutes=${rest.cognition.serialize().minutes}`);
    assert.ok(sawApple, `feet=${hungry.getFeet().toArray()}, target=${hungry.target?.toArray()}, errand=${hungry.errand}, reads=${stockReads}`);
    assert.ok(hungry.food > 20, `food=${hungry.food}, apples=${apples}`);
    assert.equal(apples, 1);
    assert.ok(rest.energy > restingEnergy);
    assert.ok(rest.getFeet().distanceTo(restingAt) < 0.01);
  } finally {
    worldSettings.timeOfDay = previousHour;
    for (const worker of [...crew.workers]) crew.remove(worker);
    physics.dispose();
  }
});

test('Workers walk around exterior walls to bed and stay awake if the entrance is blocked', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const workers = [];
  try {
    const manager = Object.assign(Object.create(BuildingManager.prototype), { physics, pieces: new Map() });
    const { RigidBodyDesc, ColliderDesc } = physics.rapier;
    physics.world.createCollider(ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
    const position = new Vector3(0, 1, 0);
    const staticBody = physics.world.createRigidBody(RigidBodyDesc.fixed().setTranslation(0, 1, 0));
    const piece = { id: 'bedroom-door', type: types.DOOR_GRAND_SIDELITES_2X2, position,
      quaternion: new Quaternion(), staticBody, isOpen: false };
    manager.pieces.set(piece.id, piece);
    manager.rebuildDoorPhysicsCollider(piece);
    for (const side of [-1, 1]) {
      physics.world.createCollider(ColliderDesc.cuboid(9, 1, 0.08).setTranslation(side * 10, 1, 0));
    }
    const nav = new GridNavigator(physics, () => 0, {
      cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
      minFloorY: () => -1, doors: () => manager.getDoorOpenings(),
    });
    const doorControl = {
      isOpen: () => piece.isOpen,
      toggle: () => {
        piece.isOpen = !piece.isOpen;
        manager.rebuildDoorPhysicsCollider(piece);
        physics.world.step();
        nav.doorToggled(position);
      },
    };
    const make = (spawn, bed) => {
      const worker = new WorkerNPC(physics, scene, nav, spawn, 'Sleeper', doorControl, 0xffffff, 0, workers.length);
      worker.setBed(bed);
      workers.push(worker);
      return worker;
    };
    const bed = { key: 'bed', lie: new Vector3(8, 0.7, 1.4), yaw: 0,
      stand: new Vector3(8, 0, 0.65), alternatives: [new Vector3(7.1, 0, 1.4)] };
    physics.world.createCollider(ColliderDesc.cuboid(0.5, 0.45, 0.85).setTranslation(8, 0.45, 1.85));
    const observer = new Vector3(0, 0, -2);
    const advance = (worker, seconds, player = observer) => {
      for (let frame = 0; frame < 30 * seconds && !worker.asleep; frame++) {
        worker.update(1 / 30, player, 2, 0);
      }
    };
    physics.world.step();
    const walker = make(new Vector3(8, 0, -0.65), bed);
    advance(walker, 18);
    assert.ok(walker.asleep && walker.sleepingInBed,
      `the worker should enter through the door and reach the bed (at ${walker.getFeet().toArray()}, goal ${walker.target?.toArray()}, door open ${piece.isOpen})`);
    assert.ok(walker.getFeet().z > 1, 'sleeping worker still occupies the approach instead of the bed');
    workers.pop().dispose();

    const block = physics.world.createCollider(ColliderDesc.cuboid(0.48, 0.9, 0.18).setTranslation(0, 0.9, 0.24));
    physics.world.step();
    nav.reset();
    const atDoor = make(new Vector3(0, 0, -0.5), bed);
    atDoor.goToBed();
    atDoor.routeTime = 41;
    atDoor.update(1 / 30, observer, 2, 0);
    assert.equal(atDoor.asleep, false, 'a route timeout must not put a worker to sleep at a threshold');
    assert.ok(atDoor.retreatingToSleep, 'the worker should make room by stepping away from the blocked doorway');
    advance(atDoor, 0.8);
    assert.ok(atDoor.getFeet().z < -1.5, 'the worker should physically clear the threshold');
    atDoor.setEditorPosition(new Vector3(0, 0, -0.5));
    atDoor.fallAsleep(false); // Simulate the old state already present in a save.
    atDoor.thinkTimer = 0;
    atDoor.update(1 / 30, observer, 2, 0);
    assert.equal(atDoor.asleep, false, 'a legacy sleeper at the threshold should get up');
    workers.pop().dispose();

    const againstWall = make(new Vector3(8, 0, -0.4), bed);
    againstWall.goToBed();
    againstWall.routeTime = 41;
    againstWall.update(1 / 30, new Vector3(40, 0, 40), 2, 0);
    assert.equal(againstWall.asleep, false, 'an expired trip must not count as arrival offscreen');
    assert.ok(againstWall.target.equals(bed.alternatives[0]), 'the worker should try another approach to the bed');
    physics.world.removeCollider(block, true);
    physics.world.step();
    nav.reset();
    advance(againstWall, 18);
    assert.ok(againstWall.asleep && againstWall.sleepingInBed,
      `the worker should reach bed when the doorway clears (at ${againstWall.getFeet().toArray()}, goal ${againstWall.target?.toArray()})`);
  } finally {
    while (workers.length) workers.pop().dispose();
    physics.dispose();
  }
});

test('Long NPC steps check their entire sweep and ignore agents on other floors', () => {
  const traffic = new NpcTraffic();
  const walker = traffic.add(new Vector3(-5, 0, 0));
  const neighbor = traffic.add(new Vector3(0, 0, 0));
  const sweep = () => traffic.fraction(walker, -5, 0, 0, 10, 0, 0);
  assert.ok(sweep() < 0.45, 'a large simulation step must stop before contact');
  traffic.move(neighbor, 0, 2, 0);
  assert.equal(sweep(), 1);
  traffic.move(neighbor, 0, 0, 0);
  traffic.remove(neighbor);
  assert.equal(sweep(), 1);
});

test('Door reservations are released in order when the owner leaves', () => {
  const traffic = new NpcTraffic();
  const door = { id: 'door', x: 0, y: 0, z: 0, nx: 0, nz: 1, half: 0.42 };
  const owner = traffic.add(new Vector3(0, 0, -1));
  const first = traffic.add(new Vector3(0, 0, 1));
  const second = traffic.add(new Vector3(0, 0, -1.5));
  assert.equal(traffic.enter(owner, door, 1, 0), 0);
  assert.equal(traffic.enter(first, door, -1, 0), 1);
  assert.equal(traffic.enter(second, door, 1, 0), -1);
  traffic.remove(owner);
  assert.equal(traffic.enter(second, door, 1, 0), -1);
  assert.equal(traffic.enter(first, door, -1, 0), 0);
  traffic.release(first);
  assert.equal(traffic.enter(second, door, 1, 0), 0);
});

after(async () => {
  await server?.close();
  delete globalThis.document;
});

test('farmhands use the glass doors before harvesting a bed beside a greenhouse wall', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const { RigidBodyDesc, ColliderDesc } = physics.rapier;
  const manager = Object.assign(Object.create(BuildingManager.prototype), { physics, pieces: new Map() });
  const wall = (x, z, angle) => {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
    const body = physics.world.createRigidBody(RigidBodyDesc.fixed().setTranslation(x, 1.5, z).setRotation(rotation));
    manager.createColliderForPiece(types.GLASS_WALL_2X3, body);
  };
  physics.world.createCollider(ColliderDesc.cuboid(28, 0.1, 32).setTranslation(0, -0.1, 0));
  // Same 10 × 26 m shell and side-by-side doors as the farm greenhouse.
  for (let z = -20; z <= 4; z += 2) {
    wall(-5, z, Math.PI / 2);
    wall(5, z, Math.PI / 2);
  }
  for (let x = -4; x <= 4; x += 2) {
    wall(x, -21, 0);
    if (x !== 0) wall(x, 5, 0);
  }
  for (const x of [-0.5, 0.5]) {
    const position = new Vector3(x, 1.5, 5);
    const quaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
    const staticBody = physics.world.createRigidBody(RigidBodyDesc.fixed()
      .setTranslation(x, position.y, position.z).setRotation(quaternion));
    const piece = { id: `glass:${x}`, type: types.GLASS_DOOR_1X3, position, quaternion, staticBody, isOpen: false };
    manager.pieces.set(piece.id, piece);
    manager.rebuildDoorPhysicsCollider(piece);
  }
  physics.world.step();
  const nav = new GridNavigator(physics, () => 0, {
    cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
    minFloorY: () => -1, doors: () => manager.getDoorOpenings(),
  });
  const opened = [];
  const doors = {
    isOpen: (id) => manager.pieces.get(id).isOpen,
    toggle: (id) => {
      const piece = manager.pieces.get(id);
      piece.isOpen = !piece.isOpen;
      if (piece.isOpen) opened.push(id);
      manager.rebuildDoorPhysicsCollider(piece);
      physics.world.step();
      nav.doorToggled(piece.position);
    },
  };
  const nearWall = new Vector3(-4.25, 0, -17.75);
  const outside = new Vector3(-5.5, 0, -17.75);
  const task = { key: 'harvest:greenhouse', fieldId: 'greenhouse', kind: 'harvest', pos: nearWall, stand: nearWall, reach: 1.3 };
  let completedAt;
  const worker = new WorkerNPC(physics, scene, nav, outside, 'Harvester', doors, 0xffffff, 0, 0);
  worker.board = {
    claim: () => task,
    isValid: () => true,
    release() {},
    complete: () => { completedAt = worker.getFeet(); return true; },
  };
  worker.energy = 100;
  worker.food = 100;
  try {
    assert.equal(worker.lineClear(outside, nearWall), false);
    let entry;
    const feet = new Vector3();
    for (let frame = 0; frame < 30 * 42 && !completedAt; frame++) {
      worker.update(1 / 30, outside, 12, 0);
      worker.getFeet(feet);
      if (!entry && Math.abs(feet.x) < 5 && feet.z > -21 && feet.z < 5) entry = feet.clone();
    }
    assert.ok(completedAt && completedAt.x > -5 && completedAt.z < 5,
      `job position ${completedAt?.toArray()}, current feet ${worker.getFeet().toArray()}, doors ${opened.join(',')}`);
    assert.ok(opened.length > 0, 'a closed glass door must be opened on the trip');
    assert.ok(entry && Math.abs(entry.x) < 1 && entry.z > 4.7, `greenhouse entry ${entry?.toArray()}`);
  } finally {
    worker.dispose();
    physics.dispose();
  }
});

test('NPCs cross open doors from both sides with offset approaches', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  try {
    const manager = Object.assign(Object.create(BuildingManager.prototype), { physics, pieces: new Map() });
    const { RigidBodyDesc, ColliderDesc } = physics.rapier;
    const ground = physics.world.createRigidBody(RigidBodyDesc.fixed().setTranslation(0, -0.1, 0));
    physics.world.createCollider(ColliderDesc.cuboid(30, 0.1, 30), ground);
    const nav = new GridNavigator(physics, () => 0, {
      cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
      minFloorY: () => -1, doors: () => manager.getDoorOpenings(),
    });
    let id = 0;
    for (const type of [types.WOOD_DOOR_SINGLE, types.WOOD_DOOR_ARCH, types.WOOD_DOOR_DOUBLE,
      types.DOOR_FRENCH_2X2, types.DOOR_GRAND_SIDELITES_2X2, types.GLASS_DOOR_1X3]) {
      for (const angle of [0, Math.PI / 4, Math.PI / 2]) {
        const floor = angle === Math.PI / 4 ? new Vector3() : new Vector3(0.08, 0, 0.19);
        const quaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
        const position = floor.clone().setY(type === types.GLASS_DOOR_1X3 ? 1.5 : 1);
        const staticBody = physics.world.createRigidBody(RigidBodyDesc.fixed()
          .setTranslation(position.x, position.y, position.z).setRotation(quaternion));
        const piece = { id: String(id++), type, position, quaternion, staticBody, isOpen: true };
        manager.pieces.set(piece.id, piece);
        manager.rebuildDoorPhysicsCollider(piece);
        const wall = physics.world.createRigidBody(RigidBodyDesc.fixed()
          .setTranslation(position.x, position.y, position.z).setRotation(quaternion));
        const width = [types.WOOD_DOOR_DOUBLE, types.DOOR_FRENCH_2X2, types.DOOR_GRAND_SIDELITES_2X2].includes(type) ? 2 : 1;
        for (const side of [-1, 1]) {
          physics.world.createCollider(ColliderDesc.cuboid(4, 1, 0.08)
            .setTranslation(side * (4 + width / 2), 1 - position.y, 0), wall);
        }
        physics.world.step();
        nav.reset();
        const point = (x, z) => new Vector3(x, 0, z).applyQuaternion(quaternion).add(floor);
        const doorControl = {
          isOpen: () => piece.isOpen,
          toggle: () => {
            piece.isOpen = !piece.isOpen;
            manager.rebuildDoorPhysicsCollider(piece);
            nav.doorToggled(position);
          },
        };
        if (type === types.WOOD_DOOR_SINGLE) {
          // A cold worker search used to bounce between cells along diagonal walls.
          for (const side of [-1, 1]) {
            for (const [x, z, endX, endZ] of [[4, 0.55, 3, 0.55], [3, 1, 3, 1], [4, 3, 4, 3], [0, 0.12, 0, 2]]) {
              nav.reset();
              const worker = new NPCAgent(physics, scene, nav, point(x, side * z), 'Worker', doorControl, undefined, 'route');
              worker.planSamples = 60;
              worker.planNodes = 1000;
              worker.partialRetry = 0.3;
              const goal = point(endX, -side * endZ);
              const normal = new Vector3(0, 0, side).applyQuaternion(quaternion);
              const label = [angle, side, x, z].join(', ');
              try {
                for (let frame = 0; frame < 150 && worker.getFeet().distanceTo(goal) > 0.1; frame++) {
                  const before = worker.getFeet().clone();
                  worker.drive(1 / 30, goal, NPC_WALK, goal);
                  const delta = worker.getFeet().clone().sub(before);
                  assert.ok(delta.length() > 0.001, 'worker stalled at ' + label);
                  if (!x) assert.ok(delta.dot(normal) <= 1e-5, 'backtracked inside frame at ' + label);
                }
                assert.ok(worker.getFeet().distanceTo(goal) <= 0.1, 'worker missed exit at ' + label);
              } finally {
                worker.disposeBody();
                scene.remove(worker.model.group);
              }
            }
          }
          // A real obstruction still blocks the precise crossing even when the door is open.
          const block = physics.world.createCollider(ColliderDesc.cuboid(0.3, 0.9, 0.3)
            .setTranslation(position.x, 0.9, position.z));
          physics.world.step();
          nav.reset();
          const a = point(0, -0.7), b = point(0, 0.7);
          assert.ok(Number.isNaN(nav.routeHeight(a.x, a.z, a.y, b.x, b.z, manager.getDoorOpenings()[0])));
          physics.world.removeCollider(block, true);
          physics.world.step();
          nav.reset();
        }
        for (const movement of ['route', 'controller']) {
          for (const side of [-1, 1]) {
            const alongWall = side === 1 && angle === Math.PI / 4;
            physics.world.step();
            const npc = new NPCAgent(physics, scene, nav, alongWall ? point(2, 0.55) : point(0.55, side * 0.43), 'Test', {
              isOpen: doorControl.isOpen, toggle: () => assert.fail('door is already open'),
            }, undefined, movement);
            const goal = alongWall ? point(2, -0.55) : point(-0.8, -side * 1.5);
            const observer = new Vector3(20, 0, 20);
            try {
              for (let i = 0; i < 240 && npc.getFeet().distanceTo(goal) > 0.45; i++) {
                npc.drive(1 / 60, goal, NPC_WALK, observer);
                physics.world.step();
              }
              assert.ok(npc.getFeet().distanceTo(goal) <= 0.45,
                `${type} ${angle} ${movement} from ${side}: stopped at ${npc.getFeet().toArray()}`);
            } finally {
              npc.disposeBody();
              scene.remove(npc.model.group);
            }
          }
        }
        const companion = new CompanionNPC(physics, scene, nav, point(0, -0.8), 'Follower', doorControl);
        const player = point(0, 1).setY(companion.getPosition().y);
        try {
          companion.toggleFollow();
          for (let i = 0; i < 90; i++) {
            companion.update(1 / 60, player);
            physics.world.step();
          }
          assert.ok(companion.getFeet().distanceTo(point(0, 0.7)) < 0.2, `${type} follower stopped outside`);
        } finally {
          companion.disposeBody();
          scene.remove(companion.model.group);
        }
        doorControl.toggle();
        physics.world.step();
        const goal = point(0, 1.5);
        const npc = new NPCAgent(physics, scene, nav, point(0, -1.5), 'Test', doorControl, undefined, 'route');
        try {
          for (let i = 0; i < 180 && npc.getFeet().distanceTo(goal) > 0.05; i++) {
            npc.drive(1 / 60, goal, NPC_WALK, goal);
            physics.world.step();
          }
          assert.ok(piece.isOpen && npc.getFeet().distanceTo(goal) <= 0.05, `${type} failed to open and cross`);
        } finally {
          npc.disposeBody();
          scene.remove(npc.model.group);
        }
        doorControl.toggle();
        physics.removeRigidBody(wall);
        physics.removeRigidBody(staticBody);
        manager.pieces.delete(piece.id);
      }
    }
    // Door registration order differs from travel order. Move the target while inside the first frame.
    for (const z of [2, 0]) {
      const position = new Vector3(0, 1, z);
      const staticBody = physics.world.createRigidBody(RigidBodyDesc.fixed().setTranslation(0, 1, z));
      const piece = { id: String(id++), type: types.WOOD_DOOR_SINGLE, position,
        quaternion: new Quaternion(), staticBody, isOpen: true };
      manager.pieces.set(piece.id, piece);
      manager.rebuildDoorPhysicsCollider(piece);
    }
    physics.world.step();
    nav.reset();
    const walker = new NPCAgent(physics, scene, nav, new Vector3(0, 0, -2), 'Test', null, undefined, 'route');
    const destination = new Vector3(0, 0, 3);
    for (let frame = 0; frame < 150 && walker.getFeet().z < 4.9; frame++) {
      const before = walker.getFeet().z;
      if (before > -0.3) destination.z = 5;
      walker.drive(1 / 60, destination, NPC_WALK, destination);
      assert.ok(walker.getFeet().z >= before - 1e-5, 'turned back inside the doorway');
    }
    assert.ok(walker.getFeet().z >= 4.9, 'stopped between consecutive doors');
  } finally {
    physics.dispose();
  }
});

test('NPCs share open ground and take turns at a narrow door', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const agents = [];
  try {
    const manager = Object.assign(Object.create(BuildingManager.prototype), { physics, pieces: new Map() });
    const { RigidBodyDesc, ColliderDesc } = physics.rapier;
    physics.world.createCollider(ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
    const nav = new GridNavigator(physics, () => 0, {
      cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2,
      minFloorY: () => -1, doors: () => manager.getDoorOpenings(),
    });
    const observer = new Vector3(12, 0, 12);
    const make = (x, z, movement = 'route') => {
      const npc = new NPCAgent(physics, scene, nav, new Vector3(x, 0, z), 'Test', null, undefined, movement);
      agents.push(npc);
      return npc;
    };
    const run = (trips, seconds, dt = 1 / 60) => {
      for (let i = 0; i < seconds / dt; i++) {
        for (const [npc, goal] of trips) {
          const reached = npc.getFeet().distanceTo(goal) < 0.3;
          npc.drive(dt, reached ? null : goal, reached ? 0 : NPC_WALK, observer);
        }
        physics.world.step();
        for (let a = 0; a < trips.length; a++) for (let b = a + 1; b < trips.length; b++) {
          const p = trips[a][0].getFeet(), q = trips[b][0].getFeet();
          assert.ok(Math.hypot(p.x - q.x, p.z - q.z) >= 0.599, 'NPCs overlapped');
        }
      }
      for (const [npc, goal] of trips) {
        assert.ok(npc.getFeet().distanceTo(goal) < 0.35, `missed goal: ${goal.toArray()}, NPCs at ${JSON.stringify(trips.map(([n]) => n.getFeet().toArray()))}`);
      }
    };
    physics.world.step();
    run([[make(-3, 0), new Vector3(3, 0, 0)], [make(3, 0, 'controller'), new Vector3(-3, 0, 0)]], 4);
    while (agents.length) agents.pop().disposeBody();

    const stationary = make(0, 0);
    const passer = make(-2, -0.15);
    const destination = new Vector3(2, 0, -0.15);
    const previous = new Vector3();
    for (let frame = 0; frame < 150 && passer.getFeet().distanceTo(destination) > 0.05; frame++) {
      const before = passer.getFeet();
      passer.drive(1 / 60, destination, NPC_WALK, observer);
      const feet = passer.getFeet();
      const step = feet.clone().sub(before).setY(0);
      assert.ok(feet.distanceTo(stationary.getFeet()) >= 0.599);
      if (step.lengthSq() > 1e-5) {
        if (previous.lengthSq() > 0) assert.ok(previous.angleTo(step) < 1.25, 'abrupt turn during bypass');
        previous.copy(step);
      }
    }
    assert.ok(passer.getFeet().distanceTo(destination) <= 0.05, 'passer failed to rejoin route');
    while (agents.length) agents.pop().disposeBody();

    const position = new Vector3(0, 1, 0);
    const staticBody = physics.world.createRigidBody(RigidBodyDesc.fixed().setTranslation(0, 1, 0));
    const piece = { id: 'door', type: types.WOOD_DOOR_SINGLE, position,
      quaternion: new Quaternion(), staticBody, isOpen: true };
    manager.pieces.set(piece.id, piece);
    manager.rebuildDoorPhysicsCollider(piece);
    for (const side of [-1, 1]) {
      physics.world.createCollider(ColliderDesc.cuboid(4, 1, 0.08).setTranslation(side * 4.5, 1, 0));
    }
    nav.reset();
    physics.world.step();
    run([
      [make(0, -1.4), new Vector3(2, 0, 2)],
      [make(0, 1.4, 'controller'), new Vector3(2, 0, -2)],
      [make(0, -2.6), new Vector3(-2, 0, 2)],
    ], 7);
  } finally {
    while (agents.length) agents.pop().disposeBody();
    physics.dispose();
  }
});

test('Two groups clear a single-file stretch of sidewalk without overlapping', async () => {
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const trips = [];
  try {
    const { ColliderDesc } = physics.rapier;
    physics.world.createCollider(ColliderDesc.cuboid(20, 0.1, 20).setTranslation(0, -0.1, 0));
    for (const sign of [-1, 1]) {
      physics.world.createCollider(ColliderDesc.cuboid(2, 0.8, 0.12).setTranslation(0, 0.8, sign * 0.68));
    }
    physics.world.step();
    const nav = new GridNavigator(physics, () => 0, {
      cell: 0.5, radius: 0.28, height: 1.5, maxStepUp: 0.45, maxDrop: 1.2, minFloorY: () => -1,
    });
    const observer = new Vector3(10, 0, 10);
    for (const hz of [30, 6]) {
      for (let rank = 0; rank < 3; rank++) for (const sign of [-1, 1]) {
        const start = new Vector3(sign * (0.7 + rank * 0.8), 0, 0);
        const goal = new Vector3(-sign * (7 - rank * 0.8), 0, 0);
        trips.push({ npc: new NPCAgent(physics, scene, nav, start, 'Pedestrian', null, undefined, 'route'), goal });
      }
      for (let frame = 0; frame < 20 * hz; frame++) {
        for (const { npc, goal } of trips) {
          const done = npc.getFeet().distanceTo(goal) < 0.08;
          npc.drive(1 / hz, done ? null : goal, done ? 0 : NPC_WALK, observer);
        }
        const positions = trips.map(({ npc }) => npc.getFeet());
        for (let i = 0; i < positions.length; i++) for (let j = i + 1; j < positions.length; j++) {
          assert.ok(positions[i].distanceTo(positions[j]) >= 0.599, `pedestrians overlapped at ${hz} Hz`);
        }
      }
      for (const { npc, goal } of trips) {
        assert.ok(npc.getFeet().distanceTo(goal) < 0.12,
          `sidewalk remained blocked at ${hz} Hz: ${JSON.stringify(trips.map(({ npc }) => npc.getFeet().toArray()))}`);
      }
      while (trips.length) trips.pop().npc.disposeBody();
    }
  } finally {
    for (const { npc } of trips) npc.disposeBody();
    physics.dispose();
  }
});

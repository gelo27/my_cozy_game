import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, BuildingManager, PhysicsWorld, GridNavigator, NPCAgent, NPC_WALK, CompanionNPC, NpcTraffic;
let WorkerNPC;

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

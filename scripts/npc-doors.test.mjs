import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, BuildingManager, PhysicsWorld, GridNavigator, NPCAgent, NPC_WALK, CompanionNPC;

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

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, flights, railings, config, candidatesForPair, SnapSystem, PhysicsWorld;
let BuildingManager, CharacterController, MovementAbility, characterConfig, floorThickness;
let importBuildingScene, parseBuildingSceneJson, audioEngine;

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
  ({ STAIR_FLIGHTS: flights, STAIR_RAILINGS: railings } = await server.ssrLoadModule('/src/building/config/StairDimensions.ts'));
  config = await server.ssrLoadModule('/src/building/config/BuildingPiecesConfig.ts');
  ({ FLOOR_THICKNESS: floorThickness } = config);
  ({ generateCandidatesForPair: candidatesForPair } = await server.ssrLoadModule('/src/building/SnapCandidates.ts'));
  ({ SnapSystem } = await server.ssrLoadModule('/src/building/SnapSystem.ts'));
  ({ PhysicsWorld } = await server.ssrLoadModule('/src/physics/PhysicsWorld.ts'));
  ({ BuildingManager } = await server.ssrLoadModule('/src/building/BuildingManager.ts'));
  ({ importBuildingScene, parseBuildingSceneJson } = await server.ssrLoadModule('/src/building/BuildingSerialization.ts'));
  ({ audioEngine } = await server.ssrLoadModule('/src/audio/AudioEngine.ts'));
  ({ CharacterController } = await server.ssrLoadModule('/src/character/CharacterController.ts'));
  ({ MovementAbility } = await server.ssrLoadModule('/src/character/abilities/MovementAbility.ts'));
  ({ CHARACTER_CONFIG: characterConfig } = await server.ssrLoadModule('/src/config/constants.ts'));
});

after(async () => {
  await server?.close();
  delete globalThis.document;
});

const up = new Vector3(0, 1, 0);
const yaw = (radians) => new Quaternion().setFromAxisAngle(up, radians);
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`);

test('stairs and railings stay inside their modular run and render both finishes', () => {
  for (const [type, { rise, run }] of [...Object.entries(flights), ...Object.entries(railings)]) {
    const { geometry, materials, boundingBox } = config.getPieceMeshTemplate(type);
    assert.equal(materials.length, 2);
    assert.ok(materials[0].map && materials[0].normalMap && materials[1].map);
    assert.deepEqual(geometry.groups.map(group => group.materialIndex), [0, 1]);
    closeTo(boundingBox.min.z, -run / 2);
    closeTo(boundingBox.max.z, run / 2);
    if (flights[type]) {
      const { x: tileWidth } = config.BUILDING_PIECES[types.WOOD_FLOOR_2X2].dimensions;
      closeTo(run, rise === 1 ? tileWidth : 2 * tileWidth);
      closeTo(boundingBox.min.y, -rise / 2);
      closeTo(boundingBox.max.y, rise / 2);
      closeTo(boundingBox.min.x, -tileWidth / 2);
      closeTo(boundingBox.max.x, tileWidth / 2);
      assert.equal(geometry.groups[0].count, flights[type].steps * 36);
    }
  }
});

test('rotated flights snap flush to either face of a landing seam and leave room above the ramp', () => {
  const snap = new SnapSystem();
  const quat = yaw(Math.PI / 2);
  const floor = { id: 'floor', type: types.WOOD_FLOOR_2X2, position: new Vector3(-4, 5, 2), quaternion: quat };
  const top = floor.position.clone().addScaledVector(up, floorThickness / 2);
  const joint = top.clone().add(new Vector3(1, 0, 0));
  const lip = joint.clone().add(new Vector3(-0.02, 0, 0));
  const rank = (target, preview, point, normal, pieces) => {
    const result = [];
    candidatesForPair(snap, target, preview, config.BUILDING_PIECES[preview], point, normal, 0, pieces, result);
    return result.sort((a, b) => b.score - a.score);
  };
  const end = (stair, flight, sign) => new Vector3(0, sign * flight.rise / 2, sign * flight.run / 2)
    .applyQuaternion(stair.quaternion).add(stair.position);

  for (const [type, flight] of Object.entries(flights)) {
    const lower = rank(floor, type, lip, up, [floor])[0];
    assert.ok(end(lower, flight, 1).distanceTo(joint) < 1e-5);
    const sideAim = joint.clone().addScaledVector(up, -floorThickness / 4);
    const higher = rank(floor, type, sideAim, new Vector3(1, 0, 0), [floor])[0];
    assert.ok(end(higher, flight, -1).distanceTo(joint) < 1e-5);

    const stair = { id: 'stair', type, position: lower.position, quaternion: lower.quaternion };
    const upperFloor = rank(stair, floor.type, joint, up, [stair])[0];
    assert.ok(upperFloor.position.distanceTo(floor.position) < 1e-5);
    const bottom = end(stair, flight, -1);
    const lowerFloor = rank(stair, floor.type, bottom, up, [stair])[0];
    closeTo(lowerFloor.position.y + floorThickness / 2, bottom.y);
    const connector = rank(stair, types.WOOD_STAIRS_2X3, joint, up, [stair])[0];
    assert.ok(end(connector, flights[types.WOOD_STAIRS_2X3], -1).distanceTo(joint) < 1e-5);
    const obstructingFloor = stair.position.clone().setY(floor.position.y);
    assert.ok(snap.isPositionOccupied(obstructingFloor, floor.type, [stair], quat));
    if (flight.rise > 1) {
      for (const offset of [-1, 1]) {
        const openingTile = obstructingFloor.clone().add(new Vector3(0, 0, offset).applyQuaternion(stair.quaternion));
        assert.ok(snap.isPositionOccupied(openingTile, floor.type, [stair], quat));
      }
    }
  }
});

test('flights aimed onto a floor cover whole 2 m tiles', () => {
  const snap = new SnapSystem();
  const floor = { id: 'floor', type: types.WOOD_FLOOR_2X2, position: new Vector3(4, 0, 6), quaternion: yaw(0) };
  const top = floor.position.clone().addScaledVector(up, floorThickness / 2);
  const pick = (type, offset, rotation = 0) => {
    const result = [];
    candidatesForPair(snap, floor, type, config.BUILDING_PIECES[type], top.clone().add(offset), up, rotation, [floor], result);
    return result.sort((a, b) => b.score - a.score)[0];
  };
  for (const rotation of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    for (const offset of [new Vector3(0.3, 0, -0.6), new Vector3(-0.7, 0, 0.4), new Vector3(0.9, 0, 0.9)]) {
      const short = pick(types.WOOD_STAIRS_2X1, offset, rotation);
      closeTo(short.position.x, floor.position.x);
      closeTo(short.position.z, floor.position.z);
      closeTo(short.position.y, top.y + 0.5);
    }
    const direction = new Vector3(0, 0, 1).applyQuaternion(yaw(rotation));
    for (const sign of [-1, 1]) {
      const tall = pick(types.WOOD_STAIRS_2X3, direction.clone().multiplyScalar(sign * 0.5), rotation);
      const expected = floor.position.clone().addScaledVector(direction, sign);
      closeTo(tall.position.x, expected.x);
      closeTo(tall.position.z, expected.z);
      closeTo(tall.position.y, top.y + 1.5);
    }
  }
});

test('one-metre floors and wall-side placements keep flight edges on their floor grid', () => {
  const snap = new SnapSystem();
  const type = types.WOOD_STAIRS_2X3;
  const flight = flights[type];
  const floor = { id: 'small-floor', type: types.WOOD_FLOOR_1X1, position: new Vector3(0.5, 3, 0.5), quaternion: yaw(0) };
  const wall = { id: 'wall', type: types.WOOD_WALL_2X3, position: new Vector3(1, 4.5, 0), quaternion: yaw(0) };
  const rail = Object.keys(railings).find(key => railings[key] === flight);
  const pick = (target, preview, point, normal, rotation = 0) => {
    const result = [];
    candidatesForPair(snap, target, preview, config.BUILDING_PIECES[preview], point, normal, rotation, [target], result);
    return result.sort((a, b) => b.score - a.score)[0];
  };
  const fromFloor = pick(floor, type, floor.position.clone().addScaledVector(up, floorThickness / 2), up);
  const bottom = new Vector3(0, -flight.rise / 2, -flight.run / 2).applyQuaternion(fromFloor.quaternion).add(fromFloor.position);
  closeTo(bottom.z, Math.round(bottom.z));
  assert.ok(bottom.z <= 0 && bottom.z + flight.run >= 1, 'the flight covers the aimed tile');
  closeTo(bottom.y, 3 + floorThickness / 2);

  const fromWall = pick(wall, type, new Vector3(1, 4.5, 0.08), new Vector3(0, 0, 1));
  closeTo(fromWall.position.x % 1, 0);
  closeTo(fromWall.position.z, 1);
  const stair = { id: 'stairs', type, position: fromWall.position, quaternion: fromWall.quaternion };
  const fromStairs = pick(stair, rail, stair.position.clone().add(new Vector3(0, 0, 0.85)), up);
  assert.ok(fromStairs.quaternion.angleTo(stair.quaternion) < 1e-5);
  assert.ok(fromStairs.position.distanceTo(stair.position) < 1);
  assert.equal(pick(stair, types.WOOD_STAIR_RAILING_2X2, stair.position, up), undefined);
});

test('older inter-floor flights extend downhill without moving the upper landing on reload', (t) => {
  const type = types.WOOD_STAIRS_2X3;
  const quaternion = yaw(Math.PI / 2);
  const position = new Vector3(3.5, 2, 10);
  const savedPiece = { id: 'stairs', type, position: position.toArray(), quaternion: quaternion.toArray() };
  const created = [];
  const noop = () => {};
  t.mock.method(audioEngine, 'playBuildSnap', noop);
  const manager = {
    clear: noop,
    placePiece: (_type, pos) => (created.push(pos), savedPiece),
    setNextPieceId: noop,
    confirmAll: noop,
  };
  const legacy = parseBuildingSceneJson({ pieces: [savedPiece] });
  assert.ok(importBuildingScene(manager, legacy).success);
  const shifted = created[0];
  closeTo(shifted.x + flights[type].run / 2, position.x + 1.5);
  closeTo(shifted.y, position.y);
  closeTo(shifted.z, position.z);
  const current = parseBuildingSceneJson({ metadata: { stairLayoutVersion: 2 }, pieces: [{ ...savedPiece, position: shifted.toArray() }] });
  assert.ok(importBuildingScene(manager, current).success);
  closeTo(created[1].distanceTo(shifted), 0);
});

test('the player capsule climbs and descends each ramp through both landing seams', async () => {
  const dt = 1 / 60;
  for (const [type, { rise, run }] of Object.entries(flights)) {
    for (const direction of [1, -1]) {
      const physics = new PhysicsWorld();
      await physics.init();
      try {
        const manager = Object.assign(Object.create(BuildingManager.prototype), { physics });
        const place = (t, y, z) => {
          const body = physics.world.createRigidBody(physics.rapier.RigidBodyDesc.fixed().setTranslation(0, y, z));
          return manager.createColliderForPiece(t, body);
        };
        const low = 2;
        const high = low + rise;
        place(types.WOOD_FLOOR_2X2, low - floorThickness / 2, -run / 2 - 1);
        place(types.WOOD_FLOOR_2X2, high - floorThickness / 2, run / 2 + 1);
        place(type, low + rise / 2, 0);
        const startY = direction === 1 ? low : high;
        const endY = direction === 1 ? high : low;
        const capsuleHeight = characterConfig.CAPSULE_HALF_HEIGHT + characterConfig.CAPSULE_RADIUS;
        const player = new CharacterController(physics, new Scene(),
          new Vector3(direction === 1 ? 0 : -0.22, startY + capsuleHeight + 0.015, -direction * (run / 2 + 0.8)));
        const movement = new MovementAbility();
        const context = {
          body: player.body, ground: player.groundInfo, cameraForward: new Vector3(0, 0, direction), cameraRight: new Vector3(1, 0, 0),
          input: { forward: 1, right: direction === 1 ? 0 : 0.12 }, currentVelocity: new Vector3(), targetVelocity: new Vector3(), appliedImpulse: new Vector3(),
          walkSpeed: characterConfig.WALK_SPEED, groundSpeed: 1, airControl: 1,
        };
        let reached = false;
        for (let frame = 0; frame < 165; frame++) {
          player.updateGroundDetection();
          const { x, y, z } = player.body.linvel();
          context.currentVelocity.set(x, y, z);
          movement.update(dt, context);
          physics.world.step();
          const result = player.body.translation();
          if (direction * result.z > run / 2 + 0.5) {
            assert.ok(Math.abs(result.y - capsuleHeight - endY) < 0.25, `${type} ${direction} missed landing height`);
            reached = true;
            break;
          }
        }
        assert.ok(reached, `${type} stalled in direction ${direction} at z ${player.body.translation().z}`);
      } finally {
        physics.dispose();
      }
    }
  }
});

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, config, BuildingManager, PhysicsWorld, SnapSystem, serialization, audioEngine;

before(async () => {
  const noop = () => {};
  const context = new Proxy({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => target[key] ?? noop });
  globalThis.document = {
    createElement: () => ({ getContext: () => context, toDataURL: () => '' }),
    documentElement: {},
  };
  globalThis.Path2D = class {
    moveTo() {}
    quadraticCurveTo() {}
    closePath() {}
  };
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  ({ BuildingPieceType: types } = await server.ssrLoadModule('/src/building/types/BuildingTypes.ts'));
  config = await server.ssrLoadModule('/src/building/config/BuildingPiecesConfig.ts');
  ({ BuildingManager } = await server.ssrLoadModule('/src/building/BuildingManager.ts'));
  ({ PhysicsWorld } = await server.ssrLoadModule('/src/physics/PhysicsWorld.ts'));
  ({ SnapSystem } = await server.ssrLoadModule('/src/building/SnapSystem.ts'));
  serialization = await server.ssrLoadModule('/src/building/BuildingSerialization.ts');
  ({ audioEngine } = await server.ssrLoadModule('/src/audio/AudioEngine.ts'));
});

after(async () => {
  await server?.close();
  delete globalThis.document;
  delete globalThis.Path2D;
});

test('fireplace and chimney use cached, bounded meshes with a single material', () => {
  const { FURN_STONE_FIREPLACE: fireplace, ROOF_STONE_CHIMNEY: chimney } = types;
  for (const [type, triangleLimit] of [[fireplace, 200], [chimney, 4000]]) {
    const template = config.getPieceMeshTemplate(type);
    assert.equal(template, config.getPieceMeshTemplate(type));
    assert.equal(template.geometry.groups.length, 1);
    assert.equal(template.materials.length, 1);
    assert.ok(template.materials[0].map);
    const triangles = (template.geometry.index?.count ?? template.geometry.getAttribute('position').count) / 3;
    assert.ok(triangles < triangleLimit, `${type}: ${triangles} triangles`);
    const size = template.boundingBox.getSize(new Vector3());
    assert.ok(size.distanceTo(config.BUILDING_PIECES[type].dimensions) < 1e-5, `${type} bounds: ${size.toArray()}`);
  }
});

test('build previews place on the intended surfaces and chimney stays vertical on a gable', async ({ mock }) => {
  mock.method(audioEngine, 'playBuildDemolish', () => {});
  mock.method(audioEngine, 'playBuildSnap', () => {});
  const physics = new PhysicsWorld();
  await physics.init();
  const manager = new BuildingManager(physics, new Scene());
  const snap = new SnapSystem();
  const player = new Vector3(0, 3, 5);
  const down = new Vector3(0, -1, 0);
  const { FURN_STONE_FIREPLACE: fireplace, ROOF_STONE_CHIMNEY: chimney } = types;
  const aim = (type, x, y, z, yaw = 0, grid = true) => snap.evaluateSnap(
    new Vector3(x, y, z), down, type, yaw, grid, manager.getAllPieces(), physics, player, undefined,
    (point, radius) => manager.getPiecesTouchingRadius(point, radius),
  );
  const place = (type, position, quaternion = new Quaternion()) => {
    const piece = manager.placePiece(type, position, quaternion, undefined, true);
    assert.ok(piece);
    physics.world.step();
    return piece;
  };

  try {
    const floor = place(types.WOOD_FLOOR_2X2, new Vector3(0, 2, 0));
    manager.confirmFloors();
    assert.equal(aim(chimney, 0, 4, 0).validationReason, 'build.why.chimneyRoof');
    const fireplaceSnap = aim(fireplace, 0, 4, 0);
    assert.ok(fireplaceSnap.isValidPlacement, fireplaceSnap.validationReason);
    const fireplacePiece = place(fireplace, fireplaceSnap.snappedPosition, fireplaceSnap.snappedQuaternion);
    assert.ok(Math.abs(fireplacePiece.worldBoundingBox.min.y - floor.worldBoundingBox.max.y) < 1e-5);

    const roof = place(types.ROOF_GABLE_4X4, new Vector3(0, 5, 0));
    assert.equal(aim(fireplace, 0, 10, 0.75).validationReason, 'build.why.fireplaceFloor');
    assert.equal(aim(chimney, roof.worldBoundingBox.max.x - 0.1, 10, 0).validationReason, 'build.why.chimneyRoof');
    const roofSnap = aim(chimney, 0, 10, 0.85, Math.PI / 4, false);
    assert.ok(roofSnap.isValidPlacement, roofSnap.validationReason);
    assert.equal(roofSnap.targetPieceId, roof.id);
    assert.deepEqual(new Vector3(0, 1, 0).applyQuaternion(roofSnap.snappedQuaternion).toArray(), [0, 1, 0]);
    const chimneyPiece = place(chimney, roofSnap.snappedPosition, roofSnap.snappedQuaternion);
    assert.equal(manager.findPieceUnderRay(new Vector3(0, 10, 0.85), down)?.id, chimneyPiece.id);
    assert.equal(aim(chimney, 0, 10, 0.85).isValidPlacement, false);
    assert.equal(aim(chimney, 0, 4.6, 1.35).isValidPlacement, false);

    const saved = serialization.parseBuildingSceneJson(JSON.stringify(serialization.exportBuildingScene(manager)));
    assert.ok(serialization.importBuildingScene(manager, saved).success);
    for (const piece of [fireplacePiece, chimneyPiece]) {
      const restored = manager.getAllPieces().find((candidate) => candidate.id === piece.id);
      assert.equal(restored?.type, piece.type);
      assert.ok(restored.position.distanceTo(piece.position) < 0.002);
      assert.equal(restored.staticBody.numColliders(), 1);
    }
    const legacy = structuredClone(saved);
    delete legacy.metadata.fireplaceLayoutVersion;
    legacy.pieces.find((piece) => piece.id === fireplacePiece.id).position[1] += 0.14;
    assert.ok(serialization.importBuildingScene(manager, legacy).success);
    const restoredFireplace = manager.getAllPieces().find((piece) => piece.id === fireplacePiece.id);
    assert.ok(Math.abs(restoredFireplace.worldBoundingBox.min.y - floor.worldBoundingBox.max.y) < 0.001);
  } finally {
    manager.dispose();
    physics.dispose();
  }
});

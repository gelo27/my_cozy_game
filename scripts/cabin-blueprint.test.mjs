import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Quaternion, Scene, Vector3 } from 'three';
import { createServer } from 'vite';

test('cabin blueprints preview, place rotated copies, and roll back incomplete placement', async t => {
  const noop = () => {};
  const canvas = new Proxy({
    getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  }, { get: (target, key) => target[key] ?? noop });
  globalThis.document = {
    documentElement: {},
    createElement: () => ({ getContext: () => canvas, toDataURL: () => '' }),
    createElementNS: () => ({ addEventListener: noop, removeEventListener: noop }),
  };
  globalThis.Path2D = class {
    moveTo() {}
    lineTo() {}
    quadraticCurveTo() {}
    closePath() {}
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.Path2D;
  });
  const server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  t.after(() => server.close());
  const { BuildingManager } = await server.ssrLoadModule('/src/building/BuildingManager.ts');
  const { BlueprintPlacement } = await server.ssrLoadModule('/src/building/BlueprintPlacement.ts');
  const { BlueprintSelection } = await server.ssrLoadModule('/src/building/BlueprintSelection.ts');
  const { blueprintParts, loadBlueprints, saveBlueprint } = await server.ssrLoadModule('/src/building/BuildingBlueprint.ts');
  const { CABIN_BLUEPRINT } = await server.ssrLoadModule('/src/building/CabinBlueprint.ts');
  const { BuildingPieceType: pieces } = await server.ssrLoadModule('/src/building/types/BuildingTypes.ts');
  const { PhysicsWorld } = await server.ssrLoadModule('/src/physics/PhysicsWorld.ts');
  const physics = new PhysicsWorld();
  await physics.init();
  const scene = new Scene();
  const manager = new BuildingManager(physics, scene);
  let heightAt = () => 8;
  let field = false;
  const terrain = {
    getHeight: (x, z) => heightAt(x, z),
    isInside: () => true,
    raycast: (ray, _distance, hit) => hit.set(ray.origin.x, heightAt(ray.origin.x, ray.origin.z), ray.origin.z),
  };
  const preview = new BlueprintPlacement(scene, terrain, () => field);
  t.after(() => {
    preview.dispose();
    for (const piece of manager.getAllPieces()) manager.demolishPiece(piece.id, true);
    manager.dispose();
    physics.dispose();
  });

  const aim = (x, yaw = 0) => preview.update(new Vector3(x, 22, 0), new Vector3(0, -1, 0), yaw, physics, true);
  const pendingFloor = manager.placePiece(pieces.WOOD_FLOOR_2X2, new Vector3(20, 8.2, 0), new Quaternion(), undefined, true);

  heightAt = () => -100;
  aim(0);
  assert.equal(preview.reason, 'build.blueprint.water');

  heightAt = () => 0;
  aim(0);
  assert.equal(preview.reason, 'build.why.belowSurface');

  heightAt = x => 8 + x / 4;
  aim(0);
  assert.equal(preview.reason, 'build.blueprint.slope');

  heightAt = () => 8;
  field = true;
  aim(0);
  assert.equal(preview.reason, 'build.blueprint.field');

  field = false;
  aim(0);
  assert.equal(preview.reason, null);
  const ghost = scene.getObjectByName('BuildingBlueprintPreview');
  const geometry = ghost.geometry;
  const first = manager.placeBlueprint(CABIN_BLUEPRINT, preview.origin, preview.rotation);
  assert.equal(first.length, CABIN_BLUEPRINT.length);
  assert.equal(first.filter(piece => piece.type === pieces.STONE_FOUNDATION_2X2).length, 4);
  assert.equal(pendingFloor.isConfirmed, false);

  physics.world.step();
  aim(0);
  assert.equal(preview.reason, 'build.blueprint.obstacle');

  aim(10, Math.PI / 2);
  assert.equal(preview.reason, null);
  assert.equal(ghost.geometry, geometry);
  const second = manager.placeBlueprint(CABIN_BLUEPRINT, preview.origin, preview.rotation);
  assert.equal(second.length, first.length);
  assert.equal(new Set([...first, ...second].map(piece => piece.id)).size, first.length * 2);
  const door = second.find(piece => piece.type === pieces.WOOD_DOOR_DOUBLE);
  assert.ok(door.position.distanceTo(new Vector3(12, 9.14, -1)) < 1e-6);

  const count = manager.getPieceCount();
  const place = manager.placePiece.bind(manager);
  let attempts = 0;
  manager.placePiece = (...args) => ++attempts === 3 ? null : place(...args);
  const failed = manager.placeBlueprint(CABIN_BLUEPRINT, new Vector3(30, 8.14, 0), new Quaternion());
  assert.deepEqual(failed, []);
  assert.equal(manager.getPieceCount(), count);

  await t.test('a custom selection survives storage and restores roof and finishes on fresh IDs', () => {
    manager.placePiece = place;
    const wall = first.find(piece => piece.type === pieces.WOOD_WALL_1X2);
    const roof = first.find(piece => piece.type === pieces.ROOF_GABLE_4X4);
    const paint = manager.wallPaintingSystem;
    const wallpaperId = 'wainscot_white_wood';
    assert.ok(paint.applyFaceChanges([{ pieceId: wall.id, faceSide: 'left', wallpaperId }]));
    manager.updateRoofConfig(roof.id, { height: 1.7 });
    manager.setRoofStyle(roof.id, 'blue_slate');

    const selection = new BlueprintSelection(scene, terrain);
    try {
      selection.update(manager, pendingFloor);
      assert.equal(selection.canChooseWall, false);
      selection.update(manager, wall);
      assert.equal(selection.canChooseWall, true);
      assert.equal(selection.stage, 'wall');
      const contour = scene.getObjectByName('BlueprintGroundContour');
      assert.equal(contour.visible, true);
      assert.equal(contour.material.depthTest, false);
      assert.ok(Math.abs(contour.geometry.getAttribute('instanceStart').getY(0) - 8.08) < 1e-5);
      selection.capture(manager);
      assert.equal(selection.stage, 'name');
      assert.equal(selection.draft.pieces.length, first.length);
      assert.deepEqual(selection.draft.pieces.map(piece => piece.id).sort(), first.map(piece => piece.id).sort());

      const memory = new Map();
      const storage = {
        getItem: key => memory.get(key) ?? null,
        setItem: (key, value) => memory.set(key, value),
        key: index => [...memory.keys()][index] ?? null,
        get length() { return memory.size; },
      };
      const draft = selection.draft;
      saveBlueprint(storage, { ...draft, id: 'older-blueprint', name: 'Another house', savedAt: 1 });
      saveBlueprint(storage, { ...draft, id: 'test-blueprint', name: 'My house', savedAt: 2 });
      const [saved, older] = loadBlueprints(storage);
      assert.equal(saved.name, 'My house');
      assert.equal(older.name, 'Another house');
      const parts = blueprintParts(saved);
      const custom = new BlueprintPlacement(scene, terrain, () => false, parts, saved.footprint, 0);
      try {
        custom.update(new Vector3(40, 22, 0), new Vector3(0, -1, 0), Math.PI / 2, physics, true);
        assert.equal(custom.reason, null);
        const copy = manager.placeBlueprint(parts, custom.origin, custom.rotation, saved.wallPainting);
        assert.equal(copy.length, first.length);
        const copiedRoof = copy.find(piece => piece.type === pieces.ROOF_GABLE_4X4);
        const copiedWall = copy[saved.pieces.findIndex(piece => piece.id === wall.id)];
        assert.equal(copiedRoof.roofConfig.height, 1.7);
        assert.equal(copiedRoof.roofStyle, 'blue_slate');
        assert.notEqual(copiedWall.id, wall.id);
        assert.equal(paint.exportPaintedCells()[paint.getCellKey(copiedWall.id, 'left')], wallpaperId);
        assert.equal(paint.exportPaintedCells()[paint.getCellKey(wall.id, 'left')], wallpaperId);
        assert.equal(pendingFloor.isConfirmed, false);
      } finally {
        custom.dispose();
      }
    } finally {
      selection.dispose();
    }
  });

  await t.test('an exterior wall selects an L-shaped house without taking pieces in its notch', () => {
    const add = (type, x, y, z, yaw = 0) => manager.placePiece(type, new Vector3(60 + x, y, z),
      new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw), undefined, true);
    const wall = (x, z, turn = false) => add(pieces.WOOD_WALL_2X3, x, 9.5, z, turn ? Math.PI / 2 : 0);
    const firstWall = wall(1, 0);
    wall(3, 0);
    wall(4, 1, true);
    wall(3, 2);
    wall(2, 3, true);
    wall(1, 4);
    wall(0, 3, true);
    wall(0, 1, true);
    const insideWall = wall(2, 1, true);
    const lower = add(pieces.WOOD_FLOOR_2X2, 1, 8.14, 1);
    const upper = add(pieces.WOOD_FLOOR_2X2, 1, 11.14, 3);
    const notch = add(pieces.WOOD_FLOOR_2X2, 3, 8.14, 3);

    const selection = new BlueprintSelection(scene, terrain);
    try {
      selection.update(manager, insideWall);
      assert.equal(selection.reason, 'build.blueprint.outsideWall');
      selection.update(manager, firstWall);
      assert.equal(selection.reason, null);
      selection.capture(manager);
      const ids = new Set(selection.draft.pieces.map(piece => piece.id));
      assert.ok(ids.has(insideWall.id));
      assert.ok(ids.has(lower.id) && ids.has(upper.id));
      assert.equal(ids.has(notch.id), false);
    } finally {
      selection.dispose();
    }
  });

  await t.test('a phone tap uses its screen position and ignores camera drags and canceled touches', async () => {
    const { InputManager } = await server.ssrLoadModule('/src/input/InputManager.ts');
    const handlers = new Map();
    globalThis.window = { innerWidth: 800, addEventListener: noop, removeEventListener: noop };
    Object.assign(globalThis.document, { addEventListener: noop, removeEventListener: noop });
    const input = new InputManager({
      addEventListener: (name, handler) => handlers.set(name, handler),
      removeEventListener: noop,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }),
    });
    input.setBuildMode(true);
    const touch = (type, x, y, target = null) => {
      const changedTouches = [{ identifier: 1, clientX: x, clientY: y }];
      handlers.get(type)({ type, target, changedTouches, touches: type === 'touchstart' ? changedTouches : [] });
    };

    try {
      touch('touchstart', 200, 100);
      touch('touchend', 200, 100);
      input.update();
      assert.deepEqual(input.movement.buildCanvasTap.toArray(), [-0.5, 0.5]);
      assert.equal(input.movement.buildPlaceJustPressed, false);
      input.update();
      assert.equal(input.movement.buildCanvasTap, undefined);

      touch('touchstart', 600, 100);
      touch('touchmove', 640, 100);
      touch('touchend', 600, 100);
      input.update();
      assert.equal(input.movement.buildCanvasTap, undefined);

      touch('touchstart', 600, 100);
      touch('touchcancel', 600, 100);
      input.update();
      assert.equal(input.movement.buildCanvasTap, undefined);

      touch('touchstart', 600, 100, { closest: () => ({}) });
      touch('touchend', 600, 100);
      input.update();
      assert.equal(input.movement.buildCanvasTap, undefined);
    } finally {
      input.dispose();
      delete globalThis.window;
    }
  });
});

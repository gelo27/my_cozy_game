import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color, DataUtils, Quaternion, Scene, ShaderLib, Vector3 } from 'three';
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

  await t.test('window coverings share static batches, animate, and survive scene and blueprint imports', async t => {
    const type = pieces.WOOD_WALL_WINDOW_1X2;
    const firstWindow = manager.placePiece(type, new Vector3(81, 10, 0), new Quaternion(), undefined, true);
    const secondWindow = manager.placePiece(type, new Vector3(83, 10, 0), new Quaternion(), undefined, true);
    const wall = manager.placePiece(pieces.WOOD_WALL_2X3, new Vector3(81, 9.5, 0), new Quaternion(), undefined, true);
    manager.placePiece(pieces.WOOD_FLOOR_2X2, new Vector3(81, 7.94, 1), new Quaternion(), undefined, true);
    manager.flushPendingRegeneration();
    const before = manager.staticBatch.stats.meshes;
    const savedEdits = [];
    manager.onCurtainsChanged = () => savedEdits.push(firstWindow.curtain);
    t.after(() => { manager.onCurtainsChanged = null; });
    assert.equal(manager.setWindowCurtain(wall.id, { style: 'blinds', open: false }), false);
    assert.equal(savedEdits.length, 0);
    assert.equal(manager.setWindowCurtain(firstWindow.id, { style: 'straight', open: false }), true);
    assert.equal(manager.setWindowCurtain(firstWindow.id, { style: 'straight', open: false }), false);
    assert.deepEqual(savedEdits, [{ style: 'straight', open: false }]);
    assert.equal(manager.setWindowCurtain(secondWindow.id, { style: 'straight', open: false }), true);
    manager.flushPendingRegeneration();
    const firstRoot = firstWindow.meshGroup.getObjectByName('WindowCurtain');
    const secondRoot = secondWindow.meshGroup.getObjectByName('WindowCurtain');
    assert.ok(firstRoot && secondRoot);
    assert.equal(firstRoot.rotation.y, Math.PI);
    assert.equal(firstRoot.children[0].geometry, secondRoot.children[0].geometry);
    assert.equal(manager.staticBatch.stats.meshes, before + 2);
    const windowDirections = new Map();
    scene.traverse(object => {
      const normal = object.geometry?.getAttribute('windowLightNormal');
      if (!normal || object === firstRoot.children[0] || object === secondRoot.children[0]) return;
      const position = object.geometry.getAttribute('position');
      for (let i = 0; i < normal.count; i++) {
        const center = Math.round(position.getX(i));
        if (center === 81 || center === 83) windowDirections.set(center, Math.round(normal.getZ(i)));
      }
    });
    assert.equal(windowDirections.get(81), -1);
    assert.equal(windowDirections.get(83), 1);
    assert.equal(manager.getNearbyCurtain(new Vector3(81, 9.5, 1), new Vector3(0, 0, -1)), firstWindow);
    assert.equal(manager.getNearbyCurtain(new Vector3(81, 9.5, -1), new Vector3(0, 0, 1)), null);

    const closed = firstRoot.children[0].geometry;
    const closedMask = closed.getAttribute('windowLightMask');
    assert.equal(closedMask.getX(0), 0);
    assert.ok(closedMask.getX(4 * 25 + 20) > 0.8);
    const { CURTAIN_PLANE_Z } = await server.ssrLoadModule('/src/building/CurtainCloth.ts');
    const gameFrame = player => manager.flushPendingRegeneration(player, 1 / 60);
    gameFrame(new Vector3(81.24, 9.7, -0.36));
    assert.equal(firstRoot.children[0].geometry, closed);
    for (let i = 0; i < 12; i++) gameFrame(new Vector3(81.24, 9.7, 0.36));
    const displaced = firstRoot.children[0].geometry.getAttribute('position');
    const rest = closed.getAttribute('position');
    assert.notDeepEqual(displaced.array, rest.array);
    assert.equal(displaced.getZ(0), rest.getZ(0));
    let nearestPlane = -Infinity;
    for (let i = 0; i < displaced.count; i++) nearestPlane = Math.max(nearestPlane, displaced.getZ(i));
    assert.ok(nearestPlane <= CURTAIN_PLANE_Z + 1e-6);
    assert.ok(nearestPlane > CURTAIN_PLANE_Z - 0.003);
    for (let i = 0; i < 100; i++) gameFrame();
    assert.equal(firstRoot.children[0].geometry, closed);
    assert.equal(manager.staticBatch.stats.meshes, before + 2);

    assert.equal(manager.toggleWindowCurtain(firstWindow.id), true);
    assert.deepEqual(savedEdits.at(-1), { style: 'straight', open: true });
    assert.notEqual(firstRoot.children[0].geometry, closed);
    manager.flushPendingRegeneration();
    assert.equal(firstWindow.meshGroup.visible, true);
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => setTimeout(resolve, 160));
      manager.flushPendingRegeneration();
    }
    const opened = firstRoot.children[0].geometry;
    assert.notDeepEqual(opened.getAttribute('position').array, closed.getAttribute('position').array);
    const openedMask = opened.getAttribute('windowLightMask');
    for (let i = 0; i < openedMask.count; i++) assert.ok(openedMask.getX(i) < 0.1);
    assert.equal(firstWindow.meshGroup.visible, false);
    assert.equal(manager.staticBatch.stats.meshes, before + 2);
    assert.ok(firstWindow.curtainTransmission > 0.8);
    manager.setWindowCurtain(secondWindow.id, { style: 'italian', open: false });
    const italian = secondWindow.meshGroup.getObjectByName('WindowCurtain').children[0].geometry;
    assert.ok(italian.getAttribute('position').count > closed.getAttribute('position').count);
    manager.setWindowCurtain(secondWindow.id, { style: 'blinds', open: true });
    const blinds = secondWindow.meshGroup.getObjectByName('WindowCurtain').children[0].geometry;
    assert.ok(blinds.index.count / 3 < 250);

    const { exportBuildingScene, parseBuildingSceneJson } = await server.ssrLoadModule('/src/building/BuildingSerialization.ts');
    const { audioEngine } = await server.ssrLoadModule('/src/audio/AudioEngine.ts');
    t.mock.method(audioEngine, 'playBuildSnap', noop);
    const exported = parseBuildingSceneJson(JSON.stringify(exportBuildingScene(manager, [firstWindow, secondWindow])));
    assert.deepEqual(exported.pieces.map(piece => piece.curtain), [
      { style: 'straight', open: true }, { style: 'blinds', open: true },
    ]);
    const restored = new BuildingManager(physics, new Scene());
    try {
      assert.equal(restored.importScene(exported).success, true);
      assert.deepEqual(restored.getPiece(secondWindow.id).curtain, { style: 'blinds', open: true });
      const copy = restored.placeBlueprint(blueprintParts(exported), new Vector3(10, 0, 0), new Quaternion());
      assert.deepEqual(copy.map(piece => piece.curtain), exported.pieces.map(piece => piece.curtain));
      assert.equal(restored.setWindowCurtain(firstWindow.id), true);
      assert.equal(restored.getPiece(firstWindow.id).meshGroup.getObjectByName('WindowCurtain'), undefined);
    } finally {
      for (const piece of restored.getAllPieces()) restored.demolishPiece(piece.id, true);
      restored.dispose();
    }
  });

  await t.test('moving curtains updates the baked daylight and lamp spill through the cabin window', async () => {
    const { InteriorLighting, interiorUniforms } = await server.ssrLoadModule('/src/world/InteriorLighting.ts');
    const { WindowGlow } = await server.ssrLoadModule('/src/building/WindowGlow.ts');
    const origin = new Vector3(110, 8, 0);
    const house = manager.placeBlueprint(CABIN_BLUEPRINT, origin, new Quaternion());
    const cabinWindow = house.find(piece => piece.type === pieces.WOOD_WALL_WINDOW_2X2);
    manager.placePiece(pieces.FURN_CHANDELIER, new Vector3(109, 9.6, 1), new Quaternion(), undefined, true);
    manager.setWindowCurtain(cabinWindow.id, { style: 'straight', open: true });
    manager.flushPendingRegeneration();
    const lighting = new InteriorLighting(physics, manager);
    const glow = new WindowGlow(manager);
    const focus = new Vector3(109, 9, 1);
    try {
      for (let frame = 0; frame < 100; frame++) {
        lighting.update(1 / 60, focus);
        if (!lighting.stats.queued) break;
      }
      assert.ok(lighting.stats.interiorCells > 0);
      const roomDarkness = () => {
        const { data, width, height, depth } = lighting.texture.image;
        const scale = interiorUniforms.uIntA.value.x * width;
        const wrap = (coordinate, size) => ((Math.floor(coordinate * scale) % size) + size) % size;
        const cell = wrap(focus.z, height) * width + wrap(focus.x, width);
        for (let layer = depth - 1; layer >= 0; layer--) {
          const i = (layer * width * height + cell) * 4;
          const half = component => DataUtils.fromHalfFloat(data[i + component]);
          if (half(2) > 0.5 && focus.y >= half(3) && focus.y < half(1)) return half(0);
        }
        throw new Error('Interior light probe must be inside the cabin');
      };
      const spill = () => glow.spills.find(source => Math.abs(source.x - cabinWindow.position.x) < 0.1)?.r ?? 0;
      glow.update(0.25);
      const openDarkness = roomDarkness();
      const openSpill = spill();
      assert.ok(openSpill > 0);
      assert.ok(manager.toggleWindowCurtain(cabinWindow.id));
      manager.flushPendingRegeneration(undefined, 0.2);
      lighting.update(0.2, focus);
      const midwayDarkness = roomDarkness();
      assert.ok(midwayDarkness > openDarkness);
      for (let frame = 0; frame < 2; frame++) manager.flushPendingRegeneration(undefined, 0.2);
      lighting.update(0.2, focus);
      glow.update(0.25);
      assert.ok(roomDarkness() > midwayDarkness);
      assert.ok(spill() < openSpill * 0.3);
      assert.equal(lighting.stats.queued, 0);
    } finally {
      lighting.texture.dispose();
    }
  });

  await t.test('the cloth backlight fades before the sun gives way to the moon', async () => {
    const { makeCurtainMaterial, setCurtainDaylight } = await server.ssrLoadModule('/src/building/CurtainLighting.ts');
    const material = makeCurtainMaterial();
    const shader = { ...ShaderLib.lambert, uniforms: {} };
    try {
      material.onBeforeCompile(shader);
      const direction = elevation => new Vector3(Math.sqrt(1 - elevation ** 2), elevation, 0);
      const white = new Color(0xffffff);
      const tint = shader.uniforms.uCurtainSunTint.value;
      const sky = shader.uniforms.uCurtainSky;
      setCurtainDaylight(direction(0.8), white, 1, 1);
      assert.equal(tint.r, 1);
      assert.equal(sky.value, 1);
      setCurtainDaylight(direction(0.04), white, 1, 1);
      assert.ok(tint.r < 0.1);
      assert.ok(sky.value < 0.4);
      setCurtainDaylight(direction(-0.22), white, 1, 1);
      assert.equal(tint.r, 0);
      assert.equal(sky.value, 0);
    } finally {
      material.dispose();
    }
  });

  await t.test('only curtain shaders transmit street lamps through the window aperture', async () => {
    const { makeCurtainMaterial } = await server.ssrLoadModule('/src/building/CurtainLighting.ts');
    const { injectNightLights } = await server.ssrLoadModule('/src/world/NightLighting.ts');
    const material = makeCurtainMaterial();
    try {
      const curtainShader = { ...ShaderLib.lambert, uniforms: {} };
      material.onBeforeCompile(curtainShader);
      assert.match(curtainShader.vertexShader, /#define FAKE_LIGHT_WINDOW\b/);
      assert.match(curtainShader.vertexShader, /fakeNightLight\([^;]+windowLightMask\.x, vec4\(normalize\(normalMatrix \* windowLightNormal\), windowLightMask\.y\)\)/);
      const regularShader = { ...ShaderLib.lambert, uniforms: {} };
      injectNightLights(regularShader, { perVertex: true });
      assert.doesNotMatch(regularShader.vertexShader, /#define FAKE_LIGHT_WINDOW\b/);
    } finally {
      material.dispose();
    }
  });

  await t.test('the curtain backlight follows the glazing and feathers beyond its edges', async () => {
    const { makeCurtainAperture } = await server.ssrLoadModule('/src/building/CurtainLighting.ts');
    const rectangle = makeCurtainAperture(pieces.WOOD_WALL_WINDOW_SINGLE_HUNG, 1, 2);
    const arch = makeCurtainAperture(pieces.WOOD_WALL_WINDOW_ARCH, 1, 2);
    const round = makeCurtainAperture(pieces.WOOD_WALL_WINDOW_ROUND, 1, 1);
    const depth = -0.23;
    assert.ok(arch(0, 0.24, depth) > 0.9);
    assert.ok(rectangle(0.37, 0.435, depth) > 0.4);
    assert.equal(arch(0.37, 0.435, depth), 0);
    assert.ok(round(0.30, 0.30, depth) > 0 && round(0.30, 0.30, depth) < 0.3);
    assert.equal(round(0.37, 0.37, depth), 0);
    assert.ok(round(0, 0, -0.5) < round(0, 0, depth));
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

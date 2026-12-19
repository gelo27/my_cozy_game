import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Box3, Group, Mesh, Quaternion, Vector3 } from 'three';
import { createServer } from 'vite';

let server, types, config, BuildingManager, railingMeshes;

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
  config = await server.ssrLoadModule('/src/building/config/BuildingPiecesConfig.ts');
  railingMeshes = await server.ssrLoadModule('/src/building/config/meshes/RailingGeometry.ts');
  ({ BuildingManager } = await server.ssrLoadModule('/src/building/BuildingManager.ts'));
});

after(async () => {
  await server?.close();
  delete globalThis.document;
});

const up = new Vector3(0, 1, 0);
const yaw = (radians) => new Quaternion().setFromAxisAngle(up, radians);

/** Just enough of the manager to run its shared-post bookkeeping. */
function railingYard() {
  const marked = [];
  const manager = Object.assign(Object.create(BuildingManager.prototype), {
    pieces: new Map(), staticBatch: { markPiece: (piece) => marked.push(piece.id) },
  });
  const add = (id, type, position, quaternion) => {
    const meshGroup = new Group();
    meshGroup.add(new Mesh(config.getPieceMeshTemplate(type).geometry));
    const piece = { id, type, position, quaternion, meshGroup };
    manager.pieces.set(id, piece);
    manager.refreshRailingPosts(manager.railingEnds(piece));
    return piece;
  };
  const remove = (piece) => {
    manager.pieces.delete(piece.id);
    manager.refreshRailingPosts(manager.railingEnds(piece));
  };
  const geometryOf = (piece) => piece.meshGroup.children[0].geometry;
  return { add, remove, geometryOf, marked };
}

/** World boxes of the cream parts (posts, balusters) and of the oak handrail of a placed railing. */
function partBoxes(piece, geometry) {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  return geometry.groups.map(({ start, count }) => {
    const box = new Box3();
    const v = new Vector3();
    for (let i = start; i < start + count; i++) {
      v.fromBufferAttribute(position, index ? index.getX(i) : i).applyQuaternion(piece.quaternion).add(piece.position);
      box.expandByPoint(v);
    }
    return box;
  });
}

test('railings meeting end to end or at a corner draw exactly one shared post', () => {
  const yard = railingYard();
  const y = 0.475;
  const north = yard.add('a', types.WOOD_RAILING_2M, new Vector3(0, y, 1), yaw(0));
  const east = yard.add('b', types.WOOD_RAILING_2M, new Vector3(1, y, 0), yaw(Math.PI / 2));
  const onward = yard.add('c', types.WOOD_RAILING_1M, new Vector3(1.5, y, 1), yaw(0));

  const full = (type) => config.getPieceMeshTemplate(type).geometry;
  // 'a' owns both of its joints; 'b' and 'c' leave the shared ends to it.
  assert.equal(yard.geometryOf(north), full(types.WOOD_RAILING_2M));
  assert.notEqual(yard.geometryOf(east), full(types.WOOD_RAILING_2M));
  assert.equal(yard.geometryOf(onward), config.getRailingVariantTemplate(types.WOOD_RAILING_1M, false, true).geometry);

  // The corner post belongs to one piece; the other railing's handrail stops at its face.
  const corner = new Vector3(1, y, 1);
  const eastEnd = new Vector3(1, 0, 0).applyQuaternion(east.quaternion).multiplyScalar(-1).add(east.position);
  const eastOwnsCorner = eastEnd.distanceTo(corner) < 1e-6
    ? config.getRailingVariantTemplate(types.WOOD_RAILING_2M, false, true)
    : config.getRailingVariantTemplate(types.WOOD_RAILING_2M, true, false);
  assert.equal(yard.geometryOf(east), eastOwnsCorner.geometry);
  const [northRail] = partBoxes(north, yard.geometryOf(north));
  const [eastRail] = partBoxes(east, yard.geometryOf(east));
  const overlap = northRail.clone().intersect(eastRail);
  assert.ok(overlap.isEmpty(), 'corner handrails do not overlap');

  // Without the owner, the next railing at the joint takes the post over.
  yard.remove(north);
  assert.equal(yard.geometryOf(east), full(types.WOOD_RAILING_2M));
  assert.equal(yard.geometryOf(onward), config.getRailingVariantTemplate(types.WOOD_RAILING_1M, false, true).geometry);
  yard.remove(east);
  assert.equal(yard.geometryOf(onward), full(types.WOOD_RAILING_1M));
});

test('straight railings use the stair-railing finishes and keep posts centred on their ends', () => {
  for (const type of [types.WOOD_RAILING_2M, types.WOOD_RAILING_1M]) {
    const template = config.getPieceMeshTemplate(type);
    assert.deepEqual(template.materials, [config.BUILDING_MATERIALS.stairOak, config.BUILDING_MATERIALS.woodCream]);
    const half = config.BUILDING_PIECES[type].dimensions.x / 2;
    const [rail] = partBoxes({ position: new Vector3(), quaternion: new Quaternion() }, template.geometry);
    assert.ok(Math.abs(rail.max.x - (half - railingMeshes.RAILING_POST_WIDTH / 2)) < 1e-6, 'handrail stops at the post face');
    assert.ok(template.boundingBox.max.x > half, 'the end post is centred on the joint');
  }
});

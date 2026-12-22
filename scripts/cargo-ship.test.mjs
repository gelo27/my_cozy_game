import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Scene, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createServer } from 'vite';

let server, harborModule, settings, islandHeight;
const far = new Vector3(0, 0, 0);
const frame = { night: 0, player: far, boat: far, camera: far };

before(async () => {
  await RAPIER.init();
  server = await createServer({
    configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, watch: null, ws: false },
  });
  harborModule = await server.ssrLoadModule('/src/vehicle/CargoHarbor.ts');
  ({ worldSettings: settings } = await server.ssrLoadModule('/src/world/WorldSettings.ts'));
  ({ islandHeight } = await server.ssrLoadModule('/src/world/IslandGenerator.ts'));
});
after(() => server?.close());

async function createHarbor(getHeight = islandHeight) {
  const bytes = await readFile(new URL('../src/vehicle/assets/cargo_ship.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const asset = Object.fromEntries(['hull', 'boom', 'propeller', 'searchlight'].map((n) => [n, scene.getObjectByName(`CargoShip_${n}`)]));
  const list = new Map();
  const bridges = { revision: 0, get: (id) => list.get(id), serialize: () => [...list.values()], set(id, def) { def ? list.set(id, def) : list.delete(id); this.revision++; } };
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const physics = { rapier: RAPIER, world, packCollisionGroups: (a, b) => (a << 16) | b };
  const terrain = { revision: 0, getHeight, isInside: (x, z) => Math.abs(x) <= 256 && Math.abs(z) <= 256 };
  const harbor = new harborModule.CargoHarbor(new Scene(), physics, terrain, bridges, asset);
  const events = [];
  let coins = 0;
  harbor.onNotify = (key, n) => events.push([key, n]);
  harbor.pay = (n) => { coins += n; return n; };
  return { harbor, bridges, events, asset, coins: () => coins, run(seconds, f = frame) { for (let i = 0; i < seconds * 10; i++) harbor.update(0.1, f); } };
}

test('the ship model stays within its budget and has only vertex colours', async () => {
  const { asset } = await createHarbor();
  let triangles = 0;
  for (const mesh of Object.values(asset)) {
    triangles += mesh.geometry.index.count / 3;
    assert.ok(mesh.geometry.getAttribute('color'));
    assert.equal(mesh.material.map, null);
  }
  assert.ok(triangles <= 5000, `${triangles}`);
});

test('an old world gets the pier once, a deleted pier stays deleted', async () => {
  const { harbor, bridges } = await createHarbor();
  assert.equal(harbor.moored, false);
  harbor.deserialize(undefined);
  assert.ok(bridges.get('bridge_harbor'));
  assert.equal(harbor.moored, true);
  const save = harbor.serialize();
  assert.ok(harborModule.isHarborSave(save));
  bridges.set('bridge_harbor');
  harbor.deserialize(save);
  assert.equal(bridges.get('bridge_harbor'), undefined);
  assert.equal(harbor.visible, false);
});

test('a reshaped shore gets no pier', async () => {
  const { harbor, bridges } = await createHarbor(() => 3);
  harbor.deserialize(undefined);
  assert.equal(bridges.get('bridge_harbor'), undefined);
});

test('a voyage takes the cargo, clears pier and shore, and pays once on return', async () => {
  const { harbor, bridges, events, coins } = await createHarbor();
  harbor.deserialize(undefined);
  assert.equal(harbor.load('crate_corn', 500), harborModule.SHIP_CAPACITY);
  assert.equal(harbor.load('apple', 1), 0);
  assert.equal(harbor.unload('crate_corn', 20), 20);
  const berth = harbor.getPosition();
  assert.equal(harbor.depart(777, new Vector3(berth.x, berth.y + 1.5, berth.z)), false);
  assert.deepEqual(events.pop(), ['aboard', 0]);
  assert.equal(harbor.depart(777, far), true);
  assert.equal(harbor.depart(777, far), false);
  assert.equal(harbor.load('apple', 1), 0);

  const { b, platform, width } = bridges.get('bridge_harbor');
  const edge = b.x + platform.depth, side = width / 2 + platform.overhang;
  const phases = new Set();
  let previous = harbor.getPosition(), heading = null;
  const promised = harbor.secondsToReturn;
  let seconds = 0;
  while (harbor.phase !== 'moored' && seconds < 600) {
    harbor.update(0.1, frame);
    seconds += 0.1;
    phases.add(harbor.phase);
    if (!harbor.visible) { heading = null; previous = null; continue; }
    const p = harbor.getPosition(), yaw = harbor.model.group.rotation.y;
    if (previous && p.distanceTo(previous) > 0.02) {
      const course = Math.atan2(p.x - previous.x, p.z - previous.z);
      assert.ok(Math.cos(course - yaw) > 0.99, `sails bow first (${harbor.phase})`);
    }
    if (heading !== null) assert.ok(Math.cos(heading - yaw) > 0.999, 'no sudden turns');
    heading = yaw;
    previous = p;
    // Every corner of the hull stays off the pier and in deep water
    for (const lx of [-2.4, 2.4]) for (const lz of [-6.2, -3, 0, 3, 5.5]) {
      const x = p.x + Math.cos(yaw) * lx + Math.sin(yaw) * lz, z = p.z - Math.sin(yaw) * lx + Math.cos(yaw) * lz;
      assert.ok(!(x < edge && Math.abs(z - b.z) < side), `hull in the pier at ${x},${z}`);
      if (Math.abs(x) < 256 && Math.abs(z) < 256) assert.ok(islandHeight(x, z) < settings.waterLevel - 1.2, `aground at ${x},${z}`);
    }
  }
  assert.deepEqual([...phases].sort(), ['arriving', 'away', 'leaving', 'moored']);
  assert.ok(Math.abs(seconds - promised) < 40, `${seconds} vs ${promised}`);
  assert.equal(coins(), 777);
  assert.equal(harbor.loaded, 0);
  assert.deepEqual(events, [['arrived', 777]]);
  assert.ok(harbor.getPosition().distanceTo(berth) < 1e-3);
});

test('a save at sea resumes the voyage and sleeping finishes it', async () => {
  const first = await createHarbor();
  first.harbor.deserialize(undefined);
  first.harbor.load('wood', 30);
  first.harbor.depart(100, far);
  first.run(20);
  const save = JSON.parse(JSON.stringify(first.harbor.serialize()));
  const second = await createHarbor();
  second.bridges.set('bridge_harbor', first.bridges.get('bridge_harbor'));
  second.harbor.deserialize(save);
  assert.equal(second.harbor.phase, 'leaving');
  assert.ok(second.harbor.getPosition().distanceTo(first.harbor.getPosition()) < 0.1);
  second.harbor.fastForward(480);
  assert.equal(second.harbor.phase, 'moored');
  assert.equal(second.harbor.loaded, 0);
  assert.equal(second.coins(), 100);
});

test('the ship waits for a boat in its way', async () => {
  const { harbor, events, run } = await createHarbor();
  harbor.deserialize(undefined);
  harbor.load('wood', 30);
  harbor.depart(10, far);
  const yaw = harbor.model.group.rotation.y;
  const ahead = harbor.getPosition().add(new Vector3(Math.sin(yaw) * 12, 0, Math.cos(yaw) * 12));
  run(60, { ...frame, boat: ahead });
  assert.ok(harbor.getPosition().distanceTo(ahead) > 9);
  assert.equal(events.filter(([k]) => k === 'blocked').length, 1);
  run(30);
  assert.ok(harbor.getPosition().distanceTo(ahead) > 20);
});

test('broken harbour saves are rejected', () => {
  const ok = { phase: 'away', distance: 1, timer: 2, cargo: { wood: 3 }, earnings: 4 };
  assert.equal(harborModule.isHarborSave(ok), true);
  for (const bad of [null, { ...ok, phase: 'x' }, { ...ok, timer: -1 }, { ...ok, cargo: [] }, { ...ok, cargo: { a: 'b' } }]) assert.equal(harborModule.isHarborSave(bad), false);
});

test('the searchlight shines ahead onto the water at night only', async () => {
  const { harbor, run } = await createHarbor();
  harbor.deserialize(undefined);
  run(1, { ...frame, night: 1 });
  assert.equal(harbor.updateSearchlight(0), null);
  const { origin, direction, strength } = harbor.updateSearchlight(1);
  assert.equal(strength, 1);
  assert.ok(Math.abs(direction.length() - 1) < 1e-6);
  const berth = harbor.getPosition();
  assert.ok(origin.y > berth.y + 3 && origin.distanceTo(berth) < 7, 'starts at the lamp on the roof');
  const hit = origin.clone().addScaledVector(direction, (berth.y - origin.y) / direction.y);
  const ahead = hit.z - berth.z;
  assert.ok(ahead > 8 && ahead < 25, `meets the water ${ahead} m ahead`);
  // Nothing shines while the ship is away
  harbor.load('apple', 1);
  assert.equal(harbor.depart(1, far), true);
  for (let i = 0; i < 3000 && harbor.phase !== 'away'; i++) harbor.update(0.1, frame);
  assert.equal(harbor.phase, 'away');
  assert.equal(harbor.updateSearchlight(1), null);
});

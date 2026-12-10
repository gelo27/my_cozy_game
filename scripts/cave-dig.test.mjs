import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createServer } from 'vite';

let server, dirtyCaveKeys, meshCaveChunks, planCaveDig;
before(async () => {
  server = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true, watch: null, ws: false } });
  ({ dirtyCaveKeys, meshCaveChunks, planCaveDig } = await server.ssrLoadModule('/src/explore/cave/CaveGen.ts'));
});
after(async () => server?.close());

function brute(boxes) {
  const keys = [];
  for (let z = 0; z < 39; z++) for (let y = 0; y < 9; y++) for (let x = 0; x < 39; x++) {
    const minX = -244 + (16*x-2)*0.8-3, maxX = -244 + (16*x+17)*0.8+3;
    const minY = -72 + (16*y-2)*0.8-3, maxY = -72 + (16*y+17)*0.8+3;
    const minZ = -244 + (16*z-2)*0.8-3, maxZ = -244 + (16*z+17)*0.8+3;
    if (boxes.some(b => minX <= b.maxX && maxX >= b.minX && minY <= b.maxY && maxY >= b.minY && minZ <= b.maxZ && maxZ >= b.minZ)) keys.push((z*64+y)*64+x);
  }
  return keys;
}
const dirty = (x,y,z,r=3.35) => ({ minX:x-r,maxX:x+r,minY:y-r,maxY:y+r,minZ:z-r,maxZ:z+r });
const sorted = a => [...a].sort((a,b)=>a-b);
test('direct dirty chunks agree with exhaustive scan, including boundary and overlapping edits', () => {
  const cases = [[dirty(0,-30,0)], [dirty(-244,-72,-244),dirty(-239,-65,-239)], [dirty(244,35,244)], [dirty(400,0,400)], [dirty(-14.4,-20.8,-14.4),dirty(-12,-19,-10)]];
  for (let i=0;i<30;i++) cases.push([dirty(Math.sin(i*123)*245,-35+Math.sin(i*33)*35,Math.cos(i*55)*245)]);
  for (const boxes of cases) assert.deepEqual(sorted(dirtyCaveKeys(boxes)), brute(boxes));
});
test('append-only cuts preserve exact surface geometry and attributes versus a cold full rebuild', () => {
  const layout = { version:1,seed:7,biomes:[{x:0,z:0},{x:120,z:50},{x:-100,z:20}],hubs:[{id:'h',x:0,z:0,floor:-28,rx:8,ry:5,rz:8,rot:0,kind:'chamber'}],tunnels:[],items:[],nextItem:1 };
  const cuts = [{x:7.4,y:-25.6,z:0,r:1.35},{x:8.5,y:-25.6,z:0.6,r:1.35}];
  const final = {...layout,items:cuts.map((c,i)=>({...c,id:i+1,t:'dig'})),nextItem:3};
  const req = {seed:7,entrances:[],coast:new Float32Array(0),layout:final,dirty:cuts.map(c=>dirty(c.x,c.y,c.z)),digOnly:true,preserveContents:true};
  const plan = planCaveDig(req);
  assert.strictEqual(plan.layout,final);
  assert.deepEqual(plan.clearKeys,[]);
  const keys=plan.meshKeys;
  const base = {entrances:[],wetPools:[],keys};
  const warm=meshCaveChunks({...base,layout,rev:100,epoch:1});
  assert.ok(warm.chunks.length>0);
  const incremental=meshCaveChunks({...base,layout:null,rev:101,epoch:1,cuts});
  const cold=meshCaveChunks({...base,layout:final,rev:102,epoch:2});
  assert.ok(cold.chunks.length>0);
  assert.deepEqual(incremental.chunks,cold.chunks);
});

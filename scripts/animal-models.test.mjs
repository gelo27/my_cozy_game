import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { createServer } from 'vite';

test('modelled animals: triangle budgets, landing height, poses and distant meshes', async () => {
  const server = await createServer({configFile:false, appType:'custom', server:{ middlewareMode:true, watch:null, ws:false }, optimizeDeps:{noDiscovery:true,include:[]}});
  try {
    const { animalModel } = await server.ssrLoadModule('/src/wildlife/AnimalModels.ts');
    const { Gulls, Hares } = await server.ssrLoadModule('/src/wildlife/Animals.ts');
    const { animalTime } = await server.ssrLoadModule('/src/wildlife/AnimalMaterial.ts');
    for (const name of ['gull','mallard','hare']) for (const lod of [0,1]) {
      const g = animalModel(name,lod);
      const verts = g.attributes.position.count;
      assert.ok(g.index.count/3 <= (lod ? 80 : 250), name);
      assert.ok(Math.max(...g.index.array) === verts-1);
      for (const a of Object.values(g.attributes)) assert.ok(a.count === verts && a.array.every(Number.isFinite));
    }
    const lowest = (name,pose) => { const a = animalModel(name,0).attributes[pose].array; let y = 9; for (let i=1;i<a.length;i+=3) y = Math.min(y,a[i]); return y; };

    // A flat beach at 1 m with the open sea far out
    const terrain = {revision:0, getHeight:(x,z)=>Math.hypot(x,z)<120 ? 1 : -5, getTile:()=>0};
    const ctx = {player:new Vector3(100,1,0), terrain, sea:0, time:0, night:0, rain:0, snow:0, trees:()=>9, isSnow:()=>false, water:()=>0, river:()=>NaN};
    const run = (species, seconds, each) => {
      for (let f=0; f<seconds*60; f++) {
        ctx.time += 1/60; animalTime.value = ctx.time;
        species.update(1/60,ctx,null,f,4,true);
        each();
      }
    };
    const tune = {perAgent:1,triesPerFrame:3,radius:1};

    const gulls = new Gulls(new Group(),{...tune,capacity:14,spawnMin:12,spawnMax:60,despawn:150,viewDist:140,nearDist:70,lodDist:28});
    const feet = lowest('gull','aPose1');
    let landed = 0, near = 0, far = 0;
    run(gulls,240,()=>{
      for (const a of gulls.agents) {
        assert.ok(a.gait >= 0 && a.gait <= 1);
        if (a.active && a.state === 2 && a.gait === 1) {
          landed++;
          assert.ok(Math.abs(a.y + feet*a.scale - 1) < .01, 'soles on the sand');
        }
      }
      near += gulls.near.count; far += gulls.far.count;
      assert.equal(gulls.visibleCount, gulls.near.count + gulls.far.count);
    });
    assert.ok(landed > 0 && near > 0 && far > 0, `${landed} ${near} ${far}`);

    const hares = new Hares(new Group(),{...tune,capacity:6,spawnMin:9,spawnMax:20,despawn:60,viewDist:60,nearDist:35,lodDist:18});
    const seen = {sit:0,graze:0,flee:0};
    const last = new Map();
    run(hares,60,()=>{
      for (const a of hares.agents) if (a.active) {
        if (a.gait === 1) seen.sit++;
        if (a.gait === 0 && a.amp === 0) seen.graze++;
        if (a.state === 2) { seen.flee++; assert.ok(a.amp > 0); }
        // The stride never jumps: at 17 rad/s it moves 0.28 rad a frame
        const ph = animalTime.value*a.rate + a.phase, was = last.get(a);
        if (was && was.hx === a.hx) assert.ok(Math.abs(Math.sin((ph-was.ph)/2)) < .2);
        last.set(a,{ph,hx:a.hx});
      }
      if (Math.floor(ctx.time) % 12 === 0) { const a = hares.agents.find((x)=>x.active); if (a) ctx.player.set(a.x+3,1,a.z); }
    });
    assert.ok(seen.sit && seen.graze && seen.flee, JSON.stringify(seen));
    assert.ok(lowest('hare','position') > -.01 && lowest('hare','aPose1') > -.01);
  } finally { await server.close(); }
});

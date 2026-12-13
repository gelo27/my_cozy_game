import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { createServer } from 'vite';

test('mallards swim together, flee people, call on takeoff and land on water', async () => {
  const server = await createServer({configFile:false, appType:'custom', server:{ middlewareMode:true, watch:null, ws:false }, optimizeDeps:{noDiscovery:true,include:[]}});
  try {
    const { Mallards } = await server.ssrLoadModule('/src/wildlife/Mallards.ts');
    const { renderMallard } = await server.ssrLoadModule('/src/audio/MallardSynth.ts');
    const { islandHeight } = await server.ssrLoadModule('/src/world/IslandGenerator.ts');
    const group = new Group();
    const ducks = new Mallards(group,{capacity:1,perAgent:2,spawnMin:0,spawnMax:0,despawn:58,viewDist:56,nearDist:30,radius:4,triesPerFrame:1});
    ducks.rnd = () => .5;
    const terrain = {revision:0, getHeight:islandHeight, getTile:()=>0};
    const ctx = {player:new Vector3(30,0,28), editing:true, terrain, time:0, night:0, rain:0, water:()=>-.6, river:()=>NaN};
    for(let f=0;f<3600;f++){
      ctx.time += 1/60;
      ducks.update(1/60,ctx,null,f,4,true);
      assert.equal(ducks.mesh.count,2);
      const m = ducks.mesh.instanceMatrix.array;
      assert.ok(Math.hypot(m[12]-m[28],m[14]-m[30])>.65);
      for(const j of [12,28]) {
        assert.ok(Math.abs(m[j+1]+.6)<.02);
        assert.ok(islandHeight(m[j],m[j+2])<-.9);
      }
    }
    assert.equal(group.children.length,1);
    const { audioEngine } = await server.ssrLoadModule('/src/audio/AudioEngine.ts');
    const calls = [];
    const starts = [];
    const mock = {
      currentTime:0,
      createBuffer:(_,n,rate)=>({duration:n/rate,getChannelData:()=>new Float32Array(n)}),
      createGain:()=>({connect(){},gain:{setValueAtTime(){}}}),
      createBufferSource:()=>({playbackRate:{},connect(){},start(t){
        starts.push({t,end:t+this.buffer.duration/this.playbackRate.value,buffer:this.buffer});
      }}),
    };
    Object.defineProperty(audioEngine,'context',{configurable:true,value:mock});
    audioEngine.createPanner = p => { calls.push(p.clone()); return {}; };
    const m = ducks.mesh.instanceMatrix.array;
    const bird = () => new Vector3(m[12],m[13],m[14]);
    const advance = frames => {
      for(let i=0;i<frames;i++) {
        ctx.time += 1/60;
        ducks.update(1/60,ctx,null,i,4,false);
      }
    };
    ctx.editing = false;
    ctx.player.set(30,0,45);
    const worker = {asleep:true,model:{group:{position:bird()}}};
    ctx.workers = [worker];
    advance(16);
    assert.equal(calls.length,0);
    worker.asleep = false;
    worker.model.group.position.copy(bird()).add(new Vector3(6,0,0));
    const before = bird();
    advance(50);
    assert.ok(bird().x < before.x-.45);
    assert.equal(calls.length,0);
    for (const who of ['worker','player','companion']) {
      const source = bird();
      if (who === 'worker') worker.model.group.position.copy(source);
      if (who === 'player') ctx.player.copy(source);
      if (who === 'companion') ctx.companion = source;
      advance(35);
      assert.equal(calls.length,2,who);
      assert.equal(starts.length,5);
      assert.ok(starts.every(note=>note.buffer===starts[0].buffer));
      starts.sort((a,b)=>a.t-b.t);
      for (let i=1;i<starts.length;i++) assert.ok(starts[i].t-starts[i-1].end >= .05);
      assert.ok(bird().y>.35 && m[29]>.35);
      assert.ok(ducks.mesh.geometry.attributes.aAnim.array[2]>.9);
      ctx.player.set(30,0,45);
      ctx.workers = [];
      ctx.companion = undefined;
      ctx.night = 1;
      advance(310);
      assert.equal(calls.length,2);
      assert.ok(Math.abs(bird().y+.6)<.02);
      assert.equal(ducks.mesh.geometry.attributes.aAnim.array[2],0);
      calls.length = starts.length = 0;
    }
    terrain.revision++;
    terrain.getHeight = ()=>1;
    ducks.update(1/60,ctx,null,3601,4,true);
    assert.equal(ducks.mesh.count,0);
    const audio = {createBuffer:(_,n)=>({getChannelData:()=>samples=new Float32Array(n)})};
    let samples;
    renderMallard(audio);
    assert.equal(Math.max(...samples.map(Math.abs)),1);
    assert.ok(samples[0]===0 && samples.at(-1)===0);
  } finally { await server.close(); }
});

import * as THREE from 'three';
import { coastRadius } from '../world/IslandGenerator';
import { riverWorld } from '../world/rivers/RiverWorld';
import { isIceTile } from '../terrain/types/TerrainTypes';
import { animalModel } from './AnimalModels';
import { createAnimalMaterial } from './AnimalMaterial';
import { Species, turnToward, type Agent, type SpeciesTuning, type WildContext } from './Species';
import { mallardAlarm, mallardCall } from '../audio/MallardSynth';

const ALERT = 10, FLUSH = 3;

// One pooled agent owns both birds. Its centre and culling sphere cover their entire route.
export class Mallards extends Species {
  private readonly flow = { x: 0, z: 0 };
  private readonly positions = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly headings = [0, 0];
  private revision = -1;
  private riverRevision = -1;
  private readonly away = new THREE.Vector2();
  private readonly previousHeading = [0, 0];
  private nearest = Infinity;
  private scan = 0;
  private cooldown = 0;
  private flight = 0;
  private duration = 0;
  private wings = 0;
  private pitch = 0;
  private fleeing = false;
  private courseTimer = 0;

  constructor(parent: THREE.Group, tune: SpeciesTuning) {
    super('mallards', tune, animalModel('mallard', 0), createAnimalMaterial('mallard', .65, { flat: false, doubleSide: true }), parent,
      () => animalModel('mallard', 1));
  }

  private clearWater(ctx: WildContext, x: number, z: number, level: number) {
    if (ctx.terrain.getHeight(x, z) > level - .32 || ctx.water(x, z) !== level ||
        isIceTile(ctx.terrain.getTile(Math.floor(x), Math.floor(z)))) return false;
    if (Number.isNaN(ctx.river(x, z))) return Math.hypot(x,z) < coastRadius(x,z) - 32;
    const flow = riverWorld.flowAt(x, z, this.flow);
    return flow.x === 0 && flow.z === 0;
  }

  private hasRoom(ctx: WildContext, x: number, z: number, y: number) {
    if (!this.clearWater(ctx,x,z,y)) return false;
    for (let i = 0; i < 16; i++) {
      const t = i * Math.PI / 8;
      if (!this.clearWater(ctx, x + 3.2*Math.sin(t), z + 3.2*Math.cos(t), y)) return false;
    }
    return true;
  }

  protected spawn(a: Agent, x: number, z: number, ctx: WildContext) {
    const y = ctx.water(x,z);
    if (!this.hasRoom(ctx,x,z,y)) return false;
    this.flight = this.cooldown = this.scan = this.courseTimer = this.wings = this.pitch = 0;
    this.fleeing = false;
    this.revision = ctx.terrain.revision;
    this.riverRevision = riverWorld.revision;
    a.x = x;
    a.z = z;
    a.y = y;
    a.yaw = this.rnd() * Math.PI * 2;
    a.timer = 1 + this.rnd() * 3;
    // A distant pair may be drawn before its first round-robin update.
    this.placePair(a, ctx.time);
    this.previousHeading[0] = this.headings[0];
    this.previousHeading[1] = this.headings[1];
    return true;
  }

  private notice(person: THREE.Vector3) {
    for (const p of this.positions) {
      if (Math.abs(p.y - person.y) > 4) continue;
      const dx = p.x-person.x, dz = p.z-person.z;
      const d2 = dx*dx + dz*dz;
      if (d2 >= this.nearest) continue;
      this.nearest = d2;
      this.away.set(dx,dz);
    }
  }

  // Try straight away first, then fan out along the bank. Keep the whole
  // swimming route in open water at the destination, including after landing.
  private course(a: Agent, ctx: WildContext, fly: boolean) {
    const yaw = Math.atan2(this.away.x,this.away.y);
    for (let distance = fly ? 10 : 1.6; distance >= 1; distance *= .55) {
      for (let k = 0; k <= (fly ? 11 : 6); k++) {
        const dir = yaw + (k%2 ? 1 : -1)*Math.ceil(k/2)*Math.PI/6;
        const x = a.x + distance*Math.sin(dir), z = a.z + distance*Math.cos(dir);
        if (!this.hasRoom(ctx,x,z,a.y)) continue;
        if (fly && !this.clearWater(ctx,(a.x+x)/2,(a.z+z)/2,a.y)) continue;
        a.tx = x;
        a.tz = z;
        return distance;
      }
    }
    a.tx = a.x;
    a.tz = a.z;
    return 0;
  }

  private escape(a: Agent, dt: number, ctx: WildContext) {
    this.cooldown -= dt;
    this.scan -= dt;
    this.courseTimer -= dt;
    if (this.flight <= 0 && this.scan <= 0) {
      this.nearest = Infinity;
      if (!ctx.editing) this.notice(ctx.player);
      if (ctx.companion) this.notice(ctx.companion);
      if (ctx.workers) for (const npc of ctx.workers) {
        if (!npc.asleep) this.notice(npc.model.group.position);
      }
      this.scan = this.nearest < ALERT*ALERT ? .08 : .2;
      const close = this.nearest < FLUSH*FLUSH && this.cooldown <= 0;
      const range = this.fleeing ? ALERT + 1 : ALERT;
      this.fleeing = this.nearest < range*range;
      if (close) {
        a.hx = a.x;
        a.hz = a.z;
        const distance = this.course(a,ctx,true);
        this.flight = this.duration = Math.max(1.45,distance/4.6);
        this.cooldown = this.duration + 3;
        a.timer = this.duration + 4;
        a.state = 0;
        mallardAlarm(this.positions[0],this.positions[1]);
      } else if (this.fleeing && this.courseTimer <= 0) {
        this.course(a,ctx,false);
        this.courseTimer = .65;
      }
    }
    if (this.flight > 0) {
      this.flight = Math.max(0,this.flight-dt);
      const u = 1-this.flight/this.duration;
      const arc = this.flight > 0 ? Math.sin(Math.PI*u) : 0;
      a.x = a.hx + (a.tx-a.hx)*u;
      a.z = a.hz + (a.tz-a.hz)*u;
      this.wings = Math.min(1,arc*5);
      this.pitch = .32*Math.cos(Math.PI*u)*this.wings;
      this.placePair(a,ctx.time);
      for (const p of this.positions) p.y += 2.35*arc;
      this.headings.fill(Math.atan2(a.tx-a.hx,a.tz-a.hz));
      if (!this.flight) this.scan = this.courseTimer = a.a1 = 0;
      return;
    }
    if (this.fleeing) {
      const dx = a.tx-a.x, dz = a.tz-a.z;
      const d = Math.hypot(dx,dz);
      const step = Math.min(1,dt*1.45/Math.max(.001,d));
      a.x += dx*step;
      a.z += dz*step;
      this.placePair(a,ctx.time);
      this.headings.fill(d > .01 ? Math.atan2(dx,dz) : Math.atan2(this.away.x,this.away.y));
    } else {
      a.yaw += dt * (.17 + .085*Math.sin(.51*ctx.time));
      this.placePair(a,ctx.time);
    }
  }

  private placePair(a: Agent, t: number) {
    for (let i = 0; i < 2; i++) {
      const u = a.yaw - i * (.55 + .11*Math.sin(.36*t));
      const r = 2.15 + i*.36 + .34*Math.sin(3*u+i) + .15*Math.sin(.4*t+i);
      const dr = 1.02*Math.cos(3*u+i);
      this.positions[i].set(a.x + r*Math.sin(u), a.y + .011*Math.sin(3*t+i*2), a.z + r*Math.cos(u));
      this.headings[i] = u + Math.atan2(r,dr);
    }
  }

  protected think(a: Agent, dt: number, ctx: WildContext) {
    if (this.revision !== ctx.terrain.revision || this.riverRevision !== riverWorld.revision ||
        ctx.water(a.x,a.z) !== a.y) {
      this.revision = ctx.terrain.revision;
      this.riverRevision = riverWorld.revision;
      if (!this.clearWater(ctx,a.x,a.z,a.y)) { a.active = false; return; }
      a.a1 = 0;
    }
    this.escape(a,dt,ctx);
    for (let i=0; i<2; i++) {
      this.previousHeading[i] = turnToward(this.previousHeading[i],this.headings[i],this.flight ? 12 : 4,dt);
    }
    if (this.flight > 0) return;
    a.a1 -= dt;
    if (a.a1 <= 0) {
      for (const p of this.positions) {
        if (!this.clearWater(ctx,p.x,p.z,a.y)) { a.active = false; return; }
      }
      a.a1 = .45;
    }
    if (this.fleeing || a.dist2 > 34*34 || ctx.night > .8 || ctx.rain > .8) return;
    a.timer -= dt;
    if (a.timer <= 0) {
      const male = a.state === 1 || this.rnd() < .32;
      mallardCall(this.positions[+male], male, (1-ctx.night)*(1-ctx.rain));
      a.state = !male && this.rnd() < .65 ? 1 : 0;
      a.timer = a.state ? 1.5 + this.rnd() : 6 + this.rnd()*10;
    }
  }

  protected draw(a: Agent) {
    for (let i = 0; i < 2; i++) {
      const p = this.positions[i];
      this.emit(p.x,p.y,p.z,this.previousHeading[i],this.pitch,0,i ? 1.06 : .96,
        a.phase+i*3,this.flight ? 34+i*2 : 3.2+i*.3,this.wings,i,1,1,1);
    }
  }
}

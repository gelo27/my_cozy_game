import type { Vector3 } from 'three';
import type { GridNavigator, NavDoor } from '../navigation/GridNavigator';
import { CHARACTER_CONFIG } from '../config/constants';

const CELL = 2;
const SEPARATION = 2 * CHARACTER_CONFIG.CAPSULE_RADIUS + 0.02;
// Agents on stacked floors should not influence each other.
const HEIGHT = 1.25;

export interface TrafficAgent {
  x: number;
  y: number;
  z: number;
  key: string;
  cx: number;
  cz: number;
  door?: string;
  headingX: number;
  headingZ: number;
  retreating: boolean;
}

export interface TrafficContact {
  agent?: TrafficAgent;
}

const worlds = new WeakMap<GridNavigator, NpcTraffic>();

export class NpcTraffic {
  static for(nav: GridNavigator): NpcTraffic {
    let traffic = worlds.get(nav);
    if (!traffic) worlds.set(nav, traffic = new NpcTraffic());
    return traffic;
  }

  private readonly cells = new Map<string, Set<TrafficAgent>>();
  private readonly doors = new Map<string, { door: NavDoor; owner?: TrafficAgent; waiting: Set<TrafficAgent> }>();
  private count = 0;

  add(p: Vector3): TrafficAgent {
    const agent = {
      x: p.x, y: p.y, z: p.z, key: '', cx: Infinity, cz: Infinity,
      headingX: 0, headingZ: 0, retreating: false,
    };
    this.count++;
    this.move(agent, p.x, p.y, p.z);
    return agent;
  }

  move(agent: TrafficAgent, x: number, y: number, z: number): void {
    agent.x = x;
    agent.y = y;
    agent.z = z;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    if (agent.cx === cx && agent.cz === cz) return;
    this.unlink(agent);
    agent.cx = cx;
    agent.cz = cz;
    const key = `${cx},${cz}`;
    agent.key = key;
    let bucket = this.cells.get(key);
    if (!bucket) this.cells.set(key, bucket = new Set());
    bucket.add(agent);
  }

  private unlink(agent: TrafficAgent): void {
    const bucket = this.cells.get(agent.key);
    if (bucket?.delete(agent) && !bucket.size) this.cells.delete(agent.key);
  }

  remove(agent: TrafficAgent): void {
    if (!agent.key) return;
    this.release(agent);
    this.unlink(agent);
    agent.key = '';
    this.count--;
  }

  release(agent: TrafficAgent): void {
    if (agent.door === undefined) return;
    const booking = this.doors.get(agent.door);
    if (booking) {
      if (booking.owner === agent) booking.owner = undefined;
      booking.waiting.delete(agent);
      if (!booking.owner && !booking.waiting.size) this.doors.delete(agent.door);
    }
    agent.door = undefined;
  }

  doorBusy(id: string): boolean {
    return this.doors.has(id);
  }

  followDoor(agent: TrafficAgent, waypointDoor: NavDoor | undefined, hasWaypoint: boolean): void {
    if (agent.door === undefined || agent.door === waypointDoor?.id) return;
    const booking = this.doors.get(agent.door);
    // Keep the exit lane until the agent has room to turn away from the doorway.
    if (hasWaypoint && !waypointDoor && booking?.owner === agent &&
        Math.hypot(agent.x - booking.door.x, agent.z - booking.door.z) < 1.45) return;
    this.release(agent);
  }

  /** Return the side on which to wait, or zero when the agent may proceed. */
  enter(agent: TrafficAgent, door: NavDoor, exit: number, feetY: number): number {
    const x = agent.x - door.x, z = agent.z - door.z;
    const depth = x * door.nx + z * door.nz;
    const lateral = x * door.nz - z * door.nx;
    let booking = this.doors.get(door.id);
    if (booking?.owner === agent) return 0;
    if (agent.door !== door.id && (this.count < 2 || Math.abs(feetY - door.y) >= 0.8 ||
        Math.abs(depth) > 1.75 || Math.abs(lateral) > door.half + 1)) return 0;
    if (!booking) this.doors.set(door.id, booking = { door, waiting: new Set() });
    booking.waiting.add(agent);
    agent.door = door.id;
    if (booking.owner || booking.waiting.values().next().value !== agent) return Math.sign(depth) || -exit;
    booking.waiting.delete(agent);
    booking.owner = agent;
    return 0;
  }

  /** Earliest contact along the whole step, including long background simulation steps. */
  fraction(agent: TrafficAgent, x: number, y: number, z: number, dx: number, dy: number, dz: number,
    hit?: TrafficContact): number {
    if (hit) hit.agent = undefined;
    const lengthSq = dx * dx + dz * dz;
    if (this.count < 2 || lengthSq < 1e-10) return 1;
    const left = Math.floor((Math.min(x, x + dx) - SEPARATION) / CELL);
    const right = Math.floor((Math.max(x, x + dx) + SEPARATION) / CELL);
    const near = Math.floor((Math.min(z, z + dz) - SEPARATION) / CELL);
    const far = Math.floor((Math.max(z, z + dz) + SEPARATION) / CELL);
    let limit = 1;
    for (let cx = left; cx <= right; cx++) for (let cz = near; cz <= far; cz++) {
      const bucket = this.cells.get(`${cx},${cz}`);
      if (!bucket) continue;
      for (const other of bucket) {
        if (other === agent) continue;
        const ox = x - other.x, oz = z - other.z;
        const dot = ox * dx + oz * dz;
        const distanceSq = ox * ox + oz * oz - SEPARATION * SEPARATION;
        if (dot >= 0) continue; // Allow agents spawned in contact to move apart.
        const discriminant = dot * dot - lengthSq * distanceSq;
        if (discriminant <= 0) continue;
        const enter = (-dot - Math.sqrt(discriminant)) / lengthSq;
        const leave = (-dot + Math.sqrt(discriminant)) / lengthSq;
        const lower = dy === 0 ? 0 : (other.y - Math.sign(dy) * HEIGHT - y) / dy;
        const upper = dy === 0 ? 1 : (other.y + Math.sign(dy) * HEIGHT - y) / dy;
        if (dy === 0 && Math.abs(other.y - y) >= HEIGHT) continue;
        const contact = Math.max(0, enter, lower);
        if (contact < limit && contact < Math.min(leave, upper)) {
          limit = contact;
          if (hit) hit.agent = other;
        }
      }
    }
    return limit;
  }
}

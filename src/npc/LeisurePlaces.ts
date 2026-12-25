import { Vector3 } from 'three';

/** What a villager may spend free time on. */
export const LEISURE_KINDS = ['friend', 'fire', 'water', 'shelter', 'stroll'] as const;
export type LeisureKind = typeof LEISURE_KINDS[number];

export interface Shore {
  /** Dry ground at the water's edge. */
  stand: Vector3;
  water: Vector3;
}

/** The places the crew knows about; the farm fills them in from the world. */
export interface LeisurePlaces {
  fires(): readonly Vector3[];
  shores(from: Vector3): readonly Shore[];
  /** Ground under a roof, nearest first. */
  shelters(from: Vector3): readonly Vector3[];
  sheltered(at: Vector3): boolean;
  raining(): boolean;
  cold(): boolean;
}

interface PlaceSources {
  fires(): readonly Vector3[];
  ground(x: number, z: number): number;
  water(x: number, z: number): number;
  roofed(x: number, z: number): boolean;
  raining(): boolean;
  cold(): boolean;
  /** Changes with the terrain and the rivers / with the buildings. */
  shoreRevision(): string;
  shelterRevision(): string;
}

/** Nobody walks farther than this to relax (m). */
export const LEISURE_RANGE = 42;
/** Neighbours within one such square share the answer (m). */
const AREA = 10;
const SHORE_LIMIT = 5;
const SHELTER_LIMIT = 10;
const MIN_DEPTH = 0.35;
const MAX_CLIMB = 7;
const CACHE_LIMIT = 64;

function cached<T>(search: (from: Vector3) => T, revision: () => string): (from: Vector3) => T {
  const answers = new Map<string, T>();
  let known = '';
  return (from) => {
    const now = revision();
    if (now !== known || answers.size >= CACHE_LIMIT) {
      answers.clear();
      known = now;
    }
    const key = `${Math.round(from.x / AREA)},${Math.round(from.y / 3)},${Math.round(from.z / AREA)}`;
    let answer = answers.get(key);
    if (answer === undefined) answers.set(key, answer = search(from));
    return answer;
  };
}

/** Height-map lookups only (no physics): each neighbourhood is searched once until the world changes. */
export function createLeisurePlaces(world: PlaceSources): LeisurePlaces {
  const shores = cached((from) => {
    const found: Shore[] = [];
    for (let radius = 5; radius <= LEISURE_RANGE - 4 && found.length < SHORE_LIMIT; radius += 3) {
      for (let i = 0; i < 16 && found.length < SHORE_LIMIT; i++) {
        const angle = (i + (radius % 2) / 2) * Math.PI / 8;
        const dx = Math.cos(angle), dz = Math.sin(angle);
        const x = from.x + dx * radius, z = from.z + dz * radius;
        const level = world.water(x, z);
        if (!(level - world.ground(x, z) > MIN_DEPTH)) continue;
        // Back towards home until the ground is dry
        for (let back = 0.75; back <= 3.75; back += 0.75) {
          const sx = x - dx * back, sz = z - dz * back;
          const y = world.ground(sx, sz);
          if (y < Math.max(level, world.water(sx, sz)) + 0.12) continue;
          if (y - level < 1.4 && Math.abs(y - from.y) < MAX_CLIMB &&
              found.every(({ stand }) => Math.hypot(stand.x - sx, stand.z - sz) > 3)) {
            found.push({ stand: new Vector3(sx, y, sz), water: new Vector3(x, level, z) });
          }
          break;
        }
      }
    }
    return found;
  }, world.shoreRevision);

  const shelters = cached((from) => {
    const found: Vector3[] = [];
    for (let radius = 0; radius <= 30 && found.length < SHELTER_LIMIT; radius += 2) {
      const steps = Math.max(1, Math.min(20, Math.round(radius * 2.5)));
      for (let i = 0; i < steps && found.length < SHELTER_LIMIT; i++) {
        const angle = i / steps * Math.PI * 2;
        const x = from.x + Math.cos(angle) * radius, z = from.z + Math.sin(angle) * radius;
        if (!world.roofed(x, z) || found.some((spot) => Math.hypot(spot.x - x, spot.z - z) < 1.2)) continue;
        const y = world.ground(x, z);
        if (Math.abs(y - from.y) < MAX_CLIMB) found.push(new Vector3(x, y, z));
      }
    }
    return found;
  }, world.shelterRevision);

  return {
    fires: world.fires, shores, shelters, raining: world.raining, cold: world.cold,
    sheltered: (at) => world.roofed(at.x, at.z),
  };
}

import { WORLD_HALF } from './WorldSettings';

export const MAX_BRIDGES = 128;
export const MIN_BRIDGE_SPAN = 1;
export const MIN_RAMP_SPAN = 0.35;
export const MAX_BRIDGE_SPAN = 64;
export const MAX_BRIDGE_SUPPORTS = 8;
export const BRIDGE_LANDING_LIFT = 0.025;
export const PIER_WATER_CLEARANCE = 0.35;

export interface BridgePoint {
  x: number;
  y: number;
  z: number;
}

export interface BridgeSettings {
  kind?: 'pier' | 'ramp';
  width: number;
  rise: number;
  thickness: number;
  railHeight: number;
  railings: boolean;
  railSides?: { left: boolean; right: boolean };
  shape: 'round' | 'eased';
  /** Number of support pairs along the span. Older saves omit this. */
  supportCount?: number;
  /** A level platform extending beyond point B on a pier. */
  platform?: { overhang: number; depth: number };
}

export interface BridgeDef extends BridgeSettings {
  id: string;
  a: BridgePoint;
  b: BridgePoint;
  /** Offsets per metre across the deck so each end lies on the edge it joins. */
  rampEnds?: { a: RampEnd; b?: RampEnd };
}

export interface RampEnd {
  skew: number;
  crossfall: number;
}

export function rampOffsets(ends: BridgeDef['rampEnds'], t: number, x: number): RampEnd {
  if (!ends) return { skew: 0, crossfall: 0 };
  return {
    skew: x * ((1 - t) * ends.a.skew + t * (ends.b?.skew ?? 0)),
    crossfall: x * ((1 - t) * ends.a.crossfall + t * (ends.b?.crossfall ?? 0)),
  };
}

export const BRIDGE_DEFAULTS: Readonly<BridgeSettings> = {
  width: 1.9,
  rise: 0.55,
  thickness: 0.18,
  railHeight: 0.9,
  railings: true,
  shape: 'round',
  supportCount: 0,
};

export const PIER_DEFAULTS: Readonly<BridgeSettings> = {
  ...BRIDGE_DEFAULTS,
  kind: 'pier',
  width: 2.4,
  rise: 0,
  thickness: 0.22,
  railings: false,
  supportCount: 4,
};

export const RAMP_DEFAULTS: Readonly<BridgeSettings> = { ...PIER_DEFAULTS, kind: 'ramp', supportCount: 2 };

export const BRIDGE_RANGES = {
  width: { min: 0.9, max: 8, step: 0.05 },
  rise: { min: 0, max: 8, step: 0.05 },
  thickness: { min: 0.1, max: 0.6, step: 0.01 },
  railHeight: { min: 0.5, max: 1.6, step: 0.05 },
} satisfies Record<string, { min: number; max: number; step: number }>;

export const PIER_PLATFORM_DEFAULTS = { overhang: 5, depth: 3 };
export const PIER_WIDTH_RANGE = { min: 0.9, max: 24, step: 0.05 };
export const PIER_PLATFORM_RANGES = {
  overhang: { min: 0.5, max: 12, step: 0.1 },
  depth: { min: 1, max: 10, step: 0.1 },
};

export function bridgeSpan(a: BridgePoint, b: BridgePoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function bridgeMinSpan(kind: BridgeSettings['kind']): number {
  return kind === 'ramp' ? MIN_RAMP_SPAN : MIN_BRIDGE_SPAN;
}

export function bridgeHeight(bridge: BridgeDef, t: number): number {
  const arch = bridge.shape === 'eased' ? Math.sin(Math.PI * t) ** 2 : 4 * t * (1 - t);
  return (bridge.b.y - bridge.a.y) * t + bridge.rise * arch;
}

export function bridgeSegments(span: number): number {
  return Math.max(8, Math.min(96, Math.ceil(span / 0.45)));
}

export function bridgeMaxSlope(bridge: BridgeDef): number {
  const span = bridgeSpan(bridge.a, bridge.b);
  if (bridge.rampEnds) {
    const half = bridge.width / 2;
    const rise = bridge.b.y - bridge.a.y;
    const corners = [[-half, 0], [-half, 1], [half, 1], [half, 0]].map(([x, t]) => {
      const offset = rampOffsets(bridge.rampEnds, t, x);
      return { x, y: t * rise + offset.crossfall, z: t * span + offset.skew };
    });
    const [a, b, c, d] = corners;
    // Match the two triangles of the rendered and collidable deck.
    const angle = (p: BridgePoint, q: BridgePoint) => {
      const ux = p.x - a.x, uy = p.y - a.y, uz = p.z - a.z;
      const vx = q.x - a.x, vy = q.y - a.y, vz = q.z - a.z;
      return Math.atan2(Math.hypot(uy * vz - uz * vy, ux * vy - uy * vx), Math.abs(uz * vx - ux * vz));
    };
    return Math.max(angle(b, c), angle(c, d)) * 180 / Math.PI;
  }
  if (bridge.rise === 0) return Math.atan2(Math.abs(bridge.b.y - bridge.a.y), span) * 180 / Math.PI;
  const sections = bridgeSegments(span);
  let max = 0;
  let previous = 0;
  for (let i = 1; i <= sections; i++) {
    const height = bridgeHeight(bridge, i / sections);
    max = Math.max(max, Math.abs(height - previous));
    previous = height;
  }
  return Math.atan(max * sections / span) * 180 / Math.PI;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function isPoint(value: unknown): value is BridgePoint {
  return isRecord(value) && inRange(value.x, -WORLD_HALF, WORLD_HALF) &&
    inRange(value.z, -WORLD_HALF, WORLD_HALF) && inRange(value.y, -256, 256);
}

function isRampEnd(value: unknown): value is RampEnd {
  return isRecord(value) && inRange(value.skew, -20, 20) && inRange(value.crossfall, -24, 24);
}

function rampEndsFit(value: unknown, width: number, span: number): boolean {
  if (!isRecord(value) || !isRampEnd(value.a)) return false;
  const last = value.b;
  if (last === undefined) return Math.abs(value.a.skew) * width / 2 < span;
  return isRampEnd(last) && Math.abs(last.skew - value.a.skew) * width / 2 < span;
}

export function isBridgeDef(value: unknown): value is BridgeDef {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^bridge_[\w-]{1,48}$/.test(value.id) ||
      !isPoint(value.a) || !isPoint(value.b) || typeof value.railings !== 'boolean' ||
      (value.shape !== 'round' && value.shape !== 'eased')) return false;
  const count = value.supportCount;
  const platform = value.platform;
  const sides = value.railSides;
  const ends = value.rampEnds;
  const span = bridgeSpan(value.a, value.b);
  return (value.kind === undefined || ((value.kind === 'pier' || value.kind === 'ramp') && value.rise === 0)) &&
    (ends === undefined || (value.kind === 'ramp' && typeof value.width === 'number' && rampEndsFit(ends, value.width, span))) &&
    (sides === undefined || (isRecord(sides) && typeof sides.left === 'boolean' && typeof sides.right === 'boolean')) &&
    (platform === undefined || (value.kind === 'pier' && isRecord(platform) &&
      Object.entries(PIER_PLATFORM_RANGES).every(([key, { min, max }]) => inRange(platform[key], min, max)))) &&
    (count === undefined || (inRange(count, 0, MAX_BRIDGE_SUPPORTS) && Number.isInteger(count))) &&
    inRange(span, value.kind === 'ramp' ? MIN_RAMP_SPAN : MIN_BRIDGE_SPAN, MAX_BRIDGE_SPAN) &&
    Object.entries(BRIDGE_RANGES).every(([key, { min, max }]) =>
      inRange(value[key], min, key === 'width' && value.kind === 'pier' ? PIER_WIDTH_RANGE.max : max));
}

export function isBridgeSave(value: unknown): value is BridgeDef[] {
  if (!Array.isArray(value) || value.length > MAX_BRIDGES) return false;
  const ids = new Set<string>();
  for (const bridge of value) {
    if (!isBridgeDef(bridge) || ids.has(bridge.id)) return false;
    ids.add(bridge.id);
  }
  return true;
}

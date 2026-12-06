import { BuildingPieceType } from '../types/BuildingTypes';
import { MODULE_SIZE } from './BuildingConstants';

export interface StairFlight {
  rise: number;
  run: number;
  steps: number;
}

const shortFlight: StairFlight = { rise: 1, run: MODULE_SIZE, steps: 5 };
const standardFlight: StairFlight = { rise: 2, run: 2 * MODULE_SIZE, steps: 10 };
const tallFlight: StairFlight = { rise: 3, run: 2 * MODULE_SIZE, steps: 15 };

export const STAIR_FLIGHTS = {
  [BuildingPieceType.WOOD_STAIRS_2X1]: shortFlight,
  [BuildingPieceType.WOOD_STAIRS_2X2]: standardFlight,
  [BuildingPieceType.WOOD_STAIRS_2X3]: tallFlight,
} as const;

export const STAIR_RAILINGS = {
  [BuildingPieceType.WOOD_STAIR_RAILING_2X1]: shortFlight,
  [BuildingPieceType.WOOD_STAIR_RAILING_2X2]: standardFlight,
  [BuildingPieceType.WOOD_STAIR_RAILING_2X3]: tallFlight,
} as const;

const flights: Partial<Record<BuildingPieceType, StairFlight>> = STAIR_FLIGHTS;
const railings: Partial<Record<BuildingPieceType, StairFlight>> = STAIR_RAILINGS;
export const stairFlight = (type: BuildingPieceType) => flights[type];
export const stairRailing = (type: BuildingPieceType) => railings[type];

export const STAIR_WIDTH = MODULE_SIZE;
export const STAIR_RAIL_WIDTH = 0.12;
export const STAIR_RAIL_HEIGHT = 0.96;
export const STAIR_RAIL_OFFSET = (STAIR_WIDTH - STAIR_RAIL_WIDTH) / 2;

/** Ramp or barrier with vertical ends exactly at the two landing edges. */
export function stairSlopeHull({ rise, run }: StairFlight, width: number, bottom: number, top: number): Float32Array {
  const points = [];
  for (const sign of [-1, 1]) {
    for (const x of [-width / 2, width / 2]) {
      for (const offset of [bottom, top]) {
        points.push(x, sign * rise / 2 + offset, sign * run / 2);
      }
    }
  }
  return new Float32Array(points);
}

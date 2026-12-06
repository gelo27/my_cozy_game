import { Quaternion, Vector3 } from 'three';
import { BuildingPieceType as Piece } from './types/BuildingTypes';

export const CABIN_HALF_WIDTH = 2;
export const CABIN_FOUNDATION_Y = -0.5;
const UP = new Vector3(0, 1, 0);

function part(type: Piece, x: number, y: number, z: number, yaw = 0) {
  return { type, position: new Vector3(x, y, z), rotation: new Quaternion().setFromAxisAngle(UP, yaw) };
}

const tiles = [-1, 1].flatMap(x => [-1, 1].map(z => ({ x, z })));
const wallCenters = [-1.5, -0.5, 0.5, 1.5];

// The origin is at the center of the footprint, just below the floor.
export const CABIN_FRAME = [
  ...tiles.map(({ x, z }) => part(Piece.WOOD_FLOOR_2X2, x, 0.06, z)),
  part(Piece.WOOD_WALL_WINDOW_2X2, -1, 1, 2),
  part(Piece.WOOD_WALL_DOORWAY_2X2, 1, 1, 2),
  part(Piece.WOOD_DOOR_DOUBLE, 1, 1, 2),
  ...wallCenters.map(x => part(Piece.WOOD_WALL_1X2, x, 1, -2, Math.PI)),
  ...wallCenters.map(z => part(Piece.WOOD_WALL_1X2, -2, 1, z, Math.PI / 2)),
  ...wallCenters.map(z => part(Piece.WOOD_WALL_1X2, 2, 1, z, -Math.PI / 2)),
  part(Piece.ROOF_GABLE_4X4, 0, 2, 0),
];

export const CABIN_BLUEPRINT = [
  ...tiles.map(({ x, z }) => part(Piece.STONE_FOUNDATION_2X2, x, CABIN_FOUNDATION_Y, z)),
  ...CABIN_FRAME,
];

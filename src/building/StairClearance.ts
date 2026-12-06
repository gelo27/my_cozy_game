import * as THREE from 'three';
import { STAIR_WIDTH, stairFlight, type StairFlight } from './config/StairDimensions';
import type { BuiltPiece } from './types/BuildingTypes';

interface Footprint {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  width: number;
  length: number;
}

/** Compare both rectangles' local axes so turned stairs follow the floor grid. */
export function footprintsOverlap(a: Footprint, b: Footprint): boolean {
  const right = (q: THREE.Quaternion) => new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const forward = (q: THREE.Quaternion) => new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  const ax = right(a.quaternion), az = forward(a.quaternion);
  const bx = right(b.quaternion), bz = forward(b.quaternion);
  const delta = b.position.clone().sub(a.position).setY(0);
  return [ax, az, bx, bz].every((axis) => {
    const aRadius = (a.width * Math.abs(axis.dot(ax)) + a.length * Math.abs(axis.dot(az))) / 2;
    const bRadius = (b.width * Math.abs(axis.dot(bx)) + b.length * Math.abs(axis.dot(bz))) / 2;
    return Math.abs(delta.dot(axis)) < aRadius + bRadius - 0.015;
  });
}

const STAIR_HEADROOM = 1.8;

/** Only reserve the portion of the opening where a slab would block the climb. */
export function floorBlocksStairs(
  floor: Footprint, floorThickness: number, stairs: Pick<BuiltPiece, 'position' | 'quaternion'>, flight: StairFlight,
): boolean {
  const { rise, run } = flight;
  const lowY = stairs.position.y - rise / 2;
  if (floor.position.y + floorThickness / 2 <= lowY + 0.06) return false;
  const floorUnderside = floor.position.y - floorThickness / 2;
  const start = THREE.MathUtils.clamp((floorUnderside - lowY - STAIR_HEADROOM) * run / rise, 0, run);
  if (start >= run) return false;
  const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(stairs.quaternion);
  return footprintsOverlap(floor, {
    position: stairs.position.clone().addScaledVector(direction, start / 2),
    quaternion: stairs.quaternion,
    width: STAIR_WIDTH,
    length: run - start,
  });
}

export function floorBlocksPlacedStairs(floor: Footprint, thickness: number, stairs: BuiltPiece): boolean {
  const flight = stairFlight(stairs.type);
  return !!flight && floorBlocksStairs(floor, thickness, stairs, flight);
}

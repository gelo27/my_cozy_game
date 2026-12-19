import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BUILDING_MATERIALS } from '../BuildingMaterials';
import { STAIR_RAIL_HEIGHT, STAIR_RAIL_WIDTH, STAIR_WIDTH, type StairFlight } from '../StairDimensions';
import type { PieceMeshTemplate } from './PieceMeshTemplate';

const TREAD_THICKNESS = 0.045;

export function oakCreamTemplate(oak: THREE.BufferGeometry[], painted: THREE.BufferGeometry[]): PieceMeshTemplate {
  const groups = [mergeGeometries(oak)!, mergeGeometries(painted)!];
  for (const group of groups) {
    if (!group.index) group.setIndex(Array.from({ length: group.getAttribute('position').count }, (_, i) => i));
  }
  const geometry = mergeGeometries(groups, true)!;
  for (const part of [...oak, ...painted, ...groups]) part.dispose();
  return { geometry, materials: [BUILDING_MATERIALS.stairOak, BUILDING_MATERIALS.woodCream], boundingBox: new THREE.Box3() };
}

export function buildStairGeometry({ rise, run, steps }: StairFlight): PieceMeshTemplate {
  const treadDepth = run / steps;
  const riserHeight = rise / steps;
  const oak: THREE.BufferGeometry[] = [];
  const profile = new THREE.Shape();
  profile.moveTo(0, 0);

  for (let i = 0; i < steps; i++) {
    const front = i * treadDepth;
    const back = (i + 1) * treadDepth;
    const top = (i + 1) * riserHeight;
    const nosing = Math.max(0, front - 0.033);
    const tread = new THREE.BoxGeometry(STAIR_WIDTH, TREAD_THICKNESS, back - nosing);
    tread.translate(0, top - rise / 2 - TREAD_THICKNESS / 2, (nosing + back - run) / 2);
    oak.push(tread);

    // The white profile forms the risers and a continuous diagonal soffit.
    const underTread = top - TREAD_THICKNESS + 0.009;
    profile.lineTo(front, underTread);
    profile.lineTo(back, underTread);
  }
  const soffitDepth = 0.27;
  profile.lineTo(run, rise - soffitDepth);
  profile.lineTo(run * soffitDepth / rise, 0);
  profile.closePath();

  const width = STAIR_WIDTH - 0.055;
  const painted = new THREE.ExtrudeGeometry(profile, { depth: width, bevelEnabled: false });
  painted.rotateY(-Math.PI / 2).translate(width / 2, -rise / 2, -run / 2);
  return oakCreamTemplate(oak, [painted]);
}

export function buildStairRailingGeometry({ rise, run, steps }: StairFlight): PieceMeshTemplate {
  const slope = rise / run;
  const railThickness = 0.055;
  const rail = new RoundedBoxGeometry(run, railThickness, STAIR_RAIL_WIDTH, 1, 0.008);
  rail.rotateY(-Math.PI / 2);
  const positions = rail.getAttribute('position');
  const normals = rail.getAttribute('normal');
  const normal = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    positions.setY(i, positions.getY(i) + STAIR_RAIL_HEIGHT + slope * positions.getZ(i));
    normal.fromBufferAttribute(normals, i);
    normal.z -= slope * normal.y;
    normal.normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }

  const painted: THREE.BufferGeometry[] = [];
  const inset = 0.06;
  const postCount = Math.ceil((run - 2 * inset) / 0.14);
  for (let i = 0; i <= postCount; i++) {
    const z = -run / 2 + inset + i * (run - 2 * inset) / postCount;
    const stepIndex = Math.floor((z + run / 2) * steps / run);
    const bottom = -rise / 2 + (stepIndex + 1) * rise / steps - 0.008;
    const top = z * slope + STAIR_RAIL_HEIGHT - railThickness * 0.18;
    const newel = i === 0 || i === postCount;
    const width = newel ? 0.105 : 0.035;
    const post = new THREE.BoxGeometry(width, top - bottom, width);
    post.translate(0, (bottom + top) / 2, z);
    painted.push(post);
    if (newel) {
      const plinth = new THREE.BoxGeometry(STAIR_RAIL_WIDTH, 0.06, STAIR_RAIL_WIDTH);
      plinth.translate(0, bottom + 0.03, z);
      painted.push(plinth);
    }
  }
  return oakCreamTemplate([rail], painted);
}

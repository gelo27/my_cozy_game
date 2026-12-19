import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BUILDING_MATERIALS } from '../BuildingMaterials';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { PieceMeshTemplate } from './PieceMeshTemplate';
import { STAIR_RAIL_WIDTH } from '../StairDimensions';
import { oakCreamTemplate } from './StairGeometry';

/** Square cream newel at each joint of a straight railing; the handrails stop at its faces. */
export const RAILING_POST_WIDTH = 0.13;
const POST_CAP = 0.15;
const CAP_HEIGHT = 0.045;
const PLINTH_HEIGHT = 0.06;
const HANDRAIL_THICKNESS = 0.055;
const BALUSTER_WIDTH = 0.035;
const BALUSTER_SPACING = 0.14;

/** Which ends of a straight railing draw their own newel post. */
export interface RailingPosts {
  start: boolean;
  end: boolean;
}

/**
 * Straight railing in the stair-railing style: oak handrail over cream balusters, cream newels with
 * a plinth and a cap. A newel sits centred on each end of the span, so railings that meet end to
 * end or at a corner share one post: the piece that owns the joint draws it, the others leave that
 * end open and their handrail and balusters stop at the shared post's faces. Nothing overlaps.
 */
export function buildStraightRailingGeometry(width: number, height = 0.95,
  posts: RailingPosts = { start: true, end: true }): PieceMeshTemplate {
  const floor = -height / 2;
  const capBottom = height / 2 - CAP_HEIGHT;
  const railCentre = capBottom - 0.035 - HANDRAIL_THICKNESS / 2;
  const inner = width / 2 - RAILING_POST_WIDTH / 2;

  const rail = new RoundedBoxGeometry(2 * inner, HANDRAIL_THICKNESS, STAIR_RAIL_WIDTH, 1, 0.008);
  rail.translate(0, railCentre, 0);

  const painted: THREE.BufferGeometry[] = [];
  const balusterTop = railCentre - HANDRAIL_THICKNESS / 2;
  const gaps = Math.max(2, Math.round(2 * inner / BALUSTER_SPACING));
  for (let i = 1; i < gaps; i++) {
    const baluster = new THREE.BoxGeometry(BALUSTER_WIDTH, balusterTop - floor, BALUSTER_WIDTH);
    baluster.translate(-inner + i * 2 * inner / gaps, (floor + balusterTop) / 2, 0);
    painted.push(baluster);
  }

  for (const [x, drawn] of [[-width / 2, posts.start], [width / 2, posts.end]] as const) {
    if (!drawn) continue;
    const plinth = new THREE.BoxGeometry(POST_CAP, PLINTH_HEIGHT, POST_CAP);
    plinth.translate(x, floor + PLINTH_HEIGHT / 2, 0);
    const shaftBottom = floor + PLINTH_HEIGHT;
    const shaft = new THREE.BoxGeometry(RAILING_POST_WIDTH, capBottom - shaftBottom, RAILING_POST_WIDTH);
    shaft.translate(x, (shaftBottom + capBottom) / 2, 0);
    const cap = new THREE.BoxGeometry(POST_CAP, CAP_HEIGHT, POST_CAP);
    cap.translate(x, capBottom + CAP_HEIGHT / 2, 0);
    painted.push(plinth, shaft, cap);
  }
  return oakCreamTemplate([rail], painted);
}

/**
 * Builds a charming stylized white decorative picket fence 1x1m (Heartopia / Animal Crossing aesthetic)
 * with end newel posts with 4-sided pyramid diamond caps, bottom base plinths,
 * horizontal cross rails, and 4 vertical pickets with pointed spearhead triangular tips and rivet accents.
 */
export function buildWhiteDecorativeFenceGeometry(): PieceMeshTemplate {
  const whiteGeos: THREE.BufferGeometry[] = [];
  const postGeos: THREE.BufferGeometry[] = [];
  const hardwareGeos: THREE.BufferGeometry[] = [];

  const postThickness = 0.08;
  const postHalfW = 0.5 - postThickness / 2.0; // 0.46m

  // 1. Two main end newel posts (Left at -0.46, Right at +0.46)
  for (const px of [-postHalfW, postHalfW]) {
    // Post shaft (height 0.92, from y = -0.475 to y = 0.445)
    const shaft = new THREE.BoxGeometry(postThickness, 0.92, postThickness);
    shaft.translate(px, -0.015, 0);
    postGeos.push(shaft);

    // Base plinth / foot trim
    const base = new THREE.BoxGeometry(postThickness * 1.2, 0.04, postThickness * 1.2);
    base.translate(px, -0.455, 0);
    postGeos.push(base);

    // Neck collar band
    const collar = new THREE.BoxGeometry(postThickness * 1.15, 0.02, postThickness * 1.15);
    collar.translate(px, 0.40, 0);
    postGeos.push(collar);

    // Cap base molding
    const capBase = new THREE.BoxGeometry(postThickness * 1.3, 0.025, postThickness * 1.3);
    capBase.translate(px, 0.445, 0);
    postGeos.push(capBase);

    // Pyramid diamond finial cap atop post (4-sided pyramid)
    const capTop = new THREE.CylinderGeometry(0, postThickness * 0.92, 0.07, 4);
    capTop.rotateY(Math.PI / 4); // Align pyramid faces squarely with post sides
    capTop.translate(px, 0.49, 0);
    postGeos.push(capTop);
  }

  // 2. Horizontal support crossrails (spanning between inner faces of posts, length ~0.84m)
  const railLength = 1.0 - postThickness * 2; // 0.84m
  const railH = 0.04;
  const railD = 0.034;
  const railZ = -0.014;

  const topRail = new THREE.BoxGeometry(railLength, railH, railD);
  topRail.translate(0, 0.18, railZ);
  whiteGeos.push(topRail);

  const botRail = new THREE.BoxGeometry(railLength, railH, railD);
  botRail.translate(0, -0.22, railZ);
  whiteGeos.push(botRail);

  // 3. Four vertical pickets with pointed spearhead tips (fully indexed BufferGeometries)
  const picketX = [-0.315, -0.105, 0.105, 0.315];
  const pw = 0.072;
  const pd = 0.022;
  const bodyH = 0.64;
  const tipH = 0.07; // Pointed spearhead tip

  for (const px of picketX) {
    // Picket body shaft (from y = -0.355 to y = 0.285)
    const body = new THREE.BoxGeometry(pw, bodyH, pd);
    body.translate(px, -0.035, 0.012);
    whiteGeos.push(body);

    // Spearhead 4-sided pointed tip atop picket
    const tip = new THREE.CylinderGeometry(0, pw / Math.SQRT2, tipH, 4);
    tip.rotateY(Math.PI / 4);
    tip.scale(1, 1, pd / pw);
    tip.translate(px, 0.285 + tipH / 2, 0.012);
    whiteGeos.push(tip);

    // Decorative bolt rivets at rail intersections
    for (const py of [0.18, -0.22]) {
      const bolt = new THREE.CylinderGeometry(0.005, 0.005, 0.004, 8);
      bolt.rotateX(Math.PI / 2);
      bolt.translate(px, py, 0.025);
      hardwareGeos.push(bolt);
    }
  }

  const mergedWhite = mergeGeometries(whiteGeos)!;
  whiteGeos.forEach((g) => g.dispose());

  const mergedPost = mergeGeometries(postGeos)!;
  postGeos.forEach((g) => g.dispose());

  const mergedHardware = mergeGeometries(hardwareGeos)!;
  hardwareGeos.forEach((g) => g.dispose());

  const finalGeo = mergeGeometries([mergedWhite, mergedPost, mergedHardware], true)!;
  mergedWhite.dispose();
  mergedPost.dispose();
  mergedHardware.dispose();

  return {
    geometry: finalGeo,
    materials: [BUILDING_MATERIALS.whiteWood, BUILDING_MATERIALS.whiteWoodPost, BUILDING_MATERIALS.fenceHardware],
    boundingBox: new THREE.Box3(),
  };
}

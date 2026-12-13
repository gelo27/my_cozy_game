import * as THREE from 'three';
import { createNorseWoodTexture, createChiseledStoneTexture, createCheckerWallTexture, createCheckerPillarTexture, createRusticatedQuoinTexture, createWhitePaintedWoodTexture, createMahoganyWoodTexture, createCharcoalWoodTexture, createCreamWoodTexture } from './BuildingTextures';
import { createGlassMaterial } from '../../scene/GlassMatcap';
import { createRoofSurfaceMaterial, getRoofShingleMaterial, PROCEDURAL_ROOF_MATERIALS } from '../ProceduralRoofSystem';
import { garlandFacadeMaterial } from '../GarlandFacadeLight';
import { createStairOakTexture } from '../textures/FloorTextures';
import { compileRoofRunoff } from '../RoofRunoff';

const thatchPanelTexture = getRoofShingleMaterial('thatch').map!.clone();
thatchPanelTexture.repeat.set(2, 2);
const thatchPanel = createRoofSurfaceMaterial({ map: thatchPanelTexture });
thatchPanel.onBeforeCompile = compileRoofRunoff;
const stairOak = createStairOakTexture();

// Cached shared materials
export const BUILDING_MATERIALS = {
  stairOak: new THREE.MeshLambertMaterial({
    map: stairOak.texture,
    normalMap: stairOak.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
  }),
  whiteWood: new THREE.MeshLambertMaterial({
    map: createWhitePaintedWoodTexture(),
    color: 0xffffff,
    }),
  woodWhiteDoor: new THREE.MeshLambertMaterial({
    map: createWhitePaintedWoodTexture(),
    color: 0xffffff,
    }),
  woodMahogany: new THREE.MeshLambertMaterial({
    map: createMahoganyWoodTexture(),
    }),
  woodCharcoal: new THREE.MeshLambertMaterial({
    map: createCharcoalWoodTexture(),
    }),
  woodCream: new THREE.MeshLambertMaterial({
    map: createCreamWoodTexture(),
    }),
  brassHardware: new THREE.MeshLambertMaterial({
    color: 0xd4af37,
    }),
  bronzeHardware: new THREE.MeshLambertMaterial({
    color: 0x242426,
    }),
  whiteWoodPost: new THREE.MeshLambertMaterial({
    map: createWhitePaintedWoodTexture(),
    color: 0xf8fafc,
    }),
  fenceHardware: new THREE.MeshLambertMaterial({
    color: 0x94a3b8,
    }),
  rusticatedStone: new THREE.MeshLambertMaterial({
    map: createRusticatedQuoinTexture(),
    }),
  pillarChecker: new THREE.MeshLambertMaterial({
    map: createCheckerPillarTexture(),
    }),
  wallChecker: new THREE.MeshLambertMaterial({
    map: createCheckerWallTexture(),
    }),
  windowFrame: new THREE.MeshLambertMaterial({ color: 0xffffff }),
  // Glass is matcap-shaded (no per-light work): see createGlassMatcap / setGlassLight
  windowGlass: createGlassMaterial({ color: 0xa9cff5, opacity: 0.5, dither: 'near', rain: true, frost: 'pane' }),
  wood: new THREE.MeshLambertMaterial({
    map: createNorseWoodTexture(),
    }),
  woodDark: new THREE.MeshLambertMaterial({
    color: 0x4a2e18,
    }),
  stone: new THREE.MeshLambertMaterial({
    map: createChiseledStoneTexture(),
    }),
  roof: garlandFacadeMaterial(thatchPanel),
  thatchRoofTrim: garlandFacadeMaterial(createRoofSurfaceMaterial({ color: 0x4a2e18 })),
  // Greenhouse: oak glazing frame + clear glass (double-sided so it reads from inside)
  greenhouseFrame: new THREE.MeshLambertMaterial({
    color: 0x9a6a3e, // warm oak: the greenhouse is timber-framed
  }),
  greenhouseGlass: createGlassMaterial({ color: 0xe4f5f6, opacity: 0.32, side: THREE.DoubleSide, dither: 'near', rain: true, frost: 'greenhouse' }),
  roofHeartopia: PROCEDURAL_ROOF_MATERIALS.heartopiaShingle,
  roofTrim: PROCEDURAL_ROOF_MATERIALS.woodTrim,
  roofGableWall: PROCEDURAL_ROOF_MATERIALS.gableWall,
  roofTerracotta: PROCEDURAL_ROOF_MATERIALS.terracotta,
  roofSlate: PROCEDURAL_ROOF_MATERIALS.slate,
  // Ghost preview materials
  ghostValid: new THREE.MeshLambertMaterial({
    color: 0x22c55e, // Emerald green
    transparent: true,
    opacity: 0.55,
    emissive: 0x15803d,
    emissiveIntensity: 0.4,
    depthWrite: false,
  }),
  ghostInvalid: new THREE.MeshLambertMaterial({
    color: 0xef4444, // Red
    transparent: true,
    opacity: 0.55,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.4,
    depthWrite: false,
  }),
  ghostWarning: new THREE.MeshLambertMaterial({
    color: 0xf59e0b, // Amber
    transparent: true,
    opacity: 0.55,
    emissive: 0xd97706,
    emissiveIntensity: 0.35,
    depthWrite: false,
  }),
  socketMarker: new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    wireframe: false,
  }),
};

/**
 * Glass LOD for every glazed building piece (windows, glazed doors, greenhouse panels and roofs),
 * split over two complementary materials drawn on the same glass geometry:
 * - the near material (transparent pass): clear, alpha-blended glass up close;
 * - its far twin (opaque pass, writes depth): solid glass colour far away.
 * Between GLASS_DITHER_NEAR and GLASS_DITHER_FAR metres a 4x4 Bayer screen-door pattern hands
 * pixels from one to the other, so the switch never pops. Beyond the far distance the blended
 * material discards everything: distant glass costs no blending/overdraw and sorts correctly.
 */
/** Greenhouse glass from afar: the reflection over the green interior, opaque. */
export const GREENHOUSE_GLASS_FAR = createGlassMaterial({ color: 0xc4dcd8, side: THREE.DoubleSide, dither: 'far', frost: 'distant' });
/** Window / door glass seen from afar: the blue-grey the tinted pane reads as over a dark room. */
export const WINDOW_GLASS_FAR = createGlassMaterial({ color: 0x93b4cc, dither: 'far', frost: 'distant' });
/** Dormer window panes: the far window glass at every distance (opaque, no dither hand-over). */
export const DORMER_GLASS = createGlassMaterial({ color: 0x93b4cc, frost: 'distant' });

/** Warm lamp light seen through a pane at night, full strength (the levels scale it). */
export const WINDOW_GLOW_COLOR = new THREE.Color(1.0, 0.62, 0.26);
export const WINDOW_GLOW_STEP = 0.3;

/**
 * Window / door glass by how lit the room behind it is: [unlit, dim, bright]. The lit ones differ
 * only in a uniform, so they share the unlit glass's shader programs; a pane swaps material only
 * when its room's light changes (see WindowGlow).
 */
export const WINDOW_GLASS_LEVELS = {
  near: [
    BUILDING_MATERIALS.windowGlass,
    createGlassMaterial({ color: 0xa9cff5, opacity: 0.5, dither: 'near', rain: true, frost: 'pane', glow: WINDOW_GLOW_COLOR.clone().multiplyScalar(WINDOW_GLOW_STEP) }),
    createGlassMaterial({ color: 0xa9cff5, opacity: 0.5, dither: 'near', rain: true, frost: 'pane', glow: WINDOW_GLOW_COLOR.clone().multiplyScalar(2 * WINDOW_GLOW_STEP) }),
  ],
  far: [
    WINDOW_GLASS_FAR,
    createGlassMaterial({ color: 0x93b4cc, dither: 'far', frost: 'distant', glow: WINDOW_GLOW_COLOR.clone().multiplyScalar(WINDOW_GLOW_STEP) }),
    createGlassMaterial({ color: 0x93b4cc, dither: 'far', frost: 'distant', glow: WINDOW_GLOW_COLOR.clone().multiplyScalar(2 * WINDOW_GLOW_STEP) }),
  ],
};

/** Near (blended) glass material -> its opaque far twin. */
const FAR_GLASS = new Map<THREE.Material, THREE.Material>([
  [BUILDING_MATERIALS.greenhouseGlass, GREENHOUSE_GLASS_FAR],
  [BUILDING_MATERIALS.windowGlass, WINDOW_GLASS_FAR],
]);

/** Which half of the near/far glass hand-over a material draws (null: not dithered glass). */
const GLASS_LOD = new Map<THREE.Material, 'near' | 'far'>();
for (const m of [BUILDING_MATERIALS.greenhouseGlass, ...WINDOW_GLASS_LEVELS.near]) GLASS_LOD.set(m, 'near');
for (const m of [GREENHOUSE_GLASS_FAR, ...WINDOW_GLASS_LEVELS.far]) GLASS_LOD.set(m, 'far');

/**
 * 'near': the blended glass, which draws nothing past GLASS_DITHER_FAR; 'far': its opaque twin,
 * which draws nothing closer than GLASS_DITHER_NEAR. Batches hide the half that would only discard.
 */
export function glassLodOf(material: THREE.Material): 'near' | 'far' | null {
  return GLASS_LOD.get(material) ?? null;
}

/** Skips a geometry group (three.js does not draw groups whose material is invisible). */
const SKIP_GROUP = new THREE.MeshBasicMaterial({ visible: false });
export const farGlassTwinOf = new WeakMap<THREE.Mesh, THREE.Mesh>();

/**
 * Gives every mesh that uses a near glass material a twin on the same geometry that draws only
 * the glass groups with the far (opaque) material. Twins share geometry, so roof resizes that swap
 * `geometry` must update all meshes of the piece. No-op for pieces without glass.
 */
export function addFarGlassTwins(root: THREE.Object3D): void {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.name === 'farGlassTwin') return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.some((x) => FAR_GLASS.has(x))) meshes.push(m);
  });
  for (const m of meshes) {
    const twinMat = Array.isArray(m.material)
      ? m.material.map((x) => FAR_GLASS.get(x) ?? SKIP_GROUP)
      : FAR_GLASS.get(m.material)!;
    const twin = new THREE.Mesh(m.geometry, twinMat);
    twin.name = 'farGlassTwin';
    twin.position.copy(m.position);
    twin.quaternion.copy(m.quaternion);
    twin.scale.copy(m.scale);
    twin.matrixAutoUpdate = m.matrixAutoUpdate;
    twin.updateMatrix();
    m.parent!.add(twin);
    farGlassTwinOf.set(m, twin);
  }
}


import { STORAGE_CHEST, STORAGE_CHEST_SPOT } from '../npc/FarmStorage';
import * as THREE from 'three';
import streetLamp from './assets/street-lamp.json';
import { PineGarlands, pineGarlandPhase } from './PineGarlands';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { TerrainSystem } from './TerrainSystem';
import { WORLD_HALF, isMobileDevice, worldSettings } from './WorldSettings';
import { riverWorld } from './rivers/RiverWorld';
import { coastRadius, fbm } from './IslandGenerator';
import { TerrainTileType } from '../terrain/types/TerrainTypes';
import { withBark } from './BarkTexture';
import { BUSH_MATERIAL, CAP_TREE_MATERIAL, CROWN_LOD_MATERIAL, TREE_MATERIAL, TreeLods, foliageMaterialOf, getTreeLods, loadTreeModels, rebuildTreeLeaves, stepTreeWind } from './TreeModels';
import { getTreeBillboard, TREE_BILLBOARD_MATERIAL } from './TreeBillboards';
import { HEDGE_HEIGHT, HEDGE_TILE, HEDGE_TYPE } from './Hedge';
import { HEDGE_CORNERS, HEDGE_DIRECTIONS, hedgeLods, loadHedgeShapes, resetHedgeLeaves } from './HedgeModels';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { vegetationRevision, vegetationSettings as veg } from './VegetationSettings';
import { BUSH_FADE_RANGE, FadeRange, TREE_FADE_RANGE, acquireDistanceDither, acquireDither, acquireInstancedDither } from './LodDither';
import { LodInstances } from './LodInstances';
import { withSnowCover } from './SnowCover';
import { buildDecorRockLods } from './RockModels';
import { createGeneratedRockMaterial } from './GeneratedRockMaterial';
import { buildGeneratedRock, isGeneratedRockType, MAX_GENERATED_ROCKS, setGeneratedRockSurface, type GeneratedRockModel, type GeneratedRockParams, type GeneratedRockSave, type GeneratedRockSurface } from './GeneratedRocks';
import { COLLISION_GROUPS } from '../config/constants';
import { userSettings } from '../config/userSettings';
import { FLOWER_MATERIAL, loadFlowerModels, loadFlowerSpecies } from './FlowerModels';
import { flowerBillboardMaterial, loadFlowerBillboard, loadFlowerSpeciesBillboards } from './FlowerBillboards';
import { FLOWER_SPECIES, FLOWER_TYPES, TULIP_TYPE, WILD_FLOWER_TYPE, isFlowerType, speciesType, wildFlowerType } from './FlowerSpecies';
import { COUCH_GRASS_MATERIAL, loadCouchGrassModel } from './CouchGrassModel';
import { withVertexLightingQuality } from './VertexLightingQuality';
import { ALGAE, CHAIN_SPECIES, ChainField, ChainKind, LILY } from './AlgaeChains';
import { WebField, WebParams, clampWeb, webPreviewGeometry } from './SpiderWebs';

/**
 * Props are batched per type AND per square cell, so whole cells get culled. Far-seen types (trees,
 * boulders) use big cells for fewer draw calls; small things use small cells for tighter culling.
 */
const CELL_SMALL = 64;
const CELL_BIG = 128;
const CELL_FADE = 32;
/** Phones draw props a bit less far (the fog is thick there anyway). */
const VIEW_SCALE = isMobileDevice() ? 0.75 : 1;
/** How far each type stays drawn (m); small things vanish first. Default for the rest: 160. */
const FLOWER_VIEW_DIST = 75;
const FLOWER_FADE_BAND = 16;
const forFlowers = (value: number): Record<string, number> => Object.fromEntries(FLOWER_TYPES.map((type) => [type, value]));
const VIEW_DIST: Record<string, number> = {
  tree_pine: 240,
  tree_round: 240,
  tree_maple: 240,
  tree_birch: 240,
  rock_big: 200,
  bush: 130,
  [HEDGE_TYPE]: 130,
  rock_small: 95,
  ...forFlowers(FLOWER_VIEW_DIST),
  couch_grass: 65,
};
/**
 * Types that dissolve (dithered, per instance) over the last this-many metres of their draw
 * distance instead of popping out cell by cell.
 */
const FADE_BAND: Record<string, number> = { ...forFlowers(FLOWER_FADE_BAND), couch_grass: 12 };
/**
 * Trees and bushes (LOD types) dissolve over the last this-many metres of their draw distance: the
 * farthest LOD's list of a cell wears the distance dither while the cell reaches into the band.
 */
const LOD_FADE_BAND: Record<string, number> = { tree_pine: 40, tree_round: 40, tree_maple: 40, tree_birch: 40, bush: 18, [HEDGE_TYPE]: 18, ...forFlowers(FLOWER_FADE_BAND) };
const lodFadeRange = (type: string): FadeRange => (type === 'bush' || type === HEDGE_TYPE ? BUSH_FADE_RANGE : TREE_FADE_RANGE);
/**
 * Distances (from the camera, per tree) where a tree steps down to its next LOD (the trees pack
 * has 3); a few metres of hysteresis keep a tree from flickering between two levels at a boundary.
 */
const LOD_DISTS = isMobileDevice() ? [30, 75] : [40, 100];
const FLOWER_LOD_DISTS = isMobileDevice() ? [18] : [27];
const FLOWER_LOD_HYSTERESIS = 2;
/**
 * Types whose near LOD differs a lot from the next one (oak leaves, pine needles, bush leaves)
 * keep it farther; these, the hysteresis and the crossfade time come live from the vegetation
 * panel (VegetationSettings).
 */
const lodDists = (type: string, out: number[]): number[] => {
  if (isFlowerType(type)) return FLOWER_LOD_DISTS;
  const rock = ROCK_LOD_DISTS[isGeneratedRockType(type) ? 'rock_big' : type];
  if (rock) return rock;
  if (type === 'tree_round' || type === 'tree_maple' || type === 'tree_birch') out[0] = veg.oakNearDist;
  else if (type === 'tree_pine') out[0] = veg.pineNearDist;
  else if (type === 'bush' || type === HEDGE_TYPE) out[0] = veg.bushNearDist;
  else return LOD_DISTS;
  out[1] = Math.max(out[0] + 1, veg.treeFarDist);
  return out;
};
const DISTS_SCRATCH = [0, 0];
/** Decorative rocks (procedural, RockModels): where they step down to LOD1 and LOD2 (m). */
const MOBILE = isMobileDevice();
/**
 * Phones: pebbles keep only their two coarse LODs (two lists per cell, not three), rocks sit in big
 * cells and switch LOD at once (no crossfade: no dither program, no extra fading lists).
 */
const ROCK_LOD_DISTS: Record<string, number[]> = MOBILE
  ? { rock_small: [24], rock_big: [22, 56] }
  : { rock_small: [14, 35], rock_big: [28, 75] };
const isDecorRock = (type: string): boolean => type === 'rock_small' || type === 'rock_big' || isGeneratedRockType(type);
/** How often (s) trees re-pick their LOD, and how far (m) the camera must move for it. */
const LOD_PASS_SECONDS = 0.15;
const LOD_PASS_MOVE = 0.5;
/** Rebuild leaves this long after the leaf sliders stop moving (ms). */
const LEAF_REBUILD_DELAY = 300;
/**
 * Bump when the generated forests change, so older saves get the change once: 1 denser forests,
 * 2 trees thinned where they stood too close together.
 */
export const FOREST_VERSION = 2;

/** Every tree prop type (the trees pack's pine and oak, and the maple and birch made from the oak). */
export const TREE_TYPES: ReadonlySet<string> = new Set(['tree_pine', 'tree_round', 'tree_maple', 'tree_birch']);
/**
 * Room (m, at scale 1) generated props keep around them: about the crown radius for trees. Two
 * props stand at least ROOM_SHARE of their summed rooms apart (crowns may touch, not merge).
 */
const ROOM: Record<string, number> = { tree_pine: 1.9, tree_round: 2.1, tree_maple: 1.9, tree_birch: 1.4, bush: 0.7, rock_big: 1.3, rock_small: 0.5 };
const ROOM_SHARE = 0.8;
const ROOM_MAX = 2.1 * 1.35;

export type PropCategory = 'nature' | 'decor' | 'farm' | 'stations' | 'objects';

export interface PropDef {
  id: string;
  name: string;
  icon: string; // lucide icon name, resolved by the editor UI
  category: PropCategory;
  /** Collider: cylinder [radius, height] or box [w, h, d]; none when walk-through. */
  collider?: { kind: 'cyl'; r: number; h: number } | { kind: 'box'; w: number; h: number; d: number };
  build: (b: PropBuilder) => void;
  /**
   * Chain props (algae, water lilies): drawn by their ChainField from welded chain links instead
   * of the instanced batches; each instance has its own link count (`PropInstance.length`).
   */
  chain?: ChainKind;
  /** Spider webs: simulated threads drawn by WebField; each instance has its own `web` params. */
  web?: true;
}

export interface PropInstance {
  id: number;
  type: string;
  position: THREE.Vector3;
  rotationY: number;
  scale: number;
  /** Keep the prop glued to the terrain when heights change. */
  grounded: boolean;
  /** Chain props: number of links. */
  length?: number;
  /** Algae: own root and top colours (sRGB hex); none = the developer panel's. */
  colors?: [number, number];
  /** Water lily: what caps the stem (0 / none = a leaf, 1 = a flower). */
  head?: number;
  /** Spider web: its shape and strength. */
  web?: WebParams;
  /** Frameless spider web: where its radials anchor (local x, y, z per radial), found once. */
  webAnchors?: number[];
  /** Rock or spider web tilt about X and Z, in YXZ Euler order. */
  tilt?: [number, number];
  pineGarland?: boolean;
  /** A wild meadow flower: saved as WILD_FLOWER_TYPE, not as the species it shows. */
  wild?: boolean;
}

export interface PropSaveData {
  type: string;
  p: [number, number, number];
  r: number;
  s: number;
  g?: boolean;
  /** Chain props: number of links. */
  n?: number;
  /** Algae: own root and top colours. */
  c?: [number, number];
  /** Water lily head (1 = flower). */
  hd?: number;
  /** Spider web params. */
  w?: WebParams;
  /** Frameless spider web anchors. */
  wa?: number[];
  /** Rock or spider web tilt (x, z). */
  t?: [number, number];
  pineGarland?: boolean;
}

// ------------------------------------------------------------------ shared materials

const M = {
  bark: withBark(new THREE.MeshLambertMaterial({ color: 0x6b4426 })),
  pine: withSnowCover(new THREE.MeshLambertMaterial({ color: 0x2f6b3a })),
  leaf: withSnowCover(new THREE.MeshLambertMaterial({ color: 0x4f9a3c })),
  mapleLeaf: withSnowCover(new THREE.MeshLambertMaterial({ color: 0xe8861e })),
  birchLeaf: withSnowCover(new THREE.MeshLambertMaterial({ color: 0xa8cc48 })),
  birchBark: withBark(new THREE.MeshLambertMaterial({ color: 0xe6e1d4 })),
  bush: withSnowCover(new THREE.MeshLambertMaterial({ color: 0x3f8a3a })),
  rock: withSnowCover(new THREE.MeshLambertMaterial({ color: 0x8a8580, flatShading: true })),
  wood: new THREE.MeshLambertMaterial({ color: 0xa87444 }),
  darkWood: new THREE.MeshLambertMaterial({ color: 0x6e4a2c }),
  metal: new THREE.MeshLambertMaterial({ color: 0x3c4148 }),
  enamel: new THREE.MeshLambertMaterial({ color: 0x1b4235 }),
  stone: new THREE.MeshLambertMaterial({ color: 0x9b958c }),
  lamp: new THREE.MeshLambertMaterial({ color: 0xffedbc, emissive: 0xffedbc, emissiveIntensity: 0 }),
  fire: new THREE.MeshBasicMaterial({ color: 0xff8a2a }),
  hay: new THREE.MeshLambertMaterial({ color: 0xe0c060 }),
  water: new THREE.MeshLambertMaterial({ color: 0x3fa7c9 }),
  red: new THREE.MeshLambertMaterial({ color: 0xd9534f }),
  white: new THREE.MeshLambertMaterial({ color: 0xf3efe6 }),
  petalPink: new THREE.MeshLambertMaterial({ color: 0xf48fb1 }),
  petalYellow: new THREE.MeshLambertMaterial({ color: 0xffd54f }),
};

const WHITE = new THREE.Color(1, 1, 1);
const VERTEX_COLOR_MAT = withVertexLightingQuality(new THREE.MeshLambertMaterial({ vertexColors: true }));

/** Faceted procedural stone for the decorative rocks (built once per type, three LODs). */
const ROCK_MATERIAL = withSnowCover(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
const decorRockLods = new Map<string, THREE.BufferGeometry[]>();
function getDecorRockLods(type: string): THREE.BufferGeometry[] | null {
  if (type !== 'rock_small' && type !== 'rock_big') return null;
  let lods = decorRockLods.get(type);
  if (!lods) {
    lods = buildDecorRockLods(type);
    if (MOBILE && type === 'rock_small') lods.shift()?.dispose();
    decorRockLods.set(type, lods);
  }
  return lods;
}

/** Self-lit materials the night lighting drives (bulbs brighten at dusk, fire flickers). */
export const PROP_GLOW_MATERIALS = { lamp: M.lamp, fire: M.fire };

/** Collects primitives per material, then merges into one geometry with one group per material. */
export class PropBuilder {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  private add(mat: THREE.Material, g: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0): void {
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(g.index ? g.toNonIndexed() : g);
  }
  triangles(mat: THREE.Material, model: { positions: number[]; normals: number[] }, indices: number[]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(model.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(model.normals, 3));
    this.add(mat, g.setIndex(indices), 0, 0, 0);
  }
  box(mat: THREE.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0) {
    this.add(mat, new THREE.BoxGeometry(w, h, d), x, y, z, ry);
  }
  hedge(mat: THREE.Material) {
    this.add(mat, new RoundedBoxGeometry(HEDGE_TILE, HEDGE_HEIGHT, HEDGE_TILE, 2, 0.22), 0, HEDGE_HEIGHT / 2, 0);
  }
  cyl(mat: THREE.Material, rt: number, rb: number, h: number, x = 0, y = 0, z = 0, seg = 8) {
    this.add(mat, new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z);
  }
  cone(mat: THREE.Material, r: number, h: number, x = 0, y = 0, z = 0, seg = 8) {
    this.add(mat, new THREE.ConeGeometry(r, h, seg), x, y, z);
  }
  ball(mat: THREE.Material, r: number, x = 0, y = 0, z = 0, detail = 1) {
    this.add(mat, new THREE.IcosahedronGeometry(r, detail), x, y, z);
  }
  rock(mat: THREE.Material, r: number, x = 0, y = 0, z = 0, sy = 0.7) {
    const g = new THREE.DodecahedronGeometry(r, 0);
    g.scale(1, sy, 0.85);
    this.add(mat, g, x, y, z);
  }
  /**
   * Plain smooth Lambert parts are baked into vertex colours and share one material, so most props
   * (trees, bushes) are a single draw call per batch; special materials keep their own group.
   */
  build(): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
    const materials: THREE.Material[] = [];
    const merged: THREE.BufferGeometry[] = [];
    const baked: THREE.BufferGeometry[] = [];
    for (const [mat, list] of this.parts) {
      const lambert = mat as THREE.MeshLambertMaterial;
      const bake = lambert.isMeshLambertMaterial && !lambert.emissive.getHex() && !lambert.flatShading && !lambert.map && !lambert.transparent;
      const color = bake ? lambert.color : WHITE;
      for (const g of list) {
        g.deleteAttribute('uv');
        const n = g.getAttribute('position').count;
        const c = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      }
      if (bake) {
        baked.push(...list);
        continue;
      }
      merged.push(mergeGeometries(list)!);
      list.forEach((g) => g.dispose());
      materials.push(mat);
    }
    if (baked.length) {
      merged.push(mergeGeometries(baked)!);
      baked.forEach((g) => g.dispose());
      materials.push(VERTEX_COLOR_MAT);
    }
    const geometry = mergeGeometries(merged, true)!;
    merged.forEach((g) => g.dispose());
    geometry.computeBoundingSphere();
    return { geometry, materials };
  }
}

// ------------------------------------------------------------------ catalog (all props sit on y=0)

/** Stands in for a flower until its model has loaded (or for good, if that fails). */
const buildFlowerStandIn = (b: PropBuilder): void => {
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const r = 0.15 + (i % 3) * 0.15;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    b.cyl(M.leaf, 0.015, 0.015, 0.3, x, 0.15, z, 4);
    b.ball(i % 2 ? M.petalPink : M.petalYellow, 0.07, x, 0.32, z, 0);
  }
};

export const PROP_DEFS: PropDef[] = [
  {
    id: 'tree_pine', name: 'Ялина', icon: 'TreePine', category: 'nature',
    collider: { kind: 'cyl', r: 0.5, h: 3 },
    build: (b) => {
      b.cyl(M.bark, 0.18, 0.28, 1.6, 0, 0.8, 0, 6);
      b.cone(M.pine, 1.6, 2.2, 0, 2.2, 0);
      b.cone(M.pine, 1.25, 1.9, 0, 3.2, 0);
      b.cone(M.pine, 0.85, 1.5, 0, 4.1, 0);
    },
  },
  {
    id: 'tree_round', name: 'Дуб', icon: 'TreeDeciduous', category: 'nature',
    collider: { kind: 'cyl', r: 0.78, h: 3 },
    build: (b) => {
      b.cyl(M.bark, 0.22, 0.32, 2.2, 0, 1.1, 0, 6);
      b.ball(M.leaf, 1.5, 0, 3.1, 0);
      b.ball(M.leaf, 1.0, 0.9, 2.7, 0.4);
      b.ball(M.leaf, 1.0, -0.8, 2.8, -0.5);
    },
  },
  {
    // Made from the oak model (DerivedTrees): taller crown, maple leaves in orange and yellow
    id: 'tree_maple', name: 'Клен', icon: 'TreeDeciduous', category: 'nature',
    collider: { kind: 'cyl', r: 0.68, h: 3 },
    build: (b) => {
      b.cyl(M.bark, 0.2, 0.29, 2.4, 0, 1.2, 0, 6);
      b.ball(M.mapleLeaf, 1.35, 0, 3.6, 0);
      b.ball(M.mapleLeaf, 0.95, 0.75, 3.0, 0.35);
      b.ball(M.mapleLeaf, 0.95, -0.7, 3.2, -0.4);
    },
  },
  {
    // Made from the oak model (DerivedTrees): slim white trunk, small tall crown, yellow-green leaves
    id: 'tree_birch', name: 'Береза', icon: 'TreeDeciduous', category: 'nature',
    collider: { kind: 'cyl', r: 0.4, h: 3 },
    build: (b) => {
      b.cyl(M.birchBark, 0.11, 0.17, 3.0, 0, 1.5, 0, 6);
      b.ball(M.birchLeaf, 1.0, 0, 4.0, 0);
      b.ball(M.birchLeaf, 0.7, 0.5, 3.4, 0.25);
      b.ball(M.birchLeaf, 0.7, -0.45, 3.6, -0.3);
    },
  },
  {
    id: 'bush', name: 'Кущ', icon: 'Sprout', category: 'nature',
    build: (b) => {
      // One sphere; the leaf scales (TreeModels) give it its outline once the models are ready
      b.ball(M.bush, 0.62, 0, 0.48, 0);
    },
  },
  {
    id: HEDGE_TYPE, name: 'Декоративний кущ', icon: 'Sprout', category: 'nature',
    build: (b) => b.hedge(M.bush),
  },
  {
    id: 'rock_small', name: 'Камінець', icon: 'Gem', category: 'nature',
    build: (b) => {
      b.rock(M.rock, 0.35, 0, 0.18, 0);
      b.rock(M.rock, 0.22, 0.35, 0.1, 0.15);
    },
  },
  {
    id: 'rock_big', name: 'Валун', icon: 'Mountain', category: 'nature',
    collider: { kind: 'cyl', r: 1.0, h: 1.4 },
    build: (b) => {
      b.rock(M.rock, 1.1, 0, 0.6, 0);
      b.rock(M.rock, 0.6, 0.9, 0.3, 0.4);
    },
  },
  { id: TULIP_TYPE, name: 'Тюльпани', icon: 'Flower2', category: 'nature', build: buildFlowerStandIn },
  ...FLOWER_SPECIES.map(({ id, name }): PropDef => ({
    id: speciesType(id), name, icon: 'Flower2', category: 'nature', build: buildFlowerStandIn,
  })),
  {
    id: 'couch_grass', name: 'Пирій повзучий', icon: 'Sprout', category: 'nature',
    build: (b) => {
      b.cone(M.leaf, 0.14, 0.65, -0.14, 0.325, 0);
      b.cone(M.leaf, 0.12, 0.9, 0.12, 0.45, 0.09);
    },
  },
  {
    // Algae stalk: chain links from algae_chain.glb with a top; built by AlgaeField (underwater)
    id: 'algae', name: 'Водорість', icon: 'Waves', category: 'nature', chain: 'algae',
    build: (b) => b.cyl(M.leaf, 0.02, 0.02, 1.5, 0, 0.75, 0, 5),
  },
  {
    // Water lily: a stiff stem of chain links from water_lily.glb under a leaf or a flower that
    // floats flat on the surface when the stem reaches it; built by the lily ChainField
    id: 'water_lily', name: 'Латаття', icon: 'Flower2', category: 'nature', chain: 'lily',
    build: (b) => b.cyl(M.leaf, 0.02, 0.02, 1.5, 0, 0.75, 0, 5),
  },
  {
    // Spider web anchored to the walls around it: threads simulated by WebField (build is unused)
    id: 'spider_web', name: 'Павутина', icon: 'Bug', category: 'objects', web: true,
    build: (b) => {
      b.cyl(M.bark, 0.05, 0.06, 2.5, -1.1, 1.25, 0, 6);
      b.cyl(M.bark, 0.05, 0.06, 2.5, 1.1, 1.25, 0, 6);
    },
  },
  {
    id: 'stump', name: 'Пень', icon: 'Circle', category: 'nature',
    collider: { kind: 'cyl', r: 0.4, h: 0.5 },
    build: (b) => {
      b.cyl(M.bark, 0.38, 0.45, 0.45, 0, 0.22, 0, 8);
      b.cyl(M.wood, 0.34, 0.34, 0.02, 0, 0.455, 0, 8);
    },
  },
  {
    id: 'fence', name: 'Паркан', icon: 'Fence', category: 'decor',
    collider: { kind: 'box', w: 2, h: 1, d: 0.15 },
    build: (b) => {
      b.box(M.wood, 0.12, 1.0, 0.12, -0.95, 0.5, 0);
      b.box(M.wood, 0.12, 1.0, 0.12, 0.95, 0.5, 0);
      b.box(M.wood, 2.0, 0.1, 0.06, 0, 0.75, 0);
      b.box(M.wood, 2.0, 0.1, 0.06, 0, 0.4, 0);
    },
  },
  {
    id: 'lamp', name: 'Ліхтар', icon: 'Lamp', category: 'decor',
    collider: { kind: 'cyl', r: 0.15, h: 2.4 },
    build: (b) => {
      // Material slots from exports/StreetLamp.blend. Only the panes follow NightLighting.
      b.triangles(M.enamel, streetLamp, streetLamp.frame);
      b.triangles(M.lamp, streetLamp, streetLamp.glass);
    },
  },
  {
    id: 'bench', name: 'Лавка', icon: 'Armchair', category: 'decor',
    collider: { kind: 'box', w: 1.6, h: 0.9, d: 0.6 },
    build: (b) => {
      b.box(M.wood, 1.6, 0.08, 0.45, 0, 0.45, 0);
      b.box(M.wood, 1.6, 0.35, 0.06, 0, 0.75, -0.2);
      for (const x of [-0.7, 0.7]) b.box(M.metal, 0.08, 0.45, 0.4, x, 0.22, 0);
    },
  },
  {
    id: 'crate', name: 'Ящик', icon: 'Box', category: 'decor',
    collider: { kind: 'box', w: 0.8, h: 0.8, d: 0.8 },
    build: (b) => {
      b.box(M.wood, 0.8, 0.8, 0.8, 0, 0.4, 0);
      b.box(M.darkWood, 0.84, 0.08, 0.84, 0, 0.78, 0);
      b.box(M.darkWood, 0.84, 0.08, 0.84, 0, 0.04, 0);
    },
  },
  {
    id: 'hay', name: 'Сіно', icon: 'Wheat', category: 'farm',
    collider: { kind: 'cyl', r: 0.6, h: 1.0 },
    build: (b) => {
      const g = new THREE.CylinderGeometry(0.6, 0.6, 1.1, 12);
      g.rotateZ(Math.PI / 2);
      (b as any).add(M.hay, g, 0, 0.6, 0);
    },
  },
  {
    id: 'well', name: 'Криниця', icon: 'Droplets', category: 'farm',
    collider: { kind: 'cyl', r: 0.9, h: 1.0 },
    build: (b) => {
      b.cyl(M.stone, 0.85, 0.9, 0.8, 0, 0.4, 0, 10);
      b.cyl(M.water, 0.7, 0.7, 0.05, 0, 0.75, 0, 10);
      for (const x of [-0.75, 0.75]) b.box(M.darkWood, 0.12, 1.6, 0.12, x, 1.2, 0);
      b.cone(M.red, 1.15, 0.6, 0, 2.25, 0, 4);
    },
  },
  {
    id: 'campfire', name: 'Багаття', icon: 'Flame', category: 'stations',
    build: (b) => {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        b.rock(M.rock, 0.16, Math.cos(a) * 0.55, 0.08, Math.sin(a) * 0.55);
      }
      for (let i = 0; i < 3; i++) b.box(M.darkWood, 0.8, 0.1, 0.1, 0, 0.12, 0, (i * Math.PI) / 3);
      // Glowing coals; the flame itself is a shader (FlameField, fed by the night lighting)
      b.cone(M.fire, 0.24, 0.16, 0, 0.2, 0, 6);
    },
  },
  {
    // Hand quern: two stacked millstones on a low stone plinth, with a wooden crank handle
    id: 'millstone', name: 'Жорна', icon: 'Wheat', category: 'stations',
    collider: { kind: 'cyl', r: 0.75, h: 0.9 },
    build: (b) => {
      b.cyl(M.stone, 0.78, 0.85, 0.35, 0, 0.175, 0, 10);
      b.cyl(M.rock, 0.62, 0.62, 0.2, 0, 0.45, 0, 12);
      b.cyl(M.rock, 0.6, 0.62, 0.2, 0, 0.66, 0, 12);
      b.cyl(M.darkWood, 0.09, 0.09, 0.06, 0, 0.79, 0, 8);
      b.box(M.wood, 0.07, 0.42, 0.07, 0.45, 0.95, 0);
      b.cyl(M.white, 0.5, 0.5, 0.02, 0, 0.36, 0, 12); // flour dusted on the plinth
    },
  },
  {
    // Farm storage chest: workers bring the harvest, wood and stone here and take seeds and meals
    id: 'storage_chest', name: 'Скриня-склад', icon: 'Package', category: 'stations',
    collider: { kind: 'box', w: 1.3, h: 0.85, d: 0.8 },
    build: (b) => {
      b.box(M.wood, 1.2, 0.55, 0.72, 0, 0.3, 0);
      b.box(M.darkWood, 1.26, 0.22, 0.78, 0, 0.68, 0); // lid
      for (const x of [-0.5, 0.5]) b.box(M.metal, 0.07, 0.8, 0.8, x, 0.42, 0); // iron bands
      b.box(M.metal, 0.16, 0.16, 0.05, 0, 0.55, 0.39); // lock plate
      for (const x of [-0.5, 0.5]) for (const z of [-0.3, 0.3]) b.box(M.darkWood, 0.12, 0.06, 0.12, x, 0.03, z); // feet
    },
  },
  {
    id: 'mailbox', name: 'Поштова скринька', icon: 'Mailbox', category: 'decor',
    build: (b) => {
      b.box(M.darkWood, 0.1, 1.0, 0.1, 0, 0.5, 0);
      b.box(M.red, 0.3, 0.25, 0.45, 0, 1.1, 0);
    },
  },
];

export const PROP_DEF_MAP = new Map(PROP_DEFS.map((d) => [d.id, d]));
export const canTiltProp = (type: string): boolean => isDecorRock(type) || !!PROP_DEF_MAP.get(type)?.web;

/** Far versions of the trees (same baked material, ~1/3 of the triangles for the round tree). */
const LOD_BUILDS: Record<string, (b: PropBuilder) => void> = {
  tree_pine: (b) => {
    b.cyl(M.bark, 0.18, 0.28, 1.6, 0, 0.8, 0, 4);
    b.cone(M.pine, 1.6, 2.2, 0, 2.2, 0, 6);
    b.cone(M.pine, 1.25, 1.9, 0, 3.2, 0, 6);
    b.cone(M.pine, 0.85, 1.5, 0, 4.1, 0, 6);
  },
  tree_round: (b) => {
    // Detail-0 icosahedra sit inside their radius: grow them a little to keep the silhouette
    b.cyl(M.bark, 0.22, 0.32, 2.2, 0, 1.1, 0, 4);
    b.ball(M.leaf, 1.62, 0, 3.1, 0, 0);
    b.ball(M.leaf, 1.08, 0.9, 2.7, 0.4, 0);
    b.ball(M.leaf, 1.08, -0.8, 2.8, -0.5, 0);
  },
  tree_maple: (b) => {
    b.cyl(M.bark, 0.2, 0.29, 2.4, 0, 1.2, 0, 4);
    b.ball(M.mapleLeaf, 1.46, 0, 3.6, 0, 0);
    b.ball(M.mapleLeaf, 1.03, 0.75, 3.0, 0.35, 0);
    b.ball(M.mapleLeaf, 1.03, -0.7, 3.2, -0.4, 0);
  },
  tree_birch: (b) => {
    b.cyl(M.birchBark, 0.11, 0.17, 3.0, 0, 1.5, 0, 4);
    b.ball(M.birchLeaf, 1.08, 0, 4.0, 0, 0);
    b.ball(M.birchLeaf, 0.76, 0.5, 3.4, 0.25, 0);
    b.ball(M.birchLeaf, 0.76, -0.45, 3.6, -0.3, 0);
  },
};

/** Where the farm's millstone stands (between the well and the campfire). */
export const MILLSTONE_SPOT = { x: -1.5, z: 13 };

// ------------------------------------------------------------------ system

interface PropBatch {
  def: PropDef;
  hedgeMask?: number;
  mesh: THREE.InstancedMesh;
  ids: number[]; // instance slot -> prop id
  cx: number;
  cz: number;
  size: number;
  viewDist: number;
  /** Shared geometries for LOD types, nearest first. */
  lod: THREE.BufferGeometry[] | null;
  /**
   * LOD types: what is drawn, each tree at its own level (`mesh` then only keeps the instances
   * for picking and is never drawn).
   */
  lods: LodInstances | null;
  /** Camera spot of the last per-tree LOD pass. */
  passX: number;
  passY?: number;
  passZ: number;
  /** Wearing its type's distance-dither materials (the cell reaches into the fade band). */
  fading: boolean;
  hardVisible?: boolean;
}

/**
 * Placeable world props. Each prop type is one InstancedMesh (with a material per merged group)
 * per 64 m cell: a forest of thousands of trees costs a few draw calls, and cells outside the view
 * frustum or beyond the type's draw distance are skipped entirely. The cells double as a spatial
 * index for nearest-prop queries.
 */
export class PropSystem {
  public readonly group = new THREE.Group();
  public readonly pineGarlands = new PineGarlands();
  /** Far sprites of the flower types that have one. */
  private readonly flowerBillboards = new Map<string, THREE.BufferGeometry>();
  private readonly batches = new Map<string, PropBatch>();
  private readonly props = new Map<number, PropInstance>();
  private readonly unbatchedProps = new Set<PropInstance>();
  private readonly batchOf = new Map<number, PropBatch>();
  private readonly editorHidden = new Set<number>();
  public editorTopologyRevision = 0;

  public canHideInEditor(id: number): boolean {
    return this.batchOf.has(id);
  }

  public isEditorProp(id: number): boolean {
    return this.props.has(id) && !this.transient.has(id);
  }

  public setEditorHidden(id: number, hidden: boolean): void {
    const prop = this.props.get(id);
    const batch = this.batchOf.get(id);
    if (!prop || !batch) return;
    if (hidden) this.editorHidden.add(id);
    else this.editorHidden.delete(id);
    this.writeMatrix(batch, this.slotOf.get(id)!, prop);
  }
  private readonly slotOf = new Map<number, number>();
  private readonly bodies = new Map<number, RAPIER.RigidBody>();
  /** Temporary visual pose (chop wobble, fall, regrow) per prop; not saved. */
  /** Props that exist only for this session (stumps of felled trees). */
  private readonly transient = new Set<number>();
  private readonly poses = new Map<number, { axis: THREE.Vector3; angle: number; scale: number }>();
  private nextId = 1;
  private terrainRevision = -1;
  /** Bumped on any add/remove/move so UIs can refresh their lists. */
  public revision = 0;
  public treeMapRevision = 0;
  /**
   * Navigation: solid props added / removed / moved since the navigator last looked (it forgets
   * only the cells around them), and a revision for bulk changes that drop its whole cache.
   */
  public solidRevision = 0;
  private navEdits: { x: number; y: number; z: number; r: number }[] = [];

  private static readonly _m = new THREE.Matrix4();
  private static readonly _q = new THREE.Quaternion();
  private static readonly _euler = new THREE.Euler();
  private static readonly _tilt = new THREE.Quaternion();
  private static readonly _s = new THREE.Vector3();
  private static readonly _up = new THREE.Vector3(0, 1, 0);

  /** Algae chains (props with `chain: 'algae'` defs live here instead of the batches). */
  public readonly algae: ChainField;
  /** Water lilies (`chain: 'lily'`). */
  public readonly lilies: ChainField;
  /** Spider webs (props with `web` defs). */
  public readonly webs: WebField;

  constructor(scene: THREE.Scene, private readonly physics: PhysicsWorld, private readonly terrain: TerrainSystem) {
    this.group.name = 'Props';
    scene.add(this.group);
    this.algae = new ChainField(this.group, ALGAE);
    this.lilies = new ChainField(this.group, LILY);
    this.webs = new WebField(this.group, physics, terrain);
    this.webs.onAnchors = () => this.revision++;
    // Oak and pine come from the trees pack; until it loads (or if it fails) the procedural trees stand in
    void loadTreeModels().then((lods) => lods && this.applyTreeModels(lods));
    void loadHedgeShapes().then(loaded => { if (loaded) this.applyHedgeModels(); });
    // Tulips from the flowers pack replace the procedural flowers (kept if the pack fails)
    void Promise.all([loadFlowerModels(), loadFlowerBillboard()]).then(([clump, billboard]) => {
      if (!clump) return;
      if (billboard) this.flowerBillboards.set(TULIP_TYPE, billboard);
      this.applyModel(TULIP_TYPE, clump, FLOWER_MATERIAL);
    });
    void Promise.all([loadFlowerSpecies(), loadFlowerSpeciesBillboards()]).then(([plants, billboards]) => {
      if (!plants) return;
      billboards?.forEach((card, type) => this.flowerBillboards.set(type, card));
      plants.forEach((plant, type) => this.applyModel(type, plant, FLOWER_MATERIAL));
    });
    void loadCouchGrassModel().then((geometry) => geometry && this.applyModel('couch_grass', geometry, COUCH_GRASS_MATERIAL));
    if (!MOBILE) {
      // Hidden, so the load-time shader prewarm compiles the rocks' LOD crossfade program too
      const geo = getDecorRockLods('rock_big')![2].clone();
      geo.setAttribute('aLodFade', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
      const warm = new THREE.InstancedMesh(geo, [acquireInstancedDither(ROCK_MATERIAL)], 1);
      warm.visible = false;
      warm.name = 'RockDitherPrewarm';
      this.group.add(warm);
    }
  }

  /** Installs a loaded model, including cells already built. */
  private applyModel(type: string, geometry: THREE.BufferGeometry, material: THREE.Material): void {
    const old = this.geometries.get(type);
    this.geometries.set(type, { geometry, materials: [material] });
    this.fadeMaterials.delete(type);
    for (const b of this.batches.values()) {
      if (b.def.id !== type) continue;
      b.lods?.dispose();
      b.mesh.geometry = geometry;
      b.mesh.material = [material];
      b.lod = this.getLod(type, geometry);
      b.lods = this.makeLods(b);
      b.fading = false;
    }
    if (old && old.geometry !== geometry) old.geometry.dispose();
  }

  /** Swaps the trees' geometries (all LODs) to the loaded models, including cells already built. */
  private applyTreeModels(lods: TreeLods): void {
    if (lods.tree_pine) this.pineGarlands.setCrown(lods.tree_pine[0]);
    for (const [type, list] of Object.entries(lods)) {
      this.geometries.set(type, { geometry: list[0], materials: [foliageMaterialOf(type)] });
    }
    for (const b of this.batches.values()) {
      const list = lods[b.def.id];
      if (!list) continue;
      b.lod = list;
      b.mesh.geometry = list[0];
      b.mesh.material = [foliageMaterialOf(b.def.id)];
      // New lists (the materials and the number of levels may have changed with the models)
      b.lods?.dispose();
      b.lods = this.makeLods(b);
      b.passX = Infinity;
      b.fading = false;
    }
    // Hidden, so the load-time shader prewarm compiles the LOD crossfade program too
    if (this.group.getObjectByName('LodDitherPrewarm')) return;
    const warm = new THREE.Mesh(lods.tree_pine?.[2] ?? new THREE.BufferGeometry(), [acquireInstancedDither(TREE_MATERIAL), acquireInstancedDither(BUSH_MATERIAL)]);
    warm.geometry = warm.geometry.clone();
    warm.geometry.clearGroups();
    warm.geometry.setAttribute('aLodFade', new THREE.BufferAttribute(new Float32Array(warm.geometry.getAttribute('position')?.count ?? 0), 1));
    // The falling tree's uniform dither too
    const warm2 = new THREE.Mesh(warm.geometry, acquireDither(TREE_MATERIAL, true));
    warm2.visible = false;
    warm2.name = 'LodDitherPrewarm2';
    this.group.add(warm2);
    const half = warm.geometry.index ? warm.geometry.index.count : warm.geometry.getAttribute('position')?.count ?? 0;
    warm.geometry.addGroup(0, Math.floor(half / 6) * 3, 0);
    warm.geometry.addGroup(Math.floor(half / 6) * 3, half - Math.floor(half / 6) * 3, 1);
    warm.visible = false;
    warm.name = 'LodDitherPrewarm';
    this.group.add(warm);
    // ...and the edge-of-view dissolve of the trees and bushes
    const warm3 = new THREE.InstancedMesh(warm.geometry, [acquireDistanceDither(TREE_MATERIAL, TREE_FADE_RANGE), acquireDistanceDither(BUSH_MATERIAL, BUSH_FADE_RANGE)], 1);
    warm3.visible = false;
    warm3.name = 'LodDitherPrewarm3';
    this.group.add(warm3);
    const crownWarm = new THREE.InstancedMesh(warm.geometry, [
      CROWN_LOD_MATERIAL, acquireInstancedDither(CROWN_LOD_MATERIAL), acquireDistanceDither(CROWN_LOD_MATERIAL, TREE_FADE_RANGE),
    ], 1);
    const capWarm = new THREE.InstancedMesh(warm.geometry, [
      acquireInstancedDither(CAP_TREE_MATERIAL), acquireDistanceDither(CAP_TREE_MATERIAL, TREE_FADE_RANGE),
    ], 1);
    capWarm.visible = false;
    capWarm.name = 'CapTreePrewarm';
    this.group.add(capWarm);
    // A chopped oak is a plain mesh, solid and then dissolving
    const capWarm2 = new THREE.Mesh(warm.geometry, [CAP_TREE_MATERIAL, acquireDither(CAP_TREE_MATERIAL, true)]);
    capWarm2.visible = false;
    capWarm2.name = 'CapTreePrewarm2';
    this.group.add(capWarm2);
    crownWarm.visible = false;
    crownWarm.name = 'CrownLodPrewarm';
    this.group.add(crownWarm);
    const billboard = getTreeBillboard('tree_round');
    if (billboard) {
      const geometry = billboard.clone();
      geometry.setAttribute('aLodFade', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
      const warmBillboard = new THREE.InstancedMesh(geometry, [
        TREE_BILLBOARD_MATERIAL, acquireInstancedDither(TREE_BILLBOARD_MATERIAL),
        acquireDistanceDither(TREE_BILLBOARD_MATERIAL, TREE_FADE_RANGE),
      ], 1);
      warmBillboard.visible = false;
      warmBillboard.name = 'TreeBillboardPrewarm';
      this.group.add(warmBillboard);
    }
  }

  private applyHedgeModels(): void {
    for (const batch of this.batches.values()) {
      if (batch.hedgeMask === undefined) continue;
      const lod = hedgeLods(batch.hedgeMask);
      if (!lod) continue;
      batch.lod = lod;
      batch.mesh.geometry = lod[0];
      batch.mesh.material = [foliageMaterialOf(HEDGE_TYPE)];
      batch.lods?.dispose();
      batch.lods = this.makeLods(batch);
      batch.passX = Infinity;
      batch.fading = false;
    }
  }

  private readonly geometries = new Map<string, { geometry: THREE.BufferGeometry; materials: THREE.Material[] }>();
  private readonly lodGeometries = new Map<string, THREE.BufferGeometry>();
  private readonly generatedRocks = new Map<string, { data: GeneratedRockSave; def: PropDef; model?: GeneratedRockModel }>();

  public getDefinition(type: string): PropDef | undefined {
    return PROP_DEF_MAP.get(type) ?? this.generatedRocks.get(type)?.def;
  }

  public serializeGeneratedRocks(): GeneratedRockSave[] {
    return Array.from(this.generatedRocks.values(), ({ data }) => ({ ...data }));
  }

  public addGeneratedRock(name: string, params: GeneratedRockParams): GeneratedRockSave | null {
    if (this.generatedRocks.size >= MAX_GENERATED_ROCKS) return null;
    let index = 1;
    while (this.generatedRocks.has(`generated_rock_${index}`)) index++;
    const data = { ...params, name, id: `generated_rock_${index}` };
    this.restoreGeneratedRock(data.id, data);
    return data;
  }

  public captureGeneratedRock(id: string): GeneratedRockSave | null {
    const entry = this.generatedRocks.get(id);
    return entry ? { ...entry.data } : null;
  }

  public setRockSurface(id: string, surface: GeneratedRockSurface | undefined): void {
    const entry = this.generatedRocks.get(id);
    if (!entry) return;
    entry.data.surface = surface ? { ...surface } : undefined;
    if (entry.model) setGeneratedRockSurface(entry.model, surface);
  }

  public canRemoveGeneratedRock(id: string): boolean {
    return this.generatedRocks.has(id) && !Array.from(this.batches.values()).some((batch) => batch.def.id === id && batch.ids.length);
  }

  public restoreGeneratedRock(id: string, data: GeneratedRockSave | null): void {
    const old = this.generatedRocks.get(id);
    if (old && data && JSON.stringify(old.data) === JSON.stringify(data)) return;
    if (old) {
      // Placement edits are undone before the variant they use. Loading clears placements first.
      if (!this.canRemoveGeneratedRock(id)) return;
      for (const [key, batch] of this.batches) {
        if (batch.def.id !== id) continue;
        batch.lods?.dispose();
        this.group.remove(batch.mesh);
        batch.mesh.dispose();
        this.batches.delete(key);
      }
      old.model?.lods.forEach((geometry) => geometry.dispose());
      this.geometries.delete(id);
      this.generatedRocks.delete(id);
    }
    if (!data) return;
    this.generatedRocks.set(id, {
      data: { ...data },
      def: { id, name: data.name, icon: 'Mountain', category: 'nature', build: () => {} },
    });
  }

  private generatedRockModel(type: string): GeneratedRockModel | undefined {
    const entry = this.generatedRocks.get(type);
    if (entry) return entry.model ??= buildGeneratedRock(entry.data);
  }

  public getGeneratedRockRadius(type: string): number | undefined {
    return this.generatedRockModel(type)?.radius;
  }

  private generatedRockMaterial?: THREE.MeshLambertMaterial;

  public disposeGeneratedRocks(): void {
    if (this.generatedRocks.size) {
      for (const prop of this.props.values()) if (this.generatedRocks.has(prop.type)) this.remove(prop.id);
      for (const id of this.generatedRocks.keys()) this.restoreGeneratedRock(id, null);
    }
    this.generatedRockMaterial?.dispose();
    this.generatedRockMaterial = undefined;
    this.terrain.disposeRockContactMaps();
  }
  /** Frames left before an old save's forests get densified (waits for buildings' colliders). */
  private densifyIn = -1;
  /** Forest generation the current world has (saved with the world). */
  public forestVersion = FOREST_VERSION;

  private static cellSize(type: string): number {
    if (LOD_BUILDS[type]) return CELL_SMALL;
    if (MOBILE && isDecorRock(type)) return CELL_BIG;
    // Fading types: cells small enough that the near ones stay out of the fade band (solid)
    if (FADE_BAND[type]) return CELL_FADE;
    return (VIEW_DIST[type] ?? 160) > 160 ? CELL_BIG : CELL_SMALL;
  }

  private getLod(type: string, near: THREE.BufferGeometry): PropBatch['lod'] {
    const flowerCard = this.flowerBillboards.get(type);
    if (flowerCard) return [near, flowerCard];
    const models = getTreeLods()?.[type] ?? getDecorRockLods(type) ?? this.generatedRockModel(type)?.lods;
    if (models) return models;
    const build = LOD_BUILDS[type];
    if (!build) return null;
    let far = this.lodGeometries.get(type);
    if (!far) {
      const b = new PropBuilder();
      build(b);
      const built = b.build();
      far = built.geometry;
      this.lodGeometries.set(type, far);
    }
    return [near, far];
  }

  private getBatch(type: string, x: number, z: number, hedgeMask = 0): PropBatch | null {
    const size = PropSystem.cellSize(type);
    const cx = Math.floor(x / size);
    const cz = Math.floor(z / size);
    const key = `${type}|${cx}|${cz}` + (type === HEDGE_TYPE ? `|${hedgeMask}` : '');
    let batch = this.batches.get(key);
    if (batch) return batch;
    const def = this.getDefinition(type);
    if (!def) return null;
    const hedge = type === HEDGE_TYPE ? hedgeLods(hedgeMask) : null;
    let shared = hedge ? { geometry: hedge[0], materials: [foliageMaterialOf(type)] } : this.geometries.get(type);
    if (!shared) {
      const models = getTreeLods()?.[type];
      if (models) shared = { geometry: models[0], materials: [foliageMaterialOf(type)] };
    }
    if (!shared) shared = this.decorRockShared(type);
    if (!shared) {
      const b = new PropBuilder();
      def.build(b);
      shared = b.build();
      if (type === 'tree_pine') shared.materials = shared.materials.map(() => foliageMaterialOf(type));
      this.geometries.set(type, shared);
    }
    const mesh = new THREE.InstancedMesh(shared.geometry, shared.materials, 16);
    mesh.count = 0;
    mesh.name = `Props_${type}_${cx}_${cz}`;
    this.setCellBounds(mesh, cx, cz, size);
    this.group.add(mesh);
    batch = {
      def, mesh, ids: [], cx, cz, size, hedgeMask: type === HEDGE_TYPE ? hedgeMask : undefined,
      viewDist: (VIEW_DIST[type] ?? 160) * VIEW_SCALE,
      lod: hedge ?? this.getLod(type, shared.geometry),
      lods: null,
      passX: Infinity,
      passZ: Infinity,
      fading: false,
    };
    batch.lods = this.makeLods(batch);
    this.batches.set(key, batch);
    return batch;
  }

  /** Per-tree LOD lists for a cell of a LOD type (instances re-added from its master mesh). */
  private makeLods(b: PropBatch): LodInstances | null {
    if (!b.lod) return null;
    const materials = b.hedgeMask !== undefined ? [foliageMaterialOf(HEDGE_TYPE)] : this.geometries.get(b.def.id)?.materials ?? (b.mesh.material as THREE.Material[]);
    const billboard = this.foliageBillboard(b);
    // With an impostor atlas, switch straight from the near mesh to the billboard.
    const geometries = billboard ? [b.lod[0], billboard] : b.lod;
    const farthest = isFlowerType(b.def.id) ? [flowerBillboardMaterial(b.def.id)]
      : billboard ? [TREE_BILLBOARD_MATERIAL]
      : b.lod.at(-1)?.hasAttribute('crownUv') ? [CROWN_LOD_MATERIAL] : undefined;
    const colors = b.def.id === 'tree_pine' ? this.pineGarlandColorOf : undefined;
    const lods = new LodInstances(this.group, geometries, materials, b.mesh.boundingSphere!, b.mesh.name, farthest, colors);
    for (const id of b.ids) lods.add(id, this.matrixOf(id, PropSystem._m2), this.levelFor(b, this.props.get(id)!, -1, lods.levels));
    // The master mesh keeps the instances (picking, chop poses) but the lists draw them
    b.mesh.visible = false;
    return lods;
  }

  private readonly pineGarlandColor = new THREE.Color();
  private readonly pineGarlandColorOf = (id: number): THREE.Color | undefined =>
    this.props.get(id)?.pineGarland ? this.pineGarlandColor.setRGB(pineGarlandPhase(id), 0, 0) : undefined;

  public updatePineGarlands(dt: number, night: number, outside: boolean): void {
    if (!this.pineGarlands.lights.size) return;
    const maxDistance = MOBILE ? 46 : 65;
    const billboard = this.geometries.get('tree_pine')?.geometry.hasAttribute('sway') && getTreeBillboard('tree_pine');
    const distance = billboard ? Math.min(maxDistance, Math.max(1, veg.pineNearDist - veg.lodHysteresis)) : maxDistance;
    this.pineGarlands.update(dt, night, outside ? distance : 0);
  }

  private foliageBillboard(b: PropBatch): THREE.BufferGeometry | null {
    const type = b.def.id;
    if (!b.lod || (type !== 'bush' && !TREE_TYPES.has(type))) return null;
    const hasFoliage = type === 'tree_pine' || type === 'bush'
      ? b.lod[0].hasAttribute('sway')
      : b.lod.at(-1)?.hasAttribute('crownUv');
    return hasFoliage ? getTreeBillboard(type) : null;
  }

  /** The LOD a prop wants from the last camera spot (`current` adds the hysteresis, -1 none). */
  private levelFor(b: PropBatch, p: PropInstance, current: number, levels = b.lods?.levels ?? 1): number {
    const dx = p.position.x - this.camX;
    const dz = p.position.z - this.camZ;
    const flowers = isFlowerType(b.def.id);
    const dy = flowers ? p.position.y - this.camY : 0;
    const d2 = dx * dx + dy * dy + dz * dz;
    const dists = lodDists(b.def.id, DISTS_SCRATCH);
    let level = 0;
    const thresholds = Math.min(dists.length, levels - 1);
    for (let i = 0; i < thresholds; i++) {
      const edge = flowers
        ? dists[i] + (current > i ? -FLOWER_LOD_HYSTERESIS : current === i ? FLOWER_LOD_HYSTERESIS : 0)
        : current > i ? dists[i] - veg.lodHysteresis : dists[i];
      if (d2 <= edge * edge) break;
      level = i + 1;
    }
    return level;
  }

  /** A prop's current instance matrix (from its cell's master mesh). */
  private readonly matrixOf = (id: number, out: THREE.Matrix4): THREE.Matrix4 => {
    this.batchOf.get(id)!.mesh.getMatrixAt(this.slotOf.get(id)!, out);
    return out;
  };
  /** Camera spot (XZ) for picking LODs; the spawn until the first frame. */
  private camX = 0;
  private camY = 0;
  private camZ = 0;
  private static readonly _m2 = new THREE.Matrix4();

  /** Fixed bounding sphere of the cell (also covers props placed on roofs), used for culling and picking. */
  private setCellBounds(mesh: THREE.InstancedMesh, cx: number, cz: number, size: number): void {
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3((cx + 0.5) * size, 6, (cz + 0.5) * size), size * 0.7072 + 30);
  }

  private ensureCapacity(batch: PropBatch): void {
    const cap = batch.mesh.instanceMatrix.count;
    if (batch.ids.length < cap) return;
    const old = batch.mesh;
    const mesh = new THREE.InstancedMesh(old.geometry, old.material, cap * 2);
    mesh.name = old.name;
    this.setCellBounds(mesh, batch.cx, batch.cz, batch.size);
    mesh.visible = old.visible;
    for (let i = 0; i < old.count; i++) {
      old.getMatrixAt(i, PropSystem._m);
      mesh.setMatrixAt(i, PropSystem._m);
    }
    mesh.count = old.count;
    this.group.remove(old);
    old.dispose();
    this.group.add(mesh);
    batch.mesh = mesh;
  }

  private attach(prop: PropInstance, batch: PropBatch): void {
    this.ensureCapacity(batch);
    batch.ids.push(prop.id);
    batch.mesh.count = batch.ids.length;
    this.batchOf.set(prop.id, batch);
    this.slotOf.set(prop.id, batch.ids.length - 1);
    this.writeMatrix(batch, batch.ids.length - 1, prop);
    batch.lods?.add(prop.id, this.matrixOf(prop.id, PropSystem._m2), this.levelFor(batch, prop, -1));
  }

  private detach(id: number): void {
    const batch = this.batchOf.get(id);
    if (!batch) return;
    batch.lods?.remove(id);
    const slot = this.slotOf.get(id)!;
    const last = batch.ids.length - 1;
    if (slot !== last) {
      // Swap the last instance into the freed slot
      batch.mesh.getMatrixAt(last, PropSystem._m);
      batch.mesh.setMatrixAt(slot, PropSystem._m);
      batch.ids[slot] = batch.ids[last];
      this.slotOf.set(batch.ids[slot], slot);
    }
    batch.ids.pop();
    batch.mesh.count = batch.ids.length;
    batch.mesh.instanceMatrix.needsUpdate = true;
    this.batchOf.delete(id);
    this.slotOf.delete(id);
  }

  /** Shows only the cells within each type's draw distance of the camera (call once per frame). */
  public updateVisibility(camera: THREE.Vector3, editing = false): void {
    const now = performance.now();
    const performanceMode = userSettings.graphicsQuality === 'performance';
    const fadeSeconds = performanceMode ? 0 : veg.lodFade;
    const dt = this.lastVisibilityAt ? Math.min(0.1, (now - this.lastVisibilityAt) / 1000) : 0;
    this.lastVisibilityAt = now;
    stepTreeWind(dt);
    // Leaf / needle sliders: rebuild once they rest, then swap every cell to the new geometry
    if (vegetationRevision.leaves !== this.leafRevision) {
      this.leafRevision = vegetationRevision.leaves;
      this.leafRebuildAt = now + LEAF_REBUILD_DELAY;
    }
    if (this.leafRebuildAt && now >= this.leafRebuildAt) {
      this.leafRebuildAt = 0;
      const lods = rebuildTreeLeaves();
      if (lods) this.applyTreeModels(lods);
      resetHedgeLeaves();
      this.applyHedgeModels();
    }
    const treeView = veg.treeViewDist * VIEW_SCALE;
    TREE_FADE_RANGE.value.set(treeView - LOD_FADE_BAND.tree_pine, treeView);
    const bushView = (VIEW_DIST.bush ?? 160) * VIEW_SCALE;
    BUSH_FADE_RANGE.value.set(bushView - LOD_FADE_BAND.bush, bushView);
    this.camX = camera.x;
    this.camY = camera.y;
    this.camZ = camera.z;
    this.lodPassIn -= dt;
    const lodPass = this.lodPassIn <= 0;
    if (lodPass) this.lodPassIn = LOD_PASS_SECONDS;
    for (const b of this.batches.values()) {
      const x0 = b.cx * b.size;
      const z0 = b.cz * b.size;
      const dx = Math.max(x0 - camera.x, 0, camera.x - x0 - b.size);
      const dz = Math.max(z0 - camera.z, 0, camera.z - z0 - b.size);
      const d2 = dx * dx + dz * dz;
      const view = TREE_TYPES.has(b.def.id) ? treeView : b.viewDist;
      const band = FADE_BAND[b.def.id];
      // The fly camera can place grass past its gameplay draw distance.
      if (editing && b.def.id === 'couch_grass') {
        b.mesh.visible = b.ids.length > 0 && d2 < 300 * 300;
        if (b.fading) {
          b.mesh.material = this.geometries.get(b.def.id)!.materials;
          b.fading = false;
        }
        continue;
      }
      if (!performanceMode && band && !b.lods) {
        b.hardVisible = undefined;
        this.passFade(b, camera, Math.sqrt(d2), band);
        continue;
      }
      const lodBand = b.lods ? LOD_FADE_BAND[b.def.id] : undefined;
      const batchFadeSeconds = isFlowerType(b.def.id) && !performanceMode ? 0.2 : fadeSeconds;
      const hardCull = performanceMode && (band || lodBand);
      // A dissolving type stays drawn a little past its distance: the shader jitters each tree's
      const reach = hardCull
        ? view + (b.hardVisible === undefined ? 0 : b.hardVisible ? 2 : -2)
        : lodBand ? view + lodBand * 0.15 + 1 : view;
      const visible = b.ids.length > 0 && d2 < reach * reach;
      b.hardVisible = hardCull ? visible : undefined;
      if (performanceMode && b.fading) {
        b.fading = false;
        if (b.lods) b.lods.setFarMaterials(null);
        else b.mesh.material = this.geometries.get(b.def.id)!.materials;
      }
      if (!b.lods) {
        b.mesh.visible = visible;
        continue;
      }
      b.lods.setVisible(visible);
      if (performanceMode && b.lods.busy) b.lods.step(dt, 0, this.matrixOf);
      if (!visible) continue;
      if (!performanceMode) {
        if (lodBand) this.passLodFade(b, camera, view, lodBand);
        b.lods.step(dt, batchFadeSeconds, this.matrixOf);
      }
      if (lodPass) this.passLods(b, camera, Math.sqrt(d2), batchFadeSeconds);
    }
  }

  /**
   * Re-picks each tree's LOD in a cell from its own distance. Skipped when the camera hasn't moved
   * since the cell's last pass, and when the whole cell lies inside one LOD band (every tree there
   * wants the same level and already has it).
   */
  private passLods(b: PropBatch, camera: THREE.Vector3, near: number, fadeSeconds: number): void {
    const lods = b.lods!;
    const flowers = isFlowerType(b.def.id);
    const heightMove = flowers ? Math.abs(camera.y - (b.passY ?? Infinity)) : 0;
    const moved = Math.abs(camera.x - b.passX) + Math.abs(camera.z - b.passZ) + heightMove > LOD_PASS_MOVE;
    if (!moved && lods.uniform >= 0) return;
    // Farthest the cell reaches from the camera
    const fx = Math.max(Math.abs(camera.x - b.cx * b.size), Math.abs(camera.x - (b.cx + 1) * b.size));
    const fz = Math.max(Math.abs(camera.z - b.cz * b.size), Math.abs(camera.z - (b.cz + 1) * b.size));
    const far = flowers ? Infinity : Math.hypot(fx, fz);
    const dists = lodDists(b.def.id, DISTS_SCRATCH);
    const h = flowers ? FLOWER_LOD_HYSTERESIS : veg.lodHysteresis;
    let band = 0;
    let split = false;
    const thresholds = Math.min(dists.length, lods.levels - 1);
    for (let i = 0; i < thresholds; i++) {
      if (near > dists[i] + h) band = i + 1;
      else if (far >= dists[i] - h) split = true;
    }
    if (!split && lods.uniform === band) {
      b.passX = camera.x;
      b.passY = camera.y;
      b.passZ = camera.z;
      return;
    }
    b.passX = camera.x;
    b.passY = camera.y;
    b.passZ = camera.z;
    let all = -2;
    const fade = MOBILE && isDecorRock(b.def.id) ? 0 : fadeSeconds;
    lods.forEach((id, level) => {
      const want = this.levelFor(b, this.props.get(id)!, level);
      if (want !== level) lods.setLevel(id, want, this.matrixOf(id, PropSystem._m2), fade);
      all = all === -2 || all === want ? want : -1;
    });
    if (all >= 0 && !lods.busy) lods.markUniform(all);
  }

  private readonly fadeRanges = new Map<string, FadeRange>();
  private readonly fadeMaterials = new Map<string, THREE.Material[]>();

  private distanceFadeRange(type: string, view: number, band: number): FadeRange {
    let range = this.fadeRanges.get(type);
    if (!range) this.fadeRanges.set(type, (range = { value: new THREE.Vector2(view - band, view) }));
    return range;
  }

  /**
   * A fading type's cell: drawn up to its draw distance (plus the shader's jitter), wearing the
   * distance-dither twins only while its far side reaches into the fade band; nearer cells keep
   * the solid materials, so their fragments never pay for `discard`.
   */
  private passFade(b: PropBatch, camera: THREE.Vector3, near: number, band: number): void {
    const view = b.viewDist;
    const slack = band * 0.15;
    b.mesh.visible = b.ids.length > 0 && near < view + slack;
    if (!b.mesh.visible) return;
    const x0 = b.cx * b.size;
    const z0 = b.cz * b.size;
    const fx = Math.max(Math.abs(camera.x - x0), Math.abs(camera.x - x0 - b.size));
    const fz = Math.max(Math.abs(camera.z - z0), Math.abs(camera.z - z0 - b.size));
    const fading = Math.hypot(fx, fz) > view - band - slack;
    if (fading === b.fading) return;
    b.fading = fading;
    const type = b.def.id;
    const solid = this.geometries.get(type)?.materials ?? (b.mesh.material as THREE.Material[]);
    if (!fading) {
      b.mesh.material = solid;
      return;
    }
    let mats = this.fadeMaterials.get(type);
    if (!mats) {
      const range = this.distanceFadeRange(type, view, band);
      mats = solid.map((m) => acquireDistanceDither(m, range));
      this.fadeMaterials.set(type, mats);
    }
    b.mesh.material = mats;
  }

  /**
   * A tree / bush cell whose far side reaches into the fade band draws its farthest LOD with the
   * distance dither (each tree melts away by its own distance); nearer cells stay solid and never
   * pay for `discard`.
   */
  private passLodFade(b: PropBatch, camera: THREE.Vector3, view: number, band: number): void {
    const x0 = b.cx * b.size;
    const z0 = b.cz * b.size;
    const fx = Math.max(Math.abs(camera.x - x0), Math.abs(camera.x - x0 - b.size));
    const fz = Math.max(Math.abs(camera.z - z0), Math.abs(camera.z - z0 - b.size));
    const fading = Math.hypot(fx, fz) > view - band - band * 0.15 - 1;
    if (fading === b.fading) return;
    b.fading = fading;
    const solid = isFlowerType(b.def.id) ? [flowerBillboardMaterial(b.def.id)]
      : this.foliageBillboard(b) ? [TREE_BILLBOARD_MATERIAL]
      : b.lod?.at(-1)?.hasAttribute('crownUv') ? [CROWN_LOD_MATERIAL]
      : b.hedgeMask !== undefined ? [foliageMaterialOf(HEDGE_TYPE)] : this.geometries.get(b.def.id)?.materials;
    if (!solid) return;
    const range = isFlowerType(b.def.id) ? this.distanceFadeRange(WILD_FLOWER_TYPE, view, band) : lodFadeRange(b.def.id);
    b.lods!.setFarMaterials(fading ? solid.map((m) => acquireDistanceDither(m, range)) : null);
  }

  private lastVisibilityAt = 0;
  private lodPassIn = 0;
  private leafRevision = vegetationRevision.leaves;
  private leafRebuildAt = 0;

  /**
   * Calls `fn` for every prop whose cell overlaps the circle (then filter by exact distance).
   * `type` WILD_FLOWER_TYPE means every flower, whatever its species.
   */
  public forEachNear(x: number, z: number, radius: number, fn: (p: PropInstance) => void, type?: string): void {
    for (const b of this.batches.values()) {
      if (type && b.def.id !== type && !(type === WILD_FLOWER_TYPE && isFlowerType(b.def.id))) continue;
      if (b.cx < Math.floor((x - radius) / b.size) || b.cx > Math.floor((x + radius) / b.size)) continue;
      if (b.cz < Math.floor((z - radius) / b.size) || b.cz > Math.floor((z + radius) / b.size)) continue;
      for (const id of b.ids) fn(this.props.get(id)!);
    }
  }

  public add(
    type: string, x: number, z: number, rotationY = 0, scale = 1, y?: number, grounded = true, length?: number, colors?: [number, number] | null,
    web?: Partial<WebParams> | null, webAnchors?: number[] | null, tilt?: [number, number] | null, head?: number | null, editorId?: number
  ): number | null {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    if (editorId !== undefined && this.props.has(editorId)) return null;
    const id = editorId ?? this.nextId++;
    const def = PROP_DEF_MAP.get(type);
    if (def?.web) {
      const prop: PropInstance = {
        id, type, position: new THREE.Vector3(x, y ?? this.terrain.getHeight(x, z), z), rotationY, scale, grounded, web: clampWeb(web),
        webAnchors: Array.isArray(webAnchors) && webAnchors.every(Number.isFinite) ? [...webAnchors] : undefined,
        tilt: Array.isArray(tilt) && tilt.length === 2 && tilt.every(Number.isFinite) && (tilt[0] || tilt[1]) ? [tilt[0], tilt[1]] : undefined,
      };
      this.props.set(id, prop);
      this.unbatchedProps.add(prop);
      this.editorTopologyRevision++;
      this.webs.add(prop);
      this.revision++;
      return id;
    }
    if (def?.chain) {
      const species = CHAIN_SPECIES[def.chain];
      const prop: PropInstance = {
        id, type, position: new THREE.Vector3(x, y ?? this.terrain.getHeight(x, z), z), rotationY, scale, grounded, length: species.clampLinks(length),
        colors: colors && def.chain === 'algae' ? [colors[0], colors[1]] : undefined,
        head: def.chain === 'lily' && head ? species.clampHead(head) : undefined,
      };
      this.props.set(id, prop);
      this.unbatchedProps.add(prop);
      this.editorTopologyRevision++;
      this.chainField(def.chain).add(prop);
      this.revision++;
      return id;
    }
    const wild = type === WILD_FLOWER_TYPE;
    if (wild) type = wildFlowerType(rotationY);
    const batch = this.getBatch(type, x, z);
    if (!batch) return null;
    const prop: PropInstance = {
      id,
      type,
      wild: wild || undefined,
      position: new THREE.Vector3(x, y ?? this.terrain.getHeight(x, z), z),
      rotationY,
      scale,
      grounded,
      tilt: isDecorRock(type) && tilt?.length === 2 && tilt.every(Number.isFinite) && (tilt[0] || tilt[1])
        ? [tilt[0], tilt[1]] : undefined,
    };
    this.props.set(id, prop);
    this.editorTopologyRevision++;
    this.attach(prop, batch);
    if (TREE_TYPES.has(type)) this.treeMapRevision++;
    this.createBody(prop, batch.def);
    this.noteSolid(prop);
    if (type === HEDGE_TYPE) this.refreshHedges(x, z, scale);
    this.revision++;
    return id;
  }

  public remove(id: number): void {
    const prop = this.props.get(id);
    if (!prop) return;
    if (prop.pineGarland) this.pineGarlands.remove(id);
    this.detach(id);
    this.algae.remove(id);
    this.lilies.remove(id);
    this.webs.remove(id);
    const body = this.bodies.get(id);
    if (body) this.physics.removeRigidBody(body);
    this.noteSolid(prop);
    this.bodies.delete(id);
    this.poses.delete(id);
    this.transient.delete(id);
    this.props.delete(id);
    if (TREE_TYPES.has(prop.type)) this.treeMapRevision++;
    this.unbatchedProps.delete(prop);
    if (prop.type === HEDGE_TYPE) this.refreshHedges(prop.position.x, prop.position.z, prop.scale);
    this.editorHidden.delete(id);
    this.editorTopologyRevision++;
    this.revision++;
  }

  public setPineGarland(id: number, enabled: boolean): void {
    const prop = this.props.get(id);
    const batch = this.batchOf.get(id);
    if (prop?.type !== 'tree_pine' || !batch || !!prop.pineGarland === enabled) return;
    prop.pineGarland = enabled || undefined;
    if (enabled) {
      this.pineGarlands.add(id, batch.mesh.geometry);
      this.writeMatrix(batch, this.slotOf.get(id)!, prop);
    } else {
      this.pineGarlands.remove(id);
    }
    batch.lods?.refreshColor(id);
    this.revision++;
  }

  /**
   * Overrides how a prop is drawn without changing its saved transform: tilt around `axis`
   * (horizontal, pivot at the base) and a scale multiplier (0 hides it). `null` restores it.
   */
  public setPose(id: number, pose: { axis: THREE.Vector3; angle: number; scale: number } | null): void {
    const prop = this.props.get(id);
    if (!prop) return;
    const batch = this.batchOf.get(id);
    if (!batch) return;
    if (pose) this.poses.set(id, pose);
    else this.poses.delete(id);
    this.writeMatrix(batch, this.slotOf.get(id)!, prop);
  }

  private transientRevision = 0;
  public setTransient(id: number): void {
    this.transient.add(id);
    this.transientRevision++;
  }

  /** Removes or restores a prop's collider (e.g. a felled tree). */
  public setSolid(id: number, solid: boolean): void {
    const prop = this.props.get(id);
    if (!prop) return;
    if (TREE_TYPES.has(prop.type)) this.treeMapRevision++;
    const body = this.bodies.get(id);
    if (!solid) {
      if (body) this.physics.removeRigidBody(body);
      this.bodies.delete(id);
    } else if (!body) {
      const def = this.getDefinition(prop.type);
      if (def) this.createBody(prop, def);
    }
    this.noteSolid(prop);
  }

  /** A solid prop changed at its spot: the navigator re-checks the ground around it. */
  private noteSolid(prop: PropInstance): void {
    const c = PROP_DEF_MAP.get(prop.type)?.collider;
    const generated = this.generatedRocks.get(prop.type);
    if (!c && !generated?.data.solid) return;
    // Bulk changes (loading, clearing): cheaper to drop the whole navigation cache
    if (this.navEdits.length >= 64) {
      this.navEdits.length = 0;
      this.solidRevision++;
      return;
    }
    const size = c ? (c.kind === 'cyl' ? c.r : Math.hypot(c.w, c.d) / 2) : this.generatedRockModel(prop.type)!.radius;
    this.navEdits.push({ x: prop.position.x, y: prop.position.y, z: prop.position.z, r: size * prop.scale + 0.8 });
  }

  /** Solid-prop changes since the last call (the navigator forgets the cells around them). */
  public drainNavEdits(): { x: number; y: number; z: number; r: number }[] {
    if (!this.navEdits.length) return [];
    const e = this.navEdits;
    this.navEdits = [];
    return e;
  }

  private refreshHedges(x: number, z: number, scale: number): void {
    const nearby: PropInstance[] = [];
    const reach = HEDGE_TILE * scale + 0.03;
    this.forEachNear(x, z, reach, prop => {
      if (Math.abs(prop.position.x - x) <= reach && Math.abs(prop.position.z - z) <= reach) nearby.push(prop);
    }, HEDGE_TYPE);
    for (const prop of nearby) {
      const batch = this.batchOf.get(prop.id)!;
      const mask = this.hedgeMaskAt(prop.position, prop.scale, prop.rotationY);
      if (mask === batch.hedgeMask) continue;
      this.detach(prop.id);
      this.attach(prop, this.getBatch(HEDGE_TYPE, prop.position.x, prop.position.z, mask)!);
    }
  }

  public hedgeMaskAt(position: THREE.Vector3, scale = 1, yaw = 0): number {
    if (Math.abs(Math.sin(yaw * 2)) > 0.01) return 0;
    let mask = 0;
    let diagonals = 0;
    const step = HEDGE_TILE * scale;
    const cos = Math.round(Math.cos(yaw)), sin = Math.round(Math.sin(yaw));
    this.forEachNear(position.x, position.z, step + 0.03, prop => {
      if (Math.abs(prop.scale - scale) > 0.01 || Math.abs(Math.sin(prop.rotationY * 2)) > 0.01 ||
          Math.abs(prop.position.y - position.y) > 0.12) return;
      const dx = prop.position.x - position.x, dz = prop.position.z - position.z;
      const localX = cos * dx - sin * dz, localZ = sin * dx + cos * dz;
      const at = (x: number, z: number) => Math.abs(localX - x * step) < 0.025 && Math.abs(localZ - z * step) < 0.025;
      HEDGE_DIRECTIONS.forEach(([x, z], i) => {
        if (at(x, z)) mask |= 1 << i;
      });
      HEDGE_CORNERS.forEach(([x, z], i) => {
        if (at(x, z)) diagonals |= 1 << i;
      });
    }, HEDGE_TYPE);
    HEDGE_CORNERS.forEach(([, , sides], i) => {
      if ((mask & sides) === sides && !(diagonals & (1 << i))) mask |= 1 << (4 + i);
    });
    return mask;
  }

  public setTransform(id: number, position: THREE.Vector3, rotationY: number, scale: number, tilt?: [number, number]): void {
    const prop = this.props.get(id);
    if (!prop) return;
    this.noteSolid(prop);
    const { x: oldX, z: oldZ } = prop.position;
    const oldScale = prop.scale;
    prop.position.copy(position);
    prop.rotationY = rotationY;
    prop.scale = scale;
    if (TREE_TYPES.has(prop.type)) this.treeMapRevision++;
    if (tilt && canTiltProp(prop.type)) prop.tilt = tilt[0] || tilt[1] ? [tilt[0], tilt[1]] : undefined;
    const kind = PROP_DEF_MAP.get(prop.type)?.chain;
    if (kind) {
      this.chainField(kind).refresh(prop);
      this.revision++;
      return;
    }
    if (PROP_DEF_MAP.get(prop.type)?.web) {
      // Moved: its threads look for new anchors
      prop.webAnchors = undefined;
      this.webs.refresh(prop);
      this.revision++;
      return;
    }
    let batch = this.batchOf.get(id)!;
    if (batch.cx !== Math.floor(position.x / batch.size) || batch.cz !== Math.floor(position.z / batch.size)) {
      // Moved into another cell
      this.detach(id);
      batch = this.getBatch(prop.type, position.x, position.z)!;
      this.attach(prop, batch);
    } else {
      this.writeMatrix(batch, this.slotOf.get(id)!, prop);
    }
    const body = this.bodies.get(id);
    if (body) this.physics.removeRigidBody(body);
    this.createBody(prop, batch.def);
    this.noteSolid(prop);
    if (prop.type === HEDGE_TYPE) {
      this.refreshHedges(oldX, oldZ, oldScale);
      this.refreshHedges(position.x, position.z, scale);
    }
    this.revision++;
  }

  /** Chain props: sets the number of links (the stalk is rebuilt from the shared geometries). */
  public setChainLength(id: number, length: number): void {
    const prop = this.props.get(id);
    const kind = prop && PROP_DEF_MAP.get(prop.type)?.chain;
    if (!prop || !kind) return;
    prop.length = CHAIN_SPECIES[kind].clampLinks(length);
    this.chainField(kind).refresh(prop);
    this.revision++;
  }

  /** Water lily: what caps the stem (0 = leaf, 1 = flower). */
  public setChainHead(id: number, head: number): void {
    const prop = this.props.get(id);
    if (!prop || PROP_DEF_MAP.get(prop.type)?.chain !== 'lily') return;
    const h = LILY.clampHead(head);
    prop.head = h || undefined;
    this.lilies.refresh(prop);
    this.revision++;
  }

  /** The field that draws a chain species. */
  public chainField(kind: ChainKind): ChainField {
    return kind === 'lily' ? this.lilies : this.algae;
  }

  /** Algae: own root and top colours (sRGB hex), or null for the developer panel's. */
  public setChainColors(id: number, colors: [number, number] | null): void {
    const prop = this.props.get(id);
    if (!prop || PROP_DEF_MAP.get(prop.type)?.chain !== 'algae') return;
    prop.colors = colors ? [colors[0], colors[1]] : undefined;
    this.algae.recolor(prop);
    this.revision++;
  }

  /** Spider web: changes its shape / strength (the web is rebuilt whole, cuts healed). */
  public setWebParams(id: number, patch: Partial<WebParams>): void {
    const prop = this.props.get(id);
    if (!prop || !PROP_DEF_MAP.get(prop.type)?.web) return;
    const next = clampWeb({ ...prop.web, ...patch });
    // A new shape anchors anew (strength alone keeps the anchors)
    const old = prop.web;
    if (!old || old.w !== next.w || old.h !== next.h || old.radials !== next.radials) prop.webAnchors = undefined;
    prop.web = next;
    this.webs.refresh(prop);
    this.revision++;
  }

  /** Geometry to preview a type with (the editor's placement ghost); null while it loads. */
  public previewGeometry(type: string, length?: number, web?: Partial<WebParams> | null, head?: number, hedgeMask = 0): THREE.BufferGeometry | null {
    const hedge = type === HEDGE_TYPE ? hedgeLods(hedgeMask) : null;
    if (hedge) return hedge[0];
    const def = this.getDefinition(type);
    if (!def) return null;
    if (def.chain) return CHAIN_SPECIES[def.chain].geometry(length ?? CHAIN_SPECIES[def.chain].cfg.defaultLinks, head);
    if (def.web) return webPreviewGeometry(clampWeb(web));
    let shared = this.geometries.get(type);
    if (!shared) {
      const models = getTreeLods()?.[type];
      if (models) return models[0];
      shared = this.decorRockShared(type);
      if (!shared) {
        const b = new PropBuilder();
        def.build(b);
        shared = b.build();
        this.geometries.set(type, shared);
      }
    }
    return shared.geometry;
  }

  /** A decorative rock type's near geometry and material (registered as the type's shared one). */
  private decorRockShared(type: string): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } | undefined {
    const generated = this.generatedRockModel(type);
    const lods = generated?.lods ?? getDecorRockLods(type);
    if (!lods) return undefined;
    const material = generated ? this.generatedRockMaterial ??= createGeneratedRockMaterial(this.terrain.getRockContactMaps()) : ROCK_MATERIAL;
    const shared = { geometry: lods[0], materials: [material] };
    this.geometries.set(type, shared);
    return shared;
  }

  public get(id: number): PropInstance | undefined {
    return this.props.get(id);
  }

  public list(): PropInstance[] {
    return [...this.props.values()];
  }

  public count(): number {
    return this.props.size;
  }

  public clear(): void {
    for (const id of [...this.props.keys()]) this.remove(id);
  }

  /** Nearest prop of a type (e.g. 'campfire' for cooking) within range. */
  public findNearest(type: string, pos: THREE.Vector3, maxDist: number): PropInstance | null {
    let best: PropInstance | null = null;
    let bestD = maxDist * maxDist;
    this.forEachNear(
      pos.x,
      pos.z,
      maxDist,
      (p) => {
        const d = p.position.distanceToSquared(pos);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      },
      type
    );
    return best;
  }

  public pick(raycaster: THREE.Raycaster): { id: number; point: THREE.Vector3; distance: number } | null {
    let best: { id: number; point: THREE.Vector3; distance: number } | null = null;
    for (const batch of this.batches.values()) {
      if (!batch.mesh.count) continue;
      const hits = raycaster.intersectObject(batch.mesh, false);
      const h = hits[0];
      if (h && h.instanceId !== undefined && (!best || h.distance < best.distance)) {
        best = { id: batch.ids[h.instanceId], point: h.point.clone(), distance: h.distance };
      }
    }
    for (const field of [this.algae, this.lilies]) {
      const hit = field.pick(raycaster);
      if (hit && (!best || hit.distance < best.distance)) best = hit;
    }
    const web = this.webs.pick(raycaster);
    if (web && (!best || web.distance < best.distance)) best = web;
    return best;
  }

  /** Re-snap grounded props after terrain sculpting (cheap, only when the terrain changed). */
  public update(): void {
    if (this.densifyIn >= 0 && this.densifyIn-- === 0) {
      if (this.upgradeFrom < 1) this.densifyForests(true);
      if (this.upgradeFrom < 2) this.thinForests();
      this.forestVersion = FOREST_VERSION;
    }
    if (this.terrainRevision === this.terrain.revision) return;
    const first = this.terrainRevision === -1;
    const rect = this.terrainRevision + 1 === this.terrain.revision ? this.terrain.lastHeightChange : null;
    this.terrainRevision = this.terrain.revision;
    if (first) return;
    const x0 = rect ? rect.x0 - WORLD_HALF - 1 : -Infinity;
    const x1 = rect ? rect.x1 - WORLD_HALF + 1 : Infinity;
    const z0 = rect ? rect.z0 - WORLD_HALF - 1 : -Infinity;
    const z1 = rect ? rect.z1 - WORLD_HALF + 1 : Infinity;
    const movedHedges: PropInstance[] = [];
    const syncProp = (prop: PropInstance) => {
      const { x, z } = prop.position;
      if (!prop.grounded || x < x0 || x > x1 || z < z0 || z > z1) return;
      const y = this.terrain.getHeight(prop.position.x, prop.position.z);
      if (Math.abs(y - prop.position.y) > 0.01) {
        const delta = y - prop.position.y;
        prop.position.y = y;
        if (prop.type === HEDGE_TYPE) movedHedges.push(prop);
        const batch = this.batchOf.get(prop.id);
        if (!batch) {
          if (PROP_DEF_MAP.get(prop.type)?.web) {
            prop.webAnchors = undefined;
            this.webs.refresh(prop);
          }
          else {
            const kind = PROP_DEF_MAP.get(prop.type)?.chain;
            if (kind) this.chainField(kind).refresh(prop);
          }
          return;
        }
        this.writeMatrix(batch, this.slotOf.get(prop.id)!, prop);
        const body = this.bodies.get(prop.id);
        if (body) {
          const at = body.translation();
          this.physics.moveStaticBody(body, { x: at.x, y: at.y + delta, z: at.z }, null, false);
        }
      }
    };
    if (rect) {
      for (const batch of this.batches.values()) {
        if (batch.cx < Math.floor(x0 / batch.size) || batch.cx > Math.floor(x1 / batch.size) ||
            batch.cz < Math.floor(z0 / batch.size) || batch.cz > Math.floor(z1 / batch.size)) continue;
        for (const id of batch.ids) syncProp(this.props.get(id)!);
      }
      for (const prop of this.unbatchedProps) syncProp(prop);
    } else {
      for (const prop of this.props.values()) syncProp(prop);
    }
    for (const hedge of movedHedges) this.refreshHedges(hedge.position.x, hedge.position.z, hedge.scale);
  }

  private writeMatrix(batch: PropBatch, slot: number, prop: PropInstance): void {
    if (prop.tilt) {
      PropSystem._q.setFromEuler(PropSystem._euler.set(prop.tilt[0], prop.rotationY, prop.tilt[1], 'YXZ'));
    } else {
      PropSystem._q.setFromAxisAngle(PropSystem._up, batch.hedgeMask ? 0 : prop.rotationY);
    }
    const pose = this.poses.get(prop.id);
    if (pose) PropSystem._q.premultiply(PropSystem._tilt.setFromAxisAngle(pose.axis, pose.angle));
    PropSystem._s.setScalar(this.editorHidden.has(prop.id) ? 0 : prop.scale * (pose ? Math.max(pose.scale, 1e-4) : 1));
    PropSystem._m.compose(prop.position, PropSystem._q, PropSystem._s);
    batch.mesh.setMatrixAt(slot, PropSystem._m);
    batch.mesh.instanceMatrix.needsUpdate = true;
    batch.lods?.setMatrix(prop.id, PropSystem._m);
    if (isFlowerType(prop.type)) batch.passX = Infinity;
    if (prop.pineGarland) {
      this.pineGarlands.setTransform(prop.id, PropSystem._m, !this.editorHidden.has(prop.id) && (pose?.scale ?? 1) > 0);
    }
  }

  private createBody(prop: PropInstance, def: PropDef): void {
    const generated = this.generatedRocks.get(def.id);
    if (generated) {
      if (generated.data.solid) this.createGeneratedRockBody(prop, this.generatedRockModel(def.id)!);
      return;
    }
    const c = def.collider;
    if (!c) return;
    const s = prop.scale;
    const rot = new THREE.Euler(prop.tilt?.[0] ?? 0, prop.rotationY, prop.tilt?.[1] ?? 0, 'YXZ');
    const pos = new THREE.Vector3(0, (c.h * s) / 2, 0).applyEuler(rot).add(prop.position);
    const res =
      c.kind === 'cyl'
        ? this.physics.createStaticCylinder(pos, c.r * s, c.h * s, rot)
        : this.physics.createStaticBox(pos, new THREE.Vector3(c.w * s, c.h * s, c.d * s), rot);
    // Step sounds: rocks and stone stations sound like stone, everything else is timber
    const stone = /rock|stone|mill|quern|campfire|well/.test(def.id);
    (res.collider as unknown as { userData: unknown }).userData = {
      surface: stone ? 'stone' : 'wood',
      bladeClearable: TREE_TYPES.has(def.id) || def.id === 'bush' || def.id === HEDGE_TYPE,
    };
    this.bodies.set(prop.id, res.body);
  }

  private createGeneratedRockBody(prop: PropInstance, model: GeneratedRockModel): void {
    const { world, rapier } = this.physics;
    const colliders = model.hulls.flatMap((points) => {
      const shape = rapier.ColliderDesc.convexHull(points.map((n) => n * prop.scale));
      return shape ? [shape.setFriction(0.6).setCollisionGroups(this.physics.packCollisionGroups(COLLISION_GROUPS.ENVIRONMENT, 0xffff))] : [];
    });
    if (!colliders.length) return;
    const { x, y, z } = prop.position;
    const rotation = PropSystem._q.setFromEuler(PropSystem._euler.set(prop.tilt?.[0] ?? 0, prop.rotationY, prop.tilt?.[1] ?? 0, 'YXZ'));
    const body = world.createRigidBody(rapier.RigidBodyDesc.fixed().setTranslation(x, y, z).setRotation(rotation));
    for (const desc of colliders) {
      const collider = this.physics.createStaticCollider(desc, body);
      (collider as unknown as { userData: unknown }).userData = { surface: 'stone' };
    }
    this.bodies.set(prop.id, body);
  }

  private saveCache: { key: string; data: PropSaveData[] } | null = null;
  private editorCapture: { key: string; data: Map<number, PropSaveData> } | null = null;

  public serialize(): PropSaveData[] {
    // Reused while nothing moved (props change only through this class; grounded ones follow the terrain)
    const key = `${this.revision}|${this.terrain.revision}|${this.transientRevision}`;
    if (this.saveCache?.key === key) return this.saveCache.data;
    const data = this.list().filter((p) => !this.transient.has(p.id)).map((prop) => this.saveProp(prop));
    this.saveCache = { key, data };
    return data;
  }

  private saveProp(p: PropInstance): PropSaveData {
    return {
      type: p.wild ? WILD_FLOWER_TYPE : p.type,
      p: [+p.position.x.toFixed(3), +p.position.y.toFixed(3), +p.position.z.toFixed(3)],
      r: +p.rotationY.toFixed(4),
      s: +p.scale.toFixed(3),
      g: p.grounded ? undefined : false,
      n: p.length,
      c: p.colors ? [...p.colors] : undefined,
      hd: p.head,
      w: p.web ? { ...p.web } : undefined,
      wa: p.webAnchors ? [...p.webAnchors] : undefined,
      t: p.tilt ? [+p.tilt[0].toFixed(4), +p.tilt[1].toFixed(4)] : undefined,
      pineGarland: p.pineGarland,
    };
  }

  public captureEditorProp(id: number): PropSaveData | null {
    const prop = this.props.get(id);
    return prop && !this.transient.has(id) ? this.saveProp(prop) : null;
  }

  public restoreEditorProp(id: number, data: PropSaveData | null): void {
    this.remove(id);
    if (data) this.addSavedProp(data, id);
  }

  public captureEditorProps(): Map<number, PropSaveData> {
    const key = `${this.revision}|${this.terrain.revision}|${this.transientRevision}`;
    if (this.editorCapture?.key === key) return this.editorCapture.data;
    const result = new Map<number, PropSaveData>();
    for (const [id, prop] of this.props) {
      if (!this.transient.has(id)) result.set(id, this.saveProp(prop));
    }
    this.editorCapture = { key, data: result };
    return result;
  }

  public restoreEditorProps(data: ReadonlyMap<number, PropSaveData>): void {
    for (const id of this.props.keys()) {
      if (!data.has(id) && !this.transient.has(id)) this.remove(id);
    }
    for (const [id, saved] of data) {
      if (JSON.stringify(this.captureEditorProp(id)) !== JSON.stringify(saved)) this.restoreEditorProp(id, saved);
    }
  }

  public deserialize(data: PropSaveData[], generatedRocks: readonly GeneratedRockSave[] = []): void {
    this.clear();
    const incoming = new Set(generatedRocks.map((variant) => variant.id));
    for (const id of this.generatedRocks.keys()) if (!incoming.has(id)) this.restoreGeneratedRock(id, null);
    for (const variant of generatedRocks) this.restoreGeneratedRock(variant.id, variant);
    // Grounded props follow the current heightmap on load; this also repairs older saves after
    // terrain generation changes such as the expanded, deeper coastline.
    for (const prop of data) this.addSavedProp(prop);
  }

  private addSavedProp(data: PropSaveData, editorId?: number): void {
    const y = editorId !== undefined || data.g === false ? data.p[1] : undefined;
    const colors = Array.isArray(data.c) && data.c.length === 2 ? data.c : null;
    const id = this.add(data.type, data.p[0], data.p[2], data.r, data.s, y, data.g !== false,
      data.n, colors, data.w, data.wa, data.t, data.hd, editorId);
    if (id !== null && data.pineGarland === true) this.setPineGarland(id, true);
  }

  /** Default decoration so a fresh world does not look empty. */
  /**
   * Adds a station prop if the world has none of that type yet. Called for new worlds and after
   * loading a save, so worlds saved before the station existed still get one.
   */
  public ensureStation(type: string, x: number, z: number, rotationY = 0): void {
    for (const p of this.props.values()) if (p.type === type) return;
    this.add(type, x, z, rotationY, 1);
  }

  /** True when a generated `type` at x, z (scale) keeps its room from the props around it. */
  private hasRoom(type: string, x: number, z: number, scale: number): boolean {
    const r = (ROOM[type] ?? 0) * scale;
    if (!r) return true;
    const reach = (r + ROOM_MAX) * ROOM_SHARE;
    for (const other of Object.keys(ROOM)) {
      const size = PropSystem.cellSize(other);
      for (let cz = Math.floor((z - reach) / size); cz <= Math.floor((z + reach) / size); cz++) {
        for (let cx = Math.floor((x - reach) / size); cx <= Math.floor((x + reach) / size); cx++) {
          const b = this.batches.get(`${other}|${cx}|${cz}`);
          if (!b) continue;
          for (const id of b.ids) {
            const p = this.props.get(id)!;
            const need = (r + ROOM[other] * p.scale) * ROOM_SHARE;
            const dx = p.position.x - x;
            const dz = p.position.z - z;
            if (dx * dx + dz * dz < need * need) return false;
          }
        }
      }
    }
    return true;
  }

  /** `add` for generated props: skipped when it would crowd the props already there. */
  private addSpaced(type: string, x: number, z: number, rotationY: number, scale: number): number | null {
    return this.hasRoom(type, x, z, scale) ? this.add(type, x, z, rotationY, scale) : null;
  }

  /**
   * Older saves: removes generated trees standing too close to others (the earlier tree stays).
   * The farm's middle is left alone (trees the player placed there).
   */
  private thinForests(): void {
    const trees = [...this.props.values()]
      .filter((p) => (p.type === 'tree_pine' || p.type === 'tree_round') && Math.hypot(p.position.x, p.position.z) > 30 && !this.transient.has(p.id))
      .sort((a, b) => a.id - b.id);
    const CELL = 8;
    const kept = new Map<string, PropInstance[]>();
    const key = (cx: number, cz: number) => `${cx}|${cz}`;
    let removed = 0;
    for (const t of trees) {
      const rt = ROOM[t.type] * t.scale;
      const cx = Math.floor(t.position.x / CELL);
      const cz = Math.floor(t.position.z / CELL);
      let crowded = false;
      for (let dz = -1; dz <= 1 && !crowded; dz++) {
        for (let dx = -1; dx <= 1 && !crowded; dx++) {
          for (const o of kept.get(key(cx + dx, cz + dz)) ?? []) {
            const need = (rt + ROOM[o.type] * o.scale) * ROOM_SHARE;
            if (t.position.distanceToSquared(o.position) < need * need) {
              crowded = true;
              break;
            }
          }
        }
      }
      if (crowded) {
        this.remove(t.id);
        removed++;
        continue;
      }
      const k = key(cx, cz);
      if (!kept.has(k)) kept.set(k, []);
      kept.get(k)!.push(t);
    }
    if (removed) console.info(`[Props] thinned ${removed} crowded trees`);
  }

  public populateDefault(): void {
    const ring = (type: string, cx: number, cz: number, n: number, r0: number, r1: number, seed: number) => {
      let s = seed;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < n; i++) {
        // A few tries for a spot with room
        for (let tries = 0; tries < 4; tries++) {
          const a = rnd() * Math.PI * 2;
          const r = r0 + rnd() * (r1 - r0);
          if (this.addSpaced(type, cx + Math.cos(a) * r, cz + Math.sin(a) * r, rnd() * Math.PI * 2, 0.8 + rnd() * 0.5) !== null) break;
        }
      }
    };
    ring('tree_pine', 0, 0, 34, 46, 60, 7);
    ring('tree_round', 0, 0, 16, 44, 58, 11);
    ring('bush', 0, 0, 24, 36, 56, 23);
    ring('flowers', 0, 0, 20, 10, 40, 31);
    ring('rock_big', 0, 0, 5, 50, 60, 53);
    this.add('campfire', 4, 14, 0, 1);
    this.add('bench', 4, 16.6, Math.PI, 1);
    this.add('well', -6, 10, 0, 1);
    this.add('mailbox', 3, 5, -Math.PI / 2, 1);
    this.ensureStation('millstone', MILLSTONE_SPOT.x, MILLSTONE_SPOT.z);
    this.ensureStation(STORAGE_CHEST, STORAGE_CHEST_SPOT.x, STORAGE_CHEST_SPOT.z, Math.PI);
    this.add('lamp', 9, 12, 0, 1);
    this.add('hay', -3, 20, 0.4, 1);
    for (let i = 0; i < 5; i++) this.add('fence', 18 + i * 2, 24, 0, 1);
    this.populateWilderness();
    this.densifyForests(false);
  }

  /**
   * Older saves were generated with sparser forests: densify them a couple of frames from now, once
   * the physics broadphase knows the loaded buildings (so no tree grows through a house).
   */
  public queueForestUpgrade(): void {
    this.upgradeFrom = this.forestVersion;
    this.densifyIn = 2;
  }
  private upgradeFrom = FOREST_VERSION;

  /**
   * Second pass of forest trees between the first pass ones (roughly doubles forests; meadows,
   * bushes and rocks stay as they were). Keeps clear of other props, player-painted ground and,
   * when asked, of any collider (buildings, fences).
   */
  public densifyForests(checkColliders: boolean): void {
    this.densifyIn = -1;
    this.forestVersion = FOREST_VERSION;
    let s = 4242;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const STEP = 6.5;
    const water = worldSettings.waterLevel;
    const rot0 = new RAPIER.Quaternion(0, 0, 0, 1);
    const probe = checkColliders ? new RAPIER.Cylinder(1.5, 0.7) : null;
    for (let gz = -WORLD_HALF + STEP / 2; gz < WORLD_HALF; gz += STEP) {
      for (let gx = -WORLD_HALF + STEP / 2; gx < WORLD_HALF; gx += STEP) {
        const x = gx + rnd() * STEP;
        const z = gz + rnd() * STEP;
        const pick = rnd();
        const rot = rnd() * Math.PI * 2;
        const scale = 0.8 + rnd() * 0.55;
        const pineRoll = rnd();
        if (pick >= 0.7) continue;
        if (Math.hypot(x, z) < 66 || Math.hypot(x, z) > coastRadius(x, z) - 8) continue;
        const forest = fbm(x * 0.012 + 40, z * 0.012 - 13);
        if (forest <= -0.02) continue;
        const y = this.terrain.getHeight(x, z);
        if (y < water + 0.5 || y < riverWorld.waterLevelAt(x, z) + 0.5 || riverWorld.depthAt(x, z) > 0) continue;
        const slope = Math.abs(this.terrain.getHeight(x + 1, z) - y) + Math.abs(this.terrain.getHeight(x, z + 1) - y);
        if (slope > 1.1) continue;
        if (this.terrain.getTile(Math.floor(x), Math.floor(z)) !== TerrainTileType.GRASS) continue;
        const type = pineRoll < (y > 6 || forest > 0.3 ? 0.75 : 0.35) ? 'tree_pine' : 'tree_round';
        if (!this.hasRoom(type, x, z, scale)) continue;
        if (probe) {
          const hit = this.physics.world.intersectionWithShape(
            { x, y: y + 1.7, z }, rot0, probe,
            RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
            undefined, undefined, undefined,
            (c) => c.shape.type !== RAPIER.ShapeType.HeightField
          );
          if (hit) continue;
        }
        this.add(type, x, z, rot, scale);
      }
    }
  }

  /**
   * Forests, meadows and boulders across the island outside the original farm area. Deterministic,
   * so the same world comes out every time; densities follow noise, avoiding water and steep slopes.
   */
  public populateWilderness(): void {
    let s = 9001;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const STEP = 6.5;
    const water = worldSettings.waterLevel;
    for (let gz = -WORLD_HALF; gz < WORLD_HALF; gz += STEP) {
      for (let gx = -WORLD_HALF; gx < WORLD_HALF; gx += STEP) {
        const x = gx + rnd() * STEP;
        const z = gz + rnd() * STEP;
        const pick = rnd();
        const r = Math.hypot(x, z);
        if (r < 66 || r > coastRadius(x, z) - 8) continue;
        const y = this.terrain.getHeight(x, z);
        if (y < water + 0.5 || y < riverWorld.waterLevelAt(x, z) + 0.5 || riverWorld.depthAt(x, z) > 0) continue;
        const slope = Math.abs(this.terrain.getHeight(x + 1, z) - y) + Math.abs(this.terrain.getHeight(x, z + 1) - y);
        const forest = fbm(x * 0.012 + 40, z * 0.012 - 13);
        const rot = rnd() * Math.PI * 2;
        const scale = 0.8 + rnd() * 0.55;
        if (slope > 1.1) {
          if (pick < 0.12) this.addSpaced('rock_big', x, z, rot, scale);
        } else if (forest > -0.02) {
          // Forest: pines up high, round trees in the lowlands
          const pine = y > 6 || forest > 0.3 ? 0.75 : 0.35;
          if (pick < 0.7) this.addSpaced(rnd() < pine ? 'tree_pine' : 'tree_round', x, z, rot, scale);
          else if (pick < 0.78) this.addSpaced('bush', x, z, rot, scale);
        } else {
          // Meadows: scattered trees, bushes, flowers and stones
          if (pick < 0.05) this.addSpaced(rnd() < 0.5 ? 'tree_round' : 'tree_pine', x, z, rot, scale);
          else if (pick < 0.13) this.addSpaced('bush', x, z, rot, scale);
          else if (pick < 0.25) this.add('flowers', x, z, rot, scale);
          else if (pick >= 0.29 && pick < 0.3) this.add('rock_big', x, z, rot, scale);
        }
      }
    }
  }
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CrownLeafOptions, addCrownLeaves } from './CrownLeaves';
import { crownLeafTexture } from './CrownLeafTexture';
import { loadTreeBillboards } from './TreeBillboards';
import { addRingScallops } from './RingScallops';
import { loadPineCrown, trunkWithCrown } from './PineCrownModel';
import { injectPineGarland } from './PineGarlands';
import { injectNightLights, FOLIAGE_NIGHT_LIGHTS } from './NightLighting';
import { withVertexLightingQuality } from './VertexLightingQuality';
import { injectWaterline } from '../scene/WaterDetails';
import { injectSnowCover } from './SnowCover';
import { injectBark, markBark } from './BarkTexture';
import { buildCapTree, injectCrownCaps } from './CrownCaps';
import { vegetationSettings as veg } from './VegetationSettings';
import { HEDGE_HEIGHT, HEDGE_TILE, HEDGE_TYPE } from './Hedge';
import { BIRCH_PAINT, BIRCH_SHAPE, MAPLE_PAINT, MAPLE_SHAPE, TreePaint, crownBrightness, paintTree, reshapeOak } from './DerivedTrees';

const TREES_URL = `${import.meta.env.BASE_URL}models/trees_pack.glb`;
/** Uniform scale on top of the pack's own node scale (pine ~8.3 m, oak ~7.2 m tall). */
const MODEL_SCALE: Record<string, number> = { tree_pine: 1.2, tree_round: 1.1 };
/** Mesh name prefix in the pack -> prop type. The pack spells one pine node "pin_tree_lod2". */
const TYPE_OF: Record<string, string> = { pine: 'tree_pine', pin: 'tree_pine', oak: 'tree_round' };

/** Wind clock (s) for leaves and needles; geometry without a `sway` attribute stays rigid. */
const uTreeWind = { value: 0 };
const uLeafWind = { value: veg.leafWind };
/** Weather wind 0..1 (calm .. storm) and its eased value. */
let weatherWind = 0;
let weatherWindEased = 0;
/** The weather's wind (0 calm .. 1 storm): leaves and needles sway harder and faster in it. */
export function setFoliageWeatherWind(w: number): void {
  weatherWind = Math.max(0, Math.min(1, w));
}
/**
 * Advances the leaf wind by `dt` and sets its strength: the panel's values, raised by the
 * weather's wind (eased over a few seconds, so a storm builds up and dies down).
 */
export function stepTreeWind(dt: number): void {
  weatherWindEased += (weatherWind - weatherWindEased) * (1 - Math.exp(-dt * 0.4));
  const w = weatherWindEased;
  uTreeWind.value += dt * veg.leafWindSpeed * (1 + 1.6 * w);
  uLeafWind.value = veg.leafWind * (1 + 2.2 * w);
}

/** Bushes bent by the player, pets, the moped, ... at once (BushSway fills these). */
export const MAX_BENT_BUSHES = 8;
/** Per bent bush: world x, z of its instance, then its top's world XZ offset. */
// Kept on globalThis so a hot-reloaded copy of this module (Vite HMR) shares the uniforms the
// compiled bush material already reads, instead of BushSway writing into an orphaned copy.
const bendStore = globalThis as {
  __bushBend?: { value: THREE.Vector4[] }; __bushBendCount?: { value: number };
  __hedgeBend?: { value: THREE.Vector4[] }; __hedgeBendCount?: { value: number };
};
export const uBushBend = (bendStore.__bushBend ??= { value: Array.from({ length: MAX_BENT_BUSHES }, () => new THREE.Vector4()) });
export const uBushBendCount = (bendStore.__bushBendCount ??= { value: 0 });
export const uHedgeBend = (bendStore.__hedgeBend ??= { value: Array.from({ length: MAX_BENT_BUSHES }, () => new THREE.Vector4()) });
export const uHedgeBendCount = (bendStore.__hedgeBendCount ??= { value: 0 });

/**
 * Foliage material: vertex colours, double-sided (the pack's crowns are open underneath, so
 * looking up from below the trunk showed straight through them) and leaf wind. The bush variant
 * also leans the few bushes something is pushing through; trees never pay for that loop.
 */
function foliageMaterial(bend?: 'bush' | 'hedge', texturedCrown = false, pine = false, caps = false): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    injectNightLights(shader, FOLIAGE_NIGHT_LIGHTS);
    injectWaterline(shader);
    shader.uniforms.uTreeWind = uTreeWind;
    shader.uniforms.uLeafWind = uLeafWind;
    let head = `#include <common>
attribute float sway;
uniform float uTreeWind;
uniform float uLeafWind;`;
    let body = `#include <begin_vertex>
      ${pine ? '#ifdef USE_INSTANCING_COLOR\nif (instanceColor.r <= 0.0)\n#endif' : ''}
      {
        // Each tree (instance) and each part of the crown flutters out of phase
        float ph = position.y * 0.9 + position.x * 0.7;
        #ifdef USE_INSTANCING
          ph += dot(instanceMatrix[3].xz, vec2(0.37, 0.23));
        #endif
        float w = sin(uTreeWind * 2.1 + ph) + 0.5 * sin(uTreeWind * 3.7 + ph * 1.7);
        transformed += vec3(w, 0.35 * cos(uTreeWind * 2.9 + ph), 0.6 * w) * (uLeafWind * sway);
      }`;
    if (bend) {
      const hedge = bend === 'hedge';
      shader.uniforms.uBushBend = hedge ? uHedgeBend : uBushBend;
      shader.uniforms.uBushBendCount = hedge ? uHedgeBendCount : uBushBendCount;
      head += `
uniform vec4 uBushBend[${MAX_BENT_BUSHES}];
uniform int uBushBendCount;`;
      body += `
      #ifdef USE_INSTANCING
      {
      mat3 im = mat3(instanceMatrix);
      float scaleSq = dot(im[0], im[0]);
      vec2 bendXZ = vec2(0.0);
      ${hedge ? `
      // Sample by the rest position of the vertex so both sections move their shared edge together.
      vec2 restXZ = (instanceMatrix * vec4(position, 1.0)).xz;
      float tileSize = ${HEDGE_TILE} * sqrt(scaleSq);` : ''}
      for (int i = 0; i < ${MAX_BENT_BUSHES}; i++) {
        if (i >= uBushBendCount) break;
        vec4 bb = uBushBend[i];
        ${hedge ? `
        vec2 weight = max(vec2(0.0), 1.0 - abs(restXZ - bb.xy) / tileSize);
        bendXZ += bb.zw * (weight.x * weight.y);` : `
        vec2 d = instanceMatrix[3].xz - bb.xy;
        if (dot(d, d) > 0.0025) continue;
        bendXZ = bb.zw;
        break;`}
      }
      // World-space lean into the instance's frame, with the base fixed.
      vec3 lb = (transpose(im) * vec3(bendXZ.x, 0.0, bendXZ.y)) / max(scaleSq, 0.000001);
      float k = clamp(position.y / ${hedge ? HEDGE_HEIGHT : '1.0'}, 0.0, 1.3);
      k *= k;
      transformed.xz += lb.xz * k;
      transformed.y -= dot(lb.xz, lb.xz) * 0.5 * k;
      }
      #endif`;
    }
    if (texturedCrown) {
      shader.uniforms.tCrownLeaves = { value: crownLeafTexture() };
      head += '\nattribute vec3 crownUv;\nvarying vec3 vCrownUv;';
      body += '\nvCrownUv = crownUv;';
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tCrownLeaves;\nvarying vec3 vCrownUv;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          if (vCrownUv.z > 0.5) diffuseColor.rgb *= 0.30 + 0.92 * texture2D(tCrownLeaves, vCrownUv.xy).r;`);
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', head).replace('#include <begin_vertex>', body);
    if (pine) injectPineGarland(shader);
    if (!bend) injectBark(shader);
    if (caps) injectCrownCaps(shader);
    injectSnowCover(shader);
  };
  mat.customProgramCacheKey = () => caps ? 'tree-wind-caps' : pine ? 'pine-wind-garland' : texturedCrown ? 'tree-wind-crown-map' : bend ? `${bend}-wind-bend` : 'tree-wind';
  return withVertexLightingQuality(mat);
}

export const TREE_MATERIAL = foliageMaterial();
const PINE_MATERIAL = foliageMaterial(undefined, false, true);
export const CROWN_LOD_MATERIAL = foliageMaterial(undefined, true);
/** The near oak: painted leaf caps with cut-out rims (CrownCaps). Plain geometry draws as with TREE_MATERIAL. */
export const CAP_TREE_MATERIAL = foliageMaterial(undefined, false, false, true);
export const BUSH_MATERIAL = foliageMaterial('bush');
const HEDGE_MATERIAL = foliageMaterial('hedge');
/** The material a model type draws with. */
export const foliageMaterialOf = (type: string): THREE.Material =>
  type === 'tree_pine' ? PINE_MATERIAL : type === HEDGE_TYPE ? HEDGE_MATERIAL : type === 'bush' ? BUSH_MATERIAL : type === 'tree_round' ? CAP_TREE_MATERIAL : TREE_MATERIAL;
/** The material for a loose copy of a tree's own mesh (chopped, falling). */
export const treeMaterialFor = (g: THREE.BufferGeometry): THREE.Material => g.hasAttribute('capUv') ? CAP_TREE_MATERIAL : TREE_MATERIAL;
/** Leaf options from the vegetation panel; seeds keep every rebuild the same tree. */
const oakLeaves = (): CrownLeafOptions => ({
  count: veg.oakCount, spacing: veg.oakSpacing, size: veg.oakSize, offset: veg.oakOffset,
  innerShade: veg.oakInnerShade, seed: 1337, shape: 'scale', lightFrom: 'centre',
});
const pineNeedles = (): CrownLeafOptions => ({
  count: veg.pineCount, spacing: veg.pineSpacing, size: veg.pineLength, width: veg.pineWidth,
  offset: veg.pineOffset, innerShade: veg.pineInnerShade, seed: 4242, shape: 'scallop', lightFrom: 'axis',
});
/**
 * Maple: five-lobed leaves, larger and about half as many as the oak's scales (each costs 10
 * triangles to the scale's 4), so the near maple stays close to the oak's triangle count.
 */
const mapleLeaves = (): CrownLeafOptions => ({
  ...oakLeaves(), count: Math.round(veg.oakCount * 0.5), size: veg.oakSize * 1.55, spacing: veg.oakSpacing * 1.35, seed: 9157, shape: 'maple',
});
/** Birch: smaller, denser round leaves on the slimmer crown. */
const birchLeaves = (): CrownLeafOptions => ({ ...oakLeaves(), size: veg.oakSize * 0.72, spacing: veg.oakSpacing * 0.78, seed: 5521 });
/** Colours of the oak-derived trees, applied after their leaves (the oak's crown brightness as reference). */
const PAINT: Record<string, TreePaint> = { tree_maple: MAPLE_PAINT, tree_birch: BIRCH_PAINT };
let oakCrownBrightness = 1;
export const bushLeaves = (): CrownLeafOptions => ({
  count: veg.bushCount, spacing: veg.bushSpacing, size: veg.bushSize, offset: veg.bushOffset,
  innerShade: veg.bushInnerShade, seed: 777, shape: 'scale', lightFrom: 'centre',
});

/** Per prop type: LOD geometries, index 0 = nearest / most detailed. */
export type TreeLods = Record<string, THREE.BufferGeometry[]>;

let lods: TreeLods | null = null;
let loading: Promise<TreeLods | null> | null = null;
/** The pack's meshes as loaded (no crown shade, no leaves), so the panel can rebuild from them. */
let raw: TreeLods | null = null;
/** The hand-made pine crown (public/models/pine_crown.gltf), null when it failed to load. */
let pineCrown: THREE.BufferGeometry | null = null;
/** Bumped whenever `lods` is replaced (leaf rebuild). */
export let treeLodsRevision = 0;

export function getTreeLods(): TreeLods | null {
  return lods;
}

/** Loads the oak and pine (3 LODs each) from the trees pack once; the bush (2 LODs) is built here. */
export function loadTreeModels(): Promise<TreeLods | null> {
  if (loading) return loading;
  loading = Promise.all([new GLTFLoader().loadAsync(TREES_URL), loadPineCrown(), loadTreeBillboards()])
    .then(([gltf, crown]) => {
      pineCrown = crown;
      const out: Record<string, THREE.BufferGeometry[]> = {};
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const m = /^(pine|pin|oak)_tree_lod(\d)$/i.exec(mesh.name);
        if (!m) return;
        const type = TYPE_OF[m[1].toLowerCase()];
        const level = Number(m[2]) - 1;
        (out[type] ??= [])[level] = prepare(mesh, type, level);
      });
      for (const [type, list] of Object.entries(out)) {
        if (list.length !== 3 || list.some((g) => !g)) throw new Error(`trees_pack.glb: ${type} needs lod1..lod3`);
      }
      if (!out.tree_pine || !out.tree_round) throw new Error('trees_pack.glb: pine or oak missing');
      out.bush = [bushSphere(2), bushSphere(1)];
      // Maple and birch: the oak's LODs reshaped (shared material and LOD scheme, no new assets)
      oakCrownBrightness = crownBrightness(out.tree_round[0]);
      out.tree_maple = out.tree_round.map((g) => reshapeOak(g, MAPLE_SHAPE));
      out.tree_birch = out.tree_round.map((g) => reshapeOak(g, BIRCH_SHAPE));
      raw = out;
      lods = buildLods(raw);
      return lods;
    })
    .catch((err) => {
      console.warn('[Trees] trees_pack.glb failed to load, keeping procedural trees', err);
      return null;
    });
  return loading;
}

/**
 * Rebuilds leaves, needles and crown shade from the vegetation settings. The old geometries are
 * disposed; callers re-read `getTreeLods()` (PropSystem swaps every cell over).
 */
export function rebuildTreeLeaves(): TreeLods | null {
  if (!raw || !lods) return lods;
  const old = lods;
  lods = buildLods(raw);
  treeLodsRevision++;
  for (const list of Object.values(old)) list.forEach((g) => g.dispose());
  return lods;
}

/**
 * Near oaks get painted leaf caps, near maples and birches leaf scales, near pines needle blades and near bushes small scales, over a
 * darkened crown. The middle mesh LOD uses vertex colours.
 * The far oak-derived mesh fallback uses baked leaf relief and a few silhouette scales.
 */
function buildLods(src: TreeLods): TreeLods {
  const out: TreeLods = {};
  const plans: [string, boolean, () => CrownLeafOptions][] = [
    ['tree_round', veg.oakLeaves, oakLeaves],
    ['tree_maple', veg.oakLeaves, mapleLeaves],
    ['tree_birch', veg.oakLeaves, birchLeaves],
    ['tree_pine', veg.pineNeedles, pineNeedles],
    ['bush', veg.bushLeaves, bushLeaves],
  ];
  for (const [type, on, opts] of plans) {
    const shade = type === 'tree_pine' ? veg.pineCrownShade : 1;
    const list = src[type].map((g) => shadeCrown(g, shade));
    if (on) {
      const near = list[0];
      const leafOptions = opts();
      // The pine: the hand-made crown on the pack's trunk, or generated rows of paws around it
      list[0] =
        type === 'tree_pine' && veg.pineModelCrown && pineCrown
          ? trunkWithCrown(near, pineCrown)
          : type === 'tree_pine'
          ? addRingScallops(near, {
              pawsPerRow: veg.pineCount, width: veg.pineWidth, droop: veg.pineLength, overhang: veg.pineOffset,
              rowStep: veg.pineSpacing, innerShade: veg.pineInnerShade, keepCrown: veg.pineKeepCrown, seed: 4242,
            })
          : type === 'tree_round' && veg.oakCaps
          ? buildCapTree(near)
          : addCrownLeaves(near, leafOptions);
      if (list[0] !== near) near.dispose();
      const farLevel = list.length - 1;
      const base = list[farLevel];
      const uv = base.getAttribute('crownUv') as THREE.BufferAttribute | undefined;
      if (uv) {
        const smallCrown = type === 'tree_birch';
        const detailed = addCrownLeaves(base, {
          ...leafOptions,
          count: Math.min(leafOptions.count, 18),
          spacing: smallCrown ? 0.78 : 1,
          size: 1.08 * (smallCrown ? 0.74 : 1),
          offset: 0.09,
          // Darken the inner crown like the near LOD. The scales keep their own tip lighting.
          innerShade: Math.min(0.9, leafOptions.innerShade + 0.04),
          shape: 'scale',
        });
        if (detailed !== base) {
          // The added scales use their own vertex colours. The texture only covers the base.
          const crownUv = new Float32Array(detailed.getAttribute('position').count * 3);
          crownUv.set(uv.array);
          detailed.setAttribute('crownUv', new THREE.BufferAttribute(crownUv, 3));
          list[farLevel] = detailed;
          base.dispose();
        }
      }
    } else {
      for (const g of list) g.deleteAttribute('crownUv');
    }
    const paint = PAINT[type];
    if (paint) for (const g of list) paintTree(g, paint, oakCrownBrightness);
    if (type !== 'bush') list.forEach(markBark);
    out[type] = list;
  }
  return out;
}

/** Copy of `g` with its green (crown) vertices multiplied by `k`. */
function shadeCrown(g: THREE.BufferGeometry, k: number): THREE.BufferGeometry {
  const out = g.clone();
  if (k === 1) return out;
  const c = out.getAttribute('color') as THREE.BufferAttribute;
  for (let i = 0; i < c.count; i++) {
    const r = c.getX(i), gr = c.getY(i), b = c.getZ(i);
    if (gr > r && gr > b) c.setXYZ(i, r * k, gr * k, b * k);
  }
  return out;
}

const BUSH_COLOR = new THREE.Color(0x3f8a3a);

/** The bush: one slightly squashed sphere (the leaves give it its lumpy outline). */
function bushSphere(detail: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.62, detail);
  g.deleteAttribute('uv');
  g.scale(1.2, 0.85, 1.1);
  g.translate(0, 0.48, 0);
  const n = g.getAttribute('position').count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([BUSH_COLOR.r, BUSH_COLOR.g, BUSH_COLOR.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.addGroup(0, n, 0);
  g.computeBoundingSphere();
  return g;
}

/**
 * Bakes the node transform in, keeps position / normal / RGB vertex colour (the pack has no
 * textures) and adds the single material group the props' material array expects.
 */
function prepare(mesh: THREE.Mesh, type: string, level: number): THREE.BufferGeometry {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', src.getAttribute('position').clone());
  g.setAttribute('normal', src.getAttribute('normal').clone());
  const c = src.getAttribute('color');
  const n = g.getAttribute('position').count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = c ? c.getX(i) : 1;
    rgb[i * 3 + 1] = c ? c.getY(i) : 1;
    rgb[i * 3 + 2] = c ? c.getZ(i) : 1;
  }
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  const uv = src.getAttribute('uv');
  if (type === 'tree_round' && level === 2 && c && uv) {
    // The pack already unwraps the crown at its seam. Store the mask before maple and birch repaint it.
    const crownUv = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      crownUv[i * 3] = uv.getX(i) * 4;
      crownUv[i * 3 + 1] = uv.getY(i) * 2;
      crownUv[i * 3 + 2] = c.getY(i) > c.getX(i) && c.getY(i) > c.getZ(i) ? 1 : 0;
    }
    g.setAttribute('crownUv', new THREE.BufferAttribute(crownUv, 3));
  }
  if (src.index) g.setIndex(src.index.clone());
  const s = MODEL_SCALE[type] ?? 1;
  g.applyMatrix4(new THREE.Matrix4().makeScale(s, s, s).multiply(mesh.matrixWorld));
  g.addGroup(0, g.index ? g.index.count : n, 0);
  g.computeBoundingSphere();
  return g;
}

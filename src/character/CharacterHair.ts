import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { bakeHairTail, HAIR_TAIL_OFFSETS, HAIR_TAILS, hairIslands, HairTail, hasHairTail } from './HairTail';
import { tuckHair, type HatFit } from './HatHair';

export const hairstyles = {
  Hair6: '6 · Коротка стрижка',
  Hair12: '12 · Довгі хвилі (жіноча)',
  Hair13: '13 · Каре з чубчиком (жіноча)',
  Hair14: '14 · Андеркат із пасмами',
  Hair15: '15 · Зачесана вгору',
  Hair16: '16 · Кучері з проділом',
  Hair17: '17 · Довга з проділом',
  Hair18: '18 · Афро з фейдом',
  Hair19: '19 · Дреди',
  Hair20: '20 · Зачесана з фейдом',
  Hair21: '21 · Пучок (жіноча)',
  Hair22: '22 · Напівзібрана з пучком (жіноча)',
  Hair23: '23 · Високий хвіст (жіноча)',
  Hair24: '24 · Дві коси (жіноча)',
  Hair25: '25 · Каре з прямим чубчиком (жіноча)',
  Hair26: '26 · Два хвостики (жіноча)',
  Hair27: '27 · Два пучки (жіноча)',
  Hair28: '28 · Розпатлана коротка',
  Hair29: '29 · Їжачок із фейдом',
  Hair30: '30 · Шторка з проділом',
  Hair31: '31 · Кучерява з чубчиком',
};

export type Hairstyle = keyof typeof hairstyles;

/** Worn by women only; every other hairstyle goes to the men. */
export const FEMININE_HAIRSTYLES: readonly Hairstyle[] = [
  'Hair12', 'Hair13', 'Hair21', 'Hair22', 'Hair23', 'Hair24', 'Hair25', 'Hair26', 'Hair27',
];
export const HAIR_OVERLAY = 'CHARACTER_HAIR_OVERLAY';
/** Define that compiles the ponytail bend into the vertex shader; only set for geometry with a tail. */
export const HAIR_TAIL_BEND = 'CHARACTER_HAIR_TAIL_BEND';

/** Sheen strength: the soft band of light across the strands, and the glow along the silhouette. */
const SHEEN = 5.5;
const RIM = 0.9;
/** Higher values make the sheen band narrower with a crisper edge. */
const SHEEN_HARDNESS = 40;
/** The sheen fades out between these distances (m) and costs nothing beyond them. */
const SHEEN_NEAR = 10;
const SHEEN_FAR = 15;
/** Shared by every hair material, so the graphics setting toggles the sheen without recompiling shaders. */
const sheenLevel = { value: 1 };

export function setHairSheen(enabled: boolean): void {
  sheenLevel.value = enabled ? 1 : 0;
}

let library: Promise<Map<string, THREE.BufferGeometry>> | undefined;

export function preloadHairstyles() {
  return loadLibrary();
}

async function loadHair(id: Hairstyle) {
  const geometry = (await loadLibrary()).get(id);
  if (!geometry) throw new Error(`Missing hairstyle ${id}`);
  return geometry;
}

function loadLibrary() {
  return library ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/hairstyles.glb`)
    .then(({ scene }) => {
      const shapes = new Map<string, THREE.BufferGeometry>();
      // The Blender display grid uses object translations. Vertices are head-local.
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          bakeHairTail(node.geometry, HAIR_TAILS[node.name]);
          bakeHairTone(node.geometry);
          shapes.set(node.name, node.geometry);
        }
      });
      return shapes;
    }).catch((error) => {
      library = undefined;
      throw error;
    });
}

/** Roots and tips differ by this much, and neighbouring strands by up to this much either way. */
const TIP_LIGHT = 0.16;
const STRAND_VARIATION = 0.09;

/** Bakes lighter tips and a slightly different tone per strand into the vertex colors, free at render time. */
function bakeHairTone(geometry: THREE.BufferGeometry): void {
  const color = geometry.getAttribute('color');
  if (!color || !geometry.index || geometry.userData.hairTone) return;
  geometry.userData.hairTone = true;
  const position = geometry.getAttribute('position');
  const island = hairIslands(geometry);
  const strands = new Map<number, { top: number; bottom: number; tone: number }>();
  for (let i = 0; i < position.count; i++) {
    const key = island(i);
    let strand = strands.get(key);
    if (!strand) {
      const noise = Math.sin((strands.size + 1) * 12.9898) * 43758.5453;
      strands.set(key, strand = { top: -Infinity, bottom: Infinity, tone: (noise - Math.floor(noise)) * 2 - 1 });
    }
    strand.top = Math.max(strand.top, position.getY(i));
    strand.bottom = Math.min(strand.bottom, position.getY(i));
  }
  for (let i = 0; i < position.count; i++) {
    // Alpha above 1 marks accessories, which keep their own color.
    if (color.itemSize > 3 && color.getW(i) > 1.5) continue;
    const { top, bottom, tone } = strands.get(island(i))!;
    const height = top - bottom;
    const along = height > 1e-4 ? (top - position.getY(i)) / height : 0.5;
    // Short tufts get little gradient, long strands all of it.
    const shade = 1 + STRAND_VARIATION * tone + TIP_LIGHT * (along - 0.5) * Math.min(1, height);
    color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade);
  }
}

/**
 * Vertex alpha below 1 fades shaved sides into the skin while the mesh stays opaque; above 1 it marks
 * accessories (hair ties) that keep their own color. Without `skin` the tone is a per-instance attribute.
 */
export function applyHairShader(material: THREE.MeshLambertMaterial, skin?: THREE.Color, tail?: HairTail): void {
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  const instanced = !skin;
  material.defines = { ...material.defines, [HAIR_OVERLAY]: 1 };
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.uniforms.hairSheenLevel = sheenLevel;
    if (skin) shader.uniforms.hairSkin = { value: skin };
    // Ponytail bend: the Verlet chain offsets (per instance attributes or uniforms) shift vertices by tail weight.
    if (!instanced) shader.uniforms.hairTailD = { value: tail?.offsets ?? EMPTY_TAIL };
    shader.vertexShader = `#ifdef ${HAIR_TAIL_BEND}
attribute vec4 hairTailS;
attribute vec3 hairTailAxis;
${instanced ? 'attribute vec3 hairTail0;\nattribute vec3 hairTail1;\nattribute vec3 hairTail2;\nattribute vec3 hairTail3;' : 'uniform vec3 hairTailD[4];'}
vec3 hairTailShift(float s, vec3 a, vec3 b, vec3 c) {
  float x = s * 3.0;
  return x < 1.0 ? a * x : x < 2.0 ? mix(a, b, x - 1.0) : mix(b, c, min(x - 2.0, 1.0));
}
// Turns a cross-section of a paired tail with the bend; shifting alone would shear it flat.
vec3 hairTailTurn(float s, vec3 arm, vec3 axis, vec3 a, vec3 b, vec3 c) {
  float x = s * 3.0;
  vec3 change = mix(mix(a, b - a, clamp(x - 0.5, 0.0, 1.0)), c - b, clamp(x - 1.5, 0.0, 1.0));
  vec3 from = normalize(axis);
  vec3 to = normalize(axis + change);
  vec3 turn = cross(from, to);
  float along = dot(from, to);
  return arm * (along - 1.0) + cross(turn, arm) + turn * (dot(turn, arm) / max(1.0 + along, 0.1));
}
#endif
varying vec3 hairAxis;
` + (instanced ? 'attribute vec3 characterSkin;\nvarying vec3 hairSkin;\n' : '') +
      shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef ${HAIR_TAIL_BEND}
// Below -2: front strands, which share one offset. Otherwise the chain, negated for loose hair, above 2 for tails beside the head.
float hairWeight = hairTailS.x;
vec3 hairA = ${instanced ? 'hairTail0' : 'hairTailD[0]'};
vec3 hairB = ${instanced ? 'hairTail1' : 'hairTailD[1]'};
vec3 hairC = ${instanced ? 'hairTail2' : 'hairTailD[2]'};
if (hairWeight > 1.5) {
  // A tail beside the head moves as one piece: its whole cross-section stops at the same sideways limit.
  float hairSide = sign(position.x);
  hairA.x = hairSide * max(hairA.x * hairSide, 0.0);
  hairB.x = hairSide * max(hairB.x * hairSide, 0.0);
  hairC.x = hairSide * max(hairC.x * hairSide, 0.0);
  hairWeight -= 2.0;
}
vec3 hairShift = hairWeight < -1.5
  ? ${instanced ? 'hairTail3' : 'hairTailD[3]'} * (-2.0 - hairWeight)
  : hairTailShift(abs(hairWeight), hairA, hairB, hairC);
if (hairWeight < 0.0) {
  // Loose strands slide around or away from the head axis, never into the head.
  vec2 hairOut = normalize(position.xz + vec2(0.0, 1e-4));
  hairShift.xz -= hairOut * min(dot(hairShift.xz, hairOut), 0.0);
} else if (dot(hairTailAxis, hairTailAxis) > 0.0) {
  hairShift += hairTailTurn(hairWeight, hairTailS.yzw, hairTailAxis, hairA, hairB, hairC);
}
transformed += hairShift;
#endif
// Up axis of the head in view space: strands run down it, across the surface.
vec3 hairUp = vec3(0.0, 1.0, 0.0);
#ifdef USE_INSTANCING
hairUp = mat3(instanceMatrix) * hairUp;
#endif
hairAxis = normalize((modelViewMatrix * vec4(hairUp, 0.0)).xyz);`)
      .replace('#include <color_vertex>', `#include <color_vertex>
${instanced ? 'hairSkin = characterSkin;' : ''}
#ifdef USE_COLOR_ALPHA
  if (color.a > 1.5) vColor = color;
#endif`);
    shader.fragmentShader = `${instanced ? 'varying' : 'uniform'} vec3 hairSkin;\nvarying vec3 hairAxis;\nuniform float hairSheenLevel;\n` +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
#ifdef USE_COLOR_ALPHA
  diffuseColor = vec4(vColor.a > 1.5 ? vColor.rgb : mix(hairSkin, diffuseColor.rgb, min(vColor.a, 1.0)), 1.0);
#endif`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
float hairSheen = hairSheenLevel * (1.0 - smoothstep(${SHEEN_NEAR.toFixed(1)}, ${SHEEN_FAR.toFixed(1)}, vViewPosition.z));
#ifdef USE_COLOR_ALPHA
hairSheen *= vColor.a > 1.5 ? 0.0 : min(vColor.a, 1.0);
#endif
if (hairSheen > 0.0) {
  vec3 hairView = normalize(vViewPosition);
  // Simplified Kajiya-Kay: the strand direction is the head axis laid onto the surface, lit from above the viewer.
  float hairSlope = dot(normal, hairAxis);
  vec3 hairHalf = normalize(hairView + hairAxis);
  float hairAlong = dot(hairAxis - normal * hairSlope, hairHalf);
  float hairFacing = max(dot(normal, hairView), 0.0);
  float hairBand = max(1.0 - hairAlong * hairAlong * ${SHEEN_HARDNESS.toFixed(1)}, 0.0);
  hairBand *= hairBand * hairFacing * (1.0 - hairSlope * hairSlope);
  float hairRim = 1.0 - hairFacing;
  hairRim *= hairRim * hairRim;
  // Undo the albedo to get the light that reached this point, so the sheen dims at night and shows on dark hair.
  float hairAlbedo = max(dot(diffuseColor.rgb, vec3(0.3333)), 0.001);
  float hairDirect = dot(reflectedLight.directDiffuse, vec3(0.3333)) / hairAlbedo;
  float hairAmbient = dot(reflectedLight.indirectDiffuse, vec3(0.3333)) / hairAlbedo;
  vec3 hairTint = pow(max(diffuseColor.rgb, vec3(0.004)), vec3(0.65));
  reflectedLight.directDiffuse += hairSheen * hairTint *
    (hairBand * ${SHEEN.toFixed(3)} * hairDirect + hairRim * ${RIM.toFixed(3)} * (hairDirect + hairAmbient) * 0.5);
}`);
  };
  material.customProgramCacheKey = () => `${cacheKey}|character-hair-sheen${instanced ? '-instanced' : ''}`;
  material.needsUpdate = true;
}

const EMPTY_TAIL = Array.from({ length: HAIR_TAIL_OFFSETS }, () => new THREE.Vector3());

type HairMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;

export class CharacterHair {
  private original?: { mesh: HairMesh; shape: THREE.BufferGeometry; offset: THREE.Vector3; tint: THREE.Color };
  private shape?: THREE.BufferGeometry;
  private hat: HatFit | null = null;
  /** The hairstyle shaped to fit under the hat, and what it was made from. */
  private tucked?: { shape: THREE.BufferGeometry; hat: HatFit; geometry: THREE.BufferGeometry };
  private selection: Hairstyle | null = null;
  private request = 0;
  private readonly tone = new THREE.Color(0x553326);
  /** Verlet ponytail state; inactive for styles without a hanging tail. */
  readonly tail = new HairTail();

  get style() { return this.selection; }
  get color() { return '#' + this.tone.getHexString(); }

  bind(mesh: HairMesh) {
    this.original = { mesh, shape: mesh.geometry, offset: mesh.position.clone(), tint: mesh.material.color.clone() };
    // The player's mesh is drawn directly; instanced NPCs step the same chain from the renderer instead.
    mesh.onBeforeRender = () => this.tail.step(mesh.matrixWorld, performance.now());
    this.update();
  }

  async setStyle(id: Hairstyle) {
    const request = ++this.request;
    const shape = await loadHair(id);
    if (request !== this.request) return;
    this.selection = id;
    this.shape = shape;
    this.update();
  }

  setColor(color: THREE.ColorRepresentation) {
    this.tone.set(color);
    this.update();
  }

  /** Shapes the hair to fit under a hat; null lets it out again. */
  setHat(fit: HatFit | null) {
    this.hat = fit;
    this.update();
  }

  /** The selected hairstyle as worn: tucked under the hat if there is one. */
  private wornShape(): THREE.BufferGeometry | undefined {
    const { shape, hat, tucked } = this;
    if (tucked && tucked.shape === shape && tucked.hat === hat) return tucked.geometry;
    tucked?.geometry.dispose();
    this.tucked = shape && hat ? { shape, hat, geometry: tuckHair(shape, hat) } : undefined;
    return this.tucked?.geometry ?? shape;
  }

  private update() {
    if (!this.original) return;
    const { mesh, shape, offset, tint } = this.original;
    mesh.geometry = this.wornShape() ?? shape;
    // Only tail styles pay for the bend: it is compiled in or out with the geometry.
    const bend = hasHairTail(mesh.geometry);
    if (!!mesh.material.defines?.[HAIR_TAIL_BEND] !== bend) {
      const defines = { ...mesh.material.defines };
      if (bend) defines[HAIR_TAIL_BEND] = 1; else delete defines[HAIR_TAIL_BEND];
      mesh.material.defines = defines;
      mesh.material.needsUpdate = true;
    }
    this.tail.configure(this.selection && this.shape ? HAIR_TAILS[this.selection] : undefined);
    if (this.shape) mesh.position.set(0, 0, 0);
    else mesh.position.copy(offset);
    // Lambert combines the per-character tint with Blender's shared COLOR_0 shading.
    mesh.material.color.copy(this.shape ? this.tone : tint);
  }
}

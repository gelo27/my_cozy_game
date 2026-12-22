import * as THREE from 'three';
import { injectNightLights } from '../world/NightLighting';
import { injectWaterline } from '../scene/WaterDetails';
import { FISH_SWIM_GLSL } from '../entities/FishModels';

/**
 * How an animal's vertices move. All motion runs in the vertex shader from a per-instance
 * `aAnim` (phase, rate, amplitude, extra) and one shared clock, so the CPU only writes a matrix
 * and four floats per visible animal.
 *
 * Body parts are tagged per vertex (`aPart`):
 * - FLAP: 1 / 2 = left / right wing, rotated about the body's long axis. aAnim.z = flap angle.
 * - SWIM: the body sways sideways, more toward the tail (-Z). aAnim.z = sway amplitude.
 * - WALK: 1..4 = legs FL, FR, BL, BR swing about their hip (`aHip` = hip height),
 *         5 = head bobs, 6 = tail wags. aAnim.z = stride amplitude (0 when standing),
 *         aAnim.w = gait: 0 = trot (diagonal pairs), 1 = bound (front pair, then back pair).
 *
 * The modelled animals (AnimalModels) blend between modelled poses, normals included:
 * - GULL: aAnim.z = flap angle, aAnim.w = 0 flying .. 1 standing with the wings folded.
 * - MALLARD: aAnim.z = 0 afloat .. 1 flying, aAnim.w = 0 hen, 1 drake.
 * - HARE: aAnim.z = stride amplitude, aAnim.w = 0 on all fours .. 1 sitting up.
 */
export type AnimalAnimMode = 'flap' | 'swim' | 'walk' | PosedMode;
type PosedMode = 'gull' | 'mallard' | 'hare';

export const PART = { BODY: 0, WING_L: 1, WING_R: 2, LEG_FL: 1, LEG_FR: 2, LEG_BL: 3, LEG_BR: 4, HEAD: 5, TAIL: 6 } as const;

/** Shared clock for every animal material (seconds, wraps to keep float precision). */
export const animalTime = { value: 0 };

const DEFORM: Record<Exclude<AnimalAnimMode, PosedMode>, string> = {
  flap: `
    if (aPart > 0.5) {
      float side = aPart < 1.5 ? -1.0 : 1.0;
      float ang = sin(aph) * aAnim.z * side;
      float c = cos(ang), s = sin(ang);
      transformed.xy = vec2(c * transformed.x - s * transformed.y, s * transformed.x + c * transformed.y);
    }`,
  swim: `
    transformed = swimFish(transformed, uLength, aph, aAnim.z, 0.0);`,
  walk: `
    if (aPart > 0.5 && aPart < 4.5) {
      float front = aPart < 2.5 ? 1.0 : 0.0;
      float left = mod(aPart, 2.0) > 0.5 ? 1.0 : 0.0;
      // trot: FL+BR together; bound: both fronts together, both backs half a cycle later
      float legPh = mix(abs(front - left) * 3.14159, (1.0 - front) * 3.14159, aAnim.w);
      float sw = sin(aph + legPh) * aAnim.z;
      float lever = max(0.0, aHip - transformed.y);
      transformed.z += sw * lever;
      transformed.y += max(0.0, cos(aph + legPh)) * aAnim.z * lever * 0.35;
    } else if (aPart > 4.5 && aPart < 5.5) {
      transformed.y += sin(aph * 2.0) * aAnim.z * 0.04 * uLength;
    } else if (aPart > 5.5) {
      transformed.x += sin(aph * 1.5) * (0.05 + aAnim.z * 0.05) * uLength;
    }`,
};

/** Raises a wing about its shoulder by `a` and its outer half about the elbow by `b` more. */
const WING_GLSL = `
void beatWing(inout vec3 p, inout vec3 n, float side, vec2 shoulder, vec2 elbow, float a, float b) {
  vec2 q = vec2(p.x * side, p.y) - shoulder;
  vec2 m = vec2(n.x * side, n.y);
  vec2 e = elbow - shoulder;
  b *= smoothstep(e.x - 0.06, e.x + 0.06, q.x);
  mat2 outer = mat2(cos(b), sin(b), -sin(b), cos(b));
  mat2 inner = mat2(cos(a), sin(a), -sin(a), cos(a));
  q = inner * (e + outer * (q - e)) + shoulder;
  m = inner * outer * m;
  p.xy = vec2(q.x * side, q.y);
  n.xy = vec2(m.x * side, m.y);
}`;

/** Each sets the animated position `aP` and normal `aN` in the model's space. */
const POSED: Record<PosedMode, { decl: string; pose: string; color?: string }> = {
  gull: {
    decl: `attribute vec3 aPose1; attribute vec3 aPoseN1;${WING_GLSL}`,
    pose: `
    aP = mix(position, aPose1, aAnim.w);
    aN = mix(normal, aPoseN1, aAnim.w);
    if (aPart > 0.5) {
      float beat = aAnim.z * (1.0 - aAnim.w);
      beatWing(aP, aN, aPart < 1.5 ? -1.0 : 1.0, vec2(0.03, 0.045), vec2(0.34, 0.09), sin(aph) * beat, sin(aph - 0.9) * beat * 0.55);
    }`,
  },
  mallard: {
    decl: `attribute vec3 aPose1; attribute vec3 aPoseN1; attribute vec3 aDrake; attribute vec3 aTail;${WING_GLSL}`,
    pose: `
    float afloat = 1.0 - aAnim.z;
    aP = mix(position, aPose1, afloat) + aTail * aAnim.w;
    aN = mix(normal, aPoseN1, afloat);
    if (aPart > 0.5) {
      beatWing(aP, aN, aPart < 1.5 ? -1.0 : 1.0, vec2(0.06, 0.08), vec2(0.39, 0.09), (0.1 + sin(aph) * 0.8) * aAnim.z, sin(aph - 0.9) * 0.45 * aAnim.z);
    } else {
      // Afloat, the head bobs and looks about
      float head = afloat * smoothstep(0.12, 0.2, aP.y) * smoothstep(0.08, 0.16, aP.z);
      aP.y += sin(aph) * 0.006 * head;
      aP.x += sin(aph * 0.43) * (aP.z - 0.13) * 0.25 * head;
    }`,
    color: 'vColor.rgb = mix(vColor.rgb, aDrake, aAnim.w);',
  },
  hare: {
    decl: 'attribute vec3 aPose1; attribute vec3 aPoseN1; attribute vec3 aPose2; attribute vec3 aPoseN2;',
    pose: `
    // Bound: gathered on the ground at aph = 0, stretched out in mid-air at aph = pi (Hares.draw lifts it)
    float stand = 1.0 - aAnim.w;
    float air = (0.5 - 0.5 * cos(aph)) * min(aAnim.z, 1.0) * stand;
    float gather = (0.5 + 0.5 * cos(aph)) * aAnim.z * stand;
    aP = position + (aPose1 - position) * aAnim.w + (aPose2 - position) * air;
    aN = normal + (aPoseN1 - normal) * aAnim.w + (aPoseN2 - normal) * air;
    if (aPart > 0.5 && aPart < 4.5) {
      aP.z += (aPart < 2.5 ? -0.45 : 0.65) * gather * max(0.0, 0.16 - aP.y);
    } else if (aPart > 4.5 && aPart < 5.5) {
      // Grazing: the head goes down and nibbles
      float dip = stand * (1.0 - min(aAnim.z * 2.0, 1.0)) * (0.42 + 0.05 * sin(uTime * 7.0 + aAnim.x));
      float c = cos(dip), s = sin(dip);
      vec2 neck = vec2(0.27, 0.11);
      vec2 q = aP.yz - neck;
      aP.yz = neck + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
      aN.yz = vec2(c * aN.y - s * aN.z, s * aN.y + c * aN.z);
    } else if (aPart > 5.5) {
      aP.x += sin(uTime * 5.0 + aAnim.x) * 0.006;
    }`,
  },
};

/**
 * One Lambert material per species, vertex-coloured (each body part has its own colour, the
 * instance colour tints it), with the animation above injected into `begin_vertex`.
 */
export function createAnimalMaterial(mode: AnimalAnimMode, length: number, opts: { flat?: boolean; doubleSide?: boolean } = {}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: opts.flat ?? true,
    side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
  });
  mat.onBeforeCompile = (shader) => {
    injectNightLights(shader);
    injectWaterline(shader);
    shader.uniforms.uTime = animalTime;
    shader.uniforms.uLength = { value: length };
    if (mode === 'gull' || mode === 'mallard' || mode === 'hare') {
      const { decl, pose, color = '' } = POSED[mode];
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aPart;
attribute vec4 aAnim;
uniform float uTime;
${decl}`)
        // The normal is needed first, so both are worked out here
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vec3 aP, aN;
{
  float aph = uTime * aAnim.y + aAnim.x;
  ${pose}
}
objectNormal = normalize(aN);`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed = aP;
${color}`);
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${mode === 'swim' ? FISH_SWIM_GLSL : 'attribute float aPart; attribute float aHip;'}
attribute vec4 aAnim;
uniform float uTime;
uniform float uLength;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float aph = uTime * aAnim.y + aAnim.x;
  ${DEFORM[mode]}
}`
      );
  };
  mat.customProgramCacheKey = () => `animal-${mode}`;
  return mat;
}

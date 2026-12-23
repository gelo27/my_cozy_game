import * as THREE from 'three';
import { isCrownColor } from './DerivedTrees';
import { FRESH_WOOD } from './FreshWood';

/**
 * Stylised bark for every tree trunk: soft vertical ridges with gentle, wandering grooves.
 *
 * One 256 px single-channel tile (~87 KB with mipmaps) is generated once and shared by all trees.
 * It is wrapped around the trunk's own axis in the fragment shader, so the models need no UVs, the
 * ridges spread with the trunk towards its foot, and it costs one texture read on bark pixels only.
 * The vertex colours stay the base tone, which keeps every species its own colour.
 */
const SIZE = 256;
/** Ridges across one tile. */
const RIDGES = 11;
/** Tiles around the trunk: whole, so the bark closes without a seam. */
const TILES_AROUND = 2;
/** Height of one tile (m, at scale 1). */
const TILE_HEIGHT = 2.6;
const TAU = Math.PI * 2;

let texture: THREE.DataTexture | undefined;

/** Smooth value noise repeating every `px` x `py` cells. */
function tileNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const at = (i: number, j: number): number => {
    const a = THREE.MathUtils.euclideanModulo(i, px), b = THREE.MathUtils.euclideanModulo(j, py);
    let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263) ^ Math.imul(seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const fx = THREE.MathUtils.smoothstep(x - x0, 0, 1), fy = THREE.MathUtils.smoothstep(y - y0, 0, 1);
  const top = THREE.MathUtils.lerp(at(x0, y0), at(x0 + 1, y0), fx);
  const bottom = THREE.MathUtils.lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx);
  return THREE.MathUtils.lerp(top, bottom, fy);
}

/** Brightness of the bark: 0 = bottom of a groove, 1 = lit crest of a ridge. */
export function barkTexture(): THREE.DataTexture {
  if (texture) return texture;
  const data = new Uint8Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++) {
    const v = j / SIZE;
    for (let i = 0; i < SIZE; i++) {
      const u = i / SIZE;
      // Ridges wander sideways as they climb, neighbours by different amounts
      const wander = (tileNoise(u * 4, v * 2, 4, 2, 1) - 0.5) * 1.3 + (tileNoise(u * 9, v * 5, 9, 5, 2) - 0.5) * 0.4;
      const x = u * RIDGES + wander;
      const ridge = Math.floor(x);
      const across = x - ridge;
      const id = THREE.MathUtils.euclideanModulo(ridge, RIDGES);
      // Rounded crest, lit a little from one side, falling into a soft groove of varying depth
      const edge = Math.min(across, 1 - across) * 2;
      const depth = 0.45 + 0.55 * tileNoise(u * RIDGES, v * 4, RIDGES, 4, 3);
      const crest = THREE.MathUtils.smoothstep(edge, -0.12, 0.85);
      let tone = 0.62 - (1 - crest) * 0.6 * depth + (0.5 - across) * 0.2 * crest;
      // Whole ridges differ, long streaks run along them, fine grain on top
      tone += (tileNoise(id + 0.5, v * 2, RIDGES, 2, 4) - 0.5) * 0.26 * crest;
      tone += (tileNoise(x * 4, v * 4, RIDGES * 4, 4, 5) - 0.5) * 0.22;
      tone += (tileNoise(x * 10, v * 14, RIDGES * 10, 14, 6) - 0.5) * 0.1;
      data[j * SIZE + i] = Math.round(THREE.MathUtils.clamp(tone, 0, 1) * 255);
    }
  }
  texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Marks the bark vertices of a finished tree geometry (everything that is neither crown nor a fresh
 * axe cut) for `injectBark`. Call it last, after leaves and paint. Geometry without the attribute
 * (apples, blossom) reads 0 and stays plain.
 */
export function markBark<T extends THREE.BufferGeometry>(g: T): T {
  const C = g.getAttribute('color');
  const mask = new Uint8Array(C.count);
  for (let i = 0; i < C.count; i++) {
    const r = C.getX(i), gr = C.getY(i), b = C.getZ(i);
    const cut = Math.abs(r - FRESH_WOOD.r) + Math.abs(gr - FRESH_WOOD.g) + Math.abs(b - FRESH_WOOD.b) < 0.01;
    if (!cut && !isCrownColor(r, gr, b)) mask[i] = 255;
  }
  g.setAttribute('bark', new THREE.BufferAttribute(mask, 1, true));
  return g;
}

/**
 * Base tone of bark from its flat colour: browns become a lighter warm brown,
 * pale bark (birch, w = 1) keeps its own hue.
 */
export const BARK_BASE_GLSL = /* glsl */ `
vec4 barkBase(vec3 color) {
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float pale = smoothstep(0.2, 0.5, luma);
  return vec4(mix(luma * vec3(2.1, 1.15, 0.42), color, pale), pale);
}`;

type PatchableShader = Pick<THREE.WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader' | 'fragmentShader'>;

/** Adds the bark to a lit material; `all` = the whole mesh is bark, no `bark` attribute needed. */
export function injectBark(shader: PatchableShader, all = false): void {
  shader.uniforms.tBark = { value: barkTexture() };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      ${all ? '' : 'attribute float bark;'}
      varying vec4 vBark; // rest position, bark mask`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vBark = vec4(position, ${all ? '1.0' : 'bark'});`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D tBark;
      varying vec4 vBark;
      ${BARK_BASE_GLSL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 barkDx = dFdx(vBark.xyz), barkDy = dFdy(vBark.xyz);
        if (vBark.w > 0.5) {
          // Gradients come from the position, so the angle's jump at 180 degrees leaves no mip seam
          const vec2 k = vec2(${(TILES_AROUND / TAU).toFixed(6)}, ${(1 / TILE_HEIGHT).toFixed(6)});
          vec2 turn = vec2(-vBark.z, vBark.x) / max(dot(vBark.xz, vBark.xz), 0.0025);
          float tone = textureGrad(tBark, vec2(atan(vBark.z, vBark.x), vBark.y) * k,
            vec2(dot(turn, barkDx.xz), barkDx.y) * k, vec2(dot(turn, barkDy.xz), barkDy.y) * k).r;
          // Grooves stay a mid brown, about half as bright as the crests: soft relief, not black lines
          vec4 base = barkBase(diffuseColor.rgb);
          diffuseColor.rgb = base.rgb * mix(mix(vec3(0.85, 0.74, 0.62), vec3(0.68), base.w),
            mix(vec3(1.85, 1.95, 2.1), vec3(1.3), base.w), tone);
        }
      }`);
}

/** A plain material whose whole mesh is bark, standing on its own y axis. */
export function withBark<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = function (shader, renderer) {
    // The world installs its default hook (night lights, waterline) on the prototype
    THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
    injectBark(shader, true);
  };
  mat.customProgramCacheKey = () => 'solid-bark';
  return mat;
}

import * as THREE from 'three';
import { ditherBaseMaterial } from '../world/LodDither';
import { installGlassFrost, type GlassFrost } from './GlassFrost';
import { installGlassRain } from './GlassRain';

/**
 * Shared matcap glass for everything glazed in the world: building windows and doors, greenhouse
 * panels and roofs, car windows, the boat windscreen.
 *
 * - One matcap, drawn once on a canvas: the view-space normal sphere reflects a soft blue sky above
 *   and green grass below (deliberately low contrast), brightens towards the rim (Fresnel) and has a
 *   narrow highlight upper-left. No per-light shading work at all.
 * - Matcap is unlit, so a shared daylight factor (setGlassLight, driven by the weather each frame)
 *   scales it: glass never glows at night or in caves.
 * - Transparent glass gets thicker at grazing angles (Fresnel alpha).
 * - Optional screen-door dither LOD (building glass): a blended "near" material and an opaque "far"
 *   twin on the same geometry swap pixels between GLASS_DITHER_NEAR and GLASS_DITHER_FAR metres.
 */

export const GLASS_DITHER_NEAR = 16;
export const GLASS_DITHER_FAR = 30;
const GLASS_LOD_DISTANCE = (GLASS_DITHER_NEAR + GLASS_DITHER_FAR) / 2;
const GLASS_LOD_HYSTERESIS = 2;

/** Chooses one glass pass for a pane or batch. Both passes use the same distance. */
export function useFarGlass(distanceSquared: number, wasFar?: boolean): boolean {
  const threshold = GLASS_LOD_DISTANCE
    + (wasFar === undefined ? 0 : wasFar ? -GLASS_LOD_HYSTERESIS : GLASS_LOD_HYSTERESIS);
  return distanceSquared > threshold * threshold;
}

const solidGlass = new WeakMap<THREE.Material, THREE.Material>();
export const GLASS_SHELTER_ATTRIBUTE = 'glassSheltered';
const weatherGlass = new WeakSet<THREE.Material>();
const shelteredGeometry = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const exposedGeometry = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

export function setGlassSheltered(mesh: THREE.Mesh, sheltered: boolean): boolean {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const current = mesh.geometry;
  const exposed = exposedGeometry.get(current);
  if (!sheltered) {
    if (!exposed) return false;
    mesh.geometry = exposed;
    return true;
  }
  if (exposed || !materials.some((material) => weatherGlass.has(ditherBaseMaterial(material)))) return false;
  let geometry = shelteredGeometry.get(current);
  if (!geometry) {
    geometry = current.clone();
    geometry.setAttribute(GLASS_SHELTER_ATTRIBUTE, new THREE.Uint8BufferAttribute(new Uint8Array(geometry.getAttribute('position').count).fill(1), 1));
    shelteredGeometry.set(current, geometry);
    exposedGeometry.set(geometry, current);
  }
  mesh.geometry = geometry;
  return true;
}

export function glassWithoutDither(material: THREE.Material): THREE.Material {
  return solidGlass.get(material) ?? material;
}

function createGlassMatcap(): THREE.Texture {
  const S = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  // Low contrast on purpose: sky and grass differ in hue more than in brightness
  const sky = [0.7, 0.83, 0.95];
  const horizon = [0.78, 0.86, 0.88];
  const grass = [0.6, 0.72, 0.55];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = ((x + 0.5) / S) * 2 - 1;
      const ny = 1 - ((y + 0.5) / S) * 2; // canvas y down -> normal y up
      const r2 = Math.min(1, nx * nx + ny * ny);
      const nz = Math.sqrt(1 - r2);
      // Reflected environment: sky above the horizon, grass below, a soft band between
      const up = THREE.MathUtils.smoothstep(ny, -0.35, 0.45);
      const c = [0, 1, 2].map((i) =>
        up > 0.5 ? horizon[i] + (sky[i] - horizon[i]) * (up - 0.5) * 2 : grass[i] + (horizon[i] - grass[i]) * up * 2
      );
      // Facing the viewer glass reflects little: slightly darker centre, brighter grazing rim
      const k = 0.84 + 0.24 * Math.pow(1 - nz, 3);
      // Narrow highlight from the upper-left sky
      const hx = nx + 0.38;
      const hy = ny - 0.46;
      const d2 = hx * hx + hy * hy;
      const spec = Math.exp(-d2 / 0.012) * 0.45 + Math.exp(-d2 / 0.08) * 0.08;
      const o = (y * S + x) * 4;
      for (let i = 0; i < 3; i++) img.data[o + i] = Math.round(255 * Math.min(1, c[i] * k + spec));
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const GLASS_MATCAP = createGlassMatcap();

/** Shared by every glass shader: matcap glass is unlit, so the scene's daylight scales it here. */
const GLASS_LIGHT = { value: 1 };

/** Brightness of all glass (1 = full day). Called every frame from the weather. */
export function setGlassLight(light: number): void {
  GLASS_LIGHT.value = light;
}

/** 0 by day, 1 at night: how much the lit-window glow shows. Shared by every glass shader. */
export const GLASS_NIGHT = { value: 0 };

/** Night amount for the window glow (0 day .. 1 night). Called every frame. */
export function setGlassNight(night: number): void {
  GLASS_NIGHT.value = night;
}

export type GlassDither = 'near' | 'far' | 'none';

/**
 * Hooks daylight, Fresnel alpha (transparent glass) and optionally the near/far dither into a matcap material.
 * `glow` is the warm light of a lamp-lit room behind the pane, added at night. Every glass material
 * runs the same code (black glow for the rest), so the lit variants share the compiled programs.
 */
export function installGlassShader(mat: THREE.MeshMatcapMaterial, dither: GlassDither = 'none', glow?: THREE.Color, rain = false, frost?: GlassFrost): void {
  const fresnel = mat.transparent;
  const iceDetail = frost === 'pane' || frost === 'greenhouse';
  const weather = rain || frost !== undefined;
  if (weather) {
    weatherGlass.add(mat);
    Object.assign(mat, { defaultAttributeValues: { [GLASS_SHELTER_ATTRIBUTE]: [0] } });
  }
  const glowU = { value: glow ? glow.clone() : new THREE.Color(0, 0, 0) };
  mat.customProgramCacheKey = () => `glass-${dither}-${fresnel ? 'f' : 'o'}${rain ? '-rain' : ''}${frost ? `-frost-${frost}` : ''}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlassLight = GLASS_LIGHT;
    shader.uniforms.uGlassNight = GLASS_NIGHT;
    shader.uniforms.uGlassGlow = glowU;
    let pars = 'uniform float uGlassLight;\nuniform float uGlassNight;\nuniform vec3 uGlassGlow;';
    if (weather) {
      const varying = '\nflat varying float vGlassSheltered;';
      pars += varying;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${varying}\nattribute float ${GLASS_SHELTER_ATTRIBUTE};`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvGlassSheltered = ${GLASS_SHELTER_ATTRIBUTE};`);
    }
    if (rain || iceDetail) {
      // Project weather in metres in the pane's frame. Only the resulting
      // normal perturbation is rotated into view space for reflections.
      const varying = `
varying vec3 vGlassPosition;
#ifdef MOVING_GLASS
  varying vec3 vGlassLocalNormal;
  flat varying mat3 vGlassToView;
#endif`;
      pars += varying + `
#ifdef MOVING_GLASS
  vec3 glassSurfaceNormal(vec3 n) { return normalize(vGlassLocalNormal); }
  vec3 glassToView(vec3 slope) { return vGlassToView * slope; }
#else
  vec3 glassSurfaceNormal(vec3 n) { return inverseTransformDirection(n, viewMatrix); }
  vec3 glassToView(vec3 slope) { return mat3(viewMatrix) * slope; }
#endif`;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>${varying}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          #ifdef MOVING_GLASS
            vec3 glassScale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
            vGlassPosition = transformed * glassScale;
            vGlassLocalNormal = objectNormal / glassScale;
            vGlassToView = mat3(modelViewMatrix[0].xyz / glassScale.x,
                               modelViewMatrix[1].xyz / glassScale.y,
                               modelViewMatrix[2].xyz / glassScale.z);
          #else
            vGlassPosition = mvPosition.xyz * mat3(viewMatrix) + cameraPosition;
          #endif`);
    }
    if (dither !== 'none') {
      shader.uniforms.uGlassNear = { value: GLASS_DITHER_NEAR };
      shader.uniforms.uGlassFar = { value: GLASS_DITHER_FAR };
      pars += `
uniform float uGlassNear;
uniform float uGlassFar;
float glassBayer4(vec2 p) {
  ivec2 i = ivec2(mod(p, 4.0));
  int k = i.x + i.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[k]) + 0.5) / 16.0;
}`;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
{
  float glassFar = smoothstep(uGlassNear, uGlassFar, length(vViewPosition));
  bool farPixel = glassBayer4(gl_FragCoord.xy) < glassFar;
  if (farPixel != ${dither === 'far' ? 'true' : 'false'}) discard;
}`
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${pars}`)
      // Flat panes have one normal, so a pure normal matcap would paint them one flat colour.
      // Look the sky/grass gradient up by the reflected view ray's world height instead: every
      // pane shows sky above and grass below, roofs mostly sky. The horizon is lowered (+0.3) so
      // the third-person camera, which looks down at panes, still sees sky in their upper part.
      .replace(
        'vec4 matcapColor = texture2D( matcap, uv );',
        `vec3 glassReflectionNormal = ${rain ? 'glassWetNormal' : 'normal'};
        float glassMatcapX = uv.x;
        ${iceDetail ? `if (glassIceCoverage > 0.001) {
          glassReflectionNormal = normalize(glassReflectionNormal - glassIceSlope);
          glassMatcapX = clamp(glassMatcapX + dot(x, glassIceSlope) * 0.24, 0.005, 0.995);
        }` : ''}
        vec3 glassR = inverseTransformDirection(reflect(-viewDir, glassReflectionNormal), viewMatrix);
		vec4 matcapColor = texture2D( matcap, vec2(glassMatcapX, 0.5 + 0.495 * clamp((glassR.y + 0.3) * 3.0, -1.0, 1.0)) );`
      )
      .replace(
      '#include <opaque_fragment>',
      `outgoingLight = outgoingLight * uGlassLight + uGlassGlow * uGlassNight;
${fresnel ? '// Grazing angles reflect more and let less through: thicker towards the rim\ndiffuseColor.a = mix(diffuseColor.a, min(1.0, diffuseColor.a * 2.6), pow(min(1.0, length(uv - 0.5) * 2.0), 3.0));' : ''}
${rain ? `vec3 waterLight = vec3(0.55, 0.75, 0.96) * (0.10 + 0.62 * uGlassLight) + uGlassGlow * uGlassNight;
outgoingLight = max(vec3(0.0), outgoingLight + glassWater.z * waterLight);
diffuseColor.a = mix(diffuseColor.a, 1.0, min(1.0, glassWater.a) * 0.26);` : ''}
#include <opaque_fragment>`
    );
    if (rain) installGlassRain(shader, frost === 'greenhouse');
    if (frost) installGlassFrost(shader, frost);
  };
}

/** A matcap glass material (transparent when `opacity` is given) with daylight + Fresnel installed. */
export function createGlassMaterial(params: {
  color: THREE.ColorRepresentation;
  opacity?: number;
  side?: THREE.Side;
  dither?: GlassDither;
  /** Warm glow of a lit room behind the pane (night only) */
  glow?: THREE.Color;
  rain?: boolean;
  frost?: GlassFrost;
}): THREE.MeshMatcapMaterial {
  const transparent = params.opacity !== undefined;
  const mat = new THREE.MeshMatcapMaterial({
    matcap: GLASS_MATCAP,
    color: params.color,
    transparent,
    opacity: params.opacity ?? 1,
    depthWrite: !transparent,
    side: params.side ?? THREE.FrontSide,
  });
  installGlassShader(mat, params.dither, params.glow, params.rain, params.frost);
  if (params.dither && params.dither !== 'none') {
    const solid = mat.clone();
    installGlassShader(solid, 'none', params.glow, params.rain, params.frost);
    solidGlass.set(mat, solid);
  }
  return mat;
}

import * as THREE from 'three';
import { TEXTURE_SAMPLING_LOD_GLSL } from './TextureSamplingLod';
import { riverWorld, type GridRect } from './rivers/RiverWorld';
import { isMobileDevice, SEA_FLOOR_Y, WORLD_SIZE } from './WorldSettings';
import { waterSettings } from './WaterSettings';
import { DUCKWEED_GLSL, duckweedUniforms } from './Duckweed';
import { pondTint } from './PondTint';
import { onUserSettingsChange, userSettings } from '../config/userSettings';
import { BOAT_CHINE_Y, BOAT_HALF_LENGTH, BOAT_HALF_WIDTH, BOAT_HULL_SECTIONS } from '../vehicle/BoatModel';

/**
 * The one water look, shared by the sea (WaterSystem) and the rivers / lakes (RiverSystem):
 * - colour by real depth: the terrain heights are kept in a half-float texture, so every water
 *   pixel (sea, river or lake: river beds are carved into the same terrain) knows how far down
 *   the bed is: turquoise shallows, deep blue further out;
 * - waves: two scrolling samples of a normal map tilt the surface normal, which drives the
 *   diffuse light, a sharp sun glint and a Fresnel sky reflection at grazing angles; the detail
 *   calms down with distance. Rivers sample it in their own (across, along) metres, scrolled
 *   downstream, and turn the slope back into world space with the flow direction;
 * - shore lines: thin white strokes parallel to the shore that drift in, thin out and vanish,
 *   cut into tapered dashes (both ends narrow to nothing). They are drawn at a distance from the
 *   shore in metres: for the sea from a distance-to-shore texture built from the terrain, for a
 *   river from its bank distance (an attribute), so they hug the coastline evenly whatever the
 *   slope of the bed;
 * - from below (camera under water) the surface is a dim ceiling with a bright Snell's window.
 */

const HALF = WORLD_SIZE / 2;
const V = WORLD_SIZE + 1;
/** Shore distance texture covers 0..SHORE_RANGE metres (bytes, linear filtered). */
const SHORE_RANGE = 8;
const LITE_WAVE_START = 24;
const LITE_WAVE_END = 42;
const MOBILE_WAVE_FILTER = isMobileDevice() ? '1.6' : '1.0';
const BOAT_MASK_RADIUS = Math.hypot(BOAT_HALF_LENGTH, BOAT_HALF_WIDTH, 0.65);

export const waterSurfaceUniforms = {
  uWsBoatBounds: { value: new THREE.Vector3() },
  uWsBoatInverse: { value: new THREE.Matrix4() },
  uWsBoatSections: { value: BOAT_HULL_SECTIONS.map(({ width, keel, sheer }) => new THREE.Vector3(width, keel, sheer)) },
  uWsLite: { value: Number(userSettings.graphicsQuality === 'performance') },
  uWsTime: { value: 0 },
  uEstuary: { value: riverWorld.estuary },
  uWsNormals: { value: null as THREE.Texture | null },
  /** Terrain heights (m, half float), one texel per terrain vertex. */
  uWsBed: { value: null as THREE.Texture | null },
  uWsSeaFloorY: { value: SEA_FLOOR_Y },
  /** Distance to the nearest shore (0..1 = 0..SHORE_RANGE m), for the sea's shore lines. */
  uWsShore: { value: null as THREE.Texture | null },
  uWsShallow: { value: new THREE.Color() },
  uWsDeep: { value: new THREE.Color() },
  uWsPondMask: { value: pondTint.texture },
  uWsPondBounds: { value: pondTint.bounds },
  uWsPondShallow: { value: new THREE.Color() },
  uWsPondDeep: { value: new THREE.Color() },
  uWsFoamCol: { value: new THREE.Color() },
  /** x depthFalloff, y waveNear, z waveFar, w waveSpeed */
  uWsWaveA: { value: new THREE.Vector4() },
  /** x scale1, y scale2, z detailStart, w detailEnd */
  uWsWaveB: { value: new THREE.Vector4() },
  /** x fresnel, y glint, z glintSharpness, w foamAmount */
  uWsShine: { value: new THREE.Vector4() },
  /** x waterline (m of depth), y shore lines on (0/1), z cycles per second */
  uWsFoam: { value: new THREE.Vector3() },
  /** x line count, y half width (m), z reach (m), w dash density (1/m) */
  uWsShoreA: { value: new THREE.Vector4() },
  /** x gap 0..1 */
  uWsShoreB: { value: new THREE.Vector4() },
  ...duckweedUniforms,
};

/** Track the rendered hull, including its bob, pitch and roll. */
export function setWaterBoatHull(hull: THREE.Object3D | null): void {
  const { uWsBoatBounds, uWsBoatInverse } = waterSurfaceUniforms;
  if (!hull?.visible || !hull.parent?.visible) {
    uWsBoatBounds.value.z = 0;
    return;
  }
  hull.updateWorldMatrix(true, false);
  const { elements } = hull.matrixWorld;
  uWsBoatBounds.value.set(elements[12], elements[14], BOAT_MASK_RADIUS);
  uWsBoatInverse.value.copy(hull.matrixWorld).invert();
}

onUserSettingsChange(() => {
  waterSurfaceUniforms.uWsLite.value = Number(userSettings.graphicsQuality === 'performance');
});

const normals = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}water_normals.webp`);
normals.wrapS = normals.wrapT = THREE.RepeatWrapping;
normals.colorSpace = THREE.NoColorSpace;
normals.anisotropy = 4;
waterSurfaceUniforms.uWsNormals.value = normals;

/** Per frame: the clock, and the developer-panel settings into the uniforms. */
export function updateWaterSurface(dt: number): void {
  const u = waterSurfaceUniforms;
  const ws = waterSettings;
  u.uWsTime.value += dt;
  u.uWsShallow.value.set(ws.shallowColor);
  u.uWsPondShallow.value.set(ws.pondShallowColor);
  u.uWsPondDeep.value.set(ws.pondDeepColor);
  u.uWsDeep.value.set(ws.deepColor);
  u.uWsFoamCol.value.set(ws.foamColor);
  u.uWsWaveA.value.set(ws.depthFalloff, ws.waveNear, ws.waveFar, ws.waveSpeed);
  u.uWsWaveB.value.set(ws.waveScale1, ws.waveScale2, ws.detailStart, Math.max(ws.detailEnd, ws.detailStart + 1));
  u.uWsShine.value.set(ws.fresnel, ws.glint, ws.glintSharpness, ws.foamAmount);
  u.uWsFoam.value.set(ws.foamLine, ws.rippleFoam ? 1 : 0, ws.rippleSpeed);
  u.uWsShoreA.value.set(Math.round(ws.shoreLineCount), ws.shoreLineWidth, ws.shoreLineReach, ws.shoreLineDash);
  u.uWsShoreB.value.set(ws.shoreLineGap, 0, 0, 0);
}

/**
 * Bed height and wave slope for the water fragment shader. Needs uWsTime,
 * uWsNormals, uWsBed, uWsWaveA, uWsWaveB declared before it.
 */
const WATER_SHARED_GLSL = /* glsl */ `
/** Terrain texture uv of a world point, and 1 inside the island / 0 outside. */
vec2 wsBedUv(vec2 xz) { return (xz + ${(HALF + 0.5).toFixed(1)}) / ${V.toFixed(1)}; }
float wsInIsland(vec2 xz) { return step(abs(xz.x), ${HALF.toFixed(1)}) * step(abs(xz.y), ${HALF.toFixed(1)}); }
/** R is bed height, G is the baked bridge shadow on the water. */
vec2 wsBed(vec2 xz, float inIsland) {
  return mix(vec2(uWsSeaFloorY, 0.0), texture2D(uWsBed, wsBedUv(xz)).rg, inIsland);
}
/**
 * Wave slope at p (in the frame p is measured in), calmer with camera distance; shade = a little
 * light / dark from the waves, wob = a small wobble for edges.
 */
// Capture the pixel footprint before branching on river or estuary coverage.
${TEXTURE_SAMPLING_LOD_GLSL}
float wsSamplingWeight(float dist) {
  return uWsLite > 0.5
    ? 1.0 - smoothstep(${LITE_WAVE_START.toFixed(1)}, ${LITE_WAVE_END.toFixed(1)}, dist)
    : textureDetailWeight(dist);
}
mat2 wsWaveGrad(vec2 p) {
  return mat2(dFdx(p), dFdy(p)) * ${MOBILE_WAVE_FILTER};
}
vec2 wsWaves(vec2 p, mat2 grad, float dist, out float shade, out float wob) {
  float detail = 1.0 - smoothstep(uWsWaveB.z, uWsWaveB.w, dist);
  vec2 uv1 = p * uWsWaveB.x + uWsTime * uWsWaveA.w * vec2(0.011, 0.007);
  vec3 n1 = textureGrad(uWsNormals, uv1, grad[0] * uWsWaveB.x, grad[1] * uWsWaveB.x).xyz * 2.0 - 1.0;
  vec3 n2 = n1;
  float layerMix = wsSamplingWeight(dist);
  if (layerMix > 0.0) {
    vec2 uv2 = p * uWsWaveB.y + uWsTime * uWsWaveA.w * vec2(-0.015, 0.010);
    vec3 second = textureGrad(uWsNormals, uv2, grad[0] * uWsWaveB.y, grad[1] * uWsWaveB.y).xyz * 2.0 - 1.0;
    n2 = mix(n1, second, layerMix);
  }
  shade = 0.94 + (n1.z + n2.z) * 0.04;
  wob = (n1.x + n2.y) * 0.6;
  return (n1.xy * 0.6 + n2.xy * 0.4) * mix(uWsWaveA.z, uWsWaveA.y, detail);
}
`;

const WATER_BOAT_GLSL = /* glsl */ `
uniform vec3 uWsBoatBounds; // world xz and enclosing radius (0 = disabled)
uniform mat4 uWsBoatInverse;
uniform vec3 uWsBoatSections[${BOAT_HULL_SECTIONS.length}];

float wsBoatPanelWidth(float y, float t, vec2 lowerA, vec2 upperA, vec2 lowerB, vec2 upperB) {
  vec2 lower = mix(lowerA, lowerB, t);
  vec2 upper = mix(upperA, upperB, t);
  vec2 diagonal = mix(upperA, lowerB, t);
  // Match the two triangles of the model panel. Each pair holds height and half-width.
  if (y <= diagonal.x) return mix(lower.y, diagonal.y, (y - lower.x) / max(diagonal.x - lower.x, 0.00001));
  return mix(diagonal.y, upper.y, (y - diagonal.x) / max(upper.x - diagonal.x, 0.00001));
}

bool wsInsideBoat(vec3 worldPosition) {
  vec2 offset = abs(worldPosition.xz - uWsBoatBounds.xy);
  if (max(offset.x, offset.y) >= uWsBoatBounds.z) return false;
  vec3 p = (uWsBoatInverse * vec4(worldPosition, 1.0)).xyz;
  const float hullHalfLength = ${BOAT_HALF_LENGTH.toFixed(3)};
  if (abs(p.z) >= hullHalfLength || abs(p.x) >= ${BOAT_HALF_WIDTH.toFixed(3)}) return false;
  float station = (p.z + hullHalfLength) * ${((BOAT_HULL_SECTIONS.length - 1) / (2 * BOAT_HALF_LENGTH)).toFixed(9)};
  int i = min(int(station), ${BOAT_HULL_SECTIONS.length - 2});
  float t = station - float(i);
  vec3 a = uWsBoatSections[i], b = uWsBoatSections[i + 1];
  vec2 yLimits = mix(a.yz, b.yz, t);
  if (p.y <= yLimits.x || p.y >= yLimits.y) return false;
  const float chineY = ${BOAT_CHINE_Y.toFixed(3)};
  vec2 chineA = vec2(chineY, a.x * 0.9), chineB = vec2(chineY, b.x * 0.9);
  float width = p.y < chineY
    ? wsBoatPanelWidth(p.y, t, vec2(a.y, 0.0), chineA, vec2(b.y, 0.0), chineB)
    : wsBoatPanelWidth(p.y, t, chineA, vec2(a.z, a.x), chineB, vec2(b.z, b.x));
  return abs(p.x) < width;
}
`;

/**
 * Declarations and helpers (fragment shader, after #include <common>; needs WATER_DETAIL_GLSL
 * for wdNoise). Globals wsN / wsFoam are filled in map_fragment and read by the lighting.
 */
export const WATER_SURFACE_GLSL = /* glsl */ `
${WATER_BOAT_GLSL}
uniform float uWsLite;
uniform float uWsTime;
uniform sampler2D uWsNormals;
uniform sampler2D uWsBed;
uniform float uWsSeaFloorY;
uniform sampler2D uWsShore;
uniform vec3 uWsShallow;
uniform vec3 uWsDeep;
uniform sampler2D uWsPondMask;
uniform vec4 uWsPondBounds;
uniform vec3 uWsPondShallow;
uniform vec3 uWsPondDeep;
uniform vec3 uWsFoamCol;
uniform vec4 uWsWaveA;
uniform vec4 uWsWaveB;
uniform vec4 uWsShine;
uniform vec3 uWsFoam;
uniform vec4 uWsShoreA;
uniform vec4 uWsShoreB;
vec3 wsN;
float wsFoam;
${WATER_SHARED_GLSL}
uniform sampler2D uEstuary;
vec2 wsCurrentWaves(vec2 xz, mat2 grad, vec2 current, float dist, out float shade, out float wobble) {
// Two offset phases let the current bend without stretching the waves over time.
current *= wsSamplingWeight(dist);
float phase = fract(uWsTime * 0.2);
vec2 slope = wsWaves(xz - current * (phase * 5.0), grad, dist, shade, wobble);
if (dot(current, current) > 0.000001) {
  float shadeB, wobbleB;
  vec2 other = wsWaves(xz - current * (fract(phase + 0.5) * 5.0), grad, dist, shadeB, wobbleB);
  float blend = abs(2.0 * phase - 1.0);
  slope = mix(slope, other, blend);
  shade = mix(shade, shadeB, blend);
  wobble = mix(wobble, wobbleB, blend);
}
  return slope;
}
float wsPondTint(vec2 xz) {
  if (any(lessThan(xz, uWsPondBounds.xy)) || any(greaterThan(xz, uWsPondBounds.zw))) return 0.0;
  return textureLod(uWsPondMask, xz / ${WORLD_SIZE.toFixed(1)} + 0.5, 0.0).r;
}

vec3 wsColour(float depth, float shade, vec3 shallow, float pond) {
  return mix(shallow, mix(uWsDeep, uWsPondDeep, pond), 1.0 - exp(-depth * uWsWaveA.x)) * shade;
}
/**
 * Shore lines at d metres from the shore. dashP = where along the shore (world xz, or metres
 * along a river bank), aa = fwidth(d). Each line is born at the reach, drifts in, grows and thins
 * to nothing; it is cut into dashes whose width eases to zero at both ends. reachMax caps how far
 * out lines are born (a narrow river: well short of the middle). No derivatives inside.
 */
float wsShoreLines(float d, vec2 dashP, float aa, float seed, float reachMax) {
  float reach = min(uWsShoreA.z, reachMax);
  if (uWsFoam.y < 0.5 || reach < 0.05 || d > reach + 0.6) return 0.0;
  aa = max(aa, 1e-4);
  float v = 0.0;
  for (int k = 0; k < 4; k++) {
    if (float(k) >= uWsShoreA.x) break;
    float c = uWsTime * uWsFoam.z * 0.5 + float(k) / uWsShoreA.x;
    float ph = fract(c);
    float gen = floor(c) + seed + float(k) * 7.31;
    // A gentle meander, so the line is not a perfect offset of the shore
    float wob = (wdNoise(dashP * 0.35 + gen * 3.1) - 0.5) * 0.3;
    float lineD = 0.3 + reach * (1.0 - ph) + wob * min(1.0, reach);
    float life = sin(3.14159265 * ph);
    float n = wdNoise(dashP * uWsShoreA.w + vec2(gen * 13.7, gen * 5.3));
    float taper = smoothstep(uWsShoreB.x, uWsShoreB.x + 0.25, n);
    float hw = uWsShoreA.y * life * taper;
    // Average coverage over the pixel so subpixel lines seem to move continuously.
    float dd = d - lineD;
    float coverage = clamp(0.5 + (dd + hw) / aa, 0.0, 1.0)
                   - clamp(0.5 + (dd - hw) / aa, 0.0, 1.0);
    v = max(v, coverage);
  }
  // Lines thinner than a pixel far away: fade instead of flicker
  return v * (1.0 - smoothstep(0.06, 0.2, aa));
}

// The line touching land has solid foam coverage and an antialiased outer edge.
float wsWaterline(float depth) {
  float edge = uWsFoam.x * 0.5;
  return 1.0 - smoothstep(edge, edge + fwidth(depth) * 1.5 + 0.004, depth);
}
${DUCKWEED_GLSL}
`;

/** Shared shading on both sides of the mesh boundary in a tidal mouth. */
export const SEA_SURFACE_GLSL = /* glsl */ `
vec4 wsSeaSurface(vec3 vSeaW, mat2 grad, vec2 current, float opacity, float pond) {
// Depth to the bed under this pixel (outside the island: the flat sea bed)
float inIsland = wsInIsland(vSeaW.xz);
vec2 seaBed = wsBed(vSeaW.xz, inIsland);
float seaDepth = max(vSeaW.y - seaBed.x, 0.0);
float seaDist = distance(vSeaW, cameraPosition);
float shade, wobble;
vec2 slope = wsCurrentWaves(vSeaW.xz, grad, current, seaDist, shade, wobble);
// Simulated waves around the player (developer toggle): they tilt the surface, so they catch the sun
float simH;
vec2 simG;
wdSimSample(vSeaW.xz, simH, simG);
slope += simG * uWdSimLook.y;
wsN = normalize(vec3(slope.x, 1.0, slope.y));
vec3 shallow = mix(uWsShallow, uWsPondShallow, pond);
vec3 seaCol = wsColour(seaDepth, shade, shallow, pond);

// Shore: distance to the nearest land (m) from the shore field; a light band along the shore,
// and the thin dashed lines that drift in toward it
float shoreD = mix(${SHORE_RANGE.toFixed(1)}, texture2D(uWsShore, wsBedUv(vSeaW.xz)).r * ${SHORE_RANGE.toFixed(1)}, inIsland);
float shoreAa = fwidth(shoreD);
seaCol = mix(seaCol, shallow * 1.25, (1.0 - smoothstep(0.0, 1.6, shoreD)) * 0.3 * inIsland);
wsFoam = wsShoreLines(shoreD, vSeaW.xz, shoreAa, 0.0, 99.0) * (1.0 - smoothstep(60.0, 140.0, seaDist));
wsFoam = max(wsFoam, wsWaterline(seaDepth));
wsFoam *= inIsland * uWsShine.w;
// Ripple rings from the swimmer, wading legs and splashes
// (derivatives first: the distance test below skips the loop for far pixels)
float seaRipAa = length(fwidth(vSeaW.xz));
float seaSimAa = fwidth(simH);
float seaRip = seaDist < 80.0 ? wdRipples(vSeaW.xz, seaRipAa) * (1.0 - smoothstep(45.0, 80.0, seaDist)) : 0.0;
wsFoam = clamp(max(wsFoam, max(seaRip * 0.9, wdSimCrest(simH, seaSimAa))), 0.0, 1.0);
// Duckweed painted on the water (Duckweed.ts): fronds over the water, foam and rings hidden under
// them, the surface calmed; from below the light shines through them (WATER_LIGHT_GLSL)
wsDuckweed(vSeaW.xz, seaDist, slope * 0.03);
wsFoam *= 1.0 - wsWeed;
seaCol = mix(seaCol, gl_FrontFacing ? wsWeedCol : wsWeedCol * 0.6, wsWeed);
wsN = normalize(mix(wsN, vec3(0.0, 1.0, 0.0), wsWeed * 0.8));
return vec4(mix(seaCol, uWsFoamCol, wsFoam) * (1.0 - seaBed.y * 0.7), max(opacity, max(wsFoam, wsWeed)));
}
`;

/** Open ocean strips have a flat bed and no coastline, current, pond tint or painted duckweed. */
export const OUTER_SEA_SURFACE_GLSL = /* glsl */ `
vec4 wsOuterSurface(vec3 world, mat2 grad, float opacity) {
  float dist = distance(world, cameraPosition);
  float shade, wobble;
  // wsWaves uses a single normal-map sample at a distance.
  vec2 slope = wsWaves(world.xz, grad, dist, shade, wobble);
  float simH;
  vec2 simG;
  wdSimSample(world.xz, simH, simG);
  wsN = normalize(vec3(slope.x + simG.x * uWdSimLook.y, 1.0, slope.y + simG.y * uWdSimLook.y));
  float aa = length(fwidth(world.xz));
  float analytic = dist < 80.0 ? wdRipples(world.xz, aa) * (1.0 - smoothstep(45.0, 80.0, dist)) : 0.0;
  wsFoam = clamp(max(analytic * 0.9, wdSimCrest(simH, fwidth(simH))), 0.0, 1.0);
  vec3 color = wsColour(max(world.y - uWsSeaFloorY, 0.0), shade, uWsShallow, 0.0);
  return vec4(mix(color, uWsFoamCol, wsFoam), max(opacity, wsFoam));
}
`;

/** The surface normal (world wsN) into the view space normal; flipped for the underside. */
export const WATER_NORMAL_GLSL = /* glsl */ `
normal = normalize((viewMatrix * vec4(gl_FrontFacing ? wsN : -wsN, 0.0)).xyz);`;

/** Added after #include <lights_fragment_end>: sky reflection, sun glint, the view from below. */
export const WATER_LIGHT_GLSL = /* glsl */ `
vec3 wsV = normalize(vViewPosition);
float wsNV = clamp(dot(normal, wsV), 0.0, 1.0);
vec3 wsSky = ambientLightColor;
#if NUM_HEMI_LIGHTS > 0
wsSky += hemisphereLights[0].skyColor;
#endif
if (gl_FrontFacing) {
  // Fresnel: grazing angles mirror the sky
  float fres = 0.02 + uWsShine.x * pow(1.0 - wsNV, 5.0);
  float wsBare = 1.0 - max(wsFoam, wsWeed);
  totalEmissiveRadiance += wsSky * vec3(0.55, 0.75, 0.95) * fres * wsBare;
  #if NUM_DIR_LIGHTS > 0
  // Sun glint: a sharp highlight plus a soft sheen around it
  float nh = max(dot(normal, normalize(directionalLights[0].direction + wsV)), 0.0);
  float glint = pow(nh, uWsShine.z) * uWsShine.y;
  if (uWsLite < 0.5) glint += pow(nh, 48.0) * 0.12;
  totalEmissiveRadiance += directionalLights[0].color * csSun * glint * wsBare;
  // Duckweed fronds are waxy: a soft, broad sheen instead of the water's glint
  totalEmissiveRadiance += directionalLights[0].color * csSun * pow(nh, 20.0) * 0.06 * wsWeed;
  #endif
} else {
  // From below: a dim ceiling, with the bright Snell's window straight overhead
  float window = smoothstep(0.55, 0.9, wsNV);
  totalEmissiveRadiance += wsSky * vec3(0.12, 0.45, 0.55) * (0.15 + window * 0.9) * (1.0 - wsWeed * 0.55);
  // Duckweed seen from below: the thin fronds let the light through and glow green, brightest
  // inside the window where the sky and the sun are
  totalEmissiveRadiance += wsSky * wsWeedCol * wsWeed * (0.35 + window * 0.6);
  #if NUM_DIR_LIGHTS > 0
  totalEmissiveRadiance += directionalLights[0].color * csSun * wsWeedCol * vec3(1.1, 1.2, 0.75) * wsWeed * (0.25 + window * 0.55);
  #endif
}`;

// ---------------------------------------------------------------- bed and shore textures

const bedData = new Uint16Array(V * V * 2);
const bedTex = new THREE.DataTexture(bedData, V, V, THREE.RGFormat, THREE.HalfFloatType);
bedTex.magFilter = bedTex.minFilter = THREE.LinearFilter;
bedTex.colorSpace = THREE.NoColorSpace;
bedTex.unpackAlignment = 2;
const flatBed = THREE.DataUtils.toHalfFloat(SEA_FLOOR_Y);
for (let i = 0; i < bedData.length; i += 2) bedData[i] = flatBed;
bedTex.needsUpdate = true;
waterSurfaceUniforms.uWsBed.value = bedTex;

/** Update the shadow channel of the existing depth map when a terrain chunk is rebaked. */
export function setWaterBridgeShade(x: number, z: number, size: number, shade: Float32Array): void {
  let changed = false;
  for (let row = 0; row < size; row++) {
    const start = 2 * ((z + HALF + row) * V + x + HALF) + 1;
    for (let col = 0; col < size; col++) {
      const value = shade[row * size + col];
      const sample = value > 0 ? THREE.DataUtils.toHalfFloat(value) : 0;
      const i = start + col * 2;
      if (bedData[i] === sample) continue;
      bedData[i] = sample;
      changed = true;
    }
  }
  if (changed) bedTex.needsUpdate = true;
}

const shoreData = new Uint8Array(V * V).fill(255);
const shoreLand = new Uint8Array(V * V);
const shoreTex = new THREE.DataTexture(shoreData, V, V, THREE.RedFormat, THREE.UnsignedByteType);
shoreTex.magFilter = shoreTex.minFilter = THREE.LinearFilter;
shoreTex.colorSpace = THREE.NoColorSpace;
shoreTex.unpackAlignment = 1; // 513-byte rows
shoreTex.needsUpdate = true;
waterSurfaceUniforms.uWsShore.value = shoreTex;

/** SHORE_RANGE in metres, for the shader's decode. */
export const WATER_SHORE_RANGE = SHORE_RANGE;

// Scratch for the distance transform
const INF = 1e20;
const grid = new Float64Array(V * V);
const f1 = new Float64Array(V);
const d1 = new Float64Array(V);
const vIdx = new Int32Array(V);
const zB = new Float64Array(V + 1);
const blurA = new Float32Array(V * V);

/** Felzenszwalb & Huttenlocher 1D squared distance transform of f (length n) into d. */
function edt1d(f: Float64Array, d: Float64Array, n: number): void {
  let k = 0;
  vIdx[0] = 0;
  zB[0] = -INF;
  zB[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[vIdx[k]] + vIdx[k] * vIdx[k])) / (2 * q - 2 * vIdx[k]);
    while (s <= zB[k]) {
      k--;
      s = ((f[q] + q * q) - (f[vIdx[k]] + vIdx[k] * vIdx[k])) / (2 * q - 2 * vIdx[k]);
    }
    k++;
    vIdx[k] = q;
    zB[k] = s;
    zB[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (zB[k + 1] < q) k++;
    const dq = q - vIdx[k];
    d[q] = dq * dq + f[vIdx[k]];
  }
}

/**
 * New terrain heights (one per terrain vertex, 1 m apart) and sea level: re-uploads the bed
 * heights and rebuilds the distance-to-shore field (exact Euclidean distance transform from the
 * land vertices, made smooth with two small blurs so the shore lines follow flowing curves
 * instead of the 1 m grid). A few milliseconds; done only when the terrain or the level changes.
 */
export function setWaterTerrain(heights: Float32Array | number[], seaLevel: number, rect?: GridRect): void {
  if (rect) {
    let shoreChanged = false;
    let bedChanged = false;
    for (let z = rect.z0; z <= Math.min(V - 1, rect.z1); z++) {
      for (let x = rect.x0; x <= Math.min(V - 1, rect.x1); x++) {
        const i = z * V + x;
        if (shoreLand[i] !== Number(heights[i] >= seaLevel)) shoreChanged = true;
        const sample = THREE.DataUtils.toHalfFloat(heights[i]);
        if (bedData[i * 2] === sample) continue;
        bedData[i * 2] = sample;
        bedChanged = true;
      }
    }
    if (!shoreChanged) {
      if (bedChanged) bedTex.needsUpdate = true;
      return;
    }
  }
  const n = V * V;
  for (let i = 0; i < n; i++) {
    bedData[i * 2] = THREE.DataUtils.toHalfFloat(heights[i]);
    shoreLand[i] = Number(heights[i] >= seaLevel);
    grid[i] = shoreLand[i] ? 0 : INF;
  }
  bedTex.needsUpdate = true;
  // Columns, then rows
  for (let x = 0; x < V; x++) {
    for (let y = 0; y < V; y++) f1[y] = grid[y * V + x];
    edt1d(f1, d1, V);
    for (let y = 0; y < V; y++) grid[y * V + x] = d1[y];
  }
  for (let y = 0; y < V; y++) {
    const row = y * V;
    for (let x = 0; x < V; x++) f1[x] = grid[row + x];
    edt1d(f1, d1, V);
    for (let x = 0; x < V; x++) grid[row + x] = d1[x];
  }
  // Distance in metres; the shore itself lies about half a cell short of the nearest land vertex
  const field = blurA;
  for (let i = 0; i < n; i++) field[i] = Math.min(SHORE_RANGE, Math.max(0, Math.sqrt(grid[i]) - 0.5));
  // Two 3×3 box blurs (separable) round off the grid's staircase
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < V; y++) {
      const row = y * V;
      let prev = field[row];
      for (let x = 0; x < V; x++) {
        const cur = field[row + x];
        const next = x + 1 < V ? field[row + x + 1] : cur;
        field[row + x] = (prev + cur + next) / 3;
        prev = cur;
      }
    }
    for (let x = 0; x < V; x++) {
      let prev = field[x];
      for (let y = 0; y < V; y++) {
        const i = y * V + x;
        const cur = field[i];
        const next = y + 1 < V ? field[i + V] : cur;
        field[i] = (prev + cur + next) / 3;
        prev = cur;
      }
    }
  }
  for (let i = 0; i < n; i++) shoreData[i] = Math.round((field[i] / SHORE_RANGE) * 255);
  shoreTex.needsUpdate = true;
}

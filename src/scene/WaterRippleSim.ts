import * as THREE from 'three';
import { waterSettings } from '../world/WaterSettings';
import { riverWorld } from '../world/rivers/RiverWorld';
import { isMobileDevice } from '../world/WorldSettings';
import { userSettings } from '../config/userSettings';

/**
 * Real ripples (developer panel → «Вода» → «Хвилі від гравця» → «Симуляція»): a small height
 * field around the player, stepped on the GPU with the wave equation, so rings from strokes,
 * steps, splashes and rain drops really spread, overlap, interfere and leave wakes.
 *
 * - Two half-float RGBA render targets (RES² texels covering `rippleSimArea` metres) ping-pong:
 *   R = height now, G = height one step ago, BA = slope (for the water normal);
 * - fixed steps (60 Hz desktop, 30 Hz mobile); the area follows the player in whole texels and the
 *   step shifts the field by the same amount, so waves stay put in the world;
 * - rain: the CPU generates a small texture with one drop at most per world cell;
 * - land: a coarse grid of the area is checked for water every few frames. No water in the area
 *   (walking inland): nothing is stepped or drawn at all. On a shore, only the wet rectangle is
 *   stepped (scissor), further clipped to the bounds reached by the waves on dry-weather steps;
 * - borders absorb waves (no reflections off the edge of the area), and the water shaders fade
 *   the field out toward the edge;
 * - idle (no drop, rain or moving body for as long as the damping takes to calm the waves) it
 *   stops stepping and switches the shader fetch off.
 * Cost when running: one pass with 5 field fetches per active texel, plus one rain fetch
 * during rain steps with drops and one field fetch per active water pixel.
 */

const mobile = isMobileDevice();
export const RIPPLE_SIM_RES = mobile ? 128 : 256;
export const RIPPLE_SIM_HZ = mobile ? 30 : 60;
export const useLocalWaterRipples = (): boolean => mobile && userSettings.graphicsQuality === 'performance';
const RES = RIPPLE_SIM_RES;
const STEP = 1 / RIPPLE_SIM_HZ;
const MAX_STEPS = mobile ? 1 : 3;
const MAX_DROPS = 8;
/** Moving pushers: 0 = the body, 1..4 = hands / feet, 5..6 = animals cutting the surface (sharks). */
export const MAX_PUSHERS = 7;
/** Rain: world cell (m) that gets at most one drop per step. */
const RAIN_CELL = 0.5;
/** Rain: chance per cell and step at full rain and amount 1 (≈ 300 drops/s over 16×16 m). */
const RAIN_RATE = 0.005;
/** Wet / dry probe grid over the area (samples per side) and how often it is redone (s). */
const WET_GRID = 9;
const WET_REFRESH = 0.25;
/** Water this much above the ground counts as wet (m). */
const WET_MIN_DEPTH = 0.02;

/** Shared by the sea and river shaders (see WATER_RIPPLE_GLSL). */
export const rippleSimUniforms = {
  uWdSim: { value: null as THREE.Texture | null },
  /** origin x, origin z, 1 / area size, on (0/1) */
  uWdSimArea: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** UV bounds of the part of the target written at the last step */
  uWdSimBounds: { value: new THREE.Vector4() },
  /** crest threshold, slope strength, crest whiteness, half a texel in UV */
  uWdSimLook: { value: new THREE.Vector4(0.035, 2.2, 0, 0) },
};

export const RIPPLE_SIM_SAMPLE_GLSL = /* glsl */ `
uniform sampler2D uWdSim;
uniform vec4 uWdSimArea;
uniform vec4 uWdSimBounds;
uniform vec4 uWdSimLook;
vec4 wdRippleField(vec2 xz, out float fade) {
  fade = 0.0;
  if (uWdSimArea.w < 0.5) return vec4(0.0);
  vec2 uv = (xz - uWdSimArea.xy) * uWdSimArea.z;
  vec2 areaEdge = min(uv, 1.0 - uv);
  fade = smoothstep(0.0, 0.15, min(areaEdge.x, areaEdge.y));
  float halfTexel = uWdSimLook.w;
  vec2 edge = min(uv - uWdSimBounds.xy, uWdSimBounds.zw - uv);
  vec2 coverage = clamp((edge + halfTexel) / (2.0 * halfTexel), 0.0, 1.0);
  fade *= coverage.x * coverage.y;
  if (fade <= 0.0) return vec4(0.0);
  vec2 validUv = clamp(uv, uWdSimBounds.xy + halfTexel, uWdSimBounds.zw - halfTexel);
  return textureLod(uWdSim, validUv, 0.0) * fade;
}
`;

const SIM_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const SIM_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uPrev;
uniform vec2 uShift;      // origin moved by this much (uv), sample the old field there
uniform vec4 uValid;      // where the old field was stepped (uv of the old frame): min xy, max xy
uniform float uTexel;     // 1 / RES
uniform float uSpeed;     // c^2 (<= 0.5 for stability)
uniform float uDamp;
uniform float uSlopeK;    // 1 / (2 * texel size in metres)
uniform vec4 uDrops[${MAX_DROPS}]; // uv x, uv y, radius (uv), depth
uniform int uDropCount;
uniform vec4 uBody[${MAX_PUSHERS}]; // uv x, uv y, radius (uv), push per step (0 = off)
uniform sampler2D uRain;
uniform vec3 uWorld;      // origin x, origin z, area (m)
uniform vec4 uRainGrid;   // first world cell x, z, inverse texture size, cell size (m)
uniform vec2 uRainP;      // drop radius (m), drop depth (0 = off)
varying vec2 vUv;
vec2 S(vec2 uv) {
  if (uv.x < uValid.x || uv.y < uValid.y || uv.x > uValid.z || uv.y > uValid.w) return vec2(0.0);
  return texture2D(uPrev, uv).rg;
}
void main() {
  vec2 uv = vUv + uShift;
  vec2 c = S(uv);
  float e = S(uv + vec2(uTexel, 0.0)).r;
  float w = S(uv - vec2(uTexel, 0.0)).r;
  float n = S(uv + vec2(0.0, uTexel)).r;
  float s = S(uv - vec2(0.0, uTexel)).r;
  // Wave equation (explicit): next = 2h - prev + c^2 * laplacian, then damped
  float h = (2.0 * c.r - c.g + uSpeed * (e + w + n + s - 4.0 * c.r)) * uDamp;
  // Drops: a smooth dent
  for (int i = 0; i < ${MAX_DROPS}; i++) {
    if (i >= uDropCount) break;
    vec4 d = uDrops[i];
    float k = length(vUv - d.xy) / d.z;
    if (k < 1.0) h -= d.w * (0.5 + 0.5 * cos(3.14159265 * k));
  }
  // Moving pushers (body, hands, feet) press the water down where they are: wakes form on their own
  for (int i = 0; i < ${MAX_PUSHERS}; i++) {
    vec4 b = uBody[i];
    if (b.w == 0.0) continue;
    float kb = length(vUv - b.xy) / max(b.z, 1e-5);
    if (kb < 1.0) h -= b.w * (0.5 + 0.5 * cos(3.14159265 * kb));
  }
  // Drops stay inside their cells, so only this texel's own cell has to be sampled.
  if (uRainP.y > 0.0) {
    vec2 wp = uWorld.xy + vUv * uWorld.z;
    vec2 grid = wp / uRainGrid.w;
    vec2 cell = floor(grid);
    vec4 drop = texture2D(uRain, (cell - uRainGrid.xy + 0.5) * uRainGrid.z);
    if (drop.a > 0.0) {
      float k = length(fract(grid) - drop.rg) * uRainGrid.w / uRainP.x;
      if (k < 1.0) h -= uRainP.y * (0.5 + 0.8 * drop.b) * (0.5 + 0.5 * cos(3.14159265 * k));
    }
  }
  // Absorbing border: waves die out instead of bouncing off the edge of the area
  float edge = min(min(vUv.x, vUv.y), min(1.0 - vUv.x, 1.0 - vUv.y));
  h *= mix(0.9, 1.0, smoothstep(0.0, 0.06, edge));
  gl_FragColor = vec4(h, c.r, (e - w) * uSlopeK, (n - s) * uSlopeK);
}
`;

interface Drop { x: number; z: number; r: number; depth: number }

/** Ground height under a point (set by the engine: the terrain). */
type GroundFn = (x: number, z: number) => number;
/** World rectangle (minX, minZ, maxX, maxZ). */
export interface WetRect { minX: number; minZ: number; maxX: number; maxZ: number }
/**
 * Other water in the area that the sea / river probe can't see (painted puddles): fills `out`
 * with its bounds and returns true if there is any.
 */
type ExtraWetFn = (ox: number, oz: number, area: number, out: WetRect) => boolean;

class WaterRippleSim {
  private targets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private read = 0;
  private readonly scene = new THREE.Scene();
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mat: THREE.ShaderMaterial;
  private readonly drops: Drop[] = [];
  private readonly dropVecs = Array.from({ length: MAX_DROPS }, () => new THREE.Vector4());
  /** World centre the area follows (the player, or the camera in the editor). */
  private cx = 0;
  private cz = 0;
  private originX = NaN;
  private originZ = NaN;
  private area = 0;
  private readonly pushers = Array.from({ length: MAX_PUSHERS }, () => ({ x: 0, z: 0, r: 0.4, speed: 0, fresh: false }));
  private readonly pusherVecs = Array.from({ length: MAX_PUSHERS }, () => new THREE.Vector4());
  private acc = 0;
  private idle = Infinity;
  private supported: boolean | null = null;
  private rainTexture: THREE.DataTexture | null = null;
  private rainPixels = new Uint8Array(0);
  private rainSize = 0;

  private ground: GroundFn | null = null;
  private extraWet: ExtraWetFn | null = null;
  private readonly extraRect: WetRect = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };
  /** Wet part of the area in world space (minX, minZ, maxX, maxZ); empty = no water around. */
  private wet = { minX: 0, minZ: 0, maxX: 0, maxZ: 0, any: false };
  private wetTimer = 0;
  private wetAtX = NaN;
  private wetAtZ = NaN;
  private wetArea = 0;
  /** Where the last step wrote, in world space (the next step reads only inside it). */
  private valid = { minX: 0, minZ: 0, maxX: 0, maxZ: 0, any: false };
  private readonly activeRect: WetRect = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };

  constructor() {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: SIM_VERT,
      fragmentShader: SIM_FRAG,
      uniforms: {
        uPrev: { value: null },
        uShift: { value: new THREE.Vector2() },
        uValid: { value: new THREE.Vector4(0, 0, 1, 1) },
        uTexel: { value: 1 / RES },
        uSpeed: { value: 0.18 },
        uDamp: { value: 0.985 },
        uSlopeK: { value: 1 },
        uDrops: { value: this.dropVecs },
        uDropCount: { value: 0 },
        uBody: { value: this.pusherVecs },
        uRain: { value: null },
        uWorld: { value: new THREE.Vector3() },
        uRainGrid: { value: new THREE.Vector4() },
        uRainP: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** On while the developer setting is on and the GPU can render to half floats. */
  public get active(): boolean {
    return waterSettings.rippleSim && !useLocalWaterRipples() && this.supported !== false;
  }

  /** The terrain height, so the simulation knows where there is water to ripple. */
  public setGround(fn: GroundFn): void {
    this.ground = fn;
    this.wetAtX = NaN;
  }

  /** Water the sea / river probe can't see (puddles on the terrain), so it ripples too. */
  public setExtraWet(fn: ExtraWetFn | null): void {
    this.extraWet = fn;
    this.wetAtX = NaN;
  }

  /** A drop / splash at (x, z): `strength` 0..1, `radius` how far the ring should reach (m). */
  public addDrop(x: number, z: number, strength: number, radius: number): void {
    if (!this.active) return;
    if (this.drops.length >= MAX_DROPS) this.drops.shift();
    this.drops.push({ x, z, r: THREE.MathUtils.clamp(0.16 + radius * 0.05, 0.18, 0.45), depth: strength * 0.12 });
    this.idle = 0;
  }

  /** Per frame while the player is in the water: its motion makes a wake. */
  public setBody(x: number, z: number, speed: number, radius: number): void {
    this.setPusher(0, x, z, speed, radius);
  }

  /**
   * Per frame for a moving part in the water (slot 1..MAX_PUSHERS-1: hands, feet): it pushes its
   * own little wake, which breaks up the body's too-regular one.
   */
  public setPusher(slot: number, x: number, z: number, speed: number, radius: number): void {
    const b = this.pushers[slot];
    if (!b) return;
    b.x = x;
    b.z = z;
    b.r = radius;
    b.speed = speed;
    b.fresh = true;
    if (speed > 0.3) this.idle = 0;
  }

  /**
   * Per frame. `rain` 0..1 (already 0 in caves / snow); `focus` = where the area should be
   * centred (the player).
   */
  public update(renderer: THREE.WebGLRenderer, dt: number, rain: number, focus: THREE.Vector3): void {
    const u = rippleSimUniforms;
    if (!waterSettings.rippleSim || useLocalWaterRipples()) {
      if (this.targets) this.dispose();
      return;
    }
    if (this.supported === null) {
      this.supported = renderer.capabilities.isWebGL2 && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
      if (!this.supported) console.warn('[WaterRippleSim] half-float render targets unsupported: ripples stay analytic');
    }
    if (!this.supported) return;
    const ws = waterSettings;
    this.cx = focus.x;
    this.cz = focus.z;
    const area = THREE.MathUtils.clamp(ws.rippleSimArea, 8, 64);
    const texelM = area / RES;
    const ox = Math.floor((this.cx - area / 2) / texelM) * texelM;
    const oz = Math.floor((this.cz - area / 2) / texelM) * texelM;

    // Is there any water in the area? (inland: the whole thing stays off)
    this.wetTimer -= dt;
    if (this.wetTimer <= 0 || this.wetArea !== area || Math.abs(ox - this.wetAtX) > 1 || Math.abs(oz - this.wetAtZ) > 1 || !Number.isFinite(this.wetAtX)) {
      this.probeWet(ox, oz, area);
    }
    const raining = ws.rippleSimRain && ws.rippleSimRainAmount > 0 && ws.rippleSimRainStrength > 0 && rain > 0.02 && this.wet.any;
    if (raining) this.idle = 0;
    this.idle += dt;
    // Sleep once the damping has calmed the waves to well under a percent of their height
    const damp = THREE.MathUtils.clamp(ws.rippleSimDamping, 0.9, 0.999) ** (60 / RIPPLE_SIM_HZ);
    const sleepAfter = THREE.MathUtils.clamp(Math.log(0.003) / (RIPPLE_SIM_HZ * Math.log(damp)), 2, 15);
    u.uWdSimLook.value.set(ws.rippleSimCrest, ws.rippleSimSlope, ws.rippleSimCrestOn ? 0.9 : 0, 0.5 / RES);
    if (!this.wet.any || this.idle > sleepAfter) {
      // Asleep (calm water, or no water around at all): nothing to step or to draw
      u.uWdSimArea.value.w = 0;
      this.resetField();
      this.drops.length = 0;
      this.clearPushers();
      return;
    }
    if (!this.targets || this.area !== area) this.allocate(area);

    this.acc += dt;
    const elapsedSteps = Math.floor((this.acc + 1e-8) / STEP);
    if (elapsedSteps === 0) return;
    this.acc = Math.max(0, this.acc - elapsedSteps * STEP);
    const steps = Math.min(elapsedSteps, MAX_STEPS);
    const m = this.mat.uniforms;
    m.uSpeed.value = THREE.MathUtils.clamp(ws.rippleSimSpeed, 0.02, 0.5);
    m.uDamp.value = damp;
    m.uSlopeK.value = 1 / (2 * texelM);
    const rainCell = Math.max(RAIN_CELL, texelM * 4);
    const rainChance = raining
      ? Math.min(rain * RAIN_RATE * ws.rippleSimRainAmount * (60 / RIPPLE_SIM_HZ) * (rainCell / RAIN_CELL) ** 2, 0.5)
      : 0;
    const rainRadius = THREE.MathUtils.clamp(texelM * 1.6, 0.07, rainCell * 0.2);
    const rainDepth = 0.035 * ws.rippleSimRainStrength;
    const wet = this.wet;
    const v = this.valid;
    m.uWorld.value.set(ox, oz, area);

    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    try {
      for (let step = 0; step < steps; step++) {
        if (v.any) {
          m.uShift.value.set((ox - this.originX) / area, (oz - this.originZ) / area);
          m.uValid.value.copy(u.uWdSimBounds.value);
        } else {
          m.uShift.value.set(0, 0);
          m.uValid.value.set(0, 0, -1, -1);
        }

        const active = this.activeRect;
        active.minX = v.any ? v.minX - texelM : Infinity;
        active.minZ = v.any ? v.minZ - texelM : Infinity;
        active.maxX = v.any ? v.maxX + texelM : -Infinity;
        active.maxZ = v.any ? v.maxZ + texelM : -Infinity;
        const rainingThisStep = rainChance > 0 && rainDepth > 0 && this.writeRain(ox, oz, area, rainCell, rainChance, rainRadius);
        m.uRainP.value.set(rainRadius, rainingThisStep ? rainDepth : 0);

        let dropCount = 0;
        for (const d of this.drops) {
          const radius = Math.max(d.r, texelM * 0.85);
          if (d.depth <= 0 || !this.includeImpulse(d.x, d.z, radius, ox, oz, area)) continue;
          this.dropVecs[dropCount++].set((d.x - ox) / area, (d.z - oz) / area, radius / area, d.depth);
        }
        m.uDropCount.value = dropCount;
        this.drops.length = 0;
        for (let i = 0; i < MAX_PUSHERS; i++) {
          const b = this.pushers[i];
          const push = b.fresh ? Math.min(b.speed, 5) * 0.004 * ws.rippleSimWake : 0;
          const radius = Math.max(b.r, texelM * 0.85);
          const visible = push > 0 && this.includeImpulse(b.x, b.z, radius, ox, oz, area);
          this.pusherVecs[i].set((b.x - ox) / area, (b.z - oz) / area, radius / area, visible ? push : 0);
        }

        const x0 = Math.max(0, Math.floor((Math.max(wet.minX - texelM, active.minX) - ox) / texelM + 1e-7));
        const y0 = Math.max(0, Math.floor((Math.max(wet.minZ - texelM, active.minZ) - oz) / texelM + 1e-7));
        const x1 = Math.min(RES, Math.ceil((Math.min(wet.maxX + texelM, active.maxX) - ox) / texelM - 1e-7));
        const y1 = Math.min(RES, Math.ceil((Math.min(wet.maxZ + texelM, active.maxZ) - oz) / texelM - 1e-7));
        v.any = x1 > x0 && y1 > y0;
        if (!v.any) continue;

        const src = this.targets![this.read];
        const dst = this.targets![1 - this.read];
        m.uPrev.value = src.texture;
        dst.scissorTest = x0 !== 0 || y0 !== 0 || x1 !== RES || y1 !== RES;
        dst.scissor.set(x0, y0, x1 - x0, y1 - y0);
        renderer.setRenderTarget(dst);
        renderer.render(this.scene, this.cam);
        this.read = 1 - this.read;
        this.originX = ox;
        this.originZ = oz;
        v.minX = ox + x0 * texelM;
        v.minZ = oz + y0 * texelM;
        v.maxX = ox + x1 * texelM;
        v.maxZ = oz + y1 * texelM;
        u.uWdSimBounds.value.set(x0 / RES, y0 / RES, x1 / RES, y1 / RES);
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.xr.enabled = prevXr;
    }
    this.clearPushers();

    if (v.any) {
      u.uWdSim.value = this.targets![this.read].texture;
      u.uWdSimArea.value.set(this.originX, this.originZ, 1 / area, 1);
    } else {
      u.uWdSimArea.value.w = 0;
    }
  }

  private includeImpulse(x: number, z: number, radius: number, ox: number, oz: number, area: number): boolean {
    if (x + radius < ox || x - radius > ox + area || z + radius < oz || z - radius > oz + area) return false;
    const rect = this.activeRect;
    rect.minX = Math.min(rect.minX, x - radius);
    rect.minZ = Math.min(rect.minZ, z - radius);
    rect.maxX = Math.max(rect.maxX, x + radius);
    rect.maxZ = Math.max(rect.maxZ, z + radius);
    return true;
  }

  private writeRain(ox: number, oz: number, area: number, cellSize: number, chance: number, radius: number): boolean {
    if (!this.rainTexture) {
      this.rainSize = Math.ceil(area / cellSize) + 2;
      this.rainPixels = new Uint8Array(this.rainSize * this.rainSize * 4);
      this.rainTexture = new THREE.DataTexture(this.rainPixels, this.rainSize, this.rainSize);
      this.mat.uniforms.uRain.value = this.rainTexture;
    }
    const wet = this.wet;
    const x0 = Math.floor(ox / cellSize);
    const z0 = Math.floor(oz / cellSize);
    const minX = Math.floor(Math.max(ox, wet.minX - radius) / cellSize);
    const minZ = Math.floor(Math.max(oz, wet.minZ - radius) / cellSize);
    const columns = Math.ceil(Math.min(ox + area, wet.maxX + radius) / cellSize) - minX;
    const rows = Math.ceil(Math.min(oz + area, wet.maxZ + radius) / cellSize) - minZ;
    if (columns <= 0 || rows <= 0) return false;
    // Skip runs of empty cells using the geometric distribution. Every cell still has the same
    // independent chance of a drop, and CPU work follows the number of drops in common rain.
    const logMiss = Math.log1p(-chance);
    const skip = () => Math.floor(Math.log1p(-Math.random()) / logMiss);
    const count = columns * rows;
    let index = skip();
    if (index >= count) return false;
    const data = this.rainPixels;
    data.fill(0);
    for (; index < count; index += 1 + skip()) {
      const cellX = minX + index % columns;
      const cellZ = minZ + Math.floor(index / columns);
      const at = ((cellZ - z0) * this.rainSize + cellX - x0) * 4;
      data[at] = 51 + Math.floor(Math.random() * 154);
      data[at + 1] = 51 + Math.floor(Math.random() * 154);
      data[at + 2] = Math.floor(Math.random() * 256);
      const x = (cellX + data[at] / 255) * cellSize;
      const z = (cellZ + data[at + 1] / 255) * cellSize;
      if (this.includeImpulse(x, z, radius, ox, oz, area)) data[at + 3] = 255;
    }
    this.mat.uniforms.uRainGrid.value.set(x0, z0, 1 / this.rainSize, cellSize);
    this.rainTexture.needsUpdate = true;
    return true;
  }

  /** Samples a grid over the area for water deeper than the ground and keeps its bounding box. */
  private probeWet(ox: number, oz: number, area: number): void {
    this.wetTimer = WET_REFRESH;
    this.wetAtX = ox;
    this.wetAtZ = oz;
    this.wetArea = area;
    const w = this.wet;
    const ground = this.ground;
    if (!ground) {
      // No terrain to ask: treat the whole area as wet
      w.any = true;
      w.minX = ox;
      w.minZ = oz;
      w.maxX = ox + area;
      w.maxZ = oz + area;
      return;
    }
    const cell = area / (WET_GRID - 1);
    let any = false;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let j = 0; j < WET_GRID; j++) {
      const z = oz + j * cell;
      for (let i = 0; i < WET_GRID; i++) {
        const x = ox + i * cell;
        if (riverWorld.waterLevelAt(x, z) - ground(x, z) < WET_MIN_DEPTH) continue;
        any = true;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    // The coarse wet grid can miss a narrow channel between samples. Always test the player/body
    // focus itself, so a swimmer in a river reliably wakes the wave field and pushes a wake.
    if (riverWorld.waterLevelAt(this.cx, this.cz) - ground(this.cx, this.cz) >= WET_MIN_DEPTH) {
      any = true;
      const pad = cell;
      minX = Math.min(minX, this.cx - pad);
      minZ = Math.min(minZ, this.cz - pad);
      maxX = Math.max(maxX, this.cx + pad);
      maxZ = Math.max(maxZ, this.cz + pad);
    }
    // One probe cell of margin: water may reach a little past the last wet sample
    if (any) {
      minX -= cell;
      minZ -= cell;
      maxX += cell;
      maxZ += cell;
    }
    const e = this.extraRect;
    if (this.extraWet?.(ox, oz, area, e)) {
      any = true;
      minX = Math.min(minX, e.minX);
      minZ = Math.min(minZ, e.minZ);
      maxX = Math.max(maxX, e.maxX);
      maxZ = Math.max(maxZ, e.maxZ);
    }
    w.any = any;
    w.minX = minX;
    w.minZ = minZ;
    w.maxX = maxX;
    w.maxZ = maxZ;
  }

  private clearPushers(): void {
    for (const b of this.pushers) b.fresh = false;
  }

  private allocate(area: number): void {
    if (this.targets) this.releaseTargets();
    const make = () =>
      new THREE.WebGLRenderTarget(RES, RES, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false,
      });
    this.targets = [make(), make()];
    for (const t of this.targets) t.texture.colorSpace = THREE.NoColorSpace;
    this.area = area;
    this.resetField();
  }

  /** Pixels outside the last write count as calm, including on the first step after sleep. */
  private resetField(): void {
    this.valid.any = false;
    this.acc = 0;
  }

  private releaseTargets(): void {
    this.targets?.forEach((t) => t.dispose());
    this.targets = null;
    this.rainTexture?.dispose();
    this.rainTexture = null;
    this.mat.uniforms.uRain.value = null;
    this.mat.uniforms.uPrev.value = null;
    this.rainPixels = new Uint8Array(0);
    rippleSimUniforms.uWdSim.value = null;
    rippleSimUniforms.uWdSimArea.value.w = 0;
  }

  public dispose(): void {
    this.releaseTargets();
    this.resetField();
    this.idle = Infinity;
    this.drops.length = 0;
    this.clearPushers();
    this.wetAtX = NaN;
  }
}

export const waterRippleSim = new WaterRippleSim();

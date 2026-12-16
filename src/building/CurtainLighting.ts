import * as THREE from 'three';
import { injectInteriorShade } from '../world/InteriorLighting';
import { injectNightLights } from '../world/NightLighting';
import { injectWaterline } from '../scene/WaterDetails';
import { BAY_PANE_BOTTOM, BAY_PANE_TOP } from './config/BuildingConstants';
import { rectangularWindowReveal, SPECIAL_WINDOW_BORDER } from './OpeningContour';
import { BuildingPieceType as Piece } from './types/BuildingTypes';

/** The soft silhouette of the glazing, projected onto the cloth in window-local coordinates. */
export function makeCurtainAperture(type: Piece, width: number, height: number) {
  const arched = type === Piece.WOOD_WALL_WINDOW_ARCH || type === Piece.WOOD_WALL_WINDOW_PALLADIAN;
  const round = type === Piece.WOOD_WALL_WINDOW_ROUND;
  const special = round || arched || type === Piece.WOOD_WALL_WINDOW_SINGLE_HUNG;
  const bay = type === Piece.WOOD_WALL_WINDOW_BAY;
  const { casing, revealTop, revealBottom, sash } = rectangularWindowReveal(width, height);
  const halfWidth = width / 2 - (special ? SPECIAL_WINDOW_BORDER : bay ? 0.09 : casing + sash);
  const bottom = bay ? BAY_PANE_BOTTOM : special ? -height / 2 + SPECIAL_WINDOW_BORDER : revealBottom + sash;
  const top = bay ? BAY_PANE_TOP : special ? height / 2 - SPECIAL_WINDOW_BORDER : revealTop - sash;
  const spring = height / 2 - width / 2;

  return (x: number, y: number, z: number): number => {
    x = Math.abs(x * width);
    y *= height;
    const inset = round ? halfWidth - Math.hypot(x, y)
      : arched ? Math.min(y - bottom, halfWidth - Math.hypot(x, Math.max(0, y - spring)))
        : Math.min(halfWidth - x, y - bottom, top - y);
    const separation = Math.abs(z);
    const feather = Math.min(0.2, 0.045 + separation * 0.4);
    const falloff = 1 / (1 + Math.max(0, separation - 0.2) * 2);
    return THREE.MathUtils.smoothstep(inset, -feather * 0.35, feather) * falloff;
  };
}

const daylight = {
  uCurtainSunDir: { value: new THREE.Vector3() },
  uCurtainSunTint: { value: new THREE.Color() },
  uCurtainSky: { value: 0 },
};

export function setCurtainDaylight(direction: THREE.Vector3, color: THREE.Color, sun: number, sky: number): void {
  daylight.uCurtainSunDir.value.copy(direction);
  // The scene's directional light hands off to the moon at dusk. The fabric's
  // window backlight follows solar elevation so the moon never inherits it.
  const directFade = THREE.MathUtils.smoothstep(direction.y, 0, 0.36);
  const skyFade = THREE.MathUtils.smoothstep(direction.y, -0.14, 0.34);
  daylight.uCurtainSunTint.value.copy(color).multiplyScalar(sun * directFade);
  daylight.uCurtainSky.value = sky * skyFade;
}

export function makeCurtainMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true });
  material.onBeforeCompile = shader => {
    injectInteriorShade(shader);
    injectNightLights(shader, { perVertex: true, twoSided: true, windowBacklight: true });
    injectWaterline(shader);
    Object.assign(shader.uniforms, daylight);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform vec3 uCurtainSunDir;
uniform vec3 uCurtainSunTint;
uniform float uCurtainSky;
varying vec3 vCurtainDaylight;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vec3 curtainSun = mat3(viewMatrix) * uCurtainSunDir;
float curtainSunAngle = max(dot(normalize(transformedNormal), curtainSun), 0.0);
float curtainSunSide = smoothstep(0.0, 0.3, dot(normalize(normalMatrix * windowLightNormal), curtainSun));
vCurtainDaylight = windowLightMask.x * (vec3(uCurtainSky) + curtainSunAngle * curtainSunSide * uCurtainSunTint);`)
      .replace('#include <logdepthbuf_vertex>', `float curtainLampPeak = max(vNightLight.r, max(vNightLight.g, vNightLight.b));
vNightLight *= 0.62 / (1.0 + curtainLampPeak);
#include <logdepthbuf_vertex>`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCurtainDaylight;')
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * vCurtainDaylight;\n#include <opaque_fragment>');
  };
  return material;
}

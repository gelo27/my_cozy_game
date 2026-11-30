import type { IUniform } from 'three';
import { onUserSettingsChange, userSettings } from '../config/userSettings';
import { isMobileDevice } from './WorldSettings';

/** Shared world-space crystal pattern. Moving the camera changes which crystals catch the light. */
export const SNOW_GLINT_GLSL = `
float snowCrystalGlint(vec3 worldPosition) {
  vec3 toCam = cameraPosition - worldPosition;
  float distanceSq = dot(toCam, toCam);
  if (distanceSq >= 28.0 * 28.0) return 0.0;
  vec2 grid = worldPosition.xz * 28.0;
  vec2 cell = floor(grid);
  float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  if (h < 0.9) return 0.0;
  vec2 offset = vec2(h, fract(h * 17.31)) * 0.5 + 0.25;
  float crystal = 1.0 - smoothstep(0.1, 0.3, length(fract(grid) - offset));
  float twinkle = fract(sin(dot(cell + floor(toCam.xz * 2.5 + toCam.y), vec2(269.5, 183.3))) * 17853.13);
  return step(0.6, twinkle) * crystal * (1.0 - smoothstep(5.0, 28.0, sqrt(distanceSq))) * 1.1;
}`;

const enabled = { value: Number(userSettings.graphicsQuality !== 'performance') };
onUserSettingsChange(() => { enabled.value = Number(userSettings.graphicsQuality !== 'performance'); });

/** Lit materials already carry view-space position, including for instanced and batched meshes. */
export function injectSnowGlints(shader: { uniforms: Record<string, IUniform>; fragmentShader: string }): void {
  if (shader.fragmentShader.includes('float snowObjectGlint(')) return;
  const mobile = isMobileDevice();
  if (!mobile) shader.uniforms.uSnowGlintsEnabled = enabled;
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
${mobile ? 'float snowObjectGlint(vec3 fromCam) { return 0.0; }' : `
uniform float uSnowGlintsEnabled;
${SNOW_GLINT_GLSL}
float snowObjectGlint(vec3 fromCam) {
  if (uSnowGlintsEnabled < 0.5) return 0.0;
  vec3 worldPosition = cameraPosition + vec3(dot(fromCam, viewMatrix[0].xyz),
    dot(fromCam, viewMatrix[1].xyz), dot(fromCam, viewMatrix[2].xyz));
  return snowCrystalGlint(worldPosition);
}`}`);
}

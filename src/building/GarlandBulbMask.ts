import * as THREE from 'three';

export const GARLAND_STRIP_HALF_WIDTH = 0.083;
export const GARLAND_BULB_COLOR = new THREE.Color(1.0, 0.55, 0.23);
export const garlandMaskSettings = { value: new THREE.Vector2(0, 64) };

const SIZE = 32;
const pixels = new Uint8Array(SIZE * SIZE);
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    // A circular bulb in world units with a narrow fringe and a clear gap before the next bulb.
    const dx = ((x + 0.5) / SIZE - 0.5) * 0.30;
    const dy = ((y + 0.5) / SIZE - 0.5) * (GARLAND_STRIP_HALF_WIDTH * 2);
    const d = Math.hypot(dx, dy);
    const core = 1 - THREE.MathUtils.smoothstep(d, 0.023, 0.040);
    const fringe = 1 - THREE.MathUtils.smoothstep(d, 0.032, 0.061);
    pixels[y * SIZE + x] = Math.round(255 * (0.86 * core + 0.14 * fringe));
  }
}

export const garlandBulbMask = new THREE.DataTexture(pixels, SIZE, SIZE, THREE.RedFormat);
garlandBulbMask.wrapS = THREE.RepeatWrapping;
garlandBulbMask.magFilter = THREE.LinearFilter;
garlandBulbMask.minFilter = THREE.LinearMipmapLinearFilter;
garlandBulbMask.generateMipmaps = true;
garlandBulbMask.needsUpdate = true;

export const GARLAND_MASK_GLSL = `
uniform sampler2D uGarlandBulbMask;
uniform vec2 uGarlandMaskSettings;
uniform vec3 uGarlandBulbColor;
float garlandBulbCoverage(vec2 uv, float distanceToCamera) {
  float end = uGarlandMaskSettings.y;
  if (uGarlandMaskSettings.x <= 0.02 || distanceToCamera >= end + 5.0) return 0.0;
  float mask = texture2D(uGarlandBulbMask, uv).r;
  return mask * (1.0 - smoothstep(end - 5.0, end + 5.0, distanceToCamera));
}
vec3 garlandBulbEmission(float coverage) {
  return uGarlandBulbColor * (coverage * uGarlandMaskSettings.x * 1.5);
}`;

export function bindGarlandMask(uniforms: Record<string, THREE.IUniform>): void {
  uniforms.uGarlandBulbMask = { value: garlandBulbMask };
  uniforms.uGarlandMaskSettings = garlandMaskSettings;
  uniforms.uGarlandBulbColor = { value: GARLAND_BULB_COLOR };
}

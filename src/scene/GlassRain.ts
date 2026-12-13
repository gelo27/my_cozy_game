import * as THREE from 'three';
import { bindRoofRunoff } from '../building/RoofRunoff';

const wetness = { value: 0 };
const time = { value: 0 };
let beadTexture: THREE.DataTexture | undefined;

export function updateGlassRain(dt: number, rain: number, visible: boolean): void {
  const target = visible ? THREE.MathUtils.smoothstep(rain, 0.03, 0.85) : 0;
  wetness.value = visible ? THREE.MathUtils.damp(wetness.value, target, target > wetness.value ? 2 : 0.42, dt) : 0;
  if (wetness.value > 0.003) time.value += dt;
  else wetness.value = 0;
}

// One seamless tile. RG stores signed slopes, B the signed rim light and A the water mask.
function createBeadTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) data.fill(128, i, i + 3);
  let seed = 824913;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const encode = (value: number) => Math.round(128 + 127 * THREE.MathUtils.clamp(value, -1, 1));
  for (let i = 0; i < 76; i++) {
    const cx = random() * size;
    const cy = random() * size;
    const rx = 2.4 + random() ** 2 * 6.2;
    const ry = rx * (0.95 + random() * 0.45);
    const strength = 0.45 + random() * 0.55;
    for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
      for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        const radius = Math.hypot(dx, dy);
        const mask = (1 - THREE.MathUtils.smoothstep(radius, 0.68, 1)) * strength;
        const offset = (((y + size) % size) * size + (x + size) % size) * 4;
        if (mask * 255 <= data[offset + 3]) continue;
        const glint = Math.exp(-((dx + 0.28) ** 2 + (dy - 0.38) ** 2) * 17);
        data[offset] = encode(dx * mask);
        data[offset + 1] = encode(dy * mask);
        data[offset + 2] = encode((glint * 0.95 + dy * 0.24 - 0.16) * mask);
        data[offset + 3] = Math.round(mask * 255);
      }
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function installGlassRain(shader: THREE.WebGLProgramParametersWithUniforms, greenhouse: boolean): void {
  if (greenhouse) bindRoofRunoff(shader);
  shader.uniforms.uGlassWetness = wetness;
  shader.uniforms.uGlassRainTime = time;
  shader.uniforms.uGlassBeads = { value: beadTexture ??= createBeadTexture() };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform sampler2D uGlassBeads;
      uniform float uGlassWetness;
      uniform float uGlassRainTime;

      vec4 glassRunoff(vec2 surface, float wet, float incline) {
        vec2 grid = surface / vec2(0.29, 0.68);
        vec2 cell = floor(grid);
        vec2 p = fract(grid);
        // Each cell has its own drop, pause and speed. Fade through the cell edges as it drains.
        vec3 seed = fract(vec3(cell.xyx) * vec3(0.1031, 0.1030, 0.0973));
        seed += dot(seed, seed.yxz + 33.33);
        vec3 random = fract((seed.xxy + seed.yzz) * seed.zyx);
        float phase = fract(uGlassRainTime * incline * mix(0.22, 0.57, random.z) + random.y);
        float head = mix(1.17, -0.34, phase * (0.68 + 0.32 * phase));
        float path = mix(0.16, 0.84, random.x) + sin(p.y * 8.0 + random.z * 6.28) * 0.039;
        float width = mix(0.027, 0.063, random.y);
        vec2 drop = vec2((p.x - path) / width, (p.y - head) / (width * 0.83));
        float cap = 1.0 - smoothstep(0.52, 1.05, length(drop));
        float behind = p.y - head;
        float tail = smoothstep(0.005, 0.055, behind) * (1.0 - smoothstep(0.05, 0.32, behind));
        float line = (1.0 - smoothstep(0.08, 0.42, abs(drop.x))) * tail;
        float rim = 1.0 - smoothstep(0.10, 0.51, length(drop - vec2(-0.26, 0.32)));
        float edge = smoothstep(0.0, 0.1, p.y) * (1.0 - smoothstep(0.9, 1.0, p.y));
        float presence = edge * smoothstep(random.z * 0.77, random.z * 0.77 + 0.22, wet);
        return vec4(clamp(drop, -1.0, 1.0) * cap + vec2(drop.x * line, 0.0),
          rim * cap + 0.22 * drop.y * cap - 0.15 * cap + 0.22 * line, cap + 0.32 * line) * presence;
      }
    `)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec4 glassWater = vec4(0.0);
      vec3 glassWetNormal = normal;
      ${greenhouse ? `
      bool slopedGreenhouseGlass = false;
      if (vGlassSheltered < 0.5 && (uRoofFlow.x > 0.0 || uGlassWetness > 0.003)) {
        vec3 up = viewMatrix[1].xyz;
        float upward = dot(up, normal);
        // Roof panes and vertical glazing share the same material and batch.
        slopedGreenhouseGlass = abs(upward) > 0.001 && abs(upward) < 0.999999;
        if (slopedGreenhouseGlass && uRoofFlow.x > 0.0) {
          float distanceSq = dot(vViewPosition, vViewPosition);
          if (distanceSq < uRoofFlowFade.y) {
            // The water is on the outside. Keep its downhill direction when viewed from inside.
            vec4 runoff = sampleRoofRunoff(up, normal * sign(upward), vViewPosition, distanceSq);
            glassWater.z = runoff.z * 1.4;
            glassWater.a = runoff.x * 0.92 + runoff.y * 0.55;
          }
        }
      }` : ''}
      if (vGlassSheltered < 0.5 && uGlassWetness > 0.003${greenhouse ? ' && !slopedGreenhouseGlass' : ''}) {
        vec3 worldNormal = inverseTransformDirection(normal, viewMatrix);
        float incline = length(worldNormal.xz);
        vec3 tangent = incline > 0.001 ? vec3(worldNormal.z, 0.0, -worldNormal.x) / incline : vec3(1.0, 0.0, 0.0);
        // Project world up onto the pane so water follows roof slopes and both sides agree.
        if (tangent.x < -0.001 || (abs(tangent.x) <= 0.001 && tangent.z < 0.0)) tangent = -tangent;
        vec3 uphill = incline > 0.001 ? (vec3(0.0, 1.0, 0.0) - worldNormal * worldNormal.y) / incline : vec3(0.0, 0.0, 1.0);
        vec2 surface = vec2(dot(tangent, vGlassWorldPosition), dot(uphill, vGlassWorldPosition));
        surface += dot(cross(tangent, uphill), vGlassWorldPosition) * vec2(0.37, 0.23);
        vec2 beadUv = surface / 0.86;
        vec2 beadDx = dFdx(beadUv);
        vec2 beadDy = dFdy(beadUv);
        float distanceSquared = dot(vViewPosition, vViewPosition);
        if (distanceSquared < 256.0) {
          float distanceToGlass = sqrt(distanceSquared);
          if (distanceSquared < 144.0) {
            vec4 beads = textureGrad(uGlassBeads, beadUv, beadDx, beadDy);
            beads.rgb = (beads.rgb - 128.0 / 255.0) * (255.0 / 127.0);
            glassWater = beads * (1.0 - smoothstep(5.0, 12.0, distanceToGlass)) * uGlassWetness;
          }
          if (incline > 0.03) {
            float runoffFade = smoothstep(0.03, 0.2, incline) * (1.0 - smoothstep(8.0, 16.0, distanceToGlass));
            glassWater += glassRunoff(surface, uGlassWetness, incline) * runoffFade;
          }
          vec3 slope = tangent * glassWater.x + uphill * glassWater.y;
          glassWetNormal = normalize(normal - mat3(viewMatrix) * slope * 0.48);
        }
      }
    `);
}

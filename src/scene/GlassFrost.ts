import * as THREE from 'three';

export type GlassFrost = 'pane' | 'greenhouse' | 'distant';

export const GLASS_FROST = { value: 0 };
const GLASS_SNOW = { value: 0 };
let crystalTexture: THREE.DataTexture | undefined;

export function updateGlassFrost(dt: number, snowfall: number, snowCover: number, winter: boolean, thaw: boolean): void {
  // Snow cover outlasts the snowfall and is restored when a saved world is loaded.
  const settled = snowCover * (winter ? 0.82 : thaw ? 0.18 : 0.48);
  const target = Math.max(snowfall * 0.9, settled, winter ? 0.20 : 0);
  const rate = target > GLASS_FROST.value ? 0.26 : thaw || !winter ? 0.09 : 0.022;
  GLASS_FROST.value = THREE.MathUtils.damp(GLASS_FROST.value, target, rate, dt);
  if (target === 0 && GLASS_FROST.value < 0.005) GLASS_FROST.value = 0;

  const snowTarget = Math.max(0.85 * snowfall, snowCover * (thaw ? 0.25 : winter ? 0.92 : 0.55));
  const snowRate = snowTarget > GLASS_SNOW.value ? 0.30 : thaw || !winter ? 0.12 : 0.032;
  GLASS_SNOW.value = THREE.MathUtils.damp(GLASS_SNOW.value, snowTarget, snowRate, dt);
  if (snowTarget === 0 && GLASS_SNOW.value < 0.005) GLASS_SNOW.value = 0;
}

/** Seamless tile: RG are crystal slopes, B is crystal height, and A is granular snow. */
function createCrystalTexture(): THREE.DataTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  let seed = 5421;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const crystal = (x: number, y: number, dx: number, dy: number, width: number, brightness: number) => {
    const length = Math.hypot(dx, dy);
    const nx = -dy * width / length;
    const ny = dx * width / length;
    ctx.fillStyle = `rgba(255,255,255,${brightness})`;
    ctx.beginPath();
    for (let tileY = -1; tileY <= 1; tileY++) {
      for (let tileX = -1; tileX <= 1; tileX++) {
        const sx = x + tileX * size;
        const sy = y + tileY * size;
        if (Math.max(sx, sx + dx) + width < 0 || Math.min(sx, sx + dx) - width > size ||
            Math.max(sy, sy + dy) + width < 0 || Math.min(sy, sy + dy) - width > size) continue;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dx * 0.30 + nx, sy + dy * 0.30 + ny);
        ctx.lineTo(sx + dx, sy + dy);
        ctx.lineTo(sx + dx * 0.25 - nx * 0.60, sy + dy * 0.25 - ny * 0.60);
        ctx.closePath();
      }
    }
    ctx.fill();
  };

  for (let i = 0; i < 19; i++) {
    const x = random() * size;
    const y = random() * size;
    const rotation = random() * Math.PI * 2;
    const arms = i % 3 === 0 ? 6 : 3 + i % 3;
    const scale = i < 8 ? 24 + random() * 26 : 7 + random() * 22;
    for (let arm = 0; arm < arms; arm++) {
      const angle = rotation + arm * Math.PI * 2 / arms + (random() - 0.5) * 0.38;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const length = scale * (0.65 + random() * 0.58);
      crystal(x, y, dx * length, dy * length, 1.3 + length * 0.035, 0.39);
      crystal(x, y, dx * length, dy * length, 0.82, 0.77);
      for (let node = 0; node < 7; node++) {
        const progress = 0.16 + node * 0.115 + (random() - 0.5) * 0.052;
        const bx = x + dx * length * progress;
        const by = y + dy * length * progress;
        for (const side of [-1, 1]) {
          const branchAngle = angle + side * (0.46 + random() * 0.43);
          const branchLength = length * (1 - progress) * (0.46 + random() * 0.28);
          const tx = Math.cos(branchAngle) * branchLength;
          const ty = Math.sin(branchAngle) * branchLength;
          crystal(bx, by, tx, ty, 0.7 + branchLength * 0.055, 0.43 + random() * 0.48);
          crystal(bx + tx * 0.50, by + ty * 0.50, tx * 0.26 + dx * 3.5, ty * 0.26 + dy * 3.5, 0.66, 0.48);
        }
      }
    }
  }

  const height = ctx.getImageData(0, 0, size, size).data;
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[(((y + size) % size) * size + (x + size) % size) * 4];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = THREE.MathUtils.clamp(128 + (at(x + 1, y) - at(x - 1, y)) * 0.66, 0, 255);
      data[i + 1] = THREE.MathUtils.clamp(128 + (at(x, y + 1) - at(x, y - 1)) * 0.66, 0, 255);
      data[i + 2] = height[i];
      data[i + 3] = Math.round(random() ** 1.45 * 255);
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

export function installGlassFrost(shader: THREE.WebGLProgramParametersWithUniforms, style: GlassFrost): void {
  shader.uniforms.uGlassFrost = GLASS_FROST;
  const detailed = style !== 'distant';
  const rim = style === 'pane';
  if (rim) {
    shader.uniforms.uGlassSnow = GLASS_SNOW;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGlassPaneUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvGlassPaneUv = uv;');
  }
  if (detailed) shader.uniforms.uGlassCrystals = { value: crystalTexture ??= createCrystalTexture() };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      uniform float uGlassFrost;
      ${detailed ? 'uniform sampler2D uGlassCrystals;' : ''}
      ${rim ? 'uniform float uGlassSnow;\nvarying vec2 vGlassPaneUv;' : ''}`);
  if (detailed) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 glassIceSlope = vec3(0.0);
      float glassIceCoverage = 0.0;
      float glassIceShine = 0.0;
      float glassWinterDetail = 0.0;
      ${rim ? 'float glassSnowCoverage = 0.0;\nfloat glassSnowShade = 0.0;' : ''}
      if (vGlassSheltered < 0.5 && (uGlassFrost > 0.005${rim ? ' || uGlassSnow > 0.025' : ''})) {
        vec3 worldNormal = inverseTransformDirection(normal, viewMatrix);
        vec3 face = abs(worldNormal);
        vec3 p = vGlassWorldPosition;
        bool horizontal = face.y >= max(face.x, face.z);
        bool alongZ = !horizontal && face.x > face.z;
        vec2 iceUv = horizontal ? p.xz + p.y * vec2(0.21, 0.32)
          : alongZ ? p.zy + p.x * vec2(0.41, 0.27) : p.xy + p.z * vec2(0.41, 0.27);
        iceUv *= ${rim ? '1.18' : '1.1'};
        vec2 iceDx = dFdx(iceUv);
        vec2 iceDy = dFdy(iceUv);
        float winterDistanceSquared = dot(vViewPosition, vViewPosition);
        if (winterDistanceSquared < 256.0) {
          glassWinterDetail = 1.0 - smoothstep(8.0, 16.0, sqrt(winterDistanceSquared));
          vec4 ice = textureGrad(uGlassCrystals, iceUv, iceDx, iceDy);
          vec2 iceSlope = (ice.rg - 128.0 / 255.0) * (255.0 / 127.0);
          float feathers = smoothstep(0.05, 0.81, ice.b);
          ${rim ? `vec2 paneEdge = min(vGlassPaneUv, 1.0 - vGlassPaneUv);
          float edgeDistance = min(paneEdge.x, paneEdge.y * 0.77);
          float patchiness = 0.5 + 0.5 * sin(iceUv.x * 16.3 + cos(iceUv.y * 14.1) * 1.5);
          float rimWidth = mix(0.045, 0.245, uGlassFrost) * (0.61 + feathers * 0.55 + patchiness * 0.44);
          float rimMask = 1.0 - smoothstep(0.012, rimWidth, edgeDistance);
          float crystalReach = 1.0 - smoothstep(rimWidth * 0.55, rimWidth + 0.084 * uGlassFrost, edgeDistance);
          float pattern = rimMask * (0.14 + ice.a * 0.19 + patchiness * 0.13) + crystalReach * feathers * 0.95;
          if (uGlassSnow > 0.045 && vGlassPaneUv.y < 0.24) {
            float across = p.x + p.z * 0.81;
            float drift = 0.148 + 0.045 * sin(across * 9.4 + p.y * 2.0)
              + 0.023 * sin(across * 21.7 - p.y * 3.5) + 0.009 * sin(across * 47.0);
            float snowDepth = uGlassSnow * drift - vGlassPaneUv.y;
            float snowEdge = smoothstep(-0.007, 0.008, snowDepth + (ice.a - 0.48) * 0.016);
            glassSnowCoverage = snowEdge * smoothstep(0.045, 0.25, uGlassSnow) * glassWinterDetail * (1.0 - face.y);
            glassSnowShade = 0.71 + 0.20 * (1.0 - smoothstep(0.004, 0.07, snowDepth)) + ice.a * 0.13;
          }`
          : 'float crystalReach = 0.50;\nfloat pattern = feathers * 0.52;'}
          glassIceCoverage = min(1.0, pattern * uGlassFrost) * glassWinterDetail;
          vec3 gradient = vec3(alongZ ? 0.0 : iceSlope.x, horizontal ? 0.0 : iceSlope.y,
            alongZ ? iceSlope.x : horizontal ? iceSlope.y : 0.0);
          gradient -= worldNormal * dot(worldNormal, gradient);
          glassIceSlope = mat3(viewMatrix) * gradient * (0.52 * crystalReach * uGlassFrost * glassWinterDetail);
          glassIceShine = dot(iceSlope, vec2(-0.32, 0.47)) + 0.27 * feathers;
        }
      }`);
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <opaque_fragment>', `
      if (vGlassSheltered < 0.5 && uGlassFrost > 0.005) {
        vec3 frostLight = vec3(0.67, 0.83, 1.0) * (0.045 + 0.84 * uGlassLight)
          + uGlassGlow * uGlassNight * vec3(1.30, 1.08, 0.80);
        outgoingLight = mix(outgoingLight, frostLight, uGlassFrost * ${detailed ? 'mix(0.12, 0.035, glassWinterDetail)' : '0.12'});
        ${detailed ? `outgoingLight = mix(outgoingLight, frostLight * (0.91 + glassIceShine), glassIceCoverage);
        diffuseColor.a = mix(diffuseColor.a, 1.0, glassIceCoverage * ${rim ? '0.74' : '0.57'});` : ''}
      }
      ${rim ? `if (glassSnowCoverage > 0.0) {
        vec3 snowLight = vec3(0.82, 0.90, 1.0) * (0.06 + 0.83 * uGlassLight)
          + uGlassGlow * uGlassNight * 0.33;
        outgoingLight = mix(outgoingLight, snowLight * glassSnowShade, glassSnowCoverage);
        diffuseColor.a = mix(diffuseColor.a, 0.99, glassSnowCoverage);
      }` : ''}
      #include <opaque_fragment>`);
}

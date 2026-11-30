import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Opaque water writes a mask into the HDR target's alpha channel while SSGI is capturing.
const waterMask = { value: 0 };

export function maskWaterForScreenSpaceLighting(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uSsgiWaterMask = waterMask;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uSsgiWaterMask;')
    .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= 1.0 - uSsgiWaterMask;');
}

const fullscreenVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const depthFunctions = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 depthParams;
uniform vec4 viewRay;
varying vec2 vUv;

float eyeDepth(vec2 uv) {
  return depthParams.x / (1.0 - texture2D(tDepth, uv).r * depthParams.y);
}
vec3 viewPoint(vec2 uv, float d) {
  return vec3((uv * 2.0 - 1.0) * viewRay.xy + viewRay.zw, -1.0) * d;
}
`;

// Build view normals once at effect resolution. Pick the closer depth neighbour on each axis
// so a foreground silhouette does not get a normal pointing towards the background.
const surfaceFragment = /* glsl */ `
${depthFunctions}
uniform sampler2D tColor;
uniform vec2 sceneTexel;

void main() {
  vec2 uv = (floor(vUv / sceneTexel) + 0.5) * sceneTexel;
  float d = eyeDepth(uv);
  if (d >= 30.0 || texture2D(tColor, uv).a < 0.99) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec2 dx = vec2(sceneTexel.x, 0.0);
  vec2 dy = vec2(0.0, sceneTexel.y);
  float l = eyeDepth(uv - dx), r = eyeDepth(uv + dx);
  float b = eyeDepth(uv - dy), t = eyeDepth(uv + dy);
  vec3 p = viewPoint(uv, d);
  vec3 x = abs(l - d) < abs(r - d) ? p - viewPoint(uv - dx, l) : viewPoint(uv + dx, r) - p;
  vec3 y = abs(b - d) < abs(t - d) ? p - viewPoint(uv - dy, b) : viewPoint(uv + dy, t) - p;
  vec3 n = cross(x, y);
  gl_FragColor = vec4(n * inversesqrt(max(dot(n, n), 1e-20)), d);
}
`;

// Short-range diffuse transfer between visible surfaces. A fixed two-ring pattern is stable
// across frames. Both normals must face the transfer path to keep flat walls and floors clean.
const gatherFragment = /* glsl */ `
${depthFunctions}
uniform sampler2D tColor;
uniform sampler2D tSurface;
uniform vec2 sceneTexel;

const vec2 taps[12] = vec2[12](
  vec2(0.27, 0.0), vec2(-0.27, 0.0), vec2(0.0, 0.27), vec2(0.0, -0.27),
  vec2(0.35, 0.48), vec2(-0.48, 0.35), vec2(-0.35, -0.48), vec2(0.48, -0.35),
  vec2(0.78, 0.38), vec2(-0.38, 0.78), vec2(-0.78, -0.38), vec2(0.38, -0.78)
);

void main() {
  vec4 surface = texture2D(tSurface, vUv);
  if (surface.a <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  const float radius = 1.45;
  vec2 uv = (floor(vUv / sceneTexel) + 0.5) * sceneTexel;
  vec3 p = viewPoint(uv, surface.a);
  vec2 extent = min(vec2(radius * 0.5) / (surface.a * viewRay.xy), vec2(0.18));
  vec3 bounced = vec3(0.0);
  float contact = 0.0;
  for (int i = 0; i < 12; ++i) {
    ivec2 size = textureSize(tSurface, 0);
    vec2 sampleUv = vUv + taps[i] * extent;
    ivec2 pixel = ivec2(floor(sampleUv * vec2(size)));
    if (any(lessThan(pixel, ivec2(0))) || any(greaterThanEqual(pixel, size))) continue;
    vec4 source = texelFetch(tSurface, pixel, 0);
    if (source.a <= 0.0 || abs(source.a - surface.a) >= radius) continue;
    sampleUv = (vec2(pixel) + 0.5) / vec2(size);
    sampleUv = (floor(sampleUv / sceneTexel) + 0.5) * sceneTexel;
    vec3 delta = viewPoint(sampleUv, source.a) - p;
    float distanceSq = dot(delta, delta);
    if (distanceSq >= radius * radius || distanceSq <= 0.0025) continue;
    vec3 direction = delta * inversesqrt(distanceSq);
    float facing = max(dot(surface.xyz, direction) - 0.08, 0.0);
    float falloff = 1.0 - distanceSq / (radius * radius);
    contact += facing * falloff * (1.0 - smoothstep(0.03, 0.58, distanceSq));
    float transfer = facing * max(dot(source.xyz, -direction) - 0.05, 0.0) * falloff;
    if (transfer > 0.0) bounced += clamp(texture2D(tColor, sampleUv).rgb, 0.0, 2.0) * transfer;
  }
  float fade = 1.0 - smoothstep(18.0, 30.0, surface.a);
  gl_FragColor = vec4(min(bounced * 0.22, vec3(0.38)), min(contact * 0.077, 0.29)) * fade;
}
`;

const compositeFragment = /* glsl */ `
${depthFunctions}
uniform sampler2D tColor;
uniform sampler2D tLighting;
uniform sampler2D tSurface;

void main() {
  vec4 base = texture2D(tColor, vUv);
  float d = eyeDepth(vUv);
  if (d < 30.0 && base.a >= 0.99) {
    // Four nearest low-resolution texels, weighted by both screen distance and view depth.
    vec2 pixel = vUv * vec2(textureSize(tSurface, 0)) - 0.5;
    ivec2 corner = ivec2(floor(pixel));
    ivec2 end = textureSize(tSurface, 0) - 1;
    vec2 frac = fract(pixel);
    vec4 light = vec4(0.0);
    float total = 0.0;
    for (int y = 0; y <= 1; ++y) {
      for (int x = 0; x <= 1; ++x) {
        ivec2 tap = clamp(corner + ivec2(x, y), ivec2(0), end);
        float sd = texelFetch(tSurface, tap, 0).a;
        vec2 spatial = 1.0 - abs(vec2(float(x), float(y)) - frac);
        float weight = sd > 0.0 ? (1.0 - smoothstep(0.025, 0.09 + d * 0.014, abs(sd - d))) : 0.0;
        weight *= spatial.x * spatial.y;
        light += texelFetch(tLighting, tap, 0) * weight;
        total += weight;
      }
    }
    light /= max(total, 0.25);
    // A bounded albedo proxy keeps dark surfaces from glowing and retains their texture.
    base.rgb = base.rgb * (1.0 - light.a) + light.rgb * (0.28 + 0.62 * sqrt(clamp(base.rgb, 0.0, 1.0)));
  }
  gl_FragColor = vec4(base.rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** One scene draw, two passes at reduced resolution and one depth-aware composite. */
export class ScreenSpaceLighting {
  private readonly sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType, undefined, undefined, undefined, THREE.NearestFilter, THREE.NearestFilter),
  });
  private readonly surface = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
  private readonly lighting = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
  private readonly size = new THREE.Vector2();
  private readonly sceneTexel = new THREE.Vector2();
  private readonly depthParams = new THREE.Vector2();
  private readonly viewRay = new THREE.Vector4();
  private readonly uniforms = {
    tColor: { value: this.sceneTarget.texture },
    tDepth: { value: this.sceneTarget.depthTexture },
    tSurface: { value: this.surface.texture },
    tLighting: { value: this.lighting.texture },
    sceneTexel: { value: this.sceneTexel },
    depthParams: { value: this.depthParams },
    viewRay: { value: this.viewRay },
  };
  private readonly surfaceMaterial = this.material(surfaceFragment, false);
  private readonly gatherMaterial = this.material(gatherFragment, false);
  private readonly compositeMaterial = this.material(compositeFragment, true);
  private readonly quad = new FullScreenQuad(this.surfaceMaterial);

  private material(fragmentShader: string, toneMapped: boolean): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: fullscreenVertex,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped,
    });
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { x: width, y: height } = renderer.getDrawingBufferSize(this.size);
    if (width < 2 || height < 2) {
      renderer.render(scene, camera);
      return;
    }
    // Keep the effect within the half-1080p pixel budget even with high-DPI canvas scaling.
    const scale = Math.min(0.5, Math.sqrt((960 * 540) / (width * height)));
    this.sceneTarget.setSize(width, height);
    this.surface.setSize(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
    this.lighting.setSize(this.surface.width, this.surface.height);
    this.sceneTexel.set(1 / width, 1 / height);
    this.depthParams.set(camera.near, 1 - camera.near / camera.far);
    const p = camera.projectionMatrix.elements;
    this.viewRay.set(1 / p[0], 1 / p[5], p[8] / p[0], p[9] / p[5]);

    const oldTarget = renderer.getRenderTarget();
    const oldAutoReset = renderer.info.autoReset;
    try {
      // Let the scene draw reset statistics, then add the fullscreen passes to the same totals.
      renderer.setRenderTarget(this.sceneTarget);
      waterMask.value = 1;
      renderer.render(scene, camera);
      waterMask.value = 0;
      renderer.info.autoReset = false;
      renderer.setRenderTarget(this.surface);
      this.quad.material = this.surfaceMaterial;
      this.quad.render(renderer);
      renderer.setRenderTarget(this.lighting);
      this.quad.material = this.gatherMaterial;
      this.quad.render(renderer);
      renderer.setRenderTarget(oldTarget);
      this.quad.material = this.compositeMaterial;
      this.quad.render(renderer);
    } finally {
      waterMask.value = 0;
      renderer.info.autoReset = oldAutoReset;
      renderer.setRenderTarget(oldTarget);
    }
  }

  dispose(): void {
    this.sceneTarget.dispose();
    this.surface.dispose();
    this.lighting.dispose();
    this.surfaceMaterial.dispose();
    this.gatherMaterial.dispose();
    this.compositeMaterial.dispose();
    this.quad.dispose();
  }
}

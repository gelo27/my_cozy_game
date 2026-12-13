import * as THREE from 'three';

const STREAM_COLUMNS = 8;
const FLOW_PERIOD = 16;
const flow = { value: new THREE.Vector2() };
const fade = { value: new THREE.Vector2(7 ** 2, 14 ** 2) };
let runoffTexture: THREE.DataTexture | undefined;

export function updateRoofRunoff(dt: number, rain: number, inCave: boolean, reducedDetail: boolean): void {
  const target = inCave ? 0 : THREE.MathUtils.smoothstep(rain, 0.04, 0.94);
  const state = flow.value;
  state.x = inCave ? 0 : THREE.MathUtils.damp(state.x, target, target > state.x ? 3 : 1.8, dt);
  if (state.x < 0.003) {
    state.x = 0;
    return;
  }
  state.y = (state.y + dt * THREE.MathUtils.lerp(0.40, 0.98, state.x)) % FLOW_PERIOD;
  if (reducedDetail) fade.value.set(5 ** 2, 10 ** 2);
  else fade.value.set(7 ** 2, 14 ** 2);
}

/** A repeatable tile of drop heads, wet trails and two opposing rim highlights. */
function createRunoffTexture(): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  const columnWidth = size / STREAM_COLUMNS;
  let seed = 314159;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const softEdge = (radiusSq: number) => 1 - THREE.MathUtils.smoothstep(radiusSq, 0.10, 1);
  for (let column = 0; column < STREAM_COLUMNS; column++) {
    const centerX = (column + 0.5) * columnWidth + (random() - 0.5) * 3;
    for (let drop = 0; drop < 4; drop++) {
      const headY = Math.floor((drop + random()) * size / 4);
      const length = Math.floor(13 + random() * 37);
      const width = 1.1 + random() ** 2 * 1.7;
      const headLength = 1.8 + random() * 2.7;
      const strength = 0.56 + random() * 0.44;
      const phase = random() * Math.PI * 2;
      const breakOffset = 0.28 + random() * 0.38;
      for (let y = -length; y <= Math.ceil(headLength); y++) {
        const behind = Math.max(0, -y / length);
        const center = centerX + Math.sin(phase + behind * 5) * (0.65 + 0.75 * behind);
        const trailWidth = width * (0.84 - 0.47 * behind);
        const trailFade = (1 - THREE.MathUtils.smoothstep(behind, 0.10, 1)) *
          (0.42 + 0.58 * THREE.MathUtils.smoothstep(Math.abs(behind - breakOffset), 0.01, 0.15));
        const headAlong = (y + 0.5) / headLength;
        const row = ((headY + y + size) % size) * size;
        for (let x = Math.floor(center - width); x <= center + width; x++) {
          const across = x + 0.5 - center;
          const dropX = across / width;
          const head = softEdge(dropX ** 2 + headAlong ** 2);
          const trail = y <= 0 ? softEdge((across / trailWidth) ** 2) * trailFade : 0;
          const rimY = ((headAlong - 0.26) / 0.68) ** 2;
          const rimLeft = softEdge(((dropX + 0.37) / 0.51) ** 2 + rimY) * head;
          const rimRight = softEdge(((dropX - 0.37) / 0.51) ** 2 + rimY) * head;
          const index = (row + x) * 4;
          const tone = 255 * strength;
          pixels[index] = Math.max(pixels[index], Math.round(tone * head));
          pixels[index + 1] = Math.max(pixels[index + 1], Math.round(tone * trail));
          pixels[index + 2] = Math.max(pixels[index + 2], Math.round(tone * rimLeft));
          pixels[index + 3] = Math.max(pixels[index + 3], Math.round(tone * rimRight));
        }
      }
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function bindRoofRunoff(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uRoofFlow = flow;
  shader.uniforms.uRoofFlowFade = fade;
  shader.uniforms.tRoofFlow = { value: runoffTexture ??= createRunoffTexture() };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
uniform vec2 uRoofFlow;
uniform vec2 uRoofFlowFade;
uniform sampler2D tRoofFlow;

bool isRoofRunoffSlope(float upward) {
  return upward > 0.12 && upward < 0.9995;
}

// Returns the weighted drop head, trail, reflection and surface wetness.
vec4 sampleRoofRunoff(vec3 up, vec3 roofNormal, vec3 viewPosition, float distanceSq) {
  vec3 across = normalize(cross(up, roofNormal));
  vec3 downhill = cross(across, roofNormal);
  vec3 p = -viewPosition - viewMatrix[3].xyz;
  vec2 uv = vec2(dot(p, across) / 2.8, dot(p, downhill) / 3.2);
  float column = floor(uv.x * ${STREAM_COLUMNS.toFixed(1)});
  float rateSeed = fract(column * 0.618034 + 0.19);
  // A whole number of texture repeats per clock cycle keeps every stream continuous at wrap.
  float rate = (12.0 + floor(rateSeed * 9.0)) / ${FLOW_PERIOD.toFixed(1)};
  uv.y -= uRoofFlow.y * rate + fract(column * 0.414214);
  float distanceFade = smoothstep(uRoofFlowFade.x, uRoofFlowFade.y, distanceSq);
  // Select a mip inside the distance branch without relying on neighbouring fragments.
  vec3 viewDir = viewPosition * inversesqrt(max(distanceSq, 0.001));
  float facing = clamp(abs(dot(roofNormal, viewDir)), 0.0, 1.0);
  float mip = distanceFade + 2.0 * (1.0 - smoothstep(0.0, 0.42, facing));
  vec4 rivulet = textureLod(tRoofFlow, uv, mip);
  float wet = uRoofFlow.x * (1.0 - distanceFade);
  float presence = smoothstep(0.0, 0.42, uRoofFlow.x + 0.23 - rateSeed * 0.65);
  float head = rivulet.r;
  float trail = rivulet.g;
  float rim = mix(rivulet.b, rivulet.a, 0.5 + 0.5 * dot(across, viewDir));
  float grazing = 1.0 - facing;
  float trailSheen = trail * (0.17 + 0.31 * uRoofFlow.x);
  float reflection = (head * 0.20 + trailSheen + rim * 1.24) * (0.54 + 0.58 * grazing * grazing);
  float stream = wet * presence;
  return vec4(vec3(head, trail, reflection) * stream, wet);
}`);
}

export function injectRoofRunoff(shader: THREE.WebGLProgramParametersWithUniforms, shinglesOnly = false): void {
  bindRoofRunoff(shader);
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
if (uRoofFlow.x > 0.0) {
  float distanceSq = dot(vViewPosition, vViewPosition);
  if (distanceSq < uRoofFlowFade.y && gl_FrontFacing${shinglesOnly ? ` &&
      dot(v_roofSnowStart.xyz + v_roofSnowEnd.xyz, vec3(1.0)) > 0.001` : ''}) {
    vec3 up = viewMatrix[1].xyz;
    if (isRoofRunoffSlope(dot(up, normal))) {
      vec4 runoff = sampleRoofRunoff(up, normal, vViewPosition, distanceSq);
      outgoingLight *= 1.0 - runoff.w * 0.07 - runoff.x * 0.12 - runoff.y * 0.19;
      outgoingLight += runoff.z * (outgoingLight * 0.27 + vec3(0.13, 0.18, 0.22));
    }
  }
}
#include <opaque_fragment>`);
}

export const compileRoofRunoff: THREE.Material['onBeforeCompile'] = function (shader, renderer) {
  THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
  injectRoofRunoff(shader);
};

import * as THREE from 'three';

// Typed arrays keep the live values shared when Three clones its fog uniforms.
const uTwilightFogSun = { value: new Float32Array(3) };
Object.assign(THREE.UniformsLib.fog, { uTwilightFogSun });

export const TWILIGHT_HORIZON_GLSL = /* glsl */ `
  vec3 twilightHorizonTint(vec2 ray, vec2 sunXZ) {
    float alignment = dot(ray, sunXZ) * inversesqrt(max(dot(ray, ray), 1e-8));
    float toward = smoothstep(-1.0, 1.0, alignment);
    return mix(vec3(0.21, 0.32, 0.52), vec3(0.88, 0.36, 0.13), toward);
  }
`;

export function installTwilightFog(): void {
  const chunks = THREE.ShaderChunk;
  if (chunks.fog_pars_fragment.includes('uTwilightFogSun')) return;

  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader.uniforms.fogColor) shader.uniforms.uTwilightFogSun = uTwilightFogSun;
  }

  const varying = /* glsl */ `
    #ifdef USE_FOG
      varying vec2 vTwilightFogRay;
    #endif
  `;
  chunks.fog_pars_vertex += varying;
  // Undo the view rotation to get the horizontal ray from the camera to the vertex.
  // mvPosition already includes instancing, batching, and sprite billboarding.
  chunks.fog_vertex += /* glsl */ `
    #ifdef USE_FOG
      vTwilightFogRay = vec2(dot(viewMatrix[0].xyz, mvPosition.xyz), dot(viewMatrix[2].xyz, mvPosition.xyz));
    #endif
  `;
  chunks.fog_pars_fragment += varying + /* glsl */ `
    #ifdef USE_FOG
      uniform vec3 uTwilightFogSun;
      ${TWILIGHT_HORIZON_GLSL}
    #endif
  `;
  chunks.fog_fragment = chunks.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    /* glsl */ `
      vec3 twilightFogColor = fogColor;
      if (uTwilightFogSun.z > 0.001) {
        vec3 tint = twilightHorizonTint(vTwilightFogRay, uTwilightFogSun.xy);
        twilightFogColor = mix(fogColor, linearToOutputTexel(vec4(tint, 1.0)).rgb, uTwilightFogSun.z);
      }
      gl_FragColor.rgb = mix(gl_FragColor.rgb, twilightFogColor, fogFactor);
    `,
  );
}

export function setTwilightFog(sunDir: THREE.Vector3, strength: number): void {
  const sun = uTwilightFogSun.value;
  const horizontal = Math.hypot(sunDir.x, sunDir.z);
  sun[0] = horizontal ? sunDir.x / horizontal : 0;
  sun[1] = horizontal ? sunDir.z / horizontal : 0;
  sun[2] = strength;
}

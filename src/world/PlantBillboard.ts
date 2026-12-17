import type { WebGLProgramParametersWithUniforms } from 'three';

/** Faces a baked plant sprite toward the camera, keeping its root at the instance origin. */
export function injectPlantBillboard(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute float plantCardBase;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 root = instanceMatrix[3].xyz;
        vec3 worldRoot = (modelMatrix * vec4(root, 1.0)).xyz;
        vec3 cameraBack = vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z);
        vec3 facing = isOrthographic ? cameraBack : normalize(cameraPosition - worldRoot);
        vec2 flatFacing = facing.xz;
        float flatLength = length(flatFacing);
        vec3 right = flatLength > 0.0001 ? vec3(flatFacing.y, 0.0, -flatFacing.x) / flatLength
          : vec3(viewMatrix[0].x, 0.0, viewMatrix[2].x);
        vec3 up = cross(facing, right);
        // Some leaves project below the root in the bake. Move the card toward the camera
        // just enough to keep that part above the soil without shifting its screen position.
        float groundOffset = max(0.0, -(plantCardBase * up.y + 0.025)) / max(facing.y, 0.35);
        vec3 offset = right * position.x + up * position.y + facing * groundOffset;
        mat3 axes = mat3(modelMatrix) * mat3(instanceMatrix);
        transformed = transpose(axes) * offset / max(length(axes[1]), 0.0001);
      #endif`);
}

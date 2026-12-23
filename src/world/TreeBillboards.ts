import * as THREE from 'three';
import atlasUrl from './assets/tree-impostors.webp?url';
import frames from './assets/tree-impostors.json';
import { injectWaterline } from '../scene/WaterDetails';
import { FOLIAGE_NIGHT_LIGHTS, injectNightLights } from './NightLighting';
import { injectSnowCover } from './SnowCover';
import { ignorePineInstanceTint } from './PineGarlands';
import { BARK_BASE_GLSL } from './BarkTexture';
import { withVertexLightingQuality } from './VertexLightingQuality';

const ATLAS_SIZE = 512;
const geometries = new Map<string, THREE.BufferGeometry>();
const material = new THREE.MeshLambertMaterial({ alphaTest: 0.42 });
material.onBeforeCompile = (shader) => {
  injectNightLights(shader, FOLIAGE_NIGHT_LIGHTS);
  injectWaterline(shader);
  injectSnowCover(shader);
  ignorePineInstanceTint(shader);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      attribute vec4 treeHighPlane; // high-view XY, snow weight, crown centre height
      attribute vec2 treeHighUv;
      attribute float bark;
      varying float vBark;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vBark = bark;
      #ifdef USE_INSTANCING
        vec3 treeOrigin = (modelMatrix * instanceMatrix[3]).xyz;
        vec3 treeX = mat3(modelMatrix) * instanceMatrix[0].xyz;
        vec3 treeZ = mat3(modelMatrix) * instanceMatrix[2].xyz;
        float treeScale = length(mat3(modelMatrix) * instanceMatrix[1].xyz);
        vec3 eye = isOrthographic
          ? vec3(viewMatrix[0].z, viewMatrix[1].z, viewMatrix[2].z)
          : cameraPosition - treeOrigin - vec3(0.0, treeHighPlane.w * treeScale, 0.0);
        float horizontal = length(eye.xz);
        vec2 right = horizontal > 0.0001 ? vec2(eye.z, -eye.x) / horizontal : vec2(1.0, 0.0);
        // The two images were baked at 16 and 39 degrees. Spread the change slightly across trees.
        float stagger = fract(dot(treeOrigin.xz, vec2(0.317, 0.487)));
        bool highView = eye.y > horizontal * mix(0.49, 0.56, stagger);
        vec2 plane = highView ? treeHighPlane.xy : position.xy;
        if (highView) vMapUv = treeHighUv;
        transformed = vec3(dot(normalize(treeX).xz, right) * plane.x, plane.y,
          dot(normalize(treeZ).xz, right) * plane.x);
      #endif`)
    .replace('vec3 snN = objectNormal;', 'vec3 snN = vec3(0.0, treeHighPlane.z, 1.0 - treeHighPlane.z);');
  // The atlas holds flat trunks: give them the hue of the near trees' bark
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying float vBark;
      ${BARK_BASE_GLSL}`)
    .replace('#include <map_fragment>', `#include <map_fragment>
      if (vBark > 0.5 && diffuseColor.r > diffuseColor.g) diffuseColor.rgb = barkBase(diffuseColor.rgb).rgb * 1.3;`);
};
material.customProgramCacheKey = () => 'tree-impostor';
export const TREE_BILLBOARD_MATERIAL = withVertexLightingQuality(material);

let loading: Promise<void> | undefined;

export function loadTreeBillboards(): Promise<void> {
  return loading ??= new THREE.TextureLoader().loadAsync(atlasUrl)
    .then((atlas) => {
      atlas.colorSpace = THREE.SRGBColorSpace;
      material.map = atlas;
      material.needsUpdate = true;
    })
    .catch((err) => {
      console.warn('[Trees] Impostor atlas failed to load, keeping the distant mesh', err);
    });
}

const DEFAULT_POLY: readonly number[][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** Each frame is split into two fitted, coplanar tight cutout polygons with a common horizontal seam. */
export function getTreeBillboard(type: string): THREE.BufferGeometry | null {
  const shared = geometries.get(type);
  if (shared) return shared;
  const views = frames[type as keyof typeof frames];
  if (!material.map || !views) return null;
  const positions: number[] = [], highPositions: number[] = [];
  const uvs: number[] = [], highUvs: number[] = [], normals: number[] = [], bark: number[] = [];
  const indices: number[] = [];
  const crownCenterY = type === 'bush' ? 0.48 : 3.5;

  for (let part = 0; part < 2; part++) {
    const low = views[0][part], high = views[1][part];
    const lowPoly: readonly number[][] = (low as { poly?: number[][] }).poly ?? DEFAULT_POLY;
    const highPoly: readonly number[][] = (high as { poly?: number[][] }).poly ?? DEFAULT_POLY;
    const count = Math.min(lowPoly.length, highPoly.length);
    const baseVertex = positions.length / 3;

    for (let i = 0; i < count; i++) {
      const [lx, ly] = lowPoly[i];
      const [hx, hy] = highPoly[i];
      positions.push(
        low.xy[0] + lx * (low.xy[2] - low.xy[0]),
        low.xy[1] + ly * (low.xy[3] - low.xy[1]),
        0,
      );
      highPositions.push(
        high.xy[0] + hx * (high.xy[2] - high.xy[0]),
        high.xy[1] + hy * (high.xy[3] - high.xy[1]),
        part === 1 ? hy : 0,
        crownCenterY,
      );
      normals.push(0, 1, 0);
      bark.push(part === 0 && type !== 'bush' ? 1 : 0);
      // Pixel rectangles are in PNG coordinates, with the origin at the top left.
      const lPy = low.px[3] + ly * (low.px[1] - low.px[3]);
      const hPy = high.px[3] + hy * (high.px[1] - high.px[3]);
      uvs.push((low.px[0] + lx * (low.px[2] - low.px[0])) / ATLAS_SIZE, 1 - lPy / ATLAS_SIZE);
      highUvs.push((high.px[0] + hx * (high.px[2] - high.px[0])) / ATLAS_SIZE, 1 - hPy / ATLAS_SIZE);
    }

    for (let t = 1; t < count - 1; t++) {
      indices.push(baseVertex, baseVertex + t, baseVertex + t + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('treeHighPlane', new THREE.Float32BufferAttribute(highPositions, 4));
  geometry.setAttribute('treeHighUv', new THREE.Float32BufferAttribute(highUvs, 2));
  geometry.setAttribute('bark', new THREE.Float32BufferAttribute(bark, 1));
  geometry.setIndex(indices);
  geometry.addGroup(0, indices.length, 0);
  geometry.computeBoundingSphere();
  geometries.set(type, geometry);
  return geometry;
}

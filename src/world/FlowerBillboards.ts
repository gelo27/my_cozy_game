import * as THREE from 'three';
import atlasUrl from './assets/flower-impostors.png?url';
import { TULIP_COLOR_COUNT } from './FlowerModels';
import { FOLIAGE_NIGHT_LIGHTS, injectNightLights } from './NightLighting';
import { injectPickGlow } from './PickGlow';
import { injectPlantBillboard } from './PlantBillboard';
import { withVertexLightingQuality } from './VertexLightingQuality';
import { injectWaterline } from '../scene/WaterDetails';

const material = new THREE.MeshLambertMaterial({ alphaTest: 0.36 });
material.onBeforeCompile = (shader) => {
  injectNightLights(shader, FOLIAGE_NIGHT_LIGHTS);
  injectWaterline(shader);
  injectPickGlow(shader, 'instance');
  injectPlantBillboard(shader);
  shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
    #if defined(USE_MAP) && defined(USE_INSTANCING)
      // The near model uses the same quarter-turn rule to colour the petals.
      vec3 yawAxis = instanceMatrix[0].xyz;
      float turn = fract(atan(-yawAxis.z, yawAxis.x) / 6.2831853);
      vMapUv.x += floor(min(turn * ${TULIP_COLOR_COUNT}.0, ${TULIP_COLOR_COUNT - 1}.0)) / ${TULIP_COLOR_COUNT}.0;
    #endif`);
};
material.customProgramCacheKey = () => 'flower-impostor';
export const FLOWER_BILLBOARD_MATERIAL = withVertexLightingQuality(material);

let loading: Promise<THREE.BufferGeometry | null> | undefined;

export function loadFlowerBillboard(): Promise<THREE.BufferGeometry | null> {
  return loading ??= new THREE.TextureLoader().loadAsync(atlasUrl).then((atlas) => {
    atlas.colorSpace = THREE.SRGBColorSpace;
    material.map = atlas;
    material.needsUpdate = true;

    // Shared orthographic bake bounds, in metres relative to the clump's root.
    const left = -0.4, bottom = -0.16, right = 0.4, top = 0.64;
    const u = 1 / TULIP_COLOR_COUNT;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      left, bottom, 0, right, bottom, 0, right, top, 0, left, top, 0,
    ], 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, u, 0, u, 1, 0, 1], 2));
    geometry.setAttribute('plantCardBase', new THREE.Float32BufferAttribute([bottom, bottom, bottom, bottom], 1));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.addGroup(0, 6, 0);
    return geometry;
  }).catch((err) => {
    console.warn('[Flowers] Impostor atlas failed to load, keeping the tulip models', err);
    return null;
  });
}

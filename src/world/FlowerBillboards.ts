import * as THREE from 'three';
import atlasUrl from './assets/flower-impostors.webp?url';
import speciesAtlasUrl from './assets/flower-species-impostors.webp?url';
import speciesFrames from './assets/flower-species-impostors.json';
import { TULIP_COLOR_COUNT } from './FlowerModels';
import { FLOWER_SPECIES, TULIP_TYPE, speciesType } from './FlowerSpecies';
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
const FLOWER_BILLBOARD_MATERIAL = withVertexLightingQuality(material);

// The single plants: every species has its own tile, so nothing depends on the yaw
const speciesMaterial = new THREE.MeshLambertMaterial({ alphaTest: 0.36 });
speciesMaterial.onBeforeCompile = (shader) => {
  injectNightLights(shader, FOLIAGE_NIGHT_LIGHTS);
  injectWaterline(shader);
  injectPickGlow(shader, 'instance');
  injectPlantBillboard(shader);
};
speciesMaterial.customProgramCacheKey = () => 'flower-species-impostor';
const SPECIES_BILLBOARD_MATERIAL = withVertexLightingQuality(speciesMaterial);

/** The far sprite's material for a flower prop type. */
export const flowerBillboardMaterial = (type: string): THREE.Material =>
  type === TULIP_TYPE ? FLOWER_BILLBOARD_MATERIAL : SPECIES_BILLBOARD_MATERIAL;

/** A sprite card: its bounds in metres around the plant's root and its atlas rectangle. */
function cardGeometry([left, bottom, right, top]: number[], [u0, v0, u1, v1]: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    left, bottom, 0, right, bottom, 0, right, top, 0, left, top, 0,
  ], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v0, u1, v0, u1, v1, u0, v1], 2));
  geometry.setAttribute('plantCardBase', new THREE.Float32BufferAttribute([bottom, bottom, bottom, bottom], 1));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.addGroup(0, 6, 0);
  return geometry;
}

let loadingSpecies: Promise<Map<string, THREE.BufferGeometry> | null> | undefined;

/** The far sprites of flower_species.glb, one card per prop type (null: the models stay at any distance). */
export function loadFlowerSpeciesBillboards(): Promise<Map<string, THREE.BufferGeometry> | null> {
  return loadingSpecies ??= new THREE.TextureLoader().loadAsync(speciesAtlasUrl).then((atlas) => {
    atlas.colorSpace = THREE.SRGBColorSpace;
    speciesMaterial.map = atlas;
    speciesMaterial.needsUpdate = true;
    const frames = speciesFrames as Record<string, { xy: number[]; uv: number[] }>;
    return new Map(FLOWER_SPECIES.map(({ id, size }) => [
      speciesType(id), cardGeometry(frames[id].xy.map((v) => v * size), frames[id].uv),
    ]));
  }).catch((err) => {
    console.warn('[Flowers] Species impostor atlas failed to load, keeping the models', err);
    return null;
  });
}

let loading: Promise<THREE.BufferGeometry | null> | undefined;

export function loadFlowerBillboard(): Promise<THREE.BufferGeometry | null> {
  return loading ??= new THREE.TextureLoader().loadAsync(atlasUrl).then((atlas) => {
    atlas.colorSpace = THREE.SRGBColorSpace;
    material.map = atlas;
    material.needsUpdate = true;

    // Shared orthographic bake bounds, in metres relative to the clump's root.
    return cardGeometry([-0.4, -0.16, 0.4, 0.64], [0, 0, 1 / TULIP_COLOR_COUNT, 1]);
  }).catch((err) => {
    console.warn('[Flowers] Impostor atlas failed to load, keeping the tulip models', err);
    return null;
  });
}

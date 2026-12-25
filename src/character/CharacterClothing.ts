import * as THREE from 'three';
import type { OutfitPieceId } from './CharacterAccessories';

export const CHARACTER_CLOTHING = [
  { id: 'sport', label: 'Спортивний' },
  { id: 'plaid', label: 'Джинси й картата сорочка' },
  { id: 'parick', label: 'Рожевий із квітами' },
  { id: 'farmer', label: 'Фермерський комбінезон' },
  { id: 'lumberjack', label: 'Лісоруб' },
  { id: 'miner', label: 'Шахтар' },
  { id: 'sailor', label: 'Моряк' },
  { id: 'streetwear', label: 'Стрітвеар' },
  { id: 'pajamas', label: 'Піжама' },
  { id: 'chef', label: 'Кухар' },
  { id: 'builder', label: 'Будівельник' },
  { id: 'winter', label: 'Зимовий пуховик' },
] as const;

export type CharacterClothingId = typeof CHARACTER_CLOTHING[number]['id'];
/** Modelled pieces worn together with an outfit's atlas. */
export const CLOTHING_PIECES: Partial<Record<CharacterClothingId, OutfitPieceId>> = {
  winter: 'AccHood',
};

export const CLOTHING_OVERLAY = 'CHARACTER_CLOTHING_OVERLAY';

const textures = new Map<CharacterClothingId, Promise<THREE.Texture>>();

export function loadCharacterClothing(id: CharacterClothingId): Promise<THREE.Texture> {
  let pending = textures.get(id);
  if (!pending) {
    pending = new THREE.TextureLoader().loadAsync(
      `${import.meta.env.BASE_URL}models/clothing/${id}.webp`,
    ).then((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.flipY = false; // The source atlases share the glTF UV layout.
      return texture;
    }).catch((error: unknown) => {
      textures.delete(id);
      throw error;
    });
    textures.set(id, pending);
  }
  return pending;
}

/** Cloth coverage blends over the vertex color without changing mesh opacity. */
export function applyClothingShader(material: THREE.MeshLambertMaterial): void {
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', `#ifndef ${CLOTHING_OVERLAY}
#include <color_fragment>
#endif`)
      .replace('#include <map_fragment>', `#ifdef ${CLOTHING_OVERLAY}
  #include <color_fragment>
  #ifdef USE_MAP
    vec4 clothing = texture2D(map, vMapUv);
    diffuseColor.rgb = mix(diffuseColor.rgb, clothing.rgb, clothing.a);
  #endif
#else
  #include <map_fragment>
#endif`);
  };
  material.customProgramCacheKey = () => `${cacheKey}|character-clothing`;
  material.needsUpdate = true;
}

import type * as THREE from 'three';
import { CHARACTER_CLOTHING, loadCharacterClothing, type CharacterClothingId } from './CharacterClothing';
import { FEMININE_HAIRSTYLES, hairstyles, preloadHairstyles, type Hairstyle } from './CharacterHair';

/** Layered look: skin tone under a clothing atlas, plus a separate hairstyle mesh. */
export interface CharacterAppearance {
  clothing: CharacterClothingId;
  skin: THREE.ColorRepresentation;
  hair: Hairstyle;
  hairColor: THREE.ColorRepresentation;
  /** Winged lashes at the outer corners of the eyes. */
  lashes: boolean;
}

export const PLAYER_APPEARANCE: CharacterAppearance = {
  clothing: 'plaid',
  skin: 0xb98554,
  hair: 'Hair15',
  hairColor: 0x553326,
  lashes: false,
};

const SKIN_TONES = [0xf1c8a4, 0xe0ac84, 0xc98e62, 0xb98554, 0x9a6a44, 0x7a4f32, 0xf6d5b8, 0xd49a70];
const HAIR_COLORS = [0x2b1c14, 0x553326, 0x7a4a2a, 0xa8723c, 0xd8b06a, 0x1a1a1a, 0x8c8c8c, 0xb04a2a];
const MASCULINE_HAIRSTYLES = (Object.keys(hairstyles) as Hairstyle[]).filter((id) => !FEMININE_HAIRSTYLES.includes(id));

/** Stable look for a resident: each trait cycles with its own stride, so neighbours differ. */
export function residentAppearance(seed: number, feminine = false): CharacterAppearance {
  const i = Math.abs(Math.trunc(seed));
  const styles = feminine ? FEMININE_HAIRSTYLES : MASCULINE_HAIRSTYLES;
  // Men and women alternate in the roster: with an even number of outfits each would only ever
  // get every other one, so every further round of the list starts one outfit later.
  const outfits = CHARACTER_CLOTHING.length;
  const outfitShift = outfits % 2 === 0 ? Math.floor(i / outfits) : 0;
  return {
    clothing: CHARACTER_CLOTHING[(i + outfitShift) % outfits].id,
    skin: SKIN_TONES[(i * 3 + 1) % SKIN_TONES.length],
    // Men and women alternate in the roster, so step once per pair; the stride must share no
    // factor with either list length. Otherwise some styles never appear.
    hair: styles[((i >> 1) * 7 + 2) % styles.length],
    // The extra shift keeps a hairstyle from always getting the same few colors when the list lengths share a factor.
    hairColor: HAIR_COLORS[(i * 5 + 3 + (i >> 4)) % HAIR_COLORS.length],
    lashes: feminine,
  };
}

/** Seed for a character known only by name. */
export function appearanceSeed(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return hash;
}

/** Starts loading every clothing atlas and the hairstyle library so characters appear dressed. */
export function preloadCharacterAppearance(): Promise<unknown> {
  return Promise.all([
    ...CHARACTER_CLOTHING.map(({ id }) => loadCharacterClothing(id)),
    preloadHairstyles(),
  ]);
}

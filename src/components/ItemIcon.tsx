import React from 'react';
import type { InventoryItem } from '../inventory/types/InventoryTypes';
import { FLOWER_SPECIES, speciesItem } from '../world/FlowerSpecies';
import atlasUrl from '../inventory/inventory-icons.webp?url';

const COLUMNS = 8;
const ROWS = 10;

// Row-major order of the cells in inventory-icons.webp.
const tiles = [
  'watering_can', 'axe', 'pickaxe', 'shovel', 'fishing_rod', 'slingshot', 'dynamite', 'backpack',
  'wheat_seed', 'carrot_seed', 'tomato_seed', 'strawberry_seed', 'cabbage_seed', 'corn_seed', 'sunflower_seed', 'eggplant_seed',
  'pumpkin_seed', 'apple_sapling', 'tulip_purple', 'tulip_white', 'tulip_yellow', 'tulip_red', 'pine_cone', 'acorn',
  'decorative_bush', 'bush_sapling', 'apple', 'crate', 'wood', 'stone', 'iron_ore', 'copper_ore',
  'gold_ore', 'silver_ore', 'crystal', 'gem_ruby', 'sand', 'shell', 'pearl', 'cave_mushroom',
  'fish_carp', 'fish_perch', 'fish_catfish', 'fish_golden', 'fish_trout', 'fish_pike', 'fish_sturgeon', 'fish_mackerel',
  'fish_seabass', 'fish_tuna', 'fish_moonfish', 'flour', 'dish_bread', 'dish_salad', 'dish_soup', 'dish_grilled_fish',
  'dish_fish_stew', 'dish_mushroom_stew', 'dish_seafood_platter', 'pet_treat', 'coins', 'parcel', '', '',
  // Baked from the models by tools/bake-flower-impostors.py
  ...FLOWER_SPECIES.map((s) => speciesItem(s.id)),
];

const tileById = new Map(tiles.map((id, index) => [id, index]));

export const ItemIcon: React.FC<{ item?: InventoryItem | null }> = ({ item }) => {
  const id = item?.id.startsWith('crate_') ? 'crate' : item?.id ?? 'backpack';
  const tile = tileById.get(id) ?? tileById.get('parcel')!;
  const column = tile % COLUMNS;
  const row = Math.floor(tile / COLUMNS);

  return (
    <span
      aria-hidden="true"
      className="inline-block w-[1.35em] h-[1.35em] shrink-0 align-middle"
      style={{
        backgroundImage: `url("${atlasUrl}")`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${COLUMNS * 100}% ${ROWS * 100}%`,
        backgroundPosition: `${column * 100 / (COLUMNS - 1)}% ${row * 100 / (ROWS - 1)}%`,
      }}
    />
  );
};

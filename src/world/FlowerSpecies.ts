/**
 * Every flower the game can grow. Each is a prop type of its own (`flowers_<id>`): the tulip clumps
 * (four colours, picked by the clump's yaw) and the single plants of flower_species.glb.
 *
 * `flowers` alone is the wild meadow flower of world generation and of saves. It is never drawn as
 * such: PropSystem turns it into one of WILD_FLOWERS and saves it back as `flowers`, so what grows
 * wild can be changed here at any time without touching the saves.
 */
export interface FlowerSpecies {
  /** Node in flower_species.glb and frame in flower-species-impostors.json. */
  id: string;
  /** Ukrainian name (editor palette, item). */
  name: string;
  /** Height of the model (m), where butterflies hover; 0 = nothing to visit (no bloom). */
  height: number;
  /**
   * How much bigger than its model it grows: like the tulips, the flowers are larger than life so
   * they read next to the player. Applies to the near model and the far sprite alike.
   */
  size: number;
}

export const FLOWER_SPECIES: readonly FlowerSpecies[] = [
  { id: 'dandelion_leaf', name: 'Кульбаба без цвіту', height: 0, size: 1.7 },
  { id: 'dandelion', name: 'Кульбаба', height: 0.26, size: 1.8 },
  { id: 'calla', name: 'Кала', height: 0.61, size: 1.35 },
  { id: 'daisy', name: 'Ромашка', height: 0.4, size: 1.65 },
  { id: 'pansy', name: 'Братки', height: 0.26, size: 1.85 },
  { id: 'morning_glory', name: 'Іпомея', height: 0.63, size: 1.35 },
  { id: 'carnation', name: 'Гвоздика', height: 0.48, size: 1.5 },
  { id: 'lily', name: 'Лілія', height: 0.75, size: 1.3 },
  { id: 'rose', name: 'Троянда', height: 0.53, size: 1.5 },
  { id: 'hyacinth', name: 'Гіацинт', height: 0.33, size: 1.75 },
  { id: 'cranesbill', name: 'Журавець', height: 0.36, size: 1.7 },
];

export const WILD_FLOWER_TYPE = 'flowers';
export const TULIP_TYPE = 'flowers_tulip';
export const speciesType = (id: string): string => `flowers_${id}`;
export const FLOWER_TYPES: readonly string[] = [TULIP_TYPE, ...FLOWER_SPECIES.map((s) => speciesType(s.id))];

/** What the wild clumps are shown as, in equal shares. For the tulips back: [TULIP_TYPE]. */
const WILD_FLOWERS: readonly string[] = [speciesType('dandelion'), speciesType('dandelion_leaf')];

/** Any flower prop, whatever the species. */
export const isFlowerType = (type: string): boolean => type.startsWith(WILD_FLOWER_TYPE);

/** The species a wild clump turned by `yaw` shows (the same after every load). */
export function wildFlowerType(yaw: number): string {
  const turn = (yaw / (Math.PI * 2)) * 8;
  return WILD_FLOWERS[Math.floor((turn - Math.floor(turn)) * WILD_FLOWERS.length) % WILD_FLOWERS.length];
}

const HEIGHTS = new Map(FLOWER_SPECIES.map((s) => [speciesType(s.id), s.height * s.size]));
/** Where butterflies hover over a flower at scale 1 (m); 0 when it has no bloom. */
export const flowerHeight = (type: string): number => HEIGHTS.get(type) ?? 0.55;

/** Inventory items: one per tulip colour, in the shader's colour order (purple, white, yellow, red). */
export const TULIP_ITEM_IDS = ['tulip_purple', 'tulip_white', 'tulip_yellow', 'tulip_red'] as const;
export const speciesItem = (id: string): string => `flower_${id}`;

/** What a flower item plants: its prop type and, for tulips, the petal colour. */
export interface FlowerPlanting {
  type: string;
  color: number;
}
const PLANTINGS = new Map<string, FlowerPlanting>([
  ...TULIP_ITEM_IDS.map((id, color): [string, FlowerPlanting] => [id, { type: TULIP_TYPE, color }]),
  ...FLOWER_SPECIES.map((s): [string, FlowerPlanting] => [speciesItem(s.id), { type: speciesType(s.id), color: -1 }]),
]);
export const flowerPlanting = (itemId: string | null | undefined): FlowerPlanting | null => (itemId ? PLANTINGS.get(itemId) ?? null : null);

const ITEM_OF_TYPE = new Map(FLOWER_SPECIES.map((s) => [speciesType(s.id), speciesItem(s.id)]));
/** The item a picked flower gives (`color`: a tulip clump's petal colour). */
export const flowerItemOf = (type: string, color: number): string => ITEM_OF_TYPE.get(type) ?? TULIP_ITEM_IDS[color];

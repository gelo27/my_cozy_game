import { Quaternion, Vector3 } from 'three';
import { parseBuildingSceneJson } from './BuildingSerialization';
import { BUILDING_PIECES } from './config/BuildingPiecesConfig';
import type { SavedPieceData } from './types/BuildingTypes';

export const STARTER_BLUEPRINT_ID = 'starter-cabin';
const STORAGE_PREFIX = 'cozy.house-blueprints.v1.';

export interface BlueprintPart extends Pick<SavedPieceData, 'type' | 'roofConfig' | 'roofStyle' | 'roofAtticFinish' | 'curtain'> {
  id?: string;
  position: Vector3;
  rotation: Quaternion;
}

export type BlueprintFootprint = [number, number, number, number];

export interface BlueprintDraft {
  footprint: BlueprintFootprint;
  pieces: SavedPieceData[];
  wallPainting: Record<string, string>;
}

export interface SavedBlueprint extends BlueprintDraft {
  id: string;
  name: string;
  savedAt: number;
}

export function blueprintParts(blueprint: SavedBlueprint): BlueprintPart[] {
  return blueprint.pieces.map(({ id, type, position, quaternion, roofConfig, roofStyle, roofAtticFinish, curtain }) => ({
    id, type, roofConfig, roofStyle, roofAtticFinish, curtain,
    position: new Vector3(...position),
    rotation: new Quaternion(...quaternion).normalize(),
  }));
}

function parseBlueprint(raw: string, id: string): SavedBlueprint {
  const entry = JSON.parse(raw);
  if (typeof entry?.name !== 'string' || !entry.name.trim() || !Number.isFinite(entry.savedAt)) {
    throw new Error('Invalid blueprint name or timestamp');
  }
  const { pieces, wallPainting } = parseBuildingSceneJson(entry);
  const ids = new Set(pieces.map(piece => piece.id));
  if (!pieces.length || ids.size !== pieces.length || pieces.some(piece =>
    !Object.hasOwn(BUILDING_PIECES, piece.type) ||
    !piece.position.every(Number.isFinite) || !piece.quaternion.every(Number.isFinite)
  )) throw new Error('Invalid blueprint parts');
  const footprint = entry.footprint;
  if (!Array.isArray(footprint) || footprint.length !== 4 || !footprint.every(Number.isFinite) ||
      footprint[0] > footprint[2] || footprint[1] > footprint[3]) throw new Error('Invalid blueprint footprint');
  return { id, name: entry.name, savedAt: entry.savedAt, pieces, footprint: footprint as BlueprintFootprint, wallPainting: wallPainting ?? {} };
}

export function loadBlueprints(storage: Pick<Storage, 'getItem' | 'key' | 'length'>): SavedBlueprint[] {
  const blueprints: SavedBlueprint[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(STORAGE_PREFIX)) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      blueprints.push(parseBlueprint(raw, key.slice(STORAGE_PREFIX.length)));
    } catch (error) {
      console.warn('[BuildingBlueprint] Could not read a saved blueprint:', error);
    }
  }
  return blueprints.sort((a, b) => b.savedAt - a.savedAt);
}

export function saveBlueprint(storage: Pick<Storage, 'setItem'>, blueprint: SavedBlueprint): void {
  storage.setItem(STORAGE_PREFIX + blueprint.id, JSON.stringify(blueprint));
}

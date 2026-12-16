import * as THREE from 'three';
import { BuildingManager } from './BuildingManager';
import { BuildingPieceType, BuildingSceneExportData, BuiltPiece, SavedPieceData, isSwingDoorPiece, isWindowPiece } from './types/BuildingTypes';
import { isCurtainSettings } from './CurtainSettings';
import { isProceduralRoofPiece } from './config/BuildingPiecesConfig';
import { MODULE_SIZE } from './config/BuildingConstants';
import { stairFlight, stairRailing } from './config/StairDimensions';
import { FIREPLACE_BASE_SHIFT } from './config/meshes/FireplaceGeometry';
import { normalizeRoofStyle } from './ProceduralRoofSystem';
import { normalizeRoofAtticFinish } from './WallpaperCatalog';
import { sanitizeDormers } from './RoofDormers';
import { sanitizeGableWindows } from './GableWindows';
import { normalizeFootprint } from './HouseRoofGeometry';
import { audioEngine } from '../audio/AudioEngine';

/**
 * Rounds a number to the specified number of decimal places for clean, compact JSON serialization.
 */
function roundTo(val: number, decimals: number = 3): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

/** A saved roof config, with a house roof's outline checked (an unusable one is dropped) */
function sanitizeRoofConfig(cfg: any): any {
  if ('dormers' in cfg) {
    const { dormers, ...rest } = cfg;
    const clean = sanitizeDormers(dormers);
    cfg = clean ? { ...rest, dormers: clean } : rest;
  }
  if ('gableWindows' in cfg) {
    const { gableWindows, ...rest } = cfg;
    const clean = sanitizeGableWindows(gableWindows);
    cfg = clean ? { ...rest, gableWindows: clean } : rest;
  }
  if (!('footprint' in cfg)) return cfg;
  const footprint = normalizeFootprint(cfg.footprint);
  const { footprint: _drop, ...rest } = cfg;
  return footprint ? { ...rest, footprint } : rest;
}

/**
 * Extracts and formats the full building configuration, materials, and telemetry of the current scene.
 */
export function exportBuildingScene(
  buildingManager: BuildingManager,
  subset?: readonly BuiltPiece[],
): BuildingSceneExportData {
  const pieces = subset ?? buildingManager.getAllPieces();
  const savedPieces: SavedPieceData[] = [];

  for (const piece of pieces) {
    const saved: SavedPieceData = {
      id: piece.id,
      type: piece.type,
      position: [
        roundTo(piece.position.x, 3),
        roundTo(piece.position.y, 3),
        roundTo(piece.position.z, 3),
      ],
      quaternion: [
        roundTo(piece.quaternion.x, 4),
        roundTo(piece.quaternion.y, 4),
        roundTo(piece.quaternion.z, 4),
        roundTo(piece.quaternion.w, 4),
      ],
      rotation: [
        roundTo(piece.rotation.x, 3),
        roundTo(piece.rotation.y, 3),
        roundTo(piece.rotation.z, 3),
      ],
      health: piece.health,
    };

    if (piece.isOpen !== undefined) {
      saved.isOpen = piece.isOpen;
    }
    if (piece.curtain) saved.curtain = { ...piece.curtain };

    if (piece.roofConfig) {
      saved.roofConfig = { ...piece.roofConfig };
      // House roof: its wall outline, rounded like the positions
      if (piece.roofConfig.dormers?.length) {
        saved.roofConfig.dormers = piece.roofConfig.dormers.map((d) => ({ ...d, x: roundTo(d.x, 3), z: roundTo(d.z, 3) }));
      } else {
        delete saved.roofConfig.dormers;
      }
      if (piece.roofConfig.gableWindows?.length) {
        saved.roofConfig.gableWindows = [...piece.roofConfig.gableWindows];
      } else {
        delete saved.roofConfig.gableWindows;
      }
      if (piece.roofConfig.footprint) {
        saved.roofConfig.footprint = piece.roofConfig.footprint.map(([x, z]) => [roundTo(x, 3), roundTo(z, 3)] as [number, number]);
      }
    }
    if (piece.roofStyle) {
      saved.roofStyle = piece.roofStyle;
    }
    if (piece.roofAtticFinish) {
      saved.roofAtticFinish = piece.roofAtticFinish;
    }

    savedPieces.push(saved);
  }

  const wallPainting = buildingManager.wallPaintingSystem.exportPaintedCells(subset && new Set(subset.map(piece => piece.id)));
  const customizedCellsCount = Object.keys(wallPainting).length;

  const exportData: BuildingSceneExportData = {
    version: 1,
    generator: 'House Builder Scene Telemetry Engine',
    exportedAt: new Date().toISOString(),
    metadata: {
      totalPieces: savedPieces.length,
      customizedCells: customizedCellsCount,
      stairLayoutVersion: 2,
      fireplaceLayoutVersion: 2,
      confirmed: buildingManager.getUnconfirmedWallCount() === 0 &&
                 buildingManager.getUnconfirmedFloorCount() === 0 &&
                 buildingManager.getUnconfirmedFoundationCount() === 0,
    },
    pieces: savedPieces,
    wallPainting,
  };

  return exportData;
}

/**
 * Triggers a browser download of the scene telemetry as a formatted JSON file.
 */
export function downloadBuildingSceneAsJson(
  buildingManager: BuildingManager
): { success: boolean; filename: string; piecesCount: number; customizedCells: number; fileSizeKb: number } {
  const data = exportBuildingScene(buildingManager);
  const jsonString = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });

  // Generate ISO date stamp for filename: house_scene_YYYYMMDD_HHmm.json
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `house_scene_${dateStr}.json`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  const fileSizeKb = Math.round((blob.size / 1024) * 10) / 10;

  return {
    success: true,
    filename,
    piecesCount: data.pieces.length,
    customizedCells: data.metadata.customizedCells,
    fileSizeKb,
  };
}

/**
 * Validates and normalizes parsed JSON content into a safe BuildingSceneExportData structure.
 */
export function parseBuildingSceneJson(jsonContent: string | object): BuildingSceneExportData {
  let parsed: any;
  if (typeof jsonContent === 'string') {
    try {
      parsed = JSON.parse(jsonContent);
    } catch (e: any) {
      throw new Error(`Некоректний синтаксис JSON: ${e?.message || 'Помилка розбору'}`);
    }
  } else {
    parsed = jsonContent;
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Файл не містить валідного обʼєкта сцени');
  }

  const rawPieces = Array.isArray(parsed.pieces) ? parsed.pieces : [];
  if (rawPieces.length === 0 && (!parsed.wallPainting || Object.keys(parsed.wallPainting).length === 0)) {
    throw new Error('У файлі відсутні збережені деталі будівництва');
  }

  const normalizedPieces: SavedPieceData[] = [];
  for (let i = 0; i < rawPieces.length; i++) {
    const p = rawPieces[i];
    if (!p || !p.type) continue;

    // Normalize position: support [x, y, z] or {x, y, z}
    let pos: [number, number, number] = [0, 0, 0];
    if (Array.isArray(p.position) && p.position.length >= 3) {
      pos = [Number(p.position[0]) || 0, Number(p.position[1]) || 0, Number(p.position[2]) || 0];
    } else if (p.position && typeof p.position === 'object') {
      pos = [Number(p.position.x) || 0, Number(p.position.y) || 0, Number(p.position.z) || 0];
    }

    // Normalize quaternion: support [x, y, z, w] or {x, y, z, w}
    let quat: [number, number, number, number] = [0, 0, 0, 1];
    if (Array.isArray(p.quaternion) && p.quaternion.length >= 4) {
      quat = [
        Number(p.quaternion[0]) || 0,
        Number(p.quaternion[1]) || 0,
        Number(p.quaternion[2]) || 0,
        Number(p.quaternion[3]) ?? 1,
      ];
    } else if (p.quaternion && typeof p.quaternion === 'object') {
      quat = [
        Number(p.quaternion.x) || 0,
        Number(p.quaternion.y) || 0,
        Number(p.quaternion.z) || 0,
        Number(p.quaternion.w) ?? 1,
      ];
    }

    normalizedPieces.push({
      id: typeof p.id === 'string' ? p.id : `piece_${i + 1}_${p.type}`,
      type: p.type as BuildingPieceType,
      position: pos,
      quaternion: quat,
      health: typeof p.health === 'number' ? p.health : undefined,
      isOpen: typeof p.isOpen === 'boolean' ? p.isOpen : undefined,
      curtain: isWindowPiece(p.type) && isCurtainSettings(p.curtain)
        ? { style: p.curtain.style, open: p.curtain.open } : undefined,
      roofConfig: p.roofConfig && typeof p.roofConfig === 'object' ? sanitizeRoofConfig(p.roofConfig) : undefined,
      roofStyle: typeof p.roofStyle === 'string' ? normalizeRoofStyle(p.roofStyle) : undefined,
      roofAtticFinish: typeof p.roofAtticFinish === 'string' ? normalizeRoofAtticFinish(p.roofAtticFinish) : undefined,
    });
  }

  return {
    version: 1,
    generator: parsed.generator || 'Custom Importer',
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    metadata: {
      totalPieces: normalizedPieces.length,
      customizedCells: parsed.wallPainting ? Object.keys(parsed.wallPainting).length : 0,
      stairLayoutVersion: parsed.metadata?.stairLayoutVersion === 2 ? 2 : undefined,
      fireplaceLayoutVersion: parsed.metadata?.fireplaceLayoutVersion === 2 ? 2 : undefined,
      roofStyle: typeof parsed.metadata?.roofStyle === 'string' ? parsed.metadata.roofStyle : undefined,
      confirmed: parsed.metadata?.confirmed ?? true,
    },
    pieces: normalizedPieces,
    wallPainting: parsed.wallPainting && typeof parsed.wallPainting === 'object' ? parsed.wallPainting : {},
  };
}

/**
 * Reconstructs a saved building scene from serialized data:
 * - Demolishes current scene safely
 * - Spawns all pieces with exact coordinates, rotations, and physics colliders
 * - Reconstructs door open/closed hinge angles and colliders
 * - Reconstructs custom procedural roof parameters and slopes
 * - Reapplies all cell-level wallpaper & facade materials
 * - Bakes seamless continuous walls, floors, and foundations
 */
export function importBuildingScene(
  buildingManager: BuildingManager,
  data: BuildingSceneExportData
): {
  success: boolean;
  piecesCount: number;
  customizedCells: number;
  error?: string;
} {
  try {
    // 1. Demolish current scene
    buildingManager.clear();

    let maxIdNum = 1;
    let placedCount = 0;

    // 2. Spawn pieces
    for (const pieceData of data.pieces) {
      const pos = new THREE.Vector3(pieceData.position[0], pieceData.position[1], pieceData.position[2]);
      const quat = new THREE.Quaternion(
        pieceData.quaternion[0],
        pieceData.quaternion[1],
        pieceData.quaternion[2],
        pieceData.quaternion[3]
      );

      if (data.metadata.stairLayoutVersion !== 2) {
        const flight = stairFlight(pieceData.type) ?? stairRailing(pieceData.type);
        if (flight && flight.run > MODULE_SIZE) {
          // Extend the old flight downhill while keeping its upper landing in place.
          const oldRun = Math.max(MODULE_SIZE, flight.rise);
          const shift = new THREE.Vector3(0, 0, (oldRun - flight.run) / 2);
          pos.add(shift.applyQuaternion(quat.clone().normalize()));
        }
      }

      if (pieceData.type === BuildingPieceType.FURN_STONE_FIREPLACE && data.metadata.fireplaceLayoutVersion !== 2) {
        // Older scenes stored the centre of a taller mesh. Keep its base on the floor.
        pos.sub(new THREE.Vector3(0, FIREPLACE_BASE_SHIFT, 0).applyQuaternion(quat.clone().normalize()));
      }

      const piece = buildingManager.placePiece(pieceData.type, pos, quat, pieceData.id, true, true);
      if (!piece) throw new Error(`Could not restore building piece ${pieceData.id} (${pieceData.type})`);
      placedCount++;

      // Track highest ID number
      const idMatch = piece.id.match(/^piece_(\d+)_/);
      if (idMatch) {
        const num = parseInt(idMatch[1], 10);
        if (!isNaN(num) && num >= maxIdNum) {
          maxIdNum = num + 1;
        }
      }

      // Restore procedural roof parameters
      if (pieceData.roofConfig && isProceduralRoofPiece(piece.type)) {
        buildingManager.updateRoofConfig(piece.id, pieceData.roofConfig, true);
      }
      // Older saves had one style for the whole scene
      const style = pieceData.roofStyle ?? data.metadata.roofStyle;
      if (style && isProceduralRoofPiece(piece.type)) {
        buildingManager.setRoofStyle(piece.id, normalizeRoofStyle(style));
      }
      if (isProceduralRoofPiece(piece.type)) {
        buildingManager.setRoofAtticFinish(piece.id, normalizeRoofAtticFinish(pieceData.roofAtticFinish));
      }

      // Restore door hinge position
      if (pieceData.isOpen && isSwingDoorPiece(piece.type)) {
        buildingManager.toggleDoor(piece.id);
      }
      if (pieceData.curtain) buildingManager.setWindowCurtain(piece.id, pieceData.curtain);
    }

    buildingManager.setNextPieceId(maxIdNum);

    // 3. Restore wall painting customizations
    if (data.wallPainting && Object.keys(data.wallPainting).length > 0) {
      buildingManager.wallPaintingSystem.importPaintedCells(data.wallPainting);
    }

    // 4. Regenerate seamless continuous meshes
    buildingManager.confirmAll();

    // 5. Audio feedback
    audioEngine.playBuildSnap();

    return {
      success: true,
      piecesCount: placedCount,
      customizedCells: Object.keys(data.wallPainting || {}).length,
    };
  } catch (err: any) {
    console.error('[BuildingSerialization] Failed to reconstruct scene:', err);
    return {
      success: false,
      piecesCount: 0,
      customizedCells: 0,
      error: err?.message || 'Не вдалося реконструювати сцену з JSON',
    };
  }
}

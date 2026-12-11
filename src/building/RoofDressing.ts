import * as THREE from 'three';
import { BuiltPiece, isGlassRoofPiece, isProceduralRoofPiece } from './types/BuildingTypes';
import type { WallPaintingSystem } from './WallPaintingSystem';
import { DEFAULT_ROOF_STYLE, PROCEDURAL_ROOF_MATERIALS, getRoofShingleMaterial } from './ProceduralRoofSystem';
import { DORMER_GLASS } from './config/BuildingMaterials';
import { garlandFacadeBase, garlandFacadeMaterial } from './GarlandFacadeLight';
import { getHalfTimberGableMaterial, HALF_TIMBER_WALLPAPER_ID } from './textures/HalfTimberTextures';
import { DEFAULT_ROOF_ATTIC_FINISH, normalizeRoofAtticFinish } from './WallpaperCatalog';

interface AtticMapping { width: number; height: number; fitted?: boolean }

/** The roof's own mesh (glass roofs have far-glass twins, procedural shingle roofs just one) */
function roofMesh(roof: BuiltPiece): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  roof.meshGroup.traverse((o) => {
    if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh;
  });
  return found;
}

export function getRoofAtticFinish(roof: BuiltPiece): AtticMapping & { material: THREE.MeshLambertMaterial } {
  const mesh = roofMesh(roof);
  const material = Array.isArray(mesh?.material) ? mesh.material[2] : undefined;
  const tile = mesh?.userData.atticTile as AtticMapping | undefined;
  const base = material && (garlandFacadeBase(material) ?? material);
  return { material: (base as THREE.MeshLambertMaterial | undefined) ?? PROCEDURAL_ROOF_MATERIALS.gableWall,
    width: tile?.width ?? 1, height: tile?.height ?? 1, fitted: tile?.fitted };
}

/**
 * Applies the roof's style and the attic finish. Attic UVs come out of the generator in metres;
 * they are scaled to the wall finish's tile size, remembered so repeated calls stay exact.
 * Returns whether the roof's look changed.
 */
export function dressRoof(roof: BuiltPiece, paint: WallPaintingSystem): boolean {
  if (!isProceduralRoofPiece(roof.type) || isGlassRoofPiece(roof.type)) return false;
  const mesh = roofMesh(roof);
  if (!mesh) return false;
  let changed = false;

  let attic: THREE.Material = PROCEDURAL_ROOF_MATERIALS.gableWall;
  let tile: AtticMapping = { width: 1, height: 1 };
  const roofType = roof.roofConfig?.roofType;
  const hasGables = roofType === 'gable' || roofType === 'gambrel';
  const finish = normalizeRoofAtticFinish(roof.roofAtticFinish);
  if (hasGables && finish === HALF_TIMBER_WALLPAPER_ID) {
    attic = getHalfTimberGableMaterial();
    tile.fitted = true;
  } else if (finish !== DEFAULT_ROOF_ATTIC_FINISH) {
    attic = paint.getAllMaterials()[paint.getMaterialIndex(finish)] ?? attic;
    tile = paint.getTileSize(finish);
  }

  attic = garlandFacadeMaterial(attic, false, true);
  const shingle = garlandFacadeMaterial(getRoofShingleMaterial(roof.roofStyle ?? DEFAULT_ROOF_STYLE));
  const trim = garlandFacadeMaterial(PROCEDURAL_ROOF_MATERIALS.woodTrim);
  const current = mesh.material as THREE.Material[];
  if (!Array.isArray(current) || current[0] !== shingle || current[1] !== trim || current[2] !== attic || current[3] !== DORMER_GLASS) {
    mesh.material = [shingle, trim, attic, DORMER_GLASS];
    changed = true;
  }

  const prev = (mesh.userData.atticTile as AtticMapping | undefined) ?? { width: 1, height: 1 };
  if (prev.width === tile.width && prev.height === tile.height && prev.fitted === tile.fitted) return changed;
  const group = mesh.geometry.groups.find((g) => g.materialIndex === 2);
  const uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (group && uv) {
    const metric = (mesh.userData.atticMetricUvs ??= (uv.array as Float32Array).slice(group.start * 2, (group.start + group.count) * 2)) as Float32Array;
    const fitted = mesh.geometry.userData.fittedAtticUvs as Float32Array;
    for (let offset = 0; offset < group.count; offset++) {
      const i = offset * 2;
      uv.setXY(group.start + offset, tile.fitted ? fitted[i] : metric[i] / tile.width,
        tile.fitted ? fitted[i + 1] : metric[i + 1] / tile.height);
    }
    uv.needsUpdate = true;
  }
  mesh.userData.atticTile = { ...tile };
  return true;
}

/** Marks a freshly generated roof geometry as having metre UVs again */
export function resetRoofAtticTile(roof: BuiltPiece): void {
  const mesh = roofMesh(roof);
  if (mesh) {
    delete mesh.userData.atticTile;
    delete mesh.userData.atticMetricUvs;
  }
}

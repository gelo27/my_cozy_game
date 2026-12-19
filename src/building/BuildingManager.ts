import { BAY_EAVE_Y, BAY_RIDGE_X, BAY_FOOTPRINT, RECTANGULAR_WINDOW_FRAME } from './config/BuildingConstants';
import { STAIR_RAIL_HEIGHT, STAIR_RAIL_WIDTH, STAIR_WIDTH, stairFlight, stairRailing, stairSlopeHull } from './config/StairDimensions';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { HouseRoofKind } from './types/BuildingTypes';
import {
  BuildingPieceType,
  BuiltPiece,
  isDoorPiece,
  isWindowPiece,
  isWindowOrDoorPiece,
  isSolidWallPiece,
  getWallHalfWidth,
  getWallHalfHeight,
  BuildingSceneExportData,
  shapeOf,
  isGlassRoofPiece,
  isSwingDoorPiece,
  isGreenhousePiece,
  PieceCategory,
  isFloorPiece,
  isFoundationPiece,
  getWallSize,
  pieceTraits,
} from './types/BuildingTypes';
import { CABIN_FRAME } from './CabinBlueprint';
import type { BlueprintPart } from './BuildingBlueprint';
import { GreenhouseBatch } from './GreenhouseBatch';
import { setGlassSheltered } from '../scene/GlassMatcap';
import { houseRoofRects } from './RoofFootprint';
import { StaticPieceBatch } from './StaticPieceBatch';
import { BUILDING_PIECES, BUILDING_MATERIALS, createPieceMeshGroup, getPieceMeshTemplate, getRailingVariantTemplate, isJoinedRailing, HALF_SIZE, MODULE_SIZE, WALL_THICKNESS, isProceduralRoofPiece, getDefaultRoofConfig, isPieceBelowSurface, createRoofGeometry, addFarGlassTwins } from './config/BuildingPiecesConfig';
import { ProceduralRoofGenerator, ProceduralRoofConfig, RoofStyle, DEFAULT_ROOF_STYLE } from './ProceduralRoofSystem';
import { findHouseOutline } from './HouseOutline';
import { HouseLod } from './HouseLod';
import { userSettings } from '../config/userSettings';
import { houseRoofRun } from './HouseRoofGeometry';
import { planFloorOutlineWalls, outlineWallType } from './FloorOutlineWalls';
import { outlineFillKind, OutlineFillKind, floorTileUnderWall, planCeiling, CEILING_TILE_TYPE } from './OutlineFill';
import { isSolidWallPiece as isSolidWall } from './types/BuildingTypes';
import type { TKey } from '../i18n/en';
import { dressRoof, resetRoofAtticTile } from './RoofDressing';
import { DEFAULT_ROOF_ATTIC_FINISH, normalizeRoofAtticFinish } from './WallpaperCatalog';
import { solveBaseRoofShape } from './RoofGeometry';
import { fitGableWindow, pickGable } from './GableWindows';
import { DORMER_SNAP, layOutDormers, pickRoofTop, planContains, slopeOutAt, type DormerFailure, type RoofDormer } from './RoofDormers';
import { PhysicsWorld, NPC_GHOST_COLLIDERS } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../config/constants';
import { ParticleManager } from '../particles/ParticleManager';
import { audioEngine } from '../audio/AudioEngine';
import { ContinuousWallSystem } from './ContinuousWallSystem';
import { emitWall, findWallOpenings, WALL_OPENING_NEIGHBOUR_MARGIN } from './continuous/WallGeometry';
import { describeWallSeg, solveWall } from './continuous/WallJoints';
import { MeshBuffers } from './continuous/MeshBuffers';
import { ARCH_DOOR_HINGE_X, doorwayClearance } from './OpeningContour';
import { getArchedDoorFrame, getArchedDoorPanelCollider } from './config/meshes/OpeningGeometry';
import { WallPaintingSystem, WallCellHitInfo, PaintChangeScope } from './WallPaintingSystem';
import { computeFlippedWalls, isWindowFrameFlipped } from './WallSides';
import { WindowCurtains } from './WindowCurtains';
import { isCurtainSettings, type CurtainSettings } from './CurtainSettings';
import { setWallPieceFlipped } from './config/DefaultWallMaterials';
import { isFurniturePiece } from './furniture/FurnitureCatalog';
import { exportBuildingScene, importBuildingScene, downloadBuildingSceneAsJson } from './BuildingSerialization';

/**
 * High-performance 3D spatial partitioning grid for fast O(1) proximity lookups of building pieces.
 */
class SpatialPieceGrid {
  private cellSize: number = 4.0;
  private cells: Map<string, Set<BuiltPiece>> = new Map();

  constructor(cellSize: number = 4.0) {
    this.cellSize = cellSize;
  }

  private getKey(x: number, y: number, z: number): string {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    return `${cx},${cy},${cz}`;
  }

  public insert(piece: BuiltPiece): void {
    const key = this.getKey(piece.position.x, piece.position.y, piece.position.z);
    let cell = this.cells.get(key);
    if (!cell) {
      cell = new Set();
      this.cells.set(key, cell);
    }
    cell.add(piece);
  }

  public remove(piece: BuiltPiece): void {
    const key = this.getKey(piece.position.x, piece.position.y, piece.position.z);
    const cell = this.cells.get(key);
    if (cell) {
      cell.delete(piece);
      if (cell.size === 0) {
        this.cells.delete(key);
      }
    }
  }

  public getPiecesInRadius(center: THREE.Vector3, radius: number): BuiltPiece[] {
    const results: BuiltPiece[] = [];
    const radiusSq = radius * radius;
    const minX = Math.floor((center.x - radius) / this.cellSize);
    const maxX = Math.floor((center.x + radius) / this.cellSize);
    const minY = Math.floor((center.y - radius) / this.cellSize);
    const maxY = Math.floor((center.y + radius) / this.cellSize);
    const minZ = Math.floor((center.z - radius) / this.cellSize);
    const maxZ = Math.floor((center.z + radius) / this.cellSize);

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        for (let cz = minZ; cz <= maxZ; cz++) {
          const key = `${cx},${cy},${cz}`;
          const cell = this.cells.get(key);
          if (!cell) continue;
          for (const piece of cell) {
            if (piece.position.distanceToSquared(center) <= radiusSq) {
              results.push(piece);
            }
          }
        }
      }
    }
    return results;
  }

  public clear(): void {
    this.cells.clear();
  }
}

export class BuildingManager {
  public pieces: Map<string, BuiltPiece> = new Map();
  /** Bumped whenever colliders change (place, remove, move): navigation re-samples. */
  public revision = 0;
  /** Invalidates cached roof geometry consumers after a roof or bay-window edit. */
  public roofMapRevision = 0;
  /** Door open/close only changes colliders around that door, so navigation forgets just those cells. */
  public onDoorToggled: ((piece: BuiltPiece) => void) | null = null;
  /** A curtain edit only changes saved decoration, so it does not bump the collision revision. */
  public onCurtainsChanged: (() => void) | null = null;
  public onNavigationChanged: ((bounds: THREE.Box3) => void) | null = null;
  private readonly roofBoundsBeforePreview = new WeakMap<BuiltPiece, THREE.Box3>();
  public group: THREE.Group;
  public continuousWallSystem: ContinuousWallSystem;
  public wallPaintingSystem: WallPaintingSystem;
  private nextPieceId: number = 1;
  private spatialGrid: SpatialPieceGrid = new SpatialPieceGrid(4.0);
  /** Pieces bigger than LARGE_PIECE_EXTENT: their bounds reach well past their grid cell */
  private readonly largePieces = new Set<BuiltPiece>();
  private static readonly LARGE_PIECE_EXTENT = 6.0;
  private static readonly _tempSize = new THREE.Vector3();
  private cachedPiecesArray: BuiltPiece[] | null = null;

  // Baked meshes are rebuilt at most once per frame: edits only mark chunks dirty,
  // flushPendingRegeneration() (called from the game loop) does the actual rebuild.
  /** `revision` the outer/inner wall sides were last worked out for */
  private wallSidesRevision = -1;
  private flippedWalls = new Set<string>();
  private readonly curtains = new WindowCurtains();
  /** Shingle style new roofs get */
  public defaultRoofStyle: RoofStyle = DEFAULT_ROOF_STYLE;
  public defaultRoofAtticFinish = DEFAULT_ROOF_ATTIC_FINISH;

  // Greenhouse pieces are merged per chunk into a few shared meshes (see GreenhouseBatch);
  // "live" ones (a roof whose resize arrows are being dragged) stay as their own mesh meanwhile.
  public readonly greenhouseBatch: GreenhouseBatch;
  private dirtyGreenhouse = false;
  private readonly liveGreenhouseIds = new Set<string>();
  /** Windows, doors, roofs, furniture... merged per chunk and material (see StaticPieceBatch) */
  public readonly staticBatch: StaticPieceBatch;
  private readonly houseLod: HouseLod;
  private houseLodRevision = -1;
  private houseLodRoofRevision = -1;
  private lastFlushAt = 0;

  // Reusable scratch objects to eliminate per-frame allocations during raycasts
  private static readonly _tempRay = new THREE.Ray();
  private static readonly _tempHitPoint = new THREE.Vector3();

  constructor(
    private physics: PhysicsWorld,
    public scene: THREE.Scene,
    private particleManager?: ParticleManager
  ) {
    this.group = new THREE.Group();
    this.group.name = 'BuildingManager_ConstructedWorld';
    this.scene.add(this.group);
    this.wallPaintingSystem = new WallPaintingSystem(this.group, BUILDING_MATERIALS.wallChecker);
    this.houseLod = new HouseLod(this.group, this.wallPaintingSystem);
    this.continuousWallSystem = new ContinuousWallSystem(this.group, this.wallPaintingSystem, {
      getPieces: () => this.pieces,
      near: (center, radius) => this.getPiecesTouchingRadius(center, radius),
    }, this.houseLod.detailOf);
    this.greenhouseBatch = new GreenhouseBatch(this.group);
    this.staticBatch = new StaticPieceBatch(this.group, this.houseLod.detailOf);
  }

  private markGreenhouseDirty(type: BuildingPieceType): void {
    if (isGreenhousePiece(type)) this.dirtyGreenhouse = true;
  }

  /**
   * Paints (or erases with 'default') a batch of faces as one undoable step.
   * Mesh rebuild is deferred to the end of the frame, so dragging across many faces stays cheap.
   */
  public paintFaces(faces: WallCellHitInfo[], wallpaperId: string): boolean {
    const changed = this.wallPaintingSystem.applyFaceChanges(
      faces.map((f) => ({ pieceId: f.pieceId, faceSide: f.faceSide, wallpaperId }))
    );
    if (changed) this.markPaintDirty(changed);
    return changed !== null;
  }

  public beginPaintStroke(): void {
    this.wallPaintingSystem.beginStroke();
  }

  public endPaintStroke(): void {
    this.wallPaintingSystem.endStroke();
  }

  public undoPaint(): boolean {
    const changed = this.wallPaintingSystem.undo((id) => this.pieces.has(id));
    if (changed) this.markPaintDirty(changed);
    return changed !== null;
  }

  public redoPaint(): boolean {
    const changed = this.wallPaintingSystem.redo((id) => this.pieces.has(id));
    if (changed) this.markPaintDirty(changed);
    return changed !== null;
  }

  /** Painted faces are re-skinned in place (no geometry rebuild); pending pieces get baked. */
  private markPaintDirty(changed: PaintChangeScope): void {
    this.continuousWallSystem.repaint(changed.pieceIds);
    this.houseLod.invalidateShells(changed.pieceIds);
  }

  /** Rebuilds the baked chunks marked dirty since the last call. Cheap no-op when nothing changed. */
  public flushPendingRegeneration(playerPosition?: THREE.Vector3, frameTime?: number): void {
    this.updateWallSides();
    if (this.houseLodRevision !== this.revision || this.houseLodRoofRevision !== this.roofMapRevision) {
      this.houseLodRevision = this.revision;
      this.houseLodRoofRevision = this.roofMapRevision;
      for (const piece of this.houseLod.rebuildLayout(this.pieces)) {
        this.continuousWallSystem.markLodOwnerChanged(piece);
        this.staticBatch.markPiece(piece);
      }
    }
    this.continuousWallSystem.flush();
    if (this.dirtyGreenhouse) {
      this.dirtyGreenhouse = false;
      this.greenhouseBatch.rebuild(this.pieces.values(), (id) => this.liveGreenhouseIds.has(id));
    }
    const now = performance.now();
    const dt = frameTime ?? (this.lastFlushAt ? Math.min(0.25, (now - this.lastFlushAt) / 1000) : 0);
    this.lastFlushAt = now;
    this.curtains.update(dt, (piece, live) => this.staticBatch.setLive(piece, live), playerPosition,
      (center, radius) => this.getPiecesNear(center, radius), userSettings.graphicsQuality === 'performance' ? 1 : 2);
    this.staticBatch.flush(dt, this.pieces);
    this.syncAttachedPieces();
  }

  /**
   * Pieces drawn by a bake or batch keep their own meshes (the source those are rebuilt from), but
   * hidden: those are taken out of the scene graph, or every frame's matrix update would still walk
   * their few thousand objects. Shown ones (pending, live, unbatched) are put back. The group sits at
   * the world origin, so a detached piece's matrices stay the same.
   */
  private syncAttachedPieces(): void {
    for (const piece of this.pieces.values()) {
      const g = piece.meshGroup;
      const parent = g.visible ? this.houseLod.detailOf(piece) ?? this.group : null;
      if (parent && g.parent !== parent) parent.add(g);
      else if (!parent && g.parent) g.removeFromParent();
    }
  }

  private dressRoof(piece: BuiltPiece): void {
    if (dressRoof(piece, this.wallPaintingSystem)) {
      this.staticBatch.markPiece(piece);
      this.houseLod.invalidateShells([piece.id]);
    }
  }

  /** What a piece's own meshes show changed outside the manager (the window glow swapped its glass). */
  public markPieceVisualChanged(piece: BuiltPiece): void {
    this.staticBatch.markPiece(piece);
  }

  public setWindowGlowLevel(piece: BuiltPiece, level: number): void {
    piece.windowGlowLevel = level;
    this.houseLod.updateWindowGlow(piece);
  }

  public setOpeningSheltered(piece: BuiltPiece, sheltered: boolean): void {
    if (!sheltered && !piece.glassSheltered) return;
    let changed = false;
    piece.meshGroup.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && setGlassSheltered(mesh, sheltered)) changed = true;
    });
    if (sheltered && !changed && !piece.glassSheltered) return;
    const previous = !!piece.glassSheltered;
    piece.glassSheltered = sheltered;
    if (changed) {
      if (isGreenhousePiece(piece.type)) this.dirtyGreenhouse = true;
      else this.staticBatch.markPiece(piece);
    }
    if (previous !== sheltered) this.houseLod.updateWindowShelter(piece);
  }

  /** Update building detail and distance-culled glass and furniture from the final render camera. */
  public updateDrawDistance(camera: THREE.PerspectiveCamera, forceDetail: boolean, performanceMode: boolean, now?: number | null): void {
    const hardLod = userSettings.graphicsQuality === 'performance';
    // Restore glass materials before the house crossfade captures the detail materials.
    if (!hardLod) this.staticBatch.restoreGlassDither();
    this.houseLod.update(camera, forceDetail, performanceMode, hardLod ? null : now);
    this.staticBatch.updateView(camera.position, hardLod);
    this.greenhouseBatch.updateView(camera.position, hardLod);
  }

  public getRoofGarlandDetail(id: string): THREE.Group | undefined {
    const piece = this.pieces.get(id);
    return piece?.roofConfig ? this.houseLod.detailOf(piece) : undefined;
  }

  /** Shows every batch mesh that distance hides, for one GPU warm-up draw (updateDrawDistance undoes it). */
  public revealAllForWarmup(): void {
    this.houseLod.revealDetail();
    this.staticBatch.revealAll();
    this.greenhouseBatch.revealAll();
  }

  /**
   * Puts one roof over the whole house `wallId` belongs to, following its outer walls (valleys at
   * inner corners): a hip roof, or a gable one with upright gables at the ends of its wings. A house
   * roof already standing on the same outline is replaced.
   */
  public placeHouseRoof(wallId: string, kind: HouseRoofKind = 'hip'): { ok: true; piece: BuiltPiece } | { ok: false; reason: TKey } {
    const wall = this.pieces.get(wallId);
    if (!wall) return { ok: false, reason: 'build.houseRoof.noWall' };
    const found = findHouseOutline(wall, (c, r) => this.getPiecesNear(c, r));
    if (found.ok === false) return { ok: false, reason: found.reason };
    const { origin, quaternion, footprint } = found.outline;

    for (const p of this.getPiecesNear(origin, 1)) {
      if (p.roofConfig?.footprint && p.position.distanceTo(origin) < 0.2) this.demolishPiece(p.id);
    }

    const type = {
      gable: BuildingPieceType.ROOF_GABLE_4X4,
      hip: BuildingPieceType.ROOF_HIP_4X4,
      gambrel: BuildingPieceType.ROOF_GAMBREL_2X2,
      mansard: BuildingPieceType.ROOF_MANSARD_2X2,
    }[kind];
    const piece = this.placePiece(type, origin, quaternion);
    if (!piece) return { ok: false, reason: 'build.houseRoof.failed' };
    const xs = footprint.map((p) => p[0]), zs = footprint.map((p) => p[1]);
    // About 30 degrees (broken-pitch roofs stand taller, for the room under them), in the height
    // arrow's 0.25 m steps
    const run = houseRoofRun(footprint, kind === 'gable' || kind === 'gambrel');
    const rise = kind === 'gambrel' || kind === 'mansard' ? 0.8 : 0.6;
    const height = THREE.MathUtils.clamp(Math.round((run * rise + 0.12) / 0.25) * 0.25, 0.5, 5);
    this.updateRoofConfig(piece.id, {
      roofType: kind,
      footprint,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
      height,
      maxHeight: Math.max(5, height),
    });
    return { ok: true, piece };
  }

  /**
   * Walls on every outer edge of the floor this tile belongs to (2 m walls on the tile edges).
   * Edges that already hold a wall, window, door or railing are skipped.
   */
  public placeFloorOutlineWalls(
    floorId: string,
    fromWall?: BuiltPiece
  ): { ok: true; placed: number } | { ok: false; reason: TKey } {
    const floor = this.pieces.get(floorId);
    if (!floor) return { ok: false, reason: 'build.floorWalls.noFloor' };
    // Started from a wall: the outline gets that wall's kind (height) and look
    const wallType = outlineWallType(fromWall?.type);
    const plan = planFloorOutlineWalls(floor, (c, r) => this.getPiecesNear(c, r), wallType);
    if (plan.ok === false) return { ok: false, reason: plan.reason };
    if (plan.walls.length === 0) return { ok: false, reason: 'build.floorWalls.nothing' };
    let placed = 0;
    plan.walls.forEach((w, i) => {
      // One sound for the whole outline
      const wall = this.placePiece(wallType, w.position, w.quaternion, undefined, i > 0);
      if (!wall) return;
      placed++;
      if (fromWall && fromWall.type === wallType) this.copyPieceStyle(fromWall.id, wall.id);
    });
    return placed > 0 ? { ok: true, placed } : { ok: false, reason: 'build.floorWalls.failed' };
  }

  private fillKindCache = new Map<string, OutlineFillKind | null>();
  private fillKindCacheRevision = -1;

  /** Which outline fill a piece offers (walls along its floor, or the ceiling inside its walls) */
  public getOutlineFillKind(pieceId: string): OutlineFillKind | null {
    if (this.fillKindCacheRevision !== this.revision) {
      this.fillKindCache.clear();
      this.fillKindCacheRevision = this.revision;
    }
    if (this.fillKindCache.has(pieceId)) return this.fillKindCache.get(pieceId)!;
    const piece = this.pieces.get(pieceId);
    const kind = piece ? outlineFillKind(piece, (c, r) => this.getPiecesNear(c, r)) : null;
    this.fillKindCache.set(pieceId, kind);
    return kind;
  }

  /** Runs the outline fill a wall or floor tile offers */
  public fillOutline(pieceId: string): { ok: true; kind: OutlineFillKind; placed: number } | { ok: false; reason: TKey } {
    const piece = this.pieces.get(pieceId);
    if (!piece) return { ok: false, reason: 'build.fill.noPiece' };
    const near = (c: THREE.Vector3, r: number) => this.getPiecesNear(c, r);
    const kind = this.getOutlineFillKind(pieceId);
    if (!kind) return { ok: false, reason: 'build.fill.nothing' };
    if (kind === 'walls') {
      const tile = isSolidWall(piece.type) ? floorTileUnderWall(piece, near) : piece;
      if (!tile) return { ok: false, reason: 'build.fill.noPiece' };
      const res = this.placeFloorOutlineWalls(tile.id, isSolidWall(piece.type) ? piece : undefined);
      return res.ok === true ? { ok: true, kind, placed: res.placed } : { ok: false, reason: res.reason };
    }
    const plan = planCeiling(piece, near);
    if (plan.ok === false) return plan;
    let placed = 0;
    plan.tiles.forEach((t, i) => {
      if (this.placePiece(CEILING_TILE_TYPE, t.position, t.quaternion, undefined, i > 0)) placed++;
    });
    return placed > 0 ? { ok: true, kind, placed } : { ok: false, reason: 'build.fill.nothing' };
  }

  /** Gives one roof a shingle style; returns false for anything that is not a shingle roof */
  public setRoofStyle(pieceId: string, style: RoofStyle): boolean {
    const piece = this.pieces.get(pieceId);
    if (!piece || !isProceduralRoofPiece(piece.type) || isGlassRoofPiece(piece.type)) return false;
    piece.roofStyle = style;
    this.roofMapRevision++;
    this.dressRoof(piece);
    return true;
  }

  public setRoofAtticFinish(pieceId: string, finish: string): boolean {
    const piece = this.pieces.get(pieceId);
    if (!piece || !isProceduralRoofPiece(piece.type) || isGlassRoofPiece(piece.type)) return false;
    piece.roofAtticFinish = normalizeRoofAtticFinish(finish);
    this.dressRoof(piece);
    return true;
  }

  /**
   * Works out which side of every wall faces outdoors whenever the building changed, and re-skins the
   * walls whose outer side moved (siding outside, wainscoting inside).
   */
  private updateWallSides(): void {
    if (this.wallSidesRevision === this.revision) return;
    this.wallSidesRevision = this.revision;
    const pieces = this.getAllPieces();
    const flipped = computeFlippedWalls(pieces, (c, r) => this.getPiecesNear(c, r));
    this.flippedWalls = flipped;
    const changed = this.wallPaintingSystem.setFlippedWalls(flipped);
    if (changed.length) this.houseLod.invalidateShells(changed);
    for (const id of changed) {
      const piece = this.pieces.get(id);
      if (!piece) continue;
      setWallPieceFlipped(piece.meshGroup, flipped.has(id));
      if (piece.isConfirmed) this.continuousWallSystem.repaint([id]);
    }
    const turnedWindows: string[] = [];
    for (const piece of pieces) {
      const frame = piece.meshGroup.getObjectByName(RECTANGULAR_WINDOW_FRAME);
      if (!frame && !piece.curtain) continue;
      const wallCandidates = this.getPiecesNear(piece.position, 5);
      const isFlipped = isWindowFrameFlipped(piece, wallCandidates, flipped);
      if (piece.curtain && this.curtains.setSide(piece, isFlipped)) this.staticBatch.markPiece(piece);
      const yaw = isFlipped ? Math.PI : 0;
      if (!frame || frame.rotation.y === yaw) continue;
      frame.rotation.y = yaw;
      frame.updateMatrix();
      frame.updateMatrixWorld(true);
      this.staticBatch.markPiece(piece);
      turnedWindows.push(piece.id);
    }
    if (turnedWindows.length) this.houseLod.invalidateShells(turnedWindows);
  }

  public setWindowCurtain(id: string, settings?: CurtainSettings): boolean {
    const piece = this.pieces.get(id);
    if (!piece || !isWindowPiece(piece.type) || (settings && !isCurtainSettings(settings))) return false;
    const previous = piece.curtain;
    if (previous?.style === settings?.style && previous?.open === settings?.open) return false;

    this.curtains.remove(piece);
    this.staticBatch.setLive(piece, false);
    piece.curtain = settings && { ...settings };
    if (piece.curtain) {
      this.curtains.attach(piece, piece.curtain);
      this.curtains.setSide(piece, isWindowFrameFlipped(piece, this.getPiecesNear(piece.position, 5), this.flippedWalls));
    }
    this.staticBatch.markPiece(piece);
    this.onCurtainsChanged?.();
    return true;
  }

  public toggleWindowCurtain(id: string): boolean {
    const piece = this.pieces.get(id);
    if (!piece?.curtain) return false;
    const open = !piece.curtain.open;
    if (!this.curtains.animate(piece, open)) return false;
    piece.curtain = { ...piece.curtain, open };
    this.staticBatch.setLive(piece, true);
    this.onCurtainsChanged?.();
    return true;
  }

  /** Curtains can be reached from the room side of the window the player is facing. */
  public getNearbyCurtain(position: THREE.Vector3, facing: THREE.Vector3): BuiltPiece | null {
    if (!this.curtains.size) return null;
    let nearest: BuiltPiece | null = null;
    let distance = 2.15;
    const offset = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const eye = position.clone().add(new THREE.Vector3(0, 0.55, 0));
    for (const piece of this.getPiecesNear(position, 3.5)) {
      if (!piece.curtain) continue;
      offset.subVectors(eye, piece.position);
      const range = Math.hypot(offset.x, offset.z);
      if (range >= distance || Math.abs(offset.y) > getWallHalfHeight(piece.type) + 0.25) continue;
      if (-(offset.x * facing.x + offset.z * facing.z) < range * 0.32) continue;
      normal.set(0, 0, 1).applyQuaternion(piece.quaternion);
      if (offset.dot(normal) * (this.curtains.isFlipped(piece) ? 1 : -1) < 0.15) continue;
      const rayLength = offset.length();
      // Stop at the inner trim, before the window's own collider.
      const sightDistance = rayLength - 0.30;
      if (sightDistance > 0 && this.physics.castRay(eye, offset.multiplyScalar(-1 / rayLength), sightDistance, true,
        undefined, this.physics.packCollisionGroups(COLLISION_GROUPS.ENVIRONMENT, COLLISION_GROUPS.ENVIRONMENT))) continue;
      nearest = piece;
      distance = range;
    }
    return nearest;
  }

  /**
   * Copies style / wallpapers from sourcePieceId to targetPieceId and regenerates wall visuals.
   */
  public copyPieceStyle(sourcePieceId: string, targetPieceId: string): boolean {
    const sourcePiece = this.pieces.get(sourcePieceId);
    const targetPiece = this.pieces.get(targetPieceId);
    if (!sourcePiece || !targetPiece) return false;
    if (isWindowPiece(sourcePiece.type) && isWindowPiece(targetPiece.type)) {
      this.setWindowCurtain(targetPieceId, sourcePiece.curtain);
    }

    if (sourcePiece.roofConfig && targetPiece.roofConfig) {
      if (sourcePiece.roofConfig.overhang !== undefined) {
        targetPiece.roofConfig.overhang = sourcePiece.roofConfig.overhang;
      }
      if (sourcePiece.roofConfig.eaveOverhang !== undefined) {
        targetPiece.roofConfig.eaveOverhang = sourcePiece.roofConfig.eaveOverhang;
      }
      if (sourcePiece.roofConfig.gableOverhang !== undefined) {
        targetPiece.roofConfig.gableOverhang = sourcePiece.roofConfig.gableOverhang;
      }
      if (sourcePiece.roofConfig.fasciaDepth !== undefined) {
        targetPiece.roofConfig.fasciaDepth = sourcePiece.roofConfig.fasciaDepth;
      }
    }
    if (sourcePiece.roofStyle && targetPiece.roofConfig) this.setRoofStyle(targetPieceId, sourcePiece.roofStyle);
    if (sourcePiece.roofConfig && targetPiece.roofConfig) {
      this.setRoofAtticFinish(targetPieceId, sourcePiece.roofAtticFinish ?? DEFAULT_ROOF_ATTIC_FINISH);
    }

    const copiedWallpapers = this.wallPaintingSystem.copyPieceStyle(sourcePieceId, targetPieceId);
    if (copiedWallpapers) {
      this.continuousWallSystem.repaint([targetPieceId]);
      this.houseLod.invalidateShells([targetPieceId]);
    }
    return true;
  }

  public getAllPieces(): BuiltPiece[] {
    if (!this.cachedPiecesArray) {
      this.cachedPiecesArray = Array.from(this.pieces.values());
    }
    return this.cachedPiecesArray;
  }

  public getPiecesNear(center: THREE.Vector3, radius: number): BuiltPiece[] {
    return this.spatialGrid.getPiecesInRadius(center, radius);
  }

  /**
   * Pieces whose bounds come within `radius` of `center`. The grid indexes pieces by their origin,
   * so oversized ones (a stretched roof) are checked by their bounding box on top of the grid query.
   */
  public getPiecesTouchingRadius(center: THREE.Vector3, radius: number): BuiltPiece[] {
    const result = this.spatialGrid.getPiecesInRadius(center, radius);
    if (this.largePieces.size > 0) {
      const radiusSq = radius * radius;
      for (const piece of this.largePieces) {
        if (piece.position.distanceToSquared(center) <= radiusSq) continue; // already in the grid result
        if (piece.worldBoundingBox && piece.worldBoundingBox.distanceToPoint(center) <= radius) result.push(piece);
      }
    }
    return result;
  }

  /** Keeps `largePieces` in sync with a piece's current bounding box. */
  private trackPieceSize(piece: BuiltPiece): void {
    const box = piece.worldBoundingBox;
    if (!box) {
      this.largePieces.delete(piece);
      return;
    }
    const size = box.getSize(BuildingManager._tempSize);
    if (Math.max(size.x, size.y, size.z) > BuildingManager.LARGE_PIECE_EXTENT) this.largePieces.add(piece);
    else this.largePieces.delete(piece);
  }

  public getPieceCount(): number {
    return this.pieces.size;
  }

  /**
   * Spawns a built piece in the world with full Rapier physics collisions and 3D visual fidelity.
   * Optimizes performance by baking static matrices and caching precomputed bounding boxes.
   */
  public placePiece(
    type: BuildingPieceType,
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    customId?: string,
    skipAudioParticles: boolean = false,
    fromSave: boolean = false,
  ): BuiltPiece | null {
    if (!this.physics.isInitialized()) return null;

    const pieceDef = BUILDING_PIECES[type];
    if (!pieceDef) return null;

    // Reject placement if the piece would penetrate below the construction platform surface
    if (!fromSave && isPieceBelowSurface(type, position, quaternion)) {
      return null;
    }

    const id = customId || `piece_${this.nextPieceId++}_${type}`;
    if (customId) {
      const idMatch = customId.match(/^piece_(\d+)_/);
      if (idMatch) {
        const num = parseInt(idMatch[1], 10);
        if (!isNaN(num)) {
          this.nextPieceId = Math.max(this.nextPieceId, num + 1);
        }
      }
    }
    const euler = new THREE.Euler().setFromQuaternion(quaternion, 'YXZ');

    // 1. Create Consolidated 3D Visual Mesh (1 single mesh per piece, sharing template geometry)
    const meshGroup = createPieceMeshGroup(type, false);
    addFarGlassTwins(meshGroup); // windows, glazed doors, greenhouse: near/far dithered glass
    meshGroup.position.copy(position);
    meshGroup.quaternion.copy(quaternion);
    meshGroup.userData = { pieceId: id, pieceType: type };

    // Freeze transformation matrices for static building elements
    // This stops Three.js from traversing and re-multiplying world matrices every single frame!
    meshGroup.updateMatrix();
    meshGroup.updateMatrixWorld(true);
    meshGroup.matrixAutoUpdate = false;
    for (let i = 0; i < meshGroup.children.length; i++) {
      const child = meshGroup.children[i];
      child.updateMatrix();
      child.updateMatrixWorld(true);
      child.matrixAutoUpdate = false;
    }

    this.group.add(meshGroup);

    // 2. Precompute world bounding box once at placement time
    const template = getPieceMeshTemplate(type);
    const worldBoundingBox = template.boundingBox.clone().applyMatrix4(meshGroup.matrixWorld);

    // 3. Create Static Rapier Body
    const bodyDesc = this.physics.rapier.RigidBodyDesc.fixed()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w });

    const staticBody = this.physics.world.createRigidBody(bodyDesc);
    staticBody.userData = { pieceId: id, pieceType: type };

    // 4. Create Specific Collision Shape
    const staticCollider = this.createColliderForPiece(type, staticBody);
    (staticCollider as any).userData = { pieceId: id, pieceType: type };

    const builtPiece: BuiltPiece = {
      id,
      type,
      position: position.clone(),
      rotation: euler,
      quaternion: quaternion.clone(),
      meshGroup,
      staticBody,
      staticCollider,
      health: pieceDef.maxHealth,
      maxHealth: pieceDef.maxHealth,
      createdAt: performance.now(),
      worldBoundingBox,
      roofConfig: isProceduralRoofPiece(type) ? getDefaultRoofConfig(type) : undefined,
      roofStyle: isProceduralRoofPiece(type) && !isGlassRoofPiece(type) ? this.defaultRoofStyle : undefined,
      roofAtticFinish: isProceduralRoofPiece(type) && !isGlassRoofPiece(type) ? this.defaultRoofAtticFinish : undefined,
    };

    this.pieces.set(id, builtPiece);
    this.spatialGrid.insert(builtPiece);
    this.trackPieceSize(builtPiece);
    this.markGreenhouseDirty(type);
    this.staticBatch.markPiece(builtPiece);
    if (isJoinedRailing(type)) this.refreshRailingPosts(this.railingEnds(builtPiece));
    this.cachedPiecesArray = null; // Invalidate cached pieces array
    this.revision++;
    if (pieceTraits(type)?.kind === 'roof' || type === BuildingPieceType.WOOD_WALL_WINDOW_BAY) this.roofMapRevision++;

    if (isProceduralRoofPiece(type)) {
      this.rebuildRoofPhysicsCollider(builtPiece);
      this.dressRoof(builtPiece);
    }
    if (isSwingDoorPiece(type)) {
      this.rebuildDoorPhysicsCollider(builtPiece);
    }

    // Walls, floors and foundations start unconfirmed; a window or door cuts its hole in the baked walls
    this.continuousWallSystem.registerPiece(builtPiece);

    // Rebuild physics colliders for solid walls if doors or solid walls are added/modified
    this.rebuildWallCollidersAroundPiece(builtPiece);
    this.onNavigationChanged?.(worldBoundingBox);

    // Audio and particles
    if (!skipAudioParticles) {
      const isWood = type !== BuildingPieceType.STONE_FOUNDATION_2X2;
      audioEngine.at(builtPiece.position).playBuildPlace(isWood);
      if (this.particleManager) {
        this.particleManager.emitBuildPuff(position, isWood);
      }
    }

    return builtPiece;
  }

  /**
   * Procedurally updates the dimensions, geometry, bounding box, and physics collider of a roof piece in-place.
   */
  public updateRoofConfig(
    pieceId: string,
    newConfig: Partial<ProceduralRoofConfig>,
    updatePhysics: boolean = true
  ): BuiltPiece | null {
    const piece = this.pieces.get(pieceId);
    if (!piece || !isProceduralRoofPiece(piece.type)) return null;
    const oldBounds = this.roofBoundsBeforePreview.get(piece) ?? piece.worldBoundingBox;
    if (!updatePhysics && oldBounds) this.roofBoundsBeforePreview.set(piece, oldBounds);

    const currentConfig = piece.roofConfig || getDefaultRoofConfig(piece.type);
    const updatedConfig: ProceduralRoofConfig = { ...currentConfig, ...newConfig };
    piece.roofConfig = updatedConfig;

    // 1. Find roof mesh inside piece.meshGroup
    let roofMesh: THREE.Mesh | null = null;
    piece.meshGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh && !roofMesh) {
        roofMesh = child as THREE.Mesh;
      }
    });

    if (roofMesh) {
      // Temporarily enable matrix auto-update to apply scale/geometry changes
      piece.meshGroup.matrixAutoUpdate = true;
      (roofMesh as THREE.Mesh).matrixAutoUpdate = true;

      // Update geometry procedurally. Glass roofs change topology with size (more glazing bars),
      // so they get a fresh geometry instead of an in-place update.
      if (isGlassRoofPiece(piece.type)) {
        // The roof mesh and its far-glass twin share one geometry: swap it on both
        const mesh = roofMesh as THREE.Mesh;
        const old = mesh.geometry;
        const geo = createRoofGeometry(piece.type, updatedConfig);
        piece.meshGroup.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry = geo;
        });
        old.dispose();
        // While dragging (no physics update) the roof is drawn on its own, then rejoins the batch
        const wasLive = this.liveGreenhouseIds.has(piece.id);
        if (updatePhysics) this.liveGreenhouseIds.delete(piece.id);
        else this.liveGreenhouseIds.add(piece.id);
        if (updatePhysics || !wasLive) this.dirtyGreenhouse = true;
      } else {
        ProceduralRoofGenerator.updateBufferGeometry((roofMesh as THREE.Mesh).geometry, this.roofDrawConfig(piece.id, updatedConfig));
        resetRoofAtticTile(piece);
        this.dressRoof(piece);
        // While dragging / previewing a dormer the roof is drawn on its own; the final size is baked
        this.staticBatch.setLive(piece, !updatePhysics);
        this.staticBatch.markPiece(piece);
      }

      piece.meshGroup.updateMatrix();
      piece.meshGroup.updateMatrixWorld(true);
      piece.meshGroup.matrixAutoUpdate = false;
      (roofMesh as THREE.Mesh).matrixAutoUpdate = false;
    }

    // 2. Re-calculate precomputed world bounding box
    piece.worldBoundingBox = new THREE.Box3().setFromObject(piece.meshGroup);
    this.trackPieceSize(piece);

    // 3. Re-create Rapier Physics Collider for new slope geometry if requested
    if (updatePhysics) {
      this.roofBoundsBeforePreview.delete(piece);
      this.rebuildRoofPhysicsCollider(piece);
      // Final size: dependants (roof shelter on the ground, baked shade) follow the revision
      this.revision++;
      this.roofMapRevision++;
      if (oldBounds) this.onNavigationChanged?.(oldBounds);
      this.onNavigationChanged?.(piece.worldBoundingBox);
    }

    return piece;
  }

  // ------------------------------------------------------------------------------------- dormers

  /** Dormer drawn on a roof while the dormer tool hovers it (shown, not stored), per roof id */
  private readonly dormerPreview = new Map<string, RoofDormer>();
  private dormerSerial = 0;
  private lastDormerCheck: { key: string; cfg: ProceduralRoofConfig; reason: DormerFailure | null } | null = null;
  private lastDormerFit: { key: string; cfg: ProceduralRoofConfig; res: { x: number; z: number; reason: DormerFailure | null } } | null = null;

  /** The config a roof is drawn with: its own plus the dormer being previewed on it */
  private roofDrawConfig(pieceId: string, cfg: ProceduralRoofConfig): ProceduralRoofConfig {
    const preview = this.dormerPreview.get(pieceId);
    return preview ? { ...cfg, dormers: [...(cfg.dormers ?? []), preview] } : cfg;
  }

  private shingleRoof(pieceId: string): BuiltPiece | null {
    const piece = this.pieces.get(pieceId);
    return piece && isProceduralRoofPiece(piece.type) && !isGlassRoofPiece(piece.type) ? piece : null;
  }

  private roofCfg(piece: BuiltPiece): ProceduralRoofConfig {
    if (!piece.roofConfig) piece.roofConfig = getDefaultRoofConfig(piece.type) as ProceduralRoofConfig;
    return piece.roofConfig;
  }

  public hasRoofGables(piece: BuiltPiece): boolean {
    const cfg = piece.roofConfig;
    return cfg?.roofType === 'gable' && solveBaseRoofShape(cfg).attic.some((wall) => wall.gableId !== undefined);
  }

  public toggleGableWindow(pieceId: string, rayOrigin: THREE.Vector3, rayDir: THREE.Vector3): 'added' | 'removed' | 'noFit' | null {
    const piece = this.shingleRoof(pieceId);
    const cfg = piece?.roofConfig;
    if (!piece || cfg?.roofType !== 'gable') return null;
    const inverse = piece.quaternion.clone().invert();
    const origin = rayOrigin.clone().sub(piece.position).applyQuaternion(inverse);
    const direction = rayDir.clone().applyQuaternion(inverse).normalize();
    const shape = solveBaseRoofShape(cfg);
    const top = pickRoofTop(shape.top, origin, direction);
    const maxDistance = top ? Math.min(25, top.distanceTo(origin)) : 25;
    const wall = pickGable(shape, new THREE.Ray(origin, direction), maxDistance);
    if (wall?.gableId === undefined) return null;

    const ids = cfg.gableWindows ?? [];
    const removing = ids.includes(wall.gableId);
    if (!removing && !fitGableWindow(wall)) return 'noFit';
    const next = removing ? ids.filter((id) => id !== wall.gableId) : [...ids, wall.gableId];
    this.updateRoofConfig(pieceId, { gableWindows: next.length ? next : undefined });
    this.houseLod.invalidateShells([pieceId]);
    return removing ? 'removed' : 'added';
  }

  public getRoofDormers(pieceId: string): RoofDormer[] {
    const piece = this.shingleRoof(pieceId);
    return piece ? [...(piece.roofConfig?.dormers ?? [])] : [];
  }

  /** Where a list of dormers would go on a roof: the failure of the first one that does not fit */
  private checkDormers(piece: BuiltPiece, dormers: RoofDormer[], mustFit: Set<string>): DormerFailure | null {
    const layout = layOutDormers(solveBaseRoofShape(this.roofCfg(piece)).top, dormers).layout;
    const bad = layout.find((l) => !l.ok && mustFit.has(l.id));
    return bad ? bad.reason ?? 'build.dormer.noFit' : null;
  }

  /** Ids of a roof's dormers that are drawn now */
  private fittingDormers(piece: BuiltPiece): Set<string> {
    const dormers = piece.roofConfig?.dormers ?? [];
    const layout = layOutDormers(solveBaseRoofShape(this.roofCfg(piece)).top, dormers).layout;
    return new Set(layout.filter((l) => l.ok).map((l) => l.id));
  }

  /** The point on a roof's slopes (roof local x, z, snapped) under a world ray */
  public pickDormerSpot(pieceId: string, rayOrigin: THREE.Vector3, rayDir: THREE.Vector3, snap = true): { x: number; z: number } | null {
    const piece = this.shingleRoof(pieceId);
    if (!piece) return null;
    const inv = piece.quaternion.clone().invert();
    const o = rayOrigin.clone().sub(piece.position).applyQuaternion(inv);
    const d = rayDir.clone().applyQuaternion(inv).normalize();
    const hit = pickRoofTop(solveBaseRoofShape(this.roofCfg(piece)).top, o, d);
    if (!hit) return null;
    if (!snap) return { x: hit.x, z: hit.z };
    const r = (v: number) => Math.round(v / DORMER_SNAP) * DORMER_SNAP;
    return { x: r(hit.x), z: r(hit.z) };
  }

  /** The drawn dormer of a roof under a world ray, or null */
  public dormerUnderRay(pieceId: string, rayOrigin: THREE.Vector3, rayDir: THREE.Vector3): string | null {
    const piece = this.shingleRoof(pieceId);
    const spot = piece ? this.pickDormerSpot(pieceId, rayOrigin, rayDir, false) : null;
    if (!piece || !spot) return null;
    const layout = layOutDormers(solveBaseRoofShape(this.roofCfg(piece)).top, piece.roofConfig?.dormers ?? []).layout;
    const hit = layout.find((l) => l.ok && l.plan && planContains(l.plan, spot.x, spot.z));
    return hit ? hit.id : null;
  }

  /**
   * Where a dormer aimed at a spot goes: the spot itself, or, when it does not fit there (too high
   * up a low roof), the nearest spot down the slope where it does. Returns the spot and, when none
   * fits, why not.
   */
  public fitDormer(pieceId: string, dormer: Omit<RoofDormer, 'id'>): { x: number; z: number; reason: DormerFailure | null } {
    const piece = this.shingleRoof(pieceId);
    if (!piece) return { x: dormer.x, z: dormer.z, reason: 'build.dormer.noSlope' };
    const key = `${pieceId}|${dormer.x}|${dormer.z}|${dormer.width}|${dormer.height}|${dormer.style}`;
    const cfg = this.roofCfg(piece);
    if (this.lastDormerFit?.key === key && this.lastDormerFit.cfg === cfg) return this.lastDormerFit.res;
    const dormers = cfg.dormers ?? [];
    const tryAt = (x: number, z: number) =>
      this.checkDormers(piece, [...dormers, { ...dormer, x, z, id: '__fit' }], new Set(['__fit']));
    let res: { x: number; z: number; reason: DormerFailure | null } = { x: dormer.x, z: dormer.z, reason: tryAt(dormer.x, dormer.z) };
    const out = res.reason === 'build.dormer.noFit' ? slopeOutAt(solveBaseRoofShape(cfg).top, dormer.x, dormer.z) : null;
    if (out) {
      // Down the slope in snap steps, on the snap grid along the slope's axis
      const r = (v: number) => Math.round(v / DORMER_SNAP) * DORMER_SNAP;
      for (let i = 1; i <= 16; i++) {
        const x = Math.abs(out.x) > 0.7 ? r(dormer.x + out.x * DORMER_SNAP * i) : dormer.x + out.x * DORMER_SNAP * i;
        const z = Math.abs(out.z) > 0.7 ? r(dormer.z + out.z * DORMER_SNAP * i) : dormer.z + out.z * DORMER_SNAP * i;
        const reason = tryAt(x, z);
        if (!reason) { res = { x, z, reason: null }; break; }
        if (reason === 'build.dormer.noSlope' || reason === 'build.dormer.tooFlat') break;
      }
    }
    this.lastDormerFit = { key, cfg, res };
    return res;
  }

  /**
   * Shows (or, with null, hides) a dormer the tool would place. Returns why it does not fit, or null
   * when it does (a dormer that does not fit is not drawn).
   */
  public setDormerPreview(pieceId: string, dormer: Omit<RoofDormer, 'id'> | null): DormerFailure | null {
    const piece = this.shingleRoof(pieceId);
    if (!piece) return null;
    const prev = this.dormerPreview.get(pieceId);
    let next: RoofDormer | undefined;
    let reason: DormerFailure | null = null;
    if (dormer) {
      const candidate = { ...dormer, id: '__preview' };
      // The cursor rests on one snapped spot for many frames: check each spot once
      const key = `${pieceId}|${dormer.x}|${dormer.z}|${dormer.width}|${dormer.height}|${dormer.style}`;
      const cfg = this.roofCfg(piece);
      if (this.lastDormerCheck?.key === key && this.lastDormerCheck.cfg === cfg) {
        reason = this.lastDormerCheck.reason;
      } else {
        reason = this.checkDormers(piece, [...(cfg.dormers ?? []), candidate], new Set([candidate.id]));
        // The check may have filled in a default config: key on the one the roof now has
        this.lastDormerCheck = { key, cfg: this.roofCfg(piece), reason };
      }
      if (!reason) next = candidate;
    }
    const same = (a?: RoofDormer, b?: RoofDormer) =>
      a === b || (!!a && !!b && a.x === b.x && a.z === b.z && a.width === b.width && a.height === b.height && a.style === b.style);
    if (!same(prev, next)) {
      if (next) this.dormerPreview.set(pieceId, next);
      else this.dormerPreview.delete(pieceId);
      this.updateRoofConfig(pieceId, {}, false);
    }
    return reason;
  }

  /** Hides every dormer preview */
  public clearDormerPreviews(): void {
    for (const id of [...this.dormerPreview.keys()]) {
      this.dormerPreview.delete(id);
      if (this.pieces.has(id)) this.updateRoofConfig(id, {}, false);
    }
  }

  private commitDormers(piece: BuiltPiece, dormers: RoofDormer[]): void {
    this.dormerPreview.delete(piece.id);
    this.updateRoofConfig(piece.id, { dormers: dormers.length ? dormers : undefined }, true);
  }

  /** Puts a dormer on a roof's slope. Returns its id, or why it does not fit. */
  public addDormer(pieceId: string, dormer: Omit<RoofDormer, 'id'>): { ok: true; id: string } | { ok: false; reason: DormerFailure } {
    const piece = this.shingleRoof(pieceId);
    if (!piece) return { ok: false, reason: 'build.dormer.noSlope' };
    const d: RoofDormer = { ...dormer, id: `dormer_${Date.now().toString(36)}_${this.dormerSerial++}` };
    const dormers = [...(piece.roofConfig?.dormers ?? []), d];
    const reason = this.checkDormers(piece, dormers, new Set([d.id]));
    if (reason) return { ok: false, reason };
    this.commitDormers(piece, dormers);
    audioEngine.playBuildPlace();
    return { ok: true, id: d.id };
  }

  /** Changes one dormer (style, size). Refused when it, or a dormer drawn before, would no longer fit. */
  public updateDormer(pieceId: string, dormerId: string, patch: Partial<Omit<RoofDormer, 'id'>>): DormerFailure | null {
    const piece = this.shingleRoof(pieceId);
    const dormers = piece?.roofConfig?.dormers ?? [];
    if (!piece || !dormers.some((d) => d.id === dormerId)) return 'build.dormer.noSlope';
    const next = dormers.map((d) => (d.id === dormerId ? { ...d, ...patch } : d));
    const mustFit = this.fittingDormers(piece);
    mustFit.add(dormerId);
    const reason = this.checkDormers(piece, next, mustFit);
    if (reason) return reason;
    this.commitDormers(piece, next);
    return null;
  }

  public removeDormer(pieceId: string, dormerId: string): boolean {
    const piece = this.shingleRoof(pieceId);
    const dormers = piece?.roofConfig?.dormers ?? [];
    if (!piece || !dormers.some((d) => d.id === dormerId)) return false;
    this.commitDormers(piece, dormers.filter((d) => d.id !== dormerId));
    return true;
  }

  /**
   * Re-creates the Rapier physics collider using ultra-lightweight slope-only geometry
   * (excludes decorative wooden trim beams for max physics performance).
   */
  public rebuildRoofPhysicsCollider(piece: BuiltPiece): void {
    if (!piece || !isProceduralRoofPiece(piece.type)) return;
    const cfg = piece.roofConfig || getDefaultRoofConfig(piece.type);
    const parts = ProceduralRoofGenerator.generateColliderParts(cfg);

    try {
      if (piece.staticBody && piece.staticBody.isValid()) {
        while (piece.staticBody.numColliders() > 0) {
          this.physics.removeStaticCollider(piece.staticBody.collider(0), true);
        }
      } else if (piece.staticCollider && piece.staticCollider.isValid()) {
        this.physics.removeStaticCollider(piece.staticCollider, true);
      }

      const colGroup = this.physics.packCollisionGroups(
        COLLISION_GROUPS.ENVIRONMENT,
        0xffff
      );
      const makeCollider = (buffers: { positions: Float32Array; indices: Uint32Array }, isDormer = false) => {
        const colliderDesc = this.physics.rapier.ColliderDesc.trimesh(buffers.positions, buffers.indices)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        const col = this.physics.createStaticCollider(colliderDesc, piece.staticBody);
        (col as any).userData = isDormer
          ? { pieceId: piece.id, pieceType: piece.type, isDormer: true }
          : { pieceId: piece.id, pieceType: piece.type };
        return col;
      };

      piece.staticCollider = makeCollider(parts.main, false);
      if (parts.dormers) makeCollider(parts.dormers, true);
    } catch (e) {
      console.warn('[BuildingManager] Error updating roof physics collider:', e);
    }
  }

  /**
   * Rotates an already built piece by angleDelta (default +90 degrees = Math.PI / 2).
   * Note: Pieces that are already merged/regenerated into a continuous mesh (confirmed walls & floors)
   * cannot be individually rotated.
   */
  public rotatePiece(pieceId: string, angleDelta: number = Math.PI / 2): boolean {
    const piece = this.pieces.get(pieceId);
    if (!piece) return false;

    // Disallow rotating confirmed/merged continuous walls, floors, or foundations whose individual meshes are hidden
    if (
      piece.isConfirmed &&
      !piece.meshGroup.visible &&
      this.continuousWallSystem.isConfirmablePiece(piece.type)
    ) {
      return false;
    }

    return this.setPieceTransform(pieceId, piece.position, piece.rotation.y + angleDelta);
  }

  /** Edits the authored transform and invalidates both the old and new areas. */
  public setPieceTransform(pieceId: string, position: THREE.Vector3, yaw: number): boolean {
    const piece = this.pieces.get(pieceId);
    if (!piece) return false;
    const oldBounds = this.roofBoundsBeforePreview.get(piece) ?? piece.worldBoundingBox;
    const currentEuler = new THREE.Euler().setFromQuaternion(piece.quaternion, 'YXZ');
    currentEuler.y = THREE.MathUtils.euclideanModulo(yaw, Math.PI * 2);
    const quaternion = new THREE.Quaternion().setFromEuler(currentEuler);
    if (isPieceBelowSurface(piece.type, position, quaternion)) return false;
    const oldRailingEnds = isJoinedRailing(piece.type) ? this.railingEnds(piece) : [];
    this.roofBoundsBeforePreview.delete(piece);
    const moved = !piece.position.equals(position);
    const old = moved || (isWindowOrDoorPiece(piece.type) && !quaternion.equals(piece.quaternion))
      ? { ...piece, position: piece.position.clone(), quaternion: piece.quaternion.clone() }
      : null;
    this.spatialGrid.remove(piece);
    if (old) this.continuousWallSystem.invalidatePieceArea(old);
    piece.position.copy(position);
    piece.rotation.copy(currentEuler);
    piece.quaternion.copy(quaternion);

    // 2. Update visual mesh group
    piece.meshGroup.matrixAutoUpdate = true;
    piece.meshGroup.position.copy(position);
    piece.meshGroup.quaternion.copy(piece.quaternion);
    piece.meshGroup.updateMatrix();
    piece.meshGroup.updateMatrixWorld(true);
    piece.meshGroup.matrixAutoUpdate = false;
    for (let i = 0; i < piece.meshGroup.children.length; i++) {
      const child = piece.meshGroup.children[i];
      child.updateMatrix();
      child.updateMatrixWorld(true);
      child.matrixAutoUpdate = false;
    }

    // 3. Update world bounding box
    if (isProceduralRoofPiece(piece.type)) {
      piece.worldBoundingBox = new THREE.Box3().setFromObject(piece.meshGroup);
    } else {
      const template = getPieceMeshTemplate(piece.type);
      piece.worldBoundingBox = template.boundingBox.clone().applyMatrix4(piece.meshGroup.matrixWorld);
    }
    this.trackPieceSize(piece);

    // 4. Update Rapier static rigid body rotation
    if (piece.staticBody) {
      this.physics.moveStaticBody(piece.staticBody, moved ? position : null, piece.quaternion, true);
    }

    // 5. If procedural roof, rebuild its collider
    if (isProceduralRoofPiece(piece.type)) {
      this.rebuildRoofPhysicsCollider(piece);
    }

    // 6. Update Spatial Grid
    this.spatialGrid.insert(piece);
    this.markGreenhouseDirty(piece.type);
    this.staticBatch.markPiece(piece);
    this.cachedPiecesArray = null;
    this.revision++;
    if (pieceTraits(piece.type)?.kind === 'roof' || piece.type === BuildingPieceType.WOOD_WALL_WINDOW_BAY) this.roofMapRevision++;

    // 7. Baked meshes around it (a turned window moves its hole; a turned pending wall re-cuts the floor)
    this.continuousWallSystem.pieceChanged(piece);
    if (old && !isSolidWallPiece(old.type)) this.rebuildWallCollidersAroundPiece(old);

    // 8. Recompute wall colliders if wall/opening rotated
    if (isSolidWallPiece(piece.type) || isWindowOrDoorPiece(piece.type)) {
      this.rebuildWallCollidersAroundPiece(piece);
    }
    if (oldRailingEnds.length) this.refreshRailingPosts([...oldRailingEnds, ...this.railingEnds(piece)]);
    if (oldBounds) this.onNavigationChanged?.(oldBounds);
    this.onNavigationChanged?.(piece.worldBoundingBox);

    return true;
  }

  public getPiece(pieceId: string): BuiltPiece | null {
    return this.pieces.get(pieceId) || null;
  }

  private static readonly DOOR_OPEN_ANGLE = Math.PI * 0.55;

  /**
   * Toggles door open/closed state with hinge rotation animation and collider updates.
   * Dynamically opens the door AWAY from the player depending on which side of the sensor trigger zone the player is standing on.
   */
  public toggleDoor(pieceId: string, playerPosition?: THREE.Vector3): boolean {
    const piece = this.pieces.get(pieceId);
    if (!piece || !isSwingDoorPiece(piece.type)) return false;

    piece.isOpen = !piece.isOpen;
    const isOpen = piece.isOpen;
    const openAngle = BuildingManager.DOOR_OPEN_ANGLE;

    let swingMultiplier = 1;
    if (isOpen) {
      if (playerPosition) {
        const doorForward = new THREE.Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
        const toPlayer = playerPosition.clone().sub(piece.position);
        // dot >= 0: Player is on front (+Z) side -> swing AWAY into -Z space (multiplier = 1)
        // dot < 0: Player is on back (-Z) side -> swing AWAY into +Z space (multiplier = -1)
        const dot = toPlayer.dot(doorForward);
        swingMultiplier = dot >= 0 ? 1 : -1;
      } else {
        swingMultiplier = piece.lastSwingMultiplier || 1;
      }
      piece.lastSwingMultiplier = swingMultiplier;
    } else {
      swingMultiplier = piece.lastSwingMultiplier || 1;
    }

    piece.meshGroup.traverse((child) => {
      if (child.name === 'doorPivot') {
        child.matrixAutoUpdate = true;
        child.rotation.y = isOpen ? openAngle * swingMultiplier : 0;
        child.updateMatrix();
        child.matrixWorldNeedsUpdate = true;
      } else if (child.name === 'doorPivotLeft') {
        child.matrixAutoUpdate = true;
        child.rotation.y = isOpen ? openAngle * swingMultiplier : 0;
        child.updateMatrix();
        child.matrixWorldNeedsUpdate = true;
      } else if (child.name === 'doorPivotRight') {
        child.matrixAutoUpdate = true;
        child.rotation.y = isOpen ? -openAngle * swingMultiplier : 0;
        child.updateMatrix();
        child.matrixWorldNeedsUpdate = true;
      }
    });

    piece.meshGroup.matrixWorldNeedsUpdate = true;
    piece.meshGroup.updateMatrixWorld(true);
    this.staticBatch.markPiece(piece);

    // Rebuild physics collider for open/closed state
    this.rebuildDoorPhysicsCollider(piece);
    this.onDoorToggled?.(piece);

    // Audio feedback
    audioEngine.at(piece.position).playDoorToggle(isOpen);

    return true;
  }

  /**
   * Stair flights for navigation: the walkable ends (floor level) of every stair piece. A ramp
   * rises from the piece's -Z/-Y edge to its +Z/+Y edge (see the stair colliders).
   */
  public getStairs(): { bottom: THREE.Vector3; top: THREE.Vector3 }[] {
    const out = [];
    for (const piece of this.pieces.values()) {
      const def = BUILDING_PIECES[piece.type];
      if (def?.category !== PieceCategory.STAIRS) continue;
      const d = def.dimensions;
      out.push({
        bottom: new THREE.Vector3(0, -d.y / 2, -d.z / 2).applyQuaternion(piece.quaternion).add(piece.position),
        top: new THREE.Vector3(0, d.y / 2, d.z / 2).applyQuaternion(piece.quaternion).add(piece.position),
      });
    }
    return out;
  }

  /**
   * Door openings for navigation: floor centre, facing normal and clear half-width between the jambs
   * (matches the frame colliders in rebuildDoorPhysicsCollider).
   */
  public getDoorOpenings(): {
    id: string; x: number; y: number; z: number; nx: number; nz: number; half: number; body: RAPIER.RigidBody | null; closedLeaf?: number;
  }[] {
    const out = [];
    for (const piece of this.pieces.values()) {
      if (!isSwingDoorPiece(piece.type)) continue;
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
      const isGlass = piece.type === BuildingPieceType.GLASS_DOOR_1X3;
      const isDouble = shapeOf(piece.type) === BuildingPieceType.WOOD_DOOR_DOUBLE;
      const half =
        isDouble ? 0.9 : piece.type === BuildingPieceType.DOOR_GRAND_SIDELITES_2X2 ? 0.46
          : piece.type === BuildingPieceType.WOOD_DOOR_ARCH ? -ARCH_DOOR_HINGE_X : isGlass ? 0.43 : 0.42;
      out.push({
        id: piece.id,
        x: piece.position.x,
        y: piece.position.y - (isGlass ? 1.5 : 1.0),
        z: piece.position.z,
        nx: n.x,
        nz: n.z,
        half,
        body: piece.staticBody ?? null,
        closedLeaf: piece.isOpen ? undefined : piece.staticCollider?.handle,
      });
    }
    return out;
  }

  /**
   * Detects if player is inside the door's sensor trigger zone (covering front +Z and back -Z sides).
   * Returns nearby door piece and side info (isPlayerInFront).
   */
  public getNearbyDoor(
    playerPosition: THREE.Vector3,
    maxDistance: number = 2.8
  ): { piece: BuiltPiece; distance: number; isPlayerInFront: boolean } | null {
    let closest: { piece: BuiltPiece; distance: number; isPlayerInFront: boolean } | null = null;
    let minDistance = maxDistance;

    for (const piece of this.pieces.values()) {
      if (!isSwingDoorPiece(piece.type)) continue;

      const dist = playerPosition.distanceTo(piece.position);
      if (dist < minDistance) {
        // Transform player position to local door space to evaluate sensor box bounds
        const localPos = playerPosition.clone().sub(piece.position).applyQuaternion(piece.quaternion.clone().invert());
        const isDoubleWide = isDoorPiece(piece.type) && getWallSize(piece.type)[0] >= 2;
        const halfWidth = isDoubleWide ? 1.4 : 0.8;

        if (Math.abs(localPos.x) <= halfWidth && Math.abs(localPos.z) <= 1.5 && Math.abs(localPos.y) <= 1.8) {
          const doorForward = new THREE.Vector3(0, 0, 1).applyQuaternion(piece.quaternion);
          const toPlayer = playerPosition.clone().sub(piece.position);
          const isPlayerInFront = toPlayer.dot(doorForward) >= 0;

          minDistance = dist;
          closest = { piece, distance: dist, isPlayerInFront };
        }
      }
    }

    return closest;
  }

  /**
   * Re-creates door physics colliders based on current isOpen rotation state and swing direction.
   */
  public rebuildDoorPhysicsCollider(piece: BuiltPiece): void {
    if (!piece || !isSwingDoorPiece(piece.type)) return;

    try {
      if (piece.staticBody && piece.staticBody.isValid()) {
        const num = piece.staticBody.numColliders();
        for (let i = num - 1; i >= 0; i--) {
          const c = piece.staticBody.collider(i);
          if (c && c.isValid()) {
            NPC_GHOST_COLLIDERS.delete(c.handle);
            this.physics.removeStaticCollider(c, false);
          }
        }
      }

      const colGroup = this.physics.packCollisionGroups(
        COLLISION_GROUPS.ENVIRONMENT,
        0xffff
      );

      const sensorColGroup = this.physics.packCollisionGroups(
        COLLISION_GROUPS.TRIGGERS,
        COLLISION_GROUPS.CHARACTER
      );

      const swingMultiplier = piece.lastSwingMultiplier || 1;

      const isSingleDoorType = isDoorPiece(piece.type) && getWallSize(piece.type)[0] < 2;

      if (piece.type === BuildingPieceType.WOOD_DOOR_ARCH) {
        const frameDesc = this.meshColliderDesc(getArchedDoorFrame().geometry, colGroup);
        this.physics.createStaticCollider(frameDesc, piece.staticBody);
        const sensor = this.physics.rapier.ColliderDesc.cuboid(0.8, 1.2, 1.3)
          .setSensor(true).setCollisionGroups(sensorColGroup);
        const trigger = this.physics.createStaticCollider(sensor, piece.staticBody);
        (trigger as any).userData = { isDoorSensor: true, pieceId: piece.id };

        const leaf = getArchedDoorPanelCollider().getAttribute('position').array as Float32Array;
        const desc = this.physics.rapier.ColliderDesc.convexHull(leaf)!
          .setFriction(0.6).setCollisionGroups(colGroup);
        if (piece.isOpen) {
          const angle = BuildingManager.DOOR_OPEN_ANGLE * swingMultiplier;
          const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);
          const offset = new THREE.Vector3(-ARCH_DOOR_HINGE_X, 0, 0).applyQuaternion(rotation);
          desc.setRotation(rotation).setTranslation(ARCH_DOOR_HINGE_X + offset.x, 0, offset.z);
        }
        piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
        if (piece.isOpen) NPC_GHOST_COLLIDERS.add(piece.staticCollider.handle);
      } else if (piece.type === BuildingPieceType.GLASS_DOOR_1X3) {
        // Greenhouse door, 3m panel: transom above a 0.86 x 2.25m opening (leaf centre y = -0.355)
        const transomDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.36, WALL_THICKNESS / 2.0)
          .setTranslation(0, 1.14, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(transomDesc, piece.staticBody);
        for (const x of [-0.47, 0.47]) {
          const jamb = this.physics.rapier.ColliderDesc.cuboid(0.03, 1.5, WALL_THICKNESS / 2.0)
            .setTranslation(x, 0, 0)
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          this.physics.createStaticCollider(jamb, piece.staticBody);
        }

        const sensorDesc = this.physics.rapier.ColliderDesc.cuboid(0.8, 1.5, 1.3)
          .setSensor(true)
          .setCollisionGroups(sensorColGroup);
        const sensorCollider = this.physics.createStaticCollider(sensorDesc, piece.staticBody);
        (sensorCollider as any).userData = { isDoorSensor: true, pieceId: piece.id };

        if (piece.isOpen) {
          const rotY = swingMultiplier === 1 ? -Math.PI / 2 : Math.PI / 2;
          const openQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
          const offsetZ = swingMultiplier === 1 ? -0.43 : 0.43;
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.43, 1.12, 0.03)
            .setTranslation(-0.43, -0.355, offsetZ)
            .setRotation({ x: openQuat.x, y: openQuat.y, z: openQuat.z, w: openQuat.w })
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
          NPC_GHOST_COLLIDERS.add(piece.staticCollider.handle);
        } else {
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.43, 1.12, 0.03)
            .setTranslation(0, -0.355, 0)
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
        }
      } else if (isSingleDoorType) {
        // Permanent outer frame colliders (top header, left jamb, right jamb)
        const topHeaderDesc = this.physics.rapier.ColliderDesc.cuboid(0.50, 0.06, WALL_THICKNESS / 2.0)
          .setTranslation(0, 0.94, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(topHeaderDesc, piece.staticBody);

        const leftJambDesc = this.physics.rapier.ColliderDesc.cuboid(0.04, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(-0.46, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(leftJambDesc, piece.staticBody);

        const rightJambDesc = this.physics.rapier.ColliderDesc.cuboid(0.04, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(0.46, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(rightJambDesc, piece.staticBody);

        // Door proximity collision sensor trigger
        const sensorDesc = this.physics.rapier.ColliderDesc.cuboid(0.8, 1.2, 1.3)
          .setSensor(true)
          .setCollisionGroups(sensorColGroup);
        const sensorCollider = this.physics.createStaticCollider(sensorDesc, piece.staticBody);
        (sensorCollider as any).userData = { isDoorSensor: true, pieceId: piece.id };

        // Moving door leaf panel collider
        if (piece.isOpen) {
          const rotY = swingMultiplier === 1 ? -Math.PI / 2 : Math.PI / 2;
          const openQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
          const offsetZ = swingMultiplier === 1 ? -0.42 : 0.42;
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.42, 0.94, 0.03)
            .setTranslation(-0.42, -0.06, offsetZ)
            .setRotation({ x: openQuat.x, y: openQuat.y, z: openQuat.z, w: openQuat.w })
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
          NPC_GHOST_COLLIDERS.add(piece.staticCollider.handle);
        } else {
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.42, 0.94, 0.03)
            .setTranslation(0, -0.06, 0)
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
        }
      } else if (piece.type === BuildingPieceType.DOOR_GRAND_SIDELITES_2X2) {
        // Grand entry door: 2.0m wide unit with stationary sidelites and center swinging door
        const topHeaderDesc = this.physics.rapier.ColliderDesc.cuboid(1.0, 0.06, WALL_THICKNESS / 2.0)
          .setTranslation(0, 0.94, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(topHeaderDesc, piece.staticBody);

        // Stationary left sidelite wall & glass barrier
        const leftSideliteDesc = this.physics.rapier.ColliderDesc.cuboid(0.25, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(-0.75, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(leftSideliteDesc, piece.staticBody);

        // Stationary right sidelite wall & glass barrier
        const rightSideliteDesc = this.physics.rapier.ColliderDesc.cuboid(0.25, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(0.75, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(rightSideliteDesc, piece.staticBody);

        // Proximity sensor trigger for center opening
        const sensorDesc = this.physics.rapier.ColliderDesc.cuboid(1.2, 1.2, 1.3)
          .setSensor(true)
          .setCollisionGroups(sensorColGroup);
        const sensorCollider = this.physics.createStaticCollider(sensorDesc, piece.staticBody);
        (sensorCollider as any).userData = { isDoorSensor: true, pieceId: piece.id };

        // Center door leaf collider (width 0.92, half-extent 0.46)
        if (piece.isOpen) {
          const rotY = swingMultiplier === 1 ? -Math.PI / 2 : Math.PI / 2;
          const openQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
          const offsetZ = swingMultiplier === 1 ? -0.46 : 0.46;
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.46, 0.94, 0.03)
            .setTranslation(-0.46, -0.06, offsetZ)
            .setRotation({ x: openQuat.x, y: openQuat.y, z: openQuat.z, w: openQuat.w })
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
          NPC_GHOST_COLLIDERS.add(piece.staticCollider.handle);
        } else {
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.46, 0.94, 0.03)
            .setTranslation(0, -0.06, 0)
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
        }
      } else if (shapeOf(piece.type) === BuildingPieceType.WOOD_DOOR_DOUBLE) {
        // Permanent outer frame colliders
        const topHeaderDesc = this.physics.rapier.ColliderDesc.cuboid(1.0, 0.06, WALL_THICKNESS / 2.0)
          .setTranslation(0, 0.94, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(topHeaderDesc, piece.staticBody);

        const leftJambDesc = this.physics.rapier.ColliderDesc.cuboid(0.05, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(-0.95, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(leftJambDesc, piece.staticBody);

        const rightJambDesc = this.physics.rapier.ColliderDesc.cuboid(0.05, 0.94, WALL_THICKNESS / 2.0)
          .setTranslation(0.95, -0.06, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(rightJambDesc, piece.staticBody);

        // Door proximity collision sensor trigger
        const sensorDesc = this.physics.rapier.ColliderDesc.cuboid(1.3, 1.2, 1.3)
          .setSensor(true)
          .setCollisionGroups(sensorColGroup);
        const sensorCollider = this.physics.createStaticCollider(sensorDesc, piece.staticBody);
        (sensorCollider as any).userData = { isDoorSensor: true, pieceId: piece.id };

        if (piece.isOpen) {
          const axis = new THREE.Vector3(0, 1, 0);
          const angle = BuildingManager.DOOR_OPEN_ANGLE * swingMultiplier;
          for (const side of [-1, 1]) {
            const rotation = new THREE.Quaternion().setFromAxisAngle(axis, -side * angle);
            const offset = new THREE.Vector3(-side * 0.45, -0.06, 0).applyQuaternion(rotation);
            const desc = this.physics.rapier.ColliderDesc.cuboid(0.45, 0.94, 0.03)
              .setTranslation(side * 0.9 + offset.x, offset.y, offset.z)
              .setRotation(rotation)
              .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
            piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
            NPC_GHOST_COLLIDERS.add(piece.staticCollider.handle);
          }
        } else {
          const desc = this.physics.rapier.ColliderDesc.cuboid(0.90, 0.94, 0.03)
            .setTranslation(0, -0.06, 0)
            .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
          piece.staticCollider = this.physics.createStaticCollider(desc, piece.staticBody);
        }
      }

      if (piece.staticCollider) {
        (piece.staticCollider as any).userData = { pieceId: piece.id, pieceType: piece.type };
      }
    } catch (e) {
      console.warn('[BuildingManager] Error updating door physics collider:', e);
    }
  }

  /**
   * Rebuilds physics colliders for solid walls to accommodate door and window openings,
   * allowing player passage through doorways and clean raycast selection/targeting of placed windows.
   */
  public rebuildWallCollidersAroundPiece(piece: BuiltPiece): void {
    if (isSolidWallPiece(piece.type)) {
      this.rebuildSolidWallCollider(piece);
    } else if (isWindowOrDoorPiece(piece.type)) {
      const radius = getWallHalfWidth(piece.type) + WALL_OPENING_NEIGHBOUR_MARGIN;
      for (const wall of this.getPiecesTouchingRadius(piece.position, radius)) {
        if (isSolidWallPiece(wall.type) && findWallOpenings(wall, [piece]).length) this.rebuildSolidWallCollider(wall);
      }
    }
  }

  private meshColliderDesc(geometry: THREE.BufferGeometry, collisionGroups: number): RAPIER.ColliderDesc {
    const vertices = geometry.getAttribute('position').array as Float32Array;
    const index = geometry.getIndex();
    const indices = index ? new Uint32Array(index.array) : Uint32Array.from({ length: vertices.length / 3 }, (_, i) => i);
    return this.physics.rapier.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES)
      .setFriction(0.6).setCollisionGroups(collisionGroups);
  }

  public rebuildSolidWallCollider(wall: BuiltPiece): void {
    if (!wall || !isSolidWallPiece(wall.type) || !wall.staticBody || !wall.staticBody.isValid()) return;
    if (wall.worldBoundingBox) this.onNavigationChanged?.(wall.worldBoundingBox);

    // Remove existing colliders on the solid wall body
    try {
      const num = wall.staticBody.numColliders();
      for (let i = num - 1; i >= 0; i--) {
        const c = wall.staticBody.collider(i);
        if (c && c.isValid()) {
          this.physics.removeStaticCollider(c, false);
        }
      }
    } catch (e) {
      console.warn('[BuildingManager] Error clearing wall colliders:', e);
    }

    const colGroup = this.physics.packCollisionGroups(COLLISION_GROUPS.ENVIRONMENT, 0xffff);
    const wallHalfW = getWallHalfWidth(wall.type);
    const wallHalfH = getWallHalfHeight(wall.type);
    const nearby = this.getPiecesTouchingRadius(wall.position, wallHalfW + WALL_OPENING_NEIGHBOUR_MARGIN);
    const openings = findWallOpenings(wall, nearby.filter((p) => isWindowOrDoorPiece(p.type)));
    if (openings.some(({ outline }) => outline.vertices.length > 4)) {
      const mesh = new MeshBuffers();
      emitWall(mesh, solveWall(describeWallSeg(wall), []), openings, { edge: 0, faceKey: () => '' });
      wall.staticCollider = undefined;
      if (mesh.indices.length > 0) {
        const inverse = wall.quaternion.clone().invert();
        const vertex = new THREE.Vector3();
        for (let i = 0; i < mesh.positions.length; i += 3) {
          vertex.fromArray(mesh.positions, i).sub(wall.position).applyQuaternion(inverse).toArray(mesh.positions, i);
        }
        const desc = this.physics.rapier.ColliderDesc.trimesh(
          Float32Array.from(mesh.positions), Uint32Array.from(mesh.indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
        ).setFriction(0.6).setCollisionGroups(colGroup);
        wall.staticCollider = this.physics.createStaticCollider(desc, wall.staticBody);
        (wall.staticCollider as any).userData = { pieceId: wall.id, pieceType: wall.type };
      }
      return;
    }

    const overlappingOpenings = openings.map(({ outline }) => ({
      minX: Math.max(-wallHalfW, outline.minX),
      maxX: Math.min(wallHalfW, outline.maxX),
      minY: Math.max(-wallHalfH, outline.minZ - wall.position.y),
      maxY: Math.min(wallHalfH, outline.maxZ - wall.position.y),
    }));

    // If no openings overlap, generate standard full solid wall cuboid
    if (overlappingOpenings.length === 0) {
      const desc = this.physics.rapier.ColliderDesc.cuboid(wallHalfW, wallHalfH, WALL_THICKNESS / 2.0)
        .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
      wall.staticCollider = this.physics.createStaticCollider(desc, wall.staticBody);
      (wall.staticCollider as any).userData = { pieceId: wall.id, pieceType: wall.type };
      return;
    }

    // 2D Exact Interval Grid Partitioning
    // Collect all unique X split coordinates within [-wallHalfW, wallHalfW]
    const rawXSplits = [-wallHalfW, wallHalfW];
    for (const op of overlappingOpenings) {
      rawXSplits.push(op.minX, op.maxX);
    }
    rawXSplits.sort((a, b) => a - b);
    const xSplits: number[] = [];
    for (const x of rawXSplits) {
      if (xSplits.length === 0 || Math.abs(x - xSplits[xSplits.length - 1]) > 0.01) {
        xSplits.push(x);
      }
    }

    // Collect all unique Y split coordinates within [-wallHalfH, wallHalfH]
    const rawYSplits = [-wallHalfH, wallHalfH];
    for (const op of overlappingOpenings) {
      rawYSplits.push(op.minY, op.maxY);
    }
    rawYSplits.sort((a, b) => a - b);
    const ySplits: number[] = [];
    for (const y of rawYSplits) {
      if (ySplits.length === 0 || Math.abs(y - ySplits[ySplits.length - 1]) > 0.01) {
        ySplits.push(y);
      }
    }

    // Determine solidity of each 2D cell
    const numRows = ySplits.length - 1;
    const numCols = xSplits.length - 1;
    const cellSolid: boolean[][] = [];

    for (let j = 0; j < numRows; j++) {
      cellSolid[j] = [];
      const y0 = ySplits[j];
      const y1 = ySplits[j + 1];
      const cy = (y0 + y1) / 2;

      for (let k = 0; k < numCols; k++) {
        const x0 = xSplits[k];
        const x1 = xSplits[k + 1];
        const cx = (x0 + x1) / 2;

        const isInsideOpening = overlappingOpenings.some(
          (op) =>
            cx >= op.minX - 0.005 &&
            cx <= op.maxX + 0.005 &&
            cy >= op.minY - 0.005 &&
            cy <= op.maxY + 0.005
        );

        cellSolid[j][k] = !isInsideOpening && x1 - x0 > 0.01 && y1 - y0 > 0.01;
      }
    }

    // Merge contiguous solid cells horizontally along each row
    interface SolidRect {
      x0: number;
      x1: number;
      y0: number;
      y1: number;
    }
    const solidRects: SolidRect[] = [];

    for (let j = 0; j < numRows; j++) {
      let startK = -1;
      for (let k = 0; k < numCols; k++) {
        if (cellSolid[j][k]) {
          if (startK === -1) startK = k;
        } else {
          if (startK !== -1) {
            solidRects.push({
              x0: xSplits[startK],
              x1: xSplits[k],
              y0: ySplits[j],
              y1: ySplits[j + 1],
            });
            startK = -1;
          }
        }
      }
      if (startK !== -1) {
        solidRects.push({
          x0: xSplits[startK],
          x1: xSplits[numCols],
          y0: ySplits[j],
          y1: ySplits[j + 1],
        });
      }
    }

    // Merge vertically adjacent rectangles with matching horizontal spans
    let merged = true;
    while (merged) {
      merged = false;
      for (let a = 0; a < solidRects.length; a++) {
        for (let b = a + 1; b < solidRects.length; b++) {
          const rA = solidRects[a];
          const rB = solidRects[b];
          if (
            Math.abs(rA.x0 - rB.x0) < 0.005 &&
            Math.abs(rA.x1 - rB.x1) < 0.005 &&
            Math.abs(rA.y1 - rB.y0) < 0.005
          ) {
            rA.y1 = rB.y1;
            solidRects.splice(b, 1);
            merged = true;
            break;
          }
        }
        if (merged) break;
      }
    }

    // Create Rapier colliders for all resulting solid rectangles
    wall.staticCollider = undefined as any;
    for (const r of solidRects) {
      const spanW = r.x1 - r.x0;
      const spanH = r.y1 - r.y0;
      if (spanW < 0.02 || spanH < 0.02) continue;

      const centerX = (r.x0 + r.x1) / 2;
      const centerY = (r.y0 + r.y1) / 2;

      const desc = this.physics.rapier.ColliderDesc.cuboid(spanW / 2, spanH / 2, WALL_THICKNESS / 2.0)
        .setTranslation(centerX, centerY, 0)
        .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
      const c = this.physics.createStaticCollider(desc, wall.staticBody);
      (c as any).userData = { pieceId: wall.id, pieceType: wall.type };

      if (!wall.staticCollider) {
        wall.staticCollider = c;
      }
    }
  }

  /** World points of a straight railing's two ends: its -X end, then its +X end. */
  private railingEnds(piece: BuiltPiece): THREE.Vector3[] {
    const half = BUILDING_PIECES[piece.type].dimensions.x / 2;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(piece.quaternion);
    return [-half, half].map((x) => piece.position.clone().addScaledVector(right, x));
  }

  /**
   * Railings that meet end to end or at a corner share one newel post. The railing with the
   * smallest id among those ending at a joint draws it; the others are given the geometry without
   * that post, so no two posts ever occupy the same place. Re-run for every railing with an end at
   * one of `points` whenever a railing there is placed, moved, turned or demolished.
   */
  private refreshRailingPosts(points: THREE.Vector3[]): void {
    const railings: BuiltPiece[] = [];
    for (const piece of this.pieces.values()) if (isJoinedRailing(piece.type)) railings.push(piece);
    const ends = new Map(railings.map((piece) => [piece, this.railingEnds(piece)]));
    const meets = (a: THREE.Vector3, b: THREE.Vector3) =>
      Math.abs(a.x - b.x) < 0.03 && Math.abs(a.z - b.z) < 0.03 && Math.abs(a.y - b.y) < 0.03;
    for (const piece of railings) {
      const own = ends.get(piece)!;
      if (!own.some((end) => points.some((point) => meets(end, point)))) continue;
      const [start, end] = own.map((joint) => railings.every((other) =>
        other === piece || other.id > piece.id || !ends.get(other)!.some((e) => meets(e, joint))));
      const geometry = getRailingVariantTemplate(piece.type, start, end).geometry;
      const mesh = piece.meshGroup.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh | undefined;
      if (!mesh || mesh.geometry === geometry) continue;
      mesh.geometry = geometry;
      this.staticBatch.markPiece(piece);
    }
  }

  /**
   * Demolishes an existing piece, releasing resources and physics colliders.
   */
  public demolishPiece(id: string, silent = false): boolean {
    const piece = this.pieces.get(id);
    if (!piece) return false;

    this.curtains.remove(piece);
    this.continuousWallSystem.unregisterPiece(piece);

    // 1. Remove from physics
    try {
      if (piece.staticBody && piece.staticBody.isValid()) {
        while (piece.staticBody.numColliders() > 0) {
          this.physics.removeStaticCollider(piece.staticBody.collider(0), true);
        }
        this.physics.removeRigidBody(piece.staticBody);
      } else if (piece.staticCollider && piece.staticCollider.isValid()) {
        this.physics.removeStaticCollider(piece.staticCollider, true);
      }
    } catch (err) {
      console.warn('[BuildingManager] Physics collider removal error:', err);
    }

    // 2. Remove from 3D Scene. Template geometry is shared and stays cached; only procedural roofs
    // own a per-piece geometry, which must be freed here or it stays on the GPU forever.
    piece.meshGroup.removeFromParent();
    if (isProceduralRoofPiece(piece.type)) {
      piece.meshGroup.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
      });
    }

    // 3. Update spatial index & cache
    this.spatialGrid.remove(piece);
    this.largePieces.delete(piece);
    this.liveGreenhouseIds.delete(piece.id);
    this.markGreenhouseDirty(piece.type);
    this.staticBatch.removePiece(piece);
    this.cachedPiecesArray = null;
    this.revision++;
    if (pieceTraits(piece.type)?.kind === 'roof' || piece.type === BuildingPieceType.WOOD_WALL_WINDOW_BAY) this.roofMapRevision++;

    if (!silent) {
      const isWood = piece.type !== BuildingPieceType.STONE_FOUNDATION_2X2;
      audioEngine.at(piece.position, 4).playBuildDemolish();
      this.particleManager?.emitBuildPuff(piece.position, isWood);
    }

    this.pieces.delete(id);
    if (isJoinedRailing(piece.type)) this.refreshRailingPosts(this.railingEnds(piece));
    this.wallPaintingSystem.removePiece(id);

    // Rebuild physics colliders for any solid walls if a door was demolished
    this.rebuildWallCollidersAroundPiece(piece);
    const oldBounds = this.roofBoundsBeforePreview.get(piece) ?? piece.worldBoundingBox;
    if (oldBounds) this.onNavigationChanged?.(oldBounds);

    return true;
  }

  /**
   * Casts a ray from player viewpoint to find the targeted piece for deconstruction or repair.
   * Utilizes Rapier's BVH raycast for hardware-accelerated O(1) detection, with precomputed
   * bounding box fallback without per-frame memory allocation or vertex traversal.
   */
  public findPieceUnderRay(
    rayOrigin: THREE.Vector3,
    rayDirection: THREE.Vector3,
    maxDistance: number = 25.0,
    excludeCollider?: RAPIER.Collider
  ): BuiltPiece | null {
    // 1. Fast Path: Rapier BVH Physics Raycast (< 0.01ms)
    try {
      const buildingRaycastFilter = this.physics.packCollisionGroups(
        COLLISION_GROUPS.ENVIRONMENT | COLLISION_GROUPS.DYNAMIC_PROPS,
        0xffff & ~COLLISION_GROUPS.TRIGGERS & ~COLLISION_GROUPS.CHARACTER
      );
      const rayHit = this.physics.castRay(
        rayOrigin,
        rayDirection,
        maxDistance,
        true,
        undefined,
        buildingRaycastFilter,
        excludeCollider
      );
      if (rayHit) {
        const colliderAny = rayHit.collider as any;
        const body = colliderAny?.parent ? colliderAny.parent() : null;
        const pieceId = (body?.userData as any)?.pieceId || colliderAny?.userData?.pieceId;
        if (pieceId) {
          const hitPiece = this.pieces.get(pieceId);
          if (hitPiece) return hitPiece;
        }
      }
    } catch {
      // Fallback below
    }

    // 2. Fallback Path: Precomputed World Bounding Boxes (Zero Allocations)
    BuildingManager._tempRay.set(rayOrigin, rayDirection);
    let closestPiece: BuiltPiece | null = null;
    let minDistance = maxDistance;

    for (const piece of this.pieces.values()) {
      if (!piece.worldBoundingBox) continue;

      if (BuildingManager._tempRay.intersectBox(piece.worldBoundingBox, BuildingManager._tempHitPoint)) {
        const dist = rayOrigin.distanceTo(BuildingManager._tempHitPoint);
        if (dist < minDistance) {
          minDistance = dist;
          closestPiece = piece;
        }
      }
    }

    return closestPiece;
  }

  /**
   * Creates Rapier physics colliders tailored to the piece's geometry.
   */
  private createColliderForPiece(type: BuildingPieceType, body: RAPIER.RigidBody): RAPIER.Collider {
    const colGroup = this.physics.packCollisionGroups(
      COLLISION_GROUPS.ENVIRONMENT,
      0xffff
    );

    const sensorColGroup = this.physics.packCollisionGroups(
      COLLISION_GROUPS.TRIGGERS,
      COLLISION_GROUPS.CHARACTER
    );

    let colliderDesc: RAPIER.ColliderDesc;

    const flight = stairFlight(type);
    const railing = stairRailing(type);
    if (flight || railing) {
      const points = flight
        ? stairSlopeHull(flight, STAIR_WIDTH, -0.12, 0)
        : stairSlopeHull(railing!, STAIR_RAIL_WIDTH, -0.025, STAIR_RAIL_HEIGHT + 0.0275);
      colliderDesc = this.physics.rapier.ColliderDesc.convexHull(points)!
        .setFriction(0.7)
        .setRestitution(0)
        .setCollisionGroups(colGroup);
      return this.physics.createStaticCollider(colliderDesc, body);
    }

    // Freestanding furniture and the chimney use a single box centred on the visual pivot.
    if (isFurniturePiece(type) || type === BuildingPieceType.ROOF_STONE_CHIMNEY) {
      const size = getPieceMeshTemplate(type).boundingBox.getSize(new THREE.Vector3());
      colliderDesc = this.physics.rapier.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
        .setFriction(0.6)
        .setRestitution(0.0)
        .setCollisionGroups(colGroup);
      return this.physics.createStaticCollider(colliderDesc, body);
    }

    // Glass doorway 1x3: transom header over a walk-through opening, flanked by slim posts
    if (type === BuildingPieceType.GLASS_DOORWAY_1X3) {
      const header = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.3, WALL_THICKNESS / 2.0)
        .setTranslation(0, 1.2, 0)
        .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
      this.physics.createStaticCollider(header, body);
      for (const x of [-0.46, 0.46]) {
        const post = this.physics.rapier.ColliderDesc.cuboid(0.04, 1.2, WALL_THICKNESS / 2.0)
          .setTranslation(x, -0.3, 0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        if (x > 0) return this.physics.createStaticCollider(post, body);
        this.physics.createStaticCollider(post, body);
      }
    }

    if (type === BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_1X2 || type === BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_2X2) {
      return this.physics.createStaticCollider(this.meshColliderDesc(getPieceMeshTemplate(type).geometry, colGroup), body);
    }

    // Glass greenhouse pieces collide exactly like their wooden twins
    switch (shapeOf(type)) {
      case BuildingPieceType.WOOD_FLOOR_2X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.06, HALF_SIZE)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_FLOOR_1X1: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.06, 0.5)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_2X3: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 1.5, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_1X3: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 1.5, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_WINDOW_2X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, HALF_SIZE, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_WINDOW_SINGLE_HUNG:
      case BuildingPieceType.WOOD_WALL_WINDOW_ARCH:
      case BuildingPieceType.WOOD_WALL_WINDOW_PALLADIAN: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, HALF_SIZE, WALL_THICKNESS / 2.0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_WINDOW_BAY: {
        const points = BAY_FOOTPRINT.flatMap(([x, z]) => [x, -0.75, z, x, BAY_EAVE_Y, z]);
        points.push(-BAY_RIDGE_X, 0.75, BAY_FOOTPRINT[0][1], BAY_RIDGE_X, 0.75, BAY_FOOTPRINT[0][1]);
        colliderDesc = this.physics.rapier.ColliderDesc.convexHull(new Float32Array(points))!
          .setFriction(0.6).setRestitution(0).setCollisionGroups(colGroup);
        break;
      }
      case BuildingPieceType.WOOD_WALL_WINDOW_ROUND: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.5, WALL_THICKNESS / 2.0)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_1X2:
      case BuildingPieceType.WOOD_WALL_WINDOW_1X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, HALF_SIZE, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_WINDOW_1X1_5: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.75, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_2X1: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.5, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_1X1: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.5, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_WINDOW_2X4: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 2.0, WALL_THICKNESS / 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_ROOF_26: {
        const roofLength = Math.sqrt(MODULE_SIZE * MODULE_SIZE + 0.9 * 0.9);
        const roofAngle = Math.atan2(0.9, MODULE_SIZE);
        const roofQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -roofAngle);
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.08, roofLength / 2.0)
          .setRotation({ x: roofQuat.x, y: roofQuat.y, z: roofQuat.z, w: roofQuat.w })
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.ROOF_GABLE_2X2:
      case BuildingPieceType.ROOF_HIP_2X2:
      case BuildingPieceType.ROOF_SHED_2X2:
      case BuildingPieceType.ROOF_GAMBREL_2X2:
      case BuildingPieceType.ROOF_MANSARD_2X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.42, HALF_SIZE)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.ROOF_GABLE_2X4:
      case BuildingPieceType.ROOF_HIP_2X4:
      case BuildingPieceType.ROOF_SHED_2X4: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.42, 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.ROOF_GABLE_4X4:
      case BuildingPieceType.ROOF_HIP_4X4:
      case BuildingPieceType.ROOF_SHED_4X4: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(2.0, 0.8, 2.0)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_POLE_2M: {
        colliderDesc = this.physics.rapier.ColliderDesc.cylinder(HALF_SIZE, 0.12)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.CHECKER_PILLAR_1M: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.2, 0.5, 0.2)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.CORNER_RUSTICATED_QUOIN_1M: {
        // Decorative facade element with non-blocking sensor collider
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.15, 0.5, 0.15)
          .setSensor(true)
          .setCollisionGroups(sensorColGroup);
        break;
      }

      case BuildingPieceType.STONE_FOUNDATION_2X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.5, HALF_SIZE)
          .setFriction(0.8)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_WALL_DOORWAY_2X2:
      case BuildingPieceType.WOOD_WALL_DOORWAY_1X2: {
        const [width, height] = getWallSize(type);
        const { halfWidth, top } = doorwayClearance(width, height);
        const headerHalf = (height / 2 - top) / 2;
        const jambHalf = (width / 2 - halfWidth) / 2;
        const postHalf = (top + height / 2) / 2;
        const cuboid = (hw: number, hh: number, x: number, y: number) =>
          this.physics.rapier.ColliderDesc.cuboid(hw, hh, WALL_THICKNESS / 2)
            .setTranslation(x, y, 0).setFriction(0.6).setCollisionGroups(colGroup);
        this.physics.createStaticCollider(cuboid(width / 2, headerHalf, 0, top + headerHalf), body);
        this.physics.createStaticCollider(cuboid(jambHalf, postHalf, -halfWidth - jambHalf, top - postHalf), body);
        return this.physics.createStaticCollider(cuboid(jambHalf, postHalf, halfWidth + jambHalf, top - postHalf), body);
      }

      case BuildingPieceType.WOOD_DOOR_ARCH:
      case BuildingPieceType.WOOD_DOOR_SINGLE:
      case BuildingPieceType.DOOR_WHITE_2PANEL_1X2:
      case BuildingPieceType.DOOR_COTTAGE_WINDOW_1X2:
      case BuildingPieceType.DOOR_COLONIAL_6PANEL_1X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.44, 0.94, 0.04)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_DOOR_DOUBLE:
      case BuildingPieceType.DOOR_GRAND_SIDELITES_2X2: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.9, 0.94, 0.04)
          .setFriction(0.6).setRestitution(0.0).setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_RAILING_2M: {
        // 2m straight railing: width 2.0 (half-extent 1.0), height 0.95 (half-extent 0.475), thickness 0.12 (half-extent 0.06)
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, 0.475, 0.06)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      case BuildingPieceType.WOOD_RAILING_1M:
      case BuildingPieceType.WHITE_DECORATIVE_FENCE_1M: {
        // 1m straight railing / decorative fence: width 1.0 (half-extent 0.5), height 0.95 (half-extent 0.475), thickness 0.12 (half-extent 0.06)
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(0.5, 0.475, 0.06)
          .setFriction(0.6)
          .setRestitution(0.0)
          .setCollisionGroups(colGroup);
        break;
      }

      default: {
        colliderDesc = this.physics.rapier.ColliderDesc.cuboid(HALF_SIZE, HALF_SIZE, HALF_SIZE)
          .setCollisionGroups(colGroup);
      }
    }

    return this.physics.createStaticCollider(colliderDesc, body);
  }

  /**
   * Spawns a starter Norse longhouse foundation and frame at given coordinates.
   */
  public spawnStarterVikingCabin(origin: THREE.Vector3): BuiltPiece[] {
    return this.placeBlueprint(CABIN_FRAME, origin, new THREE.Quaternion());
  }

  public placeBlueprint(
    parts: readonly BlueprintPart[],
    origin: THREE.Vector3,
    rotation: THREE.Quaternion,
    wallPainting?: Record<string, string>,
  ): BuiltPiece[] {
    const transforms = parts.map(part => ({
      ...part,
      position: part.position.clone().applyQuaternion(rotation).add(origin),
      rotation: part.rotation.clone().premultiply(rotation),
    }));
    if (!this.physics.isInitialized() || transforms.some(part => isPieceBelowSurface(part.type, part.position, part.rotation))) return [];

    const placed: BuiltPiece[] = [];
    const ids = new Map<string, string>();
    try {
      for (const part of transforms) {
        const piece = this.placePiece(part.type, part.position, part.rotation, undefined, true);
        if (!piece) break;
        placed.push(piece);
        if (part.id) ids.set(part.id, piece.id);
        if (part.roofConfig) this.updateRoofConfig(piece.id, structuredClone(part.roofConfig));
        if (part.roofStyle) this.setRoofStyle(piece.id, part.roofStyle);
        if (part.roofAtticFinish) this.setRoofAtticFinish(piece.id, part.roofAtticFinish);
        if (part.curtain) this.setWindowCurtain(piece.id, part.curtain);
      }
      if (placed.length === transforms.length) {
        if (wallPainting) this.wallPaintingSystem.applyBlueprintPaint(wallPainting, ids);
        this.continuousWallSystem.confirmPieces(placed);
        return placed;
      }
    } catch (error) {
      console.warn('[BuildingManager] Cabin placement failed:', error);
    }
    for (const piece of placed.reverse()) this.demolishPiece(piece.id, true);
    return [];
  }

  /**
   * Confirmation: bakes all pending walls into the merged wall mesh (mitred corners, holes for
   * windows and doors). Nothing else bakes pending pieces, except painting or cutting into them.
   */
  public confirmWalls(): boolean {
    const success = this.continuousWallSystem.confirm('walls');
    if (success) {
      audioEngine.playBuildSnap();
    }
    return success;
  }

  public confirmFloors(): boolean {
    const success = this.continuousWallSystem.confirm('floors');
    if (success) {
      audioEngine.playBuildSnap();
    }
    return success;
  }

  public confirmFoundations(): boolean {
    const success = this.continuousWallSystem.confirm('foundations');
    if (success) {
      audioEngine.playBuildSnap();
    }
    return success;
  }

  public confirmAll(): boolean {
    const success = this.continuousWallSystem.confirm('all');
    if (success) {
      audioEngine.playBuildSnap();
    }
    return success;
  }

  /** Ground rectangles under roofs (world XZ, without the eave overhang) that rain cannot reach. */
  public getShelterRects(): { x0: number; z0: number; x1: number; z1: number }[] {
    const out: { x0: number; z0: number; x1: number; z1: number }[] = [];
    for (const piece of this.pieces.values()) {
      if (!isProceduralRoofPiece(piece.type) && piece.type !== BuildingPieceType.WOOD_ROOF_26) continue;
      const cfg = piece.roofConfig;
      // A house roof covers its outline only, not the yards in its bounds
      const rects = houseRoofRects(piece, 0);
      if (rects) {
        out.push(...rects);
        continue;
      }
      if (cfg) {
        // The walls' footprint (the overhang drips just outside them)
        const box = new THREE.Box3();
        for (const x of [cfg.minX, cfg.maxX]) {
          for (const z of [cfg.minZ, cfg.maxZ]) {
            box.expandByPoint(new THREE.Vector3(x, 0, z).applyQuaternion(piece.quaternion).add(piece.position));
          }
        }
        out.push({ x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z });
        continue;
      }
      const bb = piece.worldBoundingBox;
      if (!bb) continue;
      const inset = 0.25; // drop the overhang/gutter: drips fall just outside the walls
      out.push({ x0: bb.min.x + inset, z0: bb.min.z + inset, x1: bb.max.x - inset, z1: bb.max.z - inset });
    }
    return out;
  }

  /**
   * Axis-aligned "room" around a light at `p` for the night lighting: starts as the light's range cube
   * and is cut by the nearest wall on each side (along the axis lines through `p`), the floor below and
   * the floor or roof above. The box ends on the walls' inner faces, so light stays inside.
   * Returns null when nothing bounds the light (it then lights its whole sphere).
   */
  public getLightVolume(p: THREE.Vector3, range: number): THREE.Box3 | null {
    const box = new THREE.Box3(
      new THREE.Vector3(p.x - range, p.y - range, p.z - range),
      new THREE.Vector3(p.x + range, p.y + range, p.z + range)
    );
    let cut = false;
    const eps = 0.05;
    for (const piece of this.getPiecesNear(p, range + 5)) {
      const bb = piece.worldBoundingBox;
      if (!bb || isGreenhousePiece(piece.type)) continue; // glass lets the light out
      const type = piece.type;
      const sx = bb.max.x - bb.min.x;
      const sz = bb.max.z - bb.min.z;

      if (isSolidWallPiece(type) || isWindowOrDoorPiece(type)) {
        if (p.y < bb.min.y - 0.1 || p.y > bb.max.y + 0.3) continue;
        // Only walls running along X or Z (a diagonal wall's box is not thin)
        if (sx * 3 < sz) {
          if (p.z < bb.min.z - eps || p.z > bb.max.z + eps) continue;
          if (bb.max.x <= p.x && bb.max.x > box.min.x) { box.min.x = bb.max.x; cut = true; }
          else if (bb.min.x >= p.x && bb.min.x < box.max.x) { box.max.x = bb.min.x; cut = true; }
        } else if (sz * 3 < sx) {
          if (p.x < bb.min.x - eps || p.x > bb.max.x + eps) continue;
          if (bb.max.z <= p.z && bb.max.z > box.min.z) { box.min.z = bb.max.z; cut = true; }
          else if (bb.min.z >= p.z && bb.min.z < box.max.z) { box.max.z = bb.min.z; cut = true; }
        }
        continue;
      }

      const isFloor = isFloorPiece(type) || isFoundationPiece(type);
      const isRoof = isProceduralRoofPiece(type) || type === BuildingPieceType.WOOD_ROOF_26;
      if (!isFloor && !isRoof) continue;
      if (p.x < bb.min.x - eps || p.x > bb.max.x + eps || p.z < bb.min.z - eps || p.z > bb.max.z + eps) continue;
      if (isFloor && bb.max.y <= p.y + 0.05) {
        if (bb.max.y > box.min.y) { box.min.y = bb.max.y; cut = true; }
      } else if (bb.min.y >= p.y - 0.05) {
        // A floor above caps at its underside; a roof at its ridge (its inner slopes stay lit)
        const top = isRoof ? bb.max.y : bb.min.y;
        if (top < box.max.y) { box.max.y = top; cut = true; }
      }
    }
    return cut ? box : null;
  }

  public getUnconfirmedWallCount(): number {
    return this.continuousWallSystem.getUnconfirmedWallCount();
  }

  public getUnconfirmedFloorCount(): number {
    return this.continuousWallSystem.getUnconfirmedFloorCount();
  }

  public getUnconfirmedFoundationCount(): number {
    return this.continuousWallSystem.getUnconfirmedFoundationCount();
  }

  public setNextPieceId(nextId: number): void {
    this.nextPieceId = Math.max(this.nextPieceId, nextId);
  }

  public exportScene(): BuildingSceneExportData {
    return exportBuildingScene(this);
  }

  public downloadSceneJson() {
    return downloadBuildingSceneAsJson(this);
  }

  public importScene(data: BuildingSceneExportData) {
    return importBuildingScene(this, data);
  }

  public clear(): void {
    for (const piece of Array.from(this.pieces.values())) {
      this.demolishPiece(piece.id);
    }
    this.wallPaintingSystem.clearAllCustomizations();
    this.continuousWallSystem.dispose();
    this.houseLod.clear();
  }

  public dispose(): void {
    this.clear();
    this.continuousWallSystem.dispose();
    this.greenhouseBatch.dispose();
    this.staticBatch.dispose();
    this.curtains.dispose();
    this.houseLod.dispose();
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
  }
}

import { noteAudioPrepPressure } from '../audio/AudioPrepQueue';
import type { PestKind } from '../gameplay/Pests';
import type { Shark } from '../gameplay/Shark';
import * as THREE from 'three';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { CharacterController } from '../character/CharacterController';
import { CharacterModel } from '../character/CharacterModel';
import { setHairSheen } from '../character/CharacterHair';
import { setHairWind } from '../character/HairTail';
import { loadFishModels } from '../entities/FishModels';
import { loadCropModels } from '../farming/CropModels';
import { loadCropBillboards } from '../farming/CropBillboards';
import { loadFlowerBillboard, loadFlowerSpeciesBillboards } from '../world/FlowerBillboards';
import { loadFlowerModels, loadFlowerSpecies } from '../world/FlowerModels';
import { FIELD_CELLS } from '../farming/FieldManager';
import { hitchLog } from './HitchLog';
import { onUserSettingsChange, userSettings } from '../config/userSettings';
import {
  loadRenderSettings, normalizeRenderSettings, OUTPUT_COLOR_SPACE, saveRenderSettings, TONE_MAPPING,
  type RenderSettings,
} from '../config/renderSettings';
import { loadTreeModels, setFoliageWeatherWind } from '../world/TreeModels';
import { setSnowCover } from '../world/SnowCover';
import { currentSeason, type Season } from '../world/Seasons';
import { ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { DebugRenderer } from '../physics/DebugRenderer';
import { InputManager } from '../input/InputManager';
import { ParticleManager } from '../particles/ParticleManager';
import { WaterEffects } from '../scene/WaterEffects';
import { SunFlare } from '../scene/SunFlare';
import { WaterParticleSystem } from '../particles/WaterParticleSystem';
import { UnderwaterParticles } from '../particles/UnderwaterParticles';
import { BuildingManager } from '../building/BuildingManager';
import { PreviewGhostRenderer } from '../building/PreviewGhostRenderer';
import { patchCutawayMaterials, updateCutaway } from '../building/BuildCutaway';
import { BuildingPieceType, type BuildingTelemetry } from '../building/types/BuildingTypes';
import { InventoryManager } from '../inventory/InventoryManager';
import { FarmingManager } from '../farming/FarmingManager';
import { FarmInteractionPrompt } from '../farming/types/FarmingTypes';
import { ForestZone } from '../forest/ForestZone';
import { FURNITURE_LIGHTS, FURNITURE_MATERIALS } from '../building/furniture/FurnitureCatalog';
import { FIREPLACE_FLAME, FIREPLACE_LIGHT } from '../building/config/meshes/FireplaceGeometry';
import { keepOwnMaterial } from '../building/TextureArrayMaterials';
import type { ExtraLight } from '../world/NightLighting';
import { RoofGarlands } from '../building/RoofGarlands';
import { RoofDrips } from '../building/RoofDrips';
import { updateRoofRunoff } from '../building/RoofRunoff';
import { CoastAudio, CoastState } from '../audio/CoastAudio';
import { AmbientAudio, FIRE_EARSHOT } from '../audio/AmbientAudio';
import { FrogAudio, FrogState } from '../audio/FrogAudio';
import { DripAudio, DripTree } from '../audio/DripAudio';
import type { DripSurface } from '../audio/DripSynth';
import { coastRadius } from '../world/IslandGenerator';
import { audioEngine } from '../audio/AudioEngine';
import { music, type MusicWorldState } from '../audio/music/MusicDirector';
import { caveAudio } from '../audio/CaveAudio';
import { FootstepAudio, FootSurface } from '../audio/Footsteps';
import { WheatRustle } from '../audio/WheatRustle';
import { isIceTile, TerrainTileType } from '../terrain/types/TerrainTypes';
import { isSnowFreePaving } from '../terrain/PavingRules';
import type RAPIER from '@dimforge/rapier3d-compat';

const WHITE_MIST = new THREE.Color(0.92, 0.95, 1);

/** Villagers' footsteps are only played this close to the listener (m). */
const NPC_STEP_RANGE = 26;

/** Painted terrain tile -> footstep recipe. */
const TILE_SURFACE: Record<TerrainTileType, FootSurface> = {
  [TerrainTileType.GRASS]: 'grass',
  [TerrainTileType.DIRT_ROAD]: 'dirt',
  [TerrainTileType.ASPHALT_ROAD]: 'asphalt',
  [TerrainTileType.STONE_COBBLE]: 'asphalt',
  [TerrainTileType.SIDEWALK_PAVERS]: 'asphalt',
  [TerrainTileType.CLINKER_HERRINGBONE]: 'asphalt',
  [TerrainTileType.GRANITE_SETTS]: 'asphalt',
  [TerrainTileType.SANDSTONE_FLAGSTONE]: 'asphalt',
  [TerrainTileType.LIMESTONE_PAVERS]: 'asphalt',
  [TerrainTileType.SAND_BEACH]: 'sand',
  [TerrainTileType.SNOW]: 'snow',
  [TerrainTileType.FALLEN_LEAVES]: 'leaves',
  [TerrainTileType.DRY_GRASS]: 'grass',
  [TerrainTileType.BIRCH_GRASS]: 'grass',
  [TerrainTileType.FLOWER_GRASS]: 'grass',
  [TerrainTileType.GRAVEL]: 'gravel',
  [TerrainTileType.ICE]: 'ice',
  [TerrainTileType.LAKE_ICE]: 'ice',
  [TerrainTileType.MUD]: 'mud',
  [TerrainTileType.PUDDLE]: 'mud', // 'water' while the puddle holds water (surfaceUnder)
};

/** Walking speed on soft ground (share of the usual): mud drags at the boots, puddles a little. */
const GROUND_SPEED: Partial<Record<TerrainTileType, number>> = {
  [TerrainTileType.MUD]: 0.6,
  [TerrainTileType.PUDDLE]: 0.8,
};
/** Seconds of heavy rain to fill puddles; clear weather dries them in one minute. */
const PUDDLE_FILL_TIME = 45;
const PUDDLE_DRY_TIME = 60;

/** Floor paint (building) -> footstep recipe; unpainted floors are wooden planks. */
function floorSurface(wallpaperId: string): FootSurface {
  if (/carpet|rug/.test(wallpaperId)) return 'carpet';
  if (/marble|mosaic|tile/.test(wallpaperId)) return 'tile';
  if (/flagstone|cotto|stone|brick|concrete|cobble/.test(wallpaperId)) return 'stone';
  return 'wood';
}
import { PrecipitationOcclusion } from '../world/PrecipitationOcclusion';
import { IndoorProbe } from '../world/IndoorProbe';
import { NPCAgent } from '../npc/NPCAgent';
import { MAX_WORKERS } from '../npc/WorkerManager';
import { NpcInstancedRenderer } from '../npc/NpcInstancedRenderer';
import { workerDrawDistanceSq } from '../npc/WorkerDrawDistance';
import type { WorkerRole } from '../npc/TaskBoard';
import { createFarmSettlement } from '../npc/FarmSettlement';
import type { GridNavigator } from '../navigation/GridNavigator';
import type { RoadGraph } from '../navigation/RoadGraph';
import { RoadGraphDebug } from '../navigation/RoadGraphDebug';
import { NpcRouteTester } from '../navigation/NpcRouteTester';
import { t } from '../i18n/i18n';
import { PropTreeField } from '../gathering/PropTreeField';
import { AppleOrchard } from '../gathering/AppleOrchard';
import { FlowerBeds } from '../gathering/FlowerBeds';
import { TreeNursery } from '../gathering/TreeNursery';
import { GroundAim } from '../gathering/GroundAim';
import { loadAppleModels } from '../world/AppleTreeModel';
import { BushSway, FLOWER_SWAY_OPTIONS, HEDGE_SWAY_OPTIONS } from '../world/BushSway';
import { FallingLeaves } from '../particles/FallingLeaves';
import { RockField } from '../gathering/RockField';
import { GATHERING_CONFIG, ROCK_SPOTS, TREE_SPOTS } from '../gathering/GatheringConfig';
import { GatherPrompt } from '../character/abilities/GatheringAbility';
import { ConsoleLogEntry } from '../components/ConsoleFooter';
import type { RideKind } from '../components/promptStore';
import { VehicleController } from '../vehicle/VehicleController';
import { disposeVehicleAsset, loadVehicleAsset } from '../vehicle/VehicleAsset';
import { MopedController } from '../vehicle/MopedController';
import { disposeMopedAsset, loadMopedAsset } from '../vehicle/MopedAsset';
import { BoatController } from '../vehicle/BoatController';
import { CargoHarbor } from '../vehicle/CargoHarbor';
import { disposeCargoShipAsset, loadCargoShipAsset } from '../vehicle/CargoShipModel';
import { BulldozerController } from '../vehicle/BulldozerController';
import { createBulldozerClearing } from '../vehicle/BulldozerClearing';
import { getIslandSites } from '../world/IslandSites';
import { WildlifeSystem } from '../wildlife/WildlifeSystem';
import { StaticShadows } from '../world/StaticShadows';
import { updatePlayerShadow } from '../character/PlayerShadow';
import { InteriorLighting, interiorSettings } from '../world/InteriorLighting';
import { GrassField } from '../world/GrassField';
import { LightningStrikes } from '../world/Lightning';
import { fireFx } from '../world/FlameField';
import { TerrainSystem } from '../world/TerrainSystem';
import { SkateTrails } from '../world/SkateTrails';
import { WaterSystem } from '../world/WaterSystem';
import { emitWaterRipple, setRippleCamera, setWaterBody } from '../scene/WaterDetails';
import { waterRippleSim } from '../scene/WaterRippleSim';
import { duckweedSim, DUCKWEED_BOAT_SLOT } from '../scene/DuckweedSim';
import { updatePickGlow } from '../world/PickGlow';
import { updateCloudShadows } from '../world/CloudShadows';
import { LightShafts } from '../world/LightShafts';
import { RiverSystem } from '../world/rivers/RiverSystem';
import { BridgeSystem } from '../world/BridgeSystem';
import { riverWorld } from '../world/rivers/RiverWorld';
import { WeatherSystem } from '../world/WeatherSystem';
import { HEDGE_TYPE } from '../world/Hedge';
import { PropSystem, PropInstance, PROP_GLOW_MATERIALS } from '../world/PropSystem';
import { NightLighting, installGlobalNightLights, setGroundMist } from '../world/NightLighting';
import { BuildingNightLightBaker } from '../building/GarlandFacadeLight';
import { SaveSystem, AUTOSAVE_SLOT } from '../world/SaveSystem';
import { setAlgaeDaylight } from '../world/AlgaeChains';
import { setWebLight } from '../world/SpiderWebs';
import { setGlassLight, setGlassNight } from '../scene/GlassMatcap';
import { updateGlassFrost } from '../scene/GlassFrost';
import { updateGlassRain } from '../scene/GlassRain';
import { WindowGlow } from '../building/WindowGlow';
import { setCurtainDaylight } from '../building/CurtainLighting';
import { interactionFocus } from '../gameplay/InteractionFocus';
import { uiScreens } from '../ui/UiScreens';
import { farmPromptActionable } from '../character/abilities/FarmingAbility';
import { VIEW_DISTANCE, WORLD_HALF, WORLD_SIZE, isMobileDevice, worldSettings } from '../world/WorldSettings';
import { GameplayManager, GameplayHudState, GameplayPrompt } from '../gameplay/GameplayManager';
import { lockOnSettings } from '../gameplay/LockOn';
import { hitFx } from '../gameplay/HitFeedback';
import { EditorController } from '../editor/EditorController';
import { ExplorationManager } from '../explore/ExplorationManager';

export const SPAWN_POSITION = new THREE.Vector3(0, 2.0, 5.0);

/** Developer tools are available in dev builds, or in production with `?dev` in the URL. */
export const DEV_TOOLS_ENABLED =
  import.meta.env.DEV || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('dev'));

export type EngineMode = 'play' | 'editor';

export interface DevStats {
  fps: number;
  frameMs: number;
  frameMsP95: number;
  physicsMs: number;
  physicsBodies: number | null;
  physicsColliders: number | null;
  caveChunks: number;
  caveBuilding: boolean;
  caveCollidersReady: boolean;
  shaderPrewarmMs: number;
  shaderPrewarmPrograms: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  heapMb: number | null;
  props: number;
  pieces: number;
}

export type LoadingStage = 'physics' | 'terrain' | 'world' | 'models' | 'shaders' | 'scene';

/**
 * Bridge from the simulation loop to the React UI.
 * All callbacks are throttled by the engine; none of them run every frame.
 */
export interface GameEngineCallbacks {
  onLoadingStage(stage: LoadingStage): void;
  onReady(): void;
  onError(message: string): void;
  onLog(type: ConsoleLogEntry['type'], message: string): void;
  onStats(fps: number, physicsTimeMs: number): void;
  onBuildingTelemetry(telemetry: BuildingTelemetry): void;
  onFarmingPrompt(prompt: FarmInteractionPrompt | null): void;
  onGatherPrompt(prompt: GatherPrompt | null): void;
  onGameplayPrompt(prompt: GameplayPrompt | null): void;
  /** Items just added to the backpack by chopping or mining. */
  onResourcesGathered(items: { itemId: string; amount: number }[]): void;
  onWireframeToggled(enabled: boolean): void;
  /** `undefined` toggles, `false` closes (Escape). */
  onInventoryHotkey(open?: boolean): void;
  /** `undefined` toggles the island map, `false` closes it. */
  onMapHotkey(open?: boolean): void;
  onVehicleMenuHotkey(open?: boolean): void;
  /** Every frame: the vehicle being driven, and the one the interact button would get into. */
  onRide(current: RideKind | null, near: RideKind | null): void;
  /** Escape with nothing else to close: toggle the pause menu. */
  onPauseHotkey(): void;
  onGameplayHud(state: GameplayHudState): void;
  onNotify(text: string, type?: 'success' | 'info' | 'warning'): void;
  onModeChange(mode: EngineMode): void;
  onEditorChanged(): void;
  onDevStats(stats: DevStats): void;
}

export type VehicleChoice = 'zaz' | 'moped' | 'boat' | 'bulldozer';

/** Systems that only exist after the async Rapier initialization succeeded. */
export interface GameWorld {
  physics: PhysicsWorld;
  character: CharacterController;
  debugRenderer: DebugRenderer;
  npcNavigation: GridNavigator;
  npcRoads: RoadGraph;
  npcRoadDebug: RoadGraphDebug;
  npcRouteTester: NpcRouteTester | null;
  terrain: TerrainSystem;
  water: WaterSystem;
  rivers: RiverSystem;
  bridges: BridgeSystem;
  weather: WeatherSystem;
  props: PropSystem;
  nightLighting: NightLighting;
  inventoryManager: InventoryManager;
  farmingManager: FarmingManager;
  forest: ForestZone;
  propTrees: PropTreeField;
  orchard: AppleOrchard;
  nursery: TreeNursery;
  bushSway: BushSway;
  hedgeSway: BushSway;
  flowerSway: BushSway;
  fallingLeaves: FallingLeaves;
  rocks: RockField;
  particleManager: ParticleManager;
  skateTrails: SkateTrails;
  vehicle: VehicleController;
  moped: MopedController;
  boat: BoatController;
  harbor: CargoHarbor;
  bulldozer: BulldozerController;
  wildlife: WildlifeSystem;
  shadows: StaticShadows;
  interiors: InteriorLighting;
  windowGlow: WindowGlow;
  grass: GrassField;
  lightning: LightningStrikes;
  exploration: ExplorationManager;
  gameplay: GameplayManager;
  editor: EditorController;
  saves: SaveSystem;
}

/**
 * Owns the Three.js renderer, Rapier physics and every gameplay system,
 * and runs the main simulation & render loop outside of React.
 */
/** Structural equality for small plain HUD objects (no strings built, unlike a JSON.stringify compare). */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  if (ka.length !== Object.keys(b as object).length) return false;
  for (const k of ka) {
    if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

export class GameEngine {
  public readonly camera: ThirdPersonCamera;
  public readonly input: InputManager;
  public world: GameWorld | null = null;
  private vehicleResource: VehicleController | null = null;
  private readonly stepWorldPhysics = (dt: number): void => {
    const w = this.world;
    if (!w) return;
    w.orchard.applyWaterPhysics(dt);
    w.vehicle.step(dt, this.mode === 'play');
    w.bulldozer.step(dt);
  };
  public mode: EngineMode = 'play';

  private readonly scene = new THREE.Scene();
  private readonly npcRenderer = new NpcInstancedRenderer(this.scene, MAX_WORKERS + 1);

  public getEditorScene(): THREE.Scene {
    return this.scene;
  }
  private readonly renderer: THREE.WebGLRenderer;
  private readonly physics = new PhysicsWorld();
  private readonly resizeObserver: ResizeObserver;
  private animationFrameId = 0;
  private isDisposed = false;
  private isReady = false;
  /** Cancels asynchronous startup work when the React host unmounts the engine. */
  private readonly initAbortController = new AbortController();
  private keyG = false;
  public readonly ambient = new AmbientAudio();
  /** Surf and gulls along the shores. */
  private readonly coast = new CoastAudio();
  private coastState: CoastState | null = null;
  /** Night frog chorus on ponds and lakes. */
  private readonly frogs = new FrogAudio();
  private frogState: FrogState | null = null;
  private readonly frogFlow = { x: 0, z: 0 };
  /** Water drops from eaves and wet trees. */
  private readonly drips = new DripAudio();
  private readonly dripTrees: DripTree[] = [];
  private dripTreeTimer = 0;
  /** Reused every frame (no per-frame garbage). */
  private readonly musicState: MusicWorldState = {
    timeOfDay: 12, night: 0, weather: 'clear', rain: 0, inCave: false, underwater: false, sleeping: false, fishing: false, shore: Infinity, threat: 0,
  };
  /** Fake god rays while the camera is under water. */
  private lightShafts: LightShafts | null = null;
  private underwaterParticles: UnderwaterParticles | null = null;
  private readonly footsteps = new FootstepAudio();
  private readonly mistColor = new THREE.Color();
  private readonly wheatRustle = new WheatRustle();
  private prevSwimming = false;
  private prevVelY = 0;
  private fireAudioTimer = 0;
  private landTimer = 0;
  /** Pause menu open: no simulation, no rendering (the last frame stays on the canvas). */
  private paused = false;
  /** Draw one frame while paused (after a resize the canvas is cleared). */
  private pausedRedraw = false;
  private readonly stopWatchingGraphicsQuality: () => void;
  private renderSettings = loadRenderSettings();
  private roofGarlands: RoofGarlands | null = null;
  private buildingNightLight: BuildingNightLightBaker | null = null;
  private roofDrips: RoofDrips | null = null;
  private readonly sunFlare: SunFlare;
  private renderSettingsSaveTimer: number | undefined;
  /** 1 on land, fading to 0 when the player is far out at sea (no crickets there). */
  private landNear = 1;
  private portalId = '';
  private readonly portalPerches: THREE.Vector3[] = [];
  private readonly portalPoint = new THREE.Vector3();
  private perchTimer = 0;
  /** Tree tops around the listener that birds sing from (rebuilt once a second). */
  private readonly birdPerches: THREE.Vector3[] = [];
  /** 0..1 how much forest is around the player (number of trees within earshot). */
  private forestNear = 0;
  private nearestFire: THREE.Vector3 | null = null;
  private waterTimer = 0;
  /** Where the river sound is aimed: glides after the nearest point on the river. */
  private readonly riverTarget = new THREE.Vector3();
  private readonly riverSoundPos = new THREE.Vector3();
  private riverLoud = 0;
  private readonly hairShelterPoint = new THREE.Vector3();
  /** Heads under water or under a roof are out of the wind (the roof test expects a point near the feet). */
  private readonly hairSheltered = (head: THREE.Vector3): boolean => {
    const world = this.world;
    if (!world || head.y < worldSettings.waterLevel) return true;
    this.hairShelterPoint.copy(head).y -= 1;
    return world.weather.isSheltered(this.hairShelterPoint);
  };
  private riverSound: { position: THREE.Vector3; loud: number } | null = null;
  private readonly fallSounds: import('../world/rivers/RiverSystem').FallSound[] = [];
  private readonly listenerPos = new THREE.Vector3();
  private readonly indoorProbe = new IndoorProbe();
  private readonly npcFeet = new THREE.Vector3();

  // Adaptive resolution: drops the pixel ratio when frames run long, restores it when there is headroom
  private lastFarmPrompt = '';
  /** Reused for the field-wheat pushers so the frame loop doesn't allocate. */
  private readonly pushTmp = new THREE.Vector3();
  /** Passes one body to both the algae and the water lilies (made on the first frame). */
  private chainPushers: { addPusher(x: number, y: number, z: number, r: number, h: number): void } | null = null;
  /** Scratch list: the sharks parting the algae this frame. */
  private readonly sharkTmp: Shark[] = [];
  private lastGatherPrompt: unknown = null;
  private lastPlayPrompt: GameplayPrompt | null = null;
  private readonly glowClump = { x: 0, z: 0, half: 0 };
  private readonly glowField = { x: 0, z: 0, half: 0 };

  private updatePickGlowTargets(dt: number, editing: boolean): void {
    const w = this.world;
    if (!w || editing) {
      updatePickGlow(dt, null, null);
      return;
    }
    // The clump only while it still stands (it may have just been picked)
    const c = interactionFocus.allows('play') && w.gameplay.prompt?.action === 'flowers' ? w.gameplay.flowerTarget : null;
    const clump = c && w.props.get(c.id) === c ? this.glowClump : null;
    if (clump && c) {
      clump.x = c.position.x;
      clump.z = c.position.z;
    }
    const fp = w.character.farmingAbility?.currentPrompt;
    const f = fp?.canHarvest && fp.isField ? w.farmingManager.fields.get(fp.plotId) : null;
    const field = f ? this.glowField : null;
    if (field && f) {
      field.x = f.center.x;
      field.z = f.center.z;
      // The field's own square (neighbouring fields can touch it, so no margin)
      field.half = FIELD_CELLS / 2 + 0.02;
    }
    updatePickGlow(dt, clump, field);
  }

  private readonly isMobile = isMobileDevice();
  private maxPixelRatio = 1;
  private minPixelRatio = 0.75;
  private perfWindowMs = 0;
  private perfWindowFrames = 0;
  private perfSlowWindows = 0;
  private perfFastWindows = 0;
  private lastPixelRatioRaise = -Infinity;
  /** A pixel ratio that just proved too slow can't be returned to until this time. */
  private pixelRatioCeiling = Infinity;
  private pixelRatioCeilingUntil = 0;
  private resolutionProbe: { ratio: number; fps: number } | null = null;
  private resolutionProbeRetryAt = 0;

  constructor(private readonly container: HTMLElement, private readonly callbacks: GameEngineCallbacks) {
    this.scene.onBeforeRender = (_renderer, _scene, camera) => {
      const gameplay = this.world?.gameplay;
      if (gameplay) this.npcRenderer.prepare(
        camera, gameplay.companion?.model, gameplay.workers?.workers,
        workerDrawDistanceSq(userSettings.graphicsQuality === 'performance'),
      );
    };
    this.scene.onAfterRender = () => this.npcRenderer.finish();
    // Dev: the hitch logger notes every push into React (each one is a commit after the frame)
    if (import.meta.env.DEV) {
      const cb = callbacks as unknown as Record<string, unknown>;
      for (const k of Object.keys(cb)) {
        const fn = cb[k];
        if (typeof fn !== 'function' || k === 'onStats') continue;
        cb[k] = (...args: unknown[]) => {
          hitchLog.react();
          return (fn as (...a: unknown[]) => unknown)(...args);
        };
      }
    }
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const isMobile = this.isMobile;
    // Must run before any material compiles so every lit shader gets the night light loop
    installGlobalNightLights();
    // MSAA on top of a high-DPI backbuffer is wasted fill-rate; HiDPI screens are sharp enough without it
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isMobile && window.devicePixelRatio < 1.5,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setSize(width, height);
    this.maxPixelRatio = isMobile
      ? Math.min(window.devicePixelRatio, userSettings.graphicsQuality === 'performance' ? 1.0 : 1.5)
      : Math.min(window.devicePixelRatio, 1.5);
    this.minPixelRatio = isMobile ? 0.7 : 0.75;
    this.renderer.setPixelRatio(this.maxPixelRatio);
    this.renderer.shadowMap.enabled = false;
    this.applyRenderSettings();
    this.sunFlare = new SunFlare(this.renderer, this.scene);
    container.appendChild(this.renderer.domElement);

    this.camera = new ThirdPersonCamera(width / height);
    this.camera.camera.far = VIEW_DISTANCE; // distance fog hides the rest of the island and the sea
    this.camera.camera.updateProjectionMatrix();
    this.input = new InputManager(container);

    window.addEventListener('resize', this.handleResize);
    this.resizeObserver = new ResizeObserver(this.handleResize);
    this.resizeObserver.observe(container);
    let graphicsQuality = userSettings.graphicsQuality;
    setHairSheen(graphicsQuality !== 'performance');
    this.stopWatchingGraphicsQuality = onUserSettingsChange(() => {
      if (graphicsQuality === userSettings.graphicsQuality) return;
      graphicsQuality = userSettings.graphicsQuality;
      setHairSheen(graphicsQuality !== 'performance');
      if (this.isMobile) {
        this.maxPixelRatio = Math.min(window.devicePixelRatio, graphicsQuality === 'performance' ? 1.0 : 1.5);
        this.pixelRatioCeiling = this.maxPixelRatio;
        this.renderer.setPixelRatio(Math.min(this.renderer.getPixelRatio(), this.maxPixelRatio));
      }
      const world = this.world;
      if (graphicsQuality === 'performance') world?.farmingManager.fields.resetCropBending();
      if (world && this.paused && graphicsQuality === 'standard') {
        world.grass.update(0, this.camera.camera, world.weather.sound.wind);
      } else {
        world?.grass.syncVisibility();
      }
      this.resetResolutionProbe();
      if (this.paused) this.pausedRedraw = true;
    });

    this.init();
  }

  public dispose(): void {
    if (this.isDisposed) return;
    this.saveProgress();
    this.flushRenderSettings();
    this.isDisposed = true;
    this.initAbortController.abort();
    cancelAnimationFrame(this.animationFrameId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('resize', this.handleResize);
    this.resizeObserver.disconnect();
    this.stopWatchingGraphicsQuality();
    this.input.dispose();
    this.roofGarlands?.dispose();
    this.roofGarlands = null;
    this.buildingNightLight?.dispose();
    this.buildingNightLight = null;
    this.roofDrips?.dispose();
    this.roofDrips = null;
    this.world?.editor.dispose();
    this.world?.props.pineGarlands.dispose();
    this.world?.gameplay.npcVoice.clear();
    this.world?.bridges.dispose();
    this.vehicleResource?.dispose();
    this.vehicleResource = null;
    this.world?.moped.model.dispose();
    this.world?.harbor.dispose();
    this.world?.bulldozer.dispose();
    this.world?.props.disposeGeneratedRocks();
    this.world?.debugRenderer.dispose();
    this.world?.npcRoadDebug.dispose();
    this.world?.npcRouteTester?.dispose();
    this.npcRenderer.dispose();
    this.world?.character.buildAbility?.cleanup();
    this.world?.character.swimAbility?.waterParticles?.dispose();
    this.world?.skateTrails.dispose();
    this.footsteps.stopSkating(true);
    this.underwaterParticles?.dispose();
    // Cave network: GPU buffers, colliders, the generator worker if still running, its sounds
    this.world?.exploration.dispose();
    this.world?.water.dispose();
    waterRippleSim.dispose();
    caveAudio.dispose();
    this.wheatRustle.dispose();
    this.physics.dispose();
    this.sunFlare.dispose();
    this.renderer.dispose();
    this.renderer.domElement.parentElement?.removeChild(this.renderer.domElement);
  }

  private readonly headingDir = new THREE.Vector3();

  /** Camera compass bearing in radians: 0 = north (-Z), PI/2 = east (+X). */
  public getHeading = (): number => {
    const d = this.camera.camera.getWorldDirection(this.headingDir);
    return Math.atan2(d.x, -d.z);
  };

  /** Toggles Rapier collider wireframe rendering and returns the new state. */
  public toggleWireframe(): boolean {
    return this.world?.debugRenderer.toggle() ?? false;
  }

  public get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Pause menu: back to the bed the player last slept in (if it still stands), otherwise to the
   * starting point. Works from a vehicle and from the caves; the doorway fade covers the jump.
   */
  public respawnPlayer(): void {
    const w = this.world;
    if (!w || this.mode !== 'play' || w.gameplay.sleeping) return;
    const spawn = SPAWN_POSITION.clone();
    spawn.y = Math.max(w.terrain.getHeight(spawn.x, spawn.z), worldSettings.waterLevel) + 1.5;
    const { pos, atBed } = w.gameplay.respawnTarget(spawn);
    for (const ride of [w.vehicle, w.moped, w.boat, w.bulldozer]) if (ride.isPlayerInside) ride.exit(w.character, this.camera);
    if (w.gameplay.fishing.busy) w.gameplay.fishing.cancel();
    w.gameplay.openPanel(null);
    w.exploration.teleport(w.character, this.camera, pos, () => this.callbacks.onNotify(t(atBed ? 'respawn.bed' : 'respawn.spawn'), 'info'));
  }

  /** Fast-travel helper for the developer scenario panel; uses the normal doorway fade and cave exit path. */
  public devTeleportToSite(siteId: string): boolean {
    const w = this.world;
    const site = w?.exploration.sites.find((entry) => entry.id === siteId);
    if (!w || !site || this.mode !== 'editor') return false;
    const pos = new THREE.Vector3(site.x, site.y + 1.5, site.z);
    w.exploration.teleport(w.character, this.camera, pos);
    return true;
  }

  /**
   * Editor shortcut: drops the player on the ground right under the fly camera and returns to play.
   * 'offIsland' when the camera is over the cave pocket, 'cancelled' if the switch to play was refused.
   */
  public playFromEditorCamera(): 'ok' | 'offIsland' | 'cancelled' {
    const w = this.world;
    if (!w || this.mode !== 'editor') return 'cancelled';
    const cam = this.camera.camera.position;
    // The cave pocket lies far beyond the island; only surface spots are valid here
    if (Math.abs(cam.x) >= 400 || Math.abs(cam.z) >= 400) return 'offIsland';
    const pos = new THREE.Vector3(cam.x, 0, cam.z);
    pos.y = Math.max(w.terrain.getHeight(pos.x, pos.z), worldSettings.waterLevel) + 1.5;
    this.setMode('play');
    if ((this.mode as EngineMode) !== 'play') return 'cancelled';
    for (const ride of [w.vehicle, w.moped, w.boat, w.bulldozer]) if (ride.isPlayerInside) ride.exit(w.character, this.camera);
    if (w.gameplay.fishing.busy) w.gameplay.fishing.cancel();
    w.exploration.teleport(w.character, this.camera, pos);
    return 'ok';
  }

  public getRenderSettings(): Readonly<RenderSettings> {
    return this.renderSettings;
  }

  public setRenderSettings(patch: Partial<RenderSettings>): void {
    const current = this.renderSettings;
    const next = normalizeRenderSettings(patch, current);
    if (current.toneMapping === next.toneMapping && current.exposure === next.exposure &&
        current.outputColorSpace === next.outputColorSpace &&
        current.roofGarlands === next.roofGarlands) return;

    this.renderSettings = next;
    this.applyRenderSettings();
    if (this.paused) this.pausedRedraw = true;

    // Keep synchronous storage writes out of slider drags.
    window.clearTimeout(this.renderSettingsSaveTimer);
    this.renderSettingsSaveTimer = window.setTimeout(this.flushRenderSettings, 250);
  }

  private applyRenderSettings(): void {
    const { toneMapping, exposure, outputColorSpace } = this.renderSettings;
    this.renderer.toneMapping = TONE_MAPPING[toneMapping];
    this.renderer.toneMappingExposure = exposure;
    const output = OUTPUT_COLOR_SPACE[outputColorSpace];
    if (this.renderer.outputColorSpace !== output) this.renderer.outputColorSpace = output;
  }

  private updateRoofGarlands(w: GameWorld, camera: THREE.Camera, dt: number): void {
    if (!this.renderSettings.roofGarlands) {
      if (this.roofGarlands) {
        this.roofGarlands.dispose();
        this.roofGarlands = null;
        w.nightLighting.setRoofGarlandLights();
      }
      return;
    }
    const buildings = w.character.buildAbility?.buildingManager;
    if (!buildings) return;
    this.roofGarlands ??= new RoofGarlands(this.scene, buildings, this.isMobile);
    const inCave = w.exploration.inCave !== null;
    this.roofGarlands.update(dt, camera, w.weather.nightFactor, this.renderer.domElement.height, inCave);
    w.nightLighting.setRoofGarlandLights(inCave ? undefined : this.roofGarlands.lights);
  }

  private updatePineGarlands(w: GameWorld, dt: number): void {
    w.props.updatePineGarlands(dt, w.weather.nightFactor, w.exploration.inCave === null);
  }

  private updateBuildingNightLight(w: GameWorld): void {
    const buildings = w.character.buildAbility?.buildingManager;
    if (!buildings) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.buildingNightLight ??= new BuildingNightLightBaker(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE));
    this.buildingNightLight.update(
      buildings, w.nightLighting.facadeLamps, w.exploration.inCave ? 0 : w.weather.nightFactor,
      this.roofGarlands?.facadeBulbs,
    );
  }

  private flushRenderSettings = (): void => {
    if (this.renderSettingsSaveTimer === undefined) return;
    window.clearTimeout(this.renderSettingsSaveTimer);
    this.renderSettingsSaveTimer = undefined;
    saveRenderSettings(this.renderSettings);
  };

  public setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.resetResolutionProbe();
    this.lastFpsUpdate = performance.now();
    this.frameCount = this.frameMsAccum = 0;
    audioEngine.setPaused(paused);
    if (paused) {
      this.world?.gameplay.npcVoice.clear();
      this.saveProgress();
    }
    // Do not let the paused time arrive as one big step
    this.clock.getDelta();
  }

  public saveProgress(): boolean {
    return this.isReady && !this.isDisposed && this.mode === 'play'
      && (this.world?.saves.save(AUTOSAVE_SLOT) ?? false);
  }

  public setMode(mode: EngineMode): void {
    if (!this.world || this.mode === mode || (mode === 'editor' && !DEV_TOOLS_ENABLED)) return;
    if (mode === 'editor' && !uiScreens.request('editor')) return;
    const { character, editor } = this.world;
    if (mode === 'play' && editor.hasUnsavedEdits && !window.confirm('Є незбережені зміни світу. Повернутися до гри без збереження?')) return;
    if (mode === 'editor') {
      this.world.skateTrails.clear();
      if (this.world.bulldozer.isPlayerInside) this.world.bulldozer.exit(character, this.camera);
      if (character.buildAbility?.isBuildModeActive) character.buildAbility.toggleBuildMode();
      if (character.buildAbility?.isPaintingModeActive) character.buildAbility.togglePaintingMode();
      this.world.gameplay.fishing.cancel();
    }
    this.mode = mode;
    this.world.gameplay.npcVoice.clear();
    if (mode === 'play') this.world.npcRouteTester?.clear();
    editor.setActive(mode === 'editor');
    this.callbacks.onModeChange(mode);
  }

  /** Give React and the browser a frame to paint before synchronous scene work. */
  private async showLoadingStage(stage: LoadingStage): Promise<void> {
    this.callbacks.onLoadingStage(stage);
    if (document.hidden) return;
    await new Promise<void>((resolve) => {
      const fallback = window.setTimeout(resolve, 100);
      requestAnimationFrame(() => {
        clearTimeout(fallback);
        window.setTimeout(resolve, 0);
      });
    });
  }

  private async init(): Promise<void> {
    try {
      await Promise.all([
        this.physics.init(),
        Promise.race([loadFishModels(), new Promise(resolve => setTimeout(resolve, 5000))]),
      ]);
      if (this.isDisposed) return;
      await this.showLoadingStage('terrain');
      if (this.isDisposed) return;

      const { scene, physics, callbacks } = this;

      // World: terrain, water, sky/weather, placeable props
      const terrain = new TerrainSystem(scene, physics);
      terrain.commit();
      const water = new WaterSystem(scene);
      water.setTerrain(terrain);
      setRippleCamera(this.camera.camera);
      this.lightShafts = new LightShafts(scene);
      this.underwaterParticles = new UnderwaterParticles(scene);
      waterRippleSim.setGround((x, z) => terrain.getHeight(x, z));
      // Painted and natural basin puddles hold water too (steps and rain drops).
      waterRippleSim.setExtraWet((ox, oz, area, out) => {
        if (terrain.puddleFill <= 0.12) return false;
        const x0 = Math.max(0, Math.floor(ox) + WORLD_HALF), x1 = Math.min(WORLD_SIZE - 1, Math.ceil(ox + area) + WORLD_HALF);
        const z0 = Math.max(0, Math.floor(oz) + WORLD_HALF), z1 = Math.min(WORLD_SIZE - 1, Math.ceil(oz + area) + WORLD_HALF);
        let any = false;
        out.minX = out.minZ = Infinity;
        out.maxX = out.maxZ = -Infinity;
        const tiles = terrain.tiles;
        for (let z = z0; z <= z1; z++) {
          for (let x = x0, i = z * WORLD_SIZE + x0; x <= x1; x++, i++) {
            const wx = x - WORLD_HALF, wz = z - WORLD_HALF;
            if (!terrain.hasPuddleAt(wx + 0.5, wz + 0.5, tiles[i], 0.12)) continue;
            any = true;
            if (wx < out.minX) out.minX = wx;
            if (wz < out.minZ) out.minZ = wz;
            if (wx + 1 > out.maxX) out.maxX = wx + 1;
            if (wz + 1 > out.maxZ) out.maxZ = wz + 1;
          }
        }
        return any;
      });
      const rivers = new RiverSystem(scene, terrain);
      const weather = new WeatherSystem(scene);
      weather.onLightning = () => this.ambient.thunder(this.listenerPos, weather.sound.thunder);
      weather.setOcclusion(new PrecipitationOcclusion(physics, WeatherSystem.PRECIP_BOX));
      const props = new PropSystem(scene, physics, terrain);
      const nightLighting = new NightLighting(scene, props, weather, PROP_GLOW_MATERIALS, (on) => audioEngine.playLightSwitch(on));

      const waterEffects = new WaterEffects(scene);
      const waterParticles = new WaterParticleSystem(scene);
      const particleManager = new ParticleManager(scene);

      const buildingManager = new BuildingManager(physics, scene, particleManager);
      const previewGhostRenderer = new PreviewGhostRenderer(scene);

      const inventoryManager = new InventoryManager();
      const farmingManager = new FarmingManager(scene, particleManager);
      farmingManager.setWorld(terrain, physics);
      // Lamp furniture inside buildings and the landmarks' torches feed the night lighting
      let exploration: ExplorationManager | null = null;
      // Their colour / emissive follow the night: they keep their own draw in the building batches
      keepOwnMaterial(FURNITURE_MATERIALS.bulb, FURNITURE_MATERIALS.shade);
      nightLighting.setExtraLights(
        () => {
          const out: ExtraLight[] = exploration ? exploration.getLights() : [];
          for (const piece of buildingManager.getAllPieces()) {
            if (piece.type === BuildingPieceType.FURN_STONE_FIREPLACE) {
              const pos = FIREPLACE_LIGHT.clone().applyQuaternion(piece.quaternion).add(piece.position);
              const flame = FIREPLACE_FLAME.clone().applyQuaternion(piece.quaternion).add(piece.position);
              const range = 3.4;
              out.push({
                x: pos.x, y: pos.y, z: pos.z, range, halo: 0, intensity: 1.65, color: [1, 0.48, 0.18],
                box: buildingManager.getLightVolume(pos, range), daylight: true, flicker: true,
                flame: { x: flame.x, y: flame.y, z: flame.z, size: 0.56, sheltered: true },
              });
              continue;
            }
            const light = FURNITURE_LIGHTS[piece.type];
            if (!light) continue;
            const pos = new THREE.Vector3(piece.position.x, piece.position.y + light.yOffset, piece.position.z);
            // Room box from the surrounding walls / floors, so the lamp does not light the yard
            const box = buildingManager.getLightVolume(pos, light.range);
            out.push({ x: pos.x, y: pos.y, z: pos.z, range: light.range, halo: light.halo, intensity: light.intensity, box, furniture: true });
          }
          return out;
        },
        { bulbs: [FURNITURE_MATERIALS.bulb], shades: [FURNITURE_MATERIALS.shade] },
        () => buildingManager.revision * 4096 + (exploration?.lightRevision ?? 0)
      );

      const character = new CharacterController(physics, scene, SPAWN_POSITION.clone(), particleManager);
      character.sampleGround = (feet, collider) => {
        const tile = feet ? this.terrainTileUnder(feet, collider) : null;
        character.setIceContact(
          !!feet && isIceTile(tile) && terrain.ownsGroundCollider(collider) &&
          riverWorld.waterLevelAt3(feet.x, feet.y + 0.5, feet.z) <= feet.y + 0.04
        );
        character.groundSpeed = tile !== null ? GROUND_SPEED[tile] ?? 1 : 1;
        if (feet && tile !== null && terrain.hasPuddleAt(feet.x, feet.z, tile)) {
          setWaterBody(feet.x, feet.z, character.telemetry.speed, 0.28);
        }
      };
      character.setWaterSystems(waterEffects, waterParticles);
      character.setBuildingSystems(buildingManager, previewGhostRenderer);
      character.onFootstep = (intensity, point, collider) => this.playFootstep(intensity, point, collider);
      NPCAgent.onFootstep = (intensity, agent) => this.playNpcFootstep(intensity, agent);
      character.setFarmingSystems(farmingManager, inventoryManager);

      const giveResources = (items: { itemId: string; amount: number }[]) => {
        items.forEach(({ itemId, amount }) => inventoryManager.addItem(itemId, amount));
        callbacks.onResourcesGathered(items);
      };
      const forest = new ForestZone(physics, scene, scene, particleManager, {
        treeSpots: TREE_SPOTS,
        regrowSeconds: GATHERING_CONFIG.TREE_REGROW_SECONDS,
        woodPerTree: GATHERING_CONFIG.TREE_WOOD_YIELD,
        onWoodHarvested: (amount) => giveResources([{ itemId: 'wood', amount }]),
      });
      const rocks = new RockField(physics, scene, particleManager, ROCK_SPOTS);
      rocks.onMined = (drops) => giveResources(drops);
      const propTrees = new PropTreeField(props, particleManager, physics);
      propTrees.getCollector = () => character.getPosition();
      farmingManager.getCollector = () => character.getPosition();
      const bushSway = new BushSway(props);
      const hedgeSway = new BushSway(props, HEDGE_SWAY_OPTIONS);
      propTrees.bushSway = bushSway;
      const flowerSway = new BushSway(props, FLOWER_SWAY_OPTIONS);
      // A freshly dug field clears the flowers standing on it
      farmingManager.fields.onDug = (field) => {
        const cx = field.gx + FIELD_CELLS / 2;
        const cz = field.gz + FIELD_CELLS / 2;
        const doomed: number[] = [];
        props.forEachNear(cx, cz, FIELD_CELLS, (p) => {
          const reach = FIELD_CELLS / 2 + 0.35 * p.scale;
          if (Math.abs(p.position.x - cx) < reach && Math.abs(p.position.z - cz) < reach) doomed.push(p.id);
        }, 'flowers');
        for (const id of doomed) {
          flowerSway.forget(id);
          props.remove(id);
        }
      };
      const fallingLeaves = new FallingLeaves(scene, (x, z) => terrain.getHeight(x, z));
      propTrees.leaves = fallingLeaves;
      propTrees.onWood = (amount) => giveResources([{ itemId: 'wood', amount }]);
      // A felled tree / cleared bush drops its seed: a cone, an acorn or a cutting to plant again
      propTrees.onSeed = (itemId, amount) => giveResources([{ itemId, amount }]);
      propTrees.onRecoverHedge = () => {
        const item = inventoryManager.getItem(HEDGE_TYPE);
        if (!item || item.count >= item.maxStack) return false;
        giveResources([{ itemId: HEDGE_TYPE, amount: 1 }]);
        return true;
      };
      character.setGatheringSystems(forest, rocks, inventoryManager, propTrees);
      // Player-planted apple trees: not on fields, not in the caves
      const orchard = new AppleOrchard(scene, physics, terrain, particleManager);
      orchard.leaves = fallingLeaves;
      orchard.props = props;
      orchard.feller = propTrees;
      orchard.onItems = (items) => giveResources(items);
      orchard.isBlocked = (x, z) => !!exploration?.inCave || !!farmingManager.fields.nearest(x, z, 0.9);
      character.gatheringAbility.orchard = orchard;
      // Flowers: picked by hand (E), planted again from the hotbar (same ground rules as the saplings)
      const flowerBeds = new FlowerBeds(scene, props, terrain, physics, particleManager, flowerSway);
      flowerBeds.isBlocked = orchard.isBlocked;
      character.gatheringAbility.flowers = flowerBeds;
      // Pines, oaks and bushes planted from those seeds (same ground rules)
      const nursery = new TreeNursery(scene, props, terrain, physics, particleManager);
      nursery.isBlocked = orchard.isBlocked;
      character.gatheringAbility.nursery = nursery;
      // RMB with the shovel / flowers: aim at the ground with the crosshair, like the slingshot
      character.groundAim = new GroundAim(terrain);

      const [vehicleAsset, mopedAsset, shipAsset] = await Promise.all([
        loadVehicleAsset(this.initAbortController.signal), loadMopedAsset(this.initAbortController.signal),
        loadCargoShipAsset(this.initAbortController.signal),
      ]);
      if (this.isDisposed) {
        disposeVehicleAsset(vehicleAsset);
        disposeMopedAsset(mopedAsset);
        disposeCargoShipAsset(shipAsset);
        return;
      }
      const vehicle = new VehicleController(physics, scene, vehicleAsset, new THREE.Vector3(7, 1.2, 2), -Math.PI / 2);
      this.vehicleResource = vehicle;
      const mopedSpawn = new THREE.Vector3(2.4, 0, -1.6);
      mopedSpawn.y = terrain.getHeight(mopedSpawn.x, mopedSpawn.z) + 0.45;
      const moped = new MopedController(physics, scene, mopedAsset, terrain, mopedSpawn, -Math.PI / 2);
      const dozerSpawn = new THREE.Vector3(-5, 0, 6);
      dozerSpawn.y = terrain.getHeight(dozerSpawn.x, dozerSpawn.z) + 0.35;
      const bulldozer = new BulldozerController(physics, scene, terrain, dozerSpawn, -Math.PI / 2);
      bulldozer.onGradeStrip = createBulldozerClearing({
        terrain, props, propTrees, orchard, nursery, flowers: flowerBeds, farming: farmingManager,
        collect: (items) => {
          for (const reward of items) {
            const item = inventoryManager.getItem(reward.itemId);
            reward.amount = item ? Math.min(reward.amount, item.maxStack - item.count) : 0;
          }
          const received = items.filter(({ amount }) => amount > 0);
          if (received.length) giveResources(received);
        },
      });
      const gameplay = new GameplayManager(scene, character, inventoryManager, props, weather, terrain, particleManager);
      gameplay.onNotify = (text, type) => callbacks.onNotify(text, type);
      // Pests and pebbles query walls / sight lines through physics; the slingshot aims where the camera looks
      gameplay.attachPhysics(physics);
      gameplay.aim = (out) => this.camera.camera.getWorldDirection(out);
      gameplay.eye = (out) => this.camera.camera.getWorldPosition(out);
      character.gatheringAbility.pests = gameplay.pests;
      // Spider webs: the axe cuts them, their pull holds the player back
      character.gatheringAbility.webs = props.webs;
      character.restraint = (vel) => props.webs.restrain(vel);
      // Threads stick to the arms, legs, head and body (posed only when a web is touching the player)
      props.webs.setBody({
        parts: () => character.model.bodyParts(),
        pose: () => character.model.group.updateMatrixWorld(true),
      });
      // Frameless webs anchor to the cave walls only once those colliders exist (after a load they build over a few frames)
      props.webs.collidersReady = () => !!exploration?.caveNetwork.collidersReady;
      // Sleeping skips eight hours: crops grow and the weather chain moves on; the morning is autosaved
      gameplay.onTimeSkip = (seconds) => {
        weather.director.update(seconds);
        farmingManager.fastForward(seconds);
        gameplay.workers?.fastForward(seconds);
        orchard.fastForward(seconds);
        nursery.fastForward(seconds);
        gameplay.harbor?.fastForward(seconds);
      };
      gameplay.onWake = () => this.scheduleAutosave();
      gameplay.onFaint = () => this.respawnPlayer();
      // Stations, the NPC, finds and a faced pet take E from the shovel
      character.farmingAbility.activityProbe = (pos) => gameplay.hasActivityForShovel(pos);
      gameplay.flowers = flowerBeds;

      const bridges = new BridgeSystem(scene, physics, terrain);
      const settlement = createFarmSettlement({
        physics, scene, buildingManager, bridges, terrain, props, farmingManager,
        propTrees, rocks, orchard, giveResources,
        onWarning: (message) => callbacks.onNotify(message, 'warning'),
      });
      gameplay.companion = settlement.companion;
      gameplay.storage = settlement.storage;
      gameplay.attachWorkers(settlement.workers);
      settlement.workers.onJobDone = (worker, listener) => gameplay.onWorkerJobDone(worker, listener);
      exploration = new ExplorationManager(scene, physics, terrain, props, rocks, inventoryManager, gameplay, weather, nightLighting, particleManager);
      character.gatheringAbility.caveNetwork = exploration.caveNetwork;
      character.gatheringAbility.onNuggetCollected = (itemId) => callbacks.onResourcesGathered([{ itemId, amount: 1 }]);
      exploration.onNotify = (text, type) => callbacks.onNotify(text, type);
      exploration.onItems = (items) => callbacks.onResourcesGathered(items);
      const explorer = exploration;
      gameplay.explore = {
        get prompt() {
          return explorer.prompt;
        },
        get fading() {
          return explorer.fading;
        },
        get inCave() {
          return explorer.inCave;
        },
        interact: () => explorer.interact(character, this.camera),
      };
      // One full-screen UI at a time (UiScreens): the engine-side screens
      const build = character.buildAbility;
      build?.setBuildLocationGuard(() => !explorer.inCave);
      if (build) {
        build.configureBlueprints(terrain, (x0, z0, x1, z1) => {
          let occupied = false;
          farmingManager.fields.forEachInBounds(x0, z0, x1, z1, ({ gx, gz }) => {
            occupied ||= gx < x1 && gz < z1 && gx + FIELD_CELLS > x0 && gz + FIELD_CELLS > z0;
          });
          return occupied;
        });
      }
      uiScreens.register('build', {
        isOpen: () => !!build?.isBuildModeActive,
        close: () => build?.isBuildModeActive && build.toggleBuildMode(),
      });
      uiScreens.register('paint', {
        isOpen: () => !!build?.isPaintingModeActive,
        close: () => build?.setPaintingMode(false),
      });
      uiScreens.register('panel', {
        isOpen: () => gameplay.panel !== null,
        close: () => gameplay.openPanel(null),
      });
      uiScreens.register('editor', { isOpen: () => this.mode === 'editor', close: () => {} });
      // Nothing opens while asleep or during a doorway fade
      uiScreens.setBlocked(() => gameplay.sleeping || explorer.fading);
      const lighthouse = getIslandSites().find((s) => s.kind === 'lighthouse')!;
      const shore = new THREE.Vector3(lighthouse.x, terrain.getHeight(lighthouse.x, lighthouse.z), lighthouse.z);
      const seaward = new THREE.Vector3(Math.sin(lighthouse.yaw), 0, Math.cos(lighthouse.yaw));
      const boatSpawn = shore.clone();
      for (let distance = 4; distance <= 106; distance++) {
        boatSpawn.copy(shore).addScaledVector(seaward, distance);
        if (terrain.getHeight(boatSpawn.x, boatSpawn.z) <= worldSettings.waterLevel - 2.2) break;
      }
      boatSpawn.addScaledVector(seaward, 5);
      const boat = new BoatController(physics, scene, terrain, boatSpawn, lighthouse.yaw);
      water.setBoatHull(boat.model.hull);
      boat.shoreReturn.copy(shore);
      const harbor = new CargoHarbor(scene, physics, terrain, bridges, shipAsset);
      gameplay.attachHarbor(harbor);
      const wildlife = new WildlifeSystem(scene, terrain, props, weather);
      const shadows = new StaticShadows(terrain, props, forest, rocks, propTrees, buildingManager, bridges);
      shadows.orchard = orchard;
      const interiors = new InteriorLighting(physics, buildingManager);
      const windowGlow = new WindowGlow(buildingManager);
      // Steady lamps and lit windows baked on the ground
      nightLighting.setGround((x, z) => terrain.getHeight(x, z), () => windowGlow.spills, () => windowGlow.spillRevision);
      const grass = new GrassField(scene, terrain);
      shadows.grass = grass;
      // Storm bolts that land near the player: a warning, then the strike, flash and thunder
      const lightning = new LightningStrikes(scene, (x, z) => terrain.getHeight(x, z));
      // Dragon fire leaves the same kind of burn mark, smaller and shorter-lived
      fireFx.onScorch = (x, z, r) => lightning.addScorch(x, z, r, 18);
      lightning.onStrike = (pos) => {
        weather.flashNow(1);
        this.ambient.thunder(this.listenerPos, Math.max(weather.sound.thunder, 0.6), pos);
      };
      weather.onGroundStrike = () => {
        const wd = this.world;
        if (!wd || lightning.busy || wd.exploration.inCave || weather.underwater > 0.5) return false;
        const p = wd.character.getPosition();
        if (weather.isSheltered(p)) return false;
        for (let tries = 0; tries < 6; tries++) {
          const a = Math.random() * Math.PI * 2;
          const d = 7 + Math.random() * 19;
          const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
          if (!terrain.isInside(x, z)) continue;
          const y = Math.max(terrain.getHeight(x, z), riverWorld.waterLevelAt(x, z));
          if (weather.isSheltered(new THREE.Vector3(x, y, z))) continue;
          lightning.schedule(x, y, z);
          return true;
        }
        return false;
      };
      const editor = new EditorController(scene, this.camera.camera, this.renderer.domElement, this.input, terrain, props, rivers, exploration.caveNetwork, physics, bridges, DEV_TOOLS_ENABLED);
      editor.pests = gameplay.pests;
      editor.onNotify = (text, type) => callbacks.onNotify(text, type);
      const debugRenderer = new DebugRenderer(physics, scene);
      const npcRouteTester = DEV_TOOLS_ENABLED ? new NpcRouteTester(scene, physics, settlement.nav, settlement.roads,
        settlement.doorControl, () => `${settlement.nav.worldRevision()}|${buildingManager.revision}|${terrain.tileRevision}|${props.revision}`) : null;
      editor.npcRouteTest = npcRouteTester;

      this.world = {
        physics,
        character,
        debugRenderer,
        npcNavigation: settlement.nav,
        npcRoads: settlement.roads,
        npcRoadDebug: new RoadGraphDebug(scene, settlement.roads, (x, z) => terrain.getHeight(x, z)),
        npcRouteTester,
        terrain,
        water,
        rivers,
        bridges,
        weather,
        props,
        nightLighting,
        inventoryManager,
        farmingManager,
        forest,
        propTrees,
        orchard,
        nursery,
        bushSway,
        hedgeSway,
        flowerSway,
        fallingLeaves,
        rocks,
        particleManager,
        skateTrails: new SkateTrails(scene, terrain),
        vehicle,
        moped,
        boat,
        harbor,
        bulldozer,
        wildlife,
        shadows,
        interiors,
        windowGlow,
        grass,
        lightning,
        exploration,
        gameplay,
        editor,
        saves: null as unknown as SaveSystem,
      };
      this.world.saves = new SaveSystem(this.world);
      this.world.saves.onApplied = (restoring) => {
        gameplay.clearWorkerDialogue();
        npcRouteTester?.clear();
        if (bulldozer.isPlayerInside && !restoring) {
          bulldozer.exit(character, this.camera, character.getPosition());
        }
        this.buildingShaderPrepPending = this.isReady;
        editor.clearHistory();
      };

      await this.showLoadingStage('world');
      if (this.isDisposed) return;
      // Resume the last session, else start in the shipped default world, else dress a fresh one
      const resumed = this.world.saves.load(AUTOSAVE_SLOT);
      if (this.world.saves.needsRecovery) throw new Error(t('pause.saveRecoveryFailed'));
      if (resumed) {
        callbacks.onLog('info', 'Відновлено останнє автозбереження.');
      } else {
        const loadedDefaultWorld = await this.world.saves.loadDefaultWorld(this.initAbortController.signal);
        // Do not continue startup (or create fallback entities) after the host disposed this engine.
        if (this.isDisposed || this.initAbortController.signal.aborted) return;
        if (this.world.saves.needsRecovery) throw new Error(t('pause.saveRecoveryFailed'));
        if (loadedDefaultWorld) {
          callbacks.onLog('info', 'Завантажено стандартний світ.');
        } else {
          props.populateDefault();
          harbor.deserialize();
          exploration.clearSiteProps();
          gameplay.pets.spawnDefaults(SPAWN_POSITION);
        }
      }
      if (this.isDisposed) return;
      if (!gameplay.pets.pets.length) gameplay.pets.spawnDefaults(SPAWN_POSITION);

      window.addEventListener('keydown', this.handleKeyDown);
      window.addEventListener('keyup', this.handleKeyUp);
      window.addEventListener('pagehide', this.handlePageHide);
      if (DEV_TOOLS_ENABLED) (window as unknown as { dev: unknown }).dev = this.createDevApi();

      // Compile every shader now, behind the loading screen, instead of on first sight in play
      await this.showLoadingStage('models');
      if (this.isDisposed) return;
      await this.prewarmShaders();
      if (this.isDisposed) return;

      this.clock.start();
      this.lastFpsUpdate = performance.now();
      this.animate();
      this.isReady = true;
      buildingManager.onCurtainsChanged = () => this.scheduleAutosave(250);
      callbacks.onReady();
    } catch (err: any) {
      // Startup may reject because dispose() aborted a pending resource load.
      if (this.isDisposed || this.initAbortController.signal.aborted) return;
      this.vehicleResource?.dispose();
      this.vehicleResource = null;
      this.isReady = false;
      cancelAnimationFrame(this.animationFrameId);
      console.error('Failed to initialize 3D scene / Rapier physics:', err);
      this.callbacks.onError(err?.message || 'Error loading physics engine');
    }
  }

  /**
   * Compiles the shader programs of everything currently in the scene, hidden objects included,
   * before the loading screen is dismissed. Waiting for the model loaders first ensures their
   * materials are present for this pass; compileAsync resolves when the renderer reports the
   * programs ready (using KHR_parallel_shader_compile where supported).
   *
   * Do not race this work against a timeout: a timeout does not cancel compilation, and allowing
   * startup to continue would move the remaining compilation hitches into the first gameplay frames.
   * Compilation errors are allowed to reach init(), which reports the startup failure instead of
   * silently starting with an incomplete prewarm.
   */
  public shaderPrewarmMs = 0;
  public shaderPrewarmPrograms = 0;
  private async prewarmShaders(): Promise<void> {
    const t0 = performance.now();
    try {
      // Wait until all startup model assets have settled so late model/material creation does not
      // race the shader compile pass. allSettled preserves the existing behavior for failed assets.
      await Promise.allSettled([CharacterModel.preload(), loadCropModels(),
        loadCropBillboards(), loadFlowerModels(), loadFlowerBillboard(),
        loadFlowerSpecies(), loadFlowerSpeciesBillboards(), loadTreeModels(), loadAppleModels()]);
      if (this.isDisposed) return;
      await this.showLoadingStage('shaders');
      if (this.isDisposed) return;
      this.world?.terrain.updateLod(this.camera.camera.position);
      this.prepareBuildingShaders();
      await this.renderer.compileAsync(this.scene, this.camera.camera);
      if (this.isDisposed) return;
      await this.showLoadingStage('scene');
      if (this.isDisposed) return;
      this.warmUpGpuUploads(this.camera.camera);
    } finally {
      if (!this.isDisposed) {
        this.shaderPrewarmMs = performance.now() - t0;
        this.shaderPrewarmPrograms = this.renderer.info.programs?.length ?? 0;
      }
    }
  }

  private prepareBuildingShaders(): void {
    const buildings = this.world?.character.buildAbility?.buildingManager;
    if (!buildings) return;
    buildings.flushPendingRegeneration();
    // Compile the cutaway variant on load with its effect inactive.
    patchCutawayMaterials(buildings.group);
  }

  private buildingShaderPrepPending = false;

  /**
   * Draws the whole scene once with frustum culling off (and the building batches' distance-hidden
   * glass and furniture shown), so every geometry buffer and texture is uploaded to the GPU now,
   * behind the loading screen, instead of in the frame the camera
   * first turns towards it (25-30 ms hitches). Compiling the shaders (compileAsync) does not upload
   * those. The drawn image is the same frame, so nothing shows.
   */
  private warmUpGpuUploads(camera: THREE.PerspectiveCamera): void {
    const buildings = this.world?.character.buildAbility?.buildingManager;
    buildings?.revealAllForWarmup();
    const culled: THREE.Object3D[] = [];
    this.scene.traverseVisible((o) => {
      if (o.frustumCulled) {
        o.frustumCulled = false;
        culled.push(o);
      }
    });
    try {
      this.renderer.render(this.scene, camera);
    } finally {
      for (const o of culled) o.frustumCulled = true;
      buildings?.updateDrawDistance(camera, true, false);
    }
  }

  // Loop state
  private readonly clock = new THREE.Clock(false);
  private frameCount = 0;
  private readonly shipFrame = { night: 0, player: new THREE.Vector3(), boat: new THREE.Vector3(), camera: new THREE.Vector3() };
  private worldWorkFrame = 0;
  private lastFpsUpdate = 0;
  private autosaveTimer = 60;
  private hudTimer = 0;
  private lastHudKey = '';
  private lastHudState: unknown = null;
  private lastBuildingTelemetry: BuildingTelemetry | null = null;
  private lastEditorRevision = -1;
  private frameMsAccum = 0;
  /** Bounded frame-time ring; sampled each frame and sorted only for the 3 Hz dev HUD. */
  private readonly frameSamples = new Float32Array(120);
  private frameSampleCount = 0;
  private frameSampleCursor = 0;
  private lastStepMs = 0;
  /** Building revision the terrain's roof-shelter mask was last built from. */
  private shelterRevision = -1;
  private cutawayPatchTimer = 0;
  private readonly cutawayTarget = new THREE.Vector3();

  /** Frame cap (0 = every vsync). On 120 / 144 Hz screens this halves the work for the same look. */
  public maxFps = 60;
  /** Ideal time of the last simulated frame (ms, requestAnimationFrame clock). */
  private lastFrameAt = -1e9;

  private animate = (now: number = performance.now()): void => {
    if (this.isDisposed || !this.world) return;
    this.animationFrameId = requestAnimationFrame(this.animate);
    if (this.paused) {
      this.clock.getDelta();
      if (this.pausedRedraw) {
        this.pausedRedraw = false;
        const w = this.world;
        const { camera } = this.camera;
        w.terrain.updateLod(camera.position, this.terrainSeaOcclusionLevel(w, camera));
        w.bridges.updateLod(camera.position);
        this.updateBuildingLod(w, camera, null);
        this.updateRoofGarlands(w, camera, 0);
        this.updatePineGarlands(w, 0);
        this.updateBuildingNightLight(w);
        this.drawScene(w, camera);
      }
      return;
    }
    if (this.maxFps > 0) {
      // Skip vsyncs that come too early; the ideal schedule advances by exactly one interval, so on
      // 144 Hz the frames alternate between 2 and 3 vsyncs and still average the target rate
      const interval = 1000 / this.maxFps;
      if (now - this.lastFrameAt < interval - 2) return;
      this.lastFrameAt = Math.max(this.lastFrameAt + interval, now - interval);
    }
    const frameStart = performance.now();
    hitchLog.begin(now);
    hitchLog.mark(0);

    const w = this.world;
    const { character, farmingManager, forest, rocks, vehicle, moped, terrain, editor } = w;
    const { input: inputManager, camera: tpCamera, physics } = this;
    const editing = this.mode === 'editor';

    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    // Hit-stop: a blow on an enemy slows the world for a moment (the flash and sparks run on real time)
    hitFx.update(rawDt);
    const dt = rawDt * worldSettings.timeScale * (editing ? 1 : hitFx.timeScale(rawDt));
    hitFx.onKick = (s) =>
      tpCamera.applyRecoil(0.012 * s, (Math.random() - 0.5) * 0.02 * s, 0, (Math.random() - 0.5) * 0.035 * s, 1.6 * s);
    hitFx.onShake = (trauma) => tpCamera.shake(trauma);

    const vehicleMenuOpen = uiScreens.isOpen('vehicles');
    inputManager.update(vehicleMenuOpen);
    if (vehicleMenuOpen) interactionFocus.clear();

    const mouseDelta = inputManager.consumeMouseDelta();
    const isDraggingWall = character.buildAbility?.pieceSelectionSystem?.isDragging ?? false;
    const isPaintingMode = character.buildAbility?.isPaintingModeActive ?? false;
    const isPaintingWithLMB = isPaintingMode && inputManager.isMouseDown;
    // Target lock (Tab / middle mouse): while locked, sideways mouse flicks switch enemies
    const lockOn = w.gameplay.lockOn;
    if (!editing && inputManager.movement.lockOnJustPressed && lockOnSettings.enabled) {
      lockOn.toggle(character.getPosition(), tpCamera.getForwardVector());
    }
    if (!editing && lockOn.locked && mouseDelta.x !== 0) {
      lockOn.flick(mouseDelta.x, character.getPosition(), tpCamera.getRightVector());
      mouseDelta.x = 0;
    }
    // Float in the water: the mouse turns the underwater view around it, not the orbit camera
    if (!editing && w.gameplay.fishing.wantsLook) {
      if (mouseDelta.x !== 0) w.gameplay.fishing.rotateView(tpCamera.yawFromMouse(mouseDelta.x));
      mouseDelta.x = 0;
      mouseDelta.y = 0;
    }
    if (!editing && !isDraggingWall && !isPaintingWithLMB && (mouseDelta.x !== 0 || mouseDelta.y !== 0)) {
      tpCamera.handleMouseInput(mouseDelta.x, mouseDelta.y);
      vehicle.notifyMouseLook();
      moped.notifyMouseLook();
      w.boat.notifyMouseLook();
      w.bulldozer.notifyMouseLook();
    }
    const mouseScroll = inputManager.consumeMouseScroll();
    // Float in the water: the wheel raises / lowers the hook instead of zooming
    if (mouseScroll !== 0 && !editing && !w.gameplay.fishing.adjustDepth(Math.sign(mouseScroll))) tpCamera.handleZoom(mouseScroll);

    // Vehicle forces are applied before the physics step; one interact press enters one vehicle
    // (the focused one, see InteractionFocus)
    const truckDriving = !editing && vehicle.update(dt, inputManager, tpCamera, character);
    const mopedDriving = !editing && !truckDriving && moped.update(dt, inputManager, tpCamera, character);
    const boatDriving = !editing && !truckDriving && !mopedDriving && w.boat.update(dt, inputManager, tpCamera, character);
    const dozerDriving = !editing && w.bulldozer.update(dt, inputManager, tpCamera, character,
      !truckDriving && !mopedDriving && !boatDriving && !w.gameplay.sleeping && !w.exploration.inCave &&
      !character.isRagdoll && !character.telemetry.isBuildModeActive && !isPaintingMode && uiScreens.current === null);
    const isDriving = truckDriving || mopedDriving || boatDriving || dozerDriving;
    const ride = truckDriving ? vehicle : mopedDriving ? moped : boatDriving ? w.boat : dozerDriving ? w.bulldozer : null;
    {
      const pos = character.getPosition();
      const canLock = !editing && !isDriving && !w.gameplay.sleeping && !character.telemetry.isBuildModeActive && !isPaintingMode;
      lockOn.update(dt, pos, tpCamera.getForwardVector(), canLock);
      tpCamera.lockAt = lockOn.locked ? lockOn.aim : null;
      character.lockFacing = lockOn.facingFrom(pos);
    }

    hitchLog.mark(1);
    const shipFrame = this.shipFrame;
    shipFrame.night = w.weather.nightFactor;
    shipFrame.player.copy(character.getPosition());
    w.boat.getPosition(shipFrame.boat);
    shipFrame.camera.copy(this.camera.camera.position);
    w.harbor.update(dt, shipFrame);
    const pStart = performance.now();
    if (dt > 0) physics.step(dt, this.stepWorldPhysics);
    const stepTime = performance.now() - pStart;
    this.lastStepMs = stepTime;
    hitchLog.mark(2);
    vehicle.syncVisuals();
    moped.syncVisuals(dt);
    w.boat.night = w.weather.nightFactor;
    w.boat.syncVisuals(dt);
    w.bulldozer.syncVisuals(dt);

    // Asleep in bed: the player stays put until morning
    const updatesCharacter = !editing && !isDriving && !w.gameplay.sleeping;
    if (updatesCharacter) {
      character.update(dt, inputManager, tpCamera);
    } else {
      character.clearSkating();
      if (editing) {
        // Physics keeps stepping in the editor; keep the visible mannequin in sync with its capsule.
        character.syncEditorVisual(rawDt);
      }
    }
    const skateContact = character.skateContact;
    w.skateTrails.update(dt, skateContact !== null ? character.model : null, skateContact ?? 0);
    // Splash drops and the swimmer's rising air bubbles
    character.swimAbility?.waterParticles?.update(dt);
    const buildings = character.buildAbility?.buildingManager;
    const curtainCollider = updatesCharacter && !character.isRagdoll && !w.exploration.inCave
      ? character.getRenderPosition() : undefined;
    buildings?.flushPendingRegeneration(curtainCollider, dt);
    // Ground under roofs (greenhouses) stays dry: refresh the terrain mask when buildings change
    if (buildings && buildings.revision !== this.shelterRevision) {
      this.shelterRevision = buildings.revision;
      w.terrain.setShelter(buildings.getShelterRects());
    }
    if (character.buildAbility) {
      inputManager.setBuildMode(character.buildAbility.isBuildModeActive);
      inputManager.setPaintMode(character.buildAbility.isPaintingModeActive);
    }

    hitchLog.mark(3);
    // World systems
    terrain.update(rawDt);
    w.props.update();
    w.props.updateVisibility(this.camera.camera.position, editing);
    const rainOnWater = w.exploration.inCave ? 0 : w.weather.rainIntensity * (1 - w.weather.snowAmount);
    const waterFocus = editing ? this.camera.camera.position : ride ? ride.getPosition() : w.gameplay.fishing.rippleFocus ?? character.getPosition();
    w.water.update(dt, this.camera.camera.position, rainOnWater, waterFocus);
    // Ripple wave simulation around the player (developer toggle; asleep when nothing stirs)
    waterRippleSim.update(this.renderer, dt, rainOnWater, waterFocus);
    // Duckweed pushed aside by the swimmer / the boat, drifting back over a few seconds
    if (ride === w.boat) {
      const bp = w.boat.getPosition();
      duckweedSim.setPusher(DUCKWEED_BOAT_SLOT, bp.x, bp.z, 1.3, 1);
    }
    duckweedSim.update(this.renderer, dt, waterFocus);
    w.rivers.update(dt, w.weather.nightFactor);
    updateCloudShadows(dt, w.weather.sunDir, w.weather.cloudCover, w.weather.nightFactor);
    WaterEffects.setSun(w.weather.sunDir);
    // What the HUD prompt is about glows: the tulip clump E picks, the ripe field E harvests
    this.updatePickGlowTargets(dt, editing);
    if (editing) {
      editor.update(rawDt);
      w.npcRouteTester?.update(rawDt);
    } else {
      tpCamera.isHoldingObject = character.telemetry.isHoldingObject;
      tpCamera.isBuilding = character.telemetry.isBuildModeActive || isPaintingMode;
      const cameraTargetPos = ride === vehicle || ride === moped ? ride.getRenderPosition() : ride ? ride.getPosition() : character.getRenderPosition();
      // Fishing takes the camera along the cast and under the water by the float
      const fishing = w.gameplay.fishing;
      if (fishing.cameraYawRequest !== null) {
        tpCamera.yaw = fishing.cameraYawRequest;
        fishing.cameraYawRequest = null;
      }
      fishing.exitView ??= { pos: tpCamera.orbitPos, look: tpCamera.orbitLook };
      tpCamera.shot = fishing.cameraShot;
      // The camera stays above the water until the player dives (in a cave only its pools count:
      // dry tunnels lie below sea level)
      tpCamera.waterSurface ??= (x, y, z) => (this.world?.exploration.inCave ? riverWorld.caveLevelAt(x, y, z) : riverWorld.waterLevelAt3(x, y, z));
      tpCamera.allowUnderwater = !!character.oxygenAbility?.isUnderwater && !ride;
      tpCamera.update(dt, cameraTargetPos, physics, ride ? ride.collider : character.collider);
      w.gameplay.healthBars.update(rawDt, tpCamera.camera, w.gameplay.lockOn.target);
    }
    // Building / painting: built pieces between the camera and the player are cut away
    {
      const cutOn = !editing && !ride && tpCamera.isBuilding && !!buildings;
      if (cutOn && buildings && (this.cutawayPatchTimer -= dt) <= 0) {
        this.cutawayPatchTimer = 0.5; // new pieces and wallpapers get the patch within half a second
        patchCutawayMaterials(buildings.group);
      }
      const p = character.getPosition();
      this.cutawayTarget.set(p.x, p.y + 0.25, p.z);
      updateCutaway(dt, cutOn, tpCamera.camera.position, this.cutawayTarget, p.y - 0.75);
    }
    w.weather.update(dt, tpCamera.camera);
    const camPos = tpCamera.camera.position;
    const caveSurface = riverWorld.caveLevelAt(camPos.x, camPos.y, camPos.z);
    const inCave = Boolean(w.exploration.inCave) || Number.isFinite(caveSurface);
    const surfaceY = inCave ? caveSurface : riverWorld.waterLevelAt(camPos.x, camPos.z);
    if (buildings) {
      if (!this.roofDrips) {
        this.roofDrips = new RoofDrips(this.scene, buildings, terrain, physics, this.isMobile);
        // Quieter while the rain itself is loud
        this.roofDrips.onLand = (x, y, z, surface) =>
          this.drips.drop({ x, y, z }, surface, 1 - 0.55 * Math.min(1, w.weather.rainIntensity));
      }
      this.roofDrips.update(dt, camPos, w.weather.rainIntensity * (1 - w.weather.snowAmount), w.weather.nightFactor,
        inCave, w.bridges.revision + w.props.revision);
    }
    character.swimAbility?.waterEffects?.update(dt, camPos.y < surfaceY);
    this.underwaterParticles?.update(
      dt, tpCamera.camera, surfaceY, inCave, w.weather.nightFactor,
      this.renderer.domElement.height,
    );
    w.terrain.setPuddleSky(w.weather.puddleSky);
    this.lightShafts?.update(dt, this.camera.camera, {
      sunDir: w.weather.sunDir,
      sunColor: w.weather.sun.color,
      fog: this.scene.fog instanceof THREE.FogExp2 ? this.scene.fog : null,
      underwater: w.weather.underwater,
      night: w.weather.nightFactor,
      cover: w.weather.cloudCover,
      cave: Math.max(w.weather.caveFactor, w.exploration.inCave ? 1 : 0),
    });
    w.nightLighting.setViewportHeight(this.renderer.domElement.height);
    w.lightning.update(dt, tpCamera.camera, this.renderer.domElement.height);
    const fireworkFlash = editor.fireworks?.update(dt, camPos) ?? null;
    const lightingPlayerPos = editing ? null : ride ? ride.getPosition() : character.getPosition();
    const curtainDay = w.exploration.inCave ? 0 : (1 - w.weather.nightFactor) * (1 - w.weather.underwater);
    setCurtainDaylight(w.weather.sunDir, w.weather.sun.color, w.weather.sun.intensity * curtainDay * 0.44,
      (0.17 - w.weather.cloudCover * 0.07) * curtainDay);
    w.interiors.update(dt, lightingPlayerPos ?? camPos);
    this.updateRoofGarlands(w, tpCamera.camera, dt);
    this.updatePineGarlands(w, dt);
    const beamNight = w.exploration.inCave ? 0 : w.weather.nightFactor;
    const carLights = vehicle.model.updateHeadlights(truckDriving ? beamNight : 0);
    const mopedLight = moped.model.updateHeadlight(mopedDriving ? beamNight : 0);
    const headlights = carLights ?? mopedLight;
    w.nightLighting.update(dt, tpCamera.camera, lightingPlayerPos, w.interiors, fireworkFlash, headlights,
      w.harbor.updateSearchlight(beamNight));
    this.updateBuildingNightLight(w);
    farmingManager.rainIntensity = w.weather.rainIntensity;
    farmingManager.meltWet = w.weather.melting && !w.exploration.inCave;
    this.updateAudio(dt, editing ? tpCamera.camera.position : ride ? ride.getPosition() : character.getPosition(), ride);

    hitchLog.mark(4);
    // Bodies that part the field wheat (springs run only for stalks they touch)
    const fields = farmingManager.fields;
    const bushes = w.bushSway;
    const hedges = w.hedgeSway;
    const flowers = w.flowerSway;
    fields.clearPushers();
    // The rustle is gathered around the player (or the ride), where the listener cares about it
    const earPos = ride ? ride.getPosition() : character.getPosition();
    fields.setRustleEar(earPos.x, earPos.z, !editing);
    bushes.clearPushers();
    hedges.clearPushers();
    flowers.clearPushers();
    const grassField = w.grass;
    grassField.clearPushers();
    if (truckDriving) this.updateWheelEffects();
    else this.wheelContacts = 0;
    const algaeField = w.props.algae;
    const lilies = w.props.lilies;
    algaeField.clearPushers();
    lilies.clearPushers();
    // Bodies part the algae and the water lilies alike (one forwarder, made once)
    const algae = (this.chainPushers ??= {
      addPusher: (x: number, y: number, z: number, r: number, h: number) => {
        algaeField.addPusher(x, y, z, r, h);
        lilies.addPusher(x, y, z, r, h);
      },
    });
    if (!editing) {
      if (character.body) {
        const cp = character.body.translation();
        fields.addPusher(cp.x, cp.y - 0.9, cp.z, 0.8);
        bushes.addPusher(cp.x, cp.y - 0.9, cp.z, 0.4);
        hedges.addPusher(cp.x, cp.y - 0.9, cp.z, 0.4);
        flowers.addPusher(cp.x, cp.y - 0.9, cp.z, 0.35);
        if (!isDriving) grassField.addPusher(cp.x, cp.y - 0.9, cp.z, 0.55);
        algae.addPusher(cp.x, cp.y - 0.9, cp.z, 0.35, 1.8);
      }
      // The fishing hook (and a snag tugging at a stalk)
      const hook = w.gameplay.fishing.algaeTouch;
      if (hook) algae.addPusher(hook.x, hook.y - 0.1, hook.z, 0.08, 0.2);
      // Sharks swimming through the algae part it (two nearest the camera: 3 capsules each)
      for (const shark of w.gameplay.pests.sharksNear(this.camera.camera.position, 45, 2, this.sharkTmp)) {
        shark.bodyCapsules((x, y, z, r, h) => algae.addPusher(x, y, z, r, h));
      }
      moped.getPosition(this.pushTmp);
      fields.addPusher(this.pushTmp.x, this.pushTmp.y, this.pushTmp.z, 1.0);
      bushes.addPusher(this.pushTmp.x, this.pushTmp.y, this.pushTmp.z, 0.7);
      flowers.addPusher(this.pushTmp.x, this.pushTmp.y, this.pushTmp.z, 0.7);
      grassField.addPusher(this.pushTmp.x, this.pushTmp.y, this.pushTmp.z, 0.8);
      // Farmhands walking through the wheat (only near the camera, where it shows)
      const crew = w.gameplay.workers?.workers;
      if (crew) {
        const cam = this.camera.camera.position;
        for (let i = 0; i < crew.length; i++) {
          const wp = crew[i].model.group.position;
          if (crew[i].asleep || Math.abs(wp.x - cam.x) + Math.abs(wp.z - cam.z) > 50) continue;
          const fy = wp.y - 0.9;
          fields.addPusher(wp.x, fy, wp.z, 0.7);
          grassField.addPusher(wp.x, fy, wp.z, 0.5);
        }
      }
      const pets = w.gameplay.pets.pets;
      for (let i = 0; i < pets.length; i++) {
        const pp = pets[i].group.position;
        fields.addPusher(pp.x, pp.y, pp.z, 0.55);
        bushes.addPusher(pp.x, pp.y, pp.z, 0.35);
        flowers.addPusher(pp.x, pp.y, pp.z, 0.3);
        grassField.addPusher(pp.x, pp.y, pp.z, 0.4);
      }
    } else {
      // Editor: the fly camera parts the algae, so the springs can be tried while placing them
      const cam = this.camera.camera.position;
      algae.addPusher(cam.x, cam.y - 0.4, cam.z, 0.4, 0.8);
    }
    // Sunlight on the algae: full by day, none at night or in caves, dimmed by rain
    setAlgaeDaylight(w.exploration.inCave ? 0 : (1 - w.weather.nightFactor) * (1 - w.weather.rainIntensity * 0.6));
    algaeField.update(dt, this.camera.camera.position);
    lilies.update(dt, this.camera.camera.position);
    // Spider webs: the player on foot sticks to them (not while editing, driving or asleep)
    const webs = w.props.webs;
    webs.setPlayer(!editing && !isDriving && !w.gameplay.sleeping && character.body ? character.body.translation() : null);
    webs.setViewportHeight(this.renderer.domElement.height);
    setWebLight(w.exploration.inCave ? 0.35 : 1 - w.weather.nightFactor * 0.8);
    // Matcap glass is unlit: dim it with the daylight (night, overcast) so it never glows in the dark
    setGlassLight(
      w.exploration.inCave
        ? 0.25
        : (1 - w.weather.nightFactor * 0.82) * (1 - w.weather.cloudCover * 0.25) * (1 - w.weather.rainIntensity * 0.15)
    );
    // Lamp-lit rooms show through their windows at night (WindowGlow picks which panes)
    setGlassNight(w.exploration.inCave ? 0 : w.weather.nightFactor);
    webs.update(dt, this.camera.camera);
    bushes.update(dt);
    hedges.update(dt);
    flowers.update(dt);
    w.fallingLeaves.update(dt);
    const grass = w.grass;
    grass.enabled = !w.exploration.inCave;
    w.propTrees.ambientLeaves = !w.exploration.inCave && !editing;
    const wt = w.weather.weather;
    w.propTrees.gustsAllowed = wt !== 'rain' && wt !== 'storm' && wt !== 'snow' && wt !== 'blizzard' && w.weather.rainIntensity < 0.05;
    setFoliageWeatherWind(w.exploration.inCave ? 0 : w.weather.sound.wind);
    // A light breeze even in calm weather
    setHairWind(w.exploration.inCave ? 0 : 0.25 + w.weather.sound.wind * 0.75, this.hairSheltered);
    w.terrain.setSnowCover(w.weather.snowCover);
    // Use liquid precipitation for surface wetness. Puddles freeze rather than dry in snow.
    {
      const rain = w.weather.rainIntensity * (1 - w.weather.snowAmount);
      updateGlassRain(dt, rain, !w.exploration.inCave);
      updateRoofRunoff(dt, rain, !!w.exploration.inCave, this.isMobile || userSettings.graphicsQuality === 'performance');
      updateGlassFrost(dt, w.weather.snowAmount, w.weather.snowCover, currentSeason() === 'winter', w.weather.melting);
      if (rain > 0.02) this.puddleFill = Math.min(1, this.puddleFill + (rain * dt) / PUDDLE_FILL_TIME);
      else if (w.weather.snowAmount < 0.05) this.puddleFill = Math.max(0, this.puddleFill - dt / PUDDLE_DRY_TIME);
      w.terrain.setPuddleFill(this.puddleFill);
      w.terrain.setRainFall(w.exploration.inCave ? 0 : rain);
    }
    grass.snowCover = w.weather.snowCover;
    // Footprints fill in within a minute or two of heavy snowfall, and barely at all once it stops
    grass.printFill = w.weather.snowAmount > 0.05 ? 50 / w.weather.snowAmount : 1500;
    setSnowCover(w.weather.snowCover, !w.exploration.inCave);
    {
      // Low mist over the ground while it snows (and a faint one over a white landscape)
      const pp = character.getPosition();
      const mist = w.exploration.inCave ? 0 : Math.max(w.weather.snowAmount, w.weather.snowCover * 0.25);
      this.mistColor.copy(this.scene.fog!.color).lerp(WHITE_MIST, 0.35);
      setGroundMist(mist, w.terrain.getHeight(pp.x, pp.z) + 1.2, this.mistColor);
    }
    grass.update(dt, tpCamera.camera, w.weather.sound.wind, editing ? this.camera.camera.position : ride ? ride.getPosition() : character.getPosition());
    hitchLog.mark(5);
    farmingManager.update(dt);
    farmingManager.fields.updateVisibility(this.camera.camera.position, dt);
    hitchLog.mark(6);
    forest.update(dt);
    w.propTrees.update(dt);
    w.orchard.update(dt, character.getPosition(), tpCamera.camera.position);
    w.nursery.update(dt, character.getPosition());
    rocks.update(dt, tpCamera.camera.position);
    w.exploration.update(dt, ride ? ride.getPosition() : character.getPosition(), !editing && !isDriving);
    w.wildlife.update(dt, editing ? tpCamera.camera.position : ride ? ride.getPosition() : character.getPosition(),
      tpCamera.camera, !!w.exploration.inCave, w.gameplay.workers?.workers, w.gameplay.companion?.model.group.position, editing);
    w.windowGlow.update(dt);
    if (!editing) {
      w.gameplay.update(dt, inputManager, isDriving, this.consumeKeyG(), tpCamera.camera, userSettings.graphicsQuality === 'performance');
    }
    // One target for E next frame, out of everything offered this frame (doors, fields, trees, stations...)
    // ...and none while any screen (backpack, map, build mode, a panel) is open
    if (editing || isDriving || w.gameplay.sleeping || uiScreens.current !== null) interactionFocus.clear();
    else interactionFocus.resolve(character.getPosition(), character.getFacingDirection());
    tpCamera.drawZoom = editing ? 0 : w.gameplay.slingshot.isDrawing ? w.gameplay.slingshot.power : 0;

    this.publishInteractionPrompts(w);
    const target = interactionFocus.current;
    this.callbacks.onRide(
      truckDriving ? 'truck' : mopedDriving ? 'moped' : boatDriving ? 'boat' : dozerDriving ? 'bulldozer' : null,
      target === 'truck' || target === 'moped' || target === 'boat' || target === 'bulldozer' ? target : null,
    );

    this.renderFrame(w, dt, isDriving, editing);

    this.publishGameplayHud(w, rawDt);

    this.autosaveTimer -= rawDt;
    if (this.autosaveTimer <= 0 && !editing) {
      this.autosaveTimer = 60;
      this.scheduleAutosave();
    }

    hitchLog.mark(9);
    const focus = editing ? tpCamera.camera.position : ride ? ride.getPosition() : character.getPosition();
    this.runBackgroundWorldWork(w, editing ? rawDt : dt, focus, frameStart);

    const frameMs = performance.now() - frameStart;
    noteAudioPrepPressure(frameMs, w.exploration.caveNetwork.busy);
    this.frameMsAccum += frameMs;
    this.frameSamples[this.frameSampleCursor] = frameMs;
    this.frameSampleCursor = (this.frameSampleCursor + 1) % this.frameSamples.length;
    this.frameSampleCount = Math.min(this.frameSampleCount + 1, this.frameSamples.length);
    this.updateDiagnostics(stepTime);
    hitchLog.mark(10);
  };

  private runBackgroundWorldWork(w: GameWorld, dt: number, focus: THREE.Vector3, frameStart: number): void {
    // Reserve part of the frame for the browser and cap background work on fast frames.
    const frameInterval = 1000 / (this.maxFps || 60);
    const deadline = Math.min(frameStart + frameInterval * 0.75, performance.now() + 2);
    // On sustained load, allow one unit past the deadline. Reserve every eighth frame for shadows.
    const shadowTurn = this.worldWorkFrame++ % 8 === 7;
    w.npcRoads.update(focus.x, focus.z, deadline, !shadowTurn);
    w.shadows.update(dt, focus, deadline, shadowTurn);
  }

  private publishInteractionPrompts(w: GameWorld): void {
    const { character } = w;
    const { callbacks } = this;
    // Push prompts to React only when they actually change (each push re-renders the HUD tree)
    if (this.frameCount % 4 === 0 && character.farmingAbility) {
      // Only the focused target shows its E prompt; a prompt with nothing to do (a growing crop, "need
      // an axe") shows while nothing else is focused
      const idle = interactionFocus.current === null;
      const rawFarm = character.farmingAbility.currentPrompt;
      const farm = rawFarm && (interactionFocus.allows('farm') || (idle && !farmPromptActionable(rawFarm))) ? rawFarm : null;
      const rawGather = character.gatheringAbility.currentPrompt;
      const gather = rawGather && (interactionFocus.allows('gather') || (idle && !rawGather.canAct)) ? rawGather : null;
      const play = interactionFocus.allows('play') ? w.gameplay.prompt : interactionFocus.allows('door') ? w.gameplay.doorPrompt() : null;
      // Compared by what the HUD shows: the raw prompt also carries growthProgress and the plot id,
      // which change every frame on a growing crop / every bed while running across a field, and each
      // push is a React commit
      const farmKey = farm
        ? `${farm.actionText}|${farm.canPlant}${farm.canWater}${farm.canHarvest}${!!farm.canDig}|${farm.shovel ?? ''}|${Math.round((farm.holdProgress ?? 0) * 40)}`
        : '';
      if (farmKey !== this.lastFarmPrompt) {
        this.lastFarmPrompt = farmKey;
        callbacks.onFarmingPrompt(farm ? { ...farm } : null);
      }
      // Changes only through GameplayManager.setPrompt (a new object each time)
      if (play !== this.lastPlayPrompt) {
        this.lastPlayPrompt = play;
        callbacks.onGameplayPrompt(this.lastPlayPrompt);
      }
      if (!deepEqual(gather, this.lastGatherPrompt)) {
        const copy = gather ? { ...gather } : null;
        this.lastGatherPrompt = copy;
        callbacks.onGatherPrompt(copy);
      }
    }
  }

  private renderFrame(w: GameWorld, dt: number, isDriving: boolean, editing: boolean): void {
    const { character } = w;
    const { camera } = this.camera;
    w.particleManager.update(dt);
    w.debugRenderer.update(character);
    if (w.npcRoadDebug.enabled) w.npcNavigation.refreshRoadClearance();
    w.npcRoadDebug.update(camera.position, !!w.exploration.inCave);

    const seaLevel = this.terrainSeaOcclusionLevel(w, camera);
    updatePlayerShadow(
      character.model.group.position, camera,
      character.model.group.visible && !isDriving && !character.isRagdoll && (editing || !character.swimAbility.isSwimming)
    );
    hitchLog.mark(7);
    if (this.buildingShaderPrepPending) {
      this.buildingShaderPrepPending = false;
      this.prepareBuildingShaders();
    }
    w.terrain.updateLod(camera.position, seaLevel);
    w.bridges.updateLod(camera.position);
    this.updateBuildingLod(w, camera);
    this.drawScene(w, camera);
    hitchLog.mark(8);
  }

  private drawScene(w: GameWorld, camera: THREE.PerspectiveCamera): void {
    const weather = w.weather;
    const flareStrength = w.exploration.inCave || weather.underwater >= 0.5
      ? 0 : weather.sunFlareStrength;
    this.sunFlare.update(camera, weather.sunDir, weather.sun.color, flareStrength);
    this.renderer.render(this.scene, camera);
  }

  private updateBuildingLod(w: GameWorld, camera: THREE.PerspectiveCamera, now?: number | null): void {
    const build = w.character.buildAbility;
    build?.buildingManager.updateDrawDistance(
      camera,
      this.mode !== 'editor' && (build.isBuildModeActive || build.isPaintingModeActive),
      this.isMobile || userSettings.graphicsQuality === 'performance',
      now,
    );
  }

  private terrainSeaOcclusionLevel(w: GameWorld, camera: THREE.PerspectiveCamera): number | null {
    if (this.mode === 'editor' || w.exploration.inCave) return null;
    const { x, y, z } = camera.position;
    if (Number.isFinite(riverWorld.caveLevelAt(x, y, z))) return null;
    return w.water.terrainOcclusionLevel(camera);
  }

  private publishGameplayHud(w: GameWorld, rawDt: number): void {
    const { callbacks } = this;
    // Throttled UI pushes
    this.hudTimer -= rawDt;
    const hudKey = w.gameplay.hudKey;
    // The cast charge bar fills continuously: stream it while aiming
    if ((w.gameplay.fishing.state.phase === 'aim' || w.gameplay.fishing.state.snagged || w.gameplay.fishing.state.phase === 'hooked') && this.frameCount % 3 === 0) callbacks.onGameplayHud(w.gameplay.getHudState());
    if (this.hudTimer <= 0 || hudKey !== this.lastHudKey) {
      // Each push re-renders the whole React tree (hundreds of KB of garbage on a phone): the
      // periodic refresh (buff / cooking timers, pet affection) only goes out when something changed
      const state = w.gameplay.getHudState();
      if (hudKey !== this.lastHudKey || !deepEqual(state, this.lastHudState)) {
        this.lastHudState = state;
        callbacks.onGameplayHud(state);
      }
      this.lastHudKey = hudKey;
      this.hudTimer = 0.5;
    }
    if (w.editor.revision !== this.lastEditorRevision) {
      this.lastEditorRevision = w.editor.revision;
      callbacks.onEditorChanged();
    }
  }

  /**
   * The periodic autosave (capture + JSON + localStorage, several ms) runs in the browser's idle time
   * after a frame instead of inside one, so it doesn't add a hitch on top of the frame's own work.
   * Leaving the page still saves synchronously (pagehide).
   */
  private autosavePending = false;
  private autosaveFailed = false;
  private scheduleAutosave(timeout = 5000): void {
    if (this.autosavePending || !this.isReady || this.mode !== 'play') return;
    this.autosavePending = true;
    // The HUD badge ("Saving game") listens for this event
    window.dispatchEvent(new Event('autosave-start'));
    const run = () => {
      this.autosavePending = false;
      if (!this.isDisposed && this.mode === 'play') {
        const failed = !this.saveProgress();
        if (failed && !this.autosaveFailed) this.callbacks.onNotify(t('pause.saveFailed'), 'warning');
        this.autosaveFailed = failed;
      }
      window.dispatchEvent(new Event('autosave-end'));
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout });
    else window.setTimeout(run, 0);
  }

  /** Diagnostics & Telemetry updates (~3 times per second). */
  private updateDiagnostics(stepTime: number): void {
    const { character, props, exploration } = this.world!;
    const { callbacks } = this;

    this.frameCount++;
    const now = performance.now();
    if (now - this.lastFpsUpdate >= 300) {
      const fps = (this.frameCount * 1000) / (now - this.lastFpsUpdate);
      this.adaptResolution(fps, now - this.lastFpsUpdate);
      callbacks.onStats(fps, stepTime);
      // Only the editor shows these: in play mode they'd re-render the whole UI 3x a second
      if (DEV_TOOLS_ENABLED && this.mode === 'editor') {
        const info = this.renderer.info;
        const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        const frameWindow = Array.from(this.frameSamples.subarray(0, this.frameSampleCount)).sort((a, b) => a - b);
        const p95 = frameWindow.length ? frameWindow[Math.min(frameWindow.length - 1, Math.ceil(frameWindow.length * 0.95) - 1)] : 0;
        const physicsCounts = this.physics.world as unknown as {
          bodies?: { len?: () => number };
          colliders?: { len?: () => number };
        };
        callbacks.onDevStats({
          fps,
          frameMs: this.frameMsAccum / this.frameCount,
          frameMsP95: p95,
          physicsMs: this.lastStepMs,
          physicsBodies: physicsCounts.bodies?.len?.() ?? null,
          physicsColliders: physicsCounts.colliders?.len?.() ?? null,
          caveChunks: exploration.caveNetwork.chunkCount,
          caveBuilding: exploration.caveNetwork.busy,
          caveCollidersReady: exploration.caveNetwork.collidersReady,
          shaderPrewarmMs: this.shaderPrewarmMs,
          shaderPrewarmPrograms: this.shaderPrewarmPrograms,
          drawCalls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          programs: info.programs?.length ?? 0,
          heapMb: mem ? mem.usedJSHeapSize / 1048576 : null,
          props: props.count(),
          pieces: character.buildAbility?.buildingManager?.getPieceCount() ?? 0,
        });
      }
      this.frameCount = 0;
      this.frameMsAccum = 0;
      this.lastFpsUpdate = now;

      if (character.buildAbility) this.pushBuildingTelemetry(character.buildAbility.getTelemetry());
    } else if (character.buildAbility && (character.buildAbility.isBuildModeActive || character.buildAbility.isPaintingModeActive)) {
      if (this.frameCount % 4 === 0) this.pushBuildingTelemetry(character.buildAbility.getTelemetry());
    }
  }

  /** Sends building telemetry to React only when a field changed (each push re-renders the UI). */
  private pushBuildingTelemetry(next: BuildingTelemetry): void {
    const prev = this.lastBuildingTelemetry;
    if (prev) {
      let same = true;
      for (const k in next) {
        if (next[k as keyof BuildingTelemetry] !== prev[k as keyof BuildingTelemetry]) {
          same = false;
          break;
        }
      }
      if (same && Object.keys(prev).length === Object.keys(next).length) return;
    }
    this.lastBuildingTelemetry = next;
    this.callbacks.onBuildingTelemetry({ ...next });
  }

  private resetResolutionProbe(): void {
    if (this.resolutionProbe) this.renderer.setPixelRatio(this.resolutionProbe.ratio);
    this.resolutionProbe = null;
    this.perfWindowMs = this.perfWindowFrames = 0;
    this.perfSlowWindows = this.perfFastWindows = 0;
  }

  /** Called ~3x per second. Ignores hidden tabs (rAF is paused/throttled there, fps means nothing). */
  private adaptResolution(fps: number, windowMs: number): void {
    if (document.hidden || !document.hasFocus()) {
      this.resetResolutionProbe();
      return;
    }
    this.perfWindowMs += windowMs;
    this.perfWindowFrames += (fps * windowMs) / 1000;
    if (this.perfWindowMs < 2000) return;
    const avgFps = (this.perfWindowFrames * 1000) / this.perfWindowMs;
    this.perfWindowMs = this.perfWindowFrames = 0;

    // Every change reallocates the canvas (a visible hitch), so it needs a sustained reason:
    // two slow windows in a row to drop, five fast ones to rise, and after a rise that had to be
    // undone the higher level stays blocked for a minute instead of flip-flopping.
    const now = performance.now();
    const pr = this.renderer.getPixelRatio();
    const target = this.maxFps > 0 ? Math.min(60, this.maxFps) : 60;
    const severeThreshold = target * 0.75;
    const probe = this.resolutionProbe;
    if (probe) {
      this.resolutionProbe = null;
      if (avgFps < probe.fps + 2 && avgFps >= severeThreshold) {
        this.renderer.setPixelRatio(probe.ratio);
        this.resolutionProbeRetryAt = now + 20000;
        return;
      }
    }
    const canProbe = this.isMobile && userSettings.graphicsQuality === 'performance' &&
      now >= this.resolutionProbeRetryAt;
    const slowThreshold = canProbe ? target * (55 / 60) : severeThreshold;
    let next = pr;
    this.perfSlowWindows = avgFps < slowThreshold ? this.perfSlowWindows + 1 : 0;
    this.perfFastWindows = avgFps > target * (58 / 60) ? this.perfFastWindows + 1 : 0;
    if (this.perfSlowWindows >= 2) {
      next = Math.max(this.minPixelRatio, pr - 0.15);
      if (next < pr - 0.01) {
        if (avgFps >= severeThreshold) this.resolutionProbe = { ratio: pr, fps: avgFps };
        if (now - this.lastPixelRatioRaise < 15000) this.pixelRatioCeilingUntil = now + 60000;
        this.pixelRatioCeiling = Math.min(this.pixelRatioCeiling, pr);
      }
      this.perfSlowWindows = this.perfFastWindows = 0;
    } else if (this.perfFastWindows >= 5) {
      if (now > this.pixelRatioCeilingUntil) this.pixelRatioCeiling = this.maxPixelRatio;
      const ceiling = now > this.pixelRatioCeilingUntil ? this.maxPixelRatio : this.pixelRatioCeiling - 0.01;
      next = Math.min(ceiling, pr + 0.1);
      if (next < pr) next = pr;
      this.perfFastWindows = 0;
      if (next > pr + 0.01) this.lastPixelRatioRaise = now;
    }
    if (Math.abs(next - pr) > 0.01) {
      this.renderer.setPixelRatio(next);
      // Browser console only: the in-game log is App state, a push would re-render the whole UI on
      // top of the canvas reallocation
      console.info(`Render resolution: ${Math.round(next * 100)}% (FPS ${Math.round(avgFps)})`);
    }
  }

  /** Listener at the camera; ambience (rain, wind, fire, engine) around the player. */
  private updateAudio(dt: number, playerPos: THREE.Vector3, ride: VehicleController | MopedController | BoatController | BulldozerController | null): void {
    const w = this.world;
    if (!w) return;
    const camera = this.camera.camera;
    audioEngine.updateListener(camera);
    const cp = camera.position;
    const underwater = cp.y < riverWorld.waterLevelAt3(cp.x, cp.y, cp.z) || !!w.character.oxygenAbility?.isUnderwater;
    audioEngine.setUnderwater(underwater);
    this.listenerPos.copy(camera.position);
    if (!audioEngine.context) return;
    caveAudio.update(dt, !!w.exploration.inCave, this.listenerPos);
    // Soundtrack: time of day and weather pick the track; enemies after the player start the danger loop
    const ms = this.musicState;
    ms.timeOfDay = worldSettings.timeOfDay;
    ms.night = w.weather.nightFactor;
    ms.weather = w.weather.weather;
    ms.rain = w.weather.rainIntensity * (1 - w.weather.snowAmount);
    ms.inCave = !!w.exploration.inCave;
    ms.underwater = underwater;
    ms.sleeping = w.gameplay.sleeping;
    ms.fishing = w.gameplay.fishing.busy;
    ms.shore = this.coast.shoreDistance;
    ms.threat = w.gameplay.pests.threatLevel(playerPos);
    music.update(dt, ms);

    // Swimming: entry splash, strokes, lapping, bubbles and the underwater bed
    const tel = w.character.telemetry;
    const swimming = tel.isSwimming;
    // Body sounds (steps, strokes) come from the player, a little below the centre
    this.footsteps.setPosition(playerPos.x, playerPos.y - 0.4, playerPos.z);
    if (swimming && !this.prevSwimming && this.prevVelY < -2.5) this.footsteps.splash(-this.prevVelY);
    this.prevSwimming = swimming;
    this.prevVelY = tel.velocity.y;
    this.footsteps.updateSwim(dt, swimming, swimming && !!w.character.oxygenAbility?.isUnderwater, tel.speed);
    this.footsteps.updateSkating(tel.speed, w.character.skateContact, w.character.skatePush);

    // Wheat parting around the player: driven by how fast the nearby stalks actually move (last frame's springs)
    const fields = w.farmingManager.fields;
    const rustle = fields.rustle;
    this.wheatRustle.setPosition(playerPos.x, playerPos.y - 0.5, playerPos.z);
    this.wheatRustle.update(dt, rustle.energy, rustle.hits, rustle.dry, Math.max(w.weather.rainIntensity, fields.rainWet ? 0.6 : 0));

    this.fireAudioTimer -= dt;
    if (this.fireAudioTimer <= 0) {
      this.fireAudioTimer = 0.5;
      const listener = this.listenerPos;
      const campfire = w.props.findNearest('campfire', listener, FIRE_EARSHOT + 0.4);
      this.nearestFire = campfire ? campfire.position.clone().setY(campfire.position.y + 0.4) : null;
      let nearestDistanceSq = Math.min(FIRE_EARSHOT ** 2, this.nearestFire?.distanceToSquared(listener) ?? Infinity);
      const buildings = w.character.buildAbility?.buildingManager;
      for (const piece of buildings?.getPiecesNear(listener, FIRE_EARSHOT + FIREPLACE_FLAME.length()) ?? []) {
        if (piece.type !== BuildingPieceType.FURN_STONE_FIREPLACE) continue;
        const position = FIREPLACE_FLAME.clone().applyQuaternion(piece.quaternion).add(piece.position);
        const distanceSq = position.distanceToSquared(listener);
        if (distanceSq >= nearestDistanceSq) continue;
        this.nearestFire = position;
        nearestDistanceSq = distanceSq;
      }
    }
    // Distance to the nearest dry land: ring-sample the terrain twice a second
    this.landTimer -= dt;
    if (this.landTimer <= 0) {
      this.landTimer = 0.5;
      let nearest = Infinity;
      outer: for (const r of [0, 20, 45, 80, 120, 170]) {
        for (let k = 0; k < (r === 0 ? 1 : 12); k++) {
          const a = (k / 12) * Math.PI * 2;
          const hx = playerPos.x + Math.cos(a) * r, hz = playerPos.z + Math.sin(a) * r;
          if (w.terrain.getHeight(hx, hz) > worldSettings.waterLevel + 0.4) { nearest = r; break outer; }
        }
      }
      this.landNear = 1 - Math.min(Math.max((nearest - 40) / 100, 0), 1);
    }
    // Birds sit in the trees around the player: sample up to 40 tree tops within earshot
    this.perchTimer -= dt;
    if (this.perchTimer <= 0) {
      this.perchTimer = 1;
      const R = 65;
      const perches = this.birdPerches;
      let seen = 0;
      const visit = (p: PropInstance) => {
        const dx = p.position.x - playerPos.x, dz = p.position.z - playerPos.z;
        if (dx * dx + dz * dz > R * R) return;
        seen++;
        // Reservoir sampling: an even spread over the whole forest, not the first cells visited
        const slot = seen <= 40 ? seen - 1 : Math.floor(Math.random() * seen);
        if (slot >= 40) return;
        const v = perches[slot] ?? (perches[slot] = new THREE.Vector3());
        v.set(p.position.x, p.position.y + (2.8 + Math.random() * 1.8) * p.scale, p.position.z);
      };
      w.props.forEachNear(playerPos.x, playerPos.z, R, visit, 'tree_pine');
      w.props.forEachNear(playerPos.x, playerPos.z, R, visit, 'tree_round');
      w.props.forEachNear(playerPos.x, playerPos.z, R, visit, 'tree_maple');
      w.props.forEachNear(playerPos.x, playerPos.z, R, visit, 'tree_birch');
      perches.length = Math.min(seen, 40);
      this.forestNear = Math.min(seen / 30, 1);
    }
    const weather = w.weather;
    const snd = weather.sound;
    // Underground the outside is still heard, through the nearest mouth (AmbientAudio muffles it)
    const portal = w.exploration.inCave ? this.cavePortal(w.exploration.caveNetwork.entrances, this.listenerPos) : null;
    const outdoors = !w.exploration.inCave || portal ? 1 : 0;
    // Rivers: the nearest point on a centre line, looked up 10x a second through a spatial hash,
    // and the panner glides after it every frame (no hops between sample points). Waterfalls are
    // fixed sources, only the two loudest within earshot play.
    this.waterTimer -= dt;
    if (this.waterTimer <= 0) {
      this.waterTimer = 0.1;
      const inCave = w.exploration.inCave;
      const prev = this.riverLoud;
      this.riverLoud = inCave ? 0 : w.rivers.riverSound(playerPos, this.riverTarget);
      // A different river far from the last point: jump there instead of sweeping across land
      if (this.riverLoud > 0 && (prev === 0 || this.riverTarget.distanceToSquared(this.riverSoundPos) > 30 * 30)) {
        this.riverSoundPos.copy(this.riverTarget);
      }
      if (inCave) this.fallSounds.length = 0;
      else w.rivers.fallsNear(playerPos, 2, this.fallSounds);
    }
    if (this.riverLoud > 0) {
      this.riverSoundPos.lerp(this.riverTarget, 1 - Math.exp(-dt * 6));
      this.riverSound = { position: this.riverSoundPos, loud: this.riverLoud };
    } else {
      this.riverSound = null;
    }
    const underRoof = !outdoors || (!portal && this.indoorProbe.sample(w.physics.world, playerPos, dt));
    // One state object reused every frame (no per-frame garbage)
    const cs = (this.coastState ??= {
      listener: this.listenerPos,
      height: (x, z) => w.terrain.getHeight(x, z),
      terrainRevision: 0, waterLevel: 0, inCave: false, night: 0, rain: 0, wind: 0, underRoof: false,
    });
    cs.terrainRevision = w.terrain.revision;
    cs.waterLevel = worldSettings.waterLevel;
    cs.inCave = !!w.exploration.inCave;
    cs.night = weather.nightFactor;
    cs.rain = weather.rainIntensity * (1 - weather.snowAmount);
    cs.wind = snd.wind;
    cs.underRoof = underRoof;
    this.coast.update(cs, dt);
    const fs = (this.frogState ??= {
      listener: this.listenerPos,
      player: playerPos,
      level: 0,
      underRoof: false,
      habitat: (x, z) => {
        // Shallows of still fresh water: ponds and lakes, not the sea, running rivers or ice
        const level = riverWorld.waterLevelAt(x, z);
        const depth = level - w.terrain.getHeight(x, z);
        if (depth < 0.03 || depth > 0.9 || isIceTile(w.terrain.getTile(Math.floor(x), Math.floor(z)))) return null;
        if (Number.isNaN(riverWorld.riverSurfaceAt(x, z))) return Math.hypot(x, z) < coastRadius(x, z) - 32 ? level : null;
        const flow = riverWorld.flowAt(x, z, this.frogFlow);
        return flow.x === 0 && flow.z === 0 ? level : null;
      },
    });
    fs.player = playerPos;
    fs.underRoof = underRoof;
    const season = currentSeason();
    this.updateTreeDrips(dt, playerPos);
    const rainNow = w.exploration.inCave ? 0 : weather.rainIntensity * (1 - weather.snowAmount);
    this.drips.rainOnWater(dt, playerPos, rainNow * (underRoof ? 0.4 : 1), (x, z) => {
      const level = riverWorld.waterLevelAt(x, z);
      return level - w.terrain.getHeight(x, z) > 0.02 && !isIceTile(w.terrain.getTile(Math.floor(x), Math.floor(z))) ? level : null;
    });
    fs.level = w.exploration.inCave ? 0 :
      THREE.MathUtils.smoothstep(weather.nightFactor, 0.4, 0.9) *
      (season === 'winter' ? 0 : season === 'autumn' ? 0.35 : 1) *
      Math.max(0, 1 - weather.snowCover * 3) * Math.max(0, 1 - snd.wind);
    this.frogs.update(fs, dt);
    this.ambient.update({
      listener: this.listenerPos,
      river: this.riverSound,
      falls: this.fallSounds,
      // Every level below is scaled by the weather's sound profile (developer panel → weather)
      rain: weather.rainIntensity * (1 - weather.snowAmount) * outdoors * snd.rain,
      wind: snd.wind * outdoors,
      birds: snd.birds * (1 - weather.nightFactor) * outdoors * (portal ? 0.8 : 0.35 + 0.65 * this.forestNear),
      birdRate: snd.birdRate,
      birdPerches: portal ? this.portalPerches : outdoors ? this.birdPerches : [],
      breeze: snd.breeze * outdoors * (1 - weather.nightFactor * 0.4),
      fog: snd.fog * outdoors,
      // Falling snow and a white blanket swallow the highs: the outside goes hushed and dull
      // (a blizzard howls instead: the hush mostly gives way to the wind)
      snow: Math.max(weather.snowAmount, weather.snowCover * 0.6) * outdoors * (1 - weather.blizzardMix * 0.75),
      night: snd.insects * weather.nightFactor * outdoors * (portal ? 1 : this.landNear),
      underRoof,
      portal,
      fire: this.nearestFire,
      engine: ride
        ? ride === w.vehicle
          ? { position: ride.getPosition(), speedKmh: ride.speedKmh, kind: 'car', load: w.vehicle.engineLoad, reverse: w.vehicle.reversing }
          : { position: ride.getPosition(), speedKmh: ride.speedKmh, kind: ride === w.moped ? 'scooter' : ride === w.boat ? 'boat' : 'truck' }
        : null,
    });
  }

  /** Once the rain eases, nearby trees keep pattering until their leaves have drained. */
  private updateTreeDrips(dt: number, playerPos: THREE.Vector3): void {
    const w = this.world!;
    const rain = w.weather.rainIntensity * (1 - w.weather.snowAmount);
    // Under heavy rain the patter would be lost in it anyway
    const wetness = w.exploration.inCave || w.weather.snowCover > 0.2 ? 0 : (this.roofDrips?.wetness ?? 0) * Math.max(0, 1 - rain * 2);
    if (wetness < 0.03) {
      this.dripTreeTimer = 0;
      return;
    }
    this.dripTreeTimer -= dt;
    if (this.dripTreeTimer <= 0) {
      this.dripTreeTimer = 1;
      const trees = this.dripTrees;
      trees.length = 0;
      const visit = (p: PropInstance) => {
        if ((p.position.x - playerPos.x) ** 2 + (p.position.z - playerPos.z) ** 2 < 14 * 14) {
          trees.push({ x: p.position.x, z: p.position.z, radius: 1.8 * p.scale });
        }
      };
      for (const type of ['tree_pine', 'tree_round', 'tree_maple', 'tree_birch'] as const) w.props.forEachNear(playerPos.x, playerPos.z, 14, visit, type);
    }
    this.drips.trees(this.dripTrees, wetness, (x, z) => {
      const ground = w.terrain.getHeight(x, z);
      const level = riverWorld.waterLevelAt(x, z);
      const water: DripSurface = 'water';
      if (level > ground) return { y: level, surface: water };
      const puddle = w.terrain.hasPuddleAt(x, z, w.terrain.getTile(Math.floor(x), Math.floor(z)));
      return { y: ground, surface: puddle ? water : 'ground' };
    });
  }

  /**
   * The way-out end of the cave mouth nearest the listener (flooded mouths lead under the sea and
   * let nothing through), and a few perches just outside it where the birds are heard singing.
   */
  private cavePortal(entrances: readonly { id: string; mouth: THREE.Vector3; yaw: number; underwater: boolean }[], listener: THREE.Vector3): THREE.Vector3 | null {
    let best: (typeof entrances)[number] | null = null;
    let bestD = Infinity;
    for (const e of entrances) {
      if (e.underwater) continue;
      const d = e.mouth.distanceToSquared(listener);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) return null;
    if (this.portalId !== best.id) {
      this.portalId = best.id;
      // Outside the mouth: back along the way in, spread a little sideways and up into the trees
      const ix = Math.sin(best.yaw), iz = Math.cos(best.yaw);
      this.portalPerches.length = 0;
      for (let i = 0; i < 10; i++) {
        const back = 5 + Math.random() * 10, side = (Math.random() - 0.5) * 12;
        this.portalPerches.push(new THREE.Vector3(best.mouth.x - ix * back - iz * side, best.mouth.y + 2.5 + Math.random() * 4, best.mouth.z - iz * back + ix * side));
      }
    }
    // The daylight end of the tunnel, about head high
    return this.portalPoint.set(best.mouth.x, best.mouth.y + 1.5, best.mouth.z);
  }

  /** How full the painted puddles are (0 dried down to their middles .. 1 brimming after rain). */
  private puddleFill = 0;
  private wheelContacts = 0;
  private readonly wheelPoint = new THREE.Vector3();
  private readonly lastWheelPoints = Array.from({ length: 4 }, () => new THREE.Vector3());
  private readonly sprayDistance = new Float32Array(4);

  private updateWheelEffects(): void {
    const w = this.world!;
    const car = w.vehicle;
    const p = this.wheelPoint;
    const light = this.isMobile || userSettings.graphicsQuality === 'performance';
    const wet = Math.max(this.puddleFill, w.weather.rainIntensity * (1 - w.weather.snowAmount));
    const speed = Math.min(1, car.speedKmh / 42);
    for (let i = 0; i < 4; i++) {
      const bit = 1 << i;
      const ground = car.wheelGround(i, p);
      const tile = ground ? this.terrainTileUnder(p, ground) : null;
      if (tile === null) {
        this.wheelContacts &= ~bit;
        continue;
      }
      const last = this.lastWheelPoints[i];
      const dx = p.x - last.x, dz = p.z - last.z;
      const distance = Math.hypot(dx, dz);
      // Break the stroke on landing, entering the car or resetting its position.
      const continuous = (this.wheelContacts & bit) !== 0 && distance < 2;
      this.wheelContacts |= bit;
      if (!continuous) this.sprayDistance[i] = 0;
      if (continuous && distance < 0.01) continue;
      const steps = continuous ? Math.min(4, Math.ceil(distance / 0.3)) : 1;
      for (let j = 1; j <= steps; j++) {
        const f = j / steps;
        w.grass.addPusher(last.x + dx * f, last.y + (p.y - last.y) * f, last.z + dz * f, 0.52);
      }
      last.copy(p);
      if (!continuous || car.speedKmh < 2) continue;

      // Distance-based emission stays consistent across render rates.
      const spacing = light ? 1.05 : 0.72;
      this.sprayDistance[i] += distance;
      if (this.sprayDistance[i] < spacing) continue;
      this.sprayDistance[i] %= spacing;
      const surface = TILE_SURFACE[tile];
      if (surface === 'ice') continue;
      const side = (i % 2 ? 1 : -1) * (car.reversing ? -1 : 1);
      if (surface === 'snow' || (w.weather.snowCover > 0.35 && surface !== 'dirt' && surface !== 'mud' &&
          !isSnowFreePaving(tile) && !w.weather.isSheltered(p))) {
        const flakes = light || speed < 0.3 ? 1 : 2;
        w.particleManager.emitWheelSpray(p, dx / distance, dz / distance, side, speed, 0, 'snow', flakes);
        continue;
      }
      const loose = surface === 'mud' || surface === 'dirt' || surface === 'gravel' || surface === 'sand';
      const puddle = w.terrain.hasPuddleAt(p.x, p.z, tile);
      const moisture = puddle ? 1 : wet > 0 && !w.weather.isSheltered(p) ? wet : 0;
      if (!loose && Math.random() >= moisture) continue;
      const water = loose ? moisture * 0.6 : 1;
      const count = !light && moisture > 0.3 ? 2 : 1;
      w.particleManager.emitWheelSpray(p, dx / distance, dz / distance, side, speed, water, surface === 'sand' ? 'sand' : 'soil', count);
      if (puddle && i < 2) emitWaterRipple(p.x, p.z, 0.3 + speed * 0.5, 1.1);
    }
  }

  /** Painted terrain tile the foot is on, or null on a floor, prop, structure, water or in a cave. */
  private terrainTileUnder(p: THREE.Vector3, collider: RAPIER.Collider | null): TerrainTileType | null {
    const w = this.world!;
    const ud = (collider as unknown as { userData?: { pieceId?: string; surface?: FootSurface } } | null)?.userData;
    if (ud?.pieceId || ud?.surface || w.exploration.inCave) return null;
    if (Math.abs(p.y - w.terrain.getHeight(p.x, p.z)) >= 0.3) return null;
    return w.terrain.getTile(Math.floor(p.x), Math.floor(p.z));
  }

  /** What the foot landed on: building floor paint, structure/prop tag, wading water or the painted terrain tile. */
  private surfaceUnder(p: THREE.Vector3, collider: RAPIER.Collider | null): FootSurface {
    const w = this.world!;
    if (riverWorld.waterLevelAt3(p.x, p.y + 0.5, p.z) > p.y + 0.04) return 'water';
    const ud = (collider as unknown as { userData?: { pieceId?: string; pieceType?: string; surface?: FootSurface } } | null)?.userData;
    if (ud?.pieceId) {
      const type = ud.pieceType ?? '';
      if (type.startsWith('STONE')) return 'stone';
      const bm = w.character.buildAbility?.buildingManager;
      if (type.includes('FLOOR') && bm) return floorSurface(bm.wallPaintingSystem.getFaceWallpaper(ud.pieceId, 'top'));
      return 'wood';
    }
    if (ud?.surface) return ud.surface;
    if (w.exploration.inCave) return 'stone';
    const t = this.terrainTileUnder(p, collider);
    if (t !== null) {
      if (w.terrain.hasPuddleAt(p.x, p.z, t)) return 'water';
      const tile = TILE_SURFACE[t] ?? 'grass';
      // Play the underlying footstep on cleared paving and on dirt tracks.
      return w.weather.snowCover > 0.35 && tile !== 'dirt' && !isSnowFreePaving(t) && p.y > worldSettings.waterLevel + 0.3 ? 'snow' : tile;
    }
    return 'stone';
  }

  private playFootstep(intensity: number, point: THREE.Vector3, collider: RAPIER.Collider | null): void {
    const w = this.world;
    if (!w || this.paused || this.mode !== 'play' || !audioEngine.context) return;
    const surface = this.surfaceUnder(point, collider);
    // A step into a puddle's water: a splash ring (the wave simulation spreads it)
    if (surface === 'water') {
      const tile = this.terrainTileUnder(point, collider);
      if (tile !== null && w.terrain.hasPuddleAt(point.x, point.z, tile)) {
        emitWaterRipple(point.x + (Math.random() - 0.5) * 0.25, point.z + (Math.random() - 0.5) * 0.25, Math.min(1, 0.45 + intensity * 0.35), 1.4);
      }
    }
    // Rain soaks open ground: steps get a squelch layer (not under roofs, in caves or on floors)
    const weather = w.weather;
    const exposed = !w.exploration.inCave && !weather.isSheltered(point) && !(collider as unknown as { userData?: { pieceId?: string } } | null)?.userData?.pieceId;
    const wet = exposed ? weather.rainIntensity * (1 - weather.snowAmount) : 0;
    this.footsteps.step(surface, intensity, wet);
    this.coast.duck(intensity);
  }

  /**
   * A villager's footstep: only within earshot (checked before any physics query), then one short
   * ray for what they stand on and the same surfaces and rain layer as the player's steps.
   */
  private playNpcFootstep(intensity: number, agent: NPCAgent): void {
    const w = this.world;
    if (!w || this.paused || this.mode !== 'play' || !audioEngine.context) return;
    const feet = agent.getFeet(this.npcFeet);
    if (feet.distanceToSquared(this.listenerPos) > NPC_STEP_RANGE * NPC_STEP_RANGE) return;
    const ground = agent.groundUnder();
    const surface = this.surfaceUnder(feet, ground);
    const weather = w.weather;
    const exposed = !w.exploration.inCave && !weather.isSheltered(feet) && !(ground as unknown as { userData?: { pieceId?: string } } | null)?.userData?.pieceId;
    const wet = exposed ? weather.rainIntensity * (1 - weather.snowAmount) : 0;
    this.footsteps.stepAt(surface, intensity * 0.85, wet, feet);
  }

  public canCallVehicle(): boolean {
    const w = this.world;
    return !!w && this.mode === 'play' && !this.paused && !w.exploration.inCave &&
      !w.gameplay.sleeping && !w.exploration.fading && !w.character.isRagdoll &&
      ![w.vehicle, w.moped, w.boat, w.bulldozer].some((ride) => ride.isPlayerInside);
  }

  public callVehicle(choice: VehicleChoice): boolean {
    const w = this.world;
    if (!w || !this.canCallVehicle()) return false;
    const ok = choice === 'moped' ? w.moped.callTo(w.character)
      : choice === 'boat' ? w.boat.callTo(w.character) : this.callLandVehicle(w, choice);
    this.callbacks.onNotify(t(ok ? 'vehicle.called' : choice === 'boat' ? 'vehicle.noWater' : 'vehicle.noSpace'),
      ok ? 'info' : 'warning');
    return ok;
  }

  private callLandVehicle(w: GameWorld, choice: 'zaz' | 'bulldozer'): boolean {
    const ride = choice === 'zaz' ? w.vehicle : w.bulldozer;
    const p = w.character.getPosition();
    const facing = w.character.getFacingDirection();
    const yaw = Math.atan2(facing.x, facing.z);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const halfWidth = choice === 'zaz' ? 0.9 : 1.3;
    const halfLength = choice === 'zaz' ? 1.3 : 1.8;
    const halfHeight = choice === 'zaz' ? 0.8 : 1.3;
    const clearance = new w.physics.rapier.Cuboid(halfWidth, halfHeight, halfLength);
    const spot = new THREE.Vector3();
    const center = new THREE.Vector3();
    for (const [side, ahead] of [[3, 0], [-3, 0], [0, 4], [0, -4], [4, 2], [-4, 2], [0, 6], [0, -6]]) {
      spot.set(p.x + facing.z * side + facing.x * ahead, 0, p.z - facing.x * side + facing.z * ahead);
      const footprint = [[0, 0], [-halfWidth, -halfLength], [-halfWidth, halfLength],
        [halfWidth, -halfLength], [halfWidth, halfLength]];
      const surface = footprint.map(([right, forward]) => {
        const x = spot.x + facing.z * right + facing.x * forward;
        const z = spot.z - facing.x * right + facing.z * forward;
        const ground = w.terrain.getHeight(x, z);
        return { ground, water: riverWorld.waterLevelAt(x, z) };
      });
      const y = Math.max(...surface.map((point) => point.ground));
      if (Math.abs(y - (p.y - 0.75)) > 2.5 ||
          surface.some(({ ground, water }) => ground <= water + 0.08 || ground < y - 0.65)) continue;
      center.set(spot.x, y + halfHeight + 0.08, spot.z);
      if (w.physics.world.intersectionWithShape(center, rotation, clearance,
        w.physics.rapier.QueryFilterFlags.EXCLUDE_SENSORS, undefined, ride.collider)) continue;
      ride.place(spot.setY(y + (choice === 'zaz' ? 0.35 : 0.45)), yaw);
      return true;
    }
    return false;
  }

  private consumeKeyG(): boolean {
    const g = this.keyG;
    this.keyG = false;
    return g;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (this.paused) {
      if (e.code === 'Escape') this.callbacks.onPauseHotkey();
      return;
    }
    if (e.code === 'F1' || (e.code === 'Backquote' && DEV_TOOLS_ENABLED)) {
      e.preventDefault();
      this.setMode(this.mode === 'editor' ? 'play' : 'editor');
      return;
    }
    if (this.mode === 'editor') return;
    if (uiScreens.isOpen('vehicles')) {
      if (e.code === 'Escape' || (e.code === 'KeyV' && !e.repeat)) this.callbacks.onVehicleMenuHotkey(false);
      return;
    }
    if (this.world?.character.buildAbility?.handlePaintHotkey(e)) {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
      return;
    }
    if (e.code === 'KeyG' && !e.repeat) {
      this.keyG = true;
    } else if (e.code === 'KeyH' && DEV_TOOLS_ENABLED) {
      this.callbacks.onWireframeToggled(this.toggleWireframe());
    } else if (e.code === 'KeyV' && !e.repeat) {
      if (uiScreens.current === null) this.callbacks.onVehicleMenuHotkey();
    } else if (e.code === 'KeyM' && !e.repeat) {
      this.callbacks.onMapHotkey();
    } else if (e.code === 'KeyJ' && !e.repeat && this.world?.gameplay.workers) {
      const gp = this.world.gameplay;
      gp.openPanel(gp.panel === 'workers' ? null : 'workers');
    } else if (e.code === 'KeyQ') {
      this.callbacks.onInventoryHotkey();
    } else if (e.code === 'Escape') {
      // Esc closes what is open; with nothing open it pauses (App decides, it knows the panels)
      if (!this.world?.gameplay.panel) this.callbacks.onPauseHotkey();
      this.callbacks.onInventoryHotkey(false);
      this.callbacks.onMapHotkey(false);
      if (this.world?.gameplay.panel) this.world.gameplay.openPanel(null);
    }
  };

  private handleKeyUp = (): void => {};

  private handlePageHide = (): void => {
    this.flushRenderSettings();
    this.saveProgress();
  };

  private handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.camera.aspect = w / h;
    this.camera.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.pausedRedraw = true;
  };

  /** `window.dev` console helpers (dev builds only). */
  private createDevApi() {
    const w = this.world!;
    return {
      engine: this,
      world: w,
      /** Lands a bolt (after its warning) at x, z, or a few metres in front of the player. */
      strike: (x?: number, z?: number) => {
        const p = w.character.getPosition();
        const sx = x ?? p.x + 6, sz = z ?? p.z;
        w.lightning.schedule(sx, Math.max(w.terrain.getHeight(sx, sz), riverWorld.waterLevelAt(sx, sz)), sz);
      },
      /** Every apple tree grown and at `phase` (rest | bloom | fruit | ripe; default ripe). */
      apples: (phase?: 'rest' | 'bloom' | 'fruit' | 'ripe') => w.orchard.devGrow(phase),
      tp: (x: number, z: number, y?: number) =>
        w.character.respawn(new THREE.Vector3(x, (y ?? w.terrain.getHeight(x, z)) + 1.5, z)),
      time: (hour: number) => (worldSettings.timeOfDay = ((hour % 24) + 24) % 24),
      weather: (type: Parameters<WeatherSystem['setWeather']>[0]) => w.weather.setWeather(type),
      /** Jump to the first day of a season ('spring' | 'summer' | 'autumn' | 'winter'). */
      season: (s: Season) => (worldSettings.season = s),
      /** Rainbow as after a rain (needs daytime; try time(8) or time(17)). */
      rainbow: () => w.weather.devRainbow(),
      /** Automatic weather on/off, and the upcoming states. */
      weatherAuto: (on = true) => (w.weather.director.auto = on),
      forecast: () => w.weather.director.forecast().map((f) => ({ ...f })),
      water: (level: number) => (worldSettings.waterLevel = level),
      give: (itemId: string, n = 1) => w.inventoryManager.addItem(itemId, n),
      /** An enemy ('hedgehog' | 'dragon' | 'shark' | 'spider') a few metres from the player. */
      enemy: (kind: PestKind) => !!w.gameplay.pests.spawnNear(kind, w.character.getPosition(), !!w.exploration.inCave),
      spawn: (type: string, x: number, z: number, rot = 0, scale = 1) => w.props.add(type, x, z, rot, scale),
      save: (slot = 'dev') => w.saves.save(slot),
      load: (slot = 'dev') => w.saves.load(slot),
      editor: (on = true) => this.setMode(on ? 'editor' : 'play'),
      stats: () => ({ ...this.renderer.info.render, ...this.renderer.info.memory }),
      npcPath: (on = true) => {
        w.gameplay.companion?.setDebug(on);
        w.gameplay.workers?.setDebug(on);
      },
      /** Storage chest stock: `dev.storage.list()`, `dev.storage.put('dish_bread', 5)`. */
      storage: {
        list: () => w.gameplay.storage?.list(),
        put: (id: string, n = 1) => w.gameplay.storage?.put(id, n),
      },
      /** Farmhands: `dev.workers.list()`, `dev.workers.hire(n)` near the player (up to MAX_WORKERS). */
      workers: {
        list: () =>
          w.gameplay.workers?.workers.map((x) => ({ name: x.name, role: x.role, energy: Math.round(x.energy), food: Math.round(x.food), activity: x.activity, errand: x.errand, task: x.task?.key ?? null, carry: x.carry.map((c) => `${c.itemId}x${c.amount}`).join(','), done: x.jobsDone, bed: x.bed?.key ?? null })),
        food: (v: number) => w.gameplay.workers?.workers.forEach((x) => (x.food = v)),
        role: (role: WorkerRole) => w.gameplay.workers?.workers.forEach((x) => x.setRole(role)),
        jobs: () => w.gameplay.workers?.board?.counts(),
        hire: (n = 1) => {
          let hired = 0;
          for (let i = 0; i < n; i++) {
            const p = w.character.getPosition();
            if (!w.gameplay.workers?.spawn(new THREE.Vector3(p.x + 2 + Math.random() * 2, 0, p.z + Math.random() * 2))) break;
            hired++;
          }
          return `${hired} hired, ${w.gameplay.workers?.workers.length ?? 0}/${MAX_WORKERS}`;
        },
        energy: (v: number) => w.gameplay.workers?.workers.forEach((x) => (x.energy = v)),
      },
      /** Rivers: defs, samples (`riverWorld.get(id)`), water queries. */
      rivers: riverWorld,
      /** Wildlife: `dev.wild.stats`, `dev.wild.enabled = false` to measure its cost. */
      wild: w.wildlife,
      shadows: w.shadows,
      /** Interior daylight: `dev.interiors.stats`, `interiorSettings` via `dev.interiorSettings`. */
      interiors: w.interiors,
      /** Lamp-lit window glass: `dev.windowGlow.stats`. */
      windowGlow: w.windowGlow,
      /** Ground light bake: `dev.groundLight()` = { lamps, spills, ms }. */
      groundLight: () => w.nightLighting.groundStats,
      interiorSettings,
      grass: w.grass,
    };
  }
}

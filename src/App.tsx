import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BuildingTelemetry } from './building/types/BuildingTypes';
import { GameEngine, type LoadingStage, DevStats, EngineMode, DEV_TOOLS_ENABLED } from './engine/GameEngine';
import { GameplayHudState } from './gameplay/GameplayManager';
import { useConsoleLog } from './hooks/useConsoleLog';
import { useToast } from './hooks/useToast';
import { useBuildingControls } from './hooks/useBuildingControls';
import { useSceneFileTransfer } from './hooks/useSceneFileTransfer';
import { BuildingHUD } from './components/BuildingHUD';
import { HeartopiaPaintingHUD } from './components/HeartopiaPaintingHUD';
import { DebugPanel } from './components/DebugPanel';
import { ViewportHUD } from './components/ViewportHUD';
import { ControlsOverlay } from './components/ControlsOverlay';
import { ConsoleFooter } from './components/ConsoleFooter';
import { HeartopiaInventoryHUD } from './components/HeartopiaInventoryHUD';
import { InteractionPrompts } from './components/InteractionPrompts';
import { promptStore } from './components/promptStore';
import { GameHUD } from './components/game/GameHUD';
import { ShopPanel } from './components/game/ActivityPanels';
import { CookingPanel } from './components/game/CookingPanel';
import { WorkersPanel } from './components/game/WorkersPanel';
import { WorkerRadialMenu } from './components/game/WorkerRadialMenu';
import { WorkerDialoguePanel } from './components/game/WorkerDialoguePanel';
import { NpcSubtitle } from './components/game/NpcSubtitle';
import { StoragePanel } from './components/game/StoragePanel';
import { ShipPanel } from './components/game/ShipPanel';
import { WorldMap } from './components/game/WorldMap';
import { MapMarkerHUD } from './components/game/MapMarkerHUD';
import { SavingBadge } from './components/game/SavingBadge';
import { PauseMenu } from './components/game/PauseMenu';
import { VehicleMenu } from './components/game/VehicleMenu';
import { EditorUI } from './components/editor/EditorUI';
import { useLang, dataName, t } from './i18n/i18n';
import { isPreciousOreItem } from './inventory/types/InventoryTypes';
import { uiScreens } from './ui/UiScreens';
import { ErrorOverlay, JsonDropOverlay, LoadingOverlay, ToastPill } from './components/ViewportOverlays';

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [engine, setEngine] = useState<GameEngine | null>(null);
  const [loading, setLoading] = useState<LoadingStage | 'ready' | null>('physics');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Live state pushed from the simulation loop (throttled by GameEngine)
  const [buildingTelemetry, setBuildingTelemetry] = useState<BuildingTelemetry | null>(null);
  const [hud, setHud] = useState<GameplayHudState | null>(null);
  const [mode, setMode] = useState<EngineMode>('play');
  const [devStats, setDevStats] = useState<DevStats | null>(null);
  const [, setEditorTick] = useState(0);

  const [isWireframe, setIsWireframe] = useState(false);
  const [isInventoryOpen, setIsInventoryOpen] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [isVehicleMenuOpen, setIsVehicleMenuOpen] = useState(false);
  const [showConsole, setShowConsole] = useState(false);
  const [showCharacterInspector, setShowCharacterInspector] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pausedAtRef = useRef(0);

  useLang();
  const { logs, addLog, clearLogs } = useConsoleLog();
  const { toast, showToast } = useToast();
  const building = useBuildingControls(engine, setBuildingTelemetry, addLog, showToast);
  const sceneFiles = useSceneFileTransfer(engine, buildingTelemetry, setBuildingTelemetry, addLog, showToast);

  const world = engine?.world ?? null;
  const character = world?.character ?? null;
  const buildAbility = character?.buildAbility;

  const notify = useCallback(
    (text: string, type: 'success' | 'info' | 'warn' | 'warning' = 'info') =>
      showToast({ text, type: type === 'warning' ? 'warn' : type }),
    [showToast]
  );

  // Open state of the App-side screens, kept in refs too: UiScreens asks for them synchronously
  const inventoryOpenRef = useRef(false);
  const mapOpenRef = useRef(false);
  const vehicleMenuOpenRef = useRef(false);

  /**
   * `undefined` toggles the backpack; the input manager unlocks the cursor while it is open. Opening
   * goes through UiScreens: it closes whatever else is open, or is refused (pause menu, asleep).
   */
  const handleToggleInventory = (open?: boolean) => {
    const prev = inventoryOpenRef.current;
    const next = open ?? !prev;
    if (next === prev || (next && !uiScreens.request('inventory'))) return;
    inventoryOpenRef.current = next;
    setIsInventoryOpen(next);
    engineRef.current?.input.setInventoryMode(next);
    // The abilities check the inventory manager's flag (no tool use behind the open backpack)
    engineRef.current?.world?.inventoryManager.setOpen(next);
  };

  const setPaused = (paused: boolean) => {
    const e = engineRef.current;
    if (!e || e.mode === 'editor') return;
    if (paused && !uiScreens.request('pause')) return;
    e.setPaused(paused);
    pausedAtRef.current = paused ? performance.now() : 0;
    e.input.setInventoryMode(paused || inventoryOpenRef.current || mapOpenRef.current || !!e.world?.gameplay.panel);
    setIsPaused(paused);
  };

  /** Escape: pause, unless Escape is about to close the backpack, map or build mode. */
  const handlePauseHotkey = () => {
    const e = engineRef.current;
    if (!e) return;
    // Escape closes an open screen first (the engine and the build mode handle that); it pauses only while just playing
    if (!e.isPaused && uiScreens.current !== null) return;
    // The same Escape that released the mouse (and so already paused) must not resume at once
    if (e.isPaused && performance.now() - pausedAtRef.current < 250) return;
    setPaused(!e.isPaused);
  };

  /** The map frees the cursor like the backpack. */
  const handleToggleMap = (open?: boolean) => {
    const prev = mapOpenRef.current;
    const next = open ?? !prev;
    if (next === prev || (next && !uiScreens.request('map'))) return;
    mapOpenRef.current = next;
    setIsMapOpen(next);
    engineRef.current?.input.setInventoryMode(next);
  };

  const handleToggleVehicleMenu = (open?: boolean) => {
    const engine = engineRef.current;
    const next = open ?? !vehicleMenuOpenRef.current;
    if (!engine || next === vehicleMenuOpenRef.current) return;
    if (next && (!engine.canCallVehicle() || uiScreens.current !== null || !uiScreens.request('vehicles'))) return;
    vehicleMenuOpenRef.current = next;
    setIsVehicleMenuOpen(next);
    engine.input.setInventoryMode(next);
    engine.world?.inventoryManager.setOpen(next);
  };

  // The App-side screens in UiScreens (the engine registers build, paint, panels and the editor)
  useEffect(() => {
    const off = [
      uiScreens.register('inventory', { isOpen: () => inventoryOpenRef.current, close: () => handleToggleInventory(false) }),
      uiScreens.register('map', { isOpen: () => mapOpenRef.current, close: () => handleToggleMap(false) }),
      uiScreens.register('vehicles', { isOpen: () => vehicleMenuOpenRef.current, close: () => handleToggleVehicleMenu(false) }),
      uiScreens.register('pause', { isOpen: () => !!engineRef.current?.isPaused, close: () => setPaused(false) }),
    ];
    return () => off.forEach((f) => f());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!containerRef.current) return;

    let hideLoading: number | undefined;
    const gameEngine = new GameEngine(containerRef.current, {
      onLoadingStage: setLoading,
      onReady: () => {
        setLoading('ready');
        hideLoading = window.setTimeout(() => setLoading(null), 220);
      },
      onError: (message) => {
        setErrorMsg(message);
        setLoading(null);
      },
      onLog: addLog,
      onStats: () => {},
      onBuildingTelemetry: setBuildingTelemetry,
      onFarmingPrompt: promptStore.setFarm,
      onGatherPrompt: promptStore.setGather,
      onGameplayPrompt: promptStore.setPlay,
      onRide: promptStore.setRide,
      onResourcesGathered: (items) => {
        const inventory = engineRef.current?.world?.inventoryManager;
        const text = items.map(({ itemId, amount }) => {
          const item = inventory?.getItem(itemId);
          const received = `+${amount} ${dataName('item', itemId, item?.name ?? itemId)}`;
          return item && isPreciousOreItem(itemId) ? `${received} · ${t('gather.oreTotal', { total: item.count })}` : received;
        }).join(', ');
        showToast({ text, type: 'success' });
      },
      onWireframeToggled: setIsWireframe,
      onInventoryHotkey: handleToggleInventory,
      onMapHotkey: handleToggleMap,
      onVehicleMenuHotkey: handleToggleVehicleMenu,
      onPauseHotkey: handlePauseHotkey,
      onGameplayHud: setHud,
      onNotify: (text, type) => notify(text, type),
      onModeChange: setMode,
      onEditorChanged: () => setEditorTick((t) => t + 1),
      onDevStats: setDevStats,
    });
    engineRef.current = gameEngine;
    setEngine(gameEngine);

    return () => {
      clearTimeout(hideLoading);
      gameEngine.dispose();
      engineRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Browsers spend the first Escape on releasing the mouse: losing the lock while just playing
  // (no backpack, map, panel or build mode freed it) opens the pause menu like games do
  useEffect(() => {
    if (!engine) return;
    const onLockChange = () => {
      if (document.pointerLockElement || document.hidden) return;
      const inp = engine.input;
      if (engine.mode !== 'play' || engine.isPaused || inp.isInventoryOpen || inp.isBuildMode || inp.isPaintMode || inp.isTerrainMode) return;
      if (engine.world?.gameplay.panel) return;
      setPaused(true);
    };
    document.addEventListener('pointerlockchange', onLockChange);
    return () => document.removeEventListener('pointerlockchange', onLockChange);
  }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps

  // Panels free the mouse cursor like the backpack does
  const panelOpen = !!hud?.panel;
  useEffect(() => {
    engine?.input.setInventoryMode(panelOpen || isInventoryOpen || vehicleMenuOpenRef.current);
  }, [panelOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const isEditor = mode === 'editor';
  const isBuildingUI = !!(buildingTelemetry?.isBuildModeActive || buildingTelemetry?.isPaintingModeActive);
  const closePanel = () => world?.gameplay.openPanel(null);
  // The touch controls make room for the build / paint HUD (ControlsOverlay reads html[data-building])
  useEffect(() => {
    if (isBuildingUI) document.documentElement.dataset.building = '1';
    else delete document.documentElement.dataset.building;
  }, [isBuildingUI]);

  return (
    <div className="flex h-[100dvh] w-screen bg-[#0c0c0c] text-[#e0e0e0] select-none overflow-hidden">
      <main className="flex-1 relative overflow-hidden" {...sceneFiles.dropHandlers}>
        {/* 3D Canvas Container */}
        <div
          ref={containerRef}
          onClick={() => {
            if (!isEditor && !buildAbility?.isBuildModeActive && !buildAbility?.isPaintingModeActive && !panelOpen) {
              engine?.input.requestPointerLock();
            }
          }}
          className={`absolute inset-0 w-full h-full ${isEditor ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}`}
        />

        {!loading && !errorMsg && world && (
          <>
            {isEditor ? (
              <EditorUI
                engine={engine!}
                stats={devStats}
                isWireframe={isWireframe}
                onToggleWireframe={() => setIsWireframe(engine!.toggleWireframe())}
                showConsole={showConsole}
                onToggleConsole={() => setShowConsole((v) => !v)}
                showCharacterInspector={showCharacterInspector}
                onToggleCharacterInspector={() => setShowCharacterInspector((v) => !v)}
                notify={notify}
              />
            ) : (
              <>
                <ViewportHUD isWireframe={isWireframe} hideHearts={isBuildingUI} telemetry={character?.telemetry} camera={engine?.camera ?? null}>
                  {engine && !isBuildingUI && !isMapOpen && !isInventoryOpen && !isPaused && !panelOpen && !hud?.inCave && (
                    <MapMarkerHUD world={world} camera={engine.camera.camera} />
                  )}
                </ViewportHUD>
                <ControlsOverlay inputManager={engine?.input ?? null} telemetry={character?.telemetry} bulldozer={world.bulldozer} />

                <GameHUD
                  hud={hud}
                  inventory={world.inventoryManager}
                  hidden={isBuildingUI}
                  devToolsEnabled={DEV_TOOLS_ENABLED}
                  onOpenBackpack={() => handleToggleInventory()}
                  onToggleBuild={building.toggleBuildMode}
                  onOpenEditor={() => engine!.setMode('editor')}
                  onOpenMap={() => handleToggleMap()}
                  onOpenVehicles={() => handleToggleVehicleMenu()}
                  onPause={() => setPaused(true)}
                  onOpenWorkers={world.gameplay.workers ? () => world.gameplay.openPanel(world.gameplay.panel === 'workers' ? null : 'workers') : undefined}
                  onAction={(a) => world.gameplay.runAction(a)}
                  onFishHold={(d) => world.gameplay.setFishHold(d)}
                  onFishDepth={(n) => world.gameplay.fishing.adjustDepth(n)}
                />

                {buildingTelemetry && (
                  <>
                    {isBuildingUI && !buildingTelemetry.isPaintingModeActive && (
                      <BuildingHUD
                        telemetry={buildingTelemetry}
                        inputManager={engine?.input}
                        onToggleBuildMode={building.toggleBuildMode}
                        onTogglePaintMode={building.togglePaintMode}
                        onSelectPiece={building.selectPiece}
                        onSelectBlueprint={building.selectBlueprint}
                        onStartBlueprintSelection={building.startBlueprintSelection}
                        onCancelBlueprintTool={building.cancelBlueprintTool}
                        onSaveSelectedBlueprint={building.saveSelectedBlueprint}
                        onRotatePiece={building.rotatePiece}
                        onToggleSnap={building.toggleSnap}
                        onDemolish={building.demolish}
                        onPlace={building.place}
                        onConfirmWalls={building.confirmWalls}
                        onConfirmFloors={building.confirmFloors}
                        onConfirmFoundations={building.confirmFoundations}
                        onConfirmAll={building.confirmAll}
                        onSetRoofStyle={building.setRoofStyle}
                        onSetRoofAtticFinish={building.setRoofAtticFinish}
                        onToggleGableWindowTool={building.toggleGableWindowTool}
                        onSetCurtainStyle={building.setCurtainStyle}
                        onToggleCurtain={building.toggleCurtain}
                        onSelectHouseRoofTool={building.selectHouseRoofTool}
                        onDormerAction={building.dormerAction}
                      />
                    )}
                    {buildingTelemetry.isPaintingModeActive && (
                      <HeartopiaPaintingHUD
                        telemetry={buildingTelemetry}
                        onTogglePaintMode={building.togglePaintMode}
                        onSwitchToBuild={building.switchToBuild}
                        onSelectWallpaper={building.selectWallpaper}
                        onSelectTool={building.selectPaintingTool}
                        onApply={building.place}
                        onUndo={building.undoPaint}
                        onRedo={building.redoPaint}
                      />
                    )}
                  </>
                )}

                {!isBuildingUI && (
                  <>
                    <InteractionPrompts
                      inventoryManager={world.inventoryManager}
                      onOpenInventory={() => handleToggleInventory(true)}
                    />
                  </>
                )}

                <HeartopiaInventoryHUD
                  inventoryManager={world.inventoryManager}
                  isOpen={isInventoryOpen}
                  onClose={() => handleToggleInventory(false)}
                  onEquipItem={(itemId: string) => character?.model.equipToolOrProp(itemId)}
                />

                {!isBuildingUI && hud && !hud.inCave && <SavingBadge />}
                {isMapOpen && <WorldMap world={world} heading={engine!.getHeading} onClose={() => handleToggleMap(false)} />}
                {isVehicleMenuOpen && (
                  <VehicleMenu
                    onChoose={(choice) => {
                      if (engine?.callVehicle(choice)) handleToggleVehicleMenu(false);
                    }}
                    onClose={() => handleToggleVehicleMenu(false)}
                  />
                )}

                {isPaused && (
                  <PauseMenu
                    onResume={() => setPaused(false)}
                    onSave={() => {
                      const saved = engine?.saveProgress();
                      showToast({ text: t(saved ? 'pause.saved' : 'pause.saveFailed'), type: saved ? 'success' : 'warn' });
                    }}
                    respawnAt={hud?.respawnAt ?? 'spawn'}
                    onRespawn={() => {
                      setPaused(false);
                      engine?.respawnPlayer();
                    }}
                  />
                )}

                {hud?.panel === 'cook' && <CookingPanel gameplay={world.gameplay} inventory={world.inventoryManager} onClose={closePanel} />}
                {hud?.panel === 'shop' && <ShopPanel hud={hud} gameplay={world.gameplay} inventory={world.inventoryManager} onClose={closePanel} />}
                {hud?.panel === 'ship' && <ShipPanel gameplay={world.gameplay} inventory={world.inventoryManager} onClose={closePanel} />}
                {hud?.panel === 'workers' && <WorkersPanel gameplay={world.gameplay} inventory={world.inventoryManager} onClose={closePanel} />}
                {hud?.panel === 'workerMenu' && <WorkerRadialMenu gameplay={world.gameplay} />}
                {hud?.panel === 'workerDialogue' && <WorkerDialoguePanel gameplay={world.gameplay} />}
                {!isPaused && <NpcSubtitle voice={world.gameplay.npcVoice} />}
                {hud?.panel === 'storage' && <StoragePanel gameplay={world.gameplay} inventory={world.inventoryManager} onClose={closePanel} />}
              </>
            )}
          </>
        )}

        {/* Doorway fade (caves, lighthouse lookout, sleep, respawn) */}
        <div
          className={`absolute inset-0 z-[45] bg-black pointer-events-none transition-opacity ${hud?.sleeping ? 'duration-700' : 'duration-300'}`}
          style={{ opacity: hud?.fading ? 1 : 0 }}
        />
        {hud?.sleeping && (
          <div className="absolute inset-0 z-[46] flex flex-col items-center justify-center pointer-events-none text-white/85 animate-pulse">
            <span className="text-4xl font-extrabold tracking-[0.3em]">Z z z</span>
            <span className="mt-2 text-sm font-semibold">{t('sleep.zzz')}</span>
          </div>
        )}
        {toast && <ToastPill toast={toast} />}
        {sceneFiles.isDragOver && <JsonDropOverlay />}
        {loading && <LoadingOverlay stage={loading} />}
        {errorMsg && <ErrorOverlay message={errorMsg} />}

        {isEditor && showConsole && (
          <div className="absolute bottom-10 left-[19rem] right-2 z-40 pointer-events-auto">
            <ConsoleFooter logs={logs} onClearLogs={clearLogs} isExpanded={true} setIsExpanded={() => setShowConsole(false)} />
          </div>
        )}
      </main>

      {isEditor && showCharacterInspector && world && (
        <DebugPanel
          controller={character}
          camera={engine?.camera ?? null}
          physics={world.physics}
          debugRenderer={world.debugRenderer}
          onTeleport={() => character?.respawn()}
          onClose={() => setShowCharacterInspector(false)}
        />
      )}
    </div>
  );
}

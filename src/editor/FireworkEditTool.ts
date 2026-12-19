import * as THREE from 'three';
import { FIREWORK_PRESETS, Fireworks, MAX_FIREWORKS, type FireworkSettings, type FireworkStyle } from '../particles/Fireworks';
import type { TerrainSystem } from '../world/TerrainSystem';
import { riverWorld } from '../world/rivers/RiverWorld';
import { FireworkSounds } from '../audio/FireworkSounds';

interface LaunchPoint {
  id: number;
  marker: THREE.Group;
  settings: FireworkSettings;
}

export class FireworkEditTool {
  private readonly effects: Fireworks;
  private readonly sounds = new FireworkSounds();
  private readonly markers = new THREE.Group();
  private readonly ring = new THREE.RingGeometry(0.31, 0.43, 24).rotateX(-Math.PI * 0.5);
  private readonly tube = new THREE.CylinderGeometry(0.085, 0.12, 0.42, 8);
  private readonly selectedMaterial = new THREE.MeshBasicMaterial({ color: 0xffdc80, side: THREE.DoubleSide });
  private readonly markerMaterial = new THREE.MeshBasicMaterial({ color: 0xf099ff, side: THREE.DoubleSide });
  private nextId = 1;
  private draft = { ...FIREWORK_PRESETS.chrysanthemum };
  private readonly points: LaunchPoint[] = [];
  private selected: LaunchPoint | null = null;
  private previewActive = false;
  private placementArmed = false;
  public onPlacementChange: (() => void) | null = null;

  constructor(scene: THREE.Scene, private readonly terrain: TerrainSystem) {
    this.effects = new Fireworks(scene, this.sounds);
    this.markers.name = 'Editor firework launch points';
    this.markers.visible = false;
    scene.add(this.markers);
  }

  public get launchPoints(): readonly LaunchPoint[] { return this.points; }
  public get selectedId(): number | null { return this.selected?.id ?? null; }
  public get settings(): FireworkSettings { return this.selected?.settings ?? this.draft; }
  public get picking(): boolean { return this.placementArmed; }
  public set picking(armed: boolean) {
    if (this.placementArmed === armed) return;
    this.placementArmed = armed;
    this.onPlacementChange?.();
  }

  public setEditorActive(active: boolean): void {
    this.previewActive = active;
    if (!active) this.effects.stop();
  }

  public setVisible(visible: boolean): void {
    if (visible) this.sounds.warm();
    this.markers.visible = visible;
    if (!visible) this.picking = false;
  }

  public isDry(x: number, y: number, z: number): boolean {
    return y > riverWorld.waterLevelAt(x, z) + 0.04;
  }

  public place(point: THREE.Vector3): boolean {
    if (!this.previewActive || !this.picking || this.points.length >= MAX_FIREWORKS || !this.isDry(point.x, point.y, point.z)) return false;
    const marker = new THREE.Group();
    marker.position.copy(point);
    const ring = new THREE.Mesh(this.ring, this.markerMaterial);
    ring.position.y = 0.05;
    const tube = new THREE.Mesh(this.tube, this.markerMaterial);
    tube.position.y = 0.21;
    marker.add(ring, tube);
    this.markers.add(marker);
    const placed = { id: this.nextId++, marker, settings: { ...this.settings } };
    this.points.push(placed);
    this.select(placed.id);
    this.picking = false;
    return true;
  }

  public select(id: number): void {
    this.selected = this.points.find((point) => point.id === id) ?? null;
    for (const point of this.points) {
      const material = point === this.selected ? this.selectedMaterial : this.markerMaterial;
      for (const mesh of point.marker.children as THREE.Mesh[]) mesh.material = material;
    }
  }

  public removeSelected(): void {
    if (!this.selected) return;
    this.draft = { ...this.selected.settings };
    this.selected.marker.removeFromParent();
    this.points.splice(this.points.indexOf(this.selected), 1);
    this.select(this.points.at(-1)?.id ?? 0);
  }

  public setPreset(style: FireworkStyle): void {
    Object.assign(this.settings, FIREWORK_PRESETS[style]);
  }

  public launch(all = false): string | null {
    if (!this.previewActive) return null;
    const points = all ? this.points : this.selected ? [this.selected] : [];
    if (points.length === 0) return 'Спочатку поставте точку запуску.';
    if (points.length > this.effects.available) return 'Дочекайтеся завершення поточного запуску.';
    for (const { marker } of points) {
      const { x, z } = marker.position;
      if (!this.isDry(x, this.terrain.getHeight(x, z), z)) return 'Точка запуску опинилася під водою.';
    }
    for (const { marker, settings } of points) {
      const { x, z } = marker.position;
      this.effects.launch(x, this.terrain.getHeight(x, z), z, settings);
    }
    return null;
  }

  public update(dt: number, cameraPosition: THREE.Vector3) {
    if (!this.previewActive) return null;
    if (this.markers.visible) {
      for (const { marker } of this.points) {
        marker.position.y = this.terrain.getHeight(marker.position.x, marker.position.z);
      }
    }
    return this.effects.update(dt, cameraPosition);
  }

  public dispose(): void {
    this.effects.dispose();
    this.markers.removeFromParent();
    this.ring.dispose();
    this.tube.dispose();
    this.markerMaterial.dispose();
    this.selectedMaterial.dispose();
    this.points.length = 0;
    this.selected = null;
  }
}

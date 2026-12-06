import * as THREE from 'three';
import type { BridgeSystem } from '../world/BridgeSystem';
import { pickPierAnchor, pierEdges, pierOverlaps, type PierAnchor, type PierEdge } from '../world/PierEdges';
import {
  BRIDGE_DEFAULTS, BRIDGE_LANDING_LIFT, MAX_BRIDGES, MAX_BRIDGE_SPAN, MIN_BRIDGE_SPAN, PIER_DEFAULTS,
  PIER_WATER_CLEARANCE,
  bridgeSpan, isBridgeDef, type BridgeDef, type BridgeSettings,
} from '../world/BridgeTypes';

type End = 'a' | 'b';
type Draft = BridgeSettings & { id: string; a: BridgeDef['a'] | null; b: BridgeDef['b'] | null };
type BridgeState = BridgeDef | undefined;
export type BridgePlacement = THREE.Vector3 | PierAnchor;

export class BridgeEditTool {
  public draft: Draft = this.newDraft();
  public selected: string | null = null;
  public picking: End | null = 'a';
  public edited = false;
  public extending = false;
  private originAnchor?: PierAnchor;
  private targetAttached = false;
  private edgeRevision = -1;
  private edges: PierEdge[] = [];

  private readonly helpers = new THREE.Group();
  private readonly markerGeometry = new THREE.SphereGeometry(0.12, 10, 8);
  private readonly a = this.makeMarker(0x38bdf8);
  private readonly b = this.makeMarker(0xfbbf24);
  private readonly aim = this.makeMarker(0xffffff);
  private preview: ReturnType<BridgeSystem['preview']> | null = null;
  private hidden: string | null = null;
  private previewDirty = true;
  private nextAimPreview = 0;
  private aimPreviewPoint: BridgeDef['b'] | null = null;

  constructor(
    scene: THREE.Scene,
    private readonly bridges: BridgeSystem,
    private readonly touch: () => void,
    private readonly record: (label: string, id: string, before: BridgeState) => void,
  ) {
    this.helpers.name = 'BridgeEditorPreview';
    this.helpers.visible = false;
    this.helpers.add(this.a, this.b, this.aim);
    scene.add(this.helpers);
  }

  private makeMarker(color: number): THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> {
    const marker = new THREE.Mesh(this.markerGeometry, new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
    marker.renderOrder = 22;
    marker.visible = false;
    return marker;
  }

  private newDraft(settings: BridgeSettings = BRIDGE_DEFAULTS): Draft {
    return { ...settings, id: `bridge_${THREE.MathUtils.generateUUID()}`, a: null, b: null };
  }

  public get span(): number {
    return this.draft.a && this.draft.b ? bridgeSpan(this.draft.a, this.draft.b) : 0;
  }

  public get isPier(): boolean {
    return this.draft.kind === 'pier';
  }

  public get definition(): BridgeDef | undefined {
    return isBridgeDef(this.draft) ? this.draft : undefined;
  }

  public get list(): BridgeDef[] {
    return this.bridges.serialize();
  }

  public get atLimit(): boolean {
    return !this.selected && this.list.length >= MAX_BRIDGES;
  }

  public get spanInvalid(): boolean {
    return !!this.draft.a && !!this.draft.b && (this.span < MIN_BRIDGE_SPAN || this.span > MAX_BRIDGE_SPAN);
  }

  public get canApply(): boolean {
    return !this.picking && this.edited && !this.atLimit && !!this.definition && !this.overlapping;
  }

  public get overlapping(): boolean {
    if (!this.extending) return false;
    const def = this.definition;
    return !!def && this.list.some((other) => other.kind === 'pier' && pierOverlaps(def, other));
  }

  public setVisible(visible: boolean): void {
    if (this.helpers.visible === visible) return;
    this.helpers.visible = visible;
    this.previewDirty = true;
    if (!visible) {
      this.clearPreview();
      this.aim.visible = false;
    }
  }

  public select(id: string | null): void {
    const def = id ? this.bridges.get(id) : undefined;
    this.selected = def?.id ?? null;
    this.draft = def ?? this.newDraft(this.draft);
    this.picking = def ? null : 'a';
    this.edited = false;
    this.extending = false;
    this.originAnchor = undefined;
    this.targetAttached = false;
    this.changed();
  }

  public reset(): void {
    this.draft = this.newDraft();
    this.select(null);
  }

  public start(kind?: 'pier'): void {
    if (kind !== this.draft.kind) {
      this.draft = this.newDraft(kind === 'pier' ? PIER_DEFAULTS : BRIDGE_DEFAULTS);
    }
    this.select(null);
  }

  public startExtension(wide = false): void {
    if (this.list.length >= MAX_BRIDGES) return;
    this.draft = this.newDraft({ ...PIER_DEFAULTS, width: wide ? 8 : PIER_DEFAULTS.width });
    this.select(null);
    this.extending = true;
    this.touch();
  }

  public pickEdge(ray: THREE.Ray): PierAnchor | null {
    if (this.edgeRevision !== this.bridges.revision) {
      this.edges = this.list.filter((def) => def.kind === 'pier').flatMap(pierEdges);
      this.edgeRevision = this.bridges.revision;
    }
    return pickPierAnchor(ray, this.edges, this.draft.width, this.originAnchor);
  }

  public projectExtension(hit: THREE.Vector3): THREE.Vector3 | null {
    const anchor = this.originAnchor;
    if (!anchor) return null;
    const { point, outward } = anchor;
    const distance = (hit.x - point.x) * outward.x + (hit.z - point.z) * outward.z;
    if (distance < MIN_BRIDGE_SPAN) return null;
    return hit.set(point.x + outward.x * distance, hit.y, point.z + outward.z * distance);
  }

  public heightLocked(end: End): boolean {
    return this.extending && (end === 'a' || this.targetAttached);
  }

  public beginPick(end: End): void {
    this.picking = end;
    this.touch();
  }

  public cancel(): void {
    if (this.picking && (this.selected || (this.draft.a && this.draft.b))) {
      this.picking = null;
      this.touch();
      return;
    }
    this.select(this.selected);
  }

  public pointerDown(hit: BridgePlacement): void {
    if (!this.picking || this.atLimit) return;
    const end = this.picking;
    if (end === 'a' && 'point' in hit) this.originAnchor = hit;
    if (end === 'b') this.targetAttached = 'point' in hit;
    this.draft = {
      ...this.draft,
      [end]: this.pointAt(end, hit),
    };
    this.picking = this.draft.a ? this.draft.b ? null : 'b' : 'a';
    this.edited = true;
    this.changed();
  }

  private pointAt(end: End, hit: BridgePlacement): BridgeDef['a'] {
    if ('point' in hit) {
      const { x, y, z } = hit.point;
      return { x, y, z };
    }
    const y = this.isPier && end === 'b'
      ? Math.max(this.draft.a?.y ?? -Infinity, hit.y + PIER_WATER_CLEARANCE)
      : hit.y + BRIDGE_LANDING_LIFT;
    return { x: hit.x, y, z: hit.z };
  }

  public setSettings(settings: Partial<BridgeSettings>): void {
    this.draft = { ...this.draft, ...settings };
    this.edited = true;
    this.changed();
  }

  public setHeight(end: End, y: number): void {
    const point = this.draft[end];
    if (!point || !Number.isFinite(y) || this.heightLocked(end)) return;
    this.draft = { ...this.draft, [end]: { ...point, y: THREE.MathUtils.clamp(y, -256, 256) } };
    this.edited = true;
    this.changed();
  }

  public apply(): void {
    const def = this.definition;
    if (!def || !this.canApply) return;
    const before = this.bridges.get(def.id);
    this.clearPreview();
    this.bridges.set(def.id, def);
    const name = def.kind === 'pier' ? 'причал' : 'міст';
    this.record(before ? `Змінено ${name}` : `Збудовано ${name}`, def.id, before);
    this.select(def.id);
  }

  public deleteSelected(): void {
    const id = this.selected;
    const before = id ? this.bridges.get(id) : undefined;
    if (!before) return;
    this.clearPreview();
    this.bridges.set(before.id);
    this.record(before.kind === 'pier' ? 'Видалено причал' : 'Видалено міст', before.id, before);
    this.select(null);
  }

  public restore(id: string, def: BridgeState): void {
    this.clearPreview();
    this.bridges.set(id, def);
    this.select(def?.id ?? null);
  }

  public update(hit: BridgePlacement | null): void {
    if (!this.helpers.visible) return;
    const target = this.picking && hit ? this.pointAt(this.picking, hit) : null;
    this.aim.visible = !!target;
    if (target) this.aim.position.set(target.x, target.y + 0.06, target.z);
    const aimedEnd = this.isPier && this.picking === 'b' && !this.draft.b ? target : null;
    const last = this.aimPreviewPoint;
    if (aimedEnd ? !last || Math.hypot(aimedEnd.x - last.x, aimedEnd.z - last.z, aimedEnd.y - last.y) >= 0.15 : last) {
      const now = performance.now();
      if (!aimedEnd || !last || now >= this.nextAimPreview) {
        this.aimPreviewPoint = aimedEnd;
        this.nextAimPreview = now + 100;
        this.previewDirty = true;
      }
    }
    if (!this.previewDirty) return;
    this.previewDirty = false;
    this.clearPreview();
    this.positionMarker(this.a, this.draft.a);
    this.positionMarker(this.b, this.draft.b);
    const candidate = this.aimPreviewPoint ? { ...this.draft, b: this.aimPreviewPoint } : this.draft;
    const def = isBridgeDef(candidate) ? candidate : undefined;
    if (!def || !this.edited) return;
    if (this.selected) {
      this.hidden = this.selected;
      this.bridges.setVisible(this.hidden, false);
    }
    this.preview = this.bridges.preview(def);
    this.helpers.add(this.preview);
  }

  private positionMarker(marker: THREE.Mesh, point: BridgeDef['a'] | null): void {
    marker.visible = !!point;
    if (point) marker.position.set(point.x, point.y + 0.06, point.z);
  }

  private changed(): void {
    this.previewDirty = true;
    this.touch();
  }

  private clearPreview(): void {
    if (this.hidden) this.bridges.setVisible(this.hidden, true);
    if (this.preview) this.bridges.releaseMesh(this.preview);
    this.hidden = null;
    this.preview = null;
  }

  public dispose(): void {
    this.clearPreview();
    this.helpers.removeFromParent();
    this.markerGeometry.dispose();
    for (const marker of [this.a, this.b, this.aim]) marker.material.dispose();
  }
}

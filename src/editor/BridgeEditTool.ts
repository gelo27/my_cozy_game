import * as THREE from 'three';
import { CHARACTER_CONFIG } from '../config/constants';
import { BridgeHandles, resizeBridge } from './BridgeHandles';
import type { BridgeSystem } from '../world/BridgeSystem';
import { pickPierAnchor, pierEdges, pierOverlaps, rampEndAt, type PierAnchor, type PierEdge } from '../world/PierEdges';
import {
  BRIDGE_DEFAULTS, BRIDGE_LANDING_LIFT, BRIDGE_RANGES, MAX_BRIDGES, MAX_BRIDGE_SPAN, MIN_BRIDGE_SPAN, PIER_DEFAULTS,
  PIER_WATER_CLEARANCE, RAMP_DEFAULTS,
  bridgeMaxSlope, bridgeMinSpan, bridgeSpan, isBridgeDef, type BridgeDef, type BridgeSettings,
} from '../world/BridgeTypes';

type End = 'a' | 'b';
type Draft = BridgeSettings & Pick<BridgeDef, 'rampEnds'> & { id: string; a: BridgeDef['a'] | null; b: BridgeDef['b'] | null };
type BridgeState = BridgeDef | undefined;
export type BridgePlacement = THREE.Vector3 | PierAnchor | { water: THREE.Vector3 };
type PlacementIssue = 'span' | 'slope' | 'overlap' | 'bounds' | 'angle';

export class BridgeEditTool {
  public draft: Draft = this.newDraft(PIER_DEFAULTS);
  public selected: string | null = null;
  public picking: End | null = null;
  public edited = false;
  public extending = false;
  public aimIssue: PlacementIssue | null = null;
  private originAnchor?: PierAnchor;
  private targetAttached = false;
  private edgeRevision = -1;
  private edges: PierEdge[] = [];
  private revision = 0;
  private readonly listeners = new Set<() => void>();

  private readonly helpers = new THREE.Group();
  private readonly handles = new BridgeHandles();
  private drag: { original: BridgeDef; edited: boolean; gesture: Parameters<typeof resizeBridge>[1] } | null = null;
  private readonly markerGeometry = new THREE.SphereGeometry(0.12, 10, 8);
  private readonly a = this.makeMarker(0x38bdf8);
  private readonly b = this.makeMarker(0xfbbf24);
  private readonly aim = this.makeMarker(0xffffff);
  private readonly guide = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3)),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false, depthWrite: false }),
  );
  private preview: ReturnType<BridgeSystem['preview']> | null = null;
  private hidden: string | null = null;
  private previewDirty = true;
  private nextAimPreview = 0;
  private aimPreviewPoint: BridgeDef['b'] | null = null;
  private aimPreviewAnchor: PierAnchor | null = null;

  constructor(
    scene: THREE.Scene,
    private readonly bridges: BridgeSystem,
    private readonly touch: () => void,
    private readonly record: (label: string, id: string, before: BridgeState) => void,
  ) {
    this.helpers.name = 'BridgeEditorPreview';
    this.helpers.visible = false;
    this.guide.visible = false;
    this.guide.renderOrder = 21;
    this.guide.frustumCulled = false;
    this.helpers.add(this.a, this.b, this.aim, this.guide);
    scene.add(this.helpers, this.handles.group);
  }

  private makeMarker(color: number): THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> {
    const marker = new THREE.Mesh(this.markerGeometry, new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
    marker.renderOrder = 22;
    marker.visible = false;
    return marker;
  }

  private newDraft(settings: BridgeSettings): Draft {
    return { ...settings, id: `bridge_${THREE.MathUtils.generateUUID()}`, a: null, b: null, rampEnds: undefined };
  }

  public get span(): number {
    return this.draft.a && this.draft.b ? bridgeSpan(this.draft.a, this.draft.b) : 0;
  }

  public get isPier(): boolean {
    return this.draft.kind === 'pier';
  }

  public get isRamp(): boolean {
    return this.draft.kind === 'ramp';
  }

  public get quickBuild(): boolean {
    return !!this.picking && !this.selected && (this.isRamp || (this.isPier && !this.extending));
  }

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  public readonly getRevision = (): number => this.revision;

  private notify(): void {
    this.revision++;
    for (const listener of this.listeners) listener();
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
    return !!this.draft.a && !!this.draft.b && (this.span < bridgeMinSpan(this.draft.kind) || this.span > MAX_BRIDGE_SPAN);
  }

  public get canApply(): boolean {
    const def = this.definition;
    return !this.picking && this.edited && !this.atLimit && !!def && !this.overlapping &&
      (!this.isRamp || bridgeMaxSlope(def) <= CHARACTER_CONFIG.MAX_WALKABLE_SLOPE_DEG);
  }

  public get overlapping(): boolean {
    const def = this.definition;
    return !!def && (this.extending || this.quickBuild) && this.overlapsDeck(def);
  }

  private overlapsDeck(def: BridgeDef): boolean {
    return this.list.some((other) => other.kind && other.id !== def.id && pierOverlaps(def, other));
  }

  public setVisible(visible: boolean): void {
    if (this.helpers.visible === visible) return;
    this.helpers.visible = visible;
    this.previewDirty = true;
    if (!visible) {
      this.finishResize(false);
      this.clearPreview();
      this.handles.group.visible = false;
      this.aim.visible = false;
      this.guide.visible = false;
      this.setAimIssue(null);
    }
  }

  public select(id: string | null, startPicking = false): void {
    this.drag = null;
    const def = id ? this.bridges.get(id) : undefined;
    this.selected = def?.id ?? null;
    this.draft = def ?? this.newDraft(this.draft);
    this.picking = !def && startPicking ? 'a' : null;
    this.edited = false;
    this.extending = this.isRamp;
    this.originAnchor = undefined;
    if (def?.kind === 'ramp') {
      const point = new THREE.Vector3(def.a.x, def.a.y, def.a.z);
      const forward = new THREE.Vector3(def.b.x - def.a.x, 0, def.b.z - def.a.z).normalize();
      const skew = def.rampEnds?.a.skew ?? 0;
      const outward = forward.clone().addScaledVector(new THREE.Vector3(forward.z, 0, -forward.x), -skew).normalize();
      const grade = (def.rampEnds?.a.crossfall ?? 0) / Math.hypot(1, skew);
      this.originAnchor = { point, outward, grade };
    }
    this.targetAttached = false;
    this.changed();
  }

  public reset(): void {
    this.draft = this.newDraft(PIER_DEFAULTS);
    this.select(null);
  }

  public start(kind?: BridgeSettings['kind']): void {
    if (kind !== this.draft.kind) {
      this.draft = this.newDraft(kind === 'ramp' ? RAMP_DEFAULTS : kind === 'pier' ? PIER_DEFAULTS : BRIDGE_DEFAULTS);
    }
    this.select(null, true);
  }

  public startExtension(wide = false): void {
    if (this.list.length >= MAX_BRIDGES) return;
    this.draft = this.newDraft({ ...PIER_DEFAULTS, width: wide ? 8 : PIER_DEFAULTS.width });
    this.select(null, true);
    this.extending = true;
    this.changed();
  }

  public pickEdge(ray: THREE.Ray): PierAnchor | null {
    if (this.edgeRevision !== this.bridges.revision) {
      this.edges = this.list.filter((def) => def.kind === 'pier').flatMap(pierEdges);
      this.edgeRevision = this.bridges.revision;
    }
    return pickPierAnchor(ray, this.edges, this.draft.width, this.isRamp ? undefined : this.originAnchor, this.isRamp);
  }

  public projectExtension(hit: THREE.Vector3): THREE.Vector3 | null {
    const anchor = this.originAnchor;
    if (!anchor) return null;
    const { point, outward } = anchor;
    const distance = (hit.x - point.x) * outward.x + (hit.z - point.z) * outward.z;
    if (distance < (this.isRamp ? 0.01 : MIN_BRIDGE_SPAN)) return null;
    return hit.set(point.x + outward.x * distance, hit.y, point.z + outward.z * distance);
  }

  public heightLocked(end: End): boolean {
    return this.isRamp || (this.extending && (end === 'a' || this.targetAttached));
  }

  public beginPick(end: End): void {
    this.picking = end;
    this.changed();
  }

  public cancel(): void {
    if (this.drag) {
      this.finishResize(false);
      return;
    }
    if (this.picking && (this.selected || (this.draft.a && this.draft.b))) {
      this.picking = null;
      this.changed();
      return;
    }
    this.select(this.edited && this.selected ? this.selected : null);
  }

  public pickScene(ray: THREE.Raycaster, distance: number) {
    return this.bridges.pick(ray, distance);
  }

  public beginSceneEdit(ray: THREE.Raycaster, cursor: THREE.Vector2, camera: THREE.PerspectiveCamera): 'drag' | 'rail' | null {
    const original = this.definition;
    if (!this.selected || !original || this.picking || this.drag) return null;
    this.handles.update(original, camera);
    const gesture = this.handles.pick(ray, cursor, camera);
    if (!gesture) return null;
    if (gesture === 'left' || gesture === 'right') {
      const sides = original.railings ? original.railSides ?? { left: true, right: true } : { left: false, right: false };
      const railSides = { ...sides, [gesture]: !sides[gesture] };
      this.setSettings({ railings: railSides.left || railSides.right, railSides });
      this.apply();
      return 'rail';
    }
    this.drag = { original, edited: this.edited, gesture };
    return 'drag';
  }

  public resize(cursor: THREE.Vector2, aspect: number): void {
    if (!this.drag) return;
    this.draft = resizeBridge(this.drag.original, this.drag.gesture, cursor, aspect);
    this.edited = this.drag.edited || this.draft !== this.drag.original;
    this.changed();
  }

  public finishResize(commit: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (commit && this.draft !== drag.original && this.canApply) {
      this.apply();
      return;
    }
    this.draft = drag.original;
    this.edited = drag.edited;
    this.changed();
  }

  public pointerDown(hit: BridgePlacement): void {
    if (!this.picking || this.atLimit) return;
    const end = this.picking;
    const point = this.pointAt(end, hit);
    const landing = 'point' in hit ? hit : null;
    const candidate = end === 'b' ? this.endCandidate(point, landing) : null;
    if (end === 'b' && (this.quickBuild || this.isRamp)) {
      const issue = this.endIssue(point, candidate);
      if (issue) {
        this.setAimIssue(issue);
        return;
      }
    }
    if (end === 'a' && 'point' in hit) this.originAnchor = hit;
    if (end === 'b') this.targetAttached = !!landing;
    this.draft = candidate ?? {
      ...this.draft,
      width: this.fittedWidth(this.draft.width),
      [end]: point,
    };
    this.picking = this.draft.a ? this.draft.b ? null : 'b' : 'a';
    this.edited = true;
    this.changed();
  }

  public place(hit: BridgePlacement): void {
    if (!this.picking || this.atLimit) return;
    const finish = this.quickBuild && this.picking === 'b';
    this.pointerDown(hit);
    if (finish && !this.picking) this.apply();
  }

  private endCandidate(b: BridgeDef['b'], landing: PierAnchor | null): BridgeDef | null {
    const { a } = this.draft;
    if (!a) return null;
    const def = { ...this.draft, a, b };
    if (!this.isRamp || !this.originAnchor) return def;
    const span = bridgeSpan(a, b);
    if (!span) return null;
    const dx = (b.x - a.x) / span, dz = (b.z - a.z) / span;
    const start = rampEndAt(this.originAnchor, dx, dz, 'a');
    const end = landing ? rampEndAt(landing, dx, dz, 'b') : undefined;
    if (!start || end === null) return null;
    const transition = Math.abs((end?.skew ?? 0) - start.skew);
    const width = Math.min(def.width,
      (this.originAnchor.maxWidth ?? Infinity) / Math.hypot(1, start.skew),
      (landing?.maxWidth ?? Infinity) / Math.hypot(1, end?.skew ?? 0),
      transition ? (span - 0.025) * 2 / transition : Infinity,
    );
    if (width < BRIDGE_RANGES.width.min - 1e-6) return null;
    return { ...def, width: Math.max(width, BRIDGE_RANGES.width.min), rampEnds: { a: start, b: end } };
  }

  private endIssue(b: BridgeDef['b'], def: BridgeDef | null): PlacementIssue | null {
    if (!this.draft.a) return null;
    const span = bridgeSpan(this.draft.a, b);
    if (span < bridgeMinSpan(this.draft.kind) || span > MAX_BRIDGE_SPAN) return 'span';
    if (!def) return 'angle';
    if (!isBridgeDef(def)) return 'bounds';
    if (bridgeMaxSlope(def) > CHARACTER_CONFIG.MAX_WALKABLE_SLOPE_DEG) return 'slope';
    if (this.overlapsDeck(def)) return 'overlap';
    return null;
  }

  private setAimIssue(issue: PlacementIssue | null): void {
    if (this.aimIssue === issue) return;
    this.aimIssue = issue;
    this.notify();
  }

  private pointAt(end: End, hit: BridgePlacement): BridgeDef['a'] {
    if ('point' in hit) {
      const { x, y, z } = hit.point;
      return { x, y, z };
    }
    if ('water' in hit) {
      const { x, y, z } = hit.water;
      return { x, y: y + PIER_WATER_CLEARANCE, z };
    }
    const y = this.isPier && end === 'b'
      ? Math.max(this.draft.a?.y ?? -Infinity, hit.y + PIER_WATER_CLEARANCE)
      : hit.y + BRIDGE_LANDING_LIFT;
    return { x: hit.x, y, z: hit.z };
  }

  public setSettings(settings: Partial<BridgeSettings>): void {
    this.draft = { ...this.draft, ...settings, width: this.fittedWidth(settings.width ?? this.draft.width) };
    this.edited = true;
    this.changed();
  }

  private fittedWidth(width: number): number {
    const max = this.originAnchor?.maxWidth;
    return max === undefined || max + 1e-6 >= width ? width : max;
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
    const name = def.kind === 'ramp' ? 'пандус' : def.kind === 'pier' ? 'причал' : 'міст';
    this.record(before ? `Змінено ${name}` : `Збудовано ${name}`, def.id, before);
    this.select(def.id);
  }

  public deleteSelected(): void {
    const id = this.selected;
    const before = id ? this.bridges.get(id) : undefined;
    if (!before) return;
    this.clearPreview();
    this.bridges.set(before.id);
    this.record(before.kind === 'ramp' ? 'Видалено пандус' : before.kind === 'pier' ? 'Видалено причал' : 'Видалено міст', before.id, before);
    this.select(null);
  }

  public restore(id: string, def: BridgeState): void {
    this.clearPreview();
    this.bridges.set(id, def);
    this.select(def?.id ?? null);
  }

  public update(hit: BridgePlacement | null, camera?: THREE.Camera): void {
    if (!this.helpers.visible) return;
    if (camera) this.handles.update(this.selected && !this.picking ? this.definition ?? this.bridges.get(this.selected) : undefined, camera);
    const target = this.picking && hit ? this.pointAt(this.picking, hit) : null;
    const landing = hit && 'point' in hit ? hit : null;
    const aimedEnd = this.picking === 'b' && (this.isRamp || (this.isPier && !this.draft.b)) ? target : null;
    const aimedDefinition = this.picking === 'b' && (this.quickBuild || this.isRamp) && target
      ? this.endCandidate(target, landing) : null;
    this.setAimIssue(this.picking === 'b' && (this.quickBuild || this.isRamp) && target
      ? this.endIssue(target, aimedDefinition) : null);
    this.aim.visible = !!target;
    if (target) {
      this.aim.position.set(target.x, target.y + 0.06, target.z);
      this.aim.material.color.setHex(this.aimIssue ? 0xfb923c : 0xffffff);
    }
    this.updateGuide(target, landing, aimedDefinition);
    const last = this.aimPreviewPoint;
    const lastAnchor = this.aimPreviewAnchor;
    const edgeChanged = landing?.outward !== lastAnchor?.outward;
    if (aimedEnd ? !last || edgeChanged || Math.hypot(aimedEnd.x - last.x, aimedEnd.z - last.z, aimedEnd.y - last.y) >= 0.15 : last) {
      const now = performance.now();
      if (!aimedEnd || !last || now >= this.nextAimPreview) {
        this.aimPreviewPoint = aimedEnd;
        this.aimPreviewAnchor = aimedEnd ? landing : null;
        this.nextAimPreview = now + 100;
        this.previewDirty = true;
      }
    }
    if (!this.previewDirty) return;
    this.previewDirty = false;
    this.clearPreview();
    this.positionMarker(this.a, this.selected && !this.picking ? null : this.draft.a);
    this.positionMarker(this.b, this.selected && !this.picking ? null : this.draft.b);
    const candidate = this.aimPreviewPoint ? this.endCandidate(this.aimPreviewPoint, this.aimPreviewAnchor) : this.draft;
    const def = isBridgeDef(candidate) ? candidate : undefined;
    if (!def || !this.edited) return;
    if (this.selected) {
      this.hidden = this.selected;
      this.bridges.setVisible(this.hidden, false);
    }
    this.preview = this.bridges.preview(def);
    this.helpers.add(this.preview);
  }

  private updateGuide(target: BridgeDef['b'] | null, anchor: PierAnchor | null, candidate: BridgeDef | null): void {
    const a = this.draft.a;
    const position = this.guide.geometry.getAttribute('position');
    this.guide.visible = !!target && this.quickBuild;
    if (!this.guide.visible || !target) return;
    let vertices = 0;
    if (this.picking === 'b' && a) {
      position.setXYZ(vertices++, a.x, a.y + 0.08, a.z);
      position.setXYZ(vertices++, target.x, target.y + 0.08, target.z);
    }
    if (anchor) {
      const length = candidate?.rampEnds?.b ? candidate.width * Math.hypot(1, candidate.rampEnds.b.skew) : this.draft.width;
      const half = Math.min(length, anchor.maxWidth ?? Infinity) / 2;
      const dx = anchor.outward.z * half, dz = -anchor.outward.x * half, dy = (anchor.grade ?? 0) * half;
      position.setXYZ(vertices++, target.x - dx, target.y + 0.08 - dy, target.z - dz);
      position.setXYZ(vertices++, target.x + dx, target.y + 0.08 + dy, target.z + dz);
    }
    this.guide.geometry.setDrawRange(0, vertices);
    position.needsUpdate = true;
    this.guide.material.color.setHex(this.aimIssue ? 0xfb923c : 0x38bdf8);
  }

  private positionMarker(marker: THREE.Mesh, point: BridgeDef['a'] | null): void {
    marker.visible = !!point;
    if (point) marker.position.set(point.x, point.y + 0.06, point.z);
  }

  private changed(): void {
    this.previewDirty = true;
    this.aimIssue = null;
    this.touch();
    this.notify();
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
    this.guide.geometry.dispose();
    this.guide.material.dispose();
    this.handles.dispose();
    this.listeners.clear();
    for (const marker of [this.a, this.b, this.aim]) marker.material.dispose();
  }
}

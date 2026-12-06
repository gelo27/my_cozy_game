import { Box3, MathUtils, Vector3 } from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type { TKey } from '../i18n/en';
import type { BuildingManager } from './BuildingManager';
import { exportBuildingScene } from './BuildingSerialization';
import type { BlueprintDraft } from './BuildingBlueprint';
import { blueprintGround, type BlueprintTerrain } from './BlueprintPlacement';
import { findBlueprintOutline, isBlueprintWall, type HouseOutline } from './HouseOutline';
import { pointInPolygon } from './HouseRoofGeometry';
import { getWallSize, isWindowOrDoorPiece, type BuiltPiece } from './types/BuildingTypes';

const WALL_MARGIN = 0.05;

function onBoundary(footprint: HouseOutline['footprint'], x: number, z: number, margin: number): boolean {
  return footprint.some(([ax, az], i) => {
    const [bx, bz] = footprint[(i + 1) % footprint.length];
    const px = MathUtils.clamp(x, Math.min(ax, bx), Math.max(ax, bx));
    const pz = MathUtils.clamp(z, Math.min(az, bz), Math.max(az, bz));
    return (px - x) ** 2 + (pz - z) ** 2 <= margin * margin;
  });
}

export class BlueprintSelection {
  public draft: BlueprintDraft | null = null;
  public reason: TKey | null = 'build.blueprint.aimWall';
  private wallId: string | null = null;
  private revision = -1;
  private plan: HouseOutline | null = null;
  private readonly outline = new Line2(
    new LineGeometry(),
    new LineMaterial({ color: 0xffd364, linewidth: 4, depthTest: false, depthWrite: false, toneMapped: false }),
  );

  constructor(scene: BuildingManager['scene'], private readonly terrain: BlueprintTerrain) {
    this.outline.name = 'BlueprintGroundContour';
    this.outline.frustumCulled = false;
    this.outline.renderOrder = 20;
    this.outline.visible = false;
    scene.add(this.outline);
  }

  public get stage() { return this.draft ? 'name' : 'wall'; }
  public get canChooseWall(): boolean { return this.plan !== null && !this.draft; }

  public update(manager: BuildingManager, wall: BuiltPiece | null): void {
    if (this.draft) return;
    const target = wall && isBlueprintWall(wall) ? wall : null;
    const nextId = target?.id ?? null;
    if (this.wallId === nextId && this.revision === manager.revision) return;

    this.wallId = nextId;
    this.revision = manager.revision;
    this.outline.visible = false;
    this.plan = null;
    this.reason = 'build.blueprint.aimWall';
    if (!target) return;

    const found = findBlueprintOutline(target, (center, radius) => manager.getPiecesNear(center, radius));
    if (!found.ok) {
      this.reason = 'build.blueprint.openContour';
      return;
    }
    const plan = found.outline;
    const inverse = plan.quaternion.clone().invert();
    const local = target.position.clone().sub(plan.origin).applyQuaternion(inverse);
    const axis = new Vector3(1, 0, 0).applyQuaternion(target.quaternion).applyQuaternion(inverse);
    const quarterWidth = getWallSize(target.type)[0] * 0.25;
    if (![-quarterWidth, 0, quarterWidth].every(offset =>
      onBoundary(plan.footprint, local.x + axis.x * offset, local.z + axis.z * offset, WALL_MARGIN))) {
      this.reason = 'build.blueprint.outsideWall';
      return;
    }
    this.plan = plan;
    this.reason = null;
    this.drawContour(plan);
  }

  private drawContour({ footprint, origin, quaternion }: HouseOutline): void {
    const positions: number[] = [];
    const sample = new Vector3();
    const addPoint = (x: number, z: number) => {
      sample.set(x, 0, z).applyQuaternion(quaternion).add(origin);
      positions.push(sample.x, this.terrain.getHeight(sample.x, sample.z) + 0.08, sample.z);
    };
    for (let i = 0; i < footprint.length; i++) {
      const [ax, az] = footprint[i];
      const [bx, bz] = footprint[(i + 1) % footprint.length];
      const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5);
      for (let j = 0; j < steps; j++) addPoint(MathUtils.lerp(ax, bx, j / steps), MathUtils.lerp(az, bz, j / steps));
    }
    addPoint(...footprint[0]);
    const previous = this.outline.geometry;
    this.outline.geometry = new LineGeometry().setPositions(positions);
    previous.dispose();
    this.outline.visible = true;
  }

  public capture(manager: BuildingManager): void {
    const plan = this.plan;
    if (!plan || this.draft) return;
    const inverse = plan.quaternion.clone().invert();
    const point = new Vector3();
    const contains = (world: Vector3, margin: number) => {
      point.copy(world).sub(plan.origin).applyQuaternion(inverse);
      return pointInPolygon(plan.footprint, point.x, point.z) || onBoundary(plan.footprint, point.x, point.z, margin);
    };
    const roofPoint = new Vector3();
    const pieces = manager.getAllPieces().filter(piece => {
      if (contains(piece.position, isWindowOrDoorPiece(piece.type) ? 0.16 : WALL_MARGIN)) return true;
      // A whole-house roof over a concave plan can have its origin outside the walls.
      return !!piece.roofConfig?.footprint?.every(([x, z]) =>
        contains(roofPoint.set(x, 0, z).applyQuaternion(piece.quaternion).add(piece.position), WALL_MARGIN));
    });

    const bounds = new Box3();
    for (const piece of pieces) {
      if (piece.worldBoundingBox) bounds.union(piece.worldBoundingBox);
      else bounds.expandByPoint(piece.position);
    }
    const origin = bounds.getCenter(new Vector3());
    origin.y = blueprintGround(this.terrain, bounds).high;
    const { pieces: savedPieces, wallPainting } = exportBuildingScene(manager, pieces);
    const { min, max } = bounds;
    this.draft = {
      pieces: savedPieces.map(({ id, type, position, quaternion, roofConfig, roofStyle, roofAtticFinish }) => ({
        id, type, quaternion, roofConfig, roofStyle, roofAtticFinish,
        position: [position[0] - origin.x, position[1] - origin.y, position[2] - origin.z],
      })),
      footprint: [min.x - origin.x, min.z - origin.z, max.x - origin.x, max.z - origin.z],
      wallPainting: wallPainting ?? {},
    };
  }

  public dispose(): void {
    this.outline.removeFromParent();
    this.outline.geometry.dispose();
    this.outline.material.dispose();
  }
}

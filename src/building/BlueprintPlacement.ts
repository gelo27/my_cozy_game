import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TKey } from '../i18n/en';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { TerrainSystem } from '../world/TerrainSystem';
import { riverWorld } from '../world/rivers/RiverWorld';
import { CABIN_BLUEPRINT, CABIN_HALF_WIDTH } from './CabinBlueprint';
import type { BlueprintFootprint, BlueprintPart } from './BuildingBlueprint';
import { createRoofGeometry, getPieceMeshTemplate, isPieceBelowSurface } from './config/BuildingPiecesConfig';

const MAX_AIM_DISTANCE = 25;
const RECHECK_MS = 100;
const MIN_CLEARANCE = 0.1;

export type BlueprintTerrain = Pick<TerrainSystem, 'getHeight' | 'isInside' | 'raycast'>;
export type BlueprintFieldCheck = (x0: number, z0: number, x1: number, z1: number) => boolean;

export function blueprintGround(terrain: BlueprintTerrain, bounds: THREE.Box3, checkWater = false) {
  const { min, max } = bounds;
  const gridX = Math.max(1, Math.min(16, Math.ceil(max.x - min.x)));
  const gridZ = Math.max(1, Math.min(16, Math.ceil(max.z - min.z)));
  let high = -Infinity, low = Infinity, dry = true, inside = true;
  for (let z = 0; z <= gridZ; z++) {
    for (let x = 0; x <= gridX; x++) {
      const px = THREE.MathUtils.lerp(min.x, max.x, x / gridX);
      const pz = THREE.MathUtils.lerp(min.z, max.z, z / gridZ);
      const height = terrain.getHeight(px, pz);
      inside &&= terrain.isInside(px, pz);
      if (checkWater && dry) dry = height > riverWorld.waterLevelAt(px, pz) + MIN_CLEARANCE;
      high = Math.max(high, height);
      low = Math.min(low, height);
    }
  }
  return { high, low, dry, inside };
}

const CABIN_FOOTPRINT: BlueprintFootprint = [-CABIN_HALF_WIDTH, -CABIN_HALF_WIDTH, CABIN_HALF_WIDTH, CABIN_HALF_WIDTH];

export class BlueprintPlacement {
  public reason: TKey | null = 'build.blueprint.aim';
  private readonly ray = new THREE.Ray();
  private readonly hit = new THREE.Vector3();
  private readonly obstacleCenter = new THREE.Vector3();
  private readonly material = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false });
  private readonly preview: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly obstacle: RAPIER.Cuboid;
  private readonly localObstacleCenter: THREE.Vector3;
  private readonly footprint = new THREE.Box3();
  private readonly site = new THREE.Box3();
  private readonly matrix = new THREE.Matrix4();
  private readonly partRotation = new THREE.Quaternion();
  private nextCheck = 0;

  constructor(
    scene: THREE.Scene,
    private readonly terrain: BlueprintTerrain,
    private readonly overlapsField: BlueprintFieldCheck,
    public readonly parts: readonly BlueprintPart[] = CABIN_BLUEPRINT,
    footprint: BlueprintFootprint = CABIN_FOOTPRINT,
    private readonly groundOffset = 0.14,
  ) {
    this.footprint.min.set(footprint[0], 0, footprint[1]);
    this.footprint.max.set(footprint[2], 0, footprint[3]);
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3(1, 1, 1);
    const meshes = parts.map(({ type, position, rotation, roofConfig }) => {
      const template = roofConfig ? createRoofGeometry(type, roofConfig) : getPieceMeshTemplate(type).geometry;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', template.getAttribute('position').clone());
      geometry.setIndex(template.index);
      if (roofConfig) template.dispose();
      geometry.applyMatrix4(matrix.compose(position, rotation, scale));
      if (!geometry.index) return geometry;
      const triangles = geometry.toNonIndexed();
      geometry.dispose();
      return triangles;
    });
    const geometry = mergeGeometries(meshes);
    for (const mesh of meshes) mesh.dispose();
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const size = bounds.getSize(new THREE.Vector3());
    this.localObstacleCenter = bounds.getCenter(new THREE.Vector3());
    this.obstacle = new RAPIER.Cuboid(size.x / 2, size.y / 2, size.z / 2);
    this.preview = new THREE.Mesh(geometry, this.material);
    this.preview.name = 'BuildingBlueprintPreview';
    this.preview.visible = false;
    scene.add(this.preview);
  }

  public get origin(): THREE.Vector3 { return this.preview.position; }
  public get rotation(): THREE.Quaternion { return this.preview.quaternion; }

  public update(origin: THREE.Vector3, direction: THREE.Vector3, yaw: number, physics: PhysicsWorld, forceCheck: boolean): void {
    this.ray.set(origin, direction);
    if (!this.terrain.raycast(this.ray, MAX_AIM_DISTANCE, this.hit)) {
      this.hide();
      return;
    }
    const x = Math.round(this.hit.x * 2) / 2;
    const z = Math.round(this.hit.z * 2) / 2;
    const now = performance.now();
    if (!forceCheck && this.preview.visible && x === this.origin.x && z === this.origin.z &&
        yaw === this.preview.rotation.y && now < this.nextCheck) return;

    this.nextCheck = now + RECHECK_MS;
    this.origin.set(x, this.hit.y, z);
    this.preview.rotation.y = yaw;
    this.reason = this.validate(physics);
    this.material.color.setHex(this.reason ? 0xff745f : 0x64dfa3);
    this.preview.visible = true;
  }

  private validate(physics: PhysicsWorld): TKey | null {
    this.matrix.makeRotationFromQuaternion(this.rotation).setPosition(this.origin);
    this.site.copy(this.footprint).applyMatrix4(this.matrix);
    const { high, low, dry, inside } = blueprintGround(this.terrain, this.site, true);
    if (!inside) return 'build.blueprint.aim';
    if (!dry) return 'build.blueprint.water';
    this.origin.y = high + this.groundOffset;
    if (high - low > 0.4) return 'build.blueprint.slope';
    for (const part of this.parts) {
      this.obstacleCenter.copy(part.position).applyQuaternion(this.rotation).add(this.origin);
      this.partRotation.copy(part.rotation).premultiply(this.rotation);
      if (isPieceBelowSurface(part.type, this.obstacleCenter, this.partRotation)) return 'build.why.belowSurface';
    }
    const { min, max } = this.site;
    if (this.overlapsField(min.x, min.z, max.x, max.z)) return 'build.blueprint.field';
    this.obstacleCenter.copy(this.localObstacleCenter).applyQuaternion(this.rotation).add(this.origin);
    const obstacle = physics.world.intersectionWithShape(
      this.obstacleCenter, this.rotation, this.obstacle, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined, undefined, undefined, collider => collider.shape.type !== RAPIER.ShapeType.HeightField,
    );
    return obstacle ? 'build.blueprint.obstacle' : null;
  }

  public hide(): void {
    this.preview.visible = false;
    this.reason = 'build.blueprint.aim';
  }

  public dispose(): void {
    this.preview.removeFromParent();
    this.preview.geometry.dispose();
    this.material.dispose();
  }
}

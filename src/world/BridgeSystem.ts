import * as THREE from 'three';
import { DEFAULT_FLOOR_MATERIAL } from '../building/config/DefaultFloorMaterials';
import { COLLISION_GROUPS } from '../config/constants';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { buildBridge, sampleBridgeSupports, type BridgeSupport } from './BridgeGeometry';
import { pierEdges, pierRailGaps, type PierEdge, type PierRailGaps } from './PierEdges';
import { withSnowCover } from './SnowCover';
import type { TerrainSystem } from './TerrainSystem';
import { isMobileDevice } from './WorldSettings';
import type { BridgeDef } from './BridgeTypes';

type Body = ReturnType<PhysicsWorld['createStaticTrimesh']>['body'];
type BridgeMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
type BridgeLod = 0 | 1 | 2; // 2 is beyond draw distance.

const MOBILE = isMobileDevice();
const DETAIL_RANGE = MOBILE ? 30 : 40;
const DRAW_RANGE = MOBILE ? 135 : 180;
const HYSTERESIS = 4;

interface PlacedBridge {
  def: BridgeDef;
  mesh: BridgeMesh;
  body: Body;
  geometry: [THREE.BufferGeometry, THREE.BufferGeometry];
  supports: readonly BridgeSupport[];
  railGaps?: PierRailGaps;
  inverseSpanSquared: number;
  editorVisible: boolean;
  lod: BridgeLod;
}

export class BridgeSystem {
  private readonly group = new THREE.Group();
  private readonly bridges = new Map<string, PlacedBridge>();
  private readonly pierOutlines = new Map<string, PierEdge[]>();
  private terrainRevision: number;
  private nextSupportRefresh = 0;
  public revision = 0;
  private readonly material = withSnowCover(new THREE.MeshLambertMaterial({
    map: DEFAULT_FLOOR_MATERIAL.map,
    vertexColors: true,
  }));

  constructor(scene: THREE.Scene, private readonly physics: PhysicsWorld,
    private readonly terrain: Pick<TerrainSystem, 'getHeight' | 'revision'>) {
    this.terrainRevision = terrain.revision;
    this.group.name = 'WoodenBridges';
    scene.add(this.group);
  }

  public get(id: string): BridgeDef | undefined {
    return this.bridges.get(id)?.def;
  }

  public pick(raycaster: THREE.Raycaster, maxDistance: number): { id: string; distance: number } | undefined {
    let nearest: { id: string; distance: number } | undefined;
    for (const [id, { mesh }] of this.bridges) {
      if (!mesh.visible) continue;
      mesh.updateWorldMatrix(true, false);
      const hit = raycaster.intersectObject(mesh, false)[0];
      if (hit && hit.distance <= maxDistance && (!nearest || hit.distance < nearest.distance)) {
        nearest = { id, distance: hit.distance };
      }
    }
    return nearest;
  }

  public serialize(): BridgeDef[] {
    return Array.from(this.bridges.values(), ({ def }) => def);
  }

  public forEachBridge(visit: (def: BridgeDef) => void): void {
    for (const { def } of this.bridges.values()) visit(def);
  }

  public deserialize(defs: BridgeDef[] = []): void {
    this.pierOutlines.clear();
    for (const def of defs) if (def.kind) this.pierOutlines.set(def.id, pierEdges(def));
    const incoming = new Set(defs.map(({ id }) => id));
    for (const [id, bridge] of this.bridges) {
      if (incoming.has(id)) continue;
      this.bridges.delete(id);
      this.releasePlaced(bridge);
    }
    for (const def of defs) {
      if (def !== this.bridges.get(def.id)?.def) {
        this.replace(def.id, def, this.sampleSupports(def), this.railGapsFor(def));
      }
    }
    this.refreshRailGaps();
    this.revision++;
  }

  public set(id: string, def?: BridgeDef): void {
    const previous = this.bridges.get(id);
    if (def === previous?.def) return;
    if (def) {
      this.replace(id, def, this.sampleSupports(def), this.railGapsFor(def));
    } else if (previous) {
      this.bridges.delete(id);
      this.releasePlaced(previous);
    }
    if (def?.kind) this.pierOutlines.set(id, pierEdges(def));
    else this.pierOutlines.delete(id);
    if (def?.kind || previous?.def.kind) this.refreshRailGaps();
    this.revision++;
  }

  private railGapsFor(def: BridgeDef): PierRailGaps | undefined {
    if (def.kind !== 'pier' || !def.railings) return undefined;
    const neighbors: PierEdge[] = [];
    for (const [id, edges] of this.pierOutlines) if (id !== def.id) neighbors.push(...edges);
    return pierRailGaps(def, neighbors);
  }

  private refreshRailGaps(): void {
    for (const [id, { def, supports, railGaps }] of this.bridges) {
      if (!railGaps) continue;
      const updated = this.railGapsFor(def);
      if (JSON.stringify(railGaps) !== JSON.stringify(updated)) this.replace(id, def, supports, updated);
    }
  }

  private sampleSupports(def: BridgeDef): BridgeSupport[] {
    return sampleBridgeSupports(def, (x, z) => this.terrain.getHeight(x, z));
  }

  private replace(id: string, def: BridgeDef, supports: readonly BridgeSupport[], railGaps?: PierRailGaps): void {
    const previous = this.bridges.get(id);
    const built = buildBridge(def, true, 0, supports, railGaps);
    const coarse = buildBridge(def, false, 1, supports, railGaps).geometry;
    const positions = built.collisionVertices;
    const sin = Math.sin(built.yaw);
    const cos = Math.cos(built.yaw);
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i];
      const z = positions[i + 2];
      positions[i] = x * cos + z * sin;
      positions[i + 2] = z * cos - x * sin;
    }
    let collision: ReturnType<PhysicsWorld['createStaticTrimesh']>;
    try {
      collision = this.physics.createStaticTrimesh(
        built.origin, new Float32Array(positions), new Uint32Array(built.collisionIndices),
        COLLISION_GROUPS.ENVIRONMENT, this.physics.rapier.TriMeshFlags.FIX_INTERNAL_EDGES,
      );
    } catch (error) {
      built.geometry.dispose();
      coarse.dispose();
      throw error;
    }
    (collision.collider as typeof collision.collider & { userData?: { surface: 'wood' } }).userData = { surface: 'wood' };

    const mesh = this.createMesh(built);
    mesh.name = def.id;
    const lod = previous?.lod ?? 0;
    const editorVisible = previous?.editorVisible ?? true;
    mesh.visible = editorVisible && lod !== 2;
    if (lod === 1) mesh.geometry = coarse;
    this.group.add(mesh);
    this.bridges.set(id, {
      def, mesh, body: collision.body,
      geometry: [built.geometry, coarse],
      supports, railGaps,
      inverseSpanSquared: 1 / ((def.b.x - def.a.x) ** 2 + (def.b.z - def.a.z) ** 2),
      editorVisible, lod,
    });
    if (previous) this.releasePlaced(previous);
  }

  private releasePlaced(bridge: PlacedBridge): void {
    bridge.mesh.removeFromParent();
    for (const geometry of bridge.geometry) geometry.dispose();
    this.physics.removeRigidBody(bridge.body);
  }

  private refreshSupports(): void {
    if (this.terrainRevision === this.terrain.revision) return;
    const now = performance.now();
    if (now < this.nextSupportRefresh) return;
    this.nextSupportRefresh = now + 250;
    this.terrainRevision = this.terrain.revision;
    for (const [id, { def, supports, railGaps }] of this.bridges) {
      if (!supports.length) continue;
      const updated = this.sampleSupports(def);
      if (updated.some(({ bottoms }, i) => bottoms.some((y, side) => Math.abs(y - supports[i].bottoms[side]) > 0.01))) {
        this.replace(id, def, updated, railGaps);
      }
    }
  }

  public updateLod(camera: THREE.Vector3): void {
    this.refreshSupports();
    for (const bridge of this.bridges.values()) {
      if (!bridge.editorVisible) continue;
      const { a, b, platform, width } = bridge.def;
      const dx = b.x - a.x, dz = b.z - a.z;
      const x = camera.x - a.x, z = camera.z - a.z;
      // Measure to the span so a long bridge stays detailed at either landing.
      const t = Math.max(0, Math.min(1, (x * dx + z * dz) * bridge.inverseSpanSquared));
      let distanceSquared = (x - t * dx) ** 2 + (z - t * dz) ** 2;
      if (platform) {
        const inverseSpan = Math.sqrt(bridge.inverseSpanSquared);
        const along = (x * dx + z * dz) * inverseSpan - 1 / inverseSpan;
        const across = Math.abs(x * dz - z * dx) * inverseSpan;
        const endGap = Math.max(0, -along, along - platform.depth);
        const sideGap = Math.max(0, across - width / 2 - platform.overhang);
        distanceSquared = Math.min(distanceSquared, endGap ** 2 + sideGap ** 2);
      }
      const drawRange = DRAW_RANGE - (bridge.lod === 2 ? HYSTERESIS : 0);
      const detailRange = DETAIL_RANGE - (bridge.lod === 0 ? 0 : HYSTERESIS);
      const lod = distanceSquared > drawRange ** 2 ? 2 : distanceSquared > detailRange ** 2 ? 1 : 0;
      if (lod === bridge.lod) continue;
      bridge.lod = lod;
      bridge.mesh.visible = lod !== 2;
      if (lod !== 2) bridge.mesh.geometry = bridge.geometry[lod];
    }
  }

  public setVisible(id: string, visible: boolean): void {
    const bridge = this.bridges.get(id);
    if (!bridge) return;
    bridge.editorVisible = visible;
    bridge.mesh.visible = visible && bridge.lod !== 2;
  }

  public preview(def: BridgeDef): BridgeMesh {
    return this.createMesh(buildBridge(def, false, 0, this.sampleSupports(def), this.railGapsFor(def)));
  }

  private createMesh(built: ReturnType<typeof buildBridge>): BridgeMesh {
    const mesh = new THREE.Mesh(built.geometry, this.material);
    mesh.position.copy(built.origin);
    mesh.rotation.y = built.yaw;
    mesh.receiveShadow = true;
    return mesh;
  }

  public releaseMesh(mesh: BridgeMesh): void {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }

  public dispose(): void {
    this.deserialize();
    this.group.removeFromParent();
    this.material.dispose();
  }
}

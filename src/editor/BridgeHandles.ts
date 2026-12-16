import * as THREE from 'three';
import { pierEdges } from '../world/PierEdges';
import {
  BRIDGE_RANGES, MAX_BRIDGE_SPAN, PIER_PLATFORM_RANGES, PIER_WIDTH_RANGE,
  bridgeHeight, bridgeMinSpan, bridgeSpan, rampOffsets, type BridgeDef,
} from '../world/BridgeTypes';

const colors = {
  a: 0xfbbf24, b: 0xfbbf24, width: 0x38bdf8, height: 0xc084fc,
  platformWidth: 0x38bdf8, platformDepth: 0xfbbf24, left: 0x4ade80, right: 0x4ade80,
};
type HandleKind = keyof typeof colors;
type ResizeKind = Exclude<HandleKind, 'left' | 'right'>;
type Handle = {
  kind: HandleKind;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  axis: THREE.Vector3;
};
type Drag = { kind: ResizeKind; axis: THREE.Vector3; cursor: THREE.Vector2; projection: THREE.Vector2 };

export class BridgeHandles {
  public readonly group = new THREE.Group();
  private readonly resizeMesh = new THREE.OctahedronGeometry(1);
  private readonly railMesh = new THREE.BoxGeometry(1.45, 1.45, 1.45);
  private readonly outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(8 * 3), 3)),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false, depthWrite: false }),
  );
  private readonly handles: Handle[] = [];

  constructor() {
    this.group.visible = false;
    this.group.name = 'BridgeHandles';
    for (const kind of Object.keys(colors) as HandleKind[]) {
      const rail = kind === 'left' || kind === 'right';
      const mesh = new THREE.Mesh(rail ? this.railMesh : this.resizeMesh,
        new THREE.MeshBasicMaterial({ color: colors[kind], depthTest: false, depthWrite: false }));
      mesh.name = kind;
      mesh.renderOrder = 24;
      this.group.add(mesh);
      this.handles.push({ kind, mesh, axis: new THREE.Vector3() });
    }
    this.outline.frustumCulled = false;
    this.outline.renderOrder = 23;
    this.group.add(this.outline);
  }

  public update(def: BridgeDef | undefined, camera: THREE.Camera): void {
    this.group.visible = !!def;
    if (!def) return;
    const { a, b, width, platform } = def;
    const start = new THREE.Vector3(a.x, a.y, a.z);
    const end = new THREE.Vector3(b.x, b.y, b.z);
    const forward = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    const across = new THREE.Vector3(forward.z, 0, -forward.x);
    const center = start.clone().lerp(end, 0.5);
    center.y = a.y + bridgeHeight(def, 0.5);
    const scale = THREE.MathUtils.clamp(center.distanceTo(camera.position) * 0.027, 0.18, 2);
    const offset = scale * 1.45;
    const crest = start.clone().lerp(end, 0.75);
    crest.y = a.y + bridgeHeight(def, 0.75);
    const edgeOffset = (point: THREE.Vector3, t: number, x: number) => {
      const offset = rampOffsets(def.rampEnds, t, x);
      point.addScaledVector(across, x).addScaledVector(forward, offset.skew);
      point.y += offset.crossfall;
      return point;
    };

    for (const { kind, mesh, axis } of this.handles) {
      mesh.visible = (kind !== 'platformWidth' && kind !== 'platformDepth') || !!platform;
      if (!mesh.visible) continue;
      switch (kind) {
        case 'a': mesh.position.copy(start).addScaledVector(forward, -offset); axis.copy(forward).negate(); break;
        case 'b': mesh.position.copy(end).addScaledVector(forward, platform ? 0 : offset); axis.copy(forward); break;
        case 'width': edgeOffset(mesh.position.copy(center), 0.5, width / 2).addScaledVector(across, offset); axis.copy(across); break;
        case 'height': edgeOffset(mesh.position.copy(center), 0.5, -width / 2).addScaledVector(across, -offset); axis.set(0, 1, 0); break;
        case 'platformWidth': mesh.position.copy(end).addScaledVector(forward, platform!.depth / 2)
          .addScaledVector(across, width / 2 + platform!.overhang + offset); axis.copy(across); break;
        case 'platformDepth': mesh.position.copy(end).addScaledVector(forward, platform!.depth + offset); axis.copy(forward); break;
        case 'left':
        case 'right': {
          edgeOffset(mesh.position.copy(crest), 0.75, (kind === 'left' ? -1 : 1) * width / 2);
          const hasRail = def.railings && (def.railSides?.[kind] ?? true);
          mesh.material.color.setHex(hasRail ? 0x16a34a : 0x86efac);
          break;
        }
      }
      mesh.position.y += offset;
      mesh.scale.setScalar(scale);
    }
    const edges = pierEdges(def);
    const vertices = this.outline.geometry.getAttribute('position');
    edges.forEach(({ start: p }, i) => vertices.setXYZ(i, p.x, p.y + 0.05, p.z));
    vertices.needsUpdate = true;
    this.outline.geometry.setDrawRange(0, edges.length);
  }

  public pick(raycaster: THREE.Raycaster, cursor: THREE.Vector2, camera: THREE.PerspectiveCamera): Drag | 'left' | 'right' | null {
    if (!this.group.visible) return null;
    this.group.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects(this.handles.filter(({ mesh }) => mesh.visible).map(({ mesh }) => mesh), false)[0];
    const handle = hit && this.handles.find(({ mesh }) => mesh === hit.object);
    if (!handle) return null;
    const { kind, mesh, axis } = handle;
    if (kind === 'left' || kind === 'right') return kind;

    const begin = mesh.position.clone().project(camera);
    const end = mesh.position.clone().add(axis).project(camera);
    const projection = new THREE.Vector2((end.x - begin.x) * camera.aspect, end.y - begin.y);
    if (projection.lengthSq() < 1e-5) {
      const distance = Math.max(1, mesh.position.distanceTo(camera.position));
      projection.set(0, 1 / (distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
    }
    return { kind, cursor: cursor.clone(), axis: axis.clone(), projection };
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.resizeMesh.dispose();
    this.railMesh.dispose();
    this.outline.geometry.dispose();
    this.outline.material.dispose();
    for (const { mesh } of this.handles) mesh.material.dispose();
  }
}

export function resizeBridge(def: BridgeDef, drag: Drag, cursor: THREE.Vector2, aspect: number): BridgeDef {
  const { kind, axis, projection } = drag;
  const delta = new THREE.Vector2((cursor.x - drag.cursor.x) * aspect, cursor.y - drag.cursor.y);
  const distance = Math.round(delta.dot(projection) / projection.lengthSq() * 20) / 20;
  if (!distance) return def;
  if (kind === 'a' || kind === 'b') {
    const span = bridgeSpan(def.a, def.b);
    const amount = THREE.MathUtils.clamp(distance, bridgeMinSpan(def.kind) + 1e-6 - span, MAX_BRIDGE_SPAN - 1e-6 - span);
    return { ...def, [kind]: { ...def[kind], x: def[kind].x + axis.x * amount, z: def[kind].z + axis.z * amount } };
  }
  if (kind === 'height') {
    const y = THREE.MathUtils.clamp(distance, -256 - Math.min(def.a.y, def.b.y), 256 - Math.max(def.a.y, def.b.y));
    return { ...def, a: { ...def.a, y: def.a.y + y }, b: { ...def.b, y: def.b.y + y } };
  }
  if (kind === 'width') {
    const { min, max } = def.kind === 'pier' ? PIER_WIDTH_RANGE : BRIDGE_RANGES.width;
    return { ...def, width: THREE.MathUtils.clamp(def.width + distance * 2, min, max) };
  }
  if (!def.platform) return def;
  const key = kind === 'platformWidth' ? 'overhang' : 'depth';
  const { min, max } = PIER_PLATFORM_RANGES[key];
  return { ...def, platform: { ...def.platform, [key]: THREE.MathUtils.clamp(def.platform[key] + distance, min, max) } };
}

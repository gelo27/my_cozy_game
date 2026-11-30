import * as THREE from 'three';
import type { RoadGraph } from './RoadGraph';

const COLORS = {
  untested: new THREE.Color('#59d9ff'),
  open: new THREE.Color('#67f59a'),
  blocked: new THREE.Color('#ff665b'),
};

/** Editor overlay. It allocates GPU buffers only while enabled and batches the whole view in two draws. */
export class RoadGraphDebug {
  public enabled = false;
  private readonly group = new THREE.Group();
  private readonly lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true }));
  private readonly nodes = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: '#fff0a0', size: 5, sizeAttenuation: false }));
  private revision = -1;
  private viewX = Infinity;
  private viewZ = Infinity;
  private nextUpdate = 0;

  constructor(scene: THREE.Scene, private readonly graph: RoadGraph,
    private readonly height: (x: number, z: number) => number) {
    this.group.add(this.lines, this.nodes);
    this.group.visible = false;
    scene.add(this.group);
  }

  public toggle(): void {
    this.enabled = !this.enabled;
    if (!this.enabled) {
      this.group.visible = false;
      this.releaseBuffers();
      this.lines.geometry = new THREE.BufferGeometry();
      this.nodes.geometry = new THREE.BufferGeometry();
    } else {
      this.revision = -1;
      this.nextUpdate = 0;
    }
  }

  public update(position: THREE.Vector3, inCave: boolean): void {
    this.group.visible = this.enabled && !inCave;
    if (!this.group.visible) return;
    const x = Math.floor(position.x / 16), z = Math.floor(position.z / 16);
    if (this.revision === this.graph.debugRevision && x === this.viewX && z === this.viewZ) return;
    const now = performance.now();
    if (now < this.nextUpdate) return;
    this.nextUpdate = now + 125;
    this.revision = this.graph.debugRevision;
    this.viewX = x;
    this.viewZ = z;

    const vertices: number[] = [], colors: number[] = [], nodes: number[] = [];
    const draw = (a: { x: number; z: number }, b: { x: number; z: number }, color: THREE.Color) => {
      const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2));
      let ax = a.x, az = a.z, ay = this.height(ax, az) + 0.23;
      for (let i = 1; i <= count; i++) {
        const x = THREE.MathUtils.lerp(a.x, b.x, i / count), z = THREE.MathUtils.lerp(a.z, b.z, i / count);
        const y = this.height(x, z) + 0.23;
        vertices.push(ax, ay, az, x, y, z);
        colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
        ax = x; ay = y; az = z;
      }
    };
    this.graph.forDebug(x * 16 + 8, z * 16 + 8, 96, (node) => {
      nodes.push(node.x, this.height(node.x, node.z) + 0.27, node.z);
      for (const edge of node.edges.values()) {
        if (edge.a !== node || !this.graph.isReady(edge.b)) continue;
        const forward = this.graph.path(edge, 0), reverse = this.graph.path(edge, 1);
        const color = forward || reverse ? COLORS.open : forward === null || reverse === null ? COLORS.blocked : COLORS.untested;
        const crossing = forward || reverse;
        if (crossing) {
          let from: { x: number; z: number } = forward ? edge.a : edge.b;
          for (const to of crossing) {
            draw(from, to, color);
            from = to;
          }
        } else {
          draw(edge.a, edge.portal, color);
          draw(edge.portal, edge.b, color);
        }
      }
    });

    this.releaseBuffers();
    this.lines.geometry = new THREE.BufferGeometry();
    this.lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    this.lines.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.nodes.geometry = new THREE.BufferGeometry();
    this.nodes.geometry.setAttribute('position', new THREE.Float32BufferAttribute(nodes, 3));
  }

  private releaseBuffers(): void {
    this.lines.geometry.dispose();
    this.nodes.geometry.dispose();
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.releaseBuffers();
    this.lines.material.dispose();
    this.nodes.material.dispose();
  }
}

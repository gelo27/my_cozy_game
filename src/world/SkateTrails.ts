import * as THREE from 'three';
import type { CharacterModel } from '../character/CharacterModel';
import { isIceTile } from '../terrain/types/TerrainTypes';
import { PUDDLE_SHORE_CLEARANCE, type TerrainSystem } from './TerrainSystem';
import { riverWorld } from './rivers/RiverWorld';
import { worldSettings } from './WorldSettings';

const CAPACITY = 1536;
const LIFETIME = 9;
const SAMPLE_DISTANCE = 0.12;
const MAX_SEGMENT_LENGTH = 0.85;
const SURFACE_OFFSET = 0.008;

class BladeStroke {
  public touching = false;
  public joined = false;
  public readonly last = new THREE.Vector3();
  public readonly left = new THREE.Vector3();
  public readonly right = new THREE.Vector3();
}

/** Short-lived blade marks share a fixed vertex buffer and one terrain overlay draw. */
export class SkateTrails {
  private readonly position = new THREE.BufferAttribute(new Float32Array(CAPACITY * 4 * 3), 3)
    .setUsage(THREE.DynamicDrawUsage);
  private readonly mark = new THREE.BufferAttribute(new Float32Array(CAPACITY * 4 * 2), 2)
    .setUsage(THREE.DynamicDrawUsage);
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0xe1f3ff,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  private readonly mesh = new THREE.Mesh(this.geometry, this.material);
  private readonly time = { value: 0 };
  private readonly strokes = [new BladeStroke(), new BladeStroke()];
  private readonly blades = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly endLeft = new THREE.Vector3();
  private readonly endRight = new THREE.Vector3();
  private first = 0;
  private count = 0;
  private heightRevision = -1;
  private tileRevision = -1;
  private riverRevision = -1;
  private waterLevel = NaN;

  constructor(scene: THREE.Scene, private readonly terrain: TerrainSystem) {
    const uv = new Float32Array(CAPACITY * 4 * 2);
    const indices = new Uint16Array(CAPACITY * 6 * 2);
    for (let i = 0; i < CAPACITY; i++) {
      const v = i * 4;
      uv.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
      indices.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    // The second copy keeps a wrapped ring drawable with one contiguous index range.
    indices.copyWithin(CAPACITY * 6, 0, CAPACITY * 6);
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.setAttribute('position', this.position);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geometry.setAttribute('skateMark', this.mark);
    this.geometry.setDrawRange(0, 0);
    this.mesh.name = 'Skate blade marks';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);

    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uSkateTime = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 skateMark;\nvarying vec3 vSkateMark;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSkateMark = vec3(skateMark, uv.x);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSkateTime;\nvarying vec3 vSkateMark;')
        .replace('#include <alphatest_fragment>', `
          float edge = 1.0 - smoothstep(0.18, 0.5, abs(vSkateMark.z - 0.5));
          float freshness = 1.0 - smoothstep(1.5, ${LIFETIME.toFixed(1)}, uSkateTime - vSkateMark.x);
          diffuseColor.a *= edge * freshness * vSkateMark.y;
          #include <alphatest_fragment>
        `);
    };
  }

  public update(dt: number, model: CharacterModel | null, braking: number): void {
    if (!model && this.count === 0 && !this.strokes[0].touching && !this.strokes[1].touching) return;

    // Painting, sculpting and save loads can replace the ice under the cached vertices.
    const { terrain } = this;
    const level = worldSettings.waterLevel;
    if (this.heightRevision !== terrain.revision || this.tileRevision !== terrain.tileRevision ||
        this.riverRevision !== riverWorld.revision || this.waterLevel !== level) {
      this.clear();
      this.heightRevision = terrain.revision;
      this.tileRevision = terrain.tileRevision;
      this.riverRevision = riverWorld.revision;
      this.waterLevel = level;
    }

    this.time.value += dt;
    while (this.count > 0 && this.time.value - this.mark.getX(this.first * 4) >= LIFETIME) {
      this.first = (this.first + 1) % CAPACITY;
      this.count--;
    }
    if (dt > 0 && model?.getSkateBladePositions(this.blades[0], this.blades[1])) {
      this.sampleBlade(this.blades[0], this.strokes[0], braking);
      this.sampleBlade(this.blades[1], this.strokes[1], braking);
    } else if (!model || dt > 0) {
      for (const stroke of this.strokes) stroke.touching = false;
    }
    this.geometry.setDrawRange(this.first * 6, this.count * 6);
    this.mesh.visible = this.count > 0;
  }

  public clear(): void {
    this.first = this.count = 0;
    this.time.value = 0;
    for (const stroke of this.strokes) stroke.touching = false;
    this.geometry.setDrawRange(0, 0);
    this.mesh.visible = false;
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }

  private iceHeight(x: number, z: number): number {
    if (!isIceTile(this.terrain.getTile(Math.floor(x), Math.floor(z)))) return NaN;
    const height = this.terrain.getMeshHeight(x, z);
    return height + PUDDLE_SHORE_CLEARANCE >= riverWorld.waterLevelAt(x, z) ? height : NaN;
  }

  private sampleBlade(blade: THREE.Vector3, stroke: BladeStroke, braking: number): void {
    const height = this.iceHeight(blade.x, blade.z);
    if (!Number.isFinite(height) || blade.y > height + 0.085 || blade.y < height - 0.17) {
      stroke.touching = false;
      return;
    }
    const dx = blade.x - stroke.last.x;
    const dz = blade.z - stroke.last.z;
    const distanceSq = dx * dx + dz * dz;
    if (!stroke.touching || distanceSq > MAX_SEGMENT_LENGTH ** 2) {
      stroke.touching = true;
      stroke.joined = false;
      stroke.last.copy(blade);
      return;
    }
    if (distanceSq < SAMPLE_DISTANCE ** 2) return;

    const halfWidth = THREE.MathUtils.lerp(0.019, 0.032, braking);
    const offset = halfWidth / Math.sqrt(distanceSq);
    const sideX = -dz * offset;
    const sideZ = dx * offset;
    const endFits = this.project(this.endLeft, blade.x + sideX, blade.z + sideZ) &&
      this.project(this.endRight, blade.x - sideX, blade.z - sideZ);
    const startFits = stroke.joined || (
      this.project(stroke.left, stroke.last.x + sideX, stroke.last.z + sideZ) &&
      this.project(stroke.right, stroke.last.x - sideX, stroke.last.z - sideZ)
    );
    const midHeight = this.iceHeight(stroke.last.x + dx * 0.5, stroke.last.z + dz * 0.5);

    stroke.last.copy(blade);
    stroke.joined = endFits && startFits && Number.isFinite(midHeight);
    if (!stroke.joined) return;

    const slot = (this.first + this.count) % CAPACITY;
    if (this.count === CAPACITY) this.first = (this.first + 1) % CAPACITY;
    else this.count++;
    const vertex = slot * 4;
    this.writeVertex(vertex, stroke.left, braking);
    this.writeVertex(vertex + 1, stroke.right, braking);
    this.writeVertex(vertex + 2, this.endLeft, braking);
    this.writeVertex(vertex + 3, this.endRight, braking);
    this.position.addUpdateRange(vertex * 3, 12);
    this.mark.addUpdateRange(vertex * 2, 8);
    this.position.needsUpdate = this.mark.needsUpdate = true;
    stroke.left.copy(this.endLeft);
    stroke.right.copy(this.endRight);
  }

  private project(out: THREE.Vector3, x: number, z: number): boolean {
    const y = this.iceHeight(x, z);
    if (!Number.isFinite(y)) return false;
    out.set(x, y + SURFACE_OFFSET, z);
    return true;
  }

  private writeVertex(index: number, point: THREE.Vector3, braking: number): void {
    this.position.setXYZ(index, point.x, point.y, point.z);
    this.mark.setXY(index, this.time.value, THREE.MathUtils.lerp(0.42, 0.58, braking));
  }
}

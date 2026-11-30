import * as THREE from 'three';
import type { RoofGarlandLight } from '../world/NightLighting';
import type { BuildingManager } from './BuildingManager';
import { BAY_EAVE_Y, BAY_FOOTPRINT, HALF_SIZE } from './config/BuildingConstants';
import { DEFAULT_ROOF_CONFIG } from './ProceduralRoofSystem';
import { solveRoofShape } from './RoofGeometry';
import { GarlandFacadeBaker } from './GarlandFacadeLight';
import { bindGarlandMask, GARLAND_MASK_GLSL, GARLAND_STRIP_HALF_WIDTH, garlandMaskSettings } from './GarlandBulbMask';
import { BuildingPieceType, isGlassRoofPiece, type BuiltPiece } from './types/BuildingTypes';

const BULB_SPACING = 0.30;
const LIGHT_SPACING = 2.6;
const LIGHT_RANGE = 3.0;
const LOCAL_LIGHT = new THREE.Color(0.19, 0.10, 0.035);
const LOD_HYSTERESIS = 1.5;
const GLOW = new THREE.Color(1.0, 0.56, 0.22);
const BULB_DAY = new THREE.Color(0x9f8b6b);
const BULB_NIGHT = new THREE.Color(1.0, 0.79, 0.43);

interface Edge {
  a: THREE.Vector3;
  b: THREE.Vector3;
  out: THREE.Vector3;
  count: number;
  seam?: string;
}

interface GlowPoint {
  pos: THREE.Vector3;
  distanceSq: number;
  far: boolean;
}

interface Roof {
  bounds: THREE.Box3;
  bulbs: THREE.InstancedMesh;
  strip: THREE.Mesh;
  nearPoints: GlowPoint[];
  farPoints: GlowPoint[];
  lights: RoofGarlandLight[];
  near: boolean;
}

function greenhouseOutline({ minX, maxX, minZ, maxZ, height, roofType }: NonNullable<BuiltPiece['roofConfig']>): THREE.Vector3[] {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  if (roofType === 'shed') return [v(minX, 0, minZ), v(maxX, 0, minZ), v(maxX, height, maxZ), v(minX, height, maxZ)];
  const mid = (minX + maxX) * 0.5;
  return [
    v(minX, 0, minZ), v(mid, height, minZ), v(maxX, 0, minZ),
    v(maxX, 0, maxZ), v(mid, height, maxZ), v(minX, 0, maxZ),
  ];
}

/** Only the outside outline. Hip caps, valleys and ridges live inside it. */
export function garlandEdges(piece: BuiltPiece): Edge[] {
  const config = piece.roofConfig;
  const thatch = piece.type === BuildingPieceType.WOOD_ROOF_26;
  const bay = piece.type === BuildingPieceType.WOOD_WALL_WINDOW_BAY;
  const glass = isGlassRoofPiece(piece.type);
  if (!config && !thatch && !bay) return [];
  const shape = config && !glass ? solveRoofShape({ ...DEFAULT_ROOF_CONFIG, ...config }) : undefined;
  const outline = shape?.outline ?? (glass && config ? greenhouseOutline(config) : bay
    ? BAY_FOOTPRINT.map(([x, z]) => new THREE.Vector3(x, BAY_EAVE_Y, z))
    : [
    new THREE.Vector3(-HALF_SIZE, -0.45, -HALF_SIZE), new THREE.Vector3(HALF_SIZE, -0.45, -HALF_SIZE),
    new THREE.Vector3(HALF_SIZE, 0.45, HALF_SIZE), new THREE.Vector3(-HALF_SIZE, 0.45, HALF_SIZE),
  ]);
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    area += a.x * b.z - b.x * a.z;
  }
  const winding = Math.sign(area);
  const world = (p: THREE.Vector3) => p.applyQuaternion(piece.quaternion).add(piece.position);
  const edges: Edge[] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    // Leave the high header of lean-to roofs and the ridge beam of modular thatch clear.
    if (i === 2 && (thatch || (config?.roofType === 'shed' && (!config.footprint || glass)))) continue;
    if (bay && i === outline.length - 1) continue; // rear seam into the wall
    const length = a.distanceTo(b);
    if (length < 0.14) continue;
    const out = new THREE.Vector3(b.z - a.z, 0, a.x - b.x).normalize().multiplyScalar(winding);
    const face = (p: THREE.Vector3) => {
      const bottom = shape?.under?.get(p);
      const center = bottom ? p.clone().lerp(bottom, 0.36) : p.clone();
      if (!bottom) center.y -= (shape?.drop ?? 0.10) * 0.36;
      return world(center.addScaledVector(out, glass || thatch ? 0.075 : 0.045));
    };
    const key = (p: THREE.Vector3) => world(p.clone()).toArray().map((v) => Math.round(v * 100)).join(',');
    const seam = thatch && i !== 0 ? [key(a), key(b)].sort().join('/') : undefined;
    edges.push({
      a: face(a), b: face(b), out: out.applyQuaternion(piece.quaternion),
      count: Math.max(1, Math.round(length / BULB_SPACING)), seam,
    });
  }
  for (const { pts: [a, b, bottomB, bottomA], out } of shape?.dormers?.fascia ?? []) {
    const length = a.distanceTo(b);
    if (length < 0.14) continue;
    edges.push({
      a: world(a.clone().lerp(bottomA, 0.36).addScaledVector(out, 0.045)),
      b: world(b.clone().lerp(bottomB, 0.36).addScaledVector(out, 0.045)),
      out: out.clone().applyQuaternion(piece.quaternion),
      count: Math.max(1, Math.round(length / BULB_SPACING)),
    });
  }
  return edges;
}

export function garlandStripQuad({ a, b, count, out }: Edge): { points: THREE.Vector3[]; uv: THREE.Vector2[] } {
  const across = b.clone().sub(a).cross(out).normalize().multiplyScalar(GARLAND_STRIP_HALF_WIDTH);
  return {
    points: [a.clone().sub(across), b.clone().sub(across), b.clone().add(across), a.clone().add(across)],
    uv: [new THREE.Vector2(0, 0), new THREE.Vector2(count, 0), new THREE.Vector2(count, 1), new THREE.Vector2(0, 1)],
  };
}

function createStrip(edges: readonly Edge[]): THREE.BufferGeometry {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  for (const edge of edges) {
    const base = positions.length / 3;
    const quad = garlandStripQuad(edge);
    for (const point of quad.points) positions.push(point.x, point.y, point.z);
    for (const point of quad.uv) uv.push(point.x, point.y);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Three LODs per roof, with all visible near and far halos batched into one Points draw. */
export class RoofGarlands {
  public lights: readonly RoofGarlandLight[] = [];
  private readonly root = new THREE.Group();
  private readonly roofs = new Map<string, { signature: string; roof: Roof }>();
  private readonly bulbGeometry = new THREE.SphereGeometry(1, 6, 4).scale(0.028, 0.041, 0.028);
  private readonly bulbMaterial = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly night = { value: 0 };
  private readonly facade = new GarlandFacadeBaker();
  private facadeBulbs: readonly THREE.Vector3[] = [];
  private readonly stripMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private readonly pointGeometry = new THREE.BufferGeometry();
  private readonly pointMaterial: THREE.ShaderMaterial;
  private readonly points: THREE.Points;
  private readonly pointPositions: THREE.BufferAttribute;
  private readonly pointModes: THREE.BufferAttribute;
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly cameraPos = new THREE.Vector3();
  private readonly nearCandidates: GlowPoint[] = [];
  private readonly farCandidates: GlowPoint[] = [];
  private readonly uploadedPoints: GlowPoint[] = [];
  private readonly nearDistance: number;
  private readonly middleDistance: number;
  private readonly farDistance: number;
  private readonly nearBudget: number;
  private readonly farBudget: number;
  private revision = -1;
  private delay = 0;

  constructor(scene: THREE.Scene, private readonly buildings: BuildingManager, mobile: boolean) {
    this.nearDistance = mobile ? 18 : 24;
    this.middleDistance = mobile ? 46 : 64;
    this.farDistance = mobile ? 108 : 145;
    this.nearBudget = mobile ? 48 : 96;
    this.farBudget = mobile ? 32 : 64;
    this.stripMaterial.onBeforeCompile = (shader) => {
      bindGarlandMask(shader.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGarlandUv;\nvarying vec3 vGarlandPosition;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvGarlandUv = uv;\nvGarlandPosition = mvPosition.xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vGarlandUv;\nvarying vec3 vGarlandPosition;\n${GARLAND_MASK_GLSL}`)
        .replace('#include <opaque_fragment>', `
          float coverage = garlandBulbCoverage(vGarlandUv, length(vGarlandPosition));
          if (coverage < 0.16) discard;
          outgoingLight = garlandBulbEmission(coverage);
          #include <opaque_fragment>`);
    };
    const capacity = this.nearBudget + this.farBudget;
    this.pointPositions = new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.pointModes = new THREE.BufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    this.pointGeometry.setAttribute('position', this.pointPositions);
    this.pointGeometry.setAttribute('farPoint', this.pointModes);
    this.pointGeometry.setDrawRange(0, 0);
    this.pointMaterial = new THREE.ShaderMaterial({
      uniforms: { uNight: this.night, uColor: { value: GLOW }, uScale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float farPoint;
        uniform float uScale;
        varying float vStrength;
        void main() {
          vec4 viewPos = modelViewMatrix * vec4(position, 1.0);
          float depth = max(0.01, -viewPos.z);
          if (farPoint > 0.5) {
            gl_PointSize = clamp(0.45 * uScale / depth, 2.0, 4.0);
            float distanceToCamera = length(viewPos.xyz);
            vStrength = 0.85 * smoothstep(${(this.middleDistance - 5).toFixed(1)}, ${(this.middleDistance + 5).toFixed(1)}, distanceToCamera)
              * (1.0 - smoothstep(${(this.farDistance - 24).toFixed(1)}, ${this.farDistance.toFixed(1)}, distanceToCamera));
          } else {
            gl_PointSize = clamp(0.35 * uScale / depth, 1.0, ${mobile ? '28.0' : '54.0'});
            vStrength = 0.55 * (1.0 - smoothstep(${(this.nearDistance - 3).toFixed(1)}, ${(this.nearDistance + 4).toFixed(1)}, length(viewPos.xyz)));
          }
          gl_Position = projectionMatrix * viewPos;
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uNight;
        varying float vStrength;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float a = max(1.0 - dot(p, p), 0.0);
          gl_FragColor = vec4(uColor, a * a * uNight * vStrength);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.pointGeometry, this.pointMaterial);
    this.points.frustumCulled = false;
    this.root.add(this.points);
    scene.add(this.root);
  }

  public update(dt: number, camera: THREE.Camera, night: number, viewportHeight: number, inCave: boolean): void {
    this.root.visible = !inCave;
    garlandMaskSettings.value.set(inCave ? 0 : night, this.middleDistance);
    if (inCave) {
      this.facade.hide();
      if (this.delay !== 0) for (const { roof } of this.roofs.values()) roof.strip.visible = false;
      this.delay = 0;
      return;
    }
    this.night.value = night;
    this.bulbMaterial.color.copy(BULB_DAY).lerp(BULB_NIGHT, night);
    this.pointMaterial.uniforms.uScale.value = viewportHeight * 0.9;
    const glowing = night > 0.02;
    const visibilityChanged = this.points.visible !== glowing;
    this.points.visible = glowing;
    if (this.revision !== this.buildings.roofMapRevision) {
      this.revision = this.buildings.roofMapRevision;
      this.rebuild();
      this.delay = 0;
    }
    this.facade.update(this.buildings, this.facadeBulbs, night);
    this.delay -= dt;
    if (this.delay > 0 && !visibilityChanged && dt > 0) return;
    this.delay = 0.12;
    camera.updateMatrixWorld();
    this.cameraPos.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.nearCandidates.length = 0;
    this.farCandidates.length = 0;
    const fadeStartSq = (this.middleDistance - 5) ** 2;
    for (const [id, { roof }] of this.roofs) {
      const distance = roof.bounds.distanceToPoint(this.cameraPos);
      const near = this.nearDistance + (roof.near ? LOD_HYSTERESIS : -LOD_HYSTERESIS);
      roof.near = distance < near;
      roof.bulbs.visible = roof.near;
      const parent = this.buildings.getRoofGarlandDetail(id) ?? this.root;
      if (roof.strip.parent !== parent) parent.add(roof.strip);
      roof.strip.visible = glowing && !roof.near && distance < this.middleDistance + 5;
      if (!glowing || distance >= this.farDistance || !this.frustum.intersectsBox(roof.bounds)) continue;
      const candidates = roof.near ? this.nearCandidates : this.farCandidates;
      const points = roof.near ? roof.nearPoints : roof.farPoints;
      for (const point of points) {
        if (!this.frustum.containsPoint(point.pos)) continue;
        point.distanceSq = point.pos.distanceToSquared(this.cameraPos);
        if (point.far && point.distanceSq <= fadeStartSq) continue;
        candidates.push(point);
      }
    }
    this.updatePoints();
  }

  private updatePoints(): void {
    const sortByDistance = (a: GlowPoint, b: GlowPoint) => a.distanceSq - b.distanceSq;
    if (this.nearCandidates.length > this.nearBudget) this.nearCandidates.sort(sortByDistance);
    if (this.farCandidates.length > this.farBudget) this.farCandidates.sort(sortByDistance);
    const nearCount = Math.min(this.nearBudget, this.nearCandidates.length);
    const count = nearCount + Math.min(this.farBudget, this.farCandidates.length);
    let changed = count !== this.uploadedPoints.length;
    for (let i = 0; i < count; i++) {
      const point = i < nearCount ? this.nearCandidates[i] : this.farCandidates[i - nearCount];
      if (this.uploadedPoints[i] === point) continue;
      changed = true;
      this.uploadedPoints[i] = point;
      this.pointPositions.setXYZ(i, point.pos.x, point.pos.y, point.pos.z);
      this.pointModes.setX(i, Number(point.far));
    }
    if (!changed) return;
    this.uploadedPoints.length = count;
    this.pointGeometry.setDrawRange(0, count);
    if (count === 0) return;
    for (const attribute of [this.pointPositions, this.pointModes]) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  private rebuild(): void {
    const outlines = new Map<string, Edge[]>();
    const seams = new Map<string, number>();
    for (const piece of this.buildings.getAllPieces()) {
      const edges = garlandEdges(piece);
      if (!edges.length) continue;
      outlines.set(piece.id, edges);
      for (const { seam } of edges) if (seam) seams.set(seam, (seams.get(seam) ?? 0) + 1);
    }
    for (const [id, { roof }] of this.roofs) {
      if (outlines.has(id)) continue;
      this.disposeRoof(roof);
      this.roofs.delete(id);
    }
    const lights: RoofGarlandLight[] = [];
    const bulbs: THREE.Vector3[] = [];
    for (const [id, outline] of outlines) {
      const edges = outline.filter(({ seam }) => !seam || seams.get(seam) === 1);
      if (!edges.length) {
        const entry = this.roofs.get(id);
        if (entry) this.disposeRoof(entry.roof);
        this.roofs.delete(id);
        continue;
      }
      const signature = edges.map(({ a, b, out, count }) => `${a.toArray()}/${b.toArray()}/${out.toArray()}/${count}`).join(';');
      let entry = this.roofs.get(id);
      if (entry?.signature !== signature) {
        if (entry) this.disposeRoof(entry.roof);
        entry = { signature, roof: this.buildRoof(id, edges) };
        this.roofs.set(id, entry);
      }
      for (const light of entry.roof.lights) lights.push(light);
      for (const { pos } of entry.roof.nearPoints) bulbs.push(pos);
    }
    if (lights.length !== this.lights.length || lights.some((light, i) => light !== this.lights[i])) this.lights = lights;
    if (bulbs.length !== this.facadeBulbs.length || bulbs.some((bulb, i) => bulb !== this.facadeBulbs[i])) this.facadeBulbs = bulbs;
  }

  private buildRoof(id: string, edges: readonly Edge[]): Roof {
    const bulbs = new THREE.InstancedMesh(this.bulbGeometry, this.bulbMaterial, edges.reduce((total, edge) => total + edge.count, 0));
    const strip = new THREE.Mesh(createStrip(edges), this.stripMaterial);
    strip.raycast = () => {};
    const roof: Roof = { bulbs, strip, near: false, bounds: new THREE.Box3(), nearPoints: [], farPoints: [], lights: [] };
    const matrix = new THREE.Matrix4();
    let index = 0;
    for (const { a, b, count, out } of edges) {
      roof.bounds.expandByPoint(a).expandByPoint(b);
      for (let i = 0; i < count; i++) {
        const pos = a.clone().lerp(b, (i + 0.5) / count);
        bulbs.setMatrixAt(index++, matrix.makeTranslation(pos.x, pos.y, pos.z));
        roof.nearPoints.push({ pos, distanceSq: 0, far: false });
      }
      const farCount = Math.ceil(count / 4);
      for (let i = 0; i < farCount; i++) {
        const pos = a.clone().lerp(b, (i + 0.5) / farCount);
        roof.farPoints.push({ pos, distanceSq: 0, far: true });
      }
      const length = a.distanceTo(b);
      if (Math.abs(a.y - b.y) > 0.04 || length < 0.9) continue;
      const lightCount = Math.max(1, Math.round(length / LIGHT_SPACING));
      for (let i = 0; i < lightCount; i++) {
        const pos = a.clone().lerp(b, (i + 0.5) / lightCount).addScaledVector(out, 0.35);
        pos.y -= 0.24;
        roof.lights.push({ roofId: id, pos, range: LIGHT_RANGE, color: LOCAL_LIGHT });
      }
    }
    roof.bounds.expandByScalar(0.2);
    bulbs.computeBoundingSphere();
    this.root.add(bulbs, strip);
    return roof;
  }

  private disposeRoof(roof: Roof): void {
    roof.bulbs.removeFromParent();
    roof.strip.removeFromParent();
    roof.bulbs.dispose();
    roof.strip.geometry.dispose();
  }

  public dispose(): void {
    this.facade.dispose();
    garlandMaskSettings.value.x = 0;
    this.root.removeFromParent();
    for (const { roof } of this.roofs.values()) this.disposeRoof(roof);
    this.roofs.clear();
    this.bulbGeometry.dispose();
    this.bulbMaterial.dispose();
    this.stripMaterial.dispose();
    this.pointGeometry.dispose();
    this.pointMaterial.dispose();
  }
}

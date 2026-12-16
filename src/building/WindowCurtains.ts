import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { curtainLightTransmission, type CurtainSettings, type CurtainStyle } from './CurtainSettings';
import { getWallSize, type BuiltPiece } from './types/BuildingTypes';
import { CHARACTER_CONFIG } from '../config/constants';
import {
  CLOTH_COLUMNS, CLOTH_ROWS, CURTAIN_PLANE_Z, CurtainCapsule, CurtainCloth,
  TIEBACK_HEIGHT, TIEBACK_TOP, touchesCurtain,
} from './CurtainCloth';
import { makeCurtainAperture, makeCurtainMaterial } from './CurtainLighting';
import { WALL_THICKNESS } from './config/BuildingConstants';

const lerp = THREE.MathUtils.lerp;
const ANIMATION_SECONDS = 0.42;
const SLATS = 16;
const PANEL_VERTICES = 2 * (CLOTH_COLUMNS + 1) * (CLOTH_ROWS + 1);
const FABRIC = { straight: '#91aa91', italian: '#b47472', blinds: '#ddd0b6' };

function colorGeometry(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geometry = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return geometry;
}

/** Width and height are in window units. Fold depth is in metres. +X is the right panel. */
function clothPanel(italian: boolean, open: boolean, side: number, band = false): THREE.BufferGeometry {
  const columns = CLOTH_COLUMNS;
  const rows = band ? 1 : CLOTH_ROWS;
  const geometry = new THREE.PlaneGeometry(1, 1, columns, rows);
  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  const color = new THREE.Color(band ? '#ad8052' : italian ? FABRIC.italian : FABRIC.straight);
  for (let row = 0; row <= rows; row++) {
    const v = band ? TIEBACK_TOP + row * TIEBACK_HEIGHT : row / rows;
    const waist = Math.exp(-((v - 0.57) ** 2) / 0.035);
    for (let column = 0; column <= columns; column++) {
      // Reverse U on the left so both panels have the same winding.
      const u = side > 0 ? column / columns : 1 - column / columns;
      const fold = Math.cos(u * Math.PI * 8 + (italian ? v * 1.8 : v * 0.35));
      const gather = italian ? waist * (open ? 0.185 : 0.07) : 0;
      const outer = 0.56 - gather * 0.13;
      const inner = (open ? (italian ? 0.21 + 0.16 * v : 0.40) : 0.002) + gather;
      const x = side * lerp(inner, outer, u);
      const y = 0.55 - v * 1.09 + 0.009 * fold * v;
      const pleat = 0.032 + (open ? 0.009 : 0);
      const z = -0.225 + fold * pleat - (band ? 0.012 : 0);
      const i = row * (columns + 1) + column;
      positions.setXYZ(i, x, y, z);
      const shade = band ? 1 : 0.88 + 0.12 * (1 - fold) / 2;
      colors.set([color.r * shade, color.g * shade, color.b * shade], i * 3);
    }
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function makePose(style: CurtainStyle, open: boolean, width: number): THREE.BufferGeometry {
  if (style === 'blinds') {
    const pitch = 1.04 / SLATS;
    const color = new THREE.Color(FABRIC.blinds);
    const slats = Array.from({ length: SLATS }, (_, i) => colorGeometry(
      new THREE.BoxGeometry(pitch * width * 1.035, 1.01, 0.012)
        .rotateY(open ? 1.43 : 0.13)
        .scale(1 / width, 1, 1)
        .translate((i - (SLATS - 1) / 2) * pitch, 0, -0.228), color));
    return merge(slats);
  }
  const italian = style === 'italian';
  const parts = [clothPanel(italian, open, -1), clothPanel(italian, open, 1)];
  if (italian) parts.push(clothPanel(true, open, -1, true), clothPanel(true, open, 1, true));
  return merge(parts);
}

function makeRail(style: CurtainStyle, width: number, height: number): THREE.BufferGeometry {
  if (style === 'blinds') {
    return new THREE.BoxGeometry(1.1, 0.055 / height, 0.085).translate(0, 0.53, -0.228);
  }
  const rod = new THREE.CylinderGeometry(0.019, 0.019, width * 1.18, 8)
    .rotateZ(Math.PI / 2).scale(1 / width, 1 / height, 1).translate(0, 0.563, -0.225);
  const finials = [-1, 1].map(side => new THREE.IcosahedronGeometry(0.031, 0)
    .scale(1 / width, 1 / height, 1).translate(side * 0.595, 0.563, -0.225));
  // Use non-indexed hardware parts consistently with the finials.
  const rail = merge([rod.toNonIndexed(), ...finials]);
  rod.dispose();
  return rail;
}

interface CurtainModel {
  poses: [THREE.BufferGeometry, THREE.BufferGeometry];
  rail: THREE.BufferGeometry;
  aperture: ReturnType<typeof makeCurtainAperture>;
}

function paintBacklight(geometry: THREE.BufferGeometry, aperture: CurtainModel['aperture'], style: CurtainStyle): void {
  const position = geometry.getAttribute('position');
  const mask = geometry.getAttribute('windowLightMask');
  for (let i = 0; i < position.count; i++) {
    const strength = style === 'blinds' ? 0.07 : i >= PANEL_VERTICES ? 0.1 : 1;
    const z = position.getZ(i);
    mask.setXY(i, strength * aperture(position.getX(i), position.getY(i), z), WALL_THICKNESS / 2 - z);
  }
  mask.needsUpdate = true;
}

interface CurtainView {
  root: THREE.Group;
  fabric: THREE.Mesh<THREE.BufferGeometry>;
  model: CurtainModel;
  style: CurtainStyle;
  progress: number;
  target: number;
  movingGeometry?: THREE.BufferGeometry;
  cloth?: CurtainCloth;
}

/** Attached to the window's render source. Only windows in motion have private vertex buffers. */
export class WindowCurtains {
  private readonly fabricMaterial = makeCurtainMaterial();
  private readonly railMaterial = new THREE.MeshLambertMaterial({ color: '#9a7957' });
  private readonly models = new Map<string, CurtainModel>();
  private readonly views = new Map<string, CurtainView>();
  private readonly moving = new Set<BuiltPiece>();
  private readonly simulated = new Set<BuiltPiece>();
  private readonly capsule = new CurtainCapsule();
  private readonly inverseRotation = new THREE.Quaternion();
  private readonly halfAxis = new THREE.Vector3();
  private clothCount = 0;
  private candidates: BuiltPiece[] = [];
  private readonly lastScan = new THREE.Vector3();
  private scanIn = 0;

  public get size(): number { return this.views.size; }

  public isFlipped(piece: BuiltPiece): boolean {
    return this.views.get(piece.id)?.root.rotation.y === Math.PI;
  }

  public attach(piece: BuiltPiece, settings: CurtainSettings): void {
    const [width, height] = getWallSize(piece.type);
    const key = `${settings.style}:${piece.type}`;
    let model = this.models.get(key);
    if (!model) {
      model = {
        poses: [makePose(settings.style, false, width), makePose(settings.style, true, width)],
        rail: makeRail(settings.style, width, height),
        aperture: makeCurtainAperture(piece.type, width, height),
      };
      for (const pose of model.poses) {
        const count = pose.getAttribute('position').count;
        pose.setAttribute('windowLightMask', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
        const normals = new Float32Array(count * 3);
        for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
        pose.setAttribute('windowLightNormal', new THREE.BufferAttribute(normals, 3));
        paintBacklight(pose, model.aperture, settings.style);
      }
      this.models.set(key, model);
    }
    const target = Number(settings.open);
    piece.curtainTransmission = curtainLightTransmission(settings.style, target);
    const fabric = new THREE.Mesh(model.poses[target], this.fabricMaterial);
    const rail = new THREE.Mesh(model.rail, this.railMaterial);
    fabric.userData.windowCurtain = rail.userData.windowCurtain = true;
    const root = new THREE.Group();
    root.name = 'WindowCurtain';
    root.scale.set(width, height, 1);
    root.add(fabric, rail);
    piece.meshGroup.add(root);
    this.views.set(piece.id, { root, fabric, model, style: settings.style, progress: target, target });
    if (settings.style !== 'blinds') this.clothCount++;
    this.scanIn = 0;
  }

  public setSide(piece: BuiltPiece, flipped: boolean): boolean {
    const root = this.views.get(piece.id)?.root;
    const yaw = flipped ? Math.PI : 0;
    if (!root || root.rotation.y === yaw) return false;
    root.rotation.y = yaw;
    root.updateMatrix();
    return true;
  }

  public animate(piece: BuiltPiece, open: boolean): boolean {
    const view = this.views.get(piece.id);
    if (!view) return false;
    this.startDrawingLive(piece, view);
    view.target = Number(open);
    return true;
  }

  private startDrawingLive(piece: BuiltPiece, view: CurtainView): void {
    if (!view.movingGeometry) {
      view.movingGeometry = view.fabric.geometry.clone();
      for (const name of ['position', 'normal', 'windowLightMask']) {
        const attr = view.movingGeometry.getAttribute(name) as THREE.BufferAttribute;
        attr.setUsage(THREE.DynamicDrawUsage);
      }
      view.fabric.geometry = view.movingGeometry;
      view.fabric.frustumCulled = false;
    }
    this.moving.add(piece);
  }

  private capsuleAt(piece: BuiltPiece, view: CurtainView, player: THREE.Vector3): CurtainCapsule | null {
    this.inverseRotation.copy(piece.quaternion).invert();
    const center = this.capsule.center.subVectors(player, piece.position).applyQuaternion(this.inverseRotation);
    const side = view.root.rotation.y === Math.PI ? -1 : 1;
    center.x *= side;
    center.z *= side;
    // A room-side broad phase before any particle or capsule-segment work.
    if (Math.abs(center.x) > view.root.scale.x * 0.58 + 0.5 || Math.abs(center.y) > view.root.scale.y * 0.56 + 0.85 ||
        center.z > CURTAIN_PLANE_Z || center.z < -1.1) return null;
    this.halfAxis.set(0, CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT, 0).applyQuaternion(this.inverseRotation);
    this.halfAxis.x *= side;
    this.halfAxis.z *= side;
    this.capsule.setAxis(this.halfAxis);
    return this.capsule;
  }

  private wakeNearby(dt: number, player: THREE.Vector3, query: (position: THREE.Vector3, radius: number) => BuiltPiece[], limit: number): void {
    this.scanIn -= dt;
    if (this.scanIn <= 0 || this.lastScan.distanceToSquared(player) > 0.16) {
      this.lastScan.copy(player);
      this.scanIn = 0.12;
      this.candidates = query(player, 4.2).filter(piece => piece.curtain && piece.curtain.style !== 'blinds');
      this.candidates.sort((a, b) => a.position.distanceToSquared(player) - b.position.distanceToSquared(player));
    }
    for (const piece of this.candidates) {
      if (this.simulated.size >= limit) break;
      const view = this.views.get(piece.id);
      if (!view || view.cloth || view.style === 'blinds') continue;
      const collider = this.capsuleAt(piece, view, player);
      if (!collider) continue;
      const [closed, open] = view.model.poses;
      const from = closed.getAttribute('position').array;
      const to = open.getAttribute('position').array;
      const mix = THREE.MathUtils.smoothstep(view.progress, 0, 1);
      const { x: width, y: height } = view.root.scale;
      const italian = view.style === 'italian';
      if (!touchesCurtain(from, to, mix, width, height, italian, collider)) continue;
      view.cloth = new CurtainCloth(width, height, italian);
      this.simulated.add(piece);
      this.startDrawingLive(piece, view);
    }
  }

  public update(dt: number, setLive: (piece: BuiltPiece, live: boolean) => void, player: THREE.Vector3 | undefined,
    query: (position: THREE.Vector3, radius: number) => BuiltPiece[], limit: number): void {
    if (this.clothCount && player) this.wakeNearby(dt, player, query, limit);
    else this.scanIn = 0;
    for (const piece of this.moving) {
      const view = this.views.get(piece.id)!;
      const delta = dt / ANIMATION_SECONDS;
      const previousProgress = view.progress;
      view.progress += THREE.MathUtils.clamp(view.target - view.progress, -delta, delta);
      const reached = Math.abs(view.progress - view.target) < 1e-5;
      if (reached) view.progress = view.target;
      const mix = THREE.MathUtils.smoothstep(view.progress, 0, 1);
      if (previousProgress !== view.progress) piece.curtainTransmission = curtainLightTransmission(view.style, mix);
      const [closed, open] = view.model.poses;
      const geometry = view.movingGeometry!;
      if (view.cloth) {
        const from = closed.getAttribute('position').array;
        const to = open.getAttribute('position').array;
        view.cloth.setRest(from, to, mix);
        const collider = player ? this.capsuleAt(piece, view, player) : null;
        const steps = view.cloth.advance(dt, collider);
        if (view.cloth.sleeping) {
          view.cloth = undefined;
          this.simulated.delete(piece);
        } else if (steps || previousProgress !== view.progress) {
          const position = geometry.getAttribute('position');
          if (view.cloth.skin(from, to, mix, position.array as Float32Array)) {
            position.needsUpdate = true;
            geometry.computeVertexNormals();
            paintBacklight(geometry, view.model.aperture, view.style);
          }
        }
      }
      if (reached && !view.cloth) {
        view.fabric.geometry = view.model.poses[view.target];
        view.fabric.frustumCulled = true;
        geometry.dispose();
        view.movingGeometry = undefined;
        this.moving.delete(piece);
        setLive(piece, false);
        continue;
      }
      if (!view.cloth) {
        for (const name of ['position', 'normal']) {
          const from = closed.getAttribute(name).array;
          const to = open.getAttribute(name).array;
          const attr = geometry.getAttribute(name);
          for (let i = 0; i < from.length; i++) attr.array[i] = lerp(from[i], to[i], mix);
          attr.needsUpdate = true;
        }
        paintBacklight(geometry, view.model.aperture, view.style);
      }
      setLive(piece, true);
    }
  }

  public remove(piece: BuiltPiece): void {
    const view = this.views.get(piece.id);
    if (!view) return;
    view.movingGeometry?.dispose();
    view.root.removeFromParent();
    this.views.delete(piece.id);
    this.moving.delete(piece);
    this.simulated.delete(piece);
    if (view.style !== 'blinds' && --this.clothCount === 0) this.candidates = [];
    this.scanIn = 0;
    piece.curtainTransmission = undefined;
  }

  public dispose(): void {
    for (const model of this.models.values()) {
      for (const pose of model.poses) pose.dispose();
      model.rail.dispose();
    }
    this.models.clear();
    this.fabricMaterial.dispose();
    this.railMaterial.dispose();
  }
}

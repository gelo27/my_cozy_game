import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fineSurfaceGrain, stoneSurfaceTone } from '../../../world/SurfacePatterns';
import { BuildingPieceType, PieceCategory } from '../../types/BuildingTypes';
import type { BuildingPieceDef } from '../../types/BuildingTypes';
import { createFireplaceTexture, FIREPLACE_ARCH, FIREPLACE_FACE, fireplaceUV } from '../../textures/FireplaceTexture';
import type { PieceMeshTemplate } from './PieceMeshTemplate';

const FIREPLACE = BuildingPieceType.FURN_STONE_FIREPLACE;
const CHIMNEY = BuildingPieceType.ROOF_STONE_CHIMNEY;
const FIREPLACE_HEIGHT = 1.64;
export const FIREPLACE_BASE_SHIFT = (1.92 - FIREPLACE_HEIGHT) / 2;
export const FIREPLACE_FLAME = new THREE.Vector3(0, 0.23 - FIREPLACE_HEIGHT / 2, 0.075);
export const FIREPLACE_LIGHT = new THREE.Vector3(0, 0.53 - FIREPLACE_HEIGHT / 2, 0.27);
export const FIREPLACE_PIECES = {
  [FIREPLACE]: {
    type: FIREPLACE, category: PieceCategory.FURNITURE, name: 'Stone Fireplace',
    ukrainianName: 'Кам’яний камін', dimensions: new THREE.Vector3(1.66, FIREPLACE_HEIGHT, 0.68),
    woodCost: 4, stoneCost: 12, maxHealth: 150, iconName: 'Flame', sockets: [],
    description: 'Кам’яний камін з арковою топкою, дровами й дерев’яною полицею. Ставиться на підлогу.',
  },
  [CHIMNEY]: {
    type: CHIMNEY, category: PieceCategory.ROOFS, name: 'Stone Chimney',
    ukrainianName: 'Кам’яний димар', dimensions: new THREE.Vector3(0.87, 1.58, 0.79),
    woodCost: 0, stoneCost: 8, maxHealth: 150, iconName: 'BrickWall', sockets: [],
    description: 'Окремий кам’яний димар. Ставиться вертикально на дах.',
  },
} satisfies Partial<Record<BuildingPieceType, BuildingPieceDef>>;

const masonry = new THREE.MeshLambertMaterial({ vertexColors: true });
const fireplaceMaterial = new THREE.MeshLambertMaterial();
const stoneTones = ['#8b8172', '#a79982', '#9e9184', '#b3a38a', '#978776', '#b9ad99', '#877e73'];
type Point = [number, number];

function createMasonryGrain(): THREE.DataTexture {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const grain = fineSurfaceGrain(u, v);
      const gray = Math.round(255 * (0.63 + 0.36 * stoneSurfaceTone(u, v, grain) + 0.21 * grain));
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = Math.min(gray, 255);
      pixels[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function colorGeometry(geometry: THREE.BufferGeometry, shade: THREE.Color | ((y: number) => THREE.Color)): THREE.BufferGeometry {
  const mesh = geometry.index ? geometry.toNonIndexed() : geometry;
  if (mesh !== geometry) geometry.dispose();
  const position = mesh.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const color = typeof shade === 'function' ? shade(position.getY(i)) : shade;
    color.toArray(colors, i * 3);
  }
  mesh.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return mesh;
}

function box(parts: THREE.BufferGeometry[], color: string, w: number, h: number, d: number, x: number, y: number, z: number): void {
  parts.push(colorGeometry(new THREE.BoxGeometry(w, h, d).translate(x, y, z), new THREE.Color(color)));
}

function stone(parts: THREE.BufferGeometry[], outline: Point[], z: number, depth: number, tone: number, bevel = 0.012): void {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, steps: 1,
  });
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.5, uv.getY(i) * 1.5);
  parts.push(colorGeometry(geo.translate(0, 0, z), new THREE.Color(stoneTones[tone % stoneTones.length])));
}

function stoneCourse(parts: THREE.BufferGeometry[], left: number, right: number, y: number, height: number, z: number, depth: number, count: number, row: number): void {
  const width = (right - left) / count;
  for (let i = 0; i < count; i++) {
    const a = left + i * width + (i === 0 ? 0 : Math.sin(i + row * 4) * width * 0.19) + 0.022;
    const b = left + (i + 1) * width + (i === count - 1 ? 0 : Math.sin(i + 1 + row * 4) * width * 0.19) - 0.022;
    stone(parts, [[a, y], [b - 0.005, y + 0.005], [b + 0.007, y + height - 0.008], [a + 0.01, y + height]],
      z, depth, row * 3 + i * 5);
  }
}

function fireplaceBody(): THREE.BufferGeometry {
  const { radius, spring } = FIREPLACE_ARCH;
  const { width, top, bottom } = FIREPLACE_FACE;
  const half = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-half, bottom);
  shape.lineTo(-half, top);
  shape.lineTo(half, top);
  shape.lineTo(half, bottom);
  shape.lineTo(radius, bottom);
  shape.lineTo(radius, spring);
  for (let i = 1; i <= 12; i++) {
    const angle = i * Math.PI / 12;
    shape.lineTo(radius * Math.cos(angle), spring + radius * Math.sin(angle));
  }
  shape.lineTo(-radius, bottom);
  shape.closePath();

  const back = -0.28;
  const front = 0.255;
  const shell = new THREE.ExtrudeGeometry(shape, { depth: front - back, bevelEnabled: false });
  shell.translate(0, 0, back);
  const pos = shell.getAttribute('position');
  const normal = shell.getAttribute('normal');
  const uv = shell.getAttribute('uv');
  for (let i = 0; i < pos.count; i += 3) {
    const face = normal.getZ(i) > 0.9;
    const side = !face && Math.abs(pos.getX(i)) > half - 0.001;
    for (let j = i; j < i + 3; j++) {
      const u = face ? (pos.getX(j) + half) / width : (pos.getZ(j) - back) / (front - back);
      const v = (pos.getY(j) - bottom) / (top - bottom);
      uv.setXY(j, ...fireplaceUV(face ? 'front' : side ? 'side' : 'brick', u, v));
    }
  }

  const parts: THREE.BufferGeometry[] = [shell];
  const add = (geometry: THREE.BufferGeometry, tile: Parameters<typeof fireplaceUV>[0], backPanel = false) => {
    const mesh = geometry.toNonIndexed();
    geometry.dispose();
    const uv = mesh.getAttribute('uv');
    const normals = mesh.getAttribute('normal');
    for (let i = 0; i < uv.count; i++) {
      const surface = backPanel && normals.getZ(i) < 0.9 ? 'side' : tile;
      uv.setXY(i, ...fireplaceUV(surface, uv.getX(i), uv.getY(i)));
    }
    parts.push(mesh);
  };
  // The back panel's front face forms the brick lining behind the fire.
  add(new THREE.BoxGeometry(width, top - bottom, 0.05).translate(0, (top + bottom) / 2, -0.305), 'brick', true);
  add(new THREE.BoxGeometry(1.64, 0.13, 0.68).translate(0, 0.065, 0), 'hearth');
  add(new THREE.BoxGeometry(1.66, 0.11, 0.64).translate(0, 1.585, 0), 'wood');
  for (const side of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.063, 0.073, 0.54, 6)
      .rotateZ(Math.PI / 2).rotateY(side * 0.37).translate(side * 0.04, 0.203, side * 0.042), 'log');
  }
  return mergeParts(parts);
}

function chimneyBody(parts: THREE.BufferGeometry[]): void {
  box(parts, '#61554a', 0.72, 1.40, 0.64, 0, 0.70, 0);
  const sideStones: THREE.BufferGeometry[] = [];
  for (let row = 0; row < 8; row++) {
    const y = row * 0.176 + 0.018;
    stoneCourse(parts, -0.395, 0.395, y, 0.147, 0.309, 0.045, 3, row);
    stoneCourse(sideStones, -0.32, 0.32, y, 0.147, 0.350, 0.036, row % 2 ? 2 : 3, row + 3);
  }
  // Repeat the thin stone facing on the opposite side without changing triangle winding.
  const opposite = parts.slice(1).map((part) => part.clone().rotateY(Math.PI));
  for (const part of sideStones) parts.push(part.clone().rotateY(Math.PI / 2), part.rotateY(-Math.PI / 2));
  parts.push(...opposite);
  box(parts, '#262321', 0.47, 0.022, 0.42, 0, 1.411, 0);
  for (const side of [-1, 1]) {
    box(parts, '#a3998a', 0.87, 0.18, 0.175, 0, 1.49, side * 0.3075);
    box(parts, '#9b8f80', 0.193, 0.18, 0.44, side * 0.3385, 1.49, 0);
  }
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return merged;
}

export function buildFireplaceTemplate(type: typeof FIREPLACE | typeof CHIMNEY): PieceMeshTemplate {
  let geometry: THREE.BufferGeometry;
  let material: THREE.Material;
  if (type === FIREPLACE) {
    fireplaceMaterial.map ??= createFireplaceTexture();
    geometry = fireplaceBody();
    material = fireplaceMaterial;
  } else {
    masonry.map ??= createMasonryGrain();
    const parts: THREE.BufferGeometry[] = [];
    chimneyBody(parts);
    geometry = mergeParts(parts);
    material = masonry;
  }
  geometry.addGroup(0, geometry.getAttribute('position').count, 0);
  geometry.center();
  geometry.computeBoundingSphere();
  return { geometry, materials: [material], boundingBox: geometry.boundingBox!.clone() };
}

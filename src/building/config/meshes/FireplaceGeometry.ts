import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fineSurfaceGrain, stoneSurfaceTone } from '../../../world/SurfacePatterns';
import { BuildingPieceType, PieceCategory } from '../../types/BuildingTypes';
import type { BuildingPieceDef } from '../../types/BuildingTypes';
import type { PieceMeshTemplate } from './PieceMeshTemplate';

const FIREPLACE = BuildingPieceType.FURN_STONE_FIREPLACE;
const CHIMNEY = BuildingPieceType.ROOF_STONE_CHIMNEY;
export const FIREPLACE_PIECES = {
  [FIREPLACE]: {
    type: FIREPLACE, category: PieceCategory.FURNITURE, name: 'Stone Fireplace',
    ukrainianName: 'Кам’яний камін', dimensions: new THREE.Vector3(1.94, 1.92, 0.84),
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
const fire = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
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

function fireplaceBody(parts: THREE.BufferGeometry[]): void {
  const spring = 0.79;
  const inner = 0.61;
  const outer = 0.79;
  const front = 0.175;
  const mortar = new THREE.Shape();
  mortar.moveTo(-0.91, 0.12);
  mortar.lineTo(-0.91, 1.75);
  mortar.lineTo(0.91, 1.75);
  mortar.lineTo(0.91, 0.12);
  mortar.lineTo(inner, 0.12);
  mortar.lineTo(inner, spring);
  for (let i = 1; i <= 16; i++) {
    const theta = i * Math.PI / 16;
    mortar.lineTo(inner * Math.cos(theta), spring + inner * Math.sin(theta));
  }
  mortar.lineTo(-inner, 0.12);
  mortar.closePath();
  parts.push(colorGeometry(new THREE.ExtrudeGeometry(mortar, { depth: 0.55, bevelEnabled: false })
    .translate(0, 0, -0.34), new THREE.Color('#61564d')));

  box(parts, '#34221e', 1.45, 1.5, 0.07, 0, 0.88, -0.355);
  for (let row = 0; row < 10; row++) {
    for (let i = 0; i < 7; i++) {
      const x = (i - 3) * 0.21 + (row % 2 ? 0.08 : 0);
      const warmth = Math.max(0, 1 - Math.hypot(x * 1.3, row * 0.14 - 0.36));
      const color = new THREE.Color('#392623').lerp(new THREE.Color('#aa592e'), warmth * 0.76);
      parts.push(colorGeometry(new THREE.BoxGeometry(0.20, 0.126, 0.025)
        .translate(x, 0.2 + row * 0.145, -0.309), color));
    }
  }

  for (let row = 0; row < 8; row++) {
    const y = 0.153 + row * 0.19;
    const top = Math.min(y + 0.161, 1.585);
    const ringEdge = (height: number) => height < spring ? inner : Math.sqrt(Math.max(0, outer ** 2 - (height - spring) ** 2));
    for (const side of [-1, 1]) {
      if (top < spring && row % 2 === 0) {
        const jamb: THREE.BufferGeometry[] = [];
        stoneCourse(jamb, inner, 0.919, y, 0.161, front, 0.061, 2, row + (side + 1) / 2);
        for (const part of jamb) parts.push(side > 0 ? part : part.rotateY(Math.PI).translate(0, 0, 2 * front + 0.061));
        continue;
      }
      const outline: Point[] = [[side * (ringEdge(y) + 0.023), y], [side * 0.896, y],
        [side * 0.896, top], [side * (ringEdge(top) + 0.02), top]];
      if (y < spring && top >= spring) outline.push([side * (outer + 0.02), spring], [side * (inner + 0.023), spring]);
      stone(parts, outline, front, 0.061, row * 2 + (side + 1) / 2);
    }
    const sides: THREE.BufferGeometry[] = [];
    stoneCourse(sides, -0.227, 0.337, y, top - y, 0.895, 0.026, row % 2 ? 2 : 3, row);
    for (const part of sides) {
      parts.push(part.clone().rotateY(Math.PI / 2), part.rotateY(-Math.PI / 2).translate(0, 0, -0.11));
    }
  }
  stoneCourse(parts, -0.92, 0.92, 1.613, 0.145, front, 0.06, 6, 9);
  for (let i = 0; i < 13; i++) {
    const a = i * Math.PI / 13 + 0.023;
    const b = (i + 1) * Math.PI / 13 - 0.023;
    const polar = (r: number, theta: number): Point => [r * Math.cos(theta), spring + r * Math.sin(theta)];
    stone(parts, [polar(inner + 0.012, a), polar(outer, a), polar(outer, b), polar(inner + 0.012, b)],
      front, 0.083, i * 3 + 2);
  }

  box(parts, '#73675b', 1.88, 0.15, 0.78, 0, 0.075, 0.015);
  stoneCourse(parts, -0.96, 0.96, 0.018, 0.113, 0.337, 0.054, 7, 4);
  box(parts, '#a29582', 1.94, 0.056, 0.84, 0, 0.153, 0.03);
  box(parts, '#4e2f20', 1.94, 0.118, 0.76, 0, 1.829, -0.01);
  box(parts, '#79523a', 1.94, 0.032, 0.76, 0, 1.904, -0.01);
  for (let i = 0; i < 10; i++) {
    box(parts, i % 3 ? '#63402a' : '#8c5d3d', 0.37 + (i % 4) * 0.29,
      0.0025 + (i % 3) * 0.001, 0.001, Math.sin(i * 4) * 0.24, 1.779 + i * 0.013, 0.3702);
  }

  box(parts, '#241d1a', 0.78, 0.036, 0.39, 0, 0.227, -0.015);
  for (const y of [0.256, 0.388]) box(parts, '#282321', 0.78, 0.019, 0.027, 0, y, 0.182);
  for (let i = -4; i <= 4; i++) box(parts, '#332a24', 0.017, 0.19, 0.025, i * 0.092, 0.324, 0.182);
  for (const sign of [-1, 1]) {
    const log = new THREE.CylinderGeometry(0.074, 0.089, 0.62, 7)
      .rotateZ(Math.PI / 2 + sign * 0.37).rotateY(sign * 0.28).translate(sign * 0.045, 0.334, -0.006);
    parts.push(colorGeometry(log, new THREE.Color(sign < 0 ? '#613420' : '#855434')));
  }
}

function flameGeometry(): THREE.BufferGeometry {
  const tongues: THREE.BufferGeometry[] = [];
  const makeFlame = (x: number, y: number, z: number, width: number, height: number, lean: number, yaw: number): void => {
    const shape = new THREE.Shape();
    shape.moveTo(-width * 0.52, 0);
    shape.quadraticCurveTo(-width * 0.73, height * 0.26, -width * 0.27, height * 0.53);
    shape.quadraticCurveTo(lean * 0.65, height * 0.76, lean, height);
    shape.quadraticCurveTo(lean + width * 0.29, height * 0.65, width * 0.33, height * 0.34);
    shape.quadraticCurveTo(width * 0.7, height * 0.10, width * 0.48, 0);
    shape.quadraticCurveTo(0, -height * 0.08, -width * 0.52, 0);
    const hot = new THREE.Color('#fff3a4');
    const gold = new THREE.Color('#ffaf30');
    const orange = new THREE.Color('#e94b12');
    const geometry = new THREE.ShapeGeometry(shape, 5);
    const colored = colorGeometry(geometry, (value) => {
      const t = THREE.MathUtils.clamp(value / height, 0, 1);
      return t < 0.5 ? hot.clone().lerp(gold, t * 2) : gold.clone().lerp(orange, (t - 0.5) * 2);
    });
    tongues.push(colored.rotateY(yaw).translate(x, y, z));
  };
  makeFlame(-0.16, 0.363, -0.01, 0.22, 0.52, 0.09, -0.5);
  makeFlame(0.13, 0.36, -0.055, 0.21, 0.49, -0.04, 0.68);
  makeFlame(0.005, 0.37, 0.028, 0.24, 0.74, 0.055, 0.12);
  makeFlame(0.015, 0.378, 0.039, 0.14, 0.62, -0.052, 1.45);
  makeFlame(-0.055, 0.365, 0.084, 0.15, 0.38, 0.033, -0.2);
  return mergeParts(tongues);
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

function mergeParts(parts: THREE.BufferGeometry[], groups = false): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, groups)!;
  for (const part of parts) part.dispose();
  return merged;
}

export function buildFireplaceTemplate(type: typeof FIREPLACE | typeof CHIMNEY): PieceMeshTemplate {
  masonry.map ??= createMasonryGrain();
  const parts: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [masonry];
  if (type === FIREPLACE) fireplaceBody(parts);
  else chimneyBody(parts);
  const groups = [mergeParts(parts)];
  if (type === FIREPLACE) {
    groups.push(flameGeometry());
    materials.push(fire);
  }
  const geometry = mergeParts(groups, true);
  geometry.center();
  geometry.computeBoundingSphere();
  return { geometry, materials, boundingBox: geometry.boundingBox!.clone() };
}

import * as THREE from 'three';
import { isCrownColor } from './DerivedTrees';

/**
 * A crown of three stacked "caps" instead of hundreds of leaf scales: each cap is a coarse
 * surface of revolution wearing painted tufts of leaves (like many little crowns), and its lower rim
 * is cut out along the last tufts by the texture's alpha, hanging over the cap below.
 *
 * The texture is one quadrant of a cap seen from above (tufts around the middle, their
 * undersides outwards); mirrored repeat completes it, so 512 px look like 1024. R = brightness, G = coverage.
 */
const SIZE = 512;
/** Rings of tufts from the middle to the rim: loose guides, every tuft strays from its place. */
const RINGS = 5;
const SEGMENTS = 24;

let texture: THREE.DataTexture | undefined;

function rng(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function crownCapTexture(): THREE.DataTexture {
  if (texture) return texture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const random = rng(4711);
  // Solid under everything but the hanging edge of the last tufts
  ctx.fillStyle = 'rgb(96 96 96)';
  ctx.beginPath();
  ctx.arc(0, 0, SIZE * 0.87, 0, Math.PI * 2);
  ctx.fill();
  const tufts: { x: number; y: number; angle: number; size: number; order: number }[] = [];
  for (let ring = 0; ring <= RINGS; ring++) {
    const n = Math.max(1, Math.round(ring * 1.35));
    const turn = random();
    for (let i = -1; i <= n; i++) {
      const rim = ring === RINGS;
      const angle = ((i + turn + (random() - 0.5) * 0.5) / n) * (Math.PI / 2);
      const size = (rim ? 0.105 + random() * 0.045 : 0.1 + random() * 0.07) * SIZE;
      // The rim's tufts all stay inside the texture; the others wander
      const r = rim ? SIZE * (0.955 - random() * 0.05) - size : ((ring + (random() - 0.5) * 0.7) / RINGS) * SIZE * 0.84;
      tufts.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r, angle, size, order: r + (random() - 0.5) * 0.12 * SIZE });
    }
  }
  // From the rim inwards, so the upper tufts overlap the lower ones
  tufts.sort((a, b) => b.order - a.order);
  for (const t of tufts) {
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.rotate(t.angle - Math.PI / 2 + (random() - 0.5) * 0.5);
    ctx.scale(t.size * (1.05 + random() * 0.3), t.size);
    paintTuft(ctx, 172 + (random() - 0.5) * 30, random);
    ctx.restore();
  }
  const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const data = new Uint8Array(SIZE * SIZE * 2);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const a = rgba[i * 4 + 3];
    // Uncovered texels keep a leaf tone, so filtering never pulls a dark fringe into the rim
    // The darkest nooks between tufts are lifted: near black they look like holes
    data[i * 2] = a > 8 ? Math.max(92, rgba[i * 4]) : 160;
    data[i * 2 + 1] = a;
  }
  texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * One tuft in a unit circle, its underside towards +y: a soft mound of blunt leaves, lit on top and
 * falling into shade below. Neighbouring leaves barely differ, so it reads as one little crown.
 */
function paintTuft(ctx: CanvasRenderingContext2D, tone: number, random: () => number): void {
  const gray = (v: number): string => {
    const c = Math.round(THREE.MathUtils.clamp(v, 0, 255));
    return `rgb(${c} ${c} ${c})`;
  };
  // Shadow on the tufts below, only where something is already painted (the rim stays clean)
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const shadow = ctx.createRadialGradient(0, 0.14, 0.7, 0, 0.14, 1.28);
  shadow.addColorStop(0, 'rgba(40,40,40,0.55)');
  shadow.addColorStop(1, 'rgba(40,40,40,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-1.3, -1.2, 2.6, 2.7);
  ctx.restore();
  ctx.fillStyle = gray(tone - 12);
  ctx.beginPath();
  ctx.arc(0, 0, 0.72, 0, Math.PI * 2);
  ctx.fill();
  for (const [ring, count] of [[0.7, 11], [0.44, 8], [0.18, 4]]) {
    const turn = random();
    for (let i = 0; i < count; i++) {
      const a = ((i + turn + (random() - 0.5) * 0.5) / count) * Math.PI * 2;
      const x = Math.cos(a) * ring, y = Math.sin(a) * ring;
      const light = -y * 52 + (0.7 - ring) * 30 + (random() - 0.5) * 14;
      ctx.save();
      ctx.translate(x, y);
      // Leaves point away from the tuft's middle and hang a little
      ctx.rotate(Math.atan2(y + 0.22, x) - Math.PI / 2 + (random() - 0.5) * 0.5);
      const size = 0.9 + random() * 0.3;
      ctx.scale(0.27 * size, 0.31 * size);
      ctx.fillStyle = gray(tone + light);
      ctx.beginPath();
      ctx.moveTo(0, -1);
      ctx.bezierCurveTo(-0.8, -0.9, -1.1, 0.1, -0.7, 0.55);
      ctx.bezierCurveTo(-0.45, 0.85, -0.2, 0.9, 0, 1);
      ctx.bezierCurveTo(0.2, 0.9, 0.45, 0.85, 0.7, 0.55);
      ctx.bezierCurveTo(1.1, 0.1, 0.8, -0.9, 0, -1);
      ctx.fill();
      ctx.restore();
    }
  }
}

interface Cap {
  /** Profile from the top down: radius (of the crown's), height (0..1 of the crown), texture radius. */
  rows: [r: number, y: number, t: number][];
  /** Brightness at the top row and at the rim. */
  shade: [number, number];
  /** Turns the leaves around the trunk, so the caps don't repeat each other. */
  turn: number;
  /** Row of the cap above that this one's top row is welded to, so no gap shows from below. */
  join?: number;
}

const CAPS: Cap[] = [
  { rows: [[0, 1.0, 0], [0.28, 0.975, 0.26], [0.54, 0.895, 0.52], [0.75, 0.765, 0.77], [0.88, 0.585, 1]], shade: [1.25, 1.12], turn: 0.2 },
  { rows: [[0.75, 0.765, 0.3], [0.78, 0.66, 0.44], [0.87, 0.53, 0.62], [0.93, 0.39, 0.8], [0.955, 0.215, 1]], shade: [0.5, 0.96], turn: 1.1, join: 3 },
  { rows: [[0.93, 0.39, 0.4], [0.85, 0.29, 0.56], [0.85, 0.19, 0.76], [0.74, 0.035, 1]], shade: [0.4, 0.78], turn: 2.3, join: 3 },
  // The shaded underside, closed around the trunk
  { rows: [[0.85, 0.19, 0.84], [0.62, 0.085, 0.56], [0.12, 0.03, 0.16]], shade: [0.5, 0.32], turn: 0.9, join: 2 },
];

/** Average colour of the old oak's sunlit leaves (linear). */
const LEAF_COLOR = new THREE.Color(0.109, 0.6, 0.0081);
const LEAF_REACH = 0.18;

/** The tree's own trunk under a crown of three caps fitted to the size of its plain crown (`src`). */
export function buildCapTree(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const P = src.getAttribute('position'), N = src.getAttribute('normal'), C = src.getAttribute('color');
  const index = src.index;
  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], sway: number[] = [], bark: number[] = [];
  const idx: number[] = [];
  const green = (i: number): boolean => isCrownColor(C.getX(i), C.getY(i), C.getZ(i));
  let y0 = Infinity, y1 = -Infinity, R = 0;
  const map = new Map<number, number>();
  const count = index ? index.count : P.count;
  for (let t = 0; t < count; t += 3) {
    const tri = [0, 1, 2].map((k) => (index ? index.getX(t + k) : t + k));
    if (tri.some(green)) {
      for (const i of tri) if (green(i)) {
        y0 = Math.min(y0, P.getY(i));
        y1 = Math.max(y1, P.getY(i));
        R = Math.max(R, Math.hypot(P.getX(i), P.getZ(i)));
      }
      continue;
    }
    for (const i of tri) {
      let j = map.get(i);
      if (j === undefined) {
        map.set(i, (j = pos.length / 3));
        pos.push(P.getX(i), P.getY(i), P.getZ(i));
        nor.push(N.getX(i), N.getY(i), N.getZ(i));
        col.push(C.getX(i), C.getY(i), C.getZ(i));
        uv.push(0, 0, 0);
        sway.push(0);
        bark.push(255);
      }
      idx.push(j);
    }
  }

  // The leaf scales used to stand proud of the plain crown by this much
  y1 += LEAF_REACH;
  R += LEAF_REACH / 2;
  const H = y1 - y0;
  const mid = y0 + H * 0.45;
  const random = rng(97);
  const n = new THREE.Vector3(), round = new THREE.Vector3();
  let above = 0;
  for (const cap of CAPS) {
    const base = pos.length / 3;
    const last = cap.rows.length - 1;
    // The rim is not a perfect circle: it dips and swells a little around the crown
    const wobble = Array.from({ length: SEGMENTS }, () => random() - 0.5);
    cap.rows.forEach(([r, y, t], k) => {
      const [rp, yp] = cap.rows[Math.max(0, k - 1)], [rn, yn] = cap.rows[Math.min(last, k + 1)];
      const dr = (rn - rp) * R, dy = (yn - yp) * H;
      const f = k / last;
      for (let i = 0; i <= SEGMENTS; i++) {
        const a = (i / SEGMENTS) * Math.PI * 2;
        const w = wobble[i % SEGMENTS] * f * f;
        const rad = r * R * (1 + w * 0.09);
        const cos = Math.cos(a), sin = Math.sin(a);
        const py = y0 + (y + w * 0.06) * H;
        if (k === 0 && cap.join !== undefined) {
          const j = (above + cap.join * (SEGMENTS + 1) + i) * 3;
          pos.push(pos[j], pos[j + 1], pos[j + 2]);
        } else pos.push(cos * rad, py, sin * rad);
        n.set(-dy * cos, dr, -dy * sin).normalize();
        if (k === 0 && r === 0) n.set(0, 1, 0);
        round.set(cos * rad, py - mid, sin * rad).normalize();
        n.lerp(round, 0.6).normalize();
        nor.push(n.x, n.y, n.z);
        const s = THREE.MathUtils.lerp(cap.shade[0], cap.shade[1], Math.min(1, f * 1.15));
        col.push(LEAF_COLOR.r * s, LEAF_COLOR.g * s, LEAF_COLOR.b * s);
        const ta = a + cap.turn;
        uv.push(Math.cos(ta) * t, Math.sin(ta) * t, 1);
        // A welded row moves with the cap above it
        sway.push(k === 0 && cap.join !== undefined ? sway[above + cap.join * (SEGMENTS + 1) + i] : f * f);
        bark.push(0);
      }
    });
    for (let k = 0; k < last; k++) {
      for (let i = 0; i < SEGMENTS; i++) {
        const a = base + k * (SEGMENTS + 1) + i, b = a + SEGMENTS + 1;
        if (cap.rows[k][0] > 0) idx.push(a, a + 1, b + 1);
        idx.push(a, b + 1, b);
      }
    }
    above = base;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('capUv', new THREE.Float32BufferAttribute(uv, 3));
  g.setAttribute('sway', new THREE.Float32BufferAttribute(sway, 1));
  g.setAttribute('bark', new THREE.BufferAttribute(new Uint8Array(bark), 1, true));
  g.setIndex(idx);
  g.addGroup(0, idx.length, 0);
  g.computeBoundingSphere();
  return g;
}

/** Paints the leaves over a foliage material and cuts the rims out. */
export function injectCrownCaps(shader: Pick<THREE.WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader' | 'fragmentShader'>): void {
  shader.uniforms.tCrownCap = { value: crownCapTexture() };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec3 capUv;\nvarying vec3 vCapUv;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCapUv = capUv;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform sampler2D tCrownCap;\nvarying vec3 vCapUv;')
    .replace('#include <map_fragment>', `#include <map_fragment>
      {
        vec2 leaf = texture2D(tCrownCap, vCapUv.xy).rg;
        if (vCapUv.z > 0.5) {
          if (leaf.g < 0.5) discard;
          diffuseColor.rgb *= 0.12 + 1.45 * leaf.r * leaf.r + 0.25 * leaf.r;
        }
      }`);
}

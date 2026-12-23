import fs from 'node:fs';
import zlib from 'node:zlib';

const MAX_VERTS = 8;
const ALPHA_THRESHOLD = 8; // keep even soft fringe texels safely inside the polygon
const TEXEL_PADDING = 1.5; // margin for bilinear filtering & mipmaps
const MIN_AREA_SAVED = 0.08; // keep 4-corner quad unless cutout saves at least 8% fill area

function readPng(filePath) {
  const buf = fs.readFileSync(filePath);
  let pos = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const pixels = Buffer.alloc(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? pixels[rowOut + x - bpp] : 0;
      const b = y > 0 ? pixels[rowOut - stride + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[rowOut - stride + x - bpp] : 0;
      let val = raw[rowIn + x];
      if (filter === 1) val = (val + a) & 0xff;
      else if (filter === 2) val = (val + b) & 0xff;
      else if (filter === 3) val = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        val = (val + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
      pixels[rowOut + x] = val;
    }
  }
  return { width, height, pixels };
}

function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function convexHull(pts) {
  if (pts.length <= 3) return pts;
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-8) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-8) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return cleanPolygon(lower.concat(upper));
}

function cleanPolygon(pts) {
  if (pts.length <= 3) return pts;
  let out = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
      out.push(p);
    }
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-6) {
    out.pop();
  }
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const prev = out[(i - 1 + out.length) % out.length];
      const curr = out[i];
      const next = out[(i + 1) % out.length];
      const d1 = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
      const d2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
      if (Math.abs(cross(prev, curr, next)) <= 1e-6 * (d1 + d2)) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function intersectLines(p1, p2, p3, p4) {
  const a1 = p2[1] - p1[1];
  const b1 = p1[0] - p2[0];
  const c1 = a1 * p1[0] + b1 * p1[1];
  const a2 = p4[1] - p3[1];
  const b2 = p3[0] - p4[0];
  const c2 = a2 * p3[0] + b2 * p3[1];
  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-9) return null;
  return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det];
}

function simplifyOuterHull(hull, maxVerts) {
  let pts = cleanPolygon(hull);
  while (pts.length > maxVerts) {
    let bestIdx = -1;
    let bestArea = Infinity;
    let bestPt = null;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev2 = pts[(i - 1 + n) % n];
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const next2 = pts[(i + 2) % n];
      const p = intersectLines(prev2, a, next2, b);
      if (!p) continue;
      // In CCW order, the outside of edge a->b is to the right (negative cross product)
      if (cross(a, b, p) >= -1e-7) continue;
      const addedArea = Math.abs(cross(a, b, p)) * 0.5;
      if (addedArea < bestArea) {
        bestArea = addedArea;
        bestIdx = i;
        bestPt = p;
      }
    }
    if (bestIdx === -1) break;
    const nextIdx = (bestIdx + 1) % pts.length;
    pts[bestIdx] = bestPt;
    pts.splice(nextIdx, 1);
    pts = cleanPolygon(pts);
  }
  return pts;
}

function clipToUnitBox(poly) {
  const clipEdge = (list, inside, intersectFn) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const b = list[(i + 1) % list.length];
      const ia = inside(a);
      const ib = inside(b);
      if (ia && ib) out.push(b);
      else if (ia && !ib) out.push(intersectFn(a, b));
      else if (!ia && ib) {
        out.push(intersectFn(a, b));
        out.push(b);
      }
    }
    return out;
  };
  let out = clipEdge(poly, (p) => p[0] >= 0, (a, b) => [0, a[1] + ((b[1] - a[1]) * (0 - a[0])) / (b[0] - a[0])]);
  out = clipEdge(out, (p) => p[0] <= 1, (a, b) => [1, a[1] + ((b[1] - a[1]) * (1 - a[0])) / (b[0] - a[0])]);
  out = clipEdge(out, (p) => p[1] >= 0, (a, b) => [a[0] + ((b[0] - a[0]) * (0 - a[1])) / (b[1] - a[1]), 0]);
  out = clipEdge(out, (p) => p[1] <= 1, (a, b) => [a[0] + ((b[0] - a[0]) * (1 - a[1])) / (b[1] - a[1]), 1]);
  return cleanPolygon(out);
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) * 0.5;
}

function pointInsideConvexPoly(px, py, poly) {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (cross(a, b, [px, py]) < -1e-5) return false;
  }
  return true;
}

function buildCutoutPoly(img, px) {
  const [x0, y0, x1, y1] = px;
  const bw = x1 - x0;
  const bh = y1 - y0;
  const pts = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const alpha = img.pixels[(y * img.width + x) * 4 + 3];
      if (alpha >= ALPHA_THRESHOLD) {
        const lx = Math.max(0, (x + 0.5 - TEXEL_PADDING - x0) / bw);
        const rx = Math.min(1, (x + 0.5 + TEXEL_PADDING - x0) / bw);
        const by = Math.max(0, (y1 - (y + 0.5 + TEXEL_PADDING)) / bh);
        const ty = Math.min(1, (y1 - (y + 0.5 - TEXEL_PADDING)) / bh);
        pts.push([lx, by], [rx, by], [rx, ty], [lx, ty]);
      }
    }
  }
  if (!pts.length) {
    return [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
  }
  const hull = convexHull(pts);
  // Simplify generously before clipping, then re-simplify if box clipping added corners
  let poly = clipToUnitBox(simplifyOuterHull(hull, MAX_VERTS));
  if (poly.length > MAX_VERTS) {
    poly = clipToUnitBox(simplifyOuterHull(poly, MAX_VERTS));
  }
  if (1 - polyArea(poly) < MIN_AREA_SAVED) {
    return [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
  }
  // Verify every opaque pixel center is strictly inside the rounded polygon
  const rounded = poly.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const alpha = img.pixels[(y * img.width + x) * 4 + 3];
      if (alpha >= ALPHA_THRESHOLD) {
        const nx = (x + 0.5 - x0) / bw;
        const ny = (y1 - (y + 0.5)) / bh;
        if (!pointInsideConvexPoly(nx, ny, rounded)) {
          throw new Error(`Cutout clipped opaque pixel (${x}, ${y}) in [${px.join(',')}]`);
        }
      }
    }
  }
  return rounded;
}

function padPoly(poly, targetLength) {
  const out = poly.map(([x, y]) => [x, y]);
  while (out.length < targetLength) {
    let longestIdx = 0;
    let longestLen = -1;
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > longestLen) {
        longestLen = len;
        longestIdx = i;
      }
    }
    const a = out[longestIdx];
    const b = out[(longestIdx + 1) % out.length];
    out.splice(longestIdx + 1, 0, [
      Number(((a[0] + b[0]) * 0.5).toFixed(4)),
      Number(((a[1] + b[1]) * 0.5).toFixed(4)),
    ]);
  }
  return out;
}

// 1. Trees
const treeImg = readPng('art/src/world/assets/tree-impostors.png');
const treeJson = JSON.parse(fs.readFileSync('src/world/assets/tree-impostors.json', 'utf8'));
let treeOrigArea = 0;
let treeNewArea = 0;
for (const [type, views] of Object.entries(treeJson)) {
  for (let part = 0; part < 2; part++) {
    const low = views[0][part];
    const high = views[1][part];
    let polyLow = buildCutoutPoly(treeImg, low.px);
    let polyHigh = buildCutoutPoly(treeImg, high.px);
    const targetLen = Math.max(polyLow.length, polyHigh.length);
    if (polyLow.length < targetLen) polyLow = padPoly(polyLow, targetLen);
    if (polyHigh.length < targetLen) polyHigh = padPoly(polyHigh, targetLen);
    low.poly = polyLow;
    high.poly = polyHigh;
    const lowRect = (low.xy[2] - low.xy[0]) * (low.xy[3] - low.xy[1]);
    const highRect = (high.xy[2] - high.xy[0]) * (high.xy[3] - high.xy[1]);
    treeOrigArea += lowRect + highRect;
    treeNewArea += polyArea(polyLow) * lowRect + polyArea(polyHigh) * highRect;
    console.log(`tree ${type} p${part}: verts=${targetLen}, low=${(polyArea(polyLow) * 100).toFixed(1)}%, high=${(polyArea(polyHigh) * 100).toFixed(1)}%`);
  }
}
fs.writeFileSync('src/world/assets/tree-impostors.json', JSON.stringify(treeJson, null, 2) + '\n');
console.log(`Trees fill area: ${((treeNewArea / treeOrigArea) * 100).toFixed(1)}% (saved ${(100 - (treeNewArea / treeOrigArea) * 100).toFixed(1)}%)`);

// 2. Crops
const cropImg = readPng('art/src/farming/assets/crop-impostors.png');
const cropJson = JSON.parse(fs.readFileSync('src/farming/assets/crop-impostors.json', 'utf8'));
let cropOrigArea = 0;
let cropNewArea = 0;
for (const [type, stages] of Object.entries(cropJson)) {
  for (let s = 0; s < stages.length; s++) {
    const frame = stages[s];
    const poly = buildCutoutPoly(cropImg, frame.px);
    frame.poly = poly;
    const rectArea = (frame.xy[2] - frame.xy[0]) * (frame.xy[3] - frame.xy[1]);
    cropOrigArea += rectArea;
    cropNewArea += polyArea(poly) * rectArea;
    console.log(`crop ${type} s${s + 1}: verts=${poly.length}, keep=${(polyArea(poly) * 100).toFixed(1)}%`);
  }
}
fs.writeFileSync('src/farming/assets/crop-impostors.json', JSON.stringify(cropJson, null, 2) + '\n');
console.log(`Crops fill area: ${((cropNewArea / cropOrigArea) * 100).toFixed(1)}% (saved ${(100 - (cropNewArea / cropOrigArea) * 100).toFixed(1)}%)`);

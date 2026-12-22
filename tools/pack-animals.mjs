// Packs the animal models into src/wildlife/assets/animals.json: quantised, de-duplicated vertices as
// one base64 string, decoded by src/wildlife/AnimalModels.ts. Bundled with the code, so the animals
// need no request, no loader and no textures.
//   node tools/pack-animals.mjs
//
// Per mesh, in order (little endian):
//   per pose: position int16 x3 (1/20000 m), then normal int8 x3
//   colour uint8 x3 (sRGB); part uint8; drake colour uint8 x3 and tail offset int16 x3 (mallards)
//   triangle indices uint16 x3
import fs from 'node:fs';

const SPECIES = {
  gull: { file: 'exports/seagull/seagull.glb', nodes: ['Seagull'], poses: ['Perched'] },
  mallard: { file: 'exports/mallard/mallard.glb', nodes: ['Duck', 'Drake'], poses: ['Swim'] },
  hare: { file: 'exports/hare/hare.glb', nodes: ['Hare'], poses: ['Sit', 'Run'] },
};
const UNIT = 20000;
const OUT = 'src/wildlife/assets/animals.json';
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function readGlb(file) {
  const buf = fs.readFileSync(file);
  const n = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + n));
  const bin = buf.subarray(28 + n);
  /** Accessor as a flat array of floats (normalised integers mapped to 0..1). */
  const read = (index) => {
    const { bufferView, byteOffset = 0, count, type, componentType, normalized, sparse } = json.accessors[index];
    const T = ARRAYS[componentType], size = COMPONENTS[type];
    const view = json.bufferViews[bufferView];
    if (sparse || view.byteStride) throw new Error('sparse and interleaved accessors are not supported');
    const start = (view.byteOffset ?? 0) + byteOffset;
    const data = new T(Uint8Array.from(bin.subarray(start, start + count * size * T.BYTES_PER_ELEMENT)).buffer);
    const max = componentType === 5121 ? 255 : 65535;
    return { size, data: normalized ? Array.from(data, (v) => v / max) : Array.from(data) };
  };
  return { json, read };
}

/** Reads one mesh as triangle corners: each corner is { poses: [{p, n}], color, part }. */
function corners({ json, read }, name, poses) {
  const mesh = json.meshes.find((m) => m.name === name);
  if (!mesh || mesh.primitives.length !== 1) throw new Error(`${name}: expected one mesh with one primitive`);
  const { attributes, indices, targets } = mesh.primitives[0];
  const names = mesh.extras.targetNames;
  const P = read(attributes.POSITION).data, N = read(attributes.NORMAL).data;
  const C = read(attributes.COLOR_0), part = read(attributes._APART).data;
  const morphs = poses.map((pose) => {
    const t = targets[names.indexOf(pose)];
    if (!t) throw new Error(`${name}: no pose "${pose}"`);
    return { P: read(t.POSITION).data, N: read(t.NORMAL).data };
  });
  const at = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
  const add = (a, b) => a.map((v, k) => v + b[k]);
  return read(indices).data.map((i) => ({
    poses: [{ p: at(P, i), n: at(N, i) }, ...morphs.map((m) => ({ p: add(at(P, i), at(m.P, i)), n: add(at(N, i), at(m.N, i)) }))],
    color: C.data.slice(i * C.size, i * C.size + 3),
    part: Math.round(part[i]),
  }));
}

const srgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
const pos = (p) => p.map((v) => {
  const q = Math.round(v * UNIT);
  if (Math.abs(q) > 32767) throw new Error(`position ${v} is out of range`);
  return q;
});
const nor = (n) => { const l = Math.hypot(...n) || 1; return n.map((v) => Math.round((v / l) * 127)); };

const chunks = [];
const species = {};
for (const [key, { file, nodes, poses }] of Object.entries(SPECIES)) {
  const glb = readGlb(file);
  species[key] = [0, 1].map((lod) => {
    const [base, twin] = nodes.map((n) => corners(glb, `${n}_LOD${lod}`, poses));
    if (twin && twin.length !== base.length) throw new Error(`${key}: the pair must share its faces`);
    const seen = new Map(), verts = [];
    const index = base.map((c, i) => {
      const v = { p: c.poses.map((s) => pos(s.p)), n: c.poses.map((s) => nor(s.n)), color: c.color.map(srgb), part: c.part };
      if (twin) {
        const swim = twin[i].poses.map((s) => pos(s.p));
        v.twin = twin[i].color.map(srgb);
        // The drake's curled tail feather: the same offset in the pose that shows it most
        v.offset = swim.at(-1).map((q, k) => q - v.p.at(-1)[k]);
      }
      const id = JSON.stringify(v);
      if (!seen.has(id)) { seen.set(id, verts.length); verts.push(v); }
      return seen.get(id);
    });
    const put = (T, rows) => chunks.push(Buffer.from(T.from(rows.flat()).buffer));
    for (let s = 0; s <= poses.length; s++) {
      put(Int16Array, verts.map((v) => v.p[s]));
      put(Int8Array, verts.map((v) => v.n[s]));
    }
    put(Uint8Array, verts.map((v) => v.color));
    put(Uint8Array, verts.map((v) => v.part));
    if (twin) {
      put(Uint8Array, verts.map((v) => v.twin));
      put(Int16Array, verts.map((v) => v.offset));
      console.log(`  drake offsets: ${verts.filter((v) => v.offset.some((q) => q)).length} vertices`);
    }
    put(Uint16Array, index);
    console.log(`${key} LOD${lod}: ${index.length / 3} tris, ${verts.length} verts`);
    return { verts: verts.length, tris: index.length / 3 };
  });
  species[key] = { poses: poses.length + 1, twin: nodes.length > 1, lods: species[key] };
}
const data = Buffer.concat(chunks);
fs.mkdirSync('src/wildlife/assets', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ unit: UNIT, species, data: data.toString('base64') }) + '\n');
console.log(`${OUT}: ${fs.statSync(OUT).size} bytes (${data.length} binary)`);

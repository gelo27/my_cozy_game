// Packs build/scooter.raw.glb (written by tools/export_scooter.py) into the game's scooter.glb:
// vertex-cache order, 0.1 mm positions, 8-bit normals, 16-bit colours, meshopt compression.
// Usage: node tools/pack-scooter.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer/encoder';

const path = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const STEP = 1e-4; // metres per position unit
const TRIANGLE_LIMIT = 1500;

const glb = readFileSync(path('build/scooter.raw.glb'));
const jsonLength = glb.readUInt32LE(12);
const raw = JSON.parse(glb.subarray(20, 20 + jsonLength).toString());
const bin = glb.subarray(28 + jsonLength);
const read = (i) => {
  const a = raw.accessors[i];
  const v = raw.bufferViews[a.bufferView];
  const bytes = bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + v.byteLength);
  return a.componentType === 5126 ? new Float32Array(bytes) : new Uint16Array(bytes);
};

await MeshoptEncoder.ready;
const chunks = [];
let packed = 0, unpacked = 0;
const doc = {
  asset: { version: '2.0', generator: 'tools/pack-scooter.mjs' },
  extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
  extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
  scene: 0, scenes: raw.scenes, nodes: [], meshes: [], materials: raw.materials, accessors: [], bufferViews: [],
};

function addView(source, count, stride, mode) {
  const data = MeshoptEncoder.encodeGltfBuffer(source, count, stride, mode, 0);
  doc.bufferViews.push({
    buffer: 1, byteOffset: unpacked, byteLength: source.byteLength,
    ...(mode === 'ATTRIBUTES' ? { byteStride: stride, target: 34962 } : { target: 34963 }),
    extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: packed, byteLength: data.byteLength, byteStride: stride, count, mode } },
  });
  const padded = Buffer.alloc(Math.ceil(data.byteLength / 4) * 4);
  padded.set(data);
  chunks.push(padded);
  packed += padded.byteLength;
  unpacked += Math.ceil(source.byteLength / 4) * 4;
  return doc.bufferViews.length - 1;
}

function addAccessor(view, componentType, count, type, extra = {}) {
  doc.accessors.push({ bufferView: view, componentType, count, type, ...extra });
  return doc.accessors.length - 1;
}

const bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
let drawn = 0;
for (const node of raw.nodes) {
  const prim = raw.meshes[node.mesh].primitives[0];
  const pos = read(prim.attributes.POSITION);
  const nor = read(prim.attributes.NORMAL);
  const col = read(prim.attributes.COLOR_0);
  const indices = new Uint32Array(read(prim.indices));
  const [remap, count] = MeshoptEncoder.reorderMesh(indices, true, false); // rewrites `indices` in place
  const p = new Int16Array(count * 4), n = new Int8Array(count * 4), c = new Uint16Array(count * 4);
  for (let i = 0; i < remap.length; i++) {
    const to = remap[i];
    if (to === 0xffffffff) continue;
    for (let k = 0; k < 3; k++) {
      p[to * 4 + k] = Math.round(pos[i * 3 + k] / STEP);
      n[to * 4 + k] = Math.round(nor[i * 3 + k] * 127);
    }
    for (let k = 0; k < 4; k++) c[to * 4 + k] = Math.round(Math.min(1, Math.max(0, col[i * 4 + k])) * 65535);
  }
  const bound = (f) => [0, 1, 2].map((k) => {
    let out = p[k];
    for (let i = 1; i < count; i++) out = f(out, p[i * 4 + k]);
    return out;
  });
  const primitive = {
    attributes: {
      POSITION: addAccessor(addView(bytes(p), count, 8, 'ATTRIBUTES'), 5122, count, 'VEC3', { min: bound(Math.min), max: bound(Math.max) }),
      NORMAL: addAccessor(addView(bytes(n), count, 4, 'ATTRIBUTES'), 5120, count, 'VEC3', { normalized: true }),
      COLOR_0: addAccessor(addView(bytes(c), count, 8, 'ATTRIBUTES'), 5123, count, 'VEC4', { normalized: true }),
    },
    indices: addAccessor(addView(bytes(new Uint16Array(indices)), indices.length, 2, 'TRIANGLES'), 5123, indices.length, 'SCALAR'),
    material: prim.material,
  };
  doc.meshes.push({ name: node.name, primitives: [primitive] });
  doc.nodes.push({ ...node, mesh: doc.meshes.length - 1, scale: [STEP, STEP, STEP] });
  const triangles = indices.length / 3;
  drawn += triangles * (node.name === 'wheel' ? 2 : 1);
  console.log(`${node.name}: ${triangles} triangles, ${count} vertices`);
}
if (drawn > TRIANGLE_LIMIT) throw new Error(`${drawn} triangles is over the ${TRIANGLE_LIMIT} budget`);

doc.buffers = [{ byteLength: packed }, { byteLength: unpacked, extensions: { EXT_meshopt_compression: { fallback: true } } }];
const text = Buffer.from(JSON.stringify(doc));
const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
const body = Buffer.concat(chunks);
const header = Buffer.alloc(20);
header.write('glTF', 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + json.length + body.length, 8);
header.writeUInt32LE(json.length, 12);
header.write('JSON', 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(body.length, 0);
binHeader.write('BIN\0', 4);
const out = Buffer.concat([header, json, binHeader, body]);
writeFileSync(path('src/vehicle/assets/scooter.glb'), out);
console.log(`scooter.glb: ${drawn} triangles on screen (both wheels), ${out.length} bytes`);

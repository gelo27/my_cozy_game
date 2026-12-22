// Packs every crop's three growth stages into public/models/crop_stages.glb: one mesh node per
// "<crop>_stage<1|2|3>" with position, normal, vertex colour and indices only (no UVs or materials).
//   node tools/pack-crop-stages.mjs <out.glb> <node>=<source.glb>#<source node> ...
import fs from 'node:fs';

const [out, ...entries] = process.argv.slice(2);
if (!out || !entries.length) throw new Error('usage: pack-crop-stages.mjs <out.glb> <node>=<source.glb>#<source node> ...');

const SIZE = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 };
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const cache = new Map();

function readGlb(file) {
  let glb = cache.get(file);
  if (!glb) {
    const buf = fs.readFileSync(file);
    const jsonLength = buf.readUInt32LE(12);
    glb = { json: JSON.parse(buf.toString('utf8', 20, 20 + jsonLength)), bin: buf.subarray(28 + jsonLength) };
    cache.set(file, glb);
  }
  return glb;
}

const gltf = {
  asset: { version: '2.0', generator: 'pack-crop-stages' },
  scene: 0,
  scenes: [{ nodes: [] }],
  nodes: [],
  meshes: [],
  accessors: [],
  bufferViews: [],
  buffers: [],
};
const chunks = [];
let length = 0;

/** Copies one tightly packed accessor over unchanged. */
function copyAccessor({ json, bin }, index, target) {
  const { bufferView, byteOffset = 0, ...accessor } = json.accessors[index];
  const view = json.bufferViews[bufferView];
  if (view.byteStride) throw new Error('interleaved accessors are not supported');
  const start = (view.byteOffset ?? 0) + byteOffset;
  const bytes = accessor.count * COMPONENTS[accessor.type] * SIZE[accessor.componentType];
  const padded = Buffer.alloc(Math.ceil(bytes / 4) * 4);
  bin.copy(padded, 0, start, start + bytes);
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes, target });
  chunks.push(padded);
  length += padded.length;
  return gltf.accessors.push({ ...accessor, bufferView: gltf.bufferViews.length - 1 }) - 1;
}

for (const entry of entries) {
  const [, name, file, sourceName] = entry.match(/^([^=]+)=(.+)#(.+)$/);
  const glb = readGlb(file);
  const node = glb.json.nodes.find((n) => n.name === sourceName);
  if (!node) throw new Error(`${file} has no node "${sourceName}"`);
  if (node.translation || node.rotation || node.scale || node.matrix) throw new Error(`${sourceName}: apply its transform first`);
  const primitives = glb.json.meshes[node.mesh].primitives;
  if (primitives.length !== 1) throw new Error(`${sourceName}: expected one primitive`);
  const [{ attributes, indices }] = primitives;
  const mesh = {
    name,
    primitives: [{
      attributes: {
        POSITION: copyAccessor(glb, attributes.POSITION, 34962),
        NORMAL: copyAccessor(glb, attributes.NORMAL, 34962),
        COLOR_0: copyAccessor(glb, attributes.COLOR_0, 34962),
      },
      indices: copyAccessor(glb, indices, 34963),
    }],
  };
  gltf.scenes[0].nodes.push(gltf.nodes.push({ name, mesh: gltf.meshes.push(mesh) - 1 }) - 1);
  console.log(`${name}: ${glb.json.accessors[indices].count / 3} tris`);
}

gltf.buffers.push({ byteLength: length });
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(20);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + json.length + length, 8);
header.writeUInt32LE(json.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(out, Buffer.concat([header, json, binHeader, ...chunks]));
console.log(`${out}: ${28 + json.length + length} bytes`);

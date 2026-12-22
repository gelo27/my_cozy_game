import * as THREE from 'three';
import pack from './assets/animals.json';

/**
 * The modelled animals (gull, mallard pair, hare), each as a detailed and a distant mesh. Built by
 * tools/pack-animals.mjs from the Blender exports and bundled with the code: vertex colours only,
 * no textures and no requests. Forward = +Z, up = +Y.
 *
 * Attributes on top of position / normal / color, all read by AnimalMaterial:
 * - `aPart`: body part (see PART)
 * - `aPose1`, `aPoseN1` (and 2): position and normal in the other poses
 * - `aDrake`, `aTail`: the drake's plumage and tail curl (mallards; the base mesh is the hen)
 */
export type AnimalModel = keyof typeof pack.species;

let bytes: Uint8Array | null = null;
let offsets: Map<string, number> | null = null;

/** Sizes in bytes per vertex: pose = int16 x3 + int8 x3, colour + part, twin = colour + int16 x3. */
const meshBytes = (poses: number, twin: boolean, verts: number, tris: number) =>
  verts * (poses * 9 + 4 + (twin ? 9 : 0)) + tris * 6;

function open(): { data: Uint8Array; at: Map<string, number> } {
  if (!bytes || !offsets) {
    bytes = Uint8Array.from(atob(pack.data), (c) => c.charCodeAt(0));
    offsets = new Map();
    let o = 0;
    for (const [name, s] of Object.entries(pack.species)) {
      s.lods.forEach((l, i) => {
        offsets!.set(`${name}${i}`, o);
        o += meshBytes(s.poses, s.twin, l.verts, l.tris);
      });
    }
  }
  return { data: bytes, at: offsets };
}

/** A new geometry of `name`; `lod` 0 is the detailed mesh, 1 the distant one. */
export function animalModel(name: AnimalModel, lod: 0 | 1): THREE.BufferGeometry {
  const { data, at } = open();
  const { poses, twin, lods } = pack.species[name];
  const { verts, tris } = lods[lod];
  const view = new DataView(data.buffer);
  let o = at.get(`${name}${lod}`)!;
  const geo = new THREE.BufferGeometry();

  const shorts = (n: number, scale: number) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++, o += 2) out[i] = view.getInt16(o, true) * scale;
    return out;
  };
  const normals = () => {
    const out = new Float32Array(verts * 3);
    for (let i = 0; i < out.length; i++) out[i] = view.getInt8(o++) / 127;
    return out;
  };
  const color = new THREE.Color();
  const colors = () => {
    const out = new Float32Array(verts * 3);
    for (let i = 0; i < verts; i++, o += 3) {
      color.setRGB(data[o] / 255, data[o + 1] / 255, data[o + 2] / 255, THREE.SRGBColorSpace).toArray(out, i * 3);
    }
    return out;
  };
  const set = (key: string, array: Float32Array, size = 3) => geo.setAttribute(key, new THREE.BufferAttribute(array, size));

  for (let p = 0; p < poses; p++) {
    set(p ? `aPose${p}` : 'position', shorts(verts * 3, 1 / pack.unit));
    set(p ? `aPoseN${p}` : 'normal', normals());
  }
  set('color', colors());
  set('aPart', Float32Array.from(data.subarray(o, o + verts)), 1);
  o += verts;
  if (twin) {
    set('aDrake', colors());
    set('aTail', shorts(verts * 3, 1 / pack.unit));
  }
  const index = new Uint16Array(tris * 3);
  for (let i = 0; i < index.length; i++, o += 2) index[i] = view.getUint16(o, true);
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

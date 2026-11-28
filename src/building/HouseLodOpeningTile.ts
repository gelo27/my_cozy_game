import * as THREE from 'three';
import { glassLodOf } from './config/BuildingMaterials';
import { getWallSize, pieceTraits, type BuiltPiece } from './types/BuildingTypes';

/** The alpha channel stores cutout coverage and distinguishes solid frames from glass. */
export const OPENING_SOLID_ALPHA = 128;

/** Rasterize the closed LOD0 model head-on into a single reusable, low-resolution sprite. */
export function bakeOpeningTile(
  { type, meshGroup }: Pick<BuiltPiece, 'type' | 'meshGroup'>, side: 1 | -1, size: number,
  materialPixels: (material: THREE.MeshLambertMaterial) => Uint8Array,
): Uint8Array {
  const pixels = new Uint8Array(size * size * 4);
  if (pieceTraits(type)?.kind === 'doorway') {
    // The flat shell shows a dark recess through the doorway.
    const shadow = [53, 45, 39, OPENING_SOLID_ALPHA];
    for (let i = 0; i < pixels.length; i += 4) pixels.set(shadow, i);
  }
  const depth = new Float32Array(size * size).fill(-Infinity);
  const [width, height] = getWallSize(type);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const texA = new THREE.Vector2(), texB = new THREE.Vector2(), texC = new THREE.Vector2();
  const closedHinge = new THREE.Quaternion();
  function projectMesh(object: THREE.Object3D, parent: THREE.Matrix4): void {
    if (object.name === 'farGlassTwin') return;
    // Work in the piece's local coordinates and normalize the door hinge without mutating the scene.
    const hinge = object.name.startsWith('doorPivot');
    const local = hinge || object.matrixAutoUpdate
      ? new THREE.Matrix4().compose(object.position, hinge ? closedHinge : object.quaternion, object.scale)
      : object.matrix;
    const matrix = new THREE.Matrix4().multiplyMatrices(parent, local);
    for (const child of object.children) projectMesh(child, matrix);
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const { geometry } = mesh;
    const pos = geometry.getAttribute('position');
    const uv = geometry.getAttribute('uv');
    const count = geometry.index?.count ?? pos.count;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const ranges = Array.isArray(mesh.material) && geometry.groups.length
      ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
    const project = (out: THREE.Vector3, index: number) => {
      out.fromBufferAttribute(pos, index).applyMatrix4(matrix);
      out.set((out.x * side / width + 0.5) * size, (out.y / height + 0.5) * size, out.z * side);
    };
    for (const range of ranges) {
      const material = materials[range.materialIndex ?? 0];
      if (!material?.visible) continue;
      const glass = glassLodOf(material) !== null;
      const tile = glass ? null : materialPixels(material as THREE.MeshLambertMaterial);
      for (let i = range.start; i + 2 < Math.min(count, range.start + range.count); i += 3) {
        const ia = geometry.index?.getX(i) ?? i, ib = geometry.index?.getX(i + 1) ?? i + 1, ic = geometry.index?.getX(i + 2) ?? i + 2;
        project(a, ia); project(b, ib); project(c, ic);
        const abX = b.x - a.x, abY = b.y - a.y, acX = c.x - a.x, acY = c.y - a.y;
        const area = abX * acY - abY * acX;
        if (area < 1e-5) continue;
        if (uv) {
          texA.set(uv.getX(ia), uv.getY(ia));
          texB.set(uv.getX(ib), uv.getY(ib));
          texC.set(uv.getX(ic), uv.getY(ic));
        }
        const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))), x1 = Math.min(size - 1, Math.floor(Math.max(a.x, b.x, c.x)));
        const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))), y1 = Math.min(size - 1, Math.floor(Math.max(a.y, b.y, c.y)));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - a.x, dy = y + 0.5 - a.y;
            const v = (dx * acY - dy * acX) / area, w = (abX * dy - abY * dx) / area, u = 1 - v - w;
            if (Math.min(u, v, w) < -1e-5) continue;
            const index = y * size + x;
            const z = a.z * u + b.z * v + c.z * w;
            if (z <= depth[index]) continue;
            depth[index] = z;
            const dst = index * 4;
            if (tile) {
              const s = texA.x * u + texB.x * v + texC.x * w, t = texA.y * u + texB.y * v + texC.y * w;
              const src = (Math.floor(THREE.MathUtils.euclideanModulo(t, 1) * size) * size +
                Math.floor(THREE.MathUtils.euclideanModulo(s, 1) * size)) * 4;
              pixels[dst] = tile[src]; pixels[dst + 1] = tile[src + 1]; pixels[dst + 2] = tile[src + 2];
            } else {
              // A muted reflection approximates the view-dependent glass on the source mesh.
              const reflection = Math.floor(30 * y / size);
              pixels[dst] = 100 + reflection; pixels[dst + 1] = 132 + reflection; pixels[dst + 2] = 155 + reflection;
            }
            pixels[dst + 3] = glass ? 255 : OPENING_SOLID_ALPHA;
          }
        }
      }
    }
  }
  const identity = new THREE.Matrix4();
  for (const object of meshGroup.children) projectMesh(object, identity);
  // A depth edge adds the shallow shadows of inset panels and mouldings to the flat image.
  for (let y = 1; y < size; y++) {
    for (let x = 1; x < size; x++) {
      const index = y * size + x;
      if (!Number.isFinite(depth[index])) continue;
      const recess = Math.max(0, depth[index - 1] - depth[index], depth[index - size] - depth[index]);
      const shade = 1 - Math.min(0.23, recess * 4);
      const i = index * 4;
      pixels[i] *= shade; pixels[i + 1] *= shade; pixels[i + 2] *= shade;
    }
  }
  return pixels;
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const models = new Map<string, { geometry: THREE.BufferGeometry; lip: number }>();
let loading: Promise<void> | undefined;

/** One shared, unit-length (+Z forward) source per species. Instances own their animation buffers. */
export function loadFishModels(): Promise<void> {
  return loading ??= new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/fish.glb')
    .then(({ scene }) => {
      for (const child of scene.children) {
        if (!(child instanceof THREE.Mesh)) continue;
        const geo: THREE.BufferGeometry = child.geometry;
        child.material.dispose();
        if (!geo.hasAttribute('_animmask') || !geo.hasAttribute('color')) {
          geo.dispose();
          console.warn('Missing fish vertex data', child.name);
          continue;
        }
        models.set(child.name, { geometry: geo, lip: child.userData.lip ?? 0.48 });
      }
    }).catch(error => {
      console.warn('Fish pack unavailable, using simple fish', error);
      loading = undefined;
    });
}

export function fishLip(id: string): number {
  return models.get(id)?.lip ?? 0.48;
}

/**
 * Tapers a segmented box (length along Z) into a stylised fish: pointed snout at +Z, full belly,
 * narrow peduncle and a flat, flared tail at -Z.
 */
function shapeFishGeometry(geometry: THREE.BufferGeometry, length: number): void {
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    const z = pos.getZ(i);
    const nz = z / length;
    if (nz > 0.4) {
      x *= 0.1;
      y *= 0.2;
    } else if (nz > 0.1) {
      x *= 0.8;
      y *= 0.9;
    } else if (nz > -0.2) {
      // full body
    } else if (nz > -0.4) {
      x *= 0.2;
      y *= 0.5;
    } else {
      x *= 0.05; // tail is flat
      y *= 1.5; // and flares out
    }
    pos.setXYZ(i, x, y, z);
  }
  geometry.computeVertexNormals();
}

export function fishModel(id: string, length: number, fallbackTint: number): THREE.BufferGeometry {
  const model = models.get(id);
  if (model) return model.geometry.clone().scale(length, length, length);

  const geo = new THREE.BoxGeometry(0.2, 0.4, 1, 1, 2, 6);
  shapeFishGeometry(geo, 1);
  const pos = geo.attributes.position;
  const color = new THREE.Color(fallbackTint);
  const colors = new Float32Array(pos.count * 3);
  const mask = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    color.toArray(colors, i * 3);
    mask[i * 4] = Math.max(0, (0.19 - pos.getZ(i)) / 0.69) ** 2;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('_animmask', new THREE.BufferAttribute(mask, 4));
  return geo.scale(length, length, length);
}

// Shared by ambient schools and catchable fish. The head stays fixed to the
// hook. A travelling wave moves the spine, with separate strokes at the fins.
export const FISH_SWIM_GLSL = `
attribute vec4 _animmask;
vec3 swimFish(vec3 p, float len, float phase, float amplitude, float turn) {
  float wave = sin(phase + 4.5 * p.z / len);
  float stroke = sin(phase + 1.2);
  p.x += len * (_animmask.r * (amplitude * wave - turn)
    + _animmask.g * sign(p.x) * 0.035 * stroke
    + _animmask.b * 0.018 * wave);
  p.y += len * _animmask.g * 0.026 * cos(phase + 1.2);
  return p;
}
`;

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Hand tools with a model of their own (all to one scale, running along Z in the source file). */
export type ToolModelId = 'axe' | 'pickaxe' | 'shovel' | 'hammer';

const TOOL_URLS: Record<ToolModelId, string> = {
  axe: `${import.meta.env.BASE_URL}models/axe.glb`,
  pickaxe: `${import.meta.env.BASE_URL}models/pickaxe.glb`,
  shovel: `${import.meta.env.BASE_URL}models/shovel.glb`,
  hammer: `${import.meta.env.BASE_URL}models/hammer.glb`,
};

/** Metres per model unit: the axe (30.8 units nose to handle end) comes out 0.8 m long. */
const TOOL_SCALE = 0.8 / 30.8;
/** Size of a tool against that common scale. */
const TOOL_SIZE: Partial<Record<ToolModelId, number>> = { hammer: 0.85 };
/**
 * Where the fist closes on the handle, in the models' own units (head at -Z, handle end at +Z, the
 * handle's core at x ≈ 2). Axe / pickaxe: a bit past the middle of the bare handle, leaving a good
 * stub behind the fist. Shovel: on the shaft ahead of the T-handle. Hammer: mid-handle, so the head stays close to the fist.
 */
const GRIP_POINTS: Record<ToolModelId, THREE.Vector3> = {
  axe: new THREE.Vector3(2.3, 0, 10.5),
  pickaxe: new THREE.Vector3(2.3, 0, 10.5),
  shovel: new THREE.Vector3(1.95, 0, 4),
  hammer: new THREE.Vector3(2.1, 0, 5.5),
};
/**
 * Model axes in the weapon pivot's frame (on the hand: +X is forward with the arm hanging,
 * +Y runs down the arm, +Z across): the handle (-Z) sticks out forward from the fist, the axe's
 * blade and the pickaxe's shorter pick (-X) face down, the head's flat (+Y) faces sideways.
 */
const EDGE_DOWN = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(-1, 0, 0)
);
/** The shovel is turned a quarter about its shaft: the blade lies flat, its width across the body. */
const FLAT_DOWN = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1),
  new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(-1, 0, 0)
);
const GRIP_BASES: Record<ToolModelId, THREE.Matrix4> = {
  axe: EDGE_DOWN,
  pickaxe: EDGE_DOWN,
  shovel: FLAT_DOWN,
  // The hammer's striking face is at -X, so it points down like the axe's blade
  hammer: EDGE_DOWN,
};

const templates = new Map<ToolModelId, THREE.Object3D>();
const loading = new Map<ToolModelId, Promise<THREE.Object3D | null>>();
let toolMat: THREE.MeshLambertMaterial | null = null;

export function loadToolModel(id: ToolModelId): Promise<THREE.Object3D | null> {
  const pending = loading.get(id);
  if (pending) return pending;
  const url = TOOL_URLS[id];
  const p = new GLTFLoader()
    .loadAsync(url)
    .then((gltf) => {
      toolMat ??= new THREE.MeshLambertMaterial({ vertexColors: true });
      const model = new THREE.Group();
      const grip = GRIP_POINTS[id];
      const scale = TOOL_SCALE * (TOOL_SIZE[id] ?? 1);
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        // Grip point to the origin, then turn and size it for the hand
        geo.translate(-grip.x, -grip.y, -grip.z);
        geo.applyMatrix4(GRIP_BASES[id]);
        geo.scale(scale, scale, scale);
        geo.computeBoundingSphere();
        const m = new THREE.Mesh(geo, toolMat);
        m.castShadow = false;
        m.receiveShadow = false;
        model.add(m);
      });
      templates.set(id, model);
      return model;
    })
    .catch((err) => {
      console.warn(`[Tools] ${url} failed to load, using the built-in ${id}:`, err);
      return null;
    });
  loading.set(id, p);
  return p;
}

/**
 * A new tool for the hand (shares the geometry and material), or null until its model has loaded.
 * Its origin is the grip; turning it about Z tips the head down along the arm.
 */
export function createTool(id: ToolModelId): THREE.Object3D | null {
  return templates.get(id)?.clone() ?? null;
}

loadToolModel('axe');
loadToolModel('pickaxe');
loadToolModel('shovel');
loadToolModel('hammer');

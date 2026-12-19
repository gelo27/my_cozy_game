import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CHARACTER_CONFIG } from '../config/constants';
import zazUrl from './assets/zaz.glb?url';

// Authored measurements in game coordinates. Physics keeps the original wheel centres and radii.
const frontAxle = [1.10691, 0.23, 1.14416];
const rearAxle = [1.10691, 0.23, -1.14416];
const bodyMin = [-1.63143, 0.06427, -2.31611];
const bodyMax = [1.63143, 2.39566, 2.2886];
const wheelRadius = 0.49831;
const playerHeight = 2 * (CHARACTER_CONFIG.CAPSULE_HALF_HEIGHT + CHARACTER_CONFIG.CAPSULE_RADIUS);
const scale = playerHeight * 0.96 / (bodyMax[1] - frontAxle[1] + wheelRadius);
const scaleDimensions = (values: number[]) => values.map((value) => value * scale);

export const ZAZ_DIMENSIONS = {
  scale,
  frontAxle: scaleDimensions(frontAxle),
  rearAxle: scaleDimensions(rearAxle),
  wheelRadius: wheelRadius * scale,
  bodyMin: scaleDimensions(bodyMin),
  bodyMax: scaleDimensions(bodyMax),
};

const lensCenter = new THREE.Vector3(1.01093, 0.80331, 2.17272);
export const ZAZ_HEADLIGHTS = [-1, 1].map((side) =>
  new THREE.Vector3(lensCenter.x * side, lensCenter.y, lensCenter.z).multiplyScalar(scale));

export interface VehicleAsset {
  body: THREE.BufferGeometry;
  brakeLamps: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  meshScale: THREE.Vector3;
}

export function disposeVehicleAsset(asset: VehicleAsset): void {
  asset.body.dispose();
  asset.brakeLamps.dispose();
  asset.wheel.dispose();
}

/** Split the painted mesh into enamel/trim, lamp lenses and cabin glazing. */
function groupBodyMaterials(geometry: THREE.BufferGeometry, meshScale: THREE.Vector3): void {
  const positions = geometry.getAttribute('position');
  const colors = geometry.getAttribute('color');
  const rgb = new THREE.Color();
  const shade = { h: 0, s: 0, l: 0 };
  const panes = new Set<number>();
  const uv = new THREE.BufferAttribute(new Float32Array(positions.count * 2), 2);
  const indices = geometry.index;
  if (!indices) throw new Error('The ZAZ body must have indices');
  const lensVertices = new Set<number>();
  for (let i = 0; i < positions.count; i++) {
    if (Math.hypot(
      Math.abs(positions.getX(i) * meshScale.x) - lensCenter.x,
      positions.getY(i) * meshScale.y - lensCenter.y,
      positions.getZ(i) * meshScale.z - lensCenter.z,
    ) < 0.0002) lensVertices.add(i);

    // The same cyan is also used on mirrors and lights outside the cabin.
    const x = positions.getX(i) * meshScale.x;
    const y = positions.getY(i) * meshScale.y;
    const z = positions.getZ(i) * meshScale.z;
    if (y < 1.44 || Math.abs(x) > 1.2) continue;
    rgb.fromBufferAttribute(colors, i).getHSL(shade, THREE.SRGBColorSpace);
    if (shade.h * 360 < 194 || shade.h * 360 > 197 || shade.s < 0.2) continue;
    panes.add(i);
    // The GLB has no UVs. Map each trapezoid to the pane shader's frost rim.
    const side = Math.abs(x) > 0.98;
    const quarter = side && z < -0.6;
    const v = THREE.MathUtils.clamp((y - 1.46) / (quarter ? 0.66 : 0.78), 0, 1);
    const halfWidth = z > 0 ? 0.968 - 0.179 * v : 0.901 - 0.178 * v;
    const u = !side ? 0.5 + x / (2 * halfWidth)
      : quarter ? (z + 1.215) / 0.473 : (z + 0.514) / (1.406 - 0.482 * v);
    uv.setXY(i, THREE.MathUtils.clamp(u, 0, 1), v);
  }
  const body: number[] = [];
  const lenses: number[] = [];
  const windows: number[] = [];
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i), b = indices.getX(i + 1), c = indices.getX(i + 2);
    const faces = lensVertices.has(a) || lensVertices.has(b) || lensVertices.has(c) ? lenses
      : panes.has(a) && panes.has(b) && panes.has(c) ? windows : body;
    faces.push(a, b, c);
  }
  if (lensVertices.size !== 2 || lenses.length !== 60) throw new Error('The ZAZ headlight geometry is missing');
  geometry.setAttribute('uv', uv);
  geometry.setIndex(body.concat(lenses, windows));
  geometry.clearGroups();
  geometry.addGroup(0, body.length, 0);
  geometry.addGroup(body.length, lenses.length, 1);
  geometry.addGroup(body.length + lenses.length, windows.length, 2);
}

export function prepareVehicleAsset(scene: THREE.Group): VehicleAsset {
  const parts = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.Material>>();
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    parts.set(mesh.material.name, mesh);
  });
  try {
    const body = parts.get('Painted body');
    const brakes = parts.get('Brake lamps');
    const wheel = parts.get('Painted wheel');
    if (!body || !brakes || !wheel) throw new Error('The ZAZ model is missing a painted mesh');
    const meshScale = body.getWorldScale(new THREE.Vector3());
    groupBodyMaterials(body.geometry, meshScale);
    return {body: body.geometry, brakeLamps: brakes.geometry, wheel: wheel.geometry, meshScale: meshScale.multiplyScalar(scale)};
  } catch (error) {
    for (const part of parts.values()) part.geometry.dispose();
    throw error;
  } finally {
    for (const part of parts.values()) part.material.dispose();
  }
}

export async function loadVehicleAsset(signal: AbortSignal): Promise<VehicleAsset> {
  const response = await fetch(zazUrl, { signal });
  if (!response.ok) throw new Error(`Could not load the ZAZ model (${response.status})`);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
  const asset = prepareVehicleAsset(scene);
  if (signal.aborted) disposeVehicleAsset(asset);
  signal.throwIfAborted();
  return asset;
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import scooterUrl from './assets/scooter.glb?url';

/** Parts of scooter.glb (tools/export_scooter.py). Colour alpha 0 marks glass that glows by itself. */
const PARTS = ['body', 'steering', 'brake_lens', 'wheel'] as const;
type PartName = (typeof PARTS)[number];

/** Each part keeps its node transform: positions are quantized, and the steering one is the raked column. */
export type MopedAsset = Record<PartName, THREE.Mesh<THREE.BufferGeometry, THREE.Material>>;

export function disposeMopedAsset(asset: MopedAsset): void {
  for (const name of PARTS) asset[name].geometry.dispose();
}

export async function loadMopedAsset(signal: AbortSignal): Promise<MopedAsset> {
  const response = await fetch(scooterUrl, { signal });
  if (!response.ok) throw new Error(`Could not load the scooter model (${response.status})`);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
  signal.throwIfAborted();
  const asset = {} as MopedAsset;
  for (const name of PARTS) {
    const mesh = scene.getObjectByName(name) as MopedAsset[PartName] | undefined;
    if (!mesh?.isMesh) throw new Error(`The scooter model has no "${name}" mesh`);
    mesh.material.dispose();
    asset[name] = mesh;
  }
  return asset;
}

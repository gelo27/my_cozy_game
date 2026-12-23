import * as THREE from 'three';
import atlasUrl from './assets/crop-impostors.webp?url';
import frames from './assets/crop-impostors.json';
import { FOLIAGE_NIGHT_LIGHTS, injectNightLights } from '../world/NightLighting';
import { injectPlantBillboard } from '../world/PlantBillboard';
import { injectPickGlow } from '../world/PickGlow';
import { withVertexLightingQuality } from '../world/VertexLightingQuality';
import type { CropStage, CropType } from './types/FarmingTypes';

const material = new THREE.MeshLambertMaterial({ alphaTest: 0.36 });
material.onBeforeCompile = (shader) => {
  injectNightLights(shader, FOLIAGE_NIGHT_LIGHTS);
  injectPickGlow(shader, 'area');
  injectPlantBillboard(shader);
};
material.customProgramCacheKey = () => 'crop-impostor';
export const CROP_BILLBOARD_MATERIAL = withVertexLightingQuality(material);

const geometries = new Map<string, THREE.BufferGeometry>();
let loading: Promise<void> | undefined;

export function loadCropBillboards(): Promise<void> {
  return loading ??= new THREE.TextureLoader().loadAsync(atlasUrl).then((atlas) => {
    atlas.colorSpace = THREE.SRGBColorSpace;
    material.map = atlas;
    material.needsUpdate = true;
  }).catch((err) => console.warn('[Crops] Impostor atlas failed to load, keeping the field models', err));
}

const DEFAULT_POLY: readonly number[][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** The atlas contains a separately baked and cropped frame (with tight cutout hull) for every growth stage. */
export function getCropBillboard(type: CropType, stage: CropStage): THREE.BufferGeometry | null {
  if (!material.map) return null;
  const frame = frames[type]?.[stage - 1];
  if (!frame) return null;
  const key = `${type}:${stage}`;
  const shared = geometries.get(key);
  if (shared) return shared;

  const [left, bottom, right, top] = frame.xy;
  const [x0, y0, x1, y1] = frame.px;
  const u0 = x0 / 1024, u1 = x1 / 1024, v0 = 1 - y1 / 256, v1 = 1 - y0 / 256;
  const poly: readonly number[][] = (frame as { poly?: number[][] }).poly ?? DEFAULT_POLY;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const cropCards: number[] = [];
  const indices: number[] = [];
  let maxRadius = 0;

  for (let i = 0; i < poly.length; i++) {
    const [nx, ny] = poly[i];
    const px = left + nx * (right - left);
    const py = bottom + ny * (top - bottom);
    positions.push(px, py, 0);
    normals.push(0, 1, 0);
    uvs.push(u0 + nx * (u1 - u0), v0 + ny * (v1 - v0));
    cropCards.push(bottom);
    maxRadius = Math.max(maxRadius, Math.hypot(px, py));
  }
  for (let t = 1; t < poly.length - 1; t++) {
    indices.push(0, t, t + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('plantCardBase', new THREE.Float32BufferAttribute(cropCards, 1));
  geometry.setIndex(indices);
  // The card rotates around the root and may be nudged forward to clear the ground.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), maxRadius + Math.max(0, -bottom) / 0.35);
  geometries.set(key, geometry);
  return geometry;
}

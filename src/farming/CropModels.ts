import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CropStage, CropType } from './types/FarmingTypes';
import { createFieldCropMaterial } from './WheatModel';

/** One `<crop>_stage<1|2|3>` mesh per growth stage (built by tools/pack-crop-stages.mjs). */
const PACK_URL = `${import.meta.env.BASE_URL}models/crop_stages.glb`;

/** Proximity-push springs for a crop on the fields (like the wheat). */
export interface CropPushSpec {
  /** Tip offset (m, world) at full push. */
  maxBend: number;
}

interface CropModelSpec {
  /** Wind bend relative to the wheat's, for the mature height. */
  sway: number;
  push: CropPushSpec | null;
  /** Field layout: rows x rows plants, `spacing` m apart, at `scale`; `facing` turns them all one way. */
  field: { rows: number; spacing: number; scale: number; interleave?: boolean; facing?: number };
}

const SPECS: Record<CropType, CropModelSpec> = {
  wheat: {
    sway: 1,
    push: { maxBend: 0.42 },
    field: { rows: 4, spacing: 0.68, scale: 1.2, interleave: true },
  },
  tomato: {
    sway: 0.7,
    push: { maxBend: 0.3 },
    field: { rows: 3, spacing: 1.0, scale: 1.25 },
  },
  strawberry: {
    sway: 0.6,
    push: { maxBend: 0.12 },
    field: { rows: 4, spacing: 0.7, scale: 1.15 },
  },
  corn: {
    sway: 0.75,
    push: { maxBend: 0.42 },
    field: { rows: 4, spacing: 0.7, scale: 1.3 },
  },
  sunflower: {
    sway: 0.75,
    push: { maxBend: 0.42 },
    // The head faces the model's +X: the whole field looks east, where the sun rises
    field: { rows: 4, spacing: 0.7, scale: 1.25, facing: 0 },
  },
  eggplant: {
    sway: 0.6,
    push: { maxBend: 0.3 },
    field: { rows: 3, spacing: 1.0, scale: 1.2 },
  },
  carrot: {
    sway: 0.55,
    push: null,
    field: { rows: 5, spacing: 0.55, scale: 1.3 },
  },
  cabbage: {
    sway: 0.12,
    push: null,
    field: { rows: 4, spacing: 0.7, scale: 1.5 },
  },
  pumpkin: {
    sway: 0.08,
    push: null,
    field: { rows: 3, spacing: 1.05, scale: 1.5 },
  },
};

export interface CropModel {
  /** Single plant per stage, at model scale (fields place these as instances). */
  stages: Record<CropStage, THREE.BufferGeometry>;
  material: THREE.MeshLambertMaterial;
  push: CropPushSpec | null;
  field: CropModelSpec['field'];
}

const models = new Map<CropType, CropModel>();
let loading: Promise<void> | null = null;

/** The crop's models once loaded (null before that, or if the pack fails to load). */
export function getCropModel(type: CropType): CropModel | null {
  return models.get(type) ?? null;
}

const STAGES: CropStage[] = [1, 2, 3];

/** Loads every crop's three growth stages once. */
export function loadCropModels(): Promise<void> {
  if (loading) return loading;
  loading = new GLTFLoader()
    .loadAsync(PACK_URL)
    .then((gltf) => {
      for (const [type, spec] of Object.entries(SPECS) as [CropType, CropModelSpec][]) {
        const meshes = STAGES.map((stage) => gltf.scene.getObjectByName(`${type}_stage${stage}`) as THREE.Mesh | undefined);
        if (!meshes.every((m) => m?.isMesh)) {
          console.warn(`[Crops] crop_stages.glb lacks a growth stage of "${type}"`);
          continue;
        }
        const [s1, s2, s3] = meshes.map((m) => stageGeometry(m!.geometry));
        const height = s3.boundingBox!.max.y;
        // Normalise the wind so a crop's tip moves `sway` times the wheat tip's (wheat is 0.8 m)
        const sway = spec.sway * (0.8 / height) ** 2;
        models.set(type, {
          stages: { 1: s1, 2: s2, 3: s3 },
          material: createFieldCropMaterial(sway, height),
          push: spec.push,
          field: spec.field,
        });
      }
      gltf.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    })
    .catch((err) => console.warn('[Crops] crop_stages.glb failed to load, the fields stay empty', err));
  return loading;
}

/**
 * A stage as authored, with float position, normal and RGB colour only: one attribute layout for
 * every crop, so they all share a shader program.
 */
function stageGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const color = source.getAttribute('color');
  const rgb = new Float32Array(color.count * 3);
  for (let i = 0; i < color.count; i++) {
    rgb[i * 3] = color.getX(i);
    rgb[i * 3 + 1] = color.getY(i);
    rgb[i * 3 + 2] = color.getZ(i);
  }
  g.setAttribute('position', source.getAttribute('position').clone());
  g.setAttribute('normal', source.getAttribute('normal').clone());
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  g.setIndex(source.index!.clone());
  g.computeBoundingBox();
  // Stand models whose base floats above the origin (e.g. the sunflower) on the ground; roots
  // below it (the carrot) stay buried
  const lift = g.boundingBox!.min.y;
  if (lift > 0) {
    g.translate(0, -lift, 0);
    g.computeBoundingBox();
  }
  g.computeBoundingSphere();
  return g;
}

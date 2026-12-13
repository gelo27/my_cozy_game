import type * as THREE from 'three';
import type { FaceRenderData } from './FaceAnimation';

export interface NpcAtlasRegion {
  readonly texture: THREE.Texture;
  /** Normalized offset X/Y and size X/Y, in that order. */
  readonly uv: THREE.Vector4;
}

export interface NpcRenderPart {
  readonly mesh: THREE.Mesh;
  atlas?: NpcAtlasRegion;
  face?: FaceRenderData;
  batchableHook?: THREE.Material['onBeforeCompile'];
}

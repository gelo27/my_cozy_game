import type * as THREE from 'three';
import type { FaceRenderData } from './FaceAnimation';
import type { HairTail } from './HairTail';

export interface NpcAtlasRegion {
  readonly texture: THREE.Texture;
  /** Normalized offset X/Y and size X/Y, in that order. */
  readonly uv: THREE.Vector4;
}

export interface NpcRenderPart {
  readonly mesh: THREE.Mesh;
  atlas?: NpcAtlasRegion;
  face?: FaceRenderData;
  /** Skin tone under the hair, for shaved sides. */
  skin?: THREE.Color;
  /** Verlet ponytail, stepped by the renderer because the source mesh is not drawn when instanced. */
  tail?: HairTail;
  batchableHook?: THREE.Material['onBeforeCompile'];
}

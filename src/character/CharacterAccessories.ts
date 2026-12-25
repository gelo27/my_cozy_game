import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const accessories = {
  AccBackpack: 'Рюкзак',
  AccScarf: 'Шарф',
};

export type AccessoryId = keyof typeof accessories;

/** Pieces that come with an outfit; they are not picked on their own. */
export type OutfitPieceId = 'AccHood';

type WornId = AccessoryId | OutfitPieceId;

/** How far a scarf pushes the backpack's straps down and in, in torso space. */
const STRAP_PRESS = 0.05;

let library: Promise<Map<string, THREE.BufferGeometry>> | undefined;

/** Loaded on first use, like the hats. */
function loadLibrary() {
  return library ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/accessories.glb`)
    .then(({ scene }) => {
      const shapes = new Map<string, THREE.BufferGeometry>();
      // Vertices are in the torso mesh's own space; node translations carry nothing.
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) shapes.set(node.name, node.geometry);
      });
      return shapes;
    }).catch((error) => {
      library = undefined;
      throw error;
    });
}

let strapped: THREE.BufferGeometry | undefined;

/** The backpack as worn under a scarf: its straps are pressed to the shoulders, or their bends would poke through. */
function underScarf(backpack: THREE.BufferGeometry) {
  if (strapped) return strapped;
  strapped = backpack.clone();
  const position = strapped.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const z = position.getZ(i);
    // Only the part the scarf covers, fading out below it. The bag itself hangs further back.
    if (z < -0.45) continue;
    const press = STRAP_PRESS * THREE.MathUtils.smoothstep(y, 0.15, 0.3);
    position.setXYZ(i, position.getX(i), y - press, z - Math.sign(z) * press);
  }
  return strapped;
}

/** Things worn on a character's torso; any number at once. */
export class CharacterAccessories {
  private readonly worn = new Map<WornId, THREE.Mesh>();
  private readonly wanted = new Set<WornId>();
  private torso?: THREE.Object3D;
  private backpack?: THREE.BufferGeometry;

  /** The material is shared with the hat: both are lit by their vertex colors alone. */
  constructor(private readonly material: THREE.Material) {}

  has(id: WornId) { return this.wanted.has(id); }

  bind(torso: THREE.Object3D) {
    this.torso = torso;
    for (const mesh of this.worn.values()) torso.add(mesh);
  }

  async set(id: WornId, on: boolean) {
    if (!on) {
      this.wanted.delete(id);
      this.worn.get(id)?.removeFromParent();
      this.worn.delete(id);
      this.layer();
      return;
    }
    this.wanted.add(id);
    try {
      const shapes = await loadLibrary();
      const shape = shapes.get(id);
      if (!shape) throw new Error(`Missing accessory ${id}`);
      // Taken off again, or put on twice, while the file was loading.
      if (!this.wanted.has(id) || this.worn.has(id)) return;
      const mesh = new THREE.Mesh(shape, this.material);
      mesh.name = id;
      this.worn.set(id, mesh);
      this.torso?.add(mesh);
      this.backpack ??= shapes.get('AccBackpack');
      this.layer();
    } catch (error) {
      this.wanted.delete(id);
      throw error;
    }
  }

  /** Fits worn things over one another. */
  private layer() {
    const mesh = this.worn.get('AccBackpack');
    if (mesh && this.backpack) mesh.geometry = this.worn.has('AccScarf') ? underScarf(this.backpack) : this.backpack;
    // A scarf or a backpack takes the hood's place; the jacket's painted collar shows instead.
    const hood = this.worn.get('AccHood');
    if (hood) hood.visible = !this.worn.has('AccScarf') && !this.worn.has('AccBackpack');
  }

  /** True for the accessories' own meshes, which are not part of the body. */
  owns(object: THREE.Object3D) {
    for (const mesh of this.worn.values()) if (mesh === object) return true;
    return false;
  }
}

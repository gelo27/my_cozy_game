import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CharacterHair } from './CharacterHair';
import { measureHat, type HatFit } from './HatHair';

export const hats = {
  HatBuilder: 'Каска будівельника',
  HatMiner: 'Каска шахтаря',
  HatCap: 'Кепка',
  HatUshanka: 'Ушанка',
  HatBeanie: 'Шапка з помпоном',
  HatPanama: 'Панама',
  HatChef: 'Ковпак кухаря',
  HatKnit: "В'язана шапка",
  HatBeanieWomen: 'Жіноча шапка',
};

export type HatId = keyof typeof hats;

let library: Promise<Map<string, THREE.BufferGeometry>> | undefined;

/** Loaded on first use: nobody wears a hat until one is picked. */
function loadLibrary() {
  return library ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/hats.glb`)
    .then(({ scene }) => {
      const shapes = new Map<string, THREE.BufferGeometry>();
      // The Blender display grid uses object translations. Vertices are head-local.
      scene.traverse((node) => {
        if (node instanceof THREE.Mesh) shapes.set(node.name, node.geometry);
      });
      return shapes;
    }).catch((error) => {
      library = undefined;
      throw error;
    });
}

/** Every character has the same head, so each hat is measured once. */
const fits = new Map<HatId, HatFit>();

/** A hat on a character's head. Putting one on also tucks the hair under it. */
export class CharacterHat {
  readonly material = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
  private head?: THREE.Mesh;
  private selection: HatId | null = null;
  private shape?: THREE.BufferGeometry;
  private request = 0;

  constructor(private readonly hair: CharacterHair) {
    this.mesh.name = 'Hat';
  }

  get style() { return this.selection; }

  bind(head: THREE.Mesh) {
    this.head = head;
    this.update();
  }

  /** Puts on a hat; null takes it off. */
  async setStyle(id: HatId | null) {
    const request = ++this.request;
    const shape = id ? (await loadLibrary()).get(id) : undefined;
    if (id && !shape) throw new Error(`Missing hat ${id}`);
    if (request !== this.request) return;
    this.selection = id;
    this.shape = shape;
    this.update();
  }

  /** True for the hat's own mesh, which is not part of the body. */
  owns(object: THREE.Object3D) { return object === this.mesh; }

  private update() {
    const { head, shape, selection } = this;
    if (!head) return;
    if (!shape || !selection) {
      this.mesh.removeFromParent();
      this.hair.setHat(null);
      return;
    }
    let fit = fits.get(selection);
    if (!fit) fits.set(selection, fit = measureHat(shape, head.geometry));
    this.mesh.geometry = shape;
    head.add(this.mesh);
    this.hair.setHat(fit);
  }
}

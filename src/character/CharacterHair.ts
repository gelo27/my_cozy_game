import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const hairstyles = {
  Hair1: '1 · Зачіс назад',
  Hair2: '2 · Скуйовданий чуб',
  Hair3: '3 · Бічна хвиля',
  Hair4: '4 · Дрібні кучері',
  Hair5: '5 · Прямий проділ',
  Hair6: '6 · Коротка стрижка',
  Hair8: '8 · Хвилясті пасма',
  Hair10: '10 · Гострі пасма',
  Hair11: '11 · Короткі дреди',
  Hair12: '12 · Довгі хвилі (жіноча)',
  Hair13: '13 · Каре з чубчиком (жіноча)',
  Hair14: '14 · Андеркат із пасмами',
  Hair15: '15 · Зачесана вгору',
  Hair16: '16 · Кучері з проділом',
  Hair17: '17 · Довга з проділом',
};

export type Hairstyle = keyof typeof hairstyles;

/** Worn by women only; every other hairstyle goes to the men. */
export const FEMININE_HAIRSTYLES: readonly Hairstyle[] = ['Hair12', 'Hair13'];
let library: Promise<Map<string, THREE.BufferGeometry>> | undefined;

export function preloadHairstyles() {
  return loadLibrary();
}

async function loadHair(id: Hairstyle) {
  const geometry = (await loadLibrary()).get(id);
  if (!geometry) throw new Error(`Missing hairstyle ${id}`);
  return geometry;
}

function loadLibrary() {
  return library ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/hairstyles.glb`)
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

type HairMesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;

export class CharacterHair {
  private original?: { mesh: HairMesh; shape: THREE.BufferGeometry; offset: THREE.Vector3; tint: THREE.Color };
  private shape?: THREE.BufferGeometry;
  private selection: Hairstyle | null = null;
  private request = 0;
  private readonly tone = new THREE.Color(0x553326);

  get style() { return this.selection; }
  get color() { return '#' + this.tone.getHexString(); }

  bind(mesh: HairMesh) {
    this.original = { mesh, shape: mesh.geometry, offset: mesh.position.clone(), tint: mesh.material.color.clone() };
    this.update();
  }

  async setStyle(id: Hairstyle | null) {
    const request = ++this.request;
    const shape = id ? await loadHair(id) : undefined;
    if (request !== this.request) return;
    this.selection = id;
    this.shape = shape;
    this.update();
  }

  setColor(color: THREE.ColorRepresentation) {
    this.tone.set(color);
    this.update();
  }

  private update() {
    if (!this.original) return;
    const { mesh, shape, offset, tint } = this.original;
    mesh.geometry = this.shape ?? shape;
    if (this.shape) mesh.position.set(0, 0, 0);
    else mesh.position.copy(offset);
    // Lambert combines the per-character tint with Blender's shared COLOR_0 shading.
    mesh.material.color.copy(this.shape ? this.tone : tint);
  }
}

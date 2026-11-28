import type { Material, Mesh, Object3D } from 'three';
import { acquireDither, releaseDither, setDitherFade } from '../world/LodDither';

type Materials = Material | Material[];

/** One pooled shader variant per source material and side of the transition. */
export class HouseLodFade {
  private readonly bindings = new Map<Mesh, { original: Materials; fading: Materials }>();
  private readonly outgoing = new Map<Material, Material>();
  private readonly incoming = new Map<Material, Material>();
  private readonly fading: Material[] = [];

  constructor(public targetShell: boolean, public weight: number, public lastUpdate: number) {}

  public apply(detail: Object3D, shell: Mesh): void {
    detail.traverse((object) => {
      if ((object as Mesh).isMesh) this.bind(object as Mesh, this.outgoing, true);
    });
    this.bind(shell, this.incoming, false);
    setDitherFade(this.fading, this.weight);
  }

  public restore(): void {
    for (const [mesh, { original, fading }] of this.bindings) {
      // Retain any new material assigned by a rebuild during the transition.
      if (mesh.material === fading) mesh.material = original;
    }
    releaseDither(this.fading);
  }

  private bind(mesh: Mesh, variants: Map<Material, Material>, outgoing: boolean): void {
    if (mesh.material === this.bindings.get(mesh)?.fading) return;
    const variant = (base: Material) => {
      let material = variants.get(base);
      if (!material) {
        material = acquireDither(base, outgoing);
        variants.set(base, material);
        this.fading.push(material);
      }
      return material;
    };
    const original = mesh.material;
    const fading = Array.isArray(original) ? original.map(variant) : variant(original);
    this.bindings.set(mesh, { original, fading });
    mesh.material = fading;
  }
}

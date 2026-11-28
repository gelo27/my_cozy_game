import * as THREE from 'three';
import { NPC_FEET } from './NPCAgent';
import { workerDrawDistanceSq } from './WorkerDrawDistance';

const NEAR_SIZE = 0.075;
const FAR_SIZE = 0.035;
const SIZE_HYSTERESIS = 0.12;
const MIDDLE_INTERVAL = 1 / 30;
const FAR_INTERVAL = 1 / 15;

/** Shared camera data for the workers and the companion, refreshed once per frame. */
export class NpcAnimationView {
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly bounds = new THREE.Sphere(new THREE.Vector3(), 2.25);
  private readonly cameraPosition = new THREE.Vector3();
  private workerDistanceSq = Infinity;
  private camera: THREE.PerspectiveCamera | null = null;
  private reduceVisiblePoses = false;

  public update(camera: THREE.PerspectiveCamera | null, reduceVisiblePoses: boolean): void {
    this.camera = camera;
    this.reduceVisiblePoses = reduceVisiblePoses;
    this.workerDistanceSq = workerDrawDistanceSq(reduceVisiblePoses);
    if (!camera) return;
    camera.updateWorldMatrix(true, false);
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection, camera.coordinateSystem, camera.reversedDepth);
  }

  public isInView(position: THREE.Vector3, margin = 0): boolean {
    if (!this.camera) return true;
    this.bounds.center.copy(position);
    this.bounds.radius = 2.25 + margin;
    return this.frustum.intersectsSphere(this.bounds);
  }

  public isWorkerInView(position: THREE.Vector3, margin = 0): boolean {
    return (!this.camera || position.distanceToSquared(this.cameraPosition) <= this.workerDistanceSq) &&
      this.isInView(position, margin);
  }

  public poseInterval(position: THREE.Vector3, previousInterval: number | null, worker = false): number | null {
    const camera = this.camera;
    if (!camera) return null;
    // The loose bounds cover moving limbs and tools at the edge of the picture.
    if (!(worker ? this.isWorkerInView(position) : this.isInView(position))) return 0;
    if (!this.reduceVisiblePoses) return null;

    const view = camera.matrixWorldInverse.elements;
    const depth = -(view[2] * position.x + view[6] * position.y + view[10] * position.z + view[14]);
    const size = NPC_FEET * camera.projectionMatrix.elements[5] / Math.max(depth, camera.near);
    const near = NEAR_SIZE * (previousInterval ? 1 + SIZE_HYSTERESIS : 1 - SIZE_HYSTERESIS);
    if (size >= near) return null;
    const far = FAR_SIZE * (previousInterval === FAR_INTERVAL ? 1 + SIZE_HYSTERESIS : 1 - SIZE_HYSTERESIS);
    return size >= far ? MIDDLE_INTERVAL : FAR_INTERVAL;
  }
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { FishingState } from '../FishingSystem';
import { bones, clips, fps } from './poses.json';

export type RodState = Pick<FishingState, 'phase' | 'power' | 'reeling' | 'snagged' | 'nibble'>;
export const waitingPose: RodState = { phase: 'wait', power: 0, reeling: false, snagged: false, nibble: false };

let tackle: Promise<THREE.Group> | undefined;

/** Keep geometry and vertex-color material shared across worlds and equipment swaps. */
export function mountTackle(parent: THREE.Group, name: 'Rod' | 'Float') {
  if (import.meta.env.SSR) return Promise.resolve(null);
  tackle ??= new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'models/tackle.glb').then(({ scene }) => {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    scene.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.material = material;
    });
    return scene;
  });
  return tackle.then(scene => {
    const mesh = (scene.getObjectByName(name) as THREE.Mesh).clone();
    const placeholder = parent.children[0];
    if (placeholder instanceof THREE.Mesh) {
      placeholder.geometry.dispose();
      placeholder.material.dispose();
      parent.remove(placeholder);
    }
    parent.add(mesh);
    return mesh;
  }).catch(error => {
    tackle = undefined;
    console.warn('Using fallback fishing gear', error);
    return null;
  });
}

type Motion = keyof typeof clips;
const rad = THREE.MathUtils.degToRad;
// In the torso frame +X is forward and +Y is up. Raise the tool arm
// from its hanging pose, slightly out to the side to clear the hip.
const carryArm = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(Math.PI, rad(-9), rad(47), 'YZX')
);
// Like the axe, the handle points along hand +X. The reel faces hand +Y.
const carryGrip = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)
));

/** Sparse Blender rotation keys, layered over the gait without replacing foot motion. */
export class FishingPose {
  readonly mount = new THREE.Group();
  readonly tip = new THREE.Object3D();
  private mesh: THREE.Mesh | null = null;
  private motion: Motion | null = null;
  private frame = 0;
  private weight = 0;
  private angle = rad(38);
  private flex = 0;
  private readonly rotations = bones.map(() => new THREE.Quaternion());
  private readonly q = new THREE.Quaternion();
  private readonly target = new THREE.Quaternion();

  constructor() {
    this.mount.quaternion.copy(carryGrip);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.007, .022, 1.95, 6),
      new THREE.MeshLambertMaterial({ color: 0x247779 }));
    shaft.position.y = .68;
    this.mount.add(shaft);
    this.tip.position.y = 1.66;
    this.mount.add(this.tip);
    mountTackle(this.mount, 'Rod').then(mesh => {
      this.mesh = mesh;
    });
  }

  update(dt: number, state: RodState, tension: number, root: THREE.Object3D,
         apply: (name: string, q: THREE.Quaternion, weight: number) => void) {
    const phase = state.phase;
    const pulling = phase === 'hooked' || state.snagged;
    const motion: Motion | null = phase === 'idle' ? null : phase === 'aim' ? 'Aim'
      : phase === 'flight' ? 'Cast' : phase === 'caught' ? 'Catch'
      : pulling ? (this.motion === 'Fight' || (this.motion === 'Strike' && this.frame >= 16) ? 'Fight' : 'Strike')
      : state.reeling ? 'Reel' : 'Wait';
    const first = !this.motion;
    if (motion !== this.motion) {
      this.frame = 0;
      this.motion = motion;
    }
    this.weight = THREE.MathUtils.damp(this.weight, motion ? 1 : 0, 17, dt);
    let angle = rad(38), flex = 0;
    if (motion) {
      const keys = clips[motion];
      const end = keys[keys.length - 1][0];
      const loop = motion === 'Wait' || motion === 'Reel' || motion === 'Fight';
      const speed = motion === 'Fight' && !state.reeling ? .62 : 1;
      this.frame += dt * fps * speed;
      if (motion === 'Aim') this.frame = state.power * end;
      if (loop) this.frame %= end;
      const frame = Math.min(end, this.frame);
      let i = 1;
      while (keys[i][0] < frame) i++;
      const a = keys[i - 1], b = keys[i];
      const t = THREE.MathUtils.smoothstep(frame, a[0], b[0]);
      angle = THREE.MathUtils.lerp(a[1], b[1], t);
      flex = THREE.MathUtils.lerp(a[2], b[2], t);
      if (pulling) flex *= .48 + .52 * tension;
      else if (phase === 'wait' && state.nibble) {
        flex += .15;
        angle += .065;
      }
      const blend = first ? 1 : 1 - Math.exp(-dt * (motion === 'Cast' ? 34 : 19));
      for (let j = 0; j < bones.length; j++) {
        const offset = 3 + 4 * j;
        this.q.fromArray(a, offset).slerp(this.target.fromArray(b, offset), t);
        this.rotations[j].slerp(this.q, blend);
      }
    }
    // Preserve a small part of the stride, including the transition to a standstill.
    apply('arm_1_left', carryArm, .91);
    if (this.weight > .001) {
      for (let j = 0; j < bones.length; j++) apply(bones[j], this.rotations[j], this.weight);
    }
    // Only active fishing needs independent wrist pitch on the six-bone rig.
    const rate = motion === 'Cast' ? 35 : 17;
    this.angle = THREE.MathUtils.damp(this.angle, angle, rate, dt);
    this.flex = THREE.MathUtils.damp(this.flex, flex, rate, dt);
    this.mount.quaternion.copy(carryGrip);
    if (this.weight > .001) {
      this.mount.parent!.getWorldQuaternion(this.q).invert();
      this.q.multiply(root.getWorldQuaternion(this.target))
        .multiply(this.target.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, .08))
        .multiply(this.target.setFromAxisAngle(pitchAxis, this.angle));
      this.mount.quaternion.slerp(this.q, this.weight);
    }
    if (this.mesh?.morphTargetInfluences) this.mesh.morphTargetInfluences[0] = this.flex;
    // Centre of the last guide, using the same displacement as the exported Bend shape.
    const t = (1.644 - .26) / 1.4;
    const bend = this.mesh ? this.flex : 0;
    this.tip.position.set(0, 1.644 - .08 * t ** 4 * bend, .019 + .38 * t ** 2.5 * bend);
  }
}

const pitchAxis = new THREE.Vector3(1, 0, 0);

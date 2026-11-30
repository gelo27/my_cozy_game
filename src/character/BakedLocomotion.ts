import * as THREE from 'three';

const SAMPLE_RATE = 60;
const VALUES_PER_NODE = 10;
const RIG_NODES = ['body', 'head_1', 'arm_1_right', 'arm_1_left', 'leg_1_right', 'leg_1_left'];

interface BakedClip {
  samples: Float32Array;
  frames: number;
}

const clips = new WeakMap<THREE.AnimationClip, BakedClip | null>();

function rigNodes(root: THREE.Object3D): THREE.Object3D[] | null {
  const nodes: THREE.Object3D[] = [];
  for (const name of RIG_NODES) {
    const node = root.getObjectByName(name);
    if (!node) return null;
    nodes.push(node);
  }
  return nodes;
}

function bakeClip(source: THREE.Object3D, clip: THREE.AnimationClip): BakedClip | null {
  if (clip.duration <= 0) return null;
  const root = source.clone();
  const nodes = rigNodes(root);
  if (!nodes) return null;

  // This path covers the rigid character rig. Fall back to the mixer if an export
  // adds tracks for other nodes or properties.
  const targets = new Set(RIG_NODES.flatMap((name) =>
    ['position', 'quaternion', 'scale'].map((property) => `${name}.${property}`)
  ));
  if (!clip.tracks.every((track) => targets.has(track.name))) return null;

  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(clip).play();
  const frames = Math.max(1, Math.ceil(clip.duration * SAMPLE_RATE));
  const samples = new Float32Array(frames * nodes.length * VALUES_PER_NODE);
  let offset = 0;
  for (let frame = 0; frame < frames; frame++) {
    action.time = frame * clip.duration / frames;
    mixer.update(0);
    for (const node of nodes) {
      node.position.toArray(samples, offset);
      node.quaternion.toArray(samples, offset + 3);
      node.scale.toArray(samples, offset + 7);
      offset += VALUES_PER_NODE;
    }
  }
  return { samples, frames };
}

export class BakedLocomotion {
  public static bind(root: THREE.Object3D, source: THREE.Object3D): BakedLocomotion | null {
    const nodes = rigNodes(root);
    return nodes ? new BakedLocomotion(nodes, source) : null;
  }

  private lastClip: BakedClip | null = null;
  private lastFrame = -1;

  private constructor(private readonly nodes: THREE.Object3D[], private readonly source: THREE.Object3D) {}

  public getClip(clip: THREE.AnimationClip): BakedClip | null {
    const cached = clips.get(clip);
    if (cached !== undefined) return cached;
    const baked = bakeClip(this.source, clip);
    clips.set(clip, baked);
    return baked;
  }

  public apply(clip: BakedClip, phase: number): void {
    const frame = Math.round(phase * clip.frames) % clip.frames;
    if (clip === this.lastClip && frame === this.lastFrame) return;
    this.lastClip = clip;
    this.lastFrame = frame;
    let offset = frame * this.nodes.length * VALUES_PER_NODE;
    for (const node of this.nodes) {
      node.position.fromArray(clip.samples, offset);
      node.quaternion.fromArray(clip.samples, offset + 3);
      node.scale.fromArray(clip.samples, offset + 7);
      offset += VALUES_PER_NODE;
    }
  }

  public invalidate(): void {
    this.lastFrame = -1;
  }
}

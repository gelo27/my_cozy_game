import * as THREE from 'three';
import { injectWaterline } from '../scene/WaterDetails';
import { injectNightLights, type MovingHeadlights } from '../world/NightLighting';
import { disposeMopedAsset, type MopedAsset } from './MopedAsset';
import { createPromptSprite } from './VehicleModel';

export const MOPED_WHEEL_RADIUS = 0.25;
/** Wheel centres in model space (forward = +Z, origin on the ground between the wheels). */
const FRONT_WHEEL = new THREE.Vector3(0, MOPED_WHEEL_RADIUS, 0.66);
const REAR_WHEEL = new THREE.Vector3(0, MOPED_WHEEL_RADIUS, -0.62);
/** Middle of the +X handlebar grip with the bars straight (the other one mirrors it). */
const GRIP = new THREE.Vector3(0.355, 0.985, 0.285);
/** Middle of the headlamp glass in the steering part's own space. */
const HEADLAMP = new THREE.Vector3(0, 0.5, 0.11);
/** One lamp gives about as much light as the car's pair. */
const HEADLAMP_POWER = 1.8;

/**
 * The scooter from Blender (scooter.glb): vertex colours only, one draw call per rigid part (frame,
 * steering assembly, each wheel) plus the brake lamp, which changes its glow at run time.
 */
export class MopedModel {
  public readonly group = new THREE.Group();
  /** Where the rider's model origin goes (the character model is centred 0.75 m above its feet). */
  public readonly seatAnchor = new THREE.Object3D();
  /** Handlebar grips, turning with the bars; the rider model's `right` arm is the one on +X. */
  public readonly gripAnchors = { right: new THREE.Object3D(), left: new THREE.Object3D() };
  /** Bars, column, fork, fender and front wheel; its Y axis is the raked steering axis. */
  private readonly steerPivot = new THREE.Group();
  private readonly frontWheel: THREE.Mesh;
  private readonly rearWheel: THREE.Mesh;
  private readonly paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly tailLight = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x550000 });
  private readonly lampGlow = { value: 1 };
  private readonly headlight: MovingHeadlights = { origins: [new THREE.Vector3()], direction: new THREE.Vector3(), strength: 0 };
  private readonly promptSprite = createPromptSprite();

  constructor(private readonly asset: MopedAsset) {
    this.group.name = 'Moped';
    for (const material of [this.paint, this.tailLight]) {
      material.customProgramCacheKey = () => 'moped-lighting';
      material.onBeforeCompile = (shader) => {
        injectNightLights(shader);
        injectWaterline(shader);
        // Colour alpha 0 = the headlamp glass, which glows by itself
        shader.uniforms.uLampGlow = this.lampGlow;
        shader.fragmentShader = `uniform float uLampGlow;\n${shader.fragmentShader.replace('#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * (1.0 - vColor.a) * uLampGlow;')}`;
      };
    }
    const part = (source: THREE.Mesh, material: THREE.Material) => {
      const mesh = new THREE.Mesh(source.geometry, material);
      mesh.name = `Moped ${source.name}`;
      mesh.scale.copy(source.scale);
      return mesh;
    };

    this.group.add(part(asset.body, this.paint), part(asset.brake_lens, this.tailLight));

    const column = new THREE.Group();
    column.position.copy(asset.steering.position);
    column.quaternion.copy(asset.steering.quaternion);
    column.add(this.steerPivot);
    this.group.add(column);
    this.steerPivot.add(part(asset.steering, this.paint));

    this.frontWheel = part(asset.wheel, this.paint);
    column.updateMatrix();
    const toColumn = column.matrix.clone().invert();
    this.frontWheel.position.copy(FRONT_WHEEL).applyMatrix4(toColumn);
    this.gripAnchors.right.position.copy(GRIP).applyMatrix4(toColumn);
    this.gripAnchors.left.position.set(-GRIP.x, GRIP.y, GRIP.z).applyMatrix4(toColumn);
    this.steerPivot.add(this.frontWheel, this.gripAnchors.right, this.gripAnchors.left);
    this.rearWheel = part(asset.wheel, this.paint);
    this.rearWheel.position.copy(REAR_WHEEL);
    this.group.add(this.rearWheel);

    this.seatAnchor.position.set(0, 0.96, -0.24);
    this.promptSprite.position.set(0, 1.6, 0);
    this.group.add(this.seatAnchor, this.promptSprite);
  }

  public setPromptVisible(visible: boolean): void {
    this.promptSprite.visible = visible;
  }

  public setBrakeLight(on: boolean): void {
    this.tailLight.emissive.setHex(on ? 0xff1a1a : 0x550000);
  }

  /** Called after syncVisuals and before night lighting; the beam turns with the handlebar. */
  public updateHeadlight(night: number): MovingHeadlights | null {
    const strength = THREE.MathUtils.smoothstep(night, 0.12, 0.62);
    this.lampGlow.value = 1 + strength * 0.8;
    if (strength <= 0) return null;
    const { origins, direction } = this.headlight;
    const steer = this.steerPivot.rotation.y;
    this.headlight.strength = strength * HEADLAMP_POWER;
    direction.set(Math.sin(steer), -0.18, Math.cos(steer)).normalize().applyQuaternion(this.group.quaternion);
    this.steerPivot.updateWorldMatrix(true, false);
    origins[0].copy(HEADLAMP).applyMatrix4(this.steerPivot.matrixWorld).addScaledVector(direction, 0.035);
    return this.headlight;
  }

  /** Steering angle of the handlebar (rad) and accumulated wheel spin (rad). */
  public setRig(steer: number, spin: number): void {
    this.steerPivot.rotation.y = steer;
    this.frontWheel.rotation.x = spin;
    this.rearWheel.rotation.x = spin;
  }

  public dispose(): void {
    this.group.removeFromParent();
    disposeMopedAsset(this.asset);
    this.paint.dispose();
    this.tailLight.dispose();
    this.promptSprite.material.dispose();
  }
}

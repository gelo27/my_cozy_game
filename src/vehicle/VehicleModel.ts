import * as THREE from 'three';
import { injectNightLights, type MovingHeadlights } from '../world/NightLighting';
import { injectWaterline } from '../scene/WaterDetails';
import { createGlassMaterial } from '../scene/GlassMatcap';
import { disposeVehicleAsset, type VehicleAsset, ZAZ_DIMENSIONS, ZAZ_HEADLIGHTS } from './VehicleAsset';

/** ZAZ body and wheel from Blender. Forward is +Z, with wheel axles along X. */
export class VehicleModel {
  public readonly factoryColor = '#4289b1';
  private paintColor = this.factoryColor;
  private originalColors?: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  public readonly group = new THREE.Group();
  private readonly wheels: THREE.InstancedMesh;
  private readonly wheelPoses: { y: number; steering: number; spin: number }[];
  private wheelMatricesDirty = false;
  private readonly paint = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly windows = createGlassMaterial({ color: 0xa9cff5, rain: true, frost: 'pane' });
  private readonly tailLightMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true, emissive: 0x550000,
  });
  private readonly headlightMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true, emissive: 0xffefd5, emissiveIntensity: 0,
  });
  private readonly headlights: MovingHeadlights = {
    origins: [new THREE.Vector3(), new THREE.Vector3()],
    direction: new THREE.Vector3(),
    strength: 0,
  };
  private readonly promptSprite = createPromptSprite();

  private static readonly _steerQ = new THREE.Quaternion();
  private static readonly _spinQ = new THREE.Quaternion();
  private static readonly _up = new THREE.Vector3(0, 1, 0);
  private static readonly _axle = new THREE.Vector3(1, 0, 0);
  private static readonly _oppositeWheel = new THREE.Quaternion(0, 1, 0, 0);
  private static readonly _wheelPosition = new THREE.Vector3();
  private static readonly _wheelMatrix = new THREE.Matrix4();

  constructor(private readonly asset: VehicleAsset, private readonly wheelLocalPositions: readonly THREE.Vector3[]) {
    this.group.name = 'ZAZ';
    for (const material of [this.paint, this.tailLightMaterial, this.headlightMaterial]) {
      material.customProgramCacheKey = () => 'zaz-vehicle-lighting';
      material.onBeforeCompile = (shader) => {
        injectNightLights(shader);
        injectWaterline(shader);
      };
    }

    this.windows.defines = { ...this.windows.defines, MOVING_GLASS: 1 };
    const chassis = new THREE.Mesh(asset.body, [this.paint, this.headlightMaterial, this.windows]);
    chassis.name = 'ZAZ body';
    chassis.scale.copy(asset.meshScale);
    const brakes = new THREE.Mesh(asset.brakeLamps, this.tailLightMaterial);
    brakes.name = 'ZAZ brake lamps';
    brakes.scale.copy(asset.meshScale);
    this.group.add(chassis, brakes);

    this.wheels = new THREE.InstancedMesh(asset.wheel, this.paint, wheelLocalPositions.length);
    this.wheels.name = 'ZAZ wheels';
    this.wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.wheelPoses = wheelLocalPositions.map(() => ({ y: NaN, steering: 0, spin: 0 }));
    wheelLocalPositions.forEach(({ y }, i) => this.setWheel(i, y, 0, 0));
    this.flushWheels();
    this.wheels.computeBoundingSphere();
    // Conservative bounds for wheel steering and suspension without recomputing them every frame.
    if (this.wheels.boundingSphere) this.wheels.boundingSphere.radius += 0.4;
    this.group.add(this.wheels);

    this.promptSprite.position.set(0, ZAZ_DIMENSIONS.bodyMax[1] + 0.6, 0);
    this.group.add(this.promptSprite);
  }

  public get bodyColor(): string {
    return this.paintColor;
  }

  /** Repaint only the authored blue enamel. Always sample the original palette
   * so dragging the picker never accumulates rounding or loses highlights. */
  public setBodyColor(hex: string): void {
    if (hex === this.paintColor) return;
    const colors = this.asset.body.getAttribute('color');
    const original = this.originalColors ??= colors.clone();
    const base = new THREE.Color(this.factoryColor).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    const target = new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    const shade = { h: 0, s: 0, l: 0 };
    const rgb = new THREE.Color();
    for (let i = 0; i < colors.count; i++) {
      rgb.fromBufferAttribute(original, i).getHSL(shade, THREE.SRGBColorSpace);
      // Body paint spans 200–203 degrees. The blue glass is at 195–196.
      if (shade.h * 360 < 199 || shade.h * 360 > 204 || shade.s < 0.4) continue;
      if (hex !== this.factoryColor) {
        // Leave room for reflections on black and shadows on white.
        const mid = THREE.MathUtils.clamp(target.l, 0.08, 0.92);
        const lightness = shade.l < base.l
          ? mid * shade.l / base.l
          : mid + (1 - mid) * (shade.l - base.l) / (1 - base.l);
        const saturation = Math.min(1, target.s * shade.s / base.s);
        rgb.setHSL(target.h + shade.h - base.h, saturation, lightness, THREE.SRGBColorSpace);
      }
      colors.setXYZ(i, rgb.r, rgb.g, rgb.b);
    }
    colors.needsUpdate = true;
    this.paintColor = hex;
  }

  public setPromptVisible(visible: boolean): void {
    this.promptSprite.visible = visible;
  }

  public setBrakeLights(isBraking: boolean): void {
    this.tailLightMaterial.emissive.setHex(isBraking ? 0xff1a1a : 0x550000);
  }

  /** Called with the synchronized chassis transform, after physics and before night lighting. */
  public updateHeadlights(night: number): MovingHeadlights | null {
    const strength = THREE.MathUtils.smoothstep(night, 0.12, 0.62);
    this.headlightMaterial.emissiveIntensity = strength * 1.8;
    if (strength <= 0) return null;
    const { position, quaternion } = this.group;
    this.headlights.strength = strength;
    this.headlights.direction.set(0, -0.18, 1).normalize().applyQuaternion(quaternion);
    for (let i = 0; i < this.headlights.origins.length; i++) {
      this.headlights.origins[i].copy(ZAZ_HEADLIGHTS[i]).applyQuaternion(quaternion)
        .add(position).addScaledVector(this.headlights.direction, 0.035);
    }
    return this.headlights;
  }

  /** Suspension moves the hub vertically. Steering is around Y, and rolling is around X. */
  public setWheel(index: number, suspensionY: number, steering: number, spin: number): void {
    const pose = this.wheelPoses[index];
    if (pose.y === suspensionY && pose.steering === steering && pose.spin === spin) return;
    pose.y = suspensionY;
    pose.steering = steering;
    pose.spin = spin;
    const { x, z } = this.wheelLocalPositions[index];
    const position = VehicleModel._wheelPosition.set(x, suspensionY, z);
    const rotation = VehicleModel._steerQ.setFromAxisAngle(VehicleModel._up, steering);
    rotation.multiply(VehicleModel._spinQ.setFromAxisAngle(VehicleModel._axle, spin));
    if (x < 0) rotation.multiply(VehicleModel._oppositeWheel);
    this.wheels.setMatrixAt(index, VehicleModel._wheelMatrix.compose(position, rotation, this.asset.meshScale));
    this.wheelMatricesDirty = true;
  }

  public flushWheels(): void {
    if (!this.wheelMatricesDirty) return;
    this.wheels.instanceMatrix.needsUpdate = true;
    this.wheelMatricesDirty = false;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.wheels.dispose();
    disposeVehicleAsset(this.asset);
    this.paint.dispose();
    this.windows.dispose();
    this.tailLightMaterial.dispose();
    this.headlightMaterial.dispose();
    this.promptSprite.material.dispose();
  }
}

let promptTexture: THREE.CanvasTexture | null = null;

/** "E" bubble (sprite = always faces the camera, no per-frame lookAt), hidden until the player is near. */
export function createPromptSprite(): THREE.Sprite {
  if (!promptTexture) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('E', 64, 68);
    promptTexture = new THREE.CanvasTexture(c);
    promptTexture.colorSpace = THREE.SRGBColorSpace;
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: promptTexture, depthTest: false }));
  sprite.scale.set(0.7, 0.7, 1);
  sprite.visible = false;
  sprite.renderOrder = 10;
  return sprite;
}

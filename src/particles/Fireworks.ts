import * as THREE from 'three';
import type { FireworkSounds } from '../audio/FireworkSounds';

export type FireworkStyle = 'chrysanthemum' | 'willow';

export interface FireworkSettings {
  style: FireworkStyle;
  color: string;
  height: number;
  radius: number;
  density: number;
  trails: number;
  light: number;
}

export const FIREWORK_PRESETS: Record<FireworkStyle, FireworkSettings> = {
  chrysanthemum: { style: 'chrysanthemum', color: '#e526ef', height: 20, radius: 10, density: 88, trails: 0.43, light: 1.25 },
  willow: { style: 'willow', color: '#ffab30', height: 24, radius: 11, density: 74, trails: 0.88, light: 1.15 },
};

export const MAX_FIREWORKS = 6;
export const MAX_FIREWORK_DENSITY = 120;
const MAX_INSTANCES = 2 + MAX_FIREWORK_DENSITY * 3;

export interface FireworkFlash {
  position: THREE.Vector3;
  color: THREE.Color;
  range: number;
  intensity: number;
}

const vertexShader = /* glsl */ `
  uniform float uAge;
  uniform float uLaunchTime;
  uniform float uHeight;
  uniform float uRadius;
  uniform float uTrail;
  uniform float uWillow;
  uniform vec2 uDrift;
  attribute vec4 aFlight;
  attribute vec4 aSpark;
  varying vec2 vUv;
  varying float vShape;
  varying float vEnergy;
  varying float vHeat;

  vec3 ascent(float time) {
    float t = clamp(time / uLaunchTime, 0.0, 1.0);
    float h = t * (1.66 - 0.66 * t);
    return vec3(uDrift.x * h, uHeight * h + 0.24, uDrift.y * h);
  }

  vec3 pathAt(float time, out vec3 tangent) {
    float drag = mix(1.72, 1.24, uWillow);
    float dragFactor = exp(-drag * time) * uRadius;
    float gravity = mix(1.35, 2.15, uWillow);
    tangent = aFlight.xyz * (drag * dragFactor) - vec3(0.0, 2.0 * gravity * time, 0.0);
    return vec3(uDrift.x, uHeight + 0.24, uDrift.y)
      + aFlight.xyz * (uRadius - dragFactor) - vec3(0.0, gravity * time * time, 0.0);
  }

  void main() {
    float kind = aSpark.x;
    float burstAge = uAge - uLaunchTime;
    float along = uv.y;
    vec3 p = vec3(0.0);
    vec3 tangent = vec3(0.0, 1.0, 0.0);
    float width = 0.0;
    float size = uRadius / 10.0;
    vEnergy = 0.0;
    vShape = 0.0;
    vHeat = 0.0;
    vUv = uv;

    if (burstAge < 0.0) {
      if (kind == 0.0) {
        float trail = min(uAge, 0.24);
        float t = uAge - (1.0 - along) * trail;
        p = ascent(t);
        tangent = ascent(t + 0.015) - ascent(t - 0.015);
        width = mix(0.035, 0.22, along);
        vEnergy = smoothstep(0.0, 0.055, uAge);
        vShape = 1.0;
        vHeat = 0.6;
      } else if (kind == 3.0 && aSpark.y < 0.21) {
        float t = mod(uAge + aSpark.z * 0.85, 0.55);
        p = ascent(uAge - t) + aFlight.xyz * t * 1.35;
        p.y -= t * t * 3.0;
        width = mix(0.055, 0.15, aSpark.w);
        vEnergy = step(t, uAge) * (1.0 - t / 0.55) * 0.7;
        vHeat = 0.3;
      }
    } else if (kind == 1.0) {
      p = ascent(uLaunchTime);
      // A broad colored glow outlives the compact, hot flash at its center.
      width = (0.9 + 4.6 * (1.0 - exp(-burstAge * 8.0))) * size;
      vEnergy = exp(-burstAge * 3.9) * (1.0 - smoothstep(0.35, 0.68, burstAge));
      vHeat = exp(-burstAge * 19.0);
      vShape = 2.0;
    } else if (kind == 2.0 || kind == 4.0) {
      float t = max(0.0, burstAge - (aSpark.y - 0.72) * 0.23);
      float age = t / aFlight.w;
      float shrink = 1.0 - smoothstep(0.34, 1.0, age);
      float thin = sqrt(shrink);
      float fade = 1.0 - smoothstep(0.52, 1.0, age);
      // A seeded subset gives brief flashes late in its life. The same seed drives its head halo.
      float wave = 0.5 + 0.5 * sin(t * mix(19.0, 37.0, aSpark.w) + aSpark.z * 51.0);
      float blink = smoothstep(0.88, 0.99, wave);
      float twinkle = step(aSpark.z, 0.43) * smoothstep(0.58, 0.8, age);
      vEnergy = fade * mix(1.0, 0.37 + 1.13 * blink, twinkle) * smoothstep(0.0, 0.09, t);
      float scale = size * mix(0.77, 1.27, aSpark.w);
      if (kind == 2.0) {
        // Both the age sampled behind the head and the width tend to zero as the spark falls.
        float span = min(t, uTrail * shrink * mix(0.8, 1.1, aSpark.w));
        p = pathAt(t - (1.0 - along) * span, tangent);
        width = scale * mix(0.048, 0.37, along) * thin;
        vShape = 1.0;
      } else {
        p = pathAt(t, tangent);
        width = scale * 0.73 * thin;
        vShape = 3.0;
      }
      vHeat = (0.16 + 0.28 * twinkle * blink) * fade;
    } else if (kind == 3.0) {
      float t = max(0.0, burstAge - aSpark.y * 0.4);
      p = pathAt(t, tangent);
      float fade = 1.0 - smoothstep(aFlight.w * 0.25, aFlight.w, t);
      float flicker = 0.26 + 0.74 * pow(0.5 + 0.5 * sin(t * 33.0 + aSpark.z * 42.0), 3.0);
      width = size * mix(0.07, 0.25, aSpark.w) * sqrt(fade);
      vEnergy = fade * flicker * smoothstep(0.0, 0.13, t);
      vHeat = 0.17;
    }

    if (vEnergy < 0.007) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec4 view = modelViewMatrix * vec4(p, 1.0);
    if (vShape == 1.0) {
      vec3 dir = mat3(modelViewMatrix) * tangent;
      // In perspective, a streamer pointed at the camera can still move across the screen.
      vec2 axis = dir.xy - view.xy * dir.z / min(view.z, -0.01);
      axis = length(axis) > 0.0001 ? normalize(axis) : vec2(0.0, 1.0);
      float side = uv.x * 2.0 - 1.0;
      float cap = smoothstep(0.84, 1.0, along);
      view.xy += width * (side * vec2(-axis.y, axis.x) + axis * cap * 0.88);
    } else {
      // The same strip draws billboards too. Collapse the spare rows to leave a single quad.
      vUv.y = step(0.5, uv.y);
      view.xy += (vUv * 2.0 - 1.0) * width;
    }
    gl_Position = projectionMatrix * view;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vShape;
  varying float vEnergy;
  varying float vHeat;

  void main() {
    vec2 q = vUv * 2.0 - 1.0;
    float energy = vEnergy;
    if (vShape > 0.5 && vShape < 1.5) {
      energy *= vUv.y * sqrt(vUv.y);
      q.y = smoothstep(0.89, 1.0, vUv.y);
    }
    float d = length(q);
    float falloff = max(1.0 - d, 0.0);
    float halo = falloff * falloff;
    float core = 1.0 - smoothstep(0.025, 0.43, d);
    if (vShape > 2.5) {
      halo *= 0.37;
      core = (1.0 - smoothstep(0.045, 0.29, d)) * 0.20;
    } else if (vShape > 1.5) {
      halo = (halo * 0.76 + falloff * 0.15);
      core = (1.0 - smoothstep(0.018, 0.20, d)) * vHeat;
    } else {
      halo *= 0.32;
    }
    // A translucent colored core stays saturated against daylight, with an emissive halo at night.
    // Encode the two contributions together using premultiplied blending in one draw.
    float opacity = clamp(energy * (core * 0.88 + halo * 0.13), 0.0, 0.96);
    vec3 color = mix(uColor * 0.84, vec3(1.0, 0.88, 0.74), core * vHeat * 0.20);
    gl_FragColor = vec4(color, opacity);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= opacity + energy * halo * 0.78;
  }
`;

function createShot() {
  const strip = new THREE.PlaneGeometry(2, 1, 1, 9);
  const geometry = new THREE.InstancedBufferGeometry();
  // The shader builds each ribbon along an analytic trajectory. Only the strip's UVs are used.
  geometry.setIndex(strip.index);
  geometry.setAttribute('position', strip.attributes.position);
  geometry.setAttribute('uv', strip.attributes.uv);
  const flight = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const spark = new THREE.InstancedBufferAttribute(new Float32Array(MAX_INSTANCES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFlight', flight);
  geometry.setAttribute('aSpark', spark);
  geometry.boundingSphere = new THREE.Sphere();
  const uniforms = {
    uAge: { value: 0 },
    uLaunchTime: { value: 1 },
    uHeight: { value: 20 },
    uRadius: { value: 10 },
    uTrail: { value: 0.6 },
    uWillow: { value: 0 },
    uDrift: { value: new THREE.Vector2() },
    uColor: { value: new THREE.Color() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    premultipliedAlpha: true, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  return {
    mesh, uniforms, flight, spark, bounds: geometry.boundingSphere,
    light: 0, end: 0, size: 0,
    flash: { position: new THREE.Vector3(), color: new THREE.Color(), range: 0, intensity: 0 } satisfies FireworkFlash,
  };
}

export class Fireworks {
  private readonly group = new THREE.Group();
  private readonly pool: ReturnType<typeof createShot>[] = [];
  private flash: FireworkFlash | null = null;

  constructor(scene: THREE.Scene, private readonly sounds?: FireworkSounds) {
    this.group.name = 'Editor fireworks';
    scene.add(this.group);
  }

  public get available(): number {
    return MAX_FIREWORKS - this.pool.filter((shot) => shot.mesh.visible).length;
  }

  public launch(x: number, y: number, z: number, settings: FireworkSettings): boolean {
    let shot = this.pool.find((entry) => !entry.mesh.visible);
    if (!shot) {
      if (this.pool.length >= MAX_FIREWORKS) return false;
      shot = createShot();
      this.pool.push(shot);
      this.group.add(shot.mesh);
    }
    const { mesh, uniforms, flight, spark, bounds, flash } = shot;
    const willow = settings.style === 'willow';
    const count = Math.round(THREE.MathUtils.clamp(settings.density, 24, MAX_FIREWORK_DENSITY));
    const angle = Math.random() * Math.PI * 2;
    // Hold the rocket and initial flash in the first two instances.
    spark.setXYZW(0, 0, 0, 0, 0);
    spark.setXYZW(1, 1, 0, 0, 0);
    for (let i = 0; i < count * 2; i++) {
      const streamer = i < count;
      const azimuth = angle + i * 2.399963 + Math.random() * 0.2;
      const up = streamer
        ? willow ? 0.07 + (i / count) * 0.91 : 1 - (i + 0.5) / count * 2
        : 1 - Math.random() * 2;
      const side = Math.sqrt(1 - up * up);
      const speed = streamer ? 0.81 + Math.random() * 0.39 : 0.12 + Math.random() * (willow ? 1.03 : 0.9);
      const life = (willow ? 2.28 : 1.32) + Math.random() * (willow ? 1.12 : 0.94);
      const vx = Math.cos(azimuth) * side * speed;
      const vy = up * speed;
      const vz = Math.sin(azimuth) * side * speed;
      const delay = Math.random(), seed = Math.random(), variation = Math.random();
      const index = i + 2;
      flight.setXYZW(index, vx, vy, vz, life);
      spark.setXYZW(index, streamer ? 2 : 3, delay, seed, variation);
      if (streamer) {
        // Share trajectory, lifetime and flicker seeds with the streamer head.
        flight.setXYZW(index + count * 2, vx, vy, vz, life);
        spark.setXYZW(index + count * 2, 4, delay, seed, variation);
      }
    }
    flight.needsUpdate = spark.needsUpdate = true;
    mesh.geometry.instanceCount = count * 3 + 2;
    mesh.position.set(x, y, z);
    uniforms.uAge.value = 0;
    uniforms.uLaunchTime.value = 0.47 + settings.height * 0.032;
    uniforms.uHeight.value = settings.height;
    uniforms.uRadius.value = settings.radius;
    uniforms.uTrail.value = settings.trails;
    uniforms.uWillow.value = Number(willow);
    uniforms.uDrift.value.set(Math.cos(angle), Math.sin(angle)).multiplyScalar(settings.height * 0.048);
    uniforms.uColor.value.set(settings.color);
    bounds.center.set(0, settings.height * 0.5, 0);
    bounds.radius = settings.height * 0.5 + settings.radius * 1.5 + 25;
    shot.light = settings.light;
    shot.end = uniforms.uLaunchTime.value + (willow ? 3.85 : 2.72);
    shot.size = settings.height;
    flash.position.set(x + uniforms.uDrift.value.x, y + settings.height + 0.24, z + uniforms.uDrift.value.y);
    flash.color.copy(uniforms.uColor.value).lerp(new THREE.Color(1, 0.82, 0.68), 0.14);
    flash.range = settings.height * 1.85 + 4;
    mesh.visible = true;
    return true;
  }

  public update(dt: number, cameraPosition: THREE.Vector3): FireworkFlash | null {
    this.flash = null;
    let best = 0;
    for (const shot of this.pool) {
      if (!shot.mesh.visible) continue;
      const previous = shot.uniforms.uAge.value;
      const age = shot.uniforms.uAge.value += dt;
      if (age >= shot.end) {
        shot.mesh.visible = false;
        continue;
      }
      const flightTime = shot.uniforms.uLaunchTime.value;
      const radius = shot.uniforms.uRadius.value;
      if (previous === 0 && age > 0 && age < flightTime) {
        this.sounds?.play('lift', shot.mesh.position, cameraPosition, flightTime, radius);
      }
      const t = age - flightTime;
      if (previous < flightTime && t >= 0) {
        const style = shot.uniforms.uWillow.value ? 'willow' : 'chrysanthemum';
        this.sounds?.play(style, shot.flash.position, cameraPosition, flightTime, radius);
      }
      if (shot.light <= 0 || t < 0 || t >= 0.47) continue;
      const { flash } = shot;
      flash.intensity = shot.light * Math.exp(-t * 9.5) * (1 - THREE.MathUtils.smoothstep(t, 0.28, 0.47));
      const distance = flash.position.distanceToSquared(cameraPosition);
      const score = flash.intensity / (1 + distance / (shot.size * shot.size));
      if (distance < (flash.range + 75) ** 2 && score > best) {
        best = score;
        this.flash = flash;
      }
    }
    return this.flash;
  }

  public stop(): void {
    this.sounds?.stop();
    for (const shot of this.pool) shot.mesh.visible = false;
    this.flash = null;
  }

  public dispose(): void {
    this.stop();
    this.group.removeFromParent();
    for (const { mesh } of this.pool) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.pool.length = 0;
    this.flash = null;
  }
}

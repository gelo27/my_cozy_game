import * as THREE from 'three';

const BULBS = 48;
const MASK_WIDTH = 512;
const MASK_HEIGHT = 256;
const PALETTE = [0xff455d, 0xffbf4e, 0x50e590, 0x50a8ff, 0xc57aff].map(hex => new THREE.Color(hex));
const TAU = 2 * Math.PI;

const uniforms = {
  uPineGarlandMask: { value: null as THREE.DataTexture | null },
  uPineGarlandHeight: { value: new THREE.Vector2() },
  uPineGarlandTime: { value: 0 },
  uPineGarlandNight: { value: 0 },
  uPineGarlandDistance: { value: 0 },
  uPineGarlandPalette: { value: PALETTE },
};

/** Zero is reserved for pines whose garlands are disabled. */
export function pineGarlandPhase(id: number): number {
  return 1 + (id * 0.61803398875) % PALETTE.length;
}

// Pine draws use instanceColor.r for the garland phase. Keep the mesh's own vertex colours.
export function ignorePineInstanceTint(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>',
    THREE.ShaderChunk.color_vertex.replace('vColor.rgb *= instanceColor.rgb;', ''));
}

export function injectPineGarland(shader: THREE.WebGLProgramParametersWithUniforms): void {
  ignorePineInstanceTint(shader);
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
      varying vec3 vPineGarlandPosition;
      flat varying float vPineGarlandPhase;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING_COLOR
        vPineGarlandPosition = position;
        vPineGarlandPhase = instanceColor.r;
      #else
        vPineGarlandPosition = vec3(0.0);
        vPineGarlandPhase = 0.0;
      #endif`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>
        varying vec3 vPineGarlandPosition;
        flat varying float vPineGarlandPhase;
        uniform sampler2D uPineGarlandMask;
        uniform vec2 uPineGarlandHeight;
        uniform float uPineGarlandTime;
        uniform float uPineGarlandNight;
        uniform float uPineGarlandDistance;
        uniform vec3 uPineGarlandPalette[${PALETTE.length}];
        vec3 pineGarlandEmission() {
          if (vPineGarlandPhase <= 0.0) return vec3(0.0);
          vec2 radial = vPineGarlandPosition.xz;
          float radiusSq = dot(radial, radial);
          vec2 uv = vec2(atan(radial.y, radial.x) / 6.2831853,
            (vPineGarlandPosition.y - uPineGarlandHeight.x) * uPineGarlandHeight.y);
          // Compute the angular gradient from local position to avoid a mip seam at ±180°.
          vec2 gradient = vec2(-radial.y, radial.x) / (6.2831853 * max(radiusSq, 0.001));
          vec2 dx = vec2(dot(gradient, dFdx(radial)), dFdx(uv.y));
          vec2 dy = vec2(dot(gradient, dFdy(radial)), dFdy(uv.y));
          if (radiusSq < 0.0625 || vColor.g <= max(vColor.r, vColor.b))
            return vec3(0.0);
          float distanceToCamera = length(vViewPosition);
          if (distanceToCamera >= uPineGarlandDistance) return vec3(0.0);
          vec2 mask = textureGrad(uPineGarlandMask, uv, dx, dy).rg;
          if (mask.r <= 0.005) return vec3(0.0);
          float along = clamp(mask.g / mask.r, 0.0, 1.0);
          float phase = vPineGarlandPhase - 1.0;
          float cycle = mod(along * ${BULBS}.0 + phase + uPineGarlandTime * 0.45, ${PALETTE.length}.0);
          int index = int(cycle);
          vec3 color = mix(uPineGarlandPalette[index], uPineGarlandPalette[(index + 1) % ${PALETTE.length}],
            smoothstep(0.0, 1.0, fract(cycle)));
          float wave = 0.25 + 0.75 * (0.5 + 0.5 * sin(6.2831853 *
            (along * 2.0 - uPineGarlandTime * 0.38 + phase * 0.2)));
          float fade = 1.0 - smoothstep(uPineGarlandDistance * 0.76, uPineGarlandDistance, distanceToCamera);
          float glow = mask.r * mix(0.16, 0.75, uPineGarlandNight);
          float bulb = mask.r * mask.r * mask.r * mix(1.5, 3.3, uPineGarlandNight);
          return color * wave * fade * (bulb + glow);
        }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += pineGarlandEmission();`);
}

export interface PineGarlandLight {
  treeId: number;
  pos: THREE.Vector3;
  range: number;
  along: number;
  phase: number;
  active: boolean;
}

interface Garland {
  matrix: THREE.Matrix4;
  lights: PineGarlandLight[];
}

/** Lay the bulb centres on the silhouette of the current near crown, once per model. */
function bulbPositions(crown: THREE.BufferGeometry, box: THREE.Box3): THREE.Vector3[] {
  const height = box.max.y - box.min.y;
  const radius = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(crown, material);
  const ray = new THREE.Raycaster();
  const hits: THREE.Intersection[] = [];
  const outward = new THREE.Vector3();
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < BULBS; i++) {
    const along = i / (BULBS - 1);
    const angle = along * TAU * 4;
    const y = box.min.y + height * (0.25 + along * 0.59);
    outward.set(Math.cos(angle), 0, Math.sin(angle));
    const minRadius = radius * THREE.MathUtils.lerp(0.4, 0.13, along);
    let point: THREE.Vector3 | undefined;
    for (const offset of [0, -0.028, 0.028, -0.056, 0.056]) {
      ray.ray.origin.copy(outward).multiplyScalar(radius + 1).setY(y + offset * height);
      ray.ray.direction.copy(outward).negate();
      ray.far = radius + 1 - minRadius;
      hits.length = 0;
      ray.intersectObject(mesh, false, hits);
      if (hits.length) {
        point = hits[0].point;
        break;
      }
    }
    points.push(point ?? outward.clone().multiplyScalar(minRadius).setY(y));
  }
  material.dispose();
  return points;
}

/** Red stores coverage. Green stores progress along the wire, weighted by coverage for filtering. */
function makeMask(points: THREE.Vector3[], minY: number, height: number): THREE.DataTexture {
  const data = new Uint8Array(MASK_WIDTH * MASK_HEIGHT * 2);
  points.forEach((point, index) => {
    const u = Math.atan2(point.z, point.x) / TAU * MASK_WIDTH;
    const v = (point.y - minY) / height * MASK_HEIGHT;
    const width = 0.18 / (TAU * Math.max(0.42, Math.hypot(point.x, point.z))) * MASK_WIDTH;
    const length = 0.18 / height * MASK_HEIGHT;
    const along = index / (BULBS - 1);
    for (let y = Math.max(0, Math.floor(v - length)); y < Math.min(MASK_HEIGHT, v + length); y++) {
      for (let x = Math.floor(u - width); x < u + width; x++) {
        const distanceSq = ((x + 0.5 - u) / width) ** 2 + ((y + 0.5 - v) / length) ** 2;
        const coverage = Math.round(Math.max(0, 1 - distanceSq) ** 2 * 255);
        const pixel = (y * MASK_WIDTH + THREE.MathUtils.euclideanModulo(x, MASK_WIDTH)) * 2;
        if (coverage <= data[pixel]) continue;
        data[pixel] = coverage;
        data[pixel + 1] = Math.round(coverage * along);
      }
    }
  });
  const mask = new THREE.DataTexture(data, MASK_WIDTH, MASK_HEIGHT, THREE.RGFormat);
  mask.wrapS = THREE.RepeatWrapping;
  mask.magFilter = THREE.LinearFilter;
  mask.minFilter = THREE.LinearMipmapLinearFilter;
  mask.generateMipmaps = true;
  mask.needsUpdate = true;
  return mask;
}

/** Shares one crown emission mask and keeps the two nearby light samples for each decorated pine. */
export class PineGarlands {
  public readonly lights = new Set<PineGarlandLight>();
  public lightRevision = 0;
  private readonly trees = new Map<number, Garland>();
  private crown?: THREE.BufferGeometry;
  private mask?: THREE.DataTexture;
  private points: THREE.Vector3[] = [];

  public setCrown(crown: THREE.BufferGeometry): void {
    if (this.crown === crown) return;
    this.crown = crown;
    this.points = [];
    if (this.trees.size) this.rebuildLayout(crown);
  }

  public add(id: number, crown: THREE.BufferGeometry): void {
    if (this.trees.has(id)) return;
    this.setCrown(crown);
    if (!this.points.length) this.rebuildLayout(crown);
    const phase = pineGarlandPhase(id) - 1;
    const lights = [9, 30].map(index => ({
      treeId: id, pos: new THREE.Vector3(), range: 0, along: index / (BULBS - 1), phase, active: false,
    }));
    this.trees.set(id, { matrix: new THREE.Matrix4(), lights });
    for (const light of lights) this.lights.add(light);
    this.lightRevision++;
  }

  public remove(id: number): void {
    const garland = this.trees.get(id);
    if (!garland) return;
    this.trees.delete(id);
    for (const light of garland.lights) {
      light.active = false;
      this.lights.delete(light);
    }
    this.lightRevision++;
  }

  public setTransform(id: number, matrix: THREE.Matrix4, active: boolean): void {
    const garland = this.trees.get(id);
    if (!garland || (garland.lights[0].active === active && garland.matrix.equals(matrix))) return;
    garland.matrix.copy(matrix);
    for (const light of garland.lights) light.active = active;
    this.writeLights(garland);
    this.lightRevision++;
  }

  public update(dt: number, night: number, distance: number): void {
    if (!this.trees.size) return;
    uniforms.uPineGarlandTime.value = (uniforms.uPineGarlandTime.value + dt) % 500;
    uniforms.uPineGarlandNight.value = night;
    uniforms.uPineGarlandDistance.value = distance;
  }

  public sampleLight(light: PineGarlandLight, target: THREE.Color): void {
    const time = uniforms.uPineGarlandTime.value;
    const { along, phase } = light;
    const cycle = (along * BULBS + phase + time * 0.45) % PALETTE.length;
    const index = Math.floor(cycle);
    const blend = THREE.MathUtils.smoothstep(cycle - index, 0, 1);
    const wave = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(TAU * (along * 2 - time * 0.38 + phase * 0.2)));
    target.copy(PALETTE[index]).lerp(PALETTE[(index + 1) % PALETTE.length], blend).multiplyScalar(0.55 * wave);
  }

  public dispose(): void {
    for (const id of this.trees.keys()) this.remove(id);
    if (uniforms.uPineGarlandMask.value === this.mask) uniforms.uPineGarlandMask.value = null;
    this.mask?.dispose();
  }

  private rebuildLayout(crown: THREE.BufferGeometry): void {
    crown.computeBoundingBox();
    const box = crown.boundingBox!;
    const height = box.max.y - box.min.y;
    this.points = bulbPositions(crown, box);
    this.mask?.dispose();
    this.mask = makeMask(this.points, box.min.y, height);
    uniforms.uPineGarlandMask.value = this.mask;
    uniforms.uPineGarlandHeight.value.set(box.min.y, 1 / height);
    for (const garland of this.trees.values()) this.writeLights(garland);
    this.lightRevision++;
  }

  private writeLights({ matrix, lights }: Garland): void {
    const scale = matrix.getMaxScaleOnAxis();
    for (const light of lights) {
      const point = this.points[Math.round(light.along * (BULBS - 1))];
      light.pos.copy(point).applyMatrix4(matrix);
      light.range = THREE.MathUtils.clamp(3.2 * scale, 1, 9);
    }
  }
}

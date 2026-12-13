import * as THREE from 'three';
import { bindSnowUniforms } from '../world/SnowCover';
import { injectSnowGlints } from '../world/SnowGlints';
import { WORLD_HALF, WORLD_SIZE } from '../world/WorldSettings';
import { injectRoofRunoff } from './RoofRunoff';

const FADE_WIDTH = 0.42;
const EDGE_COUNT = 4;
const ATTRIBUTES = ['roofSnowAcross', 'roofSnowStart', 'roofSnowEnd'] as const;

interface Edge {
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
}

interface RoofVertex {
  point: THREE.Vector3;
  uv: THREE.Vector2;
}

export class RoofSnowEdges {
  private readonly edges: Edge[] = [];

  constructor(segments: ReadonlyArray<readonly [THREE.Vector3, THREE.Vector3]>) {
    for (const [a, b] of segments) {
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-5) continue;
      this.edges.push({ x: a.x, z: a.z, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length, length });
    }
  }

  static outline(points: THREE.Vector3[]): RoofSnowEdges {
    // Gable ridges and pitch breaks can add vertices along a straight rake in plan.
    const corners = points.filter((point, i) => {
      const prev = points[(i + points.length - 1) % points.length], next = points[(i + 1) % points.length];
      const ax = point.x - prev.x, az = point.z - prev.z;
      const bx = next.x - point.x, bz = next.z - point.z;
      return Math.abs(ax * bz - az * bx) > 1e-6 || ax * bx + az * bz <= 0;
    });
    return new RoofSnowEdges(corners.map((p, i) => [p, corners[(i + 1) % corners.length]]));
  }

  /** Each triangle carries the perimeter segments that can affect its fade. */
  triangle(vertices: RoofVertex[], emit: (vertices: RoofVertex[], data: number[][]) => void, candidates = this.edges): void {
    const near = candidates.filter((edge) => {
      let minAlong = Infinity, maxAlong = -Infinity, minAcross = Infinity, maxAcross = -Infinity;
      for (const { point } of vertices) {
        const x = point.x - edge.x, z = point.z - edge.z;
        const along = x * edge.dx + z * edge.dz;
        const across = z * edge.dx - x * edge.dz;
        minAlong = Math.min(minAlong, along);
        maxAlong = Math.max(maxAlong, along);
        minAcross = Math.min(minAcross, across);
        maxAcross = Math.max(maxAcross, across);
      }
      return minAlong < edge.length + FADE_WIDTH && maxAlong > -FADE_WIDTH &&
        minAcross < FADE_WIDTH && maxAcross > -FADE_WIDTH;
    });

    if (near.length > EDGE_COUNT) {
      let longest = 0, split = 0;
      for (let i = 0; i < 3; i++) {
        const a = vertices[i].point, b = vertices[(i + 1) % 3].point;
        const length = Math.hypot(a.x - b.x, a.z - b.z);
        if (length > longest) {
          longest = length;
          split = i;
        }
      }
      if (longest > 0.06) {
        const a = vertices[split], b = vertices[(split + 1) % 3], c = vertices[(split + 2) % 3];
        const mid = { point: a.point.clone().lerp(b.point, 0.5), uv: a.uv.clone().lerp(b.uv, 0.5) };
        this.triangle([a, mid, c], emit, near);
        this.triangle([mid, b, c], emit, near);
        return;
      }
      // Dense corners can have several overhang segments inside the same fade strip.
      const center = vertices.reduce((sum, v) => sum.add(v.point), new THREE.Vector3()).multiplyScalar(1 / 3);
      const distance = (edge: Edge) => {
        const x = center.x - edge.x, z = center.z - edge.z;
        const along = THREE.MathUtils.clamp(x * edge.dx + z * edge.dz, 0, edge.length);
        return (x - along * edge.dx) ** 2 + (z - along * edge.dz) ** 2;
      };
      near.sort((a, b) => distance(a) - distance(b));
    }

    const attributes = vertices.map(({ point }) => {
      const data = new Array<number>(ATTRIBUTES.length * EDGE_COUNT).fill(1);
      for (let i = 0; i < Math.min(near.length, EDGE_COUNT); i++) {
        const edge = near[i], x = point.x - edge.x, z = point.z - edge.z;
        const along = x * edge.dx + z * edge.dz;
        data[i] = z * edge.dx - x * edge.dz;
        data[EDGE_COUNT + i] = along;
        data[2 * EDGE_COUNT + i] = edge.length - along;
      }
      return data;
    });
    emit(vertices, attributes);
  }
}

export class RoofSnowAttributes {
  private readonly values = ATTRIBUTES.map(() => [] as number[]);

  push(data?: number[]): void {
    for (let i = 0; i < ATTRIBUTES.length; i++) {
      for (let j = 0; j < EDGE_COUNT; j++) this.values[i].push(data?.[i * EDGE_COUNT + j] ?? 0);
    }
  }

  apply(geometry: THREE.BufferGeometry, totalVertices = this.values[0].length / EDGE_COUNT): void {
    for (const [i, name] of ATTRIBUTES.entries()) {
      let attribute = geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!attribute || attribute.count !== totalVertices) {
        attribute = new THREE.BufferAttribute(new Float32Array(totalVertices * EDGE_COUNT), EDGE_COUNT);
        geometry.setAttribute(name, attribute);
      }
      attribute.array.set(this.values[i]);
      // Resizing a live roof can move the boundary between the shingle and trim groups.
      attribute.array.fill(0, this.values[i].length);
      attribute.needsUpdate = true;
    }
  }
}

export function injectShingleWeather(shader: THREE.WebGLProgramParametersWithUniforms): void {
  bindSnowUniforms(shader.uniforms);
  injectSnowGlints(shader);
  const varyings = ATTRIBUTES.map((name) => `varying vec4 v_${name};`).join('\n');
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${varyings}\n${ATTRIBUTES.map((name) => `attribute vec4 ${name};`).join('\n')}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${ATTRIBUTES.map((name) => `v_${name} = ${name};`).join('\n')}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
${varyings}
uniform float uSnowCover;
uniform float uSnowMaskOn;
uniform sampler2D tSnowMask;`)
    .replace('#include <color_fragment>', `#include <color_fragment>
if ((uSnowMaskOn > 0.5 || uSnowCover > 0.001) &&
    dot(v_roofSnowStart.xyz + v_roofSnowEnd.xyz, vec3(1.0)) > 0.001) {
  float roofCover = uSnowCover;
  if (uSnowMaskOn > 0.5) {
    vec3 roofView = -vViewPosition - viewMatrix[3].xyz;
    vec2 roofXZ = vec2(dot(roofView, viewMatrix[0].xyz), dot(roofView, viewMatrix[2].xyz));
    roofCover = max(roofCover, texture2D(tSnowMask, (roofXZ + ${WORLD_HALF.toFixed(1)}) / ${WORLD_SIZE.toFixed(1)}).r);
  }
  if (roofCover > 0.001) {
    vec4 pastEnd = max(vec4(0.0), -min(v_roofSnowStart, v_roofSnowEnd));
    vec4 edgeDistSq = v_roofSnowAcross * v_roofSnowAcross + pastEnd * pastEnd;
    float edgeDist = sqrt(min(min(edgeDistSq.x, edgeDistSq.y), min(edgeDistSq.z, edgeDistSq.w)));
    float snowEdge = mix(0.08, 1.0, smoothstep(0.045, ${FADE_WIDTH.toFixed(2)}, edgeDist));
    float coverage = smoothstep(0.03, 0.9, roofCover) * snowEdge;
    if (coverage > 0.001) {
      vec3 snowTint = vec3(0.89, 0.93, 0.99) + snowObjectGlint(-vViewPosition);
      diffuseColor.rgb = mix(diffuseColor.rgb, snowTint, coverage * 0.97);
    }
  }
}`);
  // Mixed building batches already carry these attributes to identify their shingle faces.
  injectRoofRunoff(shader, true);
}

export const compileShingleWeather: THREE.Material['onBeforeCompile'] = function (shader, renderer) {
  THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
  injectShingleWeather(shader);
};

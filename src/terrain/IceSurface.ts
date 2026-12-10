import { MathUtils } from 'three';
import { periodicNoise } from '../world/SurfacePatterns';

interface FractureSite {
  x: number;
  y: number;
  tone: number;
}

const SITE_PADDING = 3;

// Match the texture repeat on both axes, including neighbors across each tile edge.
function createFractureSites(period: number, seed: number): FractureSite[][] {
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const centers = Array.from({ length: period * period }, () => ({
    x: 0.12 + random() * 0.76,
    y: 0.12 + random() * 0.76,
    tone: random(),
  }));
  return Array.from({ length: period + SITE_PADDING * 2 }, (_, row) =>
    Array.from({ length: period + SITE_PADDING * 2 }, (_, col) => {
      const x = col - SITE_PADDING;
      const y = row - SITE_PADDING;
      const center = centers[MathUtils.euclideanModulo(y, period) * period + MathUtils.euclideanModulo(x, period)];
      return { x: x + center.x, y: y + center.y, tone: center.tone };
    }),
  );
}

/** Bake sRGB albedo and the linear mask of subsurface fracture walls into one terrain layer. */
export function bakeIceSurface(size: number, lake: boolean): Uint8ClampedArray {
  const period = lake ? 6 : 7;
  const sites = createFractureSites(period, lake ? 28710 : 37273);
  const pixels = new Uint8ClampedArray(size * size * 4);
  const bend = lake ? 0.24 : 0.46;
  const chip = lake ? 0.055 : 0.09;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      // Bend the shared edges at two scales so slabs have jagged contours and no straight grid.
      const px = u * period + bend * (periodicNoise(u, v, 9, 137) - 0.5) + chip * (periodicNoise(u, v, 43, 19) - 0.5);
      const py = v * period + bend * (periodicNoise(u, v, 9, 83) - 0.5) + chip * (periodicNoise(u, v, 43, 59) - 0.5);
      const row = Math.floor(py) + SITE_PADDING;
      const col = Math.floor(px) + SITE_PADDING;
      let closest = sites[row][col];
      let distanceSq = Infinity;
      for (let j = row - 2; j <= row + 2; j++) {
        for (let i = col - 2; i <= col + 2; i++) {
          const site = sites[j][i];
          const dx = px - site.x;
          const dy = py - site.y;
          const d = dx * dx + dy * dy;
          if (d >= distanceSq) continue;
          closest = site;
          distanceSq = d;
        }
      }

      // Use distance to the nearest bisector so width stays consistent at junctions.
      let edge = Infinity;
      let neighbor = closest;
      for (let j = row - 2; j <= row + 2; j++) {
        for (let i = col - 2; i <= col + 2; i++) {
          const site = sites[j][i];
          if (site === closest) continue;
          const dx = site.x - closest.x;
          const dy = site.y - closest.y;
          const length = Math.sqrt(dx * dx + dy * dy);
          const bisector = ((closest.x + dx * 0.5 - px) * dx + (closest.y + dy * 0.5 - py) * dy) / length;
          if (bisector >= edge) continue;
          edge = bisector;
          neighbor = site;
        }
      }

      const grain = periodicNoise(u, v, 37, 71);
      const cloud = periodicNoise(u, v, 5, 73, 8);
      const chipped = periodicNoise(u, v, 18, 113);
      const severity = 0.28 + 0.72 * MathUtils.smoothstep(Math.abs(closest.tone - neighbor.tone) + chipped * 0.29, 0.13, 0.68);
      const seam = (1 - MathUtils.smoothstep(edge, 0.01, 0.045)) * severity;
      const width = (lake ? 0.31 : 0.095) * (0.58 + chipped * 0.66);
      const face = 1 - MathUtils.smoothstep(edge, width * 0.28, width);
      // The two sides catch different amounts of light, giving the exposed faces a bevel.
      const side = closest.tone > neighbor.tone ? 1 : 0.48;
      const wall = face * severity * side * (0.55 + grain * 0.45);
      const bubble = MathUtils.smoothstep(grain, 0.86, 0.99) * MathUtils.smoothstep(chipped, 0.51, 0.8);
      const i = (y * size + x) * 4;
      if (lake) {
        const tint = cloud * 0.34 + closest.tone * 0.25 + chipped * 0.11 + grain * 0.05;
        const lip = wall * (1 - seam) * 0.14;
        pixels[i] = 12 + tint * 46 + seam * 107 + lip * 77;
        pixels[i + 1] = 43 + tint * 89 + seam * 106 + lip * 88;
        pixels[i + 2] = 62 + tint * 98 + seam * 101 + lip * 93;
      } else {
        const frost = Math.max(0, cloud - 0.43) * (0.65 + grain * 0.35);
        const tone = cloud * 0.32 + frost + grain * 0.1 + closest.tone * 0.08;
        pixels[i] = 76 + 113 * tone + seam * 13;
        pixels[i + 1] = 137 + 85 * tone + seam * 12;
        pixels[i + 2] = 164 + 70 * tone + seam * 11;
      }
      pixels[i + 3] = 255 * Math.min(1, wall + bubble * (lake ? 0.18 : 0.65));
    }
  }
  return pixels;
}

export const ICE_SURFACE_GLSL = /* glsl */ `
vec3 terrIceColor(vec2 uv, vec2 dx, vec2 dy, float layer, bool lake, float surfaceDetail) {
  // The larger repeat gives the lake fewer, wider slabs. Both variants use world-space UVs.
  float scale = lake ? 0.18 : 0.48;
  uv *= scale;
  dx *= scale;
  dy *= scale;
  vec4 surface = textureGrad(tLayers, vec3(uv, layer), dx, dy);
  vec3 normal = normalize(vTerrN);
  vec3 viewDir = normalize(cameraPosition - vTerrWorld);
  float facing = clamp(dot(viewDir, normal), 0.0, 1.0);
  float fractures = surface.a;
#ifndef TERRAIN_LITE
  // Mipmapped details transition back to the unshifted mask as the pixel footprint grows.
  float footprintSq = max(dot(dx, dx), dot(dy, dy));
  float detail = surfaceDetail * (1.0 - smoothstep(0.0004, 0.0036, footprintSq));
  if (detail > 0.0) {
    vec3 ray = refract(-viewDir, normal, 0.76);
    // Ray offset per metre of depth, converted to texture coordinates.
    vec2 perMetre = ray.xz * (0.5 * scale * detail / max(-dot(ray, normal), 0.6));
    if (lake) {
      // Sample along each fracture wall at 30 cm and 90 cm. The surface lip stays fixed.
      float shallow = textureGrad(tLayers, vec3(uv + perMetre * 0.30, layer), dx, dy).a;
      float deep = textureGrad(tLayers, vec3(uv + perMetre * 0.90, layer), dx, dy).a;
      fractures = surface.a * 0.12 + shallow * 0.56 + deep * 0.32;
    } else {
      fractures = textureGrad(tLayers, vec3(uv + perMetre * 0.18, layer), dx, dy).a;
    }
  }
#endif
  vec3 scatter = lake ? vec3(0.15, 0.43, 0.55) : vec3(0.42, 0.51, 0.56);
  vec3 body = surface.rgb + fractures * scatter;
  float rim = 1.0 - facing;
  float fresnel = lake ? 0.12 + 0.75 * rim * rim : 0.07 + 0.50 * rim * rim * rim * rim;
  vec3 sky = terrSkyReflection(reflect(-viewDir, normal), lake);
  return mix(body, sky, fresnel);
}
`;

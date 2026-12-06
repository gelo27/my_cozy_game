import * as THREE from 'three';
import { fineSurfaceGrain, periodicNoise } from '../../world/SurfacePatterns';

export const HALF_TIMBER_WALLPAPER_ID = 'half_timber';
export const HALF_TIMBER_GABLE_INSET = 0.5 / 32;
// A clear patch of plaster on the gable texture, used on dormer cheeks.
export const HALF_TIMBER_PLASTER_UV = [0.18, 0.77] as const;

type DrawBeam = (ctx: CanvasRenderingContext2D) => void;
const SIZE = 256;
const WALL_POST_PX = 20;
const WALL_RAIL_PX = 13;
const GABLE_POST_PX = 14;
const GABLE_RAIL_PX = 13;
const GABLE_SILL_PX = 18;
const GABLE_RAIL_Y = 106;

// Map each band of the reference texture to a beam 15 cm wide on the face.
// The UV and view-position derivatives give metres per unit of U and V even on a tilted wall.
export const HALF_TIMBER_UV_GLSL = `
float halfTimberSpan(float t, float start, float end, float sourceStart, float sourceEnd) {
  if (start > 0.0 && t < start) return t * sourceStart / start;
  if (end > 0.0 && t > 1.0 - end) return 1.0 - (1.0 - t) * sourceEnd / end;
  return mix(sourceStart, 1.0 - sourceEnd, (t - start) / (1.0 - start - end));
}

float halfTimberRepeat(float t, float halfWidth, float referenceHalfWidth) {
  return floor(t) + halfTimberSpan(fract(t), halfWidth, halfWidth, referenceHalfWidth, referenceHalfWidth);
}

vec2 halfTimberUv(vec2 uv, vec3 viewPosition, bool gable, float texelInset) {
  const float gableInset = ${HALF_TIMBER_GABLE_INSET};
  vec2 p = gable ? (uv - gableInset) / (1.0 - 2.0 * gableInset) : uv;
  vec2 dx = dFdx(p);
  vec2 dy = dFdy(p);
  vec3 vx = dFdx(viewPosition);
  vec3 vy = dFdy(viewPosition);
  float det = abs(dx.x * dy.y - dx.y * dy.x);
  // Dormer cheeks have a constant UV on a patch of plaster.
  if (det < 1e-12) return uv;
  vec2 metric = vec2(length(vx * dy.y - vy * dx.y), length(vy * dx.x - vx * dy.x)) / det;
  vec2 halfWidth = min(0.075 / max(metric, vec2(0.001)), vec2(0.18));

  if (!gable) {
    // The distant texture array averages timber with plaster in the edge texels.
    float filterInset = max(0.0, texelInset - ${0.5 / SIZE}) * 0.55;
    return vec2(halfTimberRepeat(p.x, halfWidth.x, ${WALL_POST_PX / (2 * SIZE)} - filterInset),
                halfTimberRepeat(p.y, halfWidth.y, ${WALL_RAIL_PX / (2 * SIZE)} - filterInset));
  }

  const float rail = ${1 - GABLE_RAIL_Y / SIZE};
  const float postHalf = ${GABLE_POST_PX / (2 * SIZE)};
  const float railHalf = ${GABLE_RAIL_PX / (2 * SIZE)};
  const float sillHalf = ${GABLE_SILL_PX / (2 * SIZE)};
  float u = 0.5 + sign(p.x - 0.5) * 0.5 * halfTimberSpan(abs(2.0 * p.x - 1.0), 2.0 * halfWidth.x, 0.0, 2.0 * postHalf, 0.0);
  float v;
  if (p.y <= rail) {
    v = rail * halfTimberSpan(p.y / rail, halfWidth.y / rail, halfWidth.y / rail, sillHalf / rail, railHalf / rail);
  } else {
    float span = 1.0 - rail;
    v = rail + span * halfTimberSpan((p.y - rail) / span, halfWidth.y / span, 0.0, railHalf / span, 0.0);
  }
  return clamp(vec2(u, v), vec2(texelInset), vec2(1.0 - texelInset));
}`;

function paintBeam(ctx: CanvasRenderingContext2D, width: number, draw: DrawBeam): void {
  ctx.save();
  ctx.lineJoin = 'round';
  const depths: Array<[number, string, number, number]> = [
    [width + 5, 'rgba(74, 48, 27, 0.23)', 1, 2],
    [width, '#654432', 0, 0],
    [width * 0.79, '#8b6043', -0.8, -0.8],
    [width * 0.58, '#9c6d4c', -1.2, -1.2],
    [1, 'rgba(71, 43, 28, 0.55)', 1.8, 1.1],
    [0.8, 'rgba(231, 188, 135, 0.45)', -2, -1.8],
  ];
  for (const [thickness, color, x, y] of depths) {
    ctx.save();
    ctx.translate(x, y);
    // Rebuild the path so each stroke is offset with its own transform.
    ctx.beginPath();
    draw(ctx);
    ctx.lineWidth = thickness;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function straight(ctx: CanvasRenderingContext2D, width: number, x1: number, y1: number, x2: number, y2: number): void {
  paintBeam(ctx, width, (path) => {
    path.moveTo(x1, y1);
    path.lineTo(x2, y2);
  });
}

function createHalfTimberTexture(gable: boolean): { texture: THREE.CanvasTexture; dataUrl: string } {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f0e5cf';
  ctx.fillRect(0, 0, SIZE, SIZE);

  if (gable) {
    for (const side of [-1, 1]) {
      paintBeam(ctx, 13, (path) => {
        path.moveTo(128 + side * 46, 256);
        path.bezierCurveTo(128 + side * 53, 223, 128 + side * 69, 190, 128 + side * 81, 159);
      });
      straight(ctx, 14, 128, -4, 128 + side * 130, 256);
    }
    straight(ctx, GABLE_POST_PX, 128, -8, 128, 263);
    straight(ctx, GABLE_RAIL_PX, 74, GABLE_RAIL_Y, 182, GABLE_RAIL_Y);
    straight(ctx, GABLE_SILL_PX, -12, SIZE, 268, SIZE);
  } else {
    for (const x of [0, SIZE]) {
      const side = x === 0 ? 1 : -1;
      paintBeam(ctx, 12, (path) => {
        path.moveTo(x, 137);
        path.bezierCurveTo(x + side * 37, 143, x + side * 50, 178, x + side * 53, 254);
      });
      straight(ctx, WALL_POST_PX, x, -20, x, SIZE + 20);
    }
    for (const y of [0, SIZE]) straight(ctx, WALL_RAIL_PX, -20, y, SIZE + 20, y);
  }

  const image = ctx.getImageData(0, 0, SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const pixel = (y * SIZE + x) * 4;
      const u = x / SIZE;
      const v = y / SIZE;
      const grain = fineSurfaceGrain(u, v);
      const wood = image.data[pixel] < 175;
      const tone = wood
        ? (periodicNoise(u, v, 41, 27, 5) + periodicNoise(u, v, 5, 39, 43) - 1) * 13
        : (periodicNoise(u, v, 8, 13) - 0.5) * 12;
      const detail = tone + (grain - 0.5) * 10;
      image.data[pixel] += detail;
      image.data[pixel + 1] += detail;
      image.data[pixel + 2] += detail;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, dataUrl: gable ? '' : canvas.toDataURL('image/png') };
}

function createHalfTimberMaterial(texture: THREE.CanvasTexture, gable: boolean): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ map: texture });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HALF_TIMBER_UV_GLSL}`)
      .replace('#include <map_fragment>', `#ifdef USE_MAP
diffuseColor *= texture2D(map, halfTimberUv(vMapUv, vViewPosition, ${gable}, ${0.5 / SIZE}));
#endif`);
  };
  material.customProgramCacheKey = () => gable ? 'half-timber-gable' : 'half-timber-wall';
  return material;
}

export function createHalfTimberWallFinish(): { material: THREE.MeshLambertMaterial; dataUrl: string } {
  const { texture, dataUrl } = createHalfTimberTexture(false);
  return { material: createHalfTimberMaterial(texture, false), dataUrl };
}

let gableMaterial: THREE.MeshLambertMaterial | undefined;

export function getHalfTimberGableMaterial(): THREE.MeshLambertMaterial {
  return gableMaterial ??= createHalfTimberMaterial(createHalfTimberTexture(true).texture, true);
}

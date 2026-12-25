import * as THREE from 'three';
import type { SpeechViseme } from '../audio/voices/SpeechViseme';
import type { SingingPose } from '../audio/voices/SingingExpression';

const AWAKE_MOODS = ['calm', 'happy', 'proud', 'focused', 'surprised', 'hurt'] as const;
const MOODS = [...AWAKE_MOODS, 'asleep'] as const;
type FaceMood = typeof MOODS[number];
export type SpeakingMood = Extract<FaceMood, 'calm' | 'happy' | 'proud' | 'focused'>;
/** 'focused' is also the scowl of somebody cross. */
export type TemperMood = Extract<FaceMood, 'calm' | 'happy' | 'focused'>;
export type ActionMood = Extract<FaceMood, 'calm' | 'happy' | 'focused' | 'surprised'>;

// The face island in character.glb's UV layout (2048 px atlas), in glTF's top-left UV convention.
const SOURCE_SIZE = 2048;
const FACE_X = 1768;
const FACE_Y = 1538;
const FACE_WIDTH = 238;
const FACE_HEIGHT = 170;
const STRIDE = 128;
const COLUMNS = 4;
const PADDING_X = 5;
const PADDING_Y = 4;
const WIDTH = 118;
const HEIGHT = 84;
const SKIN_TILE = MOODS.length;
const CLOSED_EYES = AWAKE_MOODS.length * 2;
const SMILING_EYES = CLOSED_EYES + 1;
const HURT_EYES = CLOSED_EYES + 2;
const EYE_TILE_COUNT = HURT_EYES + 1;
// Added to the frame's W (mood or skin tile) for faces that wear lashes.
const LASH_FLAG = SKIN_TILE + 1;
const GAZE_STEPS = 5;
const CENTER_GAZE = 12;
const ROUNDED_MOUTH = MOODS.length + 4;
const CLOSED_MOUTH = ROUNDED_MOUTH + 1;
const GENTLE_SONG_BROWS = MOODS.length;
const BROW_TILE_COUNT = GENTLE_SONG_BROWS + 1;
const SONG_MOTION_STEPS = 12;
const SONG_MOTION_LEVELS = SONG_MOTION_STEPS + 1;

// Bounds are in face pixels. Keep unused rows above and below each tile for filtering.
function atlasBand(y: number, top: number, height: number, count: number, left = 0, width = WIDTH, columns = COLUMNS) {
  const stride = height + 2 * PADDING_Y;
  return { y, left, top, width, height, stride, columns, columnWidth: COLUMNS * STRIDE / columns,
    end: y + Math.ceil(count / columns) * stride };
}
type AtlasBand = ReturnType<typeof atlasBand>;
const BASE_BAND = atlasBand(0, 0, HEIGHT, MOODS.length + 1);
const EYE_BAND = atlasBand(BASE_BAND.end, 20, 43, EYE_TILE_COUNT);
const BROW_BAND = atlasBand(EYE_BAND.end, 2, 27, BROW_TILE_COUNT);
const MOUTH_BAND = atlasBand(BROW_BAND.end, 52, 26, CLOSED_MOUTH + 1, 32, 54, 8);
const EXPRESSION_BAND = atlasBand(MOUTH_BAND.end, 0, HEIGHT, MOODS.length);
// One lash tile per eye tile, so lashes follow every blink and squint.
const LASH_BAND = atlasBand(EXPRESSION_BAND.end, EYE_BAND.top, EYE_BAND.height, EYE_TILE_COUNT);
const ATLAS_WIDTH = COLUMNS * STRIDE;
const ATLAS_HEIGHT = THREE.MathUtils.ceilPowerOfTwo(LASH_BAND.end);
const FACE_RECT = new THREE.Vector4(FACE_X, FACE_Y, FACE_WIDTH, FACE_HEIGHT).divideScalar(SOURCE_SIZE);
const DETAIL_DISTANCE_SQ = 12 * 12;
const DARK = '#141110';
const BROW_COLOR = '#4c3322';
const SCLERA_COLOR = '#f5f4f0';
const PUPIL_COLOR = new THREE.Color(DARK);
const EYE_OFFSET_X = 23;
const EYE_CENTER_Y = 40.5;
const EYE_HALF_W = 13;
const EYE_HALF_H = 13.5;
const SURPRISED_HALF_H = 15.5;
const FOCUSED_HALF_H = 11.5;
const PROUD_HALF_H = 11;
const EYE_CORNER_RADIUS = 1.8;
const TOP_LASH_RATIO = 0.18;
const PUPIL_HALF_W = 8.5;
const SURPRISED_PUPIL_HALF_W = 6.2;
const PUPIL_INSET = 5.5;
const SURPRISED_PUPIL_INSET = 3.8;
const PUPIL_CORNER_RADIUS = 1.0;
const BROW_THICKNESS = 7.2;
const BROW_CORNER_RADIUS = 1.5;
let sharedAtlas: THREE.CanvasTexture | null | undefined;

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string): void {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function curve(ctx: CanvasRenderingContext2D, x: number, y: number, midX: number, midY: number, endX: number, endY: number, width: number, stroke = DARK): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(midX, midY, endX, endY);
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

/** Thick curved bar with subtly rounded blocky ends (matching chunky stylized brows). */
function thickBrow(
  ctx: CanvasRenderingContext2D,
  x0: number, y0: number,
  cx: number, cy: number,
  x1: number, y1: number,
  thickness: number,
): void {
  const steps = 10;
  const r = Math.min(BROW_CORNER_RADIUS, thickness * 0.45);
  const half = thickness * 0.5 - r;
  const top: [number, number][] = [];
  const bottom: [number, number][] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const py = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    const tx = 2 * mt * (cx - x0) + 2 * t * (x1 - cx);
    const ty = 2 * mt * (cy - y0) + 2 * t * (y1 - cy);
    const len = Math.hypot(tx, ty) || 1;
    let nx = -ty / len;
    let ny = tx / len;
    if (ny > 0) { nx = -nx; ny = -ny; }
    top.push([px + nx * half, py + ny * half]);
    bottom.push([px - nx * half, py - ny * half]);
  }

  ctx.beginPath();
  ctx.moveTo(top[0][0], top[0][1]);
  for (let i = 1; i < top.length; i++) ctx.lineTo(top[i][0], top[i][1]);
  for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(bottom[i][0], bottom[i][1]);
  ctx.closePath();

  ctx.fillStyle = BROW_COLOR;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = r * 2;
  ctx.strokeStyle = BROW_COLOR;
  ctx.stroke();
}

function drawBrows(ctx: CanvasRenderingContext2D, mood: FaceMood): void {
  const brow = mood === 'surprised' ? 9.5 : mood === 'asleep' ? 20.5 : 14.5;
  const thickness = mood === 'asleep' ? 6.4 : BROW_THICKNESS;
  for (const side of [-1, 1]) {
    const x = 59 + side * EYE_OFFSET_X;
    thickBrow(
      ctx,
      x + side * 14.5, brow + (mood === 'hurt' ? 7.5 : 2.2),
      x, brow - (mood === 'proud' && side < 0 ? 7.5 : 3.2),
      x - side * 13.0, brow + (mood === 'focused' ? 7.0 : mood === 'hurt' ? -1.0 : 0.8),
      thickness,
    );
  }
}

function drawSingingBrows(ctx: CanvasRenderingContext2D): void {
  for (const side of [-1, 1]) {
    const x = 59 + side * EYE_OFFSET_X;
    thickBrow(ctx, x + side * 13.5, 19.5, x, 11.5, x - side * 12.0, 16.5, 6.6);
  }
}

function eyeHalfHeight(mood: FaceMood, halfOpen: boolean): number {
  return (mood === 'surprised' ? SURPRISED_HALF_H : mood === 'focused' ? FOCUSED_HALF_H :
    mood === 'proud' ? PROUD_HALF_H : EYE_HALF_H) * (halfOpen ? 0.55 : 1);
}

function eyeTilt(mood: FaceMood): number {
  return mood === 'focused' ? -0.22 : mood === 'hurt' ? 0.20 : 0;
}

/** Two-pointed wing flicking out of the outer top corner of each eye. */
function drawLashes(ctx: CanvasRenderingContext2D, mood: FaceMood, eyes: number): void {
  const closed = eyes === 2;
  const top = closed ? -1.8 : -eyeHalfHeight(mood, eyes === 1);
  const depth = closed ? 4.4 : 8.5;
  const lift = mood === 'focused' ? 2.5 : 4;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(59 + side * EYE_OFFSET_X, EYE_CENTER_Y);
    if (!closed) ctx.rotate(side * eyeTilt(mood));
    ctx.scale(side, 1); // +X points away from the nose
    ctx.beginPath();
    ctx.moveTo(10.5, top);
    ctx.quadraticCurveTo(17, top + 0.5, 22.5, top - lift);
    ctx.quadraticCurveTo(21.8, top + depth * 0.08, 18.8, top + depth * 0.3);
    ctx.quadraticCurveTo(21.5, top + depth * 0.3, 24, top + depth * 0.1);
    ctx.quadraticCurveTo(21, top + depth * 0.9, 12.3, top + depth);
    ctx.closePath();
    ctx.fillStyle = DARK;
    ctx.fill();
    ctx.restore();
  }
}

function drawEyes(ctx: CanvasRenderingContext2D, mood: FaceMood, eyes: number, pupils = true): void {
  const hurt = mood === 'hurt';
  const surprised = mood === 'surprised';
  const asleep = mood === 'asleep';
  const smile = mood === 'happy' || mood === 'proud';

  for (const side of [-1, 1]) {
    const x = 59 + side * EYE_OFFSET_X;
    if (asleep || eyes === 2) {
      curve(ctx, x - 12.5, 41, x, smile ? 29 : 48, x + 12.5, 41, 4.2, DARK);
    } else {
      const halfH = eyeHalfHeight(mood, eyes === 1);
      const halfW = EYE_HALF_W;
      ctx.save();
      ctx.translate(x, EYE_CENTER_Y);
      ctx.rotate(side * eyeTilt(mood));

      ctx.save();
      roundedRectPath(ctx, -halfW, -halfH, halfW * 2, halfH * 2, EYE_CORNER_RADIUS);
      ctx.clip();

      ctx.fillStyle = SCLERA_COLOR;
      ctx.fillRect(-halfW - 1, -halfH - 1, halfW * 2 + 2, halfH * 2 + 2);

      if (pupils) {
        const pupilHalfW = surprised ? SURPRISED_PUPIL_HALF_W : PUPIL_HALF_W;
        const inset = surprised ? SURPRISED_PUPIL_INSET : PUPIL_INSET;
        const pupilX = -side * inset;
        roundedRectPath(ctx, pupilX - pupilHalfW, -halfH, pupilHalfW * 2, halfH * 2, PUPIL_CORNER_RADIUS);
        ctx.fillStyle = DARK;
        ctx.fill();
      }

      const lashH = Math.max(3.0, halfH * 2 * TOP_LASH_RATIO);
      ctx.fillStyle = DARK;
      ctx.fillRect(-halfW - 1, -halfH - 0.5, halfW * 2 + 2, lashH + 0.5);

      ctx.restore();
      ctx.restore();
    }
    if (smile || hurt) {
      // The cheek marks extend onto the rounded sides of the head.
      ellipse(ctx, 59 + side * 42, 58, 7, 3.1, 'rgba(194,79,67,0.52)');
    }
  }
}

function drawMouth(ctx: CanvasRenderingContext2D, mood: FaceMood, mouth: number): void {
  const surprised = mood === 'surprised';
  const hurt = mood === 'hurt';
  const proud = mood === 'proud';
  const smile = mood === 'happy' || proud;
  if (mouth > 0 || surprised || hurt) {
    const baseWidth = surprised ? 7 : smile ? 15 : hurt ? 11 : 10;
    const w = baseWidth * (mouth === 2 ? 1.25 : mouth === 1 ? 1.15 : 1);
    const h = mouth === 2 ? 11.2 : mouth === 1 ? 6.3 : surprised ? 8.2 : 4.9;
    ellipse(ctx, 59, 65, w, h, DARK);
    if (smile && mouth === 2) ellipse(ctx, 59, 61.7, w - 3.2, 3, SCLERA_COLOR);
    if (!surprised && mouth === 2) ellipse(ctx, 59, 70, w * 0.55, 2.8, '#ca7567');
  } else {
    const y = mood === 'asleep' ? 65 : 64;
    const w = smile ? 14 : mood === 'focused' || mood === 'asleep' ? 7 : 10;
    curve(ctx, 59 - w, y, 59, y + (smile ? 12 : mood === 'focused' ? -3 : 4), 59 + w, y - (proud ? 3 : 0), 3.6);
  }
}

/** Shared expression atlas: brows, eyes and mouths drawn over the clothing atlas's skin. */
function faceAtlas(): THREE.CanvasTexture | null {
  if (sharedAtlas !== undefined) return sharedAtlas;
  sharedAtlas = null;

  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.lineCap = 'round';
  ctx.strokeStyle = DARK;
  const write = (band: AtlasBand, index: number, draw: () => void) => {
    const x = (index % band.columns) * band.columnWidth + PADDING_X;
    const y = band.y + Math.floor(index / band.columns) * band.stride + PADDING_Y;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, band.width, band.height);
    ctx.clip();
    ctx.translate(x - band.left, y - band.top);
    draw();
    ctx.restore();
  };
  MOODS.forEach((mood, index) => {
    const drawExpression = () => {
      drawBrows(ctx, mood);
      drawEyes(ctx, mood, 0);
      drawMouth(ctx, mood, 0);
    };
    write(BASE_BAND, index, drawExpression);
    write(EXPRESSION_BAND, index, drawExpression);
    write(BROW_BAND, index, () => drawBrows(ctx, mood));
    write(MOUTH_BAND, index, () => drawMouth(ctx, mood, 0));
    if (mood === 'asleep') return;
    write(EYE_BAND, index * 2, () => drawEyes(ctx, mood, 0, false));
    write(EYE_BAND, index * 2 + 1, () => drawEyes(ctx, mood, 1, false));
    write(LASH_BAND, index * 2, () => drawLashes(ctx, mood, 0));
    write(LASH_BAND, index * 2 + 1, () => drawLashes(ctx, mood, 1));
  });
  write(BROW_BAND, GENTLE_SONG_BROWS, () => drawSingingBrows(ctx));
  write(EYE_BAND, CLOSED_EYES, () => drawEyes(ctx, 'calm', 2));
  write(EYE_BAND, SMILING_EYES, () => drawEyes(ctx, 'happy', 2));
  write(EYE_BAND, HURT_EYES, () => drawEyes(ctx, 'hurt', 2));
  for (const tile of [CLOSED_EYES, SMILING_EYES, HURT_EYES]) write(LASH_BAND, tile, () => drawLashes(ctx, 'calm', 2));
  write(MOUTH_BAND, MOODS.length, () => drawMouth(ctx, 'calm', 1));
  write(MOUTH_BAND, MOODS.length + 1, () => drawMouth(ctx, 'calm', 2));
  write(MOUTH_BAND, MOODS.length + 2, () => drawMouth(ctx, 'happy', 1));
  write(MOUTH_BAND, MOODS.length + 3, () => drawMouth(ctx, 'happy', 2));
  write(MOUTH_BAND, ROUNDED_MOUTH, () => ellipse(ctx, 59, 65, 7.2, 9.8, DARK));
  write(MOUTH_BAND, CLOSED_MOUTH, () => curve(ctx, 50, 65, 59, 66, 68, 65, 4));

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'Character expressions';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 4;
  sharedAtlas = texture;
  return texture;
}

export function applyFaceShader(
  material: THREE.MeshLambertMaterial, texture: THREE.Texture, frame?: THREE.IUniform<THREE.Vector4>,
): void {
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  const band = ({ y, left, top, stride }: AtlasBand) => `vec4(${left}.0, ${top}.0, ${y}.0, ${stride}.0)`;
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.uniforms.characterFaceAtlas = { value: texture };
    shader.uniforms.characterFaceRect = { value: FACE_RECT };
    shader.uniforms.characterPupilColor = { value: PUPIL_COLOR };
    if (frame) shader.uniforms.characterFaceFrame = frame;
    const frameDeclaration = frame ? 'uniform vec4 characterFaceFrame;' : 'attribute vec4 characterFaceFrame;';
    shader.vertexShader = `${frameDeclaration}
varying vec2 vCharacterFaceUv;
flat varying vec4 vCharacterFaceFrame;
` + shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
vCharacterFaceUv = uv;
vCharacterFaceFrame = characterFaceFrame;`);
    shader.fragmentShader = `
uniform sampler2D characterFaceAtlas;
uniform vec4 characterFaceRect;
uniform vec3 characterPupilColor;
varying vec2 vCharacterFaceUv;
flat varying vec4 vCharacterFaceFrame;
const vec2 faceAtlasSize = vec2(${ATLAS_WIDTH}.0, ${ATLAS_HEIGHT}.0);

vec4 sampleCharacterFace(vec2 facePixel, vec2 dx, vec2 dy, float index, vec4 band, float columns) {
  float safeIndex = floor(index + 0.5);
  float row = floor((safeIndex + 0.5) / columns);
  float col = floor(safeIndex - row * columns + 0.5);
  vec2 tile = vec2(col * faceAtlasSize.x / columns + ${PADDING_X}.5,
    band.z + row * band.w + ${PADDING_Y}.5);
  return textureGrad(characterFaceAtlas, (tile + facePixel - band.xy) / faceAtlasSize, dx, dy);
}

vec3 blendCharacterFace(vec3 color, vec4 layer) {
  return mix(color, layer.rgb, layer.a);
}

vec4 drawCharacterPupil(vec4 layer, vec2 pixel, float eye, float gaze) {
  if (eye >= ${CLOSED_EYES}.0 || layer.r < 0.08) return layer;
  float side = pixel.x < 59.0 ? -1.0 : 1.0;
  vec2 local = pixel - vec2(59.0 + side * ${EYE_OFFSET_X.toFixed(1)}, ${EYE_CENTER_Y.toFixed(1)});
  float mood = floor((eye + 0.5) * 0.5);
  bool surprised = mood == ${MOODS.indexOf('surprised')}.0;
  bool focused = mood == ${MOODS.indexOf('focused')}.0;
  bool proud = mood == ${MOODS.indexOf('proud')}.0;
  bool hurt = mood == ${MOODS.indexOf('hurt')}.0;
  if (focused || hurt) {
    float tilt = side * (focused ? -0.22 : 0.20);
    float c = cos(tilt), s = sin(tilt);
    local = mat2(c, -s, s, c) * local;
  }
  float isHalfOpen = floor(eye - mood * 2.0 + 0.5);
  float halfH = (surprised ? ${SURPRISED_HALF_H.toFixed(1)} : focused ? ${FOCUSED_HALF_H.toFixed(1)} : proud ? ${PROUD_HALF_H.toFixed(1)} : ${EYE_HALF_H.toFixed(1)}) * (isHalfOpen > 0.5 ? 0.55 : 1.0);
  float gazeRow = floor((gaze + 0.5) / ${GAZE_STEPS}.0);
  float gazeCol = floor(gaze - gazeRow * ${GAZE_STEPS}.0 + 0.5);
  vec2 look = vec2(gazeCol, gazeRow) - 2.0;
  float pupilHalfW = surprised ? ${SURPRISED_PUPIL_HALF_W.toFixed(1)} : ${PUPIL_HALF_W.toFixed(1)};
  float inset = surprised ? ${SURPRISED_PUPIL_INSET.toFixed(1)} : ${PUPIL_INSET.toFixed(1)};
  local.x -= look.x * 2.2 - side * inset;
  vec2 halfSize = vec2(pupilHalfW, halfH);
  float r = ${PUPIL_CORNER_RADIUS.toFixed(1)};
  vec2 d = abs(local) - (halfSize - r);
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
  float pupil = 1.0 - smoothstep(-0.45, 0.45, dist);
  layer.rgb = mix(layer.rgb, characterPupilColor, pupil * smoothstep(0.08, 0.20, layer.r));
  return layer;
}
` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
vec2 faceUv = (vCharacterFaceUv - characterFaceRect.xy) / characterFaceRect.zw;
vec2 facePixel = faceUv * vec2(${WIDTH - 1}.0, ${HEIGHT - 1}.0);
vec2 faceDxPx = dFdx(facePixel);
vec2 faceDyPx = dFdy(facePixel);
// Clamp mip selection on low-DPR mobile viewports so thin eye outlines and pupils stay sharp.
float maxFaceGrad = max(1e-4, max(length(faceDxPx), length(faceDyPx)));
float baseGradScale = min(1.0, 1.75 / maxFaceGrad);
float detailGradScale = min(1.0, 1.0 / maxFaceGrad);
vec2 baseDx = (faceDxPx * baseGradScale) / faceAtlasSize;
vec2 baseDy = (faceDyPx * baseGradScale) / faceAtlasSize;
vec2 detailDx = (faceDxPx * detailGradScale) / faceAtlasSize;
vec2 detailDy = (faceDyPx * detailGradScale) / faceAtlasSize;
if (all(greaterThanEqual(faceUv, vec2(0.0))) && all(lessThanEqual(faceUv, vec2(1.0)))) {
  bool hasLashes = vCharacterFaceFrame.w > ${(LASH_FLAG - 0.5).toFixed(1)};
  float faceTile = floor(vCharacterFaceFrame.w - (hasLashes ? ${LASH_FLAG}.0 : 0.0) + 0.5);
  bool inEyeRows = facePixel.y >= ${EYE_BAND.top}.0 && facePixel.y <= ${EYE_BAND.top + EYE_BAND.height - 1}.0;
  #ifdef CHARACTER_CLOTHING_OVERLAY
  if (faceTile < ${(SKIN_TILE - 0.5).toFixed(1)})
    diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
      sampleCharacterFace(facePixel, baseDx, baseDy, faceTile, ${band(EXPRESSION_BAND)}, ${COLUMNS}.0));
  #else
  diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
    sampleCharacterFace(facePixel, baseDx, baseDy, faceTile, ${band(BASE_BAND)}, ${COLUMNS}.0));
  #endif
  if (hasLashes && inEyeRows && faceTile < ${(SKIN_TILE - 0.5).toFixed(1)})
    diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb, sampleCharacterFace(facePixel, baseDx, baseDy,
      min(faceTile * 2.0, ${CLOSED_EYES}.0), ${band(LASH_BAND)}, ${COLUMNS}.0));
  if (faceTile > ${(SKIN_TILE - 0.5).toFixed(1)}) {
    float songMotion = floor((vCharacterFaceFrame.y + 0.5) / ${BROW_TILE_COUNT}.0);
    float brow = floor(vCharacterFaceFrame.y - songMotion * ${BROW_TILE_COUNT}.0 + 0.5);
    float eyeCloseStep = floor((songMotion + 0.5) / ${SONG_MOTION_LEVELS}.0);
    float browLift = floor(songMotion - eyeCloseStep * ${SONG_MOTION_LEVELS}.0 + 0.5) / ${SONG_MOTION_STEPS}.0;
    float eyeClose = eyeCloseStep / ${SONG_MOTION_STEPS}.0;
    vec2 browPixel = facePixel + vec2(0.0, browLift * 4.0);
    if (browPixel.y >= ${BROW_BAND.top}.0 && browPixel.y <= ${BROW_BAND.top + BROW_BAND.height - 1}.0)
      diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
        sampleCharacterFace(browPixel, detailDx, detailDy, brow, ${band(BROW_BAND)}, ${COLUMNS}.0));
    if (inEyeRows) {
      float gaze = floor((vCharacterFaceFrame.x + 0.5) / ${EYE_TILE_COUNT}.0);
      float eye = floor(vCharacterFaceFrame.x - gaze * ${EYE_TILE_COUNT}.0 + 0.5);
      vec4 eyeLayer = sampleCharacterFace(facePixel, detailDx, detailDy, eye, ${band(EYE_BAND)}, ${COLUMNS}.0);
      vec3 openEye = blendCharacterFace(diffuseColor.rgb, drawCharacterPupil(eyeLayer, facePixel, eye, gaze));
      if (hasLashes) openEye = blendCharacterFace(openEye,
        sampleCharacterFace(facePixel, detailDx, detailDy, eye, ${band(LASH_BAND)}, ${COLUMNS}.0));
      if (eyeClose > 0.0) {
        vec4 closedLayer = sampleCharacterFace(facePixel, detailDx, detailDy, ${SMILING_EYES}.0, ${band(EYE_BAND)}, ${COLUMNS}.0);
        vec3 closedEye = blendCharacterFace(diffuseColor.rgb, closedLayer);
        if (hasLashes) closedEye = blendCharacterFace(closedEye,
          sampleCharacterFace(facePixel, detailDx, detailDy, ${SMILING_EYES}.0, ${band(LASH_BAND)}, ${COLUMNS}.0));
        openEye = mix(openEye, closedEye, eyeClose);
      }
      diffuseColor.rgb = openEye;
    }
    if (facePixel.y >= ${MOUTH_BAND.top}.0 && facePixel.y <= ${MOUTH_BAND.top + MOUTH_BAND.height - 1}.0 &&
        facePixel.x >= ${MOUTH_BAND.left}.0 && facePixel.x <= ${MOUTH_BAND.left + MOUTH_BAND.width - 1}.0)
      diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
        sampleCharacterFace(facePixel, detailDx, detailDy, vCharacterFaceFrame.z, ${band(MOUTH_BAND)}, ${MOUTH_BAND.columns}.0));
  }
}`);
  };
  material.customProgramCacheKey = () => `${cacheKey}|character-face:${frame ? 'uniform' : 'instance'}`;
  material.needsUpdate = true;
}

export interface FaceRenderData {
  readonly texture: THREE.Texture;
  readonly frame: THREE.IUniform<THREE.Vector4>;
  readonly batchableHook: THREE.Material['onBeforeCompile'];
}

/** One instance per character. The atlas and the rig are shared across characters. */
export class FaceAnimation {
  public action: ActionMood = 'calm';
  /** Shown while nothing else moves the face. */
  public temper: TemperMood = 'calm';
  public asleep = false;
  public idleGlances = false;
  /** Set once with the character's look; picked up on the next face tick. */
  public lashes = false;
  private hurtUntil = 0;
  private readonly phase = Math.random() * 4500;
  private lastTick = -1;
  private detailed = false;
  // X packs the eye tile and gaze. Y packs the brow tile and singing motion. Z selects the mouth.
  // W selects the mood or skin tile, plus LASH_FLAG.
  private readonly frame = new THREE.Vector4(0, 0, 0, 0);
  private lookTarget?: THREE.Vector3;
  private readonly targetPosition = new THREE.Vector3();
  private speech?: {
    mood: SpeakingMood;
    mouth: () => SpeechViseme;
    listener?: THREE.Vector3Like;
    expression?: () => SingingPose;
  };

  public hurt(now: number): void {
    this.hurtUntil = now + 720;
    this.lastTick = -1;
  }

  public setLookTarget(target: THREE.Vector3Like | null, heightOffset = 0): void {
    this.lookTarget = target ? this.targetPosition.set(target.x, target.y + heightOffset, target.z) : undefined;
  }

  public speak(mood: SpeakingMood, mouth: () => SpeechViseme, listener?: THREE.Vector3Like,
    expression?: () => SingingPose): () => void {
    const speech = { mood, mouth, listener, expression };
    this.speech = speech;
    this.lastTick = -1;
    return () => {
      if (this.speech === speech) this.speech = undefined;
      this.lastTick = -1;
    };
  }

  public singingPose(): SingingPose | undefined {
    return this.asleep ? undefined : this.speech?.expression?.();
  }

  public frameAt(now: number, detailed: boolean, head?: THREE.Matrix4): THREE.Vector4 {
    const tick = Math.floor(now / (detailed ? 32 : 200));
    if (this.lastTick === tick && this.detailed === detailed) return this.frame;
    this.lastTick = tick;
    this.detailed = detailed;
    const speech = this.asleep || now < this.hurtUntil ? undefined : this.speech;
    const mood = this.asleep ? 'asleep' : now < this.hurtUntil ? 'hurt' :
      speech?.expression ? 'happy' : this.action !== 'calm' ? this.action :
        speech && speech.mood !== 'calm' ? speech.mood : this.temper;
    const moodIndex = MOODS.indexOf(mood);
    const lashFlag = this.lashes ? LASH_FLAG : 0;
    if (!detailed || this.asleep) return this.frame.set(0, 0, 0, moodIndex + lashFlag);

    const singing = speech?.expression?.();
    const blink = (now + this.phase) % 4200;
    const eyeClose = Math.round((singing?.eyeClose ?? 0) * SONG_MOTION_STEPS);
    const browLift = Math.round((singing?.browLift ?? 0) * SONG_MOTION_STEPS);
    const eyelids = eyeClose > 0 ? 0 : mood === 'hurt' && this.hurtUntil - now > 530 ? 2 :
      blink > 180 ? 0 : blink > 130 || blink < 35 ? 1 : 2;
    const smile = mood === 'happy' || mood === 'proud';
    const eyeMood = singing ? MOODS.indexOf('proud') : moodIndex;
    const eyes = eyelids === 2 ? smile ? SMILING_EYES : mood === 'hurt' ? HURT_EYES : CLOSED_EYES :
      eyeMood * 2 + eyelids;
    const brows = singing ? GENTLE_SONG_BROWS + BROW_TILE_COUNT * (browLift + SONG_MOTION_LEVELS * eyeClose) : moodIndex;
    const target = speech?.listener ?? this.lookTarget;
    let gaze = CENTER_GAZE;
    if (eyelids !== 2) {
      if (head && target) gaze = gazeFromTarget(head, target);
      else if (this.idleGlances && (mood === 'calm' || mood === this.temper)) {
        const time = now + this.phase * 17;
        const withinCycle = time % 5400;
        if (withinCycle < 680) {
          const direction = Math.floor(time / 5400) % 2 === 0 ? -1 : 1;
          const extent = withinCycle < 100 || withinCycle >= 580 ? 1 : 2;
          gaze += direction * extent;
        }
      }
    }
    const shape = speech?.mouth() ?? 'rest';
    const speakingTile = MOODS.length + (speech?.mood === 'happy' || speech?.mood === 'proud' ? 2 : 0);
    const mouth = shape === 'rest' ? moodIndex : shape === 'round' ? ROUNDED_MOUTH :
      shape === 'closed' ? CLOSED_MOUTH : speakingTile + (shape === 'open' ? 1 : 0);
    return this.frame.set(eyes + gaze * EYE_TILE_COUNT, brows, mouth, SKIN_TILE + lashFlag);
  }

  public bind(mesh: THREE.Mesh, material: THREE.MeshLambertMaterial): FaceRenderData | undefined {
    const texture = faceAtlas();
    if (!texture) return;
    const frame = { value: new THREE.Vector4(0, 0, 0, 0) };
    applyFaceShader(material, texture, frame);
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      cameraPosition.setFromMatrixPosition(camera.matrixWorld);
      headPosition.setFromMatrixPosition(mesh.matrixWorld);
      frame.value.copy(this.frameAt(performance.now(), isFaceNear(cameraPosition.distanceToSquared(headPosition)), mesh.matrixWorld));
    };
    return { texture, frame, batchableHook: material.onBeforeCompile };
  }
}

const headPosition = new THREE.Vector3();
const cameraPosition = new THREE.Vector3();
const localTarget = new THREE.Vector3();
const inverseHead = new THREE.Matrix4();

function gazeFromTarget(head: THREE.Matrix4, target: THREE.Vector3Like): number {
  // Rig-space center of the eyes on the face island. Local +Z is forward and +Y is up.
  localTarget.set(target.x, target.y, target.z).applyMatrix4(inverseHead.copy(head).invert());
  localTarget.y -= 0.83;
  localTarget.z -= 0.44;
  const horizontal = Math.hypot(localTarget.x, localTarget.z);
  if (horizontal < 0.15 || localTarget.z < -horizontal * 0.55) return CENTER_GAZE;
  const side = Math.atan2(localTarget.x, Math.max(0.01, localTarget.z));
  const elevation = Math.atan2(-localTarget.y, horizontal);
  const x = Math.round(THREE.MathUtils.clamp(side * 3, -2, 2));
  const y = Math.round(THREE.MathUtils.clamp(elevation * 3, -2, 2));
  return CENTER_GAZE + x + y * GAZE_STEPS;
}

export function isFaceNear(distanceSq: number): boolean {
  return distanceSq < DETAIL_DISTANCE_SQ;
}

import * as THREE from 'three';
import type { SpeechViseme } from '../audio/voices/SpeechViseme';
import type { SingingPose } from '../audio/voices/SingingExpression';

const AWAKE_MOODS = ['calm', 'happy', 'proud', 'focused', 'surprised', 'hurt'] as const;
const MOODS = [...AWAKE_MOODS, 'asleep'] as const;
type FaceMood = typeof MOODS[number];
export type SpeakingMood = Extract<FaceMood, 'calm' | 'happy' | 'proud'>;
export type ActionMood = Extract<FaceMood, 'calm' | 'happy' | 'focused' | 'surprised'>;

// The face island in character.glb, in glTF's top-left UV convention.
const SOURCE_SIZE = 2048;
const FACE_X = 1768;
const FACE_Y = 1538;
const FACE_WIDTH = 238;
const FACE_HEIGHT = 170;
const STRIDE = 128;
const COLUMNS = 4;
const PADDING_X = 5;
const PADDING_Y = 2;
const WIDTH = 118;
const HEIGHT = 84;
const SKIN_TILE = MOODS.length;
const CLOSED_EYES = AWAKE_MOODS.length * 2;
const SMILING_EYES = CLOSED_EYES + 1;
const HURT_EYES = CLOSED_EYES + 2;
const EYE_TILE_COUNT = HURT_EYES + 1;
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
const EYE_BAND = atlasBand(BASE_BAND.end, 20, 42, EYE_TILE_COUNT);
const BROW_BAND = atlasBand(EYE_BAND.end, 5, 22, BROW_TILE_COUNT);
const MOUTH_BAND = atlasBand(BROW_BAND.end, 52, 26, CLOSED_MOUTH + 1, 32, 54, 8);
const ATLAS_WIDTH = COLUMNS * STRIDE;
const ATLAS_HEIGHT = THREE.MathUtils.ceilPowerOfTwo(MOUTH_BAND.end);
const FACE_RECT = new THREE.Vector4(FACE_X, FACE_Y, FACE_WIDTH, FACE_HEIGHT).divideScalar(SOURCE_SIZE);
const DETAIL_DISTANCE_SQ = 12 * 12;
const DARK = '#281b19';
const PUPIL_COLOR = new THREE.Color(DARK);
const PUPIL_RADIUS = 7.3;
const SURPRISED_PUPIL_RADIUS = 5.6;
const PUPIL_HEIGHT_RATIO = 0.64;
const PUPIL_INSET = 4.2;
const atlasByMap = new WeakMap<THREE.Texture, THREE.CanvasTexture>();

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: string): void {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function curve(ctx: CanvasRenderingContext2D, x: number, y: number, midX: number, midY: number, endX: number, endY: number, width: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(midX, midY, endX, endY);
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawBrows(ctx: CanvasRenderingContext2D, mood: FaceMood): void {
  const brow = mood === 'surprised' ? 9 : mood === 'asleep' ? 22 : 15;
  for (const side of [-1, 1]) {
    const x = 59 + side * 22;
    curve(ctx, x + side * 16, brow + (mood === 'hurt' ? 8 : 2), x,
      brow - (mood === 'proud' && side < 0 ? 8 : 2), x - side * 13,
      brow + (mood === 'focused' ? 9 : mood === 'hurt' ? -1 : 3), 4);
  }
}

function drawSingingBrows(ctx: CanvasRenderingContext2D): void {
  for (const side of [-1, 1]) {
    const x = 59 + side * 22;
    curve(ctx, x + side * 14, 21, x, 12, x - side * 12, 18, 3.6);
  }
}

function drawEyes(ctx: CanvasRenderingContext2D, mood: FaceMood, eyes: number, pupils = true): void {
  const focused = mood === 'focused';
  const hurt = mood === 'hurt';
  const surprised = mood === 'surprised';
  const asleep = mood === 'asleep';
  const smile = mood === 'happy' || mood === 'proud';
  const proud = mood === 'proud';

  for (const side of [-1, 1]) {
    const x = 59 + side * 22;
    if (asleep || eyes === 2) {
      curve(ctx, x - 14, 40, x, smile ? 26 : 51, x + 14, 40, 4.1);
    } else {
      const height = (surprised ? 18 : focused || proud ? 12 : 15.5) * (eyes === 1 ? 0.55 : 1);
      const pupil = surprised ? SURPRISED_PUPIL_RADIUS : PUPIL_RADIUS;
      ctx.save();
      ctx.translate(x, 40);
      ctx.rotate(side * (focused ? -0.27 : hurt ? 0.24 : 0));
      ellipse(ctx, 0, 0, 16.3, height, DARK);
      ellipse(ctx, 0, 0, 14.1, Math.max(1, height - 2.1), '#fff1df');
      if (pupils) {
        const pupilX = -side * PUPIL_INSET;
        ellipse(ctx, pupilX, 0, pupil, Math.min(height * PUPIL_HEIGHT_RATIO, height - 2.8), DARK);
      }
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
    if (smile && mouth === 2) ellipse(ctx, 59, 61.7, w - 3.2, 3, '#fff1df');
    if (!surprised && mouth === 2) ellipse(ctx, 59, 70, w * 0.55, 2.8, '#ca7567');
  } else {
    const y = mood === 'asleep' ? 65 : 64;
    const w = smile ? 14 : mood === 'focused' || mood === 'asleep' ? 7 : 10;
    curve(ctx, 59 - w, y, 59, y + (smile ? 12 : mood === 'focused' ? -3 : 4), 59 + w, y - (proud ? 3 : 0), 3.5);
  }
}

function faceAtlas(map: THREE.Texture): THREE.CanvasTexture | null {
  const cached = atlasByMap.get(map);
  if (cached) return cached;
  const image = map.image as CanvasImageSource & { width: number; height: number };
  if (image?.width !== SOURCE_SIZE || image.height !== SOURCE_SIZE) return null;

  const patch = document.createElement('canvas');
  patch.width = WIDTH;
  patch.height = HEIGHT;
  const skin = patch.getContext('2d');
  if (!skin) return null;
  skin.drawImage(image, FACE_X, FACE_Y, FACE_WIDTH, FACE_HEIGHT, 0, 0, WIDTH, HEIGHT);
  const pixels = skin.getImageData(0, 0, WIDTH, HEIGHT);
  // Rebuild the skin between clean rows above the brows and below the original mouth.
  const top = 4 * WIDTH * 4;
  const bottom = (HEIGHT - 4) * WIDTH * 4;
  const topRow = pixels.data.slice(top, top + WIDTH * 4);
  const bottomRow = pixels.data.slice(bottom, bottom + WIDTH * 4);
  for (let y = 0; y < HEIGHT; y++) {
    const t = y / (HEIGHT - 1);
    for (let x = 0; x < WIDTH; x++) {
      const col = x * 4;
      const i = (y * WIDTH + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        pixels.data[i + channel] = THREE.MathUtils.lerp(topRow[col + channel], bottomRow[col + channel], t);
      }
      pixels.data[i + 3] = 255 * Math.min(1, Math.min(x, y, WIDTH - 1 - x, HEIGHT - 1 - y) / 7);
    }
  }
  skin.putImageData(pixels, 0, 0);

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
    write(BASE_BAND, index, () => {
      ctx.drawImage(patch, 0, 0);
      drawBrows(ctx, mood);
      drawEyes(ctx, mood, 0);
      drawMouth(ctx, mood, 0);
    });
    write(BROW_BAND, index, () => drawBrows(ctx, mood));
    write(MOUTH_BAND, index, () => drawMouth(ctx, mood, 0));
    if (mood === 'asleep') return;
    write(EYE_BAND, index * 2, () => drawEyes(ctx, mood, 0, false));
    write(EYE_BAND, index * 2 + 1, () => drawEyes(ctx, mood, 1, false));
  });
  write(BASE_BAND, SKIN_TILE, () => ctx.drawImage(patch, 0, 0));
  write(BROW_BAND, GENTLE_SONG_BROWS, () => drawSingingBrows(ctx));
  write(EYE_BAND, CLOSED_EYES, () => drawEyes(ctx, 'calm', 2));
  write(EYE_BAND, SMILING_EYES, () => drawEyes(ctx, 'happy', 2));
  write(EYE_BAND, HURT_EYES, () => drawEyes(ctx, 'hurt', 2));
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
  atlasByMap.set(map, texture);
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
  vec2 tile = vec2(mod(index, columns) * faceAtlasSize.x / columns + ${PADDING_X}.5,
    band.z + floor(index / columns) * band.w + ${PADDING_Y}.5);
  return textureGrad(characterFaceAtlas, (tile + facePixel - band.xy) / faceAtlasSize, dx, dy);
}

vec3 blendCharacterFace(vec3 color, vec4 layer) {
  return mix(color, layer.rgb, layer.a);
}

vec4 drawCharacterPupil(vec4 layer, vec2 pixel, float eye, float gaze) {
  if (eye >= ${CLOSED_EYES}.0 || layer.r < 0.24) return layer;
  float side = pixel.x < 59.0 ? -1.0 : 1.0;
  vec2 local = pixel - vec2(59.0 + side * 22.0, 40.0);
  float mood = floor(eye * 0.5);
  bool surprised = mood == ${MOODS.indexOf('surprised')}.0;
  bool focused = mood == ${MOODS.indexOf('focused')}.0;
  bool proud = mood == ${MOODS.indexOf('proud')}.0;
  bool hurt = mood == ${MOODS.indexOf('hurt')}.0;
  if (focused || hurt) {
    float tilt = side * (focused ? -0.27 : 0.24);
    float c = cos(tilt), s = sin(tilt);
    local = mat2(c, -s, s, c) * local;
  }
  float height = (surprised ? 18.0 : focused || proud ? 12.0 : 15.5) * (mod(eye, 2.0) == 1.0 ? 0.55 : 1.0);
  vec2 look = vec2(mod(gaze, ${GAZE_STEPS}.0), floor(gaze / ${GAZE_STEPS}.0)) - 2.0;
  local -= look * vec2(1.5, min(1.35, height * 0.10)) - vec2(side * ${PUPIL_INSET}, 0.0);
  vec2 radius = vec2(surprised ? ${SURPRISED_PUPIL_RADIUS} : ${PUPIL_RADIUS}, min(height * ${PUPIL_HEIGHT_RATIO}, height - 2.8));
  float pupil = 1.0 - smoothstep(0.91, 1.04, length(local / radius));
  layer.rgb = mix(layer.rgb, characterPupilColor, pupil * smoothstep(0.24, 0.65, layer.r));
  return layer;
}
` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
vec2 faceUv = (vCharacterFaceUv - characterFaceRect.xy) / characterFaceRect.zw;
vec2 facePixel = faceUv * vec2(${WIDTH - 1}.0, ${HEIGHT - 1}.0);
vec2 faceDx = dFdx(facePixel) / faceAtlasSize;
vec2 faceDy = dFdy(facePixel) / faceAtlasSize;
if (all(greaterThanEqual(faceUv, vec2(0.0))) && all(lessThanEqual(faceUv, vec2(1.0)))) {
  diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
    sampleCharacterFace(facePixel, faceDx, faceDy, vCharacterFaceFrame.w, ${band(BASE_BAND)}, ${COLUMNS}.0));
  if (vCharacterFaceFrame.w == ${SKIN_TILE}.0) {
    float brow = mod(vCharacterFaceFrame.y, ${BROW_TILE_COUNT}.0);
    float songMotion = floor(vCharacterFaceFrame.y / ${BROW_TILE_COUNT}.0);
    float browLift = mod(songMotion, ${SONG_MOTION_LEVELS}.0) / ${SONG_MOTION_STEPS}.0;
    float eyeClose = floor(songMotion / ${SONG_MOTION_LEVELS}.0) / ${SONG_MOTION_STEPS}.0;
    vec2 browPixel = facePixel + vec2(0.0, browLift * 4.0);
    if (browPixel.y >= ${BROW_BAND.top}.0 && browPixel.y <= ${BROW_BAND.top + BROW_BAND.height - 1}.0)
      diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
        sampleCharacterFace(browPixel, faceDx, faceDy, brow, ${band(BROW_BAND)}, ${COLUMNS}.0));
    if (facePixel.y >= ${EYE_BAND.top}.0 && facePixel.y <= ${EYE_BAND.top + EYE_BAND.height - 1}.0) {
      float eye = mod(vCharacterFaceFrame.x, ${EYE_TILE_COUNT}.0);
      float gaze = floor(vCharacterFaceFrame.x / ${EYE_TILE_COUNT}.0);
      vec4 eyeLayer = sampleCharacterFace(facePixel, faceDx, faceDy, eye, ${band(EYE_BAND)}, ${COLUMNS}.0);
      vec3 openEye = blendCharacterFace(diffuseColor.rgb, drawCharacterPupil(eyeLayer, facePixel, eye, gaze));
      if (eyeClose > 0.0) {
        vec4 closedLayer = sampleCharacterFace(facePixel, faceDx, faceDy, ${SMILING_EYES}.0, ${band(EYE_BAND)}, ${COLUMNS}.0);
        vec3 closedEye = blendCharacterFace(diffuseColor.rgb, closedLayer);
        openEye = mix(openEye, closedEye, eyeClose);
      }
      diffuseColor.rgb = openEye;
    }
    if (facePixel.y >= ${MOUTH_BAND.top}.0 && facePixel.y <= ${MOUTH_BAND.top + MOUTH_BAND.height - 1}.0 &&
        facePixel.x >= ${MOUTH_BAND.left}.0 && facePixel.x <= ${MOUTH_BAND.left + MOUTH_BAND.width - 1}.0)
      diffuseColor.rgb = blendCharacterFace(diffuseColor.rgb,
        sampleCharacterFace(facePixel, faceDx, faceDy, vCharacterFaceFrame.z, ${band(MOUTH_BAND)}, ${MOUTH_BAND.columns}.0));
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
  public asleep = false;
  public idleGlances = false;
  private hurtUntil = 0;
  private readonly phase = Math.random() * 4500;
  private lastTick = -1;
  private detailed = false;
  // X packs the eye tile and gaze. Y packs the brow tile and singing motion. Z and W select mouth and skin.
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

  public frameAt(now: number, detailed: boolean, head?: THREE.Matrix4): THREE.Vector4 {
    const tick = Math.floor(now / (detailed ? 32 : 200));
    if (this.lastTick === tick && this.detailed === detailed) return this.frame;
    this.lastTick = tick;
    this.detailed = detailed;
    const speech = this.asleep || now < this.hurtUntil ? undefined : this.speech;
    const mood = this.asleep ? 'asleep' : now < this.hurtUntil ? 'hurt' :
      speech?.expression ? 'happy' : this.action !== 'calm' ? this.action : speech?.mood ?? 'calm';
    const moodIndex = MOODS.indexOf(mood);
    if (!detailed || this.asleep) return this.frame.set(0, 0, 0, moodIndex);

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
      else if (this.idleGlances && mood === 'calm') {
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
    const speakingTile = MOODS.length + (speech?.mood === 'calm' ? 0 : 2);
    const mouth = shape === 'rest' ? moodIndex : shape === 'round' ? ROUNDED_MOUTH :
      shape === 'closed' ? CLOSED_MOUTH : speakingTile + (shape === 'open' ? 1 : 0);
    return this.frame.set(eyes + gaze * EYE_TILE_COUNT, brows, mouth, SKIN_TILE);
  }

  public bind(mesh: THREE.Mesh, material: THREE.MeshLambertMaterial): FaceRenderData | undefined {
    if (!material.map) return;
    const texture = faceAtlas(material.map);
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

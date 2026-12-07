import * as THREE from 'three';

const MOODS = ['calm', 'happy', 'proud', 'focused', 'surprised', 'hurt', 'asleep'] as const;
type FaceMood = typeof MOODS[number];
export type SpeakingMood = Extract<FaceMood, 'calm' | 'happy' | 'proud'>;
export type ActionMood = Extract<FaceMood, 'calm' | 'happy' | 'focused' | 'surprised'>;

// The face island in character.glb, in glTF's top-left UV convention.
const SOURCE_SIZE = 2048;
const FACE_X = 1768;
const FACE_Y = 1538;
const FACE_WIDTH = 238;
const FACE_HEIGHT = 170;
const ATLAS_SIZE = 1024;
const STRIDE = 128;
const PADDING = 5;
const WIDTH = 118;
const HEIGHT = 84;
const COLUMNS = ATLAS_SIZE / STRIDE;
const FACE_RECT = new THREE.Vector4(FACE_X, FACE_Y, FACE_WIDTH, FACE_HEIGHT).divideScalar(SOURCE_SIZE);
const DETAIL_DISTANCE_SQ = 12 * 12;
const DARK = '#281b19';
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

function drawFace(ctx: CanvasRenderingContext2D, mood: FaceMood, eyes: number, mouth: number, look = 0): void {
  ctx.lineCap = 'round';
  ctx.strokeStyle = DARK;
  const focused = mood === 'focused';
  const hurt = mood === 'hurt';
  const surprised = mood === 'surprised';
  const asleep = mood === 'asleep';
  const smile = mood === 'happy' || mood === 'proud';
  const proud = mood === 'proud';

  for (const side of [-1, 1]) {
    const x = 59 + side * 22;
    const outer = x + side * 16;
    const inner = x - side * 13;
    const brow = surprised ? 9 : asleep ? 22 : 15;
    curve(ctx, outer, brow + (hurt ? 8 : 2), x, brow - (proud && side < 0 ? 8 : 2),
      inner, brow + (focused ? 9 : hurt ? -1 : 3), 4);
    if (asleep || eyes === 2) {
      curve(ctx, x - 14, 40, x, smile ? 26 : 51, x + 14, 40, 4.1);
    } else {
      const height = (surprised ? 18 : focused || proud ? 12 : 15.5) * (eyes === 1 ? 0.55 : 1);
      const pupil = surprised ? 7.2 : 9.6;
      ctx.save();
      ctx.translate(x, 40);
      ctx.rotate(side * (focused ? -0.27 : hurt ? 0.24 : 0));
      ellipse(ctx, 0, 0, 16.3, height, DARK);
      ellipse(ctx, 0, 0, 14.1, Math.max(1, height - 2.1), '#fff1df');
      const pupilX = look * 3.4 + side * (surprised ? -1.6 : 0.5);
      ellipse(ctx, pupilX, 0, pupil, Math.min(height * 0.82, height - 2.8), DARK);
      ctx.restore();
    }
    if (smile || hurt) {
      // The cheek marks extend onto the rounded sides of the head.
      ellipse(ctx, 59 + side * 42, 58, 7, 3.1, 'rgba(194,79,67,0.52)');
    }
  }

  if (mouth > 0 || surprised || hurt) {
    const baseWidth = surprised ? 7 : smile ? 15 : hurt ? 11 : 10;
    const w = baseWidth * (mouth === 2 ? 1.25 : mouth === 1 ? 1.15 : 1);
    const h = mouth === 2 ? 11.2 : mouth === 1 ? 6.3 : surprised ? 8.2 : 4.9;
    ellipse(ctx, 59, 65, w, h, DARK);
    if (smile && mouth === 2) ellipse(ctx, 59, 61.7, w - 3.2, 3, '#fff1df');
    if (!surprised && mouth === 2) ellipse(ctx, 59, 70, w * 0.55, 2.8, '#ca7567');
  } else {
    const y = asleep ? 65 : 64;
    const w = smile ? 14 : focused || asleep ? 7 : 10;
    curve(ctx, 59 - w, y, 59, y + (smile ? 12 : focused ? -3 : 4), 59 + w, y - (proud ? 3 : 0), 3.5);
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
  canvas.width = canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const write = (index: number, mood: FaceMood, eyes: number, mouth: number, look = 0) => {
    ctx.save();
    ctx.translate((index % COLUMNS) * STRIDE + PADDING, Math.floor(index / COLUMNS) * STRIDE + PADDING);
    ctx.drawImage(patch, 0, 0);
    drawFace(ctx, mood, eyes, mouth, look);
    ctx.restore();
  };
  let index = 0;
  for (const mood of MOODS) {
    for (let eyes = 0; eyes < 3; eyes++) {
      for (let mouth = 0; mouth < 3; mouth++) write(index++, mood, eyes, mouth);
    }
  }
  // One unused tile at the end of the 8×8 atlas. The other glance uses the same tile mirrored.
  write(index, 'calm', 0, 0, 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = 'Character expressions';
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  atlasByMap.set(map, texture);
  return texture;
}

export function applyFaceShader(
  material: THREE.MeshLambertMaterial, texture: THREE.Texture, frame?: THREE.IUniform<number>,
): void {
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.uniforms.characterFaceAtlas = { value: texture };
    shader.uniforms.characterFaceRect = { value: FACE_RECT };
    if (frame) shader.uniforms.characterFaceFrame = frame;
    const frameDeclaration = frame ? 'uniform float characterFaceFrame;' : 'attribute float characterFaceFrame;';
    shader.vertexShader = `${frameDeclaration}
varying vec2 vCharacterFaceUv;
varying float vCharacterFaceFrame;
` + shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
vCharacterFaceUv = uv;
vCharacterFaceFrame = characterFaceFrame;`);
    shader.fragmentShader = `
uniform sampler2D characterFaceAtlas;
uniform vec4 characterFaceRect;
varying vec2 vCharacterFaceUv;
varying float vCharacterFaceFrame;
` + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
vec2 faceUv = (vCharacterFaceUv - characterFaceRect.xy) / characterFaceRect.zw;
if (all(greaterThanEqual(faceUv, vec2(0.0))) && all(lessThanEqual(faceUv, vec2(1.0)))) {
  float faceFrame = floor(abs(vCharacterFaceFrame) + 0.5);
  if (vCharacterFaceFrame < 0.0) faceUv.x = 1.0 - faceUv.x;
  vec2 tile = vec2(mod(faceFrame, ${COLUMNS}.0), floor(faceFrame / ${COLUMNS}.0));
  vec2 pixels = tile * ${STRIDE}.0 + vec2(${PADDING}.5) + faceUv * vec2(${WIDTH - 1}.0, ${HEIGHT - 1}.0);
  vec4 expression = texture2D(characterFaceAtlas, pixels / ${ATLAS_SIZE}.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, expression.rgb, expression.a);
}`);
  };
  material.customProgramCacheKey = () => `${cacheKey}|character-face:${frame ? 'uniform' : 'instance'}`;
  material.needsUpdate = true;
}

export interface FaceRenderData {
  readonly texture: THREE.Texture;
  readonly frame: THREE.IUniform<number>;
  readonly batchableHook: THREE.Material['onBeforeCompile'];
}

/** One instance per character. The atlas and the rig are shared across characters. */
export class FaceAnimation {
  public action: ActionMood = 'calm';
  public asleep = false;
  private hurtUntil = 0;
  private readonly phase = Math.random() * 4500;
  private lastTick = -1;
  private detailed = false;
  private frame = 0;
  private speech?: { mood: SpeakingMood; mouth: () => number };

  public hurt(now: number): void {
    this.hurtUntil = now + 720;
    this.lastTick = -1;
  }

  public speak(mood: SpeakingMood, mouth: () => number): () => void {
    const speech = { mood, mouth };
    this.speech = speech;
    this.lastTick = -1;
    return () => {
      if (this.speech === speech) this.speech = undefined;
      this.lastTick = -1;
    };
  }

  public frameAt(now: number, detailed: boolean): number {
    const tick = Math.floor(now / (detailed ? 32 : 200));
    if (this.lastTick === tick && this.detailed === detailed) return this.frame;
    this.lastTick = tick;
    this.detailed = detailed;
    const mood = this.asleep ? 'asleep' : now < this.hurtUntil ? 'hurt' : this.speech?.mood ?? this.action;
    const blink = (now + this.phase) % 4200;
    const eyes = this.asleep || (mood === 'hurt' && this.hurtUntil - now > 530) ? 2 :
      !detailed || blink > 180 ? 0 : blink > 130 || blink < 35 ? 1 : 2;
    const mouth = detailed && this.speech?.mood === mood ? this.speech.mouth() : 0;
    const glance = (now + this.phase * 17) % 7100;
    this.frame = mood === 'calm' && eyes === 0 && mouth === 0 && detailed && glance < 450
      ? MOODS.length * 9 * (Math.floor((now + this.phase * 17) / 7100) % 2 === 0 ? 1 : -1)
      : MOODS.indexOf(mood) * 9 + eyes * 3 + mouth;
    return this.frame;
  }

  public bind(mesh: THREE.Mesh, material: THREE.MeshLambertMaterial): FaceRenderData | undefined {
    if (!material.map) return;
    const texture = faceAtlas(material.map);
    if (!texture) return;
    const frame = { value: 0 };
    applyFaceShader(material, texture, frame);
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      cameraPosition.setFromMatrixPosition(camera.matrixWorld);
      headPosition.setFromMatrixPosition(mesh.matrixWorld);
      frame.value = this.frameAt(performance.now(), isFaceNear(cameraPosition.distanceToSquared(headPosition)));
    };
    return { texture, frame, batchableHook: material.onBeforeCompile };
  }
}

const headPosition = new THREE.Vector3();
const cameraPosition = new THREE.Vector3();

export function isFaceNear(distanceSq: number): boolean {
  return distanceSq < DETAIL_DISTANCE_SQ;
}

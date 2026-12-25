import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { BUILDING_PIECES, createPieceMeshGroup, createRoofGeometry, getPieceMeshTemplate } from '../src/building/config/BuildingPiecesConfig';
import { BuildingPieceType, PieceCategory, type HouseRoofKind } from '../src/building/types/BuildingTypes';
import { LAP_SIDING_MATERIAL } from '../src/building/config/DefaultWallMaterials';
import { stairRailing } from '../src/building/config/StairDimensions';
import { glassWithoutDither } from '../src/scene/GlassMatcap';

const tileSize = 128;
const columns = 8;
const houseRoofKinds: HouseRoofKind[] = ['gable', 'hip', 'gambrel', 'mansard'];
const entries = [
  ...Object.values(BUILDING_PIECES).map(({ type, category }) => ({
    id: type,
    view: pieceView(type, category),
    makeModel: () => createPieceMeshGroup(type),
  })),
  ...houseRoofKinds.map((kind) => ({
    id: `house-roof-${kind}`,
    view: new THREE.Vector3(3, 3, 5),
    makeModel: () => createSampleHouseRoof(kind),
  })),
];

function pieceView(type: BuildingPieceType, category: PieceCategory): THREE.Vector3 {
  if (category === PieceCategory.FLOORS) return new THREE.Vector3(3, 4, 5);
  if (category === PieceCategory.WINDOWS || category === PieceCategory.DOORS) return new THREE.Vector3(2, 1.2, 5);
  if (category === PieceCategory.STAIRS || stairRailing(type)) return new THREE.Vector3(4, 3, -5);
  return new THREE.Vector3(3, 2.4, 5);
}

// Convert straight RGB to sRGB, then restore premultiplication before FXAA blends edges and glass.
const displayColorShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: FXAAShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;

    void main() {
      vec4 pixel = texture2D(tDiffuse, vUv);
      vec4 straight = vec4(clamp(pixel.rgb / max(pixel.a, 0.00001), 0.0, 1.0), pixel.a);
      gl_FragColor = sRGBTransferOETF(straight);
      gl_FragColor.rgb *= pixel.a;
    }
  `,
};

function createSampleHouseRoof(kind: HouseRoofKind): THREE.Group {
  const house = new THREE.Group();
  const width = 4;
  const depth = 3.5;
  const wallHeight = 1.15;
  const type = BuildingPieceType.ROOF_GABLE_4X4;
  const roof = createRoofGeometry(type, {
    roofType: kind,
    minX: -width / 2, maxX: width / 2,
    minZ: -depth / 2, maxZ: depth / 2,
    footprint: [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]],
    height: kind === 'gambrel' || kind === 'mansard' ? 1.75 : 1.35,
  });
  const siding = LAP_SIDING_MATERIAL.clone();
  siding.map = LAP_SIDING_MATERIAL.map!.clone();
  siding.map.wrapS = siding.map.wrapT = THREE.RepeatWrapping;
  siding.map.repeat.set(width, wallHeight);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(width, wallHeight, depth), siding);
  walls.position.y = -wallHeight / 2;
  house.add(walls, new THREE.Mesh(roof, getPieceMeshTemplate(type).materials));
  return house;
}

function frameModel(camera: THREE.OrthographicCamera, model: THREE.Object3D, center: THREE.Vector3, view: THREE.Vector3, extent: number): void {
  camera.position.copy(center).addScaledVector(view, 3 * extent / view.length());
  camera.near = extent;
  camera.far = extent * 5;
  camera.lookAt(center);
  camera.updateMatrixWorld();

  const projected = new THREE.Box3();
  const transform = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  model.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    transform.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const positions = mesh.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      projected.expandByPoint(vertex.fromBufferAttribute(positions, i).applyMatrix4(transform));
    }
  });
  const size = projected.getSize(new THREE.Vector3());
  const frame = projected.getCenter(new THREE.Vector3());
  const half = Math.max(size.x, size.y) * 0.58;
  camera.left = frame.x - half;
  camera.right = frame.x + half;
  camera.bottom = frame.y - half;
  camera.top = frame.y + half;
  camera.updateProjectionMatrix();
}

function renderAtlas(): HTMLCanvasElement {
  const atlas = document.createElement('canvas');
  atlas.width = columns * tileSize;
  atlas.height = Math.ceil(entries.length / columns) * tileSize;
  const context = atlas.getContext('2d')!;
  context.imageSmoothingQuality = 'high';

  // FXAA filters RGBA together, so keep the canvas in premultiplied-alpha mode.
  const renderer = new THREE.WebGLRenderer({ alpha: true, premultipliedAlpha: true });
  renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
    throw new Error([gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].filter(Boolean).join('\n'));
  };
  renderer.setClearColor(0x000000, 0);
  const renderSize = tileSize * 4;
  renderer.setSize(renderSize, renderSize);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const outputPass = new ShaderPass(displayColorShader);
  const fxaaPass = new ShaderPass(FXAAShader);
  fxaaPass.uniforms.resolution.value.set(1 / renderSize, 1 / renderSize);
  composer.addPass(renderPass);
  composer.addPass(outputPass);
  composer.addPass(fxaaPass);
  scene.add(new THREE.HemisphereLight(0xfff5e8, 0xaa98a0, 1.05));

  const key = new THREE.DirectionalLight(0xffecd4, 2.3);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0003;
  const rim = new THREE.DirectionalLight(0xd2e0ff, 0.75);
  rim.position.set(1, 2, -3);
  scene.add(key, rim);

  try {
    entries.forEach(({ makeModel, view }, index) => {
      const model = makeModel();
      model.traverse((mesh) => {
        if (!(mesh instanceof THREE.Mesh)) return;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(glassWithoutDither) : glassWithoutDither(mesh.material);
      });
      scene.add(model);
      const bounds = new THREE.Box3().setFromObject(model, true);
      const center = bounds.getCenter(new THREE.Vector3());
      const extent = bounds.getSize(new THREE.Vector3()).length() / 2;
      frameModel(camera, model, center, view, extent);
      key.position.copy(center).add(new THREE.Vector3(-3, 5, 4).setLength(3 * extent));
      key.target.position.copy(center);
      const shadowCamera = key.shadow.camera;
      shadowCamera.left = shadowCamera.bottom = -extent;
      shadowCamera.right = shadowCamera.top = extent;
      shadowCamera.near = extent;
      shadowCamera.far = extent * 5;
      shadowCamera.updateProjectionMatrix();
      key.target.updateMatrixWorld();
      key.shadow.normalBias = extent * 0.006;

      composer.render();
      context.drawImage(renderer.domElement, (index % columns) * tileSize, Math.floor(index / columns) * tileSize, tileSize, tileSize);
      model.removeFromParent();
    });
  } finally {
    key.shadow.dispose();
    fxaaPass.dispose();
    outputPass.dispose();
    composer.dispose();
    renderer.dispose();
  }
  return atlas;
}

const status = document.querySelector<HTMLParagraphElement>('#status')!;
try {
  const canvas = renderAtlas();
  status.after(canvas);
  const atlas = document.querySelector<HTMLAnchorElement>('#atlas')!;
  atlas.href = canvas.toDataURL('image/png');
  atlas.hidden = false;
  const manifest = document.querySelector<HTMLAnchorElement>('#manifest')!;
  const data = { tileSize, columns, pieces: entries.map(({ id }) => id) };
  manifest.href = `data:application/json,${encodeURIComponent(JSON.stringify(data, null, 2) + '\n')}`;
  manifest.hidden = false;
  status.textContent = 'Save the PNG to art/src/building and the manifest to src/building, then run python tools/pack-images.py building-previews.';
} catch (error) {
  status.textContent = String(error);
  throw error;
}

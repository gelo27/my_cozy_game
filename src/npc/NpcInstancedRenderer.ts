import * as THREE from 'three';
import type { CharacterModel } from '../character/CharacterModel';
import { applyClothingShader, CLOTHING_OVERLAY } from '../character/CharacterClothing';
import { applyHairShader, HAIR_OVERLAY, HAIR_TAIL_BEND } from '../character/CharacterHair';
import { HAIR_TAIL_OFFSETS, hasHairTail, type HairTail } from '../character/HairTail';
import { applyFaceShader, isFaceNear, type FaceAnimation } from '../character/FaceAnimation';
import type { NpcAtlasRegion, NpcRenderPart } from '../character/NpcAppearance';
import type { WorkerNPC } from './WorkerNPC';

const IDENTITY_UV = new THREE.Vector4(0, 0, 1, 1);
const ZERO = new THREE.Vector3();
/** Beyond this distance (m) a visible NPC's ponytail is not simulated and hangs at rest. */
const TAIL_LOD_DISTANCE_SQ = 25 * 25;

class NpcMeshBatch {
  private readonly material: THREE.MeshLambertMaterial;
  private readonly usesSkin: boolean;
  private readonly usesTail: boolean;
  private tailActive = false;
  public mesh: THREE.InstancedMesh;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly geometry: THREE.BufferGeometry,
    source: THREE.MeshLambertMaterial,
    private readonly map: THREE.Texture | null,
    private readonly usesAtlas: boolean,
    private readonly faceTexture: THREE.Texture | undefined,
    capacity: number,
  ) {
    this.material = source.clone();
    this.usesSkin = !!source.defines?.[HAIR_OVERLAY];
    this.material.color.setHex(0xffffff);
    this.material.map = map;
    if (usesAtlas) {
      this.material.onBeforeCompile = (shader) => {
        shader.vertexShader = 'attribute vec4 npcAtlasRegion;\n' + shader.vertexShader.replace(
          '#include <uv_vertex>',
          '#include <uv_vertex>\nvMapUv = vMapUv * npcAtlasRegion.zw + npcAtlasRegion.xy;',
        );
      };
    }
    if (faceTexture) applyFaceShader(this.material, faceTexture);
    if (source.defines?.[CLOTHING_OVERLAY]) {
      this.material.defines = { ...this.material.defines, [CLOTHING_OVERLAY]: 1 };
      applyClothingShader(this.material);
    }
    this.usesTail = this.usesSkin && hasHairTail(this.geometry);
    if (this.usesSkin) {
      const defines = { ...this.material.defines };
      if (this.usesTail) defines[HAIR_TAIL_BEND] = 1; else delete defines[HAIR_TAIL_BEND];
      this.material.defines = defines;
      applyHairShader(this.material);
    }
    this.mesh = this.createMesh(capacity);
  }

  public matches(source: THREE.MeshLambertMaterial, map: THREE.Texture | null, usesAtlas: boolean,
    faceTexture: THREE.Texture | undefined): boolean {
    const material = this.material;
    return this.map === map && this.usesAtlas === usesAtlas && this.faceTexture === faceTexture &&
      material.defines?.[CLOTHING_OVERLAY] === source.defines?.[CLOTHING_OVERLAY] &&
      this.usesSkin === !!source.defines?.[HAIR_OVERLAY] &&
      material.side === source.side && material.vertexColors === source.vertexColors &&
      material.alphaTest === source.alphaTest && material.fog === source.fog &&
      material.alphaToCoverage === source.alphaToCoverage && material.toneMapped === source.toneMapped;
  }

  public append(matrix: THREE.Matrix4, color: THREE.Color, atlas: NpcAtlasRegion | undefined, faceFrame: THREE.Vector4 | undefined,
    skin: THREE.Color | undefined, tail: HairTail | undefined): void {
    const index = this.mesh.count;
    if (index === this.mesh.instanceMatrix.count) this.grow();
    this.mesh.setMatrixAt(index, matrix);
    this.mesh.setColorAt(index, color);
    if (this.usesAtlas) {
      const uv = atlas?.uv ?? IDENTITY_UV;
      this.mesh.geometry.getAttribute('npcAtlasRegion').setXYZW(index, uv.x, uv.y, uv.z, uv.w);
    }
    if (faceFrame) {
      this.mesh.geometry.getAttribute('characterFaceFrame').setXYZW(index, faceFrame.x, faceFrame.y, faceFrame.z, faceFrame.w);
    }
    if (this.usesSkin) {
      const { r, g, b } = skin ?? color;
      this.mesh.geometry.getAttribute('characterSkin').setXYZ(index, r, g, b);
      if (this.usesTail) {
        if (tail?.enabled) this.tailActive = true;
        for (let i = 0; i < HAIR_TAIL_OFFSETS; i++) {
          const offset = tail?.enabled ? tail.offsets[i] : ZERO;
          this.mesh.geometry.getAttribute(`hairTail${i}`).setXYZ(index, offset.x, offset.y, offset.z);
        }
      }
    }
    this.mesh.count++;
  }

  public flush(camera: THREE.Camera): void {
    const { mesh } = this;
    mesh.visible = mesh.count > 0;
    if (!mesh.visible) return;
    mesh.layers.mask = camera.layers.mask;
    this.upload(mesh.instanceMatrix, mesh.count);
    if (mesh.instanceColor) this.upload(mesh.instanceColor, mesh.count);
    if (this.usesAtlas) this.upload(mesh.geometry.getAttribute('npcAtlasRegion') as THREE.InstancedBufferAttribute, mesh.count);
    if (this.faceTexture) this.upload(mesh.geometry.getAttribute('characterFaceFrame') as THREE.InstancedBufferAttribute, mesh.count);
    if (this.usesSkin) {
      this.upload(mesh.geometry.getAttribute('characterSkin') as THREE.InstancedBufferAttribute, mesh.count);
      // Only batches of tail styles carry non-zero bend data, so the rest skip the upload.
      if (this.usesTail && this.tailActive) {
        for (let i = 0; i < HAIR_TAIL_OFFSETS; i++) {
          this.upload(mesh.geometry.getAttribute(`hairTail${i}`) as THREE.InstancedBufferAttribute, mesh.count);
        }
        this.tailActive = false;
      }
    }
  }

  public dispose(): void {
    this.disposeMesh(this.mesh);
    this.material.dispose();
  }

  private upload(attribute: THREE.BufferAttribute, count: number): void {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }

  private createMesh(capacity: number): THREE.InstancedMesh {
    const geometry = this.usesAtlas || this.faceTexture || this.usesSkin ? this.geometry.clone() : this.geometry;
    if (this.usesAtlas) geometry.setAttribute('npcAtlasRegion', new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 4), 4,
    ).setUsage(THREE.DynamicDrawUsage));
    if (this.faceTexture) geometry.setAttribute('characterFaceFrame', new THREE.InstancedBufferAttribute(
      new Uint16Array(capacity * 4), 4,
    ).setUsage(THREE.DynamicDrawUsage));
    if (this.usesSkin) {
      geometry.setAttribute('characterSkin', new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * 3), 3,
      ).setUsage(THREE.DynamicDrawUsage));
      if (this.usesTail) for (let i = 0; i < HAIR_TAIL_OFFSETS; i++) geometry.setAttribute(`hairTail${i}`, new THREE.InstancedBufferAttribute(
        new Float32Array(capacity * 3), 3,
      ).setUsage(THREE.DynamicDrawUsage));
    }
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    mesh.name = 'NPC instances';
    mesh.count = 0;
    mesh.visible = false;
    // Instance matrices are already in world space and culled individually.
    mesh.frustumCulled = false;
    mesh.raycast = () => {}; // The original meshes remain available for picking.
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    this.scene.add(mesh);
    return mesh;
  }

  private grow(): void {
    const old = this.mesh;
    this.mesh = this.createMesh(old.instanceMatrix.count * 2);
    this.mesh.count = old.count;
    this.mesh.instanceMatrix.array.set(old.instanceMatrix.array);
    this.mesh.instanceColor!.array.set(old.instanceColor!.array);
    if (this.usesAtlas) this.mesh.geometry.getAttribute('npcAtlasRegion').array.set(
      old.geometry.getAttribute('npcAtlasRegion').array,
    );
    if (this.faceTexture) this.mesh.geometry.getAttribute('characterFaceFrame').array.set(
      old.geometry.getAttribute('characterFaceFrame').array,
    );
    if (this.usesSkin) {
      this.mesh.geometry.getAttribute('characterSkin').array.set(old.geometry.getAttribute('characterSkin').array);
      if (this.usesTail) for (let i = 0; i < HAIR_TAIL_OFFSETS; i++) {
        this.mesh.geometry.getAttribute(`hairTail${i}`).array.set(old.geometry.getAttribute(`hairTail${i}`).array);
      }
    }
    this.disposeMesh(old);
  }

  private disposeMesh(mesh: THREE.InstancedMesh): void {
    mesh.removeFromParent();
    mesh.dispose();
    if (this.usesAtlas || this.faceTexture || this.usesSkin) mesh.geometry.dispose();
  }
}

/** Batches rigid parts after Three has updated the animated rig's world matrices. */
export class NpcInstancedRenderer {
  private readonly batches = new Map<THREE.BufferGeometry, NpcMeshBatch[]>();
  private readonly hidden = new Map<THREE.Mesh, number>();
  private readonly distanceHidden: THREE.Object3D[] = [];
  private readonly cameraPosition = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly viewProjection = new THREE.Matrix4();
  private readonly bounds = new THREE.Sphere();
  private readonly scratch = new THREE.Vector3();
  private renderDepth = 0;
  private frameTime = 0;

  constructor(private readonly scene: THREE.Scene, private readonly capacity: number) {}

  public prepare(camera: THREE.Camera, companion: CharacterModel | undefined,
    workers: readonly Pick<WorkerNPC, 'model' | 'renderLabels'>[] = [], workerDistanceSq = Infinity): void {
    if (this.renderDepth++ > 0) return;
    this.frameTime = performance.now();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection, camera.coordinateSystem, camera.reversedDepth);
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    for (const groups of this.batches.values()) for (const group of groups) group.mesh.count = 0;
    if (companion) this.appendModel(companion, camera);
    for (const worker of workers) {
      if (worker.model.group.position.distanceToSquared(this.cameraPosition) <= workerDistanceSq) {
        this.appendModel(worker.model, camera);
      } else {
        this.hideForDistance(worker.model.group);
        for (const label of worker.renderLabels) this.hideForDistance(label);
      }
    }
    for (const groups of this.batches.values()) for (const group of groups) group.flush(camera);
  }

  public finish(): void {
    if (this.renderDepth === 0 || --this.renderDepth > 0) return;
    this.restoreSourceMeshes();
  }

  public dispose(): void {
    this.restoreSourceMeshes();
    for (const groups of this.batches.values()) for (const group of groups) group.dispose();
    this.batches.clear();
    this.renderDepth = 0;
  }

  private restoreSourceMeshes(): void {
    for (const [mesh, mask] of this.hidden) mesh.layers.mask = mask;
    this.hidden.clear();
    for (const object of this.distanceHidden) object.visible = true;
    this.distanceHidden.length = 0;
  }

  private hideForDistance(object: THREE.Object3D): void {
    if (!object.visible) return;
    this.distanceHidden.push(object);
    object.visible = false;
  }

  private appendModel(model: CharacterModel, camera: THREE.Camera): void {
    if (!model.group.visible) return;
    const detailed = isFaceNear(model.group.position.distanceToSquared(this.cameraPosition));
    for (const part of model.npcRenderParts) this.appendPart(part, camera, model.faceAnimation, detailed);
  }

  private appendPart({ mesh, atlas, face, skin, tail, batchableHook }: NpcRenderPart, camera: THREE.Camera, animation: FaceAnimation, detailed: boolean): void {
    if (!mesh.layers.test(camera.layers) || !this.isVisibleInScene(mesh)) return;
    const material = mesh.material;
    if (!(material instanceof THREE.MeshLambertMaterial) || !material.visible || material.transparent ||
      material.opacity !== 1 || material.blending !== THREE.NormalBlending ||
      !material.depthTest || !material.depthWrite || material.depthFunc !== THREE.LessEqualDepth || !material.colorWrite ||
      material.wireframe || material.polygonOffset || material.stencilWrite || material.clippingPlanes?.length ||
      material.lightMap || material.aoMap || material.specularMap || material.emissiveMap || material.alphaMap ||
      material.bumpMap || material.normalMap || material.displacementMap || material.envMap ||
      material.emissive.r || material.emissive.g || material.emissive.b ||
      material.onBeforeCompile !== (batchableHook ?? face?.batchableHook ?? THREE.Material.prototype.onBeforeCompile) ||
      mesh.castShadow || mesh.receiveShadow || mesh.renderOrder !== 0 ||
      (mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as THREE.InstancedMesh).isInstancedMesh ||
      mesh.morphTargetInfluences || mesh.matrixWorld.determinant() <= 0) return;

    const { geometry } = mesh;
    if (mesh.frustumCulled) {
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      if (geometry.boundingSphere && !this.frustum.intersectsSphere(this.bounds.copy(geometry.boundingSphere).applyMatrix4(mesh.matrixWorld))) {
        this.hideSource(mesh);
        return;
      }
    }

    if (tail?.enabled) {
      if (this.scratch.setFromMatrixPosition(mesh.matrixWorld).distanceToSquared(this.cameraPosition) > TAIL_LOD_DISTANCE_SQ) {
        tail.sleep();
      } else {
        tail.step(mesh.matrixWorld, this.frameTime);
      }
    }
    const activeAtlas = material.defines?.[CLOTHING_OVERLAY] ? undefined : atlas;
    const map = activeAtlas?.texture ?? material.map;
    let groups = this.batches.get(geometry);
    if (!groups) this.batches.set(geometry, groups = []);
    let batch = groups.find((group) => group.matches(material, map, !!activeAtlas, face?.texture));
    if (!batch) {
      batch = new NpcMeshBatch(this.scene, geometry, material, map, !!activeAtlas, face?.texture, this.capacity);
      groups.push(batch);
    }
    batch.append(mesh.matrixWorld, material.color, activeAtlas, face ? animation.frameAt(this.frameTime, detailed, mesh.matrixWorld) : undefined, skin, tail);
    this.hideSource(mesh);
  }

  private hideSource(mesh: THREE.Mesh): void {
    // Layer masking skips this draw without suppressing child meshes mounted on it.
    this.hidden.set(mesh, mesh.layers.mask);
    mesh.layers.mask = 0;
  }

  private isVisibleInScene(mesh: THREE.Mesh): boolean {
    for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
      if (!node.visible) return false;
      if (node === this.scene) return true;
    }
    return false;
  }
}

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MovingSearchlight } from '../world/NightLighting';
import { withSnowCover } from '../world/SnowCover';
import shipUrl from './assets/cargo_ship.glb?url';

/** Half the beam over the tyre fenders and half the hull length (forward = +Z, origin at the waterline). */
export const SHIP_HALF_WIDTH = 2.65;
export const SHIP_HALF_LENGTH = 7;
/** Below the waterline (m). */
export const SHIP_DRAUGHT = 1;

const PARTS = ['hull', 'boom', 'propeller', 'searchlight'] as const;
export type CargoShipAsset = Record<(typeof PARTS)[number], THREE.Mesh<THREE.BufferGeometry, THREE.Material>>;

export function disposeCargoShipAsset(asset: CargoShipAsset): void {
  for (const name of PARTS) asset[name].geometry.dispose();
}

export async function loadCargoShipAsset(signal: AbortSignal): Promise<CargoShipAsset> {
  const response = await fetch(shipUrl, { signal });
  if (!response.ok) throw new Error(`Could not load the cargo ship model (${response.status})`);
  const bytes = await response.arrayBuffer();
  signal.throwIfAborted();
  const { scene } = await new GLTFLoader().parseAsync(bytes, '');
  signal.throwIfAborted();
  const asset = {} as CargoShipAsset;
  for (const name of PARTS) {
    const mesh = scene.getObjectByName(`CargoShip_${name}`) as CargoShipAsset[typeof name] | undefined;
    if (!mesh?.isMesh) throw new Error(`The cargo ship model has no "${name}" mesh`);
    mesh.material.dispose();
    asset[name] = mesh;
  }
  return asset;
}

const CRATE = 0.56;
const DECK_Y = 0.62;
const CRATE_COLUMNS = [-0.31, 0.31, -0.93, 0.93];
const CRATE_ROWS = 5;
/** Crates that fit on the deck, in two layers. */
export const SHIP_CRATES = CRATE_COLUMNS.length * CRATE_ROWS * 2;

/** The boom turns about the mast; its hook hangs here (boom space, measured from the mast). */
const MAST_Z = 4.35;
const HOOK = new THREE.Vector3(0, 3.22, -3.67);
const SWING = 1.35;
const SWING_SECONDS = 2.6;
/** The searchlight's beam meets the water well ahead of the bow. */
const BEAM_SLOPE = -0.24;

/** How strongly each vertex shines at night: lamp glass fully, the windows a little less, paint not at all. */
function addGlow(geometry: THREE.BufferGeometry, windows: boolean): void {
  const color = geometry.getAttribute('color');
  const position = geometry.getAttribute('position');
  const glow = new Float32Array(color.count);
  for (let i = 0; i < color.count; i++) {
    const r = color.getX(i), g = color.getY(i), b = color.getZ(i);
    if (r > 0.95 && g > 0.6) glow[i] = 1;
    // Blue glass on the wheelhouse only (the hull is navy)
    else if (windows && position.getY(i) > 1.7 && position.getZ(i) < -2.5 && b > r * 1.6 && b > g * 1.1 && b > 0.2) glow[i] = 0.75;
  }
  geometry.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
}

/** Front of the lamp glass (the lit vertices), in the mesh's own space. */
function lensFront(geometry: THREE.BufferGeometry): THREE.Vector3 {
  const position = geometry.getAttribute('position');
  const glow = geometry.getAttribute('aGlow');
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) if (glow.getX(i) === 1) box.expandByPoint(p.fromBufferAttribute(position, i));
  if (box.isEmpty()) throw new Error('The cargo ship searchlight has no lens');
  return box.getCenter(new THREE.Vector3()).setZ(box.max.z);
}

function createCrateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    g.deleteAttribute('uv');
    const c = new THREE.Color(hex);
    const colors = new Float32Array(g.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  };
  const half = CRATE / 2, slat = 0.07, e = half - slat / 2;
  add(CRATE - 0.05, CRATE - 0.05, CRATE - 0.05, 0, half, 0, 0xc4935a);
  for (const x of [-e, e]) for (const z of [-e, e]) add(slat, CRATE, slat, x, half, z, 0x8f6236);
  for (const y of [slat / 2, CRATE - slat / 2]) {
    for (const s of [-e, e]) {
      add(CRATE - slat * 2, slat, slat, 0, y, s, 0x9c6d3e);
      add(slat, slat, CRATE - slat * 2, s, y, 0, 0x9c6d3e);
    }
  }
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  merged.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(merged.getAttribute('position').count), 1));
  return merged;
}

/** The coaster: painted hull, a cargo boom that loads the crates, a propeller and lamps that glow at night. */
export class CargoShipModel {
  public readonly group = new THREE.Group();
  /** Rocks on the swell. */
  public readonly body = new THREE.Group();
  public readonly hullGeometry: THREE.BufferGeometry;
  private readonly boom = new THREE.Group();
  private readonly propeller: THREE.Mesh;
  private readonly searchlight: THREE.Mesh;
  private readonly lens: THREE.Vector3;
  private readonly beam: MovingSearchlight = { origin: new THREE.Vector3(), direction: new THREE.Vector3(), strength: 0 };
  private readonly crates: THREE.InstancedMesh;
  private readonly lifted: THREE.Mesh;
  private readonly night = { value: 0 };
  private readonly material: THREE.MeshLambertMaterial;
  /** Progress of the current swing (0..1), or null while the boom rests. */
  private swing: number | null = null;
  private target = 0;

  constructor(private readonly asset: CargoShipAsset) {
    this.group.name = 'CargoShip';
    this.material = withSnowCover(new THREE.MeshLambertMaterial({ vertexColors: true }));
    const patch = this.material.onBeforeCompile;
    this.material.customProgramCacheKey = () => 'cargo-ship';
    this.material.onBeforeCompile = (shader, renderer) => {
      patch.call(this.material, shader, renderer);
      shader.uniforms.uShipNight = this.night;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uShipNight;')
        .replace('#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.76, 0.4) * vGlow * uShipNight;');
    };
    for (const name of PARTS) {
      addGlow(asset[name].geometry, name === 'hull');
      asset[name].material = this.material;
    }
    this.hullGeometry = asset.hull.geometry;
    this.propeller = asset.propeller;
    this.searchlight = asset.searchlight;
    this.lens = lensFront(asset.searchlight.geometry);
    asset.boom.position.z -= MAST_Z;
    this.boom.position.z = MAST_Z;

    const crate = createCrateGeometry();
    this.lifted = new THREE.Mesh(crate, this.material);
    this.lifted.position.copy(HOOK).y -= CRATE;
    this.lifted.visible = false;
    this.boom.add(asset.boom, this.lifted);

    this.crates = new THREE.InstancedMesh(crate, this.material, SHIP_CRATES);
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < SHIP_CRATES; i++) {
      const columns = CRATE_COLUMNS.length;
      const row = Math.floor(i / columns) % CRATE_ROWS;
      const layer = Math.floor(i / (columns * CRATE_ROWS));
      matrix.makeRotationY(Math.sin(i * 12.9) * 0.05)
        .setPosition(CRATE_COLUMNS[i % columns], DECK_Y + layer * CRATE, -1.3 + row * 0.64);
      this.crates.setMatrixAt(i, matrix);
    }
    this.crates.computeBoundingSphere(); // over all slots, before the count drops
    this.crates.count = 0;
    this.body.add(asset.hull, asset.propeller, asset.searchlight, this.boom, this.crates);
    this.group.add(this.body);
  }

  public get shownCrates(): number {
    return this.crates.count;
  }

  /** Crates that should lie on the deck; the boom brings new ones unless `instant`. */
  public setCrates(count: number, instant = false): void {
    this.target = Math.min(SHIP_CRATES, count);
    if (instant || this.target < this.crates.count) this.crates.count = this.target;
    if (instant) {
      this.swing = null;
      this.boom.rotation.y = 0;
      this.lifted.visible = false;
    }
  }

  public animate(dt: number, time: number, speed: number, night: number): void {
    this.night.value = night;
    this.propeller.rotation.z += speed * 2.4 * dt;
    // The lamp sweeps the water ahead at night
    this.searchlight.rotation.y = Math.sin(time * 0.35) * 0.5 * night;
    if (this.swing === null) {
      if (this.crates.count >= this.target) return;
      this.swing = 0;
    }
    this.swing = Math.min(1, this.swing + dt / SWING_SECONDS);
    // Out to the pier empty, back over the deck with a crate
    this.boom.rotation.y = SWING * Math.sin(this.swing * Math.PI) ** 2;
    this.lifted.visible = this.swing > 0.5;
    if (this.swing < 1) return;
    // A big load goes down in a handful of swings
    this.crates.count = Math.min(this.target, this.crates.count + Math.max(1, Math.ceil((this.target - this.crates.count) / 4)));
    this.lifted.visible = false;
    this.swing = null;
  }

  /** The beam for the engine's night lighting; call after the ship has moved. Null by day. */
  public updateSearchlight(night: number): MovingSearchlight | null {
    const strength = THREE.MathUtils.smoothstep(night, 0.12, 0.62);
    if (strength <= 0) return null;
    const { origin, direction } = this.beam;
    this.beam.strength = strength;
    this.searchlight.updateWorldMatrix(true, false);
    direction.set(0, BEAM_SLOPE, 1).transformDirection(this.searchlight.matrixWorld);
    // Just off the glass, so the lamp does not light itself
    origin.copy(this.lens).applyMatrix4(this.searchlight.matrixWorld).addScaledVector(direction, 0.1);
    return this.beam;
  }

  public dispose(): void {
    this.group.removeFromParent();
    this.lifted.geometry.dispose();
    this.crates.dispose();
    this.material.dispose();
    disposeCargoShipAsset(this.asset);
  }
}

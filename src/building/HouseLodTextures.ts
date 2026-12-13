import * as THREE from 'three';
import { injectGarlandFacadeLight } from './GarlandFacadeLight';
import { bindGarlandMask, GARLAND_MASK_GLSL } from './GarlandBulbMask';
import { createRoofSurfaceMaterial, getRoofShingleMaterial, PROCEDURAL_ROOF_MATERIALS, ROOF_STYLES, type RoofStyle } from './ProceduralRoofSystem';
import { BUILDING_MATERIALS, DORMER_GLASS, WINDOW_GLOW_COLOR, WINDOW_GLOW_STEP } from './config/BuildingMaterials';
import { GLASS_NIGHT } from '../scene/GlassMatcap';
import { GLASS_FROST } from '../scene/GlassFrost';
import { isGreenhousePiece, isWindowOrDoorPiece, BuildingPieceType, type BuiltPiece } from './types/BuildingTypes';
import { RECTANGULAR_WINDOW_FRAME } from './config/BuildingConstants';
import { bakeOpeningTile, OPENING_SOLID_ALPHA } from './HouseLodOpeningTile';
import type { WallPaintingSystem } from './WallPaintingSystem';
import { injectShingleWeather } from './RoofSnow';
import { injectWallCornerTrim } from './WallCornerTrim';
import { getHalfTimberGableMaterial, HALF_TIMBER_UV_GLSL, HALF_TIMBER_WALLPAPER_ID } from './textures/HalfTimberTextures';

const SIZE = 32;
export const HOUSE_TILE_INSET = 0.5 / SIZE;
export const HOUSE_GARLAND_TILE = 255;
const OPENING_TYPES = Object.values(BuildingPieceType).filter((type) => !isGreenhousePiece(type) && isWindowOrDoorPiece(type));
const GABLE_WINDOW_GLASS = new THREE.MeshLambertMaterial({ color: DORMER_GLASS.color });

/** Shared downsampled albedo layers use independent mipmaps and repeat without atlas seams. */
export class HouseLodTextures {
  private readonly texture: THREE.DataArrayTexture;
  private readonly context: CanvasRenderingContext2D;
  private readonly materialLayers = new Map<THREE.MeshLambertMaterial, number>();
  private readonly openingLayers = new Map(OPENING_TYPES.map((type, index) => [type, index * 2]));
  private readonly firstOpening: number;
  private readonly firstRoof: number;
  private readonly loaded = new Set<number>();
  private readonly tintSample = new THREE.Color();
  public readonly material: THREE.MeshLambertMaterial;

  constructor(private readonly paint: WallPaintingSystem) {
    const surfaces = new Set([
      ...paint.getWallpapers().filter((wall) => wall.category !== 'floor' && wall.category !== 'ceiling').map((wall) => wall.material),
      BUILDING_MATERIALS.stone,
      PROCEDURAL_ROOF_MATERIALS.gableWall,
      PROCEDURAL_ROOF_MATERIALS.woodTrim,
      GABLE_WINDOW_GLASS,
      getHalfTimberGableMaterial(),
    ]);
    for (const material of surfaces) this.materialLayers.set(material, this.materialLayers.size);
    this.firstRoof = this.materialLayers.size;
    this.firstOpening = this.firstRoof + ROOF_STYLES.length;
    const layerCount = this.firstOpening + OPENING_TYPES.length * 2;
    const data = new Uint8Array(SIZE * SIZE * layerCount * 4);
    this.texture = new THREE.DataArrayTexture(data, SIZE, SIZE, layerCount);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.generateMipmaps = true;
    this.texture.needsUpdate = true;

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    this.context = canvas.getContext('2d', { willReadFrequently: true })!;

    const layers = { value: this.texture };
    const timberWall = paint.getAllMaterials()[paint.getMaterialIndex(HALF_TIMBER_WALLPAPER_ID)] as THREE.MeshLambertMaterial;
    const timberLayers = { value: new THREE.Vector2(
      this.materialLayers.get(timberWall) ?? -1,
      this.materialLayers.get(getHalfTimberGableMaterial()) ?? -1,
    ) };
    const firstOpening = this.firstOpening.toFixed(1);
    const solidAlpha = (OPENING_SOLID_ALPHA / 255).toFixed(8);
    const glowColor = { value: WINDOW_GLOW_COLOR.clone().multiplyScalar(WINDOW_GLOW_STEP) };
    // Every shell surface is exterior. Its simplified wall planes can intersect the indoor mask.
    this.material = createRoofSurfaceMaterial({ side: THREE.DoubleSide });
    this.material.name = 'HouseLOD1Textures';
    this.material.onBeforeCompile = function (shader, renderer) {
      THREE.Material.prototype.onBeforeCompile.call(this, shader, renderer);
      injectShingleWeather(shader);
      injectGarlandFacadeLight(shader);
      injectWallCornerTrim(shader);
      bindGarlandMask(shader.uniforms);
      shader.uniforms.houseTextures = layers;
      shader.uniforms.houseTimberLayers = timberLayers;
      shader.uniforms.houseGlassNight = GLASS_NIGHT;
      shader.uniforms.houseGlassFrost = GLASS_FROST;
      shader.uniforms.houseGlowColor = glowColor;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
attribute float houseTile;
attribute float houseGlow;
attribute float houseGlassShelter;
flat varying float vHouseTile;
flat varying float vHouseGlow;
flat varying float vHouseGlassShelter;
varying vec2 vHouseUv;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
vHouseTile = houseTile;
vHouseGlow = houseGlow;
vHouseGlassShelter = houseGlassShelter;
vHouseUv = uv;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
uniform highp sampler2DArray houseTextures;
uniform vec2 houseTimberLayers;
${GARLAND_MASK_GLSL}
${HALF_TIMBER_UV_GLSL}
uniform float houseGlassNight;
uniform float houseGlassFrost;
uniform vec3 houseGlowColor;
flat varying float vHouseTile;
flat varying float vHouseGlow;
flat varying float vHouseGlassShelter;
varying vec2 vHouseUv;`)
        .replace('#include <map_fragment>', `bool garlandTile = vHouseTile == ${HOUSE_GARLAND_TILE.toFixed(1)};
float garlandCoverage = 0.0;
vec4 houseTexel = vec4(1.0, 1.0, 1.0, 0.0);
if (garlandTile) {
  garlandCoverage = garlandBulbCoverage(vHouseUv, length(vViewPosition));
  if (garlandCoverage < 0.16) discard;
} else {
  bool timberGable = vHouseTile == houseTimberLayers.y;
  vec2 tileUv = vHouseUv;
  if (timberGable || vHouseTile == houseTimberLayers.x) {
    tileUv = halfTimberUv(vHouseUv, vViewPosition, timberGable, ${HOUSE_TILE_INSET});
  }
  houseTexel = texture(houseTextures, vec3(tileUv, vHouseTile));
  if (vHouseTile >= ${firstOpening} && houseTexel.a < 0.4 * ${solidAlpha}) discard;
  diffuseColor.rgb *= houseTexel.rgb;
}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
float houseGlass = clamp((houseTexel.a - ${solidAlpha}) / (1.0 - ${solidAlpha}), 0.0, 1.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.68, 0.83, 0.99), houseGlass * houseGlassFrost * 0.12 * (1.0 - vHouseGlassShelter));
totalEmissiveRadiance += houseGlowColor * (houseGlassNight * vHouseGlow * houseGlass);`)
        .replace('#include <opaque_fragment>', `if (garlandTile) {
  outgoingLight = garlandBulbEmission(garlandCoverage);
}
#include <opaque_fragment>`);
    };
    this.material.customProgramCacheKey = () => `house-lod-textures-glow-frost-shelter-corner-trim-timber-${firstOpening}`;
  }

  public get foundation(): number {
    return this.surface(BUILDING_MATERIALS.stone);
  }

  public gableWindow(mat: 1 | 3): number {
    return this.surface(mat === 1 ? PROCEDURAL_ROOF_MATERIALS.woodTrim : GABLE_WINDOW_GLASS);
  }

  public wall(id: string): number {
    const material = this.paint.getAllMaterials()[this.paint.getMaterialIndex(id)] as THREE.MeshLambertMaterial;
    return this.surface(material);
  }

  public surface(material: THREE.MeshLambertMaterial): number {
    const source = this.materialLayers.has(material) ? material : PROCEDURAL_ROOF_MATERIALS.gableWall;
    const layer = this.materialLayers.get(source)!;
    if (!this.loaded.has(layer)) this.writeLayer(layer, this.materialPixels(source));
    return layer;
  }

  public roof(style: RoofStyle): number {
    const layer = this.firstRoof + ROOF_STYLES.indexOf(style);
    if (!this.loaded.has(layer)) this.writeLayer(layer, this.materialPixels(getRoofShingleMaterial(style)));
    return layer;
  }

  public opening(piece: Pick<BuiltPiece, 'type' | 'meshGroup'>, side: 1 | -1): number {
    const frame = piece.meshGroup.getObjectByName(RECTANGULAR_WINDOW_FRAME);
    const exteriorSide = frame?.rotation.y === Math.PI ? -1 : 1;
    const layer = this.firstOpening + this.openingLayers.get(piece.type)! + (side === exteriorSide ? 0 : 1);
    if (!this.loaded.has(layer)) {
      const sources = new Map<THREE.MeshLambertMaterial, Uint8Array>();
      const pixels = bakeOpeningTile(piece, side, SIZE, (material) => {
        let tile = sources.get(material);
        if (!tile) {
          tile = this.materialPixels(material);
          sources.set(material, tile);
        }
        return tile;
      });
      this.writeLayer(layer, pixels);
    }
    return layer;
  }

  public dispose(): void {
    this.material.dispose();
    this.texture.dispose();
  }

  private materialPixels(material: THREE.MeshLambertMaterial): Uint8Array {
    const ctx = this.context;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const image = material.map?.image as CanvasImageSource | undefined;
    if (image) ctx.drawImage(image, 0, 0, SIZE, SIZE);
    const pixels = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const data = new Uint8Array(pixels.length);
    const stride = SIZE * 4;
    for (let y = 0; y < SIZE; y++) {
      const row = pixels.subarray(y * stride, (y + 1) * stride);
      data.set(row, (material.map?.flipY === false ? y : SIZE - 1 - y) * stride);
    }
    const tint = material.color;
    if (tint && (tint.r !== 1 || tint.g !== 1 || tint.b !== 1)) {
      // Match the source shader's linear-space map × tint before storing sRGB texels.
      for (let i = 0; i < data.length; i += 4) {
        const sample = this.tintSample.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace)
          .multiply(tint).convertLinearToSRGB();
        data[i] = Math.round(sample.r * 255);
        data[i + 1] = Math.round(sample.g * 255);
        data[i + 2] = Math.round(sample.b * 255);
      }
    }
    return data;
  }

  private writeLayer(layer: number, pixels: Uint8Array): void {
    this.texture.image.data.set(pixels, layer * SIZE * SIZE * 4);
    this.loaded.add(layer);
    this.texture.addLayerUpdate(layer);
    this.texture.needsUpdate = true;
  }
}

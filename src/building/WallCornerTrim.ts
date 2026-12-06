import type * as THREE from 'three';

export const WALL_CORNER_DISTANCE = 'wallCornerDistance';
export const NO_WALL_CORNER = 1;
export const WALL_CORNER_MIN_TURN = 0.05;

export interface WallCornerEnds {
  start?: number;
  end?: number;
}

export function isLapSiding(finish: string): boolean {
  return finish.startsWith('lap_siding_');
}

/** Distances in metres along the face. Keep them separate so both interpolate across a wall. */
export function wallCornerDistances(x: number, ends?: WallCornerEnds): [number, number] {
  return [
    ends?.start === undefined ? NO_WALL_CORNER : Math.abs(x - ends.start),
    ends?.end === undefined ? NO_WALL_CORNER : Math.abs(x - ends.end),
  ];
}

export function injectWallCornerTrim(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute vec2 ${WALL_CORNER_DISTANCE};
varying vec2 vWallCornerDistance;`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>
vWallCornerDistance = ${WALL_CORNER_DISTANCE};`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vWallCornerDistance;')
    .replace('#include <color_fragment>', `#include <color_fragment>
vec2 trimAA = clamp(fwidth(vWallCornerDistance) * 0.5, 0.0001, 0.05);
vec2 trimFill = 1.0 - smoothstep(vec2(0.12) - trimAA, vec2(0.12) + trimAA, vWallCornerDistance);
vec2 trimPaint = 1.0 - smoothstep(vec2(0.113) - trimAA, vec2(0.113) + trimAA, vWallCornerDistance);
float trimCoverage = max(trimFill.x, trimFill.y);
float trimWhite = max(trimPaint.x, trimPaint.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.67, 0.70), trimCoverage);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.88, 0.90), trimWhite);`);
}

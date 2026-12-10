/** Camera distance in metres. Keep the endpoints exact so shaders can skip whole sample groups. */
export const TEXTURE_SAMPLING_LOD_GLSL = /* glsl */ `
float textureDetailWeight(float metres) {
  return 1.0 - smoothstep(48.0, 80.0, metres);
}
`;

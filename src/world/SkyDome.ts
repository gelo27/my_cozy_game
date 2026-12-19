import * as THREE from 'three';
import { isMobileDevice } from './WorldSettings';
import { NOISE_SIZE, NOISE_TEX_GLSL, noiseTexUniform, sampleSharedNoise } from './NoiseTexture';
import { auroraSettings } from './AuroraSettings';
import { AURORA_HEIGHT, AURORA_VIEW_SPAN, auroraCurtainLookup } from './AuroraCurtains';
import { TWILIGHT_HORIZON_GLSL } from './TwilightFog';

// The sky shader and the flare's single CPU sample use the same drifting cloud field.
const CLOUD = {
  minCover: 0.01, heightOffset: 0.18, scale: 1.5, driftX: 0.01, driftY: 0.0035,
  frequency: 2.07, octaveX: 17.1, octaveY: 9.3, threshold: 0.75, softness: 0.2,
  horizonFade: 0.16, opacityScale: 1.6,
};

export interface SkyParams {
  zenith: THREE.Color;
  horizon: THREE.Color;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunVisibility: number;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  /** 0..1 share of the sky covered by clouds. */
  cover: number;
  day: number;
  night: number;
  flash: number;
  /** 0..1 how much moonlight reaches the clouds (low under thick overcast, rain and storms). */
  moonCloud: number;
  /** 0..1 strength of the rainbow opposite the sun (after a daytime rain), 0 skips it entirely. */
  rainbow: number;
  /** Aurora intensity after weather and night fades; zero skips the shader branch. */
  aurora: number;
  /** 0..1 how low and visible the sun is: an orange disc and a glow along the horizon on its side. */
  sunset: number;
  /** 0..1 visibility of occasional star glints at dusk and in the early evening. */
  eveningGlints: number;
}

/**
 * Procedural sky in a single draw call: gradient, sun, moon, Milky Way, stars and drifting fBm clouds.
 *
 * Drawn first with depth test/write off, so it costs exactly one pass over the visible sky pixels and
 * nothing behind geometry. Smooth noise (clouds, moon craters, rainbow) reads the shared noise
 * texture; stars stay hashed. Cloud octaves drop on mobile.
 */
export class SkyDome {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly cloudOctaves: number;
  private auroraColor = '';
  private auroraAzimuth = -1;
  private glintWait = 0.6 + Math.random() * 0.6;
  private glintTimeLeft = 0;
  private readonly glintLowerRay = new THREE.Vector3();
  private static readonly glintDuration = 1.1;

  constructor(scene: THREE.Scene) {
    const mobile = isMobileDevice();
    this.cloudOctaves = mobile ? 3 : 4;
    this.material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uSunColor: { value: new THREE.Color() },
        uSunVisibility: { value: 1 },
        uCloudLit: { value: new THREE.Color() },
        uCloudShade: { value: new THREE.Color() },
        uCover: { value: 0.3 },
        uDay: { value: 1 },
        uNight: { value: 0 },
        uFlash: { value: 0 },
        uMoonCloud: { value: 1 },
        uRainbow: { value: 0 },
        uAurora: { value: 0 },
        uAuroraColor: { value: new THREE.Color() },
        uAuroraDir: { value: new THREE.Vector2(0, -1) },
        uAuroraPhase: { value: 0 },
        uAuroraProfile: { value: null },
        uMeteorA: { value: new THREE.Vector3(0, 1, 0) },
        uMeteorB: { value: new THREE.Vector3(0, 1, 0) },
        uMeteorT: { value: 0 },
        uMeteorAmp: { value: 0 },
        uGlintDir: { value: new THREE.Vector3(0, 1, 0) },
        uGlintAmp: { value: 0 },
        uTime: { value: 0 },
        uNoiseTex: noiseTexUniform,
        uFlatColor: { value: new THREE.Color() },
        uFlat: { value: 0 },
        uSunset: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        #define CLOUD_OCTAVES ${this.cloudOctaves}
        uniform vec3 uZenith, uHorizon, uSunDir, uMoonDir, uSunColor, uCloudLit, uCloudShade;
        uniform float uSunVisibility;
        uniform float uCover, uDay, uNight, uFlash, uMoonCloud, uTime, uRainbow, uSunset;
        uniform float uAurora, uAuroraPhase;
        uniform vec2 uAuroraDir;
        uniform vec3 uAuroraColor;
        uniform sampler2D uAuroraProfile;
        // Shooting star: path from uMeteorA to uMeteorB (unit dirs), uMeteorT = 0..1 progress
        uniform vec3 uMeteorA, uMeteorB;
        uniform float uMeteorT, uMeteorAmp;
        uniform vec3 uGlintDir;
        uniform float uGlintAmp;
        // Underground / under water: the whole sky turns this colour (the fog's), no sun or clouds
        uniform vec3 uFlatColor;
        uniform float uFlat;
        varying vec3 vDir;

        float hash13(vec3 p3) {
          p3 = fract(p3 * 0.1031);
          p3 += dot(p3, p3.zyx + 31.32);
          return fract((p3.x + p3.y) * p3.z);
        }
        ${NOISE_TEX_GLSL}
        // Smooth value noise: one fetch from the shared noise texture (was four hashes)
        float vnoise(vec2 p) { return texNoise(p); }
        float fbm(vec2 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < CLOUD_OCTAVES; i++) {
            v += a * vnoise(p);
            p = p * ${CLOUD.frequency} + vec2(${CLOUD.octaveX}, ${CLOUD.octaveY});
            a *= 0.5;
          }
          return v;
        }

        float galacticStarDensity(vec3 d) {
          const vec3 pole = vec3(0.515, 0.576, 0.635);
          const vec3 coreDir = vec3(0.558, 0.355, -0.750);
          float latitude = dot(d, pole);
          if (abs(latitude) > 0.24) return 0.0;

          float along = dot(d, coreDir);
          vec2 plane = vec2(along, dot(d, cross(pole, coreDir)));
          vec2 variation = texNoise4(plane * 8.0 + vec2(13.1, 27.4) + latitude * vec2(4.1, 9.6)).rg;
          float width = 0.12 + 0.08 * pow(max(along, 0.0), 5.0);
          float ridge = latitude + (variation.g - 0.5) * 0.07;
          float band = 1.0 - smoothstep(0.015, width, abs(ridge));
          return band * mix(0.24, 1.0, smoothstep(0.18, 0.78, variation.r));
        }

        vec3 aurora(vec3 d) {
          float forward = dot(d.xz, uAuroraDir);
          float across = dot(d.xz, vec2(-uAuroraDir.y, uAuroraDir.x));
          if (forward <= 0.0 || abs(across) > forward * 1.8 || d.y > forward * 1.7) return vec3(0.0);
          vec2 ray = vec2(across, d.y) / forward;
          float phase = uAuroraPhase * 1.5707963;
          float bend = sin(ray.y * 3.1 + ray.x * 2.2 + phase);
          ray.x += bend * (0.023 + 0.046 * ray.y);
          ray.y *= 1.0 + 0.048 * sin(ray.x * 5.0 - phase * 0.5);
          vec2 uv = vec2(0.5 + ray.x / ${(2 * AURORA_VIEW_SPAN).toFixed(2)}, ray.y / ${AURORA_HEIGHT.toFixed(2)});
          vec2 light = textureLod(uAuroraProfile, uv, 0.0).rg;
          float halo = max(0.0, 1.0 - dot(ray * vec2(0.64, 0.72), ray * vec2(0.64, 0.72)));
          vec3 haze = vec3(0.006, 0.043, 0.084) * halo * halo;
          float fade = smoothstep(0.015, 0.14, d.y) * uAurora;
          if (light.g < 0.001) return haze * fade;

          vec4 noise = texNoise4(vec2(ray.x * 13.0 + uAuroraPhase * 0.5, ray.y * 1.8 + uAuroraPhase));
          float luminance = max(max(uAuroraColor.r, uAuroraColor.g), uAuroraColor.b);
          vec3 core = uAuroraColor * 0.80 + luminance * vec3(0.095, 0.06, 0.085);
          vec3 veil = luminance * vec3(0.18, 0.19, 0.32);
          float mist = max(0.0, light.g - light.r * 0.84);
          vec3 glow = core * light.r + veil * mist * (0.97 + 0.06 * noise.g);
          return (glow + haze) * fade;
        }

        // t: 0 = violet (inner edge), 1 = red (outer edge)
        vec3 spectrum(float t) {
          float hue = (1.0 - t) * 0.78;
          return clamp(abs(mod(hue * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
        }

        ${TWILIGHT_HORIZON_GLSL}

        void main() {
          if (uFlat > 0.999) {
            // Fully underground: just the fog colour (skips the clouds and stars), converted the way
            // three's fog lands on the walls: output colour space, no tone mapping
            gl_FragColor = vec4(uFlatColor, 1.0);
            #include <colorspace_fragment>
            return;
          }
          vec3 d = normalize(vDir);
          float h = d.y;

          // Use the same directional tint as the distance fog at the horizon.
          vec3 horizon = uHorizon;
          vec3 col;

          if (uSunset > 0.001) {
            vec2 sxz = normalize(uSunDir.xz);
            horizon = mix(horizon, twilightHorizonTint(d.xz, sxz), uSunset);
            col = mix(horizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
            // Rounding can put the dot product below -1 opposite the sun. Keep pow's base nonnegative.
            float toward = clamp(dot(normalize(d.xz + vec2(1e-4, 0.0)), sxz) * 0.5 + 0.5, 0.0, 1.0);
            float low = exp(-max(h, 0.0) * 5.0);
            float aboveHorizon = smoothstep(0.0, 0.12, h);
            float side = pow(toward, 2.5);
            vec3 glow = mix(vec3(0.9, 0.42, 0.1), vec3(0.8, 0.22, 0.03), low);
            col = mix(col, glow, uSunset * low * side * aboveHorizon);
          } else {
            col = mix(horizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
          }

          // The Milky Way raises the chance of a star in each cell of the same star field.
          if (uNight > 0.01 && h > 0.0) {
            vec3 sp = d * 160.0;
            vec3 cell = floor(sp);
            float hs = hash13(cell);
            const float baseThreshold = 0.975;
            const float extraDensity = 0.22;
            bool backgroundStar = hs > baseThreshold;
            float threshold = baseThreshold;
            if (!backgroundStar && hs > baseThreshold - extraDensity) {
              threshold -= extraDensity * galacticStarDensity(normalize(cell + 0.5));
            }
            if (hs > threshold) {
              vec3 c = cell + 0.5 + (vec3(hash13(cell + 1.7), hash13(cell + 3.1), hash13(cell + 5.9)) - 0.5) * 0.5;
              float star = 1.0 - smoothstep(0.0, 0.42, length(sp - c));
              // Slow, gentle twinkle: each star gets its own rate of 0.4..1.6 rad/s from a separate hash
              float rate = 0.4 + hash13(cell + 7.3) * 1.2;
              float tw = 0.7 + 0.3 * sin(uTime * rate + hs * 90.0);
              vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.9, 0.75), hash13(cell + 9.2));
              float brightness = backgroundStar ? hs : mix(baseThreshold, 1.0, hash13(cell + 14.6));
              col += tint * star * tw * uNight * smoothstep(0.02, 0.3, h) * (0.6 + (brightness - baseThreshold) * 40.0);
            }
          }

          // A brief four-point glint, drawn behind the clouds like the other stars.
          if (uGlintAmp > 0.001 && dot(d, uGlintDir) > 0.99975) {
            vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), uGlintDir));
            vec3 up = cross(uGlintDir, right);
            vec2 offset = vec2(dot(d, right), dot(d, up));
            vec2 p = abs(offset) / (vec2(0.013, 0.016) * mix(0.65, 1.0, uGlintAmp));
            // The square roots curve each side inward between the tips.
            float edge = sqrt(p.x) + sqrt(p.y);
            float glint = 1.0 - smoothstep(0.80, 1.03, edge);
            float glow = 1.0 - smoothstep(0.0, 0.018, length(offset));
            col += vec3(0.88, 0.94, 1.0) * (glint + glow * 0.15) * uGlintAmp * 1.25;
          }

          // Moon: disc with soft craters + cool glow
          float md = dot(d, uMoonDir);
          if (uNight > 0.01) {
            col += vec3(0.55, 0.65, 1.0) * (pow(max(md, 0.0), 300.0) * 0.35 + pow(max(md, 0.0), 16.0) * 0.07) * uNight;
            float disc = smoothstep(0.99945, 0.99962, md);
            if (disc > 0.0) {
              vec3 mu = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0001)));
              vec3 mv = cross(mu, uMoonDir);
              vec2 mp = vec2(dot(d, mu), dot(d, mv)) * 160.0;
              float craters = vnoise(mp * 1.3) * 0.6 + vnoise(mp * 3.1) * 0.4;
              vec3 moonCol = vec3(0.93, 0.94, 1.0) * (0.78 + 0.22 * smoothstep(0.3, 0.7, craters));
              col = mix(col, moonCol, disc * uNight);
            }
          }

          // Shooting star: a short bright streak whose head runs along the path, tail fading out
          // behind it. Drawn before the clouds, so a cloud in front hides it.
          if (uMeteorAmp > 0.001 && h > 0.0) {
            vec3 head = normalize(mix(uMeteorA, uMeteorB, uMeteorT));
            vec3 tail = normalize(mix(uMeteorA, uMeteorB, max(uMeteorT - 0.3, 0.0)));
            vec3 pa = d - tail, ba = head - tail;
            float seg = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
            float dist = length(pa - ba * seg);
            float core = smoothstep(0.0022, 0.0, dist) + smoothstep(0.009, 0.0, dist) * 0.25;
            col += vec3(0.85, 0.92, 1.0) * core * seg * seg * uMeteorAmp * 1.4;
          }

          // Sun: disc + wide warm glow (warmth comes from uSunColor near sunrise/sunset)
          float sd = dot(d, uSunDir);
          float sdp = max(sd, 0.0);
          // At sunset the additive halo would wash out to white, so it gives way to an orange tint
          col += uSunColor * (pow(sdp, 900.0) * 1.5 * (1.0 - uSunset) + (pow(sdp, 64.0) * 0.35 + pow(sdp, 6.0) * 0.12) * (1.0 - uSunset * 0.75)) * uDay;
          // (uDay is only ~0.5 while the sun sits on the horizon, so the sunset parts use their own strength)
          float sunVis = max(uDay, uSunset) * uSunVisibility;
          col = mix(col, vec3(0.8, 0.22, 0.03), clamp(uSunset * (pow(sdp, 900.0) * 1.5 + pow(sdp, 48.0) * 0.9 + pow(sdp, 8.0) * 0.45), 0.0, 1.0) * sunVis);
          // Near the horizon the disc itself turns orange (its light crosses much more air)
          vec3 discCol = mix(vec3(1.0, 0.98, 0.9), vec3(1.0, 0.55, 0.14), uSunset);
          col = mix(col, discCol, smoothstep(0.99955, 0.9997, sd) * sunVis);

          // Clouds: a flat layer projected onto the dome, one fBm per pixel
          float cloudOpacity = 0.0;
          if (h > 0.0 && uCover > ${CLOUD.minCover}) {
            vec2 uv = d.xz / (h + ${CLOUD.heightOffset}) * ${CLOUD.scale} + vec2(uTime * ${CLOUD.driftX}, uTime * ${CLOUD.driftY});
            float n = fbm(uv);
            float thr = (1.0 - uCover) * ${CLOUD.threshold};
            float dens = smoothstep(thr, thr + ${CLOUD.softness}, n);
            dens *= smoothstep(0.0, ${CLOUD.horizonFade}, h);
            // Fake volume: the two largest octaves sampled a step toward the sun. Where density grows
            // toward the sun the pixel sits on the shadowed side of a puff.
            vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.12;
            float n2 = vnoise(uv + toSun) * 0.5 + vnoise((uv + toSun) * ${CLOUD.frequency} + vec2(${CLOUD.octaveX}, ${CLOUD.octaveY})) * 0.25;
            float n1 = vnoise(uv) * 0.5 + vnoise(uv * ${CLOUD.frequency} + vec2(${CLOUD.octaveX}, ${CLOUD.octaveY})) * 0.25;
            float lit = clamp(0.6 - (n2 - n1) * 6.0, 0.0, 1.0);
            vec3 cc = mix(uCloudShade, uCloudLit, lit * (1.0 - smoothstep(0.6, 1.0, dens) * 0.35));
            // Thin edges facing the sun get a silver lining
            cc += uSunColor * pow(sdp, 10.0) * (1.0 - dens) * 0.6 * uDay;
            // Moonlight: clouds near the moon glow cool silver, thin edges brightest
            float mdp = max(md, 0.0);
            float moonGlow = pow(mdp, 14.0) * 0.32 + pow(mdp, 90.0) * 0.55;
            float moonUp = smoothstep(-0.05, 0.12, uMoonDir.y) * (1.0 - uDay) * uMoonCloud;
            cc += vec3(0.62, 0.68, 0.85) * moonGlow * moonUp * (0.35 + (1.0 - dens) * 0.65);
            // Opaque once the cloud has some body, so stars and the moon glow don't shine through;
            // only the thin wispy edges stay see-through
            cloudOpacity = clamp(dens * ${CLOUD.opacityScale}, 0.0, 1.0);
            col = mix(col, cc, cloudOpacity);
          }

          // Add only the part visible through the clouds, skipping solid cover.
          if (uAurora > 0.001 && h > 0.015 && cloudOpacity < 1.0) {
            col += aurora(d) * (1.0 - cloudOpacity);
          }

          // Rainbow: one wide, soft-edged arc around the antisolar point (~39.5-44 deg), violet inside,
          // red outside, with a faint glow inside it. A high sun pushes the arc below the horizon by
          // itself. Skipped while uRainbow is 0.
          if (uRainbow > 0.001 && h > -0.02) {
            float ang = acos(clamp(-dot(d, uSunDir), -1.0, 1.0));
            float t1 = (ang - 0.69) / 0.08;
            // Soft bell across the band instead of hard edges
            float b1 = smoothstep(0.0, 0.4, t1) * smoothstep(1.0, 0.6, t1);
            // Saturate: pull the colours away from their grey so the bands stay distinct
            vec3 sc = spectrum(clamp((t1 - 0.15) / 0.62, 0.0, 1.0));
            sc = clamp(mix(vec3(dot(sc, vec3(0.299, 0.587, 0.114))), sc, 1.9), 0.0, 1.0);
            float inside = smoothstep(0.7, 0.45, ang) * 0.035;
            // Uneven brightness along the arc (seamless: noise over the horizontal direction)
            float broken = 0.6 + 0.4 * vnoise(normalize(d.xz + 1e-4) * 2.2 + vec2(uTime * 0.015, 3.7));
            float fade = smoothstep(-0.02, 0.12, h) * uRainbow;
            // Dim the sky under the band a little, then add the colour: pure adding washes out on a
            // bright blue sky, this keeps red, green and violet readable
            float k = b1 * broken * fade;
            col = col * (1.0 - k * 0.3) + sc * k * 0.5 + vec3(inside) * fade;
          }

          col += vec3(0.75, 0.8, 1.0) * uFlash * 0.55;
          col = mix(horizon, col, smoothstep(-0.04, 0.02, h));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(uFlatColor, 1.0)).rgb, uFlat);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.material);
    this.mesh.name = 'SkyDome';
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = true;
    scene.add(this.mesh);
  }

  public sunCloudOpacity(): number {
    const { uSunDir, uCover, uTime } = this.material.uniforms;
    const { x, y: height, z } = uSunDir.value as THREE.Vector3;
    const cover: number = uCover.value;
    const time: number = uTime.value;
    if (height <= 0 || cover <= CLOUD.minCover) return 0;

    const scale = CLOUD.scale / (height + CLOUD.heightOffset);
    let u = x * scale + time * CLOUD.driftX;
    let v = z * scale + time * CLOUD.driftY;
    let noise = 0;
    let amplitude = 0.5;
    for (let octave = 0; octave < this.cloudOctaves; octave++) {
      noise += amplitude * sampleSharedNoise(u, v);
      u = u * CLOUD.frequency + CLOUD.octaveX;
      v = v * CLOUD.frequency + CLOUD.octaveY;
      amplitude *= 0.5;
    }
    const threshold = (1 - cover) * CLOUD.threshold;
    const { smoothstep } = THREE.MathUtils;
    const density = smoothstep(noise, threshold, threshold + CLOUD.softness) *
      smoothstep(height, 0, CLOUD.horizonFade);
    return Math.min(1, density * CLOUD.opacityScale);
  }

  public update(dt: number, camera: THREE.PerspectiveCamera, p: SkyParams): void {
    this.mesh.position.copy(camera.position);
    const u = this.material.uniforms;
    u.uTime.value += dt;
    u.uZenith.value.copy(p.zenith);
    u.uHorizon.value.copy(p.horizon);
    u.uSunDir.value.copy(p.sunDir);
    u.uMoonDir.value.copy(p.moonDir);
    u.uSunColor.value.copy(p.sunColor);
    u.uSunVisibility.value = p.sunVisibility;
    u.uCloudLit.value.copy(p.cloudLit);
    u.uCloudShade.value.copy(p.cloudShade);
    u.uCover.value = p.cover;
    u.uDay.value = p.day;
    u.uNight.value = p.night;
    u.uFlash.value = p.flash;
    u.uMoonCloud.value = p.moonCloud;
    u.uRainbow.value = p.rainbow;
    u.uAurora.value = p.aurora;
    if (p.aurora > 0.001) {
      u.uAuroraProfile.value = auroraCurtainLookup(auroraSettings.seed);
      u.uAuroraPhase.value = (u.uAuroraPhase.value + dt * auroraSettings.speed * 0.17) % NOISE_SIZE;
      if (this.auroraColor !== auroraSettings.color) {
        this.auroraColor = auroraSettings.color;
        u.uAuroraColor.value.set(this.auroraColor);
      }
      if (this.auroraAzimuth !== auroraSettings.azimuth) {
        this.auroraAzimuth = auroraSettings.azimuth;
        const angle = THREE.MathUtils.degToRad(this.auroraAzimuth);
        u.uAuroraDir.value.set(Math.sin(angle), -Math.cos(angle));
      }
    }
    u.uSunset.value = p.sunset;
    this.updateGlint(dt, p.eveningGlints, camera);
    this.updateMeteor(dt, p);
  }

  /**
   * Blends the whole sky toward one colour (k 0..1): in a cave the far end of a long tunnel shows
   * the fog colour instead of a bright sky with clouds.
   */
  public setFlat(color: THREE.Color, k: number): void {
    const u = this.material.uniforms;
    (u.uFlatColor.value as THREE.Color).copy(color);
    u.uFlat.value = THREE.MathUtils.clamp(k, 0, 1);
  }

  private updateGlint(dt: number, visibility: number, camera: THREE.PerspectiveCamera): void {
    const u = this.material.uniforms;
    u.uGlintAmp.value = 0;
    if (visibility <= 0.01) {
      this.glintTimeLeft = 0;
      return;
    }

    if (this.glintTimeLeft <= 0) {
      this.glintWait -= dt;
      if (this.glintWait > 0) return;
      // Sample the upper part of the view, then keep the chosen direction fixed in the sky.
      camera.updateWorldMatrix(true, false);
      const x = THREE.MathUtils.randFloatSpread(1.4);
      const upperRay = (u.uGlintDir.value as THREE.Vector3).set(x, 0.91, 0)
        .applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      const minElevation = 0.04;
      if (upperRay.y <= minElevation) {
        this.glintWait = 0.25;
        return;
      }
      const lowerRay = this.glintLowerRay.set(x, 0.25, 0)
        .applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      const visibleStart = lowerRay.y >= minElevation ? 0 : (minElevation - lowerRay.y) / (upperRay.y - lowerRay.y);
      upperRay.lerp(lowerRay, (1 - visibleStart) * Math.random()).normalize();
      this.glintWait = 1.4 + Math.random() * 1.7;
      this.glintTimeLeft = SkyDome.glintDuration;
    }

    this.glintTimeLeft = Math.max(0, this.glintTimeLeft - dt);
    const progress = 1 - this.glintTimeLeft / SkyDome.glintDuration;
    const pulse = THREE.MathUtils.smoothstep(progress, 0, 0.25) * (1 - THREE.MathUtils.smoothstep(progress, 0.25, 1));
    u.uGlintAmp.value = pulse * visibility;
  }

  // Shooting stars: only on clear, dark nights; one at a time, every 6..25 s
  private meteorWait = 6 + Math.random() * 12;
  private meteorAge = -1;
  private meteorDur = 1;
  private meteorAmp = 1;

  private updateMeteor(dt: number, p: SkyParams): void {
    const u = this.material.uniforms;
    const clearNight = p.day < 0.08 && p.cover < 0.45 && p.night > 0.35 && p.flash === 0;
    if (this.meteorAge < 0) {
      u.uMeteorAmp.value = 0;
      if (!clearNight) return;
      this.meteorWait -= dt;
      if (this.meteorWait > 0) return;
      this.meteorWait = 6 + Math.random() * 19;
      // Start somewhere high in the sky, then fall mostly downward along a random heading
      const az = Math.random() * Math.PI * 2;
      const el = 0.45 + Math.random() * 0.6;
      const a = (u.uMeteorA.value as THREE.Vector3).set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      const side = SkyDome._tmp.set(-a.z, 0, a.x).normalize();
      const down = SkyDome._tmp2.crossVectors(side, a).normalize(); // tangent pointing toward the horizon
      if (down.y > 0) down.negate();
      const sway = (Math.random() - 0.5) * 1.6;
      const len = 0.25 + Math.random() * 0.25;
      (u.uMeteorB.value as THREE.Vector3).copy(a).addScaledVector(down, len).addScaledVector(side, len * sway).normalize();
      this.meteorAge = 0;
      this.meteorDur = 0.55 + Math.random() * 0.6;
      this.meteorAmp = 0.6 + Math.random() * 0.6;
    }
    this.meteorAge += dt;
    const t = this.meteorAge / this.meteorDur;
    if (t >= 1) {
      this.meteorAge = -1;
      u.uMeteorAmp.value = 0;
      return;
    }
    u.uMeteorT.value = t;
    // Quick flare-up, then burns out; also fades if the night stops being clear
    const env = Math.min(1, t * 6) * (1 - t * t);
    u.uMeteorAmp.value = env * this.meteorAmp * (clearNight ? 1 : 0.3);
  }

  private static readonly _tmp = new THREE.Vector3();
  private static readonly _tmp2 = new THREE.Vector3();
}

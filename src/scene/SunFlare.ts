import * as THREE from 'three';

const MIN_STRENGTH = 0.003;
const OCCLUSION_INTERVAL_MS = 50;

/** A halo and optical ghosts batched into one draw, with an asynchronous depth probe at the sun. */
export class SunFlare {
  private readonly gl: WebGL2RenderingContext;
  private readonly screenSun = new THREE.Vector3();
  private readonly pixelScale = new THREE.Vector2();
  private readonly size = new THREE.Vector2();
  private readonly quad = new THREE.PlaneGeometry(2, 2);
  private readonly elements = new THREE.InstancedBufferGeometry();
  private readonly probe: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly ghosts: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private query: WebGLQuery | null = null;
  private pending = false;
  private sampleIsCurrent = false;
  private unobstructed = false;
  private nextSample = 0;
  private previousFrame = 0;
  private visibility = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    const sharedUniforms = { sunNdc: { value: this.screenSun }, pixelScale: { value: this.pixelScale } };
    this.probe = new THREE.Mesh(this.quad, new THREE.ShaderMaterial({
      uniforms: sharedUniforms,
      vertexShader: /* glsl */ `
        uniform vec3 sunNdc;
        uniform vec2 pixelScale;
        void main() {
          gl_Position = vec4(sunNdc.xy + position.xy * pixelScale * 4.0, 1.0, 1.0);
        }
      `,
      fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }',
      colorWrite: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.NoBlending,
    }));
    this.probe.renderOrder = 10_000;
    this.probe.onBeforeRender = () => {
      if (!this.query || this.gl.isContextLost()) return;
      this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED, this.query);
      this.pending = true;
      this.sampleIsCurrent = true;
    };
    this.probe.onAfterRender = () => {
      if (this.pending) this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED);
      this.probe.visible = false;
    };

    this.elements.setIndex(this.quad.index);
    this.elements.setAttribute('position', this.quad.attributes.position);
    this.elements.setAttribute('uv', this.quad.attributes.uv);
    // Distance along the sun-to-centre axis, radius as a fraction of the short side, ring weight.
    this.elements.setAttribute('shape', new THREE.InstancedBufferAttribute(new Float32Array([
      0.00, 0.20, 0.00,
      0.75, 0.040, 0.27,
      1.16, 0.022, 0.08,
      1.53, 0.088, 0.37,
    ]), 3));
    this.elements.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array([
      0.27, 0.16, 0.09,
      0.15, 0.26, 0.19,
      0.19, 0.23, 0.32,
      0.20, 0.10, 0.19,
    ]), 3));
    this.elements.instanceCount = this.elements.attributes.shape.count;
    this.ghosts = new THREE.Mesh(this.elements, new THREE.ShaderMaterial({
      uniforms: { ...sharedUniforms, radius: { value: 0 }, strength: { value: 0 }, sunColor: { value: new THREE.Color() } },
      vertexShader: /* glsl */ `
        uniform vec3 sunNdc;
        uniform vec2 pixelScale;
        uniform float radius;
        uniform vec3 sunColor;
        attribute vec3 shape, tint;
        varying vec2 disc;
        varying vec3 ghostTint;
        varying float ringWeight;
        void main() {
          disc = uv * 2.0 - 1.0;
          ghostTint = tint * mix(sunColor, vec3(1.0), step(0.01, shape.x) * 0.65);
          ringWeight = shape.z;
          vec2 centre = sunNdc.xy * (1.0 - shape.x);
          gl_Position = vec4(centre + position.xy * pixelScale * (radius * shape.y), 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float strength;
        varying vec2 disc;
        varying vec3 ghostTint;
        varying float ringWeight;
        void main() {
          float r = length(disc);
          float falloff = 1.0 - smoothstep(0.0, 1.0, r);
          float halo = falloff * falloff;
          float ring = 1.0 - smoothstep(0.025, 0.15, abs(r - 0.70));
          float light = halo + ring * ringWeight;
          gl_FragColor = vec4(ghostTint * light * strength, 0.0);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      // Preserve the alpha mask used by the screen-space lighting pass for opaque water.
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    }));
    this.ghosts.renderOrder = this.probe.renderOrder + 1;
    this.probe.frustumCulled = this.ghosts.frustumCulled = false;
    this.probe.visible = this.ghosts.visible = false;
    renderer.domElement.addEventListener('webglcontextrestored', this.resetQuery);
    scene.add(this.probe, this.ghosts);
  }

  update(camera: THREE.PerspectiveCamera, direction: THREE.Vector3, color: THREE.Color, strength: number): void {
    this.probe.visible = this.ghosts.visible = false;
    const gl = this.gl;
    if (gl.isContextLost()) return;

    if (this.pending && gl.getQueryParameter(this.query!, gl.QUERY_RESULT_AVAILABLE)) {
      this.unobstructed = this.sampleIsCurrent && gl.getQueryParameter(this.query!, gl.QUERY_RESULT);
      this.pending = false;
    }
    if (strength <= MIN_STRENGTH) return this.hide();

    camera.updateWorldMatrix(true, false);
    this.screenSun.copy(direction).transformDirection(camera.matrixWorldInverse);
    if (this.screenSun.z >= -0.001) return this.hide();
    this.screenSun.applyMatrix4(camera.projectionMatrix);
    const edge = Math.max(Math.abs(this.screenSun.x), Math.abs(this.screenSun.y));
    strength *= 1 - THREE.MathUtils.smoothstep(edge, 0.80, 0.99);
    if (strength <= MIN_STRENGTH) return this.hide();

    const { x: width, y: height } = this.renderer.getDrawingBufferSize(this.size);
    if (width < 16 || height < 16) return this.hide();
    this.pixelScale.set(2 / width, 2 / height);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.previousFrame) / 1000);
    this.previousFrame = now;
    this.visibility = THREE.MathUtils.damp(this.visibility, Number(this.unobstructed), 22, dt);
    if (!this.pending && now >= this.nextSample) {
      this.query ??= gl.createQuery();
      this.probe.visible = this.query !== null;
      this.nextSample = now + OCCLUSION_INTERVAL_MS;
    }

    const uniforms = this.ghosts.material.uniforms;
    uniforms.radius.value = Math.min(width, height, 1200);
    uniforms.strength.value = strength * this.visibility;
    uniforms.sunColor.value.copy(color);
    this.ghosts.visible = uniforms.strength.value > MIN_STRENGTH;
  }

  private hide(): void {
    this.sampleIsCurrent = this.unobstructed = false;
    this.visibility = 0;
    this.nextSample = 0;
  }

  private resetQuery = (): void => {
    this.query = null;
    this.pending = false;
    this.hide();
  };

  dispose(): void {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.resetQuery);
    if (this.query) this.gl.deleteQuery(this.query);
    this.probe.removeFromParent();
    this.ghosts.removeFromParent();
    this.probe.material.dispose();
    this.ghosts.material.dispose();
    this.elements.dispose();
    this.quad.dispose();
  }
}

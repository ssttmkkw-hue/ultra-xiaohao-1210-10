import * as THREE from 'three';

const TRI = new THREE.BufferGeometry();
TRI.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
// never frustum-culled
TRI.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);

const CAM = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export const FULLSCREEN_VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main(){
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * A full-screen fragment pass. The fragment shader is GLSL ES 3.00 without the
 * #version line; it receives `in vec2 vUv` and must declare `out vec4 fragColor`.
 * Precision qualifiers are added automatically.
 */
export class FullscreenPass {
  readonly material: THREE.RawShaderMaterial;
  private mesh: THREE.Mesh;
  private scene = new THREE.Scene();

  constructor(
    fragmentShader: string,
    uniforms: Record<string, THREE.IUniform> = {},
    opts: { blending?: THREE.Blending; transparent?: boolean; defines?: Record<string, string | number> } = {},
  ) {
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: `precision highp float;\nprecision highp sampler2D;\nprecision highp sampler3D;\n${fragmentShader}`,
      uniforms,
      depthTest: false,
      depthWrite: false,
      blending: opts.blending ?? THREE.NoBlending,
      transparent: opts.transparent ?? false,
      ...(opts.defines ? { defines: opts.defines } : {}),
    });
    this.mesh = new THREE.Mesh(TRI, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  get uniforms() {
    return this.material.uniforms;
  }

  /** Render to `target` (null = whatever is currently bound by caller if `keepTarget`). */
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, keepTarget = false) {
    if (!keepTarget) renderer.setRenderTarget(target);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.scene, CAM);
    renderer.autoClear = autoClear;
  }

  dispose() {
    this.material.dispose();
  }
}

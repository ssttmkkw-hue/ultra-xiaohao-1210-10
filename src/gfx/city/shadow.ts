import * as THREE from 'three';

/**
 * Sun shadows for a mostly static place: two fixed orthographic maps (the walk + the wider view),
 * redrawn only when the sun has moved. Far cheaper per frame than three's shadow system and
 * readable from raw ShaderMaterials.
 */
export const SHADOW_GLSL = /* glsl */ `
uniform highp sampler2DShadow uSh0, uSh1;
uniform mat4 uShM0, uShM1;
uniform vec3 uShBias;
float wrPcf(highp sampler2DShadow m, vec3 c, float t){
  float s = texture(m, c) * 2.0;
  s += texture(m, c + vec3(t, t * 0.4, 0.0)); s += texture(m, c + vec3(-t * 0.4, t, 0.0));
  s += texture(m, c + vec3(-t, -t * 0.4, 0.0)); s += texture(m, c + vec3(t * 0.4, -t, 0.0));
  return s / 6.0;
}
float wrShadow(vec3 p, vec3 n){
  vec3 a = (uShM0 * vec4(p + n * uShBias.x, 1.0)).xyz;
  vec3 e = abs(a - 0.5);
  if (max(e.x, max(e.y, e.z)) < 0.49) return wrPcf(uSh0, a, uShBias.z);
  vec3 b = (uShM1 * vec4(p + n * uShBias.y, 1.0)).xyz;
  e = abs(b - 0.5);
  float m = max(e.x, max(e.y, e.z));
  if (m > 0.5) return 1.0;
  return mix(wrPcf(uSh1, b, uShBias.z), 1.0, smoothstep(0.46, 0.5, m));
}`;

export class SunShadow {
  readonly uniforms: Record<string, THREE.IUniform>;
  private maps: THREE.WebGLRenderTarget[] = [];
  private cams: THREE.OrthographicCamera[] = [];
  private casters = new THREE.Scene();
  private depth = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  private last = new THREE.Vector3();
  private bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  /** each area: centre and half size of the ground covered */
  constructor(private areas: { c: THREE.Vector3; half: number }[], size: number, private depthRange = 420) {
    for (let i = 0; i < 2; i++) {
      const t = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
      t.compareFunction = THREE.LessEqualCompare;
      t.minFilter = t.magFilter = THREE.LinearFilter;
      this.maps.push(new THREE.WebGLRenderTarget(size, size, { depthTexture: t, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
      this.cams.push(new THREE.OrthographicCamera());
    }
    this.casters.matrixWorldAutoUpdate = true;
    const w = (i: number) => (areas[i].half * 2) / size;
    this.uniforms = {
      uSh0: { value: this.maps[0].depthTexture },
      uSh1: { value: this.maps[1].depthTexture },
      uShM0: { value: new THREE.Matrix4() },
      uShM1: { value: new THREE.Matrix4() },
      uShBias: { value: new THREE.Vector3(w(0) * 2.2 + 0.01, w(1) * 2.4, 1.4 / size) },
    };
  }

  /** register geometry that blocks the sun; `material` for cut-out foliage */
  cast(o: THREE.Mesh, material?: THREE.Material) {
    const m = material ?? this.depth;
    let c: THREE.Mesh;
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const src = o as THREE.InstancedMesh;
      const im = new THREE.InstancedMesh(src.geometry, m, 0);
      im.instanceMatrix = src.instanceMatrix;
      im.count = src.count;
      c = im;
    } else c = new THREE.Mesh(o.geometry, m);
    c.matrixAutoUpdate = false;
    c.matrix.copy(o.matrixWorld);
    o.updateMatrixWorld();
    c.matrix.copy(o.matrixWorld);
    c.frustumCulled = false;
    this.casters.add(c);
  }

  /** call each frame; draws only when the light has moved */
  update(renderer: THREE.WebGLRenderer, dir: THREE.Vector3) {
    if (this.last.dot(dir) > 0.999995) return;
    this.last.copy(dir);
    const prev = renderer.getRenderTarget(), auto = renderer.autoClear;
    renderer.autoClear = true;
    this.areas.forEach((a, i) => {
      const c = this.cams[i];
      c.left = c.bottom = -a.half;
      c.right = c.top = a.half;
      c.near = 0;
      c.far = this.depthRange * 2;
      c.position.copy(a.c).addScaledVector(dir, this.depthRange);
      c.up.set(0, 1, 0);
      if (Math.abs(dir.y) > 0.98) c.up.set(0, 0, 1);
      c.lookAt(a.c);
      c.updateMatrixWorld();
      c.updateProjectionMatrix();
      renderer.setRenderTarget(this.maps[i]);
      renderer.clear(true, true, false);
      renderer.render(this.casters, c);
      this.uniforms[i ? 'uShM1' : 'uShM0'].value.copy(this.bias).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    });
    renderer.setRenderTarget(prev);
    renderer.autoClear = auto;
  }

  dispose() {
    this.maps.forEach((m) => { m.depthTexture?.dispose(); m.dispose(); });
    this.depth.dispose();
  }
}

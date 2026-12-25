import * as THREE from 'three';

/**
 * Planar mirror pass (after three's Reflector, trimmed down): renders the scene from the
 * camera mirrored in `plane` into a small HDR target with mipmaps. Materials sample it with
 * `uReflMat * worldPos` (projective uv) and blur/stretch it by roughness.
 */
export class PlanarReflection {
  readonly target: THREE.WebGLRenderTarget;
  /** world → reflection-texture projective uv */
  readonly matrix = new THREE.Matrix4();
  readonly camera = new THREE.PerspectiveCamera();
  /** fraction of the drawing buffer */
  scale: number;
  /** layer mask rendered into the mirror (null = same as the main camera) */
  layer: number | null = null;
  enabled = true;

  private plane = new THREE.Plane();
  private normal = new THREE.Vector3();
  private point = new THREE.Vector3();
  private camPos = new THREE.Vector3();
  private rot = new THREE.Matrix4();
  private look = new THREE.Vector3();
  private target3 = new THREE.Vector3();
  private view = new THREE.Vector3();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();
  private w = 2;
  private h = 2;

  constructor(plane: THREE.Plane, scale = 0.5) {
    this.plane.copy(plane);
    this.normal.copy(plane.normal);
    this.point.copy(plane.normal).multiplyScalar(-plane.constant);
    this.scale = scale;
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: true,
      stencilBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
  }

  setSize(bufferW: number, bufferH: number) {
    const w = Math.max(2, Math.round(bufferW * this.scale));
    const h = Math.max(2, Math.round(bufferH * this.scale));
    if (w !== this.w || h !== this.h) {
      this.w = w;
      this.h = h;
      this.target.setSize(w, h);
    }
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[] = []) {
    if (!this.enabled) return;
    const n = this.normal;
    this.camPos.setFromMatrixPosition(camera.matrixWorld);
    this.view.subVectors(this.point, this.camPos);
    // camera below the mirror: nothing to reflect
    if (this.view.dot(n) > 0) return;
    this.view.reflect(n).negate().add(this.point);

    this.rot.extractRotation(camera.matrixWorld);
    this.look.set(0, 0, -1).applyMatrix4(this.rot).add(this.camPos);
    this.target3.subVectors(this.point, this.look).reflect(n).negate().add(this.point);

    const v = this.camera;
    v.position.copy(this.view);
    v.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(n);
    v.lookAt(this.target3);
    v.near = camera.near;
    v.far = camera.far;
    v.updateMatrixWorld();
    v.projectionMatrix.copy(camera.projectionMatrix);
    v.matrixWorldInverse.copy(v.matrixWorld).invert();

    // texture matrix: bias · projection · view
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);

    // oblique near plane so nothing below the mirror leaks into the image
    const pl = this.plane.clone().applyMatrix4(v.matrixWorldInverse);
    const clip = this.clip.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    const pm = v.projectionMatrix;
    const q = this.q;
    q.x = (Math.sign(clip.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clip.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    clip.multiplyScalar(2.0 / clip.dot(q));
    pm.elements[2] = clip.x;
    pm.elements[6] = clip.y;
    pm.elements[10] = clip.z + 1.0 - 0.003;
    pm.elements[14] = clip.w;

    if (this.layer !== null) v.layers.set(this.layer);
    else v.layers.mask = camera.layers.mask;

    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.clear(true, true, false);
    renderer.render(scene, v);
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = prevAuto;
    hide.forEach((o, i) => (o.visible = vis[i]));
  }

  dispose() {
    this.target.dispose();
  }
}

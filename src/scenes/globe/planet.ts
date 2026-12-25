import * as THREE from 'three';
import type { SceneContext } from '@/core/types';
import { PLANET_FRAG, PLANET_VERT } from './planetShader';

const BASE = `${import.meta.env.BASE_URL}assets/earth/`;

type TexKind = 'color' | 'mask';

function configure(tex: THREE.Texture, kind: TexKind, anisotropy: number) {
  tex.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (kind === 'mask') tex.format = THREE.RedFormat; // grey source → R8: a quarter of the memory
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Decode off the main thread when the browser can; fall back to a plain <img>. */
async function loadTexture(url: string, kind: TexKind, anisotropy: number): Promise<THREE.Texture> {
  if (typeof createImageBitmap === 'function') {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const tex = new THREE.Texture(bmp as unknown as HTMLImageElement);
      tex.flipY = false; // already flipped while decoding
      tex.addEventListener('dispose', () => bmp.close());
      return configure(tex, kind, anisotropy);
    } catch (err) {
      console.warn('[globe] ImageBitmap path failed, falling back to <img>', err);
    }
  }
  const tex = await new THREE.TextureLoader().loadAsync(url);
  return configure(tex, kind, anisotropy);
}

/**
 * Earth + clouds + atmosphere + star field, ray-traced on one full-screen triangle.
 * The owner feeds it the camera basis every frame (see `setCamera`).
 */
export class Planet {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  private material: THREE.RawShaderMaterial;
  private geometry: THREE.BufferGeometry;
  private textures: THREE.Texture[] = [];
  private cloudRot = 0.13;

  constructor(private ctx: SceneContext) {
    const tier = ctx.quality.tier;
    this.uniforms = {
      tDay: { value: null },
      tNight: { value: null },
      tClouds: { value: null },
      tSurf: { value: null },
      uCamPos: { value: new THREE.Vector3(0, 0, 4) },
      uCamR: { value: new THREE.Vector3(1, 0, 0) },
      uCamU: { value: new THREE.Vector3(0, 1, 0) },
      uCamF: { value: new THREE.Vector3(0, 0, -1) },
      uShift: { value: new THREE.Vector2() },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uTime: { value: 0 },
      uPix: { value: 0.001 },
      uAspect: { value: 1 },
      uCloudRot: { value: this.cloudRot },
      uSurfTexel: { value: (Math.PI * 2) / 2048 },
      uDetail: { value: 0 },
      uVeil: { value: 0 },
      uVeilColor: { value: new THREE.Color(0.9, 0.93, 0.96) },
      uStars: { value: 1 },
    };
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      uniforms: this.uniforms,
      defines: {
        TIER: tier,
        STEPS: tier === 2 ? 16 : tier === 1 ? 10 : 6,
        FBM_OCT: tier === 0 ? 3 : 4,
        MILKY: tier === 0 ? 0 : 1,
        BUMP: '0.0085',
        NIGHT_GAIN: '2.4',
      },
      depthTest: false,
      depthWrite: false,
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.matrixAutoUpdate = false;
  }

  async load() {
    const { renderer, quality } = this.ctx;
    const caps = renderer.capabilities;
    const set = quality.tier === 0 || caps.maxTextureSize < 4096 ? 'lo' : 'hi';
    const aniso = Math.min(quality.tier === 0 ? 4 : 8, caps.getMaxAnisotropy());
    const [day, night, clouds, surf] = await Promise.all([
      loadTexture(`${BASE}${set}/day.webp`, 'color', aniso),
      loadTexture(`${BASE}${set}/night.webp`, 'mask', aniso),
      loadTexture(`${BASE}${set}/clouds.webp`, 'mask', aniso),
      loadTexture(`${BASE}${set}/surface.webp`, 'mask', Math.min(aniso, 4)),
    ]);
    this.textures = [day, night, clouds, surf];
    this.uniforms.tDay.value = day;
    this.uniforms.tNight.value = night;
    this.uniforms.tClouds.value = clouds;
    this.uniforms.tSurf.value = surf;
    const sw = (surf.image as { width: number }).width || 2048;
    this.uniforms.uSurfTexel.value = (Math.PI * 2) / sw;
    // upload now, while the scene is still covered by the transition fade
    for (const t of this.textures) renderer.initTexture(t);
  }

  /** `tanHalf` = tan(fov/2); `shift` = lens shift in NDC; `bufH` = drawing-buffer height in pixels. */
  setCamera(cam: THREE.PerspectiveCamera, tanHalf: number, shiftX: number, shiftY: number, bufH: number) {
    const u = this.uniforms;
    const e = cam.matrixWorld.elements;
    (u.uCamPos.value as THREE.Vector3).set(e[12], e[13], e[14]);
    (u.uCamR.value as THREE.Vector3).set(e[0], e[1], e[2]).multiplyScalar(tanHalf * cam.aspect);
    (u.uCamU.value as THREE.Vector3).set(e[4], e[5], e[6]).multiplyScalar(tanHalf);
    (u.uCamF.value as THREE.Vector3).set(-e[8], -e[9], -e[10]);
    (u.uShift.value as THREE.Vector2).set(shiftX, shiftY);
    u.uPix.value = (2 * tanHalf) / Math.max(1, bufH);
    u.uAspect.value = cam.aspect;
  }

  update(dt: number, time: number) {
    // the cloud deck drifts eastward, a little faster than anything real — just enough to feel alive
    this.cloudRot = (this.cloudRot + dt * 0.00042) % 1;
    this.uniforms.uCloudRot.value = this.cloudRot;
    this.uniforms.uTime.value = time % 3600;
  }

  dispose() {
    this.textures.forEach((t) => t.dispose());
    this.textures = [];
    this.material.dispose();
    this.geometry.dispose();
  }
}

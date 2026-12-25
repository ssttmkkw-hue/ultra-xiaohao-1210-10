import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { SKY_GLSL } from './atmosphere';
import { FullscreenPass } from './fullscreen';
import { getPackedNoise, getSmoothNoise, NOISED_GLSL } from './noiseTex';
import type { PostPipeline } from './post';
import type { Tier } from '@/core/quality';
import { damp } from '@/core/math';

/**
 * Volumetric cloud layer — a ray-marched slab rendered at reduced resolution and merged
 * with the scene using its depth buffer (so peaks poke out of a cloud sea, and the camera
 * can fly through the clouds).
 *
 * Usage (scene side):
 *
 *   post.enableDepthTexture(true);                       // once, in init
 *   const clouds = new CloudLayer(renderer, post, atmo, quality.tier);
 *   clouds.set({ base: 1800, top: 3200, coverage: 0.5 }, true);
 *   ...
 *   clouds.update(dt);                                    // in update()
 *   post.begin(); renderer.render(scene, camera);         // in render()
 *   post.end(clouds.render(camera));
 *
 * One world unit = one metre. The coverage field is the same `sfbm` the terrain engine uses
 * for its cloud shadows; `clouds.linkTerrain(terrain)` makes the shadows on the ground match
 * the clouds in the sky.
 */

export interface CloudParams {
  /** slab bottom / top in metres */
  base: number;
  top: number;
  /** 0 clear … 1 overcast / cloud sea */
  coverage: number;
  /** extinction per metre inside a cloud (≈0.006 thin … 0.03 dense) */
  density: number;
  /** wavelength of the coverage cells in metres (≈ cumulus size ×2) */
  scale: number;
  /** wavelength of the billow detail in metres */
  detail: number;
  /** 0..1 how strongly detail noise carves the shapes */
  erosion: number;
  /** 0 flat world … 1 earth curvature (layer drops toward the horizon; use when flying high) */
  curvature: number;
  /** march limit in metres */
  maxDist: number;
  /** overall radiance multiplier */
  brightness: number;
  /** 0..1 thin high cirrus drawn on the sky behind everything */
  cirrus: number;
  /** 0..1 strength of the matching shadows on a linked terrain */
  shadow: number;
}

export const DEFAULT_CLOUDS: CloudParams = {
  base: 1800,
  top: 3200,
  coverage: 0.45,
  density: 0.014,
  scale: 5200,
  detail: 900,
  erosion: 0.6,
  curvature: 0,
  maxDist: 70000,
  brightness: 1,
  cirrus: 0.35,
  shadow: 0.6,
};

const NUM_KEYS = ['base', 'top', 'coverage', 'density', 'scale', 'detail', 'erosion', 'curvature', 'maxDist', 'brightness', 'cirrus', 'shadow'] as const;

/** GLSL shared by anything that wants to evaluate the same coverage field (e.g. custom shadows). */
export const CLOUD_COVERAGE_GLSL = /* glsl */ `
uniform vec4 uCloudShape;   // 1/scale, threshold, density, erosion
uniform vec2 uCloudOff;
float wrCloudCoverage(vec2 xz){ return sfbm((xz + uCloudOff) * uCloudShape.x); }
`;

const MARCH = /* glsl */ `
${SKY_GLSL}
${NOISED_GLSL}
uniform sampler2D tDepth;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos, uLightDir, uLightColor, uDetailOff;
uniform vec2 uNearFar;
uniform vec4 uSlab;         // base, top, 1/(top-base), curvature K (1/m)
uniform vec4 uCloudShape;   // 1/scale, threshold, density, erosion
uniform vec4 uCloudMisc;    // 1/detail, maxDist, brightness, cirrus
uniform vec2 uCloudOff;
in vec2 vUv; out vec4 fragColor;

float linDepth(float d){ return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
float covAt(vec2 xz){ return sfbm((xz + uCloudOff) * uCloudShape.x); }
float covLo(vec2 xz){
  vec2 p = (xz + uCloudOff) * uCloudShape.x;
  return (0.5 * snoise(p) + 0.25 * snoise(WR_M2 * p * 2.03)) * 1.25;
}
// macro shape from a coverage value and a normalised height
float shapeOf(float cov, float hN){
  float thr = uCloudShape.y;
  float c = smoothstep(thr, thr + 0.2, cov);
  float topH = mix(0.32, 1.0, smoothstep(thr, thr + 0.32, cov));
  float prof = smoothstep(0.0, 0.1, hN) * (1.0 - smoothstep(topH * 0.45, topH, hN));
  return c * prof;
}
// height above the (optionally curved) ground
float altOf(vec3 p){ vec2 d = p.xz - uCamPos.xz; return p.y + uSlab.w * dot(d, d); }

float densityAt(vec3 p, float lod, float far){
  float hN = (altOf(p) - uSlab.x) * uSlab.z;
  if (hN <= 0.0 || hN >= 1.0) return 0.0;
  // fewer coverage octaves in the far field (they would alias at grazing angles)
  float cov = far >= 1.0 ? covLo(p.xz) : mix(covAt(p.xz), covLo(p.xz), far);
  vec3 q = p * uCloudMisc.x + uDetailOff;
  // large billows push the tops up and down → cauliflower silhouettes
  float big = snoise3(q * 0.37);
  float s = shapeOf(cov + (big - 0.5) * 0.12, hN + (big - 0.5) * 0.26);
  if (s <= 0.0) return 0.0;
  float n = 0.5;
#if DETAIL_OCTAVES > 0
  if (lod < 1.0){
    n = abs(snoise3(q) * 2.0 - 1.0) * 1.5;
#if DETAIL_OCTAVES > 1
    n = n * 0.66 + abs(snoise3(q * 2.7 + 7.3) * 2.0 - 1.0) * 0.51;
#endif
    n = mix(min(n, 1.0), 0.5, lod);
  }
#endif
  // carve more at the top (wisps), less at the dense base
  float e = (1.0 - n) * uCloudShape.w * (0.6 + 0.6 * hN);
  return clamp((s - e) / max(1.0 - e, 0.05) * 2.4, 0.0, 1.0);
}
// cheap version for light marching
float densityLo(vec3 p){
  float hN = (altOf(p) - uSlab.x) * uSlab.z;
  if (hN <= 0.0 || hN >= 1.0) return 0.0;
  return shapeOf(covLo(p.xz), hN) * 0.8;
}

float hg(float c, float g){ float g2 = g * g; return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5); }

// roots of K t² + B t + C = 0 (K > 0), numerically stable; returns false if none
bool roots(float K, float B, float C, out float t1, out float t2){
  float disc = B * B - 4.0 * K * C;
  if (disc < 0.0) return false;
  float q = -0.5 * (B + (B < 0.0 ? -1.0 : 1.0) * sqrt(disc));
  float a = q / K, b = abs(q) > 1e-12 ? C / q : 0.0;
  t1 = min(a, b); t2 = max(a, b);
  return true;
}

void main(){
  vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 v = uInvProj * ndc;
  vec3 vdir = normalize(v.xyz / v.w);
  vec3 rd = normalize(mat3(uCamWorld) * vdir);
  vec3 ro = uCamPos;

  float d = texture(tDepth, vUv).x;
  bool sky = d >= 0.99999;
  float tScene = sky ? 1e9 : linDepth(d) / max(-vdir.z, 1e-3);
  float tMax = min(tScene, uCloudMisc.y);

  // slab interval. With curvature the true altitude along the ray is
  //   alt(t) = ro.y + rd.y t + K t²   (the layer falls away toward the horizon)
  float K = max(uSlab.w * (1.0 - rd.y * rd.y), 1e-11);
  float a1, a2, b1, b2;
  float t0 = 0.0, t1 = -1.0;
  // alt <= top inside [a1, a2]
  if (roots(K, rd.y, ro.y - uSlab.y, a1, a2)){
    t0 = max(a1, 0.0); t1 = a2;
    // alt < base inside (b1, b2)
    if (roots(K, rd.y, ro.y - uSlab.x, b1, b2)){
      if (b1 <= t0 && b2 > t0) t0 = b2;
      else if (b1 > t0) t1 = min(t1, b1);
    }
  }
  t1 = min(t1, tMax);

  vec3 scat = vec3(0.0);
  float T = 1.0;
  float tMean = 0.0, wSum = 0.0;

  if (t1 > t0){
    float len = t1 - t0;
    float ex = 1.0 + clamp(len / 9000.0, 0.0, 1.0) * 1.3;
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float cosT = dot(rd, uLightDir);
    float phase = mix(hg(cosT, 0.72), hg(cosT, -0.18), 0.5);
    float sigma = uCloudShape.z;
    vec3 ambTop = uAmbientSky * 1.55 + uSkyHorizon * 0.18;
    vec3 ambBot = uAmbientGround * 1.3 + uAmbientSky * 0.38;
    // empty space is crossed in long strides; at the first contact the surface is found by
    // bisection (clean silhouettes without banding), then the interior is sampled finely
    float big = len / float(STEPS);
    float fine = min(big, 0.16 / uCloudMisc.x);
    float t = t0 + big * jit * 0.9;
    float ds = big;
    bool inside = false, last = false;
    for (int i = 0; i < STEPS + STEPS / 2; i++){
      if (t > t1){
        // always test the far end, or thin cloud in front of a mountainside comes and goes with the jitter
        if (inside || last) break;
        t = t1; last = true;
      }
      vec3 p = ro + rd * t;
      float lod = clamp(t * 0.0045 * uCloudMisc.x - 0.12, 0.0, 0.8);
      float far = smoothstep(14000.0, 34000.0, t);
      float dn = densityAt(p, lod, far);
      if (!inside){
        if (dn <= 0.004){ t += big; big *= 1.018; continue; }
        float lo = max(t - big, t0), hi = t;
        for (int j = 0; j < 5; j++){
          float m = 0.5 * (lo + hi);
          if (densityAt(ro + rd * m, lod, far) > 0.004) hi = m; else lo = m;
        }
        t = hi; ds = max(fine, t * 0.0035); inside = true;
        t += ds * (0.7 + 0.3 * jit);
        p = ro + rd * t;
        dn = densityAt(p, lod, far);
      } else if (dn <= 0.002){
        inside = false; t += ds; continue;
      }
      float hN = clamp((altOf(p) - uSlab.x) * uSlab.z, 0.0, 1.0);
      // billow self-shadowing from a directional derivative toward the light
      float dnL = densityAt(p + uLightDir * (0.13 / uCloudMisc.x), lod, far);
      float diff = clamp((dn - dnL) * 1.35 + 0.22, 0.0, 1.0);
      // large-scale shadowing: march toward the light through the coarse shape
      float tau = 0.0;
#if LIGHT_STEPS > 0
      float ls = 110.0;
      vec3 lp = p;
      for (int j = 0; j < LIGHT_STEPS; j++){
        lp += uLightDir * ls;
        tau += densityLo(lp) * ls;
        ls *= 2.4;
      }
#else
      tau = (1.0 - hN) * (uSlab.y - uSlab.x) * 0.35 / max(uLightDir.y + 0.25, 0.2);
#endif
      tau *= sigma * 0.5;
      float sunT = exp(-tau) * 0.75 + exp(-tau * 0.22) * 0.25;
      vec3 amb = mix(ambBot, ambTop, hN) * (0.30 + 0.55 * hN) * (0.55 + 0.75 * diff);
      vec3 S = uLightColor * sunT * (0.06 + 0.94 * diff) * (0.42 + 0.5 * phase) * 0.8 + amb;
      float a = 1.0 - exp(-dn * sigma * ds);
      scat += T * a * S;
      tMean += T * a * t; wSum += T * a;
      T *= 1.0 - a;
      if (T < 0.02){ T = 0.0; break; }
      t += ds; ds *= 1.3;
    }
  }
  scat *= uCloudMisc.z;

  // aerial perspective on the clouds themselves
  if (wSum > 1e-4){
    float tm = tMean / wSum;
    float b = uFogFalloff;
    float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
    float fo = uFogDensity / b * exp(-ro.y * b) * (1.0 - exp(-tm * ry * b)) / ry;
    fo = 1.0 - exp(-max(fo, 0.0) - tm * 0.000006);
    scat = mix(scat, wrFogColor(rd) * (1.0 - T), fo);
  }

  // high cirrus on the sky dome (behind everything)
  if (sky && uCloudMisc.w > 0.0 && rd.y > 0.02){
    float hc = 9500.0 - ro.y;
    if (hc > 0.0){
      float tc = hc / rd.y;
      vec2 cp = (ro.xz + rd.xz * tc + uCloudOff * 3.0) / 9000.0;
      float w1 = sfbm(cp * vec2(0.45, 1.6) + sfbm(cp * 0.7) * 1.4);
      float w2 = snoise(cp * vec2(3.0, 11.0) + w1 * 3.0);
      float ci = smoothstep(0.42, 0.8, w1) * (0.55 + 0.45 * w2);
      ci *= uCloudMisc.w * smoothstep(0.02, 0.22, rd.y) * exp(-tc * 0.000012);
      float cosT = dot(rd, uLightDir);
      vec3 cc = uLightColor * (0.16 + 0.5 * pow(max(cosT, 0.0), 6.0)) + uAmbientSky * 1.1 + uSkyHorizon * 0.25;
      scat += T * ci * cc;
      T *= 1.0 - ci * 0.8;
    }
  }
  fragColor = vec4(scat, T);
}
`;

const MERGE = /* glsl */ `
${SKY_GLSL}
${NOISED_GLSL}
uniform sampler2D tScene, tDepth, tCloud;
uniform vec2 uLowSize, uNearFar;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uLightDir, uLightColor;
uniform float uWhiteout, uWTime;
in vec2 vUv; out vec4 fragColor;
float linDepth(float d){ return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }
void main(){
  vec3 scene = texture(tScene, vUv).rgb;
  float z = linDepth(texture(tDepth, vUv).x);
  // depth-aware upsample of the low-res cloud buffer
  vec2 f = vUv * uLowSize - 0.5;
  vec2 i = floor(f); vec2 w = f - i;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int k = 0; k < 4; k++){
    vec2 o = vec2(float(k & 1), float(k >> 1));
    vec2 uv = (i + o + 0.5) / uLowSize;
    float zc = linDepth(texture(tDepth, uv).x);
    float bw = (o.x > 0.5 ? w.x : 1.0 - w.x) * (o.y > 0.5 ? w.y : 1.0 - w.y);
    float dw = 1.0 / (0.015 + abs(zc - z) / max(max(zc, z), 1.0));
    float wk = (bw + 0.12) * dw;
    acc += texture(tCloud, uv) * wk; ws += wk;
  }
  acc /= ws;
  vec3 col = scene * acc.a + acc.rgb;

  if (uWhiteout > 0.001){
    vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec4 v = uInvProj * ndc;
    vec3 rd = normalize(mat3(uCamWorld) * normalize(v.xyz / v.w));
    // wisps streaming past: two zoom phases cross-faded
    float ph = fract(uWTime * 0.55), ph2 = fract(uWTime * 0.55 + 0.5);
    vec3 q = normalize(v.xyz / v.w);
    float n1 = snoise3(vec3(q.xy * (2.0 + ph * 5.0), uWTime * 0.3));
    float n2 = snoise3(vec3(q.xy * (2.0 + ph2 * 5.0) + 9.1, uWTime * 0.3 + 4.0));
    float n = mix(n1, n2, abs(ph * 2.0 - 1.0));
    float sd = max(dot(rd, uLightDir), 0.0);
    vec3 fogc = uAmbientSky * 1.5 + uSkyHorizon * 0.35 + uLightColor * (0.10 + 0.28 * pow(sd, 3.0));
    fogc *= 0.82 + 0.36 * n;
    float wo = smoothstep(n * 0.5, 0.5 + n * 0.5, uWhiteout * 1.0);
    wo = mix(wo, 1.0, smoothstep(0.75, 1.0, uWhiteout));
    col = mix(col, fogc, wo);
  }
  fragColor = vec4(col, 1.0);
}
`;

const TIER_CFG = [
  { scale: 0.3, steps: 14, light: 1, detail: 1 },
  { scale: 0.4, steps: 24, light: 2, detail: 2 },
  { scale: 0.5, steps: 40, light: 3, detail: 2 },
] as const;

interface ShadowLinked {
  uniforms: Record<string, THREE.IUniform>;
}

export class CloudLayer {
  /** current (eased) parameters — read-only for scenes; use set() */
  readonly params: CloudParams = { ...DEFAULT_CLOUDS };
  private target: CloudParams = { ...DEFAULT_CLOUDS };
  /** drift of the coverage field in m/s */
  wind = new THREE.Vector2(9, 3);
  /** coverage offset in metres (advected by wind) */
  readonly offset = new THREE.Vector2(0, 0);
  /** 0..1 "inside a cloud" veil over the whole frame (use for transitions) */
  whiteout = 0;
  enabled = true;

  private march: FullscreenPass;
  private merge: FullscreenPass;
  private low!: THREE.WebGLRenderTarget;
  private full!: THREE.WebGLRenderTarget;
  private lw = 0;
  private lh = 0;
  private fw = 0;
  private fh = 0;
  private time = 0;
  private detailOff = new THREE.Vector3();
  private linked: ShadowLinked | null = null;
  private cfg: (typeof TIER_CFG)[number];

  constructor(
    private renderer: THREE.WebGLRenderer,
    private post: PostPipeline,
    private atmo: Atmosphere,
    tier: Tier,
  ) {
    this.cfg = TIER_CFG[tier];
    const shared = {
      ...atmo.uniforms,
      uNoiseD: { value: getPackedNoise() },
      uNoiseS: { value: getSmoothNoise() },
      tDepth: { value: null as THREE.Texture | null },
      uInvProj: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uNearFar: { value: new THREE.Vector2(1, 1000) },
      uLightDir: { value: new THREE.Vector3(0, 1, 0) },
      uLightColor: { value: new THREE.Color(1, 1, 1) },
    };
    this.march = new FullscreenPass(
      MARCH,
      {
        ...shared,
        uCamPos: { value: new THREE.Vector3() },
        uDetailOff: { value: this.detailOff },
        uSlab: { value: new THREE.Vector4() },
        uCloudShape: { value: new THREE.Vector4() },
        uCloudMisc: { value: new THREE.Vector4() },
        uCloudOff: { value: this.offset },
      },
      { defines: { STEPS: this.cfg.steps, LIGHT_STEPS: this.cfg.light, DETAIL_OCTAVES: this.cfg.detail } },
    );
    this.merge = new FullscreenPass(MERGE, {
      ...shared,
      tScene: { value: null as THREE.Texture | null },
      tCloud: { value: null as THREE.Texture | null },
      uLowSize: { value: new THREE.Vector2(1, 1) },
      uWhiteout: { value: 0 },
      uWTime: { value: 0 },
    });
    this.ensureTargets();
  }

  /** Ease toward new parameters (or snap). */
  set(p: Partial<CloudParams>, immediate = false) {
    Object.assign(this.target, p);
    if (immediate) Object.assign(this.params, this.target);
  }

  /** Make a terrain's drifting cloud shadows follow this layer (pass null to unlink). */
  linkTerrain(terrain: ShadowLinked | null) {
    this.linked = terrain;
  }

  update(dt: number) {
    this.time += dt;
    const k = 0.9;
    for (const key of NUM_KEYS) this.params[key] = damp(this.params[key], this.target[key], k, dt);
    this.offset.x += this.wind.x * dt;
    this.offset.y += this.wind.y * dt;
    // billows evolve slowly and drift with the wind
    const ds = 1 / this.params.detail;
    this.detailOff.x += this.wind.x * dt * ds * 1.15;
    this.detailOff.z += this.wind.y * dt * ds * 1.15;
    this.detailOff.y -= dt * 0.012;
  }

  private threshold() {
    const c = this.params.coverage;
    return 0.72 - 0.56 * c;
  }

  private ensureTargets() {
    const { w, h } = this.post.bufferSize;
    const type = this.post.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    if (w !== this.fw || h !== this.fh) {
      this.fw = w;
      this.fh = h;
      this.full?.dispose();
      this.full = new THREE.WebGLRenderTarget(w, h, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        colorSpace: THREE.LinearSRGBColorSpace,
      });
    }
    const lw = Math.max(2, Math.round(w * this.cfg.scale));
    const lh = Math.max(2, Math.round(h * this.cfg.scale));
    if (lw !== this.lw || lh !== this.lh) {
      this.lw = lw;
      this.lh = lh;
      this.low?.dispose();
      this.low = new THREE.WebGLRenderTarget(lw, lh, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
        colorSpace: THREE.LinearSRGBColorSpace,
      });
    }
  }

  /**
   * Call after the scene has been rendered into the post pipeline's scene target.
   * Returns the texture to hand to `post.end(tex)` (scene + clouds).
   */
  render(camera: THREE.PerspectiveCamera): THREE.Texture {
    const depth = this.post.depthTexture;
    if (!this.enabled || !depth) return this.post.sceneTarget.texture;
    this.ensureTargets();
    const p = this.params;
    const mu = this.march.uniforms;
    const gu = this.merge.uniforms;
    camera.updateMatrixWorld();

    for (const u of [mu, gu]) {
      u.tDepth.value = depth;
      (u.uInvProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.uCamWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
      (u.uNearFar.value as THREE.Vector2).set(camera.near, camera.far);
      (u.uLightDir.value as THREE.Vector3).copy(this.atmo.lightDir);
      (u.uLightColor.value as THREE.Color).copy(this.atmo.lightColor);
    }
    (mu.uCamPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    const thick = Math.max(1, p.top - p.base);
    (mu.uSlab.value as THREE.Vector4).set(p.base, p.top, 1 / thick, p.curvature / (2 * 6371000));
    (mu.uCloudShape.value as THREE.Vector4).set(1 / p.scale, this.threshold(), p.density, p.erosion);
    (mu.uCloudMisc.value as THREE.Vector4).set(1 / p.detail, p.maxDist, p.brightness, p.cirrus);

    if (this.linked) {
      const cs = this.linked.uniforms.uCloudShadow?.value as THREE.Vector4 | undefined;
      if (cs) {
        // shift the shadow along the light direction (layer height above typical ground)
        const L = this.atmo.lightDir;
        const k = L.y > 0.08 ? Math.min(((p.base + p.top) * 0.5 * 0.4) / L.y, 6000) : 0;
        cs.set(p.shadow, p.scale, this.offset.x + L.x * k, this.offset.y + L.z * k);
      }
      const rg = this.linked.uniforms.uCloudShadowRange?.value as THREE.Vector2 | undefined;
      if (rg) rg.set(this.threshold(), this.threshold() + 0.24);
    }

    const r = this.renderer;
    this.march.render(r, this.low);

    gu.tScene.value = this.post.sceneTarget.texture;
    gu.tCloud.value = this.low.texture;
    (gu.uLowSize.value as THREE.Vector2).set(this.lw, this.lh);
    gu.uWhiteout.value = this.whiteout;
    gu.uWTime.value = this.time;
    this.merge.render(r, this.full);
    return this.full.texture;
  }

  /** Draw a camera-attached overlay (a cabin interior) on top of the merged image. Painter's order. */
  overlay(scene: THREE.Scene, camera: THREE.Camera) {
    const r = this.renderer, ac = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.full);
    r.render(scene, camera);
    r.autoClear = ac;
    return this.full.texture;
  }

  dispose() {
    this.march.dispose();
    this.merge.dispose();
    this.low?.dispose();
    this.full?.dispose();
  }
}

import * as THREE from 'three';
import { FullscreenPass } from './fullscreen';
import type { Quality } from '@/core/quality';
import { damp } from '@/core/math';

/** The "film stock" of a scene. All fields are eased toward when changed via setLook. */
export interface Look {
  exposure: number;
  /** additive bloom amount (0..~0.6) */
  bloom: number;
  /** luminance above which pixels bloom (HDR units, pre-exposure) */
  bloomThreshold: number;
  contrast: number;
  saturation: number;
  vignette: number;
  grain: number;
  /** colour added into shadows (linear rgb, small values e.g. 0.01) */
  lift: THREE.Color;
  /** highlight multiplier (linear rgb around 1) */
  gain: THREE.Color;
  /** warm(+)/cool(-) white balance shift, -1..1 */
  temperature: number;
}

export const DEFAULT_LOOK: Look = {
  exposure: 1,
  bloom: 0.25,
  bloomThreshold: 1.0,
  contrast: 1.06,
  saturation: 1.04,
  vignette: 0.32,
  grain: 0.035,
  lift: new THREE.Color(0, 0, 0),
  gain: new THREE.Color(1, 1, 1),
  temperature: 0,
};

const PREFILTER = /* glsl */ `
uniform sampler2D tMap; uniform float uThreshold; uniform vec2 uTexel;
in vec2 vUv; out vec4 fragColor;
void main(){
  // 4-tap box to tame fireflies
  vec3 a = texture(tMap, vUv + uTexel * vec2(-1., -1.)).rgb;
  vec3 b = texture(tMap, vUv + uTexel * vec2( 1., -1.)).rgb;
  vec3 c = texture(tMap, vUv + uTexel * vec2(-1.,  1.)).rgb;
  vec3 d = texture(tMap, vUv + uTexel * vec2( 1.,  1.)).rgb;
  float wa = 1. / (1. + max(a.r, max(a.g, a.b)));
  float wb = 1. / (1. + max(b.r, max(b.g, b.b)));
  float wc = 1. / (1. + max(c.r, max(c.g, c.b)));
  float wd = 1. / (1. + max(d.r, max(d.g, d.b)));
  vec3 col = (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
  col = min(col, vec3(60.0));
  float br = max(col.r, max(col.g, col.b));
  float knee = uThreshold * 0.5;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  fragColor = vec4(col * contrib, 1.0);
}`;

const DOWN = /* glsl */ `
uniform sampler2D tMap; uniform vec2 uTexel;
in vec2 vUv; out vec4 fragColor;
void main(){
  vec2 t = uTexel;
  vec3 A = texture(tMap, vUv + t * vec2(-2., -2.)).rgb;
  vec3 B = texture(tMap, vUv + t * vec2( 0., -2.)).rgb;
  vec3 C = texture(tMap, vUv + t * vec2( 2., -2.)).rgb;
  vec3 D = texture(tMap, vUv + t * vec2(-2.,  0.)).rgb;
  vec3 E = texture(tMap, vUv).rgb;
  vec3 F = texture(tMap, vUv + t * vec2( 2.,  0.)).rgb;
  vec3 G = texture(tMap, vUv + t * vec2(-2.,  2.)).rgb;
  vec3 H = texture(tMap, vUv + t * vec2( 0.,  2.)).rgb;
  vec3 I = texture(tMap, vUv + t * vec2( 2.,  2.)).rgb;
  vec3 J = texture(tMap, vUv + t * vec2(-1., -1.)).rgb;
  vec3 K = texture(tMap, vUv + t * vec2( 1., -1.)).rgb;
  vec3 L = texture(tMap, vUv + t * vec2(-1.,  1.)).rgb;
  vec3 M = texture(tMap, vUv + t * vec2( 1.,  1.)).rgb;
  vec3 col = (J + K + L + M) * 0.125 + (A + C + G + I) * 0.03125 + (B + D + F + H) * 0.0625 + E * 0.125;
  fragColor = vec4(col, 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D tMap; uniform sampler2D tAdd; uniform vec2 uTexel; uniform float uMix;
in vec2 vUv; out vec4 fragColor;
void main(){
  vec2 t = uTexel;
  vec3 c = texture(tMap, vUv + t * vec2(-1., -1.)).rgb + texture(tMap, vUv + t * vec2(1., -1.)).rgb
         + texture(tMap, vUv + t * vec2(-1.,  1.)).rgb + texture(tMap, vUv + t * vec2(1.,  1.)).rgb;
  c += 2.0 * (texture(tMap, vUv + t * vec2(0., -1.)).rgb + texture(tMap, vUv + t * vec2(0., 1.)).rgb
            + texture(tMap, vUv + t * vec2(-1., 0.)).rgb + texture(tMap, vUv + t * vec2(1., 0.)).rgb);
  c += 4.0 * texture(tMap, vUv).rgb;
  c /= 16.0;
  fragColor = vec4(mix(texture(tAdd, vUv).rgb, c, uMix), 1.0);
}`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tScene; uniform sampler2D tBloom;
uniform float uExposure, uBloom, uContrast, uSaturation, uVignette, uGrain, uTime, uFade, uFadeStyle, uTemperature, uAspect;
uniform vec3 uLift, uGain, uFadeColor;
in vec2 vUv; out vec4 fragColor;

float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(h12(i), h12(i+vec2(1,0)), u.x), mix(h12(i+vec2(0,1)), h12(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vn(p); p = p * 2.03 + 17.3; a *= .5; } return s; }

// ACES fitted (Stephen Hill)
vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 c){
  const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = IN * c; c = RRTAndODTFit(c); c = OUT * c; return clamp(c, 0.0, 1.0);
}

void main(){
  vec3 col = texture(tScene, vUv).rgb;
  vec3 bl = texture(tBloom, vUv).rgb;
  col += bl * uBloom;
  col *= uExposure;

  // white balance
  col *= vec3(1.0 + uTemperature * 0.10, 1.0, 1.0 - uTemperature * 0.12);
  col *= uGain;

  col = aces(col);

  // grade in display-referred space
  col = pow(col, vec3(1.0 / 2.2));
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  col = (col - 0.5) * uContrast + 0.5;
  col += uLift * (1.0 - l) * (1.0 - l);

  // vignette
  vec2 q = vUv - 0.5; q.x *= mix(1.0, uAspect, 0.35);
  float v = smoothstep(0.25, 0.95, length(q));
  col *= 1.0 - v * v * uVignette;

  // film grain (luma-weighted, coarser than 1px so it survives DPR scaling)
  float g = h12(floor(gl_FragCoord.xy / 1.5) + fract(uTime * 7.31) * 311.7) - 0.5;
  col += g * uGrain * (1.0 - 0.6 * l);

  // scene transition
  if (uFade > 0.0005) {
    float f = uFade;
    if (uFadeStyle > 0.5) {
      vec2 p = vUv * vec2(uAspect, 1.0);
      float n = fbm(p * 2.2 + vec2(uTime * 0.05, -uTime * 0.03));
      f = smoothstep(n - 0.35, n + 0.35, uFade * 1.7 - 0.35);
    }
    col = mix(col, uFadeColor, f);
  }

  col += (h12(gl_FragCoord.xy + 0.37) - 0.5) / 255.0;
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

/**
 * Shared HDR pipeline: scene → HDR target → bloom → tone-map / grade / vignette / grain / fade → screen.
 */
export class PostPipeline {
  look: Look = cloneLook(DEFAULT_LOOK);
  private targetLook: Look = cloneLook(DEFAULT_LOOK);

  /** 0 = fully visible … 1 = fully covered by fadeColor. Owned by the SceneManager. */
  fade = 0;
  fadeColor = new THREE.Color(0, 0, 0);
  /** 0 = plain dissolve, 1 = drifting mist */
  fadeStyle = 0;

  sceneTarget!: THREE.WebGLRenderTarget;
  private bloomTargets: THREE.WebGLRenderTarget[] = [];
  private upTargets: THREE.WebGLRenderTarget[] = [];
  private prefilter: FullscreenPass;
  private down: FullscreenPass;
  private up: FullscreenPass;
  private composite: FullscreenPass;
  private black: THREE.DataTexture;
  private wantDepth = false;
  private width = 2;
  private height = 2;
  private time = 0;
  private captureCb: ((canvas: HTMLCanvasElement) => void) | null = null;
  readonly hdr: boolean;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private quality: Quality,
  ) {
    const gl = renderer.getContext();
    this.hdr = !!(gl.getExtension('EXT_color_buffer_half_float') || gl.getExtension('EXT_color_buffer_float'));
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;

    this.prefilter = new FullscreenPass(PREFILTER, { tMap: { value: null }, uThreshold: { value: 1 }, uTexel: { value: new THREE.Vector2() } });
    this.down = new FullscreenPass(DOWN, { tMap: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.up = new FullscreenPass(UP, { tMap: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uMix: { value: 0.5 } });
    this.composite = new FullscreenPass(COMPOSITE, {
      tScene: { value: null },
      tBloom: { value: this.black },
      uExposure: { value: 1 },
      uBloom: { value: 0.2 },
      uContrast: { value: 1 },
      uSaturation: { value: 1 },
      uVignette: { value: 0.3 },
      uGrain: { value: 0.03 },
      uTime: { value: 0 },
      uFade: { value: 0 },
      uFadeStyle: { value: 0 },
      uFadeColor: { value: this.fadeColor },
      uTemperature: { value: 0 },
      uAspect: { value: 1 },
      uLift: { value: new THREE.Color(0, 0, 0) },
      uGain: { value: new THREE.Color(1, 1, 1) },
    });
    this.build();
  }

  /** Drawing-buffer size of the HDR scene target. */
  get bufferSize() {
    return { w: this.width, h: this.height };
  }

  /** Scenes that need to sample scene depth (volumetrics, soft particles) call this once in init. */
  enableDepthTexture(on = true) {
    if (this.wantDepth === on) return;
    this.wantDepth = on;
    this.build();
  }

  get depthTexture(): THREE.DepthTexture | null {
    return (this.sceneTarget.depthTexture as THREE.DepthTexture) ?? null;
  }

  setSize(cssW: number, cssH: number, pixelRatio: number) {
    const w = Math.max(2, Math.round(cssW * pixelRatio));
    const h = Math.max(2, Math.round(cssH * pixelRatio));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.build();
  }

  private build() {
    this.sceneTarget?.dispose();
    this.bloomTargets.forEach((t) => t.dispose());
    this.upTargets.forEach((t) => t.dispose());
    this.bloomTargets = [];
    this.upTargets = [];

    const type = this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const { width: w, height: h } = this;
    // MSAA only where it is cheap, and not together with a readable depth texture.
    const samples = this.quality.tier >= 2 && !this.wantDepth ? 4 : 0;
    this.sceneTarget = new THREE.WebGLRenderTarget(w, h, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    if (this.wantDepth) {
      const dt = new THREE.DepthTexture(w, h);
      dt.type = THREE.UnsignedIntType;
      dt.minFilter = THREE.NearestFilter;
      dt.magFilter = THREE.NearestFilter;
      this.sceneTarget.depthTexture = dt;
    }

    const levels = this.quality.tier === 0 ? 4 : 5;
    let bw = Math.max(2, w >> 1);
    let bh = Math.max(2, h >> 1);
    for (let i = 0; i < levels; i++) {
      const mk = () =>
        new THREE.WebGLRenderTarget(bw, bh, {
          type,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          colorSpace: THREE.LinearSRGBColorSpace,
        });
      this.bloomTargets.push(mk());
      if (i < levels - 1) this.upTargets.push(mk());
      bw = Math.max(2, bw >> 1);
      bh = Math.max(2, bh >> 1);
    }
  }

  /** Ease the look toward the given values (or snap with immediate). */
  setLook(partial: Partial<Look>, immediate = false) {
    const t = this.targetLook;
    for (const k of Object.keys(partial) as (keyof Look)[]) {
      const v = partial[k];
      if (v === undefined) continue;
      if (v instanceof THREE.Color) (t[k] as THREE.Color).copy(v);
      else (t[k] as number) = v as number;
    }
    if (immediate) this.look = cloneLook(t);
  }

  /** Reset to the default look (called by the scene manager between scenes). */
  resetLook() {
    this.targetLook = cloneLook(DEFAULT_LOOK);
    this.look = cloneLook(DEFAULT_LOOK);
  }

  update(dt: number) {
    this.time += dt;
    const a = this.look;
    const b = this.targetLook;
    const k = 2.5;
    a.exposure = damp(a.exposure, b.exposure, k, dt);
    a.bloom = damp(a.bloom, b.bloom, k, dt);
    a.bloomThreshold = damp(a.bloomThreshold, b.bloomThreshold, k, dt);
    a.contrast = damp(a.contrast, b.contrast, k, dt);
    a.saturation = damp(a.saturation, b.saturation, k, dt);
    a.vignette = damp(a.vignette, b.vignette, k, dt);
    a.grain = damp(a.grain, b.grain, k, dt);
    a.temperature = damp(a.temperature, b.temperature, k, dt);
    a.lift.lerp(b.lift, 1 - Math.exp(-k * dt));
    a.gain.lerp(b.gain, 1 - Math.exp(-k * dt));
  }

  /** Convenience: render one scene/camera through the whole pipeline. */
  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.begin();
    this.renderer.render(scene, camera);
    this.end();
  }

  /** Bind (and clear) the HDR scene target. Follow with any number of renderer.render calls, then end(). */
  begin(clear = true) {
    const r = this.renderer;
    r.setRenderTarget(this.sceneTarget);
    if (clear) r.clear(true, true, false);
  }

  /**
   * Run bloom + final composite to the canvas.
   * @param source optional replacement for the scene colour (e.g. scene + volumetric clouds, see gfx/clouds)
   */
  end(source?: THREE.Texture) {
    const r = this.renderer;
    const look = this.look;
    const sceneTex = source ?? this.sceneTarget.texture;
    let bloomTex: THREE.Texture = this.black;

    if (look.bloom > 0.001) {
      const bt = this.bloomTargets;
      this.prefilter.uniforms.tMap.value = sceneTex;
      this.prefilter.uniforms.uThreshold.value = look.bloomThreshold;
      this.prefilter.uniforms.uTexel.value.set(0.5 / bt[0].width, 0.5 / bt[0].height);
      this.prefilter.render(r, bt[0]);
      for (let i = 1; i < bt.length; i++) {
        this.down.uniforms.tMap.value = bt[i - 1].texture;
        this.down.uniforms.uTexel.value.set(1 / bt[i - 1].width, 1 / bt[i - 1].height);
        this.down.render(r, bt[i]);
      }
      let src = bt[bt.length - 1];
      for (let i = bt.length - 2; i >= 0; i--) {
        const dst = this.upTargets[i];
        this.up.uniforms.tMap.value = src.texture;
        this.up.uniforms.tAdd.value = bt[i].texture;
        this.up.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        this.up.uniforms.uMix.value = 0.55;
        this.up.render(r, dst);
        src = dst;
      }
      bloomTex = src.texture;
    }

    const u = this.composite.uniforms;
    u.tScene.value = sceneTex;
    u.tBloom.value = bloomTex;
    u.uExposure.value = look.exposure;
    u.uBloom.value = look.bloom;
    u.uContrast.value = look.contrast;
    u.uSaturation.value = look.saturation;
    u.uVignette.value = look.vignette;
    u.uGrain.value = look.grain;
    u.uTemperature.value = look.temperature;
    u.uLift.value.copy(look.lift);
    u.uGain.value.copy(look.gain);
    u.uTime.value = this.time;
    u.uFade.value = this.fade;
    u.uFadeStyle.value = this.fadeStyle;
    u.uAspect.value = this.width / this.height;
    this.composite.render(r, null);

    if (this.captureCb) {
      const cb = this.captureCb;
      this.captureCb = null;
      cb(r.domElement);
    }
  }

  /**
   * Grab the next composited frame as a canvas copy (for photos / postcards).
   * Resolves after the next end() call; UI overlays are not part of the image.
   */
  capture(): Promise<HTMLCanvasElement> {
    return new Promise((resolve) => {
      this.captureCb = (src) => {
        const c = document.createElement('canvas');
        c.width = src.width;
        c.height = src.height;
        c.getContext('2d')!.drawImage(src, 0, 0);
        resolve(c);
      };
    });
  }

  dispose() {
    this.sceneTarget.dispose();
    this.bloomTargets.forEach((t) => t.dispose());
    this.upTargets.forEach((t) => t.dispose());
    this.prefilter.dispose();
    this.down.dispose();
    this.up.dispose();
    this.composite.dispose();
  }
}

function cloneLook(l: Look): Look {
  return { ...l, lift: l.lift.clone(), gain: l.gain.clone() };
}

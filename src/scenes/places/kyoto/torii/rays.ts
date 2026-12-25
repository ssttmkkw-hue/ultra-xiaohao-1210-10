import * as THREE from 'three';
import { FullscreenPass } from '@/gfx/fullscreen';
import type { PostPipeline } from '@/gfx/post';
import { TORII_GLSL, type ToriiLight } from './light';

/**
 * Volumetric light shafts: a low-resolution ray-march from the camera to the scene depth through
 * the same visibility function the surfaces use (canopy × gate occupancy), so the slabs of light
 * between the pillars line up exactly with the stripes on the steps. The pillar occupancy is
 * sampled pre-filtered (mip level from the step footprint), which keeps a 10–24 step march clean.
 * Lantern halos in the mist come from the baked lamp map in the same pass.
 */

const MARCH = /* glsl */ `
uniform vec3 cameraPosition;
${TORII_GLSL}
uniform sampler2D tDepth;
uniform mat4 uInvViewProj;
uniform float uMaxDist;
uniform float uRayGain;
uniform float uDust;
in vec2 vUv;
out vec4 fragColor;

float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main(){
  float d = texture(tDepth, vUv).r;
  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec3 rd = wp.xyz / wp.w - cameraPosition;
  float dist = length(rd);
  rd /= dist;
  float tmax = d >= 0.99999 ? uMaxDist : min(dist, uMaxDist);
  float jit = ign(gl_FragCoord.xy);
  float b = uFogFalloff;
  float rho0 = uFogDensity * exp(-cameraPosition.y * b);
  float cs = dot(rd, uLightDir);
  float phase = min(pow(1.36 / (1.36 - 1.2 * cs), 1.5), 4.5);
  float sun = 0.0;
  float lamp = 0.0;
  float prevT = 0.0;
  float tau = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float f1 = (float(i) + 1.0) / float(STEPS);
    float t1 = tmax * f1 * f1;
    float dt = t1 - prevT;
    float t = prevT + dt * jit;
    prevT = t1;
    vec3 P = cameraPosition + rd * t;
    vec4 pc = trPath(P);
    // footprint of this step along the pillar rows → prefilter width
    vec2 fw = vec2(-sin(pc.w), -cos(pc.w)), rt = vec2(cos(pc.w), -sin(pc.w));
    float lu = dot(uLightDir.xz, rt);
    lu = abs(lu) < 0.05 ? 0.05 : lu;
    trBlur = dt * 0.5 * abs(dot(rd.xz, fw) - dot(rd.xz, rt) * dot(uLightDir.xz, fw) / lu);
    float wisp = textureLod(uNoiseTex, P.xz * 0.045 + vec2(uTime * 0.008, P.y * 0.07 - uTime * 0.004), 0.0).r;
    float rho = (uFogDensity * exp(-P.y * b) * (0.45 + 1.1 * wisp) + uDust) ;
    float T = exp(-tau);
    tau += rho0 * dt * 0.8;
    float vis = trCanopy(P, pc.y);
    if (vis > 0.003) vis *= trGates(pc);
    sun += vis * rho * T * dt;
    if (uLamp > 0.003) {
      vec4 m = textureLod(uLampMap, (P.xz - uPathRect.xy) * uPathRect.zw, 0.0);
      float hh = pc.z - 1.6;
      lamp += m.r * m.r * m.r / (1.0 + hh * hh * 0.7) * rho * T * dt;
    }
  }
  vec3 col = uLightColor * (sun * phase * uRayGain) + uLampColor * (lamp * uLamp * 26.0);
  fragColor = vec4(col, 1.0);
}`;

const COMPOSITE = /* glsl */ `
uniform sampler2D tRays;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 fragColor;
void main(){
  vec3 c = texture(tRays, vUv).rgb * 0.36;
  c += texture(tRays, vUv + uTexel * vec2(1.0, 0.6)).rgb * 0.16;
  c += texture(tRays, vUv + uTexel * vec2(-0.6, 1.0)).rgb * 0.16;
  c += texture(tRays, vUv + uTexel * vec2(-1.0, -0.6)).rgb * 0.16;
  c += texture(tRays, vUv + uTexel * vec2(0.6, -1.0)).rgb * 0.16;
  fragColor = vec4(c, 1.0);
}`;

export class Rays {
  private target: THREE.WebGLRenderTarget;
  private depthRT: THREE.WebGLRenderTarget | null = null;
  private march: FullscreenPass;
  private composite: FullscreenPass;
  private inv = new THREE.Matrix4();
  private scale: number;
  private w = 0;
  private h = 0;
  /** overall strength (weather / time) */
  gain = 1;
  dust = 0.002;
  maxDist = 60;

  constructor(
    private post: PostPipeline,
    light: ToriiLight,
    private tier: number,
  ) {
    this.scale = tier === 0 ? 0.3 : 0.5;
    const type = post.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.target = new THREE.WebGLRenderTarget(4, 4, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, colorSpace: THREE.LinearSRGBColorSpace });
    if (tier >= 2) {
      // the main target is multisampled (no readable depth) → cheap low-res depth pre-pass
      this.depthRT = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
      const dt = new THREE.DepthTexture(4, 4);
      dt.type = THREE.UnsignedIntType;
      dt.minFilter = dt.magFilter = THREE.NearestFilter;
      this.depthRT.depthTexture = dt;
    } else {
      post.enableDepthTexture(true);
    }
    this.march = new FullscreenPass(
      MARCH,
      {
        ...light.uniforms,
        cameraPosition: { value: new THREE.Vector3() },
        tDepth: { value: null },
        uInvViewProj: { value: this.inv },
        uMaxDist: { value: 60 },
        uRayGain: { value: 1 },
        uDust: { value: 0.002 },
      },
      { defines: { STEPS: tier === 0 ? 10 : tier === 1 ? 16 : 24 } },
    );
    this.composite = new FullscreenPass(COMPOSITE, { tRays: { value: this.target.texture }, uTexel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
  }

  /** Renders the scene through the post pipeline with the shafts added. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const post = this.post;
    const { w, h } = post.bufferSize;
    const rw = Math.max(2, Math.round(w * this.scale));
    const rh = Math.max(2, Math.round(h * this.scale));
    if (rw !== this.w || rh !== this.h) {
      this.w = rw;
      this.h = rh;
      this.target.setSize(rw, rh);
      this.depthRT?.setSize(Math.max(2, Math.round(rw * 0.75)), Math.max(2, Math.round(rh * 0.75)));
    }
    post.begin();
    renderer.render(scene, camera);
    if (this.gain > 0.004 || (this.march.uniforms.uLamp.value as number) > 0.004) {
      if (this.depthRT) {
        renderer.setRenderTarget(this.depthRT);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
      }
      const u = this.march.uniforms;
      u.tDepth.value = this.depthRT ? this.depthRT.depthTexture : post.depthTexture;
      (u.cameraPosition.value as THREE.Vector3).copy(camera.position);
      this.inv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
      u.uMaxDist.value = this.maxDist;
      u.uRayGain.value = this.gain;
      u.uDust.value = this.dust;
      this.march.render(renderer, this.target);
      (this.composite.uniforms.uTexel.value as THREE.Vector2).set(1 / rw, 1 / rh);
      post.begin(false);
      this.composite.render(renderer, null, true);
    }
    post.end();
  }

  dispose() {
    this.target.dispose();
    this.depthRT?.depthTexture?.dispose();
    this.depthRT?.dispose();
    this.march.dispose();
    this.composite.dispose();
    if (this.tier < 2) this.post.enableDepthTexture(false);
  }
}

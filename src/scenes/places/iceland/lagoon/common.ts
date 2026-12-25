import * as THREE from 'three';
import type { Atmosphere } from '@/gfx/atmosphere';
import { SKY_GLSL } from '@/gfx/atmosphere';
import { getSmoothNoise } from '@/gfx/noiseTex';

/**
 * Shared uniforms + GLSL for the Jökulsárlón scene.
 *
 * Every material in the scene spreads `LagoonShared.uniforms` (objects shared by reference) and
 * includes `LG_GLSL`, which brings in the common sky model, the aurora, the cloud deck, the
 * scene lighting model (sun + moon + aurora + red head-lamp) and the two-layer fog (aerial
 * perspective + low "sea smoke" hugging the water).
 */
export interface LagoonUniforms extends Record<string, THREE.IUniform> {
  uNoiseS: { value: THREE.Texture };
  uTime: { value: number };
  /** aurora activity 0 (quiet arc) … 1 (substorm) */
  uAurAct: { value: number };
  /** overall aurora radiance multiplier (night × weather) */
  uAurGain: { value: number };
  /** aurora clock (seconds, runs faster during surges) */
  uAurTime: { value: number };
  /** x: surge front position along the arc, y: surge amount */
  uAurSurge: { value: THREE.Vector2 };
  /** aurora as a light source: colour × intensity, and the direction it mostly comes from */
  uAurCol: { value: THREE.Color };
  uAurDir: { value: THREE.Vector3 };
  uMoonCol: { value: THREE.Color };
  /** x: cover 0..1, y: softness, zw: wind offset */
  uCloud: { value: THREE.Vector4 };
  /** x: density, y: falloff 1/m, z: brightness */
  uMist: { value: THREE.Vector3 };
  /** red head-lamp: xyz position, w radius */
  uLamp: { value: THREE.Vector4 };
  uLampCol: { value: THREE.Color };
  /** night-time ambient lift so the world stays readable ("cinema night") */
  uAmbLift: { value: number };
}

export function makeLagoonUniforms(atmo: Atmosphere): LagoonUniforms {
  return {
    ...atmo.uniforms,
    uNoiseS: { value: getSmoothNoise() },
    uTime: { value: 0 },
    uAurAct: { value: 0.4 },
    uAurGain: { value: 1 },
    uAurTime: { value: 0 },
    uAurSurge: { value: new THREE.Vector2(0, 0) },
    uAurCol: { value: new THREE.Color(0, 0, 0) },
    uAurDir: { value: new THREE.Vector3(-0.2, 0.72, -0.66).normalize() },
    uMoonCol: { value: new THREE.Color(0, 0, 0) },
    uCloud: { value: new THREE.Vector4(0, 0.25, 0, 0) },
    uMist: { value: new THREE.Vector3(0.004, 0.22, 1) },
    uLamp: { value: new THREE.Vector4(0, -100, 0, 4) },
    uLampCol: { value: new THREE.Color(0, 0, 0) },
    uAmbLift: { value: 1 },
  } as LagoonUniforms;
}

const UNIFORMS_GLSL = /* glsl */ `
uniform sampler2D uNoiseS;
uniform float uTime;
uniform float uAurAct;
uniform float uAurGain;
uniform float uAurTime;
uniform vec2 uAurSurge;
uniform vec3 uAurCol;
uniform vec3 uAurDir;
uniform vec3 uMoonCol;
uniform vec4 uCloud;
uniform vec3 uMist;
uniform vec4 uLamp;
uniform vec3 uLampCol;
uniform float uAmbLift;
`;

const NOISE_GLSL = /* glsl */ `
// smooth value noise from the shared 256² texture (1 bilinear fetch each)
float lgN2(vec2 x){
  vec2 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoiseS, (p + f + 0.5) / 256.0, 0.0).x;
}
vec2 lgN2v(vec2 x){
  vec2 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return textureLod(uNoiseS, (p + f + 0.5) / 256.0, 0.0).xy;
}
float lgN3(vec3 x){
  vec3 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (p.xy + vec2(37.0, 17.0) * p.z) + f.xy;
  vec2 rg = textureLod(uNoiseS, (uv + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}
const mat2 LG_M2 = mat2(0.8, -0.6, 0.6, 0.8);
float lgFbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++){ s += a * lgN2(p); p = LG_M2 * p * 2.03; a *= 0.5; }
  return s;
}
float lgFbm3(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++){ s += a * lgN2(p); p = LG_M2 * p * 2.03; a *= 0.5; }
  return s;
}
float lgIGN(vec2 fc){ return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))); }
`;

/**
 * Aurora: thin, folded, vertically extruded emission sheets ("curtains") living between ~100 and
 * ~300 km. In the horizontal plane the sheets are iso-lines of a warped coordinate; a view ray is
 * sampled at a handful of altitudes and — because the sheets are far thinner than a step — the
 * sheet crossings between two consecutive samples are integrated *analytically* (difference of the
 * periodic antiderivative), so the curtains stay razor-thin and alias-free at 9 steps as well as
 * at 28. Where a ray runs tangentially along a fold the integral grows, which is exactly what makes
 * real curtain folds bright. Fine rays stream along the sheet, colour follows altitude.
 * Units: 1 = 100 km. Earth curvature is included so arcs sink to the horizon.
 */
const AURORA_GLSL = /* glsl */ `
const float LG_RE = 63.7;
float lgBandF(float z, float w){
  float f = fract(z) - 0.5;
  return floor(z) + smoothstep(-w, w, f);
}
float lgBandR(float z, float w){
  float f = (fract(z) - 0.5) / w;
  float t = clamp(f * 0.5 + 0.5, 0.0, 1.0);
  return 6.0 * t * (1.0 - t) / (2.0 * w);
}
vec3 lgAurora(vec3 rd, float jitter, int steps){
  float sy = rd.y;
  if (sy < 0.012 || uAurGain < 0.002) return vec3(0.0);
  float act = uAurAct;
  float cosA = max(length(rd.xz), 1e-4);
  vec2 dirH = rd.xz / cosA;
  // arcs run roughly east–west, slightly diagonal to the shore for composition
  const float ca = 0.9455, sa = -0.3256;
  dirH = vec2(ca * dirH.x - sa * dirH.y, sa * dirH.x + ca * dirH.y);
  float T = uAurTime;

  float h0 = 0.93, hTop = mix(2.0, 3.3, act);
  float rs = LG_RE * sy;
  float tA = -rs + sqrt(rs * rs + 2.0 * LG_RE * h0 + h0 * h0);
  float tB = -rs + sqrt(rs * rs + 2.0 * LG_RE * hTop + hTop * hTop);
  vec2 pA = dirH * (tA * cosA), pB = dirH * (tB * cosA);
  // low-frequency fields are sampled at both ends of the segment and interpolated
  vec2 mA = lgN2v(vec2(pA.x * 0.21 + T * 0.006, pA.y * 0.10 + 3.3));
  vec2 mB = lgN2v(vec2(pB.x * 0.21 + T * 0.006, pB.y * 0.10 + 3.3));
  vec2 eA = lgN2v(pA * vec2(0.33, 0.45) + vec2(-T * 0.011, 17.0));
  vec2 eB = lgN2v(pB * vec2(0.33, 0.45) + vec2(-T * 0.011, 17.0));
  float fA = lgN2(vec2(pA.x * 0.42 - T * 0.013, pA.y * 0.3 + 40.0));
  float fB = lgN2(vec2(pB.x * 0.42 - T * 0.013, pB.y * 0.3 + 40.0));

  float A1 = mix(0.55, 1.5, act);            // arc meander
  float A2 = mix(0.035, 0.24, act);          // folds / curls
  float A3 = mix(0.012, 0.06, act);
  float vS = mix(-3.3, 1.25, smoothstep(0.1, 1.0, act));   // southern edge of the oval
  const float vN = -6.2;
  const float FREQ = 0.95;                   // sheets per unit across
  float w = mix(0.075, 0.03, act);

  vec3 acc = vec3(0.0);
  float zPrev = 0.0, FPrev = 0.0, tPrev = tA;
  for (int i = 0; i <= steps; i++){
    float f = (float(i) + (i == 0 ? 0.0 : jitter - 0.5)) / float(steps);
    f = clamp(f, 0.0, 1.0);
    float h = h0 + (hTop - h0) * f * f;
    float t = -rs + sqrt(rs * rs + 2.0 * LG_RE * h + h * h);
    float k = (t - tA) / max(tB - tA, 1e-4);
    vec2 p = mix(pA, pB, k);
    vec2 m = mix(mA, mB, k);
    vec2 e = mix(eA, eB, k);
    float fn = mix(fA, fB, k);
    float u = p.x, v = p.y;
    float vw = v + A1 * (m.x * 2.0 - 1.0) + 0.35 * A1 * sin(u * 0.55 + T * 0.004 + m.y * 4.0);
    float ph = 4.6 * (u + 0.85 * v) + fn * 9.0 - T * 0.05;
    vw += A2 * sin(ph) * (0.35 + 0.65 * m.y) + A3 * sin(ph * 2.7 + 1.3 + fn * 5.0);
    float z = vw * FREQ;
    float F = lgBandF(z, w);
    if (i > 0){
      float dz = abs(z - zPrev);
      float dens = (abs(F - FPrev) + lgBandR(z, w) * 0.012) / (dz + 0.012);
      float ds = t - tPrev;
      float hm = h;                           // emission altitude of this slab
      // rays streaming along the sheet
      float uc = u + 0.85 * v * 0.4;
      float r1 = lgN2(vec2(uc * 19.0 + T * 0.11, 0.5 + floor(z) * 7.0));
      float r2 = lgN2(vec2(uc * 5.3 - T * 0.045, 9.5 + floor(z) * 3.0));
      float r3 = lgN2(vec2(uc * 47.0 - T * 0.2, 4.5));
      float rays = mix(1.0, 0.25 + 1.5 * r1 * r1 + 0.5 * r3, mix(0.35, 0.9, act));
      float tall = mix(0.55, 1.0, r2) * mix(0.75, 1.25, act) * (0.7 + 0.6 * r1);
      // envelope: where the oval is, patchiness along the arcs, travelling surge
      float env = smoothstep(vN - 1.2, vN, vw) * smoothstep(vS + 0.45, vS - 0.25, vw);
      float patch = smoothstep(0.18, 0.62, e.x + (act - 0.5) * 0.45);
      float surge = exp(-pow((u - uAurSurge.x) * 0.55, 2.0)) * uAurSurge.y;
      float amp = env * (0.25 + 0.75 * patch) * (1.0 + 1.6 * surge) * rays;
      // altitude profile & colour
      float edge = smoothstep(0.955, 1.02, hm);
      float green = edge * exp(-(hm - 1.0) / (0.24 * tall));
      float violet = smoothstep(1.12, 1.75, hm) * exp(-(hm - 1.5) / (0.95 * tall));
      float pink = smoothstep(0.93, 0.975, hm) * (1.0 - smoothstep(0.99, 1.07, hm));
      float hot = clamp(act * 1.6 - 0.55 + surge * 0.8, 0.0, 1.0) * (0.4 + 0.6 * r1);
      vec3 c = vec3(0.10, 1.0, 0.40) * green
             + vec3(0.42, 0.20, 0.95) * violet * mix(0.16, 0.5, act) * (0.5 + r2)
             + vec3(1.0, 0.16, 0.50) * pink * hot * 1.3;
      // diffuse veil between the sheets
      float veil = env * (0.035 + 0.05 * e.y) * edge * exp(-(hm - 1.0) / 0.5);
      acc += (c * amp * dens + vec3(0.10, 0.85, 0.42) * veil) * ds;
    }
    zPrev = z; FPrev = F; tPrev = t;
  }
  float gain = uAurGain * mix(0.16, 0.42, act);
  vec3 col = acc * gain;
  // soft shoulder: keep hue, never clip to white
  float l = max(col.r, max(col.g, col.b));
  col *= 1.0 / (1.0 + l * 0.42);
  return col * smoothstep(0.012, 0.11, sy);
}
`;

const CLOUD_GLSL = /* glsl */ `
// drifting night cloud deck with gaps. returns rgb = cloud radiance, a = cover
vec4 lgCloud(vec3 rd){
  if (uCloud.x < 0.01 || rd.y < 0.0) return vec4(0.0);
  vec2 uv = rd.xz / (rd.y + 0.16) * 0.9 + uCloud.zw;
  float d = lgFbm(uv * 1.1 + vec2(0.0, 7.0));
  float d2 = lgN2(uv * 0.35 + 11.0);
  d = d * 0.75 + d2 * 0.4;
  float th = mix(0.95, 0.28, uCloud.x);
  float cover = smoothstep(th, th + uCloud.y, d);
  float dense = smoothstep(th + 0.05, th + 0.5, d);
  float md = max(dot(rd, uMoonDir), 0.0);
  float sd = max(dot(rd, uSunDir), 0.0);
  vec3 base = mix(uSkyHorizon, uSkyZenith, 0.35) * mix(1.25, 0.55, dense);
  base += uSunColor * (0.05 + 0.25 * pow(sd, 6.0)) * (1.0 - dense * 0.7);
  base += uMoonCol * (0.06 + 1.4 * pow(md, 24.0)) * (1.0 - dense * 0.85);
  base += uAurCol * 0.22 * (1.0 - dense * 0.6) * smoothstep(-0.2, 0.9, dot(rd, uAurDir));
  cover *= smoothstep(0.0, 0.12, rd.y) * 0.97;
  return vec4(base, cover);
}
`;

const LIGHT_GLSL = /* glsl */ `
// everything that reaches the eye from direction rd in the sky (for the dome and for reflections)
vec3 lgSkyAll(vec3 rd, float jitter, int steps){
  vec3 col = wrSky(rd);
  col += lgAurora(rd, jitter, steps);
  vec4 c = lgCloud(rd);
  return mix(col, c.rgb, c.a);
}
// cheap sky radiance for glossy reflections on ice / wet stones (no stars, aurora as a broad lobe)
vec3 lgSkyEnv(vec3 rd){
  vec3 col = wrSkyBase(vec3(rd.x, abs(rd.y), rd.z));
  float a = max(dot(rd, uAurDir), 0.0);
  col += uAurCol * (0.9 * a * a + 1.6 * pow(a, 8.0)) * smoothstep(-0.1, 0.25, rd.y);
  return col;
}
// diffuse irradiance: hemispheric ambient + aurora as a huge soft source + lamp
vec3 lgAmbient(vec3 n, vec3 pos){
  vec3 a = wrAmbient(n) * uAmbLift;
  float au = clamp(dot(n, uAurDir) * 0.6 + 0.4, 0.0, 1.0);
  a += uAurCol * au * au;
  vec3 dl = uLamp.xyz - pos;
  float d2 = dot(dl, dl);
  float att = 1.0 / (1.0 + d2 * 2.2) * smoothstep(uLamp.w, uLamp.w * 0.3, sqrt(d2));
  a += uLampCol * att * clamp(dot(n, normalize(dl)) * 0.7 + 0.3, 0.0, 1.0);
  return a;
}
float lgGGX(vec3 n, vec3 h, float rough){
  float a = rough * rough; float a2 = a * a;
  float d = max(dot(n, h), 0.0); d = d * d * (a2 - 1.0) + 1.0;
  return a2 / (3.14159 * d * d + 1e-5);
}
vec3 lgFog(vec3 col, vec3 ro, vec3 rd, float dist){
  // low mist on the cold water
  float b = uMist.y;
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float fm = uMist.x / b * exp(-max(ro.y, 0.0) * b) * (1.0 - exp(-dist * ry * b)) / ry;
  fm = 1.0 - exp(-max(fm, 0.0));
  vec3 fc = wrFogColor(rd);
  vec3 mc = (fc * 1.25 + uMoonCol * 0.035 + uAurCol * 0.10) * uMist.z;
  col = mix(col, mc, fm);
  // shared aerial perspective
  float fa = 1.0 - exp(-dist * uFogDensity);
  return mix(col, fc + uAurCol * 0.03, fa);
}
`;

/** Full GLSL preamble for scene materials. */
export const LG_GLSL = SKY_GLSL + UNIFORMS_GLSL + NOISE_GLSL + AURORA_GLSL + CLOUD_GLSL + LIGHT_GLSL;
/** For the SkyDome `extraFrag` hook (SKY_GLSL is already included there). */
export const LG_SKY_EXTRA = (steps: number) =>
  UNIFORMS_GLSL +
  NOISE_GLSL +
  AURORA_GLSL +
  CLOUD_GLSL +
  /* glsl */ `
vec3 wrSkyExtra(vec3 col, vec3 rd){
  float j = lgIGN(gl_FragCoord.xy);
  col += lgAurora(rd, j, ${steps});
  vec4 c = lgCloud(rd);
  col = mix(col, c.rgb, c.a);
  return col;
}`;

/** Standard varyings vertex shader for static world-space meshes. */
export const LG_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

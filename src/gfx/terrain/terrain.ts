import * as THREE from 'three';
import type { Atmosphere } from '../atmosphere';
import { SKY_GLSL } from '../atmosphere';
import { getPackedNoise, getSmoothNoise, NOISED_GLSL } from '../noiseTex';
import { FullscreenPass } from '../fullscreen';
import type { Tier } from '@/core/quality';

/**
 * Terrain engine — baked macro relief + procedural detail.
 *
 *  1. A TerrainProfile supplies `wrMacroH(p)`: an arbitrarily expensive GLSL height function
 *     (fbm + erosion noise…). It is evaluated ONCE into two height maps: a fine one around the
 *     region of interest and a coarse one for the far field. The maps are read back, so the
 *     CPU can query the same landscape (camera paths, object placement) via `terrain.field`.
 *  2. At runtime the shaders only sample those maps (1–5 fetches) and add cheap procedural
 *     detail (`wrDetailH`) for wavelengths finer than the map texels. This keeps per-pixel cost
 *     low enough for phones while the macro shapes can be as rich as we like.
 *  3. Geometry: CDLOD-style nested grids around the camera in one instanced draw call;
 *     vertices sit on a world lattice and morph to the next coarser lattice (no cracks, no pops).
 *  4. Shading: sun shadows by marching the height map, cloud shadows, macro occlusion,
 *     profile-defined materials (rock / snow / grass / forest…), shared Atmosphere fog.
 *  5. Optional water plane at `waterLevel` with depth-based colour, sky + terrain reflection,
 *     sun glitter and shore foam.
 *
 * 1 world unit = 1 metre.
 */

export interface TerrainProfile {
  name: string;
  /**
   * GLSL defining `float wrMacroH(vec2 p)` in metres. May be expensive (baked once).
   * Helpers: noised, snoise, sfbm, wrFbm, wrFbmE, wrFbmR, wrErosion, wrOct, hash22, WR_M2.
   */
  macro: string;
  /**
   * GLSL defining `float wrDetailH(vec2 p, float minWave, float baseH, float slope)`:
   * small-scale relief (metres) added on top of the baked map; must be cheap. Optional.
   */
  detail?: string;
  /** GLSL defining `void wrSurface(inout WrSurface s)` → fill s.albedo / rough / spec / snow / emissive. */
  surface: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** water surface height in metres, or null for none */
  waterLevel: number | null;
  /** [min, max] macro height range (metres); heights are clamped to it when baking */
  range: [number, number];
  water?: Partial<WaterLook>;
  /** edge length of the fine / coarse height maps in metres (defaults 16 km / 72 km) */
  fineSize?: number;
  coarseSize?: number;
}

export interface WaterLook {
  shallow: THREE.ColorRepresentation;
  deep: THREE.ColorRepresentation;
  /** 1/metre: how quickly the bottom disappears */
  absorb: number;
  /** wave strength (0 mirror lake … 1 open sea) */
  waves: number;
  foam: number;
}

export interface TerrainOptions {
  tier: Tier;
  /** centre of the baked region (world x, z). Default 0,0. */
  center?: [number, number];
  /** finest grid cell size in metres (default 2). Use ~0.5–1 for ground-level scenes. */
  baseCell?: number;
  /** number of LOD rings. Outer radius ≈ baseCell · 2^(levels-1) · gridN/2. */
  levels?: number;
  /** cells per side of each ring (even). */
  gridN?: number;
  /** smallest wavelength ever shaded (metres). */
  minWave?: number;
  /** soft cloud shadows drifting over the land, 0..1 */
  cloudShadow?: number;
  /** height-map resolution override (default by tier: 1024 / 1536 / 2048) */
  mapRes?: number;
}

export const TERRAIN_HELPERS_GLSL = /* glsl */ `
vec2 wrHash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float wrOct(float wave0, float minWave){ return log2(wave0 / max(minWave, 1e-3)) + 1.0; }
// iq-style "eroded" fbm: derivative-damped value noise. returns ~0..2
float wrFbmE(vec2 p, float oct){
  float a = 0.0, b = 1.0; vec2 d = vec2(0.0);
  for (int i = 0; i < 16; i++){
    float w = clamp(oct - float(i), 0.0, 1.0);
    if (w <= 0.0) break;
    vec3 n = noised(p);
    d += n.yz * w;
    a += w * b * n.x / (1.0 + dot(d, d));
    b *= 0.5; p = WR_M2 * p * 2.0;
  }
  return a;
}
// ridged multifractal. returns ~0..1.6
float wrFbmR(vec2 p, float oct){
  float a = 0.0, b = 0.5, prev = 1.0;
  for (int i = 0; i < 16; i++){
    float w = clamp(oct - float(i), 0.0, 1.0);
    if (w <= 0.0) break;
    float n = 1.0 - abs(noised(p).x * 2.0 - 1.0);
    n *= n;
    a += w * b * n * prev;
    prev = clamp(n * 1.6, 0.0, 1.0);
    b *= 0.5; p = WR_M2 * p * 2.07;
  }
  return a;
}
// plain fbm, value ~0..1
float wrFbm(vec2 p, float oct){
  float a = 0.0, b = 0.5;
  for (int i = 0; i < 16; i++){
    float w = clamp(oct - float(i), 0.0, 1.0);
    if (w <= 0.0) break;
    a += w * b * noised(p).x;
    b *= 0.5; p = WR_M2 * p * 2.03;
  }
  return a;
}
// fbm with derivatives: (value ~0..1, d/dx, d/dy) in p-space
vec3 wrFbmD(vec2 p, int octaves, float gain){
  vec3 s = vec3(0.0); float a = 0.5, f = 1.0;
  for (int i = 0; i < octaves; i++){
    vec3 n = noised(p * f);
    s += vec3(n.x, n.yz * f) * a;
    a *= gain; f *= 2.0;
  }
  return s;
}
/**
 * Directional "erosion" gabor noise (after Clay John / Fewes): stripes that run down the
 * slope given by dir, with phase-coherent cells → branching ridges and gullies.
 * Returns (value -1..1, d/dx, d/dy).
 */
vec3 wrErosionCell(vec2 p, vec2 dir){
  vec2 ip = floor(p), fp = fract(p);
  const float F = 6.2831853;
  vec3 va = vec3(0.0); float wt = 0.0;
  for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++){
    vec2 o = vec2(float(i), float(j));
    vec2 h = wrHash22(ip - o) * 0.5;
    vec2 pp = fp + o - h;
    float w = exp(-dot(pp, pp) * 2.0);
    wt += w;
    float mag = dot(pp, dir);
    va += vec3(cos(mag * F), -sin(mag * F) * dir) * w;
  }
  return va / wt;
}
/**
 * Multi-octave erosion. p in "tiles", slope = gradient of the base relief in the same space.
 * Returns x = eroded offset in -1..1 (roughly), yz = accumulated slope.
 */
vec3 wrErosion(vec2 p, vec2 slope, float slopeStrength, float branch, int octaves){
  vec2 dir = slope.yx * vec2(1.0, -1.0) * slopeStrength;
  vec3 h = vec3(0.0); float a = 0.5, f = 1.0;
  for (int i = 0; i < octaves; i++){
    h += wrErosionCell(p * f, dir + h.zy * vec2(1.0, -1.0) * branch) * a * vec3(1.0, f, f);
    a *= 0.5; f *= 2.0;
  }
  return h;
}
`;

const SURFACE_STRUCT_GLSL = /* glsl */ `
struct WrSurface {
  vec3 pos;      // world position
  vec3 n;        // detailed normal
  vec3 nLo;      // macro normal (height-map frequency)
  float h;       // height (m)
  float slope;   // 0 flat … 1 vertical (detailed)
  float slopeLo; // macro slope
  float dist;    // distance to camera
  float mw;      // min wavelength at this pixel
  vec3 albedo;
  float rough;
  float spec;
  float snow;
  vec3 emissive;
};
`;

const COMMON_GLSL = /* glsl */ `
uniform vec3 uCamPos;
uniform float uBaseCell, uGridN, uLevels, uPixelAngle, uMinWave, uTime, uWaterLevel, uDetailWave;
uniform vec4 uCloudShadow;   // strength, scale, offsetX, offsetZ
uniform vec2 uCloudShadowRange;   // coverage thresholds (lo, hi)
uniform sampler2D uHFine, uHCoarse;
uniform vec4 uFineRect, uCoarseRect;   // originX, originZ, 1/size, texel(m)

// baked macro relief (fine map near the region centre, coarse map beyond)
float wrBaseH(vec2 p){
  vec2 uvc = (p - uCoarseRect.xy) * uCoarseRect.z;
  vec2 tc = textureLod(uHCoarse, uvc, 0.0).rg;
  float hc = tc.r + tc.g;
  vec2 uvf = (p - uFineRect.xy) * uFineRect.z;
  vec2 d = abs(uvf - 0.5) * 2.0;
  float w = 1.0 - smoothstep(0.84, 0.985, max(d.x, d.y));
  if (w <= 0.0) return hc;
  vec2 tf = textureLod(uHFine, uvf, 0.0).rg;
  return mix(hc, tf.r + tf.g, w);
}
// texel size of whichever map is in effect at p
float wrBaseTexel(vec2 p){
  vec2 d = abs((p - uFineRect.xy) * uFineRect.z - 0.5) * 2.0;
  return mix(uFineRect.w, uCoarseRect.w, smoothstep(0.84, 0.985, max(d.x, d.y)));
}
// macro gradient (dh/dx, dh/dz) by central differences one texel apart
vec2 wrBaseGrad(vec2 p, float e){
  return vec2(wrBaseH(p + vec2(e, 0.0)) - wrBaseH(p - vec2(e, 0.0)),
              wrBaseH(p + vec2(0.0, e)) - wrBaseH(p - vec2(0.0, e))) / (2.0 * e);
}
`;

const TERRAIN_H_GLSL = /* glsl */ `
// full height: baked relief + procedural detail below the map resolution
float wrTerrainH(vec2 p, float minWave){
  float h = wrBaseH(p);
  if (minWave < uDetailWave){
    float e = uFineRect.w;
    vec2 g = wrBaseGrad(p, e);
    float slope = 1.0 - 1.0 / sqrt(1.0 + dot(g, g));
    h += wrDetailH(p, minWave, h, slope);
  }
  return h;
}
`;

const CLOUD_SHADOW_GLSL = /* glsl */ `
float wrCloudShadow(vec2 xz){
  if (uCloudShadow.x <= 0.0) return 1.0;
  float c = sfbm((xz + uCloudShadow.zw) / uCloudShadow.y);
  return 1.0 - uCloudShadow.x * smoothstep(uCloudShadowRange.x, uCloudShadowRange.y, c);
}
`;

const SHADE_GLSL = /* glsl */ `
#if SHADOW_STEPS > 0
float wrTerrainShadow(vec3 pos, vec3 L){
  if (L.y < -0.05) return 0.0;
  float res = 1.0;
  float t = 10.0;
  for (int i = 0; i < SHADOW_STEPS; i++){
    vec3 p = pos + L * t;
    float d = p.y - wrBaseH(p.xz);
    res = min(res, 9.0 * d / t);
    if (res < 0.02) break;
    t += clamp(d * 0.6, 12.0 + t * 0.10, 900.0);
  }
  return smoothstep(0.0, 1.0, res);
}
#else
float wrTerrainShadow(vec3 pos, vec3 L){ return 1.0; }
#endif

vec3 wrShade(WrSurface s, vec3 rd, vec3 L, vec3 lightCol){
  float ndl = max(dot(s.n, L), 0.0);
  float sh = ndl > 0.0 ? wrTerrainShadow(s.pos + vec3(0.0, 1.5, 0.0) + s.nLo * 2.0, L) : 0.0;
  // soften the macro terminator so faces turning away don't go flat
  float macro = smoothstep(-0.12, 0.22, dot(s.nLo, L));
  float cs = wrCloudShadow(s.pos.xz);
  vec3 direct = lightCol * ndl * sh * macro * cs;
  // sky light with a cheap openness term from the macro slope
  float occ = 0.5 + 0.5 * s.nLo.y;
  vec3 amb = wrAmbient(s.n) * occ;
  // bounce from sun-lit ground on the opposite side
  vec3 Lb = normalize(vec3(-L.x, 0.0, -L.z) + 1e-4);
  vec3 bounce = lightCol * 0.06 * max(dot(s.n, Lb), 0.0) * (0.4 + 0.6 * cs);
  vec3 col = s.albedo * (direct + amb + bounce);
  vec3 hv = normalize(L - rd);
  float spec = pow(max(dot(s.n, hv), 0.0), mix(160.0, 12.0, s.rough)) * s.spec;
  col += lightCol * spec * sh * cs;
  col += s.emissive;
  return col;
}
`;

const VERT = /* glsl */ `
attribute float aLevel;
varying vec3 vWorld;
varying float vLevel;
void main(){
  float s = uBaseCell * exp2(aLevel);
  vec2 cam = uCamPos.xz;
  vec2 center = floor(cam / (2.0 * s) + 0.5) * (2.0 * s);
  vec2 xz = center + position.xz * s;
  float r = (uGridN * 0.5 - 3.0) * s;
  float dist = length(xz - cam);
  float k = aLevel >= uLevels - 0.5 ? 0.0 : smoothstep(0.72 * r, 0.96 * r, dist);
  vec2 idx = floor(xz / s + 0.5);
  xz -= mod(idx, 2.0) * s * k;
  float sEff = s * (1.0 + k);
  float h = wrTerrainH(xz, max(sEff * 2.0, uMinWave));
  vWorld = vec3(xz.x, h, xz.y);
  vLevel = aLevel;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;

const FRAG = /* glsl */ `
varying vec3 vWorld;
varying float vLevel;
void main(){
  float s = uBaseCell * exp2(vLevel);
  float r = (uGridN * 0.5 - 3.0) * s;
  float d2 = length(vWorld.xz - uCamPos.xz);
  if (vLevel < uLevels - 0.5 && d2 > r) discard;
  if (vLevel > 0.5 && d2 < r * 0.49) discard;

  vec3 rd = vWorld - uCamPos;
  float dist = length(rd);
  rd /= dist;
  float mw = max(dist * uPixelAngle * 1.6, uMinWave);
  vec2 p = vWorld.xz;

  // macro normal from the height map (smooth: central differences one texel apart)
  float te = max(wrBaseTexel(p), mw * 0.5);
  float hb = wrBaseH(p);
  vec2 g = wrBaseGrad(p, te);
  vec3 nLo = normalize(vec3(-g.x, 1.0, -g.y));
  float slopeLo = 1.0 - nLo.y;

  // detail: forward differences of the procedural layer
  float h0 = hb;
  vec2 gd = g;
  if (mw < uDetailWave){
    float e = max(mw * 0.5, 0.03);
    float d0 = wrDetailH(p, mw, hb, slopeLo);
    float dx = wrDetailH(p + vec2(e, 0.0), mw, hb, slopeLo);
    float dz = wrDetailH(p + vec2(0.0, e), mw, hb, slopeLo);
    h0 += d0;
    gd += vec2(dx - d0, dz - d0) / e;
  }

  WrSurface sf;
  sf.pos = vec3(p.x, h0, p.y);
  sf.n = normalize(vec3(-gd.x, 1.0, -gd.y));
  sf.nLo = nLo;
  sf.h = h0;
  sf.slope = 1.0 - sf.n.y;
  sf.slopeLo = slopeLo;
  sf.dist = dist;
  sf.mw = mw;
  sf.albedo = vec3(0.3);
  sf.rough = 1.0;
  sf.spec = 0.0;
  sf.snow = 0.0;
  sf.emissive = vec3(0.0);
  wrSurface(sf);

  vec3 L = uSunDir.y > -0.06 ? uSunDir : uMoonDir;
  vec3 lightCol = uSunDir.y > -0.06 ? uSunColor : vec3(0.42, 0.55, 0.9) * 0.55 * uMoon * uNight;
  vec3 col = wrShade(sf, rd, L, lightCol);
  col = wrHeightFog(col, uCamPos, rd, dist);
  gl_FragColor = vec4(col, 1.0);
}
`;

const WATER_VERT = /* glsl */ `
uniform vec3 uCamPos; uniform float uWaterLevel; uniform float uWaterSize;
varying vec3 vWorld;
void main(){
  vec2 xz = position.xz * uWaterSize + uCamPos.xz;
  vWorld = vec3(xz.x, uWaterLevel, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const WATER_FRAG = /* glsl */ `
uniform vec3 uShallow, uDeep; uniform float uAbsorb, uWaves, uFoam;
varying vec3 vWorld;

vec3 wrWaveNormal(vec2 p, float dist){
  float t = uTime;
  vec2 d = vec2(0.0);
  // drifting layers; fine ripples fade with distance so the far field doesn't sparkle-alias
  d += noised(p * 0.035 + vec2(t * 0.06, t * 0.04)).yz * 0.9 * exp(-dist * 0.00035);
  d += noised(p * 0.11 + vec2(-t * 0.10, t * 0.13)).yz * 0.55 * exp(-dist * 0.0012);
  d += noised(p * 0.43 + vec2(t * 0.31, -t * 0.22)).yz * 0.35 * exp(-dist * 0.006);
  d += noised(p * 1.7 + vec2(-t * 0.6, t * 0.5)).yz * 0.18 * exp(-dist * 0.03);
  d *= uWaves * 0.2;
  return normalize(vec3(-d.x, 1.0, -d.y));
}

void main(){
  vec3 rd = vWorld - uCamPos;
  float dist = length(rd);
  rd /= dist;
  vec2 p = vWorld.xz;
  float ground = wrBaseH(p);
  float depth = uWaterLevel - ground;
  if (depth < -0.5) discard;

  vec3 n = wrWaveNormal(p, dist);
  float ndv = max(dot(-rd, n), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  vec3 rr = reflect(rd, n);
  rr.y = abs(rr.y) + 0.003;
  rr = normalize(rr);
  vec3 refl = wrSkyBase(rr);

#if REFLECT_STEPS > 0
  // march the reflected ray against the height map → mountains mirrored in the lake
  {
    float t = 40.0;
    float hit = 0.0;
    vec3 pr = vWorld;
    for (int i = 0; i < REFLECT_STEPS; i++){
      pr = vWorld + rr * t;
      float hh = wrBaseH(pr.xz);
      if (hh > pr.y){ hit = 1.0; break; }
      t += max(50.0, (pr.y - hh) * 0.8 + t * 0.12);
    }
    if (hit > 0.5){
      // cheap shading of the mirrored land: sample the macro normal for a sun term, tint by altitude, fog
      vec2 gg = wrBaseGrad(pr.xz, wrBaseTexel(pr.xz) * 2.0);
      vec3 nn = normalize(vec3(-gg.x, 1.0, -gg.y));
      float hgt = pr.y - uWaterLevel;
      vec3 land = mix(vec3(0.045, 0.07, 0.04), vec3(0.17, 0.16, 0.15), smoothstep(700.0, 1500.0, hgt));
      land = mix(land, vec3(0.8, 0.83, 0.88), smoothstep(1500.0, 2000.0, hgt) * smoothstep(0.75, 0.5, 1.0 - nn.y));
      vec3 L0 = uSunDir.y > -0.06 ? uSunDir : uMoonDir;
      vec3 lit = land * (wrAmbient(nn) + uSunColor * max(dot(nn, L0), 0.0) * 0.8);
      lit = wrFog(lit, t + dist, rr);
      refl = mix(refl, lit, 0.9);
    }
  }
#endif

  vec3 L = uSunDir.y > -0.06 ? uSunDir : uMoonDir;
  vec3 lightCol = uSunDir.y > -0.06 ? uSunColor : vec3(0.42, 0.55, 0.9) * 0.55 * uMoon * uNight;
  float cs = wrCloudShadow(p);
  // sun glitter: tight core + broad sheen
  float rl = max(dot(rr, L), 0.0);
  refl += lightCol * (pow(rl, 900.0) * 30.0 + pow(rl, 90.0) * 0.6 + pow(rl, 12.0) * 0.05) * cs;

  // water body: in-scattered light, tinted by depth
  float dd = max(depth, 0.0);
  float tr = exp(-dd * uAbsorb);
  vec3 body = mix(uDeep, uShallow, tr);
  vec3 lightIn = wrAmbient(vec3(0.0, 1.0, 0.0)) * 0.55 + lightCol * 0.16 * max(L.y, 0.0) * cs;
  body *= lightIn;

  vec3 col = mix(body, refl, fres);
  float alpha = mix(1.0 - tr * 0.85, 1.0, fres);

  // shoreline foam / wet edge
  if (uFoam > 0.0){
    float fn = snoise(p * 0.8 + uTime * 0.1) * 0.6 + snoise(p * 3.1 - uTime * 0.25) * 0.4;
    float band = smoothstep(1.1, 0.0, dd + sin(uTime * 0.7 + p.x * 0.05 + p.y * 0.04) * 0.25);
    float foam = smoothstep(0.5, 0.85, band * (0.5 + fn)) * uFoam;
    col = mix(col, vec3(0.85) * (lightIn * 1.6 + lightCol * 0.5 * cs), foam);
    alpha = max(alpha, foam);
  }
  alpha *= smoothstep(-0.5, 0.2, depth);

  col = wrHeightFog(col, uCamPos, rd, dist);
  gl_FragColor = vec4(col, alpha);
}
`;

const BAKE_FRAG = (profile: TerrainProfile) => /* glsl */ `
${NOISED_GLSL}
${TERRAIN_HELPERS_GLSL}
uniform float uWaterLevel;
${profile.macro}
uniform vec2 uOrigin; uniform float uSize; uniform vec2 uRange;
in vec2 vUv; out vec4 fragColor;
void main(){
  vec2 p = uOrigin + vUv * uSize;
  float h = wrMacroH(p);
  float t = clamp((h - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0) * 65535.0;
  float hi = floor(t / 256.0);
  fragColor = vec4(hi / 255.0, (t - hi * 256.0) / 255.0, 0.0, 1.0);
}`;

/** CPU-side copy of a baked terrain region. */
export class HeightField {
  /** optional fallback used outside this field's area (the coarse map) */
  fallback: HeightField | null = null;
  constructor(
    readonly data: Float32Array,
    readonly res: number,
    readonly originX: number,
    readonly originZ: number,
    readonly size: number,
  ) {}

  contains(x: number, z: number, margin = 0): boolean {
    return x >= this.originX + margin && z >= this.originZ + margin && x <= this.originX + this.size - margin && z <= this.originZ + this.size - margin;
  }

  /** Bilinear macro height at world (x, z) (without the fine procedural detail, which is < ~1–3 m). */
  heightAt(x: number, z: number): number {
    if (this.fallback && !this.contains(x, z, this.size * 0.08)) {
      // mirror the shader's fine→coarse blend closely enough for path planning
      if (!this.contains(x, z, this.size * 0.01)) return this.fallback.heightAt(x, z);
    }
    const { res, data } = this;
    let u = ((x - this.originX) / this.size) * res - 0.5;
    let v = ((z - this.originZ) / this.size) * res - 0.5;
    u = Math.min(res - 1.001, Math.max(0, u));
    v = Math.min(res - 1.001, Math.max(0, v));
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    const fx = u - x0;
    const fy = v - y0;
    const i = y0 * res + x0;
    const a = data[i];
    const b = data[i + 1];
    const c = data[i + res];
    const d = data[i + res + 1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  }

  normalAt(x: number, z: number, out = new THREE.Vector3(), e = this.size / this.res): THREE.Vector3 {
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return out.set(-hx, 2 * e, -hz).normalize();
  }

  /** Highest ground within a radius (coarse) — for keeping cameras clear of ridges. */
  maxAround(x: number, z: number, radius: number, samples = 8): number {
    let m = this.heightAt(x, z);
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      m = Math.max(m, this.heightAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius));
    }
    return m;
  }
}

export class Terrain {
  /** add this to your scene */
  readonly object = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly water: THREE.Mesh | null = null;
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly profile: TerrainProfile;
  /** CPU copy of the fine map (falls back to the coarse map outside it) */
  readonly field: HeightField;
  /** drift of the cloud shadows, m/s */
  cloudWind = new THREE.Vector2(6, 2.5);
  private opts: Required<Omit<TerrainOptions, 'center' | 'mapRes'>>;
  private maps: THREE.DataTexture[] = [];

  /**
   * Bakes the height maps (synchronous GPU work — do it in a scene's init, behind the fade).
   */
  constructor(renderer: THREE.WebGLRenderer, atmo: Atmosphere, profile: TerrainProfile, options: TerrainOptions) {
    const tier = options.tier;
    this.profile = profile;
    this.opts = {
      tier,
      baseCell: options.baseCell ?? 2,
      levels: options.levels ?? 9,
      gridN: options.gridN ?? (tier === 0 ? 80 : tier === 1 ? 112 : 144),
      minWave: options.minWave ?? (tier === 0 ? 0.5 : 0.25),
      cloudShadow: options.cloudShadow ?? 0.55,
    };
    const { baseCell, levels, gridN } = this.opts;
    const [cx, cz] = options.center ?? [0, 0];
    const res = options.mapRes ?? (tier === 0 ? 1024 : tier === 1 ? 1536 : 2048);
    const fineSize = profile.fineSize ?? 16000;
    const coarseSize = profile.coarseSize ?? 72000;

    const fine = bakeHeights(renderer, profile, cx, cz, fineSize, res);
    const coarse = bakeHeights(renderer, profile, cx, cz, coarseSize, res);
    fine.fallback = coarse;
    this.field = fine;
    const texFine = heightTexture(fine);
    const texCoarse = heightTexture(coarse);
    this.maps.push(texFine, texCoarse);

    this.uniforms = {
      ...atmo.uniforms,
      ...(profile.uniforms ?? {}),
      uNoiseD: { value: getPackedNoise() },
      uNoiseS: { value: getSmoothNoise() },
      uCamPos: { value: new THREE.Vector3() },
      uBaseCell: { value: baseCell },
      uGridN: { value: gridN },
      uLevels: { value: levels },
      uPixelAngle: { value: 0.001 },
      uMinWave: { value: this.opts.minWave },
      uTime: { value: 0 },
      uWaterLevel: { value: profile.waterLevel ?? -1e5 },
      uDetailWave: { value: profile.detail ? (fineSize / res) * 3 : 0 },
      uCloudShadow: { value: new THREE.Vector4(this.opts.cloudShadow, 2600, 0, 0) },
      uCloudShadowRange: { value: new THREE.Vector2(0.48, 0.72) },
      uHFine: { value: texFine },
      uHCoarse: { value: texCoarse },
      uFineRect: { value: new THREE.Vector4(fine.originX, fine.originZ, 1 / fineSize, fineSize / res) },
      uCoarseRect: { value: new THREE.Vector4(coarse.originX, coarse.originZ, 1 / coarseSize, coarseSize / res) },
    };

    // grid: integer lattice coordinates in [-N/2, N/2]
    const half = gridN / 2;
    const verts = new Float32Array((gridN + 1) * (gridN + 1) * 3);
    let vi = 0;
    for (let z = 0; z <= gridN; z++)
      for (let x = 0; x <= gridN; x++) {
        verts[vi++] = x - half;
        verts[vi++] = 0;
        verts[vi++] = z - half;
      }
    const idx = new Uint32Array(gridN * gridN * 6);
    let ii = 0;
    for (let z = 0; z < gridN; z++)
      for (let x = 0; x < gridN; x++) {
        const a = z * (gridN + 1) + x;
        const b = a + 1;
        const c = a + gridN + 1;
        const d = c + 1;
        // alternate diagonals so the morph to the coarser lattice stays symmetric
        if ((x + z) % 2 === 0) {
          idx[ii++] = a; idx[ii++] = c; idx[ii++] = b;
          idx[ii++] = b; idx[ii++] = c; idx[ii++] = d;
        } else {
          idx[ii++] = a; idx[ii++] = c; idx[ii++] = d;
          idx[ii++] = a; idx[ii++] = d; idx[ii++] = b;
        }
      }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const lv = new Float32Array(levels);
    for (let i = 0; i < levels; i++) lv[i] = i;
    geo.setAttribute('aLevel', new THREE.InstancedBufferAttribute(lv, 1));
    geo.instanceCount = levels;

    const detail = profile.detail ?? 'float wrDetailH(vec2 p, float minWave, float baseH, float slope){ return 0.0; }';
    const lib = `${NOISED_GLSL}\n${TERRAIN_HELPERS_GLSL}\n${COMMON_GLSL}\n${detail}\n${TERRAIN_H_GLSL}`;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      defines: { SHADOW_STEPS: tier === 2 ? 28 : tier === 1 ? 18 : 10 },
      vertexShader: `${lib}\n${VERT}`,
      fragmentShader: `${SKY_GLSL}\n${lib}\n${SURFACE_STRUCT_GLSL}\n${profile.surface}\n${CLOUD_SHADOW_GLSL}\n${SHADE_GLSL}\n${FRAG}`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.object.add(this.mesh);

    if (profile.waterLevel !== null) {
      const look: WaterLook = { shallow: 0x2f9c98, deep: 0x06283a, absorb: 0.09, waves: 0.5, foam: 0.6, ...(profile.water ?? {}) };
      const waterUniforms = {
        ...this.uniforms,
        uWaterSize: { value: baseCell * Math.pow(2, levels - 1) * half },
        uShallow: { value: new THREE.Color(look.shallow) },
        uDeep: { value: new THREE.Color(look.deep) },
        uAbsorb: { value: look.absorb },
        uWaves: { value: look.waves },
        uFoam: { value: look.foam },
      };
      const wmat = new THREE.ShaderMaterial({
        uniforms: waterUniforms,
        defines: { REFLECT_STEPS: tier === 2 ? 28 : tier === 1 ? 18 : 10 },
        vertexShader: WATER_VERT,
        fragmentShader: `${SKY_GLSL}\n${lib}\n${CLOUD_SHADOW_GLSL}\n${WATER_FRAG}`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const water = new THREE.Mesh(buildWaterFan(tier === 0 ? 40 : 64, 28), wmat);
      water.frustumCulled = false;
      water.renderOrder = 10;
      this.object.add(water);
      (this as { water: THREE.Mesh | null }).water = water;
    }
  }

  /** Outer radius of the terrain mesh in metres. */
  get radius() {
    const { baseCell, levels, gridN } = this.opts;
    return baseCell * Math.pow(2, levels - 1) * (gridN / 2);
  }

  /** Ground height incl. water surface (what a camera should stay above). */
  surfaceAt(x: number, z: number): number {
    const h = this.field.heightAt(x, z);
    return this.profile.waterLevel !== null ? Math.max(h, this.profile.waterLevel) : h;
  }

  /**
   * Exact surface heights (baked relief + procedural detail, as rendered) for a list of points.
   * One-off GPU round trip — use at init for placing objects on the ground.
   * @param xz flat array [x0, z0, x1, z1, …]  @returns heights in metres
   */
  queryHeights(renderer: THREE.WebGLRenderer, xz: ArrayLike<number>): Float32Array {
    const n = Math.floor(xz.length / 2);
    const out = new Float32Array(n);
    if (n === 0) return out;
    const w = Math.min(n, 1024);
    const h = Math.ceil(n / w);
    const pts = new Float32Array(w * h * 4);
    for (let i = 0; i < n; i++) {
      pts[i * 4] = xz[i * 2];
      pts[i * 4 + 1] = xz[i * 2 + 1];
    }
    const ptsTex = new THREE.DataTexture(pts, w, h, THREE.RGBAFormat, THREE.FloatType);
    ptsTex.minFilter = ptsTex.magFilter = THREE.NearestFilter;
    ptsTex.needsUpdate = true;
    const [lo, hi] = [this.profile.range[0] - 200, this.profile.range[1] + 200];
    const detail = this.profile.detail ?? 'float wrDetailH(vec2 p, float minWave, float baseH, float slope){ return 0.0; }';
    const pass = new FullscreenPass(
      `${NOISED_GLSL}\n${TERRAIN_HELPERS_GLSL}\n${COMMON_GLSL}\n${detail}\n${TERRAIN_H_GLSL}
      uniform highp sampler2D uPts; uniform vec2 uRange;
      in vec2 vUv; out vec4 fragColor;
      void main(){
        vec2 p = texelFetch(uPts, ivec2(gl_FragCoord.xy), 0).rg;
        float t = clamp((wrTerrainH(p, uMinWave) - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0) * 65535.0;
        float hi = floor(t / 256.0);
        fragColor = vec4(hi / 255.0, (t - hi * 256.0) / 255.0, 0.0, 1.0);
      }`,
      { ...this.uniforms, uPts: { value: ptsTex }, uRange: { value: new THREE.Vector2(lo, hi) } },
    );
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, colorSpace: THREE.NoColorSpace });
    const prev = renderer.getRenderTarget();
    pass.render(renderer, rt);
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
    renderer.setRenderTarget(prev);
    const k = (hi - lo) / 65535;
    for (let i = 0; i < n; i++) out[i] = lo + (px[i * 4] * 256 + px[i * 4 + 1]) * k;
    pass.dispose();
    rt.dispose();
    ptsTex.dispose();
    return out;
  }

  /** Call every frame before rendering. `viewportHeightPx` = drawing-buffer height. */
  update(camera: THREE.PerspectiveCamera, viewportHeightPx: number, dt: number) {
    const u = this.uniforms;
    (u.uCamPos.value as THREE.Vector3).copy(camera.position);
    u.uPixelAngle.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, viewportHeightPx);
    u.uTime.value += dt;
    const cs = u.uCloudShadow.value as THREE.Vector4;
    cs.z += this.cloudWind.x * dt;
    cs.w += this.cloudWind.y * dt;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    if (this.water) {
      this.water.geometry.dispose();
      (this.water.material as THREE.Material).dispose();
    }
    this.maps.forEach((m) => m.dispose());
  }
}

/** Evaluate the profile's macro function over a square region and read it back. */
export function bakeHeights(renderer: THREE.WebGLRenderer, profile: TerrainProfile, cx: number, cz: number, size: number, res: number): HeightField {
  const rt = new THREE.WebGLRenderTarget(res, res, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    colorSpace: THREE.NoColorSpace,
  });
  const [lo, hi] = profile.range;
  // texel centres are at origin + (i + 0.5) * size / res
  const pass = new FullscreenPass(BAKE_FRAG(profile), {
    ...(profile.uniforms ?? {}),
    uNoiseD: { value: getPackedNoise() },
    uNoiseS: { value: getSmoothNoise() },
    uWaterLevel: { value: profile.waterLevel ?? -1e5 },
    uOrigin: { value: new THREE.Vector2(cx - size / 2, cz - size / 2) },
    uSize: { value: size },
    uRange: { value: new THREE.Vector2(lo, hi) },
  });
  const prev = renderer.getRenderTarget();
  pass.render(renderer, rt);
  const px = new Uint8Array(res * res * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, res, res, px);
  renderer.setRenderTarget(prev);
  pass.dispose();
  rt.dispose();
  const data = new Float32Array(res * res);
  const k = (hi - lo) / 65535;
  for (let i = 0; i < data.length; i++) data[i] = lo + (px[i * 4] * 256 + px[i * 4 + 1]) * k;
  return new HeightField(data, res, cx - size / 2, cz - size / 2, size);
}

/**
 * Upload a height field as an RG16F texture. Height = R + G where R is a multiple of 64 m
 * (exact in half float) and G the remainder (≈3 cm precision) — hardware bilinear filtering
 * of half floats is core WebGL2, and filtering both channels with the same weights sums correctly.
 */
function heightTexture(f: HeightField): THREE.DataTexture {
  const n = f.res * f.res;
  const out = new Uint16Array(n * 2);
  for (let i = 0; i < n; i++) {
    const h = f.data[i];
    const coarse = Math.floor(h / 64) * 64;
    out[i * 2] = THREE.DataUtils.toHalfFloat(coarse);
    out[i * 2 + 1] = THREE.DataUtils.toHalfFloat(h - coarse);
  }
  const tex = new THREE.DataTexture(out, f.res, f.res, THREE.RGFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function buildWaterFan(segments: number, rings: number): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0];
  const idx: number[] = [];
  for (let r = 1; r <= rings; r++) {
    const rad = Math.pow(r / rings, 3.2); // dense near the camera
    for (let s = 0; s < segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      pos.push(Math.cos(a) * rad, 0, Math.sin(a) * rad);
    }
  }
  for (let s = 0; s < segments; s++) idx.push(0, 1 + ((s + 1) % segments), 1 + s);
  for (let r = 1; r < rings; r++) {
    const a0 = 1 + (r - 1) * segments;
    const b0 = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const s1 = (s + 1) % segments;
      idx.push(a0 + s, a0 + s1, b0 + s, a0 + s1, b0 + s1, b0 + s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

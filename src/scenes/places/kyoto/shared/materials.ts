import * as THREE from 'three';
import { Atmosphere, SKY_GLSL } from '@/gfx/atmosphere';
import type { Builder } from './builder';
import { makeNoiseTexture, makeSignAtlas, type SignAtlas } from './textures';

/**
 * Shader library for the Kyoto scenes. One vertex layout (see builder.ts), one lighting
 * model, many surface "kinds" selected at compile time:
 *
 *   wood · plaster · tile · stone · bamboo · matte      lit, procedural detail from one noise texture
 *   lattice    kōshi / mushiko: slats in front of back-lit paper, analytic parallax + anti-aliasing
 *   paper      lantern / andon / shoji paper (emissive, follows uLampOn and/or daylight)
 *   sign       atlas-textured cloth & boards & lettered lanterns (optional sway)
 *   foliage    leaves, moss (two-sided, translucent, sway)
 *   flat       far silhouettes (hills, distant roofs) with their own fog scale
 *   ground     wet granite paving with planar reflections, puddles and rain rings
 *   floor      tatami / polished boards with planar reflection (tea house)
 *   water      small still water surfaces
 *   glass      wind-chime glass
 *
 * Lighting = hemispheric sky ambient × baked AO + sun/moon × analytic shadow hook
 *          + baked lamp irradiance × uLampOn + wet sheen (sky fresnel) + shared fog.
 * Everything is linear HDR; no tone mapping here.
 */

export interface KitOptions {
  tier: number;
  /** GLSL defining `float kyShadow(vec3 w, vec3 n)` (direct-light visibility). */
  shadowGLSL?: string;
  /** GLSL defining `vec3 kyAmbient(vec3 n, vec3 w)` (defaults to wrAmbient). */
  ambientGLSL?: string;
  /** GLSL defining `vec3 kyFogged(vec3 col, vec3 w, vec3 rd, float dist)` */
  fogGLSL?: string;
}

const VERT = /* glsl */ `
attribute vec3 aCol; attribute vec4 aProp; attribute vec4 aExt; attribute vec3 aLamp;
uniform float uTime; uniform vec4 uWind;
varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying vec3 vCol; varying vec4 vProp; varying vec4 vExt; varying vec3 vLamp;
#ifdef K_REFLECT
uniform mat4 uReflMat; varying vec4 vRefl;
#endif
void main(){
  vec3 p = position;
  #ifdef K_SWAY
    float ph = aExt.z * 6.2831 + uTime * (0.9 + aExt.z * 0.7);
    float s = sin(ph) * 0.6 + sin(ph * 2.31 + 1.3 + position.x * 1.7) * 0.4;
    #ifdef K_FOLIAGE
      p.x += s * aExt.w * uWind.y;
      p.z += cos(ph * 0.8 + position.y * 2.0) * aExt.w * uWind.y * 0.7;
    #else
      p += normal * s * aExt.w * uWind.x;
    #endif
  #endif
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv; vCol = aCol; vProp = aProp; vExt = aExt; vLamp = aLamp;
  #ifdef K_REFLECT
    vRefl = uReflMat * w;
  #endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG_HEAD = /* glsl */ `
uniform vec3 uLightDir; uniform vec3 uLightColor;
uniform float uLampOn, uWet, uRain, uTime, uAmbBoost;
uniform vec3 uLampTint;
uniform sampler2D uNoise;
varying vec3 vW; varying vec3 vN; varying vec2 vUv; varying vec3 vCol; varying vec4 vProp; varying vec4 vExt; varying vec3 vLamp;

vec3 kyEnv(vec3 r){
  vec3 c = mix(uSkyHorizon, uSkyZenith, clamp(r.y * 1.5, 0.0, 1.0));
  return mix(c, uAmbientGround * 1.4, clamp(-r.y * 3.0, 0.0, 1.0));
}
float kyFlicker(vec3 w){
  return 1.0 + 0.035 * sin(uTime * 7.1 + w.z * 0.83) * sin(uTime * 2.7 + w.x * 1.1);
}
`;

const DEFAULT_SHADOW = /* glsl */ `float kyShadow(vec3 w, vec3 n){ return 1.0; }`;
const DEFAULT_AMBIENT = /* glsl */ `vec3 kyAmbient(vec3 n, vec3 w){ return wrAmbient(n); }`;
const DEFAULT_FOG = /* glsl */ `vec3 kyFogged(vec3 col, vec3 w, vec3 rd, float dist){ return wrFog(col, dist, rd); }`;

const FRAG_LIGHT = /* glsl */ `
// diffuse + wet sheen. V points to the camera.
vec3 kyLit(vec3 albedo, vec3 n, float ao, float gloss, vec3 V){
  vec3 amb = kyAmbient(n, vW) * ao * uAmbBoost;
  float ndl = max(dot(n, uLightDir), 0.0);
  vec3 sun = uLightColor * ndl * kyShadow(vW, n);
  vec3 lamp = vLamp * uLampOn * kyFlicker(vW);
  vec3 col = albedo * (amb + sun + lamp);
  float nv = max(dot(n, V), 0.0);
  float fr = pow(1.0 - nv, 4.0);
  vec3 R = reflect(-V, n);
  col += kyEnv(R) * uAmbBoost * gloss * (0.035 + 0.55 * fr) * ao;
  col += lamp * gloss * (0.05 + 0.5 * fr);
  return col;
}
`;

const FRAG_KINDS = /* glsl */ `
#ifdef K_SIGN
uniform sampler2D uAtlas;
#endif
#ifdef K_REFLECT
uniform sampler2D uRefl; uniform float uReflOn; varying vec4 vRefl;
vec3 kyReflTap(vec2 uv, float bias){
  return texture2D(uRefl, clamp(uv, vec2(0.002), vec2(0.998)), bias).rgb;
}
// streaky reflection: taps spread along screen-vertical, wider with roughness
vec3 kyReflection(vec2 uv, float rough, float dither){
  float spread = rough * 0.22;
  float bias = rough * 5.0;
  #if TIER >= 1
  vec3 c = kyReflTap(uv, bias) * 0.28;
  c += kyReflTap(uv + vec2(0.0, spread * (0.30 + 0.2 * dither)), bias + 0.5) * 0.22;
  c += kyReflTap(uv - vec2(0.0, spread * (0.26 + 0.2 * dither)), bias + 0.5) * 0.20;
  c += kyReflTap(uv + vec2(0.0, spread * (0.72 + 0.3 * dither)), bias + 1.0) * 0.16;
  c += kyReflTap(uv - vec2(0.0, spread * (0.62 + 0.3 * dither)), bias + 1.0) * 0.14;
  #else
  vec3 c = kyReflTap(uv, bias) * 0.4;
  c += kyReflTap(uv + vec2(0.0, spread * (0.45 + 0.3 * dither)), bias + 0.8) * 0.32;
  c += kyReflTap(uv - vec2(0.0, spread * (0.40 + 0.3 * dither)), bias + 0.8) * 0.28;
  #endif
  return c;
}
#endif

#if defined(K_GROUND) || defined(K_WATER) || defined(K_FLOOR)
// expanding rain rings; returns xz normal offset
vec2 kyRipple(vec2 p, float scale, float t){
  vec2 g = p * scale;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  vec3 h = hash33(vec3(id, 3.7));
  float tt = fract(t * (0.55 + h.z * 0.5) + h.x * 9.0);
  vec2 d = f - (h.xy - 0.5) * 0.55;
  float r = length(d);
  float w = r - tt * 0.44;
  float ring = sin(w * 52.0) * exp(-w * w * 260.0) * (1.0 - tt) * (1.0 - tt);
  return d / max(r, 1e-3) * ring;
}
#endif

void main(){
  vec3 Vv = cameraPosition - vW;
  float dist = length(Vv);
  vec3 V = Vv / dist;
  vec3 N = normalize(vN);
  #ifdef K_TWOSIDED
    if (!gl_FrontFacing) N = -N;
  #endif
  float ao = vProp.z;
  vec3 col;

#if defined(K_WOOD)
  vec2 g = vUv * vec2(0.33, 7.0);
  float n1 = texture2D(uNoise, g).r;
  float n2 = texture2D(uNoise, vUv * vec2(0.09, 0.9) + 0.37).g;
  vec3 albedo = vCol * (0.62 + 0.5 * n1 + 0.3 * (n2 - 0.5));
  // optional rafter / batten stripes (aProp.w = period in m)
  if (vProp.w > 0.001) {
    float fw = fwidth(vUv.y) / vProp.w;
    float x = fract(vUv.y / vProp.w);
    float th = vExt.x > 0.001 ? vExt.x : 0.5;
    float st = smoothstep(th - fw, th + fw, abs(x - 0.5) * 2.0);
    albedo *= mix(1.0, mix(0.34, mix(0.62, 0.95, th), smoothstep(0.2, 0.6, fw)), st);
  }
  float gloss = vProp.x * mix(0.3, 1.0, uWet) * (0.6 + 0.8 * n1);
  col = kyLit(albedo, N, ao, gloss, V);
  col += albedo * vProp.y;

#elif defined(K_PLASTER)
  float n = texture2D(uNoise, vUv * 0.11).g;
  float st = texture2D(uNoise, vec2(vUv.x * 0.7, vUv.y * 0.045)).r;
  float sp = texture2D(uNoise, vUv * 1.9).r;
  vec3 albedo = vCol * (0.84 + 0.2 * n + 0.06 * (sp - 0.5));
  albedo *= 1.0 - 0.22 * smoothstep(0.45, 0.9, st) * (0.4 + 0.6 * uWet);
  col = kyLit(albedo, N, ao, vProp.x * uWet * 0.5, V);

#elif defined(K_TILE)
  float n = texture2D(uNoise, vUv * vec2(0.6, 0.35)).g;
  float sp = texture2D(uNoise, vUv * 2.3).r;
  // tile courses down the slope
  float cw = 0.235;
  float c = fract(vUv.y / cw);
  float fw = fwidth(vUv.y) / cw;
  float line = smoothstep(0.0, 0.10 + fw, c) * (1.0 - smoothstep(0.93 - fw, 1.0, c) * 0.5);
  line = mix(line, 0.86, smoothstep(0.15, 0.6, fw));
  float tid = hash12(floor(vec2(vUv.x / 0.27, vUv.y / cw)));
  // painted-on ribs for far roofs without ribbed geometry (aProp.w = rib period)
  if (vProp.w > 0.001) {
    float rx = abs(fract(vUv.x / vProp.w) - 0.5) * 2.0;
    float rfw = fwidth(vUv.x) / vProp.w;
    float rib = smoothstep(0.55 - rfw, 0.75 + rfw, rx);
    line *= mix(mix(0.62, 1.12, rib), 0.85, smoothstep(0.2, 0.6, rfw));
  }
  vec3 albedo = vCol * (0.72 + 0.28 * n + 0.1 * (sp - 0.5) + 0.12 * (tid - 0.5)) * mix(0.5, 1.0, line);
  float gloss = vProp.x * mix(0.35, 1.0, uWet) * (0.7 + 0.5 * sp);
  gloss *= 1.0 - smoothstep(0.25, 1.2, fwidth(vUv.x) / 0.27) * 0.6;
  // courses tilt the normal slightly so wet tiles catch the sky in rows
  col = kyLit(albedo, N, ao, gloss, V);

#elif defined(K_STONE)
  float sp = texture2D(uNoise, vUv * 2.6).r;
  float n = texture2D(uNoise, vUv * 0.21).g;
  vec3 albedo = vCol * (0.7 + 0.35 * sp + 0.25 * (n - 0.5));
  // moss creeping in from damp places (aProp.w)
  float moss = smoothstep(0.62 - vProp.w * 0.6, 0.78 - vProp.w * 0.5, texture2D(uNoise, vUv * 0.37 + 0.11).b + (N.y * 0.12)) * step(0.01, vProp.w);
  albedo = mix(albedo, vec3(0.06, 0.11, 0.025) * (0.7 + 0.8 * sp), moss);
  albedo *= mix(1.0, 0.62, uWet * 0.8);
  col = kyLit(albedo, N, ao, vProp.x * mix(0.3, 1.0, uWet) * (1.0 - moss), V);

#elif defined(K_MATTE)
  vec3 albedo = vCol;
  col = kyLit(albedo, N, ao, vProp.x, V);
  // soft rim from the sky so dark figures separate from the background
  col += kyEnv(N) * uAmbBoost * pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.12 * ao;
  col += albedo * vProp.y;

#elif defined(K_BAMBOO)
  // aExt.x = strip period (m) along u; aExt.y = node spacing (m) along v
  float P = max(vExt.x, 0.005);
  float xi = floor(vUv.x / P);
  float x = fract(vUv.x / P) - 0.5;
  float fw = fwidth(vUv.x) / P;
  float h = hash11(xi * 1.37 + 3.1);
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N) + vec3(1e-4, 0.0, 0.0));
  if (vExt.z > 0.5) T = vec3(0.0, 1.0, 0.0);     // horizontal reeds: round across v
  float k = 1.0 - smoothstep(0.2, 0.7, fw);
  vec3 n2 = normalize(N + T * x * 1.7 * k);
  float gap = smoothstep(0.38, 0.5, abs(x)) * k;
  float node = 0.0;
  if (vExt.y > 0.001) {
    float ny = fract(vUv.y / vExt.y + h);
    node = (1.0 - smoothstep(0.0, 0.035, abs(ny - 0.5))) * k;
  }
  float sp = texture2D(uNoise, vec2(xi * 0.13, vUv.y * 0.6)).g;
  vec3 albedo = vCol * (0.72 + 0.4 * h * k + 0.25 * (sp - 0.5)) * (1.0 - 0.72 * gap) * (1.0 - 0.45 * node);
  albedo *= mix(1.0, 0.75, uWet * 0.7);
  col = kyLit(albedo, n2, ao * (1.0 - 0.5 * gap), vProp.x * mix(0.35, 1.0, uWet), V);

#elif defined(K_LATTICE)
  // ---- kōshi: vertical slats (period P, width S, depth D) in front of a paper plane
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 Vt = vec3(dot(V, T), V.y, max(dot(V, N), 0.06));
  float P = vExt.x; float S = vExt.y * P; float D = vExt.z; float G = P - S;
  float fwu = fwidth(vUv.x);
  float x = fract(vUv.x / P) * P;
  float shift = -Vt.x / Vt.z * D;
  float aa = fwu * 0.75 + 1e-4;
  float front = 1.0 - smoothstep(S - aa, S + aa, x) + smoothstep(P - aa, P + aa, x) + (1.0 - smoothstep(-aa, aa, x));
  front = clamp(front, 0.0, 1.0);
  float xe = x + shift;
  float pass = smoothstep(S - aa, S + aa, xe) * (1.0 - smoothstep(P - aa, P + aa, xe));
  // analytic coverage for when the slats are thinner than a pixel
  float aFront = S / P;
  float aPass = max(0.0, G - abs(shift)) / P;
  float k = smoothstep(0.16, 0.45, fwu / P);
  front = mix(front, aFront, k);
  pass = mix(pass * (1.0 - front), aPass, k);
  float sideF = clamp(1.0 - front - pass, 0.0, 1.0);

  // what is behind: paper at depth D + 2 cm
  vec2 up = vUv + vec2(-Vt.x, -Vt.y) / Vt.z * (D + 0.02);
  float lit = vExt.w * mix(0.16, 1.0, uLampOn) * kyFlicker(vW * 3.0);
  float pn = texture2D(uNoise, up * 0.19 + 0.5).g;
  // light is strongest around lamp height inside, falls off to the edges
  float vfall = 0.55 + 0.45 * smoothstep(-0.2, 0.9, up.y) * (1.0 - 0.5 * smoothstep(1.2, 2.4, up.y));
  // shoji kumiko shadows on the paper
  float ku = abs(fract(up.x / 0.28) - 0.5) * 0.28;
  float kv = abs(fract(up.y / 0.42) - 0.5) * 0.42;
  float kum = 1.0 - 0.3 * (1.0 - smoothstep(0.004, 0.012 + fwu, min(ku, kv)));
  kum = mix(kum, 0.93, k);
  vec3 paper = vec3(1.0, 0.63, 0.30) * (lit * 2.6 * vfall * (0.72 + 0.5 * pn) * kum);
  // unlit: pale paper / dark room catching a little sky
  vec3 paperDay = mix(vec3(0.5, 0.47, 0.4), vec3(0.03, 0.035, 0.04), vProp.w) * kyAmbient(N, vW) * uAmbBoost * 0.55 * kum;
  paper += paperDay;
  // horizontal tie rails behind the slats
  float rv = abs(fract(up.y / 0.74 + 0.31) - 0.5) * 0.74;
  float rail = 1.0 - smoothstep(0.014, 0.02 + fwidth(vUv.y), rv);
  rail = mix(rail, 0.05, k);

  float sid = floor(vUv.x / P);
  float gn = texture2D(uNoise, vec2(sid * 0.173, vUv.y * 0.35)).r;
  vec3 wood = vCol * (0.7 + 0.45 * gn);
  vec3 frontC = kyLit(wood, N, ao, vProp.x * mix(0.3, 1.0, uWet), V);
  vec3 sideC = wood * (kyAmbient(N, vW) * uAmbBoost * ao * 0.35 + paper * 0.22 + vLamp * uLampOn * 0.3);
  vec3 backC = mix(paper, wood * (kyAmbient(N, vW) * uAmbBoost * 0.12 + paper * 0.05), rail);
  col = frontC * front + sideC * sideF + backC * pass;

#elif defined(K_PAPER)
  // aExt: x day level · y rib frequency (per m along u) · z lantern-centre shading · w shoji grid
  float level = vProp.y * mix(vExt.x, 1.0, uLampOn) * kyFlicker(vW * 2.0);
  float nv = abs(dot(N, V));
  vec3 e = vCol * level * mix(1.0, 0.4 + 0.8 * nv, vExt.z);
  float pn = texture2D(uNoise, vUv * 0.9).g;
  e *= 0.85 + 0.3 * pn;
  float grid = 1.0;
  if (vExt.w > 0.5) {
    float gu = abs(fract(vUv.x / 0.235) - 0.5) * 0.235;
    float gv = abs(fract(vUv.y / 0.33) - 0.5) * 0.33;
    float fw = fwidth(vUv.x) + fwidth(vUv.y);
    grid = smoothstep(0.006, 0.010 + fw, min(gu, gv));
  }
  if (vExt.y > 0.5) e *= 0.82 + 0.18 * cos(vUv.x * vExt.y);
  // daylight coming through the paper (aProp.w)
  vec3 through = (uAmbientSky * 1.6 + uLightColor * 0.06) * uAmbBoost * vProp.w * (0.8 + 0.3 * pn);
  vec3 albedo = vCol * 0.75;
  col = kyLit(albedo, N, ao, 0.0, V) * 0.7 + e + vCol * through;
  col *= mix(0.12, 1.0, grid);

#elif defined(K_SIGN)
  vec4 t = texture2D(uAtlas, vUv);
  vec3 albedo = t.rgb * vCol;
  float level = vProp.y * mix(vExt.x, 1.0, uLampOn) * kyFlicker(vW * 2.0);
  float nv = abs(dot(N, V));
  col = kyLit(albedo, N, ao, vProp.x * uWet, V);
  // back-lit translucency for cloth (aProp.w): lamp light from behind shows through
  col += albedo * vLamp * uLampOn * vProp.w * 0.6;
  col += albedo * level * mix(1.0, 0.35 + 0.85 * nv, vExt.y);

#elif defined(K_FOLIAGE)
  float n = texture2D(uNoise, vUv * 0.8).g;
  vec3 albedo = vCol * (0.7 + 0.6 * n);
  albedo *= mix(1.0, 0.8, uWet * 0.6);
  vec3 amb = kyAmbient(N, vW) * ao * uAmbBoost;
  float ndl = dot(N, uLightDir);
  vec3 sun = uLightColor * (max(ndl, 0.0) * 0.8 + max(-ndl, 0.0) * 0.55 * vProp.w) * kyShadow(vW, N);
  col = albedo * (amb + sun + vLamp * uLampOn);
  col += kyEnv(reflect(-V, N)) * uAmbBoost * vProp.x * uWet * 0.12 * ao;

#elif defined(K_FLAT)
  vec3 albedo = vCol;
  col = albedo * kyAmbient(N, vW) * uAmbBoost * ao + albedo * max(dot(N, uLightDir), 0.0) * uLightColor * 0.5;
  col += vCol * vProp.y * mix(vExt.y, 1.0, uLampOn);
  dist *= max(vExt.x, 0.0001);

#elif defined(K_WATER)
  vec2 rp = kyRipple(vW.xz, 9.0, uTime) * uRain + kyRipple(vW.xz + 3.3, 5.5, uTime * 0.8 + 2.0) * uRain;
  rp += vec2(sin(vW.x * 23.0 + uTime * 1.3), cos(vW.z * 19.0 - uTime * 1.1)) * 0.012;
  vec3 n2 = normalize(vec3(rp.x * 0.6, 1.0, rp.y * 0.6));
  float nv = max(dot(n2, V), 0.0);
  float fr = 0.04 + 0.96 * pow(1.0 - nv, 4.0);
  vec3 R = reflect(-V, n2);
  col = vCol * kyAmbient(N, vW) * uAmbBoost * 0.3 * ao + kyEnv(R) * uAmbBoost * fr * (0.7 + 0.3 * ao) * 1.4;
  col += vLamp * uLampOn * (0.15 + fr) * 0.8;

#elif defined(K_GLASS)
  float nv = abs(dot(N, V));
  float fr = pow(1.0 - nv, 2.0);
  vec3 R = reflect(-V, N);
  vec3 env = kyEnv(R) * uAmbBoost;
  float glint = pow(max(dot(R, normalize(vec3(0.3, 0.5, 0.6))), 0.0), 24.0) + pow(max(dot(R, normalize(vec3(-0.5, 0.3, -0.4))), 0.0), 16.0);
  col = vCol * (env * (0.5 + 2.0 * fr) + vLamp * uLampOn * (0.5 + 1.5 * fr + glint * 6.0)) + env * glint * 3.0;
  float alpha = clamp(0.22 + fr * 0.6 + glint, 0.0, 1.0);
  col = kyFogged(col, vW, -V, dist);
  gl_FragColor = vec4(col, alpha);
  return;

#elif defined(K_GROUND)
  // ---- wet granite paving. vUv = lane space metres (u across, v along)
  vec2 q = vUv;
  vec2 cs = vec2(0.64, 0.32);
  float row = floor(q.y / cs.y);
  float off = mod(row, 2.0) * 0.5 + hash11(row * 0.731) * 0.22;
  vec2 gq = vec2(q.x / cs.x + off, q.y / cs.y);
  vec2 id = floor(gq);
  vec2 f = fract(gq);
  vec3 h = hash33(vec3(id, 7.3));
  vec2 e = min(f, 1.0 - f) * cs;
  float dj = min(e.x, e.y);
  float aa = max(fwidth(q.x), fwidth(q.y));
  float jfade = 1.0 / (1.0 + aa * 22.0);
  float joint = (1.0 - smoothstep(0.006, 0.012 + aa, dj)) * jfade;
  float sp = texture2D(uNoise, q * 1.9).r;
  float broad = texture2D(uNoise, q * 0.043 + 0.21).g;
  float broad2 = texture2D(uNoise, q * 0.137 + 0.63).b;
  // earth / gravel variant (side passages): aProp.w
  float earth = vProp.w;
  vec3 albedo = vCol * (0.78 + 0.34 * h.x * jfade + 0.2 * (sp - 0.5) + 0.2 * (broad2 - 0.5));
  albedo *= mix(vec3(1.0), vec3(1.06, 0.99, 0.9), h.y * jfade);
  albedo = mix(albedo, vCol * vec3(0.5, 0.44, 0.36) * (0.7 + 0.6 * sp), earth);
  joint *= 1.0 - earth;
  albedo *= 1.0 - 0.55 * joint;

  float wet = uWet;
  float pud = smoothstep(0.50, 0.63, broad * 0.62 + broad2 * 0.38 + vExt.y) * smoothstep(0.2, 0.75, wet);
  // water also sits in the joints and against worn stone centres
  float water = clamp(max(pud, joint * wet), 0.0, 1.0);
  albedo *= mix(1.0, 0.5, wet * (0.75 + 0.25 * pud));

  // per-stone tilt + rounded edges; flat in puddles
  vec2 tilt = (h.yz - 0.5) * 0.05 * jfade + (sp - 0.5) * 0.03;
  vec2 rip = vec2(0.0);
  #if TIER >= 1
  rip = (kyRipple(q, 3.1, uTime) + kyRipple(q + 5.7, 5.3, uTime * 1.13 + 3.0) * 0.7) * uRain;
  #else
  rip = kyRipple(q, 3.6, uTime) * uRain;
  #endif
  rip *= 1.0 / (1.0 + aa * 60.0);
  vec2 nxz = mix(tilt, vec2(0.0), pud) + rip * mix(0.05, 0.22, pud);
  vec3 n2 = normalize(vec3(nxz.x, 1.0, nxz.y));
  // rotate from flat ground into the lane's tilted plane
  n2 = normalize(n2 + N - vec3(0.0, 1.0, 0.0));

  float nv = max(dot(N, V), 0.0);
  float F = 0.03 + 0.97 * pow(1.0 - nv, 3.2);
  float rough = mix(mix(0.46, 0.2, wet) * (0.75 + 0.5 * h.x), 0.035, pud);
  rough = mix(rough, 0.7, earth * (1.0 - pud));
  vec3 lit = albedo * (kyAmbient(N, vW) * ao * uAmbBoost + uLightColor * max(dot(n2, uLightDir), 0.0) * kyShadow(vW, N) + vLamp * uLampOn * kyFlicker(vW));
  // reflection
  vec2 ruv = vRefl.xy / vRefl.w;
  // a tilted normal moves the mirrored ray: horizontal shift shrinks at grazing angles, vertical does not
  ruv += vec2(nxz.x * (0.25 + nv), nxz.y) * 0.75;
  float dither = texture2D(uNoise, gl_FragCoord.xy / 256.0).a;
  vec3 refl = kyReflection(ruv, rough, dither) * uReflOn + kyEnv(reflect(-V, n2)) * uAmbBoost * (1.0 - uReflOn);
  float strength = mix(0.0, mix(0.5, 1.0, pud), smoothstep(0.0, 0.35, wet)) * mix(1.0, 0.25, earth * (1.0 - pud));
  col = lit * (1.0 - F * strength * 0.7) + refl * F * strength;
  // lamp glints dancing on the rings
  col += vLamp * uLampOn * length(rip) * 0.6 * water;

#elif defined(K_FLOOR)
  // ---- tea house floor. aProp.w: 0 = polished boards, 1 = tatami. vUv metres.
  float tat = vProp.w;
  vec3 albedo; float rough; float F0;
  if (tat > 0.5) {
    // rush weave: fine lines along u, per-mat tint (aExt.x = mat id)
    float w1 = texture2D(uNoise, vec2(vUv.x * 0.35, vUv.y * 22.0)).r;
    float w2 = texture2D(uNoise, vec2(vUv.x * 0.07, vUv.y * 3.0) + vExt.x * 0.37).g;
    float fine = 0.5 + 0.5 * sin(vUv.y * 2100.0);
    float fw = fwidth(vUv.y) * 2100.0;
    fine = mix(fine, 0.5, smoothstep(1.0, 3.0, fw));
    albedo = vCol * (0.74 + 0.3 * w1 + 0.22 * (w2 - 0.5) + 0.1 * (fine - 0.5));
    rough = 0.5; F0 = 0.02;
  } else {
    float bid = floor(vUv.y / 0.16);
    float hb = hash11(bid * 3.17 + 1.0);
    float g1 = texture2D(uNoise, vec2(vUv.x * 0.21 + hb * 7.0, vUv.y * 5.5)).r;
    float g2 = texture2D(uNoise, vec2(vUv.x * 0.05 + hb * 3.0, vUv.y * 0.9)).g;
    float sd = abs(fract(vUv.y / 0.16) - 0.5) * 0.16;
    float seam = 1.0 - smoothstep(0.0765 - fwidth(vUv.y), 0.08, sd) * 0.55;
    albedo = vCol * (0.66 + 0.4 * g1 + 0.3 * (g2 - 0.5) + 0.2 * (hb - 0.5)) * seam;
    rough = 0.10 + 0.1 * g1 + vExt.y * 0.2; F0 = 0.045;
    // rain wets the outer boards (aExt.y = exposure)
    albedo *= mix(1.0, 0.7, vExt.y * uWet);
  }
  float nv = max(dot(N, V), 0.0);
  float F = F0 + (1.0 - F0) * pow(1.0 - nv, mix(3.4, 4.5, tat));
  vec3 lit = albedo * (kyAmbient(N, vW) * ao * uAmbBoost + uLightColor * max(dot(N, uLightDir), 0.0) * kyShadow(vW, N) + vLamp * uLampOn * kyFlicker(vW));
  vec2 ruv = vRefl.xy / vRefl.w;
  float dither = texture2D(uNoise, gl_FragCoord.xy / 256.0).a;
  vec2 wob = (texture2D(uNoise, vUv * vec2(0.5, 6.0)).rg - 0.5) * mix(0.012, 0.03, tat);
  vec3 refl = kyReflection(ruv + wob, rough, dither) * uReflOn;
  col = lit * (1.0 - F * 0.6) + refl * F * mix(1.0, 0.55, tat);
#else
  col = vCol;
#endif

  col = kyFogged(col, vW, -V, dist);
  gl_FragColor = vec4(col, 1.0);
}`;

const KIND_DEFS: Record<string, { defines: string[]; side?: THREE.Side; transparent?: boolean; depthWrite?: boolean; alphaTest?: boolean }> = {
  wood: { defines: ['K_WOOD'] },
  wood2: { defines: ['K_WOOD', 'K_TWOSIDED'], side: THREE.DoubleSide },
  plaster: { defines: ['K_PLASTER'] },
  tile: { defines: ['K_TILE'] },
  stone: { defines: ['K_STONE'] },
  matte: { defines: ['K_MATTE'] },
  matte2: { defines: ['K_MATTE', 'K_TWOSIDED'], side: THREE.DoubleSide },
  bamboo: { defines: ['K_BAMBOO', 'K_TWOSIDED'], side: THREE.DoubleSide },
  lattice: { defines: ['K_LATTICE'] },
  paper: { defines: ['K_PAPER', 'K_TWOSIDED'], side: THREE.DoubleSide },
  sign: { defines: ['K_SIGN', 'K_TWOSIDED', 'K_SWAY'], side: THREE.DoubleSide },
  foliage: { defines: ['K_FOLIAGE', 'K_TWOSIDED', 'K_SWAY'], side: THREE.DoubleSide },
  flat: { defines: ['K_FLAT'] },
  ground: { defines: ['K_GROUND', 'K_REFLECT'] },
  floor: { defines: ['K_FLOOR', 'K_REFLECT'] },
  water: { defines: ['K_WATER'] },
  glass: { defines: ['K_GLASS', 'K_TWOSIDED'], side: THREE.DoubleSide, transparent: true, depthWrite: false },
};

export class KyotoKit {
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly noise: THREE.DataTexture;
  readonly atlas: SignAtlas;
  private mats = new Map<string, THREE.ShaderMaterial>();
  private frag: string;

  constructor(
    private atmo: Atmosphere,
    private opts: KitOptions,
  ) {
    this.noise = makeNoiseTexture();
    this.atlas = makeSignAtlas();
    this.uniforms = {
      ...atmo.uniforms,
      uTime: { value: 0 },
      uLightDir: { value: new THREE.Vector3(0, 1, 0) },
      uLightColor: { value: new THREE.Color(0, 0, 0) },
      uLampOn: { value: 1 },
      uLampTint: { value: new THREE.Color(1, 0.62, 0.3) },
      uWet: { value: 1 },
      uRain: { value: 1 },
      uAmbBoost: { value: 1 },
      uWind: { value: new THREE.Vector4(0.02, 0.01, 0, 0) },
      uNoise: { value: this.noise },
      uAtlas: { value: this.atlas.texture },
      uRefl: { value: null },
      uReflMat: { value: new THREE.Matrix4() },
      uReflOn: { value: 0 },
    };
    this.frag =
      SKY_GLSL + FRAG_HEAD + (opts.shadowGLSL ?? DEFAULT_SHADOW) + (opts.ambientGLSL ?? DEFAULT_AMBIENT) + (opts.fogGLSL ?? DEFAULT_FOG) + FRAG_LIGHT + FRAG_KINDS;
  }

  /** add scene-specific uniforms referenced by the GLSL hooks */
  addUniforms(u: Record<string, THREE.IUniform>) {
    Object.assign(this.uniforms, u);
    for (const m of this.mats.values()) Object.assign(m.uniforms, u);
  }

  material(kind: string): THREE.ShaderMaterial {
    let m = this.mats.get(kind);
    if (m) return m;
    const def = KIND_DEFS[kind] ?? KIND_DEFS.matte;
    const defines: Record<string, string | number> = { TIER: this.opts.tier };
    for (const d of def.defines) defines[d] = 1;
    m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: this.frag,
      defines,
      side: def.side ?? THREE.FrontSide,
      transparent: !!def.transparent,
      depthWrite: def.depthWrite ?? true,
    });
    // uniforms object is shared by reference between all materials of the kit
    m.uniforms = this.uniforms;
    m.name = `kyoto-${kind}`;
    this.mats.set(kind, m);
    return m;
  }

  /**
   * Turn a builder into meshes: one per bucket. Buckets whose key ends in '~d' are detail
   * (layer 0 only); everything else is also put on layer 1 so cheap reflection passes can
   * render just the big shapes.
   */
  meshes(b: Builder, parent: THREE.Object3D): Map<string, THREE.Mesh> {
    const out = new Map<string, THREE.Mesh>();
    for (const [key, geo] of b.geometries()) {
      const [kind, tag] = key.split('~');
      const mesh = new THREE.Mesh(geo, this.material(kind));
      mesh.name = key;
      mesh.frustumCulled = false;
      if (tag !== 'd') mesh.layers.enable(1);
      if (kind === 'glass') mesh.renderOrder = 10;
      parent.add(mesh);
      out.set(key, mesh);
    }
    return out;
  }

  /** per-frame: copy the sun/moon light from the atmosphere */
  update(dt: number) {
    this.uniforms.uTime.value += dt;
    (this.uniforms.uLightDir.value as THREE.Vector3).copy(this.atmo.lightDir);
    (this.uniforms.uLightColor.value as THREE.Color).copy(this.atmo.lightColor);
  }

  dispose() {
    this.noise.dispose();
    this.atlas.texture.dispose();
    for (const m of this.mats.values()) m.dispose();
  }
}

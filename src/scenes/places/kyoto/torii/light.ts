import * as THREE from 'three';
import { SKY_GLSL, type Atmosphere } from '@/gfx/atmosphere';
import { clamp, rng, smoothstep } from '@/core/math';
import { D, HROOF, HTOP, Layout, PR, S0, S1, SPLIT, W } from './layout';

/**
 * Shared light model of the torii path.
 *
 * - `uPathMap`  world xz → path space (s, u, ground height, heading), so any shader can ask
 *               "where am I relative to the tunnel?"
 * - `uOcc`      1-D occupancy of the pillar rows / lintels along s (mip-mapped → penumbra and
 *               pre-filtered visibility for the volumetric march)
 * - canopy      sun-space projected noise = light leaking through the forest roof
 * - `uLampMap`  baked lantern light (intensity + dominant direction) for dusk / night / rain
 *
 * Direct sun at a point = canopy(P) × Π(1 − occupancy of each pillar row the ray crosses).
 * This gives analytic stripe shadows on the steps, light slabs in the mist and it follows the
 * time of day for free.
 */

export const VERMILION = new THREE.Color(0.6, 0.068, 0.02);

const OCC_W = 4096;

export class ToriiLight {
  readonly uniforms: Record<string, THREE.IUniform>;
  readonly pathMap: THREE.DataTexture;
  readonly occ: THREE.DataTexture;
  readonly lampMap: THREE.DataTexture;
  readonly noise: THREE.DataTexture;
  /** 0..1 weather wetness, shaft strength etc. are plain numbers eased by the scene */
  private tmp = new THREE.Vector3();

  constructor(
    private atmo: Atmosphere,
    layout: Layout,
  ) {
    this.pathMap = bakePathMap(layout);
    this.occ = bakeOcc(layout);
    this.lampMap = bakeLampMap(layout);
    this.noise = makeNoise();
    const b = layout.bounds;
    const ref = this.pathMap.userData.ref as THREE.Vector3;
    this.uniforms = {
      ...atmo.uniforms,
      uPathMap: { value: this.pathMap },
      uPathRect: { value: new THREE.Vector4(b.minX, b.minZ, 1 / (b.maxX - b.minX), 1 / (b.maxZ - b.minZ)) },
      uPathRef: { value: ref },
      uOcc: { value: this.occ },
      uOccRange: { value: new THREE.Vector3(S0, 1 / (S1 - S0), OCC_W / (S1 - S0)) },
      uNoiseTex: { value: this.noise },
      uLampMap: { value: this.lampMap },
      uLamp: { value: 0 },
      uLampColor: { value: new THREE.Color(1.0, 0.56, 0.2) },
      uLightDir: { value: new THREE.Vector3(0, 1, 0) },
      uLightColor: { value: new THREE.Color() },
      uLightX: { value: new THREE.Vector3(1, 0, 0) },
      uLightY: { value: new THREE.Vector3(0, 0, 1) },
      uShaft: { value: 1 },
      uCanopyOpen: { value: 0 },
      uWet: { value: 0 },
      uSpot: { value: new THREE.Vector4(0, -100, 0, 1) },
      uBounce: { value: new THREE.Color() },
      uFogTint: { value: new THREE.Color(1, 1, 1) },
      uForestAmb: { value: 0.5 },
      uTime: { value: 0 },
    };
  }

  /** call every frame after atmo.update */
  update(dt: number, shaft: number) {
    const u = this.uniforms;
    const a = this.atmo;
    u.uTime.value += dt;
    const L = u.uLightDir.value as THREE.Vector3;
    L.copy(a.lightDir);
    // keep the light off the exact horizon so the projections stay well-conditioned
    if (L.y < 0.05) {
      L.y = 0.05;
      L.normalize();
    }
    // sun → moon hand-over happens at -3°: fade through black there
    const e = a.elevation;
    const hand = clamp(Math.abs(e + 3) / 2.5);
    (u.uLightColor.value as THREE.Color).copy(a.lightColor).multiplyScalar(hand * shaft);
    const X = u.uLightX.value as THREE.Vector3;
    X.set(L.z, 0, -L.x).normalize();
    (u.uLightY.value as THREE.Vector3).crossVectors(L, X).normalize();
    u.uShaft.value = shaft;
    // light scattered between the gates: saturated red-orange
    const lc = u.uLightColor.value as THREE.Color;
    const amb = a.uniforms.uAmbientSky.value;
    (u.uBounce.value as THREE.Color).setRGB(
      VERMILION.r * (lc.r * 0.2 + amb.r * 0.42),
      VERMILION.g * 1.6 * (lc.g * 0.2 + amb.g * 0.42),
      VERMILION.b * 1.6 * (lc.b * 0.2 + amb.b * 0.42),
    );
  }

  dispose() {
    this.pathMap.dispose();
    this.occ.dispose();
    this.lampMap.dispose();
    this.noise.dispose();
  }
}

// ------------------------------------------------------------------------------------------------

function bakePathMap(L: Layout) {
  const RES = 512;
  const b = L.bounds;
  // linear reference for s so the stored residual stays small (half-float precision)
  // least squares s ≈ ax + bz + c over the centre line
  let sx = 0, sz = 0, ss = 0, sxx = 0, szz = 0, sxz = 0, sxs = 0, szs = 0, n = 0;
  for (let s = S0; s <= S1; s += 0.5) {
    const p = L.pos(s, 0);
    sx += p.x; sz += p.z; ss += s; sxx += p.x * p.x; szz += p.z * p.z; sxz += p.x * p.z; sxs += p.x * s; szs += p.z * s; n++;
  }
  const mx = sx / n, mz = sz / n, ms = ss / n;
  const cxx = sxx / n - mx * mx, czz = szz / n - mz * mz, cxz = sxz / n - mx * mz, cxs = sxs / n - mx * ms, czs = szs / n - mz * ms;
  const det = cxx * czz - cxz * cxz || 1;
  const ra = (cxs * czz - czs * cxz) / det;
  const rb = (czs * cxx - cxs * cxz) / det;
  const rc = ms - ra * mx - rb * mz;

  const data = new Uint16Array(RES * RES * 4);
  const h = THREE.DataUtils.toHalfFloat;
  const o = { s: 0, u: 0, d: 0 };
  for (let j = 0; j < RES; j++) {
    const z = b.minZ + ((j + 0.5) / RES) * (b.maxZ - b.minZ);
    for (let i = 0; i < RES; i++) {
      const x = b.minX + ((i + 0.5) / RES) * (b.maxX - b.minX);
      L.nearest(x, z, o);
      const k = (j * RES + i) * 4;
      const far = smoothstep(7, 10.5, Math.abs(o.u));
      data[k] = h(clamp(o.s - (ra * x + rb * z + rc), -60, 60) * (1 - far));
      data[k + 1] = h(o.u + (30 - o.u) * far);
      data[k + 2] = h(L.ySmooth(o.s));
      data[k + 3] = h(L.heading(o.s));
    }
  }
  const t = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  t.userData.ref = new THREE.Vector3(ra, rb, rc);
  return t;
}

function bakeOcc(L: Layout) {
  const data = new Uint8Array(OCC_W * 4);
  const tpm = OCC_W / (S1 - S0);
  const paint = (s: number, half: number, ch: number) => {
    const a = (s - half - S0) * tpm;
    const b = (s + half - S0) * tpm;
    for (let i = Math.floor(a); i <= Math.floor(b); i++) {
      if (i < 0 || i >= OCC_W) continue;
      const cov = clamp(Math.min(i + 1, b) - Math.max(i, a));
      data[i * 4 + ch] = Math.min(255, data[i * 4 + ch] + cov * 255);
    }
  };
  for (const g of L.gates) {
    if (g.kind !== 0) continue;
    const ch = g.u0 === 0 ? 0 : 2;
    paint(g.s, PR * g.scale * 1.02, ch);
    paint(g.s, 0.125 * g.scale, ch + 1);
  }
  const t = new THREE.DataTexture(data, OCC_W, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function bakeLampMap(L: Layout) {
  const RES = 256;
  const b = L.bounds;
  const data = new Uint8Array(RES * RES * 4);
  for (let j = 0; j < RES; j++) {
    const z = b.minZ + ((j + 0.5) / RES) * (b.maxZ - b.minZ);
    for (let i = 0; i < RES; i++) {
      const x = b.minX + ((i + 0.5) / RES) * (b.maxX - b.minX);
      let I = 0, dx = 0, dz = 0;
      for (const l of L.lamps) {
        const ex = l.pos.x - x;
        const ez = l.pos.z - z;
        const d2 = ex * ex + ez * ez;
        if (d2 > 200) continue;
        const k = (l.power * 1.2) / (d2 + 1.2);
        const d = Math.sqrt(d2) + 0.4;
        I += k;
        dx += (ex / d) * k;
        dz += (ez / d) * k;
      }
      const k = (j * RES + i) * 4;
      data[k] = Math.round(255 * Math.sqrt(clamp(I / 1.6)));
      const m = I > 1e-5 ? 1 / I : 0;
      data[k + 1] = Math.round(127.5 + 127.5 * clamp(dx * m, -1, 1));
      data[k + 2] = Math.round(127.5 + 127.5 * clamp(dz * m, -1, 1));
      data[k + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** 256² tileable noise: R/G = fbm (two seeds), B = fine fbm, A = white */
function makeNoise() {
  const RES = 256;
  const data = new Uint8Array(RES * RES * 4);
  const r = rng(90210);
  const lattice = (period: number) => {
    const g = new Float32Array(period * period);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return (x: number, y: number) => {
      const fx = (x / RES) * period;
      const fy = (y / RES) * period;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      let tx = fx - ix;
      let ty = fy - iy;
      tx = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
      ty = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      const a = g[(iy % period) * period + (ix % period)];
      const b = g[(iy % period) * period + ((ix + 1) % period)];
      const c = g[((iy + 1) % period) * period + (ix % period)];
      const d = g[((iy + 1) % period) * period + ((ix + 1) % period)];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };
  };
  const fbm = (p0: number, oct: number) => {
    const ls = [] as ((x: number, y: number) => number)[];
    for (let o = 0; o < oct; o++) ls.push(lattice(p0 << o));
    const f = new Float32Array(RES * RES);
    let mn = 1e9, mx = -1e9;
    for (let y = 0; y < RES; y++)
      for (let x = 0; x < RES; x++) {
        let a = 0.5, s = 0;
        for (const l of ls) {
          s += a * l(x, y);
          a *= 0.5;
        }
        f[y * RES + x] = s;
        mn = Math.min(mn, s);
        mx = Math.max(mx, s);
      }
    for (let i = 0; i < f.length; i++) f[i] = (f[i] - mn) / (mx - mn);
    return f;
  };
  const R = fbm(4, 5);
  const G = fbm(8, 4);
  const B = fbm(32, 3);
  for (let i = 0; i < RES * RES; i++) {
    data[i * 4] = Math.round(R[i] * 255);
    data[i * 4 + 1] = Math.round(G[i] * 255);
    data[i * 4 + 2] = Math.round(B[i] * 255);
    data[i * 4 + 3] = Math.floor(r() * 256);
  }
  const t = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------------------------------------

const f = (v: number) => v.toFixed(4);

export const TORII_UNIFORMS_GLSL = /* glsl */ `
uniform sampler2D uPathMap;
uniform sampler2D uOcc;
uniform sampler2D uNoiseTex;
uniform sampler2D uLampMap;
uniform vec4 uPathRect;
uniform vec3 uPathRef;
uniform vec3 uOccRange;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec3 uLightX;
uniform vec3 uLightY;
uniform vec3 uBounce;
uniform vec3 uFogTint;
uniform vec3 uLampColor;
uniform float uLamp;
uniform float uShaft;
uniform float uCanopyOpen;
uniform float uWet;
uniform float uForestAmb;
uniform float uTime;
uniform vec4 uSpot;
const float TR_W = ${f(W)};
const float TR_HTOP = ${f(HTOP)};
const float TR_HROOF = ${f(HROOF)};
const float TR_D = ${f(D)};
const float TR_SPLIT0 = ${f(SPLIT[0])};
const float TR_SPLIT1 = ${f(SPLIT[1])};
`;

export const TORII_FUNCS_GLSL = /* glsl */ `
// world → path space: (s along the path, u to the right, height above the path, heading)
vec4 trPath(vec3 P){
  vec2 uv = (P.xz - uPathRect.xy) * uPathRect.zw;
  vec4 m = textureLod(uPathMap, uv, 0.0);
  return vec4(m.r + dot(P.xz, uPathRef.xy) + uPathRef.z, m.g, P.y - m.b, m.a);
}

// light leaking through the forest canopy, projected along the light direction
float trCanopyRaw(vec3 P, float lod){
  vec2 q = vec2(dot(P, uLightX), dot(P, uLightY));
  float n = textureLod(uNoiseTex, q * vec2(0.043, 0.015) + vec2(0.31, 0.77), lod).r;
  float n2 = textureLod(uNoiseTex, q * vec2(0.21, 0.075) + vec2(0.11, 0.53), lod).g;
  return n * 0.72 + n2 * 0.28;
}
float trCanopy(vec3 P, float u){
  float v = trCanopyRaw(P, 0.0);
  float open = uCanopyOpen + 0.07 * exp(-abs(u) * 0.25);
  float c = smoothstep(0.53 - open, 0.61 - open, v);
  vec3 d = P - uSpot.xyz;
  d -= uLightDir * dot(d, uLightDir);
  float sp = length(d) / uSpot.w;
  c = mix(c * smoothstep(1.0, 2.6, sp), 1.0, smoothstep(1.0, 0.45, sp));
  return c;
}
// low-frequency version (how sunny is this part of the forest in general)
float trCanopySoft(vec3 P){
  float v = trCanopyRaw(P, 3.0);
  return smoothstep(0.36 - uCanopyOpen, 0.66 - uCanopyOpen, v);
}

// extra pre-filter width (metres along s) — set by the volumetric march
float trBlur = 0.0;
float trWall(vec4 pc, vec3 l, float uk, vec4 chan){
  float t = (uk - pc.y) / l.y;
  if (t < 0.002 || t > 14.0) return 1.0;
  float hh = pc.z + l.z * t;
  if (hh > TR_HTOP || hh < -0.6) return 1.0;
  float ss = pc.x + l.x * t;
  float lod = log2(max(1.0, (0.012 + t * 0.022 + trBlur) * uOccRange.z));
  float o = dot(textureLod(uOcc, vec2((ss - uOccRange.x) * uOccRange.y, 0.5), lod), chan);
  return 1.0 - o * smoothstep(TR_HTOP, TR_HTOP - 0.3, hh);
}
float trRoof(vec4 pc, vec3 l, float uc, vec4 chan){
  if (l.z < 0.03 || pc.z > TR_HROOF) return 1.0;
  float du = pc.y - uc;
  if (abs(du) > TR_W) return 1.0;
  float t = (TR_HROOF - pc.z) / l.z;
  float uu = du + l.y * t;
  if (abs(uu) > TR_W + 0.4) return 1.0;
  float ss = pc.x + l.x * t;
  float spread = 0.6 * abs(l.x) / l.z;
  float lod = log2(max(1.0, (0.02 + t * 0.03 + spread + trBlur) * uOccRange.z));
  float o = dot(textureLod(uOcc, vec2((ss - uOccRange.x) * uOccRange.y, 0.5), lod), chan);
  return 1.0 - clamp(o * (1.0 + spread * 6.0), 0.0, 1.0);
}
// direct-light visibility through the gates for a path-space point
float trGates(vec4 pc){
  float th = pc.w;
  vec2 fw = vec2(-sin(th), -cos(th)), rt = vec2(cos(th), -sin(th));
  vec3 l = vec3(dot(uLightDir.xz, fw), dot(uLightDir.xz, rt), uLightDir.y);
  if (abs(l.y) < 0.03) l.y = l.y < 0.0 ? -0.03 : 0.03;
  float v = trWall(pc, l, TR_W, vec4(1, 0, 0, 0)) * trWall(pc, l, -TR_W, vec4(1, 0, 0, 0));
  v *= trRoof(pc, l, 0.0, vec4(0, 1, 0, 0));
  if (pc.x > TR_SPLIT0 - 1.0 && pc.x < TR_SPLIT1 + 1.0) {
    v *= trWall(pc, l, -TR_D + TR_W, vec4(0, 0, 1, 0)) * trWall(pc, l, -TR_D - TR_W, vec4(0, 0, 1, 0));
    v *= trRoof(pc, l, -TR_D, vec4(0, 0, 0, 1));
  }
  return v;
}
float trSunVis(vec3 P, vec4 pc){
  return trCanopy(P, pc.y) * trGates(pc);
}

// 0..1: how much this point is enclosed by the gate tunnel
float trInside(vec4 pc){
  vec4 dens = textureLod(uOcc, vec2((pc.x - uOccRange.x) * uOccRange.y, 0.5), 6.0);
  float a = smoothstep(TR_W + 0.5, TR_W - 0.15, abs(pc.y)) * clamp(dens.r * 2.4, 0.0, 1.0);
  float b = smoothstep(TR_W + 0.5, TR_W - 0.15, abs(pc.y + TR_D)) * clamp(dens.b * 2.4, 0.0, 1.0);
  return max(a, b) * smoothstep(TR_HTOP + 0.5, TR_HTOP - 0.5, pc.z);
}

// ambient: forest-dimmed sky + vermilion interreflection inside the tunnel
vec3 trAmbient(vec3 n, vec3 P, vec4 pc, float inside){
  vec3 amb = wrAmbient(n) * uForestAmb * mix(1.0, 0.42, inside);
  // green-ish fill from foliage
  amb *= vec3(0.9, 1.0, 0.92);
  vec2 away = -normalize(uLightDir.xz + 1e-4);
  float dirw = 0.42 + 0.58 * max(dot(n.xz, away), 0.0) + 0.35 * max(-n.y, 0.0);
  float sunny = 0.25 + 0.75 * trCanopySoft(P);
  amb += uBounce * inside * dirw * sunny;
  return amb;
}

// lantern light (baked intensity + dominant direction)
vec3 trLamp(vec3 P, vec3 n, float h){
  if (uLamp < 0.003) return vec3(0.0);
  vec2 uv = (P.xz - uPathRect.xy) * uPathRect.zw;
  vec4 m = textureLod(uLampMap, uv, 0.0);
  float I = m.r * m.r * 1.6;
  vec2 d = m.gb * 2.0 - 1.0;
  vec3 L = normalize(vec3(d.x, clamp((1.6 - h) * 0.45, -0.7, 0.9), d.y) + 1e-3);
  float ndl = clamp(dot(n, L) * 0.62 + 0.38, 0.0, 1.0);
  float fall = 1.0 / (1.0 + max(h - 2.6, 0.0) * 0.8 + max(-h - 0.4, 0.0) * 1.2);
  return uLampColor * (I * ndl * fall * uLamp * 3.2);
}

vec3 trFog(vec3 col, vec3 P){
  vec3 rd = P - cameraPosition;
  float dist = length(rd);
  rd /= max(dist, 1e-4);
  float b = uFogFalloff;
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float fg = uFogDensity / b * exp(-cameraPosition.y * b) * (1.0 - exp(-dist * ry * b)) / ry;
  fg = 1.0 - exp(-max(fg, 0.0));
  return mix(col, wrFogColor(rd) * uFogTint, fg);
}

// cheap triplanar-ish value noise from the shared texture
float trNoise(vec2 p){ return textureLod(uNoiseTex, p, 0.0).r; }
float trNoise3(vec3 p, vec3 n){
  vec3 w = abs(n); w /= (w.x + w.y + w.z);
  return texture(uNoiseTex, p.yz).g * w.x + texture(uNoiseTex, p.xz).g * w.y + texture(uNoiseTex, p.xy).g * w.z;
}
`;

export const TORII_GLSL = SKY_GLSL + TORII_UNIFORMS_GLSL + TORII_FUNCS_GLSL;

/** Standard vertex shader: world position + normal (supports instancing). */
export const STD_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
void main(){
  vec4 p = vec4(position, 1.0);
  vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    n = mat3(instanceMatrix) * n;
  #endif
  vec4 w = modelMatrix * p;
  vWorld = w.xyz;
  vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

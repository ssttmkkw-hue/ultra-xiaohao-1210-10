import * as THREE from 'three';
import type { Atmosphere } from '../atmosphere';
import { SKY_GLSL } from '../atmosphere';
import { getSmoothNoise } from '../noiseTex';
import { SHADOW_GLSL, type SunShadow } from './shadow';

/** Point lamps near the walk (exact) and endless lamp rows further away (nearest lamp in the row). */
export const MAX_LAMPS = 8;
export const MAX_ROWS = 3;

export function cityUniforms(atmo: Atmosphere, shadow: SunShadow) {
  const v4 = (n: number) => Array.from({ length: n }, () => new THREE.Vector4(0, -999, 0, 0));
  return {
    ...atmo.uniforms,
    ...shadow.uniforms,
    uNoiseS: { value: getSmoothNoise() as THREE.Texture },
    /** xyz position, w brightness */
    uLamps: { value: v4(MAX_LAMPS) },
    /** x, y, z of one lamp; w spacing along z */
    uRows: { value: v4(MAX_ROWS) },
    uLampCol: { value: new THREE.Color(1, 0.52, 0.2) },
    /** 0..1 lamps burning */
    uLamp: { value: 0 },
    /** share of lit windows */
    uLit: { value: 0 },
    uWet: { value: 0 },
    /** diffuse glow of the city at night */
    uGlow: { value: new THREE.Color(0, 0, 0) },
    /** height of the water; walls below +1 m go green. x level, y on/off, z ripple light */
    uTide: { value: new THREE.Vector3(0, 0, 0) },
  };
}
export type CityUniforms = ReturnType<typeof cityUniforms>;

const LIGHT = /* glsl */ `
#define NL ${MAX_LAMPS}
#define NR ${MAX_ROWS}
uniform sampler2D uNoiseS;
uniform vec4 uLamps[NL]; uniform vec4 uRows[NR];
uniform vec3 uLampCol, uGlow, uTide;
uniform float uLamp, uLit, uWet;
${SHADOW_GLSL}
float cn(vec2 p){ return texture2D(uNoiseS, p / 256.0).x; }
vec3 wrLampAt(vec3 lp, float k, vec3 p, vec3 n, vec3 v, float gloss, inout vec3 spec){
  vec3 d = lp - p; float d2 = dot(d, d); vec3 l = d / sqrt(d2);
  float a = k * 2.6 / (1.0 + d2 * 0.13) * smoothstep(1100.0, 200.0, d2);
  vec3 h = normalize(l - v);
  float nh = max(dot(n, h), 0.0);
  spec += uLampCol * a * (pow(nh, 26.0) * 1.2 + pow(nh, 160.0) * 7.0) * gloss;
  return uLampCol * a * max(dot(n, l) * 0.85 + 0.15, 0.0);
}
/* diffuse lamp light; specular part accumulates in spec */
vec3 wrLamps(vec3 p, vec3 n, vec3 v, float gloss, inout vec3 spec){
  if (uLamp < 0.01) return vec3(0.0);
  vec3 s = vec3(0.0);
  for (int i = 0; i < NL; i++) if (uLamps[i].w > 0.0) s += wrLampAt(uLamps[i].xyz, uLamps[i].w, p, n, v, gloss, spec);
  for (int i = 0; i < NR; i++) if (uRows[i].w > 0.0){
    vec3 lp = uRows[i].xyz;
    lp.z += round((p.z - lp.z) / uRows[i].w) * uRows[i].w;
    s += wrLampAt(lp, 1.0, p, n, v, gloss, spec);
  }
  spec *= uLamp;
  return s * uLamp;
}
vec3 wrDirect(out vec3 L){
  bool day = uSunDir.y > -0.05;
  L = day ? uSunDir : uMoonDir;
  return day ? uSunColor * smoothstep(-0.05, 0.02, uSunDir.y) : vec3(0.42, 0.55, 0.9) * 0.35 * uMoon * uNight;
}
/* what a glossy surface sees: sky above the roofs, dim street below */
vec3 wrStreetEnv(vec3 r, vec3 seedP){
  float roof = 0.16 + 0.2 * cn(vec2(atan(r.x, r.z) * 40.0, seedP.y * 3.0));
  vec3 street = uFogColor * 0.30 + uGlow * 1.6;
  return mix(street, wrSkyBase(vec3(r.x, max(r.y, 0.02), r.z)), smoothstep(roof - 0.05, roof + 0.05, r.y));
}
`;

const VERT = /* glsl */ `
varying vec3 vWorld, vN, vC;
`;

/** Stone, plaster, brick, slate … everything solid in a city, chosen per vertex. */
export function cityMaterial(u: CityUniforms) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: u,
    vertexShader: /* glsl */ `
      attribute vec4 aMat; varying vec2 vK; ${VERT}
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = color.rgb; vK = vec2(aMat.x, aMat.y / 255.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${LIGHT}
      ${VERT} varying vec2 vK;
      float px;
      // rows of blocks: x distance to joint, y id, zw position inside the block (metres from centre)
      vec4 blk(vec2 q, vec2 s, float shift){
        float r = floor(q.y / s.y); float x = q.x / s.x + shift * mod(r, 2.0);
        vec2 id = vec2(floor(x), r); vec2 f = (vec2(fract(x), fract(q.y / s.y)) - 0.5) * s;
        vec2 e = 0.5 * s - abs(f);
        return vec4(min(e.x, e.y), hash12(id + 0.5), f);
      }
      float vis(float size){ return clamp(size / px * 0.32 - 0.35, 0.0, 1.0); }
      void main(){
        vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist;
        vec3 n = normalize(vN); if (dot(n, v) > 0.0) n = -n;
        int id = int(vK.x + 0.5); float ao = vK.y;
        vec3 T, B; vec2 q;
        if (abs(n.y) > 0.995){ T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 0.0, 1.0); q = vWorld.xz; }
        else { T = normalize(cross(vec3(0.0, 1.0, 0.0), n)); B = cross(n, T); q = vec2(dot(vWorld, T), dot(vWorld, B)); }
        px = max(length(vec2(dFdx(q.x), dFdy(q.x))), length(vec2(dFdx(q.y), dFdy(q.y)))) + 1e-5;
        vec3 alb = vC; vec2 g = vec2(0.0); float gloss = 0.02, glow = 0.0;
        float big = cn(q * 0.55 + 7.0), mid = cn(q * 3.1), fine = cn(q * 21.0) * vis(0.05) + 0.5 * (1.0 - vis(0.05));
        if (id == ${2}){
          // sawn limestone
          vec4 b = blk(q, vec2(1.05, 0.42), 0.5); float k = vis(0.42);
          alb *= mix(1.0, 0.91 + 0.16 * b.y, k);
          alb *= 1.0 - 0.42 * smoothstep(0.016 + px * 0.5, 0.003, b.x) * vis(0.05);
          alb *= 0.90 + 0.12 * big + 0.10 * mid * k + 0.08 * (fine - 0.5);
          // rain streaks and city soot
          float st = cn(vec2(q.x * 2.3, q.y * 0.14 + 3.0)) * cn(vec2(q.x * 0.35, q.y * 0.3));
          alb = mix(alb, alb * vec3(0.60, 0.58, 0.55), smoothstep(0.30, 0.62, st) * 0.65);
        } else if (id == ${1} || id == ${3}){
          float h = vWorld.y - uTide.x;
          float d = cn(q * 0.32) * 0.55 + cn(q * 1.15 + 9.0) * 0.30 + cn(q * 5.0) * 0.15;
          d += uTide.y * 0.17 * smoothstep(4.5, 0.6, h);
          float th = id == ${3} ? 0.0 : (uTide.y > 0.0 ? 0.60 : 9.0);
          float bare = smoothstep(th, th + 0.02 + px * 0.5, d);
          vec3 pl = alb * (0.78 + 0.26 * big + 0.18 * mid) * (0.95 + 0.1 * fine);
          pl = mix(pl, pl * vec3(0.74, 0.72, 0.70), smoothstep(0.35, 0.7, cn(vec2(q.x * 1.7, q.y * 0.12))) * 0.6);
          pl = mix(pl, vec3(dot(pl, vec3(0.33))) * 1.15, smoothstep(0.5, 0.75, cn(q * 0.21 + 31.0)) * 0.35);
          vec4 b = blk(q, vec2(0.27, 0.075), 0.5); float k = vis(0.075);
          vec3 br = (id == ${3} ? vC : vec3(0.34, 0.135, 0.075)) * (0.62 + 0.62 * b.y * k + 0.31 * (1.0 - k)) * (0.8 + 0.4 * mid);
          br = mix(br, vec3(0.42, 0.37, 0.31), smoothstep(0.013, 0.006, b.x) * k * 0.75);
          alb = mix(pl, br, bare);
          // broken edge of the render catches a little shade
          alb *= 1.0 - 0.45 * smoothstep(0.022, 0.0, abs(d - th - 0.012)) * step(0.01, th) * vis(0.05);
          g += (vec2(cn(q * 6.0 + vec2(0.3, 0.0)), cn(q * 6.0 + vec2(0.0, 0.3))) - cn(q * 6.0)) * 0.2 * vis(0.15);
        } else if (id == ${4}){
          // large worn paving slabs
          vec4 b = blk(q.yx, vec2(0.92, 0.46), 0.5); float k = vis(0.3);
          alb *= mix(1.0, 0.80 + 0.36 * b.y, k) * (0.86 + 0.28 * big) * (0.92 + 0.16 * fine);
          alb *= 1.0 - 0.6 * smoothstep(0.014 + px * 0.5, 0.004, b.x) * vis(0.05);
          g += (b.zw / vec2(0.46, 0.23)).yx * 0.03 * k + (vec2(cn(q * 4.0 + vec2(0.4, 0.0)), cn(q * 4.0 + vec2(0.0, 0.4))) - cn(q * 4.0)) * 0.16;
          gloss = 0.12;
        } else if (id == ${9}){
          // granite setts, slightly domed, laid in gently waving courses
          vec2 w = q + vec2(0.0, sin(q.x * 1.25) * 0.16);
          vec4 b = blk(w, vec2(0.19, 0.13), 0.5); float k = vis(0.13);
          alb *= mix(0.92, (0.62 + 0.72 * b.y) , k) * (0.82 + 0.36 * big) * (0.9 + 0.2 * mid);
          alb = mix(alb, vC * 0.22, smoothstep(0.018, 0.004, b.x) * k);
          g += b.zw * vec2(3.2, 4.4) * k * smoothstep(0.0, 0.02, b.x);
          gloss = 0.10 + 0.08 * b.y;
        } else if (id == ${5}){
          // zinc / slate: standing seams, bluish bloom
          float s = abs(fract(q.x / 0.62) - 0.5) * 0.62;
          alb *= 0.84 + 0.2 * big + 0.14 * cn(vec2(floor(q.x / 0.62) * 7.0, q.y * 0.2));
          alb *= 1.0 - 0.45 * smoothstep(0.03 + px, 0.0, s) * vis(0.2);
          gloss = 0.22;
        } else if (id == ${6}){
          // barrel tiles running down the slope
          float x = q.x / 0.2; float id2 = floor(x); float f = fract(x) - 0.5; float k = vis(0.2);
          float rw = floor(q.y / 0.34 + mod(id2, 2.0) * 0.4); float c = hash12(vec2(id2, rw));
          alb *= mix(0.95, 0.58 + 0.75 * c, max(k, 0.25)) * (0.75 + 0.45 * big);
          alb = mix(alb, vec3(0.16, 0.15, 0.10), smoothstep(0.55, 0.8, cn(q * 0.9)) * 0.45);
          alb *= mix(1.0, 0.45 + 0.55 * smoothstep(0.5, 0.2, abs(f)), k);
          alb *= 1.0 - 0.4 * k * smoothstep(0.12, 0.0, fract(q.y / 0.34 + mod(id2, 2.0) * 0.4));
          g.x += f * 1.6 * k;
        } else if (id == ${7}){
          float s = cn(vec2(q.x * 9.0, q.y * 0.6)) * 0.6 + cn(vec2(q.x * 0.6, q.y * 9.0)) * 0.4;
          alb *= 0.72 + 0.5 * s + 0.12 * big; gloss = 0.05;
        } else if (id == ${8}){
          alb *= 0.9 + 0.2 * mid; gloss = 0.35;
        } else if (id == ${11}){
          // plane-tree bark: flakes of olive, cream and grey
          vec2 w = vec2(atan(n.x, n.z) * 1.1, vWorld.y);
          float a = cn(w * vec2(3.4, 2.2)), b = cn(w * vec2(6.0, 3.1) + 40.0), c = cn(w * vec2(9.0, 5.0) + 80.0);
          alb = mix(vec3(0.115, 0.098, 0.070), vec3(0.235, 0.215, 0.150), smoothstep(0.47, 0.53, a));
          alb = mix(alb, vec3(0.40, 0.37, 0.27), smoothstep(0.60, 0.64, b));
          alb = mix(alb, vec3(0.13, 0.135, 0.085), smoothstep(0.62, 0.66, c) * 0.8);
          alb *= 0.85 + 0.3 * mid;
          g += vec2(cn(w * 5.0 + vec2(0.3, 0.0)) - a, 0.0) * 0.5;
        } else if (id == ${10}){
          // distant blocks: windows are paint, lit ones are light
          vec2 c = vec2(q.x / 2.9, q.y / 3.25); vec2 f = fract(c); vec2 ci = floor(c);
          float k = vis(1.0);
          float wn = smoothstep(0.26, 0.29, f.x) * smoothstep(0.74, 0.71, f.x) * smoothstep(0.14, 0.17, f.y) * smoothstep(0.86, 0.83, f.y);
          float r = hash12(ci + floor(n.xz * 7.0) + 0.5);
          alb *= 0.86 + 0.24 * big;
          alb = mix(alb, vec3(0.055, 0.06, 0.07), wn * k * 0.8 + 0.22 * (1.0 - k));
          alb *= 1.0 - 0.3 * smoothstep(0.05, 0.0, abs(f.y - 0.04)) * k;
          glow = (step(1.0 - uLit * 0.75, r) * wn * k + uLit * 0.13 * (1.0 - k)) * (0.35 + 0.65 * fract(r * 57.0));
        } else {
          alb *= 0.93 + 0.14 * mid;
        }
        // tide line: algae, then salt
        if (uTide.y > 0.0 && id != ${9} && abs(n.y) < 0.95){
          float h = vWorld.y - uTide.x + (cn(vec2(q.x * 1.3, 2.0)) - 0.5) * 0.35;
          float al = smoothstep(0.62, 0.30, h);
          alb = mix(alb, vec3(0.035, 0.048, 0.020) * (0.6 + 0.8 * mid), al * 0.92);
          alb = mix(alb, alb * 0.62, smoothstep(1.15, 0.5, h) * (1.0 - al));
          gloss = mix(gloss, 0.35, al * step(h, 0.35));
        }
        float flatK = smoothstep(0.55, 0.9, n.y);
        float pud = uWet * flatK * smoothstep(0.52, 0.60, cn(q * 0.42 + 5.0) * 0.6 + cn(q * 1.6) * 0.28 + cn(q * 5.0) * 0.12);
        g *= 1.0 - pud;
        vec3 nb = normalize(n - T * g.x - B * g.y);
        alb *= 1.0 - uWet * mix(0.18, 0.42, flatK);
        gloss = max(gloss, uWet * mix(0.18, 0.55, flatK)); gloss = max(gloss, pud * 1.0);

        vec3 L; vec3 lc = wrDirect(L);
        float ndl = max(dot(nb, L), 0.0) * step(0.0, dot(n, L) + 0.02);
        float sh = ndl > 0.0 ? wrShadow(vWorld, n) : 0.0;
        vec3 bounce = lc * (0.055 + 0.085 * max(dot(n, normalize(vec3(-L.x, 0.12, -L.z))), 0.0)) * vec3(1.0, 0.92, 0.78) * smoothstep(-0.05, 0.25, L.y);
        vec3 spec = vec3(0.0);
        vec3 lamp = wrLamps(vWorld, nb, v, gloss, spec);
        vec3 amb = wrAmbient(n) * (0.62 + 0.34 * n.y) * 1.25 + uGlow * (1.0 - 0.35 * n.y);
        vec3 col = alb * ((amb + bounce) * ao + lc * ndl * sh + lamp);
        // sunlight thrown up by moving water
        if (uTide.z > 0.0 && n.y < 0.6){
          vec2 c = vec2(q.x, (vWorld.y - uTide.x) * 0.55) * 1.5;
          float t = uSkyTime * 0.35;
          float a = abs(cn(c * 2.3 + vec2(t, t * 0.4)) - cn(c * 2.3 + vec2(-t * 0.7, 9.0 + t * 0.5)));
          float r = pow(1.0 - smoothstep(0.0, 0.26, a), 2.0);
          col += alb * uSunColor * r * uTide.z * exp(-(vWorld.y - uTide.x) * 0.34) * (vWorld.x > 1.0 ? 0.045 : 0.2);
        }
        // the great church is floodlit after dark
        if (uTide.y > 0.0 && vWorld.z < -188.0 && vWorld.x < 14.0 && vWorld.z > -300.0) col += alb * vec3(1.0, 0.70, 0.40) * uLamp * 0.30 * (0.45 + 0.55 * max(n.z, 0.0)) * (0.55 + 0.45 * exp(-vWorld.y * 0.03));
        float fr = pow(1.0 - max(dot(nb, -v), 0.0), 5.0);
        vec3 refl = wrStreetEnv(reflect(v, normalize(mix(nb, n, 0.5))), vWorld);
        col = mix(col, refl, clamp((0.04 + 0.96 * fr) * gloss, 0.0, 0.9) * mix(0.5, 1.0, ao));
        col += spec * (0.25 + fr) + lc * sh * pow(max(dot(nb, normalize(L - v)), 0.0), 60.0) * gloss * 1.4;
        col += glow * vec3(2.4, 1.25, 0.45) * uLamp;
        col = wrHeightFog(col, cameraPosition, v, dist);
        if (!(dot(col, col) < 1e6)) col = vec3(0.0); // a stray NaN would bloom across the screen
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** Windows with frames, curtains and rooms behind them; shop fronts; leaded Venetian panes; lamp glass. */
export function glassMaterial(u: CityUniforms) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    uniforms: u,
    vertexShader: /* glsl */ `
      attribute vec4 aWin; varying vec2 vUv; varying vec4 vW; ${VERT}
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = color.rgb; vUv = uv; vW = aWin;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${LIGHT}
      ${VERT} varying vec2 vUv; varying vec4 vW;
      float bar(float d, float w, float px){ return smoothstep(w + px, w - px * 0.4, abs(d)); }
      void main(){
        vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist;
        vec3 n = normalize(vN);
        float W = vW.x, H = vW.y, seed = vW.z; int kind = int(vW.w + 0.5);
        vec2 p = vUv; float px = length(fwidth(p)) * 0.7 + 1e-5;
        if (kind == ${4}){
          vec3 c = mix(wrStreetEnv(reflect(v, n), vWorld) * 0.5 + vC * uAmbientSky * 0.6, vC * uLampCol * 9.0, uLamp);
          gl_FragColor = vec4(wrHeightFog(c, cameraPosition, v, dist), 1.0); return;
        }
        float x = p.x - W * 0.5, fr = 0.0;
        vec2 pane = floor(p / 0.5);
        if (kind == ${0}){           // french casement: two leaves, transom, one glazing bar each
          fr = max(bar(abs(x) - W * 0.5, 0.075, px), bar(x, 0.055, px));
          fr = max(fr, max(bar(p.y, 0.10, px), bar(p.y - H, 0.075, px)));
          fr = max(fr, bar(p.y - H * 0.76, 0.045, px));
          fr = max(fr, bar(mod(p.y, H * 0.253) - H * 0.1265, 0.014, px) * step(p.y, H * 0.76) * 0.9);
          pane = vec2(step(0.0, x), step(H * 0.76, p.y));
        } else if (kind == ${1}){    // shop front
          fr = max(bar(abs(x) - W * 0.5, 0.06, px), max(bar(p.y, 0.32, px), bar(p.y - H, 0.05, px)));
          fr = max(fr, max(bar(p.y - H * 0.8, 0.035, px), W > 2.2 ? bar(abs(x) - W * 0.17, 0.03, px) : bar(x, 0.03, px)));
          pane = vec2(floor((x + W) / (W * 0.34)), 0.0);
        } else if (kind == ${2}){    // bottle glass in lead
          vec2 c = p / 0.17; c.x += 0.5 * mod(floor(c.y), 2.0); vec2 f = fract(c) - 0.5; pane = floor(c);
          fr = max(smoothstep(0.40, 0.46, length(f)) * clamp(0.05 / px, 0.0, 1.0), max(bar(abs(x) - W * 0.5, 0.05, px), bar(x, W > 0.8 ? 0.03 : 0.0, px)));
        } else if (kind == ${5}){    // small-paned casement
          fr = max(bar(abs(x) - W * 0.5, 0.06, px), max(bar(x, 0.045, px), max(bar(p.y, 0.07, px), bar(p.y - H, 0.06, px))));
          fr = max(fr, bar(mod(p.y, H / 3.0) - H / 6.0, 0.014, px));
          pane = vec2(step(0.0, x), floor(p.y / (H / 3.0)));
        }
        vec3 L; vec3 lc = wrDirect(L);
        vec3 spec = vec3(0.0);
        vec3 lamp = wrLamps(vWorld, n, v, 0.0, spec);
        float ndl = max(dot(n, L), 0.0); float sh = ndl > 0.0 ? wrShadow(vWorld, n) : 0.0;
        vec3 light = wrAmbient(n) * 0.75 + uGlow + lc * (ndl * sh + 0.04) + lamp;
        vec3 frame = vC * light;

        // ── the room: cast the view ray into a box behind the glass
        vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), n));
        vec3 r = vec3(dot(v, T), v.y, max(-dot(v, n), 0.05));
        float D = kind == ${1} ? 4.5 : 3.2, RW = W * 0.5 + (kind == ${1} ? 0.3 : 1.1), RH = kind == ${1} ? H + 0.3 : H + 0.45, RL = kind == ${1} ? 0.0 : 0.5;
        float tb = D / r.z, tx = (sign(r.x) * RW - x) / (abs(r.x) < 1e-3 ? 1e-3 * sign(r.x + 1e-6) : r.x), ty = ((r.y > 0.0 ? RH : -RL) - p.y) / (abs(r.y) < 1e-3 ? 1e-3 * sign(r.y + 1e-6) : r.y);
        float t = min(tb, min(tx, ty)); vec3 hit = vec3(x, p.y, 0.0) + r * t;
        float s1 = fract(seed * 17.3), s2 = fract(seed * 41.7), s3 = fract(seed * 93.1);
        vec3 wall = mix(vec3(0.62, 0.52, 0.38), s2 < 0.5 ? vec3(0.50, 0.33, 0.25) : vec3(0.40, 0.44, 0.38), s1 * 0.7);
        if (t == ty) wall = r.y > 0.0 ? vec3(0.75, 0.70, 0.62) : vec3(0.22, 0.13, 0.07);
        // something on the wall: shelf, picture, or bottles behind a bar
        if (t == tb){
          if (kind == ${1}){
            float sf = smoothstep(0.03, 0.0, abs(fract(hit.y / 0.42) - 0.08) * 0.42);
            float bt = hash12(floor(vec2(hit.x / 0.09, hit.y / 0.42)) + seed);
            float inb = step(0.10, fract(hit.y / 0.42)) * step(fract(hit.y / 0.42), 0.35 + 0.5 * bt) * step(0.14, abs(fract(hit.x / 0.09) - 0.5) < 0.38 ? 1.0 : 0.0);
            wall = mix(wall * 0.8, mix(vec3(0.10, 0.22, 0.09), vec3(0.55, 0.26, 0.07), fract(bt * 9.0)) , inb * step(0.9, hit.y));
            wall = mix(wall, vec3(0.20, 0.10, 0.05), sf);
          } else {
            vec2 a = abs(vec2(hit.x - (s2 - 0.5) * 1.2, hit.y - H * 0.55)) - vec2(0.28 + 0.2 * s1, 0.22 + 0.25 * s3);
            wall = mix(wall, vec3(0.14, 0.12, 0.10) + 0.25 * vec3(s3, s1, s2) * step(max(a.x, a.y), -0.05), step(max(a.x, a.y), 0.0));
          }
        }
        float lit = kind == ${1} ? 1.0 : (kind == ${3} ? 0.0 : step(s3, uLit));
        vec3 bulb = vec3((s1 - 0.5) * W, RH - 0.55, D * 0.45);
        float fall = 1.0 / (0.55 + dot(hit - bulb, hit - bulb) * 0.42);
        vec3 warm = mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.74, 0.44), s2);
        float on = lit * uLamp;
        vec3 dayIn = (wrAmbient(n) + lc * 0.12) * 0.16 * exp(-t * 0.45);
        vec3 room = wall * (dayIn + warm * fall * on * (kind == ${1} ? 2.1 : 1.5) * (0.6 + 0.8 * s1));
        if (kind == ${1}) room += wall * warm * fall * 0.35 * (1.0 - uLamp);
        // curtains: sheer by day, glowing when the lamp is on behind them
        if (kind != ${1} && kind != ${3}){
          float open = kind == ${2} ? 9.0 : mix(0.12, 0.62, s1) * W;
          float cu = s2 > 0.86 ? 1.0 : smoothstep(open - 0.03, open + 0.03, abs(x) + 0.06 * sin(p.y * 1.3 + seed * 9.0) * step(p.y, H * 0.7));
          float fold = 0.78 + 0.22 * sin(x * 46.0 + sin(p.y * 2.0 + seed * 30.0) * 1.3) * clamp(0.02 / px, 0.0, 1.0);
          vec3 cc = mix(vec3(0.72, 0.69, 0.62), vec3(0.55, 0.40, 0.26), step(0.7, s3));
          room = mix(room, cc * fold * (light * 0.42 + warm * on * 0.85), cu * 0.9);
        }
        // ── the glass itself
        vec2 j = (hash33(vec3(pane, seed * 31.0)).xy - 0.5) * (kind == ${2} ? 0.35 : 0.035);
        vec3 gn = normalize(n + T * j.x + vec3(0.0, 1.0, 0.0) * j.y);
        float f0 = 0.055 + 0.945 * pow(1.0 - max(dot(gn, -v), 0.0), 5.0);
        vec3 r2 = reflect(v, gn);
        vec3 refl = wrStreetEnv(r2, vWorld);
        refl += lc * sh * pow(max(dot(r2, L), 0.0), 500.0) * 14.0;
        vec3 col = kind == ${3} ? vec3(0.010, 0.009, 0.008) * (0.3 + light) + refl * 0.012 : mix(room, refl, clamp(f0 * 1.5 + 0.03, 0.0, 1.0));
        if (kind != ${3}) col = mix(col, frame, clamp(fr, 0.0, 1.0));
        // shade under the head and beside the jambs
        float e = min(min(p.x, W - p.x), H - p.y);
        col *= mix(1.0, 0.55 + 0.45 * smoothstep(0.0, 0.22, e), kind == ${1} ? 0.4 : 1.0 - on * 0.6);
        col = wrHeightFog(col, cameraPosition, v, dist);
        if (!(dot(col, col) < 1e6)) col = vec3(0.0); // a stray NaN would bloom across the screen
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** Wrought iron and other see-through metalwork, drawn as filtered line patterns. */
export function ironMaterial(u: CityUniforms) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: u,
    vertexShader: /* glsl */ `
      attribute vec4 aWin; varying vec2 vUv; varying vec4 vW; ${VERT}
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = color.rgb; vUv = uv; vW = aWin;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${LIGHT}
      ${VERT} varying vec2 vUv; varying vec4 vW;
      float ln(float d, float w, float px){ return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, w * 2.0 / px + 0.25); }
      void main(){
        vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist;
        vec2 p = vUv; float H = vW.y; float px = length(fwidth(p)) * 0.75 + 1e-5;
        int kind = int(vW.w + 0.5); float a = 0.0;
        a = max(ln(p.y - H + 0.02, 0.02, px), ln(p.y - 0.05, 0.014, px));
        if (kind == 0){               // Paris balcony: bars with scrolled hearts between two rails
          float c = 0.42, lx = (fract(p.x / c) - 0.5) * c;
          a = max(a, ln(p.y - H * 0.80, 0.010, px));
          a = max(a, ln(abs(lx) - 0.21, 0.010, px));
          vec2 q = vec2(abs(lx), p.y - H * 0.42);
          a = max(a, ln(length(q - vec2(0.075, 0.10)) - 0.070, 0.009, px));
          a = max(a, ln(length(q - vec2(0.075, -0.11)) - 0.062, 0.009, px));
          a = max(a, ln(length((q - vec2(0.0, 0.0)) * vec2(1.0, 0.36)) - 0.115, 0.008, px));
          a = max(a, ln((fract(p.x / 0.105) - 0.5) * 0.105, 0.007, px) * step(H * 0.80, p.y));
        } else if (kind == 1){        // plain bars
          a = max(a, ln((fract(p.x / 0.115) - 0.5) * 0.115, 0.008, px));
        } else if (kind == 2){        // window grille, lozenges
          vec2 q = vec2(p.x + p.y, p.x - p.y) / 0.22;
          a = max(a, max(ln((fract(q.x) - 0.5) * 0.155, 0.007, px), ln((fract(q.y) - 0.5) * 0.155, 0.007, px)));
        }
        if (a < 0.01) discard;
        vec3 n = normalize(vN); if (dot(n, v) > 0.0) n = -n;
        vec3 L; vec3 lc = wrDirect(L); vec3 spec = vec3(0.0);
        vec3 lamp = wrLamps(vWorld, n, v, 0.2, spec);
        vec3 col = vC * (wrAmbient(n) + uGlow + lc * max(dot(n, L), 0.0) + lamp) + wrSkyBase(reflect(v, n)) * 0.012 + spec * 0.05;
        col = wrHeightFog(col, cameraPosition, v, dist);
        if (!(dot(col, col) < 1e6)) col = vec3(0.0);
        gl_FragColor = vec4(col, a);
      }`,
  });
}

/** Cut-out leaves lit from both sides. Works instanced; `uSway` in metres. */
export function leafMaterial(u: CityUniforms, map: THREE.Texture, sway = 0.05) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    uniforms: { ...u, tLeaf: { value: map }, uSway: { value: sway } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; ${VERT} uniform float uSway, uSkyTime;
      void main(){
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vC = color.rgb;
        #ifdef USE_INSTANCING_COLOR
          vC *= instanceColor;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        float k = uSway * clamp(position.y * 0.12, 0.0, 1.4);
        wp.x += (sin(uSkyTime * 1.3 + wp.x * 0.7 + wp.y) + 0.5 * sin(uSkyTime * 3.1 + wp.z * 2.0)) * k;
        wp.z += cos(uSkyTime * 1.1 + wp.z * 0.6) * k * 0.6;
        vWorld = wp.xyz; vN = normalize(mat3(m) * normal); vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      ${LIGHT}
      ${VERT} varying vec2 vUv; uniform sampler2D tLeaf;
      void main(){
        vec4 tx = texture2D(tLeaf, vUv);
        if (tx.a < 0.42) discard;
        vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist;
        vec3 n = normalize(vN);
        vec3 L; vec3 lc = wrDirect(L);
        float ndl = dot(n, L); float sh = wrShadow(vWorld, L * 0.6);
        vec3 alb = vC * (0.55 + 0.9 * tx.r);
        vec3 spec = vec3(0.0);
        vec3 col = alb * (wrAmbient(n) * (0.75 + 0.35 * n.y) + uGlow + lc * (0.26 + 0.42 * max(ndl, 0.0)) * mix(0.2, 1.0, sh) + wrLamps(vWorld, n, v, 0.0, spec) * 1.2);
        col += alb * vec3(1.05, 1.0, 0.45) * lc * pow(max(dot(v, L), 0.0), 3.0) * 0.55 * mix(0.2, 1.0, sh);
        col = wrHeightFog(col, cameraPosition, v, dist);
        if (!(dot(col, col) < 1e6)) col = vec3(0.0); // a stray NaN would bloom across the screen
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** depth-only twin of the leaf material, for the shadow maps */
export const leafDepthMaterial = (map: THREE.Texture) =>
  new THREE.ShaderMaterial({
    colorWrite: false,
    side: THREE.DoubleSide,
    uniforms: { tLeaf: { value: map } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vUv = uv; gl_Position = projectionMatrix * viewMatrix * m * vec4(position, 1.0);
      }`,
    fragmentShader: `varying vec2 vUv; uniform sampler2D tLeaf; void main(){ if (texture2D(tLeaf, vUv).a < 0.42) discard; gl_FragColor = vec4(1.0); }`,
  });

import * as THREE from 'three';
import { SKY_GLSL } from '@/gfx/atmosphere';
import type { CityUniforms } from '@/gfx/city/materials';
import { Soup, type V3 } from '@/gfx/city/soup';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** outer half-width of the tower at height h (m), read off the elevation drawing's proportions */
const PROF: [number, number][] = [[0, 62], [14, 54], [28, 47], [43, 40.5], [57.6, 35.2], [72, 30.4], [88, 25.8], [104, 21.8], [115.7, 19.2], [135, 15.6], [160, 12.2], [190, 9.2], [220, 7.0], [250, 5.5], [276, 4.8], [300, 2.0]];
const half = (h: number) => {
  for (let i = 1; i < PROF.length; i++) if (h <= PROF[i][0]) return lerp(PROF[i - 1][1], PROF[i][1], (h - PROF[i - 1][0]) / (PROF[i][0] - PROF[i - 1][0]));
  return 2;
};
/** width of one leg */
const leg = (h: number) => (h < 57.6 ? lerp(25, 15.5, h / 57.6) : lerp(15, 10.2, (h - 57.6) / 58));

/**
 * The Eiffel Tower (330 m), four lattice legs on their curve, arches, three platforms, mast.
 * Lattice faces are quads with a filtered line pattern, so it neither shimmers nor costs much.
 */
export function towerGeometry() {
  const s = new Soup(true);
  const face = (a: V3, b: V3, c: V3, d: V3, kind: number, seed = 0) => {
    const W = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), H = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    s.paneQuad(a, b, c, d, W, H, kind, seed);
  };
  const box = (x: number, z: number, y0: number, y1: number, k = 1) => {
    const P: [number, number][] = [[-x, z], [x, z], [x, -z], [-x, -z]];
    for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4]; face([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], k); }
    face([-x, y1, z], [x, y1, z], [x, y1, -z], [-x, y1, -z], 1); face([-x, y0, -z], [x, y0, -z], [x, y0, z], [-x, y0, z], 1);
  };
  const low = [4, 14, 24, 34, 45, 57.6, 69, 80, 91, 103, 115.7];
  for (let i = 0; i < low.length - 1; i++) {
    const h0 = low[i], h1 = low[i + 1];
    const R0 = half(h0), R1 = half(h1), r0 = R0 - leg(h0), r1 = R1 - leg(h1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const c = (R: number, r: number, y: number): V3[] => [[sx * R, y, sz * R], [sx * r, y, sz * R], [sx * r, y, sz * r], [sx * R, y, sz * r]];
      const a = c(R0, r0, h0), b = c(R1, r1, h1);
      for (let j = 0; j < 4; j++) face(a[j], a[(j + 1) % 4], b[(j + 1) % 4], b[j], 0, i);
    }
  }
  const high = [115.7, 128, 141, 154, 168, 183, 198, 214, 230, 246, 261, 276];
  for (let i = 0; i < high.length - 1; i++) {
    const R0 = half(high[i]), R1 = half(high[i + 1]), y0 = high[i], y1 = high[i + 1];
    const P = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    for (let j = 0; j < 4; j++) { const a = P[j], b = P[(j + 1) % 4]; face([a[0] * R0, y0, a[1] * R0], [b[0] * R0, y0, b[1] * R0], [b[0] * R1, y1, b[1] * R1], [a[0] * R1, y1, a[1] * R1], i < 5 ? 3 : 0, i); }
  }
  // decorative arches between the legs
  for (let q = 0; q < 4; q++) {
    const rot = (x: number, y: number, z: number): V3 => (q === 0 ? [x, y, z] : q === 1 ? [z, y, -x] : q === 2 ? [-x, y, -z] : [-z, y, x]);
    const N = 22, rx = 37.5, top = 41, base = 8;
    for (let i = 0; i < N; i++) {
      const p = (t: number, d: number): V3 => {
        const a = (t / N) * Math.PI, y = base + Math.sin(a) * (top - base + d);
        return rot(-Math.cos(a) * (rx + d), y, half(y) - 1);
      };
      face(p(i, -2.2), p(i + 1, -2.2), p(i + 1, 2.4), p(i, 2.4), 2, i);
    }
    // girder under the first platform, tying the legs
    const R = half(50);
    face(rot(-R + 12, 48, R), rot(R - 12, 48, R), rot(R - 12, 57, half(57)), rot(-R + 12, 57, half(57)), 2, 5);
    const R2 = half(110);
    face(rot(-R2 + 8, 108, R2), rot(R2 - 8, 108, R2), rot(R2 - 8, 115, half(115)), rot(-R2 + 8, 115, half(115)), 2, 5);
  }
  box(38.5, 38.5, 56.5, 59.8); box(36.5, 36.5, 59.8, 65, 2);
  box(22.4, 22.4, 114.5, 117.4); box(20.4, 20.4, 117.4, 122.5, 2);
  box(8.6, 8.6, 274.5, 278.5); box(6.4, 6.4, 278.5, 285, 2); box(3.4, 3.4, 285, 293); box(1.7, 1.7, 293, 303, 0); box(0.7, 0.7, 303, 330);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { s.at(sx * 49.5, 0, sz * 49.5); box(14.5, 14.5, -2, 4.5); }
  s.at(0, 0, 0);
  return s.geo();
}

export function towerMaterial(u: CityUniforms) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { ...u, uGold: { value: 0 }, uSpark: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aWin; varying vec2 vUv; varying vec4 vW; varying vec3 vWorld, vN, vL;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vL = position; vWorld = wp.xyz; vN = mat3(modelMatrix) * normal; vUv = uv; vW = aWin; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      varying vec2 vUv; varying vec4 vW; varying vec3 vWorld, vN, vL; uniform float uGold, uSpark; uniform vec3 uGlow;
      float ln(float d, float w, float px){ return clamp((w - abs(d)) / px + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
      void main(){
        vec3 v = vWorld - cameraPosition; float dist = length(v); v /= dist; vec2 p = vUv; float W = vW.x, H = vW.y;
        float px = length(fwidth(p)) * 0.7 + 1e-4; int kind = int(vW.w + 0.5); float a = 1.0;
        if (kind != 1){
          float n = kind == 2 ? max(1.0, floor(W / 3.0 + 0.5)) : 1.0;
          vec2 q = vec2(fract(p.x / W * n), p.y / H); vec2 c = vec2(W / n, H);
          float w = kind == 2 ? 0.42 : 0.72;
          float dl = length(c); float nn = c.x * c.y / dl;
          a = max(ln((q.x - q.y) * nn, w, px), ln((q.x + q.y - 1.0) * nn, w, px));
          vec2 q2 = fract(q * 2.0); a = max(a, 0.55 * max(ln((q2.x - q2.y) * nn * 0.5, w * 0.5, px), ln((q2.x + q2.y - 1.0) * nn * 0.5, w * 0.5, px)));
          if (kind == 0 || kind == 3) a = max(a, max(ln(min(p.x, W - p.x), kind == 3 ? 2.6 : 1.7, px), ln(min(p.y, H - p.y), 0.8, px)));
          else a = max(a, ln(min(p.y, H - p.y), 0.7, px));
          a = min(a + 0.05, 1.0);
        }
        vec3 n = normalize(vN); if (dot(n, v) > 0.0) n = -n;
        vec3 lc = uSunColor * smoothstep(-0.05, 0.02, uSunDir.y);
        vec3 alb = vec3(0.155, 0.112, 0.074);
        vec3 col = alb * (wrAmbient(n) * 1.1 + uGlow + lc * (max(dot(n, uSunDir), 0.0) * 0.85 + 0.12));
        // floodlit from within: strongest on the undersides and just above each platform
        float up = 0.55 + 0.45 * exp(-mod(max(vL.y - 60.0, 0.0), 58.0) * 0.03);
        float side = 0.62 + 0.38 * n.x / max(length(n.xz), 0.01);
        col += vec3(1.0, 0.43, 0.085) * uGold * (0.6 + 0.6 * abs(n.y)) * up * side * (kind == 1 ? 0.5 : 1.0) * (0.75 + 0.35 * hash12(floor(vL.xy / 9.0) + floor(vL.z / 9.0))) * 1.7;
        // the hourly sparkle
        if (uSpark > 0.0){
          vec3 g = floor(vL / 4.5); float t = floor(uSkyTime * 7.0 + hash12(g.xz + g.y) * 7.0);
          float h = hash12(g.xy * 1.7 + g.z * 3.1 + t * 5.3); float f = length(fract(vL / 4.5) - 0.5);
          float s = step(0.965, h) * smoothstep(0.75, 0.0, f);
          col += vec3(1.0, 0.93, 0.82) * s * 16.0 * uSpark; a = max(a, s * uSpark);
        }
        col = wrHeightFog(col, cameraPosition, v, dist);
        gl_FragColor = vec4(col, a);
      }`,
  });
}

/** the two beams of the beacon, turning slowly */
export function beaconMaterial(u: CityUniforms) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uGold: { value: 0 }, uSkyTime: u.uSkyTime },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv; uniform float uGold; void main(){ float e = 1.0 - abs(vUv.x * 2.0 - 1.0); gl_FragColor = vec4(vec3(1.0, 0.93, 0.8) * e * e * pow(1.0 - vUv.y, 2.2) * 0.16 * uGold, 1.0); }`,
  });
}

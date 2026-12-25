import * as THREE from 'three';
import type { Atmosphere } from '@/gfx/atmosphere';
import { SKY_GLSL } from '@/gfx/atmosphere';
import { merge, tint } from '@/gfx/figure';
import { propMaterial } from '@/gfx/props';

/**
 * Aircraft window wall, drawn in painter's order over the finished landscape. One shader plane
 * holds the row of windows: moulded panel, deep reveal, gasket, pane with fine scratches and
 * frost. Parallax between the inner and outer frame comes from intersecting two depths.
 */
export class Cabin {
  readonly scene = new THREE.Scene();
  readonly uniforms: Record<string, THREE.IUniform>;
  private wall: THREE.Mesh;

  constructor(atmo: Atmosphere) {
    this.uniforms = { ...atmo.uniforms, uEye: { value: new THREE.Vector3() }, uCabin: { value: 0.2 }, uFrost: { value: 0 }, uRain: { value: 0 }, uTime: { value: 0 }, uVeil: { value: 0 } };
    this.wall = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 6),
      new THREE.ShaderMaterial({
        transparent: true, depthTest: false, depthWrite: false, uniforms: this.uniforms,
        vertexShader: `varying vec3 vP; void main(){ vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
        fragmentShader: /* glsl */ `
          ${SKY_GLSL}
          uniform vec3 uEye; uniform float uCabin, uFrost, uRain, uTime, uVeil;
          varying vec3 vP;
          float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
          const float PITCH = 0.98;
          float win(vec2 p, vec2 b, float r){ p.x -= PITCH * floor(p.x / PITCH + 0.5); vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
          void main(){
            vec2 p = vP.xy;
            vec3 rd = normalize(vP - uEye);
            float aa = fwidth(p.x) * 0.8 + 1e-5;
            float dIn = win(p, vec2(0.385, 0.335), 0.17);
            // outer frame: 9 cm behind the panel
            vec2 po = p + rd.xy / -rd.z * 0.09;
            float dOut = win(po, vec2(0.348, 0.298), 0.145);
            // daylight entering through the windows
            vec3 L = uSunDir;
            vec3 sky = uAmbientSky * 1.6 + uSkyHorizon * 0.55 + uVeil * (uAmbientSky + uSunColor * 0.12);
            vec3 cabin = vec3(1.0, 0.72, 0.46) * uCabin;
            float open = smoothstep(aa, -aa, dOut);
            vec3 col; float a = 1.0;
            // moulded panel, softly lit near the openings
            float g = exp(-max(dIn, 0.0) * 7.0);
            float lip = smoothstep(0.045, 0.0, dIn) * smoothstep(-0.002, 0.012, dIn);
            vec2 nn = normalize(vec2(dFdx(dIn), dFdy(dIn)) + 1e-6);
            vec3 pan = vec3(0.62, 0.60, 0.57) * (0.97 + 0.03 * vn(p * 420.0));
            float seam = smoothstep(0.0025, 0.0, abs(abs(p.x - PITCH * floor(p.x / PITCH + 0.5)) - PITCH * 0.5));
            col = pan * (sky * (0.10 + 0.26 * g) + cabin * (0.55 + 0.25 * vP.y));
            col += pan * lip * (sky * 0.34 * (0.5 + 0.5 * -nn.y) + cabin * 0.4 * max(nn.y, 0.0));
            col *= 1.0 - seam * 0.5;
            // reveal between the panel and the frame
            if (dIn < 0.0){
              float k = clamp(-dIn / 0.05, 0.0, 1.0);
              vec2 np = vec2(p.x - PITCH * floor(p.x / PITCH + 0.5), p.y) / vec2(0.385, 0.335);
              vec3 n = normalize(vec3(-np, 0.6));
              float sun = max(dot(n, normalize(vec3(L.x, L.y, L.z))), 0.0) * smoothstep(-0.02, 0.05, L.y);
              vec3 rev = vec3(0.66, 0.65, 0.63) * (sky * (0.42 + 0.35 * k) * (0.75 - 0.35 * np.y * 0.6) + uSunColor * sun * 0.10 + cabin * 0.4 * (1.0 - k));
              rev *= mix(0.55, 1.0, smoothstep(0.0, 0.012, -dIn));
              col = mix(col, rev, smoothstep(aa, -aa, dIn));
              // rubber gasket
              float gk = smoothstep(0.016, 0.008, abs(dOut - 0.004));
              col = mix(col, vec3(0.02) + sky * 0.03, gk * smoothstep(0.0, -0.01, dIn));
            }
            // the pane itself
            if (open > 0.0){
              vec2 q = po - vec2(PITCH * floor(po.x / PITCH + 0.5), 0.0);
              float sc = 0.0;
              for (int i = 0; i < 3; i++){ float an = float(i) * 1.1 + 0.3; vec2 r = mat2(cos(an), sin(an), -sin(an), cos(an)) * po; sc += smoothstep(0.985, 1.0, vn(vec2(r.x * 11.0, r.y * 900.0))) ; }
              float sd = max(dot(rd, L), 0.0);
              float edge = smoothstep(-0.09, 0.0, dOut);
              float frost = uFrost * smoothstep(0.35, 1.0, edge * 0.9 + vn(po * 60.0) * 0.35 + vn(po * 210.0) * 0.2 - 0.25 + smoothstep(-0.1, -0.3, q.y) * 0.45);
              float drop = 0.0;
              if (uRain > 0.0){ vec2 s = vec2(po.x * 34.0 + po.y * 5.0, po.y * 5.0); vec2 id = floor(s); float r = h21(id); float yy = fract(s.x * 0.0 + uTime * (0.4 + r) + r * 7.0); vec2 f = fract(s) - vec2(0.5, yy); drop = smoothstep(0.32, 0.1, length(f * vec2(1.0, 4.0))) * step(0.62, r) * uRain; }
              float veil = 0.012 + frost * 0.55 + sc * (0.05 + 0.5 * pow(sd, 14.0)) + pow(sd, 24.0) * 0.05 + drop * 0.3;
              vec3 gl = sky * (0.55 + 0.6 * frost) + uSunColor * pow(sd, 18.0) * 0.22 + cabin * 0.3;
              float ao = smoothstep(0.0, -0.022, dOut);
              float al = clamp(veil + (1.0 - ao) * 0.35, 0.0, 1.0);
              vec3 c2 = gl * veil / max(al, 1e-3);
              // breather hole
              float bh = length(q - vec2(0.0, -0.268)); al = max(al, smoothstep(0.0045, 0.003, bh)); c2 = mix(c2, vec3(0.02), smoothstep(0.0045, 0.003, bh));
              col = mix(col, c2, open); a = mix(1.0, al, open);
            }
            gl_FragColor = vec4(col, a);
          }`,
      }),
    );
    this.wall.position.z = -0.46;
    this.wall.renderOrder = 1;
    this.wall.frustumCulled = false;
    this.scene.add(this.wall);
  }
}

/** Left wing seen from a seat behind it. Aircraft space: +x forward, -z outboard, metres from the eye. */
export function createWing(atmo: Atmosphere) {
  const g = new THREE.Group();
  const span = 27, n = 40, m = 14;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const up = (f: number) => new THREE.Vector3(6.6 - f * 15.5, -3.15 + f * f * 2.5 + Math.max(0, f - 0.93) * Math.max(0, f - 0.93) * 330, -(1.5 + f * span) - Math.max(0, f - 0.95) * 2);
  for (let i = 0; i <= n; i++) {
    const f = i / n, c = 4.6 * (1 - f) + 1.15 + (f < 0.35 ? (0.35 - f) * 4.5 : 0), o = up(f);
    if (f > 0.96) o.x -= (f - 0.96) * 26;
    const chord = f > 0.93 ? c * (1 - (f - 0.93) * 7) : c;
    for (let j = 0; j <= m; j++) {
      const t = j / m;
      const th = 0.115 * chord * (Math.sqrt(t) * 1.48 - 0.63 * t - 1.76 * t * t + 1.42 * t * t * t - 0.51 * t * t * t * t) * 1.15;
      pos.push(o.x - t * chord, o.y + th, o.z);
      const seam = Math.abs(t - 0.13) < 0.035 || Math.abs(t - 0.72) < 0.035;
      const v = (seam ? 0.30 : 0.50) * (0.94 + 0.06 * Math.sin(i * 12.9)) * (t < 0.1 ? 1.35 : 1);
      col.push(v, v * 1.01, v * 1.03);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = i * (m + 1) + j, b = a + 1, c = a + m + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wing.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  wing.setIndex(idx);
  wing.computeVertexNormals();
  const mat = propMaterial(atmo, { gloss: 0.75, side: THREE.DoubleSide });
  const w = new THREE.Mesh(wing, mat);
  g.add(w);
  // flap-track fairings trailing behind the wing
  const f: THREE.BufferGeometry[] = [];
  for (const k of [0.2, 0.42, 0.64]) {
    const o = up(k), c = 4.6 * (1 - k) + 1.15 + (k < 0.35 ? (0.35 - k) * 4.5 : 0);
    f.push(tint(new THREE.SphereGeometry(1, 14, 10).scale(1.35, 0.17, 0.17).translate(o.x - c * 0.96, o.y - 0.1, o.z), 0x9fa3a8));
  }
  // engine nacelle
  f.push(tint(new THREE.CylinderGeometry(1.35, 1.0, 4.4, 28, 1, true).rotateZ(-Math.PI / 2).translate(7.2, -4.4, -9.6), 0xc3c6ca));
  g.add(new THREE.Mesh(merge(f), mat));
  const tip = up(0.985);
  const nav = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.5, 0.3) }));
  nav.position.set(tip.x - 0.4, tip.y, tip.z);
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(60, 62, 66) }));
  strobe.position.copy(nav.position).add(new THREE.Vector3(-0.5, 0.05, 0));
  g.add(nav, strobe);
  return { group: g, wing: w, strobe };
}

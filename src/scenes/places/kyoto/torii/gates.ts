import * as THREE from 'three';
import { PR, W, type GateDef } from './layout';
import { TORII_GLSL, type ToriiLight } from './light';

/**
 * The gates: one merged myōjin/Inari-style torii (leaning round pillars on black nemaki, nuki,
 * black daiwa rings, shimaki + up-curving kasagi with black cap) drawn as a single InstancedMesh.
 */

const PILLAR_TOP = 2.62;
const LEAN = 0.05; // inward offset of the pillar axis at the top

function gateGeometry(radial: number, beamSeg: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const part: number[] = [];
  const idx: number[] = [];
  const v = (x: number, y: number, z: number, nx: number, ny: number, nz: number, p: number) => {
    pos.push(x, y, z);
    const l = Math.hypot(nx, ny, nz) || 1;
    nor.push(nx / l, ny / l, nz / l);
    part.push(p);
    return pos.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);

  // frustum of a (leaning) cylinder between two rings
  const tube = (cx0: number, y0: number, r0: number, cx1: number, y1: number, r1: number, p: number, seg = radial) => {
    const base = pos.length / 3;
    const slope = (r0 - r1) / (y1 - y0);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      v(cx0 + c * r0, y0, s * r0, c, slope, s, p);
      v(cx1 + c * r1, y1, s * r1, c, slope, s, p);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      quad(a, a + 1, a + 3, a + 2);
    }
  };
  const disc = (cx: number, y: number, r0: number, r1: number, up: number, p: number, seg = radial) => {
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      v(cx + c * r0, y, s * r0, 0, up, 0, p);
      v(cx + c * r1, y, s * r1, 0, up, 0, p);
    }
    for (let i = 0; i < seg; i++) {
      const a = base + i * 2;
      if (up > 0) quad(a, a + 2, a + 3, a + 1);
      else quad(a, a + 1, a + 3, a + 2);
    }
  };

  for (const sg of [-1, 1]) {
    const x0 = sg * W;
    const x1 = sg * (W - LEAN);
    const xa = (y: number) => x0 + (x1 - x0) * (y / PILLAR_TOP);
    // nemaki (black base wrap) with a little sloping shoulder
    tube(xa(0), 0, PR * 1.2, xa(0.36), 0.36, PR * 1.19, 1);
    tube(xa(0.36), 0.36, PR * 1.19, xa(0.385), 0.385, PR * 0.99, 1);
    // pillar
    tube(xa(0.38), 0.38, PR, xa(PILLAR_TOP - 0.05), PILLAR_TOP - 0.05, PR * 0.96, 0);
    // daiwa (black ring under the lintel)
    disc(xa(PILLAR_TOP - 0.05), PILLAR_TOP - 0.05, PR * 0.9, PR * 1.3, -1, 1);
    tube(xa(PILLAR_TOP - 0.05), PILLAR_TOP - 0.05, PR * 1.3, xa(PILLAR_TOP + 0.02), PILLAR_TOP + 0.02, PR * 1.3, 1);
    disc(xa(PILLAR_TOP + 0.02), PILLAR_TOP + 0.02, PR * 0.2, PR * 1.3, 1, 1);
  }

  // beam with optional upward curve (sori) and slanted end cuts
  const beam = (xb: number, xt: number, y0: number, y1: number, zh: number, sori: number, seg: number, p: number, ridge = 0) => {
    const lift = (t: number) => sori * Math.pow(Math.abs(t), 2.4);
    const dl = (t: number) => (sori * 2.4 * Math.pow(Math.abs(t), 1.4) * Math.sign(t)) / xb;
    const rows: number[][] = [];
    for (let i = 0; i <= seg; i++) {
      const t = -1 + (2 * i) / seg;
      const yb = y0 + lift(t);
      const yt = y1 + lift(t);
      const sl = dl(t);
      const xB = t * xb, xT = t * xt;
      // 4 faces × 2 verts (separate normals)
      const r: number[] = [];
      r.push(v(xB, yb, -zh, 0, 0, -1, p), v(xT, yt, -zh, 0, 0, -1, p)); // front
      r.push(v(xB, yb, zh, 0, 0, 1, p), v(xT, yt, zh, 0, 0, 1, p)); // back
      r.push(v(xB, yb, -zh, sl, -1, 0, p), v(xB, yb, zh, sl, -1, 0, p)); // bottom
      if (ridge > 0) {
        r.push(v(xT, yt, -zh, -sl, 0.6, -0.8, p), v(xT, yt + ridge, 0, -sl, 0.6, -0.8, p));
        r.push(v(xT, yt + ridge, 0, -sl, 0.6, 0.8, p), v(xT, yt, zh, -sl, 0.6, 0.8, p));
      } else {
        r.push(v(xT, yt, -zh, -sl, 1, 0, p), v(xT, yt, zh, -sl, 1, 0, p)); // top
      }
      rows.push(r);
    }
    for (let i = 0; i < seg; i++) {
      const a = rows[i], b = rows[i + 1];
      quad(a[0], a[1], b[1], b[0]);
      quad(a[2], b[2], b[3], a[3]);
      quad(a[4], b[4], b[5], a[5]);
      quad(a[6], a[7], b[7], b[6]);
      if (ridge > 0) quad(a[8], a[9], b[9], b[8]);
    }
    // end caps
    for (const e of [0, seg]) {
      const t = e === 0 ? -1 : 1;
      const yb = y0 + lift(t), yt = y1 + lift(t);
      const nx = t, ny = (-(xt - xb) / (y1 - y0)) * 1;
      const a = v(t * xb, yb, -zh, nx, ny, 0, p);
      const b = v(t * xt, yt, -zh, nx, ny, 0, p);
      const c = v(t * xt, yt, zh, nx, ny, 0, p);
      const d = v(t * xb, yb, zh, nx, ny, 0, p);
      if (t > 0) quad(a, b, c, d);
      else quad(a, d, c, b);
      if (ridge > 0) {
        const r = v(t * xt, yt + ridge, 0, nx, ny, 0, p);
        const b2 = v(t * xt, yt, -zh, nx, ny, 0, p);
        const c2 = v(t * xt, yt, zh, nx, ny, 0, p);
        if (t > 0) idx.push(b2, r, c2);
        else idx.push(b2, c2, r);
      }
    }
  };

  // nuki (tie beam, straight, pokes through the pillars)
  beam(W + 0.27, W + 0.27, 2.28, 2.425, 0.04, 0, 1, 2);
  // kusabi wedges where the nuki meets the pillars
  const boxPart = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, p: number) => {
    const f = (n: [number, number, number], c: [number, number, number][]) => {
      const a = c.map((q) => v(q[0], q[1], q[2], n[0], n[1], n[2], p));
      quad(a[0], a[1], a[2], a[3]);
    };
    f([0, 0, -1], [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]);
    f([0, 0, 1], [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
    f([0, 1, 0], [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]);
    f([-1, 0, 0], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]]);
    f([1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
  };
  for (const sg of [-1, 1]) for (const z of [-1, 1]) {
    const x = sg * (W - 0.03);
    boxPart(x - 0.14, x + 0.14, 2.425, 2.465, z < 0 ? -0.1 : 0.062, z < 0 ? -0.062 : 0.1, 2);
  }
  // shimaki + kasagi (curve up together), black cap on top
  const SORI = 0.14;
  beam(W + 0.4, W + 0.45, 2.64, 2.78, 0.082, SORI, beamSeg, 2);
  beam(W + 0.47, W + 0.56, 2.78, 2.9, 0.108, SORI * 1.12, beamSeg, 2);
  beam(W + 0.565, W + 0.6, 2.9, 2.935, 0.132, SORI * 1.17, beamSeg, 1, 0.03);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(idx);
  return g;
}

/** Columns of engraved dedication text (white on black mask). */
function inscriptionTexture() {
  const S = 1024;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, S, S);
  c.fillStyle = '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const serif = '"Hiragino Mincho ProN","Yu Mincho","YuMincho","Songti SC","Noto Serif CJK JP","Noto Serif JP","Noto Serif SC","Source Han Serif SC","STSong","SimSun","MS Mincho",serif';
  // even columns: dates (left pillar); odd columns: dedications (right pillar)
  const dates = ['平成二十八年三月吉日建之', '令和元年五月吉日建之', '平成十九年十一月吉日建之', '昭和六十三年九月吉日建之', '令和四年一月吉日建之', '平成三十年十月吉日建之', '平成十二年二月吉日建之', '令和五年四月吉日建之'];
  const names = ['奉納　京都市　株式会社', '奉納　大阪市　有限会社', '奉納　東京都　商売繁盛', '奉納　神戸市　家内安全', '奉納　名古屋市　心願成就', '奉納　京都市伏見区　講中', '奉納　滋賀県大津市　有志一同', '奉納　奈良市　株式会社'];
  const colW = S / 16;
  for (let k = 0; k < 16; k++) {
    const str = k % 2 === 0 ? dates[k >> 1] : names[k >> 1];
    const chars = [...str];
    const adv = Math.min(72, (S - 24) / chars.length);
    const size = Math.min(56, adv * 0.92);
    c.font = `900 ${size}px ${serif}`;
    chars.forEach((ch, i) => {
      if (ch === '　') return;
      c.fillText(ch, k * colW + colW / 2, 12 + adv * (i + 0.5));
    });
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  return t;
}

const VERT = /* glsl */ `
attribute float aPart;
attribute vec4 aGate;
attribute float aRow;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vLN;
varying float vPart;
varying vec4 vGate;
varying float vRow;
void main(){
  vLocal = position;
  vLN = normal;
  vPart = aPart;
  vGate = aGate;
  vRow = aRow;
  vec4 w = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  vWorld = w.xyz;
  vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
${TORII_GLSL}
uniform sampler2D uInscr;
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vLocal;
varying vec3 vLN;
varying float vPart;
varying vec4 vGate;
varying float vRow;

void main(){
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 ln = normalize(vLN);
  float seed = vGate.x, fade = vGate.y, kind = vGate.z, moss = vGate.w;
  float hl = vLocal.y;
  bool black = vPart > 0.5 && vPart < 1.5;
  bool pillar = vPart < 0.5;
  vec4 pc = trPath(vWorld);

  // ---- paint
  float ang = atan(ln.x, -ln.z);
  vec2 sp = pillar ? vec2(ang * 0.16 + seed * 7.0, hl * 0.09 + seed * 3.0) : vec2(vLocal.x * 0.21 + seed * 5.0, hl * 0.6 + vLocal.z * 0.5);
  float streak = texture(uNoiseTex, sp).b;
  float blot = texture(uNoiseTex, vec2(vLocal.x * 0.11 + seed * 9.0, hl * 0.13 + seed * 4.0 + vLocal.z * 0.2)).r;
  vec3 fresh = vec3(0.60, 0.058, 0.016);
  vec3 faded = vec3(0.60, 0.165, 0.05);
  float f = clamp(fade + (blot - 0.5) * 0.5 + smoothstep(2.2, 3.0, hl) * 0.12, 0.0, 1.0);
  vec3 alb = mix(fresh, faded, f);
  alb *= 0.8 + 0.4 * streak;
  float gloss = mix(0.34, 0.12, f);
  // damp, darker lower part; green algae creeping up some gates
  float low = smoothstep(1.3, 0.1, hl);
  alb *= 1.0 - low * (0.22 + 0.3 * moss);
  float algae = smoothstep(0.52, 0.8, blot * 0.55 + moss * 0.55 + low * 0.25) * smoothstep(1.7, 0.3, hl) * step(0.5, moss + 0.2);
  alb = mix(alb, vec3(0.085, 0.1, 0.03) * (0.7 + 0.6 * streak), algae * 0.75);
  gloss *= 1.0 - algae * 0.8;
  if (black) {
    alb = vec3(0.021, 0.02, 0.019) * (0.7 + 0.6 * streak);
    // dusty / mossy foot of the nemaki
    float dust = smoothstep(0.22, 0.0, hl) * (0.4 + 0.6 * blot);
    alb = mix(alb, vec3(0.07, 0.065, 0.045), dust * 0.8);
    alb = mix(alb, vec3(0.05, 0.075, 0.02), algae * 0.6 * step(hl, 1.0));
    gloss = 0.3 * (1.0 - dust);
    // weathered cap: paint flaking to grey
    alb = mix(alb, vec3(0.08, 0.075, 0.07), step(2.5, hl) * smoothstep(0.55, 0.8, blot + fade * 0.3) * 0.7);
  }

  // ---- engraved dedication on the uphill face of the pillars
  if (pillar && kind < 1.5 && ln.z < 0.0) {
    float cx = 0.5 - ang * (${PR.toFixed(3)} / 0.105);
    float cy = (2.14 - hl) / 1.5;
    if (cx > 0.0 && cx < 1.0 && cy > 0.0 && cy < 1.0) {
      float colIdx = floor(fract(seed * 13.7) * 8.0) * 2.0 + (vLocal.x > 0.0 ? 1.0 : 0.0);
      float m = texture(uInscr, vec2((colIdx + cx) / 16.0, 1.0 - cy)).r;
      float worn = 0.55 + 0.45 * smoothstep(0.75, 0.25, f + (streak - 0.5) * 0.6);
      m = smoothstep(0.3, 0.6, m) * worn;
      alb = mix(alb, vec3(0.012), m * 0.93);
      gloss *= 1.0 - m * 0.7;
    }
  }

  // ---- occlusion
  float ao = 1.0;
  float tunnel = 1.0 - step(0.5, kind);
  if (vPart < 1.5 && hl < 2.7) ao *= 1.0 - 0.42 * ln.z * ln.z * tunnel;      // neighbours 20 cm away
  ao *= mix(0.5, 1.0, smoothstep(0.0, 0.28, hl));                           // contact with the ground
  ao *= mix(1.0, 0.62, smoothstep(2.0, 2.62, hl) * step(hl, 2.64) * tunnel); // under the lintels
  if (vPart > 1.5) ao *= 0.72 + 0.28 * smoothstep(-0.2, 0.9, n.y);

  // ---- light
  float inside = trInside(pc);
  vec4 pcs = pc;
  if (kind < 0.5 && abs(vLocal.x) > ${(W - 0.16).toFixed(3)}) {
    // do not let a pillar be shadowed by its own row
    float uw = vRow + sign(vLocal.x) * TR_W;
    float lu = dot(uLightDir.xz, vec2(cos(pc.w), -sin(pc.w)));
    if ((uw - pcs.y) * lu > 0.0) pcs.y = uw + 0.004 * sign(lu);
  }
  float vis = trCanopy(vWorld, pc.y) * trGates(pcs);
  float ndl = max(dot(n, uLightDir), 0.0);
  vec3 light = uLightColor * ndl * vis;
  light += trAmbient(n, vWorld, pc, max(inside, tunnel * 0.5)) * ao;
  light += trLamp(vWorld, n, pc.z) * (0.5 + 0.5 * ao);
  vec3 col = alb * light;

  // wet darkening + gloss
  gloss = mix(gloss, 0.75, uWet * 0.8);
  col *= 1.0 - uWet * 0.22;
  vec3 H = normalize(uLightDir + V);
  float spec = pow(max(dot(n, H), 0.0), mix(18.0, 80.0, gloss)) * gloss * 1.4;
  col += uLightColor * spec * vis * step(0.0, dot(n, uLightDir));
  float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
  vec3 R = reflect(-V, n);
  vec3 env = mix(wrSkyBase(R) * uForestAmb * 0.8, uBounce * 2.4 + trLamp(vWorld, R, pc.z) * 0.6, inside * 0.8);
  col += env * fres * (0.03 + gloss * 0.5) * ao;

  col = trFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}`;

export function createGates(defs: GateDef[], extra: { m: THREE.Matrix4; seed: number; fade: number }[], light: ToriiLight, tier: number) {
  const geo = gateGeometry(tier === 0 ? 9 : tier === 1 ? 12 : 14, tier === 0 ? 6 : 10);
  const tex = inscriptionTexture();
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...light.uniforms, uInscr: { value: tex } },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  const n = defs.length + extra.length;
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const aGate = new Float32Array(n * 4);
  const aRow = new Float32Array(n);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  defs.forEach((g, i) => {
    e.set(g.leanZ, g.heading, g.leanX, 'YXZ');
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(g.x, g.y - 0.02, g.z), q, new THREE.Vector3(g.scale, g.scale, g.scale));
    mesh.setMatrixAt(i, m);
    aGate.set([g.seed, g.fade, g.kind, g.moss], i * 4);
    aRow[i] = g.u0;
  });
  extra.forEach((x, k) => {
    const i = defs.length + k;
    mesh.setMatrixAt(i, x.m);
    aGate.set([x.seed, x.fade, 2, 0.3], i * 4);
    aRow[i] = 0;
  });
  geo.setAttribute('aGate', new THREE.InstancedBufferAttribute(aGate, 4));
  geo.setAttribute('aRow', new THREE.InstancedBufferAttribute(aRow, 1));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  return mesh;
}

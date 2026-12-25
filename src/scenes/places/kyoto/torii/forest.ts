import * as THREE from 'three';
import { clamp, rng } from '@/core/math';
import { Layout, S0, S1 } from './layout';
import { TORII_GLSL, type ToriiLight } from './light';
import { groundHeight, outerHeight } from './ground';

/**
 * The forest of Mt. Inari around the path: cedar trunks, drooping cedar boughs, evergreen
 * understorey, ferns, a bamboo grove by the side trail, and the far Kyoto basin backdrop.
 * Everything is instanced: trunks 1 draw call, all foliage cards 2, bamboo 1, backdrop 1.
 */

export interface Tree {
  x: number;
  y: number;
  z: number;
  h: number;
  r: number;
  seed: number;
}

export interface ForestSpec {
  /** lookout position + view direction (trees are kept out of this wedge) */
  vistaPos: THREE.Vector3;
  vistaDir: THREE.Vector3;
  /** secret shrine position (bamboo grove grows around it, the trail to it is kept free) */
  shrine: THREE.Vector3;
  trailFrom: THREE.Vector3;
  /** discs to keep free of trees/undergrowth: x, z, radius */
  keepOut: [number, number, number][];
}

// ------------------------------------------------------------------------------------------------
// foliage atlas: 4×2 cells of 256², R = leaf shade, A = mask

function foliageAtlas() {
  const C = 256;
  const cv = document.createElement('canvas');
  cv.width = C * 4;
  cv.height = C * 2;
  const c = cv.getContext('2d')!;
  const r = rng(555);
  const grey = (v: number) => {
    const g = Math.round(clamp(v) * 255);
    return `rgb(${g},${g},${g})`;
  };
  const cell = (i: number, draw: () => void) => {
    c.save();
    c.beginPath();
    c.rect((i % 4) * C + 2, Math.floor(i / 4) * C + 2, C - 4, C - 4);
    c.clip();
    c.translate((i % 4) * C, Math.floor(i / 4) * C);
    draw();
    c.restore();
  };
  // a cedar spray: rachis with drooping side branchlets of scaly foliage
  const spray = (dense: number) => () => {
    c.lineCap = 'round';
    const twig = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
      const n = Math.max(3, Math.round(len / 5));
      let px = x, py = y;
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const aa = a + (r() - 0.5) * 0.25 + t * 0.25 * Math.sign(Math.cos(a));
        const nx = px + Math.cos(aa) * (len / n);
        const ny = py - Math.sin(aa) * (len / n);
        c.strokeStyle = grey(0.25 + r() * 0.6);
        c.lineWidth = w * (1.15 - t * 0.6);
        c.beginPath();
        c.moveTo(px, py);
        c.lineTo(nx, ny);
        c.stroke();
        if (depth > 0 && i > 1 && r() < dense) {
          const side = i % 2 ? 1 : -1;
          twig(nx, ny, aa + side * (0.7 + r() * 0.5), len * (0.5 - t * 0.22), w * 0.8, depth - 1);
        }
        px = nx;
        py = ny;
      }
    };
    for (let k = 0; k < 5; k++) {
      const a = Math.PI / 2 + (k - 2) * 0.42 + (r() - 0.5) * 0.2;
      twig(128, 250, a, 190 - Math.abs(k - 2) * 26, 9, 2);
    }
  };
  cell(0, spray(0.95));
  cell(1, spray(0.8));
  // small pointed leaf with a lighter midrib
  const leaf = (x: number, y: number, rot: number, l: number, w: number, sh: number) => {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.fillStyle = grey(sh);
    c.beginPath();
    c.moveTo(-l, 0);
    c.quadraticCurveTo(0, -w, l, 0);
    c.quadraticCurveTo(0, w, -l, 0);
    c.fill();
    c.strokeStyle = grey(sh + 0.18);
    c.lineWidth = 0.8;
    c.beginPath();
    c.moveTo(-l * 0.8, 0);
    c.lineTo(l * 0.8, 0);
    c.stroke();
    c.restore();
  };
  // broadleaf evergreen clump: several sub-clusters of small leaves, darker inside
  cell(2, () => {
    const blobs: [number, number, number][] = [];
    for (let k = 0; k < 9; k++) blobs.push([128 + (r() - 0.5) * 130, 128 + (r() - 0.5) * 120, 34 + r() * 30]);
    for (let pass = 0; pass < 2; pass++)
      for (const [bx, by, br] of blobs)
        for (let i = 0; i < 46; i++) {
          const a = r() * Math.PI * 2;
          const d = Math.sqrt(r()) * br;
          const x = bx + Math.cos(a) * d, y = by + Math.sin(a) * d * 0.9;
          if (x < 12 || x > 244 || y < 12 || y > 244) continue;
          leaf(x, y, r() * Math.PI * 2, 6 + r() * 4.5, 2.6 + r() * 1.6, pass === 0 ? 0.12 + r() * 0.3 : 0.3 + (d / br) * 0.4 + r() * 0.25);
        }
  });
  // fern: arching fronds with fine pinnae
  cell(3, () => {
    c.lineCap = 'round';
    for (let k = 0; k < 13; k++) {
      const dir = (k - 6) / 6 + (r() - 0.5) * 0.1;
      let x = 128 + dir * 6, y = 250;
      let a = Math.PI / 2 - dir * 0.9 + (r() - 0.5) * 0.12;
      const len = 225 - Math.abs(dir) * 55 - r() * 30;
      const n = 46;
      const sh = 0.25 + r() * 0.5;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        a -= (dir * 0.03 + Math.sign(dir || 1) * t * 0.022) * (46 / n) * 0.9;
        const nx = x + Math.cos(a) * (len / n), ny = y - Math.sin(a) * (len / n);
        const pl = Math.pow(Math.sin(Math.min(1, t * 1.15 + 0.08) * Math.PI), 0.8) * 22 + 1.5;
        c.strokeStyle = grey(sh + (r() - 0.5) * 0.3 + t * 0.15);
        c.lineWidth = 2.5;
        c.beginPath();
        c.moveTo(x - Math.sin(a) * pl + Math.cos(a) * pl * 0.3, y - Math.cos(a) * pl - Math.sin(a) * pl * 0.3);
        c.lineTo(x, y);
        c.lineTo(x + Math.sin(a) * pl + Math.cos(a) * pl * 0.3, y + Math.cos(a) * pl - Math.sin(a) * pl * 0.3);
        c.stroke();
        x = nx;
        y = ny;
      }
    }
  });
  // bamboo leaves: thin lanceolate blades hanging off twigs
  cell(4, () => {
    for (let i = 0; i < 80; i++) {
      const x = 28 + r() * 200, y = 26 + r() * 200;
      c.save();
      c.translate(x, y);
      c.rotate(Math.PI / 2 + (r() - 0.5) * 1.7);
      c.fillStyle = grey(0.3 + r() * 0.7);
      c.beginPath();
      const l = 34 + r() * 26;
      c.moveTo(0, 0);
      c.quadraticCurveTo(l * 0.5, -6.5, l, 0);
      c.quadraticCurveTo(l * 0.5, 6.5, 0, 0);
      c.fill();
      c.restore();
    }
  });
  // conifer crown seen from the side: tiers of drooping boughs
  cell(5, () => {
    c.lineCap = 'round';
    for (let t = 0; t < 1; t += 0.035) {
      const y = 12 + t * 236;
      const w = 10 + Math.pow(t, 0.8) * 108;
      for (const sg of [-1, 1]) {
        const ww = w * (0.6 + r() * 0.5);
        const n = 9;
        let px = 128, py = y;
        for (let i = 1; i <= n; i++) {
          const q = i / n;
          const nx = 128 + sg * ww * q;
          const ny = y + q * q * ww * 0.45 - q * 5;
          c.strokeStyle = grey(0.2 + r() * 0.6);
          c.lineWidth = 14 * (1.1 - q * 0.6);
          c.beginPath();
          c.moveTo(px, py);
          c.lineTo(nx, ny);
          c.stroke();
          px = nx;
          py = ny;
        }
      }
    }
  });
  // sasa / grass tuft
  cell(6, () => {
    for (let i = 0; i < 46; i++) {
      const a = Math.PI / 2 + (r() - 0.5) * 1.9;
      const l = 90 + r() * 140;
      c.strokeStyle = grey(0.3 + r() * 0.65);
      c.lineWidth = 5 + r() * 4;
      c.beginPath();
      c.moveTo(128 + (r() - 0.5) * 26, 252);
      const ex = 128 + Math.cos(a) * l, ey = 252 - Math.sin(a) * l * 0.95;
      c.quadraticCurveTo(128 + Math.cos(a) * l * 0.4, 252 - Math.sin(a) * l * 0.85, ex, ey + (1 - Math.sin(a)) * 40);
      c.stroke();
    }
  });
  // loose leafy twigs (light leaks through)
  cell(7, () => {
    c.lineCap = 'round';
    for (let k = 0; k < 16; k++) {
      let x = 30 + r() * 196, y = 30 + r() * 196;
      let a = r() * 6.28;
      for (let i = 0; i < 16; i++) {
        const nx = x + Math.cos(a) * 9, ny = y + Math.sin(a) * 9;
        if (nx < 12 || nx > 244 || ny < 12 || ny > 244) break;
        c.strokeStyle = grey(0.15);
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(nx, ny);
        c.stroke();
        for (const sg of [-1, 1]) leaf(nx + Math.cos(a + sg * 1.1) * 7, ny + Math.sin(a + sg * 1.1) * 7, a + sg * 0.9, 6.5 + r() * 3.5, 2.6 + r() * 1.4, 0.25 + r() * 0.7);
        a += (r() - 0.5) * 0.7;
        x = nx;
        y = ny;
      }
    }
  });
  const img = c.getImageData(0, 0, cv.width, cv.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) d[i] = d[i + 1] = d[i + 2] = 140;
  }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), cv.width, cv.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------------------------------------

const CARD_VERT = /* glsl */ `
attribute vec4 aCard;   // cell, sway, tint, translucency
uniform float uTime;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying vec4 vCard;
void main(){
  vUv = uv; vCard = aCard;
  vec4 w = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  float ph = dot(instanceMatrix[3].xyz, vec3(0.37, 0.11, 0.53));
  float k = uv.y * uv.y * aCard.y;
  w.x += sin(uTime * 0.9 + ph) * k * 0.9 + sin(uTime * 2.3 + ph * 3.0 + position.x * 4.0) * k * 0.25;
  w.z += cos(uTime * 0.7 + ph * 1.7) * k * 0.7;
  vWorld = w.xyz;
  vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const CARD_FRAG = /* glsl */ `
${TORII_GLSL}
uniform sampler2D uAtlas;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying vec4 vCard;
void main(){
  float cell = floor(vCard.x + 0.5);
  vec2 cuv = clamp(vUv, 0.012, 0.988);
  vec2 uv = vec2((mod(cell, 4.0) + cuv.x) * 0.25, (floor(cell / 4.0) + 1.0 - cuv.y) * 0.5);
  vec4 t = texture(uAtlas, uv);
  if (t.a < 0.42) discard;
  float shade = t.r;
  vec3 V = normalize(cameraPosition - vWorld);
  vec3 ng = normalize(vN);
  if (dot(ng, V) < 0.0) ng = -ng;
  vec3 n = normalize(ng * 0.45 + vec3(0.0, 0.8, 0.0));
  // palette: deep cedar green → fresh yellow-green tips (vCard.z picks the species tint)
  vec3 dark = mix(vec3(0.008, 0.02, 0.011), vec3(0.014, 0.03, 0.01), vCard.z);
  vec3 lite = mix(vec3(0.03, 0.068, 0.024), vec3(0.06, 0.1, 0.022), vCard.z);
  float patchy = texture(uNoiseTex, vWorld.xz * 0.37 + vWorld.y * 0.21).g;
  vec3 alb = mix(dark, lite, shade * shade) * (0.55 + 0.9 * patchy);
  // inner / lower parts of a plant are darker
  alb *= mix(0.45, 1.0, smoothstep(0.0, 0.7, vUv.y));
  vec4 pc = trPath(vWorld);
  float vis = trSunVis(vWorld, pc);
  // leaves: wrap diffuse + strong back-translucency when looking toward the light
  float ndl = clamp(dot(n, uLightDir) * 0.5 + 0.5, 0.0, 1.0);
  float back = pow(max(dot(-V, uLightDir), 0.0), 3.0);
  vec3 light = uLightColor * vis * (ndl * 0.5 + back * vCard.w * (0.4 + shade) * 1.1 * vec3(1.0, 1.0, 0.45));
  float low = smoothstep(-0.5, 5.0, pc.z);
  light += wrAmbient(n) * uForestAmb * mix(0.5, 1.1, low) * vec3(0.8, 1.0, 0.8);
  float spill = smoothstep(4.0, 1.3, abs(pc.y)) * step(pc.z, 4.0);
  light += uBounce * spill * 0.35;
  light += trLamp(vWorld, n, pc.z) * 0.8;
  vec3 col = alb * light;
  col = trFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}`;

const TRUNK_VERT = /* glsl */ `
attribute vec4 aTree;   // seed, moss, -, -
varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying vec4 vTree; varying float vH;
void main(){
  vLocal = position; vTree = aTree;
  vH = position.y * length(instanceMatrix[1].xyz);
  vec4 w = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  vWorld = w.xyz;
  vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * (normal / vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)))));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const TRUNK_FRAG = /* glsl */ `
${TORII_GLSL}
varying vec3 vWorld; varying vec3 vN; varying vec3 vLocal; varying vec4 vTree; varying float vH;
void main(){
  vec3 n = normalize(vN);
  float ang = atan(vLocal.z, vLocal.x) / 6.2831853;
  // cedar bark: long vertical fibrous strips
  float s1 = texture(uNoiseTex, vec2(ang * 5.0 + vTree.x * 9.0, vH * 0.035 + vTree.x)).b;
  float s2 = texture(uNoiseTex, vec2(ang * 13.0 + vTree.x * 3.0, vH * 0.09)).b;
  float s3 = texture(uNoiseTex, vec2(ang * 2.0, vH * 0.05 + vTree.x * 5.0)).r;
  float fur = smoothstep(0.35, 0.6, s1 * 0.6 + s2 * 0.4);
  vec3 alb = mix(vec3(0.045, 0.03, 0.022), vec3(0.16, 0.095, 0.062), fur);
  alb = mix(alb, vec3(0.13, 0.12, 0.105), s3 * 0.45);
  // moss / lichen: up from the roots and on the damp side
  float m = smoothstep(0.35, 0.7, s3 * 0.6 + smoothstep(3.5, 0.0, vH) * 0.55 + vTree.y * 0.35 + n.x * 0.12);
  alb = mix(alb, vec3(0.055, 0.1, 0.03) * (0.6 + 0.8 * s2), m * 0.8);
  alb *= mix(1.0, 0.6, uWet);
  vec4 pc = trPath(vWorld);
  float vis = trSunVis(vWorld + n * 0.1, pc);
  float ndl = max(dot(n, uLightDir), 0.0);
  vec3 light = uLightColor * ndl * vis;
  float ao = mix(0.45, 1.0, smoothstep(0.0, 2.5, vH)) * (0.6 + 0.4 * fur);
  light += wrAmbient(n) * uForestAmb * ao * vec3(0.88, 1.0, 0.9);
  float spill = smoothstep(5.0, 1.3, abs(pc.y)) * smoothstep(5.0, 1.0, pc.z);
  light += uBounce * spill * 0.5 * max(0.3, 0.0 + 0.7);
  light += trLamp(vWorld, n, pc.z);
  vec3 col = alb * light;
  // rim of sky light on wet / smooth bark
  vec3 V = normalize(cameraPosition - vWorld);
  col += wrAmbient(vec3(0.0, 1.0, 0.0)) * uForestAmb * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.05 * (1.0 + 2.0 * uWet);
  col = trFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}`;

const BAMBOO_VERT = /* glsl */ `
attribute vec4 aTree;   // seed, bendX, bendZ, -
uniform float uTime;
varying vec3 vWorld; varying vec3 vN; varying float vH; varying float vSeed;
void main(){
  vec4 p = instanceMatrix * vec4(position, 1.0);
  float hh = position.y * length(instanceMatrix[1].xyz);
  float k = hh * hh * 0.012;
  float ph = aTree.x * 40.0;
  p.x += aTree.y * k + sin(uTime * 0.8 + ph) * k * 0.12;
  p.z += aTree.z * k + cos(uTime * 0.6 + ph) * k * 0.1;
  vec4 w = modelMatrix * p;
  vWorld = w.xyz; vH = hh; vSeed = aTree.x;
  vN = normalize(mat3(modelMatrix) * vec3(normal.x, 0.0, normal.z));
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const BAMBOO_FRAG = /* glsl */ `
${TORII_GLSL}
varying vec3 vWorld; varying vec3 vN; varying float vH; varying float vSeed;
void main(){
  vec3 n = normalize(vN);
  float seg = 0.32 + vSeed * 0.1;
  float f = fract(vH / seg + vSeed * 3.0);
  float node = smoothstep(0.045, 0.0, min(f, 1.0 - f));
  vec3 alb = mix(vec3(0.09, 0.16, 0.045), vec3(0.16, 0.2, 0.06), vSeed);
  alb *= 0.8 + 0.3 * smoothstep(0.0, 1.0, f);
  alb = mix(alb, vec3(0.3, 0.3, 0.2), node * 0.6);
  alb = mix(alb, vec3(0.06, 0.08, 0.03), smoothstep(1.5, 0.0, vH) * 0.6);
  vec4 pc = trPath(vWorld);
  float vis = trSunVis(vWorld + n * 0.05, pc);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndl = max(dot(n, uLightDir), 0.0);
  vec3 light = uLightColor * vis * (ndl + 0.25 * pow(max(dot(-V, uLightDir), 0.0), 2.0));
  light += wrAmbient(n) * uForestAmb;
  light += trLamp(vWorld, n, pc.z);
  vec3 col = alb * light;
  vec3 H = normalize(uLightDir + V);
  col += uLightColor * vis * pow(max(dot(n, H), 0.0), 40.0) * 0.25;
  col += wrAmbient(vec3(0.0, 1.0, 0.0)) * uForestAmb * pow(1.0 - max(dot(n, V), 0.0), 3.0) * 0.12;
  col = trFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}`;

function trunkGeometry(radial: number) {
  const ys = [0, 0.012, 0.035, 0.1, 0.3, 0.62, 1.0];
  const rs = [2.1, 1.55, 1.2, 1.02, 0.9, 0.72, 0.42];
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let j = 0; j < ys.length; j++)
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2;
      // slightly irregular flare at the roots
      const flare = j < 3 ? 1 + 0.22 * Math.sin(a * 3 + 1.3) * (1 - j / 3) : 1;
      pos.push(Math.cos(a) * rs[j] * flare, ys[j], Math.sin(a) * rs[j] * flare);
      nor.push(Math.cos(a), j < 3 ? 0.5 : 0.02, Math.sin(a));
    }
  for (let j = 0; j < ys.length - 1; j++)
    for (let i = 0; i < radial; i++) {
      const a = j * (radial + 1) + i, b = a + 1, c = a + radial + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function quadGeometry(cross: number) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let k = 0; k < cross; k++) {
    const a = (k / cross) * Math.PI;
    const cx = Math.cos(a), sz = Math.sin(a);
    const o = pos.length / 3;
    for (const [x, y] of [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]]) {
      pos.push(x * cx, y, x * sz);
      nor.push(-sz, 0, cx);
      uv.push(x + 0.5, y);
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

interface Card {
  m: THREE.Matrix4;
  cell: number;
  sway: number;
  tint: number;
  trans: number;
}

function cardMesh(geo: THREE.BufferGeometry, cards: Card[], mat: THREE.ShaderMaterial) {
  const mesh = new THREE.InstancedMesh(geo, mat, cards.length);
  const a = new Float32Array(cards.length * 4);
  cards.forEach((c, i) => {
    mesh.setMatrixAt(i, c.m);
    a.set([c.cell, c.sway, c.tint, c.trans], i * 4);
  });
  geo.setAttribute('aCard', new THREE.InstancedBufferAttribute(a, 4));
  mesh.frustumCulled = false;
  return mesh;
}

export function createForest(L: Layout, light: ToriiLight, tier: number, spec: ForestSpec) {
  const group = new THREE.Group();
  const r = rng(20240612);
  const b = L.bounds;
  const trees: Tree[] = [];
  const o = { s: 0, u: 0, d: 0 };
  const vd = new THREE.Vector2(spec.vistaDir.x, spec.vistaDir.z).normalize();

  const inBamboo = (s: number, u: number) => s > 59.6 && s < 68.6 && u > 2.7 && u < 21;
  const free = (x: number, z: number, margin: number) => {
    L.nearest(x, z, o);
    if (L.beyond(o.s, o.u) < margin) return false;
    if (inBamboo(o.s, o.u)) return false;
    for (const k of spec.keepOut) if ((x - k[0]) ** 2 + (z - k[1]) ** 2 < k[2] * k[2]) return false;
    // vista wedge
    const dx = x - spec.vistaPos.x, dz = z - spec.vistaPos.z;
    const d = Math.hypot(dx, dz);
    if (d < 46 && d > 0.01 && (dx * vd.x + dz * vd.y) / d > 0.6) return false;
    return true;
  };
  const tryTree = (x: number, z: number, margin: number, minD: number, hk = 1) => {
    if (!free(x, z, margin)) return;
    for (const t of trees) if ((t.x - x) ** 2 + (t.z - z) ** 2 < minD * minD) return;
    trees.push({ x, z, y: groundHeight(L, x, z) - 0.25, h: (15 + r() * 11) * hk, r: 0.2 + Math.pow(r(), 2) * 0.36, seed: r() });
  };
  // band along the path (what you see through the gaps)
  const nBand = tier === 0 ? 420 : 620;
  for (let i = 0; i < nBand; i++) {
    const s = S0 + r() * (S1 - S0);
    const side = r() < 0.5 ? -1 : 1;
    const c = L.cross(s);
    const edge = side > 0 ? c.mR + 0.5 : Math.max(c.mL, -L.paveLeft(s) + 0.5);
    const u = side * (edge + 0.7 + Math.pow(r(), 1.5) * 15);
    const p = L.pos(s, u);
    tryTree(p.x, p.z, 0.75, 1.9 + r() * 1.2);
  }
  // fill the rest of the mapped area
  for (let i = 0; i < (tier === 0 ? 160 : 260); i++) tryTree(b.minX + r() * (b.maxX - b.minX), b.minZ + r() * (b.maxZ - b.minZ), 2, 3.4);
  // sparse ring further out (silhouettes in the haze, treetops below the lookout)
  for (let i = 0; i < (tier === 0 ? 120 : 200); i++) {
    const x = b.minX - 70 + r() * (b.maxX - b.minX + 140);
    const z = b.minZ - 70 + r() * (b.maxZ - b.minZ + 140);
    if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) continue;
    const cx = clamp(x, b.minX + 1, b.maxX - 1), cz = clamp(z, b.minZ + 1, b.maxZ - 1);
    if (!free(cx, cz, 0.5)) continue;
    const dx = x - spec.vistaPos.x, dz = z - spec.vistaPos.z;
    const d = Math.hypot(dx, dz);
    const inV = (dx * vd.x + dz * vd.y) / d > 0.55;
    if (inV && d < 46) continue;
    let ok = true;
    for (const t of trees) if ((t.x - x) ** 2 + (t.z - z) ** 2 < 30) ok = false;
    if (!ok) continue;
    trees.push({ x, z, y: outerHeight(L, x, z) - 0.3, h: (16 + r() * 11) * (inV ? 0.8 : 1), r: 0.25 + r() * 0.3, seed: r() });
  }

  // ---- trunks
  {
    const geo = trunkGeometry(tier === 0 ? 6 : 8);
    const mat = new THREE.ShaderMaterial({ uniforms: { ...light.uniforms }, vertexShader: TRUNK_VERT, fragmentShader: TRUNK_FRAG });
    const mesh = new THREE.InstancedMesh(geo, mat, trees.length);
    const a = new Float32Array(trees.length * 4);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    trees.forEach((t, i) => {
      q.setFromEuler(new THREE.Euler((t.seed - 0.5) * 0.06, t.seed * 20, (((t.seed * 7) % 1) - 0.5) * 0.06));
      m.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(t.r, t.h, t.r));
      mesh.setMatrixAt(i, m);
      a.set([t.seed, (t.seed * 13) % 1, 0, 0], i * 4);
    });
    geo.setAttribute('aTree', new THREE.InstancedBufferAttribute(a, 4));
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ---- foliage cards
  const atlas = foliageAtlas();
  const cardMat = new THREE.ShaderMaterial({
    uniforms: { ...light.uniforms, uAtlas: { value: atlas } },
    vertexShader: CARD_VERT,
    fragmentShader: CARD_FRAG,
    side: THREE.DoubleSide,
  });
  const single: Card[] = [];
  const triple: Card[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const P = new THREE.Vector3();
  const Sc = new THREE.Vector3();
  const cam = new THREE.Vector2();
  for (const t of trees) {
    L.nearest(t.x, t.z, o);
    const near = o.d < 26;
    // drooping boughs: quads lying along the radial direction, tilted down
    const nb = near ? (tier === 0 ? 7 : 10) : 3;
    for (let k = 0; k < nb; k++) {
      const f = 0.36 + 0.62 * ((k + r()) / nb);
      const y = t.y + t.h * f;
      const a = r() * Math.PI * 2;
      const len = (2.6 + r() * 2.6) * (1.25 - f * 0.6);
      const wid = len * (0.75 + r() * 0.35);
      const droop = 0.25 + r() * 0.45;
      // local +y → radial outward & down, local x → tangential
      e.set(Math.PI / 2 + droop, a, (r() - 0.5) * 0.3, 'YXZ');
      q.setFromEuler(e);
      P.set(t.x, y, t.z);
      Sc.set(wid, len, 1);
      single.push({ m: new THREE.Matrix4().compose(P, q, Sc), cell: r() < 0.5 ? 0 : 1, sway: 0.05, tint: r() * 0.35, trans: 0.6 });
    }
    // crown silhouette (crossed, reads as a conifer from far away / from the lookout)
    const ch = t.h * 0.66;
    P.set(t.x, t.y + t.h * 0.4, t.z);
    q.setFromEuler(e.set(0, r() * 3, 0));
    Sc.set(ch * 0.62, ch, ch * 0.62);
    if (!near || tier > 0) triple.push({ m: new THREE.Matrix4().compose(P, q, Sc), cell: 5, sway: 0.02, tint: r() * 0.3, trans: 0.35 });
  }
  // understorey: evergreen shrubs + ferns + sasa along the path
  const under = tier === 0 ? 520 : tier === 1 ? 900 : 1300;
  for (let i = 0; i < under; i++) {
    const s = S0 + r() * (S1 - S0);
    const side = r() < 0.5 ? -1 : 1;
    const c = L.cross(s);
    const edge = side > 0 ? c.mR + 0.45 : Math.max(c.mL, -L.paveLeft(s) + 0.5);
    const u = side * (edge + 0.15 + Math.pow(r(), 1.8) * 11);
    const p = L.pos(s, u);
    if (!free(p.x, p.z, 0.12)) continue;
    const y = groundHeight(L, p.x, p.z);
    const kind = r();
    q.setFromEuler(e.set((r() - 0.5) * 0.25, r() * 6.28, (r() - 0.5) * 0.25));
    if (kind < 0.5) {
      const w = 0.7 + r() * 0.9;
      Sc.set(w * 1.5, w, w * 1.5);
      triple.push({ m: new THREE.Matrix4().compose(P.set(p.x, y - 0.05, p.z), q, Sc), cell: 3, sway: 0.03, tint: 0.55 + r() * 0.45, trans: 0.9 });
    } else if (kind < 0.72) {
      const w = 0.5 + r() * 0.6;
      Sc.set(w * 1.3, w, w * 1.3);
      triple.push({ m: new THREE.Matrix4().compose(P.set(p.x, y - 0.04, p.z), q, Sc), cell: 6, sway: 0.05, tint: 0.5 + r() * 0.5, trans: 0.8 });
    } else {
      const w = 1.3 + r() * 1.9;
      Sc.set(w * 1.15, w, w * 1.15);
      triple.push({ m: new THREE.Matrix4().compose(P.set(p.x, y - 0.15 + r() * 0.5, p.z), q, Sc), cell: r() < 0.6 ? 2 : 7, sway: 0.04, tint: 0.25 + r() * 0.5, trans: 0.7 });
    }
  }
  // overhanging leafy branches low over the gates (light leaks through them)
  for (let i = 0; i < (tier === 0 ? 70 : 130); i++) {
    const s = -10 + r() * 96;
    const u = (r() - 0.5) * 12;
    const p = L.pos(s, u, 0, new THREE.Vector3(), true);
    if (spec.keepOut.some((k) => (p.x - k[0]) ** 2 + (p.z - k[1]) ** 2 < k[2] * k[2] * 0.3)) continue;
    const dx = p.x - spec.vistaPos.x, dz = p.z - spec.vistaPos.z;
    if (Math.hypot(dx, dz) < 14) continue;
    const y = p.y + 4.6 + r() * 5.5;
    const w = 2.6 + r() * 3.2;
    e.set(Math.PI / 2 + (r() - 0.5) * 0.7, r() * 6.28, (r() - 0.5) * 0.5, 'YXZ');
    q.setFromEuler(e);
    Sc.set(w, w, 1);
    single.push({ m: new THREE.Matrix4().compose(P.set(p.x, y, p.z), q, Sc), cell: r() < 0.5 ? 7 : 2, sway: 0.08, tint: 0.5 + r() * 0.5, trans: 1.0 });
  }

  // ---- bamboo grove around the side trail / secret shrine
  {
    const culms: { x: number; y: number; z: number; h: number; r: number; seed: number; bx: number; bz: number }[] = [];
    const n = tier === 0 ? 120 : 190;
    const tf = spec.trailFrom, sh = spec.shrine;
    const tdx = sh.x - tf.x, tdz = sh.z - tf.z;
    const tl = Math.hypot(tdx, tdz);
    for (let i = 0; i < n * 4 && culms.length < n; i++) {
      const s = 59.8 + r() * 8.6;
      const u = 2.9 + Math.pow(r(), 0.8) * 17;
      const p = L.pos(s, u);
      // keep the trail and the shrine's little clearing free
      const t = clamp(((p.x - tf.x) * tdx + (p.z - tf.z) * tdz) / (tl * tl));
      const dTrail = Math.hypot(p.x - (tf.x + tdx * t), p.z - (tf.z + tdz * t));
      if (dTrail < 0.62) continue;
      const dS = Math.hypot(p.x - sh.x, p.z - sh.z);
      if (dS < 1.9) continue;
      let ok = true;
      for (const cmb of culms) if ((cmb.x - p.x) ** 2 + (cmb.z - p.z) ** 2 < 0.16) ok = false;
      if (!ok) continue;
      culms.push({ x: p.x, z: p.z, y: groundHeight(L, p.x, p.z) - 0.1, h: 8 + r() * 6, r: 0.035 + r() * 0.03, seed: r(), bx: (r() - 0.5) * 1.6, bz: (r() - 0.5) * 1.6 });
    }
    const geo = new THREE.CylinderGeometry(0.75, 1, 1, tier === 0 ? 5 : 6, 6, true);
    geo.translate(0, 0.5, 0);
    const mat = new THREE.ShaderMaterial({ uniforms: { ...light.uniforms }, vertexShader: BAMBOO_VERT, fragmentShader: BAMBOO_FRAG });
    const mesh = new THREE.InstancedMesh(geo, mat, culms.length);
    const a = new Float32Array(culms.length * 4);
    culms.forEach((cmb, i) => {
      m.compose(P.set(cmb.x, cmb.y, cmb.z), q.identity(), Sc.set(cmb.r, cmb.h, cmb.r));
      mesh.setMatrixAt(i, m);
      a.set([cmb.seed, cmb.bx, cmb.bz, 0], i * 4);
      // leaf sprays near the top (follow the bend approximately)
      for (let k = 0; k < 3; k++) {
        const hh = cmb.h * (0.55 + 0.15 * k + r() * 0.1);
        const kk = hh * hh * 0.012;
        const w = 1.5 + r() * 1.5;
        q.setFromEuler(e.set((r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5));
        triple.push({ m: new THREE.Matrix4().compose(P.set(cmb.x + cmb.bx * kk, cmb.y + hh - w * 0.4, cmb.z + cmb.bz * kk), q, Sc.set(w * 1.2, w, w * 1.2)), cell: 4, sway: 0.12, tint: 0.7 + r() * 0.3, trans: 1.0 });
      }
    });
    geo.setAttribute('aTree', new THREE.InstancedBufferAttribute(a, 4));
    mesh.frustumCulled = false;
    group.add(mesh);
    void cam;
  }

  group.add(cardMesh(quadGeometry(1), single, cardMat));
  group.add(cardMesh(quadGeometry(3), triple, cardMat));
  return { group, trees, stats: { trees: trees.length, cards: single.length + triple.length } };
}


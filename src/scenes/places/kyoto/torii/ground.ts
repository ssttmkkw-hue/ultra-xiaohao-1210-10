import * as THREE from 'three';
import { clamp } from '@/core/math';
import { Layout, S0, S1, STEP_H } from './layout';
import { TORII_GLSL, type ToriiLight } from './light';

/** Stone-paved, stepped path (both tunnels of the split share one strip). */
export function createPath(L: Layout, light: ToriiLight) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const kind: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const vert = (s: number, u: number, y: number, nx: number, ny: number, nz: number, k: number) => {
    L.pos(s, u, 0, p);
    pos.push(p.x, y, p.z);
    nor.push(nx, ny, nz);
    uv.push(u, s);
    kind.push(k);
    return pos.length / 3 - 1;
  };
  const DS = 0.1;
  const n = Math.round((S1 - S0) / DS);
  const right = (s: number) => L.paveRight(s);
  for (let i = 0; i < n; i++) {
    const sa = S0 + (i - 0.5) * DS;
    const sb = sa + DS;
    const y = L.yStep(S0 + i * DS);
    const yn = L.yStep(S0 + (i + 1) * DS);
    const la = L.paveLeft(sa), lb = L.paveLeft(sb);
    const ra = right(sa), rb = right(sb);
    // tread
    const a = vert(sa, la, y, 0, 1, 0, 0), b = vert(sa, ra, y, 0, 1, 0, 0), c = vert(sb, rb, y, 0, 1, 0, 0), d = vert(sb, lb, y, 0, 1, 0, 0);
    idx.push(a, b, c, a, c, d);
    // skirts (kerb faces)
    const th = L.heading(sa);
    const rx = Math.cos(th), rz = -Math.sin(th);
    const e = vert(sa, la, y, -rx, 0, -rz, 2), f = vert(sb, lb, y, -rx, 0, -rz, 2), g = vert(sb, lb, y - 0.7, -rx, 0, -rz, 2), h = vert(sa, la, y - 0.7, -rx, 0, -rz, 2);
    idx.push(e, f, g, e, g, h);
    const e2 = vert(sa, ra, y, rx, 0, rz, 2), f2 = vert(sb, rb, y, rx, 0, rz, 2), g2 = vert(sb, rb, y - 0.7, rx, 0, rz, 2), h2 = vert(sa, ra, y - 0.7, rx, 0, rz, 2);
    idx.push(e2, g2, f2, e2, h2, g2);
    // riser
    if (yn !== y) {
      const fx = -Math.sin(th), fz = -Math.cos(th);
      const sgn = yn > y ? -1 : 1;
      const q0 = vert(sb, lb, y, fx * sgn, 0, fz * sgn, 1), q1 = vert(sb, rb, y, fx * sgn, 0, fz * sgn, 1), q2 = vert(sb, rb, yn, fx * sgn, 0, fz * sgn, 1), q3 = vert(sb, lb, yn, fx * sgn, 0, fz * sgn, 1);
      if (yn > y) idx.push(q0, q1, q2, q0, q2, q3);
      else idx.push(q0, q2, q1, q0, q3, q2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aUV', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  geo.setIndex(idx);

  const mat = new THREE.ShaderMaterial({
    uniforms: { ...light.uniforms },
    vertexShader: /* glsl */ `
      attribute vec2 aUV; attribute float aKind;
      varying vec3 vWorld; varying vec3 vN; varying vec2 vUV; varying float vKind;
      void main(){
        vUV = aUV; vKind = aKind;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz; vN = normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${TORII_GLSL}
      varying vec3 vWorld; varying vec3 vN; varying vec2 vUV; varying float vKind;
      const float STEP_H = ${STEP_H.toFixed(3)};
      void main(){
        vec3 n = normalize(vN);
        vec3 V = normalize(cameraPosition - vWorld);
        vec4 pc = trPath(vWorld);
        float u = vUV.x, s = vUV.y;
        bool tread = vKind < 0.5;
        // ---- granite slabs: rows across the path, staggered joints
        vec2 q = tread ? vec2(u, s) : vec2(u, vWorld.y * 3.0 + s);
        float rowH = 0.52;
        float row = floor(q.y / rowH);
        float fy = fract(q.y / rowH) * rowH;
        float wdt = 0.55 + 0.3 * hash11(row * 3.7);
        float cx = (q.x + hash11(row) * 3.0) / wdt;
        float colI = floor(cx);
        float fx = fract(cx) * wdt;
        float jd = min(min(fx, wdt - fx), min(fy, rowH - fy));
        float aa = fwidth(q.x) + fwidth(q.y) + 0.002;
        float joint = 1.0 - smoothstep(0.006, 0.012 + aa, jd);
        float bevel = 1.0 - smoothstep(0.0, 0.05, jd);
        float id = hash12(vec2(colI, row));
        float grain = texture(uNoiseTex, q * 1.7).b;
        float grain2 = texture(uNoiseTex, q * 0.23 + id).r;
        vec3 alb = vec3(0.3, 0.29, 0.27) * (0.72 + 0.36 * id) * (0.75 + 0.5 * grain);
        alb = mix(alb, alb * vec3(1.06, 0.98, 0.88), grain2);
        // worn, paler centre line; darker damp edges
        float edge = smoothstep(0.35, 1.0, abs(u) / TR_W);
        float edgeB = smoothstep(0.35, 1.0, abs(u + TR_D) / TR_W);
        float inSplit = step(TR_SPLIT0 - 2.0, s) * step(s, TR_SPLIT1 + 1.5);
        float wearA = 1.0 - edge;
        float wear = mix(wearA, max(wearA, 1.0 - edgeB), inSplit);
        alb *= 0.74 + 0.36 * wear;
        // moss + dirt in the joints and along the edges
        float mossN = texture(uNoiseTex, q * 0.31 + 0.5).g;
        float mossAmt = clamp(joint * 0.7 + bevel * (1.0 - wear) * 0.9, 0.0, 1.0) * smoothstep(0.3, 0.6, mossN + (1.0 - wear) * 0.35);
        alb = mix(alb, vec3(0.06, 0.055, 0.045), joint * 0.85);
        alb = mix(alb, vec3(0.075, 0.105, 0.03), mossAmt * 0.8);
        // fallen cedar needles / leaf litter gathering at the sides
        float litter = smoothstep(0.62, 0.78, texture(uNoiseTex, q * 2.3 + 3.1).b * 0.6 + (1.0 - wear) * 0.5);
        alb = mix(alb, vec3(0.2, 0.085, 0.03) * (0.6 + 0.8 * grain), litter * 0.55);
        if (!tread) {
          alb *= 0.8;
          float foot = smoothstep(0.06, 0.0, fract(vWorld.y / STEP_H - 0.02) * STEP_H);
          alb = mix(alb, vec3(0.06, 0.09, 0.03), 0.45 * mossN + foot * 0.4);
        }
        // subtle per-slab tilt + bevel normal
        if (tread) {
          vec2 tilt = (hash22(vec2(colI, row)) - 0.5) * 0.07;
          n = normalize(n + vec3(tilt.x, 0.0, tilt.y) + vec3(dFdx(bevel), 0.0, dFdy(bevel)) * 0.0);
        }

        // ---- occlusion: contact shadows of the pillar rows
        float occHere = textureLod(uOcc, vec2((pc.x - uOccRange.x) * uOccRange.y, 0.5), 1.5).r;
        float occB = textureLod(uOcc, vec2((pc.x - uOccRange.x) * uOccRange.y, 0.5), 1.5).b;
        float dA = abs(abs(pc.y) - TR_W);
        float dB = abs(abs(pc.y + TR_D) - TR_W);
        float ao = 1.0 - 0.55 * occHere * smoothstep(0.3, 0.05, dA) - 0.55 * occB * smoothstep(0.3, 0.05, dB);
        float inside = trInside(pc);
        ao *= 1.0 - 0.25 * inside * (1.0 - wear);
        if (!tread) ao *= 0.7;
        if (vKind > 1.5) ao *= 0.6;

        // ---- wetness / puddles
        float pud = smoothstep(0.52, 0.66, grain2 * 0.7 + id * 0.35) * uWet * (tread ? 1.0 : 0.0);
        float wet = clamp(uWet * 0.85 + pud, 0.0, 1.0);
        alb *= mix(1.0, 0.5, wet);
        if (pud > 0.0) {
          // rain rings
          vec2 rp = q * 5.0;
          vec2 ci = floor(rp);
          vec2 cf = fract(rp) - 0.5;
          float t = fract(uTime * 0.9 + hash12(ci) * 7.0);
          float ring = smoothstep(0.035, 0.0, abs(length(cf) - t * 0.42)) * (1.0 - t) * step(0.6, hash12(ci + 3.3));
          n = normalize(n + vec3(cf.x, 0.0, cf.y) * ring * 1.6 * pud);
        }

        // ---- light
        float vis = trSunVis(vWorld + vec3(0.0, 0.01, 0.0), pc);
        float ndl = max(dot(n, uLightDir), 0.0);
        vec3 light = uLightColor * ndl * vis;
        light += trAmbient(n, vWorld, pc, inside) * ao;
        vec3 lamp = trLamp(vWorld, n, pc.z);
        light += lamp;
        vec3 col = alb * light;

        // reflections (wet stone, puddles): sky through the canopy, glowing gates, lanterns
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        vec3 R = reflect(-V, n);
        vec3 env = wrSkyBase(R) * uForestAmb * 0.9;
        env = mix(env, uBounce * 2.6 + alb * 0.0, inside * 0.85);
        env += trLamp(vWorld + vec3(0.0, 1.2, 0.0), vec3(0.0, -1.0, 0.0), 1.2) * 1.4;
        float refl = mix(0.03, 1.0, pud) * mix(0.25, 1.0, wet);
        col = mix(col, env, clamp(fres * refl * (0.25 + 0.75 * wet + pud), 0.0, 0.9) * (tread ? 1.0 : 0.3));
        vec3 H = normalize(uLightDir + V);
        col += uLightColor * vis * pow(max(dot(n, H), 0.0), mix(30.0, 200.0, wet)) * (0.05 + wet * 1.2);

        col = trFog(col, vWorld);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------------------------------------------------------

function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function bumps(x: number, z: number) {
  return (vnoise(x * 0.11, z * 0.11) - 0.5) * 1.6 + (vnoise(x * 0.37 + 9, z * 0.37) - 0.5) * 0.45 + (vnoise(x * 1.3, z * 1.3 + 5) - 0.5) * 0.1;
}

/** Height of the forest floor anywhere (used to plant trees, ferns, props). */
export function groundHeight(L: Layout, x: number, z: number) {
  const o = L.nearest(x, z);
  const k = clamp(L.beyond(o.s, o.u) / 6);
  return L.terrain(x, z) + bumps(x, z) * k * k * (3 - 2 * k);
}

const TERRAIN_FRAG = /* glsl */ `
  ${TORII_GLSL}
  varying vec3 vWorld; varying vec3 vN;
  void main(){
    vec3 n = normalize(vN);
    vec4 pc = trPath(vWorld);
    vec2 q = vWorld.xz;
    float n1 = texture(uNoiseTex, q * 0.045).r;
    float n2 = texture(uNoiseTex, q * 0.21).g;
    float n3 = texture(uNoiseTex, q * 1.1).b;
    float n4 = texture(uNoiseTex, q * 3.7).b;
    // damp earth → russet cedar litter → moss
    vec3 earth = vec3(0.075, 0.055, 0.036);
    vec3 litter = vec3(0.19, 0.092, 0.04);
    vec3 moss = vec3(0.06, 0.105, 0.028);
    vec3 alb = mix(earth, litter, smoothstep(0.35, 0.7, n2 * 0.6 + n3 * 0.5));
    float m = smoothstep(0.42, 0.62, n1 * 0.7 + n2 * 0.4) * smoothstep(0.55, 0.9, n.y + 0.2);
    alb = mix(alb, moss * (0.7 + 0.8 * n3), m * 0.85);
    alb *= 0.6 + 0.8 * n4;
    // trodden, paler ground right beside the paving and in the clearings
    float near = smoothstep(4.2, 1.6, abs(pc.y)) * smoothstep(0.75, 0.97, n.y);
    alb = mix(alb, vec3(0.2, 0.17, 0.125) * (0.6 + 0.6 * n3) * (0.8 + 0.4 * n4), near * (0.35 + 0.4 * n2));
    alb *= mix(1.0, 0.55, uWet);
    float inside = 0.0;
    float vis = trSunVis(vWorld + n * 0.05, pc);
    float ndl = max(dot(n, uLightDir), 0.0);
    vec3 light = uLightColor * ndl * vis;
    // soft red spill from the gates onto the ground beside them
    float spill = smoothstep(4.5, 1.2, abs(pc.y)) * clamp(textureLod(uOcc, vec2((pc.x - uOccRange.x) * uOccRange.y, 0.5), 6.0).r * 2.4, 0.0, 1.0);
    light += trAmbient(n, vWorld, pc, spill * 0.35) * (0.55 + 0.45 * n3);
    light += trLamp(vWorld, n, pc.z);
    vec3 col = alb * light;
    vec3 V = normalize(cameraPosition - vWorld);
    col += wrSkyBase(reflect(-V, n)) * uForestAmb * pow(1.0 - max(dot(n, V), 0.0), 5.0) * uWet * 0.5;
    col = trFog(col, vWorld);
    gl_FragColor = vec4(col, 1.0);
  }`;

const TERRAIN_VERT = /* glsl */ `
  varying vec3 vWorld; varying vec3 vN;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz; vN = normal;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

function gridGeometry(x0: number, z0: number, x1: number, z1: number, cell: number, height: (x: number, z: number) => number) {
  const nx = Math.ceil((x1 - x0) / cell);
  const nz = Math.ceil((z1 - z0) / cell);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const hs = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      const z = z0 + ((z1 - z0) * j) / nz;
      const k = j * (nx + 1) + i;
      const h = height(x, z);
      hs[k] = h;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
    }
  const nor = new Float32Array(pos.length);
  const dx = (x1 - x0) / nx, dz = (z1 - z0) / nz;
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i;
      const hl = hs[j * (nx + 1) + Math.max(0, i - 1)], hr = hs[j * (nx + 1) + Math.min(nx, i + 1)];
      const hd = hs[Math.max(0, j - 1) * (nx + 1) + i], hu = hs[Math.min(nz, j + 1) * (nx + 1) + i];
      const ex = (hr - hl) / (2 * dx), ez = (hu - hd) / (2 * dz);
      const l = Math.hypot(ex, 1, ez);
      nor[k * 3] = -ex / l;
      nor[k * 3 + 1] = 1 / l;
      nor[k * 3 + 2] = -ez / l;
    }
  const idx = new Uint32Array(nx * nz * 6);
  let q = 0;
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b;
      idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

/** Forest floor: a fine grid around the path plus a coarse apron that runs out into the haze. */
export function createTerrain(L: Layout, light: ToriiLight, tier: number) {
  const b = L.bounds;
  const cell = tier === 0 ? 0.95 : tier === 1 ? 0.75 : 0.6;
  const inner = gridGeometry(b.minX, b.minZ, b.maxX, b.maxZ, cell, (x, z) => groundHeight(L, x, z));
  const mat = new THREE.ShaderMaterial({ uniforms: { ...light.uniforms }, vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG });
  const group = new THREE.Group();
  const m1 = new THREE.Mesh(inner, mat);
  m1.frustumCulled = false;
  group.add(m1);
  const P = 150;
  const outer = gridGeometry(b.minX - P, b.minZ - P, b.maxX + P, b.maxZ + P, 7, (x, z) => outerHeight(L, x, z));
  const m2 = new THREE.Mesh(outer, mat);
  m2.frustumCulled = false;
  group.add(m2);
  return group;
}

/** Height of the coarse apron terrain outside the mapped area. */
export function outerHeight(L: Layout, x: number, z: number) {
  const b = L.bounds;
  const cx = clamp(x, b.minX + 1, b.maxX - 1), cz = clamp(z, b.minZ + 1, b.maxZ - 1);
  const d = Math.hypot(x - cx, z - cz);
  // continue the slope outwards with the gradient at the edge
  const h0 = groundHeight(L, cx, cz);
  const ix = clamp(x, b.minX + 5, b.maxX - 5), iz = clamp(z, b.minZ + 5, b.maxZ - 5);
  const h1 = groundHeight(L, ix, iz);
  const grad = clamp((h0 - h1) / 4.5, -0.9, 0.5);
  return h0 + grad * d * (1 - Math.min(0.8, d / 220)) - 0.9 - d * 0.02;
}

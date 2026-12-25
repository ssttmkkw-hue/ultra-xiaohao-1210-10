import * as THREE from 'three';
import type { Atmosphere } from './atmosphere';
import { SKY_GLSL } from './atmosphere';
import { getSmoothNoise } from './noiseTex';
import { limb, merge, tint } from './figure';
import { rng } from '@/core/math';

/**
 * Vertex-coloured, sky-lit props that share the terrain's air: conifers, chalets, a church.
 * Geometry is merged per kind; many copies go through InstancedMesh.
 */

export interface PropOptions {
  /** 0 matte … 1 glossy sky sheen */
  gloss?: number;
  /** wind sway in metres at y = 10 (trees) */
  sway?: number;
  /** procedural plank / shingle streaks */
  grain?: number;
  /** light passing through foliage */
  translucent?: number;
  /** glows with the night (windows, lamps); colour from vertex colours */
  glow?: boolean;
  side?: THREE.Side;
  /** fraction of direct sun that reaches the prop (under a canopy) */
  sun?: number;
}

export function propMaterial(atmo: Atmosphere, o: PropOptions = {}) {
  return new THREE.ShaderMaterial({
    vertexColors: true,
    side: o.side ?? THREE.FrontSide,
    uniforms: {
      ...atmo.uniforms,
      uNoiseS: { value: getSmoothNoise() },
      uGloss: { value: o.gloss ?? 0.05 },
      uSway: { value: o.sway ?? 0 },
      uGrain: { value: o.grain ?? 0 },
      uTrans: { value: o.translucent ?? 0 },
      uSunK: { value: o.sun ?? 1 },
      uLamp: { value: 0 },
      /** motion smear (m) along uSmearDir for things racing past a window */
      uSmear: { value: 0 },
    },
    defines: o.glow ? { GLOW: 1 } : {},
    vertexShader: /* glsl */ `
      uniform float uSway, uSkyTime;
      varying vec3 vWorld, vN, vC;
      varying vec3 vLocal;
      void main(){
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vC = color;
        #ifdef USE_INSTANCING_COLOR
          vC *= instanceColor;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vLocal = position;
        float k = uSway * position.y * position.y * 0.01;
        wp.x += sin(uSkyTime * 1.1 + wp.x * 0.05 + wp.z * 0.07) * k;
        wp.z += cos(uSkyTime * 0.8 + wp.x * 0.06) * k * 0.6;
        vWorld = wp.xyz;
        mat3 nm = mat3(m);
        vN = normalize(nm * (normal / vec3(dot(nm[0], nm[0]), dot(nm[1], nm[1]), dot(nm[2], nm[2]))));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${SKY_GLSL}
      uniform sampler2D uNoiseS;
      uniform float uGloss, uGrain, uTrans, uLamp, uSunK;
      varying vec3 vWorld, vN, vC, vLocal;
      void main(){
        vec3 rd = vWorld - cameraPosition; float dist = length(rd); rd /= dist;
        vec3 n = normalize(vN); if (dot(n, rd) > 0.0 && uTrans < 0.5) n = -n;
        vec3 L = uSunDir.y > -0.06 ? uSunDir : uMoonDir;
        vec3 lc = uSunDir.y > -0.06 ? uSunColor : vec3(0.42, 0.55, 0.9) * 0.55 * uMoon * uNight;
        lc *= uSunK;
        vec3 alb = vC;
        if (uGrain > 0.0){
          vec2 q = abs(n.y) > 0.5 ? vLocal.xz : (abs(n.x) > abs(n.z) ? vLocal.zy : vLocal.xy);
          float g1 = texture2D(uNoiseS, vec2(q.x * 0.035, q.y * 0.55)).x;
          float g2 = texture2D(uNoiseS, vec2(q.x * 0.35, q.y * 0.02)).x;
          alb *= 1.0 + (g1 * 0.65 + g2 * 0.35 - 0.5) * uGrain * exp(-dist * 0.006);
        }
        float ndl = dot(n, L);
        float d = mix(max(ndl, 0.0), clamp(ndl * 0.6 + 0.4, 0.0, 1.0), uTrans);
        float skyVis = 0.62 + 0.38 * n.y;
        // light bounced off sunlit ground keeps shaded walls readable
        vec3 bounce = lc * (0.075 + 0.075 * max(dot(n, normalize(vec3(-L.x, 0.15, -L.z))), 0.0)) * vec3(1.0, 0.95, 0.8);
        vec3 col = alb * (wrAmbient(n) * (0.7 + 0.5 * skyVis) + bounce + lc * d);
        col += alb * lc * uTrans * pow(max(dot(rd, L), 0.0), 4.0) * 0.8;
        // warm spill of lamps after dark
        col += alb * vec3(1.0, 0.55, 0.22) * uLamp * 0.10;
        float fr = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);
        col += wrSkyBase(reflect(rd, n)) * fr * uGloss;
        #ifdef GLOW
          col = mix(col * 0.6 + wrSkyBase(reflect(rd, n)) * (0.12 + 0.4 * fr), vC * vec3(3.2, 1.9, 0.85), clamp(uLamp, 0.0, 1.0));
        #endif
        col = wrHeightFog(col, cameraPosition, rd, dist);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/** Spruce built from individual drooping boughs in whorls. Height 1 (scale it). */
export function coniferGeometry(seed: number, tiers = 9, seg = 13, slim = 1): THREE.BufferGeometry {
  const r = rng(seed);
  const pos: number[] = [], col: number[] = [], nor: number[] = [];
  const deep = new THREE.Color(0x070f08), dark = new THREE.Color(0x132512), tip = new THREE.Color(0x375428);
  const whorls = Math.round(tiers * 2.4), per = Math.max(6, Math.round(seg * 0.8)), twigs = tiers > 8 ? 6 : 4;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const tri = (p: THREE.Vector3[], c: THREE.Color[], n: THREE.Vector3[]) => {
    for (let i = 0; i < 3; i++) { pos.push(p[i].x, p[i].y, p[i].z); col.push(c[i].r, c[i].g, c[i].b); nor.push(n[i].x, n[i].y, n[i].z); }
  };
  for (let w = 0; w < whorls; w++) {
    const f = w / whorls;
    const y = 0.10 + Math.pow(f, 0.95) * 0.86;
    const rad = (0.205 * Math.pow(1 - f, 0.78) + 0.012) * slim;
    const cnt = Math.max(4, Math.round(per * (1 - f * 0.45)));
    const a0 = r() * 6.28;
    for (let i = 0; i < cnt; i++) {
      const a = a0 + ((i + (r() - 0.5) * 0.7) / cnt) * Math.PI * 2;
      const L = rad * (0.72 + r() * 0.5), hw = L * (0.24 + r() * 0.12) + 0.004;
      const dx = Math.cos(a), dz = Math.sin(a), droop = (0.30 + r() * 0.35) * (1.15 - f * 0.9);
      const at = (k: number, side: number, lift: number) => V(dx * L * k - dz * side, y - L * droop * k * k + lift, dz * L * k + dx * side);
      const up = V(dx * 0.55, 0.8, dz * 0.55).normalize();
      const t = tip.clone().multiplyScalar(0.7 + r() * 0.45), m = dark.clone().lerp(t, 0.4);
      // a drooping spray of slim twigs: reads as needles, not as a leaf
      const w0 = 0.004 + hw * 0.17;
      tri([at(0.02, w0, 0.01), at(0.02, -w0, 0.01), at(1, 0, 0)], [deep, deep, t], [up, up, up]);
      for (let j = 0; j < twigs; j++) {
        const s = j % 2 ? -1 : 1, k = 0.16 + (0.62 * j) / twigs, reach = hw * (1.5 - k * 0.75) * (0.85 + r() * 0.35);
        const n = V(dx * 0.5 - s * dz * 0.5, 0.62, dz * 0.5 + s * dx * 0.5).normalize();
        tri([at(k - 0.07, 0, 0.012), at(k + 0.15, 0, 0.012), at(Math.min(1.02, k + 0.3), s * reach, -reach * 0.5)], [m, m, t], [up, up, n]);
      }
    }
  }
  const crown = new THREE.BufferGeometry();
  crown.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  crown.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  crown.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // a dark core hides the gaps between whorls
  const core = tint(new THREE.ConeGeometry(0.06 * slim, 0.84, 9, 1, true).translate(0, 0.52, 0), 0x0d170c);
  const trunk = tint(new THREE.CylinderGeometry(0.004, 0.017, 0.7, 6, 1, true).translate(0, 0.33, 0), 0x2a1e16);
  return merge([crown, core, trunk]);
}

/** Rounded broadleaf: clumps of displaced spheres. Height 1. */
export function broadleafGeometry(seed: number, detail = 3): THREE.BufferGeometry {
  const r = rng(seed);
  const parts = [limb([0, 0, 0], [0.02, 0.42, 0], 0.03, 0.018, 0x3a2c20, 6), limb([0.02, 0.4, 0], [0.14, 0.62, 0.06], 0.016, 0.008, 0x3a2c20, 5), limb([0.02, 0.4, 0], [-0.12, 0.64, -0.05], 0.016, 0.008, 0x3a2c20, 5)];
  for (let i = 0; i < 15; i++) {
    const a = r() * 6.28, h = r();
    const rr = Math.sin(Math.PI * (0.15 + h * 0.8)) * 0.24;
    const s = 0.10 + r() * 0.075;
    const g = new THREE.IcosahedronGeometry(s, detail);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const q = 1 + (Math.sin(p.getX(k) * 130 + i) * Math.cos(p.getY(k) * 120) * Math.sin(p.getZ(k) * 125)) * 0.32;
      p.setXYZ(k, p.getX(k) * q, p.getY(k) * q * 0.85, p.getZ(k) * q);
    }
    // soft, sphere-like normals read as foliage rather than facets
    const nn = g.attributes.normal as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const v = new THREE.Vector3(p.getX(k) + Math.cos(a) * rr * 0.8, p.getY(k) + (h - 0.4) * 0.25, p.getZ(k) + Math.sin(a) * rr * 0.8).normalize();
      nn.setXYZ(k, v.x, v.y, v.z);
    }
    const c = new THREE.Color(0x2c4a17).lerp(new THREE.Color(0x587326), 0.2 + h * 0.6 + r() * 0.2);
    parts.push(tint(g.translate(Math.cos(a) * rr, 0.42 + h * 0.5, Math.sin(a) * rr), c));
  }
  return merge(parts);
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.ColorRepresentation) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);

export interface Building {
  solid: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
}

/** Oberland chalet: plastered base, sun-browned timber, deep low-pitched roof, balcony with geraniums. Gable faces -z. */
export function chalet(seed: number): Building {
  const r = rng(seed);
  const W = 8.6 + r() * 2.4, D = 9 + r() * 2, base = 2.6, up = 2.7, eave = base + up;
  const wood = new THREE.Color(0x7a5434).lerp(new THREE.Color(0x46301f), r() * 0.8);
  const plaster = 0xd8cfbf, trim = 0xe9dfcd;
  const shut = r() < 0.5 ? 0x29452f : 0x6e2018;
  const solid: THREE.BufferGeometry[] = [box(W, base + 1.5, D, 0, base / 2 - 0.75, 0, plaster), box(W + 0.16, up, D + 0.16, 0, base + up / 2, 0, wood)];
  const glow: THREE.BufferGeometry[] = [];
  // gable triangles + roof slabs
  const rise = W * 0.24, over = 1.35, ov2 = 1.5;
  const tri = new THREE.Shape();
  tri.moveTo(-W / 2 - 0.08, 0);
  tri.lineTo(W / 2 + 0.08, 0);
  tri.lineTo(0, rise);
  solid.push(tint(new THREE.ExtrudeGeometry(tri, { depth: D + 0.1, bevelEnabled: false }).translate(0, eave, -D / 2 - 0.05), wood));
  const roofC = new THREE.Color(0x4a3a32).lerp(new THREE.Color(0x39373a), r());
  const ang = Math.atan2(rise, W / 2), len = Math.hypot(W / 2, rise) + over;
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(len, 0.2, D + ov2 * 2);
    g.translate(s * (len / 2), 0.1, 0).rotateZ(-s * ang).translate(0, eave + rise + 0.04, 0);
    solid.push(tint(g, roofC));
    const f = new THREE.BoxGeometry(len, 0.3, 0.09).translate(s * (len / 2), 0.0, -D / 2 - ov2).rotateZ(-s * ang).translate(0, eave + rise + 0.04, 0);
    solid.push(tint(f, new THREE.Color(wood).multiplyScalar(0.75)));
  }
  // chimney
  solid.push(box(0.8, 1.9, 0.8, W * 0.2, eave + rise * 0.8 + 0.5, D * 0.16, 0xbdb4a4), box(1.0, 0.12, 1.0, W * 0.2, eave + rise * 0.8 + 1.5, D * 0.16, 0x4b4541));
  // windows
  const win = (x: number, y: number, z: number, ry: number, w = 0.85, h = 1.05, shutters = true) => {
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
    const a = [box(w + 0.2, h + 0.2, 0.08, 0, 0, 0.03, trim), box(0.05, h, 0.06, 0, 0, 0.085, trim), box(w, 0.05, 0.06, 0, h * 0.12, 0.085, trim)];
    if (shutters) a.push(box(w * 0.5, h + 0.12, 0.07, -w * 0.8, 0, 0.05, shut), box(w * 0.5, h + 0.12, 0.07, w * 0.8, 0, 0.05, shut));
    solid.push(...a.map((g) => g.applyMatrix4(m)));
    glow.push(tint(new THREE.PlaneGeometry(w, h).translate(0, 0, 0.078), r() < 0.75 ? 0xffffff : 0x1a1a1a).applyMatrix4(m));
  };
  const flowers = (x0: number, x1: number, y: number, z: number) => {
    solid.push(box(x1 - x0, 0.2, 0.22, (x0 + x1) / 2, y, z, 0x3b2616));
    for (let x = x0 + 0.1; x < x1 - 0.05; x += 0.17) {
      const g = new THREE.IcosahedronGeometry(0.1 + r() * 0.05, 0).translate(x, y + 0.17 + r() * 0.06, z - 0.02 - r() * 0.08);
      solid.push(tint(g, r() < 0.62 ? (r() < 0.75 ? 0xb8141c : 0xd9527a) : 0x35561f));
    }
  };
  const zf = -D / 2 - 0.09;
  for (const x of [-W * 0.3, 0, W * 0.3]) win(x, base + 1.35, zf, Math.PI);
  for (const x of [-W * 0.3, W * 0.3]) win(x, 1.45, zf + 0.09, Math.PI, 0.95, 1.1);
  for (const x of [-0.75, 0.75]) win(x, eave + rise * 0.3, zf, Math.PI, 0.6, 0.75, false);
  for (const s of [-1, 1]) for (const z of [-D * 0.25, D * 0.12, D * 0.34]) {
    win((s * W) / 2 + s * 0.09, base + 1.35, z, (s * Math.PI) / 2, 0.75, 0.95);
    if (z !== D * 0.12) win((s * W) / 2 + s * 0.01, 1.4, z, (s * Math.PI) / 2, 0.8, 0.95);
  }
  // back gable
  for (const x of [-W * 0.28, W * 0.28]) win(x, base + 1.35, D / 2 + 0.09, 0), win(x, 1.4, D / 2 + 0.01, 0, 0.8, 0.95);
  win(0, eave + rise * 0.3, D / 2 + 0.06, 0, 0.6, 0.7, false);
  solid.push(box(W + 0.24, 0.16, D + 0.24, 0, base, 0, new THREE.Color(wood).multiplyScalar(0.6)));
  // door
  solid.push(box(1.0, 2.05, 0.12, 0, 1.03, -D / 2 - 0.03, 0x3a2213), box(1.5, 0.2, 0.9, 0, 0.02, -D / 2 - 0.4, 0x8f8a80));
  // balcony
  const by = base + 0.05, bz = -D / 2 - 0.62;
  solid.push(box(W + 0.5, 0.12, 1.15, 0, by, bz, new THREE.Color(wood).multiplyScalar(0.8)), box(W + 0.5, 0.1, 0.1, 0, by + 0.98, bz - 0.52, wood));
  for (let x = -W / 2 - 0.2; x <= W / 2 + 0.2; x += 0.24) solid.push(box(0.16, 0.86, 0.035, x, by + 0.5, bz - 0.52, new THREE.Color(wood).multiplyScalar(0.92 + r() * 0.3)));
  flowers(-W / 2 - 0.15, W / 2 + 0.15, by + 0.9, bz - 0.68);
  // firewood
  for (let i = 0; i < 30; i++) solid.push(tint(new THREE.CylinderGeometry(0.1, 0.1, 0.45, 6).rotateZ(Math.PI / 2).translate(W / 2 + 0.3, 0.12 + Math.floor(i / 10) * 0.2, -D * 0.05 + (i % 10) * 0.21), 0x8a6a45));
  return { solid: merge(solid), glow: merge(glow) };
}

/** Small white church with a needle spire. Door faces -z. */
export function church(h = 21): Building {
  const white = 0xe4dfd4, roof = 0x3b3a3f;
  const solid: THREE.BufferGeometry[] = [box(7, 6.5, 13, 0, 2.75, 5, white)];
  const tri = new THREE.Shape();
  tri.moveTo(-3.5, 0); tri.lineTo(3.5, 0); tri.lineTo(0, 4.2);
  solid.push(tint(new THREE.ExtrudeGeometry(tri, { depth: 13, bevelEnabled: false }).translate(0, 6, -1.5), white));
  const a = Math.atan2(4.2, 3.5), len = Math.hypot(4.2, 3.5) + 0.5;
  for (const s of [-1, 1]) solid.push(tint(new THREE.BoxGeometry(len, 0.18, 13.8).translate((s * len) / 2, 0.1, 5).rotateZ(-s * a).translate(0, 10.25, 0), roof));
  const th = h * 0.52;
  solid.push(box(3.6, th + 1, 3.6, 0, th / 2 - 0.5, -3, white), box(4, 0.25, 4, 0, th, -3, 0xb9b2a4));
  solid.push(tint(new THREE.ConeGeometry(2.65, h - th, 4).rotateY(Math.PI / 4).translate(0, th + (h - th) / 2, -3), roof));
  solid.push(tint(new THREE.CylinderGeometry(0.03, 0.03, 1.4).translate(0, h + 0.5, -3), 0xb08d3c), tint(new THREE.BoxGeometry(0.6, 0.05, 0.05).translate(0, h + 0.8, -3), 0xb08d3c));
  solid.push(tint(new THREE.CircleGeometry(0.85, 24).rotateY(Math.PI).translate(0, th - 1.6, -4.82), 0x1d2a3a), box(1.4, 2.4, 0.15, 0, 1.2, -4.82, 0x4a2c18));
  const glow: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) for (const z of [0.6, 4, 7.4]) glow.push(tint(new THREE.PlaneGeometry(0.8, 2.6).rotateY((s * Math.PI) / 2).translate(s * 3.52, 3.2, z), 0xffffff));
  return { solid: merge(solid), glow: merge(glow) };
}

/** Scatter helper: one InstancedMesh per geometry from transforms. */
export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, items: { x: number; y: number; z: number; s: number; ry?: number; sy?: number; tint?: number }[]) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, items.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  items.forEach((o, i) => {
    q.setFromAxisAngle(Y, o.ry ?? 0);
    m.compose(new THREE.Vector3(o.x, o.y, o.z), q, new THREE.Vector3(o.s, o.s * (o.sy ?? 1), o.s));
    mesh.setMatrixAt(i, m);
    const t = o.tint ?? 1;
    mesh.setColorAt(i, c.setRGB(t, t, t * 0.96));
  });
  mesh.count = items.length;
  mesh.computeBoundingSphere();
  return mesh;
}

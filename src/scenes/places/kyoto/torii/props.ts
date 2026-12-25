import * as THREE from 'three';
import type { Atmosphere } from '@/gfx/atmosphere';
import { createFigure, limb, merge, tint } from '@/gfx/figure';
import { propMaterial } from '@/gfx/props';
import { rng } from '@/core/math';
import type { Layout } from './layout';
import { groundHeight } from './ground';

const STONE = 0x8c8b80, MOSS = 0x5c6641, RED = 0xb02a18;
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.ColorRepresentation) => tint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, c: THREE.ColorRepresentation, seg = 16) => tint(new THREE.SphereGeometry(1, seg, seg * 0.7).scale(rx, ry, rz).translate(x, y, z), c);

/** Seated stone messenger fox on a plinth, facing -z, key in its mouth, red bib. Mossy at the foot. */
function fox(mirror: 1 | -1, key: boolean) {
  const g: THREE.BufferGeometry[] = [box(0.86, 0.22, 1.05, 0, 0.11, 0, MOSS), box(0.7, 0.6, 0.88, 0, 0.52, 0, STONE), box(0.8, 0.12, 0.98, 0, 0.88, 0, 0x99978b)];
  const y = 0.94;
  g.push(ball(0.17, 0.2, 0.24, 0, y + 0.17, 0.16, STONE), ball(0.135, 0.3, 0.15, 0, y + 0.4, -0.02, STONE));
  for (const s of [-1, 1]) {
    g.push(limb([s * 0.085, y + 0.36, -0.12], [s * 0.08, y, -0.2], 0.05, 0.038, STONE), ball(0.045, 0.032, 0.075, s * 0.08, y + 0.03, -0.24, STONE, 10), ball(0.08, 0.13, 0.16, s * 0.15, y + 0.12, 0.12, STONE, 12));
    g.push(tint(new THREE.ConeGeometry(0.05, 0.17, 4).scale(1, 1, 0.55).rotateZ(-s * 0.13).translate(s * 0.075, y + 0.96, -0.08), 0x7d7c72));
  }
  g.push(limb([0, y + 0.55, -0.04], [0, y + 0.74, -0.1], 0.09, 0.08, STONE), ball(0.105, 0.1, 0.125, 0, y + 0.8, -0.13, STONE), tint(new THREE.ConeGeometry(0.062, 0.2, 10).rotateX(-Math.PI / 2).translate(0, y + 0.765, -0.31), STONE));
  // tail sweeps up behind
  const tail = new THREE.CatmullRomCurve3([[0, 0.06, 0.32], [0.05 * mirror, 0.22, 0.5], [0.08 * mirror, 0.55, 0.5], [0.03 * mirror, 0.86, 0.34]].map((p) => new THREE.Vector3(p[0], y + p[1], p[2])));
  for (let i = 0; i < 12; i++) {
    const p = tail.getPointAt(i / 11), r = 0.045 + 0.075 * Math.sin(Math.PI * Math.min(1, i / 11 + 0.08));
    g.push(ball(r, r * 1.1, r, p.x, p.y, p.z, STONE, 9));
  }
  // bib
  const bib = new THREE.CylinderGeometry(0.145, 0.2, 0.25, 16, 1, true, Math.PI * 0.62, Math.PI * 0.76).translate(0, y + 0.5, -0.03);
  g.push(tint(bib, RED), tint(new THREE.TorusGeometry(0.125, 0.018, 6, 18).rotateX(Math.PI / 2 - 0.25).translate(0, y + 0.635, -0.05), 0xc93a22));
  if (key) g.push(limb([-0.14, y + 0.735, -0.38], [0.12, y + 0.735, -0.38], 0.011, 0.011, 0xb99645, 6), tint(new THREE.TorusGeometry(0.036, 0.01, 6, 14).translate(0.155, y + 0.735, -0.38), 0xb99645), box(0.025, 0.06, 0.015, -0.12, y + 0.7, -0.38, 0xb99645));
  else g.push(ball(0.04, 0.04, 0.04, 0, y + 0.735, -0.4, 0xb99645, 10));
  return merge(g);
}

/** Rack of little fox-shaped votive tablets under a shingled roof. */
function emaRack() {
  const r = rng(77), g: THREE.BufferGeometry[] = [];
  const wood = 0x5b4030;
  for (const x of [-1.15, 1.15]) g.push(box(0.1, 2.0, 0.1, x, 1.0, 0, wood));
  for (const y of [0.75, 1.12, 1.49]) g.push(box(2.3, 0.05, 0.05, 0, y + 0.2, -0.03, wood));
  for (const s of [-1, 1]) g.push(tint(new THREE.BoxGeometry(2.8, 0.06, 0.5).rotateX(s * 0.42).translate(0, 2.05, s * 0.21), 0x3d342e));
  for (const y of [0.75, 1.12, 1.49])
    for (let x = -1.02; x <= 1.03; x += 0.155)
      for (let k = 0; k < 2; k++) {
        if (r() < 0.12) continue;
        const sh = new THREE.Shape(); // fox-face tablet: two ears, tapered chin
        sh.moveTo(0, -0.085); sh.lineTo(0.062, 0.0); sh.lineTo(0.066, 0.082); sh.lineTo(0.03, 0.045); sh.lineTo(-0.03, 0.045); sh.lineTo(-0.066, 0.082); sh.lineTo(-0.062, 0.0);
        const m = new THREE.Matrix4().makeRotationZ((r() - 0.5) * 0.3).setPosition(x + (r() - 0.5) * 0.05, y + (r() - 0.5) * 0.05, -0.08 - k * 0.018);
        const face = tint(new THREE.ExtrudeGeometry(sh, { depth: 0.008, bevelEnabled: false }), new THREE.Color(0xd9bd8b).multiplyScalar(0.7 + r() * 0.4));
        g.push(face.applyMatrix4(m));
        for (const e of [-1, 1]) g.push(tint(new THREE.CircleGeometry(0.008, 6).rotateY(Math.PI).translate(e * 0.026, 0.005, -0.002), 0x1a1310).applyMatrix4(m));
      }
  // writing table
  g.push(box(1.0, 0.04, 0.42, 1.95, 0.82, -0.05, 0x80593a), box(0.05, 0.8, 0.36, 1.52, 0.4, -0.05, wood), box(0.05, 0.8, 0.36, 2.38, 0.4, -0.05, wood));
  g.push(tint(new THREE.CylinderGeometry(0.035, 0.03, 0.1, 10).translate(2.2, 0.89, 0), 0x2f3a44), limb([2.2, 0.9, 0], [2.23, 1.05, 0.02], 0.004, 0.004, 0xd0b27a, 5));
  return merge(g);
}

/** Mountain tea stall: noren, bench with red felt, little charcoal grill with skewers. */
function stall() {
  const g: THREE.BufferGeometry[] = [], wood = 0x5a3f2c;
  for (const x of [-1.5, 1.5]) for (const z of [-0.8, 0.9]) g.push(box(0.12, z < 0 ? 2.35 : 2.7, 0.12, x, (z < 0 ? 2.35 : 2.7) / 2, z, wood));
  g.push(tint(new THREE.BoxGeometry(3.7, 0.07, 2.7).rotateX(-0.2).translate(0, 2.6, 0), 0x3b3430), box(3, 2.5, 0.06, 0, 1.25, 0.95, 0x6b4d36), box(3, 0.95, 0.5, 0, 0.47, -0.35, 0x6f4f35), box(3.2, 0.05, 0.62, 0, 0.97, -0.35, 0x8c6644));
  for (let i = 0; i < 4; i++) g.push(box(0.66, 0.44, 0.012, -1.05 + i * 0.7, 2.1, -0.86, 0x2c3f5c));
  g.push(box(2.9, 0.03, 0.03, 0, 2.33, -0.86, wood));
  g.push(box(0.75, 0.13, 0.26, -0.7, 1.06, -0.4, 0x3a3634), box(0.68, 0.02, 0.2, -0.7, 1.13, -0.4, 0xd9571c));
  for (let i = 0; i < 6; i++) {
    const x = -0.98 + i * 0.11;
    g.push(limb([x, 1.17, -0.68], [x, 1.17, -0.22], 0.004, 0.004, 0xd9c08c, 4));
    for (let k = 0; k < 4; k++) g.push(ball(0.03, 0.027, 0.03, x, 1.175, -0.3 - k * 0.058, 0xb5702f, 9));
  }
  for (const [x, c] of [[0.35, 0x7d8f83], [0.55, 0x9b6a4d], [0.75, 0x7d8f83]] as const) g.push(tint(new THREE.CylinderGeometry(0.045, 0.035, 0.08, 12).translate(x, 1.035, -0.45), c));
  // bench
  g.push(box(1.7, 0.05, 0.5, 0.2, 0.42, -1.75, wood), box(1.3, 0.02, 0.54, 0.2, 0.455, -1.75, 0xa3231c));
  for (const x of [-0.55, 0.95]) for (const z of [-1.95, -1.55]) g.push(box(0.06, 0.42, 0.06, x, 0.21, z, wood));
  return merge(g);
}

/** the mossy way-side shrine off the path */
function littleShrine() {
  const g: THREE.BufferGeometry[] = [box(1.5, 0.35, 1.4, 0, 0.17, 0, MOSS), box(1.1, 0.35, 1.0, 0, 0.5, 0.05, 0x77796a)];
  g.push(box(0.62, 0.62, 0.55, 0, 0.98, 0.1, 0x6d5239), box(0.4, 0.44, 0.02, 0, 0.95, -0.19, 0x33251b));
  for (const s of [-1, 1]) g.push(tint(new THREE.BoxGeometry(0.72, 0.05, 1.05).translate(s * 0.34, 0, 0).rotateZ(-s * 0.55).translate(0, 1.55, 0.02), 0x4c5236), tint(new THREE.CylinderGeometry(0.035, 0.026, 0.09, 10).translate(s * 0.12, 0.73, -0.35), 0xe4e0d4));
  return merge(g);
}

export interface ToriiProps {
  group: THREE.Group;
  spots: Record<'gates' | 'fox' | 'student' | 'ema' | 'shrine' | 'dango', THREE.Vector3>;
  update(lamp: number): void;
}

export function createProps(L: Layout, atmo: Atmosphere, shrine: THREE.Vector3): ToriiProps {
  const group = new THREE.Group();
  const mat = propMaterial(atmo, { sun: 0.3, grain: 0.35, side: THREE.DoubleSide });
  const glow = propMaterial(atmo, { glow: true });
  const p = (s: number, u: number) => {
    const v = L.pos(s, u, 0, new THREE.Vector3(), true);
    v.y = groundHeight(L, v.x, v.z);
    return v;
  };
  const place = (g: THREE.BufferGeometry, s: number, u: number, look: THREE.Vector3, m: THREE.Material = mat) => {
    const v = p(s, u);
    const o = new THREE.Mesh(g, m);
    o.position.copy(v);
    o.rotation.y = Math.atan2(-(look.x - v.x), -(look.z - v.z));
    group.add(o);
    return v;
  };
  const start = p(-3, 0);
  const foxV = place(fox(1, true), 2.7, 2.0, p(-1.2, 0.7));
  place(fox(-1, false), 3.0, -1.62, p(-1.5, -0.8));
  const hub = p(46.2, 0);
  const student = place(
    merge([
      createFigure('stand', { coat: 0x2e6f8f, trousers: 0x23262e, head: 0xd8ab8a, hat: 0x17120f, boots: 0xd9dbd8, bulk: 0.05 }),
      limb([0.27, 0.98, -0.1], [0.28, 1.16, -0.12], 0.032, 0.032, 0x8fc4c9, 10),
    ]),
    47.6, -1.75, p(45.0, 0.3),
  );
  const ema = place(emaRack(), 47.2, 3.9, hub);
  const dango = place(stall(), 51.4, 4.0, p(47, 0.6));
  const lantern = place(tint(new THREE.SphereGeometry(0.17, 16, 12).scale(1, 1.35, 1).translate(-1.55, 1.95, -1.0), 0xff8a55), 51.4, 4.0, p(47, 0.6), glow);
  void lantern;
  const face = p(64.2, 3);
  const o = new THREE.Mesh(littleShrine(), mat);
  o.position.copy(shrine);
  o.rotation.y = Math.atan2(-(face.x - shrine.x), -(face.z - shrine.z));
  group.add(o);
  for (const s of [-1, 1] as const) {
    const f = new THREE.Mesh(fox(s, false).scale(0.6, 0.6, 0.6), mat);
    f.position.copy(shrine).add(new THREE.Vector3(s * 0.95, 0, -0.35).applyAxisAngle(new THREE.Vector3(0, 1, 0), o.rotation.y));
    f.position.y = groundHeight(L, f.position.x, f.position.z);
    f.rotation.y = o.rotation.y;
    group.add(f);
  }
  void start;
  const up = (v: THREE.Vector3, y: number) => v.clone().setY(v.y + y);
  return {
    group,
    spots: { gates: up(p(9, 0), 1.75), fox: up(foxV, 1.35), student: up(student, 1.95), ema: up(ema, 1.55), dango: up(dango, 1.75), shrine: up(shrine, 1.4) },
    update(lamp) {
      mat.uniforms.uLamp.value = glow.uniforms.uLamp.value = Math.max(0.25, lamp);
    },
  };
}

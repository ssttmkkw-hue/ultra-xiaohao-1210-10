import * as THREE from 'three';
import { rng } from '@/core/math';
import { limb, merge } from '../figure';

let leafTex: THREE.CanvasTexture | null = null;
/** a spray of leaves painted once on a canvas; r = shade, a = cut-out */
export function leafTexture() {
  if (leafTex) return leafTex;
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const r = rng(77);
  g.clearRect(0, 0, S, S);
  g.lineCap = 'round';
  const leaf = (x: number, y: number, a: number, l: number, shade: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillStyle = `rgb(${shade},${shade},${shade})`;
    g.beginPath();
    // broad, five-lobed
    const lobes = [[0, 0], [0.42, -0.10], [0.30, -0.30], [0.62, -0.42], [0.34, -0.62], [0.16, -0.66], [0, -1]];
    g.moveTo(0, 0);
    for (const [lx, ly] of lobes) g.lineTo(lx * l, ly * l);
    for (const [lx, ly] of lobes.slice().reverse()) g.lineTo(-lx * l, ly * l);
    g.fill();
    g.strokeStyle = `rgba(255,255,255,.35)`;
    g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -l * 0.85); g.stroke();
    g.restore();
  };
  for (let i = 0; i < 64; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * S * 0.40;
    leaf(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, a + Math.PI / 2 + (r() - 0.5) * 1.6, 22 + r() * 15, 60 + r() * 180);
  }
  leafTex = new THREE.CanvasTexture(c);
  leafTex.generateMipmaps = true;
  leafTex.anisotropy = 4;
  return leafTex;
}

/** A quay-side plane tree, metres, ~12 m tall. Leaves are cards grouped on the boughs, with clump-round normals. */
export function planeTree(seed: number, cards: number, size = 1): { wood: THREE.BufferGeometry; leaves: THREE.BufferGeometry } {
  const r = rng(seed);
  const wood: THREE.BufferGeometry[] = [];
  const bark = 0x6f665a, bark2 = 0x4d453b;
  const lean = (r() - 0.5) * 0.4;
  wood.push(limb([0, -0.3, 0], [lean * 0.4, 2.4, 0], 0.27, 0.21, bark, 9), limb([lean * 0.4, 2.4, 0], [lean, 4.6, 0.1], 0.21, 0.17, bark, 9));
  const clumps: { c: THREE.Vector3; s: number }[] = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + r() * 0.7, up = 0.75 + r() * 0.75, L = 2.2 + r() * 1.3;
    const s: [number, number, number] = [lean, 4.3 + r() * 0.5, 0.1];
    const m: [number, number, number] = [s[0] + Math.cos(a) * L * 0.55, s[1] + L * up * 0.75, s[2] + Math.sin(a) * L * 0.55];
    const e: [number, number, number] = [m[0] + Math.cos(a + 0.3) * L * 0.5, m[1] + L * up * 0.8, m[2] + Math.sin(a + 0.3) * L * 0.5];
    wood.push(limb(s, m, 0.12, 0.08, bark, 6), limb(m, e, 0.075, 0.03, bark2, 5));
    clumps.push({ c: new THREE.Vector3(...m), s: 1.25 + r() * 0.4 }, { c: new THREE.Vector3(...e), s: 1.45 + r() * 0.6 });
    const f = a + 0.5 + r() * 0.5;
    clumps.push({ c: new THREE.Vector3((m[0] + e[0]) / 2 + Math.cos(f) * 1.3, (m[1] + e[1]) / 2 + 0.3, (m[2] + e[2]) / 2 + Math.sin(f) * 1.3), s: 1.1 + r() * 0.5 });
  }
  clumps.push({ c: new THREE.Vector3(lean, 9.6, 0), s: 1.9 }, { c: new THREE.Vector3(lean + 0.8, 8.2, -0.6), s: 1.8 });
  const P: number[] = [], N: number[] = [], C: number[] = [], U: number[] = [], I: number[] = [];
  const mid = new THREE.Vector3(lean, 7.4, 0), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), nn = new THREE.Vector3(), col = new THREE.Color();
  const c0 = new THREE.Color(0x33411d), c1 = new THREE.Color(0x75803a);
  for (let i = 0; i < cards; i++) {
    const k = clumps[(r() * clumps.length) | 0];
    const d = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
    const rad = Math.pow(r(), 0.45);
    const p = k.c.clone().addScaledVector(d, rad * k.s).setY(k.c.y + d.y * rad * k.s * 0.72);
    const s = (0.42 + r() * 0.34) * size;
    q.setFromEuler(e.set((r() - 0.5) * 2.4, r() * 6.283, (r() - 0.5) * 1.2));
    nn.copy(d).multiplyScalar(0.65).add(v.copy(p).sub(mid).normalize().multiplyScalar(0.6)).normalize();
    col.copy(c0).lerp(c1, 0.15 + 0.55 * rad * (0.5 + 0.5 * d.y) + r() * 0.3);
    const b = P.length / 3;
    for (const [x, y, uu, vv] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
      v.set(x * s, y * s, 0).applyQuaternion(q).add(p);
      P.push(v.x, v.y, v.z); N.push(nn.x, nn.y, nn.z); C.push(col.r, col.g, col.b); U.push(uu, vv);
    }
    I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  leaves.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  leaves.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  leaves.setIndex(I);
  return { wood: merge(wood), leaves };
}

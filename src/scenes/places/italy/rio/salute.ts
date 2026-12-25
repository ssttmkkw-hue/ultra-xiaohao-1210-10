import { G, M, rgb, wallBand, type Kit, type RGB, type V3 } from '@/gfx/city/soup';

/** The great domed votive church at the mouth of the Grand Canal, seen from ~200 m. Front faces +z at (x, z). */
export function salute(k: Kit, x: number, z: number, y0: number) {
  const s = k.s, st = rgb(0xe3dccb), sh = rgb(0xcfc7b4), lead = rgb(0x8f9ba1), dk = rgb(0xb9b19e);
  const at = (dx: number, dz: number, ry = 0) => { s.at(x + dx, y0, z + dz, ry); k.g.at(x + dx, y0, z + dz, ry); k.iron.at(x + dx, y0, z + dz, ry); };
  at(0, 0);
  s.mat = M.ashlar;
  for (let i = 0; i < 8; i++) s.box(-30 - i * 0.8, -3 - i * 0.24, -40, 30 + i * 0.8, 1.6 - i * 0.24, 26 + i * 1.1, i ? sh : st, 'zy');
  const B = 1.6;
  // octagon
  const oct = (r0: number, r1: number, a: number, b: number, c: RGB) => s.lathe([[r0, a], [r1, b]], 0, 0, 8, c, false, Math.PI / 8);
  oct(19.5, 19.5, B, B + 15, st);
  oct(20.6, 20.6, B + 15, B + 16.6, dk); oct(20.6, 19, B + 16.6, B + 17.6, st); oct(19, 13, B + 17.6, B + 19.4, lead);
  s.lathe([[19.6, B + 14.2], [20.6, B + 15]], 0, 0, 8, dk, false, Math.PI / 8);
  // side chapels with pediments, volutes above
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    at(Math.sin(a) * 18, Math.cos(a) * 18, a);
    s.mat = M.ashlar;
    if (i) {
      s.box(-6, B, 0, 6, B + 11, 3.4, st, 'zy');
      s.box(-6.6, B + 11, 0, 6.6, B + 12, 4.0, dk, 'z');
      s.tri([-6.6, B + 12, 3.9], [6.6, B + 12, 3.9], [0, B + 15, 3.9], st);
      s.quad([0, B + 15.1, 4], [6.7, B + 12, 4], [6.7, B + 12, -1], [0, B + 15.1, -1], lead); s.quad([-6.7, B + 12, 4], [0, B + 15.1, 4], [0, B + 15.1, -1], [-6.7, B + 12, -1], lead);
      for (const q of [-5.2, -2.4, 2.4, 5.2]) s.box(q - 0.45, B, 3.4, q + 0.45, B + 11, 3.75, sh, 'zy');
      k.g.pane(-1.5, 1.5, B + 3.5, B + 9, 3.45, G.leaded, 0.95, [0.5, 0.48, 0.42]);
    }
    // paired scroll buttresses on the corners of the octagon
    const b = a + Math.PI / 8;
    at(Math.sin(b) * 14.4, Math.cos(b) * 14.4, b);
    for (const side of [-1.55, 1.55]) {
      const cy = B + 21, R = 2.9, N = 16, w = 0.75;
      for (let j = 0; j < N; j++) {
        const p = (t: number, r: number): [number, number] => [cy + Math.sin((t / N) * 6.283) * r, 1.2 + Math.cos((t / N) * 6.283) * r];
        const [ya, za] = p(j, R), [yb, zb] = p(j + 1, R);
        s.quad([side - w, ya, za], [side + w, ya, za], [side + w, yb, zb], [side - w, yb, zb], st);
        const [yc, zc] = p(j, 0.9), [yd, zd] = p(j + 1, 0.9);
        s.quad([side + w, ya, za], [side + w, yc, zc], [side + w, yd, zd], [side + w, yb, zb], dk);
        s.quad([side - w, yc, zc], [side - w, ya, za], [side - w, yb, zb], [side - w, yd, zd], dk);
        s.tri([side + w, cy, 1.2], [side + w, yd, zd], [side + w, yc, zc], [0.1, 0.1, 0.1]); s.tri([side - w, cy, 1.2], [side - w, yc, zc], [side - w, yd, zd], [0.1, 0.1, 0.1]);
      }
      s.box(side - w, B + 18, -3, side + w, B + 24.4, 0.2, st);
      statue(k, side, B + 23.9, 1.2, 1.5);
    }
  }
  // drum with paired windows, dome, lantern
  at(0, 0);
  s.mat = M.ashlar;
  s.lathe([[12.6, B + 18.5], [12.6, B + 30.4], [13.6, B + 31], [13.6, B + 32.2], [12.8, B + 32.6]], 0, 0, 32, st);
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2;
    at(Math.sin(a) * 12.6, Math.cos(a) * 12.6, a);
    k.g.pane(-0.85, 0.85, B + 22.5, B + 28, 0.12, G.leaded, 0.9, [0.5, 0.48, 0.42]);
    s.box(-1.15, B + 28, 0, 1.15, B + 28.5, 0.5, dk, 'z');
    s.box(1.75, B + 20, -0.2, 2.75, B + 30.4, 0.42, sh, 'zy');
  }
  at(0, 0);
  s.mat = M.zinc;
  const dome = (R: number, H: number, b: number, seg: number, cx = 0, cz = 0) => {
    const p: [number, number][] = [];
    for (let i = 0; i <= 12; i++) { const t = (i / 12) * Math.PI * 0.46; p.push([R * Math.cos(t), b + H * Math.sin(t)]); }
    s.lathe(p, cx, cz, seg, (i) => (i % 4 === 0 ? rgb(0xaab4b8) : lead));
  };
  dome(12.7, 14, B + 32.5, 48);
  s.mat = M.ashlar;
  s.lathe([[3.4, B + 45.5], [3.6, B + 46.6], [2.2, B + 46.7], [2.2, B + 51.8], [2.9, B + 52.2], [2.9, B + 52.8]], 0, 0, 16, (i, j) => (j === 2 && i % 2 ? rgb(0x4a4a48) : st));
  s.mat = M.zinc;
  s.lathe([[2.5, B + 52.8], [2.2, B + 55], [1.0, B + 57], [0.5, B + 58.2], [0.9, B + 59], [0.4, B + 59.8], [0, B + 60]], 0, 0, 16, lead);
  statue(k, 0, B + 59.8, 0, 2.2);
  // choir dome and two slim bell towers behind
  s.mat = M.ashlar;
  s.box(-15, B, -44, 15, B + 15, -14, sh, 'y');
  s.lathe([[8, B + 15], [8, B + 23], [8.7, B + 23.6], [8.7, B + 24.6]], 0, -31, 24, st);
  s.mat = M.zinc;
  dome(8, 8.6, B + 24.6, 32, 0, -31);
  s.mat = M.ashlar;
  s.lathe([[1.4, B + 32.8], [1.4, B + 36.4], [1.8, B + 36.8], [0, B + 40.5]], 0, -31, 12, st);
  for (const q of [-13.5, 13.5]) {
    s.box(q - 2.1, B, -46, q + 2.1, B + 31, -41.8, sh, 'y');
    s.box(q - 2.5, B + 30.5, -46.4, q + 2.5, B + 31.4, -41.4, st);
    for (const a of [-1.5, 1.5]) for (const c of [-45.4, -42.4]) s.box(q + a - 0.4, B + 31.4, c - 0.4, q + a + 0.4, B + 35.6, c + 0.4, st);
    s.box(q - 2.4, B + 35.6, -46.3, q + 2.4, B + 36.4, -41.5, st);
    s.mat = M.zinc;
    s.lathe([[2.0, B + 36.4], [2.5, B + 38], [1.9, B + 40], [0.6, B + 41.6], [0.5, B + 43], [0, B + 45]], q, -43.9, 14, lead);
    s.mat = M.ashlar;
  }
  // the great portal: a triumphal arch on giant columns
  at(0, 18.5);
  s.mat = M.ashlar;
  wallBand(k, -9.5, 9.5, B, B + 13.6, [{ x: 0, y: B + 0.9, w: 5, h: 10.6, arch: 'round', kind: G.void, reveal: 1.4, trim: [0.7, 0.3], trimCol: sh }], st, M.ashlar);
  s.mat = M.ashlar;
  s.quad([9.5, B, 0], [9.5, B, -5], [9.5, B + 13.6, -5], [9.5, B + 13.6, 0], sh); s.quad([-9.5, B, -5], [-9.5, B, 0], [-9.5, B + 13.6, 0], [-9.5, B + 13.6, -5], sh);
  for (const q of [-8.2, -4.1, 4.1, 8.2]) s.lathe([[1.15, B], [1.15, B + 1.6], [0.86, B + 1.9], [0.74, B + 11.2], [1.1, B + 12.4], [1.15, B + 12.8]], q, 0.75, 14, st);
  for (const q of [-6.15, 6.15]) for (const h of [2.6, 7.6]) { k.g.pane(q - 0.75, q + 0.75, B + h, B + h + 3, 0.05, G.void, 0.1); statue(k, q, B + h, 0.4, 1.25); s.mat = M.ashlar; }
  s.sweep([[0, 0], [0, 1.3], [0.9, 1.4], [1.2, 1.9], [1.7, 2.0], [1.7, 0]], -10.4, 10.4, B + 12.8, 0, dk);
  s.box(-10.4, B + 13.6, -5, 10.4, B + 14.5, 0, dk, 'Z');
  s.tri([-10.4, B + 14.5, 1.6], [10.4, B + 14.5, 1.6], [0, B + 19.4, 1.6], st);
  s.tri([-7.4, B + 15.1, 1.66], [7.4, B + 15.1, 1.66], [0, B + 18.4, 1.66], dk);
  s.quad([0, B + 19.7, 2], [10.7, B + 14.5, 2], [10.7, B + 14.5, -6], [0, B + 19.7, -6], lead); s.quad([-10.7, B + 14.5, 2], [0, B + 19.7, 2], [0, B + 19.7, -6], [-10.7, B + 14.5, -6], lead);
  for (const [q, h] of [[0, 19.6], [-10, 14.6], [10, 14.6]] as const) statue(k, q, B + h, 1.2, 1.7);
  at(0, 0); s.at(0, 0, 0); k.g.at(0, 0, 0); k.iron.at(0, 0, 0);
}

function statue(k: Kit, x: number, y: number, z: number, h: number) {
  const s = k.s;
  s.mat = M.plain;
  s.lathe([[0.3 * h, y], [0.3 * h, y + 0.16 * h], [0.24 * h, y + 0.2 * h], [0.16 * h, y + 0.9 * h], [0.24 * h, y + 1.25 * h], [0.09 * h, y + 1.5 * h], [0.13 * h, y + 1.62 * h], [0, y + 1.78 * h]], x, z, 7, rgb(0xd8d0be));
  s.mat = M.ashlar;
}

/** brick bell tower with a white belfry and a pyramid spire */
export function campanile(k: Kit, x: number, z: number, h: number, w: number, y0 = 1) {
  const s = k.s, br = rgb(0x9a5336), st = rgb(0xdcd4c2), g = rgb(0x6f9484), v = (a: number, b: number, c: number): V3 => [a, b, c];
  s.at(x, y0, z, 0.2);
  s.mat = M.brick;
  const a = w / 2;
  s.box(-a, 0, -a, a, h, a, br, 'yY');
  for (const q of [-a + 0.02, -0.25, a - 0.52]) for (const f of [1, -1]) { s.box(q, 1, f > 0 ? a : -a - 0.16, q + 0.5, h - 1, f > 0 ? a + 0.16 : -a, br); s.box(f > 0 ? a : -a - 0.16, 1, q, f > 0 ? a + 0.16 : -a, h - 1, q + 0.5, br); }
  s.mat = M.ashlar;
  s.box(-a - 0.4, h, -a - 0.4, a + 0.4, h + 0.7, a + 0.4, st);
  const t = h + w * 1.25;
  for (const px of [-a, -a / 3 - 0.2, a / 3 - 0.2, a - 0.6]) for (const pz of [-a, a - 0.6]) { s.box(px, h + 0.7, pz, px + 0.6, t, pz + 0.6, st, 'yY'); s.box(pz, h + 0.7, px, pz + 0.6, t, px + 0.6, st, 'yY'); }
  s.box(-a + 0.6, h + 0.7, -a + 0.6, a - 0.6, t, a - 0.6, [0.02, 0.018, 0.016]);
  s.box(-a - 0.4, t, -a - 0.4, a + 0.4, t + 0.8, a + 0.4, st);
  s.mat = M.brick;
  s.box(-a + 0.3, t + 0.8, -a + 0.3, a - 0.3, t + 0.8 + w * 0.4, a - 0.3, br, 'yY');
  s.mat = M.zinc;
  const b = t + 0.8 + w * 0.4, p = b + w * 1.7, e = a - 0.1;
  s.tri(v(-e, b, e), v(e, b, e), v(0, p, 0), g); s.tri(v(e, b, e), v(e, b, -e), v(0, p, 0), g); s.tri(v(e, b, -e), v(-e, b, -e), v(0, p, 0), g); s.tri(v(-e, b, -e), v(-e, b, e), v(0, p, 0), g);
  s.mat = M.metal;
  s.lathe([[0.08, p - 0.3], [0.3, p + 0.3], [0, p + 1.6]], 0, 0, 8, rgb(0xc99a3c));
  s.at(0, 0, 0);
}

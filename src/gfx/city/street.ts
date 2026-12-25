import { merge } from '../figure';
import { G, M, rgb, type Kit, type RGB, type V3 } from './soup';

/** Small things shared by city scenes: lanterns, tables and chairs, birds. All drawn in the kit's current local frame. */

/** four-sided glass lantern with a metal cap; y = bottom of the glass */
export function lantern(k: Kit, x: number, y: number, z: number, s = 1, col: RGB = [0.012, 0.014, 0.013], tintCol: RGB = [1, 1, 1]) {
  const a = 0.13 * s, b = 0.2 * s, h = 0.44 * s;
  const c = (r: number, yy: number, i: number): V3 => [x + (i === 0 || i === 3 ? -r : r), yy, z + (i < 2 ? r : -r)];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    k.g.paneQuad(c(a, y, i), c(a, y, j), c(b, y + h, j), c(b, y + h, i), a * 2, h, G.lamp, 0, tintCol);
    k.s.mat = M.metal;
    k.s.beam(c(a, y, i), c(b, y + h, i), 0.022 * s, col);
    k.s.quad(c(b * 1.14, y + h, i), c(b * 1.14, y + h, j), c(b * 0.42, y + h + 0.17 * s, j), c(b * 0.42, y + h + 0.17 * s, i), col);
  }
  k.s.mat = M.metal;
  k.s.lathe([[b * 0.42, y + h + 0.17 * s], [b * 0.5, y + h + 0.23 * s], [0.03 * s, y + h + 0.3 * s], [0.035 * s, y + h + 0.34 * s], [0, y + h + 0.42 * s]], x, z, 8, col);
  k.s.lathe([[0.03 * s, y - 0.1 * s], [a * 0.9, y - 0.02 * s], [a * 1.05, y]], x, z, 8, col);
}

/** cast-iron candelabra lamp post, returns the height of the light */
export function lampPost(k: Kit, x: number, z: number, h = 3.7, col: RGB = [0.012, 0.018, 0.015], y0 = 0) {
  k.s.mat = M.metal;
  k.s.lathe([[0.24, y0], [0.24, y0 + 0.16], [0.17, y0 + 0.24], [0.15, y0 + 0.55], [0.18, y0 + 0.62], [0.12, y0 + 0.74], [0.075, y0 + 0.95], [0.055, y0 + h - 0.5], [0.09, y0 + h - 0.42], [0.05, y0 + h - 0.34], [0.045, y0 + h - 0.1]], x, z, 12, col);
  k.s.beam([x - 0.27, y0 + h - 0.62, z], [x + 0.27, y0 + h - 0.62, z], 0.035, col);
  lantern(k, x, y0 + h, z, 1.25, col);
  return y0 + h + 0.28;
}

/** round café table, y = ground */
export function table(k: Kit, x: number, z: number, top: RGB = rgb(0xd8d2c4), y = 0) {
  k.s.mat = M.metal;
  k.s.lathe([[0.22, y], [0.2, y + 0.03], [0.03, y + 0.07], [0.025, y + 0.7]], x, z, 10, [0.015, 0.015, 0.015]);
  k.s.mat = M.plain;
  k.s.lathe([[0.3, y + 0.7], [0.31, y + 0.715], [0.31, y + 0.735], [0, y + 0.736]], x, z, 18, top);
}

/** bent-rattan bistro chair facing local -z rotated by a */
export function bistroChair(k: Kit, x: number, z: number, a: number, weave: RGB = rgb(0x8a2b22), y = 0) {
  const s = k.s, c = Math.cos(a), n = Math.sin(a);
  const w = (u: number, h: number, v: number): V3 => [x + u * c + v * n, y + h, z - u * n + v * c];
  const cane = rgb(0xa8743c);
  s.mat = M.wood;
  for (const [u, v] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) s.beam(w(u * 1.15, 0, v * 1.15), w(u, v > 0 ? 0.8 : 0.45, v), 0.026, cane);
  s.mat = M.plain;
  s.lathe([[0.2, y + 0.44], [0.215, y + 0.455], [0.2, y + 0.47], [0, y + 0.472]], x, z, 14, weave);
  const N = 8;
  for (let i = 0; i < N; i++) {
    const f = (t: number) => { const q = (t / N) * Math.PI; return [-Math.cos(q) * 0.2, 0.17 + Math.sin(q) * 0.06, 0.62 + Math.sin(q) * 0.28] as const; };
    const [u0, v0, h0] = f(i), [u1, v1, h1] = f(i + 1);
    s.beam(w(u0, h0, v0), w(u1, h1, v1), 0.028, cane);
    s.quad(w(u0, 0.56, v0), w(u1, 0.56, v1), w(u1, h1, v1), w(u0, h0, v0), i % 2 ? weave : rgb(0xd9ccaf));
    s.quad(w(u1, 0.56, v1), w(u0, 0.56, v0), w(u0, h0, v0), w(u1, h1, v1), i % 2 ? weave : rgb(0xd9ccaf));
  }
}

export const cup = (k: Kit, x: number, y: number, z: number, col: RGB = rgb(0xf1ece0)) => {
  k.s.mat = M.plain;
  k.s.lathe([[0.075, y], [0.08, y + 0.008], [0.03, y + 0.01], [0.026, y + 0.012], [0.042, y + 0.06], [0.038, y + 0.06], [0.036, y + 0.05]], x, z, 12, col);
  k.s.lathe([[0.036, y + 0.05], [0, y + 0.0505]], x, z, 12, rgb(0x3a2010));
};

/** wine glass or tumbler */
export const glass = (k: Kit, x: number, y: number, z: number, wine: RGB) => {
  k.s.mat = M.metal;
  k.s.lathe([[0.03, y], [0.004, y + 0.008], [0.004, y + 0.07], [0.032, y + 0.1], [0.034, y + 0.125], [0, y + 0.126]], x, z, 10, wine);
};


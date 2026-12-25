import { rng } from '@/core/math';
import { G, M, railing, rgb, wallBand, type Kit, type Opening, type RGB } from '@/gfx/city/soup';

export interface HaussmannOptions {
  W: number;
  seed: number;
  /** 0 = every moulding, 1 = seen across the river */
  lod: 0 | 1;
  ground?: 'shop' | 'stone';
  depth?: number;
  shopCol?: number;
  /** street-corner return: façade only, no roof */
  wallOnly?: boolean;
}

const STONE = [0xdccfb0, 0xd3c4a2, 0xe2d7bd, 0xcdbd9b, 0xd8c8a8];
const IRON: RGB = [0.012, 0.013, 0.014];

/**
 * A six-storey Second-Empire apartment house: rusticated or glazed ground floor, balconies along
 * the second and fifth floors, deep cornice, slate mansard with dormers, party-wall chimneys.
 * Local frame: x 0…W along the street, façade in z = 0. Returns the ridge height.
 */
export function haussmann(k: Kit, o: HaussmannOptions) {
  const { s } = k, r = rng(o.seed * 131 + 7), { W, lod } = o, D = o.depth ?? 13;
  const bays = Math.max(3, Math.round(W / 3.05)), bw = W / bays;
  const wall = rgb(STONE[o.seed % STONE.length], 0.92 + r() * 0.1);
  const pale: RGB = [wall[0] * 1.06, wall[1] * 1.06, wall[2] * 1.05];
  const cx = (i: number) => (i + 0.5) * bw;
  const seed = () => 0.01 + r() * 0.98;
  const A = M.ashlar;
  let y = 0;

  /* ── ground floor ── */
  const gh = 4.3;
  const shop = o.ground !== 'stone';
  const door = 1 + ((r() * (bays - 2)) | 0);
  const g: Opening[] = [];
  for (let i = 0; i < bays; i++) {
    if (i === door) g.push({ x: cx(i), y: 0.08, w: 1.75, h: 3.35, arch: 'round', kind: G.casement, seed: seed(), frame: rgb(0x23382e), reveal: 0.4, trim: lod ? undefined : [0.22, 0.07], trimCol: pale });
    else if (shop) g.push({ x: cx(i), y: 0.12, w: bw - 0.62, h: 3.0, kind: G.shop, seed: seed(), reveal: 0.22, frame: rgb(o.shopCol ?? [0x1c2f3a, 0x3a1614, 0x20301f, 0x2b2320][(o.seed + i) % 4]) });
    else g.push({ x: cx(i), y: 0.9, w: 1.3, h: 2.5, arch: 'segment', kind: G.french, seed: seed(), reveal: 0.35, trim: lod ? undefined : [0.16, 0.05], trimCol: pale });
  }
  wallBand(k, 0, W, 0, gh, g, wall, A, 0.72, 0.95);
  if (!lod) {
    s.mat = A;
    s.sweep([[0, 0], [0, 0.09], [0.5, 0.09], [0.56, 0.03], [0.56, 0]], 0, g[0].x - g[0].w / 2 - 0.02, 0, 0, wall);
    if (shop) for (const p of g) if (p.kind === G.shop) {
      // painted fascia over the window
      s.mat = M.wood;
      const c = p.frame as RGB;
      s.sweep([[0, 0], [0, 0.08], [0.5, 0.08], [0.56, 0.16], [0.62, 0.16], [0.62, 0]], p.x - p.w / 2 - 0.12, p.x + p.w / 2 + 0.12, p.y + p.h + 0.02, 0, c);
    }
  }
  s.mat = A;
  s.sweep([[0, 0], [0.05, 0.1], [0.16, 0.12], [0.26, 0.26], [0.32, 0.26], [0.34, 0]], 0, W, gh - 0.02, 0, pale, false);
  y = gh + 0.32;

  /* ── upper floors ── */
  const heights = [2.75, 3.55, 3.3, 3.15, 2.9];
  heights.forEach((h, f) => {
    const noble = f === 1, top = f === 4;
    const long = noble || top;
    const ops: Opening[] = [];
    for (let i = 0; i < bays; i++) {
      const wh = noble ? 2.65 : f === 0 ? 1.75 : top ? 2.05 : 2.35;
      ops.push({
        x: cx(i), y: y + (long ? 0.12 : f === 0 ? 0.55 : 0.32), w: noble ? 1.32 : 1.22, h: wh, seed: seed(), reveal: 0.3, kind: G.french,
        arch: f === 0 ? 'segment' : 'flat',
        trim: lod && !noble ? undefined : [0.17, 0.06], trimCol: pale,
        frame: rgb(0xe4ddcc),
      });
    }
    wallBand(k, 0, W, y, y + h, ops, wall, A, 1, top ? 0.62 : 0.94);
    s.mat = A;
    for (const p of ops) {
      const a = p.x - p.w / 2, b = p.x + p.w / 2, t = p.y + p.h;
      if (noble) {
        // hood on consoles, triangular over every other bay
        s.box(a - 0.3, t + 0.26, 0, b + 0.3, t + 0.38, 0.3, pale, 'z', 0.95);
        if (!lod) {
          for (const x of [a - 0.2, b + 0.06]) s.sweep([[0, 0], [0.05, 0.08], [0.3, 0.22], [0.36, 0.22]], x, x + 0.14, t - 0.1, 0, pale);
          if (Math.round(p.x / bw) % 2) { s.quad([a - 0.3, t + 0.38, 0.26], [b + 0.3, t + 0.38, 0.26], [p.x, t + 0.72, 0.26], [p.x, t + 0.72, 0.26], pale); s.quad([a - 0.32, t + 0.38, 0.32], [p.x, t + 0.76, 0.32], [p.x, t + 0.76, 0], [a - 0.32, t + 0.38, 0], pale); s.quad([p.x, t + 0.76, 0.32], [b + 0.32, t + 0.38, 0.32], [b + 0.32, t + 0.38, 0], [p.x, t + 0.76, 0], pale); }
        }
      } else if (!lod && f > 0) s.box(p.x - 0.13, t - 0.02, 0, p.x + 0.13, t + 0.28, 0.12, pale, 'z');
      if (!long) {
        if (lod) railing(k, a - 0.02, b + 0.02, p.y + 0.02, 0.9, 0.08);
        else railing(k, a - 0.04, b + 0.04, p.y + 0.02, 0.92, 0.13, 0, IRON, 0.13);
      }
    }
    if (long) {
      const out = noble ? 0.85 : 0.7;
      s.mat = A;
      s.sweep([[0, 0], [0, out - 0.12], [0.1, out], [0.2, out], [0.2, 0]], 0.05, W - 0.05, y - 0.12, 0, pale);
      if (!lod) for (let i = 0; i <= bays; i++) {
        const x = Math.min(W - 0.32, Math.max(0.08, i * bw - 0.12));
        s.sweep([[0, 0], [0.1, 0.12], [0.42, 0.52], [0.5, 0.62], [0.5, 0]], x, x + 0.24, y - 0.62, 0, pale);
      }
      railing(k, 0.08, W - 0.08, y + 0.08, 0.98, out - 0.06, 0, IRON, out - 0.06);
    }
    y += h;
    if (f < 4) { s.mat = A; s.sweep([[0, 0], [0.02, 0.07], [0.12, 0.09], [0.16, 0.09], [0.16, 0]], 0, W, y - 0.14, 0, pale, false); }
  });

  /* ── cornice ── */
  s.mat = A;
  s.sweep([[0, 0], [0.08, 0.1], [0.3, 0.14], [0.36, 0.42], [0.46, 0.58], [0.62, 0.62], [0.66, 0.62], [0.66, -0.3]], 0, W, y, 0, pale);
  if (!lod) for (let x = 0.2; x < W; x += 0.52) s.box(x, y + 0.12, 0.1, x + 0.24, y + 0.34, 0.4, pale, 'zY', 0.8);
  y += 0.66;
  if (o.wallOnly) return y;

  /* ── roof ── */
  const slate = rgb([0x586069, 0x636b72, 0x4f575f][o.seed % 3]), zinc = rgb(0x8d979d);
  s.mat = M.zinc;
  const mh = 3.3, mb = 1.25, z0 = -0.28;
  s.quad([0, y, z0], [W, y, z0], [W, y + mh, z0 - mb], [0, y + mh, z0 - mb], slate);
  s.box(0, y + mh - 0.05, z0 - mb - 0.1, W, y + mh + 0.08, z0 - mb + 0.1, zinc, 'z');
  s.quad([0, y + mh + 0.05, z0 - mb], [W, y + mh + 0.05, z0 - mb], [W, y + mh + 1.5, -D / 2], [0, y + mh + 1.5, -D / 2], zinc);
  s.quad([W, y + mh + 0.05, -D + 1], [0, y + mh + 0.05, -D + 1], [0, y + mh + 1.5, -D / 2], [W, y + mh + 1.5, -D / 2], zinc);
  for (let i = 0; i < bays; i++) {
    if (bays > 5 && i % 2 === 1 && r() < 0.35) continue;
    const x = cx(i), w = 0.62, h0 = y + 0.35, h1 = y + 2.35, zf = z0 - 0.06;
    k.g.pane(x - w + 0.1, x + w - 0.1, h0 + 0.08, h1 - 0.06, zf - 0.1, G.casement, seed(), rgb(0xd9d4c8));
    s.mat = lod ? M.zinc : A;
    for (const q of [-1, 1]) s.box(x + q * w - 0.09, h0, zf - 0.9, x + q * w + 0.09, h1, zf, pale, 'zy');
    s.box(x - w, h0 - 0.08, zf - 0.4, x + w, h0 + 0.08, zf + 0.04, pale, 'z');
    s.mat = M.zinc;
    // curved zinc hood
    const N = lod ? 3 : 6;
    for (let j = 0; j < N; j++) {
      const p = (t: number): [number, number] => [x - Math.cos((t / N) * Math.PI) * (w + 0.18), h1 + Math.sin((t / N) * Math.PI) * 0.42];
      const [xa, ya] = p(j), [xb, yb] = p(j + 1);
      s.quad([xb, yb, zf + 0.1], [xb, yb, zf - 1.3], [xa, ya, zf - 1.3], [xa, ya, zf + 0.1], zinc);
      s.quad([xa, h1 - 0.06, zf + 0.08], [xb, h1 - 0.06, zf + 0.08], [xb, yb, zf + 0.08], [xa, ya, zf + 0.08], pale);
    }
  }
  /* ── party walls and chimney stacks ── */
  const top = y + mh + 1.5;
  const rough: RGB = [wall[0] * 0.8, wall[1] * 0.78, wall[2] * 0.74];
  s.mat = M.plaster;
  s.quad([0, 0, -D + 1], [0, 0, 0], [0, y, 0], [0, y, -D + 1], rough);
  s.quad([W, 0, 0], [W, 0, -D + 1], [W, y, -D + 1], [W, y, 0], rough);
  for (const x of [0, W - 0.55]) {
    s.box(x, y - 0.5, -D + 2, x + 0.55, y + mh + 0.3, z0 - 0.5, rough, 'y');
    for (const z of [-3.4, -8.2]) {
      const h = top + 0.7 + r() * 0.9, L = 1.7 + r() * 1.1;
      s.box(x - 0.04, y + mh - 0.6, z - L / 2, x + 0.59, h, z + L / 2, rough, 'y');
      s.box(x - 0.1, h - 0.24, z - L / 2 - 0.06, x + 0.65, h - 0.1, z + L / 2 + 0.06, pale);
      const n = Math.floor(L / 0.36);
      s.mat = M.plain;
      for (let i = 0; i < n; i++) s.lathe([[0.13, h], [0.1, h + 0.42 + (i % 3) * 0.09], [0.12, h + 0.46 + (i % 3) * 0.09]], x + 0.28, z - L / 2 + 0.2 + i * 0.36, lod ? 4 : 7, rgb(0xb8623a, 0.8 + r() * 0.35));
      s.mat = M.plaster;
    }
  }
  s.quad([W, 0, -D + 1], [0, 0, -D + 1], [0, y + mh, -D + 1], [W, y + mh, -D + 1], rough);
  return top;
}

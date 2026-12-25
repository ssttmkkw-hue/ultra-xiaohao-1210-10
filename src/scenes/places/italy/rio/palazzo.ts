import { rng } from '@/core/math';
import { G, M, rgb, wallBand, type Kit, type Opening, type RGB } from '@/gfx/city/soup';

export interface PalazzoOptions {
  W: number;
  seed: number;
  /** 0 full detail, 1 across the wide canal */
  lod: 0 | 1;
  /** plaster colour */
  col: number;
  style: 'gothic' | 'plain' | 'renaissance';
  /** 'water' = wall rises out of the canal with a water gate; 'street' = doors and a shop at street level; 'bar' = open wine bar */
  base: 'water' | 'street' | 'bar';
  floors?: number;
  depth?: number;
  shutter?: number;
  altana?: boolean;
}

const ISTRIA = 0xd9d2c0;

/** turned balusters between plinth and rail, along x at depth w */
function balcony(k: Kit, x0: number, x1: number, y: number, out: number, lod: number) {
  const s = k.s, st = rgb(ISTRIA);
  s.mat = M.plain;
  s.sweep([[0, 0], [0, out - 0.06], [0.06, out], [0.18, out], [0.18, 0]], x0, x1, y - 0.18, 0, st);
  for (let x = x0 + 0.12; x < x1 - 0.1; x += Math.max(0.8, (x1 - x0 - 0.42) / Math.max(1, Math.round((x1 - x0) / 1.1)))) s.sweep([[0, 0], [0.12, 0.12], [0.32, out * 0.75], [0.36, out * 0.75], [0.36, 0]], x, x + 0.18, y - 0.52, 0, st);
  const h = 0.86;
  s.box(x0, y + h - 0.12, out - 0.2, x1, y + h, out + 0.02, st);
  s.box(x0, y, out - 0.18, x1, y + 0.08, out, st, 'y');
  for (const x of [x0, x1 - 0.18]) { s.box(x, y, out - 0.2, x + 0.18, y + h + 0.03, out + 0.01, st, 'y'); s.box(x, y + h - 0.12, 0, x + 0.18, y + h, out - 0.2, st, 'zZ'); }
  if (lod) { for (let x = x0 + 0.3; x < x1 - 0.2; x += 0.24) s.box(x, y + 0.08, out - 0.14, x + 0.1, y + h - 0.12, out - 0.05, st, 'yY'); return; }
  const prof: [number, number][] = [[0.045, y + 0.08], [0.035, y + 0.16], [0.07, y + 0.32], [0.03, y + 0.52], [0.05, y + 0.62], [0.04, y + h - 0.12]];
  for (let x = x0 + 0.31; x < x1 - 0.22; x += 0.2) s.lathe(prof, x, out - 0.09, 7, st);
  for (const x of [x0 + 0.09, x1 - 0.09]) for (let z = 0.16; z < out - 0.24; z += 0.2) s.lathe(prof, x, z, 7, st);
}

/** Venetian house. Local frame: x along the canal 0…W, façade z = 0, y = 0 is water level (water) or pavement (street). Returns eaves height. */
export function palazzo(k: Kit, o: PalazzoOptions) {
  const s = k.s, r = rng(o.seed * 97 + 3), { W, lod } = o, D = o.depth ?? 11;
  const wall = rgb(o.col, 0.95 + r() * 0.1), st = rgb(ISTRIA), shut = rgb(o.shutter ?? 0x274235);
  const P = M.plaster;
  const seed = () => 0.01 + r() * 0.98;
  const bays = Math.max(3, Math.round(W / 2.7)), bw = W / bays, cx = (i: number) => (i + 0.5) * bw;
  const stone = lod ? undefined : ([0.14, 0.05] as [number, number]);
  const slim = { trimCol: st, trimMat: M.plain } as const;
  let y = 0;

  /* ── at the water, or at the street ── */
  if (o.base === 'water') {
    const gh = 3.7, gate = (bays / 2) | 0, g: Opening[] = [];
    for (let i = 0; i < bays; i++) {
      if (i === gate) g.push({ x: cx(i), y: 0.25, w: Math.min(1.9, bw - 0.5), h: 2.85, arch: o.style === 'gothic' ? 'ogee' : 'round', kind: G.void, seed: seed(), reveal: 0.55, trim: [0.22, 0.08], ...slim });
      else if (r() < 0.8) g.push({ x: cx(i), y: 1.55, w: 0.86, h: 1.05, kind: G.void, seed: seed(), reveal: 0.28, trim: stone ?? [0.12, 0.04], ...slim });
    }
    s.mat = P;
    s.panel(0, W, -1.5, 0, 0, wall, 0.5, 0.7);
    wallBand(k, 0, W, 0, gh, g, wall, P, 0.7, 1);
    for (const p of g) {
      const a = p.x - p.w / 2, b = p.x + p.w / 2;
      if (p.arch) {
        // wet steps, iron gate leaves
        s.mat = M.paving;
        for (let j = 0; j < 3; j++) s.box(a - 0.5, -0.8, 0, b + 0.5, 0.22 - j * 0.2, 0.32 + j * 0.3, rgb(0x8d8778), 'zy');
        k.iron.pane(a, b, p.y, p.y + 2.1, -0.18, 1, 0, [0.015, 0.016, 0.015]);
      } else k.iron.pane(a, b, p.y, p.y + p.h, -0.05, 2, 0, [0.03, 0.022, 0.016]);
    }
    s.mat = M.plain;
    if (!lod) { s.box(0, 0.95, 0, W, 1.12, 0.07, st, 'zy'); for (const x of [0, W - 0.34]) for (let j = 0; j < 7; j++) s.box(x + (j % 2 ? 0.0 : 0), 0.1 + j * 0.52, 0, x + (j % 2 ? 0.34 : 0.24), 0.58 + j * 0.52, 0.035, st, 'z'); }
    y = gh;
  } else {
    const gh = 3.5, g: Opening[] = [], door = (r() * bays) | 0;
    for (let i = 0; i < bays; i++) {
      if (o.base === 'bar' && i !== door && i > 0 && i < bays - 1) g.push({ x: cx(i), y: i === 1 ? 0.1 : 0.62, w: bw - 0.7, h: i === 1 ? 2.65 : 2.1, kind: G.shop, seed: seed(), reveal: 0.25, frame: rgb(0x4a2416), trim: stone, ...slim });
      else if (i === door) g.push({ x: cx(i), y: 0.1, w: 1.15, h: 2.55, arch: 'round', kind: G.casement, frame: rgb([0x3a2416, 0x1f3a33, 0x51241c][o.seed % 3]), seed: seed(), reveal: 0.35, trim: stone ?? [0.14, 0.05], ...slim });
      else if (r() < 0.85) g.push({ x: cx(i), y: 1.15, w: 0.9, h: 1.3, kind: G.casement, seed: seed(), reveal: 0.25, frame: rgb(0xd8cfba), trim: stone, sill: !lod, ...slim });
    }
    wallBand(k, 0, W, 0, gh, g, wall, P, 0.68, 1);
    for (const p of g) if (p.kind === G.casement && !p.arch) k.iron.pane(p.x - p.w / 2, p.x + p.w / 2, p.y, p.y + p.h, 0.02, 2, 0, [0.02, 0.018, 0.016]);
    s.mat = M.plain;
    s.box(0, 0, 0, W, 0.3, 0.05, rgb(0xa29a88), 'zy');
    y = gh;
  }

  /* ── upper floors ── */
  const n = o.floors ?? 3;
  for (let f = 0; f < n; f++) {
    const noble = f === (o.style === 'plain' ? 9 : n > 2 ? 1 : 0), h = noble ? 4.0 : f === n - 1 ? 2.75 : 3.25;
    const ops: Opening[] = [];
    const poly = noble ? Math.min(6, Math.max(3, Math.round((W * 0.42) / 1.12))) : 0;
    const pw = poly * 1.12, px0 = W / 2 - pw / 2;
    const arch = o.style === 'gothic' ? 'ogee' : o.style === 'renaissance' ? 'round' : 'flat';
    if (noble) {
      for (let i = 0; i < poly; i++) ops.push({ x: px0 + (i + 0.5) * 1.12, y: y + 0.35, w: 0.86, h: 2.75, arch, kind: G.leaded, seed: seed(), reveal: 0.38, trim: [0.13, 0.07], ...slim, frame: rgb(0x6d6a62) });
      for (let i = 0; i < bays; i++) if (cx(i) < px0 - 0.95 || cx(i) > px0 + pw + 0.95) ops.push({ x: cx(i), y: y + 0.35, w: 0.95, h: 2.7, arch, kind: G.leaded, seed: seed(), reveal: 0.3, trim: [0.14, 0.06], ...slim, frame: rgb(0x6d6a62) });
    } else for (let i = 0; i < bays; i++) {
      const top = f === n - 1, wh = top ? 1.25 : 1.85, closed = r() < 0.12;
      ops.push({ x: cx(i), y: y + (top ? 0.7 : 0.75), w: 0.92, h: wh, arch: o.style === 'gothic' && !top ? 'ogee' : 'flat', kind: closed ? G.void : G.casement, seed: seed(), reveal: 0.2, trim: stone, ...slim, sill: true, frame: rgb(0xd8cfba), shutters: o.style === 'gothic' && !top ? null : shut });
    }
    wallBand(k, 0, W, y, y + h, ops, wall, P, 1, f === n - 1 ? 0.6 : 0.97);
    if (noble) {
      s.mat = M.plain;
      // one stone field behind the row of arches, slim columns between them
      if (!lod) for (let i = 0; i <= poly; i++) { const x = px0 + i * 1.12; s.lathe([[0.1, y + 0.35], [0.075, y + 0.45], [0.065, y + 1.95], [0.11, y + 2.1], [0.12, y + 2.18]], x, 0.06, 9, st); }
      s.box(px0 - 0.25, y + 3.28, 0, px0 + pw + 0.25, y + 3.42, 0.16, st, 'z');
      for (const x of [px0 - 0.27, px0 + pw + 0.11]) s.box(x, y + 0.3, 0, x + 0.16, y + 3.3, 0.09, st, 'z');
      if (arch === 'ogee') for (let i = 0; i < poly; i++) {
        // pierced quatrefoils above the arches
        const x = px0 + (i + 1) * 1.12;
        if (i < poly - 1) { s.mat = M.plain; for (let q = 0; q < 10; q++) { const a = (q / 10) * 6.283, b = ((q + 1) / 10) * 6.283, R = 0.2; s.quad([x + Math.cos(a) * R, y + 2.98 + Math.sin(a) * R, 0.07], [x + Math.cos(a) * (R + 0.07), y + 2.98 + Math.sin(a) * (R + 0.07), 0.07], [x + Math.cos(b) * (R + 0.07), y + 2.98 + Math.sin(b) * (R + 0.07), 0.07], [x + Math.cos(b) * R, y + 2.98 + Math.sin(b) * R, 0.07], st); s.tri([x, y + 2.98, 0.02], [x + Math.cos(a) * R, y + 2.98 + Math.sin(a) * R, 0.02], [x + Math.cos(b) * R, y + 2.98 + Math.sin(b) * R, 0.02], [0.03, 0.028, 0.025]); } }
      }
      balcony(k, px0 - 0.3, px0 + pw + 0.3, y + 0.3, 0.85, lod);
    }
    if (!noble && !lod) {
      // window boxes with geraniums here and there
      s.mat = M.plain;
      for (const p of ops) if (r() < 0.3) {
        s.box(p.x - 0.45, p.y - 0.02, 0.08, p.x + 0.45, p.y + 0.16, 0.28, rgb(0x9a5a36));
        for (let j = 0; j < 16; j++) { const q = 0.05 + r() * 0.05, a = p.x - 0.42 + r() * 0.84, b = p.y + 0.14 + r() * 0.2; s.lathe([[0, b - q], [q, b], [0, b + q]], a, 0.12 + r() * 0.2, 5, r() < 0.42 ? rgb(0xc4313a, 0.8 + r() * 0.4) : rgb(0x3f6a2c, 0.7 + r() * 0.6)); }
      }
    }
    y += h;
    s.mat = M.plain;
    if (f < n - 1) s.sweep([[0, 0], [0.04, 0.06], [0.14, 0.09], [0.16, 0]], 0, W, y - 0.08, 0, st, false);
  }

  /* ── eaves and roof ── */
  s.mat = M.plain;
  s.sweep([[0, 0], [0.06, 0.12], [0.14, 0.14], [0.2, 0.34], [0.28, 0.36], [0.28, -0.2]], 0, W, y - 0.02, 0, st);
  if (!lod) for (let x = 0.15; x < W; x += 0.45) s.box(x, y - 0.12, 0, x + 0.16, y + 0.05, 0.26, st, 'z', 0.7);
  y += 0.26;
  const tile = rgb(0xb0623e), rise = D * 0.17, ov = 0.45;
  s.mat = M.tile;
  s.quad([-0.1, y, ov], [W + 0.1, y, ov], [W + 0.1, y + rise, -D / 2], [-0.1, y + rise, -D / 2], tile);
  s.quad([W + 0.1, y, -D - 0.3], [-0.1, y, -D - 0.3], [-0.1, y + rise, -D / 2], [W + 0.1, y + rise, -D / 2], tile);
  s.mat = P;
  const side: RGB = [wall[0] * 0.9, wall[1] * 0.88, wall[2] * 0.86];
  s.quad([0, -1, -D], [0, -1, 0], [0, y, 0], [0, y, -D], side); s.quad([W, -1, 0], [W, -1, -D], [W, y, -D], [W, y, 0], side);
  s.tri([0, y, -D], [0, y, 0], [0, y + rise, -D / 2], side); s.tri([W, y, 0], [W, y, -D], [W, y + rise, -D / 2], side);
  s.quad([W, -1, -D], [0, -1, -D], [0, y, -D], [W, y, -D], side);
  // funnel chimneys
  for (let i = 0; i < 1 + (W > 11 ? 1 : 0); i++) {
    const x = W * (0.2 + 0.55 * i) + r() * 1.2, z = -D * (0.18 + r() * 0.12), b = y + rise * 0.3, h = 1.7 + r() * 0.9;
    s.mat = P;
    s.box(x - 0.28, b - 0.4, z - 0.28, x + 0.28, b + h, z + 0.28, side, 'yY');
    s.lathe([[0.3, b + h - 0.05], [0.62, b + h + 0.75], [0.66, b + h + 0.95], [0.5, b + h + 1.0], [0, b + h + 0.98]], x, z, 8, [side[0] * 1.05, side[1], side[2]]);
  }
  if (o.altana) {
    // timber roof terrace on brick piers
    s.mat = M.wood;
    const x0 = W * 0.42, x1 = x0 + 3.6, z0 = -D * 0.62, z1 = -D * 0.28, t = y + rise + 0.75, c = rgb(0x8a7458);
    for (const x of [x0, x1 - 0.14]) for (const z of [z0, z1 - 0.14]) s.box(x, y, z, x + 0.14, t + 1.05, z + 0.14, c, 'y');
    s.box(x0 - 0.1, t - 0.12, z0 - 0.1, x1 + 0.1, t, z1 + 0.1, c);
    for (const h of [0.5, 1.0]) { s.box(x0, t + h, z1 - 0.1, x1, t + h + 0.06, z1 - 0.04, c); s.box(x0, t + h, z0, x1, t + h + 0.06, z0 + 0.06, c); s.box(x0, t + h, z0, x0 + 0.06, t + h + 0.06, z1, c); s.box(x1 - 0.06, t + h, z0, x1, t + h + 0.06, z1, c); }
    for (let x = x0; x < x1; x += 0.3) s.box(x, t, z1 - 0.08, x + 0.05, t + 1, z1 - 0.05, c, 'yY');
    s.mat = M.plain;
    for (let i = 0; i < 5; i++) { const x = x0 + 0.4 + i * 0.7; s.lathe([[0.14, t], [0.2, t + 0.3]], x, z1 - 0.35, 7, rgb(0xb4623c)); s.lathe([[0, t + 0.25], [0.3, t + 0.5], [0.22, t + 0.85], [0, t + 1.0]], x, z1 - 0.35, 7, rgb(0x4a6b32)); }
  }
  return y;
}

import * as THREE from 'three';
import { Builder, V3, lin } from './builder';
import type { SignAtlas } from './textures';

/** palette (sRGB hex → linear) */
export const PAL = {
  woodDark: lin('#2b1e15'),
  woodMid: lin('#3b2a1c'),
  woodBlack: lin('#1c1512'),
  woodWarm: lin('#4a321f'),
  bengara: lin('#4c2318'),
  hinoki: lin('#9a7a52'),
  plasterWhite: lin('#d6cdbb'),
  plasterOchre: lin('#c2a97c'),
  plasterGrey: lin('#8d887c'),
  plasterBlack: lin('#34322f'),
  tile: lin('#50545a'),
  tileDark: lin('#3b3e44'),
  stone: lin('#8b867c'),
  stoneDark: lin('#5c5a55'),
  granite: lin('#9a948a'),
  bamboo: lin('#a98f58'),
  bambooGreen: lin('#6d7f3c'),
  bambooOld: lin('#7a6842'),
  paper: lin('#fff0d8'),
  lampWarm: lin('#ffb066'),
  lampDeep: lin('#ff8f3c'),
  vermilion: lin('#c8452c'),
  indigo: lin('#1c2440'),
  moss: lin('#4d6a2a'),
  mossDeep: lin('#2f4a1c'),
  leaf: lin('#35501f'),
  copper: lin('#3d4a40'),
  iron: lin('#16181a'),
  black: lin('#0c0c0d'),
  skin: lin('#c9a184'),
  hair: lin('#0d0b0b'),
};

/** warm lamp colour (linear) used for baked lights */
export const WARM = new THREE.Color(1.0, 0.56, 0.24);
export const WARM_SOFT = new THREE.Color(1.0, 0.66, 0.36);

// ------------------------------------------------------------------ roofs

/**
 * Kawara tile field in the CURRENT frame: x across (x0..x1), local +z runs down the slope
 * for `len` metres, +y is the roof normal. Real ribbed section (pan + round cover tile every
 * 27 cm) so the eave edge has the scalloped silhouette; round end-caps on the eave.
 */
export function tileField(
  b: Builder,
  x0: number,
  x1: number,
  len: number,
  o: { flat?: boolean; caps?: boolean; color?: THREE.Color; edge?: boolean; gloss?: number } = {},
) {
  const P = 0.27;
  const col = o.color ?? PAL.tile;
  b.color(col).props(o.gloss ?? 0.9, 0, 1, 0);
  if (o.flat) {
    b.quad('tile', V3(x0, 0.02, 0), V3(x0, 0.02, len), V3(x1, 0.02, len), V3(x1, 0.02, 0), { sub: 0, swap: true });
    return;
  }
  const n = Math.max(1, Math.round((x1 - x0) / P));
  const p = (x1 - x0) / n;
  const sec: [number, number][] = [[x0, 0]];
  const ribs: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = x0 + i * p;
    sec.push([s + p * 0.6, 0], [s + p * 0.7, 0.042], [s + p * 0.9, 0.042], [s + p, 0]);
    ribs.push(s + p * 0.8);
  }
  b.ribbon('tile', sec, 0, len);
  if (o.edge !== false) {
    // thickness of the eave course
    b.color(col, 0.7);
    b.quad('tile', V3(x0, -0.035, len), V3(x1, -0.035, len), V3(x1, 0.004, len), V3(x0, 0.004, len), { sub: 0 });
  }
  if (o.caps !== false) {
    b.color(col, 0.92);
    for (const rx of ribs) b.tube('tile', V3(rx, 0.006, len - 0.05), V3(rx, 0.006, len + 0.012), 0.052, 0.052, 6, true);
  }
}

/** rafters + sheathing board under an eave, in the same frame as tileField. z from za..zb */
export function eaveUnderside(b: Builder, x0: number, x1: number, za: number, zb: number, color: THREE.Color, o: { rafters?: boolean; ao?: number; spacing?: number } = {}) {
  const ao = o.ao ?? 0.55;
  b.color(color, 0.85).props(0.15, 0, ao, 0);
  // board (faces down)
  b.quad('wood', V3(x0, -0.03, za), V3(x1, -0.03, za), V3(x1, -0.03, zb), V3(x0, -0.03, zb), { ao: [0.6, 0.6, 1, 1] });
  // fascia
  b.color(color, 0.9).props(0.3, 0, 0.9, 0);
  b.quad('wood', V3(x0, -0.1, zb), V3(x1, -0.1, zb), V3(x1, -0.03, zb), V3(x0, -0.03, zb), { sub: 0 });
  if (o.rafters !== false) {
    const sp = o.spacing ?? 0.303;
    const n = Math.max(2, Math.round((x1 - x0) / sp));
    b.color(color, 1.0).props(0.2, 0, ao + 0.15, 0);
    for (let i = 0; i <= n; i++) {
      const x = x0 + 0.03 + ((x1 - x0 - 0.06) * i) / n;
      b.box('wood', x - 0.022, -0.095, za, x + 0.022, -0.03, zb - 0.02, { faces: 'xXyZ', sub: 0, grain: 'z' });
    }
  }
}

// ------------------------------------------------------------------ lanterns & signs

export interface LanternOpts {
  r?: number;
  h?: number;
  cell?: string;
  emit?: number;
  /** emit a baked lamp */
  lamp?: number;
  lampRadius?: number;
  /** hanging cord length above the lantern */
  cord?: number;
  detail?: boolean;
}

/** Paper chōchin hanging at (x, y, z) = top of its body. Returns the world position of its centre. */
export function chochin(b: Builder, atlas: SignAtlas, x: number, y: number, z: number, o: LanternOpts = {}) {
  const r = o.r ?? 0.14;
  const h = o.h ?? 0.36;
  const rc = atlas.rect(o.cell ?? 'lan-plain');
  // u runs with the lathe angle, which is right→left seen from outside: mirror so lettering reads
  const cell: [number, number, number, number] = [rc[2], rc[1], rc[0], rc[3]];
  const emit = o.emit ?? 3.2;
  const prof: [number, number][] = [];
  const n = 7;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (t - 0.5) * Math.PI * 0.86;
    prof.push([r * (0.42 + 0.58 * Math.cos(a)), -h + t * h]);
  }
  b.push().translate(x, y, z);
  b.color(0xffffff).props(0, emit, 1, 0).exts(0.05, 0.55, 0, 0);
  // two halves so the lettering reads from both sides
  b.lathe('sign', prof, 6, { uvRect: cell, arc: Math.PI, arc0: -Math.PI });
  b.lathe('sign', prof, 6, { uvRect: cell, arc: Math.PI, arc0: 0 });
  // black lacquer rings
  b.color(PAL.black).props(0.5, 0, 1, 0).exts();
  b.tube('matte', V3(0, 0, 0), V3(0, 0.035, 0), r * 0.46, r * 0.4, 8, true);
  b.tube('matte', V3(0, -h - 0.03, 0), V3(0, -h, 0), r * 0.4, r * 0.46, 8, true);
  if (o.cord) b.tube('matte', V3(0, 0.035, 0), V3(0, 0.035 + o.cord, 0), 0.004, 0.004, 3);
  const c = V3(0, -h / 2, 0).applyMatrix4(b.m);
  if (o.lamp) b.lamp(0, -h / 2, 0, new THREE.Color(1.0, 0.58, 0.27), o.lamp, o.lampRadius ?? 4.5, 0.35);
  b.pop();
  return c;
}

/** Floor-standing box lantern sign (oki-andon). Origin at ground centre. */
export function okiAndon(b: Builder, atlas: SignAtlas, cell: string, o: { w?: number; h?: number; emit?: number; lamp?: number } = {}) {
  const w = o.w ?? 0.3;
  const h = o.h ?? 0.72;
  const hw = w / 2;
  const leg = 0.1;
  const rc = atlas.rect(cell);
  b.color(PAL.woodBlack).props(0.4, 0, 1, 0).exts();
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) b.cbox('wood', sx * hw, (h + leg) / 2, sz * hw, 0.03, h + leg, 0.03, { sub: 0 });
  b.cbox('wood', 0, leg + 0.012, 0, w + 0.03, 0.025, w + 0.03, { sub: 0 });
  b.cbox('wood', 0, h + leg, 0, w + 0.07, 0.03, w + 0.07, { sub: 0 });
  b.color(0xffffff).props(0, o.emit ?? 2.4, 1, 0).exts(0.05, 0, 0, 0);
  const y0 = leg + 0.03;
  const y1 = h + leg - 0.015;
  const k = hw - 0.012;
  b.quad('sign', V3(-k, y0, k), V3(k, y0, k), V3(k, y1, k), V3(-k, y1, k), { uv: rc, sub: 0 });
  b.quad('sign', V3(k, y0, -k), V3(-k, y0, -k), V3(-k, y1, -k), V3(k, y1, -k), { uv: rc, sub: 0 });
  b.quad('sign', V3(k, y0, k), V3(k, y0, -k), V3(k, y1, -k), V3(k, y1, k), { uv: rc, sub: 0 });
  b.quad('sign', V3(-k, y0, -k), V3(-k, y0, k), V3(-k, y1, k), V3(-k, y1, -k), { uv: rc, sub: 0 });
  if (o.lamp) b.lamp(0, h * 0.6, 0, new THREE.Color(1.0, 0.6, 0.3), o.lamp, 3.6, 0.5);
}

/**
 * Noren curtain hanging from a rod. Origin = rod centre; cloth hangs in the local XY plane facing +z.
 * Panels sway (aExt.w grows toward the hem).
 */
export function noren(b: Builder, atlas: SignAtlas, cell: string, w: number, h: number, panels = 3, o: { tint?: number; lit?: number; seed?: number } = {}) {
  const rc = atlas.rect(cell);
  b.color(PAL.bambooOld).props(0.3, 0, 1, 0).exts();
  b.tube('bamboo', V3(-w / 2 - 0.06, 0, 0), V3(w / 2 + 0.06, 0, 0), 0.014, 0.014, 5, true);
  const tint = o.tint ?? 1;
  b.color(0xffffff, tint).props(0.1, 0, 1, o.lit ?? 0.6);
  const pw = w / panels;
  const gap = 0.012;
  const slit = 0.3; // top part is joined
  for (let i = 0; i < panels; i++) {
    const x0 = -w / 2 + i * pw + (i ? gap : 0);
    const x1 = -w / 2 + (i + 1) * pw - (i < panels - 1 ? gap : 0);
    const u0 = rc[0] + ((rc[2] - rc[0]) * (x0 + w / 2)) / w;
    const u1 = rc[0] + ((rc[2] - rc[0]) * (x1 + w / 2)) / w;
    const ph = ((o.seed ?? 0) * 0.37 + i * 0.23) % 1;
    b.exts(0, 0, ph, 0);
    const ny = 4;
    for (let j = 0; j < ny; j++) {
      const t0 = j / ny;
      const t1 = (j + 1) / ny;
      const ya = -0.02 - h * t0;
      const yb = -0.02 - h * t1;
      const wa = Math.max(0, t0 - slit * 0.3) ** 1.3;
      const wb = Math.max(0, t1 - slit * 0.3) ** 1.3;
      const va = rc[3] - (rc[3] - rc[1]) * t0;
      const vb = rc[3] - (rc[3] - rc[1]) * t1;
      b.quad('sign', V3(x0, yb, 0.012), V3(x1, yb, 0.012), V3(x1, ya, 0.012), V3(x0, ya, 0.012), { uv: [u0, vb, u1, va], sub: 0, w: [wb, wb, wa, wa] });
    }
  }
  b.exts();
}

/** Wooden sign board with lettering on both faces. Origin = centre. Faces ±z. */
export function signBoard(b: Builder, atlas: SignAtlas, cell: string, w: number, h: number, o: { emit?: number; thick?: number } = {}) {
  const rc = atlas.rect(cell);
  const t = (o.thick ?? 0.03) / 2;
  b.color(PAL.woodBlack).props(0.4, 0, 1, 0).exts();
  b.cbox('wood', 0, 0, 0, w + 0.02, h + 0.02, t * 2 - 0.004, { sub: 0, faces: 'xXyY' });
  b.color(0xffffff).props(0.3, o.emit ?? 0, 1, 0).exts(0.2, 0, 0, 0);
  b.quad('sign', V3(-w / 2, -h / 2, t), V3(w / 2, -h / 2, t), V3(w / 2, h / 2, t), V3(-w / 2, h / 2, t), { uv: rc, sub: 0 });
  b.quad('sign', V3(w / 2, -h / 2, -t), V3(-w / 2, -h / 2, -t), V3(-w / 2, h / 2, -t), V3(w / 2, h / 2, -t), { uv: rc, sub: 0 });
  b.exts();
}

// ------------------------------------------------------------------ small true things

/** Potted plant. Origin at ground. */
export function plantPot(b: Builder, r: () => number, o: { kind?: 'bush' | 'bamboo' | 'fern'; s?: number } = {}) {
  const s = o.s ?? 1;
  const pr = 0.13 * s;
  const ph = 0.22 * s;
  const glaze = r() > 0.5 ? lin('#3a4350') : lin('#5a4334');
  b.color(glaze).props(0.8, 0, 1, 0).exts();
  b.lathe('stone', [[pr * 0.7, 0], [pr, ph * 0.75], [pr * 0.95, ph], [pr * 0.8, ph]], 8);
  b.color(lin('#1a140f')).props(0.1, 0, 0.6, 0);
  b.tube('matte', V3(0, ph - 0.02, 0), V3(0, ph - 0.015, 0), pr * 0.8, pr * 0.8, 8, true);
  const kind = o.kind ?? (r() > 0.6 ? 'fern' : 'bush');
  const leafBase = [PAL.leaf, PAL.moss, lin('#2e4a26'), lin('#4a5a24')][Math.floor(r() * 4)];
  if (kind === 'bush') {
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = r() * 6.28;
      const rad = r() * 0.16 * s;
      const y = ph + 0.05 + r() * 0.34 * s;
      const sz = (0.07 + r() * 0.07) * s;
      b.color(leafBase, 0.7 + r() * 0.7).props(0.5, 0, 0.6 + 0.4 * (y - ph) * 2, 0.6).exts(0, 0, r(), 0.35);
      b.push().translate(Math.cos(a) * rad, y, Math.sin(a) * rad).rotateY(r() * 6.28).rotateX((r() - 0.5) * 1.6);
      b.quad('foliage', V3(-sz, -sz * 0.6, 0), V3(sz, -sz * 0.6, 0), V3(sz * 0.7, sz, 0), V3(-sz * 0.7, sz, 0), { sub: 0 });
      b.pop();
    }
  } else if (kind === 'fern') {
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + r();
      const len = (0.28 + r() * 0.22) * s;
      b.color(leafBase, 0.7 + r() * 0.6).props(0.5, 0, 0.8, 0.6).exts(0, 0, r(), 0.5);
      b.push().translate(0, ph, 0).rotateY(a).rotateZ(0.5 + r() * 0.5);
      b.quad('foliage', V3(0, -0.035 * s, 0), V3(len * 0.5, -0.05 * s, 0.02), V3(len, 0, 0), V3(len * 0.5, 0.05 * s, -0.02), { sub: 0, w: [0, 0.5, 1, 0.5] });
      b.pop();
    }
  } else {
    // a few bamboo canes
    for (let i = 0; i < 4; i++) {
      const x = (r() - 0.5) * 0.12;
      const z = (r() - 0.5) * 0.12;
      const h = (1.2 + r() * 0.7) * s;
      b.color(PAL.bambooGreen, 0.8 + r() * 0.4).props(0.6, 0, 1, 0).exts(0.03, 0.22, 0, 0);
      b.tube('bamboo', V3(x, ph, z), V3(x + (r() - 0.5) * 0.15, ph + h, z + (r() - 0.5) * 0.15), 0.011, 0.007, 5);
      for (let k = 0; k < 7; k++) {
        const y = ph + h * (0.45 + r() * 0.55);
        const sz = 0.1 + r() * 0.08;
        b.color(PAL.leaf, 0.8 + r() * 0.8).props(0.5, 0, 1, 0.7).exts(0, 0, r(), 0.6);
        b.push().translate(x, y, z).rotateY(r() * 6.28).rotateZ(-0.4 - r() * 0.6);
        b.quad('foliage', V3(0, -0.012, 0), V3(sz, -0.02, 0), V3(sz * 1.6, 0, 0), V3(sz, 0.02, 0), { sub: 0, w: [0.3, 0.6, 1, 0.6] });
        b.pop();
      }
    }
  }
  b.exts().props(0.3, 0, 1, 0);
}

/** Bicycle leaning slightly. Origin at ground between the wheels, length along x. */
export function bicycle(b: Builder, frame = lin('#20262b')) {
  const R = 0.33;
  const wb = 0.52;
  const ring = (cx: number) => {
    b.color(PAL.black).props(0.3, 0, 1, 0).exts();
    const n = 14;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * 6.2832;
      const a1 = ((i + 1) / n) * 6.2832;
      b.tube('matte', V3(cx + Math.cos(a0) * R, R + Math.sin(a0) * R, 0), V3(cx + Math.cos(a1) * R, R + Math.sin(a1) * R, 0), 0.017, 0.017, 4);
    }
    b.color(lin('#8a8d90')).props(0.9, 0, 1, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      b.tube('matte', V3(cx + Math.cos(a) * R * 0.95, R + Math.sin(a) * R * 0.95, 0), V3(cx - Math.cos(a) * R * 0.95, R - Math.sin(a) * R * 0.95, 0), 0.003, 0.003, 3);
    }
    // mudguard
    b.color(frame).props(0.7, 0, 1, 0);
    for (let i = 0; i < 6; i++) {
      const a0 = 0.5 + (i / 6) * 2.2;
      const a1 = 0.5 + ((i + 1) / 6) * 2.2;
      b.tube('matte', V3(cx + Math.cos(a0) * (R + 0.03), R + Math.sin(a0) * (R + 0.03), 0), V3(cx + Math.cos(a1) * (R + 0.03), R + Math.sin(a1) * (R + 0.03), 0), 0.022, 0.022, 4);
    }
  };
  ring(-wb);
  ring(wb);
  b.color(frame).props(0.8, 0, 1, 0).exts();
  const T = (x0: number, y0: number, x1: number, y1: number, rr = 0.014) => b.tube('matte', V3(x0, y0, 0), V3(x1, y1, 0), rr, rr, 5);
  const bb = [-0.08, 0.3] as const; // bottom bracket
  const seat = [-0.2, 0.78] as const;
  const head = [0.34, 0.8] as const;
  T(bb[0], bb[1], seat[0], seat[1]);
  T(seat[0], seat[1] - 0.12, head[0], head[1] - 0.05);
  T(bb[0], bb[1], head[0], head[1] - 0.12);
  T(bb[0], bb[1], -wb, R);
  T(seat[0], seat[1] - 0.14, -wb, R, 0.01);
  T(head[0], head[1], wb, R, 0.013);
  T(head[0], head[1], head[0] - 0.03, head[1] + 0.16);
  // handlebar
  b.tube('matte', V3(head[0] - 0.03, head[1] + 0.16, -0.24), V3(head[0] - 0.03, head[1] + 0.16, 0.24), 0.011, 0.011, 5);
  // saddle
  b.color(PAL.black).props(0.4, 0, 1, 0);
  b.cbox('matte', seat[0] - 0.02, seat[1] + 0.04, 0, 0.24, 0.05, 0.13, { sub: 0 });
  T(seat[0], seat[1], seat[0], seat[1] + 0.04, 0.01);
  // front basket
  b.color(lin('#5a5550')).props(0.4, 0, 1, 0);
  b.box('matte', head[0] + 0.06, head[1] - 0.12, -0.16, head[0] + 0.36, head[1] + 0.1, 0.16, { faces: 'xXyzZ', sub: 0 });
  // kickstand
  b.color(lin('#777')).props(0.8, 0, 1, 0);
  b.tube('matte', V3(-wb + 0.05, R, 0.05), V3(-wb + 0.12, 0.02, 0.14), 0.008, 0.008, 4);
}

/** Old cylindrical Japanese post box (vermilion). Origin at ground. */
export function postBox(b: Builder) {
  b.color(PAL.vermilion, 0.85).props(0.9, 0, 1, 0).exts();
  b.lathe(
    'matte',
    [
      [0.21, 0],
      [0.21, 0.06],
      [0.18, 0.1],
      [0.18, 0.98],
      [0.2, 1.0],
      [0.2, 1.06],
      [0.23, 1.08],
      [0.23, 1.12],
      [0.17, 1.2],
      [0.05, 1.26],
      [0.0, 1.265],
    ],
    12,
  );
  // slot hood
  b.cbox('matte', 0, 0.86, 0.17, 0.2, 0.05, 0.08, { sub: 0 });
  b.color(PAL.black).props(0.2, 0, 1, 0);
  b.cbox('matte', 0, 0.83, 0.185, 0.16, 0.018, 0.02, { sub: 0 });
  // collection plate
  b.color(lin('#d8d0c0')).props(0.3, 0, 1, 0);
  b.cbox('matte', 0, 0.6, 0.182, 0.12, 0.16, 0.006, { sub: 0, faces: 'Z' });
}

/** Stone way-marker with engraved characters. Origin at ground. */
export function stoneMarker(b: Builder, atlas: SignAtlas, h = 1.0) {
  b.color(PAL.stone, 0.9).props(0.5, 0, 1, 0.5).exts();
  b.box('stone', -0.09, 0, -0.09, 0.09, h, 0.09, { sub: 0, ao: [0.6, 1] });
  b.box('stone', -0.14, -0.1, -0.14, 0.14, 0.06, 0.14, { sub: 0 });
  const rc = atlas.rect('sign-stone');
  b.color(0xffffff, 0.8).props(0.4, 0, 1, 0).exts(0.2, 0, 0, 0);
  b.quad('sign', V3(-0.07, 0.14, 0.092), V3(0.07, 0.14, 0.092), V3(0.07, h - 0.06, 0.092), V3(-0.07, h - 0.06, 0.092), { uv: rc, sub: 0 });
  b.exts();
}

/** Concrete utility pole with cross-arms and a transformer. Origin at ground. Returns wire attach points (world). */
export function utilityPole(b: Builder, h = 9.5, o: { transformer?: boolean; lamp?: boolean; arms?: number } = {}): THREE.Vector3[] {
  b.color(lin('#6d6a64')).props(0.5, 0, 1, 0).exts();
  b.tube('stone', V3(0, -0.3, 0), V3(0, h, 0), 0.15, 0.09, 8, true);
  // step bolts
  b.color(lin('#3b3b3b')).props(0.6, 0, 1, 0);
  for (let y = 2.2; y < h - 1.5; y += 0.55) b.tube('matte', V3(0, y, 0), V3((Math.round(y / 0.55) % 2 ? 1 : -1) * 0.24, y, 0), 0.008, 0.008, 3);
  const pts: THREE.Vector3[] = [];
  const arms = o.arms ?? 2;
  for (let i = 0; i < arms; i++) {
    const y = h - 0.35 - i * 0.75;
    b.color(lin('#4a4a48')).props(0.5, 0, 1, 0);
    b.cbox('matte', 0, y, 0.1, 1.5 - i * 0.2, 0.07, 0.07, { sub: 0 });
    for (const sx of [-0.62 + i * 0.1, -0.2, 0.2, 0.62 - i * 0.1]) {
      b.color(lin('#b9b6ac')).props(0.8, 0, 1, 0);
      b.tube('matte', V3(sx, y + 0.03, 0.1), V3(sx, y + 0.17, 0.1), 0.03, 0.022, 6, true);
      pts.push(V3(sx, y + 0.17, 0.1).applyMatrix4(b.m));
    }
  }
  if (o.transformer !== false) {
    b.color(lin('#6a6e70')).props(0.7, 0, 1, 0);
    b.tube('matte', V3(0.02, h - 2.6, 0.3), V3(0.02, h - 1.85, 0.3), 0.22, 0.22, 10, true);
    b.cbox('matte', 0, h - 2.7, 0.15, 0.5, 0.06, 0.4, { sub: 0 });
  }
  // lower telecom bundle attach
  pts.push(V3(0.0, h - 3.3, 0.12).applyMatrix4(b.m));
  pts.push(V3(0.0, h - 3.6, 0.12).applyMatrix4(b.m));
  if (o.lamp) {
    // small street lamp on an arm
    b.color(lin('#3a3a3a')).props(0.6, 0, 1, 0);
    b.tube('matte', V3(0, 4.6, 0), V3(0, 4.75, 0.75), 0.02, 0.02, 5);
    b.cbox('matte', 0, 4.74, 0.86, 0.16, 0.05, 0.34, { sub: 0 });
    b.color(PAL.paper).props(0, 5.0, 1, 0).exts(0.0, 0, 0, 0);
    b.cbox('paper', 0, 4.705, 0.86, 0.12, 0.02, 0.28, { sub: 0, faces: 'y' });
    b.exts();
    b.lamp(0, 4.5, 0.86, new THREE.Color(1.0, 0.62, 0.32), 1.5, 9, 0.2);
  }
  return pts;
}

/** A small Jizō statue with a red bib on a stone base. Origin at ground. ~0.62 m tall. */
export function jizo(b: Builder) {
  b.color(PAL.stone, 0.75).props(0.5, 0, 1, 0.7).exts();
  b.box('stone', -0.2, 0, -0.16, 0.2, 0.12, 0.16, { sub: 0 });
  b.box('stone', -0.15, 0.12, -0.12, 0.15, 0.18, 0.12, { sub: 0 });
  // robe body
  b.color(PAL.stone, 0.85).props(0.5, 0, 1, 0.35);
  b.push().translate(0, 0.18, 0);
  b.lathe(
    'stone',
    [
      [0.105, 0],
      [0.11, 0.06],
      [0.1, 0.18],
      [0.085, 0.26],
      [0.06, 0.305],
      [0.035, 0.32],
    ],
    10,
    { sz: 0.8 },
  );
  b.ball('stone', 0, 0.385, 0.005, 0.066, 0.074, 0.068, 10, 6);
  // folded hands
  b.ball('stone', 0, 0.2, 0.075, 0.03, 0.035, 0.02, 6, 4);
  // red bib
  b.color(PAL.vermilion, 0.9).props(0.1, 0, 1, 0).exts();
  b.lathe(
    'matte',
    [
      [0.092, 0.14],
      [0.094, 0.2],
      [0.085, 0.27],
      [0.058, 0.312],
    ],
    8,
    { sz: 0.82, arc: Math.PI * 1.05, arc0: -0.08 },
  );
  b.pop();
}

/** Wooden bench (shōgi) with optional vermilion felt. Origin at ground centre, long side along x. */
export function shogiBench(b: Builder, len = 1.5, felt = true) {
  b.color(PAL.woodMid).props(0.4, 0, 1, 0).exts();
  b.box('wood', -len / 2, 0.36, -0.21, len / 2, 0.4, 0.21, { sub: 0.8, grain: 'x' });
  for (const sx of [-1, 1]) {
    const x = sx * (len / 2 - 0.12);
    b.box('wood', x - 0.025, 0, -0.19, x + 0.025, 0.36, -0.14, { sub: 0 });
    b.box('wood', x - 0.025, 0, 0.14, x + 0.025, 0.36, 0.19, { sub: 0 });
    b.box('wood', x - 0.02, 0.12, -0.19, x + 0.02, 0.16, 0.19, { sub: 0, grain: 'z' });
  }
  if (felt) {
    b.color(PAL.vermilion, 0.9).props(0.05, 0, 1, 0);
    b.box('matte', -len / 2 - 0.01, 0.4, -0.22, len / 2 + 0.01, 0.412, 0.22, { sub: 0.8, faces: 'xXYzZ' });
    b.box('matte', -len / 2 - 0.012, 0.22, 0.22, len / 2 + 0.012, 0.41, 0.225, { sub: 0.8, faces: 'Z' });
  }
}

/** Closed paper umbrella (wagasa) leaning; origin at tip on the ground, pointing up along local y. */
export function foldedUmbrella(b: Builder, color: THREE.Color = PAL.vermilion, len = 0.9) {
  b.color(color, 0.8).props(0.3, 0, 1, 0).exts();
  b.tube('matte', V3(0, 0.04, 0), V3(0, len * 0.72, 0), 0.016, 0.034, 7, true);
  b.color(PAL.bambooOld).props(0.4, 0, 1, 0);
  b.tube('matte', V3(0, 0, 0), V3(0, 0.05, 0), 0.006, 0.012, 5);
  b.tube('matte', V3(0, len * 0.72, 0), V3(0, len, 0), 0.01, 0.01, 5, true);
}

/**
 * Open umbrella canopy (shallow cone with scalloped ribs). Origin = top centre; opens downward.
 */
export function openUmbrella(b: Builder, r = 0.55, color: THREE.Color = PAL.indigo, kind = 'matte2') {
  b.color(color).props(0.6, 0, 1, 0).exts();
  b.lathe(
    kind,
    [
      [r, -r * 0.34],
      [r * 0.72, -r * 0.17],
      [r * 0.38, -r * 0.06],
      [0.0, 0],
    ],
    10,
  );
  b.color(PAL.black).props(0.3, 0, 1, 0);
  b.tube('matte', V3(0, 0.03, 0), V3(0, -r * 1.25, 0), 0.007, 0.007, 4);
}

/** Catenary helper: returns points of a sagging wire between a and b. */
export function wirePoints(a: THREE.Vector3, bb: THREE.Vector3, sag: number, n = 8): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = a.clone().lerp(bb, t);
    p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
  }
  return pts;
}

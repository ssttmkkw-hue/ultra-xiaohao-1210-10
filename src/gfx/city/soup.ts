import * as THREE from 'three';
import { clamp } from '@/core/math';

/** Surface kinds understood by the city shader (gfx/city/materials.ts). */
export const M = { plain: 0, plaster: 1, ashlar: 2, brick: 3, paving: 4, zinc: 5, tile: 6, wood: 7, metal: 8, setts: 9, far: 10, bark: 11 } as const;
export type RGB = [number, number, number];
export type V3 = [number, number, number];

const cache = new Map<number, RGB>();
/** sRGB hex → linear triple */
export function rgb(hex: number, k = 1): RGB {
  let c = cache.get(hex);
  if (!c) cache.set(hex, (c = new THREE.Color(hex).toArray() as RGB));
  return k === 1 ? c : [c[0] * k, c[1] * k, c[2] * k];
}

/** Pane kinds understood by the glass shader. */
export const G = { french: 0, shop: 1, leaded: 2, void: 3, lamp: 4, casement: 5 } as const;

/**
 * Triangle soup in a movable local frame: x along the wall (to the right for someone looking
 * at it), y up, z out of the wall. A whole street ends up in one draw call.
 */
export class Soup {
  private p: number[] = [];
  private n: number[] = [];
  private c: number[] = [];
  private k: number[] = [];
  private uv: number[] = [];
  private w: number[] = [];
  private i: number[] = [];
  private ox = 0; private oy = 0; private oz = 0; private cs = 1; private sn = 0;
  mat: number = M.plain;

  constructor(private panes = false) {}

  /** Put the local frame at a world position; ry turns local +z (outward) from world +z toward +x. */
  at(x: number, y: number, z: number, ry = 0) {
    this.ox = x; this.oy = y; this.oz = z;
    this.cs = Math.cos(ry); this.sn = Math.sin(ry);
    return this;
  }

  world(x: number, y: number, z: number): V3 {
    return [this.ox + x * this.cs + z * this.sn, this.oy + y, this.oz - x * this.sn + z * this.cs];
  }

  private vert(v: V3, n: V3, c: RGB, ao: number) {
    const q = this.world(v[0], v[1], v[2]);
    this.p.push(q[0], q[1], q[2]);
    this.n.push(n[0] * this.cs + n[2] * this.sn, n[1], -n[0] * this.sn + n[2] * this.cs);
    this.c.push(c[0], c[1], c[2]);
    this.k.push(this.mat, ao);
    return this.p.length / 3 - 1;
  }

  /** counter-clockwise quad; ao per corner darkens ambient light only */
  quad(a: V3, b: V3, c: V3, d: V3, col: RGB, ao: number | [number, number, number, number] = 1) {
    // from the diagonals, so quads collapsed to a triangle still get a normal
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - b[0], vy = d[1] - b[1], vz = d[2] - b[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9 && !this.panes) return this;
    const n: V3 = [(nx /= l), (ny /= l), (nz /= l)];
    const o = typeof ao === 'number' ? [ao, ao, ao, ao] : ao;
    const i = this.vert(a, n, col, o[0]);
    this.vert(b, n, col, o[1]); this.vert(c, n, col, o[2]); this.vert(d, n, col, o[3]);
    this.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  tri(a: V3, b: V3, c: V3, col: RGB, ao = 1) {
    return this.quad(a, b, c, c, col, ao);
  }

  /** wall panel in the plane z = w */
  panel(x0: number, x1: number, y0: number, y1: number, w: number, col: RGB, aoLo = 1, aoHi = 1) {
    if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return this;
    return this.quad([x0, y0, w], [x1, y0, w], [x1, y1, w], [x0, y1, w], col, [aoLo, aoLo, aoHi, aoHi]);
  }

  /** axis-aligned (in the local frame) box from min to max corner; `skip` faces: x X y Y z Z */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: RGB, skip = '', ao = 1) {
    const s = (f: string) => skip.includes(f);
    if (!s('Z')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], col, ao);
    if (!s('z')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], col, ao);
    if (!s('X')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], col, ao);
    if (!s('x')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], col, ao);
    if (!s('Y')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], col, ao);
    if (!s('y')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], col, ao * 0.55);
    return this;
  }

  /** moulding: an outline of [y, out] points (bottom → top) swept along x, with end caps left open */
  sweep(prof: [number, number][], x0: number, x1: number, y: number, w: number, col: RGB, caps = true) {
    for (let i = 0; i < prof.length - 1; i++) {
      const [ya, za] = prof[i], [yb, zb] = prof[i + 1];
      const down = yb - ya < Math.abs(zb - za) && zb > za;
      this.quad([x0, y + ya, w + za], [x1, y + ya, w + za], [x1, y + yb, w + zb], [x0, y + yb, w + zb], col, down ? 0.55 : 1);
    }
    if (caps) for (let i = 0; i < prof.length - 1; i++) {
      const [ya, za] = prof[i], [yb, zb] = prof[i + 1];
      this.quad([x0, y + ya, w], [x0, y + ya, w + za], [x0, y + yb, w + zb], [x0, y + yb, w], col);
      this.quad([x1, y + ya, w + za], [x1, y + ya, w], [x1, y + yb, w], [x1, y + yb, w + zb], col);
    }
    return this;
  }

  /** surface of revolution around the local vertical through (x, z); profile = [radius, y] bottom → top */
  lathe(prof: [number, number][], x: number, z: number, seg: number, col: RGB | ((i: number, j: number) => RGB), smooth = true, phase = 0) {
    for (let j = 0; j < prof.length - 1; j++) {
      const [r0, y0] = prof[j], [r1, y1] = prof[j + 1];
      const dl = Math.hypot(r1 - r0, y1 - y0) || 1;
      const nr = (y1 - y0) / dl, ny = (r0 - r1) / dl;
      for (let i = 0; i < seg; i++) {
        const a0 = phase + (i / seg) * Math.PI * 2, a1 = phase + ((i + 1) / seg) * Math.PI * 2, am = (a0 + a1) / 2;
        const c = typeof col === 'function' ? col(i, j) : col;
        const n0: V3 = smooth ? [Math.sin(a0) * nr, ny, Math.cos(a0) * nr] : [Math.sin(am) * nr, ny, Math.cos(am) * nr];
        const n1: V3 = smooth ? [Math.sin(a1) * nr, ny, Math.cos(a1) * nr] : n0;
        const k = this.vert([x + Math.sin(a0) * r0, y0, z + Math.cos(a0) * r0], n0, c, 1);
        this.vert([x + Math.sin(a1) * r0, y0, z + Math.cos(a1) * r0], n1, c, 1);
        this.vert([x + Math.sin(a1) * r1, y1, z + Math.cos(a1) * r1], n1, c, 1);
        this.vert([x + Math.sin(a0) * r1, y1, z + Math.cos(a0) * r1], n0, c, 1);
        this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
    return this;
  }

  /** square beam between two points (no end caps) */
  beam(a: V3, b: V3, t: number, col: RGB) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const s = (Math.abs(d.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).cross(d).normalize().multiplyScalar(t / 2);
    const u = d.clone().cross(s);
    const c = (p: V3, i: number): V3 => {
      const sx = i === 0 || i === 3 ? -1 : 1, sy = i < 2 ? -1 : 1;
      return [p[0] + s.x * sx + u.x * sy, p[1] + s.y * sx + u.y * sy, p[2] + s.z * sx + u.z * sy];
    };
    for (let i = 0; i < 4; i++) this.quad(c(a, i), c(a, (i + 1) % 4), c(b, (i + 1) % 4), c(b, i), col);
    return this;
  }

  /** append a finished vertex-coloured geometry (figures, limbs, …) in the local frame */
  add(g: THREE.BufferGeometry, x = 0, y = 0, z = 0, ry = 0) {
    const s = g.index ? g.toNonIndexed() : g;
    const P = s.attributes.position, N = s.attributes.normal, C = s.attributes.color;
    const c = Math.cos(ry), t = Math.sin(ry);
    for (let i = 0; i < P.count; i++) {
      const px = P.getX(i), pz = P.getZ(i), nx = N.getX(i), nz = N.getZ(i);
      this.vert([x + px * c + pz * t, y + P.getY(i), z - px * t + pz * c], [nx * c + nz * t, N.getY(i), -nx * t + nz * c], C ? [C.getX(i), C.getY(i), C.getZ(i)] : [1, 1, 1], 1);
      this.i.push(this.p.length / 3 - 1);
    }
    return this;
  }

  /* ── panes (glass, lamps, railings): carry a metric uv and four numbers ── */
  pane(x0: number, x1: number, y0: number, y1: number, w: number, kind: number, seed: number, col: RGB = [1, 1, 1]) {
    return this.paneQuad([x0, y0, w], [x1, y0, w], [x1, y1, w], [x0, y1, w], x1 - x0, y1 - y0, kind, seed, col);
  }
  paneQuad(a: V3, b: V3, c: V3, d: V3, W: number, H: number, kind: number, seed: number, col: RGB = [1, 1, 1]) {
    this.quad(a, b, c, d, col);
    this.uv.push(0, 0, W, 0, W, H, 0, H);
    for (let i = 0; i < 4; i++) this.w.push(W, H, seed, kind);
    return this;
  }

  get empty() {
    return !this.i.length;
  }

  geo() {
    const g = new THREE.BufferGeometry();
    const n = this.p.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    // normals / colours / ids in bytes: a street is a few MB instead of a few tens
    const N = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) N[i * 4 + j] = Math.round(this.n[i * 3 + j] * 127);
    g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true));
    const C = new Uint16Array(n * 4);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) C[i * 4 + j] = Math.round(clamp(this.c[i * 3 + j]) * 65535);
    g.setAttribute('color', new THREE.BufferAttribute(C, 4, true));
    if (this.panes) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
      g.setAttribute('aWin', new THREE.Float32BufferAttribute(this.w, 4));
    } else {
      const K = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { K[i * 4] = this.k[i * 2]; K[i * 4 + 1] = Math.round(clamp(this.k[i * 2 + 1]) * 255); }
      g.setAttribute('aMat', new THREE.BufferAttribute(K, 4, false));
    }
    g.setIndex(this.i);
    this.p = []; this.n = []; this.c = []; this.k = []; this.uv = []; this.w = []; this.i = [];
    return g;
  }
}

/** The three soups every building writes to. */
export interface Kit {
  s: Soup;
  g: Soup;
  iron: Soup;
}
export const makeKit = (): Kit => ({ s: new Soup(), g: new Soup(true), iron: new Soup(true) });
export function place(k: Kit, x: number, y: number, z: number, ry = 0) {
  k.s.at(x, y, z, ry); k.g.at(x, y, z, ry); k.iron.at(x, y, z, ry);
}

export type ArchKind = 'flat' | 'segment' | 'round' | 'ogee';
export interface Opening {
  /** centre along the wall, bottom, width, total height */
  x: number; y: number; w: number; h: number;
  arch?: ArchKind;
  reveal?: number;
  kind?: number;
  seed?: number;
  /** moulded surround: width, projection */
  trim?: [number, number];
  trimCol?: RGB;
  trimMat?: number;
  sill?: boolean;
  /** opened shutters: colour */
  shutters?: RGB | null;
  frame?: RGB;
}

/** top edge of an opening, left → right */
export function archCurve(o: Opening): [number, number][] {
  const x0 = o.x - o.w / 2, x1 = o.x + o.w / 2, top = o.y + o.h, R = o.w / 2;
  if (!o.arch || o.arch === 'flat') return [[x0, top], [x1, top]];
  const out: [number, number][] = [];
  const n = o.arch === 'segment' ? 6 : 12;
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = t * 2 - 1;
    let y = 0;
    if (o.arch === 'segment') y = top - 0.16 * o.w * u * u;
    else if (o.arch === 'round') y = top - R + Math.sqrt(Math.max(0, 1 - u * u)) * R;
    else {
      // ogee: convex haunches, then a concave sweep up to the point
      const a = 1 - Math.abs(u);
      const v = a < 0.6 ? Math.sqrt(1 - Math.pow(1 - a / 0.6, 2)) * 0.62 : 0.62 + 0.38 * Math.pow((a - 0.6) / 0.4, 1.9);
      y = top - R * 1.45 + v * R * 1.45;
    }
    out.push([x0 + t * o.w, y]);
  }
  return out;
}

/** An opening with depth: reveals, soffit, spandrel, glass, moulded surround, sill, shutters. The wall around it comes from `wallBand`. */
export function opening(k: Kit, o: Opening, wall: RGB, wallMat: number) {
  const { s, g } = k;
  const x0 = o.x - o.w / 2, x1 = o.x + o.w / 2, y1 = o.y + o.h, r = o.reveal ?? 0.24;
  const curve = archCurve(o);
  const tc = o.trimCol ?? wall;
  s.mat = o.trimMat ?? wallMat;
  const spring = curve[0][1];
  const rc: RGB = [tc[0] * 0.92, tc[1] * 0.92, tc[2] * 0.92];
  s.quad([x0, o.y, 0], [x0, o.y, -r], [x0, spring, -r], [x0, spring, 0], rc, [0.8, 0.45, 0.4, 0.75]);
  s.quad([x1, o.y, -r], [x1, o.y, 0], [x1, spring, 0], [x1, spring, -r], rc, [0.45, 0.8, 0.75, 0.4]);
  s.quad([x0, o.y, 0], [x1, o.y, 0], [x1, o.y, -r], [x0, o.y, -r], rc, 0.8);
  for (let i = 0; i < curve.length - 1; i++) {
    const [a, ya] = curve[i], [b, yb] = curve[i + 1];
    s.quad([a, ya, -r], [b, yb, -r], [b, yb, 0], [a, ya, 0], rc, 0.4);
    if (curve.length > 2) { s.mat = wallMat; s.quad([a, ya, 0], [b, yb, 0], [b, y1, 0], [a, y1, 0], wall, 0.92); s.mat = o.trimMat ?? wallMat; }
  }
  g.pane(x0, x1, o.y, y1, -r, o.kind ?? G.french, o.seed ?? 0, o.frame ?? [0.62, 0.6, 0.55]);
  if (o.trim) {
    const [tw, tp] = o.trim;
    // jambs + head follow the curve, offset outward
    const pts: [number, number][] = [[x0, o.y], ...curve, [x1, o.y]];
    const cx = o.x, off = pts.map(([x, y], i): [number, number] => {
      if (curve.length === 2) return [x < cx ? x - tw : x + tw, y >= y1 - 1e-6 ? y + tw : y];
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(pts.length - 1, i + 1)];
      let nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;
      if (i === 0 || i === pts.length - 1) { nx = i ? 1 : -1; ny = 0; }
      return [x + nx * tw, y + ny * tw * (o.arch === 'ogee' ? 1.25 : 1)];
    });
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], c = off[i + 1], d = off[i];
      s.quad([d[0], d[1], tp], [a[0], a[1], tp], [b[0], b[1], tp], [c[0], c[1], tp], tc);
      s.quad([d[0], d[1], 0], [d[0], d[1], tp], [c[0], c[1], tp], [c[0], c[1], 0], tc, 0.8);
      s.quad([a[0], a[1], tp], [a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], tp], tc, 0.7);
    }
  }
  if (o.sill) s.box(x0 - 0.12, o.y - 0.12, 0, x1 + 0.12, o.y, 0.14, tc, 'z');
  if (o.shutters) {
    // two leaves folded back against the wall
    const hw = o.w / 2, sh = o.h - (o.arch && o.arch !== 'flat' ? o.w * 0.12 : 0.02);
    s.mat = M.wood;
    for (const d of [-1, 1]) {
      const a = d < 0 ? x0 - 0.05 - hw : x1 + 0.05, b = a + hw;
      s.box(a, o.y + 0.02, 0.03, b, o.y + sh, 0.075, o.shutters, 'zy');
      // louvre field reads as a darker recessed panel
      const dk: RGB = [o.shutters[0] * 0.55, o.shutters[1] * 0.55, o.shutters[2] * 0.55];
      for (const [f0, f1] of [[0.06, 0.48], [0.54, 0.95]]) s.panel(a + 0.07, b - 0.07, o.y + sh * f0, o.y + sh * f1, 0.079, dk);
    }
  }
}

/** Fill the wall between y0 and y1 around openings that lie inside the band. */
export function wallBand(k: Kit, x0: number, x1: number, y0: number, y1: number, ops: Opening[], wall: RGB, mat: number, aoLo = 1, aoHi = 1) {
  const s = k.s;
  s.mat = mat;
  const list = [...ops].sort((a, b) => a.x - b.x);
  let x = x0;
  for (const o of list) {
    const a = o.x - o.w / 2, b = o.x + o.w / 2;
    s.panel(x, a, y0, y1, 0, wall, aoLo, aoHi);
    s.panel(a, b, y0, o.y, 0, wall, aoLo, aoLo);
    s.panel(a, b, o.y + o.h, y1, 0, wall, aoHi, aoHi);
    x = b;
  }
  s.panel(x, x1, y0, y1, 0, wall, aoLo, aoHi);
  for (const o of list) { opening(k, o, wall, mat); s.mat = mat; }
}

/** wrought-iron rail along x, standing at depth w, with short returns to the wall */
export function railing(k: Kit, x0: number, x1: number, y: number, h: number, w: number, kind = 0, col: RGB = [0.012, 0.013, 0.014], ret = 0) {
  k.iron.pane(x0, x1, y, y + h, w, kind, 0, col);
  if (ret > 0) {
    k.iron.paneQuad([x0, y, w - ret], [x0, y, w], [x0, y + h, w], [x0, y + h, w - ret], ret, h, kind, 0, col);
    k.iron.paneQuad([x1, y, w], [x1, y, w - ret], [x1, y + h, w - ret], [x1, y + h, w], ret, h, kind, 0, col);
  }
  k.s.mat = M.metal;
  k.s.box(x0, y + h - 0.035, w - 0.025, x1, y + h, w + 0.025, col, 'y');
}

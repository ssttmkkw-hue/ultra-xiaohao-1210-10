import * as THREE from 'three';
import { clamp, DEG, keyframes, lerp, rng, smoothstep } from '@/core/math';

/**
 * Senbon Torii — world layout.
 *
 * Everything in the scene is placed in *path space*: `s` = metres along the centre line of the
 * paved path (s = 0 is where the player starts, negative s is the approach behind them),
 * `u` = metres to the right of the centre line. The same parameterisation is baked into a
 * texture (see light.ts) so shaders can evaluate gate shadows / bounce light anywhere.
 */

/** half distance between the pillar axes of a gate */
export const W = 1.05;
/** pillar radius */
export const PR = 0.1;
/** top of the kasagi (for shadow casting) */
export const HTOP = 2.92;
/** underside of the nuki: above this the tunnel is "roof" */
export const HROOF = 2.28;
/** lateral offset of the second (left) tunnel of the split section */
export const D = 3.15;
export const S0 = -16;
export const S1 = 90;
/** split (double tunnel) section */
export const SPLIT: [number, number] = [4.6, 27.0];
export const STEP_H = 0.15;
export const EYE = 1.56;

const DS = 0.1;
const N = Math.round((S1 - S0) / DS) + 1;

// heading (deg, + = turning left) along s
const HEAD: [number, number][] = [
  [-16, -18], [-7, -7], [0, 0], [8, 0], [13, -7], [20, 5], [27, 22], [31, 30], [36, 25], [43, 7], [48, 2], [53.5, 0],
  [58, 9], [63, 21], [66, 24], [70, 42], [75, 66], [80, 76], [90, 84],
];
// slope dy/ds per interval start
const SLOPE: [number, number][] = [
  [-16, 0.11], [-0.6, 0], [4.9, 0.16], [26.6, 0.015], [31.4, 0.2], [43.4, 0], [53.9, 0.2], [62.2, 0], [65.9, 0.22],
  [74.2, 0.03], [80, 0.16],
];
// dense gate sections of the main path: [from, to, pitch]
export const SECTIONS: [number, number, number][] = [
  [4.6, 27.0, 0.4],
  [31.0, 43.9, 0.41],
  [53.6, 62.4, 0.43],
];

// cross-section of the hillside along s: [s, shoulderR, slopeR, wallR, shoulderL, slopeL]
const CROSS: [number, number, number, number, number, number][] = [
  [-16, 3.2, 0.3, 0.0, 4.0, -0.1],
  [2, 3.4, 0.32, 0.0, 6.5, -0.1],
  [6, 2.15, 0.36, 0.75, 5.6, -0.14],
  [26, 2.15, 0.36, 0.75, 5.6, -0.14],
  [28.5, 3.2, 0.36, 0.3, 4.6, -0.14],
  [32, 2.15, 0.42, 0.8, 2.3, -0.3],
  [43, 2.15, 0.42, 0.8, 2.3, -0.3],
  [45.5, 8.0, 0.55, 0.0, 4.8, -0.3],
  [52, 8.0, 0.55, 0.0, 4.8, -0.3],
  [54.5, 2.15, 0.42, 0.8, 2.3, -0.36],
  [61, 2.15, 0.42, 0.7, 2.3, -0.36],
  [63, 15.0, 0.4, 0.0, 2.6, -0.4],
  [65.2, 15.0, 0.4, 0.0, 2.6, -0.4],
  [67.5, 2.3, 0.45, 0.5, 2.4, -0.6],
  [73, 2.3, 0.45, 0.4, 3.0, -0.8],
  [76, 2.6, 0.45, 0.3, 7.0, -1.05],
  [80, 2.4, 0.45, 0.3, 6.0, -1.05],
  [84, 2.3, 0.45, 0.3, 2.6, -0.9],
  [90, 2.3, 0.45, 0.3, 2.6, -0.9],
];

export interface GateDef {
  s: number;
  /** lateral centre (0 = main tunnel, -D = second tunnel) */
  u0: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** overall scale */
  scale: number;
  /** 0 fresh vermilion … 1 sun-faded */
  fade: number;
  seed: number;
  /** 0 = tunnel gate, 1 = free-standing (large gates, mini votive torii) */
  kind: number;
  leanX: number;
  leanZ: number;
  /** 0..1 moss/damp amount */
  moss: number;
}

export interface LampDef {
  pos: THREE.Vector3;
  /** 0 stone lantern, 1 hanging lantern, 2 candle */
  type: number;
  power: number;
  heading: number;
}

export class Layout {
  readonly px = new Float32Array(N);
  readonly pz = new Float32Array(N);
  readonly th = new Float32Array(N);
  readonly py = new Float32Array(N);
  readonly gates: GateDef[] = [];
  readonly lamps: LampDef[] = [];
  /** s positions of risers */
  readonly risers: number[] = [];
  readonly bounds = { minX: 0, minZ: 0, maxX: 0, maxZ: 0 };

  constructor() {
    // heading: piecewise linear, then smoothed twice with a box filter
    let h = new Float32Array(N);
    for (let i = 0; i < N; i++) h[i] = keyframes(HEAD, S0 + i * DS) * DEG;
    h = box(box(h, 14), 14);
    this.th.set(h);
    // slope
    let sl = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const s = S0 + i * DS;
      let v = SLOPE[0][1];
      for (const [a, b] of SLOPE) if (s >= a) v = b;
      sl[i] = v;
    }
    sl = box(sl, 4);
    // integrate from s = 0
    const i0 = Math.round((0 - S0) / DS);
    this.px[i0] = 0;
    this.pz[i0] = 0;
    this.py[i0] = 0;
    for (let i = i0 + 1; i < N; i++) {
      const t = (this.th[i] + this.th[i - 1]) * 0.5;
      this.px[i] = this.px[i - 1] - Math.sin(t) * DS;
      this.pz[i] = this.pz[i - 1] - Math.cos(t) * DS;
      this.py[i] = this.py[i - 1] + (sl[i] + sl[i - 1]) * 0.5 * DS;
    }
    for (let i = i0 - 1; i >= 0; i--) {
      const t = (this.th[i] + this.th[i + 1]) * 0.5;
      this.px[i] = this.px[i + 1] + Math.sin(t) * DS;
      this.pz[i] = this.pz[i + 1] + Math.cos(t) * DS;
      this.py[i] = this.py[i + 1] - (sl[i] + sl[i + 1]) * 0.5 * DS;
    }
    // risers
    let prev = Math.round(this.py[0] / STEP_H);
    for (let i = 1; i < N; i++) {
      const q = Math.round(this.py[i] / STEP_H);
      if (q !== prev) {
        this.risers.push(S0 + (i - 0.5) * DS);
        prev = q;
      }
    }
    const b = this.bounds;
    b.minX = b.minZ = 1e9;
    b.maxX = b.maxZ = -1e9;
    for (let i = 0; i < N; i++) {
      b.minX = Math.min(b.minX, this.px[i]);
      b.maxX = Math.max(b.maxX, this.px[i]);
      b.minZ = Math.min(b.minZ, this.pz[i]);
      b.maxZ = Math.max(b.maxZ, this.pz[i]);
    }
    const pad = 16;
    b.minX -= pad;
    b.minZ -= pad;
    b.maxX += pad;
    b.maxZ += pad;
    this.makeGates();
    this.makeLamps();
  }

  private idx(s: number) {
    return clamp((s - S0) / DS, 0, N - 1.001);
  }
  private lerpArr(a: Float32Array, s: number) {
    const f = this.idx(s);
    const i = Math.floor(f);
    return lerp(a[i], a[i + 1], f - i);
  }
  heading(s: number) {
    return this.lerpArr(this.th, s);
  }
  /** smooth ground height of the path centre line */
  ySmooth(s: number) {
    return this.lerpArr(this.py, s);
  }
  /** stepped (stair) ground height */
  yStep(s: number) {
    const i = Math.round(this.idx(s));
    return Math.round(this.py[i] / STEP_H) * STEP_H;
  }
  /** world position of path-space point (y = stepped paving height + dy) */
  pos(s: number, u = 0, dy = 0, out = new THREE.Vector3(), smooth = false): THREE.Vector3 {
    const t = this.heading(s);
    const x = this.lerpArr(this.px, s);
    const z = this.lerpArr(this.pz, s);
    return out.set(x + Math.cos(t) * u, (smooth ? this.ySmooth(s) : this.yStep(s)) + dy, z - Math.sin(t) * u);
  }

  /** nearest point on the centre line → path coordinates */
  nearest(x: number, z: number, out = { s: 0, u: 0, d: 0 }) {
    const { px, pz } = this;
    let best = 0;
    let bd = 1e18;
    for (let i = 0; i < N; i += 10) {
      const dx = x - px[i];
      const dz = z - pz[i];
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    const a = Math.max(0, best - 10);
    const b = Math.min(N - 1, best + 10);
    for (let i = a; i <= b; i++) {
      const dx = x - px[i];
      const dz = z - pz[i];
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    // project on the two adjacent segments
    let bs = best;
    let bestD = bd;
    for (const j of [best - 1, best]) {
      if (j < 0 || j >= N - 1) continue;
      const ex = px[j + 1] - px[j];
      const ez = pz[j + 1] - pz[j];
      const t = clamp(((x - px[j]) * ex + (z - pz[j]) * ez) / (ex * ex + ez * ez));
      const qx = px[j] + ex * t;
      const qz = pz[j] + ez * t;
      const d = (x - qx) * (x - qx) + (z - qz) * (z - qz);
      if (d <= bestD) {
        bestD = d;
        bs = j + t;
      }
    }
    const i = Math.min(N - 2, Math.floor(bs));
    const f = bs - i;
    const t = lerp(this.th[i], this.th[i + 1], f);
    const cx = lerp(px[i], px[i + 1], f);
    const cz = lerp(pz[i], pz[i + 1], f);
    out.s = S0 + bs * DS;
    out.u = (x - cx) * Math.cos(t) - (z - cz) * Math.sin(t);
    out.d = Math.sqrt(bestD);
    return out;
  }

  /** hillside cross-section parameters at s */
  cross(s: number) {
    const k = CROSS;
    let i = 1;
    while (i < k.length - 1 && k[i][0] < s) i++;
    const a = k[i - 1];
    const b = k[i];
    const t = smoothstep(a[0], b[0], s);
    return {
      mR: lerp(a[1], b[1], t),
      aR: lerp(a[2], b[2], t),
      wallR: lerp(a[3], b[3], t),
      mL: lerp(a[4], b[4], t),
      aL: lerp(a[5], b[5], t),
    };
  }

  /** left edge of the paving at s (negative) */
  paveLeft(s: number) {
    const k = smoothstep(SPLIT[0] - 3.2, SPLIT[0] - 0.6, s) * (1 - smoothstep(SPLIT[1] + 0.4, SPLIT[1] + 2.6, s));
    return -1.72 - k * D;
  }

  /** right edge of the paving at s */
  paveRight(s: number) {
    return Math.max(1.72, Math.min(this.cross(s).mR + 0.08, 2.4));
  }

  /** terrain height relative to the path height for lateral offset u at s (no noise) */
  profile(s: number, u: number) {
    const c = this.cross(s);
    if (u >= 0) {
      const edge = Math.max(1.72, Math.min(c.mR + 0.08, 2.4));
      if (u < edge) return -0.3;
      // (a) open shoulder, then the slope
      const o = Math.max(0, u - c.mR);
      const open = (u < c.mR ? -0.3 + 0.3 * smoothstep(0, 0.35, u - edge) : 0) + c.aR * o + 0.02 * o * o * Math.min(1, c.aR * 2);
      // (b) retaining wall right beside the paving: the bank starts behind it
      const ow = u - (c.mR + 0.3);
      const walled = ow < 0 ? -0.3 : -0.3 + (c.wallR * 0.9 + 0.3) * smoothstep(0, 0.6, ow) + c.aR * ow + 0.02 * ow * ow * Math.min(1, c.aR * 2);
      return lerp(open, walled, smoothstep(0.12, 0.3, c.wallR));
    }
    const pl = this.paveLeft(s);
    const e = pl - u;
    if (e < 0) return -0.3;
    const m = Math.max(c.mL, -pl + 0.5);
    if (-u < m) return -0.3 + 0.3 * smoothstep(0, 0.35, e);
    const o = -u - m;
    return c.aL * o - 0.012 * o * o * Math.min(1.2, -c.aL * 2);
  }

  /** metres beyond the flat shoulder (0 on the path / pads) — used to fade terrain roughness in */
  beyond(s: number, u: number) {
    const c = this.cross(s);
    return u >= 0 ? Math.max(0, u - c.mR - 0.4) : Math.max(0, -u - Math.max(c.mL, -this.paveLeft(s) + 0.5));
  }

  /** smooth terrain height (inverse-distance blend of the local cross-sections) */
  terrain(x: number, z: number) {
    const { px, pz, th, py } = this;
    let sw = 0;
    let sh = 0;
    for (let i = 0; i < N; i += 10) {
      const dx = x - px[i];
      const dz = z - pz[i];
      const d2 = dx * dx + dz * dz;
      const w = 1 / Math.pow(d2 + 0.6, 4);
      const u = dx * Math.cos(th[i]) - dz * Math.sin(th[i]);
      const along = -dx * Math.sin(th[i]) - dz * Math.cos(th[i]);
      const s = S0 + i * DS;
      sh += w * (py[i] + this.profile(s + clamp(along, -0.5, 0.5), u) + clamp(along, -4, 4) * 0.02);
      sw += w;
    }
    return sh / sw;
  }

  // ------------------------------------------------------------------------------------------

  private pushGate(r: () => number, s: number, u0: number, kind: number, scale: number) {
    // keep pillars off the risers
    for (const rs of this.risers) {
      const d = s - rs;
      if (Math.abs(d) < 0.15) s = rs + (d >= 0 ? 0.16 : -0.16);
    }
    const p = this.pos(s, u0);
    const fadeBase = r();
    this.gates.push({
      s,
      u0,
      x: p.x,
      y: p.y,
      z: p.z,
      heading: this.heading(s) + (r() - 0.5) * 0.03,
      scale: scale * (0.965 + r() * 0.075),
      fade: Math.pow(fadeBase, 1.7) * 0.9 + (r() < 0.07 ? 0.3 : 0),
      seed: r(),
      kind,
      leanX: (r() - 0.5) * 0.022,
      leanZ: (r() - 0.5) * 0.03,
      moss: Math.pow(r(), 2.2),
    });
  }

  private makeGates() {
    const r = rng(7411);
    // dense tunnels
    for (const [a, b, pitch] of SECTIONS) {
      for (let s = a; s < b; ) {
        this.pushGate(r, s, 0, 0, 1);
        s += pitch * (0.93 + r() * 0.16);
      }
    }
    // second tunnel of the split
    for (let s = SPLIT[0] + 0.1; s < SPLIT[1] - 0.2; ) {
      this.pushGate(r, s, -D, 0, 1);
      s += 0.4 * (0.93 + r() * 0.16);
    }
    // thinning-out section
    let pitch = 0.62;
    for (let s = 65.9; s < 74.6; ) {
      this.pushGate(r, s, 0, 0, 1.02);
      s += pitch;
      pitch *= 1.24;
    }
    // a few larger gates further up, disappearing into the trees
    for (const s of [79.6, 82.4, 85.2, 88.2]) this.pushGate(r, s, 0, 1, 1.22);
    // big gates on the approach behind the start
    for (const s of [-3.6, -8.2, -13.0]) this.pushGate(r, s, 0, 1, 1.62);
  }

  private makeLamps() {
    const stone: [number, number, number][] = [
      // s, u, facing sign
      [2.9, 2.35, 1],
      [2.9, -D - 2.35, 1],
      [-6.0, 2.9, 1],
      [-6.0, -2.9, 1],
      [-11.5, 3.0, 1],
      [29.3, -2.75, 1],
      [45.3, 2.2, 1],
      [52.8, -2.3, 1],
      [64.3, 2.5, 1],
      [76.4, 2.5, 1],
    ];
    for (const [s, u] of stone) {
      const p = this.pos(s, u, 0, new THREE.Vector3(), true);
      p.y += this.profile(s, u) + 0.02;
      p.y = Math.max(p.y, this.ySmooth(s) - 0.05);
      this.lamps.push({ pos: p, type: 0, power: 1, heading: this.heading(s) });
    }
    const hang: [number, number, number][] = [
      [7.6, 0.74, 0],
      [12.4, -0.74, 0],
      [17.2, 0.74, 0],
      [22.0, -0.74, 0],
      [26.2, 0.74, 0],
      [9.8, -0.74, -D],
      [15.4, 0.74, -D],
      [21.0, -0.74, -D],
      [32.6, -0.74, 0],
      [37.2, 0.74, 0],
      [41.8, -0.74, 0],
      [55.4, 0.74, 0],
      [60.2, -0.74, 0],
      [68.3, 0.74, 0],
    ];
    for (const [s0, u, u0] of hang) {
      // hang from the nearest gate's nuki
      let g = this.gates[0];
      for (const q of this.gates) if (q.u0 === u0 && Math.abs(q.s - s0) < Math.abs(g.s - s0)) g = q;
      const p = this.pos(g.s, u0 + u, 0);
      p.y = g.y + 1.98 * g.scale;
      this.lamps.push({ pos: p, type: 1, power: 0.8, heading: g.heading });
    }
  }
}

function box(a: Float32Array, r: number) {
  const n = a.length;
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[clamp(i + k, 0, n - 1)];
    o[i] = s / (2 * r + 1);
  }
  return o;
}

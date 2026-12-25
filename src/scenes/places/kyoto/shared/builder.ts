import * as THREE from 'three';

/**
 * Geometry builder for the Kyoto scenes.
 *
 * Everything static is appended into a handful of "buckets" (one per surface kind →
 * one draw call each). All buckets share one vertex layout so the shader library in
 * materials.ts can light them consistently:
 *
 *   position, normal, uv   uv is in METRES (u runs along the grain for wood)
 *   aCol   vec3  linear albedo tint
 *   aProp  vec4  x gloss (wet sheen response) · y emissive strength · z ambient occlusion (1 = open) · w kind-specific
 *   aExt   vec4  kind-specific (lattice period / slat fraction / depth / glow, sway weights, …)
 *   aLamp  vec3  baked warm lamp irradiance (see bakeLamps)
 */

export interface Lamp {
  pos: THREE.Vector3;
  /** linear colour × intensity */
  color: THREE.Color;
  /** distance at which the light has fallen to nothing */
  radius: number;
  /** 0..1 how much surfaces facing away still receive (wrap) */
  wrap?: number;
  /** optional: only affects vertices inside this box (keeps interior lights inside) */
  box?: THREE.Box3;
}

class Bucket {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  prop: number[] = [];
  ext: number[] = [];
  idx: number[] = [];
  get count() {
    return this.pos.length / 3;
  }
}

export interface QuadOpts {
  /** explicit uv rectangle [u0, v0, u1, v1] instead of metres */
  uv?: [number, number, number, number];
  /** uv offset in metres (decorrelates repeated parts) */
  uvo?: [number, number];
  /** swap u/v (grain runs along the 0→3 edge) */
  swap?: boolean;
  /** max cell edge (m) — larger quads are tessellated so baked lamp light interpolates well. 0 = never */
  sub?: number;
  /** per-corner AO multipliers (p0..p3) */
  ao?: [number, number, number, number];
  /** per-corner aExt.w override (sway weights etc.) */
  w?: [number, number, number, number];
}

export interface BoxOpts {
  /** faces to emit, any of "xXyYzZ" (lower = min side). default all */
  faces?: string;
  /** axis the wood grain runs along */
  grain?: 'x' | 'y' | 'z';
  sub?: number;
  /** AO at bottom / top of the vertical faces */
  ao?: [number, number];
  uvo?: [number, number];
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _nm = new THREE.Matrix3();

export const lin = (hex: number | string) => new THREE.Color(hex); // sRGB hex → linear working space

export class Builder {
  readonly buckets = new Map<string, Bucket>();
  readonly lamps: Lamp[] = [];
  /** current transform */
  readonly m = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private flip = false;
  /** current vertex state */
  col: [number, number, number] = [1, 1, 1];
  prop: [number, number, number, number] = [0.3, 0, 1, 0];
  ext: [number, number, number, number] = [0, 0, 0, 0];
  /** default tessellation limit for quads (m) */
  sub = 1.1;
  /** suffix appended to bucket names (e.g. '~d' for detail-only buckets skipped in cheap reflections) */
  suffix = '';

  // ---------------------------------------------------------------- state

  push() {
    this.stack.push(this.m.clone());
    return this;
  }
  pop() {
    const m = this.stack.pop();
    if (m) this.m.copy(m);
    this.flip = this.m.determinant() < 0;
    return this;
  }
  translate(x: number, y: number, z: number) {
    this.m.multiply(new THREE.Matrix4().makeTranslation(x, y, z));
    return this;
  }
  rotateY(a: number) {
    this.m.multiply(new THREE.Matrix4().makeRotationY(a));
    return this;
  }
  rotateX(a: number) {
    this.m.multiply(new THREE.Matrix4().makeRotationX(a));
    return this;
  }
  rotateZ(a: number) {
    this.m.multiply(new THREE.Matrix4().makeRotationZ(a));
    return this;
  }
  scale(x: number, y = x, z = x) {
    this.m.multiply(new THREE.Matrix4().makeScale(x, y, z));
    this.flip = this.m.determinant() < 0;
    return this;
  }
  /** run fn inside a pushed transform */
  at(x: number, y: number, z: number, fn: () => void, rotY = 0) {
    this.push().translate(x, y, z);
    if (rotY) this.rotateY(rotY);
    fn();
    this.pop();
  }

  color(c: THREE.Color | number | string, mul = 1) {
    const k = c instanceof THREE.Color ? c : lin(c);
    this.col = [k.r * mul, k.g * mul, k.b * mul];
    return this;
  }
  /** gloss, emissive, ao, w */
  props(gloss: number, emit = 0, ao = 1, w = 0) {
    this.prop = [gloss, emit, ao, w];
    return this;
  }
  exts(a = 0, b = 0, c = 0, d = 0) {
    this.ext = [a, b, c, d];
    return this;
  }

  private bucket(kind: string) {
    const key = kind + this.suffix;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = new Bucket()));
    return b;
  }

  // ---------------------------------------------------------------- low level

  /** push one vertex (local space → current transform). Returns its index. */
  private vert(b: Bucket, p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, ao = 1, w?: number) {
    _v.copy(p).applyMatrix4(this.m);
    b.pos.push(_v.x, _v.y, _v.z);
    _n.copy(n).applyMatrix3(_nm).normalize();
    b.nor.push(_n.x, _n.y, _n.z);
    b.uv.push(u, v);
    b.col.push(this.col[0], this.col[1], this.col[2]);
    b.prop.push(this.prop[0], this.prop[1], this.prop[2] * ao, this.prop[3]);
    b.ext.push(this.ext[0], this.ext[1], this.ext[2], w ?? this.ext[3]);
    return b.count - 1;
  }

  private tri(b: Bucket, i0: number, i1: number, i2: number) {
    if (this.flip) b.idx.push(i0, i2, i1);
    else b.idx.push(i0, i1, i2);
  }

  /**
   * Quad p0→p1→p2→p3 counter-clockwise seen from the front. uv in metres:
   * u along p0→p1, v along p0→p3.
   */
  quad(kind: string, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, o: QuadOpts = {}) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const e1 = _a.subVectors(p1, p0);
    const e2 = _b.subVectors(p3, p0);
    const n = _c.crossVectors(e1, e2).normalize().clone();
    const lu = e1.length();
    const lv = e2.length();
    const sub = o.sub ?? this.sub;
    const nx = sub > 0 ? Math.max(1, Math.ceil(lu / sub)) : 1;
    const ny = sub > 0 ? Math.max(1, Math.ceil(lv / sub)) : 1;
    const uo = o.uvo?.[0] ?? 0;
    const vo = o.uvo?.[1] ?? 0;
    const base = b.count;
    const p = _d;
    for (let j = 0; j <= ny; j++) {
      const t = j / ny;
      for (let i = 0; i <= nx; i++) {
        const s = i / nx;
        // bilinear
        p.set(
          (p0.x * (1 - s) + p1.x * s) * (1 - t) + (p3.x * (1 - s) + p2.x * s) * t,
          (p0.y * (1 - s) + p1.y * s) * (1 - t) + (p3.y * (1 - s) + p2.y * s) * t,
          (p0.z * (1 - s) + p1.z * s) * (1 - t) + (p3.z * (1 - s) + p2.z * s) * t,
        );
        let u: number, v: number;
        if (o.uv) {
          u = o.uv[0] + (o.uv[2] - o.uv[0]) * s;
          v = o.uv[1] + (o.uv[3] - o.uv[1]) * t;
        } else if (o.swap) {
          u = lv * t + uo;
          v = lu * s + vo;
        } else {
          u = lu * s + uo;
          v = lv * t + vo;
        }
        let ao = 1;
        if (o.ao) ao = (o.ao[0] * (1 - s) + o.ao[1] * s) * (1 - t) + (o.ao[3] * (1 - s) + o.ao[2] * s) * t;
        let w: number | undefined;
        if (o.w) w = (o.w[0] * (1 - s) + o.w[1] * s) * (1 - t) + (o.w[3] * (1 - s) + o.w[2] * s) * t;
        this.vert(b, p, n, u, v, ao, w);
      }
    }
    const row = nx + 1;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const a = base + j * row + i;
        this.tri(b, a, a + 1, a + row + 1);
        this.tri(b, a, a + row + 1, a + row);
      }
    return this;
  }

  /** axis-aligned box between two corners (local space) */
  box(kind: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, o: BoxOpts = {}) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    const f = o.faces ?? 'xXyYzZ';
    const g = o.grain ?? (y1 - y0 >= x1 - x0 && y1 - y0 >= z1 - z0 ? 'y' : x1 - x0 >= z1 - z0 ? 'x' : 'z');
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const [a0, a1] = o.ao ?? [1, 1];
    const q = (p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, swap: boolean, ao?: [number, number, number, number]) =>
      this.quad(kind, p0, p1, p2, p3, { swap, sub: o.sub, ao, uvo: o.uvo });
    const side: [number, number, number, number] = [a0, a0, a1, a1];
    // vertical faces: u horizontal, v up. swap when the grain is vertical
    if (f.includes('Z')) q(V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1), g === 'y', side);
    if (f.includes('z')) q(V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0), g === 'y', side);
    if (f.includes('X')) q(V(x1, y0, z1), V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1), g === 'y', side);
    if (f.includes('x')) q(V(x0, y0, z0), V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0), g === 'y', side);
    // horizontal faces: u along x unless grain is z
    if (f.includes('Y')) q(V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), V(x0, y1, z0), g === 'z', [a1, a1, a1, a1]);
    if (f.includes('y')) q(V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), V(x0, y0, z1), g === 'z', [a0, a0, a0, a0]);
    return this;
  }

  /** box given by centre + size */
  cbox(kind: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, o: BoxOpts = {}) {
    return this.box(kind, cx - sx / 2, cy - sy / 2, cz - sz / 2, cx + sx / 2, cy + sy / 2, cz + sz / 2, o);
  }

  /**
   * Tube / cone between two points (smooth shaded). uv: u along the axis (metres), v around.
   */
  tube(kind: string, a: THREE.Vector3, bb: THREE.Vector3, ra: number, rb = ra, seg = 8, caps = false, arc = Math.PI * 2, arc0 = 0) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const axis = new THREE.Vector3().subVectors(bb, a);
    const len = axis.length();
    axis.normalize();
    const ref = Math.abs(axis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const t1 = new THREE.Vector3().crossVectors(ref, axis).normalize();
    const t2 = new THREE.Vector3().crossVectors(axis, t1).normalize();
    const slope = (ra - rb) / Math.max(len, 1e-5);
    const base = b.count;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i <= seg; i++) {
      const ang = arc0 + (i / seg) * arc;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      n.set(0, 0, 0).addScaledVector(t1, cs).addScaledVector(t2, sn).addScaledVector(axis, slope).normalize();
      p.copy(a).addScaledVector(t1, cs * ra).addScaledVector(t2, sn * ra);
      this.vert(b, p, n, 0, (i / seg) * ra * arc);
      p.copy(bb).addScaledVector(t1, cs * rb).addScaledVector(t2, sn * rb);
      this.vert(b, p, n, len, (i / seg) * ra * arc);
    }
    for (let i = 0; i < seg; i++) {
      const k = base + i * 2;
      this.tri(b, k, k + 2, k + 3);
      this.tri(b, k, k + 3, k + 1);
    }
    if (caps) {
      for (const end of [0, 1]) {
        const c = end ? bb : a;
        const r = end ? rb : ra;
        if (r < 1e-4) continue;
        n.copy(axis).multiplyScalar(end ? 1 : -1);
        const c0 = this.vert(b, c, n, 0, 0);
        const ring: number[] = [];
        for (let i = 0; i <= seg; i++) {
          const ang = arc0 + (i / seg) * arc;
          p.copy(c).addScaledVector(t1, Math.cos(ang) * r).addScaledVector(t2, Math.sin(ang) * r);
          ring.push(this.vert(b, p, n, Math.cos(ang) * r, Math.sin(ang) * r));
        }
        for (let i = 0; i < seg; i++) {
          if (end) this.tri(b, c0, ring[i], ring[i + 1]);
          else this.tri(b, c0, ring[i + 1], ring[i]);
        }
      }
    }
    return this;
  }

  /**
   * Surface of revolution around local +y. profile = [radius, y][] from bottom to top.
   * uv: u = arc length along the profile, v = angle·r (metres) unless `uvRect`.
   */
  lathe(kind: string, profile: [number, number][], seg = 12, o: { uvRect?: [number, number, number, number]; sx?: number; sz?: number; arc?: number; arc0?: number } = {}) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const base = b.count;
    const sx = o.sx ?? 1;
    const sz = o.sz ?? 1;
    const arc = o.arc ?? Math.PI * 2;
    const arc0 = o.arc0 ?? 0;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    let total = 0;
    const lens = [0];
    for (let j = 1; j < profile.length; j++) {
      total += Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
      lens.push(total);
    }
    for (let j = 0; j < profile.length; j++) {
      const [r, y] = profile[j];
      const pj = profile[Math.max(0, j - 1)];
      const nj = profile[Math.min(profile.length - 1, j + 1)];
      // profile tangent → outward normal (dy, -dr)
      let dr = nj[0] - pj[0];
      let dy = nj[1] - pj[1];
      const l = Math.hypot(dr, dy) || 1;
      dr /= l;
      dy /= l;
      for (let i = 0; i <= seg; i++) {
        const ang = arc0 + (i / seg) * arc;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);
        p.set(cs * r * sx, y, sn * r * sz);
        n.set((cs * dy) / sx, -dr, (sn * dy) / sz).normalize();
        let u: number, v: number;
        if (o.uvRect) {
          u = o.uvRect[0] + (o.uvRect[2] - o.uvRect[0]) * (i / seg);
          v = o.uvRect[1] + (o.uvRect[3] - o.uvRect[1]) * (lens[j] / (total || 1));
        } else {
          u = lens[j];
          v = (i / seg) * arc * Math.max(r, 0.02);
        }
        this.vert(b, p, n, u, v);
      }
    }
    const row = seg + 1;
    for (let j = 0; j < profile.length - 1; j++)
      for (let i = 0; i < seg; i++) {
        const k = base + j * row + i;
        // winding: outward
        this.tri(b, k, k + row, k + row + 1);
        this.tri(b, k, k + row + 1, k + 1);
      }
    return this;
  }

  /** ellipsoid */
  ball(kind: string, cx: number, cy: number, cz: number, rx: number, ry = rx, rz = rx, seg = 10, rings = 6) {
    const prof: [number, number][] = [];
    for (let j = 0; j <= rings; j++) {
      const a = -Math.PI / 2 + (j / rings) * Math.PI;
      prof.push([Math.max(Math.cos(a), 0.0001), Math.sin(a)]);
    }
    this.push().translate(cx, cy, cz).scale(rx, ry, rz);
    this.lathe(kind, prof, seg);
    this.pop();
    return this;
  }

  /**
   * Generic grid surface from a function (s, t ∈ 0..1) → point. Normals are computed
   * by finite differences so curved roofs shade smoothly.
   */
  surface(
    kind: string,
    ns: number,
    nt: number,
    fn: (s: number, t: number, out: THREE.Vector3) => void,
    o: { uv?: (s: number, t: number) => [number, number]; ao?: (s: number, t: number) => number; flipN?: boolean } = {},
  ) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const base = b.count;
    const p = new THREE.Vector3();
    const ps = new THREE.Vector3();
    const pt = new THREE.Vector3();
    const n = new THREE.Vector3();
    const e = 1e-3;
    for (let j = 0; j <= nt; j++)
      for (let i = 0; i <= ns; i++) {
        const s = i / ns;
        const t = j / nt;
        fn(s, t, p);
        fn(Math.min(1, s + e) === s + e ? s + e : s - e, t, ps);
        fn(s, Math.min(1, t + e) === t + e ? t + e : t - e, pt);
        ps.sub(p);
        pt.sub(p);
        if (s + e > 1) ps.negate();
        if (t + e > 1) pt.negate();
        n.crossVectors(ps, pt).normalize();
        if (o.flipN) n.negate();
        const uv = o.uv ? o.uv(s, t) : [s, t];
        this.vert(b, p, n, uv[0], uv[1], o.ao ? o.ao(s, t) : 1);
      }
    const row = ns + 1;
    for (let j = 0; j < nt; j++)
      for (let i = 0; i < ns; i++) {
        const k = base + j * row + i;
        if (o.flipN) {
          this.tri(b, k, k + row + 1, k + 1);
          this.tri(b, k, k + row, k + row + 1);
        } else {
          this.tri(b, k, k + 1, k + row + 1);
          this.tri(b, k, k + row + 1, k + row);
        }
      }
    return this;
  }

  /**
   * Extrude a 2D cross-section (x across, y up; in the local XY plane) along local z from z0 to z1.
   * Used for corrugated tile roofs: the section is the tile wave, z runs down the slope.
   * uv: u = arc length across, v = distance along z.
   */
  ribbon(kind: string, section: [number, number][], z0: number, z1: number, o: { vo?: number; nz?: number } = {}) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const base = b.count;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nz = o.nz ?? 1;
    let u = 0;
    const us = [0];
    for (let i = 1; i < section.length; i++) {
      u += Math.hypot(section[i][0] - section[i - 1][0], section[i][1] - section[i - 1][1]);
      us.push(u);
    }
    for (let k = 0; k <= nz; k++) {
      const z = z0 + ((z1 - z0) * k) / nz;
      for (let i = 0; i < section.length; i++) {
        const pj = section[Math.max(0, i - 1)];
        const nj = section[Math.min(section.length - 1, i + 1)];
        const dx = nj[0] - pj[0];
        const dy = nj[1] - pj[1];
        const l = Math.hypot(dx, dy) || 1;
        // normal = tangent rotated +90° (up for a left→right section)
        n.set(-dy / l, dx / l, 0);
        p.set(section[i][0], section[i][1], z);
        this.vert(b, p, n, us[i], Math.abs(z - z0) + (o.vo ?? 0));
      }
    }
    const row = section.length;
    for (let k = 0; k < nz; k++)
      for (let i = 0; i < row - 1; i++) {
        const a = base + k * row + i;
        if (z1 > z0) {
          this.tri(b, a, a + row, a + row + 1);
          this.tri(b, a, a + row + 1, a + 1);
        } else {
          this.tri(b, a, a + 1, a + row + 1);
          this.tri(b, a, a + row + 1, a + row);
        }
      }
    return this;
  }

  /** Simple fan polygon (convex, planar), CCW from the front. uv in metres on the polygon plane. */
  poly(kind: string, pts: THREE.Vector3[], uvScale = 1) {
    const b = this.bucket(kind);
    _nm.getNormalMatrix(this.m);
    const e1 = new THREE.Vector3().subVectors(pts[1], pts[0]);
    const e2 = new THREE.Vector3().subVectors(pts[pts.length - 1], pts[0]);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    const ux = e1.clone().normalize();
    const uy = new THREE.Vector3().crossVectors(n, ux);
    const base = b.count;
    const d = new THREE.Vector3();
    for (const p of pts) {
      d.subVectors(p, pts[0]);
      this.vert(b, p, n, d.dot(ux) * uvScale, d.dot(uy) * uvScale);
    }
    for (let i = 1; i < pts.length - 1; i++) this.tri(b, base, base + i, base + i + 1);
    return this;
  }

  // ---------------------------------------------------------------- lamps

  lamp(x: number, y: number, z: number, color: THREE.Color | number, intensity: number, radius: number, wrap = 0.25, box?: THREE.Box3) {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.m);
    const c = (color instanceof THREE.Color ? color.clone() : lin(color)).multiplyScalar(intensity);
    const wb = box ? box.clone().applyMatrix4(this.m) : undefined;
    this.lamps.push({ pos: p, color: c, radius, wrap, box: wb });
    return p;
  }

  /** Bake every registered lamp into per-vertex irradiance. Smooth inverse-square with a soft window. */
  private bake(b: Bucket): Float32Array {
    const n = b.count;
    const out = new Float32Array(n * 3);
    const lamps = this.lamps;
    for (let i = 0; i < n; i++) {
      const px = b.pos[i * 3];
      const py = b.pos[i * 3 + 1];
      const pz = b.pos[i * 3 + 2];
      const nx = b.nor[i * 3];
      const ny = b.nor[i * 3 + 1];
      const nz = b.nor[i * 3 + 2];
      let r = 0;
      let g = 0;
      let bl = 0;
      for (let k = 0; k < lamps.length; k++) {
        const L = lamps[k];
        const dx = L.pos.x - px;
        const dy = L.pos.y - py;
        const dz = L.pos.z - pz;
        const d2 = dx * dx + dy * dy + dz * dz;
        const R = L.radius;
        if (d2 > R * R) continue;
        if (L.box) {
          const bx = L.box;
          if (px < bx.min.x || px > bx.max.x || py < bx.min.y || py > bx.max.y || pz < bx.min.z || pz > bx.max.z) continue;
        }
        const d = Math.sqrt(d2) + 1e-4;
        const wrap = L.wrap ?? 0.25;
        const ndl = Math.max(0, ((nx * dx + ny * dy + nz * dz) / d + wrap) / (1 + wrap));
        if (ndl <= 0) continue;
        const w = 1 - d / R;
        // 1/(1+k d²) shaped, windowed to zero at the radius
        const att = (w * w) / (1 + (d2 * 6) / (R * R)) ;
        const f = ndl * att;
        r += L.color.r * f;
        g += L.color.g * f;
        bl += L.color.b * f;
      }
      out[i * 3] = r;
      out[i * 3 + 1] = g;
      out[i * 3 + 2] = bl;
    }
    return out;
  }

  // ---------------------------------------------------------------- output

  /** Build one BufferGeometry per bucket (lamp light baked in). */
  geometries(): Map<string, THREE.BufferGeometry> {
    const out = new Map<string, THREE.BufferGeometry>();
    for (const [key, b] of this.buckets) {
      if (!b.count) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setAttribute('aCol', new THREE.Float32BufferAttribute(b.col, 3));
      g.setAttribute('aProp', new THREE.Float32BufferAttribute(b.prop, 4));
      g.setAttribute('aExt', new THREE.Float32BufferAttribute(b.ext, 4));
      g.setAttribute('aLamp', new THREE.BufferAttribute(this.bake(b), 3));
      g.setIndex(b.count > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
      g.computeBoundingSphere();
      out.set(key, g);
    }
    return out;
  }

  /** total triangles so far (debug) */
  get triangles() {
    let t = 0;
    for (const b of this.buckets.values()) t += b.idx.length / 3;
    return t;
  }
}

export const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

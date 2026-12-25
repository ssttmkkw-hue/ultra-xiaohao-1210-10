import * as THREE from 'three';
import type { LookOptions } from '@/core/look';
import type { Weather } from '@/core/types';
import { clamp, damp, lerp, rng, smoothstep } from '@/core/math';
import { SkyDome } from '@/gfx/atmosphere';
import { cityMaterial, cityUniforms, glassMaterial, ironMaterial, type CityUniforms } from '@/gfx/city/materials';
import { SunShadow } from '@/gfx/city/shadow';
import { G, M, makeKit, place, rgb, type Kit, type RGB, type V3 } from '@/gfx/city/soup';
import { glass as wineGlass, lampPost, lantern } from '@/gfx/city/street';
import { CityWater } from '@/gfx/city/water';
import { createFigure } from '@/gfx/figure';
import { Precipitation } from '@/gfx/precip';
import { CLOUD_SKY_GLSL, cloudSkyUniforms } from '@/gfx/skyClouds';
import { PlaceBase, Rail } from '../../placeBase';
import { palazzo } from './palazzo';
import { campanile, salute } from './salute';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** the small canal runs along -z between x = -13 and x = 0, then opens into the wide one at z = MOUTH */
const Q = 0.95, LEFT = -13, FACE = 4.2, MOUTH = -61, ZB = -33.2, BW = 1.55, CREST = 3.75;

/** tread height of the bridge and its stairs */
function deck(x: number) {
  if (x > 2.8) return Q;
  if (x > -4.8) return lerp(CREST, Q, clamp((x + 4.8) / 7.6));
  if (x > -8.2) return CREST;
  return lerp(CREST, 1.25, clamp((-8.2 - x) / 6.6));
}

/** 威尼斯小运河 — a quiet rio with a stone bridge, gondolas and, across the wide water, the white dome. */
export default class RioScene extends PlaceBase {
  readonly id = 'place-ven-rio';
  protected hFov = 80;
  protected maxVFov = 72;
  protected basePitch = 0.09;

  private u!: CityUniforms;
  private shadow!: SunShadow;
  private water!: CityWater;
  private rain!: Precipitation;
  private clouds = cloudSkyUniforms();
  private tCover = 0.3;
  private wet = 0;
  private rowed!: THREE.Group;
  private oar!: THREE.Object3D;
  private moored: THREE.Group[] = [];
  private ferry!: THREE.Group;

  /** morning sun over the right-hand roofs onto the palaces; it sets left of the dome, over the wide water */
  setTimeOfDay(hours: number, immediate = false) {
    this.tod = hours;
    const k = Math.sin(((hours - 6) / 12) * Math.PI);
    this.atmo.setSun(k >= 0 ? k * 54 : k * 45, 146 + (hours - 12) * 11.5, immediate);
    this.onTime(hours, immediate);
  }

  protected lookOptions(): LookOptions {
    return { yawLimit: 2.7, pitchLimit: [-0.55, 0.75], sway: 0.003 };
  }

  protected build() {
    const { renderer, quality } = this.ctx;
    const tier = quality.tier;
    this.camera.near = 0.1;
    this.camera.far = 5000;
    this.atmo.tuning.fogFalloff = 0.006;
    this.atmo.uniforms.uMoonDir.value.set(-0.35, 0.5, -0.79).normalize();
    this.scene.add(new SkyDome(this.atmo, CLOUD_SKY_GLSL, this.clouds));
    this.shadow = new SunShadow([{ c: v3(-5, 2, -14), half: 36 }, { c: v3(-20, 2, -130), half: 150 }], [1024, 1536, 2048][tier]);
    const u = (this.u = cityUniforms(this.atmo, this.shadow));
    u.uTide.value.set(0, 1, 0);
    u.uLampCol.value.setRGB(1, 0.55, 0.27);
    const solid = cityMaterial(u), glass = glassMaterial(u), iron = ironMaterial(u);
    const add = (k: Kit, cast = true, parent: THREE.Object3D = this.scene) => {
      for (const [s, m] of [[k.s, solid], [k.g, glass], [k.iron, iron]] as const) {
        if (s.empty) continue;
        const o = new THREE.Mesh(s.geo(), m);
        if (m === iron) o.renderOrder = 6;
        parent.add(o);
        if (cast && m === solid) this.shadow.cast(o);
      }
    };
    const near = makeKit(), far = makeKit();
    this.buildQuay(near);
    this.buildHouses(near, far);
    this.buildBridge(near);
    this.buildLife(near);
    this.buildGrandCanal(far);
    add(near);
    add(far);

    /* ── boats ── */
    const boat = (cover: number | null, rower = false) => {
      const g = new THREE.Group(), k = makeKit();
      this.gondola(k, cover, rower);
      add(k, false, g);
      this.scene.add(g);
      return g;
    };
    for (const [x, z, c, a] of [[-1.55, -11.2, 0x20466e, 0.02], [-1.65, -23.6, null, -0.02], [-11.5, 1.6, 0x20466e, Math.PI + 0.02]] as const) {
      const g = boat(c);
      g.position.set(x, 0, z);
      g.rotation.y = a;
      this.moored.push(g);
    }
    this.rowed = boat(null, true);
    const ok = makeKit();
    ok.s.mat = M.wood;
    ok.s.beam([0, 1.2, 0], [0, -2.9, 0.1], 0.045, rgb(0xa27a4a));
    ok.s.quad([-0.02, -2.0, -0.09], [-0.02, -2.0, 0.09], [-0.02, -3.0, 0.11], [-0.02, -3.0, -0.11], rgb(0x9a7142));
    this.oar = new THREE.Mesh(ok.s.geo(), solid);
    this.oar.position.set(0.72, 1.2, 3.35);
    this.rowed.add(this.oar);
    this.ferry = new THREE.Group();
    const fk = makeKit();
    this.buildFerry(fk);
    add(fk, false, this.ferry);
    this.scene.add(this.ferry);

    this.water = new CityWater(u, { tier, body: 0x3f7f6c, chop: 0.62, size: [2600, 2600], center: [0, -900] });
    this.scene.add(this.water);
    this.rain = new Precipitation(this.atmo, { kind: 'rain', count: [2200, 3600, 5000][tier] });
    this.scene.add(this.rain);

    /* ── walk ── */
    const e = 1.62, at = (x: number, z: number) => v3(x, (z < -31.4 && z > -35 ? deck(x) : Q) + e, z);
    this.rail = new Rail([at(2.5, 15), at(2.2, 4), at(2.1, -7), at(2.5, -20), at(3.3, -30), v3(2.4, deck(2.4) + e, -32.8), at(-1.2, -33.1), at(-4.8, -33.0), at(-6.3, -33.2), v3(-6.5, CREST + e, -34.0)], [0, 0.3, 0.64, 1], 0);
    this.addHotspot('dome', v3(-21, 46, -236));
    this.addHotspot('palazzo', v3(LEFT + 0.6, 7.2, 0));
    this.addHotspot('gondola', v3(-1.6, 1.3, -14.6));
    this.addHotspot('remer', v3(3.0, Q + 2.0, -17.6));
    this.addHotspot('forcola', v3(3.35, Q + 1.3, -15.7));
    this.addHotspot('bacaro', v3(3.4, Q + 1.4, -7.4));
    this.addHotspot('steps', v3(0.1, Q + 0.4, -27.4));
    this.addHotspot('chalk', v3(1.35, Q + 0.55, ZB + BW + 0.3), { hidden: true });
  }

  /* ───────── ground ───────── */

  private buildQuay(k: Kit) {
    const s = k.s, st = rgb(0xd6cebb), slab = rgb(0x8c8579), Z0 = 40, Z1 = MOUTH;
    place(k, 0, 0, 0);
    s.mat = M.paving;
    s.quad([0.32, Q, Z0], [FACE + 1, Q, Z0], [FACE + 1, Q, Z1], [0.32, Q, Z1], slab);
    s.mat = M.plain;
    s.quad([0, Q, Z0], [0.34, Q, Z0], [0.34, Q, Z1], [0, Q, Z1], st);
    s.mat = M.ashlar;
    s.quad([0, 0.62, Z1], [0, 0.62, Z0], [0, Q, Z0], [0, Q, Z1], st);
    s.mat = M.brick;
    s.quad([0.04, -2, Z1], [0.04, -2, Z0], [0.04, 0.64, Z0], [0.04, 0.64, Z1], rgb(0x8a5038));
    s.mat = M.ashlar;
    s.quad([FACE + 1, -2, Z1], [0, -2, Z1], [0, Q, Z1], [FACE + 1, Q, Z1], st);
    // joints in the kerb, iron rings
    for (let z = Z0; z > Z1; z -= 1.7) s.box(-0.012, 0.6, z, 0.34, Q + 0.004, z + 0.018, rgb(0x5a5448), 'xy');
    // water steps cut into the quay
    s.mat = M.paving;
    for (let i = 0; i < 5; i++) s.box(-0.35 - i * 0.32, -1.4, -28.8, 0.02 - i * 0.3, Q - 0.17 - i * 0.2, -26, rgb(0x8b8475), 'y');
    // little calle on the far side of the bridge
    s.mat = M.paving;
    s.quad([LEFT - 14, 1.25, -31], [LEFT, 1.25, -31], [LEFT, 1.25, -35.6], [LEFT - 14, 1.25, -35.6], slab, 0.6);
    s.mat = M.brick;
    s.quad([LEFT, -2, -31], [LEFT, -2, -35.6], [LEFT, 1.25, -35.6], [LEFT, 1.25, -31], rgb(0x8a5038));
    // lamps
    for (const z of [1.2, -11.6, -28.2]) { place(k, 0.62, Q, z); lampPost(k, 0, 0, 2.75, [0.02, 0.022, 0.022]); }
    place(k, 0, 0, 0);
    const L = this.u.uLamps.value;
    [1.2, -11.6, -28.2].forEach((z, i) => L[i].set(0.62, Q + 3.05, z, 0.5));
  }

  private buildHouses(a: Kit, b: Kit) {
    // left: straight out of the water
    let z = 32;
    const left: [number, number, 'gothic' | 'plain' | 'renaissance', number, boolean?, number?][] = [
      [12, 0xd9a35c, 'plain', 3], [12, 0xc98a74, 'renaissance', 3], [16, 0xb0705a, 'gothic', 3, true], [10, 0xe0bd84, 'plain', 3, false, 0x5a2f22], [13, 0xd8c7a6, 'renaissance', 3],
    ];
    left.forEach(([W, col, style, floors, alt, sh], i) => {
      place(a, LEFT, 0, z, Math.PI / 2);
      palazzo(a, { W, seed: 21 + i, lod: 0, col, style, base: 'water', floors, altana: alt, shutter: sh });
      z -= W;
    });
    z = -35.6;
    ([[11, 0xc77f5e, 'plain', 3], [14.4, 0xe2cfa6, 'gothic', 3]] as const).forEach(([W, col, style, floors], i) => {
      place(a, LEFT, 0, z, Math.PI / 2);
      palazzo(a, { W, seed: 31 + i, lod: 0, col, style, base: 'water', floors });
      z -= W;
    });
    // right: along the pavement
    z = 34;
    const right: [number, number, 'gothic' | 'plain', 'street' | 'bar', number, number?][] = [
      [12, 0xc98f63, 'plain', 'street', 3], [11, 0xdcb878, 'plain', 'street', 3, 0x5a2f22], [12, 0xb87f68, 'plain', 'street', 3], [12.4, 0xe0c391, 'plain', 'bar', 3], [10, 0xcb8f7d, 'plain', 'street', 2, 0x2b4a55], [12, 0xd8a765, 'gothic', 'street', 3], [12, 0xb87a64, 'plain', 'street', 3], [13.4, 0xdac6a0, 'plain', 'street', 3],
    ];
    right.forEach(([W, col, style, base, floors, sh], i) => {
      place(a, FACE, Q, z - W, -Math.PI / 2);
      palazzo(a, { W, seed: 41 + i, lod: 0, col, style, base, floors, shutter: sh, altana: i === 2 });
      z -= W;
    });
    // houses behind the first row: only roofs and chimneys show
    const r = rng(12);
    for (let i = 0; i < 26; i++) {
      const side = i % 2 ? 1 : -1, W = 9 + r() * 7;
      place(b, side > 0 ? 17 + r() * 26 : LEFT - 13 - r() * 26, 1, 40 - (i >> 1) * 8.2, side > 0 ? -Math.PI / 2 : Math.PI / 2);
      palazzo(b, { W, seed: 60 + i, lod: 1, col: [0xc98f63, 0xdcb878, 0xb5654c, 0xe0c391][i % 4], style: 'plain', base: 'street', floors: 2 + (i % 3 ? 1 : 0) });
    }
    // facing the wide canal on this side
    place(b, FACE + 14, 0, MOUTH - 0.4, Math.PI);
    palazzo(b, { W: 13, seed: 91, lod: 1, col: 0xd8c7a6, style: 'gothic', base: 'water' });
    let x = FACE + 27;
    for (let i = 0; i < 5; i++) { place(b, x + 14, 0, MOUTH - 0.4, Math.PI); palazzo(b, { W: 14, seed: 92 + i, lod: 1, col: [0xb4563c, 0xe0bd84, 0xc98a74][i % 3], style: i % 2 ? 'renaissance' : 'gothic', base: 'water' }); x += 14.2; }
    x = LEFT - 11;
    for (let i = 0; i < 6; i++) { place(b, x, 0, MOUTH - 0.4, Math.PI); palazzo(b, { W: 14, seed: 101 + i, lod: 1, col: [0xe0bd84, 0xb4563c, 0xd8c7a6][i % 3], style: i % 2 ? 'gothic' : 'renaissance', base: 'water' }); x -= 14.2; }
    campanile(b, -46, -70, 34, 5.2);
    campanile(b, 60, 22, 30, 5);
    place(a, 0, 0, 0); place(b, 0, 0, 0);
  }

  /* ───────── the bridge ───────── */

  private buildBridge(k: Kit) {
    const s = k.s, br = rgb(0x9c5a40), st = rgb(0xddd5c3);
    const x0 = 2.8, x1 = -14.8;
    place(k, 0, 0, 0);
    const arc = (x: number) => { const u = (x + 6.5) / 6.35; return Math.abs(u) >= 1 ? -2 : 0.45 + 2.55 * Math.sqrt(1 - u * u * 0.96) - 0.25; };
    const N = 44;
    for (const q of [1, -1]) {
      const z = ZB + q * BW, f = (za: number, sgn: number, a: V3, b: V3, c: V3, d: V3, col: RGB, ao = 1) => { void za; if (sgn > 0) s.quad(a, b, c, d, col, ao); else s.quad(b, a, d, c, col, ao); };
      for (let i = 0; i < N; i++) {
        const a = lerp(x1, x0, i / N), b = lerp(x1, x0, (i + 1) / N), da = deck(a) + 0.02, db = deck(b) + 0.02;
        const la = a > 0 ? Q : a < LEFT ? 1.2 : arc(a), lb = b > 0 ? Q : b < LEFT ? 1.2 : arc(b);
        s.mat = M.brick;
        f(z, q, [a, la, z], [b, lb, z], [b, db - 0.12, z], [a, da - 0.12, z], br);
        s.mat = M.plain;
        // string course and coping in white stone, brick parapet between
        f(z, q, [a, da - 0.14, z + q * 0.07], [b, db - 0.14, z + q * 0.07], [b, db + 0.08, z + q * 0.07], [a, da + 0.08, z + q * 0.07], st);
        s.quad(...(q > 0 ? [[a, da + 0.08, z + 0.07], [b, db + 0.08, z + 0.07], [b, db + 0.08, z], [a, da + 0.08, z]] : [[b, db + 0.08, z - 0.07], [a, da + 0.08, z - 0.07], [a, da + 0.08, z], [b, db + 0.08, z]]) as [V3, V3, V3, V3], st);
        s.mat = M.brick;
        const h = 0.9, zi = z - q * 0.3;
        f(z, q, [a, da + 0.06, z], [b, db + 0.06, z], [b, db + h, z], [a, da + h, z], br);
        f(z, -q, [a, da - 0.3, zi], [b, db - 0.3, zi], [b, db + h, zi], [a, da + h, zi], br);
        s.mat = M.plain;
        const zo = z + q * 0.08, zn = zi - q * 0.06;
        f(z, q, [a, da + h, zo], [b, db + h, zo], [b, db + h + 0.15, zo], [a, da + h + 0.15, zo], st);
        f(z, -q, [a, da + h, zn], [b, db + h, zn], [b, db + h + 0.15, zn], [a, da + h + 0.15, zn], st);
        s.quad([a, da + h + 0.15, Math.max(zo, zn)], [b, db + h + 0.15, Math.max(zo, zn)], [b, db + h + 0.15, Math.min(zo, zn)], [a, da + h + 0.15, Math.min(zo, zn)], st);
      }
      // voussoirs
      const n = 26, P = (t: number): [number, number] => { const a = 0.09 + (t / n) * (Math.PI - 0.18); return [-6.5 - Math.cos(a) * 6.3, 0.32 + Math.sin(a) * 2.45]; };
      s.mat = M.plain;
      for (let i = 0; i < n; i++) {
        const [xa, ya] = P(i), [xb, yb] = P(i + 1), g = 0.94 + (i % 3) * 0.05, c: RGB = [st[0] * g, st[1] * g, st[2] * g], zo = z + q * 0.05;
        const ra = 1.075, cy = 0.1, up = (x: number, y: number): [number, number] => [-6.5 + (x + 6.5) * ra, cy + (y - cy) * (ra + 0.08)];
        const [xc, yc] = up(xb, yb), [xd, yd] = up(xa, ya);
        f(z, q, [xa, ya, zo], [xb, yb, zo], [xc, yc, zo], [xd, yd, zo], c);
      }
      // end posts
      for (const x of [x0 - 0.15, x1]) s.box(x, deck(x) - 0.4, z - (q > 0 ? 0.36 : 0.06), x + 0.4, deck(x) + 1.25, z + (q > 0 ? 0.06 : 0.36), st);
    }
    // soffit
    s.mat = M.brick;
    for (let i = 0; i < 30; i++) { const a = lerp(-12.85, -0.15, i / 30), b = lerp(-12.85, -0.15, (i + 1) / 30); s.quad([a, arc(a), ZB - BW], [b, arc(b), ZB - BW], [b, arc(b), ZB + BW], [a, arc(a), ZB + BW], br, 0.5); }
    s.box(-0.2, -2, ZB - BW, 0.1, 1, ZB + BW, br); s.box(LEFT - 0.1, -2, ZB - BW, LEFT + 0.2, 1, ZB + BW, br);
    // treads with white nosings
    const steps = (a: number, b: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const xa = lerp(a, b, i / n), xb = lerp(a, b, (i + 1) / n), lo = Math.min(xa, xb), hi = Math.max(xa, xb), y = deck((xa + xb) / 2);
        s.mat = M.paving;
        s.box(lo, y - 0.4, ZB - BW + 0.3, hi, y, ZB + BW - 0.3, rgb(0x8c8579), 'yzZ');
        s.mat = M.plain;
        const e = xa > xb ? hi : lo;
        s.box(e - (xa > xb ? 0.09 : 0), y - 0.1, ZB - BW + 0.3, e + (xa > xb ? 0 : 0.09), y + 0.006, ZB + BW - 0.3, st, 'yzZ');
      }
    };
    steps(2.8, -4.8, 18); steps(-14.8, -8.2, 15);
    s.mat = M.paving;
    s.quad([-8.2, CREST, ZB + BW - 0.3], [-4.8, CREST, ZB + BW - 0.3], [-4.8, CREST, ZB - BW + 0.3], [-8.2, CREST, ZB - BW + 0.3], rgb(0x8c8579));
    // someone's chalk aeroplane, low on the brick beside the stairs
    s.mat = M.plain;
    const w: RGB = [0.86, 0.86, 0.82], cz = ZB + BW + 0.012, p = (x: number, y: number): V3 => [1.35 + x, Q + 0.42 + y, cz];
    for (const [a, b] of [[p(-0.42, 0), p(0.34, 0.06)], [p(0.34, 0.06), p(0.44, 0.0)], [p(0.44, 0), p(-0.36, -0.08)], [p(-0.36, -0.08), p(-0.42, 0)], [p(0.05, 0.03), p(-0.16, 0.26)], [p(-0.16, 0.26), p(-0.08, 0.02)], [p(0.05, -0.04), p(-0.14, -0.24)], [p(-0.14, -0.24), p(-0.06, -0.05)], [p(-0.36, 0.01), p(-0.46, 0.13)], [p(-0.46, 0.13), p(-0.42, 0)]] as [V3, V3][]) s.beam(a, b, 0.014, w);
    // a wall lantern on the far landing, lighting the arch
    lantern(k, LEFT + 0.45, 4.6, -30.6, 1.1, [0.02, 0.02, 0.02]);
    s.mat = M.metal;
    s.beam([LEFT, 5.35, -30.6], [LEFT + 0.45, 5.2, -30.6], 0.035, [0.02, 0.02, 0.02]);
    this.u.uLamps.value[3].set(LEFT + 0.5, 4.8, -30.6, 0.42);
  }

  /* ───────── gondolas ───────── */

  private gondola(k: Kit, cover: number | null, rower: boolean) {
    const s = k.s, L = 10.8, N = 30, blk = rgb(0x0b0b0d), red = rgb(0x7a1220), gold = rgb(0xc79a3e);
    place(k, 0, 0, 0);
    const W = (t: number) => 0.74 * Math.pow(Math.max(0, Math.sin(Math.PI * clamp(t, 0.012, 0.988))), 0.72);
    const keel = (t: number) => -0.16 + 1.15 * Math.pow(Math.abs(t * 2 - 1), 4.5);
    const sheer = (t: number) => 0.44 + 0.98 * Math.pow(Math.abs(t * 2 - 1), 3.6);
    const Z = (t: number) => (t - 0.5) * L;
    for (let i = 0; i < N; i++) {
      const a = i / N, b = (i + 1) / N, za = Z(a), zb = Z(b), wa = W(a), wb = W(b);
      s.mat = M.metal;
      for (const q of [1, -1]) {
        const A: V3 = [q * wa * 0.55, keel(a), za], B: V3 = [q * wb * 0.55, keel(b), zb], C: V3 = [q * wb, sheer(b), zb], D: V3 = [q * wa, sheer(a), za];
        const Ci: V3 = [q * wb * 0.92, sheer(b), zb], Di: V3 = [q * wa * 0.92, sheer(a), za];
        if (q > 0) { s.quad(B, A, D, C, blk); s.quad(D, Di, Ci, C, blk); } else { s.quad(A, B, C, D, blk); s.quad(Di, D, C, Ci, blk); }
        // inner side
        if (t(a)) { const E: V3 = [q * wa * 0.5, 0.1, za], F: V3 = [q * wb * 0.5, 0.1, zb]; if (q > 0) s.quad(E, F, Ci, Di, blk, 0.6); else s.quad(F, E, Di, Ci, blk, 0.6); }
      }
      // decks fore and aft, floor amidships
      if (!t(a)) s.quad([-wb * 0.92, sheer(b) - 0.02, zb], [wb * 0.92, sheer(b) - 0.02, zb], [wa * 0.92, sheer(a) - 0.02, za], [-wa * 0.92, sheer(a) - 0.02, za], blk);
      else { s.mat = M.wood; s.quad([-wb * 0.55, 0.1, zb], [wb * 0.55, 0.1, zb], [wa * 0.55, 0.1, za], [-wa * 0.55, 0.1, za], rgb(0x6a4a2c)); }
    }
    function t(a: number) { return a > 0.27 && a < 0.72; }
    // the iron at the bow: blade with six teeth, a curl at the stern
    s.mat = M.metal;
    const st = rgb(0xc9ced2), zf = -L / 2 + 0.03;
    s.box(-0.02, 0.75, zf - 0.16, 0.02, 1.72, zf + 0.02, st);
    s.box(-0.02, 1.62, zf - 0.38, 0.02, 1.86, zf + 0.06, st);
    for (let i = 0; i < 6; i++) s.box(-0.018, 0.82 + i * 0.13, zf - 0.34, 0.018, 0.9 + i * 0.13, zf - 0.15, st);
    s.box(-0.018, 1.2, zf + 0.02, 0.018, 1.28, zf + 0.22, st);
    s.beam([0, sheer(1) - 0.05, L / 2 - 0.05], [0, sheer(1) + 0.32, L / 2 + 0.12], 0.07, blk);
    if (cover !== null) {
      s.mat = M.plain;
      const c = rgb(cover);
      for (let i = 7; i < 23; i++) { const a = i / N, b = (i + 1) / N, h = (q: number) => sheer(q) + 0.02, p = (q: number) => sheer(q) + 0.17; for (const q of [1, -1]) { const A: V3 = [q * (W(a) + 0.03), h(a), Z(a)], B: V3 = [q * (W(b) + 0.03), h(b), Z(b)], C: V3 = [0, p(b), Z(b)], D: V3 = [0, p(a), Z(a)]; if (q > 0) s.quad(B, A, D, C, c); else s.quad(A, B, C, D, c); } }
    } else {
      // carved seat, cushions, two stools, brass horses
      s.mat = M.plain;
      s.box(-0.5, 0.2, 0.95, 0.5, 0.52, 1.45, red); s.box(-0.52, 0.5, 1.4, 0.52, 1.02, 1.52, red); s.box(-0.56, 0.98, 1.42, 0.56, 1.06, 1.54, gold);
      for (const q of [-0.42, 0.42]) s.box(q - 0.12, 0.2, -0.35, q + 0.12, 0.45, 0.1, red);
      s.mat = M.metal;
      for (const q of [-0.62, 0.62]) s.lathe([[0.05, 0.5], [0.03, 0.6], [0.07, 0.7], [0.02, 0.82], [0, 0.9]], q, -0.55, 7, gold);
      if (rower) for (const [x, c, h] of [[-0.22, 0x8a5a44, 0x2a1c14], [0.23, 0x35506a, 0x6b4a2c]] as const) s.add(createFigure('sit', { coat: c, trousers: 0x2a2b30, head: 0xd0a688, hat: h, bulk: 0.25 }), x, 0.06, 1.12, 0);
    }
    // oarlock
    s.mat = M.wood;
    s.beam([0.62, 0.5, 3.3], [0.7, 1.05, 3.34], 0.09, rgb(0x5c3a20)); s.beam([0.7, 1.02, 3.34], [0.6, 1.2, 3.38], 0.07, rgb(0x5c3a20));
    if (rower) {
      s.mat = M.plain;
      s.add(createFigure('stand', { coat: 0xe6e2d8, trousers: 0x15161a, head: 0xc08e6e, hat: 0x2a1c14, bulk: 0.15 }), 0.05, sheer(0.88) - 0.05, 4.1, -0.35);
      const y = sheer(0.88) - 0.05;
      s.lathe([[0.24, y + 1.7], [0.24, y + 1.715], [0.115, y + 1.72], [0.11, y + 1.8], [0, y + 1.81]], 0.05, 4.1, 16, rgb(0xd9c48a));
      s.lathe([[0.118, y + 1.72], [0.116, y + 1.75]], 0.05, 4.1, 16, rgb(0x8a1f2a));
      for (let i = 0; i < 5; i++) s.lathe([[0.206, y + 0.98 + i * 0.09], [0.206, y + 1.015 + i * 0.09]], 0.05, 4.1, 16, rgb(0x1f2f52));
    }
  }

  /** public water bus on the wide canal */
  private buildFerry(k: Kit) {
    const s = k.s, wh = rgb(0xe8e4d8), dk = rgb(0x24303a), L = 23;
    place(k, 0, 0, 0);
    s.mat = M.metal;
    for (let i = 0; i < 12; i++) {
      const P = (t: number) => 2.1 * Math.pow(Math.sin(Math.PI * clamp(0.05 + t * 0.9)), 0.3), a = i / 12, b = (i + 1) / 12, za = (a - 0.5) * L, zb = (b - 0.5) * L;
      s.quad([P(b), -0.4, zb], [P(a), -0.4, za], [P(a), 0.95, za], [P(b), 0.95, zb], dk); s.quad([-P(a), -0.4, za], [-P(b), -0.4, zb], [-P(b), 0.95, zb], [-P(a), 0.95, za], dk);
      s.quad([-P(b), 0.9, zb], [P(b), 0.9, zb], [P(a), 0.9, za], [-P(a), 0.9, za], rgb(0x8a8a84));
    }
    for (const [z0, z1] of [[-8, -0.8], [2.2, 8.6]]) {
      for (const q of [1, -1]) k.g.paneQuad([q * 1.75, 1.3, q > 0 ? z1 : z0], [q * 1.75, 1.3, q > 0 ? z0 : z1], [q * 1.75, 2.35, q > 0 ? z0 : z1], [q * 1.75, 2.35, q > 0 ? z1 : z0], z1 - z0, 1.05, G.shop, 0.4, wh);
      s.box(-1.78, 0.9, z0, 1.78, 1.3, z1, wh, 'y');
      k.g.pane(-1.7, 1.7, 1.3, 2.35, z1, G.shop, 0.4, wh); k.g.paneQuad([1.7, 1.3, z0], [-1.7, 1.3, z0], [-1.7, 2.35, z0], [1.7, 2.35, z0], 3.4, 1.05, G.shop, 0.4, wh);
    }
    s.box(-1.95, 2.35, -8.6, 1.95, 2.5, 9, wh);
    s.box(-0.9, 2.5, -6.8, 0.9, 3.5, -5, wh); 
    for (let i = 0; i < 5; i++) s.add(createFigure('stand', { coat: [0x7a3a30, 0x33475a, 0x8a8172][i % 3], trousers: 0x26282e, head: 0xc99c7d, hat: 0x2a1c14, bulk: 0.3 }), -1 + (i % 3) * 0.9, 0.9, -0.2 + i * 0.4, i);
    for (const z of [-7.5, 0.7, 7.5]) lantern(k, 0, 2.05, z, 0.5, [0.1, 0.1, 0.1]);
  }

  /* ───────── the quay's people and things ───────── */

  private buildLife(k: Kit) {
    const s = k.s, r = rng(8);
    place(k, 0, 0, 0);
    // striped mooring poles before the red palace, bare oak posts along the quay
    const pole = (x: number, z: number, a: number, b: number) => {
      s.mat = M.plain;
      const p: [number, number][] = [];
      for (let i = 0; i <= 26; i++) p.push([0.1, -1.5 + i * 0.19]);
      s.lathe(p, x, z, 12, (i, j) => (Math.floor((i + j * 1.15) / 3) % 2 ? rgb(a) : rgb(b)));
      s.lathe([[0.1, 3.44], [0.15, 3.47], [0.13, 3.6], [0.05, 3.72], [0, 3.8]], x, z, 12, rgb(0xc79a3e));
    };
    for (const z of [6.4, 2.2, -3.4, -7.6]) pole(LEFT + 1.9, z, 0x1f3f74, 0xe9e4d6);
    for (const z of [-20.5, -24.6, -29.4]) pole(LEFT + 1.7, z, 0x8c1f26, 0xe9e4d6);
    s.mat = M.wood;
    for (const z of [-5.4, -17.1, -18.2, -29.6, 3.2]) s.lathe([[0.12, -2], [0.12, 0.3], [0.085, 0.42], [0.11, 0.6], [0.1, 1.95 + (z % 2) * 0.1], [0.04, 2.05], [0, 2.06]], -0.45, z, 9, (i, j) => (j < 1 ? rgb(0x2a3320) : rgb(0x5b4a3a, 0.8 + ((i * 3) % 4) * 0.12)));

    /* ── wine bar: barrels, plates, lantern, chalkboard ── */
    const bz = -7.6;
    place(k, 0, Q, 0);
    const barrel = (x: number, z: number) => {
      s.mat = M.wood;
      s.lathe([[0.27, 0], [0.33, 0.25], [0.35, 0.47], [0.33, 0.7], [0.27, 0.95], [0, 0.951]], x, z, 16, (i) => rgb(0x7a5230, 0.85 + (i % 3) * 0.12));
      s.mat = M.metal;
      for (const [h, q] of [[0.1, 0.305], [0.3, 0.345], [0.64, 0.345], [0.85, 0.305]]) s.lathe([[q, h], [q, h + 0.045]], x, z, 16, rgb(0x3a3a3c));
      s.mat = M.plain;
      s.lathe([[0.1, 0.955], [0.15, 0.972], [0.14, 0.974], [0, 0.965]], x + 0.08, z - 0.06, 14, rgb(0xf0ebdf));
      for (let i = 0; i < 4; i++) { const a = i * 1.57; s.box(x + 0.08 + Math.cos(a) * 0.075 - 0.03, 0.97, z - 0.06 + Math.sin(a) * 0.075 - 0.02, x + 0.08 + Math.cos(a) * 0.075 + 0.03, 0.992, z - 0.06 + Math.sin(a) * 0.075 + 0.02, rgb(0xcf9a52)); s.box(x + 0.08 + Math.cos(a) * 0.075 - 0.024, 0.992, z - 0.06 + Math.sin(a) * 0.075 - 0.016, x + 0.08 + Math.cos(a) * 0.075 + 0.024, 1.008, z - 0.06 + Math.sin(a) * 0.075 + 0.016, rgb([0xf4efe2, 0xb8432e, 0xe6b7a0, 0x5f7a3a][i])); }
      wineGlass(k, x - 0.13, 0.952, z + 0.08, rgb(0x5a0f1c)); wineGlass(k, x - 0.02, 0.952, z + 0.16, rgb(0xd9b24a));
    };
    barrel(3.35, bz); barrel(3.3, bz - 2.6); barrel(3.45, bz + 2.4);
    s.mat = M.plain;
    s.add(createFigure('stand', { coat: 0x5c6b5a, trousers: 0x2b2c32, head: 0xc99c7d, hat: 0x9a948a, bulk: 0.35 }), 3.0, 0, bz - 3.1, Math.PI + 0.3);
    s.add(createFigure('stand', { coat: 0x86342c, trousers: 0x24262c, head: 0xb98a6a, hat: 0x2a1c14, bulk: 0.3 }), 3.6, 0, bz - 2.0, 0.4);
    s.mat = M.wood;
    s.box(3.88, 0, bz + 4.2, 4.0, 1.05, bz + 4.85, rgb(0x5a3a22)); s.box(3.855, 0.16, bz + 4.27, 3.88, 0.98, bz + 4.78, rgb(0x1d2321));
    s.mat = M.plain;
    for (let i = 0; i < 6; i++) s.box(3.85, 0.84 - i * 0.11, bz + 4.33, 3.856, 0.862 - i * 0.11, bz + 4.52 + r() * 0.2, rgb(0xcfd0c6));
    lantern(k, FACE - 0.34, 2.72, bz - 4.5, 0.95, [0.02, 0.02, 0.02]);
    lantern(k, FACE - 0.34, 2.72, bz + 3.6, 0.95, [0.02, 0.02, 0.02]);
    s.mat = M.metal;
    for (const z of [bz - 4.5, bz + 3.6]) s.beam([FACE, 3.2, z], [FACE - 0.34, 3.3, z], 0.03, [0.02, 0.02, 0.02]);
    this.u.uLamps.value[4].set(FACE - 0.5, Q + 2.7, bz - 3.6, 0.32);
    this.u.uLamps.value[5].set(FACE - 0.5, Q + 2.7, bz + 3.0, 0.32);
    this.sign('OSTERIA  DA  NANE', FACE - 0.08, Q + 3.17, bz - 0.4, 3.9, 0.36);

    /* ── the oar-maker: bench, finished oarlocks, oars against the wall ── */
    s.mat = M.wood;
    const tz = -16.2;
    s.box(3.0, 0.78, tz - 0.4, 3.75, 0.86, tz + 1.1, rgb(0x9a7446));
    for (const [x, z] of [[3.05, tz - 0.35], [3.65, tz - 0.35], [3.05, tz + 1.0], [3.65, tz + 1.0]]) s.box(x, 0, z, x + 0.07, 0.78, z + 0.07, rgb(0x7a5a36));
    for (let i = 0; i < 4; i++) {
      // a forcola: a twisted walnut fork
      const z = tz - 0.2 + i * 0.36, x = 3.42, c = rgb([0x5c3a20, 0x7a4d29, 0x4a2d18, 0x8a5c34][i]);
      s.beam([x, 0.86, z], [x - 0.03, 1.08, z + 0.02], 0.11, c); s.beam([x - 0.03, 1.05, z + 0.02], [x + 0.07, 1.22, z + 0.05], 0.09, c); s.beam([x + 0.07, 1.2, z + 0.05], [x - 0.04, 1.36, z + 0.02], 0.06, c); s.beam([x - 0.02, 1.08, z], [x - 0.13, 1.17, z - 0.03], 0.055, c);
    }
    for (let i = 0; i < 5; i++) { const z = tz - 1.8 - i * 0.22; s.beam([FACE - 0.5, 0.02, z], [FACE - 0.06, 3.3, z - 0.1], 0.05, rgb(0xa88254, 0.85 + (i % 3) * 0.12)); s.quad([FACE - 0.62, 0.02, z - 0.08], [FACE - 0.62, 0.02, z + 0.08], [FACE - 0.5, 1.0, z + 0.06], [FACE - 0.5, 1.0, z - 0.06], rgb(0xb08a5a)); }
    s.box(2.75, 0, tz - 1.6, 3.1, 0.45, tz - 1.25, rgb(0x7a5a36));
    s.mat = M.plain;
    s.add(createFigure('stand', { coat: 0x3a5468, trousers: 0x4a4238, head: 0xb98a6a, hat: 0xb9b4a8, bulk: 0.35 }), 2.95, 0, tz - 1.0, Math.PI - 0.55);
    for (let i = 0; i < 40; i++) { const x = 2.4 + r() * 1.5, z = tz - 1.6 + r() * 2.8; s.box(x, 0.002, z, x + 0.03 + r() * 0.05, 0.012, z + 0.02, rgb(0xc9a06a)); }

    // washing on a line, two storeys up
    const lz0 = 12.4, lz1 = 20.2, ly = 6.1, lx = FACE - 0.75;
    s.mat = M.metal;
    s.beam([lx, ly, lz0], [lx, ly, lz1], 0.012, rgb(0x8a8a84));
    for (const z of [lz0, lz1]) s.beam([FACE, ly, z], [lx, ly, z], 0.03, rgb(0x4a4a48));
    s.mat = M.plain;
    for (let z = lz0 + 0.3; z < lz1 - 0.6;) { const w = 0.35 + r() * 0.75, h = 0.5 + r() * 0.7, c = rgb([0xefeae0, 0xd9dfe6, 0xc9574a, 0xe9d9b0, 0x5f7f9a, 0xefeae0][(r() * 6) | 0]), d = (r() - 0.5) * 0.12; s.quad([lx + d, ly - h, z], [lx + d, ly - h, z + w], [lx, ly, z + w], [lx, ly, z], c); s.quad([lx + d, ly - h, z + w], [lx + d, ly - h, z], [lx, ly, z], [lx, ly, z + w], c); z += w + 0.08; }
    // terracotta pots by the doors
    for (const [z, q] of [[1.4, 0.26], [0.7, 0.2], [-21.2, 0.24], [-24.6, 0.28], [-25.3, 0.2]] as const) {
      s.lathe([[q * 0.72, 0], [q, q * 1.7], [q * 1.1, q * 1.75], [q * 1.1, q * 1.95], [0, q * 1.9]], 3.85, z, 12, rgb(0xb4623c));
      for (let i = 0; i < 150; i++) {
        // single leaves and petals, each at its own angle
        const a = r() * 6.283, d = Math.sqrt(r()) * q * 1.35, h = q * 1.9 + r() * q * 2.1 * (1.15 - (d / q) * 0.5), flower = r() < 0.2, w = flower ? 0.02 + r() * 0.012 : 0.022 + r() * 0.03;
        const X = 3.85 + Math.cos(a) * d, Z = z + Math.sin(a) * d, b = r() * 6.283, t = 0.3 + r() * 0.9, ux = Math.cos(b) * w, uz = Math.sin(b) * w, vx = -Math.sin(b) * w * 1.7 * Math.cos(t), vz = Math.cos(b) * w * 1.7 * Math.cos(t), vy = w * 1.7 * Math.sin(t);
        const A: V3 = [X - vx, h - vy, Z - vz], B: V3 = [X + ux, h, Z + uz], C: V3 = [X + vx, h + vy, Z + vz], D: V3 = [X - ux, h, Z - uz], col = flower ? rgb(0xd9a0b0, 0.8 + r() * 0.4) : rgb(0x47692f, 0.6 + r() * 0.8);
        s.quad(A, B, C, D, col); s.quad(D, C, B, A, col);
      }
    }
    // walkers
    for (const [x, z, a, c, h] of [[2.9, -41, 0.1, 0x2f3a46, 0x17130f], [2.2, -41.6, -0.1, 0xa8885a, 0x59402a], [1.9, -52, Math.PI, 0x6a3034, 0x2a1c14]] as const) s.add(createFigure('stand', { coat: c, trousers: 0x25262c, head: 0xc99c7d, hat: h, bulk: 0.35 }), x, 0, z, a);
    place(k, 0, 0, 0);
    s.add(createFigure('stand', { coat: 0x7a6a52, trousers: 0x2b2c32, head: 0xc99c7d, hat: 0x3a281c, bulk: 0.35 }), -10.4, deck(-10.4), ZB + 0.3, -1.2);
    // light in the water gate
    this.u.uLamps.value[6].set(LEFT + 0.6, 2.9, 0, 0.26);
    lantern(k, LEFT + 0.35, 2.75, 1.9, 0.8, [0.02, 0.02, 0.02]);
  }

  private sign(text: string, x: number, y: number, z: number, w: number, h: number) {
    const c = document.createElement('canvas');
    c.width = 768; c.height = Math.round((768 * h) / w);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `600 ${c.height * 0.8}px "Cormorant Garamond", Georgia, serif`;
    g.fillText(text, 384, c.height * 0.55, 750);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateY(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: tex }, uAmbientSky: this.u.uAmbientSky, uSunColor: this.u.uSunColor, uLamp: this.u.uLamp },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec3 uAmbientSky, uSunColor; uniform float uLamp; void main(){ gl_FragColor = vec4(vec3(0.12, 0.05, 0.03) * (uAmbientSky + uSunColor * 0.2 + uLamp * vec3(1.6, 0.9, 0.5)), texture2D(map, vUv).a * 0.92); }`,
    }));
    m.position.set(x, y, z);
    m.renderOrder = 4;
    this.scene.add(m);
  }

  /* ───────── across the wide canal ───────── */

  private buildGrandCanal(k: Kit) {
    salute(k, -21, -236, 0);
    const s = k.s, st = rgb(0xdcd4c2);
    // palaces to the right of the church, up the canal
    let x = 14;
    for (let i = 0; i < 13; i++) {
      const W = [15, 12, 18, 11, 14][i % 5], z = -206 + Math.pow(i / 13, 2) * 46;
      place(k, x, 0, z, -0.02 - i * 0.012);
      palazzo(k, { W, seed: 120 + i, lod: 1, col: [0xc9785a, 0xe3cb98, 0xb4563c, 0xd9d0ba, 0xd59a6a, 0xe0b0a0][i % 6], style: (['gothic', 'renaissance', 'plain'] as const)[i % 3], base: 'water', floors: 3 });
      x += W + 0.2;
    }
    // the long low customs house running out to the point, with its golden globe
    place(k, 0, 0, 0);
    s.mat = M.ashlar;
    s.box(-122, -2, -236, -50, 1.5, -204, st, 'y');
    for (let i = 0; i < 9; i++) {
      const a = -112 + i * 6.9;
      s.box(a, 1.5, -230, a + 6.9, 8, -210, rgb(0xd2c8b2), 'y');
      k.g.at(a, 1.5, -210); k.g.pane(1.5, 5.4, 0.2, 4.6, 0.03, G.void, 0.3);
      s.box(a, 1.5, -210, a + 0.8, 8, -209.5, st, 'zy');
      s.mat = M.tile;
      s.quad([a, 8, -209.4], [a + 6.9, 8, -209.4], [a + 6.9, 10.6, -220], [a, 10.6, -220], rgb(0xb0623e)); s.quad([a + 6.9, 8, -230.6], [a, 8, -230.6], [a, 10.6, -220], [a + 6.9, 10.6, -220], rgb(0xb0623e));
      s.mat = M.ashlar;
    }
    s.box(-118, 1.5, -228, -108, 11, -212, st, 'y'); s.box(-116, 11, -224.5, -110, 16, -215.5, rgb(0xd2c8b2), 'y');
    s.mat = M.metal;
    s.lathe([[0.9, 16], [0.6, 18], [1.9, 19.2], [2.6, 21.2], [1.9, 23.2], [0.2, 24], [0.15, 27], [0, 27]], -113, -220, 16, rgb(0xd2a040));
    // the island church across the basin, further shores in the haze
    const gx = -300, gz = -560;
    s.mat = M.ashlar;
    s.box(gx - 60, -1, gz - 40, gx + 70, 2, gz + 20, st);
    s.box(gx - 14, 2, gz - 40, gx + 14, 21, gz + 4, rgb(0xb9704e)); s.box(gx - 9, 2, gz + 4, gx + 9, 24, gz + 6, st); s.tri([gx - 9, 24, gz + 6], [gx + 9, 24, gz + 6], [gx, 30, gz + 6], st);
    s.mat = M.zinc;
    s.lathe([[7.5, 21], [7.5, 29], [7.8, 30], [7, 34], [4.4, 37.5], [1.2, 39], [1.2, 43], [0, 46]], gx, gz - 22, 20, rgb(0x8f9ba1));
    campanile(k, gx + 34, gz - 20, 44, 7.5, 2);
    s.mat = M.far;
    const r = rng(77);
    for (let i = 0; i < 150; i++) {
      const u = i / 150, X = -760 + u * 1500, Z = -900 + Math.sin(u * 5) * 60 + r() * 60, w = 14 + r() * 22, h = 8 + r() * 8;
      if (X > -420 && X < -150 && r() < 0.6) continue;
      s.at(X, 0, Z); s.mat = M.far;
      const c = rgb([0xc98f63, 0xdcb878, 0xb5654c, 0xe0c391, 0xd9d0ba][(r() * 5) | 0]);
      s.panel(-w / 2, w / 2, -1, h, 6, c); s.quad([w / 2, -1, 6], [w / 2, -1, -6], [w / 2, h, -6], [w / 2, h, 6], c); s.quad([-w / 2, -1, -6], [-w / 2, -1, 6], [-w / 2, h, 6], [-w / 2, h, -6], c);
      s.mat = M.tile;
      s.quad([-w / 2, h, 6.3], [w / 2, h, 6.3], [w / 2, h + 3, 0], [-w / 2, h + 3, 0], rgb(0xb0623e));
    }
    for (const [X, H] of [[-520, 38], [120, 46], [330, 40]] as const) campanile(k, X, -905, H, 6.5, 0);
    // oak piles marking the channel
    s.mat = M.wood;
    for (const [X, Z] of [[-70, -150], [-86, -178], [-104, -140], [40, -110], [-130, -260], [-160, -330]] as const) for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283; s.beam([X + Math.cos(a) * 0.9, -2, Z + Math.sin(a) * 0.9], [X + Math.cos(a) * 0.15, 3.4, Z + Math.sin(a) * 0.15], 0.34, rgb(0x5b4a3a)); }
    // landing stage at the mouth
    s.at(0, 0, 0);
    this.u.uRows.value[0].set(24, 4.5, -203, 0);
  }

  /* ───────── state ───────── */

  protected onWeather(w: Weather, immediate: boolean) {
    this.atmo.setOvercast(w === 'rain' ? 0.88 : w === 'fog' ? 0.62 : w === 'cloudy' ? 0.5 : 0, immediate);
    this.atmo.setFog(w === 'fog' ? 0.0125 : w === 'rain' ? 0.0022 : 0.00065, immediate);
    this.tCover = w === 'rain' ? 0.95 : w === 'fog' ? 0.85 : w === 'cloudy' ? 0.7 : 0.3;
    this.wet = w === 'rain' ? 1 : w === 'fog' ? 0.35 : 0;
    this.rain.intensity = w === 'rain' ? 0.8 : 0;
    this.water.rain = w === 'rain' ? 1 : 0;
    if (immediate) { this.clouds.uCsCover.value = this.tCover; this.u.uWet.value = this.wet; }
    this.onTime(0, immediate);
  }

  protected onTime(_h: number, immediate: boolean) {
    const n = this.night, low = clamp(1 - this.atmo.elevation / 16) * (1 - n), o = this.atmo.tuning.overcast;
    this.ctx.post.setLook(
      { exposure: lerp(0.7, 1.25, n) + low * (0.42 + o * 0.3) + o * 0.12 * (1 - n), bloom: 0.2 + 0.16 * n, bloomThreshold: lerp(1.35, 1.0, n), contrast: 1.08, saturation: 1.07, vignette: 0.34, grain: 0.026, temperature: 0.02 + low * 0.05 },
      immediate,
    );
  }

  protected tick(dt: number, time: number) {
    const u = this.u, n = this.night;
    this.onTime(this.tod, false);
    this.shadow.update(this.ctx.renderer, this.atmo.lightDir);
    this.clouds.uCsCover.value += (this.tCover - this.clouds.uCsCover.value) * (1 - Math.exp(-dt * 0.6));
    u.uWet.value = damp(u.uWet.value, this.wet, 0.5, dt);
    const oc = this.atmo.tuning.overcast, el = this.atmo.elevation - oc * 5;
    u.uLamp.value = smoothstep(4.5, -1, el);
    u.uLit.value = smoothstep(7, -3, el) * (this.tod > 0.8 && this.tod < 5.5 ? 0.1 : 0.5);
    u.uGlow.value.setRGB(0.07, 0.058, 0.05).multiplyScalar(n * 1.4);
    u.uTide.value.z = smoothstep(4, 20, this.atmo.elevation) * (1 - oc);

    this.moored.forEach((g, i) => { g.position.y = 0.02 + Math.sin(time * 0.9 + i * 2) * 0.022; g.rotation.z = Math.sin(time * 0.75 + i) * 0.022; g.rotation.x = Math.sin(time * 0.6 + i * 1.7) * 0.006; });
    // the hired gondola comes up the canal, slips under the bridge and out into the wide water
    const T = 150, ph = ((time + 34) % T) / T, z = 46 - ph * 150;
    this.rowed.position.set(-6.4 + Math.sin(z * 0.045) * 0.7, 0.02 + Math.sin(time * 1.1) * 0.02, z);
    this.rowed.rotation.set(0, -Math.cos(z * 0.045) * 0.03, Math.sin(time * 1.35) * 0.028 + 0.03);
    this.oar.rotation.set(Math.sin(time * 1.7) * 0.32 + 0.25, 0, 0.42 + Math.cos(time * 1.7) * 0.07);
    this.water.wakes[0].set(this.rowed.position.x, z - 3, 0, -1);
    const f = ((time * 4.2 + 210) % 560) - 280;
    this.ferry.position.set(f, 0.05 + Math.sin(time) * 0.04, -132);
    this.ferry.rotation.y = -Math.PI / 2;
    this.water.wakes[1].set(f + 9, -132, 4, 0);
    this.rain.update(dt);
  }

  render() {
    const { renderer, post } = this.ctx;
    this.water.reflect(renderer, this.scene, this.camera, post.bufferSize, [this.rain]);
    post.render(this.scene, this.camera);
  }

  debug(cmd: string, value?: unknown) {
    const rail = this.rail as any;
    if (cmd === 'stop') rail.progress = rail.target = rail.stops[clamp(Number(value) | 0, 0, rail.stops.length - 1)];
    if (cmd === 'look') this.look.lookAt((value as any).yaw ?? 0, (value as any).pitch ?? 0, true);
  }

  dispose() {
    this.shadow?.dispose();
    this.water?.dispose();
    super.dispose();
  }
}

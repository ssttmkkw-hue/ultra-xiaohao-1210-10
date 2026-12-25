import * as THREE from 'three';
import type { LookOptions } from '@/core/look';
import type { Weather } from '@/core/types';
import { clamp, lerp, rng, smoothstep } from '@/core/math';
import { SkyDome } from '@/gfx/atmosphere';
import { CLOUD_SKY_GLSL, cloudSkyUniforms } from '@/gfx/skyClouds';
import { createFigure, limb, merge, tint } from '@/gfx/figure';
import { Precipitation } from '@/gfx/precip';
import { broadleafGeometry, chalet, church, coniferGeometry, instanced, propMaterial } from '@/gfx/props';
import { Terrain } from '@/gfx/terrain/terrain';
import { shoreX, VALLEY, VALLEY_WATER as WL } from '@/gfx/terrain/valley';
import { PlaceBase, Rail } from '../../placeBase';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** the jetty points up the lake toward the massif */
const DIR = new THREE.Vector2(-0.52, -0.854).normalize();
const ROOT = new THREE.Vector2(3.2, 1.2);
const DECK = WL + 1.05;
const LEN = 30;
const at = (f: number, r = 0): [number, number] => [ROOT.x + DIR.x * f - DIR.y * r, ROOT.y + DIR.y * f + DIR.x * r];
const YAW = Math.atan2(-DIR.x, -DIR.y);

/** Clinker rowing boat, bow toward -z, keel at y = 0. */
function boatGeometry(hull: number, inner: number) {
  const L = 4.2, W = 0.72, H = 0.55, nz = 18, na = 9;
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= nz; i++) {
    const t = i / nz;
    const b = Math.pow(Math.sin(Math.PI * clamp(t * 0.86 + 0.0)), 0.62) * (t > 0.9 ? 0.92 : 1);
    const sheer = H + 0.2 * Math.pow(1 - t, 3) + 0.06 * t * t;
    for (let j = 0; j <= na; j++) {
      const a = (j / na) * Math.PI;
      pos.push(-Math.cos(a) * W * b * (0.55 + 0.45 * Math.abs(Math.cos(a))), sheer * (1 - Math.pow(Math.sin(a), 0.7)) + 0.12 * Math.pow(1 - t, 4), (t - 0.5) * L);
    }
  }
  for (let i = 0; i < nz; i++) for (let j = 0; j < na; j++) {
    const a = i * (na + 1) + j, b = a + 1, c = a + na + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  const ing = out.clone().scale(0.94, 1, 0.97).translate(0, 0.03, 0);
  ing.setIndex([...idx].reverse());
  ing.computeVertexNormals();
  const parts = [tint(out, hull), tint(ing, inner)];
  for (const z of [-0.6, 0.45, 1.4]) parts.push(tint(new THREE.BoxGeometry(1.24 - Math.abs(z) * 0.12, 0.04, 0.24).translate(0, 0.36, z), 0x8d6238));
  return merge(parts);
}

/** 布里恩茨湖畔 — wooden jetty, turquoise lake, chalets and the massif at the head of the valley. */
export default class LakeScene extends PlaceBase {
  readonly id = 'place-ch-lake';
  protected hFov = 80;
  protected maxVFov = 72;
  protected basePitch = 0.02;
  protected sunPeak = 50;
  protected sunAzimuthNoon = 168;

  private terrain!: Terrain;
  private clouds = cloudSkyUniforms();
  private lamps: THREE.ShaderMaterial[] = [];
  private rain!: Precipitation;
  private boat!: THREE.Mesh;
  private steamer!: THREE.Group;
  private flag!: THREE.Mesh;
  private birds!: THREE.InstancedMesh;
  private tCover = 0.4;

  /** the sun sweeps over the lake: raking light in the morning, down-lake at sunset so the massif glows */
  setTimeOfDay(hours: number, immediate = false) {
    this.tod = hours;
    const k = Math.sin(((hours - 6) / 12) * Math.PI);
    this.atmo.setSun(k >= 0 ? k * this.sunPeak : k * 45, 298 + (hours - 12) * 7.5, immediate);
    this.onTime(hours, immediate);
  }

  protected lookOptions(): LookOptions {
    return { yawLimit: 2.7, pitchLimit: [-0.5, 0.6], sway: 0.003 };
  }

  protected build() {
    const { renderer, quality } = this.ctx;
    const tier = quality.tier;
    this.camera.near = 0.15;
    this.camera.far = 60000;
    this.atmo.tuning.fogFalloff = 0.0011;
    this.scene.add(new SkyDome(this.atmo, CLOUD_SKY_GLSL, this.clouds));
    this.terrain = new Terrain(renderer, this.atmo, VALLEY, { tier, center: [-900, -1500], baseCell: 0.5, levels: tier === 0 ? 12 : 13, minWave: 0.25, cloudShadow: 0.35 });
    this.scene.add(this.terrain.object);
    const h = (x: number, z: number) => this.terrain.field.heightAt(x, z);

    const solid = propMaterial(this.atmo, { grain: 0.7, gloss: 0.05 });
    const glow = propMaterial(this.atmo, { glow: true });
    const wood = propMaterial(this.atmo, { grain: 1.1, gloss: 0.12 });
    const leaf = propMaterial(this.atmo, { translucent: 0.55, sway: 0.05, side: THREE.DoubleSide });
    this.lamps = [solid, glow, wood, leaf];
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => {
      const o = new THREE.Mesh(g, m);
      this.scene.add(o);
      return o;
    };

    /* ── buildings ── */
    const r = rng(1907);
    const face = (x: number, z: number, tx: number, tz: number) => Math.atan2(-(tx - x), -(tz - z));
    const lots: [number, number, number, number][] = [
      [-1.5, -31, 1, 0.35], [21, -17, 2, 0.12], [16, -50, 3, -0.1], [36, -34, 4, 0.2], [30, 14, 5, 0.15], [44, -66, 6, 0], [58, 2, 7, 0.1], [24, 44, 8, -0.2], [62, -40, 9, 0.3], [17, -84, 10, 0], [48, 40, 11, 0.1],
    ];
    const S: THREE.BufferGeometry[] = [], G: THREE.BufferGeometry[] = [];
    const occupied: [number, number, number][] = [[ROOT.x, ROOT.y, 9]];
    for (const [ox, z, seed, dy] of lots) {
      const x = shoreX(z) + 12 + Math.abs(ox) * 0.9;
      const b = chalet(seed);
      const ry = face(x, z, x - 30, z + (seed % 3) * 14 - 8) + dy;
      const y = Math.min(h(x, z), h(x - 4, z), h(x + 4, z)) + 0.25;
      for (const [g, list] of [[b.solid, S], [b.glow, G]] as const) list.push(g.rotateY(ry).translate(x, y, z));
      occupied.push([x, z, 9]);
    }
    const chz = 38, chx = shoreX(chz) + 13;
    const c = church(20);
    const cy = h(chx, chz) + 0.1;
    S.push(c.solid.rotateY(Math.PI / 2).translate(chx, cy, chz));
    G.push(c.glow.rotateY(Math.PI / 2).translate(chx, cy, chz));
    occupied.push([chx + 5, chz, 12]);
    // station halt + parked red railcar further along the shore road
    const sz = -118, sx = shoreX(sz) + 34, sy = h(sx, sz) + 0.4;
    S.push(this.railcar().rotateY(0.12).translate(sx, sy, sz));
    occupied.push([sx, sz, 20]);
    add(merge(S), solid);
    add(merge(G), glow);

    /* ── jetty ── */
    const J: THREE.BufferGeometry[] = [];
    for (let f = -1.5; f < LEN; f += 0.2) {
      const w = 2.5 + (r() - 0.5) * 0.12;
      const col = new THREE.Color(0x8b7a66).multiplyScalar(0.74 + r() * 0.42);
      J.push(tint(new THREE.BoxGeometry(w, 0.055, 0.201).translate((r() - 0.5) * 0.05, DECK - 0.03 + (r() - 0.5) * 0.006, -f), col));
    }
    J.push(tint(new THREE.BoxGeometry(2.3, 0.03, LEN).translate(0, DECK - 0.075, -LEN / 2), 0x4a3d31));
    for (const s of [-1.02, 1.02]) J.push(tint(new THREE.BoxGeometry(0.16, 0.2, LEN).translate(s, DECK - 0.17, -LEN / 2), 0x4d4036));
    for (let f = 2; f <= LEN; f += 3.9)
      for (const s of [-1.24, 1.24]) {
        const top = DECK + (Math.round(f / 3.9) % 2 === 0 ? 0.62 : 0.12) + r() * 0.06;
        J.push(tint(new THREE.CylinderGeometry(0.115, 0.13, top - WL + 3.2, 11).translate(s, (top + WL - 3.2) / 2, -f), new THREE.Color(0x5b4c3f).multiplyScalar(0.8 + r() * 0.35)));
      }
    // lamp post at the shore end, bench near the tip
    J.push(limb([1.3, DECK, -0.8], [1.3, DECK + 2.7, -0.8], 0.045, 0.035, 0x23272b, 8), tint(new THREE.ConeGeometry(0.2, 0.16, 6).translate(1.3, DECK + 3.02, -0.8), 0x23272b));
    const bz = -LEN + 5.4;
    for (const [y, z] of [[0.46, 0], [0.46, 0.17], [0.72, 0.3], [0.9, 0.34]]) J.push(tint(new THREE.BoxGeometry(1.5, 0.045, 0.14).rotateX(y > 0.5 ? 1.35 : 0).translate(0.35, DECK + y, bz + z), 0x6d5138));
    for (const s of [-0.6, 0.6]) J.push(tint(new THREE.BoxGeometry(0.06, 0.92, 0.06).translate(0.35 + s, DECK + 0.46, bz + 0.3), 0x24282b), tint(new THREE.BoxGeometry(0.06, 0.46, 0.06).translate(0.35 + s, DECK + 0.23, bz - 0.04), 0x24282b));
    add(merge(J).rotateY(YAW).translate(ROOT.x, 0, ROOT.y), wood);
    const lampG = tint(new THREE.CylinderGeometry(0.1, 0.075, 0.24, 6).translate(1.3, DECK + 2.83, -0.8), 0xffffff);
    add(lampG.rotateY(YAW).translate(ROOT.x, 0, ROOT.y), glow);

    /* ── boats, boathouse, people ── */
    const P: THREE.BufferGeometry[] = [];
    const [ux, uz] = at(-1.5, 7.2);
    const uy = h(ux, uz);
    P.push(boatGeometry(0x7d5836, 0x6b3f1e).rotateX(Math.PI).rotateY(0.5).translate(ux, uy + 1.12, uz));
    for (const s of [-1.1, 1.1]) for (const k of [-0.35, 0.35]) P.push(limb([ux + s * 0.48 + k, uy + 0.62, uz + s * 0.9], [ux + s * 0.48 + k * 1.7, uy, uz + s * 0.9], 0.035, 0.035, 0x6d5539, 6));
    const [mx, mz] = at(-2.6, 6.6);
    P.push(createFigure('bend', { coat: 0x33506e, trousers: 0x2c3f57, head: 0xc09478, hat: 0x5d5a52, bulk: 0.35 }).rotateY(-2.1).translate(mx - 0.75, h(mx - 0.75, mz + 0.2), mz + 0.2));
    P.push(tint(new THREE.CylinderGeometry(0.09, 0.08, 0.17, 12).translate(mx + 0.5, h(mx, mz) + 0.09, mz + 0.9), 0xb8b2a2));
    // boathouse over the shore
    const [hx, hz] = at(-3, 13.5);
    const hy = h(hx, hz);
    const bh: THREE.BufferGeometry[] = [];
    bh.push(tint(new THREE.BoxGeometry(5, 3.4, 7.4).translate(0, 1.1, 0), 0x5e4430));
    const tri = new THREE.Shape(); tri.moveTo(-2.5, 0); tri.lineTo(2.5, 0); tri.lineTo(0, 1.5);
    bh.push(tint(new THREE.ExtrudeGeometry(tri, { depth: 7.4, bevelEnabled: false }).translate(0, 2.8, -3.7), 0x5e4430));
    for (const s of [-1, 1]) bh.push(tint(new THREE.BoxGeometry(3.5, 0.14, 8.6).translate(s * 1.75, 0.07, 0).rotateZ(-s * 0.5404).translate(0, 4.33, 0), 0x4a3f39));
    bh.push(tint(new THREE.BoxGeometry(3.2, 2.3, 0.1).translate(0, 1.0, -3.72), 0x1a120c), tint(new THREE.BoxGeometry(0.9, 1.9, 0.1).translate(1.2, 1.0, 3.74), 0x7a2a1c));
    P.push(merge(bh).rotateY(1.25).translate(hx, hy + 0.2, hz));
    occupied.push([hx, hz, 7]);
    // flagpole
    const [fx, fz] = at(-4.5, -4.6);
    P.push(limb([fx, h(fx, fz), fz], [fx, h(fx, fz) + 8.2, fz], 0.05, 0.03, 0xd9d6cf, 8));
    // terrace tables in front of the first chalet
    const [tx, tz] = [shoreX(-22) + 5.2, -22];
    for (let i = 0; i < 3; i++) {
      const x = tx + i * 2.4, z = tz + (i % 2) * 1.7, y = h(x, z);
      P.push(tint(new THREE.CylinderGeometry(0.42, 0.42, 0.04, 18).translate(x, y + 0.74, z), 0xb98e5c), limb([x, y, z], [x, y + 2.35, z], 0.025, 0.02, 0xcfc8ba, 6));
      P.push(tint(new THREE.ConeGeometry(1.35, 0.42, 10, 1, true).translate(x, y + 2.35, z), i % 2 ? 0xe7dfcf : 0xa3271f), tint(new THREE.ConeGeometry(1.33, 0.4, 10, 1, true).scale(1, -1, -1).rotateX(Math.PI).translate(x, y + 2.33, z), 0x8d7a68));
      for (const a of [0.4, 2.6, 4.4]) P.push(tint(new THREE.CylinderGeometry(0.19, 0.17, 0.45, 10).translate(x + Math.cos(a) * 0.78, y + 0.23, z + Math.sin(a) * 0.78), 0x7c5533));
    }
    // low stone wall along the promenade
    for (let z = -70; z < 60; z += 0.62) {
      const x = shoreX(z) + 3.4 + Math.sin(z * 0.2) * 0.12;
      if (Math.hypot(x - ROOT.x, z - ROOT.y) < 3.4 || Math.hypot(x - ux, z - uz) < 4.4 || Math.hypot(x - hx, z - hz) < 6) continue;
      P.push(tint(new THREE.BoxGeometry(0.42, 0.46 + r() * 0.05, 0.625).rotateY((r() - 0.5) * 0.1).translate(x, h(x, z) + 0.2, z), new THREE.Color(0x8b877d).multiplyScalar(0.7 + r() * 0.45)));
    }
    add(merge(P), solid);
    this.flag = new THREE.Mesh(this.flagGeometry(), solid);
    this.flag.position.set(fx, h(fx, fz) + 7.2, fz);
    this.scene.add(this.flag);

    const [rx, rz] = at(15.5, -2.35);
    this.boat = add(boatGeometry(0x1f5c63, 0x9c7547), wood);
    this.boat.position.set(rx, WL - 0.16, rz);
    this.boat.rotation.y = YAW + 0.06;

    this.steamer = this.buildSteamer(solid, glow);

    /* ── vegetation ── */
    const free = (x: number, z: number, m: number) => occupied.every(([a, b, d]) => Math.hypot(x - a, z - b) > d + m) && x > shoreX(z) + 5;
    const kinds = [0, 1, 2].map((k) => coniferGeometry(11 + k, tier === 0 ? 7 : 10, tier === 0 ? 8 : 12, 0.85 + k * 0.18));
    const nT = [320, 750, 1400][tier];
    const lists: Parameters<typeof instanced>[2][] = [[], [], []];
    const pts: { x: number; z: number }[] = [];
    for (let i = 0; i < nT * 3 && pts.length < nT; i++) {
      const z = (r() - 0.5) * 1100 - 60;
      const x = shoreX(z) + 20 + Math.pow(r(), 0.8) * 520;
      const inVillage = Math.hypot(x - 35, z + 15) < 92;
      const clump = Math.sin(x * 0.021 + 1) * Math.sin(z * 0.017) + Math.sin(x * 0.05) * 0.4;
      if ((inVillage && r() > 0.03) || (!inVillage && clump < 0.15 && r() > 0.08) || !free(x, z, 3)) continue;
      pts.push({ x, z });
    }
    pts.forEach(({ x, z }, i) => lists[i % 3].push({ x, z, y: h(x, z) - 0.3, s: 11 + r() * 15, ry: r() * 6.28, sy: 0.9 + r() * 0.3, tint: 0.75 + r() * 0.5 }));
    lists.forEach((l, k) => this.scene.add(instanced(kinds[k], leaf, l)));
    const broad: Parameters<typeof instanced>[2] = [];
    for (let i = 0; i < 400 && broad.length < 34; i++) {
      const z = (r() - 0.5) * 190 - 10, x = shoreX(z) + 7 + r() * 80;
      if (free(x, z, 2.5) && Math.hypot(x - ROOT.x, z - ROOT.y) > 15) broad.push({ x, z, y: h(x, z) - 0.2, s: 6.5 + r() * 6, ry: r() * 6.28, tint: 0.8 + r() * 0.45 });
    }
    this.scene.add(instanced(broadleafGeometry(5, tier === 0 ? 2 : 3), leaf, broad));
    this.scene.add(this.grass([4500, 12000, 24000][tier], leaf, free));

    this.birds = this.buildBirds();
    this.rain = new Precipitation(this.atmo, { kind: 'rain', count: [2200, 3600, 5000][tier] });
    this.scene.add(this.rain);

    /* ── camera path & hotspots ── */
    const eye = 1.62;
    const [a0, b0] = at(-7.5, 0.9), [a1, b1] = at(-2, 0.1), [a2, b2] = at(11, 0.15), [a3, b3] = at(22.2, -0.25);
    this.rail = new Rail([v3(a0, h(a0, b0) + eye + 0.25, b0), v3(a1, DECK + eye, b1), v3(a2, DECK + eye, b2), v3(a3, DECK + eye, b3)], [0, 0.55, 1], 0);
    const [ja, jb] = at(17, 0.2);
    this.addHotspot('jetty', v3(ja, DECK + 0.4, jb));
    this.addHotspot('boatman', v3(mx - 0.6, h(mx, mz) + 1.95, mz));
    const [ba, bb] = at(LEN - 5.4, 0.35);
    this.addHotspot('bench', v3(ba, DECK + 1.25, bb));
    this.addHotspot('fondue', v3(tx + 2.4, h(tx, tz) + 1.6, tz + 1.7));
    this.addHotspot('chocolate', v3(tx + 6.5, h(tx, tz) + 3.1, tz - 3));
    this.addHotspot('station', v3(sx, sy + 4.6, sz));
    this.addHotspot('chapel', v3(chx - 4, cy + 7, chz), { hidden: true });
  }

  private railcar() {
    const red = 0xa81c1c, g: THREE.BufferGeometry[] = [];
    for (const z of [-9.2, 9.2]) {
      g.push(tint(new THREE.BoxGeometry(2.7, 1.5, 17.6).translate(0, 1.45, z), red), tint(new THREE.BoxGeometry(2.64, 0.95, 17.5).translate(0, 2.65, z), 0x1a2228), tint(new THREE.BoxGeometry(2.7, 0.28, 17.6).translate(0, 3.25, z), red), tint(new THREE.BoxGeometry(2.4, 0.3, 17.2).translate(0, 3.5, z), 0xb9b9b4), tint(new THREE.BoxGeometry(2.3, 0.6, 15).translate(0, 0.45, z), 0x1b1b1c));
      for (let i = -8; i <= 8; i += 2) g.push(tint(new THREE.BoxGeometry(2.72, 0.98, 0.18).translate(0, 2.65, z + i), red));
    }
    return merge(g);
  }

  private flagGeometry() {
    const g = new THREE.PlaneGeometry(1.5, 1.5, 24, 24).translate(0.78, 0, 0).toNonIndexed();
    const p = g.attributes.position as THREE.BufferAttribute;
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i += 3) {
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 - 0.78, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const cross = (Math.abs(x) < 0.156 && Math.abs(y) < 0.48) || (Math.abs(y) < 0.156 && Math.abs(x) < 0.48);
      for (let k = 0; k < 3; k++) (cross ? new THREE.Color(0xf2efe8) : new THREE.Color(0xc8131b)).toArray(c, (i + k) * 3);
    }
    g.deleteAttribute('uv');
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  }

  /** a distant paddle steamer with its wake — scale and life on the water */
  private buildSteamer(solid: THREE.Material, glow: THREE.Material) {
    const w = 0xe9e4d8, g = [
      tint(new THREE.BoxGeometry(7, 2.4, 50).translate(0, 1.1, 0), w), tint(new THREE.ConeGeometry(3.6, 12, 4).rotateY(Math.PI / 4).rotateX(-Math.PI / 2).scale(0.98, 0.34, 1).translate(0, 1.1, -31), w),
      tint(new THREE.BoxGeometry(6.4, 2.3, 36).translate(0, 3.4, 2), 0xd8cfbd), tint(new THREE.BoxGeometry(6.8, 0.2, 40).translate(0, 4.6, 1), 0x6b4a30), tint(new THREE.BoxGeometry(5, 2.1, 16).translate(0, 5.7, -2), w),
      tint(new THREE.CylinderGeometry(0.95, 1.05, 8, 14).translate(0, 9.6, 3), 0xc9a24a), tint(new THREE.CylinderGeometry(0.98, 0.98, 1.2, 14).translate(0, 13.4, 3), 0x1c1c1d), tint(new THREE.BoxGeometry(10.6, 4, 9).translate(0, 2.2, 2), w),
    ];
    const s = new THREE.Group();
    s.add(new THREE.Mesh(merge(g), solid));
    const win: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) for (let z = -14; z < 19; z += 2.4) win.push(tint(new THREE.PlaneGeometry(1.4, 1).rotateY((side * Math.PI) / 2).translate(side * 3.24, 3.6, z), 0xffffff));
    s.add(new THREE.Mesh(merge(win), glow));
    this.scene.add(s);
    return s;
  }

  private grass(count: number, mat: THREE.Material, free: (x: number, z: number, m: number) => boolean) {
    const r = rng(31);
    const tuft: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = r() * 6.28, l = 0.75 + r() * 0.4, lean = 0.25 + r() * 0.5;
      const g = new THREE.BufferGeometry();
      const w = 0.035, x = Math.cos(a), z = Math.sin(a), ox = (r() - 0.5) * 0.9, oz = (r() - 0.5) * 0.9;
      const P = [[ox - z * w, 0, oz + x * w], [ox + z * w, 0, oz - x * w], [ox + x * lean * 0.45 + z * w * 0.7, l * 0.6, oz + z * lean * 0.45 - x * w * 0.7], [ox + x * lean, l, oz + z * lean]];
      const t = [P[0], P[1], P[2], P[0], P[2], P[3]].flat();
      g.setAttribute('position', new THREE.Float32BufferAttribute(t, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(Array(6).fill([0, 1, 0]).flat(), 3));
      const c0 = [0.05, 0.10, 0.02], c1 = [0.115, 0.185, 0.04];
      g.setAttribute('color', new THREE.Float32BufferAttribute([...c0, ...c0, ...c1, ...c0, ...c1, ...c1], 3));
      tuft.push(g);
    }
    const items: Parameters<typeof instanced>[2] = [];
    for (let i = 0; i < count * 3 && items.length < count; i++) {
      const a = r() * 6.28, d = 2 + Math.pow(r(), 0.9) * 38;
      const x = ROOT.x + 9 + Math.cos(a) * d, z = ROOT.y + Math.sin(a) * d;
      if (x < shoreX(z) + 3.9 || Math.abs(x - shoreX(z) - 6.6) < 1.3 || !free(x, z, -3.5)) continue;
      items.push({ x, z, y: this.terrain.field.heightAt(x, z) - 0.03, s: 0.12 + r() * 0.2, ry: r() * 6.28, tint: 0.7 + r() * 0.6 });
    }
    const mat2 = (mat as THREE.ShaderMaterial).clone();
    mat2.uniforms = { ...(mat as THREE.ShaderMaterial).uniforms, uSway: { value: 9 } };
    mat2.side = THREE.DoubleSide;
    return instanced(merge(tuft), mat2, items);
  }

  private buildBirds() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.35, -0.12, 0, 0.1, -1, 0.22, 0.12, 0, 0, -0.35, 1, 0.22, 0.12, 0.12, 0, 0.1, 0, 0, -0.35, 0.12, 0, 0.1, -0.12, 0, 0.1], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array(9).fill([0, 1, 0]).flat(), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array(27).fill(0.62), 3));
    const m = propMaterial(this.atmo, { side: THREE.DoubleSide, translucent: 0.6 });
    const mesh = new THREE.InstancedMesh(g, m, 7);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return mesh;
  }

  private wet = 0;

  protected onWeather(w: Weather, immediate: boolean) {
    this.atmo.setOvercast(w === 'rain' ? 0.88 : w === 'cloudy' ? 0.55 : 0, immediate);
    this.atmo.setFog(w === 'rain' ? 0.00034 : w === 'cloudy' ? 0.00017 : 0.00009, immediate);
    this.tCover = w === 'rain' ? 0.95 : w === 'cloudy' ? 0.72 : 0.36;
    this.rain.intensity = w === 'rain' ? 0.8 : 0;
    this.wet = w === 'rain' ? 1 : w === 'cloudy' ? 0.5 : 0;
    if (immediate) this.clouds.uCsCover.value = this.tCover;
    this.onTime(0, immediate);
  }

  protected onTime(_h: number, immediate: boolean) {
    const n = this.night;
    const low = clamp(1 - this.atmo.elevation / 16) * (1 - n);
    this.ctx.post.setLook({ exposure: lerp(0.62, 1.35 + this.wet * 1.1, n) + low * (0.16 + this.wet * 0.45), bloom: 0.2 + 0.14 * n, bloomThreshold: lerp(1.35, 0.9, n), contrast: 1.07, saturation: 1.07, vignette: 0.32, grain: 0.028, temperature: 0.02 + low * 0.06 }, immediate);
  }

  protected tick(dt: number, time: number) {
    this.onTime(this.tod, false);
    this.clouds.uCsCover.value += (this.tCover - this.clouds.uCsCover.value) * (1 - Math.exp(-dt * 0.6));
    this.terrain.update(this.camera, this.ctx.post.bufferSize.h, dt);
    const lamp = clamp(this.night * 1.4 + smoothstep(9, 1, this.atmo.elevation) * 0.5);
    for (const m of this.lamps) m.uniforms.uLamp.value = lamp;
    this.boat.position.y = WL - 0.16 + Math.sin(time * 0.9) * 0.025;
    this.boat.rotation.z = Math.sin(time * 0.7) * 0.022;
    const s = ((time * 3.2 + 500) % 2600) - 1300;
    this.steamer.position.set(-760 + s * 0.12, WL - 0.3, -900 - s);
    this.steamer.rotation.y = 0.12;
    this.flag.rotation.y = 2.4 + Math.sin(time * 0.35) * 0.25;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 7; i++) {
      const a = time * (0.12 + i * 0.011) + i * 1.9, R = 26 + i * 9;
      const flap = 0.35 + 0.65 * Math.abs(Math.sin(time * (3 + i * 0.3) + i));
      e.set(0, -a, 0.35);
      m.compose(v3(-46 + Math.cos(a) * R, WL + 13 + i * 2.6 + Math.sin(a * 2) * 2, -48 + Math.sin(a) * R), q.setFromEuler(e), v3(0.75, flap, 0.75));
      this.birds.setMatrixAt(i, m);
    }
    this.birds.instanceMatrix.needsUpdate = true;
    this.rain.update(dt);
  }

  debug(cmd: string, value?: unknown) {
    const rail = this.rail as any;
    if (cmd === 'stop') rail.progress = rail.target = rail.stops[clamp(Number(value) | 0, 0, rail.stops.length - 1)];
    if (cmd === 'look') this.look.lookAt((value as any).yaw ?? 0, (value as any).pitch ?? 0, true);
  }

  dispose() {
    this.terrain?.dispose();
    super.dispose();
  }
}

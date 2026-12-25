import * as THREE from 'three';
import type { LookOptions } from '@/core/look';
import type { Weather } from '@/core/types';
import { clamp, damp, lerp, rng, smoothstep } from '@/core/math';
import { SkyDome } from '@/gfx/atmosphere';
import { cityMaterial, cityUniforms, glassMaterial, ironMaterial, leafDepthMaterial, leafMaterial, type CityUniforms } from '@/gfx/city/materials';
import { SunShadow } from '@/gfx/city/shadow';
import { G, M, makeKit, place, rgb, type Kit, type RGB, type V3 } from '@/gfx/city/soup';
import { bistroChair, cup, lampPost, lantern, table } from '@/gfx/city/street';
import { leafTexture, planeTree } from '@/gfx/city/tree';
import { CityWater } from '@/gfx/city/water';
import { createFigure } from '@/gfx/figure';
import { Precipitation } from '@/gfx/precip';
import { CLOUD_SKY_GLSL, cloudSkyUniforms } from '@/gfx/skyClouds';
import { PlaceBase, Rail } from '../../placeBase';
import { haussmann } from './haussmann';
import { beaconMaterial, towerGeometry, towerMaterial } from './tower';

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** quay level; the river runs along -z between x = -76 and x = 4 */
const Y = 7.2;
const NEAR = 10, BERGE = 3.4, FAR = -78, FACE = 27, FARFACE = -112;
const TOWER = v3(-196, 6, -760);
const STONE = 0xcabb9a;

/** 塞纳河畔 — an upper quay on the right bank: booksellers' boxes, plane trees, a café, the river and the Tower. */
export default class SeineScene extends PlaceBase {
  readonly id = 'place-par-seine';
  protected hFov = 78;
  protected maxVFov = 70;
  protected basePitch = 0.07;

  private u!: CityUniforms;
  private shadow!: SunShadow;
  private water!: CityWater;
  private rain!: Precipitation;
  private clouds = cloudSkyUniforms();
  private tCover = 0.4;
  private tower!: THREE.ShaderMaterial;
  private beam!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private boats: THREE.Group[] = [];
  private unmirrored: THREE.Object3D[] = [];
  private birds!: THREE.InstancedMesh;
  private wet = 0;

  /** the sun goes down behind the far bank, left of the Tower, and rakes along the near façades */
  setTimeOfDay(hours: number, immediate = false) {
    this.tod = hours;
    const k = Math.sin(((hours - 6) / 12) * Math.PI);
    this.atmo.setSun(k >= 0 ? k * 46 : k * 45, 146 + (hours - 12) * 13.5, immediate);
    this.onTime(hours, immediate);
  }

  protected lookOptions(): LookOptions {
    return { yawLimit: 2.6, pitchLimit: [-0.5, 0.6], sway: 0.003 };
  }

  protected build() {
    const { renderer, quality } = this.ctx;
    const tier = quality.tier;
    this.camera.near = 0.12;
    this.camera.far = 6000;
    this.atmo.tuning.fogFalloff = 0.004;
    this.atmo.uniforms.uMoonDir.value.set(-0.72, 0.42, -0.5).normalize();
    this.scene.add(new SkyDome(this.atmo, CLOUD_SKY_GLSL, this.clouds));
    this.shadow = new SunShadow([{ c: v3(16, Y, -8), half: 34 }, { c: v3(-34, Y, -96), half: 158 }], [1024, 1536, 2048][tier]);
    const u = (this.u = cityUniforms(this.atmo, this.shadow));
    const solid = cityMaterial(u), glass = glassMaterial(u), iron = ironMaterial(u);
    const add = (k: Kit, cast = true, parent: THREE.Object3D = this.scene) => {
      const out: THREE.Mesh[] = [];
      for (const [s, m] of [[k.s, solid], [k.g, glass], [k.iron, iron]] as const) {
        if (s.empty) continue;
        const o = new THREE.Mesh(s.geo(), m);
        if (m === iron) o.renderOrder = 6;
        parent.add(o);
        out.push(o);
        if (cast && m === solid) this.shadow.cast(o);
      }
      return out;
    };

    const near = makeKit(), far = makeKit(), street = makeKit();
    this.buildBanks(near, far);
    this.buildHouses(street, far);
    this.buildBridge(far, -128, 6.5, 5, true);
    this.buildBridge(far, -330, 6, 3, false);
    this.buildQuayLife(near);
    this.buildCafe(street);
    this.buildLowerQuay(near);
    this.buildSkyline(far);
    add(near);
    add(far);
    this.unmirrored = add(street); // set back behind the quay: the river never shows it

    /* ── trees ── */
    const lt = leafTexture(), leaf = leafMaterial(u, lt, 0.05), leafD = leafDepthMaterial(lt);
    const barkM = cityMaterial(u);
    const r = rng(41);
    const plant = (pts: V3[], seed: number, cards: number, size: number, cast: boolean) => {
      const t = planeTree(seed, cards, size);
      const im = new THREE.InstancedMesh(t.leaves, leaf, pts.length);
      const wood = makeKit();
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
      pts.forEach((p, i) => {
        const ry = r() * 6.28, s = 0.86 + r() * 0.26;
        im.setMatrixAt(i, m.compose(v3(...p), q.setFromEuler(e.set(0, ry, 0)), v3(s, s, s)));
        im.setColorAt(i, new THREE.Color(1, 1, 1).lerp(new THREE.Color(1.45, 1.05, 0.5), r() * 0.6).multiplyScalar(0.8 + r() * 0.3));
        place(wood, p[0], p[1], p[2], ry);
        wood.s.mat = M.bark;
        wood.s.add(t.wood.clone().scale(s, s, s));
      });
      im.frustumCulled = false;
      this.scene.add(im);
      const w = new THREE.Mesh(wood.s.geo(), barkM);
      this.scene.add(w);
      if (cast) { this.shadow.cast(w); this.shadow.cast(im, leafD); }
    };
    const row = (x: number, y: number, z0: number, z1: number, d: number): V3[] => {
      const o: V3[] = [];
      for (let z = z0; z > z1; z -= d) o.push([x + (r() - 0.5) * 0.3, y, z + (r() - 0.5) * 0.6]);
      return o;
    };
    const q = [700, 1500, 2600][tier], big = [1.85, 1.3, 1][tier];
    const line = row(17.6, Y, 24, -64, 9.5);
    plant(line.filter((_, i) => i % 2 === 0), 3, q, big, true);
    plant(line.filter((_, i) => i % 2 === 1), 8, q, big, true);
    plant(row(17.6, Y, -66, -300, 11), 5, [120, 260, 420][tier], 2.5, false);
    plant([...row(-88, Y, 40, -330, 10.5), ...row(-98, Y, 36, -330, 12)], 6, [120, 220, 340][tier], 2.6, true);

    /* ── the Tower ── */
    this.tower = towerMaterial(u);
    const t = new THREE.Mesh(towerGeometry(), this.tower);
    t.position.copy(TOWER);
    t.rotation.y = 0.55;
    t.renderOrder = 2;
    this.scene.add(t);
    const bg = new THREE.BufferGeometry();
    const L = 520, W = 34;
    bg.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, L, W, 0, L, -W, 0, 0, -1, 0, 0, 1, 0, -L, W, 0, -L, -W, 0], 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2));
    bg.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    this.beam = new THREE.Mesh(bg, beaconMaterial(u));
    this.beam.position.copy(TOWER).setY(TOWER.y + 292);
    this.beam.renderOrder = 3;
    this.scene.add(this.beam);

    /* ── boats ── */
    for (const kind of [0, 1]) {
      const g = new THREE.Group(), k = makeKit();
      this.buildBoat(k, kind);
      add(k, false, g);
      this.scene.add(g);
      this.boats.push(g);
    }

    this.water = new CityWater(u, { tier, body: 0x55643f, chop: 1.05, size: [120, 1500], center: [-36, -560] });
    this.scene.add(this.water);
    this.birds = this.buildBirds(solid);
    this.rain = new Precipitation(this.atmo, { kind: 'rain', count: [2200, 3600, 5000][tier] });
    this.scene.add(this.rain);

    /* ── walk ── */
    const e = Y + 1.64;
    this.rail = new Rail([v3(15.2, e, 11), v3(13.9, e, 4), v3(13.2, e, -4.0), v3(13.3, e, -14), v3(12.7, e, -31)], [0, 0.37, 1], 0);
    this.addHotspot('tower', v3(TOWER.x, 150, TOWER.z));
    this.addHotspot('bookseller', v3(11.35, Y + 2.05, -8.9));
    this.addHotspot('print', v3(10.1, Y + 1.75, -6.4));
    this.addHotspot('cafe', v3(FACE - 2.2, Y + 1.5, -9));
    this.addHotspot('dusk', v3(12.2, Y + 0.95, -19.2));
    this.addHotspot('facades', v3(FACE, Y + 17, -30));
    this.addHotspot('bridge', v3(-34, Y + 3, -122));
    this.addHotspot('cat', v3(-1.6, 3.7, -27.5), { hidden: true });
  }

  /* ───────── river walls, pavements ───────── */

  private buildBanks(a: Kit, b: Kit) {
    const stone = rgb(STONE), pale = rgb(0xd8caab), sett = rgb(0x7d7a74), slab = rgb(0x9b958a);
    place(a, 0, 0, 0); place(b, 0, 0, 0);
    const s = a.s;
    const Z0 = 60, Z1 = -110, Z2 = -620;
    const strip = (k: Kit, x0: number, x1: number, y: number, z0: number, z1: number, c: RGB, mat: number, ao = 1) => { k.s.mat = mat; k.s.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], c, ao); };
    for (const [k, z0, z1] of [[a, Z0, Z1], [b, Z1, Z2]] as const) {
      strip(k, NEAR, 18.7, Y, z0, z1, sett, M.setts);
      strip(k, 18.7, 22.6, Y - 0.12, z0, z1, rgb(0x5b5a58), M.setts);
      strip(k, 22.6, FACE + 0.5, Y, z0, z1, slab, M.paving);
      k.s.mat = M.ashlar;
      k.s.box(18.5, Y - 0.2, z1, 18.72, Y + 0.012, z0, pale, 'zZy');
      k.s.box(22.58, Y - 0.2, z1, 22.86, Y + 0.012, z0, pale, 'zZy');
      strip(k, BERGE, NEAR, 1.7, z0, z1, sett, M.setts, 0.85);
      k.s.mat = M.ashlar;
      k.s.box(BERGE - 0.05, 1.4, z1, BERGE + 0.4, 1.74, z0, pale, 'zZy');
      k.s.quad([BERGE, -2, z1], [BERGE, -2, z0], [BERGE, 1.45, z0], [BERGE, 1.45, z1], [stone[0] * 0.7, stone[1] * 0.7, stone[2] * 0.66], 0.8);
      k.s.quad([NEAR, 1.7, z1], [NEAR, 1.7, z0], [NEAR, Y - 0.1, z0], [NEAR, Y - 0.1, z1], stone, [0.6, 0.6, 1, 1]);
      // parapet with a rounded coping
      k.s.quad([NEAR, Y + 0.05, z1], [NEAR, Y + 0.05, z0], [NEAR, Y + 0.8, z0], [NEAR, Y + 0.8, z1], stone);
      k.s.quad([NEAR + 0.5, Y, z0], [NEAR + 0.5, Y, z1], [NEAR + 0.5, Y + 0.8, z1], [NEAR + 0.5, Y + 0.8, z0], stone, [0.75, 0.75, 1, 1]);
      k.s.box(NEAR - 0.14, Y - 0.16, z1, NEAR + 0.05, Y + 0.06, z0, pale, 'zZX');
      k.s.box(NEAR - 0.07, Y + 0.8, z1, NEAR + 0.57, Y + 0.93, z0, pale, 'zZ');
      k.s.quad([NEAR - 0.07, Y + 0.93, z0], [NEAR + 0.57, Y + 0.93, z0], [NEAR + 0.57, Y + 0.93, z1], [NEAR - 0.07, Y + 0.93, z1], pale);
      // far bank
      k.s.quad([FAR, -2, z0], [FAR, -2, z1], [FAR, 1.9, z1], [FAR, 1.9, z0], [stone[0] * 0.7, stone[1] * 0.7, stone[2] * 0.66]);
      strip(k, FAR - 7, FAR, 1.9, z0, z1, sett, M.setts, 0.9);
      k.s.mat = M.ashlar;
      k.s.quad([FAR - 7, 1.9, z0], [FAR - 7, 1.9, z1], [FAR - 7, Y + 0.95, z1], [FAR - 7, Y + 0.95, z0], stone, [0.65, 0.65, 1, 1]);
      k.s.box(FAR - 7.4, Y + 0.85, z1, FAR - 6.86, Y + 1.02, z0, pale, 'zZ');
      strip(k, FARFACE - 1, FAR - 7, Y, z0, z1, slab, M.paving);
    }
    // cast-iron tree guards and drain lines at the near trees
    s.mat = M.metal;
    for (let z = 24; z > -64; z -= 9.5) s.lathe([[0.45, Y + 0.015], [0.95, Y + 0.02], [0.98, Y + 0.0]], 17.6, z, 20, rgb(0x2a2a2a));
    // lamps
    for (let z = 17; z > -300; z -= 21) {
      const k = z > -110 ? a : b;
      place(k, 0, Y, 0);
      lampPost(k, 11.7, z, 3.75);
      place(b, 0, Y, 0);
      lampPost(b, FAR - 8.2, z, 3.75);
    }
    place(a, 0, 0, 0); place(b, 0, 0, 0);
    this.u.uRows.value[0].set(11.7, Y + 4.05, 17, 21);
    this.u.uRows.value[1].set(FAR - 8.2, Y + 4.05, 17, 21);
  }

  private buildHouses(a: Kit, b: Kit) {
    const r = rng(1853);
    // near bank, façades toward -x: walk down-river
    let z = 46, i = 0;
    while (z > -330) {
      const W = [18.4, 15.3, 21.4, 12.3, 18.4][i % 5];
      const nearby = z > -90;
      const k = nearby ? a : b;
      place(k, FACE + (i % 3) * 0.05, Y, z - W, -Math.PI / 2);
      haussmann(k, { W, seed: 11 + i, lod: nearby ? 0 : 1, ground: i === 1 || i === 4 ? 'stone' : 'shop', shopCol: i === 2 ? 0x4a1512 : undefined });
      // the ends that face a side street are façades too
      if (nearby && i % 4 === 0) { place(k, FACE + 0.1, Y, z + 0.03, 0); haussmann(k, { W: 12, seed: 11 + i, lod: 1, ground: 'stone', wallOnly: true }); }
      z -= W;
      i++;
      if (i % 4 === 0) z -= 9 + r() * 3; // side street
    }
    // far bank, façades toward +x
    z = 60; i = 0;
    while (z > -400) {
      const W = [18.4, 21.4, 15.3, 24.4, 18.4, 12.3][i % 6];
      place(b, FARFACE, Y, z, Math.PI / 2);
      haussmann(b, { W, seed: 40 + i, lod: 1, ground: i % 3 === 1 ? 'shop' : 'stone' });
      z -= W;
      i++;
      if (i % 5 === 0) z -= 12;
    }
    place(a, 0, 0, 0); place(b, 0, 0, 0);
  }

  /** the roofscape beyond the first row, down to the haze */
  private buildSkyline(k: Kit) {
    const r = rng(20);
    const s = k.s;
    const block = (x: number, z: number, w: number, d: number, h: number) => {
      const c = rgb([0xcfc2a5, 0xc4b797, 0xd6cab0][(r() * 3) | 0], 0.82 + r() * 0.16), zn = rgb([0x7d878d, 0x5b636b, 0x8c959a][(r() * 3) | 0]);
      s.at(x, Y - 1, z, (r() - 0.5) * 0.12);
      s.mat = M.far;
      const hw = w / 2, hd = d / 2;
      s.panel(-hw, hw, 0, h, hd, c);
      s.quad([hw, 0, hd], [hw, 0, -hd], [hw, h, -hd], [hw, h, hd], c);
      s.quad([-hw, 0, -hd], [-hw, 0, hd], [-hw, h, hd], [-hw, h, -hd], c);
      s.mat = M.zinc;
      const i = 2.2, t = h + 3.4;
      s.quad([-hw, h, hd], [hw, h, hd], [hw - i, t, hd - i], [-hw + i, t, hd - i], zn);
      s.quad([hw, h, hd], [hw, h, -hd], [hw - i, t, -hd + i], [hw - i, t, hd - i], zn);
      s.quad([-hw, h, -hd], [-hw, h, hd], [-hw + i, t, hd - i], [-hw + i, t, -hd + i], zn);
      s.quad([-hw + i, t, hd - i], [hw - i, t, hd - i], [hw - i, t + 0.8, 0], [-hw + i, t + 0.8, 0], zn);
      s.mat = M.plaster;
      for (let j = 0; j < 3; j++) { const x2 = -hw + 2 + r() * (w - 4); s.box(x2, t - 0.5, -1, x2 + 0.7, t + 1.6 + r() * 1.6, 1.4, rgb(0xa89a80), 'y'); }
    };
    // behind the far bank and beyond the bend, the river turns left out of sight
    for (let i = 0; i < 190; i++) {
      const side = r();
      let x: number, z: number;
      if (side < 0.55) { x = -140 - r() * 420; z = 60 - r() * 1000; }
      else if (side < 0.75) { x = 60 + r() * 260; z = -330 - r() * 700; }
      else { x = -140 + r() * 260; z = -640 - r() * 520; }
      if (Math.hypot(x - TOWER.x, z - TOWER.z) < 120) continue;
      block(x, z, 24 + r() * 34, 16 + r() * 16, 17 + r() * 7);
    }
    // gilded dome on the left bank and a pair of towers far off, for the eye to rest on
    s.at(-330, Y, -470);
    s.mat = M.far;
    s.box(-24, 0, -24, 24, 27, 24, rgb(0xcfc2a5));
    s.mat = M.ashlar;
    s.lathe([[15, 27], [15, 47], [16.4, 48], [16.4, 50]], 0, 0, 24, rgb(0xd4c7a9));
    s.mat = M.metal;
    s.lathe([[14.4, 50], [14.2, 56], [12.6, 63], [9.2, 69], [4.2, 73], [3.2, 74], [3.2, 80], [2.4, 81], [0.5, 90], [0, 97]], 0, 0, 24, (i) => (i % 2 ? rgb(0xc99a3c) : rgb(0x8c7440)));
    s.at(0, 0, 0);
    s.mat = M.plain;
    s.quad([-900, Y - 0.6, -620], [900, Y - 0.6, -620], [900, Y - 0.6, -2600], [-900, Y - 0.6, -2600], rgb(0x5a6147));
    s.quad([-900, Y - 0.4, 100], [FARFACE - 1, Y - 0.4, 100], [FARFACE - 1, Y - 0.4, -620], [-900, Y - 0.4, -620], rgb(0x7a766b));
    s.quad([FACE, Y - 0.4, 100], [600, Y - 0.4, 100], [600, Y - 0.4, -620], [FACE, Y - 0.4, -620], rgb(0x7a766b));
    // distant tree masses along the bend
    for (let i = 0; i < 70; i++) {
      const x = -120 + r() * 170, z = -600 - r() * 60, R = 7 + r() * 6;
      s.lathe([[0, Y - 1], [R, Y + 3], [R * 0.95, Y + 8], [R * 0.55, Y + 12 + r() * 3], [0, Y + 14]], x, z, 9, rgb(0x46592a, 0.7 + r() * 0.5));
    }
  }

  /** stone arch bridge across the river, square on to it */
  private buildBridge(k: Kit, zc: number, hw: number, spans: number, lamps: boolean) {
    const s = k.s, x0 = FAR - 7.2, x1 = NEAR + 0.2, L = x1 - x0;
    const c = rgb(0xd2c4a4), pale = rgb(0xe0d4b8), dk = rgb(0xa9997b);
    const deck = (x: number) => Y + 0.25 + 1.9 * (1 - Math.pow(((x - x0) / L) * 2 - 1, 2));
    place(k, 0, 0, 0);
    const span = L / spans, pier = 1.7;
    s.mat = M.ashlar;
    for (let i = 0; i < spans; i++) {
      const a = x0 + i * span + (i ? pier : 0), b = x0 + (i + 1) * span - (i < spans - 1 ? pier : 0);
      const N = 16, top = deck((a + b) / 2) - 1.35, sp = 2.3;
      const f = (t: number): [number, number] => { const q = t / N, v = 2 * q - 1; return [lerp(a, b, q), sp + (top - sp) * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(v), 2.3)), 0.62)]; };
      for (let j = 0; j < N; j++) {
        const [xa, ya] = f(j), [xb, yb] = f(j + 1), da = deck(xa), db = deck(xb);
        s.quad([xa, ya, zc + hw], [xb, yb, zc + hw], [xb, db, zc + hw], [xa, da, zc + hw], c);
        s.quad([xb, yb, zc - hw], [xa, ya, zc - hw], [xa, da, zc - hw], [xb, db, zc - hw], c);
        s.quad([xa, ya, zc - hw], [xb, yb, zc - hw], [xb, yb, zc + hw], [xa, ya, zc + hw], dk, 0.55);
        // voussoir ring
        s.quad([xa, ya, zc + hw + 0.1], [xb, yb, zc + hw + 0.1], [xb, yb + 0.75, zc + hw + 0.1], [xa, ya + 0.75, zc + hw + 0.1], pale);
        s.quad([xa, ya, zc + hw], [xb, yb, zc + hw], [xb, yb, zc + hw + 0.1], [xa, ya, zc + hw + 0.1], pale, 0.6);
      }
    }
    for (let i = 1; i < spans; i++) {
      const x = x0 + i * span;
      s.box(x - pier, -3, zc - hw, x + pier, 2.4, zc + hw, c);
      s.panel(x - pier, x + pier, 2.3, deck(x), zc + hw, c); 
      for (const q of [1, -1]) s.lathe([[pier, -3], [pier, 4.2], [pier * 1.12, 4.3], [pier * 1.12, 4.7], [0, 6.1]], x, zc + q * hw, 14, c);
      s.quad([x + pier, 2.3, zc - hw], [x - pier, 2.3, zc - hw], [x - pier, deck(x), zc - hw], [x + pier, deck(x), zc - hw], c);
    }
    const N = 34;
    for (let i = 0; i < N; i++) {
      const a = lerp(x0, x1, i / N), b = lerp(x0, x1, (i + 1) / N), da = deck(a), db = deck(b);
      s.mat = M.paving;
      s.quad([a, da, zc + hw], [b, db, zc + hw], [b, db, zc - hw], [a, da, zc - hw], rgb(0x8b867c));
      s.mat = M.ashlar;
      for (const q of [1, -1]) {
        const w = zc + q * (hw + 0.28), w2 = zc + q * (hw - 0.12), lo = 0, hi = 1.05;
        const P = (x: number, y: number, z: number): V3 => [x, y, z];
        const f = (z: number, sgn: number, y0: number, y1: number, col: RGB, ao = 1) => (sgn > 0 ? s.quad(P(a, da + y0, z), P(b, db + y0, z), P(b, db + y1, z), P(a, da + y1, z), col, ao) : s.quad(P(b, db + y0, z), P(a, da + y0, z), P(a, da + y1, z), P(b, db + y1, z), col, ao));
        f(w, q, -0.35, lo + 0.05, pale); f(w - q * 0.1, q, lo, hi, c); f(w2, -q, lo, hi, c);
        s.quad([a, da + hi, Math.max(w, w2)], [b, db + hi, Math.max(w, w2)], [b, db + hi, Math.min(w, w2)], [a, da + hi, Math.min(w, w2)], pale);
        s.quad([a, da - 0.35, Math.min(w, zc + q * hw)], [b, db - 0.35, Math.min(w, zc + q * hw)], [b, db - 0.35, Math.max(w, zc + q * hw)], [a, da - 0.35, Math.max(w, zc + q * hw)], c, 0.4);
      }
    }
    if (lamps) for (let i = 0; i <= spans; i++) for (const q of [1, -1]) {
      const x = clamp(x0 + i * span, x0 + 1, x1 - 1), y = deck(x) + 1.05;
      s.mat = M.ashlar;
      s.box(x - 0.55, y - 1.1, zc + q * hw - 0.35, x + 0.55, y + 0.12, zc + q * hw + 0.5, pale);
      place(k, 0, y + 0.1, 0);
      lampPost(k, x, zc + q * (hw + 0.08), 2.6);
      place(k, 0, 0, 0);
    }
  }

  /* ───────── the quay: green boxes, prints, the bookseller ───────── */

  private buildQuayLife(k: Kit) {
    const r = rng(9), s = k.s;
    const green = rgb(0x1d3a2a), inner = rgb(0x27493a);
    const box = (z: number, L: number, open: boolean) => {
      place(k, NEAR + 0.5, Y + 0.94, z, Math.PI / 2); // local x → -z, +z → the quay
      const d0 = -0.62, d1 = 0.34;
      s.mat = M.wood;
      s.box(0, 0, d0, L, 0.36, d1, green, open ? 'Y' : '');
      for (const x of [0.2, L - 0.28]) s.box(x, -0.12, d0, x + 0.08, 0, d1 + 0.02, rgb(0x33302b));
      if (!open) {
        s.quad([-0.03, 0.36, d1 + 0.03], [L + 0.03, 0.36, d1 + 0.03], [L + 0.03, 0.52, d0], [-0.03, 0.52, d0], green);
        s.tri([L, 0.36, d1], [L, 0.36, d0], [L, 0.52, d0], green); s.tri([0, 0.36, d0], [0, 0.36, d1], [0, 0.52, d0], green);
        s.box(-0.03, 0.33, d1 + 0.005, L + 0.03, 0.4, d1 + 0.035, green);
        s.mat = M.metal;
        for (const x of [L * 0.3, L * 0.7]) s.box(x, 0.24, d1 + 0.02, x + 0.05, 0.4, d1 + 0.05, rgb(0x6b6b66));
        return;
      }
      // lid thrown back over the river, prints pinned inside
      s.quad([0, 0.36, d0], [L, 0.36, d0], [L, 1.12, d0 - 0.24], [0, 1.12, d0 - 0.24], inner);
      s.quad([L, 0.36, d0 - 0.03], [0, 0.36, d0 - 0.03], [0, 1.12, d0 - 0.27], [L, 1.12, d0 - 0.27], green);
      s.quad([0, 1.12, d0 - 0.24], [L, 1.12, d0 - 0.24], [L, 1.06, d0 + 0.42], [0, 1.06, d0 + 0.42], green, 0.8);
      s.quad([0, 1.05, d0 + 0.42], [L, 1.05, d0 + 0.42], [L, 1.1, d0 - 0.24], [0, 1.1, d0 - 0.24], inner, 0.45);
      s.mat = M.plain;
      const paper = [0xe9dfc6, 0xdccba6, 0xf0ead9, 0xcdbb93];
      for (let x = 0.08; x < L - 0.3;) {
        const w = 0.26 + r() * 0.16, h = 0.34 + r() * 0.22, y0 = 0.98 - h, zz = (y: number) => d0 - ((y - 0.36) / 0.76) * 0.24 + 0.018;
        s.quad([x, y0, zz(y0)], [x + w, y0, zz(y0)], [x + w, 0.98, zz(0.98)], [x, 0.98, zz(0.98)], rgb(paper[(r() * 4) | 0]));
        const ink = rgb([0x35465a, 0x7a3b28, 0x4a5a3a, 0x5b4a3b, 0x2f2f33, 0xa9762f][(r() * 6) | 0]);
        const m = 0.045, yb = y0 + m + 0.05;
        s.quad([x + m, yb, zz(yb) + 0.004], [x + w - m, yb, zz(yb) + 0.004], [x + w - m, 0.98 - m, zz(0.98 - m) + 0.004], [x + m, 0.98 - m, zz(0.98 - m) + 0.004], ink);
        // a horizon and a sun, a skyline: enough to read as a picture
        const ym = lerp(yb, 0.94, 0.42);
        s.quad([x + m, yb, zz(yb) + 0.007], [x + w - m, yb, zz(yb) + 0.007], [x + w - m, ym, zz(ym) + 0.007], [x + m, ym + 0.03, zz(ym) + 0.007], [ink[0] * 0.4, ink[1] * 0.4, ink[2] * 0.4]);
        x += w + 0.05 + r() * 0.05;
      }
      // rows of spines
      for (const [zb, dep] of [[d0 + 0.16, 0.17], [d1 - 0.42, 0.18], [d1 - 0.2, 0.17]]) for (let x = 0.05; x < L - 0.06;) {
        const w = 0.018 + r() * 0.035, h = 0.36 + r() * 0.13;
        const c = rgb([0x7b2a22, 0x25384f, 0x2f4a35, 0xc9b98f, 0x57402c, 0xa67a35, 0x8c8477, 0x3b2a3a, 0xe2d8c0][(r() * 9) | 0], 0.7 + r() * 0.5);
        s.box(x, 0.06, zb, x + w, h, zb + dep, c, 'y');
        s.quad([x + 0.002, h + 0.001, zb + dep - 0.006], [x + w - 0.002, h + 0.001, zb + dep - 0.006], [x + w - 0.002, h + 0.001, zb + 0.004], [x + 0.002, h + 0.001, zb + 0.004], rgb(0xd9ccad));
        x += w + 0.002;
      }
    };
    box(-3.6, 2.0, true); box(-5.75, 2.0, true); box(-10.6, 2.0, true); box(-12.75, 2.0, false); box(-14.9, 2.0, false);
    box(1.4, 2.0, false); box(-0.75, 2.0, false);
    for (let z = -30; z > -88; z -= 2.2) if (r() > 0.25) box(z, 2.0, r() > 0.6);

    place(k, 0, Y, 0);
    // folding stool with a crate of prints, a thermos, a chalk board
    s.mat = M.wood;
    s.box(11.6, 0, -11.7, 12.2, 0.42, -11.2, rgb(0x8a6a44));
    s.mat = M.plain;
    for (let i = 0; i < 12; i++) s.quad([11.64, 0.2, -11.66 + i * 0.035], [12.16, 0.2, -11.66 + i * 0.035], [12.16, 0.62 - (i % 3) * 0.04, -11.7 + i * 0.035], [11.64, 0.62 - (i % 3) * 0.04, -11.7 + i * 0.035], rgb([0xe9dfc6, 0xcdbb93, 0x8d9aa0, 0xd8c6a0][i % 4]));
    s.mat = M.plain;
    s.add(createFigure('stand', { coat: 0x28384a, trousers: 0x3b3530, head: 0xc99c7d, hat: 0x7a3326, bulk: 0.45 }), 11.3, 0, -8.9, Math.PI * 1.1);
    // strollers further along, a couple at the parapet, someone reading on a bench
    s.add(createFigure('stand', { coat: 0x8a7a62, trousers: 0x2b2f38, head: 0xc99c7d, hat: 0x3a2a20, bulk: 0.35 }), 11.35, 0, -39.4, Math.PI / 2 + 0.2);
    s.add(createFigure('stand', { coat: 0x6d2a2e, trousers: 0x25242a, head: 0xd0a688, hat: 0x59402a, bulk: 0.3 }), 11.35, 0, -40.2, Math.PI / 2 - 0.15);
    s.add(createFigure('stand', { coat: 0x343a40, trousers: 0x22252b, head: 0xa87a5c, hat: 0x17130f, bulk: 0.4 }), 14.6, 0, -47, 0.1);
    s.add(createFigure('stand', { coat: 0x4b5a48, trousers: 0x2f2c2a, head: 0xc99c7d, hat: 0x8a8074, bulk: 0.4 }), 24.4, 0, -36, Math.PI + 0.3);
    s.add(createFigure('stand', { coat: 0xb59a6a, trousers: 0x33363e, head: 0xc99c7d, hat: 0x2a1c14, bulk: 0.3 }), 24.9, 0, -52, 0.2);
    // bench facing the river
    s.mat = M.wood;
    for (const [y, x] of [[0.45, 0], [0.45, 0.14], [0.45, 0.28]]) s.box(12.1 + x, y, -20.1, 12.21 + x, y + 0.04, -18.3, rgb(0x3f5a43));
    for (const y of [0.62, 0.78]) s.box(12.5, y, -20.1, 12.54, y + 0.11, -18.3, rgb(0x3f5a43));
    s.mat = M.metal;
    for (const z of [-19.95, -18.5]) { s.box(12.12, 0, z, 12.17, 0.45, z + 0.05, [0.012, 0.014, 0.013]); s.box(12.48, 0, z, 12.53, 0.9, z + 0.05, [0.012, 0.014, 0.013]); }
    place(k, 0, 0, 0);
  }

  /* ───────── café terrace ───────── */

  private buildCafe(k: Kit) {
    const s = k.s, r = rng(5);
    place(k, FACE, Y, -17.6, -Math.PI / 2); // local x along +z, z out toward the river
    const W = 15.6, out = 2.7, red = rgb(0x8e1f1c), red2 = rgb(0x6d1614);
    s.mat = M.plain;
    const n = 26;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * W, b = ((i + 1) / n) * W, sag = (t: number) => 0.05 * Math.abs(Math.sin((t / W) * Math.PI * 6));
      s.quad([a, 2.78 - sag(a), out], [b, 2.78 - sag(b), out], [b, 3.5, 0.12], [a, 3.5, 0.12], i % 2 ? red : red2);
      s.quad([b, 2.76 - sag(b), out], [a, 2.76 - sag(a), out], [a, 3.48, 0.12], [b, 3.48, 0.12], rgb(0x59231c), 0.7);
      // scalloped valance
      const m = (a + b) / 2;
      s.quad([a, 2.52, out + 0.01], [m, 2.45, out + 0.01], [m, 2.79, out + 0.01], [a, 2.79 - sag(a), out + 0.01], i % 2 ? red : red2);
      s.quad([m, 2.45, out + 0.01], [b, 2.52, out + 0.01], [b, 2.79 - sag(b), out + 0.01], [m, 2.79, out + 0.01], i % 2 ? red : red2);
    }
    s.mat = M.metal;
    for (const x of [0.1, W / 2, W - 0.1]) s.beam([x, 2.76, out - 0.03], [x, 2.5, 0.1], 0.035, [0.02, 0.02, 0.02]);
    // globes under the awning
    for (let x = 1.3; x < W; x += 2.6) lantern(k, x, 2.32, 1.35, 0.7, [0.05, 0.04, 0.02], [1, 0.95, 0.9]);
    // tables in two ranks, chairs side by side facing the street
    const coat = [0x2b3440, 0x7c5a3c, 0x40302b, 0x5c6b5a, 0x8c2f2a, 0x9a8f7c];
    let p = 0;
    for (const z of [0.95, 2.35]) for (let x = 0.9 + (z > 2 ? 0.4 : 0); x < W - 0.5; x += 1.62) {
      if (z < 2 && Math.abs(x - 7.6) < 0.8) continue;
      table(k, x, z);
      for (const d of [-0.52, 0.52]) {
        const cz = z - 0.32;
        bistroChair(k, x + d, cz, Math.PI + d * 0.5, (p >> 1) % 2 ? rgb(0x8a2b22) : rgb(0x2f4a3c));
        if (r() < 0.36) {
          s.mat = M.plain;
          s.add(createFigure('sit', { coat: coat[p % 6], trousers: 0x2a2a30, head: [0xc99c7d, 0xa87a5c, 0xd9b294][p % 3], hat: [0x2a1c14, 0x6b4a2c, 0x99938a][(p >> 2) % 3], bulk: 0.25 }), x + d, -0.02, cz + 0.04, Math.PI + d * 0.35);
          cup(k, x + d * 0.35, 0.736, z + 0.04);
        }
        p++;
      }
      if (r() < 0.6) cup(k, x + 0.05, 0.736, z - 0.1);
    }
    // low planters close the terrace; a waiter's stand by the door
    for (const x of [-0.25, W + 0.05]) {
      s.mat = M.wood;
      s.box(x, 0, 0.3, x + 0.36, 0.62, 2.8, rgb(0x20301f));
      s.mat = M.plain;
      for (let i = 0; i < 26; i++) { const q = 0.4 + r() * 2.3, h = 0.25 + r() * 0.35, w = 0.13 + r() * 0.1; s.lathe([[0, 0.6], [w, 0.6 + h * 0.4], [w * 0.8, 0.6 + h * 0.8], [0, 0.6 + h]], x + 0.08 + r() * 0.2, q, 5, rgb(r() < 0.2 ? 0xa83a34 : 0x3d5a26, 0.7 + r() * 0.6)); }
    }
    s.mat = M.plain;
    s.add(createFigure('stand', { coat: 0xe8e4da, trousers: 0x17171a, head: 0xc99c7d, hat: 0x1d1510, bulk: 0.1 }), 7.55, 0, 1.0, Math.PI * 0.8);
    this.sign('LE  QUAI  TRANQUILLE', FACE - 0.2, Y + 3.98, -9.8, 7.4, 0.52);
    // light from inside and under the awning
    this.u.uLamps.value[0].set(FACE - 1.35, Y + 2.35, -5.2, 0.55);
    this.u.uLamps.value[1].set(FACE - 1.35, Y + 2.35, -9.8, 0.55);
    this.u.uLamps.value[2].set(FACE - 1.35, Y + 2.35, -14.4, 0.55);
    place(k, 0, 0, 0);
  }

  /** gilt lettering on the fascia, painted once on a canvas */
  private sign(text: string, x: number, y: number, z: number, w: number, h: number) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = Math.round((1024 * h) / w);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `600 ${c.height * 0.72}px "Cormorant Garamond", Georgia, serif`;
    g.fillText(text, 512, c.height * 0.54, 1000);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h).rotateY(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { map: { value: tex }, uAmbientSky: this.u.uAmbientSky, uSunColor: this.u.uSunColor, uLamp: this.u.uLamp },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec2 vUv; uniform sampler2D map; uniform vec3 uAmbientSky, uSunColor; uniform float uLamp; void main(){ float a = texture2D(map, vUv).a; gl_FragColor = vec4(vec3(0.78, 0.58, 0.26) * (uAmbientSky + uSunColor * 0.25 + uLamp * vec3(2.4, 1.7, 0.9)), a); }`,
      }),
    );
    m.position.set(x, y, z);
    m.renderOrder = 4;
    this.scene.add(m);
  }

  /* ───────── the lower quay and its houseboats ───────── */

  private buildLowerQuay(k: Kit) {
    const s = k.s, r = rng(3);
    place(k, 0, 1.7, 0);
    for (const [x, z, a, c] of [[6.4, -20, 0.2, 0x5a4a38], [6.9, -20.8, 0.1, 0x33475a], [8.2, -52, Math.PI, 0x7a3a30], [5.2, -70, 0.1, 0x3a3f44], [5.8, -70.7, -0.1, 0x8a8172]] as const)
      s.add(createFigure('stand', { coat: c, trousers: 0x2a2b30, head: 0xc99c7d, hat: 0x2a1c14, bulk: 0.35 }), x, 0, z, a);
    s.mat = M.plain;
    for (const [z, c] of [[-13.2, 0x8c6a3a], [-14, 0x31424f]] as const) s.add(createFigure('sit', { coat: c, trousers: 0x26282e, head: 0xc99c7d, hat: 0x3a281c, bulk: 0.3 }), 3.95, -0.42, z, Math.PI / 2 + 0.1);
    // mooring bollards and rings
    s.mat = M.metal;
    for (let z = 8; z > -90; z -= 11) s.lathe([[0.17, 0], [0.13, 0.12], [0.12, 0.34], [0.2, 0.4], [0.2, 0.48], [0, 0.52]], 4, z, 10, rgb(0x222426));
    // stairs down from the upper quay, folded against the wall
    s.mat = M.ashlar;
    for (let i = 0; i < 30; i++) s.box(8.2, 0, -34 - i * 0.34, NEAR + 0.02, 5.4 - i * 0.183, -33.66 - i * 0.34, rgb(0xbfb191), 'X');
    s.box(7.95, 0, -44.3, 8.25, 0.9, -34, rgb(STONE));
    // péniches
    for (const [z, L, hull, cab] of [[-23, 27, 0x1c2a33, 0xe4dcc9], [-62, 31, 0x3b1d1a, 0xd8d0bd], [-100, 28, 0x1f2f26, 0xcfc4a8]] as const) {
      place(k, 0.1, 0, z);
      this.barge(k, L, hull, cab, r);
    }
    place(k, 0, 0, 0);
  }

  private barge(k: Kit, L: number, hull: number, cab: number, r: () => number) {
    const s = k.s, W = 2.3, h = rgb(hull), c = rgb(cab);
    const N = 14, P = (t: number): number => W * Math.pow(Math.sin(Math.PI * clamp(0.06 + t * 0.88)), 0.28);
    for (let i = 0; i < N; i++) {
      const a = i / N, b = (i + 1) / N, za = (a - 0.5) * L, zb = (b - 0.5) * L, wa = P(a), wb = P(b);
      const sh = (t: number) => 1.35 + 0.65 * Math.pow(Math.abs(t * 2 - 1), 4);
      s.mat = M.metal;
      s.quad([wa, -0.6, za], [wb, -0.6, zb], [wb, sh(b), zb], [wa, sh(a), za], h);
      s.quad([-wb, -0.6, zb], [-wa, -0.6, za], [-wa, sh(a), za], [-wb, sh(b), zb], h);
      s.quad([wa + 0.02, sh(a) - 0.22, za], [wb + 0.02, sh(b) - 0.22, zb], [wb + 0.02, sh(b) - 0.06, zb], [wa + 0.02, sh(a) - 0.06, za], c);
      s.mat = M.wood;
      s.quad([-wb, sh(b) - 0.12, zb], [-wa, sh(a) - 0.12, za], [wa, sh(a) - 0.12, za], [wb, sh(b) - 0.12, zb], rgb(0x7a5f43));
    }
    s.mat = M.wood;
    const z0 = -L * 0.28, z1 = L * 0.3;
    s.box(-1.6, 1.1, z0, 1.6, 2.35, z1, c, 'y');
    s.box(-1.75, 2.35, z0 - 0.15, 1.75, 2.45, z1 + 0.15, rgb(0x5f6a6a));
    // wheelhouse
    s.box(-1.25, 2.3, z1 - 3.2, 1.25, 4.1, z1 - 0.9, rgb(0x6d4a2c), 'y');
    s.box(-1.4, 4.1, z1 - 3.4, 1.4, 4.2, z1 - 0.7, c);
    const k0 = k;
    const win = (x: number, z: number, y: number, w: number, hh: number, side: number) => k0.g.paneQuad([x, y, z + (side * w) / 2], [x, y, z - (side * w) / 2], [x, y + hh, z - (side * w) / 2], [x, y + hh, z + (side * w) / 2], w, hh, G.casement, 0.02 + r() * 0.5, rgb(0xe8e0cc));
    for (let z = z0 + 1; z < z1 - 0.6; z += 1.75) { win(1.62, z, 1.45, 0.95, 0.62, 1); win(-1.62, z, 1.45, 0.95, 0.62, -1); }
    win(1.27, z1 - 2, 2.95, 1.7, 0.85, 1); win(-1.27, z1 - 2, 2.95, 1.7, 0.85, -1);
    k.g.pane(-1.05, 1.05, 2.95, 3.8, z1 - 0.88, G.casement, 0.4, rgb(0xe8e0cc));
    // pots, bicycles, a deck chair
    s.mat = M.plain;
    for (let i = 0; i < 13; i++) {
      const x = (r() - 0.5) * 2.6, z = z0 + 0.6 + r() * (z1 - z0 - 5), q = 0.16 + r() * 0.12;
      s.lathe([[q * 0.7, 2.45], [q, 2.45 + q * 1.6]], x, z, 8, rgb(0xb4623c, 0.8 + r() * 0.3));
      s.lathe([[0, 2.6], [q * 1.7, 2.45 + q * 2.6], [q * 1.3, 2.45 + q * 4.4], [0, 2.45 + q * 5.4]], x, z, 7, rgb(0x3f5f2a, 0.7 + r() * 0.7));
    }
    // the cat, asleep on the coach roof
    s.lathe([[0, 2.45], [0.17, 2.5], [0.2, 2.57], [0.12, 2.66], [0, 2.68]], 0.95, z0 + 0.8, 12, rgb(0xb5712e));
    s.lathe([[0, 2.55], [0.075, 2.58], [0.085, 2.64], [0.04, 2.71], [0, 2.72]], 1.08, z0 + 0.68, 10, rgb(0xc07c36));
    for (const d of [-0.04, 0.04]) s.lathe([[0.022, 2.69], [0, 2.75]], 1.08 + d, z0 + 0.68, 4, rgb(0x9b5d22));
  }

  /** 0: glass-roofed excursion boat, 1: small tug-like launch */
  private buildBoat(k: Kit, kind: number) {
    const s = k.s, L = kind ? 13 : 42, W = kind ? 1.8 : 4.1, N = 18;
    place(k, 0, 0, 0);
    const P = (t: number) => W * Math.pow(Math.sin(Math.PI * clamp(0.5 * Math.pow(t, 0.7) + 0.02, 0, 0.5) ), 0.75) * (t > 0.9 ? 0.96 : 1);
    const white = rgb(0xe6e2d8), navy = rgb(0x22384a);
    for (let i = 0; i < N; i++) {
      const a = i / N, b = (i + 1) / N, za = (a - 0.5) * L, zb = (b - 0.5) * L, wa = P(a), wb = P(b), sh = kind ? 1.0 : 1.25;
      s.mat = M.metal;
      for (const [y0, y1, c] of [[-0.5, 0.5, navy], [0.5, sh, white]] as const) {
        s.quad([wb * 0.98, y0, zb], [wa * 0.98, y0, za], [wa, y1, za], [wb, y1, zb], c);
        s.quad([-wa * 0.98, y0, za], [-wb * 0.98, y0, zb], [-wb, y1, zb], [-wa, y1, za], c);
      }
      s.mat = M.wood;
      s.quad([-wb, sh - 0.05, zb], [wb, sh - 0.05, zb], [wa, sh - 0.05, za], [-wa, sh - 0.05, za], rgb(0x9a8a70));
    }
    s.quad([-P(1), -0.5, L / 2], [P(1), -0.5, L / 2], [P(1), 1.1, L / 2], [-P(1), 1.1, L / 2], white);
    const w = W * 0.82, z0 = -L * 0.33, z1 = L * 0.4, y0 = kind ? 0.9 : 1.15, y1 = kind ? 2.5 : 3.25;
    const step = kind ? 1.6 : 2.4;
    for (let z = z0; z < z1 - 0.1; z += step) {
      const b = Math.min(z + step, z1);
      k.g.paneQuad([w, y0, b], [w, y0, z], [w, y1, z], [w, y1, b], b - z, y1 - y0, G.shop, 0.3, rgb(0xdad6cc));
      k.g.paneQuad([-w, y0, z], [-w, y0, b], [-w, y1, b], [-w, y1, z], b - z, y1 - y0, G.shop, 0.3, rgb(0xdad6cc));
    }
    k.g.pane(-w, w, y0, y1, z1, G.shop, 0.3, white);
    k.g.paneQuad([w, y0, z0], [-w, y0, z0], [-w, y1, z0], [w, y1, z0], w * 2, y1 - y0, G.shop, 0.3, white);
    s.mat = M.metal;
    s.box(-w - 0.25, y1, z0 - 0.3, w + 0.25, y1 + 0.16, z1 + 0.3, white);
    if (!kind) {
      for (let i = 0; i < 16; i++) { const z = z0 + 2 + i * 1.7; s.mat = M.plain; if (i % 3) s.add(createFigure('sit', { coat: [0x7a3a30, 0x33475a, 0x8a8172, 0x4b5a48][i % 4], trousers: 0x26282e, head: 0xc99c7d, hat: 0x2a1c14, bulk: 0.2 }), ((i * 7) % 5 - 2) * 1.15, y1 + 0.1, z, 0); }
      for (let z = z0 + 1; z < z1; z += 3.5) for (const q of [-1, 1]) lantern(k, q * (w + 0.1), y1 + 0.18, z, 0.55, [0.2, 0.2, 0.2]);
    }
    lantern(k, 0, y1 + 0.2, z1 - 1, 0.6, [0.1, 0.1, 0.1]);
  }

  private buildBirds(mat: THREE.Material) {
    const k = makeKit();
    k.s.mat = M.plain;
    const w: RGB = [0.55, 0.55, 0.53];
    k.s.tri([0, 0, -0.35], [-0.12, 0, 0.1], [-1, 0.22, 0.12], w).tri([0, 0, -0.35], [1, 0.22, 0.12], [0.12, 0, 0.1], w).tri([0, 0, -0.35], [0.12, 0, 0.1], [-0.12, 0, 0.1], w);
    const m = (mat as THREE.ShaderMaterial).clone();
    m.uniforms = (mat as THREE.ShaderMaterial).uniforms;
    m.side = THREE.DoubleSide;
    m.vertexShader = m.vertexShader.replace('modelMatrix * vec4(position, 1.0)', 'modelMatrix * instanceMatrix * vec4(position, 1.0)');
    const o = new THREE.InstancedMesh(k.s.geo(), m, 6);
    o.frustumCulled = false;
    this.scene.add(o);
    return o;
  }

  /* ───────── state ───────── */

  protected onWeather(w: Weather, immediate: boolean) {
    this.atmo.setOvercast(w === 'rain' ? 0.9 : w === 'cloudy' ? 0.55 : 0, immediate);
    this.atmo.setFog(w === 'rain' ? 0.0016 : w === 'cloudy' ? 0.0008 : 0.00052, immediate);
    this.tCover = w === 'rain' ? 0.95 : w === 'cloudy' ? 0.72 : 0.42;
    this.wet = w === 'rain' ? 1 : 0;
    this.rain.intensity = w === 'rain' ? 0.75 : 0;
    this.water.rain = this.wet;
    if (immediate) { this.clouds.uCsCover.value = this.tCover; this.u.uWet.value = this.wet; }
    this.onTime(0, immediate);
  }

  protected onTime(_h: number, immediate: boolean) {
    const n = this.night, low = clamp(1 - this.atmo.elevation / 16) * (1 - n), o = this.atmo.tuning.overcast;
    this.ctx.post.setLook(
      { exposure: lerp(0.64, 1.25, n) + low * (0.3 + o * 0.35) + o * 0.1 * (1 - n), bloom: 0.2 + 0.16 * n, bloomThreshold: lerp(1.35, 1.0, n), contrast: 1.08, saturation: 1.05, vignette: 0.34, grain: 0.028, temperature: 0.03 + low * 0.05 },
      immediate,
    );
  }

  protected tick(dt: number, time: number) {
    const u = this.u, n = this.night;
    this.onTime(this.tod, false);
    this.shadow.update(this.ctx.renderer, this.atmo.lightDir);
    this.clouds.uCsCover.value += (this.tCover - this.clouds.uCsCover.value) * (1 - Math.exp(-dt * 0.6));
    u.uWet.value = damp(u.uWet.value, this.wet, 0.5, dt);
    // lamps come on in the last light
    const el = this.atmo.elevation + this.atmo.tuning.overcast * -5;
    u.uLamp.value = smoothstep(4.5, -1, el);
    u.uLit.value = smoothstep(7, -3, el) * (this.tod > 0.8 && this.tod < 5.5 ? 0.12 : 0.58);
    u.uGlow.value.setRGB(0.085, 0.066, 0.052).multiplyScalar(n * 1.5);
    const gold = smoothstep(1, -3.5, el) * (this.tod > 0 && this.tod < 6 ? 0 : 1);
    this.tower.uniforms.uGold.value = damp(this.tower.uniforms.uGold.value, gold, 1.2, dt || 10);
    this.beam.material.uniforms.uGold.value = this.tower.uniforms.uGold.value * n;
    this.beam.rotation.y = time * 0.22;
    // compressed for the visit: a sparkle every minute instead of every hour
    const ph = (time + 44) % 60;
    this.tower.uniforms.uSpark.value = this.tower.uniforms.uGold.value * smoothstep(0, 1.2, ph) * (1 - smoothstep(15, 17, ph));

    const s0 = ((time * 3.4 + 330) % 760) - 380;
    const b0 = this.boats[0], b1 = this.boats[1];
    b0.position.set(-33 + Math.sin(s0 * 0.01) * 4, 0.05 + Math.sin(time * 0.8) * 0.03, -170 - s0);
    b1.position.set(-54, 0.02 + Math.sin(time * 1.3) * 0.04, -260 + (((time * 4.4 + 190) % 700) - 350));
    b1.rotation.y = Math.PI;
    this.water.wakes[0].set(b0.position.x, b0.position.z - 18, 0, -3.4);
    this.water.wakes[1].set(b1.position.x, b1.position.z + 5, 0, 4.4);

    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    for (let i = 0; i < 6; i++) {
      const a = time * (0.16 + i * 0.013) + i * 1.9, R = 16 + i * 6;
      e.set(0, -a, 0.35);
      m.compose(v3(-30 + Math.cos(a) * R, 14 + i * 2.2 + Math.sin(a * 2) * 2, -50 + Math.sin(a) * R), q.setFromEuler(e), v3(0.6, 0.6 * (0.35 + 0.65 * Math.abs(Math.sin(time * (3 + i * 0.3) + i))), 0.6));
      this.birds.setMatrixAt(i, m);
    }
    this.birds.instanceMatrix.needsUpdate = true;
    this.birds.visible = n < 0.6;
    this.rain.update(dt);
  }

  render() {
    const { renderer, post } = this.ctx;
    this.water.reflect(renderer, this.scene, this.camera, post.bufferSize, [this.rain, ...this.unmirrored]);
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

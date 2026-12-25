import * as THREE from 'three';
import type { SceneParams, Viewport, Weather } from '@/core/types';
import { PlaceBase, Rail } from '../../placeBase';
import { SkyDome } from '@/gfx/atmosphere';
import { Precipitation } from '@/gfx/precip';
import { clamp, damp, keyframes, lerp, rng, smoothstep } from '@/core/math';
import { Builder, V3, lin } from '../shared/builder';
import { KyotoKit } from '../shared/materials';
import { PlanarReflection } from '../shared/reflection';
import { PAL } from '../shared/props';
import { Drips, Halos, LampRain, Steam, WireLines } from '../shared/fx';
import { Walker, buildSeatedArtist } from '../shared/figures';
import { buildMachiya, type HouseInfo, type HouseSpec, type Role } from './machiya';
import { buildPagoda } from './pagoda';
import { dressStreet, type DressResult } from './dressing';
import { ALLEY, HW, LANE_GLSL, PAGODA, SIDE_ST, SLOPE, cx, dcx, gy } from './layout';

/**
 * 东山 · 八坂之塔下 — Yasaka-dōri at blue hour in the rain.
 *
 * A rising stone lane between machiya leads the eye to the five-storey pagoda. Everything is
 * procedural: merged geometry in ~15 buckets, one shader library (shared/materials.ts), a
 * planar mirror for the wet paving, baked lantern light.
 */

const CLOUDS = /* glsl */ `
uniform sampler2D uNoise; uniform float uCloud;
vec3 wrSkyExtra(vec3 col, vec3 rd){
  float y = max(rd.y, 0.0);
  vec2 p = rd.xz / (y + 0.16) * 0.11;
  p += uSkyTime * vec2(0.0016, 0.0007);
  float c = texture2D(uNoise, p).g * 0.62 + texture2D(uNoise, p * 2.7 + 0.31).b * 0.28 + texture2D(uNoise, p * 6.3).g * 0.10;
  float cover = smoothstep(0.80 - uCloud * 0.62, 1.04 - uCloud * 0.5, c);
  cover *= smoothstep(0.012, 0.19, rd.y);
  vec2 az = normalize(rd.xz + 1e-5), saz = normalize(uSunDir.xz + 1e-5);
  float toward = pow(max(dot(az, saz), 0.0), 2.0);
  vec3 body = uSkyZenith * 0.78 + uSkyHorizon * 0.2;
  vec3 belly = mix(body, uSunGlow * 0.5 + uSkyHorizon * 0.35, toward * exp(-y * 4.0) * (1.0 - uNight));
  float shade = texture2D(uNoise, p * 1.7 + 0.5).b;
  vec3 cc = mix(body * 0.62, belly, shade);
  return mix(col, cc, cover * 0.9);
}`;

/** analytic street-canyon shadow for daytime sun */
const SHADOW = /* glsl */ `
${LANE_GLSL}
float kyShadow(vec3 w, vec3 n){
  vec3 L = uLightDir;
  if (L.y < 0.03) return 1.0;
  float h = w.y + w.z * ${SLOPE.toFixed(4)};
  if (h > 8.0) return 1.0;
  float dx = w.x - kyLaneX(w.z);
  float side = L.x > 0.0 ? ${HW.toFixed(2)} + 0.15 : -${HW.toFixed(2)} - 0.15;
  float lx = abs(L.x) > 0.02 ? L.x : 0.02;
  float t = (side - dx) / lx;
  if (t < 0.0) return mix(0.3, 1.0, smoothstep(4.5, 7.5, h));
  float z2 = w.z + L.z * t;
  float hy = w.y + L.y * t + z2 * ${SLOPE.toFixed(4)};
  float top = 6.2 + sin(z2 * 0.8) * 0.45 + sin(z2 * 0.23 + 1.0) * 0.6;
  return smoothstep(top - 0.6, top + 0.6, hy);
}`;

/** distance fog + a little extra mist pooling at the far end of the lane */
const FOG = /* glsl */ `
uniform float uMist;
vec3 kyFogged(vec3 col, vec3 w, vec3 rd, float dist){
  float h = max(w.y + w.z * ${SLOPE.toFixed(4)}, 0.0);
  float low = exp(-h * 0.16);
  float f = 1.0 - exp(-dist * uFogDensity * (1.0 + uMist * low * 1.6));
  return mix(col, wrFogColor(rd), f);
}`;

interface Placed {
  side: -1 | 1;
  zc: number;
  w: number;
  spec: HouseSpec;
  info: HouseInfo;
}

export default class KyotoStreet extends PlaceBase {
  readonly id = 'place-kyo-street';
  private kit!: KyotoKit;
  private refl!: PlanarReflection;
  private sky!: SkyDome;
  private rain!: Precipitation;
  private lampRain?: LampRain;
  private drips?: Drips;
  private halos?: Halos;
  private steam?: Steam;
  private ground!: THREE.Mesh;
  private noReflect: THREE.Object3D[] = [];
  private walkers: Walker[] = [];
  private artist?: { group: THREE.Group; update(t: number): void };
  private dress?: DressResult;
  private cloud = { value: 0.6 };
  private mist = { value: 1 };
  private wet = 1;
  private rainAmt = 1;
  private tier = 2;
  private time = 0;
  private pitchBase = 0.085;

  protected hFov = 62;
  protected maxVFov = 74;
  protected sunAzimuthNoon = 97;

  protected lookOptions() {
    return { yawLimit: 2.15, pitchLimit: [-0.5, 0.62] as [number, number], hoverParallax: 0.025, sway: 0.0035 };
  }

  // ------------------------------------------------------------------ time

  /** Kyoto in late autumn: the sun is gone by ~17:35, so 18:05 is deep blue hour. */
  setTimeOfDay(hours: number, immediate = false) {
    this.tod = hours;
    const s = Math.sin(((hours - 5.6) / 12) * Math.PI);
    const elev = s >= 0 ? s * 52 : s * 42;
    this.atmo.setSun(elev, this.sunAzimuthNoon + (hours - 12) * 15, immediate);
    this.onTime(hours, immediate);
  }

  protected onWeather(w: Weather, immediate: boolean) {
    const rain = w === 'rain';
    this.atmo.setOvercast(rain ? 0.5 : w === 'cloudy' || w === 'fog' ? 0.45 : 0.06, immediate);
    this.atmo.setFog(rain ? 0.0046 : w === 'fog' ? 0.009 : 0.0026, immediate);
    if (immediate) this.applyWeather(1000);
  }

  private applyWeather(dt: number) {
    const rain = this.weather === 'rain';
    const night = this.night;
    // stones stay damp after rain at dusk / night, drier by day
    const wetT = rain ? 1 : lerp(0.22, 0.42, night);
    this.wet = damp(this.wet, wetT, 0.5, dt);
    this.rainAmt = damp(this.rainAmt, rain ? 1 : 0, 0.7, dt);
    this.cloud.value = damp(this.cloud.value, rain ? 0.78 : this.weather === 'clear' ? 0.3 : 0.6, 0.5, dt);
    this.mist.value = damp(this.mist.value, rain ? 1 : 0.45, 0.5, dt);
    this.rain.intensity = rain ? 0.9 : 0;
    const u = this.kit.uniforms;
    u.uWet.value = this.wet;
    u.uRain.value = this.rainAmt;
  }

  // ------------------------------------------------------------------ build

  protected build(_params: SceneParams) {
    const ctx = this.ctx;
    const tier = (this.tier = ctx.quality.tier);
    this.atmo.tuning.tint.setRGB(0.93, 0.95, 1.08);
    this.atmo.tuning.moon = 0.8;

    const kit = (this.kit = new KyotoKit(this.atmo, { tier, shadowGLSL: SHADOW, fogGLSL: FOG }));
    kit.addUniforms({ uMist: this.mist });

    this.sky = new SkyDome(this.atmo, CLOUDS, { uNoise: { value: kit.noise }, uCloud: this.cloud });
    this.sky.layers.enable(1);
    this.scene.add(this.sky);

    const b = new Builder();
    const placed = this.buildHouses(b, kit);
    this.buildPagodaPrecinct(b);
    this.buildBackdrop(b);
    this.dress = dressStreet(b, kit.atlas, placed, tier);

    const world = new THREE.Group();
    this.scene.add(world);
    kit.meshes(b, world);

    // ---- ground (own mesh: hidden while rendering the mirror)
    const gb = new Builder();
    this.buildGround(gb);
    gb.lamps.push(...b.lamps);
    const gm = kit.meshes(gb, this.scene);
    this.ground = gm.get('ground')!;

    // ---- reflection
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, SLOPE).normalize(), 0);
    this.refl = new PlanarReflection(plane, tier === 0 ? 0.34 : 0.5);
    this.refl.layer = tier === 0 ? 1 : null;
    kit.uniforms.uRefl.value = this.refl.target.texture;
    kit.uniforms.uReflMat.value = this.refl.matrix;
    kit.uniforms.uReflOn.value = 1;

    // ---- weather fx
    this.rain = new Precipitation(this.atmo, { kind: 'rain', count: tier === 0 ? 2600 : tier === 1 ? 5000 : 8000, radius: 13, height: 12, wind: new THREE.Vector3(0.5, 0, 0.25) });
    this.scene.add(this.rain);
    this.noReflect.push(this.rain);

    const d = this.dress;
    this.wires = new WireLines(this.atmo, d.wires);
    this.scene.add(this.wires);
    this.noReflect.push(this.wires);

    this.halos = new Halos(this.atmo, d.glows, kit.uniforms.uLampOn);
    this.scene.add(this.halos);
    if (tier === 0) this.noReflect.push(this.halos);

    this.lampRain = new LampRain(d.rainLamps.slice(0, tier === 0 ? 5 : 12), tier === 0 ? 26 : 44, kit.uniforms.uLampOn);
    this.scene.add(this.lampRain);
    this.noReflect.push(this.lampRain);

    const eaves: [THREE.Vector3, THREE.Vector3][] = [];
    for (const p of placed) {
      if (Math.abs(p.zc + 14) > 34) continue;
      eaves.push(p.info.hisashi);
    }
    this.drips = new Drips(this.atmo, eaves, tier === 0 ? 150 : 380, (x, z) => gy(z), kit.uniforms.uLampOn);
    this.scene.add(this.drips);
    this.noReflect.push(this.drips);

    if (d.steam.length) {
      this.steam = new Steam(this.atmo, d.steam, tier === 0 ? 10 : 18, kit.uniforms.uLampOn);
      this.scene.add(this.steam);
      this.noReflect.push(this.steam);
    }

    // ---- people
    const artistSpot = d.artist;
    this.artist = buildSeatedArtist(kit, artistSpot.pos, artistSpot.yaw, b.lamps);
    this.scene.add(this.artist.group);
    const wr = rng(5);
    const nWalk = tier === 0 ? 2 : 3;
    for (let i = 0; i < nWalk; i++) {
      const wk = new Walker(kit, { seed: i + 1, umbrella: true, color: [PAL.indigo, PAL.woodBlack, lin('#4a2a22')][i % 3] });
      wk.setPath(-52 - i * 13 - wr() * 6, -92 + wr() * 6, (wr() - 0.5) * 2.4, 0.42 + wr() * 0.18, wr() * 30, (z) => cx(z), gy);
      this.walkers.push(wk);
      this.scene.add(wk.group);
    }

    // ---- camera rail
    const pts: THREE.Vector3[] = [];
    for (let z = 2; z >= -40.01; z -= 6) {
      const off = lerp(0.5, -0.15, clamp(-z / 30));
      pts.push(V3(cx(z) + off, gy(z) + 1.56, z));
    }
    this.rail = new Rail(pts, [0, 0.262, 0.633, 1], 0);
    this.rail.pace = 1.15;

    // ---- hotspots
    this.addHotspot('pagoda', V3(PAGODA.x, gy(PAGODA.z) + 24, PAGODA.z));
    this.addHotspot('artist', artistSpot.pos.clone().add(V3(0, 0.95, 0)), { range: 30 });
    for (const [id, p, opts] of d.hotspots) this.addHotspot(id, p, opts);

    this.setLookFor(true);
  }

  private wires!: WireLines;

  private buildHouses(b: Builder, kit: KyotoKit): Placed[] {
    const r = rng(1210);
    const placed: Placed[] = [];
    const tier = this.tier;

    const place = (side: -1 | 1, z0: number, w: number, role: Role, lit: number, seed: number, extra: Partial<HouseSpec> = {}) => {
      const zc = z0 - w / 2;
      const t = dcx(zc);
      const nx = side < 0 ? 1 : -1;
      // outward normal (toward the lane), following the lane's bend
      const N = new THREE.Vector3(nx, 0, -nx * t).normalize();
      const theta = Math.atan2(N.x, N.z);
      const far = Math.abs(zc + 16) > (tier === 0 ? 26 : 40);
      const setback = (r() - 0.5) * 0.16;
      const spec: HouseSpec = { w: w - 0.02, d: 9, seed, role, lod: far ? 1 : 0, lit, drop: (w / 2) * SLOPE + 0.16, ...extra };
      const floor = gy(zc) + 0.14;
      b.push().translate(cx(zc) + side * (HW + setback), floor, zc).rotateY(theta);
      b.suffix = far ? '' : '';
      const info = buildMachiya(b, kit.atlas, spec);
      b.pop();
      placed.push({ side, zc, w, spec, info });
    };

    // ---- hand-placed hero stretch (z from +3.7 up to about -32)
    // left side (faces +x)
    place(-1, SIDE_ST.z0, 6.3, 'house', 1, 11, { openR: true });
    place(-1, -2.6, 6.6, 'shop', 1, 12);
    place(-1, -9.2, 6.4, 'sweets', 1, 13);
    place(-1, -15.6, 5.4, 'house', 0.9, 14);
    place(-1, -21.0, 7.2, 'inn', 1, 15);
    // right side (faces -x)
    place(1, 5.0, 5.6, 'house', 0.8, 21);
    place(1, -0.6, 6.8, 'tea', 1, 22);
    place(1, -7.4, 5.2, 'house', 0.9, 23);
    place(1, -12.6, 6.4, 'furin', 1, 24);
    place(1, -19.0, 5.0, 'house', 0.6, 25, { openL: true });
    place(1, ALLEY.z0, 6.6, 'shop', 1, 26, { openR: true });

    // ---- procedural continuation uphill and downhill
    const roles: Role[] = ['house', 'house', 'house', 'shop', 'inn', 'plain', 'shop', 'house'];
    const run = (side: -1 | 1, zStart: number, zEnd: number, seed0: number) => {
      let z = zStart;
      let i = 0;
      const dir = zEnd < zStart ? -1 : 1;
      while (dir < 0 ? z > zEnd : z < zEnd) {
        const w = 4.9 + r() * 3.2;
        const role = roles[Math.floor(r() * roles.length)];
        const lit = 0.35 + r() * 0.65;
        if (dir < 0) {
          place(side, z, w, role, lit, seed0 + i);
          z -= w;
        } else {
          place(side, z + w, w, role, lit, seed0 + i);
          z += w;
        }
        i++;
      }
    };
    run(-1, -28.2, -97, 100);
    run(1, -31.85, -108, 200);
    run(-1, SIDE_ST.z1, 56, 300);
    run(1, 5.0, 56, 400);

    // the lit house closing the side street
    {
      const z = (SIDE_ST.z0 + SIDE_ST.z1) / 2;
      const x = cx(z) - HW - SIDE_ST.depth;
      b.push().translate(x, gy(z) + 0.14, z + 0.4).rotateY(Math.PI / 2);
      buildMachiya(b, kit.atlas, { w: 9.5, d: 8, seed: 77, role: 'inn', lod: 0, lit: 1, drop: 0.5 });
      b.pop();
    }
    return placed;
  }

  private buildPagodaPrecinct(b: Builder) {
    const g0 = gy(PAGODA.z);
    b.push().translate(PAGODA.x, g0 - 0.3, PAGODA.z).rotateY(0.1);
    buildPagoda(b);
    b.pop();

    // dark trees around the precinct (pines / maples as soft clumps)
    const r = rng(31);
    const tree = (x: number, z: number, h: number, s: number) => {
      const y0 = gy(z);
      b.color(lin('#1d1712')).props(0.2, 0, 1, 0).exts();
      b.tube('wood', V3(x, y0 - 0.3, z), V3(x + (r() - 0.5) * 0.8, y0 + h * 0.6, z + (r() - 0.5) * 0.8), 0.22 * s, 0.1 * s, 5);
      const n = 6;
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28;
        const rr = r() * 1.9 * s;
        const hh = h * (0.55 + r() * 0.5);
        b.color(lin('#16241a'), 0.6 + r() * 0.7).props(0.4, 0, 0.75 + r() * 0.25, 0.3).exts(0, 0, r(), 0.15);
        b.ball('foliage', x + Math.cos(a) * rr, y0 + hh, z + Math.sin(a) * rr, (1.3 + r() * 1.3) * s, (0.8 + r() * 0.7) * s, (1.3 + r() * 1.3) * s, 7, 5);
      }
      b.exts();
    };
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 6.28 + r() * 0.3;
      const rad = 11 + r() * 7;
      const x = PAGODA.x + Math.cos(a) * rad;
      const z = PAGODA.z + Math.sin(a) * rad * 0.9;
      // keep the lane (which swings right around the precinct) and the view from the lane clear
      if (x > cx(z) - 3.2 && z > -112) continue;
      if (z > PAGODA.z + 4 && Math.abs(x - PAGODA.x) < 8) continue;
      tree(x, z, 5 + r() * 5, 1 + r() * 0.8);
    }

    // precinct wall with tiled coping along the lane's left edge beyond the last house
    const wall = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const ang = Math.atan2(x1 - x0, z1 - z0);
      b.push().translate(x0, gy((z0 + z1) / 2) - 0.2, z0).rotateY(ang - Math.PI / 2);
      // local +x runs along the wall; +z faces the lane
      b.color(PAL.granite, 0.7).props(0.5, 0, 1, 0.4).exts();
      b.box('stone', 0, -0.6, -0.2, len, 0.5, 0.2, { faces: 'zZ', sub: 2.5 });
      b.color(PAL.plasterOchre, 0.95).props(0.2, 0, 1, 0);
      b.box('plaster', 0, 0.5, -0.14, len, 2.1, 0.14, { faces: 'zZxX', sub: 1.6, ao: [0.9, 0.7] });
      b.color(PAL.tile).props(0.9, 0, 1, 0.27);
      for (const s of [-1, 1]) {
        b.quad('tile', V3(0, 2.38, 0), V3(s > 0 ? len : 0, s > 0 ? 2.38 : 2.08, s > 0 ? 0 : -0.42), V3(len, 2.08, s * 0.42), V3(s > 0 ? 0 : len, s > 0 ? 2.08 : 2.38, s > 0 ? 0.42 : 0), { sub: 2 });
      }
      b.props(0.9, 0, 1, 0);
      b.tube('tile', V3(0, 2.4, 0), V3(len, 2.4, 0), 0.08, 0.08, 5);
      b.pop();
    };
    const zA = -97.2;
    const zB = -106;
    wall(cx(zA) - HW - 0.1, zA, cx(zB) - HW - 1.2, zB);
    wall(cx(zB) - HW - 1.2, zB - 3.4, cx(zB - 12) - HW - 3.5, zB - 12);
    // gate posts
    for (const z of [zB, zB - 3.4]) {
      b.color(PAL.woodDark).props(0.4, 0, 1, 0).exts();
      const x = cx(zB) - HW - 1.2;
      b.box('wood', x - 0.16, gy(z) - 0.3, z - 0.16, x + 0.16, gy(z) + 3.1, z + 0.16, { sub: 1.5 });
    }
  }

  /** Higashiyama ridges, distant roofs downhill, far lights */
  private buildBackdrop(b: Builder) {
    const r = rng(9);
    // ---- wooded ridges behind the pagoda
    const ridge = (dist: number, base: number, height: number, tone: number, fogScale: number, seed: number) => {
      const rr = rng(seed);
      const ph = [rr() * 6, rr() * 6, rr() * 6, rr() * 6];
      const n = 90;
      const a0 = -1.25;
      const a1 = 1.25;
      b.color(lin('#16221c'), tone).props(0, 0, 1, 0).exts(fogScale, 0, 0, 0);
      const h = (a: number) =>
        base +
        height * (0.55 + 0.25 * Math.sin(a * 2.1 + ph[0]) + 0.14 * Math.sin(a * 5.3 + ph[1]) + 0.06 * Math.sin(a * 13.0 + ph[2])) +
        height * 0.018 * Math.sin(a * 140 + ph[3]) +
        height * 0.012 * Math.sin(a * 311 + ph[0]);
      for (let i = 0; i < n; i++) {
        const aa = a0 + ((a1 - a0) * i) / n;
        const ab = a0 + ((a1 - a0) * (i + 1)) / n;
        const pa = V3(Math.sin(aa) * dist, 0, -Math.cos(aa) * dist - 40);
        const pb = V3(Math.sin(ab) * dist, 0, -Math.cos(ab) * dist - 40);
        b.quad('flat', V3(pa.x, -20, pa.z), V3(pb.x, -20, pb.z), V3(pb.x, h(ab), pb.z), V3(pa.x, h(aa), pa.z), { sub: 0 });
      }
    };
    ridge(900, 40, 150, 0.55, 0.3, 3);
    ridge(520, 16, 86, 0.8, 0.42, 4);
    ridge(300, 8, 44, 1.0, 0.6, 5);

    // ---- roofscape of the lower town behind the camera, with scattered lights
    for (let i = 0; i < 70; i++) {
      const z = 62 + r() * 190;
      const x = (r() - 0.5) * (80 + z * 1.4);
      const y0 = gy(z) - 1.5;
      const w = 6 + r() * 7;
      const h = 5 + r() * 3.5;
      b.color(lin('#1a1c20'), 0.5 + r() * 0.5).props(0.3, 0, 1, 0).exts(0.8, 0, 0, 0);
      b.box('flat', x - w / 2, y0, z - 4, x + w / 2, y0 + h, z + 4, { faces: 'zxXY', sub: 0 });
      if (r() > 0.35) {
        b.color(PAL.lampWarm, 1).props(0, 2.2 + r() * 2.5, 1, 0).exts(0.8, 0.0, 0, 0);
        const lx = x + (r() - 0.5) * w * 0.6;
        const ly = y0 + 1.2 + r() * (h - 2.2);
        b.quad('flat', V3(lx + 0.5, ly, z - 4.05), V3(lx - 0.5, ly, z - 4.05), V3(lx - 0.5, ly + 0.7, z - 4.05), V3(lx + 0.5, ly + 0.7, z - 4.05), { sub: 0 });
      }
    }
    b.exts();
  }

  private buildGround(b: Builder) {
    // lane-space grid: fine across the paved lane (baked lamp pools), coarse beyond
    const us = [-16, -11, -7.5, -5.2, -3.9, -3.1, -2.6, -2.2, -1.75, -1.3, -0.85, -0.4, 0, 0.4, 0.85, 1.3, 1.75, 2.2, 2.6, 3.1, 3.9, 5.2, 7.5, 11, 16];
    const zs: number[] = [];
    for (let z = 70; z >= -150; z -= z < 12 && z > -60 ? 0.55 : 1.3) zs.push(z);
    const paved = (u: number, z: number) => {
      if (Math.abs(u) <= HW + 0.35) return true;
      if (u < 0 && z > SIDE_ST.z0 - 0.1 && z < SIDE_ST.z1 + 0.1) return true;
      if (z < -96) return Math.abs(u) < 8; // forecourt around the pagoda
      return false;
    };
    const n = new THREE.Vector3(0, 1, SLOPE).normalize();
    const bk = (b as any).bucket('ground') as { pos: number[]; nor: number[]; uv: number[]; col: number[]; prop: number[]; ext: number[]; idx: number[] };
    const row = us.length;
    const c = PAL.granite;
    for (let j = 0; j < zs.length; j++) {
      const z = zs[j];
      const c0 = cx(z);
      for (let i = 0; i < row; i++) {
        const u = us[i];
        const x = c0 + u;
        bk.pos.push(x, gy(z), z);
        bk.nor.push(n.x, n.y, n.z);
        bk.uv.push(u, -z);
        const p = paved(u, z);
        // gutters hold water; the crown of the lane a little less
        const edge = smoothstep(1.3, HW, Math.abs(u));
        const pud = p ? edge * 0.13 - 0.02 : 0.03;
        const ao = p ? 1 - 0.35 * smoothstep(HW - 0.5, HW + 0.3, Math.abs(u)) : 0.62;
        bk.col.push(c.r * 0.92, c.g * 0.9, c.b * 0.86);
        bk.prop.push(1, 0, ao, p ? 0 : 1);
        bk.ext.push(0, pud, 0, 0);
      }
    }
    for (let j = 0; j < zs.length - 1; j++)
      for (let i = 0; i < row - 1; i++) {
        const a = j * row + i;
        bk.idx.push(a, a + row, a + row + 1, a, a + row + 1, a + 1);
      }
  }

  // ------------------------------------------------------------------ frame

  private setLookFor(immediate = false) {
    const e = this.atmo.elevation;
    const rain = this.rainAmt;
    // blue hour: cool lifted shadows, warm highlights, lanterns glow without smearing
    const dusk = smoothstep(9, -3, e);
    const deep = smoothstep(-8, -22, e);
    this.ctx.post.setLook(
      {
        exposure: keyframes([[-40, 1.5], [-12, 1.42], [-4, 1.3], [3, 1.12], [20, 0.98]], e) * (1 - 0.04 * rain),
        bloom: lerp(0.2, 0.36, dusk),
        bloomThreshold: lerp(1.0, 1.15, dusk),
        contrast: lerp(1.05, 1.1, dusk),
        saturation: lerp(1.0, 1.1, dusk) - 0.06 * rain * (1 - dusk),
        vignette: lerp(0.3, 0.44, dusk),
        grain: lerp(0.03, 0.045, dusk),
        temperature: lerp(-0.04 * rain, -0.1, dusk) + 0.05 * deep,
        lift: new THREE.Color(0.006, 0.01, 0.028).multiplyScalar(dusk),
        gain: new THREE.Color(1.03, 1.0, 0.97),
      },
      immediate,
    );
  }

  protected tick(dt: number, time: number) {
    this.time = time;
    const kit = this.kit;
    kit.update(dt);
    this.applyWeather(dt);
    const e = this.atmo.elevation;
    const u = kit.uniforms;
    // lanterns and windows come on as the sun goes (follows the same eased elevation as `night`)
    const lampOn = smoothstep(5.5, -2.5, e);
    u.uLampOn.value = lampOn;
    u.uAmbBoost.value = keyframes([[-40, 1.25], [-14, 1.55], [-5, 1.9], [0, 1.5], [8, 1.1], [30, 1.0]], e);
    (u.uWind.value as THREE.Vector4).set(0.018 + 0.012 * this.rainAmt, 0.012, 0, 0);
    this.atmo.tuning.stars = 1 - this.cloud.value * 0.6;
    this.setLookFor();

    // the camera tips up a little as you climb toward the pagoda
    const pr = this.rail ? this.rail.progress : 0;
    this.basePitch = lerp(this.pitchBase, 0.2, smoothstep(0.25, 1, pr)) + (this.ctx.size.portrait ? 0.07 : 0);

    this.rain.update(dt);
    this.lampRain?.update(dt, this.rainAmt);
    this.drips?.update(dt, this.rainAmt, this.wet);
    this.halos?.update(dt, 0.55 + 0.45 * this.mist.value);
    this.steam?.update(dt);
    this.artist?.update(time);
    for (const w of this.walkers) w.update(dt, time, this.rainAmt);
    this.dress?.update(time, dt);
  }

  render() {
    const { renderer, post } = this.ctx;
    if (this.refl.enabled) {
      this.noReflect.forEach((o) => (o.userData.v = o.visible));
      this.refl.render(renderer, this.scene, this.camera, [this.ground, ...this.noReflect]);
    }
    post.render(this.scene, this.camera);
  }

  resize(v: Viewport) {
    super.resize(v);
    const s = this.ctx.post.bufferSize;
    this.refl?.setSize(s.w, s.h);
  }

  debug(cmd: string, value?: unknown) {
    if (cmd === 'stop' && this.rail) {
      const i = clamp(Math.round(Number(value) || 0), 0, this.rail.stops.length - 1);
      const p = this.rail.stops[i];
      (this.rail as any).target = p;
      this.rail.progress = p;
    } else if (cmd === 'look') {
      const v = (value ?? {}) as { yaw?: number; pitch?: number };
      this.look.lookAt(v.yaw ?? 0, v.pitch ?? 0, true);
    } else if (cmd === 'focus') {
      this.focus(String(value));
    } else if (cmd === 'info') {
      const i = this.ctx.renderer.info;
      (window as any).__kyInfo = { calls: i.render.calls, tris: i.render.triangles };
    }
  }

  dispose() {
    this.refl?.dispose();
    this.kit?.dispose();
    super.dispose();
  }
}

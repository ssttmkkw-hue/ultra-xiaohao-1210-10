import * as THREE from 'three';
import { rng } from '@/core/math';
import { Builder, V3, lin } from '../shared/builder';
import { PAL, WARM, WARM_SOFT, chochin, eaveUnderside, noren, okiAndon, shogiBench, signBoard, tileField } from '../shared/props';
import type { SignAtlas } from '../shared/textures';

/**
 * Procedural Kyoto machiya (townhouse) façade generator.
 *
 * Local frame: +x along the façade, +y up, +z out into the lane. y = 0 is the floor line,
 * the façade plane is z = 0 and the house extends back to z = -d.
 *
 * Vocabulary modelled: stone plinth · posts and lintel · projecting kōshi lattice bays (shader
 * lattice, back-lit) · recessed entrance with noren · open shop fronts with a lit interior ·
 * inuyarai bamboo skirts · tiled pent roof (hisashi) with rafters · low second floor with
 * mushiko plaster windows / lattice windows / sudare blinds · ribbed kawara roof with round
 * eave caps, ridge and onigawara · gutter and downpipe.
 */

export type Role = 'house' | 'shop' | 'tea' | 'sweets' | 'furin' | 'inn' | 'plain';

export interface HouseSpec {
  w: number;
  d: number;
  seed: number;
  role: Role;
  /** 0 = full detail, 1 = far (no rafters / small props) */
  lod: 0 | 1;
  /** 0..1 how lit the house is tonight */
  lit: number;
  /** how far the plinth must reach below the floor to meet sloping ground */
  drop: number;
  /** side walls exposed? (alley / end of row) */
  openL?: boolean;
  openR?: boolean;
}

export interface HouseInfo {
  /** named world-space anchors (door, lantern, shop, eave ends …) */
  anchors: Record<string, THREE.Vector3>;
  /** main eave edge line (world), for rain drips */
  eave: [THREE.Vector3, THREE.Vector3];
  /** pent-roof eave edge line (world) */
  hisashi: [THREE.Vector3, THREE.Vector3];
  ridgeY: number;
}

type SegType = 'koshi' | 'door' | 'shop' | 'wall';
interface Seg {
  type: SegType;
  n: number;
}

function plan(role: Role, nb: number, r: () => number): Seg[] {
  const segs: Seg[] = [];
  const rest = (n: number, t: SegType = 'koshi') => n > 0 && segs.push({ type: t, n });
  switch (role) {
    case 'shop':
    case 'sweets':
    case 'furin': {
      const k = Math.min(nb - 1, nb >= 7 ? 4 : 3);
      const left = r() > 0.5;
      if (left) {
        rest(nb - k);
        segs.push({ type: 'shop', n: k });
      } else {
        segs.push({ type: 'shop', n: k });
        rest(nb - k);
      }
      break;
    }
    case 'tea': {
      const a = Math.max(1, Math.floor((nb - 2) / 2));
      rest(a);
      segs.push({ type: 'door', n: 2 });
      rest(nb - 2 - a);
      break;
    }
    case 'plain': {
      rest(1, 'wall');
      rest(nb - 2);
      rest(1, 'wall');
      break;
    }
    default: {
      // house / inn: door near one end, lattice elsewhere, sometimes a plain plaster bay
      const doorAt = r() > 0.5 ? 1 : nb - 2;
      const wallEnd = r() > 0.55;
      if (doorAt === 1) {
        rest(1, wallEnd ? 'wall' : 'koshi');
        segs.push({ type: 'door', n: 1 });
        rest(nb - 2);
      } else {
        rest(nb - 2);
        segs.push({ type: 'door', n: 1 });
        rest(1, wallEnd ? 'wall' : 'koshi');
      }
    }
  }
  return segs;
}

export function buildMachiya(b: Builder, atlas: SignAtlas, s: HouseSpec): HouseInfo {
  const r = rng(s.seed * 7919 + 13);
  const R = (a: number, c: number) => a + (c - a) * r();
  const pick = <T>(arr: T[]) => arr[Math.floor(r() * arr.length) % arr.length];
  const { w, d } = s;
  const hw = w / 2;
  const near = s.lod === 0;

  // ---- proportions
  const yL = 2.1; // lintel underside
  const yA = R(2.92, 3.08); // pent roof meets the wall
  const proj1 = R(0.88, 1.05);
  const yE1 = yA - R(0.4, 0.5); // pent roof eave edge
  const yEave = R(4.55, 5.35); // main eave edge
  const over = R(0.62, 0.8);
  const pitch = R(0.4, 0.47);
  const ridgeZ = -d * 0.5;
  const yWall = yEave + pitch * over - 0.1; // wall top
  const yRidge = yEave + pitch * (over - ridgeZ);

  // ---- colours
  const wood = pick([PAL.woodDark, PAL.woodDark, PAL.woodMid, PAL.woodBlack, PAL.woodWarm]);
  const lat = r() > 0.62 ? PAL.bengara : wood;
  const plaster = pick([PAL.plasterWhite, PAL.plasterWhite, PAL.plasterOchre, PAL.plasterOchre, PAL.plasterGrey, PAL.plasterBlack]);
  const tileC = pick([PAL.tile, PAL.tile, PAL.tileDark]);
  const anchors: Record<string, THREE.Vector3> = {};
  const W = (x: number, y: number, z: number) => V3(x, y, z).applyMatrix4(b.m);

  const glowOf = (p: number) => (r() < s.lit * p ? R(0.55, 1.0) : r() < 0.25 ? R(0.05, 0.18) : 0);

  // ---------------------------------------------------------------- plinth
  b.color(PAL.granite, 0.8).props(0.5, 0, 1, 0.25).exts();
  b.box('stone', -hw, -s.drop - 0.4, -d, hw, 0.0, 0.05, { faces: 'xXZ', ao: [0.7, 0.9], sub: 2 });

  // ---------------------------------------------------------------- ground floor
  const nb = Math.max(3, Math.round(w / 0.96));
  const mod = w / nb;
  const segs = plan(s.role, nb, r);
  const inu = r() > 0.45 && s.role !== 'plain';
  const degoshi = r() > 0.35;

  const post = (x: number, y1 = yA) => {
    b.color(wood).props(0.35, 0, 1, 0).exts();
    b.box('wood', x - 0.06, 0, -0.06, x + 0.06, y1, 0.035, { faces: 'xXZ', ao: [0.7, 0.8], sub: 1.6 });
  };

  const inuyarai = (x0: number, x1: number, z0: number) => {
    const H = 0.95;
    const Dp = 0.6;
    b.color(PAL.bambooOld, 0.9).props(0.45, 0, 1, 0).exts(0.034, 0, 0, 0);
    const nx = Math.max(1, Math.round((x1 - x0) / 1.0));
    b.surface(
      'bamboo',
      nx,
      6,
      (sx, t, out) => {
        const ph = t * Math.PI * 0.5;
        out.set(x0 + (x1 - x0) * sx, H * Math.cos(ph), z0 + Dp * Math.sin(ph));
      },
      { uv: (sx, t) => [(x1 - x0) * sx, t * 1.25], flipN: true, ao: (_s, t) => 0.95 - 0.35 * t },
    );
    b.color(PAL.bambooOld, 0.6).props(0.4, 0, 1, 0).exts(0.03, 0, 0, 0);
    for (const t of [0.25, 0.62, 0.93]) {
      const ph = t * Math.PI * 0.5;
      b.tube('bamboo', V3(x0, H * Math.cos(ph) + 0.008, z0 + Dp * Math.sin(ph) + 0.012), V3(x1, H * Math.cos(ph) + 0.008, z0 + Dp * Math.sin(ph) + 0.012), 0.012, 0.012, 4);
    }
    b.exts();
  };

  const koshi = (x0: number, x1: number) => {
    const zf = degoshi ? 0.12 : 0.02;
    const yb = R(0.62, 0.78);
    const glow = glowOf(0.8);
    const style = Math.floor(r() * 3);
    const [P, frac, D] = style === 0 ? [0.046, 0.52, 0.034] : style === 1 ? [0.072, 0.44, 0.045] : [0.105, 0.36, 0.05];
    // plank skirt
    b.color(wood, 0.85).props(0.35, 0, 1, 0.14).exts(0.93, 0, 0, 0);
    b.quad('wood', V3(x0, 0, zf), V3(x1, 0, zf), V3(x1, yb, zf), V3(x0, yb, zf), { swap: true, ao: [0.55, 0.55, 0.95, 0.95] });
    b.exts().props(0.35, 0, 1, 0);
    b.color(wood);
    b.box('wood', x0, yb, zf - 0.02, x1, yb + 0.05, zf + 0.04, { faces: 'yYZ', sub: 1.5, grain: 'x' });
    b.box('wood', x0, yL - 0.035, zf - 0.02, x1, yL + 0.03, zf + 0.04, { faces: 'yZ', sub: 1.5, grain: 'x' });
    // lattice
    b.color(lat).props(0.35, 0, 0.95, glow > 0.3 ? 0 : 0.7).exts(P, frac, D, glow);
    b.quad('lattice', V3(x0, yb + 0.05, zf + 0.012), V3(x1, yb + 0.05, zf + 0.012), V3(x1, yL - 0.035, zf + 0.012), V3(x0, yL - 0.035, zf + 0.012));
    b.exts();
    if (zf > 0.05) {
      b.color(wood).props(0.35, 0, 0.9, 0);
      b.box('wood', x0 - 0.035, 0, 0, x0 + 0.03, yL + 0.03, zf + 0.045, { faces: 'xXZ', sub: 1.6 });
      b.box('wood', x1 - 0.03, 0, 0, x1 + 0.035, yL + 0.03, zf + 0.045, { faces: 'xXZ', sub: 1.6 });
      b.box('wood', x0 - 0.05, yL + 0.03, 0, x1 + 0.05, yL + 0.065, zf + 0.08, { faces: 'yYZxX', sub: 1.5, grain: 'x' });
    }
    if (inu && near) inuyarai(x0 + 0.02, x1 - 0.02, zf + 0.02);
    else if (near) {
      // worn stone kerb in front
      b.color(PAL.granite, 0.75).props(0.6, 0, 1, 0.4);
      b.box('stone', x0, -0.3, zf, x1, 0.07, zf + 0.22, { faces: 'YZxX', sub: 1.5 });
    }
    if (glow > 0.2) b.lamp((x0 + x1) / 2, 1.35, zf + 0.75, WARM, 0.5 * glow * Math.min(1.6, (x1 - x0) / 1.8), 4.4, 0.3);
    return glow;
  };

  const wall = (x0: number, x1: number) => {
    const yb = 0.82;
    b.color(wood, 0.8).props(0.35, 0, 1, 0.15).exts(0.93, 0, 0, 0);
    b.quad('wood', V3(x0, 0, 0.03), V3(x1, 0, 0.03), V3(x1, yb, 0.03), V3(x0, yb, 0.03), { swap: true, ao: [0.55, 0.55, 0.95, 0.95] });
    b.exts().props(0.35, 0, 1, 0);
    b.box('wood', x0, yb, 0.0, x1, yb + 0.04, 0.05, { faces: 'yYZ', sub: 1.5, grain: 'x' });
    b.color(plaster).props(0.2, 0, 1, 0);
    b.quad('plaster', V3(x0, yb + 0.04, 0.0), V3(x1, yb + 0.04, 0.0), V3(x1, yL, 0.0), V3(x0, yL, 0.0), { ao: [0.9, 0.9, 0.75, 0.75], uvo: [r() * 20, r() * 20] });
    if (near && r() > 0.4) {
      // a small barred window
      const cx = (x0 + x1) / 2;
      const glow = glowOf(0.5);
      b.color(wood).props(0.35, 0, 1, 0);
      b.box('wood', cx - 0.3, 1.25, 0, cx + 0.3, 1.75, 0.035, { faces: 'xXyYZ', sub: 0 });
      b.color(lat).props(0.35, 0, 1, glow > 0.3 ? 0 : 0.7).exts(0.06, 0.4, 0.03, glow);
      b.quad('lattice', V3(cx - 0.27, 1.28, 0.04), V3(cx + 0.27, 1.28, 0.04), V3(cx + 0.27, 1.72, 0.04), V3(cx - 0.27, 1.72, 0.04), { sub: 0 });
      b.exts();
    }
  };

  const door = (x0: number, x1: number, wide: boolean) => {
    const zr = -0.22;
    const xc = (x0 + x1) / 2;
    const glow = s.role === 'tea' ? 0.95 : glowOf(0.9);
    b.color(PAL.granite, 0.8).props(0.6, 0, 1, 0.2).exts();
    b.box('stone', x0, -0.2, zr, x1, 0.035, 0.06, { faces: 'YZ', sub: 1.2 });
    if (near) b.box('stone', x0 + 0.12, -0.25, 0.08, x1 - 0.12, 0.11, 0.52, { faces: 'YZxX', sub: 1.2 });
    b.color(wood, 0.9).props(0.35, 0, 0.75, 0);
    b.quad('wood', V3(x0, 0, 0), V3(x0, 0, zr), V3(x0, yL, zr), V3(x0, yL, 0), { swap: true });
    b.quad('wood', V3(x1, 0, zr), V3(x1, 0, 0), V3(x1, yL, 0), V3(x1, yL, zr), { swap: true });
    b.quad('wood', V3(x0, yL, zr), V3(x1, yL, zr), V3(x1, yL, 0), V3(x0, yL, 0), { ao: [0.5, 0.5, 0.7, 0.7] });
    // sliding lattice leaves
    b.color(wood, 0.9).props(0.35, 0, 0.8, 0.2).exts(0.9, 0, 0, 0);
    b.quad('wood', V3(x0, 0.035, zr), V3(x1, 0.035, zr), V3(x1, 0.62, zr), V3(x0, 0.62, zr), { swap: true, ao: [0.6, 0.6, 0.9, 0.9] });
    b.exts();
    b.color(lat).props(0.35, 0, 0.85, 0).exts(0.052, 0.42, 0.028, glow);
    b.quad('lattice', V3(x0, 0.62, zr + 0.005), V3(x1, 0.62, zr + 0.005), V3(x1, yL - 0.02, zr + 0.005), V3(x0, yL - 0.02, zr + 0.005));
    b.exts();
    b.color(wood).props(0.35, 0, 0.9, 0);
    const stiles = wide ? [x0 + 0.02, xc - (x1 - x0) / 4, xc, xc + (x1 - x0) / 4, x1 - 0.02] : [x0 + 0.02, xc, x1 - 0.02];
    for (const sx of stiles) b.box('wood', sx - 0.022, 0.035, zr, sx + 0.022, yL, zr + 0.03, { faces: 'xXZ', sub: 0 });
    b.box('wood', x0, 0.6, zr, x1, 0.65, zr + 0.032, { faces: 'yYZ', sub: 0, grain: 'x' });
    if (glow > 0.2) b.lamp(xc, 1.3, 0.6, WARM, 0.5 * glow, 4.2, 0.3);
    anchors.door = W(xc, 1.45, 0.1);

    // noren + lantern
    const hasNoren = s.role === 'tea' || s.role === 'inn' || r() > 0.45;
    if (hasNoren) {
      const cell = s.role === 'tea' ? 'noren-cha' : pick(['noren-maru', 'noren-cha', 'noren-furin', 'noren-kanmi']);
      const nw = x1 - x0 - 0.1;
      b.at(xc, yL - 0.05, 0.0, () => noren(b, atlas, cell, nw, s.role === 'tea' ? 0.95 : 0.72, wide ? 4 : 3, { seed: s.seed }));
    }
    if (s.role === 'tea' || s.role === 'inn' || (near && r() < 0.35 + s.lit * 0.5)) {
      const side = xc < 0 ? 1 : -1;
      const lx = side > 0 ? x1 + 0.22 : x0 - 0.22;
      const cell = s.role === 'tea' ? 'lan-cha' : s.role === 'inn' ? 'lan-yado' : pick(['lan-plain', 'lan-kyo', 'lan-yasaka', 'lan-plain']);
      const big = s.role === 'tea' || s.role === 'inn';
      // bracket arm
      b.color(wood).props(0.35, 0, 1, 0).exts();
      b.box('wood', lx - 0.02, yL + 0.08, 0.0, lx + 0.02, yL + 0.12, 0.5, { sub: 0, grain: 'z' });
      const c = chochin(b, atlas, lx, yL + 0.02, 0.42, { cell, r: big ? 0.17 : 0.14, h: big ? 0.46 : 0.36, lamp: big ? 2.1 : 1.4, cord: 0.07, emit: big ? 3.4 : 3.0 });
      anchors.lantern = c;
    }
  };

  const shop = (x0: number, x1: number) => {
    const dz = 2.4;
    const yC = 2.5;
    const xc = (x0 + x1) / 2;
    const sw = x1 - x0;
    const wallC = pick([PAL.plasterOchre, PAL.plasterWhite, lin('#b89a6a')]);
    // floor: earth-floor strip then raised boards
    b.color(PAL.stoneDark).props(0.4, 0, 1, 0).exts();
    b.quad('stone', V3(x0, 0.012, 0.05), V3(x1, 0.012, 0.05), V3(x1, 0.012, -0.8), V3(x0, 0.012, -0.8));
    b.color(PAL.woodWarm).props(0.5, 0, 1, 0);
    b.box('wood', x0, 0, -dz, x1, 0.32, -0.8, { faces: 'YZ', grain: 'x' });
    // walls, ceiling
    b.color(wallC).props(0.1, 0, 1, 0);
    b.quad('plaster', V3(x0, 0, 0), V3(x0, 0, -dz), V3(x0, yC, -dz), V3(x0, yC, 0));
    b.quad('plaster', V3(x1, 0, -dz), V3(x1, 0, 0), V3(x1, yC, 0), V3(x1, yC, -dz));
    b.quad('plaster', V3(x0, 0.32, -dz), V3(x1, 0.32, -dz), V3(x1, yC, -dz), V3(x0, yC, -dz));
    b.color(wood, 0.8).props(0.2, 0, 0.8, 0.45).exts(0.82, 0, 0, 0);
    b.quad('wood', V3(x0, yC, -dz), V3(x1, yC, -dz), V3(x1, yC, 0), V3(x0, yC, 0));
    b.exts().props(0.35, 0, 1, 0);
    // header between lintel and ceiling inside
    b.color(wood);
    b.quad('wood', V3(x1, yL, -0.06), V3(x0, yL, -0.06), V3(x0, yC, -0.06), V3(x1, yC, -0.06));
    // shelves with wares
    const items = lin('#000');
    for (let k = 0; k < 3; k++) {
      const y = 0.95 + k * 0.45;
      b.color(PAL.woodMid).props(0.4, 0, 1, 0);
      b.box('wood', x0 + 0.1, y, -dz + 0.02, x1 - 0.1, y + 0.03, -dz + 0.32, { faces: 'yYZ', grain: 'x' });
      if (!near) continue;
      for (let x = x0 + 0.22; x < x1 - 0.2; x += R(0.16, 0.3)) {
        const kind = r();
        const hh = R(0.1, 0.26);
        items.copy(pick([lin('#b9a888'), lin('#7c2e20'), lin('#31455c'), lin('#d9d2c2'), lin('#5d6b3c'), lin('#3a2a20'), lin('#c79a4a')]));
        b.color(items).props(0.5, 0, 1, 0);
        if (kind < 0.5) b.cbox('matte', x, y + 0.03 + hh / 2, -dz + 0.17, R(0.08, 0.16), hh, R(0.08, 0.18), { sub: 0, faces: 'xXYZ' });
        else {
          b.push().translate(x, y + 0.03, -dz + 0.17);
          b.lathe('matte', [[0.035, 0], [0.06, hh * 0.35], [0.05, hh * 0.8], [0.025, hh]], 6);
          b.pop();
        }
      }
    }
    // counter / display
    if (s.role === 'sweets') {
      // dango counter: low case at the front with trays, a griddle with steam at one end
      b.color(PAL.woodWarm).props(0.5, 0, 1, 0);
      b.box('wood', x0 + 0.15, 0, -0.75, x1 - 0.5, 0.86, -0.2, { faces: 'xXYZz', grain: 'x' });
      b.color(lin('#22201e')).props(0.6, 0, 1, 0);
      b.box('matte', x1 - 1.25, 0.86, -0.7, x1 - 0.55, 0.93, -0.25, { sub: 0 });
      anchors.steam = W(x1 - 0.9, 0.98, -0.47);
      // skewers of dango on trays
      for (let i = 0; i < 4 && near; i++) {
        const tx = x0 + 0.4 + i * 0.36;
        if (tx > x1 - 1.4) break;
        b.color(lin('#2a1c14')).props(0.6, 0, 1, 0);
        b.box('matte', tx - 0.14, 0.86, -0.62, tx + 0.14, 0.875, -0.32, { sub: 0 });
        for (let k = 0; k < 4; k++) {
          for (let j = 0; j < 3; j++) {
            b.color(j === 1 ? lin('#e9e2d0') : j === 0 ? lin('#c9a25a') : lin('#b8824a')).props(0.8, 0, 1, 0);
            b.ball('matte', tx - 0.09 + k * 0.06, 0.9, -0.55 + j * 0.045, 0.02, 0.02, 0.02, 5, 3);
          }
        }
      }
      // paper lamp over the counter
      b.color(PAL.paper).props(0, 3.6, 1, 0).exts(0.1, 0, 0.6, 0);
      b.ball('paper', xc, 1.95, -0.6, 0.13, 0.11, 0.13, 8, 5);
      b.exts();
    } else {
      b.color(PAL.woodWarm).props(0.5, 0, 1, 0);
      b.box('wood', x0 + 0.2, 0, -0.7, xc - 0.25, 0.7, -0.15, { faces: 'xXYZ', grain: 'x' });
      b.box('wood', xc + 0.25, 0, -0.7, x1 - 0.2, 0.7, -0.15, { faces: 'xXYZ', grain: 'x' });
      if (near)
        for (let x = x0 + 0.3; x < x1 - 0.3; x += R(0.14, 0.24)) {
          if (Math.abs(x - xc) < 0.3) continue;
          items.copy(pick([lin('#b9a888'), lin('#7c2e20'), lin('#31455c'), lin('#d9d2c2'), lin('#5d6b3c'), lin('#c79a4a')]));
          b.color(items).props(0.5, 0, 1, 0);
          b.cbox('matte', x, 0.7 + 0.05, R(-0.6, -0.25), R(0.07, 0.13), R(0.06, 0.16), R(0.07, 0.13), { sub: 0, faces: 'xXYZ' });
        }
      b.color(PAL.paper).props(0, 3.4, 1, 0).exts(0.1, 0, 0.6, 0);
      b.ball('paper', xc, 2.0, -1.0, 0.14, 0.12, 0.14, 8, 5);
      b.exts();
    }
    b.color(PAL.black).props(0.3, 0, 1, 0);
    b.tube('matte', V3(xc, s.role === 'sweets' ? 2.06 : 2.12, s.role === 'sweets' ? -0.6 : -1.0), V3(xc, yC, s.role === 'sweets' ? -0.6 : -1.0), 0.004, 0.004, 3);
    // light: interior (boxed) + spill onto the lane
    const box = new THREE.Box3(V3(x0 - 0.02, -0.05, -dz - 0.05), V3(x1 + 0.02, yC + 0.05, 0.12));
    b.lamp(xc, 1.85, -0.9, WARM_SOFT, 2.7, 6.5, 0.8, box);
    b.lamp(xc - sw * 0.25, 1.3, 0.85, WARM, 0.75, 5.5, 0.3);
    b.lamp(xc + sw * 0.25, 1.3, 0.85, WARM, 0.75, 5.5, 0.3);
    // short noren across the head of the opening
    const cell = s.role === 'furin' ? 'noren-long-a' : s.role === 'sweets' ? 'noren-long-b' : pick(['noren-long-a', 'noren-long-b']);
    b.at(xc, yL - 0.02, 0.03, () => noren(b, atlas, cell, sw - 0.06, 0.34, Math.max(3, Math.round(sw / 0.7)), { seed: s.seed + 3, lit: 0.9 }));
    anchors.shop = W(xc, 1.3, 0.2);
    anchors.shopL = W(x0, 0, 0.3);
    anchors.shopR = W(x1, 0, 0.3);
    // bench with vermilion felt out front (sweets / tea)
    if (near && (s.role === 'sweets' || r() > 0.6)) {
      b.at(x0 + 0.9, 0, 0.85, () => shogiBench(b, 1.4, true));
      anchors.bench = W(x0 + 0.9, 0.45, 0.85);
    }
  };

  // lay out segments
  let xi = -hw;
  post(-hw + 0.06);
  for (const sg of segs) {
    const x0 = xi + 0.06;
    const x1 = xi + sg.n * mod - 0.06;
    if (sg.type === 'koshi') koshi(x0, x1);
    else if (sg.type === 'door') door(x0, x1, sg.n > 1);
    else if (sg.type === 'shop') shop(x0, x1);
    else wall(x0, x1);
    xi += sg.n * mod;
    post(Math.min(xi, hw - 0.06));
  }

  // lintel beam + transom band up to the pent roof
  b.color(wood).props(0.35, 0, 0.8, 0).exts();
  b.box('wood', -hw, yL, -0.05, hw, yL + 0.15, 0.045, { faces: 'yZ', grain: 'x' });
  b.color(plaster, 0.9).props(0.1, 0, 0.55, 0);
  b.quad('plaster', V3(-hw, yL + 0.15, 0), V3(hw, yL + 0.15, 0), V3(hw, yA, 0), V3(-hw, yA, 0), { ao: [1, 1, 0.6, 0.6], uvo: [r() * 9, 3] });

  // ---------------------------------------------------------------- pent roof (hisashi)
  const a1 = Math.atan2(yA - yE1, proj1);
  const L1 = Math.hypot(proj1, yA - yE1);
  b.push().translate(0, yA, 0).rotateX(a1);
  tileField(b, -hw - 0.06, hw + 0.06, L1, { color: tileC });
  eaveUnderside(b, -hw - 0.04, hw + 0.04, 0, L1, wood, { rafters: near, ao: 0.5 });
  const hisashi: [THREE.Vector3, THREE.Vector3] = [W(-hw, 0, L1), W(hw, 0, L1)];
  b.pop();
  // little ridge strip where the pent roof meets the wall
  b.color(tileC, 0.9).props(0.8, 0, 1, 0).exts();
  b.box('tile', -hw - 0.06, yA - 0.02, 0, hw + 0.06, yA + 0.07, 0.1, { faces: 'YZxX', sub: 0 });

  // ---------------------------------------------------------------- second floor
  const y0 = yA + 0.07;
  const upper = s.role === 'plain' ? 0 : Math.floor(r() * 3);
  const hasSudare = r() > 0.55;
  if (upper === 0) {
    // mushiko-mado in plaster
    const mw = Math.min(w - 1.2, R(1.6, 3.2));
    const mh = Math.min(R(0.6, 0.85), yWall - y0 - 0.5);
    const two = w > 6.6 && r() > 0.4;
    const centers = two ? [-w * 0.24, w * 0.24] : [R(-0.3, 0.3)];
    const ww = two ? Math.min(mw, w * 0.34) : mw;
    const my0 = y0 + (yWall - y0 - mh) * 0.42;
    // wall with openings: columns
    const cuts: [number, number][] = centers.map((c) => [c - ww / 2, c + ww / 2]);
    b.color(plaster).props(0.2, 0, 1, 0).exts();
    let x = -hw;
    const uo: [number, number] = [r() * 30, r() * 30];
    for (const [c0, c1] of cuts) {
      b.quad('plaster', V3(x, y0, 0), V3(c0, y0, 0), V3(c0, yWall, 0), V3(x, yWall, 0), { ao: [0.95, 0.95, 0.6, 0.6], uvo: uo });
      b.quad('plaster', V3(c0, y0, 0), V3(c1, y0, 0), V3(c1, my0, 0), V3(c0, my0, 0), { ao: [0.95, 0.95, 0.9, 0.9], uvo: uo });
      b.quad('plaster', V3(c0, my0 + mh, 0), V3(c1, my0 + mh, 0), V3(c1, yWall, 0), V3(c0, yWall, 0), { ao: [0.85, 0.85, 0.6, 0.6], uvo: uo });
      x = c1;
    }
    b.quad('plaster', V3(x, y0, 0), V3(hw, y0, 0), V3(hw, yWall, 0), V3(x, yWall, 0), { ao: [0.95, 0.95, 0.6, 0.6], uvo: uo });
    for (const [c0, c1] of cuts) {
      const glow = glowOf(0.45);
      b.color(plaster, 0.92).props(0.2, 0, 0.9, glow > 0.3 ? 0 : 1).exts(0.105, 0.6, 0.085, glow * 0.8);
      b.quad('lattice', V3(c0, my0, -0.01), V3(c1, my0, -0.01), V3(c1, my0 + mh, -0.01), V3(c0, my0 + mh, -0.01), { sub: 0 });
      b.exts();
    }
  } else {
    // timber frame with lattice windows (and sometimes sudare blinds)
    const nw = Math.max(2, Math.round(w / 1.9));
    const pw = w / nw;
    const sill = y0 + R(0.28, 0.4);
    const head = Math.min(yWall - 0.22, sill + R(0.95, 1.2));
    b.color(upper === 1 ? plaster : wood, upper === 1 ? 1 : 0.85)
      .props(0.2, 0, 1, upper === 1 ? 0 : 0.16)
      .exts(upper === 1 ? 0 : 0.93, 0, 0, 0);
    const k = upper === 1 ? 'plaster' : 'wood';
    b.quad(k, V3(-hw, y0, 0), V3(hw, y0, 0), V3(hw, sill, 0), V3(-hw, sill, 0), { uvo: [r() * 9, 0], swap: upper !== 1 });
    b.quad(k, V3(-hw, head, 0), V3(hw, head, 0), V3(hw, yWall, 0), V3(-hw, yWall, 0), { ao: [0.8, 0.8, 0.55, 0.55], uvo: [r() * 9, 5], swap: upper !== 1 });
    b.exts().props(0.35, 0, 1, 0);
    b.color(wood);
    b.box('wood', -hw, sill - 0.03, 0, hw, sill + 0.03, 0.06, { faces: 'yYZ', grain: 'x' });
    b.box('wood', -hw, head - 0.03, 0, hw, head + 0.04, 0.05, { faces: 'yZ', grain: 'x' });
    for (let i = 0; i <= nw; i++) {
      const px = Math.max(-hw + 0.06, Math.min(hw - 0.06, -hw + i * pw));
      b.color(wood).props(0.35, 0, 1, 0).exts();
      b.box('wood', px - 0.055, y0, -0.02, px + 0.055, yWall, 0.04, { faces: 'xXZ', ao: [1, 0.6], sub: 1.5 });
    }
    for (let i = 0; i < nw; i++) {
      const xa = -hw + i * pw + 0.055;
      const xb = -hw + (i + 1) * pw - 0.055;
      const glow = glowOf(0.5);
      const paperWin = r() > 0.6;
      if (paperWin) {
        b.color(PAL.paper, 0.9).props(0, glow * 1.6, 0.9, 0).exts(0.03, 0, 0, 1);
        b.quad('paper', V3(xa, sill + 0.03, 0.005), V3(xb, sill + 0.03, 0.005), V3(xb, head - 0.03, 0.005), V3(xa, head - 0.03, 0.005), { sub: 0 });
      } else {
        b.color(lat).props(0.35, 0, 0.9, glow > 0.3 ? 0 : 0.8).exts(0.062, 0.42, 0.04, glow * 0.9);
        b.quad('lattice', V3(xa, sill + 0.03, 0.012), V3(xb, sill + 0.03, 0.012), V3(xb, head - 0.03, 0.012), V3(xa, head - 0.03, 0.012), { sub: 0 });
      }
      b.exts();
      if (glow > 0.3) b.lamp((xa + xb) / 2, (sill + head) / 2, 0.7, WARM, 0.3 * glow, 3.5, 0.3);
      if (hasSudare && r() > 0.35) {
        // bamboo blind hanging outside
        const sh = (head - sill) * R(0.55, 1.0);
        b.color(PAL.bamboo, 0.75).props(0.3, 0, 0.95, 0).exts(0.011, 0, 1, 0);
        b.quad('bamboo', V3(xa + 0.02, head - sh, 0.075), V3(xb - 0.02, head - sh, 0.075), V3(xb - 0.02, head + 0.02, 0.06), V3(xa + 0.02, head + 0.02, 0.06), { sub: 0, swap: true });
        b.exts();
      }
    }
    // handrail on some
    if (near && r() > 0.5) {
      b.color(wood).props(0.35, 0, 1, 0);
      b.box('wood', -hw + 0.1, sill + 0.34, 0.1, hw - 0.1, sill + 0.38, 0.14, { sub: 2, grain: 'x' });
      for (let x = -hw + 0.12; x < hw - 0.1; x += 0.9) b.box('wood', x - 0.015, sill, 0.1, x + 0.015, sill + 0.34, 0.13, { sub: 0, faces: 'xXZ' });
    }
  }

  // ---------------------------------------------------------------- main roof
  const a2 = Math.atan(pitch);
  const Ls = (over - ridgeZ) / Math.cos(a2);
  b.push().translate(0, yRidge, ridgeZ).rotateX(a2);
  tileField(b, -hw - 0.14, hw + 0.14, Ls, { color: tileC });
  const zEave0 = Ls - (over + 0.02) / Math.cos(a2);
  eaveUnderside(b, -hw - 0.12, hw + 0.12, zEave0, Ls, wood, { rafters: near, ao: 0.45 });
  const eave: [THREE.Vector3, THREE.Vector3] = [W(-hw, 0, Ls), W(hw, 0, Ls)];
  // verge boards at the gable ends
  b.color(wood, 0.8).props(0.3, 0, 1, 0).exts();
  for (const sx of [-1, 1]) {
    const x = sx * (hw + 0.14);
    b.box('wood', x - 0.02, -0.14, 0, x + 0.02, 0.0, Ls, { sub: 0, grain: 'z', faces: sx > 0 ? 'Xy' : 'xy' });
    b.color(tileC, 0.85).props(0.8, 0, 1, 0);
    b.box('tile', x - 0.07, 0.0, 0, x + 0.07, 0.07, Ls, { sub: 0, faces: 'xXYZ' });
    b.color(wood, 0.8).props(0.3, 0, 1, 0);
  }
  b.pop();
  // back slope (rarely seen): flat
  b.push().translate(0, yRidge, ridgeZ).rotateY(Math.PI).rotateX(a2);
  tileField(b, -hw - 0.14, hw + 0.14, (d + ridgeZ + 0.4) / Math.cos(a2), { color: tileC, flat: true });
  b.pop();
  // ridge + onigawara
  b.color(tileC, 0.85).props(0.9, 0, 1, 0).exts();
  b.box('tile', -hw - 0.1, yRidge - 0.02, ridgeZ - 0.1, hw + 0.1, yRidge + 0.2, ridgeZ + 0.1, { faces: 'xXzZ', sub: 0 });
  b.tube('tile', V3(-hw - 0.12, yRidge + 0.2, ridgeZ), V3(hw + 0.12, yRidge + 0.2, ridgeZ), 0.085, 0.085, 6, true, Math.PI, 0);
  for (const sx of [-1, 1]) {
    b.box('tile', sx * (hw + 0.1) - 0.05, yRidge - 0.1, ridgeZ - 0.17, sx * (hw + 0.1) + 0.05, yRidge + 0.36, ridgeZ + 0.17, { sub: 0 });
  }

  // ---------------------------------------------------------------- gables / sides / back
  const yBack = yRidge - pitch * (d + ridgeZ) - 0.1;
  for (const sx of [-1, 1]) {
    const x = sx * hw;
    const open = sx < 0 ? s.openL : s.openR;
    const pts = [V3(x, 2.6, 0), V3(x, 2.6, -d), V3(x, yBack, -d), V3(x, yRidge - 0.12, ridgeZ), V3(x, yWall, 0)];
    const low = [V3(x, -s.drop - 0.3, 0), V3(x, -s.drop - 0.3, -d), V3(x, 2.6, -d), V3(x, 2.6, 0)];
    if (sx < 0) {
      pts.reverse();
      low.reverse();
    }
    b.color(plaster, 0.95).props(0.15, 0, open ? 0.85 : 0.7, 0).exts();
    b.poly('plaster', pts);
    // charred-cedar plank skirt
    b.color(wood, 0.7).props(0.3, 0, open ? 0.8 : 0.6, 0.18).exts(0.93, 0, 0, 0);
    if (sx > 0) b.quad('wood', low[0], low[1], low[2], low[3], { swap: true, sub: open ? 1.2 : 3 });
    else b.quad('wood', low[3], low[0], low[1], low[2], { swap: true, sub: open ? 1.2 : 3 });
    b.exts();
  }
  b.color(plaster, 0.6).props(0.1, 0, 0.7, 0);
  b.quad('plaster', V3(hw, -s.drop - 0.3, -d), V3(-hw, -s.drop - 0.3, -d), V3(-hw, yBack, -d), V3(hw, yBack, -d), { sub: 4 });

  // ---------------------------------------------------------------- gutter, downpipe, rain chain
  if (near) {
    b.color(PAL.copper).props(0.8, 0, 1, 0).exts();
    const gy = yEave - 0.09;
    const gz = over + 0.07;
    b.tube('matte', V3(-hw - 0.1, gy, gz), V3(hw + 0.1, gy - 0.03, gz), 0.05, 0.05, 6, false, Math.PI, Math.PI * 0.5);
    const px = hw - 0.12;
    if (r() > 0.4) {
      b.tube('matte', V3(px, gy - 0.03, gz), V3(px, gy - 0.3, gz - 0.2), 0.026, 0.026, 5);
      b.tube('matte', V3(px, gy - 0.3, gz - 0.2), V3(px, yA + 0.5, 0.07), 0.026, 0.026, 5);
      b.tube('matte', V3(px, yA + 0.5, 0.07), V3(px, yA + 0.12, 0.09), 0.026, 0.026, 5);
    } else {
      // kusari-doi: chain of little cups down to the pent roof
      for (let y = gy - 0.06; y > yE1 + 0.75; y -= 0.11) b.tube('matte', V3(px, y, gz), V3(px, y - 0.07, gz), 0.03, 0.014, 5);
    }
  }

  // ---------------------------------------------------------------- signage
  if (near && s.role !== 'plain' && s.role !== 'house') {
    const cell = { shop: pick(['sign-soba', 'sign-cha']), sweets: 'sign-dango', furin: 'sign-furin', tea: 'sign-cha', inn: 'sign-soba' }[s.role as 'shop'] ?? 'sign-cha';
    const sx = r() > 0.5 ? hw - 0.35 : -hw + 0.35;
    b.color(wood).props(0.3, 0, 1, 0).exts();
    b.box('wood', sx - 0.02, yE1 - 0.02, proj1 - 0.25, sx + 0.02, yE1 + 0.03, proj1 + 0.28, { sub: 0, grain: 'z' });
    b.push().translate(sx, yE1 - 0.52, proj1 + 0.16).rotateY(Math.PI / 2);
    signBoard(b, atlas, cell, 0.24, 0.82);
    b.pop();
    anchors.sign = W(sx, yE1 - 0.5, proj1 + 0.16);
  }
  if (near && (s.role === 'sweets' || s.role === 'tea' || (s.role === 'shop' && r() > 0.4))) {
    const ax = s.role === 'tea' ? (anchors.door ? 0 : 0) : 0;
    void ax;
    const px = r() > 0.5 ? hw - 0.5 : -hw + 0.5;
    b.at(px, 0, 1.25, () => okiAndon(b, atlas, s.role === 'tea' ? 'andon-cha' : 'andon-kanmi', { lamp: 1.0 }), R(-0.3, 0.3));
    anchors.andon = W(px, 0.5, 1.25);
  }

  anchors.center = W(0, 1.5, 0.2);
  anchors.under = W(0, yE1 - 0.05, proj1 - 0.12);
  anchors.underL = W(-hw + 0.3, yE1 - 0.05, proj1 - 0.12);
  anchors.underR = W(hw - 0.3, yE1 - 0.05, proj1 - 0.12);
  anchors.frontL = W(-hw + 0.4, 0, 0.5);
  anchors.frontR = W(hw - 0.4, 0, 0.5);
  return { anchors, eave, hisashi, ridgeY: yRidge };
}

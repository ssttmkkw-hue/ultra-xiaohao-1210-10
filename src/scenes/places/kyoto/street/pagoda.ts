import * as THREE from 'three';
import { Builder, V3, lin } from '../shared/builder';
import { PAL } from '../shared/props';

/**
 * Yasaka Pagoda (Hōkan-ji gojū-no-tō), ≈ 46 m to the tip of the finial.
 * Five diminishing storeys; each roof is a square hipped surface with the gentle concave
 * "sori" profile and upturned corners, a dark bracket zone beneath, balustrades on the upper
 * storeys, and a bronze sōrin (nine rings, water-flame, jewel) on top.
 *
 * Built at the origin (ground = y 0, centred on x/z); the caller positions it with the
 * builder transform. Returns useful heights.
 */
export function buildPagoda(b: Builder) {
  const wood = lin('#2a1e18');
  const woodDeep = lin('#1b1411');
  const plaster = lin('#cfc5b2');
  const tile = lin('#474a50');
  const bronze = lin('#2f3a34');

  const bodyHalf = [3.1, 2.76, 2.46, 2.18, 1.94];
  const bodyH = [5.0, 3.7, 3.5, 3.35, 3.25];
  const rise = [1.9, 1.8, 1.7, 1.65, 3.3];
  const eaveHalf = [6.7, 6.2, 5.72, 5.28, 4.9];
  const base = 1.0;

  // ---- stone podium and steps
  b.color(PAL.granite, 0.7).props(0.5, 0, 1, 0.3).exts();
  b.box('stone', -4.6, 0, -4.6, 4.6, base, 4.6, { faces: 'xXzZY', sub: 3, ao: [0.7, 1] });
  b.box('stone', -1.2, 0, 4.6, 1.2, base * 0.66, 5.1, { faces: 'xXZY', sub: 0 });
  b.box('stone', -1.2, 0, 5.1, 1.2, base * 0.33, 5.6, { faces: 'xXZY', sub: 0 });

  const sori = (t: number) => 0.52 * t + 0.48 * (1 - (1 - t) * (1 - t));

  let floorY = base;
  let apexY = 0;
  const eaveYs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const bh = bodyHalf[i];
    const H = bodyH[i];
    const yE = floorY + H; // eave edge height
    const eh = eaveHalf[i];
    const inner = i < 4 ? bodyHalf[i + 1] + 0.75 : 0.45;
    const yTop = yE + rise[i];
    const lift = eh * 0.105;
    eaveYs.push(yE);
    const brH = Math.min(1.25, H * 0.3); // bracket zone height

    for (let k = 0; k < 4; k++) {
      b.push().rotateY((k * Math.PI) / 2);

      // ---- body wall: three bays (plaster – door – plaster) between posts
      const yw0 = floorY;
      const yw1 = yE - brH;
      const bay = (bh * 2) / 3;
      for (let j = 0; j < 3; j++) {
        const xa = -bh + j * bay;
        const xb = xa + bay;
        if (j === 1) {
          b.color(woodDeep).props(0.3, 0, 0.75, 0.3).exts(0.9, 0, 0, 0);
          b.quad('wood', V3(xa, yw0, bh), V3(xb, yw0, bh), V3(xb, yw1, bh), V3(xa, yw1, bh), { swap: true, ao: [0.9, 0.9, 0.55, 0.55], sub: 2 });
          b.exts();
        } else {
          b.color(wood).props(0.3, 0, 0.8, 0).exts();
          b.quad('wood', V3(xa, yw0, bh), V3(xb, yw0, bh), V3(xb, yw0 + (yw1 - yw0) * 0.3, bh), V3(xa, yw0 + (yw1 - yw0) * 0.3, bh), { sub: 2 });
          b.color(plaster).props(0.1, 0, 0.8, 0);
          b.quad('plaster', V3(xa + 0.12, yw0 + (yw1 - yw0) * 0.3, bh), V3(xb - 0.12, yw0 + (yw1 - yw0) * 0.3, bh), V3(xb - 0.12, yw1, bh), V3(xa + 0.12, yw1, bh), {
            ao: [0.95, 0.95, 0.5, 0.5],
            sub: 2,
          });
        }
      }
      // posts and tie beams
      b.color(wood).props(0.3, 0, 0.85, 0).exts();
      for (let j = 0; j <= 3; j++) {
        const px = -bh + j * bay;
        b.box('wood', px - 0.14, yw0, bh - 0.05, px + 0.14, yw1, bh + 0.07, { faces: 'xXZ', sub: 2.5, ao: [1, 0.6] });
      }
      b.box('wood', -bh - 0.1, yw0 + (yw1 - yw0) * 0.3 - 0.1, bh, bh + 0.1, yw0 + (yw1 - yw0) * 0.3 + 0.1, bh + 0.09, { faces: 'yYZ', sub: 3, grain: 'x' });
      b.box('wood', -bh - 0.1, yw1 - 0.22, bh, bh + 0.1, yw1, bh + 0.1, { faces: 'yZ', sub: 3, grain: 'x' });

      // ---- bracket zone: three corbelled tiers stepping out under the eave
      for (let t = 0; t < 3; t++) {
        const y0 = yw1 + (brH * t) / 3;
        const y1 = yw1 + (brH * (t + 1)) / 3;
        const o = bh + 0.12 + t * 0.42;
        b.color(woodDeep, 1.1 - t * 0.12).props(0.25, 0, 0.62 - t * 0.1, 0.46).exts(0.5, 0, 0, 0);
        b.quad('wood', V3(-o, y0, o), V3(o, y0, o), V3(o, y1, o), V3(-o, y1, o), { sub: 3, swap: true });
        b.exts();
        b.color(woodDeep, 0.8).props(0.2, 0, 0.45, 0);
        b.quad('wood', V3(-o, y0, o - 0.42), V3(o, y0, o - 0.42), V3(o, y0, o), V3(-o, y0, o), { sub: 3 });
      }

      // ---- roof: top surface
      const P = (sx: number, t: number, out: THREE.Vector3) => {
        const half = inner + (eh - inner) * t;
        const up = lift * Math.pow(Math.abs(sx), 3.2) * t * t;
        out.set(sx * half, yTop - rise[i] * sori(t) + up, half);
      };
      b.color(tile).props(0.9, 0, 1, 0.3).exts();
      b.surface('tile', 16, 7, (s, t, out) => P(s * 2 - 1, t, out), {
        uv: (s, t) => {
          const half = inner + (eh - inner) * t;
          return [(s * 2 - 1) * half, t * (eh - inner) * 1.15];
        },
        flipN: true,
      });
      b.props(0.9, 0, 1, 0);
      // eave edge (tile course + fascia)
      const thick = 0.34;
      b.color(tile, 0.75).props(0.6, 0, 0.9, 0);
      b.surface(
        'tile',
        16,
        1,
        (s, t, out) => {
          P(s * 2 - 1, 1, out);
          out.y -= t * 0.12;
          out.z += 0.0;
        },
        { uv: (s, t) => [s * eh * 2, t * 0.12], flipN: true },
      );
      b.color(wood, 1.15).props(0.3, 0, 0.9, 0.24).exts(0.5, 0, 0, 0);
      b.surface(
        'wood',
        16,
        1,
        (s, t, out) => {
          P(s * 2 - 1, 1, out);
          out.y -= 0.12 + t * (thick - 0.12);
          const k = 1 - t * 0.035;
          out.x *= k;
          out.z *= k;
        },
        { uv: (s, t) => [t * 0.2, s * eh * 2], flipN: true },
      );
      // underside: rafters running out from the body
      const uin = bh + 0.12 + 2 * 0.42;
      b.color(wood, 0.95).props(0.2, 0, 0.6, 0.26).exts(0.5, 0, 0, 0);
      b.surface(
        'wood',
        16,
        3,
        (s, t, out) => {
          const sx = s * 2 - 1;
          const half = uin + (eh * 0.965 - uin) * t;
          const tt = (half - inner) / (eh - inner);
          const up = lift * Math.pow(Math.abs(sx), 3.2) * tt * tt;
          out.set(sx * half, yE - thick + up + (1 - t) * 0.1, half);
        },
        {
          uv: (s, t) => {
            const half = uin + (eh - uin) * t;
            return [t * (eh - uin), (s * 2 - 1) * half];
          },
          ao: (_s, t) => 0.55 + 0.45 * t,
        },
      );
      b.exts();

      // ---- hip ridge along the corner (shared between sides; drawn once per side at s = +1)
      b.color(tile, 0.8).props(0.9, 0, 1, 0);
      const pa = new THREE.Vector3();
      const pb = new THREE.Vector3();
      const n = 6;
      for (let j = 0; j < n; j++) {
        P(1, j / n, pa);
        P(1, (j + 1) / n, pb);
        pa.y += 0.08;
        pb.y += 0.08;
        b.tube('tile', pa.clone(), pb.clone(), 0.17, 0.17, 5);
      }
      P(1, 1, pa);
      b.color(tile, 0.7);
      b.cbox('tile', pa.x + 0.02, pa.y + 0.22, pa.z + 0.02, 0.26, 0.46, 0.26, { sub: 0 });

      // ---- balustrade on upper storeys
      if (i > 0) {
        const o = bh + 0.72;
        b.color(wood, 1.1).props(0.3, 0, 0.9, 0).exts();
        b.box('wood', -o, floorY - 0.08, o - 0.75, o, floorY, o + 0.04, { faces: 'YZy', sub: 3, grain: 'x' });
        b.box('wood', -o, floorY + 0.72, o - 0.04, o, floorY + 0.8, o + 0.04, { sub: 3, grain: 'x', faces: 'yYzZ' });
        b.box('wood', -o, floorY + 0.38, o - 0.03, o, floorY + 0.43, o + 0.03, { sub: 3, grain: 'x', faces: 'yYzZ' });
        const np = Math.round((o * 2) / 0.95);
        for (let j = 0; j <= np; j++) {
          const px = -o + (j / np) * o * 2;
          b.box('wood', px - 0.035, floorY, o - 0.035, px + 0.035, floorY + 0.74, o + 0.035, { faces: 'xXzZ', sub: 0 });
        }
      }
      b.pop();
    }
    floorY = yTop + 0.25;
    apexY = yTop;
  }

  // ---- sōrin (finial)
  const y0 = apexY - 0.15;
  b.color(bronze).props(0.8, 0, 1, 0).exts();
  b.box('matte', -0.62, y0, -0.62, 0.62, y0 + 0.75, 0.62, { sub: 0 }); // roban (dew basin)
  b.box('matte', -0.74, y0 + 0.75, -0.74, 0.74, y0 + 0.86, 0.74, { sub: 0 });
  b.push().translate(0, y0 + 0.86, 0);
  // fukubachi (inverted bowl) + ukebana (lotus petals)
  b.lathe(
    'matte',
    [
      [0.56, 0],
      [0.54, 0.25],
      [0.42, 0.48],
      [0.2, 0.6],
      [0.34, 0.74],
      [0.5, 0.9],
      [0.2, 0.98],
      [0.1, 1.05],
    ],
    10,
  );
  // pole
  b.tube('matte', V3(0, 1.0, 0), V3(0, 13.3, 0), 0.085, 0.06, 6);
  // nine rings
  for (let i = 0; i < 9; i++) {
    const y = 1.75 + i * 0.84;
    const r = 0.82 - i * 0.038;
    b.lathe(
      'matte',
      [
        [0.09, y - 0.035],
        [r - 0.08, y - 0.05],
        [r, y - 0.07],
        [r, y + 0.07],
        [r - 0.08, y + 0.05],
        [0.09, y + 0.035],
      ],
      12,
    );
  }
  // suien (water-flame): four openwork blades
  const sy = 9.55;
  for (let k = 0; k < 4; k++) {
    b.push().rotateY((k * Math.PI) / 2);
    b.color(bronze, 1.1).props(0.8, 0, 1, 0);
    b.poly('matte2', [V3(0.07, sy, 0), V3(0.55, sy + 0.45, 0), V3(0.62, sy + 1.0, 0), V3(0.34, sy + 1.75, 0), V3(0.07, sy + 2.25, 0)]);
    b.pop();
  }
  b.ball('matte', 0, 12.25, 0, 0.24, 0.2, 0.24, 8, 5); // ryūsha
  b.lathe(
    'matte',
    [
      [0.0, 12.62],
      [0.26, 12.82],
      [0.3, 13.0],
      [0.2, 13.2],
      [0.04, 13.45],
      [0.0, 13.5],
    ],
    8,
  ); // hōju (jewel)
  b.pop();
  const tipY = y0 + 0.86 + 13.5;

  // ---- uplights (warm, come on with the lanterns)
  for (const [x, z] of [
    [9, 9],
    [-9, 9],
    [9, -9],
    [-9, -9],
  ]) {
    b.lamp(x, 0.6, z, new THREE.Color(1.0, 0.72, 0.42), 5.0, 46, 0.5);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.78;
    b.lamp(Math.cos(a) * 7.5, eaveYs[2] - 3.0, Math.sin(a) * 7.5, new THREE.Color(1.0, 0.72, 0.42), 1.6, 22, 0.6);
  }

  return { tipY, eaveYs, apexY };
}

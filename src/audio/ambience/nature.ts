/**
 * Outdoor ambiences: alpine meadow, lake shore, ocean surf, waterfall,
 * arctic night and the near-silent "space" bed of the globe.
 */
import { curve, hump, lerp, mtof, tgt, type Layer } from '../core';
import { BELLS, bell, noiseHit, phrase, swell, thump, type Syl } from '../synth';
import { bed, bird, birds, creak, loopBed, tex, wind } from './shared';

/* ───────────────────────── alpine meadow ───────────────────────── */
export function alpine(L: Layer) {
  const r = L.rng;
  wind(L, { f: [420, 1000], q: 0.5, level: [0.04, 0.2], period: 4.5, pan: -0.45 });
  wind(L, { f: [600, 1500], q: 0.5, level: [0.03, 0.18], period: 5.5, pan: 0.5 });
  const grass = bed(L, 'white', [L.bp(4200, 0.6), L.lp(7000)], 0.006);
  L.wander(grass.gain, 0.002, 0.012, 3.5, { bias: 1.8 });
  // a waterfall far across the valley
  const fall = bed(L, 'pink', [L.bp(950, 0.5), L.lp(2400)], 0.04, { pan: -0.6, hall: 0.3 });
  L.wander(fall.gain, 0.028, 0.05, 4);

  // the herd: every cow has her own bell, place and restless rhythm
  const herd = Array.from({ length: 5 }, (_, i) => ({
    f: [286, 342, 415, 497, 608][i] * r.range(0.96, 1.04),
    pan: r.range(-0.9, 0.9),
    dist: i === 0 ? 0.15 : r.range(0.25, 1),
    left: 0,
    alt: false,
  }));
  for (const cow of herd) {
    L.every(r.range(0.5, 14), (t) => {
      if (cow.left <= 0) {
        cow.left = r.int(2, 10);
        cow.pan = Math.max(-0.95, Math.min(0.95, cow.pan + r.range(-0.12, 0.12)));
        return r.range(5, 30); // grazing quietly
      }
      cow.left--;
      cow.alt = !cow.alt;
      const d = cow.dist;
      bell(L, t, {
        freq: cow.f * (cow.alt ? 1 : 0.985),
        partials: d > 0.55 ? BELLS.cow.slice(0, 4) : BELLS.cow,
        decay: r.range(0.5, 0.9),
        gain: 0.07 * (1 - 0.8 * d) * r.range(0.35, 1) * (cow.alt ? 1 : 0.7),
        spread: 6,
        out: { dry: 1 - 0.55 * d, hall: 0.12 + 0.6 * d, pan: cow.pan, lp: 6500 - 4600 * d },
      });
      return r.chance(0.3) ? r.range(0.14, 0.3) : r.range(0.35, 1.1);
    });
  }

  birds(L, ['warbler', 'thrush', 'chip', 'lark'], [3, 2, 3, 1], 5.5, 0.035, () => {
    const far = r.range(0, 1);
    return { dry: 1 - 0.6 * far, hall: 0.15 + 0.5 * far, pan: r.range(-0.95, 0.95), lp: 7000 - 3500 * far };
  });
  // a cuckoo in the woods below
  L.every(r.range(12, 30), (t) => {
    bird(L, t, 'cuckoo', 0.035, { dry: 0.35, hall: 0.9, pan: r.range(0.2, 0.7), lp: 1700 });
    return r.range(35, 90);
  });
}

/* ───────────────────────── lake shore ───────────────────────── */
export function lake(L: Layer) {
  const r = L.rng;
  wind(L, { f: [350, 820], q: 0.5, level: [0.03, 0.13], period: 5, pan: 0.35 });
  wind(L, { f: [500, 1200], q: 0.5, level: [0.02, 0.09], period: 6.5, pan: -0.5 });
  loopBed(L, tex.lap(L), [L.lp(2800)], 0.1, { pan: -0.3 });
  loopBed(L, tex.lap(L), [L.lp(2200)], 0.07, { pan: 0.4, rate: 0.83 });
  const water = bed(L, 'pink', [L.bp(1200, 0.5), L.lp(3600)], 0.018);
  L.wander(water.gain, 0.01, 0.028, 2.5);

  // wavelets
  L.every(0.8, (t) => {
    const dur = r.range(1.3, 2.5);
    const pan = r.range(-0.7, 0.7);
    swell(L, t, {
      kind: 'pink',
      dur,
      fFrom: 380,
      fPeak: r.range(1100, 2300),
      fTo: 560,
      q: 0.7,
      gain: r.range(0.04, 0.13),
      peakAt: 0.38,
      out: { dry: 1, pan, panTo: pan + r.range(-0.3, 0.3) },
    });
    if (r.chance(0.5)) {
      const syl: Syl[] = [];
      let at = dur * r.range(0.4, 0.6);
      const n = r.int(1, 3);
      for (let i = 0; i < n; i++) {
        const f = r.range(260, 540);
        const d = r.range(0.045, 0.09);
        syl.push({ at, dur: d, f0: f, f1: f * r.range(1.5, 2), amp: r.range(0.5, 1), edge: 0.2 });
        at += d + r.range(0.03, 0.14);
      }
      phrase(L, t, syl, { gain: 0.035, out: { dry: 1, room: 0.15, pan } });
    }
    return r.range(1.7, 3.9);
  });

  birds(L, ['warbler', 'chip', 'thrush', 'dove'], [3, 3, 2, 0.8], 7, 0.03, () => {
    const far = r.range(0.2, 1);
    return { dry: 1 - 0.6 * far, hall: 0.2 + 0.5 * far, pan: r.range(-0.95, 0.95), lp: 6500 - 3500 * far };
  });
  // the village church across the water, on rare occasions
  L.every(r.range(18, 40), (t) => {
    const n = r.int(3, 8);
    const f = r.pick([207.65, 233.08, 261.63]);
    for (let i = 0; i < n; i++)
      bell(L, t + i * 2.35 + r.range(-0.03, 0.03), {
        freq: f,
        partials: BELLS.church,
        decay: 4.5,
        gain: 0.035 * r.range(0.8, 1),
        attack: 0.005,
        out: { dry: 0.25, hall: 1, pan: -0.5, lp: 1900 },
      });
    return r.range(100, 220);
  });
  // jetty wood and a moored boat nudging it
  L.every(r.range(6, 14), (t) => {
    if (r.chance(0.5)) creak(L, t, r.range(0.012, 0.03), { dry: 1, room: 0.2, pan: 0.5 }, r.range(0.5, 0.8));
    else thump(L, t, { f0: 150, f1: 95, drop: 0.03, d: 0.22, gain: r.range(0.03, 0.07), out: { dry: 1, room: 0.25, pan: 0.45 } });
    return r.range(12, 36);
  });
  // a fish rises
  L.every(r.range(20, 50), (t) => {
    const pan = r.range(-0.6, 0.6);
    thump(L, t, { f0: 340, f1: 130, drop: 0.035, d: 0.16, gain: 0.04, out: { dry: 1, hall: 0.3, pan } });
    noiseHit(L, t + 0.02, { kind: 'pink', f: 1800, q: 0.8, a: 0.01, d: 0.3, gain: 0.03, out: { dry: 1, hall: 0.3, pan } });
    return r.range(40, 110);
  });
}

/* ───────────────────────── ocean surf ─────────────────────────
 * params: intensity (0..1)
 */
export function ocean(L: Layer) {
  const r = L.rng;
  let I = 0.6;
  const deep = bed(L, 'brown', [L.lp(105, 0.8)], 0.3);
  const deepW = L.gain(1);
  const far = bed(L, 'pink', [L.bp(520, 0.4), L.lp(2600), deepW], 0.1);
  L.wander(deepW.gain, 0.7, 1.25, 3);
  const w1 = wind(L, { f: [300, 800], q: 0.5, level: [0.2, 1], period: 3.5, pan: -0.5 });
  const w2 = wind(L, { f: [420, 1100], q: 0.5, level: [0.2, 1], period: 4.4, pan: 0.5 });
  const pebbles = tex.pebbles(L);

  L.param('intensity', 0.6, (v, now) => {
    I = v;
    tgt(deep.gain, 0.12 + 0.4 * v, now, 0.4);
    tgt(far.gain, 0.04 + 0.12 * v, now, 0.4);
    tgt(w1.ctl.gain, 0.03 + 0.22 * v * v, now, 0.4);
    tgt(w2.ctl.gain, 0.03 + 0.2 * v * v, now, 0.4);
  });

  // one breaker: swell build → crash → long hiss of the retreat over shingle
  const wave = (t: number, scale: number) => {
    const g = (0.3 + 0.7 * I) * scale;
    const pan0 = r.range(-0.7, 0.7);
    const pan1 = Math.max(-0.9, Math.min(0.9, pan0 + r.sign() * r.range(0.3, 0.8)));
    const build = r.range(2.6, 3.6);
    swell(L, t, { kind: 'brown', type: 'lowpass', dur: build + 1.6, fFrom: 110, fPeak: 460, fTo: 150, gain: 0.5 * g, peakAt: 0.64, out: { dry: 1, pan: pan0 * 0.5 } });
    const tc = t + build;
    const s = L.voice(tc - 0.2, 8.5);
    if (!s) return;
    // crash
    const bright = 2200 + 3600 * I * scale;
    const lp = s.lp(500, 0.6);
    const cg = s.gain(0);
    s.chain(s.noise('pink', { t0: tc - 0.2, t1: tc + 5 }), lp, cg);
    lp.frequency.setValueAtTime(450, tc - 0.2);
    lp.frequency.exponentialRampToValueAtTime(bright, tc + 0.35);
    lp.frequency.exponentialRampToValueAtTime(800, tc + 3.6);
    cg.gain.setValueAtTime(0, tc - 0.2);
    cg.gain.linearRampToValueAtTime(0.55 * g, tc + 0.3);
    cg.gain.setTargetAtTime(0, tc + 0.5, 1.1);
    const boom = s.gain(0);
    s.chain(s.noise('brown', { t0: tc - 0.2, t1: tc + 3 }), s.lp(85, 1), boom);
    boom.gain.setValueAtTime(0, tc - 0.1);
    boom.gain.linearRampToValueAtTime(0.9 * g, tc + 0.2);
    boom.gain.setTargetAtTime(0, tc + 0.3, 0.5);
    const p = s.pan(pan0);
    p.pan.setValueAtTime(pan0, tc);
    p.pan.linearRampToValueAtTime(pan1, tc + 4);
    cg.connect(p);
    boom.connect(p);
    p.connect(L.dry);
    s.send(p, L.room, 0.12);
    // retreat
    const tr = tc + 1.1;
    const dur = r.range(4.2, 6);
    const hf = s.bp(4300, 0.6);
    const hg = s.gain(0);
    s.chain(s.noise('white', { t0: tr, t1: tr + dur + 0.1 }), hf, hg);
    hf.frequency.setValueAtTime(4300, tr);
    hf.frequency.exponentialRampToValueAtTime(2400, tr + dur);
    curve(hg.gain, tr, dur, (x) => hump(x, 0.3) * 0.1 * g);
    const pg = s.gain(0);
    s.chain(s.buf(pebbles, { t0: tr, t1: tr + dur + 0.1, loop: true, rate: r.range(0.8, 1.1) }), s.hp(1800), pg);
    curve(pg.gain, tr, dur, (x) => hump(x, 0.42) * 0.16 * g);
    const p2 = s.pan(pan1);
    p2.pan.setValueAtTime(pan1, tr);
    p2.pan.linearRampToValueAtTime(pan0 * 0.4, tr + dur);
    hg.connect(p2);
    pg.connect(p2);
    p2.connect(L.dry);
  };
  L.every(0.3, (t) => {
    wave(t, r.range(0.7, 1.1));
    // sometimes a smaller wave folds in between the sets
    const period = lerp(10.5, 6.6, I) * r.range(0.85, 1.2);
    if (r.chance(0.3)) wave(t + period * r.range(0.4, 0.6), r.range(0.35, 0.55));
    return period;
  });
  // seabirds, far along the beach
  L.every(r.range(15, 40), (t) => {
    bird(L, t, 'gull', 0.03, { dry: 0.5, hall: 0.6, pan: r.range(-0.9, 0.9), lp: 2600 });
    return r.range(30, 90);
  });
}

/* ───────────────────────── waterfall ─────────────────────────
 * params: distance (0 at the foot … 1 far away)
 */
export function waterfall(L: Layer) {
  const r = L.rng;
  let D = 0.3;
  const mix = L.gain(1);
  const distLP = L.lp(12000, 0.5);
  L.chain(mix, distLP, L.dry);
  L.send(distLP, L.hall, 0.06);

  const bodyW = L.gain(1);
  bed(L, 'pink', [L.hp(90), bodyW], 0.5, { noDry: true }).connect(mix);
  L.wander(bodyW.gain, 0.82, 1.15, 0.9);
  const thW = L.gain(1);
  const thunder = bed(L, 'brown', [L.lp(170, 0.9), thW], 0.75, { noDry: true });
  thunder.connect(mix);
  L.wander(thW.gain, 0.55, 1.35, 0.5, { tc: 0.15 });
  bed(L, 'pink', [L.bp(1100, 0.4)], 0.22, { noDry: true }).connect(mix);
  for (const side of [-0.65, 0.65]) {
    const g = bed(L, 'white', [L.hp(3600), L.lp(9500, 0.5)], 0.05, { noDry: true });
    L.chain(g, L.pan(side), mix);
    L.wander(g.gain, 0.025, 0.085, 1.3);
  }

  L.param('distance', 0.3, (v, now) => {
    D = v;
    tgt(distLP.frequency, 14000 * Math.pow(0.055, v), now, 0.3);
    tgt(mix.gain, lerp(1, 0.2, Math.pow(v, 0.8)), now, 0.3);
    tgt(thunder.gain, 0.75 + 0.5 * v, now, 0.3);
  });

  // surges: heavier pulses of water hitting the pool
  L.every(r.range(1, 3), (t) => {
    swell(L, t, { kind: 'brown', type: 'lowpass', dur: r.range(1.6, 3.5), fFrom: 140, fPeak: r.range(380, 700), fTo: 160, gain: r.range(0.2, 0.45) * (1 - 0.6 * D), peakAt: 0.35, out: { dry: 1, pan: r.range(-0.3, 0.3) } });
    return r.range(2.5, 7);
  });
  // wind-blown curtains of spray
  L.every(r.range(2, 5), (t) => {
    if (D < 0.75) {
      const from = r.sign() * r.range(0.3, 0.9);
      swell(L, t, { kind: 'white', dur: r.range(2, 4.5), fFrom: 2800, fPeak: r.range(5000, 7500), fTo: 3200, q: 0.6, gain: r.range(0.03, 0.08) * (1 - D), peakAt: 0.4, out: { dry: 1, pan: from, panTo: -from * 0.5 } });
    }
    return r.range(4, 11);
  });
}

/* ───────────────────────── arctic night ───────────────────────── */
export function arcticNight(L: Layer) {
  const r = L.rng;
  wind(L, { f: [1500, 2800], q: 2.2, level: [0, 0.07], period: 6, pan: -0.45, hall: 0.6 });
  wind(L, { f: [800, 1600], q: 1.4, level: [0, 0.05], period: 8, pan: 0.5, hall: 0.6 });
  const air = bed(L, 'brown', [L.lp(85, 0.7)], 0.05);
  L.wander(air.gain, 0.025, 0.07, 7);
  bed(L, 'white', [L.hp(5000), L.lp(9000, 0.5)], 0.0012);

  // the ice speaks: rare, pitched, swallowed by a huge space
  L.every(r.range(4, 10), (t) => {
    const pan = r.range(-0.85, 0.85);
    const kind = r.weighted(['pew', 'crack', 'groan', 'tick'] as const, [3, 2.5, 2, 2]);
    if (kind === 'pew') {
      // dispersive "ping" of a stress crack racing across lake ice
      const n = r.int(1, 3);
      let at = 0;
      for (let i = 0; i < n; i++) {
        const f0 = r.range(1300, 2600);
        const d = r.range(0.2, 0.42);
        noiseHit(L, t + at, { f: f0, q: 6, a: 0.001, d: 0.03, gain: 0.03 / (i + 1), out: { dry: 0.3, hall: 1, pan } });
        phrase(L, t + at, [{ at: 0, dur: d, f0, f1: r.range(250, 480), edge: 0.12 }], { gain: 0.035 / (i + 1), out: { dry: 0.25, hall: 1, pan: pan + i * 0.15 } });
        at += r.range(0.35, 1.1);
      }
    } else if (kind === 'crack') {
      noiseHit(L, t, { f: r.range(450, 1200), q: 11, a: 0.001, d: 0.14, gain: 0.3, out: { dry: 0.4, hall: 1, pan } });
      thump(L, t, { f0: r.range(150, 220), f1: 80, drop: 0.05, d: 0.3, gain: 0.07, out: { dry: 0.5, hall: 0.9, pan } });
    } else if (kind === 'groan') {
      const f = r.range(52, 84);
      phrase(L, t, [{ at: 0, dur: r.range(1.4, 2.6), f0: f, fm: f * r.range(0.86, 0.95), f1: f * r.range(0.9, 1.04), edge: 0.4 }], {
        gain: 0.09,
        vib: { rate: r.range(3, 6), depth: 1.5 },
        out: { dry: 0.7, hall: 0.6, pan: pan * 0.5 },
      });
      creak(L, t + 0.3, 0.02, { dry: 0.3, hall: 1, pan }, r.range(0.28, 0.45));
    } else {
      const n = r.int(2, 6);
      for (let i = 0; i < n; i++)
        noiseHit(L, t + i * r.range(0.05, 0.3), { f: r.range(1800, 4200), q: 9, a: 0.001, d: 0.035, gain: r.range(0.03, 0.09), out: { dry: 0.3, hall: 0.9, pan: pan + r.range(-0.2, 0.2) } });
    }
    return r.range(11, 38);
  });
}

/* ───────────────────────── space (globe) ───────────────────────── */
export function space(L: Layer) {
  const r = L.rng;
  // airy shimmer: narrow whispering bands drifting in pitch
  wind(L, { f: [2600, 5200], q: 5, level: [0, 0.035], period: 6, pan: -0.6, hall: 1.2 });
  wind(L, { f: [1700, 3600], q: 4, level: [0, 0.03], period: 8, pan: 0.6, hall: 1.2 });
  // sub-bass breath
  const sub = L.gain(0.05);
  L.chain(L.osc('sine', 36.71), sub, L.dry); // D1
  L.send(L.osc('sine', 55), sub, 0.45); // A1
  L.wander(sub.gain, 0.015, 0.09, 7, { bias: 1.3 });
  const low = bed(L, 'brown', [L.lp(70, 0.7)], 0.05);
  L.wander(low.gain, 0.02, 0.07, 9);
  // distant glints, tuned to sit inside the theme's D-lydian
  L.every(r.range(5, 14), (t) => {
    bell(L, t, {
      freq: mtof(r.pick([86, 88, 90, 93, 95, 98])),
      partials: BELLS.glass,
      decay: r.range(2, 3.5),
      gain: 0.004,
      attack: 0.04,
      out: { dry: 0.1, hall: 1, pan: r.range(-0.8, 0.8) },
    });
    return r.range(14, 45);
  });
}

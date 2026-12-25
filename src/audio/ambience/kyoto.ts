/**
 * Kyoto ambiences: tea house in the rain, evening street, forest shrine.
 * Optional extra param on tea / street: `rain` (0..1).
 */
import { lerp, mtof, tgt, type Layer } from '../core';
import { makePluck } from '../buffers';
import { BELLS, bell, noiseHit, sample, swell, thump, type Out } from '../synth';
import { bed, bird, birds, loopBed, tex, wind } from './shared';

/** hollow bamboo striking stone */
function tok(L: Layer, t: number, g: number, out: Out) {
  noiseHit(L, t, { f: 415, q: 9, a: 0.001, d: 0.1, gain: 1.7 * g, out });
  noiseHit(L, t, { f: 1040, q: 7, a: 0.001, d: 0.05, gain: 0.7 * g, out });
  thump(L, t, { f0: 270, f1: 196, drop: 0.012, d: 0.09, gain: 0.13 * g, out });
  noiseHit(L, t, { type: 'highpass', f: 2600, q: 0.7, a: 0.0005, d: 0.008, gain: 0.05 * g, out });
}

/** a drop falling into still water: pitched plip with a quick downward chirp */
function plip(L: Layer, t: number, g: number, out: Out) {
  const f = L.rng.range(900, 1750);
  thump(L, t, { f0: f * 1.7, f1: f, drop: 0.012, a: 0.002, d: L.rng.range(0.09, 0.16), gain: g, out });
  noiseHit(L, t, { f: f * 2.2, q: 2, a: 0.001, d: 0.02, gain: g * 0.25, out });
}

/* ───────────────────────── tea house in the rain ───────────────────────── */
export function kyotoTea(L: Layer) {
  const r = L.rng;
  const rainMix = L.gain(1);
  rainMix.connect(L.dry);
  L.send(rainMix, L.room, 0.08);

  // garden: soft continuous hiss of rain on moss and gravel
  const shh = bed(L, 'pink', [L.hp(500), L.lp(5200, 0.5)], 0.085, { noDry: true });
  shh.connect(rainMix);
  L.wander(shh.gain, 0.065, 0.11, 4);
  // roof tiles overhead: duller, denser patter
  const roof = loopBed(L, tex.patter(L), [L.hp(350), L.lp(2600, 0.6)], 0.5, { noDry: true });
  roof.connect(rainMix);
  L.wander(roof.gain, 0.38, 0.62, 3.5);
  // leaves at the open shōji: brighter and wider
  const leaves = loopBed(L, tex.patter(L), [L.hp(1900)], 0.16, { noDry: true, rate: 1.27 });
  leaves.connect(rainMix);
  L.wander(leaves.gain, 0.1, 0.22, 2.8);
  loopBed(L, tex.droplets(L), [], 0.12, { noDry: true }).connect(rainMix);

  L.param('rain', 1, (v, now) => tgt(rainMix.gain, 0.12 + 0.88 * v, now, 0.5));

  // individual droplets, each at its own pitch and place
  L.every(0.2, (t) => {
    const pan = r.range(-0.95, 0.95);
    if (r.chance(0.6))
      noiseHit(L, t, { f: r.lrange(1600, 5600), q: r.range(4, 9), a: 0.001, d: r.range(0.015, 0.05), gain: r.range(0.01, 0.045), out: { dry: 1, room: 0.2, pan } });
    else thump(L, t, { f0: r.range(2200, 4200), f1: r.range(1400, 2000), drop: 0.008, a: 0.001, d: 0.05, gain: r.range(0.004, 0.014), out: { dry: 1, room: 0.2, pan } });
    return r.range(0.08, 0.6);
  });

  // eaves dripping into the stone basin
  const basin: Out = { dry: 1, room: 0.55, pan: -0.3 };
  L.every(1.2, (t) => {
    plip(L, t, r.range(0.03, 0.06), basin);
    if (r.chance(0.3)) plip(L, t + r.range(0.11, 0.32), r.range(0.012, 0.03), basin);
    return r.range(1.2, 4.6);
  });

  // shishi-odoshi: thin trickle from the spout, then every half minute the bamboo tips and knocks
  const trickle = loopBed(L, tex.trickle(L), [L.bp(2300, 0.6)], 0.035, { pan: 0.45, room: 0.25 });
  L.wander(trickle.gain, 0.025, 0.045, 3);
  const deer: Out = { dry: 1, room: 0.6, hall: 0.28, pan: 0.45 };
  L.every(r.range(7, 13), (t) => {
    // the full tube tips: water pours out
    swell(L, t, { kind: 'white', dur: 1.15, fFrom: 1400, fPeak: 3300, fTo: 1100, q: 0.9, gain: 0.05, peakAt: 0.4, out: { dry: 1, room: 0.3, pan: 0.45 } });
    plip(L, t + 0.35, 0.03, deer);
    plip(L, t + 0.52, 0.02, deer);
    // …and swings back onto the stone
    const k = t + 1.3;
    tok(L, k, 0.5, deer);
    tok(L, k + r.range(0.1, 0.13), 0.1, deer);
    return r.range(25, 40);
  });

  // iron kettle simmering on the hearth
  const kettle = loopBed(L, tex.simmer(L), [L.lp(800)], 0.07, { pan: -0.5, room: 0.15 });
  L.wander(kettle.gain, 0.05, 0.095, 2.2);
  const boil = bed(L, 'brown', [L.bp(190, 1.2)], 0.04, { pan: -0.5 });
  L.wander(boil.gain, 0.02, 0.06, 0.5, { tc: 0.15 });
  const steam = bed(L, 'white', [L.bp(5200, 1.4)], 0.003, { pan: -0.5 });
  L.wander(steam.gain, 0.0015, 0.0055, 2.5);

  // far thunder, once in a long while
  L.every(r.range(40, 90), (t) => {
    swell(L, t, { kind: 'brown', type: 'lowpass', dur: r.range(6, 10), fFrom: 60, fPeak: r.range(150, 240), fTo: 70, gain: 0.35, peakAt: 0.25, out: { dry: 1, hall: 0.4, pan: r.range(-0.5, 0.5) } });
    return r.range(120, 300);
  });
}

/* ───────────────────────── evening street ───────────────────────── */
export function kyotoStreet(L: Layer) {
  const r = L.rng;
  const hush = bed(L, 'brown', [L.lp(190, 0.7)], 0.1);
  L.wander(hush.gain, 0.07, 0.13, 6);
  const air = bed(L, 'pink', [L.bp(700, 0.4), L.lp(2000)], 0.025);
  L.wander(air.gain, 0.015, 0.035, 5);
  wind(L, { f: [400, 900], q: 0.5, level: [0.008, 0.05], period: 6, pan: 0.3 });

  // light rain on stone paving
  const rainMix = L.gain(1);
  rainMix.connect(L.dry);
  L.send(rainMix, L.room, 0.12);
  const shh = bed(L, 'pink', [L.hp(900), L.lp(6200, 0.5)], 0.03, { noDry: true });
  shh.connect(rainMix);
  L.wander(shh.gain, 0.02, 0.042, 4);
  loopBed(L, tex.patter(L), [L.hp(1100)], 0.085, { noDry: true, rate: 0.9 }).connect(rainMix);
  loopBed(L, tex.droplets(L), [], 0.07, { noDry: true }).connect(rainMix);
  loopBed(L, tex.trickle(L), [L.bp(1800, 0.7)], 0.012, { pan: -0.65, to: rainMix }); // a gutter
  L.param('rain', 0.5, (v, now) => tgt(rainMix.gain, 2 * v, now, 0.5));

  // geta on stone — karan, koron — someone passes at a distance
  L.every(r.range(3, 8), (t) => {
    const n = r.int(6, 14);
    const iv = r.range(0.5, 0.63);
    const from = r.sign() * r.range(0.5, 0.95);
    const to = from * r.range(-0.6, 0.3);
    const f = r.range(850, 1300);
    const far = r.range(0.3, 1);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const ti = t + i * iv + r.range(-0.015, 0.015);
      const g = 0.05 * (1 - 0.6 * far) * Math.sin(Math.PI * (0.1 + 0.8 * x));
      const out: Out = { dry: 1 - 0.5 * far, room: 0.5, hall: 0.3 * far, pan: lerp(from, to, x), lp: 4200 - 2200 * far };
      const ff = f * (i % 2 ? 1.18 : 1);
      noiseHit(L, ti, { f: ff, q: 7, a: 0.001, d: 0.05, gain: g, out });
      noiseHit(L, ti + 0.075, { f: ff * 0.8, q: 6, a: 0.001, d: 0.04, gain: g * 0.5, out });
    }
    return r.range(18, 45);
  });

  // temple bell, far over the roofs
  L.every(r.range(10, 25), (t) => {
    const f = r.pick([98, 110, 116.5]);
    thump(L, t, { f0: f * 2.4, f1: f, drop: 0.02, d: 0.25, gain: 0.02, out: { dry: 0.2, hall: 1, pan: 0.4, lp: 1200 } });
    bell(L, t, { freq: f, partials: BELLS.temple, decay: 9, gain: 0.05, attack: 0.012, out: { dry: 0.2, hall: 1, pan: 0.4, lp: 1500 } });
    return r.range(60, 130);
  });

  // fūrin under an eave: glassy, tiny, stirred by gusts
  const furinF = r.range(2250, 2700);
  L.every(r.range(2, 7), (t) => {
    const n = r.int(1, 4);
    let at = 0;
    for (let i = 0; i < n; i++) {
      bell(L, t + at, { freq: furinF * r.range(0.997, 1.003), partials: BELLS.furin, decay: r.range(0.9, 1.7), gain: r.range(0.004, 0.011), out: { dry: 1, hall: 0.5, pan: -0.55 } });
      at += r.range(0.13, 0.6);
    }
    return r.range(9, 30);
  });

  // shamisen practice behind a paper screen, far down the lane
  const scale = [62, 63, 67, 69, 70, 74, 75, 79]; // miyako-bushi on D
  L.every(r.range(15, 40), (t) => {
    const n = r.int(3, 7);
    let at = 0;
    let idx = r.int(1, 5);
    for (let i = 0; i < n; i++) {
      idx = Math.max(0, Math.min(scale.length - 1, idx + r.pick([-2, -1, -1, 1, 1, 2])));
      const m = scale[idx];
      const b = L.core.cached('shami' + m, () => makePluck(L.ctx, r, mtof(m), { bright: 0.9, decay: 0.9, pick: 0.09, damp: 0.25, seconds: 1.1 }));
      sample(L, t + at, b, { gain: r.range(0.012, 0.022), out: { dry: 0.3, hall: 0.9, pan: 0.65, lp: 2000 } });
      at += r.pick([0.32, 0.32, 0.64, 0.64, 0.96, 0.16]);
    }
    return r.range(40, 110);
  });

  // wet tyres passing on the avenue beyond
  L.every(r.range(8, 20), (t) => {
    const from = r.sign() * 0.8;
    swell(L, t, { kind: 'pink', dur: r.range(3.5, 6), fFrom: 350, fPeak: r.range(1000, 1600), fTo: 380, q: 0.5, gain: 0.03, peakAt: 0.5, out: { dry: 0.8, hall: 0.3, pan: from, panTo: -from } });
    return r.range(25, 80);
  });
  // a crow heading home
  L.every(r.range(25, 60), (t) => {
    bird(L, t, 'crow', 0.018, { dry: 0.4, hall: 0.8, pan: r.range(-0.8, 0.8), lp: 2300 });
    return r.range(60, 150);
  });
}

/* ───────────────────────── forest shrine ───────────────────────── */
export function kyotoShrine(L: Layer) {
  const r = L.rng;
  const air = bed(L, 'pink', [L.hp(120), L.lp(900, 0.5)], 0.025);
  L.wander(air.gain, 0.015, 0.035, 6);
  // wind combing the cedars
  wind(L, { f: [1100, 2300], q: 0.5, level: [0.015, 0.12], period: 5, pan: -0.5, lp: 5000 });
  wind(L, { f: [1400, 2800], q: 0.5, level: [0.015, 0.1], period: 6.5, pan: 0.5, lp: 5500 });
  wind(L, { f: [250, 520], q: 0.6, level: [0.02, 0.08], period: 7 });
  // purification basin trickling nearby
  loopBed(L, tex.trickle(L), [L.lp(3200)], 0.01, { pan: -0.6, room: 0.2 });

  // a subtle shimmer of summer cicadas that comes and goes
  const cic = L.gain(0);
  const cicAm = L.gain(0.5);
  L.chain(L.noise('white'), L.bp(5600, 9), cicAm, cic, L.pan(0.35), L.dry);
  L.lfo(86, 0.5, cicAm.gain, 'triangle');
  L.wander(cic.gain, 0, 0.006, 9, { bias: 2 });

  birds(L, ['uguisu', 'tit', 'warbler', 'dove', 'chip'], [1.2, 2, 2.5, 1, 2], 5, 0.035, () => {
    const far = r.range(0, 1);
    return { dry: 1 - 0.6 * far, hall: 0.25 + 0.55 * far, pan: r.range(-0.95, 0.95), lp: 6500 - 3300 * far };
  });
  // higurashi: the evening cicada's falling call, deep in the trees
  L.every(r.range(6, 16), (t) => {
    bird(L, t, 'higurashi', 0.014, { dry: 0.5, hall: 0.8, pan: r.range(-0.9, 0.9), lp: 5200 });
    if (r.chance(0.4)) bird(L, t + r.range(1.5, 3.5), 'higurashi', 0.008, { dry: 0.3, hall: 0.9, pan: r.range(-0.9, 0.9), lp: 4200 });
    return r.range(22, 60);
  });
  L.every(r.range(30, 70), (t) => {
    bird(L, t, 'crow', 0.016, { dry: 0.4, hall: 0.9, pan: r.range(-0.8, 0.8), lp: 2400 });
    return r.range(70, 160);
  });
  // the great bell of a temple on the next hill
  L.every(r.range(12, 30), (t) => {
    const f = r.pick([92.5, 103.8, 110]);
    thump(L, t, { f0: f * 2.4, f1: f, drop: 0.02, d: 0.25, gain: 0.02, out: { dry: 0.2, hall: 1, pan: -0.4, lp: 1200 } });
    bell(L, t, { freq: f, partials: BELLS.temple, decay: 10, gain: 0.05, attack: 0.012, out: { dry: 0.2, hall: 1, pan: -0.4, lp: 1500 } });
    return r.range(55, 120);
  });
  // a worshipper: the suzu rope-bell rattles, then two claps
  L.every(r.range(45, 100), (t) => {
    const out: Out = { dry: 0.35, room: 0.3, hall: 0.9, pan: 0.3, lp: 5000 };
    const n = r.int(6, 11);
    let at = 0;
    for (let i = 0; i < n; i++) {
      bell(L, t + at, { freq: r.range(1700, 2500), partials: BELLS.clink, decay: 0.28, gain: r.range(0.004, 0.009), out });
      at += r.range(0.05, 0.12);
    }
    const c = t + at + r.range(1.4, 2.2);
    for (const dt of [0, r.range(0.42, 0.52)])
      noiseHit(L, c + dt, { f: 1500, q: 1.1, a: 0.001, d: 0.07, gain: 0.04, out: { dry: 0.35, room: 0.5, hall: 0.9, pan: 0.3, lp: 3600 } });
    return r.range(100, 240);
  });
}

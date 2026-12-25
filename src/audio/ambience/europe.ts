/** City-by-the-water ambiences: a Paris quay and a small Venetian canal. */
import type { Layer } from '../core';
import { BELLS, bell, noiseHit, swell, thump } from '../synth';
import { bed, bird, birds, creak, loopBed, murmur, tex, wind } from './shared';

/** footsteps passing by on stone, one person at a time */
function passerBy(L: Layer, every: [number, number], gain: number, f: number) {
  const r = L.rng;
  L.every(r.range(2, 8), (t) => {
    const n = r.int(8, 16), step = r.range(0.48, 0.62), from = r.chance(0.5) ? -0.9 : 0.9, hard = r.range(0.6, 1);
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1), near = Math.sin(Math.PI * k), out = { dry: 0.7, hall: 0.35, pan: from * (1 - 2 * k), lp: 2200 + 2600 * near };
      const at = t + i * step + r.range(-0.015, 0.015), g = gain * (0.25 + 0.75 * near) * hard * (i % 2 ? 0.85 : 1);
      noiseHit(L, at, { kind: 'pink', f: f * r.range(0.9, 1.1), q: 1.6, a: 0.002, d: 0.05, gain: g, out });
      thump(L, at, { f0: 130, f1: 80, drop: 0.02, d: 0.06, gain: g * 0.6, out });
    }
    return n * step + r.range(every[0], every[1]);
  });
}

/* ───────────────────────── Paris: the quay ───────────────────────── */
export function parisQuay(L: Layer) {
  const r = L.rng;
  // the city, a long way off
  const city = bed(L, 'brown', [L.bp(170, 0.4), L.lp(520)], 0.1);
  L.wander(city.gain, 0.06, 0.12, 6);
  wind(L, { f: [900, 2300], q: 0.45, level: [0.015, 0.075], period: 5, pan: 0.45 }); // leaves
  loopBed(L, tex.lap(L), [L.lp(1500)], 0.05, { pan: -0.6, rate: 0.8 });
  murmur(L, { voices: 6, gain: 0.05, lp: 1500, dry: 0.5, room: 0.35, hall: 0.2, pause: 3 });
  // cups and spoons across the street
  L.every(2, (t) => {
    const n = r.int(1, 3), pan = r.range(0.25, 0.75);
    for (let i = 0; i < n; i++) bell(L, t + i * r.range(0.09, 0.22), { freq: r.range(2100, 3900), partials: BELLS.cow.slice(0, 3), decay: 0.09, gain: 0.006 * r.range(0.4, 1), out: { dry: 0.7, room: 0.5, pan, lp: 6000 } });
    return r.range(2.5, 9);
  });
  // a car or a bicycle on the setts
  L.every(r.range(3, 9), (t) => {
    const from = r.chance(0.5) ? -0.3 : 0.9, dur = r.range(4.5, 7);
    swell(L, t, { kind: 'brown', dur, fFrom: 260, fPeak: r.range(600, 900), fTo: 220, q: 0.5, gain: r.range(0.05, 0.11), peakAt: 0.45, out: { dry: 0.9, hall: 0.2, pan: from, panTo: 0.6 - from } });
    return dur + r.range(9, 26);
  });
  // a barge pushes past and its wash reaches the wall
  L.every(r.range(16, 30), (t) => {
    swell(L, t, { kind: 'brown', dur: 16, fFrom: 70, fPeak: 120, fTo: 70, q: 0.9, gain: 0.16, peakAt: 0.5, out: { dry: 0.8, hall: 0.3, pan: -0.7, panTo: -0.2 } });
    for (let i = 0; i < 5; i++) swell(L, t + 11 + i * 1.7, { kind: 'pink', dur: 2, fFrom: 420, fPeak: 1300, fTo: 500, q: 0.6, gain: 0.07 * (1 - i * 0.15), peakAt: 0.35, out: { dry: 1, hall: 0.2, pan: -0.55 } });
    return r.range(50, 100);
  });
  passerBy(L, [5, 16], 0.05, 1300);
  birds(L, ['chip', 'tit', 'dove'], [4, 1.5, 1], 6, 0.022, () => ({ dry: 0.6, hall: 0.35, pan: r.range(-0.4, 0.9), lp: 5200 }));
  L.every(r.range(25, 50), (t) => {
    const n = r.int(3, 6);
    for (let i = 0; i < n; i++) bell(L, t + i * 2.6, { freq: 174.6, partials: BELLS.church, decay: 5, gain: 0.026, attack: 0.006, out: { dry: 0.15, hall: 1, pan: -0.35, lp: 1300 } });
    return r.range(140, 260);
  });
}

/* ───────────────────────── Venice: a small canal ───────────────────────── */
export function veniceCanal(L: Layer) {
  const r = L.rng;
  loopBed(L, tex.lap(L), [L.lp(2600)], 0.13, { pan: -0.35, hall: 0.25 });
  loopBed(L, tex.lap(L), [L.lp(1900)], 0.1, { pan: 0.3, rate: 0.76, hall: 0.3 });
  const air = bed(L, 'pink', [L.bp(700, 0.4), L.lp(1800)], 0.012);
  L.wander(air.gain, 0.006, 0.02, 5);
  murmur(L, { voices: 4, gain: 0.04, lp: 1300, dry: 0.35, room: 0.3, hall: 0.5, pause: 4.5 });
  // water slapping under the hulls and in the water gates
  L.every(1.2, (t) => {
    const pan = r.range(-0.8, 0.4);
    swell(L, t, { kind: 'pink', dur: r.range(0.7, 1.5), fFrom: 300, fPeak: r.range(800, 1700), fTo: 380, q: 0.9, gain: r.range(0.03, 0.1), peakAt: 0.25, out: { dry: 0.9, hall: 0.35, pan } });
    if (r.chance(0.35)) thump(L, t + 0.1, { f0: r.range(170, 240), f1: 105, drop: 0.03, d: 0.18, gain: r.range(0.02, 0.05), out: { dry: 0.8, hall: 0.4, pan } });
    return r.range(1.3, 3.8);
  });
  L.every(r.range(5, 12), (t) => { creak(L, t, r.range(0.01, 0.024), { dry: 0.8, room: 0.2, hall: 0.2, pan: -0.25 }, r.range(0.55, 0.85)); return r.range(9, 26); });
  // the oar of a passing boat: a soft knock, then drops
  L.every(r.range(8, 16), (t) => {
    for (let i = 0; i < 6; i++) {
      const at = t + i * 2.3, pan = -0.7 + i * 0.2, g = Math.sin(((i + 0.7) / 6.4) * Math.PI);
      thump(L, at, { f0: 210, f1: 160, drop: 0.02, d: 0.09, gain: 0.05 * g, out: { dry: 0.8, hall: 0.4, pan } });
      swell(L, at + 0.12, { kind: 'pink', dur: 0.95, fFrom: 500, fPeak: 1500, fTo: 420, q: 0.7, gain: 0.05 * g, peakAt: 0.3, out: { dry: 0.8, hall: 0.35, pan } });
    }
    return r.range(38, 80);
  });
  passerBy(L, [7, 20], 0.055, 1700);
  birds(L, ['chip', 'dove'], [2.5, 1.5], 9, 0.02, () => ({ dry: 0.4, hall: 0.6, pan: r.range(-0.8, 0.8), lp: 4600 }));
  L.every(r.range(9, 20), (t) => { bird(L, t, 'gull', r.range(0.012, 0.026), { dry: 0.35, hall: 0.8, pan: r.range(-0.8, 0.8), lp: 3000 }); return r.range(16, 48); });
  // two bell towers that never quite agree
  L.every(r.range(14, 30), (t) => {
    const n = r.int(5, 9);
    for (let i = 0; i < n; i++) {
      bell(L, t + i * 1.9, { freq: 220, partials: BELLS.church, decay: 4.2, gain: 0.034, attack: 0.004, out: { dry: 0.2, hall: 1, pan: -0.45, lp: 1900 } });
      if (i > 1) bell(L, t + i * 2.13 + 0.7, { freq: 277.2, partials: BELLS.church, decay: 3.4, gain: 0.02, attack: 0.005, out: { dry: 0.1, hall: 1, pan: 0.5, lp: 1400 } });
    }
    return r.range(90, 180);
  });
}

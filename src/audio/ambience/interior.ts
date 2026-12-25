/**
 * Interior ambience: the mountain café — room tone, far murmur, cups and
 * spoons, an espresso machine now and then, a fire on the left.
 */
import { type Layer } from '../core';
import { BELLS, bell, noiseHit, thump, type Out } from '../synth';
import { bed, creak, loopBed, murmur, tex } from './shared';

export function cafe(L: Layer) {
  const r = L.rng;
  const tone = bed(L, 'brown', [L.lp(170, 0.7)], 0.1);
  L.wander(tone.gain, 0.08, 0.12, 6);
  bed(L, 'pink', [L.bp(420, 0.5), L.lp(1500)], 0.03, { room: 0.3 });
  murmur(L, { voices: 5, gain: 0.45, lp: 2000, dry: 0.45, room: 1, hall: 0.1, pause: 2.6 });

  // fireplace
  const fire = loopBed(L, tex.crackle(L), [L.hp(500), L.lp(6500, 0.5)], 0.2, { pan: -0.6, room: 0.15 });
  L.wander(fire.gain, 0.13, 0.27, 3);
  const flame = bed(L, 'brown', [L.bp(140, 0.8)], 0.09, { pan: -0.6 });
  L.wander(flame.gain, 0.04, 0.13, 0.7, { tc: 0.2 });
  const fhiss = bed(L, 'pink', [L.bp(900, 0.5)], 0.01, { pan: -0.6 });
  L.wander(fhiss.gain, 0.005, 0.015, 1.5);
  L.every(r.range(2, 6), (t) => {
    const out: Out = { dry: 1, room: 0.25, pan: -0.6 + r.range(-0.1, 0.1) };
    noiseHit(L, t, { f: r.range(1100, 2600), q: 2, a: 0.001, d: r.range(0.02, 0.05), gain: r.range(0.03, 0.08), out });
    if (r.chance(0.4)) thump(L, t, { f0: 180, f1: 110, drop: 0.02, d: 0.08, gain: 0.03, out });
    return r.range(3, 14);
  });

  // cups, saucers, spoons
  L.every(r.range(1, 4), (t) => {
    const far = r.range(0, 1);
    const out: Out = { dry: 1 - 0.6 * far, room: 0.5 + 0.3 * far, pan: r.range(-0.5, 0.85), lp: 9000 - 5000 * far };
    const kind = r.weighted(['clink', 'stir', 'set', 'glass'] as const, [3, 1.5, 2.5, 1]);
    const f = r.range(2100, 3500);
    if (kind === 'clink') {
      bell(L, t, { freq: f, partials: BELLS.clink, decay: r.range(0.07, 0.18), gain: r.range(0.007, 0.018), out });
      if (r.chance(0.4)) bell(L, t + r.range(0.07, 0.2), { freq: f * r.range(0.94, 1.08), partials: BELLS.clink, decay: 0.1, gain: 0.006, out });
    } else if (kind === 'stir') {
      const n = r.int(4, 8);
      const iv = r.range(0.13, 0.2);
      for (let i = 0; i < n; i++)
        bell(L, t + i * iv + r.range(-0.01, 0.01), { freq: f * r.range(0.98, 1.02), partials: BELLS.clink.slice(0, 3), decay: 0.07, gain: r.range(0.003, 0.007), out });
    } else if (kind === 'set') {
      thump(L, t, { f0: 250, f1: 170, drop: 0.01, d: 0.06, gain: r.range(0.012, 0.025), out });
      bell(L, t + 0.004, { freq: f, partials: BELLS.clink, decay: 0.06, gain: 0.005, out });
    } else {
      bell(L, t, { freq: r.range(3200, 4300), partials: BELLS.furin, decay: 0.5, gain: r.range(0.003, 0.006), out });
    }
    return r.range(2.5, 9);
  });

  // espresso machine: portafilter knock, then the steam wand
  L.every(r.range(9, 22), (t) => {
    const out: Out = { dry: 0.8, room: 0.7, pan: 0.65, lp: 5500 };
    thump(L, t, { f0: 210, f1: 120, drop: 0.015, d: 0.09, gain: 0.03, out });
    thump(L, t + 0.22, { f0: 200, f1: 115, drop: 0.015, d: 0.09, gain: 0.022, out });
    const t0 = t + r.range(1.2, 2.5);
    const dur = r.range(2.4, 5);
    const s = L.voice(t0, dur + 0.7);
    if (s) {
      const g = s.gain(0);
      const am = s.gain(0.75);
      const f = s.bp(3600, 0.8);
      s.chain(s.noise('white', { t0, t1: t0 + dur + 0.6 }), f, am, g);
      s.lfo(r.range(13, 22), 0.25, am.gain, 'triangle');
      f.frequency.setValueAtTime(2600, t0);
      f.frequency.exponentialRampToValueAtTime(4200, t0 + dur * 0.6);
      // milk gurgle under the hiss
      const lowAm = s.gain(0.5);
      s.chain(s.noise('brown', { t0, t1: t0 + dur + 0.6 }), s.bp(330, 1.5), lowAm, g);
      s.lfo(r.range(7, 11), 0.5, lowAm.gain);
      const peak = r.range(0.018, 0.03);
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.18);
      g.gain.setValueAtTime(peak, t0 + dur);
      g.gain.linearRampToValueAtTime(0, t0 + dur + 0.5);
      const p = s.pan(0.65);
      s.chain(g, s.lp(6000, 0.5), p, L.dry);
      s.send(p, L.room, 0.7);
    }
    return r.range(45, 110);
  });

  // a chair shifts on the wooden floor
  L.every(r.range(12, 30), (t) => {
    creak(L, t, r.range(0.012, 0.028), { dry: 0.7, room: 0.6, pan: r.range(-0.3, 0.8) }, r.range(0.45, 0.75));
    return r.range(25, 70);
  });
}

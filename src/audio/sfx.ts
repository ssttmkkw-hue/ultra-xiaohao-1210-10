/**
 * One-shot sound effects. Short, tasteful, mixed low; all synthesised.
 */
import { clamp, curve, hump, type Layer } from './core';
import { BELLS, bell, noiseHit, swell, thump, type Out } from './synth';
import { tex } from './ambience/shared';
import type { SfxId } from './types';

export interface SfxOpts {
  volume?: number;
  pan?: number;
  pitch?: number;
}

const lastPlayed = new WeakMap<Layer, Map<SfxId, number>>();

export function playSfx(L: Layer, id: SfxId, o: SfxOpts = {}) {
  const now = L.now;
  // debounce identical effects fired in the same instant (double events, key repeat)
  let seen = lastPlayed.get(L);
  if (!seen) lastPlayed.set(L, (seen = new Map()));
  const prev = seen.get(id);
  if (prev !== undefined && now - prev < 0.035 && now >= prev) return;
  seen.set(id, now);

  const v = clamp(o.volume ?? 1, 0, 2);
  if (v <= 0) return;
  const pan = clamp(o.pan ?? 0, -1, 1);
  const k = clamp(o.pitch ?? 1, 0.25, 4);
  const t = now + 0.006;
  const r = L.rng;
  const out = (dry: number, room = 0, hall = 0): Out => ({ dry, room, hall, pan });

  switch (id) {
    case 'ui-tap': {
      // soft wooden tick
      const o1 = out(1, 0.12);
      noiseHit(L, t, { f: 1900 * k, q: 5, a: 0.0008, d: 0.018, gain: 0.9 * v, out: o1 }, true);
      thump(L, t, { f0: 800 * k, f1: 560 * k, drop: 0.006, a: 0.001, d: 0.035, gain: 0.06 * v, out: o1 }, true);
      break;
    }
    case 'ui-open':
      noiseHit(L, t, { kind: 'pink', f: 480 * k, f2: 2700 * k, q: 1.1, a: 0.1, d: 0.22, linear: true, gain: 0.2 * v, out: out(1, 0.15, 0.2) }, true);
      break;
    case 'ui-close':
      noiseHit(L, t, { kind: 'pink', f: 2300 * k, f2: 420 * k, q: 1.1, a: 0.04, d: 0.22, linear: true, gain: 0.17 * v, out: out(1, 0.15, 0.15) }, true);
      break;
    case 'page-turn': {
      // lift (airy swish) → the sheet bends and crackles → settles
      noiseHit(L, t, { f: 2600 * k, f2: 4600 * k, q: 0.8, a: 0.09, d: 0.17, linear: true, gain: 0.07 * v, out: out(1, 0.15) }, true);
      const s = L.voice(t, 0.42, true);
      if (s) {
        const g = s.gain(0);
        s.chain(s.buf(tex.pebbles(L), { t0: t + 0.03, t1: t + 0.4, loop: true, rate: 0.75 * k }), s.hp(1500), s.lp(7500), g);
        curve(g.gain, t + 0.03, 0.34, (x) => hump(x, 0.45) * 0.35 * v);
        const p = s.pan(pan - 0.15);
        p.pan.setValueAtTime(pan - 0.15, t);
        p.pan.linearRampToValueAtTime(pan + 0.15, t + 0.35);
        s.chain(g, p, L.dry);
        s.send(p, L.room, 0.15);
      }
      noiseHit(L, t + 0.33, { type: 'lowpass', f: 900, q: 0.7, a: 0.004, d: 0.06, gain: 0.12 * v, out: out(1, 0.15) }, true);
      break;
    }
    case 'stamp': {
      // inked rubber on paper on a wooden desk
      const o1 = out(1, 0.3);
      thump(L, t, { f0: 135 * k, f1: 62 * k, drop: 0.02, d: 0.17, gain: 0.5 * v, out: o1 }, true);
      noiseHit(L, t, { type: 'lowpass', f: 650, q: 0.8, a: 0.001, d: 0.05, gain: 1.1 * v, out: o1 }, true);
      noiseHit(L, t, { f: 1500 * k, q: 2, a: 0.001, d: 0.02, gain: 0.25 * v, out: o1 }, true);
      // the pad peels off the ink
      noiseHit(L, t + 0.2, { f: 2400 * k, q: 1.6, a: 0.012, d: 0.05, gain: 0.05 * v, out: o1 }, true);
      break;
    }
    case 'shutter': {
      const o1 = out(1, 0.12);
      for (const [dt, g] of [
        [0, 1],
        [0.078, 0.75],
      ] as const) {
        noiseHit(L, t + dt, { type: 'highpass', f: 2200, q: 0.7, a: 0.0005, d: 0.012, gain: 0.2 * g * v, out: o1 }, true);
        noiseHit(L, t + dt, { f: 3100 * k * (dt ? 0.9 : 1), q: 6, a: 0.0005, d: 0.03, gain: 1.2 * g * v, out: o1 }, true);
        thump(L, t + dt, { f0: 430 * k, f1: 290 * k, drop: 0.008, a: 0.001, d: 0.035, gain: 0.07 * g * v, out: o1 }, true);
      }
      noiseHit(L, t + 0.1, { f: 1150 * k, f2: 1700 * k, q: 7, a: 0.02, d: 0.1, linear: true, gain: 0.2 * v, out: o1 }, true);
      break;
    }
    case 'chime': {
      // two-tone cabin / station chime
      const o1 = out(0.75, 0, 0.5);
      bell(L, t, { freq: 659.25 * k, partials: BELLS.chime, decay: 1.5, gain: 0.1 * v, attack: 0.006, out: o1 }, true);
      bell(L, t + 0.56, { freq: 523.25 * k, partials: BELLS.chime, decay: 2.1, gain: 0.1 * v, attack: 0.006, out: o1 }, true);
      break;
    }
    case 'train-horn': {
      const dur = 1.25;
      const s = L.voice(t, dur + 1, true);
      if (s) {
        const g = s.gain(0);
        const f = s.bp(1050 * k, 0.7);
        for (const hz of [370, 371.6, 466.2, 464.6]) {
          const osc = s.osc('sawtooth', hz * k, { t0: t, t1: t + dur + 0.8 });
          osc.detune.setValueAtTime(0, t + dur - 0.2);
          osc.detune.linearRampToValueAtTime(-14, t + dur + 0.6);
          osc.connect(f);
        }
        s.chain(f, s.lp(2400 * k, 0.6), g);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.085 * v, t + 0.07);
        g.gain.setValueAtTime(0.085 * v, t + dur - 0.25);
        g.gain.setTargetAtTime(0, t + dur - 0.25, 0.16);
        const p = s.pan(pan);
        s.chain(g, p);
        s.send(p, L.dry, 0.55);
        s.send(p, L.hall, 1);
      }
      break;
    }
    case 'door': {
      const o1 = out(1, 0.5);
      noiseHit(L, t, { kind: 'pink', f: 480 * k, f2: 950 * k, q: 1, a: 0.12, d: 0.16, linear: true, gain: 0.1 * v, out: o1 }, true);
      thump(L, t + 0.28, { f0: 112 * k, f1: 68 * k, drop: 0.02, d: 0.15, gain: 0.32 * v, out: o1 }, true);
      noiseHit(L, t + 0.28, { type: 'lowpass', f: 500, q: 0.7, a: 0.001, d: 0.05, gain: 0.5 * v, out: o1 }, true);
      noiseHit(L, t + 0.3, { f: 2300 * k, q: 4, a: 0.0006, d: 0.02, gain: 0.5 * v, out: o1 }, true);
      break;
    }
    case 'bell': {
      // church bell by default; pitch ≈ 0.5 gives a deep temple bell
      const f = 220 * k;
      const o1 = out(0.6, 0, 0.9);
      thump(L, t, { f0: f * 2.5, f1: f, drop: 0.012, d: 0.12, gain: 0.03 * v, out: o1 }, true);
      bell(L, t, { freq: f, partials: k < 0.75 ? BELLS.temple : BELLS.church, decay: k < 0.75 ? 8 : 5, gain: 0.085 * v, attack: 0.004, out: o1 }, true);
      break;
    }
    case 'cowbell': {
      const f = 420 * k * r.range(0.99, 1.01);
      const o1 = out(1, 0, 0.3);
      bell(L, t, { freq: f, partials: BELLS.cow, decay: 0.8, gain: 0.1 * v, spread: 5, out: o1 }, true);
      bell(L, t + r.range(0.15, 0.2), { freq: f * 0.985, partials: BELLS.cow, decay: 0.6, gain: 0.05 * v, spread: 5, out: o1 }, true);
      break;
    }
    case 'whoosh':
      swell(L, t, { kind: 'pink', dur: 1.05, fFrom: 240, fPeak: 1900 * k, fTo: 380, q: 0.7, gain: 0.5 * v, peakAt: 0.45, out: { dry: 1, hall: 0.3, pan: clamp(pan - 0.6, -1, 1), panTo: clamp(pan + 0.6, -1, 1) } });
      swell(L, t, { kind: 'brown', type: 'lowpass', dur: 1.0, fFrom: 80, fPeak: 240, fTo: 70, gain: 0.5 * v, peakAt: 0.5, out: out(1) });
      break;
    case 'notify': {
      const o1 = out(0.8, 0, 0.5);
      bell(L, t, { freq: 880 * k, partials: BELLS.glass, decay: 0.8, gain: 0.05 * v, attack: 0.004, out: o1 }, true);
      bell(L, t + 0.13, { freq: 1318.5 * k, partials: BELLS.glass, decay: 1.1, gain: 0.045 * v, attack: 0.004, out: o1 }, true);
      break;
    }
    case 'coin': {
      const o1 = out(1, 0.2, 0.15);
      const f = 3350 * k;
      bell(L, t, { freq: f, partials: BELLS.coin, decay: 0.32, gain: 0.04 * v, out: o1 }, true);
      bell(L, t + 0.075, { freq: f * 1.19, partials: BELLS.coin, decay: 0.5, gain: 0.035 * v, out: o1 }, true);
      bell(L, t + 0.21, { freq: f * 1.01, partials: BELLS.coin, decay: 0.2, gain: 0.012 * v, out: o1 }, true);
      bell(L, t + 0.29, { freq: f * 1.19, partials: BELLS.coin, decay: 0.25, gain: 0.006 * v, out: o1 }, true);
      break;
    }
    case 'sip': {
      const s = L.voice(t, 0.5, true);
      if (s) {
        const g = s.gain(0);
        const am = s.gain(0.7);
        const f = s.bp(700 * k, 2.4);
        s.chain(s.noise('white', { t0: t, t1: t + 0.45 }), f, am, g);
        s.lfo(27, 0.3, am.gain, 'triangle');
        f.frequency.setValueAtTime(700 * k, t);
        f.frequency.exponentialRampToValueAtTime(2700 * k, t + 0.34);
        curve(g.gain, t, 0.38, (x) => hump(x, 0.6) * 0.35 * v);
        const p = s.pan(pan);
        s.chain(g, p, L.dry);
        s.send(p, L.room, 0.2);
      }
      const o1 = out(1, 0.25);
      thump(L, t + 0.47, { f0: 340 * k, f1: 165 * k, drop: 0.03, a: 0.006, d: 0.1, gain: 0.07 * v, out: o1 }, true);
      // cup back on the saucer
      thump(L, t + 0.95, { f0: 260, f1: 180, drop: 0.01, d: 0.05, gain: 0.03 * v, out: o1 }, true);
      bell(L, t + 0.955, { freq: 2700, partials: BELLS.clink, decay: 0.08, gain: 0.012 * v, out: o1 }, true);
      break;
    }
  }
}

export const SFX_IDS: SfxId[] = [
  'ui-tap', 'ui-open', 'ui-close', 'page-turn', 'stamp', 'shutter', 'chime', 'train-horn',
  'door', 'bell', 'cowbell', 'whoosh', 'notify', 'coin', 'sip',
];

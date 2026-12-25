/**
 * Synthesised instruments for the generative score. All are one-shot voices on
 * a Layer: felt piano, pads (warm / strings / glass), Karplus-Strong plucks
 * (koto, harp, hackbrett), breath instruments (flute, shakuhachi, horn),
 * tines (music box, vibes, glass), soft mallet and timpani.
 */
import { clamp, curve, lerp, mtof, perc, type Layer } from '../core';
import { makePluck, type PluckOpts } from '../buffers';
import { BELLS, bell, route, type Out, type Partial3 } from '../synth';

const panFor = (midi: number, width = 0.35) => clamp((midi - 62) / 36, -1, 1) * width;

/* ───────────────────────── piano ───────────────────────── */

export interface PianoOpts {
  gain: number;
  out: Out;
  /** 0 = concert, 1 = felt-damped (duller, softer hammer) */
  felt?: number;
}

/**
 * Felt-piano tone: two slightly detuned "body" oscillators with a mellow
 * spectrum that ring on, a brighter partial stack that dies within a few
 * hundred ms, a closing low-pass and a soft hammer thud.
 */
export function piano(L: Layer, t: number, midi: number, vel: number, hold: number, o: PianoOpts) {
  const f = mtof(midi);
  const felt = o.felt ?? 0.6;
  const dec = clamp(lerp(6, 1.4, (midi - 36) / 60), 1.2, 6.5);
  const life = Math.min(hold, dec) + 1.2;
  const s = L.voice(t, life);
  if (!s) return;
  const wA = L.core.wave('pnoA', [1, 0.42, 0.18, 0.09, 0.05, 0.025, 0.012]);
  const wB = L.core.wave('pnoB', [0, 0.5, 0.62, 0.45, 0.34, 0.24, 0.17, 0.11, 0.07, 0.04]);
  const end = t + life;
  const gBody = s.gain(0);
  perc(gBody.gain, t, 0.5, 0.004 + 0.008 * felt, dec);
  s.chain(s.osc(wA, f, { t0: t, t1: end }), gBody);
  const b2 = s.osc(wA, f, { t0: t, t1: end });
  b2.detune.value = L.rng.range(1.5, 3.5);
  b2.connect(gBody);
  const gBright = s.gain(0);
  perc(gBright.gain, t, (0.5 - 0.25 * felt) * vel, 0.003, 0.22 + 0.25 * (1 - felt));
  if (f * 10 < L.ctx.sampleRate * 0.45) s.chain(s.osc(wB, f, { t0: t, t1: end }), gBright);
  const cut = Math.min(f * 9, 500 + (5200 - 3000 * felt) * vel);
  const lp = s.lp(cut, 0.6);
  lp.frequency.setValueAtTime(cut, t);
  lp.frequency.setTargetAtTime(Math.max(f * 2.2, 420), t, 0.45);
  const amp = s.gain(Math.pow(vel, 1.4) * o.gain);
  amp.gain.setValueAtTime(Math.pow(vel, 1.4) * o.gain, t + hold);
  amp.gain.setTargetAtTime(0, t + hold, 0.16);
  gBody.connect(lp);
  gBright.connect(lp);
  lp.connect(amp);
  // hammer
  const hg = s.gain(0);
  perc(hg.gain, t, (0.25 + 0.35 * felt) * vel, 0.002, 0.045);
  s.chain(s.noise('pink', { t0: t, t1: t + 0.15 }), s.bp(Math.min(f * 2.5, 2200), 0.8), hg, amp);
  route(L, s, amp, { ...o.out, pan: o.out.pan ?? panFor(midi) }, t, life);
}

/* ───────────────────────── pads ───────────────────────── */

export interface PadOpts {
  kind: 'warm' | 'strings' | 'glass';
  gain: number;
  attack: number;
  release: number;
  /** low-pass cutoff at the peak of the swell (Hz) */
  cutoff: number;
  out: Out;
}

/** a sustained chord: every note is a detuned pair split left/right, one filter per side */
export function pad(L: Layer, t: number, midis: readonly number[], dur: number, o: PadOpts) {
  const life = dur + o.release + 0.3;
  const s = L.voice(t, life, true);
  if (!s || !midis.length) return;
  const end = t + life;
  const r = L.rng;
  const fA = s.lp(o.cutoff * 0.5, 0.5);
  const fB = s.lp(o.cutoff * 0.5, 0.5);
  // slow filter motion: opens towards the middle of the note, closes again
  for (const [flt, k] of [
    [fA, 1],
    [fB, 1.12],
  ] as const) {
    flt.frequency.setValueAtTime(o.cutoff * 0.45 * k, t);
    flt.frequency.linearRampToValueAtTime(o.cutoff * k, t + Math.max(o.attack, dur * r.range(0.4, 0.65)));
    flt.frequency.linearRampToValueAtTime(o.cutoff * 0.5 * k, t + dur + o.release);
  }
  const norm = 1 / Math.sqrt(midis.length);
  const oscs: OscillatorNode[] = [];
  midis.forEach((m, i) => {
    const f = mtof(m);
    if (o.kind === 'glass') {
      const a = s.osc('sine', f, { t0: t, t1: end });
      const b = s.osc('sine', f, { t0: t, t1: end });
      b.detune.value = r.range(4, 9);
      const c = s.osc('sine', f * 2, { t0: t, t1: end });
      c.detune.value = r.range(-6, 6);
      const d = s.osc('sine', f * 3, { t0: t, t1: end });
      s.send(a, fA, 0.5 * norm);
      s.send(b, fB, 0.5 * norm);
      s.send(c, i % 2 ? fA : fB, 0.14 * norm);
      s.send(d, i % 2 ? fB : fA, 0.04 * norm);
      oscs.push(a, b, c, d);
    } else {
      const a = s.osc('sawtooth', f, { t0: t, t1: end });
      const b = s.osc('sawtooth', f, { t0: t, t1: end });
      a.detune.value = -r.range(5, 9);
      b.detune.value = r.range(5, 9);
      s.send(a, fA, 0.2 * norm);
      s.send(b, fB, 0.2 * norm);
      oscs.push(a, b);
      if (i === 0) {
        // the root also gets a soft fundamental underneath
        const sub = s.osc('triangle', f, { t0: t, t1: end });
        s.send(sub, fA, 0.22 * norm);
        s.send(sub, fB, 0.22 * norm);
      } else if (o.kind === 'strings' && i === midis.length - 1) {
        const top = s.osc('sawtooth', f * 2, { t0: t, t1: end });
        top.detune.value = r.range(-4, 4);
        s.send(top, fB, 0.07 * norm);
        oscs.push(top);
      }
    }
  });
  if (o.kind === 'strings') {
    const v = s.lfo(r.range(4.8, 5.6), 0, oscs[0].detune);
    v.depth.gain.setValueAtTime(0, t);
    v.depth.gain.linearRampToValueAtTime(6, t + o.attack + 1);
    for (let i = 1; i < oscs.length; i++) v.depth.connect(oscs[i].detune);
  }
  if (o.kind === 'glass') {
    // a breath of bow noise on the top note
    const top = mtof(midis[midis.length - 1]);
    const bn = s.gain(0.5 * norm);
    s.chain(s.noise('pink', { t0: t, t1: end }), s.bp(top * 2, 18), bn);
    bn.connect(fA);
    bn.connect(fB);
  }
  const env = s.gain(0);
  const a = o.attack;
  const total = dur + o.release;
  curve(
    env.gain,
    t,
    total,
    (x) => {
      const tt = x * total;
      const up = tt < a ? tt / a : 1;
      const down = tt > dur ? 1 - (tt - dur) / o.release : 1;
      const e = Math.min(up, down);
      return e <= 0 ? 0 : e * e * (3 - 2 * e) * o.gain;
    },
    64,
  );
  const pA = s.pan(-0.55);
  const pB = s.pan(0.55);
  s.chain(fA, pA, env);
  s.chain(fB, pB, env);
  route(L, s, env, o.out, t, life);
}

/* ───────────────────────── plucked strings ───────────────────────── */

export type PluckKind = 'koto' | 'harp' | 'hackbrett';

const PLUCKS: Record<PluckKind, PluckOpts> = {
  koto: { bright: 0.9, decay: 3.0, pick: 0.11, damp: 0.34, seconds: 2.6 },
  harp: { bright: 0.42, decay: 2.8, pick: 0.31, damp: 0.62, seconds: 2.4 },
  hackbrett: { bright: 0.7, decay: 1.7, pick: 0.16, damp: 0.32, seconds: 1.7 },
};

export interface PluckNoteOpts {
  kind: PluckKind;
  gain: number;
  out: Out;
  /** bend after the pluck, in semitones (koto oshi-de) */
  bend?: number;
}

export function pluck(L: Layer, t: number, midi: number, vel: number, o: PluckNoteOpts) {
  const m = Math.round(midi);
  const P = PLUCKS[o.kind];
  const f = mtof(m);
  const buf = L.core.cached(`pl-${o.kind}-${m}`, () =>
    makePluck(L.ctx, L.rng, f, { ...P, decay: P.decay * Math.pow(220 / f, 0.3), seconds: Math.min(P.seconds, P.seconds * Math.pow(330 / f, 0.25)) }),
  );
  const life = buf.duration + 0.1;
  const s = L.voice(t, life);
  if (!s) return;
  const g = s.gain(Math.pow(vel, 1.3) * o.gain);
  const lp = s.lp(1400 + 7000 * vel, 0.5);
  const src = s.buf(buf, { t0: t, t1: t + life, loop: false, offset: 0, rate: 1 });
  src.connect(lp);
  if (o.bend) {
    src.playbackRate.setValueAtTime(1, t + 0.09);
    src.playbackRate.setTargetAtTime(Math.pow(2, o.bend / 12), t + 0.09, 0.07);
  }
  if (o.kind === 'hackbrett') {
    // paired strings, a hair apart in tune and time
    const s2 = s.buf(buf, { t0: t + 0.011, t1: t + life, loop: false, offset: 0, rate: 1.0035 });
    s.send(s2, lp, 0.6);
  }
  lp.connect(g);
  route(L, s, g, { ...o.out, pan: o.out.pan ?? panFor(midi, 0.5) }, t, life);
}

/* ───────────────────────── breath instruments ───────────────────────── */

export interface BreathOpts {
  kind: 'flute' | 'shaku' | 'horn';
  gain: number;
  out: Out;
  /** upward scoop into the note, in cents */
  scoop?: number;
  /** pitch fall at the end, in cents */
  fall?: number;
  /** vibrato depth in cents */
  vib?: number;
}

export function breath(L: Layer, t: number, midi: number, dur: number, o: BreathOpts) {
  const f = mtof(midi);
  const life = dur + 0.7;
  const s = L.voice(t, life);
  if (!s) return;
  const r = L.rng;
  const end = t + life;
  const mix = s.gain(1);
  const oscs: OscillatorNode[] = [];
  const add = (type: OscillatorType | PeriodicWave, mul: number, g: number) => {
    const osc = s.osc(type, f * mul, { t0: t, t1: end });
    s.send(osc, mix, g);
    oscs.push(osc);
  };
  if (o.kind === 'horn') {
    add(L.core.wave('horn', [1, 0.62, 0.4, 0.24, 0.13, 0.07, 0.03]), 1, 0.8);
  } else if (o.kind === 'shaku') {
    add('sine', 1, 0.75);
    add('triangle', 1, 0.2);
    add('sine', 2, 0.16);
    add('sine', 3, 0.05);
  } else {
    add('sine', 1, 0.8);
    add('triangle', 1, 0.14);
    add('sine', 2, 0.07);
  }
  const scoop = o.scoop ?? (o.kind === 'shaku' ? 90 : 25);
  const fall = o.fall ?? (o.kind === 'shaku' ? 60 : 0);
  const vibDepth = o.vib ?? (o.kind === 'shaku' ? 22 : o.kind === 'flute' ? 10 : 5);
  const lfo = s.osc('sine', r.range(4.4, 5.4), { t0: t, t1: end });
  const vg = s.gain(0);
  lfo.connect(vg);
  vg.gain.setValueAtTime(0, t + Math.min(0.5, dur * 0.3));
  vg.gain.linearRampToValueAtTime(vibDepth, t + Math.min(dur * 0.8, 1.6));
  for (const osc of oscs) {
    osc.detune.setValueAtTime(-scoop, t);
    osc.detune.setTargetAtTime(0, t, 0.07);
    if (fall) osc.detune.setTargetAtTime(-fall, t + dur - 0.25, 0.22);
    vg.connect(osc.detune);
  }
  // breath: broadband air + the tube's own resonance, with an onset chiff
  const air = o.kind === 'shaku' ? 0.5 : o.kind === 'flute' ? 0.22 : 0.06;
  const bn = s.gain(air);
  const src = s.noise('pink', { t0: t, t1: end });
  s.chain(src, s.bp(Math.min(f * 2, 5000), 1.1), s.hp(700), bn);
  s.send(s.chain(src, s.bp(f, 16)), bn, 5);
  bn.gain.setValueAtTime(air * 2.4, t);
  bn.gain.setTargetAtTime(air, t + 0.03, 0.09);
  bn.connect(mix);
  const att = o.kind === 'horn' ? 0.28 : o.kind === 'shaku' ? 0.2 : 0.11;
  const rel = o.kind === 'horn' ? 0.5 : 0.42;
  const env = s.gain(0);
  const total = dur + rel;
  const sag = r.range(0.55, 0.8);
  curve(
    env.gain,
    t,
    total,
    (x) => {
      const tt = x * total;
      const up = Math.min(1, tt / att);
      const body = lerp(1, sag, clamp((tt - att) / Math.max(0.01, dur - att)));
      const down = tt > dur ? 1 - (tt - dur) / rel : 1;
      return up * up * (3 - 2 * up) * body * Math.max(0, down) ** 1.5 * o.gain;
    },
    64,
  );
  const cut = o.kind === 'horn' ? Math.min(f * 3.2, 1500) : 3600;
  s.chain(mix, s.lp(cut, 0.6), env);
  route(L, s, env, o.out, t, life);
}

/* ───────────────────────── struck things ───────────────────────── */

export interface TineOpts {
  kind: 'musicbox' | 'vibe' | 'glass';
  gain: number;
  out: Out;
  decay?: number;
}

export function tine(L: Layer, t: number, midi: number, vel: number, o: TineOpts) {
  const partials: readonly Partial3[] = BELLS[o.kind];
  const f = mtof(midi);
  const decay = (o.decay ?? (o.kind === 'musicbox' ? 1.5 : o.kind === 'vibe' ? 3 : 2.4)) * clamp(Math.pow(520 / f, 0.35), 0.5, 1.6);
  bell(L, t, {
    freq: f,
    partials,
    decay,
    gain: Math.pow(vel, 1.3) * o.gain,
    attack: o.kind === 'musicbox' ? 0.0015 : 0.006,
    out: { ...o.out, pan: o.out.pan ?? panFor(midi, 0.5) },
  });
  if (o.kind === 'musicbox') {
    // the comb's tiny metallic tick
    const s = L.voice(t, 0.08);
    if (s) {
      const g = s.gain(0);
      perc(g.gain, t, 0.02 * vel * o.gain * 10, 0.0005, 0.012);
      s.chain(s.noise('white', { t0: t, t1: t + 0.06 }), s.bp(Math.min(f * 4, 7000), 3), g);
      route(L, s, g, { ...o.out, pan: o.out.pan ?? panFor(midi, 0.5) }, t, 0.08);
    }
  }
}

/** soft marimba-ish pulse (sine + triangle, short decay) */
export function mallet(L: Layer, t: number, midi: number, vel: number, o: { gain: number; out: Out; decay?: number }) {
  const f = mtof(midi);
  const d = o.decay ?? 0.5;
  const s = L.voice(t, d * 1.3 + 0.1);
  if (!s) return;
  const end = t + d * 1.3 + 0.05;
  const g = s.gain(0);
  perc(g.gain, t, Math.pow(vel, 1.3) * o.gain, 0.004, d);
  s.send(s.osc('sine', f, { t0: t, t1: end }), g, 1);
  s.send(s.osc('triangle', f, { t0: t, t1: end }), g, 0.25);
  const hi = s.gain(0);
  perc(hi.gain, t, 0.18, 0.002, d * 0.25);
  s.chain(s.osc('sine', f * 4, { t0: t, t1: end }), hi, g);
  route(L, s, g, { ...o.out, pan: o.out.pan ?? panFor(midi, 0.45) }, t, d);
}

/** quiet timpani-like pulse */
export function timp(L: Layer, t: number, midi: number, vel: number, o: { gain: number; out: Out }) {
  const f = mtof(midi);
  const s = L.voice(t, 2.4);
  if (!s) return;
  const end = t + 2.3;
  const g = s.gain(Math.pow(vel, 1.3) * o.gain);
  const head = s.osc('sine', f, { t0: t, t1: end });
  head.frequency.setValueAtTime(f * 1.3, t);
  head.frequency.setTargetAtTime(f, t, 0.03);
  const hg = s.gain(0);
  perc(hg.gain, t, 1, 0.004, 1.5);
  s.chain(head, hg, g);
  const p2 = s.gain(0);
  perc(p2.gain, t, 0.3, 0.004, 0.6);
  s.chain(s.osc('sine', f * 1.5, { t0: t, t1: end }), p2, g);
  const ng = s.gain(0);
  perc(ng.gain, t, 0.6, 0.002, 0.07);
  s.chain(s.noise('brown', { t0: t, t1: t + 0.3 }), s.lp(320, 0.7), ng, g);
  route(L, s, g, o.out, t, 2.3);
}

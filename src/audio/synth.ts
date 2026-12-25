/**
 * One-shot synthesis recipes shared by ambiences, sfx and music:
 * inharmonic bells, filtered-noise hits, pitch-drop thumps, bird-like FM phrases.
 * Each recipe allocates a short-lived voice on a Layer and cleans itself up.
 */
import { ahr, curve, hump, perc, type Layer, type Scope } from './core';
import type { NoiseKind } from './buffers';

/** where a voice goes: dry level, reverb sends, pan and optional distance low-pass */
export interface Out {
  dry?: number;
  room?: number;
  hall?: number;
  pan?: number;
  /** end pan (voice moves across the field over its life) */
  panTo?: number;
  /** distance low-pass (Hz) */
  lp?: number;
}

/** connect `src` to the layer outputs according to `o`; `life` is used for pan moves */
export function route(L: Layer, s: Scope, src: AudioNode, o: Out, t = 0, life = 1) {
  let node: AudioNode = src;
  if (o.lp) node = s.chain(node, s.lp(o.lp, 0.5));
  if (o.pan !== undefined || o.panTo !== undefined) {
    const p = s.pan(o.pan ?? 0);
    if (o.panTo !== undefined) {
      p.pan.setValueAtTime(o.pan ?? 0, t);
      p.pan.linearRampToValueAtTime(o.panTo, t + life);
    }
    node.connect(p);
    node = p;
  }
  const dry = o.dry ?? 1;
  if (dry > 0) s.send(node, L.dry, dry);
  if (o.room) s.send(node, L.room, o.room);
  if (o.hall) s.send(node, L.hall, o.hall);
}

/** [frequency ratio, amplitude, decay multiplier] */
export type Partial3 = readonly [number, number, number];

export const BELLS = {
  church: [[0.5, 0.3, 1.5], [1, 1, 1], [1.19, 0.5, 0.8], [1.5, 0.28, 0.6], [2, 0.5, 0.5], [2.66, 0.2, 0.34], [3.01, 0.14, 0.26], [4.17, 0.08, 0.18]],
  temple: [[1, 1, 1], [1.004, 0.55, 1], [2.02, 0.42, 0.6], [2.78, 0.26, 0.42], [3.92, 0.12, 0.26], [5.43, 0.06, 0.16]],
  cow: [[1, 0.9, 1], [1.47, 0.7, 0.85], [2.09, 0.45, 0.6], [2.56, 0.34, 0.5], [3.4, 0.18, 0.36], [4.3, 0.1, 0.26]],
  furin: [[1, 1, 1], [2.71, 0.36, 0.6], [5.15, 0.14, 0.34], [8.2, 0.04, 0.2]],
  musicbox: [[1, 1, 1], [2, 0.1, 0.6], [4.0, 0.16, 0.24], [6.27, 0.06, 0.12]],
  glass: [[1, 1, 1], [2, 0.22, 0.6], [3, 0.07, 0.4]],
  clink: [[1, 1, 1], [1.83, 0.55, 0.7], [2.9, 0.34, 0.5], [4.6, 0.14, 0.3]],
  coin: [[1, 1, 1], [1.39, 0.7, 0.9], [2.31, 0.45, 0.7], [3.6, 0.16, 0.5]],
  chime: [[1, 1, 1], [2, 0.3, 0.7], [3, 0.11, 0.5], [4.2, 0.04, 0.3]],
  vibe: [[1, 1, 1], [4, 0.2, 0.3], [10, 0.04, 0.1]],
} satisfies Record<string, Partial3[]>;

export interface BellOpts {
  freq: number;
  partials: readonly Partial3[];
  /** decay (≈ −40 dB) of a partial with multiplier 1 */
  decay: number;
  gain: number;
  attack?: number;
  out: Out;
  /** random detune spread of each partial, in cents */
  spread?: number;
}

/** struck inharmonic bell / chime / music-box tine */
export function bell(L: Layer, t: number, o: BellOpts, force = false) {
  const life = o.decay * 1.25 + 0.1;
  const s = L.voice(t, life, force);
  if (!s) return;
  const sum = s.gain(o.gain);
  const nyq = L.ctx.sampleRate * 0.45;
  for (const [ratio, amp, dm] of o.partials) {
    const f = o.freq * ratio * (o.spread ? Math.pow(2, (L.rng.range(-1, 1) * o.spread) / 1200) : 1);
    if (f > nyq) continue;
    const d = o.decay * dm;
    const osc = s.osc('sine', f, { t0: t, t1: t + Math.min(life, d * 1.4 + 0.05) });
    const g = s.gain(0);
    perc(g.gain, t, amp, o.attack ?? 0.002, d);
    s.chain(osc, g, sum);
  }
  route(L, s, sum, o.out, t, life);
}

export interface NoiseHitOpts {
  kind?: NoiseKind;
  type?: BiquadFilterType;
  f: number;
  /** sweep the filter to this frequency over the hit */
  f2?: number;
  q?: number;
  a: number;
  /** hold at peak */
  h?: number;
  d: number;
  gain: number;
  /** linear release instead of exponential decay */
  linear?: boolean;
  /** extra fixed low-pass */
  lp?: number;
  /** extra fixed high-pass */
  hp?: number;
  out: Out;
}

/** enveloped, filtered noise burst — from 5 ms ticks to multi-second swishes */
export function noiseHit(L: Layer, t: number, o: NoiseHitOpts, force = false) {
  const life = o.a + (o.h ?? 0) + o.d * (o.linear ? 1 : 1.3) + 0.05;
  const s = L.voice(t, life, force);
  if (!s) return;
  const src = s.noise(o.kind ?? 'white', { t0: t, t1: t + life });
  const f = s.filter(o.type ?? 'bandpass', o.f, o.q ?? 1);
  if (o.f2) {
    f.frequency.setValueAtTime(o.f, t);
    f.frequency.exponentialRampToValueAtTime(o.f2, t + o.a + (o.h ?? 0) + o.d * 0.8);
  }
  const g = s.gain(0);
  if (o.linear) ahr(g.gain, t, o.gain, o.a, o.h ?? 0, o.d);
  else if (o.h) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.gain, t + o.a);
    g.gain.setTargetAtTime(0, t + o.a + o.h, o.d / 4.6);
  } else perc(g.gain, t, o.gain, o.a, o.d);
  let node: AudioNode = s.chain(src, f);
  if (o.lp) node = s.chain(node, s.lp(o.lp));
  if (o.hp) node = s.chain(node, s.hp(o.hp));
  node.connect(g);
  route(L, s, g, o.out, t, life);
}

export interface ThumpOpts {
  f0: number;
  f1: number;
  /** pitch-drop time constant */
  drop: number;
  a?: number;
  d: number;
  gain: number;
  type?: OscillatorType;
  out: Out;
}

/** pitched body thump (sine with a fast downward glide) */
export function thump(L: Layer, t: number, o: ThumpOpts, force = false) {
  const life = o.d * 1.3 + 0.05;
  const s = L.voice(t, life, force);
  if (!s) return;
  const osc = s.osc(o.type ?? 'sine', o.f0, { t0: t, t1: t + life });
  osc.frequency.setValueAtTime(o.f0, t);
  osc.frequency.setTargetAtTime(o.f1, t, o.drop);
  const g = s.gain(0);
  perc(g.gain, t, o.gain, o.a ?? 0.003, o.d);
  osc.connect(g);
  route(L, s, g, o.out, t, life);
}

/** one syllable of a whistled / reedy phrase */
export interface Syl {
  /** offset from phrase start (s) */
  at: number;
  dur: number;
  f0: number;
  f1: number;
  /** optional mid-point frequency (arched / dipped syllables) */
  fm?: number;
  amp?: number;
  /** per-syllable attack / release fraction (overrides PhraseOpts.edge) */
  edge?: number;
}

export interface PhraseOpts {
  type?: OscillatorType;
  gain: number;
  out: Out;
  /** frequency vibrato / trill */
  vib?: { rate: number; depth: number };
  /** band-pass colouring for reedy voices (gull, crow) */
  bp?: { f: number; q: number };
  /** fraction of each syllable used for attack / release (default 0.25) */
  edge?: number;
}

/**
 * A whole call sung by ONE oscillator: frequency and gain are automated per
 * syllable, so a ten-note bird phrase costs three nodes.
 */
export function phrase(L: Layer, t: number, syl: readonly Syl[], o: PhraseOpts) {
  if (!syl.length) return;
  const last = syl[syl.length - 1];
  const life = last.at + last.dur + 0.08;
  const s = L.voice(t, life);
  if (!s) return;
  const osc = s.osc(o.type ?? 'sine', syl[0].f0, { t0: t, t1: t + life });
  const g = s.gain(0);
  const edge = o.edge ?? 0.25;
  g.gain.setValueAtTime(0, t);
  for (const y of syl) {
    const a = t + y.at;
    const amp = (y.amp ?? 1) * o.gain;
    const e = Math.max(0.003, y.dur * (y.edge ?? edge));
    osc.frequency.setValueAtTime(y.f0, a);
    if (y.fm) {
      osc.frequency.exponentialRampToValueAtTime(y.fm, a + y.dur * 0.5);
      osc.frequency.exponentialRampToValueAtTime(y.f1, a + y.dur);
    } else osc.frequency.exponentialRampToValueAtTime(y.f1, a + y.dur);
    g.gain.setValueAtTime(0, a);
    g.gain.linearRampToValueAtTime(amp, a + e);
    g.gain.setValueAtTime(amp, a + y.dur - e);
    g.gain.linearRampToValueAtTime(0, a + y.dur);
  }
  if (o.vib) {
    const l = s.osc('sine', o.vib.rate, { t0: t, t1: t + life });
    const d = s.gain(o.vib.depth);
    s.chain(l, d);
    d.connect(osc.frequency);
  }
  let node: AudioNode = osc;
  if (o.bp) node = s.chain(osc, s.bp(o.bp.f, o.bp.q));
  node.connect(g);
  route(L, s, g, o.out, t, life);
}

/** play a cached one-shot buffer */
export function sample(
  L: Layer,
  t: number,
  buffer: AudioBuffer,
  o: { gain: number; rate?: number; out: Out; lp?: number; hp?: number; fadeIn?: number },
  force = false,
) {
  const rate = o.rate ?? 1;
  const life = buffer.duration / rate + 0.05;
  const s = L.voice(t, life, force);
  if (!s) return;
  const src = s.buf(buffer, { t0: t, t1: t + life, rate, loop: false, offset: 0 });
  const g = s.gain(o.gain);
  if (o.fadeIn) {
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.gain, t + o.fadeIn);
  }
  let node: AudioNode = src;
  if (o.lp) node = s.chain(node, s.lp(o.lp));
  if (o.hp) node = s.chain(node, s.hp(o.hp));
  node.connect(g);
  route(L, s, g, o.out, t, life);
}

/** long noise swell with an arbitrary envelope and filter sweep (waves, gusts, passes) */
export function swell(
  L: Layer,
  t: number,
  o: {
    kind?: NoiseKind;
    type?: BiquadFilterType;
    dur: number;
    fFrom: number;
    fPeak: number;
    fTo: number;
    q?: number;
    gain: number;
    /** envelope peak position 0..1 */
    peakAt?: number;
    out: Out;
  },
) {
  const s = L.voice(t, o.dur + 0.1);
  if (!s) return;
  const pk = o.peakAt ?? 0.4;
  const src = s.noise(o.kind ?? 'pink', { t0: t, t1: t + o.dur + 0.05 });
  const f = s.filter(o.type ?? 'bandpass', o.fFrom, o.q ?? 0.7);
  f.frequency.setValueAtTime(o.fFrom, t);
  f.frequency.exponentialRampToValueAtTime(o.fPeak, t + o.dur * pk);
  f.frequency.exponentialRampToValueAtTime(o.fTo, t + o.dur);
  const g = s.gain(0);
  curve(g.gain, t, o.dur, (x) => hump(x, pk) * o.gain);
  s.chain(src, f, g);
  route(L, s, g, o.out, t, o.dur);
}

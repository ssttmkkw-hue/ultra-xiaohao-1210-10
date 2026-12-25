/**
 * Building blocks reused across ambiences: noise beds, wind, birds, a crowd
 * murmur made of formant "voices", creaks and procedural water textures.
 */
import { clamp, type Layer } from '../core';
import { makeCreak, makeGrains, type NoiseKind } from '../buffers';
import { phrase, sample, type Out, type Syl } from '../synth';

export interface BedSend {
  room?: number;
  hall?: number;
  pan?: number;
  /** do not connect to the dry output (caller routes the returned gain) */
  noDry?: boolean;
  /** connect here instead of the layer's dry output */
  to?: AudioNode;
}

/** noise → filters… → gain → (pan) → layer; returns the gain for wander / params */
export function bed(L: Layer, kind: NoiseKind, filters: AudioNode[], gain: number, o: BedSend = {}) {
  const g = L.gain(gain);
  L.chain(L.noise(kind), ...filters, g);
  let node: AudioNode = g;
  if (o.pan !== undefined) node = L.chain(g, L.pan(o.pan));
  if (!o.noDry) node.connect(o.to ?? L.dry);
  if (o.room) L.send(node, L.room, o.room);
  if (o.hall) L.send(node, L.hall, o.hall);
  return g;
}

/** looping procedural texture buffer → filters → gain → (pan) → layer */
export function loopBed(L: Layer, buffer: AudioBuffer, filters: AudioNode[], gain: number, o: BedSend & { rate?: number } = {}) {
  const g = L.gain(gain);
  L.chain(L.buf(buffer, { loop: true, rate: o.rate ?? L.rng.range(0.94, 1.06) }), ...filters, g);
  let node: AudioNode = g;
  if (o.pan !== undefined) node = L.chain(g, L.pan(o.pan));
  if (!o.noDry) node.connect(o.to ?? L.dry);
  if (o.room) L.send(node, L.room, o.room);
  if (o.hall) L.send(node, L.hall, o.hall);
  return g;
}

export interface WindOpts {
  kind?: NoiseKind;
  /** band centre wanders within this range (Hz) */
  f: [number, number];
  q?: number;
  /** gust level wanders within this range */
  level: [number, number];
  /** mean seconds between gust changes */
  period: number;
  pan?: number;
  lp?: number;
  hp?: number;
  room?: number;
  hall?: number;
}

/**
 * A breathing band of wind: both the band centre and the level wander slowly
 * and independently. Returns a control gain (post-wander) for params.
 */
export function wind(L: Layer, o: WindOpts) {
  const f = L.bp(o.f[0], o.q ?? 0.7);
  const w = L.gain(o.level[0]);
  const ctl = L.gain(1);
  const nodes: AudioNode[] = [f];
  if (o.hp) nodes.push(L.hp(o.hp));
  if (o.lp) nodes.push(L.lp(o.lp));
  L.chain(L.noise(o.kind ?? 'pink'), ...nodes, w, ctl);
  L.wander(f.frequency, o.f[0], o.f[1], o.period * 1.3, { log: true });
  L.wander(w.gain, o.level[0], o.level[1], o.period, { bias: 1.6 });
  let node: AudioNode = ctl;
  if (o.pan !== undefined) node = L.chain(ctl, L.pan(o.pan));
  node.connect(L.dry);
  if (o.room) L.send(node, L.room, o.room);
  if (o.hall) L.send(node, L.hall, o.hall);
  return { ctl, filter: f };
}

/* ───────────────────────── procedural textures (cached per context) ───────────────────────── */

export const tex = {
  /** dense soft rain patter (roof / leaves) */
  patter: (L: Layer) =>
    L.core.cached('patter', () =>
      makeGrains(L.ctx, L.rng, { seconds: 7.3, rate: 150, fLo: 1400, fHi: 6500, durLo: 2, durHi: 9, noisiness: 0.85, ampPow: 2.6 }),
    ),
  /** sparser, pitched droplets with wide stereo */
  droplets: (L: Layer) =>
    L.core.cached('droplets', () =>
      makeGrains(L.ctx, L.rng, { seconds: 9.7, rate: 9, fLo: 1300, fHi: 5200, durLo: 6, durHi: 22, noisiness: 0.25, ampPow: 2.2, rise: 0.25 }),
    ),
  /** bright bubbling trickle of a small water spout */
  trickle: (L: Layer) =>
    L.core.cached('trickle', () =>
      makeGrains(L.ctx, L.rng, { seconds: 6.1, rate: 70, fLo: 700, fHi: 3600, durLo: 10, durHi: 45, noisiness: 0.12, ampPow: 2, rise: 0.5, attack: 2 }),
    ),
  /** low simmering bubbles (kettle) / gentle glugs */
  simmer: (L: Layer) =>
    L.core.cached('simmer', () =>
      makeGrains(L.ctx, L.rng, { seconds: 5.7, rate: 16, fLo: 160, fHi: 520, durLo: 30, durHi: 90, noisiness: 0.1, ampPow: 1.6, rise: 0.4, attack: 5 }),
    ),
  /** small wavelets licking a shore */
  lap: (L: Layer) =>
    L.core.cached('lap', () =>
      makeGrains(L.ctx, L.rng, { seconds: 8.9, rate: 12, fLo: 300, fHi: 1500, durLo: 25, durHi: 110, noisiness: 0.2, ampPow: 2.2, rise: 0.7, attack: 6 }),
    ),
  /** fire crackle: mostly silence with heavy-tailed snaps */
  crackle: (L: Layer) =>
    L.core.cached('crackle', () =>
      makeGrains(L.ctx, L.rng, { seconds: 8.3, rate: 22, fLo: 900, fHi: 5500, durLo: 1, durHi: 7, noisiness: 0.9, ampPow: 5, spread: 0.5 }),
    ),
  /** pebbles / shingle dragged by a retreating wave */
  pebbles: (L: Layer) =>
    L.core.cached('pebbles', () =>
      makeGrains(L.ctx, L.rng, { seconds: 6.7, rate: 260, fLo: 1800, fHi: 7000, durLo: 1.5, durHi: 6, noisiness: 0.9, ampPow: 2.4 }),
    ),
  creak: (L: Layer, i: number) =>
    L.core.cached('creak' + i, () =>
      makeCreak(L.ctx, L.rng, { f1: [520, 760, 430][i % 3], f2: [1450, 2100, 1150][i % 3], seconds: [0.55, 0.38, 0.8][i % 3] }),
    ),
};

/** woody / rope creak one-shot */
export function creak(L: Layer, t: number, gain: number, out: Out, rate?: number) {
  const b = tex.creak(L, L.rng.int(0, 2));
  sample(L, t, b, { gain, rate: rate ?? L.rng.range(0.7, 1.25), out, lp: 3200 });
}

/* ───────────────────────── birds ───────────────────────── */

export type Bird =
  | 'warbler'
  | 'tit'
  | 'uguisu'
  | 'cuckoo'
  | 'dove'
  | 'thrush'
  | 'chip'
  | 'lark'
  | 'gull'
  | 'crow'
  | 'higurashi';

/** sing one call of the given species at time t */
export function bird(L: Layer, t: number, kind: Bird, gain: number, out: Out) {
  const r = L.rng;
  const syl: Syl[] = [];
  let at = 0;
  switch (kind) {
    case 'warbler': {
      const n = r.int(4, 9);
      let f = r.range(2800, 4600);
      for (let i = 0; i < n; i++) {
        const d = r.range(0.045, 0.12);
        const f1 = clamp(f * r.range(0.72, 1.38), 2200, 5800);
        syl.push({ at, dur: d, f0: f, f1, amp: r.range(0.5, 1) });
        at += d + r.range(0.025, 0.09);
        f = clamp(f1 * r.range(0.85, 1.2), 2200, 5800);
      }
      return phrase(L, t, syl, { gain, out });
    }
    case 'tit': {
      const n = r.int(3, 5);
      const hi = r.range(4300, 4900);
      const lo = hi * r.range(0.74, 0.8);
      for (let i = 0; i < n; i++) {
        syl.push({ at, dur: 0.085, f0: hi, f1: hi * 0.985 });
        syl.push({ at: at + 0.13, dur: 0.12, f0: lo, f1: lo * 0.98, amp: 0.85 });
        at += 0.37;
      }
      return phrase(L, t, syl, { gain, out, edge: 0.2 });
    }
    case 'uguisu': {
      // "hoooo … ho-ke-kyo": a long swelling whistle then a quick three-note flourish
      const base = r.range(1380, 1620);
      const hold = r.range(0.85, 1.3);
      syl.push({ at: 0, dur: hold, f0: base, f1: base * 1.03, amp: 0.75, edge: 0.48 });
      at = hold + 0.05;
      syl.push({ at, dur: 0.09, f0: base * 1.45, f1: base * 2.2 });
      syl.push({ at: at + 0.12, dur: 0.085, f0: base * 2.25, f1: base * 1.55, amp: 0.9 });
      syl.push({ at: at + 0.235, dur: 0.17, f0: base * 1.7, fm: base * 2.6, f1: base * 1.85 });
      return phrase(L, t, syl, { gain, out });
    }
    case 'cuckoo': {
      const n = r.int(2, 5);
      const hi = r.range(650, 700);
      for (let i = 0; i < n; i++) {
        syl.push({ at, dur: 0.17, f0: hi, f1: hi * 0.985, edge: 0.3 });
        syl.push({ at: at + 0.3, dur: 0.25, f0: hi * 0.8, f1: hi * 0.79, amp: 0.9, edge: 0.3 });
        at += r.range(1.1, 1.25);
      }
      return phrase(L, t, syl, { gain, out, type: 'triangle' });
    }
    case 'dove': {
      const f = r.range(430, 520);
      const reps = r.int(2, 3);
      for (let k = 0; k < reps; k++) {
        syl.push({ at, dur: 0.17, f0: f * 1.06, f1: f * 1.04, edge: 0.4, amp: 0.8 });
        syl.push({ at: at + 0.24, dur: 0.17, f0: f * 1.06, f1: f * 1.04, edge: 0.4, amp: 0.8 });
        syl.push({ at: at + 0.55, dur: 0.34, f0: f * 0.97, fm: f * 1.02, f1: f * 0.95, edge: 0.4 });
        syl.push({ at: at + 0.98, dur: 0.34, f0: f * 0.97, fm: f * 1.0, f1: f * 0.93, edge: 0.4, amp: 0.9 });
        at += 1.6;
      }
      return phrase(L, t, syl, { gain, out, type: 'triangle' });
    }
    case 'thrush': {
      // flute-like melodious phrase
      const n = r.int(3, 6);
      let f = r.range(1700, 2600);
      for (let i = 0; i < n; i++) {
        const d = r.range(0.11, 0.3);
        const f1 = f * r.pick([0.84, 0.89, 1, 1.12, 1.19, 1.26]);
        syl.push({ at, dur: d, f0: f, f1, fm: r.chance(0.4) ? f * r.range(1.05, 1.2) : undefined, amp: r.range(0.6, 1), edge: 0.3 });
        at += d + r.range(0.03, 0.12);
        f = clamp(f1 * r.pick([0.75, 0.89, 1, 1.12, 1.33]), 1500, 3400);
      }
      return phrase(L, t, syl, { gain, out });
    }
    case 'chip': {
      const n = r.int(1, 3);
      const f = r.range(3200, 4400);
      for (let i = 0; i < n; i++) {
        syl.push({ at, dur: 0.06, f0: f, fm: f * 1.4, f1: f * 0.9, amp: r.range(0.6, 1) });
        at += r.range(0.12, 0.3);
      }
      return phrase(L, t, syl, { gain, out });
    }
    case 'lark': {
      // long, fast, rippling song high overhead
      const n = r.int(16, 30);
      let f = r.range(3200, 4600);
      for (let i = 0; i < n; i++) {
        const d = r.range(0.035, 0.075);
        const f1 = clamp(f * r.range(0.8, 1.25), 2600, 5600);
        syl.push({ at, dur: d, f0: f, f1, amp: r.range(0.4, 1) });
        at += d + r.range(0.012, 0.05) + (r.chance(0.1) ? r.range(0.1, 0.25) : 0);
        f = r.chance(0.3) ? r.range(3000, 5000) : f1;
      }
      return phrase(L, t, syl, { gain, out });
    }
    case 'gull': {
      const n = r.int(2, 5);
      const f = r.range(640, 820);
      for (let i = 0; i < n; i++) {
        const d = r.range(0.24, 0.42);
        syl.push({ at, dur: d, f0: f * 0.9, fm: f * r.range(1.45, 1.7), f1: f * 1.05, amp: 1 - i * 0.12, edge: 0.3 });
        at += d + r.range(0.1, 0.22);
      }
      return phrase(L, t, syl, { gain, out, type: 'sawtooth', bp: { f: 1700, q: 1.6 }, vib: { rate: 23, depth: 14 } });
    }
    case 'crow': {
      const n = r.int(2, 3);
      const f = r.range(430, 520);
      for (let i = 0; i < n; i++) {
        syl.push({ at, dur: 0.27, f0: f * 1.05, fm: f * 1.14, f1: f * 0.86, edge: 0.2 });
        at += r.range(0.42, 0.52);
      }
      return phrase(L, t, syl, { gain, out, type: 'sawtooth', bp: { f: 1150, q: 1.3 }, vib: { rate: 61, depth: 38 } });
    }
    case 'higurashi': {
      // evening cicada "kana-kana-kana…": a slowing, fading train of bright pulses
      const n = r.int(22, 34);
      const f = r.range(3300, 3900);
      let iv = r.range(0.07, 0.085);
      for (let i = 0; i < n; i++) {
        const x = i / n;
        const amp = Math.min(1, i / 4) * (1 - 0.75 * x * x);
        syl.push({ at, dur: iv * 0.62, f0: f * (1 - 0.06 * x), f1: f * (0.985 - 0.06 * x), amp, edge: 0.3 });
        at += iv;
        iv *= 1.022;
      }
      return phrase(L, t, syl, { gain, out, type: 'triangle', vib: { rate: 180, depth: 60 } });
    }
  }
}

/** schedule a mixed dawn-chorus: `mean` seconds between calls, species chosen by weight */
export function birds(
  L: Layer,
  species: readonly Bird[],
  weights: readonly number[],
  mean: number,
  gain: number,
  place: () => Out,
  active: () => number = () => 1,
) {
  L.every(L.rng.range(1, mean), (t) => {
    const a = active();
    if (a > 0.02) {
      const kind = L.rng.weighted(species, weights);
      const out = place();
      bird(L, t, kind, gain * a * L.rng.range(0.5, 1), out);
      // an answering call from somewhere else, sometimes
      if (L.rng.chance(0.25)) bird(L, t + L.rng.range(1.2, 3), kind, gain * a * 0.5, place());
    }
    return mean * L.rng.range(0.35, 1.9);
  });
}

/* ───────────────────────── crowd murmur ───────────────────────── */

const VOWELS: readonly [number, number][] = [
  [700, 1200],
  [320, 2200],
  [450, 1850],
  [560, 950],
  [360, 800],
  [620, 1650],
  [400, 1400],
];

export interface MurmurOpts {
  voices: number;
  gain: number;
  /** distance low-pass */
  lp: number;
  dry: number;
  room: number;
  hall?: number;
  /** mean pause between a voice's phrases (s) */
  pause: number;
}

/**
 * Unintelligible conversation: each "voice" is a glottal-ish saw + breath noise
 * through two moving formants, with syllable-rate amplitude and pitch prosody.
 * Kept far back in the room so it reads as presence, not as speech.
 */
export function murmur(L: Layer, o: MurmurOpts) {
  const r = L.rng;
  const breath = L.noise('pink');
  const ctl = L.gain(o.gain);
  for (let v = 0; v < o.voices; v++) {
    const f0 = v % 2 === 0 ? r.range(98, 135) : r.range(165, 225);
    const osc = L.osc('sawtooth', f0);
    const srcMix = L.gain(1);
    L.chain(osc, L.lp(1400, 0.5), srcMix);
    L.send(breath, srcMix, 0.9);
    const F1 = L.bp(500, 4.5);
    const F2 = L.bp(1500, 6);
    const env = L.gain(0);
    srcMix.connect(F1);
    srcMix.connect(F2);
    F1.connect(env);
    L.send(F2, env, 0.6);
    const post = L.chain(env, L.lp(o.lp, 0.5), L.pan(r.range(-0.8, 0.8)));
    L.send(post, ctl, 1);
    const loud = r.range(0.6, 1);
    L.every(r.range(0, o.pause * 1.5), (t) => {
      const n = r.int(3, 13);
      let at = t;
      const decl = r.range(0.12, 0.25);
      const energy = loud * r.range(0.5, 1);
      for (let i = 0; i < n; i++) {
        const d = r.range(0.11, 0.25);
        const [a, b] = r.pick(VOWELS);
        F1.frequency.setTargetAtTime(a * r.range(0.9, 1.1), at, 0.025);
        F2.frequency.setTargetAtTime(b * r.range(0.9, 1.1), at, 0.03);
        osc.frequency.setTargetAtTime(f0 * (1.12 - decl * (i / n)) * r.range(0.94, 1.07), at, 0.04);
        env.gain.setTargetAtTime(energy * r.range(0.55, 1), at, 0.022);
        env.gain.setTargetAtTime(energy * 0.12, at + d * 0.72, 0.02);
        at += d;
      }
      env.gain.setTargetAtTime(0, at, 0.06);
      return at - t + r.range(0.3, 1) * o.pause * (r.chance(0.25) ? 2.5 : 1);
    });
  }
  L.send(ctl, L.dry, o.dry);
  L.send(ctl, L.room, o.room);
  if (o.hall) L.send(ctl, L.hall, o.hall);
  return ctl;
}

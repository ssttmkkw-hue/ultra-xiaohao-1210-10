/**
 * Procedurally generated AudioBuffers: noise beds, reverb impulse responses and
 * small sample-level textures (rain patter, bubbles, fire crackle, rail clicks,
 * creaks, Karplus-Strong plucks). Generated once, cached, then played through
 * cheap native nodes — the CPU-light alternative to ScriptProcessor / worklets.
 */
import type { Rng } from './core';

export type NoiseKind = 'white' | 'pink' | 'brown';

const TAU = Math.PI * 2;

/** Seamlessly looping, decorrelated-stereo noise normalised to ≈ −12 dBFS RMS. */
export function makeNoise(ctx: BaseAudioContext, rng: Rng, kind: NoiseKind, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(seconds * sr);
  const xf = Math.floor((kind === 'brown' ? 0.35 : 0.08) * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const tmp = new Float32Array(n + xf);
  for (let c = 0; c < 2; c++) {
    if (kind === 'white') {
      for (let i = 0; i < tmp.length; i++) tmp[i] = rng.next() * 2 - 1;
    } else if (kind === 'pink') {
      // Paul Kellet's refined pink filter
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < tmp.length; i++) {
        const w = rng.next() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        tmp[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
        b6 = w * 0.115926;
      }
    } else {
      // leaky integrator, then a 12 Hz high-pass so there is no DC wander
      let y = 0, lp = 0;
      const a = 1 - Math.exp((-TAU * 12) / sr);
      for (let i = 0; i < tmp.length; i++) {
        y = 0.9985 * y + (rng.next() * 2 - 1) * 0.06;
        lp += a * (y - lp);
        tmp[i] = y - lp;
      }
    }
    const d = buf.getChannelData(c);
    // equal-power cross-fade of the tail into the head → click-free loop
    for (let i = 0; i < n; i++) {
      if (i < xf) {
        const th = (i / xf) * Math.PI * 0.5;
        d[i] = tmp[i] * Math.sin(th) + tmp[n + i] * Math.cos(th);
      } else d[i] = tmp[i];
    }
    let sum = 0, mean = 0;
    for (let i = 0; i < n; i++) mean += d[i];
    mean /= n;
    for (let i = 0; i < n; i++) {
      d[i] -= mean;
      sum += d[i] * d[i];
    }
    const k = 0.25 / Math.sqrt(sum / n);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

export interface ImpulseOpts {
  seconds: number;
  rt60: number;
  predelay: number;
  /** low-pass cutoff at the start / end of the tail (air absorption) */
  lpStart: number;
  lpEnd: number;
  /** number of discrete early reflections */
  early: number;
}

/** Exponentially decaying, progressively darker stereo noise. Unit energy per channel. */
export function makeImpulse(ctx: BaseAudioContext, rng: Rng, o: ImpulseOpts): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(o.seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const pre = Math.floor(o.predelay * sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0, lo = 0;
    const aLo = 1 - Math.exp((-TAU * 140) / sr);
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const env = Math.exp((-6.908 * t) / o.rt60) * (1 - Math.exp(-t / 0.006));
      const cutoff = o.lpStart * Math.pow(o.lpEnd / o.lpStart, t / o.seconds);
      const a = 1 - Math.exp((-TAU * cutoff) / sr);
      lp += a * (rng.next() * 2 - 1 - lp);
      lo += aLo * (lp - lo);
      d[i] = (lp - lo) * env; // high-passed: no boomy mud in the tail
    }
    for (let e = 0; e < o.early; e++) {
      const t = pre + Math.floor(rng.range(0.003, 0.045) * sr);
      if (t < n) d[t] += rng.sign() * rng.range(0.25, 0.6) * Math.exp(-e * 0.25) * 0.05;
    }
    // fade the very end to exact zero
    const fade = Math.floor(0.05 * sr);
    for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += d[i] * d[i];
    const k = 1 / Math.sqrt(sum);
    for (let i = 0; i < n; i++) d[i] *= k;
  }
  return buf;
}

export interface GrainOpts {
  seconds: number;
  /** grains per second */
  rate: number;
  /** resonant frequency range of a grain (log-uniform) */
  fLo: number;
  fHi: number;
  /** grain decay time range in ms */
  durLo: number;
  durHi: number;
  /** 0 = pure damped sine "plip", 1 = pure noise tick */
  noisiness: number;
  /** amplitude distribution exponent (higher → mostly quiet grains with rare loud ones) */
  ampPow?: number;
  /** relative upward pitch glide over the grain (bubbles rise) */
  rise?: number;
  /** stereo spread 0..1 */
  spread?: number;
  /** attack in ms (soft grains for bubbles) */
  attack?: number;
}

/**
 * Seamless stereo texture of many tiny resonant grains: rain patter, droplets,
 * bubbling water, fire crackle, pebble rattle — depending on the parameters.
 */
export function makeGrains(ctx: BaseAudioContext, rng: Rng, o: GrainOpts): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(o.seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  const count = Math.floor(o.rate * o.seconds);
  const spread = o.spread ?? 0.9;
  const ampPow = o.ampPow ?? 2;
  const rise = o.rise ?? 0;
  const att = Math.max(1, Math.floor(((o.attack ?? 0.2) / 1000) * sr));
  for (let g = 0; g < count; g++) {
    const start = Math.floor(rng.next() * n);
    const f = rng.lrange(o.fLo, o.fHi);
    const tau = (rng.range(o.durLo, o.durHi) / 1000) * sr * 0.3;
    const len = Math.min(n, Math.floor(tau * 5));
    const amp = Math.pow(rng.next(), ampPow);
    const pan = (rng.next() * 2 - 1) * spread;
    const gl = amp * Math.cos((pan + 1) * Math.PI * 0.25);
    const gr = amp * Math.sin((pan + 1) * Math.PI * 0.25);
    let ph = rng.next() * TAU;
    const w0 = (TAU * f) / sr;
    let lpn = 0;
    const an = 1 - Math.exp(-w0 * 1.5);
    for (let i = 0; i < len; i++) {
      const x = i / len;
      const env = Math.exp(-i / tau) * Math.min(1, i / att);
      ph += w0 * (1 + rise * x);
      let s = Math.sin(ph) * (1 - o.noisiness);
      if (o.noisiness > 0) {
        lpn += an * (rng.next() * 2 - 1 - lpn);
        s += lpn * o.noisiness * 1.6;
      }
      s *= env;
      const idx = (start + i) % n;
      L[idx] += s * gl;
      R[idx] += s * gr;
    }
  }
  normalise(buf, 0.5);
  return buf;
}

/** peak-normalise all channels together */
export function normalise(buf: AudioBuffer, peak: number) {
  let m = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > m) m = a;
    }
  }
  if (m <= 0) return;
  const k = peak / m;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
}

/** two-pole resonator state helper */
function resonator(f: number, q: number, sr: number) {
  const w = (TAU * f) / sr;
  const r = Math.exp(-w / (2 * q));
  const a1 = 2 * r * Math.cos(w);
  const a2 = -r * r;
  let y1 = 0, y2 = 0;
  return (x: number) => {
    const y = a1 * y1 + a2 * y2 + x;
    y2 = y1;
    y1 = y;
    return y * (1 - r);
  };
}

/**
 * One wheel passing a rail joint: low thump + woody knock + steel tick + faint ring.
 * `variant` nudges the tuning so successive clicks never sound machine-gunned.
 */
export function makeRailClick(ctx: BaseAudioContext, rng: Rng, variant: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(0.42 * sr);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const k = 1 + (variant - 1) * 0.07;
  const knock = resonator(330 * k, 5, sr);
  const body = resonator(170 * k, 7, sr);
  const ring = resonator(1180 * k, 28, sr);
  let ph = 0, hp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const w = rng.next() * 2 - 1;
    // thump: sine dropping 98 → 52 Hz
    const f = 52 + 46 * Math.exp(-t / 0.03);
    ph += (TAU * f * k) / sr;
    const thump = Math.sin(ph) * Math.exp(-t / 0.055) * 0.9;
    const exc = w * Math.exp(-t / 0.004);
    hp = 0.86 * hp + w * 0.14;
    const tick = (w - hp) * Math.exp(-t / 0.006) * 0.16;
    d[i] = (thump + knock(exc) * 2.6 + body(exc) * 3.2 + ring(exc) * 0.5 + tick) * Math.min(1, i / (0.0008 * sr));
  }
  const fade = Math.floor(0.04 * sr);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  normalise(buf, 0.9);
  return buf;
}

/** Stick-slip creak (wood / hull / carriage trim): an irregular impulse train through two resonances. */
export function makeCreak(ctx: BaseAudioContext, rng: Rng, opts: { f1: number; f2: number; seconds: number }): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(opts.seconds * sr);
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  const r1 = resonator(opts.f1, 14, sr);
  const r2 = resonator(opts.f2, 18, sr);
  let next = 0;
  let period = rng.range(0.006, 0.014) * sr;
  const drift = rng.range(0.985, 1.03);
  for (let i = 0; i < n; i++) {
    let x = 0;
    if (i >= next) {
      x = rng.range(0.4, 1);
      period *= drift * rng.range(0.9, 1.12);
      period = Math.min(Math.max(period, 0.003 * sr), 0.03 * sr);
      next = i + period;
    }
    const env = hannHump(i / n);
    d[i] = (r1(x) * 8 + r2(x) * 5) * env;
  }
  normalise(buf, 0.7);
  return buf;
}

function hannHump(x: number) {
  return Math.sin(Math.PI * Math.min(1, Math.max(0, x))) ** 1.5;
}

export interface PluckOpts {
  /** 0 dark … 1 bright excitation */
  bright: number;
  /** T60 of the fundamental in seconds */
  decay: number;
  /** pick position along the string 0..0.5 (comb-filters the excitation) */
  pick: number;
  /** loop damping 0..1 (how quickly the upper partials die) */
  damp: number;
  seconds: number;
}

/** Extended Karplus-Strong plucked string rendered to a mono buffer. */
export function makePluck(ctx: BaseAudioContext, rng: Rng, freq: number, o: PluckOpts): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(o.seconds * sr);
  const buf = ctx.createBuffer(1, n, sr);
  const out = buf.getChannelData(0);
  const S = 0.5 * o.damp; // loop low-pass mix → phase delay ≈ S samples
  const period = sr / freq;
  let L = Math.floor(period - S - 0.05);
  if (L < 2) L = 2;
  let frac = period - S - L;
  if (frac < 0.05) frac = 0.05;
  const C = (1 - frac) / (1 + frac);
  const line = new Float32Array(L);
  // excitation: low-passed noise burst, comb-filtered by the pick position
  let lp = 0;
  const a = 0.08 + 0.9 * o.bright;
  const exc = new Float32Array(L);
  for (let i = 0; i < L; i++) {
    lp += a * (rng.next() * 2 - 1 - lp);
    exc[i] = lp;
  }
  const pk = Math.max(1, Math.round(o.pick * L));
  let mean = 0;
  for (let i = 0; i < L; i++) {
    line[i] = exc[i] - exc[(i + L - pk) % L];
    mean += line[i];
  }
  mean /= L;
  for (let i = 0; i < L; i++) line[i] -= mean;
  const rho = Math.pow(10, -3 / (freq * o.decay));
  let prev = 0, apIn = 0, apOut = 0, idx = 0;
  for (let i = 0; i < n; i++) {
    const x = line[idx];
    const y = (1 - S) * x + S * prev;
    prev = x;
    const ap = C * y + apIn - C * apOut;
    apIn = y;
    apOut = ap;
    line[idx] = ap * rho;
    out[i] = x;
    if (++idx >= L) idx = 0;
  }
  const att = Math.floor(0.0015 * sr);
  for (let i = 0; i < att; i++) out[i] *= i / att;
  const fade = Math.floor(0.12 * sr);
  for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade;
  normalise(buf, 0.8);
  return buf;
}

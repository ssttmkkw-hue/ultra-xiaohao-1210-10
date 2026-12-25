/**
 * Audio core: context-agnostic graph plumbing shared by ambiences, music and sfx.
 *
 *   sources → Layer (dry / room / hall fade gains) → bus (dry / room-send / hall-send)
 *           → master volume → mute → gentle compressor → make-up → soft clip → destination
 *
 * Everything is built against a `BaseAudioContext`, so the very same code renders
 * in an `OfflineAudioContext` for automated measurement (tools/audio-check.mjs).
 */
import { makeImpulse, makeNoise, type NoiseKind } from './buffers';

/** how far ahead of `currentTime` one-shot events are scheduled (seconds) */
export const LOOKAHEAD = 0.2;

export const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const dB = (d: number) => Math.pow(10, d / 20);

/** Small seedable PRNG (mulberry32) — deterministic renders for the offline checker. */
export class Rng {
  private s: number;
  constructor(seed?: number) {
    this.s = (seed ?? Math.floor(Math.random() * 4294967296)) >>> 0 || 1;
  }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  /** log-uniform (good for frequencies / intervals) */
  lrange(a: number, b: number) {
    return a * Math.pow(b / a, this.next());
  }
  int(a: number, b: number) {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length) % arr.length];
  }
  chance(p: number) {
    return this.next() < p;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
  /** weighted pick: weights need not be normalised */
  weighted<T>(items: readonly T[], weights: readonly number[]): T {
    let sum = 0;
    for (const w of weights) sum += w;
    let r = this.next() * sum;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }
}

/* ───────────────────────── AudioParam helpers ───────────────────────── */

/** continuous move towards a value (never clicks, safe to call repeatedly) */
export function tgt(p: AudioParam, v: number, t: number, tc = 0.08) {
  p.setTargetAtTime(v, t, tc);
}

/** percussive envelope: linear attack, exponential decay (`d` ≈ time to −40 dB) */
export function perc(p: AudioParam, t: number, peak: number, a: number, d: number) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.setTargetAtTime(0, t + a, d / 4.6);
}

/** attack – hold – release with linear segments */
export function ahr(p: AudioParam, t: number, peak: number, a: number, h: number, r: number) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(peak, t + a);
  p.setValueAtTime(peak, t + a + h);
  p.linearRampToValueAtTime(0, t + a + h + r);
}

/** arbitrary envelope: fn(x∈0..1) sampled into a value curve */
export function curve(p: AudioParam, t: number, dur: number, fn: (x: number) => number, n = 48) {
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) arr[i] = fn(i / (n - 1));
  p.setValueCurveAtTime(arr, t, dur);
}

/** smooth hump 0 → 1 → 0 with adjustable skew (peak position 0..1) */
export function hump(x: number, peakAt = 0.5) {
  const y = x < peakAt ? x / peakAt : 1 - (x - peakAt) / (1 - peakAt);
  return y <= 0 ? 0 : y * y * (3 - 2 * y);
}

/**
 * Click-free fader that tracks its own value analytically (never reads
 * `param.value`, which is unreliable across browsers during automation).
 */
export class Fader {
  private v0: number;
  private v1: number;
  private t0 = 0;
  private t1 = 0;
  constructor(
    private params: AudioParam[],
    initial: number,
  ) {
    this.v0 = this.v1 = initial;
    for (const p of params) p.value = initial;
  }
  value(now: number) {
    if (now >= this.t1) return this.v1;
    if (now <= this.t0) return this.v0;
    return lerp(this.v0, this.v1, (now - this.t0) / (this.t1 - this.t0));
  }
  get target() {
    return this.v1;
  }
  to(v: number, dur: number, now: number) {
    const cur = this.value(now);
    const d = Math.max(0.01, dur);
    for (const p of this.params) {
      p.cancelScheduledValues(now);
      p.setValueAtTime(cur, now);
      p.linearRampToValueAtTime(v, now + d);
    }
    this.v0 = cur;
    this.v1 = v;
    this.t0 = now;
    this.t1 = now + d;
  }
}

/* ───────────────────────── Scope: tracked node factory ───────────────────────── */

export interface Stats {
  /** live AudioNodes created through scopes */
  nodes: number;
  /** live scopes (layers + one-shot voices) */
  scopes: number;
  /** live one-shot voices */
  voices: number;
  /** live layers (ambience / music instances + the sfx layer) */
  layers: number;
}

export type PanNode = AudioNode & { pan: AudioParam };

export interface SrcOpts {
  /** start time (default: now) */
  t0?: number;
  /** stop time (default: never) */
  t1?: number;
  rate?: number;
  loop?: boolean;
  offset?: number;
}

/** Owns a set of nodes; `dispose()` stops sources and disconnects everything. */
export class Scope {
  readonly ctx: BaseAudioContext;
  readonly rng: Rng;
  private nodes: AudioNode[] = [];
  private srcs: AudioScheduledSourceNode[] = [];
  disposed = false;

  constructor(readonly core: Core) {
    this.ctx = core.ctx;
    this.rng = core.rng;
    core.stats.scopes++;
  }

  add<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    this.core.stats.nodes++;
    return n;
  }

  gain(v = 1) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return this.add(g);
  }

  filter(type: BiquadFilterType, freq: number, q = 0.707, gainDb = 0) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = Math.min(freq, this.ctx.sampleRate * 0.45);
    f.Q.value = q;
    f.gain.value = gainDb;
    return this.add(f);
  }

  lp(freq: number, q = 0.707) {
    return this.filter('lowpass', freq, q);
  }
  hp(freq: number, q = 0.707) {
    return this.filter('highpass', freq, q);
  }
  bp(freq: number, q = 1) {
    return this.filter('bandpass', freq, q);
  }

  osc(type: OscillatorType | PeriodicWave, freq: number, o: SrcOpts = {}) {
    const n = this.ctx.createOscillator();
    if (typeof type === 'string') n.type = type as OscillatorType;
    else n.setPeriodicWave(type);
    n.frequency.value = freq;
    n.start(o.t0 ?? this.ctx.currentTime);
    if (o.t1 !== undefined) n.stop(o.t1);
    this.srcs.push(n);
    return this.add(n);
  }

  /** play a buffer (loops by default when no stop time is given) */
  buf(buffer: AudioBuffer, o: SrcOpts = {}) {
    const n = this.ctx.createBufferSource();
    n.buffer = buffer;
    n.loop = o.loop ?? o.t1 === undefined;
    if (o.rate !== undefined) n.playbackRate.value = o.rate;
    const off = o.offset ?? (n.loop ? this.rng.next() * Math.max(0, buffer.duration - 0.05) : 0);
    n.start(o.t0 ?? this.ctx.currentTime, off);
    if (o.t1 !== undefined) n.stop(o.t1);
    this.srcs.push(n);
    return this.add(n);
  }

  /** looping decorrelated-stereo noise, started at a random phase */
  noise(kind: NoiseKind, o: SrcOpts = {}) {
    return this.buf(this.core.noise(kind), {
      ...o,
      loop: true,
      rate: o.rate ?? this.rng.range(0.92, 1.08),
      offset: o.offset ?? this.rng.next() * 4,
    });
  }

  pan(v = 0): PanNode {
    const c = this.ctx as BaseAudioContext & { createStereoPanner?: () => StereoPannerNode };
    if (typeof c.createStereoPanner === 'function') {
      const p = c.createStereoPanner();
      p.pan.value = clamp(v, -1, 1);
      return this.add(p);
    }
    // very old WebKit: no panner → centre, but keep an automatable dummy param
    const g = this.ctx.createGain() as GainNode & { pan: AudioParam };
    g.pan = this.ctx.createGain().gain;
    return this.add(g);
  }

  delay(time: number, max = 1) {
    const d = this.ctx.createDelay(max);
    d.delayTime.value = time;
    return this.add(d);
  }

  /** connect a → b → c …; returns the last node */
  chain<T extends AudioNode>(...n: [...AudioNode[], T]): T {
    for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]);
    return n[n.length - 1] as T;
  }

  /** route `src` into `dest` through a fresh gain; returns that gain */
  send(src: AudioNode, dest: AudioNode, amount: number) {
    const g = this.gain(amount);
    src.connect(g);
    g.connect(dest);
    return g;
  }

  /** sine LFO → param (adds to the param's value) */
  lfo(freq: number, depth: number, target: AudioParam, type: OscillatorType = 'sine') {
    const o = this.osc(type, freq);
    const g = this.gain(depth);
    o.connect(g);
    g.connect(target);
    return { osc: o, depth: g };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.srcs) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.core.stats.nodes -= this.nodes.length;
    this.core.stats.scopes--;
    this.nodes.length = 0;
    this.srcs.length = 0;
  }
}

/* ───────────────────────── Layer: a fading, self-scheduling sub-mix ───────────────────────── */

export type BusName = 'music' | 'ambience' | 'sfx';

interface Ticker {
  next: number;
  fn: (t: number) => number;
}
interface Wander {
  next: number;
  step: (t: number) => number;
}
interface Param {
  target: number;
  value: number;
  applied: number;
  smooth: number;
  fn: (v: number, now: number) => void;
}

/**
 * A layer is one ambience / one music cue / the sfx pool. It owns its nodes,
 * its one-shot voices and its schedulers; nothing survives `dispose()`.
 */
export class Layer extends Scope {
  /** content inputs (post-fade → bus) */
  readonly dry: GainNode;
  readonly room: GainNode;
  readonly hall: GainNode;
  readonly fader: Fader;
  /** absolute time after which the engine disposes this layer (set by fadeOut) */
  dieAt = Infinity;
  /** nominal level of this layer when fully faded in */
  trim = 1;
  maxVoices = 28;

  private voices: { scope: Scope; end: number }[] = [];
  private tickers: Ticker[] = [];
  private wanders: Wander[] = [];
  private params = new Map<string, Param>();
  private hooks: ((now: number, dt: number) => void)[] = [];
  private lastParamApply = -1;

  constructor(core: Core, bus: BusName, initial = 0) {
    super(core);
    core.stats.layers++;
    this.dry = this.gain(initial);
    this.room = this.gain(initial);
    this.hall = this.gain(initial);
    this.dry.connect(core.bus[bus].dry);
    this.room.connect(core.bus[bus].room);
    this.hall.connect(core.bus[bus].hall);
    this.fader = new Fader([this.dry.gain, this.room.gain, this.hall.gain], initial);
  }

  get now() {
    return this.ctx.currentTime;
  }

  fadeIn(dur: number) {
    this.dieAt = Infinity;
    this.fader.to(this.trim, dur, this.now);
  }

  fadeOut(dur: number) {
    const now = this.now;
    this.fader.to(0, dur, now);
    this.dieAt = now + Math.max(0.01, dur) + 0.08;
  }

  /** a short-lived child scope, disposed automatically `dur` seconds after `t` */
  voice(t: number, dur: number, force = false): Scope | null {
    if (this.disposed) return null;
    if (!force && this.voices.length >= this.maxVoices) return null;
    const scope = new Scope(this.core);
    this.voices.push({ scope, end: t + dur + 0.05 });
    this.core.stats.voices++;
    return scope;
  }

  get voiceCount() {
    return this.voices.length;
  }

  /** periodic / random event generator: `fn(t)` schedules at `t` and returns the delay to the next call */
  every(first: number, fn: (t: number) => number) {
    this.tickers.push({ next: this.now + first, fn });
  }

  /** slow random walk of a param between lo..hi; new target every ~period s */
  wander(p: AudioParam, lo: number, hi: number, period: number, opts: { log?: boolean; tc?: number; bias?: number } = {}) {
    const rng = this.rng;
    const start = opts.log ? rng.lrange(lo, hi) : rng.range(lo, hi);
    p.value = start;
    this.wanders.push({
      next: this.now + rng.range(0, period),
      step: (t) => {
        let x = rng.next();
        if (opts.bias) x = Math.pow(x, opts.bias);
        const v = opts.log ? lo * Math.pow(hi / lo, x) : lerp(lo, hi, x);
        const gap = period * rng.range(0.5, 1.6);
        p.setTargetAtTime(v, t, opts.tc ?? gap * 0.45);
        return gap;
      },
    });
  }

  /** declare a continuous parameter (0..1) with smoothing; `fn` maps it onto AudioParams */
  param(name: string, def: number, fn: (v: number, now: number) => void, smooth = 0.3) {
    this.params.set(name, { target: def, value: def, applied: NaN, smooth, fn });
    fn(def, this.now);
    this.params.get(name)!.applied = def;
  }

  setParam(name: string, v: number, immediate = false) {
    const p = this.params.get(name);
    if (!p || !Number.isFinite(v)) return;
    p.target = clamp(v, 0, 1);
    if (immediate) {
      p.value = p.target;
      p.applied = p.target;
      p.fn(p.value, this.now);
    }
  }

  getParam(name: string) {
    return this.params.get(name)?.value ?? 0;
  }

  onUpdate(fn: (now: number, dt: number) => void) {
    this.hooks.push(fn);
  }

  update(now: number, dt: number) {
    if (this.disposed) return;
    // finished voices
    if (this.voices.length) {
      for (let i = this.voices.length - 1; i >= 0; i--) {
        if (now > this.voices[i].end) {
          this.voices[i].scope.dispose();
          this.voices.splice(i, 1);
          this.core.stats.voices--;
        }
      }
    }
    // smoothed params (throttled so automation timelines stay short)
    const k = 1 - Math.exp(-Math.max(dt, 0.001) / 0.3);
    const due = now - this.lastParamApply >= 0.04;
    for (const p of this.params.values()) {
      if (p.value !== p.target) {
        const kk = p.smooth === 0.3 ? k : 1 - Math.exp(-Math.max(dt, 0.001) / p.smooth);
        p.value += (p.target - p.value) * kk;
        if (Math.abs(p.target - p.value) < 5e-4) p.value = p.target;
      }
      if (due && p.applied !== p.value) {
        p.applied = p.value;
        p.fn(p.value, now);
      }
    }
    if (due) this.lastParamApply = now;
    for (const h of this.hooks) h(now, dt);
    const horizon = now + LOOKAHEAD;
    for (const w of this.wanders) {
      if (w.next < horizon) w.next = Math.max(w.next, now) + w.step(Math.max(w.next, now + 0.01));
    }
    for (const tk of this.tickers) {
      if (tk.next < now - 1.5) tk.next = now; // after a long pause: do not burst-fire the backlog
      let guard = 0;
      while (tk.next < horizon && guard++ < 12) {
        const t = Math.max(tk.next, now + 0.012);
        tk.next = t + Math.max(0.004, tk.fn(t));
      }
    }
  }

  override dispose() {
    if (this.disposed) return;
    for (const v of this.voices) v.scope.dispose();
    this.core.stats.voices -= this.voices.length;
    this.core.stats.layers--;
    this.voices.length = 0;
    this.tickers.length = 0;
    this.wanders.length = 0;
    this.hooks.length = 0;
    this.params.clear();
    super.dispose();
  }
}

/* ───────────────────────── Core graph ───────────────────────── */

interface BusNodes {
  dry: GainNode;
  room: GainNode;
  hall: GainNode;
}

/** make-up gain of Chrome/WebKit's DynamicsCompressor for the settings below is ≈ +3.1 dB; undo it. */
const COMP_TRIM = 0.7;

export class Core {
  readonly ctx: BaseAudioContext;
  readonly rng: Rng;
  readonly sr: number;
  readonly stats: Stats = { nodes: 0, scopes: 0, voices: 0, layers: 0 };
  readonly bus: Record<BusName, BusNodes>;
  readonly master: GainNode;
  readonly muteFader: Fader;
  /** raw taps (pre-master) for meters / the dev page */
  readonly out: AudioNode;

  private noiseBufs: Partial<Record<NoiseKind, AudioBuffer>> = {};
  private cache = new Map<string, AudioBuffer>();
  private waves = new Map<string, PeriodicWave>();
  private baseNodes: AudioNode[] = [];

  constructor(ctx: BaseAudioContext, seed?: number) {
    this.ctx = ctx;
    this.sr = ctx.sampleRate;
    this.rng = new Rng(seed);

    const g = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      this.baseNodes.push(n);
      return n;
    };

    this.master = g(1);
    const mute = g(1);
    this.muteFader = new Fader([mute.gain], 1);

    // gentle glue + safety: soft-knee compressor, then a transparent-below-0.8 soft clipper
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9;
    comp.knee.value = 9;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    const post = g(COMP_TRIM);
    const clip = ctx.createWaveShaper();
    clip.curve = softClipCurve();
    this.baseNodes.push(comp, clip);
    this.master.connect(mute);
    mute.connect(comp);
    comp.connect(post);
    post.connect(clip);
    clip.connect(ctx.destination);
    this.out = clip;

    // shared reverbs with generated impulse responses
    const roomIn = g(1);
    const hallIn = g(1);
    const room = ctx.createConvolver();
    room.normalize = false;
    room.buffer = makeImpulse(ctx, this.rng, { seconds: 0.7, rt60: 0.5, predelay: 0.004, lpStart: 7000, lpEnd: 2200, early: 6 });
    const hall = ctx.createConvolver();
    hall.normalize = false;
    hall.buffer = makeImpulse(ctx, this.rng, { seconds: 3.4, rt60: 3.0, predelay: 0.022, lpStart: 6500, lpEnd: 900, early: 0 });
    const roomRet = g(0.9);
    const hallRet = g(0.9);
    this.baseNodes.push(room, hall);
    roomIn.connect(room);
    room.connect(roomRet);
    roomRet.connect(this.master);
    hallIn.connect(hall);
    hall.connect(hallRet);
    hallRet.connect(this.master);

    const mk = (): BusNodes => {
      const b = { dry: g(1), room: g(1), hall: g(1) };
      b.dry.connect(this.master);
      b.room.connect(roomIn);
      b.hall.connect(hallIn);
      return b;
    };
    this.bus = { music: mk(), ambience: mk(), sfx: mk() };
  }

  get now() {
    return this.ctx.currentTime;
  }

  setBusGain(bus: BusName, gain: number) {
    const b = this.bus[bus];
    const t = this.now;
    tgt(b.dry.gain, gain, t, 0.03);
    tgt(b.room.gain, gain, t, 0.03);
    tgt(b.hall.gain, gain, t, 0.03);
  }

  setMasterGain(gain: number) {
    tgt(this.master.gain, gain, this.now, 0.03);
  }

  noise(kind: NoiseKind): AudioBuffer {
    let b = this.noiseBufs[kind];
    if (!b) b = this.noiseBufs[kind] = makeNoise(this.ctx, this.rng, kind, kind === 'brown' ? 6.3 : 5.1);
    return b;
  }

  /** lazily generated, cached procedural buffer */
  cached(key: string, make: () => AudioBuffer, maxEntries = 48): AudioBuffer {
    let b = this.cache.get(key);
    if (b) {
      // refresh LRU order
      this.cache.delete(key);
      this.cache.set(key, b);
      return b;
    }
    b = make();
    this.cache.set(key, b);
    if (this.cache.size > maxEntries) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) this.cache.delete(first);
    }
    return b;
  }

  /** cached PeriodicWave from harmonic amplitudes (index 0 = fundamental) */
  wave(key: string, partials: number[]): PeriodicWave {
    let w = this.waves.get(key);
    if (!w) {
      const real = new Float32Array(partials.length + 1);
      const imag = new Float32Array(partials.length + 1);
      for (let i = 0; i < partials.length; i++) imag[i + 1] = partials[i];
      w = this.ctx.createPeriodicWave(real, imag, { disableNormalization: false });
      this.waves.set(key, w);
    }
    return w;
  }

  dispose() {
    for (const n of this.baseNodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.cache.clear();
    this.waves.clear();
    this.noiseBufs = {};
  }
}

function softClipCurve() {
  const n = 2049;
  const c = new Float32Array(n);
  const knee = 0.8;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    // identity below the knee, then a smooth approach to 0.98
    const y = a <= knee ? a : knee + (0.98 - knee) * Math.tanh((a - knee) / (0.98 - knee));
    c[i] = x < 0 ? -y : y;
  }
  return c;
}

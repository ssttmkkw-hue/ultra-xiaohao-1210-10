/**
 * Audio bench: audition every ambience / cue / sfx by ear, and expose
 * `window.__audio` for tools/audio-check.mjs (offline renders + live leak tests).
 *
 *   http://localhost:5173/src/audio/dev/index.html
 */
import { WebAudioEngine } from '../engine';
import { AMBIENCE_IDS } from '../ambience';
import { CUE_IDS } from '../music/cues';
import { SFX_IDS } from '../sfx';
import type { AmbienceId, Bus, MusicId, SfxId } from '../types';

type Op =
  | { t: number; op: 'ambience'; id: AmbienceId; fade?: number; params?: Record<string, number> }
  | { t: number; op: 'param'; name: string; value: number }
  | { t: number; op: 'ramp'; name: string; from: number; to: number; dur: number }
  | { t: number; op: 'music'; id: MusicId; fade?: number }
  | { t: number; op: 'sfx'; id: SfxId; opts?: { volume?: number; pan?: number; pitch?: number } }
  | { t: number; op: 'volume'; bus: Bus; value: number }
  | { t: number; op: 'muted'; value: boolean };

interface RenderSpec {
  seconds: number;
  sampleRate?: number;
  seed?: number;
  step?: number;
  volumes?: Partial<Record<Bus, number>>;
  script: Op[];
}

const PARAMS: Record<string, string[]> = {
  train: ['speed', 'tunnel'],
  cabin: ['thrust', 'altitude', 'ground'],
  'wind-high': ['speed', 'altitude'],
  ocean: ['intensity'],
  waterfall: ['distance'],
  road: ['speed'],
  'kyoto-tea': ['rain'],
  'kyoto-street': ['rain'],
};

function apply(engine: WebAudioEngine, o: Op, ramps: { name: string; from: number; to: number; t0: number; dur: number }[]) {
  switch (o.op) {
    case 'ambience':
      engine.setAmbience(o.id, { fade: o.fade, params: o.params });
      break;
    case 'param':
      engine.setParam(o.name, o.value);
      break;
    case 'ramp':
      ramps.push({ name: o.name, from: o.from, to: o.to, t0: o.t, dur: o.dur });
      break;
    case 'music':
      engine.setMusic(o.id, { fade: o.fade });
      break;
    case 'sfx':
      engine.sfx(o.id, o.opts);
      break;
    case 'volume':
      engine.setVolume(o.bus, o.value);
      break;
    case 'muted':
      engine.setMuted(o.value);
      break;
  }
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}

/** render a scripted session through the real engine into an OfflineAudioContext */
async function render(spec: RenderSpec) {
  const sr = spec.sampleRate ?? 44100;
  const step = spec.step ?? 0.05;
  const frames = Math.floor(spec.seconds * sr);
  const ctx = new OfflineAudioContext(2, frames, sr);
  const engine = new WebAudioEngine({ context: ctx, seed: spec.seed ?? 20261210 });
  const vols: Record<Bus, number> = { master: 0.85, music: 0.55, ambience: 0.8, voice: 0.8, sfx: 0.7, ...(spec.volumes ?? {}) };
  for (const b of Object.keys(vols) as Bus[]) engine.setVolume(b, vols[b]);
  const script = spec.script.slice().sort((a, b) => a.t - b.t);
  const ramps: { name: string; from: number; to: number; t0: number; dur: number }[] = [];
  let si = 0;
  const statsLog: { t: number; nodes: number; voices: number; layers: number }[] = [];
  let maxNodes = 0;
  let maxVoices = 0;
  const tick = (t: number) => {
    while (si < script.length && script[si].t <= t + 1e-6) apply(engine, script[si++], ramps);
    for (const r of ramps) {
      const x = Math.min(1, Math.max(0, (t - r.t0) / r.dur));
      if (t >= r.t0 && t <= r.t0 + r.dur + step) engine.setParam(r.name, r.from + (r.to - r.from) * x);
    }
    engine.update(step);
    const s = engine.debugStats();
    maxNodes = Math.max(maxNodes, s.nodes);
    maxVoices = Math.max(maxVoices, s.voices);
    if (Math.abs(t - Math.round(t)) < step / 2) statsLog.push({ t: Math.round(t), nodes: s.nodes, voices: s.voices, layers: s.layers });
  };
  // ops at t=0 are applied before unlock on purpose: exercises the "remember until unlocked" path
  while (si < script.length && script[si].t <= 0) apply(engine, script[si++], ramps);
  await engine.unlock();
  tick(0);
  const steps = Math.floor(spec.seconds / step);
  for (let k = 1; k < steps; k++) {
    const t = k * step;
    void ctx.suspend(t).then(() => {
      tick(t);
      void ctx.resume();
    });
  }
  const t0 = performance.now();
  const buf = await ctx.startRendering();
  const renderMs = performance.now() - t0;
  const L = buf.getChannelData(0);
  const R = buf.getChannelData(1);
  let peak = 0;
  let bad = 0;
  const pcm = new Int16Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    const l = L[i];
    const r = R[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      bad++;
      continue;
    }
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    pcm[i * 2] = Math.max(-32768, Math.min(32767, Math.round(l * 32767)));
    pcm[i * 2 + 1] = Math.max(-32768, Math.min(32767, Math.round(r * 32767)));
  }
  const final = engine.debugStats();
  engine.dispose();
  return {
    sampleRate: sr,
    frames,
    peak,
    bad,
    renderMs,
    maxNodes,
    maxVoices,
    finalNodes: final.nodes,
    statsLog,
    pcm: toBase64(new Uint8Array(pcm.buffer)),
  };
}

/** live (real-time) engine for leak / lifecycle tests and for the audition UI */
let live: WebAudioEngine | null = null;
let raf = 0;
function ensureLive() {
  if (live) return live;
  live = new WebAudioEngine();
  let last = performance.now();
  // setInterval rather than rAF so the headless checker keeps ticking without a visible frame
  raf = window.setInterval(() => {
    const now = performance.now();
    live?.update(Math.min(0.1, (now - last) / 1000));
    last = now;
  }, 16);
  return live;
}

const api = {
  render,
  ambiences: AMBIENCE_IDS,
  cues: CUE_IDS,
  sfx: SFX_IDS,
  params: PARAMS,
  live: ensureLive,
  stats: () => live?.debugStats() ?? null,
  disposeLive() {
    window.clearInterval(raf);
    live?.dispose();
    live = null;
  },
  ready: true,
};
(window as unknown as { __audio: typeof api }).__audio = api;

/* ───────────────────────── audition UI ───────────────────────── */

function ui() {
  const root = document.getElementById('app')!;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', parent: HTMLElement = root) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    parent.appendChild(e);
    return e;
  };
  el('h1', 'World Roamer — audio bench');
  el('p', '全部声音为运行时合成。点任意按钮开始（首次点击解锁音频）。');

  let curAmb: string | null = null;
  let curMusic: string | null = null;
  const paramBox = document.createElement('div');

  el('h2', 'AMBIENCE');
  const ambRow = el('div');
  ambRow.className = 'row';
  const ambBtns = new Map<string, HTMLButtonElement>();
  const showParams = () => {
    paramBox.innerHTML = '';
    for (const name of PARAMS[curAmb ?? ''] ?? []) {
      const lab = el('label', name, paramBox);
      const inp = el('input', '', lab);
      inp.type = 'range';
      inp.min = '0';
      inp.max = '1';
      inp.step = '0.01';
      inp.value = '0.5';
      inp.oninput = () => ensureLive().setParam(name, +inp.value);
    }
  };
  for (const id of [...AMBIENCE_IDS, 'none'] as AmbienceId[]) {
    const b = el('button', id, ambRow);
    ambBtns.set(id, b);
    b.onclick = () => {
      const e = ensureLive();
      void e.unlock();
      e.setAmbience(id);
      curAmb = id === 'none' ? null : id;
      ambBtns.forEach((x, k) => x.classList.toggle('on', k === curAmb));
      showParams();
    };
  }
  root.appendChild(paramBox);

  el('h2', 'MUSIC');
  const musRow = el('div');
  musRow.className = 'row';
  const musBtns = new Map<string, HTMLButtonElement>();
  for (const id of [...CUE_IDS, 'off']) {
    const b = el('button', id, musRow);
    musBtns.set(id, b);
    b.onclick = () => {
      const e = ensureLive();
      void e.unlock();
      e.setMusic(id === 'off' ? null : (id as MusicId));
      curMusic = id === 'off' ? null : id;
      musBtns.forEach((x, k) => x.classList.toggle('on', k === curMusic));
    };
  }

  el('h2', 'SFX');
  const sfxRow = el('div');
  sfxRow.className = 'row';
  for (const id of SFX_IDS) {
    const b = el('button', id, sfxRow);
    b.onclick = () => {
      const e = ensureLive();
      void e.unlock().then(() => e.sfx(id));
    };
  }

  el('h2', 'MIX');
  const mix = el('div');
  const defaults: Record<Bus, number> = { master: 0.85, music: 0.55, ambience: 0.8, voice: 0.8, sfx: 0.7 };
  for (const bus of Object.keys(defaults) as Bus[]) {
    const lab = el('label', bus, mix);
    const inp = el('input', '', lab);
    inp.type = 'range';
    inp.min = '0';
    inp.max = '1';
    inp.step = '0.01';
    inp.value = String(defaults[bus]);
    inp.oninput = () => ensureLive().setVolume(bus, +inp.value);
    ensureLive().setVolume(bus, defaults[bus]);
  }
  const speak = el('button', 'speak');
  speak.onclick = () => ensureLive().speak?.('欢迎来到世界漫游者。');
  const meter = el('div');
  meter.id = 'meter';
  const bar = el('i', '', meter);
  const stats = el('div');
  stats.id = 'stats';

  let analyser: AnalyserNode | null = null;
  let data: Float32Array<ArrayBuffer> | null = null;
  window.setInterval(() => {
    const e = live;
    if (!e) return;
    const s = e.debugStats();
    if (!analyser && e.outputNode) {
      analyser = e.outputNode.context.createAnalyser();
      analyser.fftSize = 2048;
      e.outputNode.connect(analyser);
      data = new Float32Array(analyser.fftSize);
    }
    let db = -120;
    if (analyser && data) {
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      db = 10 * Math.log10(sum / data.length + 1e-12);
    }
    bar.style.width = `${Math.max(0, Math.min(100, ((db + 60) / 60) * 100))}%`;
    stats.textContent = `ctx ${s.state}  t=${s.time.toFixed(1)}s  rms ${db.toFixed(1)} dBFS  nodes ${s.nodes}  voices ${s.voices}  layers ${s.layers}  dying ${s.dying}`;
  }, 100);
}

if (!new URLSearchParams(location.search).has('headless')) ui();

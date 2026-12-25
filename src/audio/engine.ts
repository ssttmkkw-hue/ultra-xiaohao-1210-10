/**
 * WebAudio implementation of the AudioEngine contract.
 *
 * - The AudioContext is created lazily inside `unlock()` (a user gesture);
 *   everything requested before that is remembered and applied afterwards.
 * - All sound is synthesised (see ./ambience, ./music, ./sfx) — no files.
 * - The context is injectable (`new WebAudioEngine({ context })`) so the same
 *   engine renders in an OfflineAudioContext for tools/audio-check.mjs.
 */
import { NullAudio } from './index';
import { createAmbience, isAmbience } from './ambience';
import { Core, Layer, clamp, type Stats } from './core';
import { CUES, type CueId } from './music/cues';
import { MusicLayer } from './music/player';
import { playSfx } from './sfx';
import type { AmbienceId, AudioEngine, Bus, MusicId, SfxId } from './types';

export interface EngineOptions {
  /** render into this context instead of creating a live AudioContext (offline rendering / tests) */
  context?: BaseAudioContext;
  /** deterministic randomness (tests) */
  seed?: number;
}

type AC = typeof AudioContext;

function contextCtor(): AC | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AC; webkitAudioContext?: AC };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** slider value (0..1) → gain; a square law feels even across the travel */
const volToGain = (v: number) => v * v;

const GESTURES = ['pointerup', 'touchend', 'mousedown', 'keydown', 'click'] as const;

export class WebAudioEngine implements AudioEngine {
  private ctx: BaseAudioContext | null = null;
  private core: Core | null = null;
  private readonly injected: boolean;
  private readonly seed?: number;

  private vol: Record<Bus, number> = { master: 0.8, music: 0.6, ambience: 0.8, voice: 0.8, sfx: 0.7 };
  private muted = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private selfSuspended = false;

  // desired state (remembered across unlock)
  private wantAmb: Exclude<AmbienceId, 'none'> | null = null;
  private ambParams: Record<string, number> = {};
  private wantMusic: CueId | null = null;

  // live state
  private amb: Layer | null = null;
  private ambId: string | null = null;
  private music: MusicLayer | null = null;
  private musicId: CueId | null = null;
  private dying: Layer[] = [];
  private sfxLayer: Layer | null = null;
  private pendingSfx: { id: SfxId; opts?: { volume?: number; pan?: number; pitch?: number }; at: number }[] = [];

  private voices: SpeechSynthesisVoice[] | null = null;
  private disposed = false;

  constructor(opts: EngineOptions = {}) {
    this.injected = !!opts.context;
    this.seed = opts.seed;
    if (opts.context) {
      this.ctx = opts.context;
    } else if (typeof window !== 'undefined') {
      // any gesture (re)starts audio: the first one unlocks, later ones recover from interruptions
      for (const ev of GESTURES) window.addEventListener(ev, this.onGesture, { capture: true, passive: true });
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  /* ───────────────────────── unlock / lifecycle ───────────────────────── */

  get unlocked() {
    if (!this.ctx || !this.core) return false;
    return this.injected ? true : (this.ctx.state as string) === 'running';
  }

  async unlock(): Promise<void> {
    if (this.disposed) return;
    try {
      if (!this.ctx) {
        const Ctor = contextCtor();
        if (!Ctor) return;
        let ctx: AudioContext;
        try {
          ctx = new Ctor({ latencyHint: 'balanced' });
        } catch {
          ctx = new Ctor();
        }
        this.ctx = ctx;
        ctx.addEventListener('statechange', this.onState);
      }
      const ctx = this.ctx;
      let resumed: Promise<unknown> | null = null;
      if (!this.injected && ctx instanceof AudioContext) {
        if (!(this.muted && document.hidden)) this.selfSuspended = false;
        if (ctx.state !== 'running' && !this.selfSuspended) {
          // iOS / WeChat: resume() and a silent buffer must both happen synchronously inside the gesture,
          // so do them first — before any heavier graph building
          resumed = ctx.resume().catch(() => undefined);
          try {
            const src = ctx.createBufferSource();
            src.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
            src.connect(ctx.destination);
            src.start(0);
          } catch {
            /* ignore */
          }
        }
      }
      if (!this.core) this.build();
      // never hang the caller: without a gesture resume() may stay pending forever
      if (resumed) await Promise.race([resumed, new Promise((res) => setTimeout(res, 400))]);
    } catch (err) {
      console.warn('[audio] unlock failed', err);
    }
  }

  private build() {
    const ctx = this.ctx!;
    const core = (this.core = new Core(ctx, this.seed));
    core.setMasterGain(volToGain(this.vol.master));
    core.setBusGain('music', volToGain(this.vol.music));
    core.setBusGain('ambience', volToGain(this.vol.ambience));
    core.setBusGain('sfx', volToGain(this.vol.sfx));
    // set immediately (no ramp from 1) so the very first sound is at the right level
    core.master.gain.value = volToGain(this.vol.master);
    for (const b of ['music', 'ambience', 'sfx'] as const) {
      const g = volToGain(this.vol[b]);
      core.bus[b].dry.gain.value = g;
      core.bus[b].room.gain.value = g;
      core.bus[b].hall.gain.value = g;
    }
    if (this.muted) core.muteFader.to(0, 0.01, core.now);
    this.sfxLayer = new Layer(core, 'sfx', 1);
    this.sfxLayer.maxVoices = 48;
    // apply what was asked for before the context existed
    if (this.wantAmb) this.startAmbience(this.wantAmb, 1.5);
    if (this.wantMusic) this.startMusic(this.wantMusic, 2.5);
  }

  private onGesture = () => {
    const ctx = this.ctx;
    if (!ctx) {
      void this.unlock();
      return;
    }
    if (ctx instanceof AudioContext && ctx.state !== 'running' && !(this.muted && document.hidden)) {
      this.selfSuspended = false;
      void ctx.resume().catch(() => undefined);
    }
  };

  private onVisibility = () => {
    const ctx = this.ctx;
    if (!document.hidden && ctx instanceof AudioContext && ctx.state !== 'running' && !this.selfSuspended) {
      void ctx.resume().catch(() => undefined);
    }
  };

  private onState = () => {
    const ctx = this.ctx;
    if (!(ctx instanceof AudioContext)) return;
    // iOS reports 'interrupted' after calls / Siri / backgrounding; try to come back by ourselves
    if ((ctx.state as string) !== 'running' && !this.selfSuspended && !document.hidden) {
      void ctx.resume().catch(() => undefined);
    }
  };

  /* ───────────────────────── ambience ───────────────────────── */

  setAmbience(id: AmbienceId, opts?: { fade?: number; params?: Record<string, number> }) {
    const fade = clamp(opts?.fade ?? 2.5, 0, 30);
    if (id === 'none' || !isAmbience(id)) {
      this.wantAmb = null;
      this.ambParams = {};
      this.stopAmbience(fade);
      return;
    }
    if (id !== this.wantAmb) this.ambParams = {};
    this.wantAmb = id;
    if (opts?.params) Object.assign(this.ambParams, opts.params);
    if (!this.core) return;
    if (this.amb && this.ambId === id) {
      if (opts?.params) for (const k in opts.params) this.amb.setParam(k, opts.params[k]);
      return;
    }
    this.startAmbience(id, fade);
  }

  private startAmbience(id: Exclude<AmbienceId, 'none'>, fade: number) {
    const core = this.core!;
    this.stopAmbience(fade);
    try {
      const L = createAmbience(core, id, this.ambParams);
      L.fadeIn(fade);
      this.amb = L;
      this.ambId = id;
    } catch (err) {
      console.warn('[audio] ambience failed', id, err);
      this.amb = null;
      this.ambId = null;
    }
  }

  private stopAmbience(fade: number) {
    if (!this.amb) return;
    this.amb.fadeOut(fade);
    this.dying.push(this.amb);
    this.amb = null;
    this.ambId = null;
  }

  setParam(name: string, value: number) {
    if (!Number.isFinite(value)) return;
    if (this.wantAmb) this.ambParams[name] = value;
    this.amb?.setParam(name, value);
  }

  /* ───────────────────────── music ───────────────────────── */

  setMusic(id: MusicId, opts?: { fade?: number }) {
    const fade = clamp(opts?.fade ?? 4, 0, 30);
    const cue = id && Object.prototype.hasOwnProperty.call(CUES, id) ? (id as CueId) : null;
    this.wantMusic = cue;
    if (!this.core) return;
    if (cue === this.musicId && (cue === null || this.music)) return;
    if (cue) this.startMusic(cue, fade);
    else this.stopMusic(fade);
  }

  private startMusic(id: CueId, fade: number) {
    const core = this.core!;
    this.stopMusic(fade);
    try {
      // the new cue enters as the old one leaves: begin composing after a short breath
      const L = new MusicLayer(core, CUES[id].fn, this.dying.length ? Math.min(1.5, fade * 0.4) : 0.15);
      L.trim = CUES[id].trim;
      L.fadeIn(Math.min(fade, 1.5));
      this.music = L;
      this.musicId = id;
    } catch (err) {
      console.warn('[audio] music failed', id, err);
      this.music = null;
      this.musicId = null;
    }
  }

  private stopMusic(fade: number) {
    if (!this.music) {
      this.musicId = null;
      return;
    }
    this.music.fadeOut(fade);
    this.dying.push(this.music);
    this.music = null;
    this.musicId = null;
  }

  /* ───────────────────────── sfx / speech ───────────────────────── */

  sfx(id: SfxId, opts?: { volume?: number; pan?: number; pitch?: number }) {
    if (this.muted) return;
    if (!this.sfxLayer || !this.unlocked) {
      // a tap that also unlocks audio should still be heard: keep it for a moment
      if (this.pendingSfx.length < 4) this.pendingSfx.push({ id, opts, at: Date.now() });
      return;
    }
    try {
      playSfx(this.sfxLayer, id, opts);
    } catch (err) {
      console.warn('[audio] sfx failed', id, err);
    }
  }

  speak(text: string, opts?: { lang?: string; rate?: number; pitch?: number }) {
    if (this.muted || this.injected) return;
    const vol = this.vol.voice * this.vol.master;
    if (vol <= 0.001 || !text) return;
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;
    try {
      const lang = opts?.lang ?? 'zh-CN';
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      u.rate = clamp(opts?.rate ?? 0.95, 0.5, 2);
      u.pitch = clamp(opts?.pitch ?? 1, 0, 2);
      u.volume = clamp(vol, 0, 1);
      if (!this.voices || !this.voices.length) this.voices = synth.getVoices();
      const want = lang.toLowerCase().replace('_', '-');
      const base = want.split('-')[0];
      const voice =
        this.voices.find((v) => v.lang.toLowerCase().replace('_', '-') === want && v.localService) ??
        this.voices.find((v) => v.lang.toLowerCase().replace('_', '-') === want) ??
        this.voices.find((v) => v.lang.toLowerCase().startsWith(base));
      if (voice) u.voice = voice;
      // let the line sit above the score
      const core = this.core;
      if (core) {
        const duck = () => core.setBusGain('music', volToGain(this.vol.music) * 0.45);
        const restore = () => core.setBusGain('music', volToGain(this.vol.music));
        u.onstart = duck;
        u.onend = restore;
        u.onerror = restore;
      }
      synth.cancel();
      synth.speak(u);
    } catch {
      /* TTS is a nicety — never let it break the game */
    }
  }

  /* ───────────────────────── volumes / mute ───────────────────────── */

  setVolume(bus: Bus, value: number) {
    const v = clamp(Number.isFinite(value) ? value : 0, 0, 1);
    this.vol[bus] = v;
    const core = this.core;
    if (!core) return;
    if (bus === 'master') core.setMasterGain(volToGain(v));
    else if (bus !== 'voice') core.setBusGain(bus, volToGain(v));
  }

  getVolume(bus: Bus) {
    return this.vol[bus];
  }

  setMuted(muted: boolean) {
    if (muted === this.muted) return;
    this.muted = muted;
    const core = this.core;
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
    if (muted) {
      try {
        if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
      } catch {
        /* ignore */
      }
    }
    if (!core) return;
    const ctx = this.ctx;
    if (muted) {
      core.muteFader.to(0, 0.4, core.now);
      if (!this.injected && ctx instanceof AudioContext) {
        // once silent and still hidden, stop burning battery
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          if (this.muted && document.hidden && ctx.state === 'running') {
            this.selfSuspended = true;
            void ctx.suspend().catch(() => undefined);
          }
        }, 600);
      }
    } else {
      if (!this.injected && ctx instanceof AudioContext && ctx.state !== 'running') {
        this.selfSuspended = false;
        void ctx.resume().catch(() => undefined);
      }
      core.muteFader.to(1, 0.4, core.now);
    }
  }

  /* ───────────────────────── frame update ───────────────────────── */

  update(dt: number) {
    const core = this.core;
    if (!core || this.disposed) return;
    if (!this.injected && (this.ctx!.state as string) !== 'running') return;
    const now = core.now;
    if (this.pendingSfx.length) {
      const fresh = this.pendingSfx.filter((p) => Date.now() - p.at < 600);
      this.pendingSfx.length = 0;
      for (const p of fresh) this.sfx(p.id, p.opts);
    }
    this.amb?.update(now, dt);
    this.music?.update(now, dt);
    this.sfxLayer?.update(now, dt);
    if (this.dying.length) {
      for (let i = this.dying.length - 1; i >= 0; i--) {
        const L = this.dying[i];
        if (now >= L.dieAt) {
          L.dispose();
          this.dying.splice(i, 1);
        } else L.update(now, dt);
      }
    }
  }

  /* ───────────────────────── diagnostics / teardown ───────────────────────── */

  /** live node / voice counters (dev page and tools/audio-check.mjs leak tests) */
  debugStats(): Stats & { dying: number; ambience: string | null; music: string | null; state: string; time: number } {
    const s = this.core?.stats ?? { nodes: 0, scopes: 0, voices: 0, layers: 0 };
    return {
      ...s,
      dying: this.dying.length,
      ambience: this.ambId,
      music: this.musicId,
      state: this.ctx ? this.ctx.state : 'none',
      time: this.ctx ? this.ctx.currentTime : 0,
    };
  }

  /** pre-master output node, for meters in the dev page */
  get outputNode(): AudioNode | null {
    return this.core?.out ?? null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    if (!this.injected && typeof window !== 'undefined') {
      for (const ev of GESTURES) window.removeEventListener(ev, this.onGesture, { capture: true });
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
    this.amb?.dispose();
    this.music?.dispose();
    this.sfxLayer?.dispose();
    for (const L of this.dying) L.dispose();
    this.dying.length = 0;
    this.amb = this.music = this.sfxLayer = null;
    this.core?.dispose();
    const ctx = this.ctx;
    if (!this.injected && ctx instanceof AudioContext) {
      ctx.removeEventListener('statechange', this.onState);
      void ctx.close().catch(() => undefined);
    }
    this.core = null;
    this.ctx = null;
  }
}

/** Create the engine; falls back to the silent NullAudio when WebAudio is unavailable. */
export function createEngine(opts?: EngineOptions): AudioEngine {
  if (!opts?.context && !contextCtor()) return new NullAudio();
  try {
    return new WebAudioEngine(opts);
  } catch (err) {
    console.warn('[audio] WebAudio unavailable, staying silent', err);
    return new NullAudio();
  }
}

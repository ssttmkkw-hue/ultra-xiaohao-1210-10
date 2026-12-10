import * as THREE from 'three';
import { Quality } from './quality';
import { Input } from './input';
import { SceneManager } from './sceneManager';
import { PostPipeline } from '@/gfx/post';
import { createAudio, NullAudio, type AudioEngine } from '@/audio';
import type { Viewport } from './types';

/**
 * Host application: owns the renderer, the frame loop and the shared services.
 */
export class App {
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly quality = new Quality();
  readonly input: Input;
  readonly post: PostPipeline;
  readonly scenes: SceneManager;
  audio: AudioEngine = new NullAudio();
  view: Viewport = { w: 1, h: 1, aspect: 1, portrait: false };
  /** global time scale (0 pauses scenes; UI unaffected) */
  timeScale = 1;
  /** seconds since start (scaled) */
  time = 0;
  private last = 0;
  private running = false;
  private frameHooks = new Set<(dt: number) => void>();
  private audioProxy: AudioEngine;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = true;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.info.autoReset = true;

    this.quality.detect(this.renderer.getContext());
    this.input = new Input(canvas);
    this.post = new PostPipeline(this.renderer, this.quality);

    // Scenes keep a stable reference; calls are forwarded to whichever engine is current.
    this.audioProxy = new Proxy({} as AudioEngine, {
      get: (_t, prop) => {
        const v = (this.audio as any)[prop];
        return typeof v === 'function' ? v.bind(this.audio) : v;
      },
    });

    this.scenes = new SceneManager(
      {
        renderer: this.renderer,
        post: this.post,
        quality: this.quality,
        input: this.input,
        audio: this.audioProxy,
        size: this.view,
      },
      () => this.view,
    );

    this.quality.onChange = () => this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
    window.visualViewport?.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      this.audio.setMuted(document.hidden);
      if (!document.hidden) this.last = performance.now();
    });
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      console.warn('[app] WebGL context lost');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      console.warn('[app] WebGL context restored');
      this.resize(true);
    });
    this.resize(true);
  }

  /** Shared audio facade (stable across engine swaps). */
  get audioFacade() {
    return this.audioProxy;
  }

  async initAudio() {
    this.audio = await createAudio();
  }

  onFrame(fn: (dt: number) => void) {
    this.frameHooks.add(fn);
    return () => this.frameHooks.delete(fn);
  }

  resize(force = false) {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const pr = this.quality.pixelRatio;
    this.view.w = w;
    this.view.h = h;
    this.view.aspect = w / h;
    this.view.portrait = h > w;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h, pr);
    this.scenes?.resize(this.view);
    void force;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      const raw = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
      this.last = now;
      if (document.hidden) return;
      this.quality.tick(raw);
      const dt = raw * this.timeScale;
      this.time += dt;
      this.audio.update(raw);
      this.post.update(raw);
      this.scenes.update(dt, raw);
      this.scenes.render();
      for (const fn of this.frameHooks) fn(raw);
    };
    requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
  }
}

import * as THREE from 'three';
import type { GameScene, SceneContext, SceneFactory, SceneParams, Viewport } from './types';
import { Emitter } from './events';
import { clamp } from './math';

export interface TransitionOptions {
  /** seconds to cover the old scene (default 0.9) */
  out?: number;
  /** seconds to reveal the new scene (default 1.4) */
  in?: number;
  /** colour of the cover */
  color?: 'black' | 'white' | 'mist' | 'night' | THREE.Color;
  /** drifting-mist dissolve instead of a flat fade */
  mist?: boolean;
  /** minimum seconds to stay fully covered (lets a title card breathe) */
  hold?: number;
}

export interface SceneManagerEvents extends Record<string, unknown> {
  /** old scene is fully covered and about to be disposed */
  covered: { from: string | null; to: string };
  /** new scene initialised, reveal starting */
  enter: { id: string; params: SceneParams };
  /** reveal finished */
  revealed: { id: string };
  /** scene asked for something via ctx.emit */
  scene: { id: string; event: string; payload: unknown };
  loading: { id: string; active: boolean };
  error: { id: string; error: unknown };
}

const COLORS: Record<string, THREE.Color> = {
  black: new THREE.Color(0x000000),
  white: new THREE.Color(0xf4f1ea),
  mist: new THREE.Color(0xdfe5ea),
  night: new THREE.Color(0x05070d),
};

export class SceneManager extends Emitter<SceneManagerEvents> {
  current: GameScene | null = null;
  currentId: string | null = null;
  private registry = new Map<string, SceneFactory>();
  private busy = false;
  private fadeTarget = 0;
  private fadeSpeed = 1;
  private fadeResolve: (() => void) | null = null;
  private time = 0;
  /** true while a transition is in flight */
  get transitioning() {
    return this.busy;
  }

  constructor(
    private ctxBase: Omit<SceneContext, 'emit'>,
    private getView: () => Viewport,
  ) {
    super();
  }

  register(id: string, factory: SceneFactory) {
    this.registry.set(id, factory);
  }

  has(id: string) {
    return this.registry.has(id);
  }

  /** Warm the module cache for a scene the player is likely to visit next. */
  preload(id: string) {
    this.registry.get(id)?.().catch(() => {});
  }

  private fadeTo(target: number, seconds: number): Promise<void> {
    this.fadeResolve?.();
    this.fadeTarget = target;
    this.fadeSpeed = seconds <= 0 ? Infinity : 1 / seconds;
    if (seconds <= 0) {
      this.ctxBase.post.fade = target;
      return Promise.resolve();
    }
    return new Promise((res) => (this.fadeResolve = res));
  }

  /** Cover the screen without changing scene (UI can use it for dramatic beats). */
  cover(seconds = 0.8, color: TransitionOptions['color'] = 'black', mist = false) {
    this.setFadeStyle(color, mist);
    return this.fadeTo(1, seconds);
  }
  reveal(seconds = 1.2) {
    return this.fadeTo(0, seconds);
  }

  private setFadeStyle(color: TransitionOptions['color'], mist?: boolean) {
    const post = this.ctxBase.post;
    const c = color instanceof THREE.Color ? color : COLORS[color ?? 'black'];
    post.fadeColor.copy(c);
    post.fadeStyle = mist ?? color === 'mist' ? 1 : 0;
  }

  async go(id: string, params: SceneParams = {}, opts: TransitionOptions = {}): Promise<boolean> {
    if (this.busy) return false;
    const factory = this.registry.get(id);
    if (!factory) {
      console.error(`[scenes] unknown scene "${id}"`);
      return false;
    }
    this.busy = true;
    const first = this.current === null;
    try {
      this.setFadeStyle(opts.color ?? 'black', opts.mist);
      const loadPromise = factory();
      if (!first) await this.fadeTo(1, opts.out ?? 0.9);
      else this.ctxBase.post.fade = 1;
      this.fadeTarget = 1;
      this.emit('covered', { from: this.currentId, to: id });

      const started = performance.now();
      const old = this.current;
      this.current = null;
      this.currentId = null;
      if (old) {
        try {
          old.dispose();
        } catch (e) {
          console.warn('[scenes] dispose failed', e);
        }
      }
      this.ctxBase.post.resetLook();
      this.ctxBase.post.enableDepthTexture(false);

      let loadingShown = false;
      const loadTimer = window.setTimeout(() => {
        loadingShown = true;
        this.emit('loading', { id, active: true });
      }, 500);

      const mod = await loadPromise;
      const scene = new mod.default();
      const ctx: SceneContext = {
        ...this.ctxBase,
        size: this.getView(),
        emit: (event, payload) => this.emit('scene', { id, event, payload }),
      };
      await scene.init(ctx, params);
      scene.resize(this.getView());
      window.clearTimeout(loadTimer);
      if (loadingShown) this.emit('loading', { id, active: false });

      this.current = scene;
      this.currentId = id;
      this.emit('enter', { id, params });

      // let the scene render a few covered frames (shader compile, texture upload)
      await frames(3);
      const hold = (opts.hold ?? 0) * 1000 - (performance.now() - started);
      if (hold > 0) await new Promise((r) => setTimeout(r, hold));
      await this.fadeTo(0, opts.in ?? 1.4);
      this.emit('revealed', { id });
      return true;
    } catch (error) {
      console.error(`[scenes] failed to enter "${id}"`, error);
      this.emit('error', { id, error });
      this.emit('loading', { id, active: false });
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** @param dt scene time step (scaled) @param raw real frame delta used for fades */
  update(dt: number, raw = dt) {
    this.time += dt;
    const post = this.ctxBase.post;
    if (post.fade !== this.fadeTarget) {
      const d = this.fadeTarget - post.fade;
      const step = this.fadeSpeed * raw;
      post.fade = Math.abs(d) <= step ? this.fadeTarget : post.fade + Math.sign(d) * step;
      post.fade = clamp(post.fade);
    }
    if (post.fade === this.fadeTarget && this.fadeResolve) {
      const r = this.fadeResolve;
      this.fadeResolve = null;
      r();
    }
    this.current?.update(dt, this.time);
  }

  render() {
    if (this.current) this.current.render();
    else {
      const r = this.ctxBase.renderer;
      r.setRenderTarget(null);
      r.setClearColor(this.ctxBase.post.fadeColor, 1);
      r.clear();
    }
  }

  resize(view: Viewport) {
    this.current?.resize(view);
  }
}

function frames(n: number) {
  return new Promise<void>((resolve) => {
    const step = () => (--n <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  });
}

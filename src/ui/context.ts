import type { GameController, Mode } from '@/game/controller';
import type { SfxId } from '@/audio/types';
import { h, Scope } from './dom';
import { isTouch } from './util';

export interface OverlayHandle {
  name: string;
  /** called by Esc / back; must end up calling ui.popOverlay(handle) */
  close(): void;
  /** keep HUD visible underneath (light overlays such as the scene list) */
  light?: boolean;
}

export interface ConfirmOptions {
  title: string;
  text?: string;
  yes: string;
  no?: string;
}

export type ToastKind = 'info' | 'state' | 'fact';

/**
 * Shared services for UI components. One instance per mount.
 * Components receive this object and nothing else.
 */
export class UI {
  readonly scope = new Scope();
  readonly touch = isTouch();
  private overlays: OverlayHandle[] = [];
  private busyTimer = 0;
  private modeFns = new Set<(mode: Mode, prev: Mode) => void>();

  /* filled in by the components that own them */
  toast: (text: string, kind?: ToastKind) => void = () => {};
  confirm: (o: ConfirmOptions) => Promise<boolean> = async () => false;
  openJournal: (section?: string) => void = () => {};
  openSettings: () => void = () => {};
  takePhoto: () => void = () => {};
  focusInput: () => void = () => {};
  chooseCompanion: () => Promise<boolean> = async () => true;
  /** tiny state note near the HUD clock (falls back to a toast outside places) */
  stateNote: (text: string) => void = (t) => this.toast(t, 'state');
  /** white shutter flash */
  flash: () => void = () => {};
  /** bottom-centre stack shared by captions and subtitles */
  lowerSlot: HTMLElement | null = null;

  constructor(
    readonly game: GameController,
    readonly root: HTMLElement,
  ) {
    game.on('mode', ({ mode, prev }) => {
      root.dataset.mode = mode;
      this.setBusy(false);
      for (const fn of this.modeFns) fn(mode, prev);
    });
    root.dataset.mode = game.mode;
    root.classList.toggle('is-touch', this.touch);
    const syncMotion = () => root.classList.toggle('reduced', game.store.state.settings.reducedMotion);
    game.store.on('settings', syncMotion);
    game.store.on('reset', syncMotion);
    syncMotion();
  }

  get mode(): Mode {
    return this.game.mode;
  }

  get reduced() {
    return this.game.store.state.settings.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  onMode(fn: (mode: Mode, prev: Mode) => void) {
    this.modeFns.add(fn);
    return () => this.modeFns.delete(fn);
  }

  layer(cls: string): HTMLDivElement {
    const el = h('div', { class: `layer ${cls}` });
    this.root.appendChild(el);
    return el;
  }

  sfx(id: SfxId, volume?: number) {
    try {
      this.game.app.audioFacade.sfx(id, volume === undefined ? undefined : { volume });
    } catch {
      /* audio is optional */
    }
  }

  /** Hide chrome while the controller runs a transition that does not change `mode` right away. */
  setBusy(on: boolean, timeout = 9000) {
    window.clearTimeout(this.busyTimer);
    this.root.classList.toggle('is-busy', on);
    if (on) this.busyTimer = window.setTimeout(() => this.root.classList.remove('is-busy'), timeout);
  }

  /** region accent (one dot, one line, one word) */
  setAccent(hex: string | null | undefined) {
    if (hex) this.root.style.setProperty('--accent', hex);
    else this.root.style.removeProperty('--accent');
  }

  /* ───────── overlay stack (Esc closes the top one) ───────── */

  pushOverlay(o: OverlayHandle) {
    this.overlays.push(o);
    this.syncOverlay();
  }

  popOverlay(o: OverlayHandle) {
    const i = this.overlays.indexOf(o);
    if (i >= 0) this.overlays.splice(i, 1);
    this.syncOverlay();
  }

  closeTop(): boolean {
    const top = this.overlays[this.overlays.length - 1];
    if (!top) return false;
    top.close();
    return true;
  }

  get overlayOpen() {
    return this.overlays.length > 0;
  }

  hasOverlay(name: string) {
    return this.overlays.some((o) => o.name === name);
  }

  private syncOverlay() {
    this.root.classList.toggle('has-overlay', this.overlays.some((o) => !o.light));
  }
}

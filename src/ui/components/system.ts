import type { UI, ConfirmOptions, ToastKind, OverlayHandle } from '../context';
import { h, clear, setOn } from '../dom';
import { icon } from '../icons';
import { cta, link, seal } from '../widgets';
import '../styles/system.css';

/**
 * System layer: one-line toasts, the loading hairline, confirm dialog,
 * the immersive-mode exit affordance, the photo flash and the rotate hint.
 */
export function mountSystem(ui: UI) {
  const { game, root } = ui;

  /* ───────── toast ───────── */
  const toastEl = h('div.toast');
  root.appendChild(toastEl);
  const queue: { text: string; kind: ToastKind }[] = [];
  let toastBusy = false;
  const pump = () => {
    if (toastBusy) return;
    const next = queue.shift();
    if (!next) return;
    toastBusy = true;
    clear(toastEl);
    toastEl.dataset.kind = next.kind;
    toastEl.append(h('i.toast-mark'), h('span', { text: next.text }));
    if (next.kind === 'fact') toastEl.append(seal());
    setOn(toastEl, true);
    const hold = Math.min(9000, Math.max(3200, next.text.length * 130));
    window.setTimeout(
      () => {
        setOn(toastEl, false);
        window.setTimeout(() => {
          toastBusy = false;
          pump();
        }, 520);
      },
      queue.length ? Math.min(hold, 2200) : hold,
    );
  };
  ui.toast = (text, kind = 'info') => {
    if (!text) return;
    if (queue.some((q) => q.text === text)) return;
    queue.push({ text, kind });
    if (queue.length > 3) queue.splice(0, queue.length - 3);
    pump();
  };
  game.on('notice', ({ text, kind }) => ui.toast(text, kind));

  /* ───────── loading hairline ───────── */
  const loading = h('div.loading', null, h('i'), h('span', { text: '载入中' }));
  root.appendChild(loading);
  let loadTimer = 0;
  game.on('loading', ({ active }) => {
    window.clearTimeout(loadTimer);
    if (active) setOn(loading, true);
    else loadTimer = window.setTimeout(() => setOn(loading, false), 300);
  });

  /* ───────── confirm ───────── */
  ui.confirm = (o: ConfirmOptions) =>
    new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (v: boolean) => {
        if (done) return;
        done = true;
        ui.sfx(v ? 'ui-tap' : 'ui-close');
        setOn(el, false);
        ui.popOverlay(handle);
        window.setTimeout(() => el.remove(), 650);
        resolve(v);
      };
      const el = h(
        'div.overlay.confirm',
        { role: 'dialog', 'aria-modal': 'true' },
        h('div.veil', { onclick: () => finish(false) }),
        h(
          'div.confirm-body',
          null,
          h('h2.confirm-title', { text: o.title }),
          o.text ? h('p.confirm-text', { text: o.text }) : null,
          h('div.confirm-actions', null, cta(o.yes, () => finish(true), { arrow: false }), link(o.no ?? '取消', () => finish(false))),
        ),
      );
      const handle: OverlayHandle = { name: 'confirm', close: () => finish(false) };
      root.appendChild(el);
      ui.pushOverlay(handle);
      requestAnimationFrame(() => setOn(el, true));
    });

  /* ───────── immersive exit ───────── */
  const exit = h('button.immersive-exit', { type: 'button', 'aria-label': '退出沉浸模式', onclick: () => game.setImmersive(false) }, icon('immersive'), h('span', { text: '退出沉浸' }));
  root.appendChild(exit);
  let exitTimer = 0;
  const pokeExit = () => {
    if (!game.immersive || root.classList.contains('is-shooting')) return;
    setOn(exit, true);
    window.clearTimeout(exitTimer);
    exitTimer = window.setTimeout(() => setOn(exit, false), 2600);
  };
  game.on('immersive', ({ on }) => {
    root.classList.toggle('is-immersive', on);
    if (on) pokeExit();
    else setOn(exit, false);
  });
  ui.scope.on(window, 'pointermove', pokeExit, { passive: true });
  ui.scope.on(window, 'pointerdown', pokeExit, { passive: true });

  /* ───────── flash ───────── */
  const flash = h('div.flash');
  root.appendChild(flash);
  ui.flash = () => {
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
  };

  /* ───────── rotate hint (phones, portrait, during rides) ───────── */
  const HINT_KEY = 'world-roamer.ui.rotate-hint';
  let rotateEl: HTMLElement | null = null;
  const hideRotate = () => {
    if (!rotateEl) return;
    const el = rotateEl;
    rotateEl = null;
    setOn(el, false);
    window.setTimeout(() => el.remove(), 700);
  };
  ui.onMode((mode) => {
    const riding = mode === 'transit' || mode === 'flyover';
    if (!riding) return hideRotate();
    if (!ui.touch || window.innerWidth >= window.innerHeight || rotateEl) return;
    let seen = false;
    try {
      seen = !!localStorage.getItem(HINT_KEY);
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      /* private mode */
    }
    if (seen) return;
    rotateEl = h('button.rotate-hint', { type: 'button', onclick: hideRotate }, icon('rotate'), h('span', { text: '横屏观看效果更佳' }), icon('close', 'x'));
    root.appendChild(rotateEl);
    const el = rotateEl;
    window.setTimeout(() => setOn(el, true), 1800);
    window.setTimeout(hideRotate, 9500);
  });
  ui.scope.on(window, 'resize', () => {
    if (window.innerWidth > window.innerHeight) hideRotate();
  });
}


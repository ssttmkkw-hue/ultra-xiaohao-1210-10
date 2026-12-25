import { h, type Child } from './dom';
import { icon, type IconName } from './icons';

/** 44px icon button whose label appears on hover (mouse) or long-press (touch). */
export function iconButton(name: IconName, label: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  const btn = h('button', { class: `ib ${cls}`.trim(), 'aria-label': label, type: 'button' }, icon(name), h('span.tip', { text: label }));
  let timer = 0;
  let longPressed = false;
  btn.addEventListener('pointerdown', (e) => {
    longPressed = false;
    if (e.pointerType === 'mouse') return;
    timer = window.setTimeout(() => {
      longPressed = true;
      btn.classList.add('show-tip');
    }, 420);
  });
  const end = () => {
    window.clearTimeout(timer);
    if (longPressed) window.setTimeout(() => btn.classList.remove('show-tip'), 1100);
  };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('pointerleave', end);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  btn.addEventListener('click', (e) => {
    if (longPressed) {
      // a long-press only reveals the label
      longPressed = false;
      e.preventDefault();
      return;
    }
    onClick(e);
  });
  return btn;
}

export function setIcon(btn: HTMLElement, name: IconName, label?: string) {
  const old = btn.querySelector('svg.ic');
  const next = icon(name);
  if (old) old.replaceWith(next);
  else btn.prepend(next);
  if (label) {
    btn.setAttribute('aria-label', label);
    const tip = btn.querySelector('.tip');
    if (tip) tip.textContent = label;
  }
}

/** Primary action: hairline + word (+ optional second line). */
export function cta(text: string, onClick: (e: MouseEvent) => void, opts: { small?: string; arrow?: boolean; cls?: string } = {}): HTMLButtonElement {
  return h(
    'button',
    { class: `cta ${opts.cls ?? ''}`.trim(), type: 'button', onclick: onClick },
    h('i.rule'),
    h('span.cta-label', null, text, opts.small ? h('small', { text: opts.small }) : null),
    opts.arrow === false ? null : h('i.arrow', null, icon('arrowR')),
  );
}

export function link(text: string, onClick: (e: MouseEvent) => void, opts: { icon?: IconName; cls?: string } = {}): HTMLButtonElement {
  return h('button', { class: `link ${opts.icon ? 'no-rule' : ''} ${opts.cls ?? ''}`.trim(), type: 'button', onclick: onClick }, opts.icon ? icon(opts.icon) : null, h('span', { text }));
}

/** The 「实」 mark: this sentence is real-world knowledge. */
export function seal(title = '真实世界的知识'): HTMLElement {
  return h('span.seal', { title, 'aria-label': title, text: '实' });
}

export function kicker(text: string, zh = false, ...extra: Child[]): HTMLElement {
  return h('div', { class: zh ? 'kicker-zh' : 'kicker' }, text, extra);
}

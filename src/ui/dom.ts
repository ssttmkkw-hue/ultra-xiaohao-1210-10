/**
 * Tiny DOM toolkit for the vanilla UI layer.
 * `h()` never uses innerHTML for dynamic content: strings become text nodes.
 */

export type Child = Node | string | number | null | undefined | false | Child[];

export interface Attrs {
  class?: string;
  text?: string;
  style?: string;
  [key: string]: unknown;
}

/** h('div.a.b', { title: 'x', onclick: fn }, child, ...) */
export function h<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [tag, ...classes] = (spec as string).split('.');
  const el = document.createElement(tag) as HTMLElementTagNameMap[K];
  if (classes.length) el.className = classes.join(' ');
  if (attrs) {
    for (const key in attrs) {
      const v = attrs[key];
      if (v === null || v === undefined || v === false) continue;
      if (key === 'class') el.className = (el.className ? el.className + ' ' : '') + String(v);
      else if (key === 'text') el.textContent = String(v);
      else if (key === 'style') el.style.cssText = String(v);
      else if (key.startsWith('on') && typeof v === 'function') el.addEventListener(key.slice(2), v as EventListener);
      else if (v === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(parent: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(parent, c);
    else if (c instanceof Node) parent.appendChild(c);
    else parent.appendChild(document.createTextNode(String(c)));
  }
}

export function clear(el: Element) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Inline SVG from *static, trusted* markup (icons, stamp artwork built from escaped data). */
export function svgEl(markup: string, cls?: string): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  const el = t.content.firstElementChild as SVGSVGElement;
  if (cls) el.classList.add(...cls.split(' '));
  return el;
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Collects teardown callbacks (event listeners, timers, subscriptions). */
export class Scope {
  private offs: (() => void)[] = [];
  add(off: (() => unknown) | void | null) {
    if (off) this.offs.push(off as () => void);
    return off;
  }
  on<T extends EventTarget>(target: T, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions | boolean) {
    target.addEventListener(type, fn as EventListener, opts);
    this.offs.push(() => target.removeEventListener(type, fn as EventListener, opts));
  }
  timeout(fn: () => void, ms: number) {
    const id = window.setTimeout(fn, ms);
    this.offs.push(() => window.clearTimeout(id));
    return id;
  }
  dispose() {
    for (const off of this.offs.splice(0)) {
      try {
        off();
      } catch {
        /* ignore */
      }
    }
  }
}

/** Show/hide with a class so CSS owns the transition. */
export function setOn(el: Element, on: boolean, cls = 'is-on') {
  el.classList.toggle(cls, on);
}

export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

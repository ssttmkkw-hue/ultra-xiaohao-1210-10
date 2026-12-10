import { Emitter } from './events';

export interface DragEvent {
  /** delta in CSS pixels since last event */
  dx: number;
  dy: number;
  /** current position in CSS pixels */
  x: number;
  y: number;
  touch: boolean;
}

export interface InputEvents extends Record<string, unknown> {
  down: { x: number; y: number; touch: boolean };
  up: { x: number; y: number; touch: boolean };
  drag: DragEvent;
  /** multiplicative zoom factor (>1 zoom in). From wheel or pinch. */
  zoom: { factor: number; x: number; y: number };
  /** A press+release without meaningful movement. */
  tap: { x: number; y: number; touch: boolean };
  move: { x: number; y: number };
  key: { code: string; down: boolean };
}

/**
 * Unified mouse / touch / pen input bound to the render canvas.
 * UI elements sit above the canvas and consume their own events, so anything
 * arriving here is "interaction with the world".
 */
export class Input extends Emitter<InputEvents> {
  /** Normalised pointer position (-1..1, y up). Stays at last known position. */
  nx = 0;
  ny = 0;
  /** True while any pointer is pressed on the canvas. */
  down = false;
  /** Device orientation deltas (radians) if the user granted permission; else 0. */
  gyroYaw = 0;
  gyroPitch = 0;

  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private moved = 0;
  private downAt = 0;
  private el: HTMLElement;
  private cleanup: (() => void)[] = [];

  constructor(el: HTMLElement) {
    super();
    this.el = el;
    const opts: AddEventListenerOptions = { passive: false };
    const add = <K extends keyof HTMLElementEventMap>(t: K, fn: (e: HTMLElementEventMap[K]) => void, target: EventTarget = el) => {
      target.addEventListener(t, fn as EventListener, opts);
      this.cleanup.push(() => target.removeEventListener(t, fn as EventListener));
    };

    add('pointerdown', (e) => {
      el.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) {
        this.down = true;
        this.moved = 0;
        this.downAt = performance.now();
        this.setNorm(e.clientX, e.clientY);
        this.emit('down', { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' });
      } else if (this.pointers.size === 2) {
        this.pinchDist = this.currentPinch();
        this.moved = 999; // a pinch is never a tap
      }
    });

    add('pointermove', (e) => {
      this.setNorm(e.clientX, e.clientY);
      const p = this.pointers.get(e.pointerId);
      if (!p) {
        this.emit('move', { x: e.clientX, y: e.clientY });
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 1) {
        this.moved += Math.abs(dx) + Math.abs(dy);
        this.emit('drag', { dx, dy, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' });
      } else if (this.pointers.size === 2) {
        const d = this.currentPinch();
        if (this.pinchDist > 0 && d > 0) {
          const pts = [...this.pointers.values()];
          this.emit('zoom', { factor: d / this.pinchDist, x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
        }
        this.pinchDist = d;
      }
    });

    const end = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        this.down = false;
        const touch = e.pointerType !== 'mouse';
        this.emit('up', { x: e.clientX, y: e.clientY, touch });
        if (this.moved < (touch ? 12 : 5) && performance.now() - this.downAt < 600) {
          this.emit('tap', { x: e.clientX, y: e.clientY, touch });
        }
      }
      this.pinchDist = 0;
    };
    add('pointerup', end);
    add('pointercancel', end);

    add('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.emit('zoom', { factor: Math.exp(-delta * 0.0015), x: e.clientX, y: e.clientY });
    });

    add('contextmenu', (e) => e.preventDefault());

    const key = (down: boolean) => (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      this.emit('key', { code: e.code, down });
    };
    add('keydown', key(true) as any, window);
    add('keyup', key(false) as any, window);
  }

  private setNorm(x: number, y: number) {
    const r = this.el.getBoundingClientRect();
    this.nx = ((x - r.left) / r.width) * 2 - 1;
    this.ny = -(((y - r.top) / r.height) * 2 - 1);
  }

  private currentPinch() {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  dispose() {
    this.cleanup.forEach((fn) => fn());
    this.clear();
  }
}

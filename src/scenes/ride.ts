import type { SceneContext, SceneTimeline } from '@/core/types';

export interface Chapter {
  at: number;
  title: string;
  subtitle?: string;
}

/** Shared timeline for every journey: pause, skip, linger (hold the scenic segment), chapters, done-once. */
export class Ride implements SceneTimeline {
  position = 0;
  paused = false;
  linger = false;
  readonly duration: number;
  readonly chapters: Chapter[];
  /** seconds of travel motion, keeps running while lingering */
  motion = 0;
  private emitted = new Set<number>();
  private finished = false;
  private skipping = false;

  /**
   * @param base    design length in seconds
   * @param holds   scenic windows [from, to] (0..1 of the ride) in which "linger" can hold the clock
   * @param length  player setting: 0.5 short … 2 long
   */
  constructor(private ctx: SceneContext, base: number, chapters: Chapter[], private holds: [number, number][], length = 1) {
    const k = Math.min(2.5, Math.max(0.4, length || 1));
    this.duration = base * k;
    this.chapters = chapters.map((c) => ({ ...c, at: c.at * k }));
  }

  get p() {
    return this.position / this.duration;
  }

  skip() {
    this.skipping = true;
    this.paused = false;
  }

  update(dt: number) {
    if (this.finished || this.paused) return;
    this.motion += dt;
    let rate = 1;
    if (this.linger) for (const [a, b] of this.holds) if (this.p > a + (b - a) * 0.35 && this.p < b) rate = 0;
    this.position = Math.min(this.duration, this.position + dt * rate);
    this.chapters.forEach((c, i) => {
      if (this.position >= c.at && !this.emitted.has(i) && !this.skipping) {
        this.emitted.add(i);
        this.ctx.emit('chapter', { title: c.title, subtitle: c.subtitle });
      }
    });
    if (this.skipping || this.position >= this.duration) {
      this.finished = true;
      this.position = this.duration;
      this.ctx.emit('done');
    }
  }
}

/**
 * Generative score player. A cue is an endless generator function that
 * "composes" a few beats at a time: it queues note events relative to a moving
 * cursor and yields how many beats to advance. The player keeps the cursor a
 * couple of seconds ahead of the audio clock and dispatches queued events just
 * in time, so stopping a cue is instantaneous and nothing lingers.
 */
import { LOOKAHEAD, Layer, type Core, type Rng } from '../core';

export type CueFn = (m: MusicLayer) => Generator<number, void, void>;

interface Ev {
  t: number;
  fn: (t: number) => void;
}

export class MusicLayer extends Layer {
  /** seconds per beat */
  beat = 1;
  /** absolute time of the composition head */
  cursor: number;
  /** seconds since the cue started (for long-form shapes) */
  elapsed = 0;
  private queue: Ev[] = [];
  private gen: Generator<number, void, void>;
  private done = false;

  constructor(core: Core, cue: CueFn, startDelay = 0.15) {
    super(core, 'music', 0);
    this.maxVoices = 40;
    this.cursor = this.now + startDelay;
    this.gen = cue(this);
  }

  set bpm(v: number) {
    this.beat = 60 / v;
  }
  get bpm() {
    return 60 / this.beat;
  }

  /** queue `fn` at `beats` after the cursor (plus `humanise` seconds of random lateness) */
  at(beats: number, fn: (t: number) => void, humanise = 0) {
    const t = this.cursor + beats * this.beat + (humanise ? this.rng.range(0, humanise) : 0);
    this.queue.push({ t, fn });
  }

  /** queue at an absolute offset in seconds from the cursor */
  atSec(sec: number, fn: (t: number) => void) {
    this.queue.push({ t: this.cursor + sec, fn });
  }

  override update(now: number, dt: number) {
    if (this.disposed) return;
    super.update(now, dt);
    if (this.dieAt !== Infinity) return; // fading out: let what is sounding ring, compose nothing new
    this.elapsed += dt;
    if (this.cursor < now - 1) this.cursor = now + 0.1; // resumed after a long pause
    let guard = 0;
    while (!this.done && this.cursor < now + 2.5 && guard++ < 16) {
      const r = this.gen.next();
      if (r.done) {
        this.done = true;
        break;
      }
      this.cursor += Math.max(0.01, r.value) * this.beat;
    }
    if (this.queue.length) {
      const horizon = now + LOOKAHEAD;
      let due: Ev[] | null = null;
      for (let i = this.queue.length - 1; i >= 0; i--) {
        if (this.queue[i].t < horizon) {
          (due ??= []).push(this.queue[i]);
          this.queue.splice(i, 1);
        }
      }
      if (due) {
        due.sort((a, b) => a.t - b.t);
        for (const e of due) e.fn(Math.max(e.t, now + 0.012));
      }
    }
  }

  override dispose() {
    this.queue.length = 0;
    this.done = true;
    super.dispose();
  }
}

/* ───────────────────────── tiny music theory ───────────────────────── */

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  /** miyako-bushi / in scale */
  in: [0, 1, 5, 7, 8],
  /** yo scale */
  yo: [0, 2, 5, 7, 9],
  pentatonic: [0, 2, 4, 7, 9],
} as const;

export class Scale {
  constructor(
    public root: number,
    public steps: readonly number[],
  ) {}
  get size() {
    return this.steps.length;
  }
  /** midi note of a (possibly negative / multi-octave) scale degree */
  note(deg: number) {
    const n = this.steps.length;
    const d = Math.round(deg);
    const o = Math.floor(d / n);
    return this.root + 12 * o + this.steps[((d % n) + n) % n];
  }
  /** triad-like stack on a degree: `size` notes, every `step`-th scale degree */
  chord(deg: number, size = 3, step = 2) {
    return Array.from({ length: size }, (_, i) => deg + i * step);
  }
}

/** move a midi note by octaves into [lo, lo+12) */
export function fold(midi: number, lo: number) {
  let m = midi;
  while (m < lo) m += 12;
  while (m >= lo + 12) m -= 12;
  return m;
}

/** nearest chord degree (any octave) to a scale degree */
export function snap(deg: number, chord: readonly number[], size: number) {
  let best = deg;
  let bd = 99;
  for (const c of chord) {
    const pc = ((c % size) + size) % size;
    for (let o = -3; o <= 4; o++) {
      const cand = pc + o * size;
      const d = Math.abs(cand - deg);
      if (d < bd) {
        bd = d;
        best = cand;
      }
    }
  }
  return best;
}

export interface Motif {
  /** scale-degree offsets from the anchor */
  d: number[];
  /** durations in beats */
  r: number[];
}

/** a small singable shape: mostly steps, an occasional leap, a long last note */
export function genMotif(rng: Rng, len: number, durs: readonly number[], weights?: readonly number[], span = 5): Motif {
  const d = [0];
  const r: number[] = [];
  let cur = 0;
  const dir = rng.sign();
  for (let i = 1; i < len; i++) {
    let step = rng.weighted([-2, -1, 1, 2, 3, -3, 4], [1.2, 3, 3, 1.4, 0.6, 0.5, 0.3]);
    if (rng.chance(0.35)) step = Math.abs(step) * dir; // a sense of direction
    if (Math.abs(cur + step) > span) step = -step;
    cur += step;
    d.push(cur);
  }
  for (let i = 0; i < len; i++) r.push(weights ? rng.weighted(durs, weights) : rng.pick(durs));
  r[len - 1] = Math.max(r[len - 1], 2);
  return { d, r };
}

/** a recognisable relative of a motif */
export function vary(rng: Rng, m: Motif): Motif {
  const d = m.d.slice();
  const r = m.r.slice();
  switch (rng.int(0, 4)) {
    case 0: // answer: same rhythm, tail turned the other way
      for (let i = Math.ceil(d.length / 2); i < d.length; i++) d[i] = d[i - 1] - (m.d[i] - m.d[i - 1]);
      break;
    case 1: // sequence a step away
      for (let i = 0; i < d.length; i++) d[i] += rng.pick([-1, 1, 2]);
      break;
    case 2: // fragment: just the head
      if (d.length > 3) {
        d.length = r.length = Math.max(2, d.length - 2);
        r[r.length - 1] = Math.max(r[r.length - 1], 2);
      }
      break;
    case 3: // new ending note
      d[d.length - 1] += rng.pick([-2, -1, 1, 2]);
      break;
    default: // inversion
      for (let i = 0; i < d.length; i++) d[i] = -d[i];
  }
  return { d, r };
}

export const motifBeats = (m: Motif) => m.r.reduce((a, b) => a + b, 0);

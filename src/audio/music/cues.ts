/**
 * The generative cues. Each is an endless generator: it composes one
 * harmonic unit / phrase at a time from a handful of rules (mode, chord pool,
 * a remembered motif and its variations, call-and-response, rests and long
 * silences), so no two minutes are the same and nothing loops.
 */
import { clamp, hump, lerp, type Rng } from '../core';
import type { Out } from '../synth';
import { breath, mallet, pad, piano, pluck, timp, tine, type PluckKind } from './instruments';
import { Scale, SCALES, fold, genMotif, motifBeats, snap, vary, type CueFn, type Motif, type MusicLayer } from './player';

/** schedule a motif; returns the number of beats it occupies */
function playMotif(
  m: MusicLayer,
  mo: Motif,
  o: {
    sc: Scale;
    anchor: number;
    start: number;
    chord?: readonly number[];
    vel: number;
    stretch?: number;
    play: (t: number, midi: number, vel: number, holdSec: number) => void;
  },
) {
  const r = m.rng;
  const st = o.stretch ?? 1;
  const beat = m.beat;
  let b = o.start;
  const n = mo.d.length;
  for (let i = 0; i < n; i++) {
    let deg = o.anchor + mo.d[i];
    if (o.chord && (i === n - 1 || mo.r[i] >= 2)) deg = snap(deg, o.chord, o.sc.size);
    const midi = o.sc.note(deg);
    const dur = mo.r[i] * st;
    // gentle phrase shape: lean into the middle, relax at the end
    const v = o.vel * (0.82 + 0.22 * Math.sin((Math.PI * (i + 0.5)) / n)) * r.range(0.92, 1.06);
    m.at(b, (t) => o.play(t, midi, clamp(v, 0.05, 1), dur * beat), 0.018);
    b += dur;
  }
  return b - o.start;
}

const sec = (m: MusicLayer, s: number) => s / m.beat;

/* ───────────────────────── theme — wide, hopeful, slow (D lydian) ───────────────────────── */
function* theme(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 52;
  const sc = new Scale(50, SCALES.lydian);
  const progs = [
    [0, 1, 0, 5],
    [0, 5, 1, 0],
    [0, 2, 1, 5],
    [0, 1, 5, 2],
    [0, 4, 1, 0],
  ];
  const motifs: Motif[] = [genMotif(r, r.int(3, 5), [0.5, 1, 1.5, 2], [1, 3, 2, 2])];
  let lastCall: Motif | null = null;
  let first = true;
  const pno: Out = { dry: 0.7, hall: 0.75 };
  while (true) {
    const prog = r.pick(progs);
    for (let ci = 0; ci < prog.length; ci++) {
      const deg = prog[ci];
      const len = r.chance(0.25) ? 12 : 8;
      const ch = sc.chord(deg);
      const bass = fold(sc.note(deg), 38);
      const upper = [deg + 2, deg + 4, r.chance(0.6) ? deg + 8 : deg].map((d) => fold(sc.note(d), 57)).sort((a, b) => a - b);
      const cutoff = r.range(650, 1050);
      m.at(0, (t) => pad(m, t, [bass, ...upper], len * m.beat, { kind: 'warm', gain: 0.5, attack: 3.2, release: 4.5, cutoff, out: { dry: 0.55, hall: 0.9 } }));

      if (!first) {
        const room = len - 1;
        if (lastCall && r.chance(0.6)) {
          // response: a variation, higher and glassier — or lower on the piano
          const resp = vary(r, lastCall);
          const high = r.chance(0.5);
          const start = r.pick([0.5, 1, 2]);
          const st = Math.min(1, (room - start) / motifBeats(resp));
          playMotif(m, resp, {
            sc,
            anchor: snap((high ? 21 : 9) + r.pick([0, 2]), ch, 7),
            start,
            chord: ch,
            vel: high ? 0.4 : 0.5,
            stretch: Math.max(0.7, st),
            play: high
              ? (t, midi, v) => tine(m, t, midi, v, { kind: 'glass', gain: 0.1, out: { dry: 0.3, hall: 1 } })
              : (t, midi, v) => piano(m, t, midi, v, 5, { gain: 0.9, out: pno, felt: 0.7 }),
          });
          lastCall = null;
        } else if (r.chance(0.55)) {
          let mo: Motif;
          if (r.chance(0.7)) mo = r.pick(motifs);
          else {
            mo = genMotif(r, r.int(3, 6), [0.5, 1, 1.5, 2], [1, 3, 2, 2]);
            motifs.push(mo);
            if (motifs.length > 3) motifs.shift();
          }
          const start = r.pick([1, 2, 0.5]);
          const st = Math.min(1, (room - start) / motifBeats(mo));
          playMotif(m, mo, {
            sc,
            anchor: snap(14 + r.pick([0, 2, 4]), ch, 7),
            start,
            chord: ch,
            vel: r.range(0.5, 0.7),
            stretch: Math.max(0.7, st),
            play: (t, midi, v) => piano(m, t, midi, v, 5, { gain: 0.9, out: pno, felt: 0.55 }),
          });
          lastCall = mo;
        } else lastCall = null;
      }
      if (r.chance(0.35)) m.at(0, (t) => piano(m, t, bass >= 43 ? bass - 12 : bass, 0.5, 7, { gain: 0.8, out: { dry: 0.7, hall: 0.6 }, felt: 0.85 }), 0.03);
      if (r.chance(0.22)) {
        const midi = sc.note(snap(21 + r.int(0, 4), ch, 7));
        m.at(r.range(3, len - 1), (t) => tine(m, t, midi, 0.4, { kind: 'glass', gain: 0.08, out: { dry: 0.3, hall: 1 } }));
      }
      first = false;
      yield len;
    }
    if (r.chance(0.3)) {
      lastCall = null;
      yield sec(m, r.range(10, 24)); // let the world be heard
    } else yield r.pick([0, 2, 4]);
  }
}

/* ───────────────────────── departure — light anticipation (A mixolydian) ───────────────────────── */
function* departure(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 76;
  const sc = new Scale(57, SCALES.mixolydian);
  const progs = [
    [0, 6, 3, 0],
    [0, 3, 6, 3],
    [0, 4, 3, 6],
    [0, 6, 4, 3],
  ];
  const patterns = [
    [0, 1, 2, 1, 3, 1, 2, 1],
    [0, -1, 2, 1, -1, 3, 2, 1],
    [0, 1, 3, -1, 2, 1, 3, -1],
    [0, 2, 1, 3, 2, 1, 4, 2],
  ];
  const rising = (): Motif => {
    const n = r.int(3, 5);
    const d = [0];
    for (let i = 1; i < n; i++) d.push(d[i - 1] + r.pick([1, 1, 2, 2, -1]));
    const rr = d.map(() => r.pick([0.5, 1, 1, 1.5]));
    rr[n - 1] = 3;
    return { d, r: rr };
  };
  let motif = rising();
  while (true) {
    const prog = r.pick(progs);
    const ost = r.chance(0.75);
    const pat = r.pick(patterns);
    for (let ci = 0; ci < prog.length; ci++) {
      const deg = prog[ci];
      const ch = sc.chord(deg);
      // suspended voicing: root, fifth, ninth — the third only sometimes
      const mid = [deg + 4, deg + 8, r.chance(0.5) ? deg + 2 : deg + 7].map((d) => fold(sc.note(d), 57)).sort((a, b) => a - b);
      const cutoff = r.range(850, 1300);
      m.at(0, (t) => pad(m, t, [fold(sc.note(deg), 45), ...mid], 8 * m.beat, { kind: 'warm', gain: 0.42, attack: 2, release: 3.2, cutoff, out: { dry: 0.55, hall: 0.8 } }));
      if (ost) {
        const P = [deg, deg + 4, deg + 7, deg + 8, deg + 11].map((d) => fold(sc.note(d), 64));
        for (let e = 0; e < 16; e++) {
          const idx = pat[e % 8];
          if (idx < 0) continue;
          const x = (ci * 16 + e) / (prog.length * 16);
          const acc = e % 8 === 0 || e % 8 === 3 || e % 8 === 6 ? 1.25 : 1;
          const vel = (0.14 + 0.5 * hump(x, 0.6)) * acc;
          const midi = P[idx];
          m.at(e * 0.5, (t) => mallet(m, t, midi, vel, { gain: 0.3, decay: 0.45, out: { dry: 0.6, hall: 0.55 } }), 0.008);
        }
      }
      const low = fold(sc.note(deg), 33);
      m.at(0, (t) => piano(m, t, low, 0.45, 4, { gain: 0.8, out: { dry: 0.7, hall: 0.5 }, felt: 0.9 }), 0.01);
      if (ci === prog.length - 1 || r.chance(0.3)) {
        playMotif(m, motif, {
          sc,
          anchor: snap(7 + r.pick([0, 2, 4]), ch, 7),
          start: r.pick([2, 3, 4]),
          chord: ch,
          vel: r.range(0.5, 0.68),
          stretch: 0.9,
          play: (t, midi, v) => piano(m, t, midi, v, 3.5, { gain: 0.9, out: { dry: 0.7, hall: 0.7 }, felt: 0.45 }),
        });
      }
      yield 8;
    }
    motif = r.chance(0.5) ? rising() : vary(r, motif);
    if (r.chance(0.25)) yield sec(m, r.range(9, 18));
    else yield r.pick([0, 4, 8]);
  }
}

/* ───────────────────────── cruise — suspended, floating (B♭ lydian, quartal) ───────────────────────── */
function* cruise(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 40;
  const sc = new Scale(46, SCALES.lydian);
  let deg = 0;
  while (true) {
    deg = r.pick([0, 1, 2, 4, 5, 6].filter((d) => d !== deg));
    const stack = r.chance(0.55) ? [0, 3, 6, 9] : [0, 4, 8, 9];
    const base = fold(sc.note(deg), 51);
    const midis = stack.map((k) => base + sc.note(deg + k) - sc.note(deg));
    const len = r.int(10, 16);
    const cutoff = r.range(2000, 3000);
    m.at(0, (t) => pad(m, t, midis, (len - 2) * m.beat, { kind: 'glass', gain: 0.5, attack: 5, release: 7, cutoff, out: { dry: 0.4, hall: 1 } }));
    if (r.chance(0.6)) {
      const warm = [midis[0] - 12, midis[1] - 12];
      m.at(1, (t) => pad(m, t, warm, (len - 3) * m.beat, { kind: 'warm', gain: 0.3, attack: 5, release: 6, cutoff: 520, out: { dry: 0.5, hall: 0.8 } }));
    }
    // a few vibraphone-like tones hanging in the air
    const n = r.weighted([0, 1, 2, 3], [1, 2, 3, 2]);
    let b = r.range(2, 4);
    for (let i = 0; i < n && b < len - 1; i++) {
      const midi = midis[r.int(0, 3)] + r.pick([12, 12, 24]);
      const vel = r.range(0.3, 0.5);
      m.at(b, (t) => tine(m, t, midi, vel, { kind: 'vibe', gain: 0.13, out: { dry: 0.35, hall: 1 } }));
      b += r.pick([1, 1.5, 2, 3]);
    }
    if (r.chance(0.25)) {
      const midi = midis[r.int(1, 3)] + 12;
      const dur = r.range(3.5, 6);
      m.at(r.range(3, 6), (t) => breath(m, t, midi, dur, { kind: 'flute', gain: 0.09, out: { dry: 0.4, hall: 1, pan: r.range(-0.3, 0.3) } }));
    }
    yield len - r.pick([0, 2, 3]);
    if (r.chance(0.15)) yield sec(m, r.range(10, 20));
  }
}

/* ───────────────────────── alps — warm, pastoral (G major, 3/4) ───────────────────────── */
function* alps(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 88;
  const sc = new Scale(55, SCALES.major);
  const progs = [
    [0, 3, 0, 4],
    [0, 5, 3, 4],
    [0, 2, 3, 0],
    [0, 3, 4, 0],
    [0, 5, 1, 4],
  ];
  const figures: [number, number][][] = [
    [[0, 0], [1, 1], [1.5, 2], [2, 3], [2.5, 2]],
    [[0, 0], [1, 2], [2, 1]],
    [[0, 0], [0.5, 1], [1, 2], [1.5, 3], [2, 2], [2.5, 1]],
    [[0, 0], [1, 1], [2, 2], [2.5, 3]],
  ];
  // natural-horn tones over the tonic: G3 D4 G4 A4 B4 D5
  const hornTones = [0, 4, 7, 8, 9, 11];
  while (true) {
    const prog = r.pick(progs);
    const figure = r.chance(0.45);
    const figKind: PluckKind = r.pick(['hackbrett', 'harp']);
    const fig = r.pick(figures);
    const horn = figure ? r.chance(0.3) : r.chance(0.65);
    for (let ci = 0; ci < prog.length; ci++) {
      const deg = prog[ci];
      const ch = sc.chord(deg);
      const low = fold(sc.note(deg), 43);
      const mids = [deg + 4, deg + 2, deg].map((d, i) => fold(sc.note(d), i === 2 ? 62 : 55)).sort((a, b) => a - b);
      const cutoff = r.range(800, 1200);
      m.at(0, (t) => pad(m, t, [low, ...mids], 12 * m.beat, { kind: 'strings', gain: 0.4, attack: 2.5, release: 3.5, cutoff, out: { dry: 0.55, hall: 0.8 } }));
      if (figure) {
        const tones = [fold(sc.note(deg), 48), fold(sc.note(deg + 2), 60), fold(sc.note(deg + 4), 60), fold(sc.note(deg), 67)];
        for (let bar = 0; bar < 4; bar++) {
          const x = (ci * 4 + bar + 0.5) / (prog.length * 4);
          for (const [b, ti] of fig) {
            const vel = (b === 0 ? 0.6 : 0.42) * (0.55 + 0.45 * hump(x, 0.55)) * r.range(0.9, 1.08);
            const midi = tones[ti];
            m.at(bar * 3 + b, (t) => pluck(m, t, midi, vel, { kind: figKind, gain: 0.5, out: { dry: 0.7, hall: 0.5 } }), 0.012);
          }
        }
      }
      if (horn && (ci === 0 || ci === 2)) {
        // an alphorn call … and its echo from the far side of the valley
        const n = r.int(3, 5);
        let idx = r.int(0, 2);
        const notes: [number, number][] = [];
        let b = 0;
        for (let i = 0; i < n; i++) {
          const last = i === n - 1;
          const d = last ? snap(hornTones[idx], ch, 7) : hornTones[idx];
          const dur = last ? 3 : r.pick([1, 1.5, 1.5, 2]);
          notes.push([b, d]);
          notes.push([dur, 0]);
          b += dur;
          idx = clamp(idx + r.pick([1, 1, 2, -1]), 0, hornTones.length - 1);
        }
        for (let i = 0; i < notes.length; i += 2) {
          const [at, d] = notes[i];
          const dur = notes[i + 1][0] * m.beat;
          const midi = sc.note(d);
          m.at(at, (t) => breath(m, t, midi, dur * 0.95, { kind: 'horn', gain: 0.2, out: { dry: 0.6, hall: 0.8, pan: -0.25 } }));
          m.at(at + 6, (t) => breath(m, t, midi, dur * 0.95, { kind: 'horn', gain: 0.07, out: { dry: 0.12, hall: 1, pan: 0.5, lp: 1300 } }));
        }
      }
      yield 12;
    }
    if (r.chance(0.3)) yield sec(m, r.range(10, 22));
    else yield r.pick([0, 3, 6]);
  }
}

/* ───────────────────────── kyoto — koto & shakuhachi, lots of ma (D in / yo) ───────────────────────── */
function* kyoto(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 54;
  let sc = new Scale(50, SCALES.in);
  const ko = (b: number, deg: number, vel: number, bend?: number) => {
    const midi = sc.note(deg);
    const pan = r.range(-0.4, 0.05);
    m.at(b, (t) => pluck(m, t, midi, vel, { kind: 'koto', gain: 0.55, bend, out: { dry: 0.75, hall: 0.6, pan } }), 0.02);
  };
  let pos = 7;
  let motif = genMotif(r, 4, [0.5, 1, 1.5, 2], [2, 3, 2, 1], 4);
  while (true) {
    const isIn = r.chance(0.7);
    sc = new Scale(50, isIn ? SCALES.in : SCALES.yo);
    const bendUp = isIn ? 1 : 2;
    const phrases = r.int(3, 6);
    for (let p = 0; p < phrases; p++) {
      let b = 0;
      const kind = r.weighted(['open', 'run', 'octave', 'grace', 'motif'] as const, [3, 1.5, 1.5, 2, 3]);
      if (kind === 'open') {
        ko(0, 0, 0.7);
        b = r.pick([1.5, 2]);
        const n = r.int(2, 4);
        for (let i = 0; i < n; i++) {
          pos = clamp(pos + r.pick([-2, -1, 1, 2]), 4, 12);
          const last = i === n - 1;
          ko(b, pos, r.range(0.5, 0.7), last && r.chance(0.5) ? bendUp : undefined);
          b += last ? 3 : r.pick([0.5, 1, 1, 1.5]);
        }
      } else if (kind === 'run') {
        // sararin: a quick glissando across the strings, then one settled note
        const n = r.int(5, 8);
        const down = r.chance(0.7);
        const start = down ? r.int(11, 14) : r.int(3, 6);
        for (let i = 0; i < n; i++) ko(i * 0.15, start + (down ? -i : i), 0.32 + 0.04 * i);
        b = n * 0.15 + 0.35;
        pos = clamp(start + (down ? -n - 1 : n + 1), 2, 13);
        ko(b, pos, 0.7);
        b += 3;
      } else if (kind === 'octave') {
        const d = r.int(5, 9);
        ko(0, d - 5, 0.6);
        ko(0.5, d, 0.6);
        ko(1.5, d - 5, 0.5);
        ko(2, d, 0.58, r.chance(0.4) ? bendUp : undefined);
        b = 4.5;
        pos = d;
      } else if (kind === 'grace') {
        ko(0, pos + 1, 0.4);
        ko(0.2, pos, 0.66);
        const d2 = clamp(pos + r.pick([-1, 2]), 4, 12);
        ko(1.5, d2, 0.5);
        ko(3, pos, 0.6, r.chance(0.5) ? bendUp : undefined);
        b = 5.5;
      } else {
        if (r.chance(0.3)) motif = r.chance(0.5) ? genMotif(r, r.int(3, 5), [0.5, 1, 1.5, 2], [2, 3, 2, 1], 4) : vary(r, motif);
        pos = clamp(pos, 5, 10);
        let bb = 0;
        for (let i = 0; i < motif.d.length; i++) {
          ko(bb, pos + motif.d[i], r.range(0.48, 0.68), i === motif.d.length - 1 && r.chance(0.4) ? bendUp : undefined);
          bb += motif.r[i];
        }
        b = bb + 1;
      }
      yield b + r.range(1.5, 4); // ma

      if (r.chance(0.5)) {
        // the shakuhachi answers with long breaths
        const n = r.int(1, 3);
        let sb = 0;
        let sd = r.pick([5, 7, 8, 10]);
        for (let i = 0; i < n; i++) {
          const dur = r.range(2.4, 5.5);
          const midi = sc.note(sd);
          const scoop = r.range(50, 140);
          const fall = r.range(20, 90);
          const g = i === n - 1 ? 0.8 : 1;
          m.at(sb, (t) => breath(m, t, midi, dur, { kind: 'shaku', gain: 0.17 * g, scoop, fall, out: { dry: 0.5, hall: 0.95, pan: 0.3 } }));
          sb += dur / m.beat + r.range(0.3, 1.2);
          sd = clamp(sd + r.pick([-2, -1, 1, 2]), 5, 12);
        }
        if (r.chance(0.4)) ko(r.range(0.5, 2), -5, 0.55); // a low string under the breath
        yield sb + r.range(2, 5);
      }
    }
    if (r.chance(0.4)) yield sec(m, r.range(12, 28));
  }
}

/* ───────────────────────── iceland — sparse felt piano, bowed glass (E dorian) ───────────────────────── */
function* iceland(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 44;
  const sc = new Scale(52, SCALES.dorian);
  const progs = [
    [0, 3, 0, 6],
    [0, 6, 3, 0],
    [0, 2, 6, 3],
    [0, 4, 3, 0],
  ];
  let motif = genMotif(r, 3, [2, 3, 4], undefined, 3);
  const felt: Out = { dry: 0.6, hall: 0.95 };
  while (true) {
    const prog = r.pick(progs);
    for (const deg of prog) {
      const len = r.int(12, 18);
      const ch = sc.chord(deg);
      const root = fold(sc.note(deg), 40);
      const midis = [root, root + (sc.note(deg + 4) - sc.note(deg))];
      if (r.chance(0.6)) midis.push(fold(sc.note(deg + 2), 60));
      if (r.chance(0.85)) {
        const cutoff = r.range(1500, 2300);
        m.at(0, (t) => pad(m, t, midis, (len - 3) * m.beat, { kind: 'glass', gain: 0.5, attack: 5, release: 7, cutoff, out: { dry: 0.4, hall: 1 } }));
      }
      if (r.chance(0.65)) {
        const mo = r.chance(0.6) ? motif : vary(r, motif);
        const start = r.range(1, 4);
        const used = playMotif(m, mo, {
          sc,
          anchor: snap(7 + r.pick([0, 2, 4]), ch, 7),
          start,
          chord: ch,
          vel: r.range(0.42, 0.6),
          stretch: Math.min(1, (len - start) / motifBeats(mo)),
          play: (t, midi, v) => piano(m, t, midi, v, 6, { gain: 1, out: felt, felt: 1 }),
        });
        if (r.chance(0.4)) {
          const midi = sc.note(snap(14 + r.pick([0, 2, 4]), ch, 7));
          m.at(start + used + r.range(1, 2.5), (t) => piano(m, t, midi, 0.3, 5, { gain: 1, out: { dry: 0.4, hall: 1 }, felt: 1 }));
        }
      } else if (r.chance(0.45)) {
        const midi = fold(sc.note(deg), 28);
        m.at(r.range(0, 3), (t) => piano(m, t, midi, 0.5, 9, { gain: 1, out: felt, felt: 1 }));
      }
      yield len;
    }
    if (r.chance(0.3)) motif = genMotif(r, r.int(2, 4), [2, 3, 4], undefined, 3);
    if (r.chance(0.5)) yield sec(m, r.range(10, 28));
  }
}

/* ───────────────────────── paris — an unhurried waltz (G major, borrowed colours) ───────────────────────── */
function* paris(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 84;
  const sc = new Scale(43, SCALES.major);
  const progs = [
    [0, 5, 1, 4],
    [0, 2, 3, 4],
    [3, 2, 1, 4],
    [5, 1, 4, 0],
  ];
  let motif = genMotif(r, r.int(4, 6), [1, 1, 2, 3], undefined, 3);
  const near: Out = { dry: 0.7, room: 0.3, hall: 0.45 };
  while (true) {
    const prog = r.pick(progs), sings = r.chance(0.8), flute = r.chance(0.3);
    for (let i = 0; i < prog.length; i++) {
      const deg = prog[i], ch = sc.chord(deg), root = fold(sc.note(deg), 38);
      for (let bar = 0; bar < 2; bar++) {
        const b = bar * 3, bass = bar ? fold(sc.note(deg + 4), 38) : root;
        m.at(b, (t) => piano(m, t, bass, 0.42, 2.4, { gain: 0.9, out: near, felt: 0.9 }), 0.012);
        for (const off of [1, 2]) {
          if (off === 2 && r.chance(0.25)) continue;
          const v = r.range(0.2, 0.28);
          // the second and third beats: a small rolled chord with an added seventh
          [2, 4, 6].forEach((c, k) => { const midi = fold(sc.note(deg + c), 55); m.at(b + off + 0.03 * k, (t) => piano(m, t, midi, v, 0.7, { gain: 0.9, out: near, felt: 1 }), 0.01); });
        }
      }
      if (r.chance(0.5)) { const midis = [root + 12, fold(sc.note(deg + 2), 55), fold(sc.note(deg + 4), 58)]; m.at(0, (t) => pad(m, t, midis, 6 * m.beat, { kind: 'glass', gain: 0.22, attack: 2, release: 3, cutoff: 1500, out: { dry: 0.3, hall: 1 } })); }
      if (sings && !(i === 3 && r.chance(0.5))) {
        const mo = i % 2 ? vary(r, motif) : motif;
        playMotif(m, mo, {
          sc, anchor: snap(14 + r.pick([0, 2, 4]), ch, 7), start: r.pick([0, 0.5, 1]), chord: ch, vel: r.range(0.4, 0.56), stretch: Math.min(1, 5 / motifBeats(mo)),
          play: (t, midi, v, hold) => (flute ? breath(m, t, midi, Math.max(0.4, hold * 0.95), { kind: 'flute', gain: 0.16 * v, out: { dry: 0.4, hall: 0.9, pan: 0.2 }, vib: 12 }) : piano(m, t, midi, v, Math.max(0.8, hold), { gain: 1, out: near, felt: 0.6 })),
        });
      }
      yield 6;
    }
    if (r.chance(0.35)) motif = genMotif(r, r.int(4, 6), [1, 1, 2, 3], undefined, 3);
    if (r.chance(0.5)) yield sec(m, r.range(6, 20));
  }
}

/* ───────────────────────── venice — barcarolle, 6/8 like a boat (F major / D minor) ───────────────────────── */
function* venice(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 100; // eighth notes
  const sc = new Scale(41, SCALES.major);
  const progs = [
    [0, 5, 3, 4],
    [5, 3, 0, 4],
    [0, 1, 4, 0],
    [5, 1, 4, 5],
  ];
  let motif = genMotif(r, r.int(3, 5), [1, 2, 3, 3], undefined, 3);
  const wide: Out = { dry: 0.55, hall: 0.8 };
  while (true) {
    const prog = r.pick(progs), sings = r.chance(0.75);
    for (let i = 0; i < prog.length; i++) {
      const deg = prog[i], ch = sc.chord(deg), root = fold(sc.note(deg), 41);
      // rocking accompaniment: down – up, down – up
      const fig = [root, fold(sc.note(deg + 4), 48), fold(sc.note(deg + 2), 60), fold(sc.note(deg + 4), 60), fold(sc.note(deg + 2), 60), fold(sc.note(deg + 4), 48)];
      for (let bar = 0; bar < 2; bar++)
        fig.forEach((midi, k) => { if (bar && k === 0 && r.chance(0.3)) return; const v = [0.5, 0.28, 0.34, 0.4, 0.28, 0.24][k] * r.range(0.9, 1.08); m.at(bar * 6 + k, (t) => pluck(m, t, midi, v, { kind: 'harp', gain: 0.55, out: wide }), 0.014); });
      const midis = [root, fold(sc.note(deg + 4), 50), fold(sc.note(deg + 2), 58)];
      m.at(0, (t) => pad(m, t, midis, 11 * m.beat, { kind: 'glass', gain: 0.32, attack: 3, release: 4, cutoff: 1700, out: { dry: 0.3, hall: 1 } }));
      if (sings && r.chance(0.8)) {
        const mo = r.chance(0.55) ? motif : vary(r, motif), low = r.chance(0.5);
        playMotif(m, mo, {
          sc, anchor: snap((low ? 14 : 21) + r.pick([0, 2]), ch, 7), start: r.pick([0, 1, 3]), chord: ch, vel: r.range(0.4, 0.58), stretch: Math.min(1.5, 9 / motifBeats(mo)),
          play: (t, midi, v, hold) => (low ? piano(m, t, midi, v, Math.max(1, hold), { gain: 0.9, out: wide, felt: 0.7 }) : tine(m, t, midi, v, { kind: 'vibe', gain: 0.3, out: { dry: 0.35, hall: 1 } })),
        });
      }
      yield 12;
    }
    if (r.chance(0.35)) motif = genMotif(r, r.int(3, 5), [1, 2, 3, 3], undefined, 3);
    if (r.chance(0.55)) yield sec(m, r.range(8, 24));
  }
}

/* ───────────────────────── soaring — builds over minutes, peaks, releases ───────────────────────── */
function* soaring(m: MusicLayer) {
  const r = m.rng;
  m.bpm = 63;
  const roots = [50, 55, 52, 57];
  let cyc = 0;
  const risingMotif = (rng: Rng): Motif => {
    const shapes = [
      [0, 1, 2, 4],
      [0, 2, 3, 4],
      [0, 1, 4, 2],
      [0, 2, 4, 5, 4],
      [0, -1, 2, 4],
    ];
    const d = rng.pick(shapes).slice();
    const rr = d.map(() => rng.pick([1, 1, 1.5, 0.5]));
    rr[rr.length - 1] = 3;
    return { d, r: rr };
  };
  const sections = [
    { name: 'A', prog: [0, 5, 3, 0], i0: 0.05, i1: 0.25 },
    { name: 'B', prog: [5, 3, 0, 4, 5, 3, 0, 4], i0: 0.25, i1: 0.78 },
    { name: 'C', prog: [0, 4, 5, 3, 0, 4, 5, 3], i0: 0.82, i1: 1 },
    { name: 'D', prog: [3, 0, 3, 0], i0: 0.5, i1: 0.05 },
  ] as const;
  while (true) {
    const sc = new Scale(roots[cyc % roots.length], SCALES.major);
    const motif = risingMotif(r);
    for (const S of sections) {
      const n = S.prog.length;
      for (let ci = 0; ci < n; ci++) {
        const x = ci / (n - 1);
        const I = lerp(S.i0, S.i1, x);
        const deg = S.prog[ci];
        const ch = sc.chord(deg);
        const low = fold(sc.note(deg), 38);
        const mids = [deg + 4, deg + 2, deg + 4].map((d, i) => fold(sc.note(d), i === 0 ? 48 : i === 1 ? 55 : 60));
        m.at(0, (t) =>
          pad(m, t, [low, ...mids], 8 * m.beat, { kind: 'strings', gain: lerp(0.24, 0.6, I), attack: lerp(3.5, 1.6, I), release: 3.2, cutoff: lerp(450, 2300, I), out: { dry: 0.55, hall: 0.9 } }),
        );
        if (I > 0.6) {
          const hi = [deg, deg + 2, deg + 4].map((d) => fold(sc.note(d), 64));
          m.at(0, (t) => pad(m, t, hi, 8 * m.beat, { kind: 'strings', gain: (I - 0.6) * 0.9, attack: 1.8, release: 3, cutoff: 3000, out: { dry: 0.5, hall: 1 } }));
        }
        const play = (t: number, midi: number, v: number) => piano(m, t, midi, v, 4, { gain: 0.9, out: { dry: 0.65, hall: 0.8 }, felt: lerp(0.8, 0.3, I) });
        if (S.name === 'A') {
          if (r.chance(0.5)) {
            const frag: Motif = { d: motif.d.slice(0, 2 + r.int(0, 1)), r: motif.r.slice(0, 2 + r.int(0, 1)) };
            frag.r[frag.r.length - 1] = 3;
            playMotif(m, frag, { sc, anchor: snap(7 + r.pick([0, 2]), ch, 7), start: r.pick([2, 3]), chord: ch, vel: 0.42, play });
          }
        } else if (S.name === 'B' || S.name === 'C') {
          // the motif climbs a step with every chord
          const anchor = snap(7 + Math.floor(ci / 2) + (S.name === 'C' ? 3 : 0), ch, 7);
          playMotif(m, motif, { sc, anchor, start: 1, chord: ch, vel: lerp(0.45, 0.8, I), play });
          if (S.name === 'C') {
            playMotif(m, motif, {
              sc,
              anchor: anchor + 7,
              start: 1,
              chord: ch,
              vel: 0.5,
              play: (t, midi, v) => tine(m, t, midi, v, { kind: 'glass', gain: 0.12, out: { dry: 0.35, hall: 1 } }),
            });
            playMotif(m, motif, { sc, anchor: anchor - 7, start: 1, chord: ch, vel: 0.55, play });
          }
          const tm = fold(sc.note(deg), 36);
          const tout: Out = { dry: 0.7, hall: 0.8 };
          if (S.name === 'B' && x >= 0.45) m.at(0, (t) => timp(m, t, tm, 0.35 + 0.35 * x, { gain: 0.22, out: tout }));
          if (S.name === 'C') {
            m.at(0, (t) => timp(m, t, tm, 0.8, { gain: 0.24, out: tout }));
            m.at(4, (t) => timp(m, t, tm, 0.55, { gain: 0.24, out: tout }));
            if (ci % 4 === 3) {
              for (let k = 0; k < 8; k++) {
                const v = 0.2 + 0.07 * k;
                m.at(6 + k * 0.25, (t) => timp(m, t, tm, v, { gain: 0.2, out: tout }));
              }
            }
          }
          if (r.chance(0.6)) m.at(0, (t) => piano(m, t, low - (low >= 43 ? 12 : 0), lerp(0.4, 0.7, I), 6, { gain: 0.8, out: { dry: 0.7, hall: 0.6 }, felt: 0.7 }));
        } else if (r.chance(0.6)) {
          playMotif(m, motif, { sc, anchor: snap(14, ch, 7), start: 1, chord: ch, vel: 0.36, stretch: 1.6, play });
        }
        yield 8;
      }
    }
    yield sec(m, r.range(12, 22));
    cyc++;
  }
}

/* ───────────────────────── journal — music-box lullaby (F major, 3/4) ───────────────────────── */
function* journal(m: MusicLayer) {
  const r = m.rng;
  const bpm = 72;
  m.bpm = bpm;
  const sc = new Scale(53, SCALES.major);
  const progs = [
    [0, 5, 3, 4],
    [0, 3, 0, 4],
    [0, 2, 3, 4],
    [5, 3, 0, 4],
    [0, 4, 5, 3],
  ];
  interface Bar {
    rhythm: number[];
    degs: number[];
  }
  const rhythms = [[2, 1], [1, 1, 1], [1.5, 0.5, 1], [1, 2], [3], [1, 1, 0.5, 0.5]];
  const genBar = (final: boolean): Bar => {
    const rhythm = final ? [3] : r.weighted(rhythms, [3, 3, 2, 2, 1, 1]);
    const degs: number[] = [];
    let d = r.pick([0, 2, 4]);
    for (let i = 0; i < rhythm.length; i++) {
      degs.push(d);
      d += r.weighted([-2, -1, 1, 2], [1, 3, 3, 1]);
      d = clamp(d, -2, 7);
    }
    if (final) degs[0] = r.pick([0, 2, 0, 4]);
    return { rhythm, degs };
  };
  let A: Bar[] | null = null;
  while (true) {
    const prog = r.pick(progs);
    let sentence: Bar[];
    if (A && r.chance(0.5)) {
      sentence = A.slice();
      sentence[r.int(1, 2)] = genBar(false); // familiar, with one bar re-told
    } else sentence = [genBar(false), genBar(false), genBar(false), genBar(true)];
    if (!A || r.chance(0.3)) A = sentence;
    const accomp = r.weighted(['waltz', 'bass', 'none'] as const, [3, 2, 1.5]);
    const box = r.chance(0.85);
    for (let bar = 0; bar < 4; bar++) {
      const deg = prog[bar];
      if (bar === 3) m.bpm = bpm * 0.88; // the box winds down at the end of the line
      const B = sentence[bar];
      let b = 0;
      for (let i = 0; i < B.rhythm.length; i++) {
        const midi = fold(sc.note(deg + B.degs[i]), box ? 72 : 60) + (box && B.degs[i] > 4 ? 0 : 0);
        const vel = (i === 0 ? 0.62 : 0.5) * r.range(0.9, 1.08);
        if (box) m.at(b, (t) => tine(m, t, midi, vel, { kind: 'musicbox', gain: 0.16, out: { dry: 0.6, hall: 0.7 } }), 0.012);
        else m.at(b, (t) => piano(m, t, midi, vel, 3, { gain: 0.9, out: { dry: 0.65, hall: 0.75 }, felt: 0.9 }), 0.015);
        b += B.rhythm[i];
      }
      if (accomp !== 'none') {
        const low = fold(sc.note(deg), 41);
        m.at(0, (t) => piano(m, t, low, 0.42, 2.6 * m.beat, { gain: 0.8, out: { dry: 0.65, hall: 0.6 }, felt: 1 }), 0.01);
        if (accomp === 'waltz') {
          const a = fold(sc.note(deg + 2), 57);
          const c = fold(sc.note(deg + 4), 57);
          for (const bb of [1, 2]) {
            m.at(bb, (t) => piano(m, t, a, 0.26, 1.2, { gain: 0.8, out: { dry: 0.6, hall: 0.6 }, felt: 1 }), 0.012);
            m.at(bb, (t) => piano(m, t, c, 0.24, 1.2, { gain: 0.8, out: { dry: 0.6, hall: 0.6 }, felt: 1 }), 0.012);
          }
        }
      }
      yield 3;
      m.bpm = bpm;
    }
    yield r.pick([0, 3, 3, 6]);
    if (r.chance(0.2)) yield sec(m, r.range(10, 20));
  }
}

export type CueId = 'theme' | 'departure' | 'cruise' | 'alps' | 'kyoto' | 'iceland' | 'paris' | 'venice' | 'soaring' | 'journal';

/** cue + level trim (from offline measurement; music sits well under the ambience) */
export const CUES: Record<CueId, { fn: CueFn; trim: number }> = {
  theme: { fn: theme, trim: 1 },
  departure: { fn: departure, trim: 1 },
  cruise: { fn: cruise, trim: 1 },
  alps: { fn: alps, trim: 1 },
  kyoto: { fn: kyoto, trim: 1 },
  iceland: { fn: iceland, trim: 1 },
  paris: { fn: paris, trim: 1 },
  venice: { fn: venice, trim: 1 },
  soaring: { fn: soaring, trim: 1 },
  journal: { fn: journal, trim: 1 },
};

export const CUE_IDS = Object.keys(CUES) as CueId[];

/**
 * Ambiences for journeys: train, aircraft cabin, fly-over wind, car, ship, airport.
 */
import { clamp, lerp, tgt, type Layer } from '../core';
import { makeRailClick } from '../buffers';
import { BELLS, bell, noiseHit, phrase, sample, swell, thump, type Syl } from '../synth';
import { bed, bird, creak, loopBed, murmur, tex, wind } from './shared';

/* ───────────────────────── train ─────────────────────────
 * params: speed (0..1), tunnel (0..1)
 * bed: carriage rumble + rolling roar + HVAC air + mains hum
 * rhythm: da-dum … da-dum rail joints (tempo follows speed)
 * details: trim creaks, coupling knocks, tunnel pressure whump
 */
export function train(L: Layer) {
  const r = L.rng;
  let speed = 0.6;
  let tunnel = 0;

  const rumLP = L.lp(110, 0.9);
  const rumble = bed(L, 'brown', [rumLP], 0, { room: 0.05 });
  // rolling roar of wheel on rail, with its own slow unevenness
  const rollW = L.gain(1);
  const rollBP = L.bp(420, 0.6);
  const roll = bed(L, 'pink', [rollBP, L.lp(1700), rollW], 0);
  L.wander(rollW.gain, 0.7, 1.2, 1.8);
  const sway = L.gain(1);
  L.chain(L.noise('brown', { rate: 0.6 }), L.lp(62, 1.2), sway, rumble);
  L.wander(sway.gain, 0.5, 1.5, 2.6);

  // carriage air (HVAC) — always there, even at a station
  const air = bed(L, 'pink', [L.hp(700), L.lp(3600, 0.5)], 0.035);
  L.wander(air.gain, 0.028, 0.042, 5);

  // electrical hum with slow beating
  const hum = L.gain(0.016);
  const humLP = L.lp(320, 0.5);
  L.chain(L.osc('sine', 100), humLP);
  L.chain(L.osc('sine', 100.45), humLP);
  L.send(L.osc('sine', 200.3), humLP, 0.28);
  L.send(L.osc('triangle', 50), humLP, 0.5);
  L.chain(humLP, hum, L.dry);
  L.wander(hum.gain, 0.011, 0.02, 6);

  // traction whine: faint, rises with speed
  const whineOsc = L.osc('triangle', 300);
  const whine = L.gain(0);
  L.chain(whineOsc, L.bp(700, 0.7), whine, L.dry);

  // tunnel: closed-in boom + mid roar thrown into the room reverb
  const tW = L.gain(1);
  const boom = bed(L, 'brown', [L.bp(125, 1.3), tW], 0, { room: 0.5 });
  const troar = bed(L, 'pink', [L.bp(620, 0.8), L.lp(2400)], 0, { room: 0.9 });
  L.wander(tW.gain, 0.75, 1.25, 0.9);

  const apply = (now: number) => {
    const s = speed;
    const open = 1 - 0.25 * tunnel;
    tgt(rumble.gain, (0.1 + 0.78 * Math.pow(s, 0.8)) * (1 + 0.5 * tunnel), now, 0.15);
    tgt(rumLP.frequency, 75 + 75 * s + 60 * tunnel, now, 0.15);
    tgt(roll.gain, 0.42 * Math.pow(s, 1.4) * open, now, 0.15);
    tgt(rollBP.frequency, 300 + 330 * s, now, 0.2);
    tgt(whineOsc.frequency, 190 + 520 * s, now, 0.3);
    tgt(whine.gain, 0.006 * Math.pow(s, 1.5), now, 0.3);
    tgt(boom.gain, 1.5 * tunnel * (0.25 + 0.75 * s), now, 0.12);
    tgt(troar.gain, 0.5 * tunnel * (0.2 + 0.8 * s), now, 0.12);
  };

  let lastTunnel = 0;
  let lastT = L.now;
  let cool = 0;
  L.param('speed', 0.6, (v, now) => {
    speed = v;
    apply(now);
  });
  L.param('tunnel', 0, (v, now) => {
    tunnel = v;
    apply(now);
    // pressure "whump" when the portal slams past
    const dtt = Math.max(0.02, now - lastT);
    const rate = (v - lastTunnel) / dtt;
    if (now > cool && speed > 0.15) {
      if (rate > 0.45 && v > 0.2) {
        cool = now + 3;
        const t = now + 0.03;
        thump(L, t, { f0: 62, f1: 33, drop: 0.14, a: 0.06, d: 1.0, gain: 0.5 * (0.4 + 0.6 * speed), out: { dry: 1, room: 0.5 } });
        swell(L, t, { kind: 'pink', type: 'lowpass', dur: 1.1, fFrom: 220, fPeak: 900, fTo: 300, gain: 0.3 * speed, peakAt: 0.25, out: { dry: 1, room: 0.6 } });
      } else if (rate < -0.45 && v < 0.8) {
        cool = now + 3;
        swell(L, now + 0.03, { kind: 'white', dur: 1.3, fFrom: 700, fPeak: 2400, fTo: 1200, q: 0.6, gain: 0.05 * speed, peakAt: 0.3, out: { dry: 1 } });
      }
    }
    lastTunnel = v;
    lastT = now;
  });

  // rail joints: this bogie (da-dum), then the neighbouring car's bogie, softer
  const clicks = [0, 1, 2].map((i) => L.core.cached('rail' + i, () => makeRailClick(L.ctx, r, i)));
  const click = (t: number, g: number, lp: number, pan: number) =>
    sample(L, t, r.pick(clicks), {
      gain: g * r.range(0.85, 1.1),
      rate: r.range(0.95, 1.05),
      lp,
      out: { dry: 1, room: 0.1 + 0.75 * tunnel, pan },
    });
  L.every(0.6, (t) => {
    if (speed < 0.04) return 0.3;
    const period = lerp(2.9, 0.84, Math.pow(speed, 0.7)) * r.range(0.975, 1.025);
    const gap = clamp(period * 0.165, 0.085, 0.3);
    const lvl = (0.3 + 0.5 * speed) * (1 + 0.35 * tunnel);
    click(t, lvl, 2600, -0.12);
    click(t + gap, lvl * 0.8, 2200, -0.05);
    const t2 = t + gap + period * 0.2;
    click(t2, lvl * 0.42, 1100, 0.3);
    click(t2 + gap, lvl * 0.34, 1000, 0.36);
    return period;
  });

  // details
  L.every(r.range(4, 9), (t) => {
    if (speed > 0.08) creak(L, t, r.range(0.012, 0.03) * (0.5 + speed), { dry: 1, room: 0.3, pan: r.range(-0.7, 0.7) });
    return r.range(7, 22);
  });
  L.every(r.range(8, 16), (t) => {
    if (speed > 0.1) {
      const g = r.range(0.1, 0.2) * speed;
      const pan = r.range(-0.4, 0.4);
      thump(L, t, { f0: 88, f1: 54, drop: 0.03, d: 0.16, gain: g, out: { dry: 1, pan } });
      thump(L, t + r.range(0.11, 0.17), { f0: 76, f1: 48, drop: 0.03, d: 0.2, gain: g * 0.7, out: { dry: 1, pan } });
    }
    return r.range(10, 30);
  });
}

/* ───────────────────────── aircraft cabin ─────────────────────────
 * params: thrust (0..1), altitude (0..1), ground (0..1)
 */
export function cabin(L: Layer) {
  const r = L.rng;
  let T = 0.55;
  let A = 0.8;
  let G = 0;

  // broadband engine roar through a resonant low-pass
  const roarLP = L.lp(300, 1.3);
  const roar = bed(L, 'pink', [roarLP], 0.5);
  const roarW = L.gain(1);
  const deep = bed(L, 'brown', [L.lp(95, 0.8), roarW], 0.4);
  L.wander(roarW.gain, 0.8, 1.15, 3.5);
  // boundary-layer airflow along the fuselage
  const flowLP = L.lp(3200, 0.5);
  const flowW = L.gain(1);
  const flow = bed(L, 'white', [L.hp(900, 0.5), flowLP, flowW], 0.06);
  L.wander(flowW.gain, 0.8, 1.15, 4);
  // air-conditioning vents: steady, close, slightly to one side
  bed(L, 'white', [L.bp(4300, 0.5), L.lp(7000)], 0.011, { pan: 0.25 });
  bed(L, 'pink', [L.bp(1900, 0.8)], 0.02, { pan: -0.2 });

  // turbine whine partials and the fan's low buzz (two engines → slow beating)
  const whine = L.gain(0.004);
  const wf = [1870, 2790, 3350];
  const wo = wf.map((f, i) => {
    const o = L.osc('sine', f);
    L.send(o, whine, [1, 0.55, 0.3][i]);
    return o;
  });
  const whineW = L.gain(1);
  L.chain(whine, whineW, L.dry);
  L.send(whineW, L.room, 0.4);
  L.wander(whineW.gain, 0.5, 1.2, 5);
  const buzzLP = L.lp(240, 0.7);
  const buzz = L.gain(0.03);
  const b1 = L.osc('sawtooth', 96);
  const b2 = L.osc('sawtooth', 96.6);
  L.chain(b1, buzzLP);
  L.chain(b2, buzzLP);
  L.chain(buzzLP, buzz, L.dry);

  // runway rumble
  const gnd = bed(L, 'brown', [L.lp(70, 1.4)], 0);
  const gndMid = bed(L, 'pink', [L.bp(260, 0.9)], 0);

  const apply = (now: number) => {
    tgt(roarLP.frequency, 190 + 230 * T, now, 0.25);
    tgt(roar.gain, 0.3 + 0.5 * T, now, 0.25);
    tgt(deep.gain, 0.28 + 0.34 * T + 0.3 * G, now, 0.25);
    tgt(flow.gain, (0.05 + 0.13 * (1 - A)) * (0.6 + 0.4 * T), now, 0.3);
    tgt(flowLP.frequency, 5200 - 2700 * A, now, 0.3);
    const k = 0.5 + 0.55 * T;
    wo.forEach((o, i) => tgt(o.frequency, wf[i] * k, now, 0.5));
    tgt(whine.gain, 0.0025 + 0.008 * T, now, 0.4);
    tgt(b1.frequency, 70 + 62 * T, now, 0.5);
    tgt(b2.frequency, (70 + 62 * T) * 1.006, now, 0.5);
    tgt(buzz.gain, 0.016 + 0.03 * T, now, 0.4);
    tgt(gnd.gain, 1.1 * G, now, 0.2);
    tgt(gndMid.gain, 0.22 * G, now, 0.2);
  };
  L.param('thrust', 0.55, (v, now) => ((T = v), apply(now)));
  L.param('altitude', 0.8, (v, now) => ((A = v), apply(now)));
  L.param('ground', 0, (v, now) => ((G = v), apply(now)));

  // runway bumps (tyres over slab joints) while on the ground
  L.every(1, (t) => {
    if (G < 0.06) return 0.4;
    const g = G * r.range(0.25, 0.6);
    thump(L, t, { f0: r.range(70, 95), f1: 45, drop: 0.025, d: 0.15, gain: g, out: { dry: 1 } });
    if (r.chance(0.5)) noiseHit(L, t + 0.01, { f: r.range(1200, 2200), q: 2, a: 0.002, d: 0.05, gain: g * 0.06, out: { dry: 1, pan: r.range(-0.6, 0.6) } });
    return r.range(0.18, 1.1) / (0.4 + G);
  });
  // cabin trim ticks & creaks
  L.every(r.range(6, 14), (t) => {
    creak(L, t, r.range(0.006, 0.016), { dry: 1, room: 0.2, pan: r.range(-0.8, 0.8) }, r.range(0.9, 1.5));
    return r.range(14, 40);
  });
  // a very occasional soft chime, far forward in the cabin
  L.every(r.range(50, 110), (t) => {
    bell(L, t, { freq: 587.3, partials: BELLS.chime, decay: 1.3, gain: 0.012, attack: 0.006, out: { dry: 0.6, room: 0.5, hall: 0.25, pan: -0.3 } });
    return r.range(110, 260);
  });
}

/* ───────────────────────── wind-high (fly-over) ─────────────────────────
 * params: speed (0..1), altitude (0..1)
 */
export function windHigh(L: Layer) {
  const r = L.rng;
  let S = 0.5;
  let A = 0.6;
  // two decorrelated airy bands, left and right, wandering independently
  const wl = wind(L, { f: [380, 900], q: 0.45, level: [0.25, 0.75], period: 3.2, pan: -0.55 });
  const wr = wind(L, { f: [450, 1100], q: 0.45, level: [0.25, 0.75], period: 3.9, pan: 0.55 });
  // thin high "air" and a low body that fills in near the ground
  const airHP = L.hp(2600, 0.5);
  const airW = L.gain(1);
  const air = bed(L, 'white', [airHP, L.lp(8000, 0.5), airW], 0.03);
  L.wander(airW.gain, 0.6, 1.3, 2.5);
  const flutter = L.gain(1);
  const body = bed(L, 'brown', [L.lp(140, 0.8), flutter], 0.2);
  L.wander(flutter.gain, 0.45, 1.4, 0.45, { tc: 0.12 });

  const apply = (now: number) => {
    const k = 0.22 + 0.78 * Math.pow(S, 0.9);
    tgt(wl.ctl.gain, k * (1.15 - 0.4 * A), now, 0.3);
    tgt(wr.ctl.gain, k * (1.15 - 0.4 * A), now, 0.3);
    tgt(air.gain, (0.014 + 0.05 * S) * (0.6 + 0.6 * A), now, 0.3);
    tgt(airHP.frequency, 2000 + 2600 * A, now, 0.3);
    tgt(body.gain, (0.1 + 0.42 * S) * (1 - 0.72 * A), now, 0.3);
  };
  L.param('speed', 0.5, (v, now) => ((S = v), apply(now)));
  L.param('altitude', 0.6, (v, now) => ((A = v), apply(now)));

  // big slow gusts sweeping across
  L.every(r.range(4, 9), (t) => {
    const dur = r.range(3.5, 7);
    const from = r.sign() * r.range(0.5, 0.9);
    swell(L, t, {
      kind: 'pink',
      dur,
      fFrom: r.range(300, 500),
      fPeak: r.range(900, 1700) * (0.7 + 0.5 * S),
      fTo: r.range(350, 600),
      q: 0.6,
      gain: r.range(0.12, 0.3) * (0.3 + 0.7 * S),
      peakAt: r.range(0.35, 0.6),
      out: { dry: 1, pan: from, panTo: -from },
    });
    return r.range(6, 16);
  });
}

/* ───────────────────────── road (car interior) ─────────────────────────
 * params: speed (0..1)
 */
export function road(L: Layer) {
  const r = L.rng;
  let S = 0.6;
  const tyreLP = L.lp(600, 0.8);
  const tyre = bed(L, 'pink', [tyreLP], 0.4);
  const tyreW = L.gain(1);
  const low = bed(L, 'brown', [L.lp(120, 1), tyreW], 0.4);
  L.wander(tyreW.gain, 0.7, 1.25, 1.6);
  const bodyRes = bed(L, 'pink', [L.bp(210, 2.2)], 0.1);
  L.wander(bodyRes.gain, 0.05, 0.14, 2.5);
  const wn = wind(L, { kind: 'white', f: [1500, 2600], q: 0.5, level: [0.5, 1], period: 2.8, pan: -0.35, lp: 5000 });
  // engine: low harmonic drone
  const engLP = L.lp(220, 0.8);
  const eng = L.gain(0.03);
  const e1 = L.osc('sawtooth', 62);
  const e2 = L.osc('triangle', 93);
  L.chain(e1, engLP);
  L.send(e2, engLP, 0.6);
  L.chain(engLP, eng, L.dry);
  L.wander(eng.gain, 0.02, 0.035, 4);
  // cabin fan
  bed(L, 'pink', [L.bp(1300, 0.6)], 0.012);

  L.param('speed', 0.6, (v, now) => {
    S = v;
    tgt(tyre.gain, 0.06 + 0.5 * Math.pow(v, 1.2), now, 0.3);
    tgt(tyreLP.frequency, 380 + 620 * v, now, 0.3);
    tgt(low.gain, 0.15 + 0.5 * v, now, 0.3);
    tgt(wn.ctl.gain, 0.05 * v * v, now, 0.3);
    tgt(e1.frequency, 44 + 46 * v, now, 0.6);
    tgt(e2.frequency, (44 + 46 * v) * 1.5, now, 0.6);
  });

  // road-surface joints: front axle, rear axle
  L.every(r.range(2, 6), (t) => {
    if (S > 0.12) {
      const g = r.range(0.12, 0.3) * (0.4 + 0.6 * S);
      const gap = clamp(0.26 - 0.17 * S, 0.07, 0.3);
      thump(L, t, { f0: 96, f1: 55, drop: 0.02, d: 0.13, gain: g, out: { dry: 1, pan: -0.1 } });
      thump(L, t + gap, { f0: 84, f1: 50, drop: 0.02, d: 0.15, gain: g * 0.75, out: { dry: 1, pan: 0.1 } });
    }
    return r.range(3, 14);
  });
  // oncoming car on the other lane
  L.every(r.range(10, 25), (t) => {
    if (S > 0.25) {
      const dur = r.range(1.6, 2.6);
      swell(L, t, { kind: 'pink', dur, fFrom: 300, fPeak: 1500, fTo: 250, q: 0.6, gain: r.range(0.1, 0.22), peakAt: 0.45, out: { dry: 1, pan: -0.8, panTo: 0.5 } });
    }
    return r.range(18, 60);
  });
  // loose gravel pinging the wheel arch
  L.every(r.range(5, 12), (t) => {
    if (S > 0.3 && r.chance(0.6)) {
      const n = r.int(1, 4);
      for (let i = 0; i < n; i++)
        noiseHit(L, t + i * r.range(0.04, 0.2), { f: r.range(1500, 3500), q: 3, a: 0.001, d: 0.03, gain: r.range(0.01, 0.03), out: { dry: 1, pan: r.range(-0.7, 0.7) } });
    }
    return r.range(6, 20);
  });
}

/* ───────────────────────── ship ─────────────────────────
 * hull wash with a slow swell, low diesel thrum, gulls, rope creaks, far horn
 */
export function ship(L: Layer) {
  const r = L.rng;
  // hull wash: band of water noise breathing with the swell
  const washF = L.bp(700, 0.5);
  const wash = bed(L, 'pink', [washF, L.lp(4200, 0.5)], 0.3, { pan: -0.2 });
  L.wander(wash.gain, 0.16, 0.42, 2.4, { bias: 1.3 });
  L.wander(washF.frequency, 500, 1300, 2.9, { log: true });
  const hiss = bed(L, 'white', [L.hp(2500), L.lp(7500, 0.5)], 0.02, { pan: 0.3 });
  L.wander(hiss.gain, 0.008, 0.035, 2.1, { bias: 2 });
  loopBed(L, tex.lap(L), [L.lp(2600)], 0.08, { pan: 0.2 });
  // diesel: slow-beating low partials + chug
  const eng = L.gain(0.11);
  const chug = L.gain(1);
  const engLP = L.lp(170, 0.7);
  [38, 57.2, 76.1, 114.5].forEach((f, i) => L.send(L.osc(i === 1 ? 'triangle' : 'sine', f), engLP, [1, 0.6, 0.45, 0.2][i]));
  L.chain(engLP, chug, eng, L.dry);
  L.lfo(9.5, 0.22, chug.gain);
  const rum = bed(L, 'brown', [L.lp(90, 1)], 0.3);
  L.wander(rum.gain, 0.2, 0.4, 3);
  wind(L, { f: [400, 950], q: 0.6, level: [0.02, 0.12], period: 3.5, pan: 0.4 });

  // bow splashes on the swell
  L.every(r.range(2, 5), (t) => {
    const from = r.range(-0.7, 0.1);
    swell(L, t, { kind: 'pink', dur: r.range(1.8, 3.2), fFrom: 500, fPeak: r.range(1800, 3200), fTo: 700, q: 0.6, gain: r.range(0.08, 0.2), peakAt: 0.3, out: { dry: 1, pan: from, panTo: from + 0.5 } });
    return r.range(3.5, 8);
  });
  // gulls wheeling
  L.every(r.range(3, 9), (t) => {
    const pan = r.range(-0.9, 0.9);
    const far = r.range(0, 1);
    bird(L, t, 'gull', 0.07 * (1 - 0.6 * far), { dry: 1 - 0.5 * far, hall: 0.25 + 0.3 * far, pan, panTo: pan + r.range(-0.4, 0.4), lp: 4500 - 2200 * far });
    if (r.chance(0.35)) bird(L, t + r.range(0.6, 1.6), 'gull', 0.03, { dry: 0.5, hall: 0.4, pan: -pan, lp: 2500 });
    return r.range(7, 24);
  });
  L.every(r.range(5, 12), (t) => {
    creak(L, t, r.range(0.02, 0.05), { dry: 1, room: 0.3, pan: r.range(-0.6, 0.6) }, r.range(0.55, 0.9));
    return r.range(9, 26);
  });
  // another vessel, far across the water
  L.every(r.range(60, 120), (t) => {
    const s = L.voice(t, 4.5);
    if (s) {
      const g = s.gain(0);
      const f = s.lp(380, 0.7);
      s.chain(s.osc('sawtooth', 110, { t0: t, t1: t + 4.4 }), f);
      s.chain(s.osc('sawtooth', 138.9, { t0: t, t1: t + 4.4 }), f);
      s.chain(f, g);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.5);
      g.gain.setValueAtTime(0.05, t + 2.6);
      g.gain.linearRampToValueAtTime(0, t + 4);
      s.send(g, L.hall, 1);
      s.send(g, L.dry, 0.25);
    }
    return r.range(120, 300);
  });
}

/* ───────────────────────── airport terminal ─────────────────────────
 * big-hall room tone, far murmur, PA chime + garbled announcement,
 * rolling suitcases, heels on stone, a jet outside now and then
 */
export function airport(L: Layer) {
  const r = L.rng;
  const tone = bed(L, 'pink', [L.bp(330, 0.5), L.lp(1500)], 0.16, { hall: 0.3 });
  L.wander(tone.gain, 0.12, 0.2, 5);
  const hvac = bed(L, 'brown', [L.lp(130, 0.7)], 0.3);
  L.wander(hvac.gain, 0.24, 0.36, 6);
  bed(L, 'white', [L.bp(2600, 0.4), L.lp(5000)], 0.006);
  murmur(L, { voices: 6, gain: 0.5, lp: 1500, dry: 0.3, room: 0.5, hall: 0.9, pause: 2.2 });

  // PA: three-tone chime, then an unintelligible announcement
  L.every(r.range(8, 20), (t) => {
    const notes = r.pick([
      [523.25, 659.25, 783.99],
      [587.33, 493.88, 392],
      [659.25, 523.25, 587.33, 392],
    ]);
    notes.forEach((f, i) =>
      bell(L, t + i * 0.42, { freq: f, partials: BELLS.chime, decay: 1.6, gain: 0.03, attack: 0.008, out: { dry: 0.25, hall: 1, pan: 0.15 } }),
    );
    const t0 = t + notes.length * 0.42 + 0.7;
    const syl: Syl[] = [];
    let at = 0;
    const f0 = r.range(170, 215);
    const n = r.int(14, 26);
    for (let i = 0; i < n; i++) {
      const d = r.range(0.12, 0.24);
      const f = f0 * (1.1 - 0.2 * ((i % 9) / 9)) * r.range(0.95, 1.06);
      syl.push({ at, dur: d * 0.8, f0: f, f1: f * r.range(0.94, 1.05), amp: r.range(0.5, 1) });
      at += d + (r.chance(0.12) ? r.range(0.25, 0.5) : 0);
    }
    phrase(L, t0, syl, { type: 'sawtooth', gain: 0.045, bp: { f: r.range(900, 1300), q: 1.2 }, out: { dry: 0.12, hall: 1, pan: 0.15, lp: 2000 } });
    return r.range(45, 95);
  });

  // a trolley case rolling past over tile joints
  L.every(r.range(4, 10), (t) => {
    const dur = r.range(4, 7.5);
    const from = r.sign() * r.range(0.6, 0.95);
    const s = L.voice(t, dur + 0.2);
    if (s) {
      const g = s.gain(0);
      const gate = s.gain(0.6);
      s.chain(s.noise('brown', { t0: t, t1: t + dur + 0.1 }), s.bp(r.range(190, 300), 1.2), gate, g);
      s.lfo(r.range(7, 12), 0.4, gate.gain, 'triangle');
      const peak = r.range(0.25, 0.5);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + dur * 0.45);
      g.gain.linearRampToValueAtTime(0, t + dur);
      const p = s.pan(from);
      p.pan.setValueAtTime(from, t);
      p.pan.linearRampToValueAtTime(-from, t + dur);
      s.chain(g, p, L.dry);
      s.send(p, L.hall, 0.35);
    }
    return r.range(12, 34);
  });
  // heels crossing the hall
  L.every(r.range(3, 8), (t) => {
    const n = r.int(5, 12);
    const iv = r.range(0.46, 0.6);
    const from = r.range(-0.8, 0.8);
    const to = from + r.range(-0.6, 0.6);
    const g = r.range(0.012, 0.035);
    const f = r.range(1100, 1700);
    for (let i = 0; i < n; i++) {
      const x = i / n;
      noiseHit(L, t + i * iv + r.range(-0.012, 0.012), {
        f: f * (i % 2 ? 1 : 0.9),
        q: 3.5,
        a: 0.001,
        d: 0.035,
        gain: g * Math.sin(Math.PI * (0.15 + 0.7 * x)),
        out: { dry: 0.6, room: 0.3, hall: 0.8, pan: lerp(from, to, x) },
      });
    }
    return r.range(9, 26);
  });
  // a departure outside the glass
  L.every(r.range(30, 60), (t) => {
    swell(L, t, { kind: 'brown', type: 'lowpass', dur: r.range(9, 14), fFrom: 90, fPeak: 420, fTo: 110, gain: 0.5, peakAt: 0.4, out: { dry: 1, hall: 0.25, pan: 0.5, panTo: -0.5 } });
    return r.range(70, 160);
  });
}

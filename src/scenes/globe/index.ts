import * as THREE from 'three';
import type { SceneContext, SceneParams, Viewport } from '@/core/types';
import type { GlobeData, GlobeMarker, GlobeSceneApi } from '@/game/controller';
import { DEG, clamp, damp, ease, lerp, smoothstep } from '@/core/math';
import { Planet } from './planet';
import { Markers, type MarkerDef } from './markers';
import { ArcLine, Glint, type ArcStyle } from './routes';
import { angleBetween, lonDelta, subsolarPoint, toVec3, vecToLatLon, type LatLon } from './geo';

type Mode = 'title' | 'free' | 'cine' | 'dive';

interface Pose {
  lon: number;
  lat: number;
  /** camera altitude above the surface, planet radii */
  alt: number;
}

interface Tween {
  t: number;
  dur: number;
  from: Pose;
  to: Pose;
  /** relative pull-back in the middle of long moves */
  hop: number;
  ease: (t: number) => number;
}

/** Critically damped spring (exact step): eases in as well as out, unlike a plain exponential. */
class Spring {
  x = 0;
  v = 0;
  target = 0;
  constructor(public omega = 2.4) {}
  snap(v: number) {
    this.x = this.target = v;
    this.v = 0;
  }
  update(dt: number) {
    const w = this.omega;
    const d = this.x - this.target;
    const e = Math.exp(-w * dt);
    const c = (this.v + w * d) * dt;
    this.x = this.target + (d + c) * e;
    this.v = (this.v - w * c) * e;
    return this.x;
  }
}

const FOV = 30;
const TAN_HALF = Math.tan((FOV * DEG) / 2);
const ALT_MIN = 0.55;
const LAT_LIMIT = 72;
const TITLE_SPIN = 0.34; // deg / s at the start of the sway
const TITLE_SWAY = 15; // deg
const AUTO_SPIN = 0.85; // deg / s
const IDLE_BEFORE_SPIN = 7; // s

const PAPER = new THREE.Color(1.0, 0.9, 0.74);

const SAMPLE_DATA: GlobeData = {
  home: { name: '上海', lat: 31.23, lon: 121.47 },
  current: { lat: 31.23, lon: 121.47, id: null },
  destinations: [
    { id: 'switzerland', name: '瑞士', nameEn: 'Bernese Oberland', lat: 46.69, lon: 7.86, open: true, visited: true, accent: '#8fc3d9' },
    { id: 'kyoto', name: '京都', nameEn: 'Kyoto', lat: 35.01, lon: 135.77, open: true, visited: false, accent: '#d9694a' },
    { id: 'iceland', name: '冰岛', nameEn: 'South Coast', lat: 63.6, lon: -19, open: true, visited: false, accent: '#7fd6b3' },
    { id: 'paris', name: '巴黎', nameEn: 'Paris', lat: 48.86, lon: 2.35, open: false, visited: false, accent: '#c9a7d8' },
  ],
  legs: [{ from: { lat: 31.23, lon: 121.47 }, to: { lat: 46.69, lon: 7.86 }, mode: 'flight' }],
  planned: 'kyoto',
};

/**
 * The interactive Earth: title backdrop, destination picker, route drawing and the
 * plunge into a journey. See docs/ARCHITECTURE.md §3.3.
 */
export default class GlobeScene implements GlobeSceneApi {
  readonly id = 'globe';
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 40);

  private ctx!: SceneContext;
  private scene = new THREE.Scene();
  private planet!: Planet;
  private pins = new Markers();
  private routeGroup = new THREE.Group();
  private legArcs: ArcLine[] = [];
  private plannedArc: ArcLine | null = null;
  private glint = new Glint();
  private offs: (() => void)[] = [];
  private view: Viewport = { w: 1, h: 1, aspect: 1, portrait: false };

  private mode: Mode = 'free';
  private data: GlobeData | null = null;
  private pendingFocus: string | null | undefined = undefined;
  private needsSnap = true;
  private time = 0;

  // camera pose: current and target
  private lon = 100;
  private lat = 20;
  private alt = 4;
  private lonT = 100;
  private latT = 20;
  private altT = 4;
  private velLon = 0;
  private velLat = 0;
  private tween: Tween | null = null;
  private sx = new Spring(2.1);
  private sy = new Spring(2.1);
  private roll = new Spring(1.8);
  private fov = new Spring(3);
  private baseAlt = 4;
  private idle = 0;
  private autoSpin = 0;
  private dragging = false;
  private lastDragAt = 0;

  // overlay (pins + arcs) fade
  private overlay = 0;
  private overlayT = 0;

  // sun
  private sun = new THREE.Vector3(1, 0, 0);
  private sunPoint: LatLon = { lat: 0, lon: 0 };
  private sunOverride: LatLon | null = null;
  private sunClock = 0;

  // route being drawn
  private route: { arc: ArcLine; t: number; dur: number; resolve: (() => void) | null; fade: number } | null = null;
  // dive in progress
  private dive: {
    t: number;
    dur: number;
    from: Pose;
    to: LatLon;
    fov0: number;
    sx0: number;
    sy0: number;
    roll0: number;
    resolve: (() => void) | null;
  } | null = null;

  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private tmp3 = new THREE.Vector3();
  private titleClock = 0;
  private camPos = new THREE.Vector3();

  /* ───────────────────────── lifecycle ───────────────────────── */

  async init(ctx: SceneContext, params: SceneParams) {
    this.ctx = ctx;
    this.view = ctx.size;
    this.planet = new Planet(ctx);
    await this.planet.load();

    this.routeGroup.add(this.glint.mesh);
    this.routeGroup.renderOrder = 10;
    this.scene.add(this.planet.mesh, this.routeGroup, this.pins.group);

    this.updateSun(true);
    this.mode = params.title ? 'title' : 'free';
    this.pendingFocus = typeof params.focus === 'string' ? params.focus : undefined;
    this.fov.snap(FOV);
    this.applyFraming(true);
    this.alt = this.altT = this.baseAlt;
    if (this.mode === 'title') {
      this.poseTitle();
      this.needsSnap = false;
    } else {
      // until data arrives: look at the afternoon side of the planet
      this.lon = this.lonT = this.sunPoint.lon + 40;
      this.lat = this.latT = 22;
      this.overlay = this.overlayT = 1;
    }

    ctx.post.setLook({ exposure: 1.0, bloom: 0.3, bloomThreshold: 1.25, contrast: 1.06, saturation: 1.06, vignette: 0.34, grain: 0.03 }, true);
    ctx.audio.setAmbience('space');
    ctx.audio.setMusic('theme');

    const input = ctx.input;
    this.offs.push(
      input.on('down', () => this.onDown()),
      input.on('up', () => this.onUp()),
      input.on('drag', (e) => this.onDrag(e.dx, e.dy)),
      input.on('zoom', (e) => this.onZoom(e.factor)),
      input.on('tap', (e) => this.onTap(e.x, e.y, e.touch)),
      input.on('move', (e) => this.onMove(e.x, e.y)),
    );
    this.syncCamera();
  }

  resize(v: Viewport) {
    this.view = v;
    this.camera.aspect = v.aspect;
    const prevBase = this.baseAlt;
    this.applyFraming(false);
    // keep the player's zoom level relative to the new framing
    if (this.mode === 'title') this.altT = this.alt = this.baseAlt;
    else if (prevBase > 0 && !this.tween) this.altT = clamp((this.altT / prevBase) * this.baseAlt, ALT_MIN, this.altMax);
    if (this.tween) this.tween.to.alt = clamp((this.tween.to.alt / prevBase) * this.baseAlt, ALT_MIN, this.altMax);
  }

  dispose() {
    this.offs.forEach((off) => off());
    this.offs = [];
    this.endRoute();
    this.dive?.resolve?.();
    this.dive = null;
    this.clearArcs();
    this.pins.dispose();
    this.glint.dispose();
    this.planet.dispose();
    this.ctx.renderer.domElement.style.cursor = '';
  }

  render() {
    this.ctx.post.render(this.scene, this.camera);
  }

  /* ───────────────────────── framing ───────────────────────── */

  private get interactive() {
    return this.mode === 'free';
  }

  private get altMax() {
    return this.baseAlt * 1.3;
  }

  /** Where the planet sits in the frame and how large (radius in units of half the viewport height). */
  private framing(title: boolean) {
    const { aspect, portrait } = this.view;
    if (title) {
      // large, off-centre, cropped by the frame: negative space for the title on the left / top
      if (portrait) return { sx: 0.16, sy: -0.56, r: clamp(1.7 * aspect, 0.62, 1.0), roll: this.titleView().roll };
      return { sx: clamp(0.24 * aspect, 0.2, 0.46), sy: -0.6, r: 1.24, roll: this.titleView().roll };
    }
    // portrait: upper ~55% of the screen (a sheet rises from the bottom); landscape: a little left of centre
    if (portrait) return { sx: 0, sy: 0.43, r: Math.min(0.86 * aspect, 0.5), roll: 0 };
    return { sx: -0.15, sy: 0.02, r: Math.min(0.7, 0.6 * aspect), roll: 0 };
  }

  private altFor(r: number) {
    const k = 1 / (r * TAN_HALF);
    return Math.sqrt(1 + k * k) - 1;
  }

  private applyFraming(snap: boolean) {
    const f = this.framing(this.mode === 'title');
    this.baseAlt = this.altFor(f.r);
    if (this.mode === 'dive') return;
    this.sx.target = f.sx;
    this.sy.target = f.sy;
    this.roll.target = f.roll;
    this.fov.target = FOV;
    if (snap) {
      this.sx.snap(f.sx);
      this.sy.snap(f.sy);
      this.roll.snap(f.roll);
    }
  }

  /**
   * Title composition, chosen relative to the real sun: mostly daylight, the lit limb
   * toward the title, the evening terminator and the first city lights on the right.
   * The camera rolls so the light always comes from the upper left, whatever the season.
   */
  private titleView(): LatLon & { roll: number } {
    const lon = this.sunPoint.lon + 47;
    const lat = clamp(this.sunPoint.lat * 0.6 + 8, -12, 26);
    const z = toVec3(lat, lon, 1, this.tmp);
    const x = this.tmp2.set(0, 1, 0).cross(z).normalize();
    const y = this.tmp3.copy(z).cross(x);
    const a0 = Math.atan2(this.sun.dot(y), this.sun.dot(x)) / DEG;
    let roll = a0 - 158;
    roll = ((((roll + 180) % 360) + 360) % 360) - 180;
    return { lon, lat, roll: clamp(roll, -30, 30) };
  }

  private poseTitle() {
    const v = this.titleView();
    this.lon = this.lonT = v.lon;
    this.lat = this.latT = v.lat;
    this.alt = this.altT = this.baseAlt;
    this.roll.snap(v.roll);
    this.titleClock = 0;
    this.tween = null;
  }

  private currentPose(): Pose {
    return { lon: this.lon, lat: this.lat, alt: this.alt };
  }

  private flyTo(to: LatLon, alt: number, dur: number, hop = 0, e: (t: number) => number = ease.inOutCubic) {
    const lon = this.lon + lonDelta(this.lon, to.lon);
    this.tween = { t: 0, dur: Math.max(0.01, dur), from: this.currentPose(), to: { lon, lat: clamp(to.lat, -LAT_LIMIT, LAT_LIMIT), alt }, hop, ease: e };
    this.velLon = this.velLat = 0;
    this.autoSpin = 0;
    this.idle = 0;
  }

  private cancelTween() {
    if (!this.tween) return;
    this.tween = null;
    this.lonT = this.lon;
    this.latT = this.lat;
    this.altT = this.alt;
  }

  /* ───────────────────────── public API ───────────────────────── */

  setData(data: GlobeData) {
    this.data = data;
    const defs: MarkerDef[] = data.destinations.map((d) => ({
      id: d.id,
      lat: d.lat,
      lon: d.lon,
      kind: d.open ? 0 : 1,
      visited: d.visited,
      color: new THREE.Color(d.accent),
    }));
    defs.push({ id: 'home', lat: data.home.lat, lon: data.home.lon, kind: 2, visited: false, color: new THREE.Color(1, 1, 1) });
    this.pins.set(defs, data.current);
    if (this.pins.selected && !data.destinations.some((d) => d.id === this.pins.selected)) this.pins.selected = null;

    // journeys so far + the planned next stop
    this.clearArcs();
    const n = data.legs.length;
    data.legs.forEach((leg, i) => {
      if (angleBetween(leg.from, leg.to) < 0.002) return;
      const recency = n <= 1 ? 1 : i / (n - 1);
      const style: ArcStyle = { color: PAPER, core: 0.75, glow: 5.5, opacity: lerp(0.5, 0.9, recency), tail: 1, dash: 0, phase: (i * 0.37) % 1 };
      const arc = new ArcLine(leg.from, leg.to, style, this.ctx.quality.tier === 0 ? 64 : 96);
      this.legArcs.push(arc);
      this.routeGroup.add(arc.mesh);
    });
    const planned = data.planned ? data.destinations.find((d) => d.id === data.planned) : null;
    if (planned && angleBetween(data.current, planned) > 0.002) {
      const ang = angleBetween(data.current, planned);
      const color = new THREE.Color(planned.accent).lerp(new THREE.Color(1, 1, 1), 0.55);
      const style: ArcStyle = { color, core: 0.7, glow: 4, opacity: 0.6, tail: 0, dash: Math.max(6, Math.round(ang * 26)) };
      this.plannedArc = new ArcLine(data.current, planned, style, 96);
      this.routeGroup.add(this.plannedArc.mesh);
    }

    if (this.needsSnap && this.mode !== 'title') {
      this.needsSnap = false;
      const p = this.homeView();
      this.lon = this.lonT = p.lon;
      this.lat = this.latT = p.lat;
      this.tween = null;
    }
  }

  /** The view the interactive globe opens on: the requested focus, else where the traveller is. */
  private homeView(): LatLon {
    const d = this.data;
    if (!d) return { lon: this.lon, lat: this.lat };
    const focus = this.pendingFocus ? d.destinations.find((x) => x.id === this.pendingFocus) : null;
    const at = focus ?? d.current;
    return { lon: at.lon, lat: clamp(at.lat * 0.9, -60, 60) };
  }

  select(id: string | null) {
    const dest = id ? this.data?.destinations.find((d) => d.id === id) : null;
    this.pins.selected = dest ? dest.id : null;
    if (!dest || this.mode !== 'free') return;
    const ang = angleBetween({ lat: this.lat, lon: this.lon }, dest);
    const alt = Math.min(this.tween ? this.tween.to.alt : this.altT, this.baseAlt * 0.8);
    this.flyTo({ lat: clamp(dest.lat, -66, 66), lon: dest.lon }, alt, 1.15 + 1.4 * (ang / Math.PI), ang > 0.6 ? 0.22 * (ang / Math.PI) : 0);
  }

  setTitleMode(on: boolean) {
    if (on) {
      if (this.mode === 'title') return;
      this.mode = 'title';
      this.applyFraming(false);
      this.overlayT = 0;
      this.pins.selected = null;
      this.titleClock = 0;
      this.flyTo(this.titleView(), this.baseAlt, 3.2);
      return;
    }
    if (this.mode !== 'title') {
      if (this.mode === 'free') this.overlayT = 1;
      return;
    }
    this.mode = 'free';
    this.applyFraming(false);
    this.overlayT = 1;
    this.needsSnap = false;
    const p = this.homeView();
    const ang = angleBetween({ lat: this.lat, lon: this.lon }, p);
    this.flyTo(p, this.baseAlt, 2.6 + 1.2 * (ang / Math.PI), 0, ease.inOutCubic);
  }

  playRoute(from: LatLon, to: LatLon, seconds = 3.2): Promise<void> {
    this.endRoute();
    if (this.mode === 'title') this.setTitleMode(false);
    this.mode = 'cine';
    this.overlayT = 1;
    this.setHover(null);
    const arc = new ArcLine(from, to, { color: new THREE.Color(1.0, 0.92, 0.78), core: 1.1, glow: 9, opacity: 1, tail: 0, dash: 0 }, 128);
    arc.uniforms.uProgress.value = 0;
    arc.uniforms.uHead.value = 1;
    arc.mesh.renderOrder = 12;
    this.routeGroup.add(arc.mesh);

    // frame both ends: aim at the middle of the great circle, back off until both fit
    const mid = vecToLatLon(arc.at(0.5, this.tmp));
    const half = arc.angle / 2;
    const { aspect, portrait } = this.view;
    const safe = portrait ? 0.82 * aspect : Math.min(0.7, 0.8 * aspect);
    const d = Math.cos(half) + Math.sin(half) / (safe * TAN_HALF);
    const alt = clamp(d - 1, 1.0, this.altMax * 1.15);
    const ang = angleBetween({ lat: this.lat, lon: this.lon }, mid);
    this.flyTo({ lat: clamp(mid.lat, -64, 64), lon: mid.lon }, alt, Math.min(seconds * 0.62, 1.2 + ang), 0, ease.inOutCubic);

    return new Promise<void>((resolve) => {
      this.route = { arc, t: 0, dur: Math.max(0.2, seconds), resolve, fade: 1 };
    });
  }

  diveTo(lat: number, lon: number, seconds = 2.2): Promise<void> {
    this.dive?.resolve?.();
    this.tween = null;
    this.mode = 'dive';
    this.setHover(null);
    const sunny = smoothstep(-0.12, 0.2, toVec3(lat, lon, 1, this.tmp).dot(this.sun));
    (this.planet.uniforms.uVeilColor.value as THREE.Color).setRGB(lerp(0.035, 1.32, sunny), lerp(0.05, 1.38, sunny), lerp(0.085, 1.45, sunny));
    this.ctx.audio.sfx('whoosh', { volume: 0.5 });
    return new Promise<void>((resolve) => {
      this.dive = {
        t: 0,
        dur: Math.max(0.2, seconds),
        from: this.currentPose(),
        to: { lat: clamp(lat, -82, 82), lon: this.lon + lonDelta(this.lon, lon) },
        fov0: this.fov.x,
        sx0: this.sx.x,
        sy0: this.sy.x,
        roll0: this.roll.x,
        resolve,
      };
    });
  }

  markers(): GlobeMarker[] {
    const out: GlobeMarker[] = [];
    for (const it of this.pins.list) {
      const s = this.project(it.pos);
      out.push({ id: it.def.id, x: s.x, y: s.y, visible: s.visible, facing: s.facing });
    }
    return out;
  }

  debug(cmd: string, value?: unknown) {
    const v = (value ?? {}) as Record<string, any>;
    switch (cmd) {
      case 'look': {
        this.tween = null;
        if (typeof v.lon === 'number') this.lon = this.lonT = v.lon;
        if (typeof v.lat === 'number') this.lat = this.latT = clamp(v.lat, -89, 89);
        if (typeof v.dist === 'number') this.alt = this.altT = Math.max(0.02, v.dist - 1);
        this.velLon = this.velLat = 0;
        this.idle = -1e6; // hold still for the screenshot
        this.needsSnap = false;
        break;
      }
      case 'sun':
        this.sunOverride = value === null ? null : { lat: v.lat ?? 0, lon: v.lon ?? 0 };
        this.updateSun(true);
        break;
      case 'time':
        this.sunOverride = subsolarPoint(new Date(String(value)));
        this.updateSun(true);
        break;
      case 'data':
        this.setData((value as GlobeData) ?? SAMPLE_DATA);
        break;
      case 'title':
        this.setTitleMode(!!value);
        break;
      case 'select':
        this.select((value as string) ?? null);
        break;
      case 'route': {
        if (!this.data) this.setData(SAMPLE_DATA);
        const d = this.data!;
        const to = d.destinations.find((x) => x.id === v.to) ?? d.destinations.find((x) => x.open && x.id !== d.current.id) ?? d.destinations[0];
        if (to) void this.playRoute(v.from ?? d.current, to, v.seconds ?? 3.2);
        break;
      }
      case 'dive': {
        const at = (typeof v.lat === 'number' ? v : this.data?.current) ?? { lat: this.lat, lon: this.lon };
        void this.diveTo(at.lat, at.lon, v.seconds ?? 2.2);
        break;
      }
    }
  }

  /* ───────────────────────── input ───────────────────────── */

  private touch() {
    this.idle = 0;
    this.autoSpin = 0;
  }

  private onDown() {
    if (!this.interactive) return;
    this.dragging = true;
    this.velLon = this.velLat = 0;
    this.touch();
  }

  private onUp() {
    this.dragging = false;
    if (!this.interactive) return;
    // a flick only carries if the finger was still moving when it lifted
    if (performance.now() - this.lastDragAt > 90) this.velLon = this.velLat = 0;
    this.touch();
  }

  private onDrag(dx: number, dy: number) {
    if (!this.interactive) return;
    this.cancelTween();
    this.touch();
    // the point under the finger follows the finger
    const degPerPx = ((2 * TAN_HALF) / this.view.h) * this.alt / DEG;
    const cosLat = Math.max(0.35, Math.cos(this.lat * DEG));
    const dLon = (-dx * degPerPx) / cosLat;
    const dLat = dy * degPerPx;
    this.lonT += dLon;
    this.latT = clamp(this.latT + dLat, -LAT_LIMIT, LAT_LIMIT);
    const now = performance.now();
    const dtMs = clamp(now - this.lastDragAt, 4, 60);
    this.lastDragAt = now;
    const k = 0.35;
    this.velLon = lerp(this.velLon, (dLon / dtMs) * 1000, k);
    this.velLat = lerp(this.velLat, (dLat / dtMs) * 1000, k);
  }

  private onZoom(factor: number) {
    if (!this.interactive) return;
    if (this.tween) {
      // keep gliding, only retarget the altitude
      this.tween.to.alt = clamp(this.tween.to.alt / factor, ALT_MIN, this.altMax);
    } else {
      this.altT = clamp(this.altT / factor, ALT_MIN, this.altMax);
    }
    this.touch();
  }

  private pick(x: number, y: number, radius: number): string | null {
    let best: string | null = null;
    let bestD = radius;
    for (const it of this.pins.list) {
      if (it.def.kind === 2) continue;
      const s = this.project(it.pos);
      if (!s.visible) continue;
      // open destinations win ties against quiet ones
      const d = Math.hypot(s.x - x, s.y - y) - (it.def.kind === 0 ? 4 : 0);
      if (d < bestD) {
        bestD = d;
        best = it.def.id;
      }
    }
    return best;
  }

  private onTap(x: number, y: number, touch: boolean) {
    if (!this.interactive || this.overlay < 0.5) return;
    this.touch();
    this.ctx.emit('select', { id: this.pick(x, y, touch ? 40 : 26) });
  }

  private onMove(x: number, y: number) {
    if (!this.interactive || this.overlay < 0.5) return;
    this.setHover(this.pick(x, y, 24));
  }

  private setHover(id: string | null) {
    if (id === this.pins.hovered) return;
    this.pins.hovered = id;
    this.ctx.renderer.domElement.style.cursor = id ? 'pointer' : '';
    this.ctx.emit('hover', { id });
  }

  /* ───────────────────────── update ───────────────────────── */

  private updateSun(force = false) {
    this.sunClock -= force ? 1e9 : 0;
    if (this.sunClock > 0) return;
    this.sunClock = 5;
    this.sunPoint = this.sunOverride ?? subsolarPoint(new Date());
    toVec3(this.sunPoint.lat, this.sunPoint.lon, 1, this.sun);
    (this.planet.uniforms.uSunDir.value as THREE.Vector3).copy(this.sun);
  }

  update(dt: number, _time: number) {
    this.time += dt;
    this.sunClock -= dt;
    this.updateSun();

    if (this.dive) this.updateDive(dt);
    else this.updateOrbit(dt);

    this.sx.update(dt);
    this.sy.update(dt);
    this.roll.update(dt);
    this.fov.update(dt);
    this.syncCamera();

    // overlay
    this.overlay = damp(this.overlay, this.overlayT, this.overlayT > this.overlay ? 1.6 : 4, dt);
    if (Math.abs(this.overlay - this.overlayT) < 0.002) this.overlay = this.overlayT;
    const fovTan = Math.tan((this.fov.x * DEG) / 2);
    const pxWorld = (2 * fovTan) / this.view.h;
    this.pins.alpha = this.overlay;
    this.pins.update(dt, this.time, this.camPos, pxWorld);

    const buf = this.ctx.post.bufferSize;
    const dpr = buf.h / Math.max(1, this.view.h);
    for (const arc of this.legArcs) arc.update(this.time, buf.w, buf.h, dpr, this.overlay);
    if (this.plannedArc) {
      // the dashed intention gives way to the real line once the journey is being drawn
      this.plannedArc.opacity = damp(this.plannedArc.opacity, this.route ? 0 : 0.6, 3, dt);
      this.plannedArc.update(this.time, buf.w, buf.h, dpr, this.overlay);
    }
    this.updateRoute(dt, buf.w, buf.h, dpr, pxWorld);

    this.planet.update(dt, this.time);
    this.planet.uniforms.uDetail.value = smoothstep(1.9, 0.6, this.alt);
  }

  private updateOrbit(dt: number) {
    const tw = this.tween;
    if (tw) {
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const e = tw.ease(tw.t);
      this.lon = lerp(tw.from.lon, tw.to.lon, e);
      this.lat = lerp(tw.from.lat, tw.to.lat, e);
      this.alt = Math.exp(lerp(Math.log(tw.from.alt), Math.log(tw.to.alt), e)) * (1 + tw.hop * Math.sin(Math.PI * e));
      this.lonT = this.lon;
      this.latT = this.lat;
      this.altT = tw.to.alt;
      if (tw.t >= 1) {
        this.tween = null;
        this.alt = this.altT;
      }
      return;
    }

    if (this.mode === 'title') {
      // a very slow sway toward the day side and back: the composition never drifts into darkness
      this.titleClock += dt;
      const v = this.titleView();
      this.lonT = v.lon - TITLE_SWAY * Math.sin(this.titleClock * (TITLE_SPIN / TITLE_SWAY));
      this.latT = v.lat;
      this.roll.target = v.roll;
      this.lon = this.lonT;
      this.lat = damp(this.lat, this.latT, 2, dt);
      this.alt = damp(this.alt, this.altT, 2, dt);
      return;
    }

    if (this.mode === 'free') {
      if (!this.dragging) {
        // inertia after a flick
        if (Math.abs(this.velLon) + Math.abs(this.velLat) > 0.01) {
          this.lonT += this.velLon * dt;
          this.latT = clamp(this.latT + this.velLat * dt, -LAT_LIMIT, LAT_LIMIT);
          const f = Math.exp(-2.4 * dt);
          this.velLon *= f;
          this.velLat *= f;
          this.idle = 0;
        }
        this.idle += dt;
        const spin = this.idle > IDLE_BEFORE_SPIN && !this.pins.selected && !this.ctx.input.down ? 1 : 0;
        this.autoSpin = damp(this.autoSpin, spin, spin ? 0.6 : 6, dt);
        // slower when close to the ground so the surface drifts at a similar pace on screen
        this.lonT += this.autoSpin * AUTO_SPIN * clamp(this.alt / this.baseAlt, 0.25, 1) * dt;
      }
    }

    const k = this.dragging ? 16 : 7;
    this.lon = damp(this.lon, this.lonT, k, dt);
    this.lat = damp(this.lat, this.latT, k, dt);
    this.alt = Math.exp(damp(Math.log(this.alt), Math.log(this.altT), 6, dt));
  }

  private updateDive(dt: number) {
    const d = this.dive!;
    d.t += dt;
    const u = d.t / d.dur;
    const turn = ease.inOutCubic(clamp(u / 0.7));
    this.lon = this.lonT = lerp(d.from.lon, d.to.lon, turn);
    this.lat = this.latT = lerp(d.from.lat, d.to.lat, turn);
    // exponential approach with an ease-in on top: the ground comes up faster and faster
    const k = Math.pow(Math.min(u, 1.6), 2.1);
    this.alt = this.altT = Math.max(0.021, Math.exp(lerp(Math.log(d.from.alt), Math.log(0.034), k)));
    const s = smoothstep(0, 1, clamp(u));
    this.sx.snap(lerp(d.sx0, 0, s));
    this.sy.snap(lerp(d.sy0, 0, s));
    this.roll.snap(lerp(d.roll0, 0, s));
    this.fov.snap(lerp(d.fov0, 47, ease.inCubic(clamp(u / 1.2))));
    this.planet.uniforms.uVeil.value = smoothstep(0.5, 1.12, u);
    this.overlayT = 0;
    this.overlay = Math.min(this.overlay, 1 - smoothstep(0.15, 0.55, u));
    if (u >= 1 && d.resolve) {
      const r = d.resolve;
      d.resolve = null;
      r();
    }
  }

  private updateRoute(dt: number, bw: number, bh: number, dpr: number, pxWorld: number) {
    const r = this.route;
    if (!r) {
      this.glint.mesh.visible = false;
      return;
    }
    r.t += dt;
    const u = r.t / r.dur;
    const p = ease.inOutSine(clamp((u - 0.13) / 0.76));
    r.arc.uniforms.uProgress.value = p * 1.004;
    // after arrival the head settles and the line relaxes into a steady glow
    const after = clamp((u - 0.9) / 0.35);
    r.arc.uniforms.uHead.value = 1 - after;
    r.arc.update(this.time, bw, bh, dpr, this.overlay);

    const head = r.arc.at(p, this.tmp2);
    const gu = this.glint.uniforms;
    (gu.uPos.value as THREE.Vector3).copy(head);
    gu.uSize.value = 44 * pxWorld * head.distanceTo(this.camPos);
    const show = smoothstep(0.0, 0.06, p) * (1 - after) * this.overlay;
    gu.uAlpha.value = show * (0.85 + 0.15 * Math.sin(this.time * 23));
    this.glint.mesh.visible = show > 0.003;

    if (u >= 1 && r.resolve) {
      const res = r.resolve;
      r.resolve = null;
      if (this.mode === 'cine') this.mode = 'free';
      res();
    }
  }

  private endRoute() {
    const r = this.route;
    if (!r) return;
    r.resolve?.();
    this.routeGroup.remove(r.arc.mesh);
    r.arc.dispose();
    this.route = null;
    this.glint.mesh.visible = false;
    if (this.mode === 'cine') this.mode = 'free';
  }

  private clearArcs() {
    for (const a of this.legArcs) {
      this.routeGroup.remove(a.mesh);
      a.dispose();
    }
    this.legArcs = [];
    if (this.plannedArc) {
      this.routeGroup.remove(this.plannedArc.mesh);
      this.plannedArc.dispose();
      this.plannedArc = null;
    }
    // a finished route drawing is superseded by the legs in the new data
    if (this.route && !this.route.resolve) {
      this.routeGroup.remove(this.route.arc.mesh);
      this.route.arc.dispose();
      this.route = null;
    }
  }

  /** Write the pose into the camera (incl. lens shift) and hand the basis to the planet shader. */
  private syncCamera() {
    const cam = this.camera;
    const dist = 1 + this.alt;
    toVec3(this.lat, this.lon, dist, cam.position);
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    cam.rotateZ(this.roll.x * DEG);
    cam.fov = this.fov.x;
    cam.aspect = this.view.aspect;
    cam.near = Math.max(0.002, this.alt * 0.25);
    cam.far = dist + 3;
    cam.updateProjectionMatrix();
    // lens shift: the optical axis (→ planet centre) lands at NDC (sx, sy); the disc stays a true circle
    const pe = cam.projectionMatrix.elements;
    pe[8] = -this.sx.x;
    pe[9] = -this.sy.x;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
    this.camPos.copy(cam.position);
    const tanHalf = Math.tan((cam.fov * DEG) / 2);
    this.planet.setCamera(cam, tanHalf, this.sx.x, this.sy.x, this.ctx.post.bufferSize.h);
  }

  private project(p: THREE.Vector3) {
    const cam = this.camera;
    const v = this.tmp.copy(p).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
    const x = (v.x * 0.5 + 0.5) * this.view.w;
    const y = (0.5 - v.y * 0.5) * this.view.h;
    const n = this.tmp2.copy(p).normalize();
    const toCam = this.tmp.copy(this.camPos).sub(p).normalize();
    const cosView = n.dot(toCam);
    return { x, y, visible: cosView > 0.03, facing: smoothstep(0.03, 0.4, cosView) };
  }
}

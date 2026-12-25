import * as THREE from 'three';
import type { App } from '@/core/app';
import { Emitter } from '@/core/events';
import type { GameScene, PlaceScene, SceneTimeline } from '@/core/types';
import { GameActions } from './actions';
import { Store } from './store';
import type { DestinationDef, HotspotDef, NodeDef, PhotoMeta, TransportMode } from './types';
import { World } from './world';
import type { Dialogue, DirectorHost, WorldEvent } from './dialogue';

export type Mode = 'boot' | 'title' | 'globe' | 'transit' | 'place' | 'flyover';

/** Screen-space hotspot for the HUD, refreshed every frame while in a place. */
export interface ProjectedHotspot {
  def: HotspotDef;
  /** CSS pixels */
  x: number;
  y: number;
  /** in front of the camera and inside the viewport */
  onScreen: boolean;
  /** 0 at screen centre … 1 at the edge */
  centerDist: number;
  /** world distance from the camera */
  distance: number;
  /** secrets are only shown once the player has looked close to them or already found them */
  revealed: boolean;
  /** found secret / met npc / done activity */
  done: boolean;
}

/** Marker on the globe, projected for DOM labels. */
export interface GlobeMarker {
  id: string;
  x: number;
  y: number;
  /** on the visible hemisphere */
  visible: boolean;
  /** 0..1 how much the marker faces the camera (fade labels near the limb) */
  facing: number;
}

/** Methods the globe scene implements in addition to GameScene (see docs/CONTRACTS.md). */
export interface GlobeSceneApi extends GameScene {
  setData(data: GlobeData): void;
  /** highlight a destination and glide the camera so it faces the viewer (null clears) */
  select(id: string | null): void;
  /** draw the animated great-circle route for a new journey; resolves when the line has been drawn */
  playRoute(from: { lat: number; lon: number }, to: { lat: number; lon: number }, seconds?: number): Promise<void>;
  /** cinematic plunge toward a point on the surface (used right before a transport scene) */
  diveTo(lat: number, lon: number, seconds?: number): Promise<void>;
  /** title mode: far, slow, no interaction. false → normal interactive framing */
  setTitleMode(on: boolean): void;
  markers(): GlobeMarker[];
}

export interface GlobeData {
  home: { name: string; lat: number; lon: number };
  /** where the traveller currently is (home or a destination) */
  current: { lat: number; lon: number; id: string | null };
  destinations: { id: string; name: string; nameEn: string; lat: number; lon: number; open: boolean; visited: boolean; accent: string }[];
  /** past journeys, oldest first */
  legs: { from: { lat: number; lon: number }; to: { lat: number; lon: number }; mode: TransportMode }[];
  /** planned next stop (drawn as a faint dashed arc) */
  planned: string | null;
}

export interface ControllerEvents extends Record<string, unknown> {
  mode: { mode: Mode; prev: Mode };
  /** globe: marker under the pointer changed / a destination was picked (null = deselected) */
  'globe:hover': { dest: string | null };
  'globe:select': { dest: string | null };
  /** a transport or fly-over sequence begins */
  'transit:start': { mode: TransportMode | 'flyover'; from: string; to: string; toNode: string | null };
  /** transport scenes announce chapters (e.g. 「穿越云层」) */
  'transit:chapter': { title: string; subtitle?: string };
  'transit:end': { mode: TransportMode | 'flyover' };
  /** entered an explorable node */
  'place:enter': { dest: DestinationDef; node: NodeDef; first: boolean; arrival: boolean };
  /** a look / secret hotspot was examined */
  caption: { label: string; text: string; factual: boolean; secret: boolean };
  /** an activity was performed */
  activity: { id: string };
  /** cinematic title card request */
  title: { kicker?: string; title: string; subtitle?: string; hold?: number };
  notice: { text: string; kind: 'info' | 'state' | 'fact' };
  loading: { active: boolean };
  /** immersive (UI-free) viewing toggled */
  immersive: { on: boolean };
  /** new stamp earned (after arrival) */
  stamp: { dest: string };
}

/** Per-destination transport chain played on arrival from another destination / home. */
const ARRIVAL_CHAIN: Record<string, TransportMode[]> = {
  switzerland: ['flight', 'train'],
};

/** Scene ids of transports. */
const TRANSPORT_SCENE: Partial<Record<TransportMode, string>> = {
  flight: 'flight',
  train: 'train',
  road: 'road',
};

/**
 * Orchestrates the whole experience: title → globe → transit → place, and keeps
 * scenes, store, audio and dialogue in sync. UI code talks to this object only.
 */
export class GameController extends Emitter<ControllerEvents> implements DirectorHost {
  readonly store: Store;
  readonly actions: GameActions;
  readonly world = World;
  dialogue!: Dialogue;
  mode: Mode = 'boot';
  immersive = false;
  /** currently selected destination on the globe */
  selected: string | null = null;
  private busy = false;
  private projected: ProjectedHotspot[] = [];
  private tmp = new THREE.Vector3();
  private lookedAt = new Set<string>();
  private skipRequested = false;

  constructor(readonly app: App) {
    super();
    this.store = new Store();
    this.actions = new GameActions(this.store);

    app.scenes.on('scene', ({ id, event, payload }) => this.onSceneEvent(id, event, payload));
    app.scenes.on('loading', ({ active }) => this.emit('loading', { active }));

    this.store.on('time', ({ tod }) => {
      this.place?.setTimeOfDay(tod);
      this.dialogue?.notify({ type: 'time', tod });
    });
    this.store.on('weather', ({ weather }) => {
      this.place?.setWeather(weather);
      this.dialogue?.notify({ type: 'weather', weather });
    });
    this.store.on('settings', () => this.applySettings());
    this.store.on('stamp', ({ dest }) => this.emit('stamp', { dest }));
    this.applySettings();

    app.onFrame((dt) => {
      this.dialogue?.update(dt);
      if (this.mode === 'place') this.projectHotspots();
    });
  }

  /* ───────────────────────── helpers ───────────────────────── */

  private setMode(mode: Mode) {
    if (mode === this.mode) return;
    const prev = this.mode;
    this.mode = mode;
    this.emit('mode', { mode, prev });
  }

  private applySettings() {
    const s = this.store.state.settings;
    const a = this.app.audioFacade;
    a.setVolume('master', s.volume.master);
    a.setVolume('music', s.volume.music);
    a.setVolume('ambience', s.volume.ambience);
    a.setVolume('voice', s.volume.voice);
    a.setVolume('sfx', s.volume.sfx);
    if (this.app.quality.mode !== s.quality) this.app.quality.setMode(s.quality);
  }

  private get globe(): GlobeSceneApi | null {
    return this.app.scenes.currentId === 'globe' ? (this.app.scenes.current as GlobeSceneApi) : null;
  }

  /** the active place scene, if any */
  get place(): PlaceScene | null {
    const s = this.app.scenes.current as PlaceScene | null;
    return this.mode === 'place' && s && typeof (s as any).hotspots === 'function' ? s : null;
  }

  get currentDest(): DestinationDef | undefined {
    return World.dest(this.store.state.location.dest);
  }

  get currentNode(): NodeDef | undefined {
    return World.node(this.store.state.location.node);
  }

  /** timeline of the running transport / fly-over scene (for skip / pause / linger UI) */
  get timeline(): SceneTimeline | null {
    return (this.mode === 'transit' || this.mode === 'flyover' ? this.app.scenes.current?.timeline : null) ?? null;
  }

  notice(text: string, kind: 'info' | 'state' | 'fact' = 'info') {
    this.emit('notice', { text, kind });
  }

  private notify(e: WorldEvent) {
    try {
      this.dialogue?.notify(e);
    } catch (err) {
      console.warn('[controller] dialogue.notify failed', err);
    }
  }

  globeData(): GlobeData {
    const s = this.store.state;
    const pos = (id: string) => {
      if (id === 'home') return { lat: s.home.lat, lon: s.home.lon };
      const d = World.dest(id)!;
      return { lat: d.lat, lon: d.lon };
    };
    const cur = this.currentDest;
    return {
      home: { name: s.home.name, lat: s.home.lat, lon: s.home.lon },
      current: cur ? { lat: cur.lat, lon: cur.lon, id: cur.id } : { lat: s.home.lat, lon: s.home.lon, id: null },
      destinations: World.destinations.map((d) => ({
        id: d.id,
        name: d.name,
        nameEn: d.nameEn,
        lat: d.lat,
        lon: d.lon,
        open: d.open,
        visited: !!s.visited[d.id],
        accent: d.accent,
      })),
      legs: s.legs.filter((l) => l.from === 'home' || World.dest(l.from)).map((l) => ({ from: pos(l.from), to: pos(l.to), mode: l.mode })),
      planned: s.plan.next,
    };
  }

  /* ───────────────────────── title & globe ───────────────────────── */

  /** Boot into the title screen (globe behind it). */
  async start() {
    await this.app.scenes.go('globe', { title: true }, { in: 2.2 });
    this.globe?.setData(this.globeData());
    this.globe?.setTitleMode(true);
    this.setMode('title');
  }

  /** Player pressed "begin / continue" on the title screen (a user gesture → unlock audio). */
  async begin() {
    if (this.mode !== 'title' || this.busy) return;
    void this.app.audioFacade.unlock();
    const loc = this.store.state.location;
    if (loc.dest && loc.node && World.node(loc.node)) {
      // continue the journey where it was left
      await this.enterPlace(loc.node, { arrival: false, resume: true });
    } else {
      this.globe?.setTitleMode(false);
      this.setMode('globe');
      this.notify({ type: 'globe' });
    }
  }

  /** Open the globe from a place to plan the next leg (the traveller stays where they are). */
  async openGlobe() {
    if (this.busy || this.mode === 'globe') return;
    this.busy = true;
    try {
      this.dialogue?.leave();
      await this.app.scenes.go('globe', { focus: this.store.state.location.dest }, { color: 'night', out: 1.0, in: 1.6 });
      this.globe?.setData(this.globeData());
      this.globe?.setTitleMode(false);
      this.selected = null;
      this.setMode('globe');
      this.notify({ type: 'globe' });
    } finally {
      this.busy = false;
    }
  }

  /** Leave the globe and go back to the current place without travelling. */
  async closeGlobe() {
    const loc = this.store.state.location;
    if (this.mode !== 'globe' || !loc.node) return;
    await this.enterPlace(loc.node, { arrival: false, resume: true });
  }

  selectDestination(id: string | null) {
    if (this.mode !== 'globe') return;
    if (id && !World.dest(id)) return;
    this.selected = id;
    this.globe?.select(id);
    this.emit('globe:select', { dest: id });
  }

  /** Which ways of travelling to a destination are offered from here. */
  transportOptions(destId: string): TransportMode[] {
    const d = World.dest(destId);
    if (!d || !d.open || d.id === this.store.state.location.dest) return [];
    return ['flight'];
  }

  /* ───────────────────────── journeys ───────────────────────── */

  /** Start an inter-destination journey from the globe. */
  async travelTo(destId: string, mode: TransportMode = 'flight') {
    const dest = World.dest(destId);
    if (!dest || !dest.open || this.busy) return false;
    const s = this.store.state;
    const fromId = s.location.dest ?? 'home';
    if (fromId === destId) return false;
    const fromDef = World.dest(fromId);
    const from = fromDef
      ? { id: fromDef.id, name: fromDef.name, nameEn: fromDef.nameEn, lat: fromDef.lat, lon: fromDef.lon, airport: fromDef.airport }
      : { id: 'home', name: s.home.name, nameEn: s.home.nameEn, lat: s.home.lat, lon: s.home.lon, airport: { code: 'PVG', name: '浦东国际机场' } };
    this.busy = true;
    try {
      this.dialogue?.leave();
      this.actions.depart(destId, mode);
      this.notify({ type: 'depart', to: destId, mode });
      this.emit('transit:start', { mode, from: from.id, to: destId, toNode: dest.arrivalNode });
      this.setMode('transit');

      // 1 — the route is drawn on the globe, then the camera dives toward the departure point
      const globe = this.globe;
      if (globe) {
        globe.select(null);
        await globe.playRoute({ lat: from.lat, lon: from.lon }, { lat: dest.lat, lon: dest.lon });
        void globe.diveTo(from.lat, from.lon, 2.2);
        await wait(1300);
      }

      // 2 — transport chain
      const chain = ARRIVAL_CHAIN[destId] ?? [mode];
      for (let i = 0; i < chain.length; i++) {
        const leg = chain[i];
        const sceneId = TRANSPORT_SCENE[leg];
        if (!sceneId || !this.app.scenes.has(sceneId)) continue;
        this.notify({ type: 'transit', mode: leg, phase: 'start', to: destId });
        // a second leg starts where the first one landed
        if (i > 0) this.emit('transit:start', { mode: leg, from: destId, to: destId, toNode: dest.arrivalNode });
        await this.playTransport(sceneId, {
          from,
          to: { id: dest.id, name: dest.name, nameEn: dest.nameEn, country: dest.country, lat: dest.lat, lon: dest.lon, airport: dest.airport },
          variant: leg === 'train' ? 'arrival' : 'default',
          rideLength: s.settings.rideLength,
          first: i === 0,
        });
        this.notify({ type: 'transit', mode: leg, phase: 'end', to: destId });
        this.emit('transit:end', { mode: leg });
      }

      // 3 — arrival
      this.actions.arrive(destId);
      this.busy = false;
      await this.enterPlace(dest.arrivalNode, { arrival: true });
      return true;
    } finally {
      this.busy = false;
    }
  }

  /** Runs a transport scene until it reports 'done' (or is skipped). */
  private async playTransport(sceneId: string, params: Record<string, unknown>) {
    this.skipRequested = false;
    const done = new Promise<void>((resolve) => {
      const off = this.app.scenes.on('scene', ({ id, event }) => {
        if (id === sceneId && event === 'done') {
          off();
          resolve();
        }
      });
    });
    const ok = await this.app.scenes.go(sceneId, params, { color: 'mist', mist: true, out: 1.2, in: 2.0 });
    if (!ok) return;
    await done;
  }

  /** Skip the running transport / fly-over. */
  skipTransit() {
    const tl = this.timeline;
    if (tl) tl.skip();
  }

  /** Move to another node of the current destination (walk / train / road). */
  async goNode(nodeId: string): Promise<boolean> {
    const node = World.node(nodeId);
    const s = this.store.state;
    if (!node || this.busy || this.mode !== 'place') return false;
    const dest = World.destOfNode(nodeId);
    if (!dest || dest.id !== s.location.dest) return false;
    const fromNode = s.location.node!;
    const link = World.links(fromNode).find((l) => l.to === nodeId);
    const via: TransportMode = link?.via ?? 'walk';
    // a scenic round trip (e.g. the mountain train) may start and end at the same node
    const loop = fromNode === nodeId;
    if (loop && !link) return false;
    this.busy = true;
    try {
      this.dialogue?.leave();
      const sceneId = TRANSPORT_SCENE[via];
      if (via !== 'walk' && sceneId && this.app.scenes.has(sceneId)) {
        this.emit('transit:start', { mode: via, from: fromNode, to: dest.id, toNode: nodeId });
        this.setMode('transit');
        this.notify({ type: 'transit', mode: via, phase: 'start', to: dest.id });
        await this.playTransport(sceneId, {
          from: { id: fromNode, name: World.node(fromNode)?.name },
          to: { id: dest.id, name: dest.name, nameEn: dest.nameEn, country: dest.country, lat: dest.lat, lon: dest.lon },
          fromNode,
          toNode: nodeId,
          variant: loop ? 'round' : 'arrival',
          rideLength: s.settings.rideLength,
          tod: s.clock.tod,
        });
        this.notify({ type: 'transit', mode: via, phase: 'end', to: dest.id });
        this.emit('transit:end', { mode: via });
      }
      if (loop) this.actions.advanceTime(2);
      else if (!this.actions.gotoNode(nodeId)) return false;
      this.busy = false;
      await this.enterPlace(nodeId, { arrival: false, resume: loop });
      return true;
    } finally {
      this.busy = false;
    }
  }

  private async enterPlace(nodeId: string, opts: { arrival: boolean; resume?: boolean }) {
    const node = World.node(nodeId)!;
    const dest = World.destOfNode(nodeId)!;
    const s = this.store.state;
    this.busy = true;
    try {
      const sceneId = this.app.scenes.has(node.scene) ? node.scene : 'placeholder';
      this.lookedAt.clear();
      const first = !s.flags[`seen:${nodeId}`];
      this.emit('title', {
        kicker: opts.arrival ? dest.countryEn.toUpperCase() : dest.name,
        title: opts.arrival ? dest.name : node.name,
        subtitle: opts.arrival ? node.name : node.nameEn,
        hold: opts.arrival ? 3.2 : 2.2,
      });
      const ok = await this.app.scenes.go(
        sceneId,
        { node: nodeId, tod: s.clock.tod, weather: s.weather, arrival: opts.arrival },
        { color: opts.arrival ? 'white' : 'mist', mist: !opts.arrival, out: 1.0, in: 2.2, hold: opts.arrival ? 1.6 : 0.8 },
      );
      if (!ok) return;
      this.setMode('place');
      const a = this.app.audioFacade;
      a.setAmbience(node.ambience, { fade: 2.5 });
      a.setMusic(dest.music, { fade: 4 });
      this.actions.setFlag(`seen:${nodeId}`, true);
      this.emit('place:enter', { dest, node, first, arrival: opts.arrival });
      if (opts.arrival) this.notify({ type: 'arrive', dest: dest.id, node: nodeId, first: (s.visited[dest.id]?.count ?? 0) <= 1 });
      else if (!opts.resume) this.notify({ type: 'node', node: nodeId, from: null });
    } finally {
      this.busy = false;
    }
  }

  /* ───────────────────────── fly-over mode ───────────────────────── */

  async enterFlyover() {
    if (this.busy || !this.app.scenes.has('flyover')) return;
    const backTo = this.mode;
    this.busy = true;
    try {
      void this.app.audioFacade.unlock();
      this.dialogue?.leave();
      this.emit('transit:start', { mode: 'flyover', from: '', to: '', toNode: null });
      this.setMode('flyover');
      this.notify({ type: 'flyover', phase: 'start' });
      this.busy = false;
      await this.playTransport('flyover', {});
      this.notify({ type: 'flyover', phase: 'end' });
      this.emit('transit:end', { mode: 'flyover' });
      // return to where we came from
      const loc = this.store.state.location;
      if (backTo === 'place' && loc.node) await this.enterPlace(loc.node, { arrival: false, resume: true });
      else {
        this.busy = true;
        await this.app.scenes.go('globe', {}, { color: 'night', out: 1.5, in: 2 });
        this.globe?.setData(this.globeData());
        this.globe?.setTitleMode(false);
        this.setMode('globe');
      }
    } finally {
      this.busy = false;
    }
  }

  /* ───────────────────────── place interaction ───────────────────────── */

  /** Screen-space hotspots for the HUD (valid in place mode; updated each frame). */
  hotspots(): readonly ProjectedHotspot[] {
    return this.projected;
  }

  private projectHotspots() {
    const scene = this.place;
    const node = this.currentNode;
    if (!scene || !node) {
      this.projected.length = 0;
      return;
    }
    const cam = scene.camera;
    const { w, h } = this.app.view;
    const s = this.store.state;
    const list = scene.hotspots();
    const out = this.projected;
    out.length = 0;
    for (const hs of list) {
      const def = node.hotspots.find((d) => d.id === hs.id);
      if (!def) continue;
      const v = this.tmp.copy(hs.position).project(cam);
      const inFront = v.z < 1 && v.z > -1;
      const onScreen = inFront && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.02;
      const centerDist = Math.min(1.5, Math.hypot(v.x, v.y));
      const distance = cam.position.distanceTo(hs.position);
      const key = `${node.id}/${def.id}`;
      let done = false;
      if (def.kind === 'secret') done = s.secrets.includes(key);
      else if (def.kind === 'npc') done = !!s.people[def.npc ?? ''];
      else if (def.kind === 'activity') done = s.journal.some((j) => j.node === node.id && World.activity(def.activity)?.label === j.title) || s.foods.some((f) => f.activity === def.activity) || s.souvenirs.some((f) => f.activity === def.activity);
      let revealed = true;
      if (def.kind === 'secret' || hs.hidden) {
        if (onScreen && centerDist < 0.3 && (!hs.range || distance < hs.range)) this.lookedAt.add(key);
        revealed = done || this.lookedAt.has(key);
      } else if (hs.range && distance > hs.range) {
        revealed = false;
      }
      out.push({ def, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, onScreen, centerDist, distance, revealed, done });
    }
  }

  /** The player tapped a hotspot marker. */
  async activateHotspot(hotspotId: string) {
    const node = this.currentNode;
    if (!node || this.mode !== 'place' || this.busy) return;
    const def = node.hotspots.find((h) => h.id === hotspotId);
    if (!def) return;
    switch (def.kind) {
      case 'move':
        if (def.to) await this.goNode(def.to);
        break;
      case 'npc':
        this.place?.focus?.(def.id);
        if (def.npc) await this.dialogue?.talkTo(def.npc);
        break;
      case 'look':
        this.place?.focus?.(def.id);
        this.emit('caption', { label: def.label, text: def.caption ?? '', factual: !!def.factual, secret: false });
        this.notify({ type: 'look', node: node.id, hotspot: def.id });
        break;
      case 'secret':
        this.place?.focus?.(def.id);
        this.actions.findSecret(node.id, def.id);
        this.emit('caption', { label: def.label, text: def.caption ?? '', factual: !!def.factual, secret: true });
        this.notify({ type: 'secret', node: node.id, hotspot: def.id });
        break;
      case 'activity':
        if (def.activity && this.doActivity(def.activity)) this.place?.focus?.(def.id);
        break;
    }
  }

  doActivity(activityId: string) {
    if (!this.actions.doActivity(activityId)) return false;
    this.emit('activity', { id: activityId });
    this.notify({ type: 'activity', activity: activityId });
    return true;
  }

  focusHotspot(hotspotId: string | null) {
    this.place?.focus?.(hotspotId);
  }

  /* ───────────────────────── photo & immersive ───────────────────────── */

  setImmersive(on: boolean) {
    if (this.immersive === on) return;
    this.immersive = on;
    this.place?.setPhotoMode?.(on);
    this.emit('immersive', { on });
  }

  /** Capture the current frame (without UI). */
  capture(): Promise<HTMLCanvasElement> {
    return this.app.post.capture();
  }

  /** Raises the camera overlay (set by the UI). */
  openCamera?: () => void;

  /** Persist a captured frame into the journal. */
  async savePhoto(canvas: HTMLCanvasElement, caption = ''): Promise<PhotoMeta> {
    const s = this.store.state;
    const maxW = 1600;
    let src = canvas;
    if (canvas.width > maxW) {
      const c = document.createElement('canvas');
      c.width = maxW;
      c.height = Math.round((canvas.height / canvas.width) * maxW);
      c.getContext('2d')!.drawImage(canvas, 0, 0, c.width, c.height);
      src = c;
    }
    const blob: Blob = await new Promise((res, rej) => src.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/jpeg', 0.9));
    const inPlace = this.mode === 'place';
    const context = inPlace ? 'place' : this.mode === 'flyover' ? 'flyover' : this.mode === 'transit' ? (this.app.scenes.currentId ?? 'transit') : this.mode;
    const photo = await this.actions.addPhoto(
      { dest: inPlace ? s.location.dest : null, node: inPlace ? s.location.node : null, context, tod: s.clock.tod, weather: s.weather, caption },
      blob,
    );
    const where = inPlace ? (this.currentNode?.name ?? '') : context === 'flight' ? '飞机舷窗' : context === 'train' ? '列车车窗' : context === 'flyover' ? '飞越世界' : '地球';
    this.actions.addJournal({ kind: 'photo', title: caption || `在${where}拍了一张照片`, text: '', fictional: false, photo: photo.id });
    if (s.companion.id && inPlace) this.actions.addMemory(`在${where}拍了照片`, 'photo');
    this.notify({ type: 'photo' });
    return photo;
  }

  /* ───────────────────────── scene events ───────────────────────── */

  private onSceneEvent(id: string, event: string, payload: unknown) {
    const p = (payload ?? {}) as Record<string, any>;
    if (id === 'globe') {
      if (event === 'hover') this.emit('globe:hover', { dest: p.id ?? null });
      if (event === 'select' && this.mode === 'globe') this.selectDestination(p.id ?? null);
      return;
    }
    if (event === 'chapter') {
      this.emit('transit:chapter', { title: String(p.title ?? ''), subtitle: p.subtitle ? String(p.subtitle) : undefined });
      const to = this.store.state.legs[this.store.state.legs.length - 1]?.to ?? '';
      if (this.mode === 'transit') this.notify({ type: 'transit', mode: id === 'train' ? 'train' : id === 'road' ? 'road' : 'flight', phase: 'chapter', to, chapter: String(p.title ?? '') });
    }
    if (event === 'notice' && p.text) this.notice(String(p.text), p.kind ?? 'info');
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

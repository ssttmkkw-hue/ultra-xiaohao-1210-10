import type { Store } from './store';
import { uid } from './store';
import type { GameState, JournalEntry, JournalKind, Memory, PhotoMeta, Settings, TransportMode, Weather } from './types';
import { World } from './world';

const clampN = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/**
 * The only sanctioned way to change the world. Every method validates against the
 * static world definition, so neither UI code nor the AI director can put the
 * game into a state that has no scene to show.
 * Methods return `false` (and change nothing) when the request is invalid.
 */
export class GameActions {
  constructor(private store: Store) {}

  private get s(): GameState {
    return this.store.state;
  }

  /* ───────── travel ───────── */

  chooseCompanion(id: string | null) {
    if (id !== null && !World.companion(id)) return false;
    this.store.update('companion', (s) => {
      s.companion.id = id;
      s.companion.chosen = true;
    });
    return true;
  }

  /** Record the start of a journey to another destination. */
  depart(to: string, mode: TransportMode) {
    const dest = World.dest(to);
    if (!dest || !dest.open) return false;
    const from = this.s.location.dest ?? 'home';
    if (from === to) return false;
    this.store.update('depart', (s) => {
      s.legs.push({ from, to, mode, at: Date.now() });
      s.plan.next = null;
      s.plan.note = '';
    });
    const fromName = from === 'home' ? this.s.home.name : (World.dest(from)?.name ?? from);
    this.addJournal({
      kind: 'depart',
      title: `${fromName} → ${dest.name}`,
      text: mode === 'flight' ? `从${fromName}起飞，前往${dest.country}。` : `离开${fromName}，前往${dest.country}。`,
      fictional: false,
      dest: to,
      node: null,
    });
    return true;
  }

  /** Arrive at a destination (after the transport scene). */
  arrive(destId: string) {
    const dest = World.dest(destId);
    if (!dest || !dest.open) return false;
    const node = World.node(dest.arrivalNode)!;
    const first = !this.s.visited[destId];
    const from = this.s.location.node;
    this.store.update('arrive', (s) => {
      const now = Date.now();
      s.location = { dest: destId, node: node.id };
      const v = (s.visited[destId] ??= { first: now, last: now, count: 0, nodes: [] });
      v.last = now;
      v.count++;
      if (!v.nodes.includes(node.id)) v.nodes.push(node.id);
      if (s.legs.length > 1 || s.clock.day > 1 || s.stamps.length > 0) s.clock.day++;
      s.clock.tod = node.defaultTod;
      s.weather = node.defaultWeather;
      s.stamps.push({ dest: destId, at: now, day: s.clock.day });
    });
    this.addJournal({
      kind: 'arrive',
      title: `抵达${dest.name}`,
      text: `${dest.airport.name}落地。${node.blurb}`,
      fictional: false,
    });
    this.store.emit('stamp', { dest: destId });
    this.store.emit('arrive', { dest: destId, node: node.id, first });
    this.store.emit('node', { dest: destId, node: node.id, from });
    this.store.emit('time', { ...this.s.clock });
    this.store.emit('weather', { weather: this.s.weather });
    return true;
  }

  /** Move to another node of the current destination. */
  gotoNode(nodeId: string, opts: { hours?: number } = {}) {
    const node = World.node(nodeId);
    const dest = World.destOfNode(nodeId);
    const cur = this.s.location;
    if (!node || !dest || dest.id !== cur.dest || cur.node === nodeId) return false;
    const from = cur.node;
    const firstVisit = !this.s.visited[dest.id]?.nodes.includes(nodeId);
    const via = from ? World.links(from).find((l) => l.to === nodeId)?.via : undefined;
    const hours = opts.hours ?? (via === 'train' ? 0.9 : via === 'road' ? 1.6 : 0.25);
    this.store.update('node', (s) => {
      s.location.node = nodeId;
      const v = s.visited[dest.id];
      if (v && !v.nodes.includes(nodeId)) v.nodes.push(nodeId);
      if (!node.weathers.includes(s.weather)) s.weather = node.defaultWeather;
    });
    this.advanceTime(hours);
    if (firstVisit) {
      this.addJournal({ kind: 'place', title: node.name, text: node.blurb, fictional: false });
    }
    this.store.emit('node', { dest: dest.id, node: nodeId, from });
    this.store.emit('weather', { weather: this.s.weather });
    return true;
  }

  /* ───────── time & weather ───────── */

  advanceTime(hours: number) {
    if (!Number.isFinite(hours) || hours <= 0) return false;
    hours = Math.min(hours, 24);
    this.store.update('time', (s) => {
      let t = s.clock.tod + hours;
      while (t >= 24) {
        t -= 24;
        s.clock.day++;
      }
      s.clock.tod = t;
    });
    this.store.emit('time', { ...this.s.clock });
    return true;
  }

  /** Jump forward to a local time (never backwards: wraps to the next day if needed). */
  setTime(tod: number) {
    if (!Number.isFinite(tod)) return false;
    tod = ((tod % 24) + 24) % 24;
    let delta = tod - this.s.clock.tod;
    if (delta < 0) delta += 24;
    if (delta < 0.01) return true;
    return this.advanceTime(delta);
  }

  setWeather(weather: Weather) {
    const node = World.node(this.s.location.node);
    if (node && !node.weathers.includes(weather)) return false;
    if (this.s.weather === weather) return true;
    this.store.update('weather', (s) => {
      s.weather = weather;
    });
    this.store.emit('weather', { weather });
    return true;
  }

  /* ───────── doing things ───────── */

  doActivity(activityId: string) {
    const act = World.activity(activityId);
    if (!act || act.destination !== this.s.location.dest) return false;
    if (act.until !== undefined) this.setTime(act.until);
    else if (act.hours) this.advanceTime(act.hours);
    if (act.kind === 'food' || act.kind === 'souvenir') {
      const list = act.kind === 'food' ? 'foods' : 'souvenirs';
      const already = this.s[list].some((c) => c.activity === activityId);
      if (!already) {
        this.store.update('collect', (s) => {
          s[list].push({ activity: activityId, at: Date.now(), dest: act.destination });
        });
        this.store.emit('collect', { activity: activityId, kind: act.kind });
      }
    }
    this.addJournal({
      kind: act.kind === 'food' ? 'food' : act.kind === 'souvenir' ? 'souvenir' : 'event',
      title: act.item?.name ?? act.label,
      text: act.text,
      fictional: true,
    });
    if (this.s.companion.id) {
      this.addMemory(act.item ? `一起${act.kind === 'food' ? '吃了' : '买了'}${act.item.name}` : act.label, act.kind === 'food' ? 'food' : 'place');
    }
    return true;
  }

  findSecret(nodeId: string, hotspotId: string) {
    const h = World.hotspot(nodeId, hotspotId);
    if (!h || h.kind !== 'secret') return false;
    const key = `${nodeId}/${hotspotId}`;
    if (this.s.secrets.includes(key)) return true;
    this.store.update('secret', (s) => {
      s.secrets.push(key);
    });
    this.addJournal({ kind: 'event', title: `发现 · ${h.label}`, text: h.caption ?? '', fictional: !h.factual });
    if (this.s.companion.id) this.addMemory(`偶然发现了${h.label}`, 'place');
    this.store.emit('secret', { node: nodeId, hotspot: hotspotId });
    return true;
  }

  /* ───────── people ───────── */

  meet(npcId: string) {
    const npc = World.npc(npcId);
    if (!npc) return false;
    const first = !this.s.people[npcId];
    this.store.update('people', (s) => {
      const p = (s.people[npcId] ??= { met: Date.now(), lastSeen: Date.now(), talks: 0, affinity: 0, notes: [], told: [] });
      p.lastSeen = Date.now();
      p.talks++;
    });
    if (first) {
      this.addJournal({ kind: 'talk', title: `认识了${npc.name}`, text: `${npc.role}。${npc.look}`, fictional: true });
    }
    return true;
  }

  adjustAffinity(npcId: string, delta: number) {
    if (!World.npc(npcId) || !Number.isFinite(delta)) return false;
    this.store.update('people', (s) => {
      const p = (s.people[npcId] ??= { met: Date.now(), lastSeen: Date.now(), talks: 0, affinity: 0, notes: [], told: [] });
      p.affinity = clampN(p.affinity + clampN(delta, -2, 2), -5, 10);
    });
    return true;
  }

  noteAbout(npcId: string, note: string) {
    if (!World.npc(npcId) || !note.trim()) return false;
    this.store.update('people', (s) => {
      const p = (s.people[npcId] ??= { met: Date.now(), lastSeen: Date.now(), talks: 0, affinity: 0, notes: [], told: [] });
      p.notes.push(note.trim().slice(0, 120));
      if (p.notes.length > 12) p.notes.shift();
    });
    return true;
  }

  markTold(npcId: string, storyIndex: number) {
    this.store.update('people', (s) => {
      const p = s.people[npcId];
      if (p && !p.told.includes(storyIndex)) p.told.push(storyIndex);
    });
  }

  adjustBond(delta: number) {
    if (!this.s.companion.id || !Number.isFinite(delta)) return false;
    this.store.update('companion', (s) => {
      s.companion.bond = clampN(s.companion.bond + clampN(delta, -2, 2), -5, 20);
    });
    return true;
  }

  /* ───────── records ───────── */

  addJournal(e: { kind: JournalKind; title: string; text: string; fictional: boolean; dest?: string | null; node?: string | null; photo?: string }) {
    const entry: JournalEntry = {
      id: uid('j'),
      at: Date.now(),
      day: this.s.clock.day,
      dest: e.dest !== undefined ? e.dest : this.s.location.dest,
      node: e.node !== undefined ? e.node : this.s.location.node,
      kind: e.kind,
      title: e.title.slice(0, 60),
      text: e.text.slice(0, 400),
      fictional: e.fictional,
      photo: e.photo,
    };
    this.store.update('journal', (s) => {
      s.journal.push(entry);
      if (s.journal.length > 400) s.journal.splice(0, s.journal.length - 400);
    });
    this.store.emit('journal', { entry });
    return entry;
  }

  addMemory(text: string, kind: string) {
    text = text.trim().slice(0, 80);
    if (!text) return null;
    if (this.s.companion.memories.some((m) => m.text === text)) return null;
    const memory: Memory = {
      id: uid('m'),
      at: Date.now(),
      day: this.s.clock.day,
      dest: this.s.location.dest,
      node: this.s.location.node,
      text,
      kind,
      recalled: 0,
    };
    this.store.update('memory', (s) => {
      s.companion.memories.push(memory);
      if (s.companion.memories.length > 80) s.companion.memories.shift();
    });
    this.store.emit('memory', { memory });
    return memory;
  }

  markRecalled(memoryId: string) {
    this.store.update('memory', (s) => {
      const m = s.companion.memories.find((x) => x.id === memoryId);
      if (m) m.recalled++;
    });
  }

  setPlan(next: string | null, note = '') {
    if (next !== null) {
      const d = World.dest(next);
      if (!d || !d.open) return false;
    }
    this.store.update('plan', (s) => {
      s.plan.next = next;
      s.plan.note = note.slice(0, 120);
    });
    this.store.emit('plan', { next });
    return true;
  }

  async addPhoto(meta: Omit<PhotoMeta, 'id' | 'at'>, blob: Blob) {
    const photo: PhotoMeta = { ...meta, id: uid('p'), at: Date.now() };
    await this.store.putPhoto(photo.id, blob);
    this.store.update('photo', (s) => {
      s.photos.push(photo);
    });
    this.store.emit('photo', { photo });
    return photo;
  }

  async deletePhoto(id: string) {
    await this.store.deletePhoto(id);
    this.store.update('photo', (s) => {
      s.photos = s.photos.filter((p) => p.id !== id);
    });
  }

  pushInbox(from: string, text: string) {
    if (!World.npc(from)) return false;
    const id = uid('i');
    this.store.update('inbox', (s) => {
      s.events.inbox.push({ id, from, at: Date.now(), text: text.slice(0, 300), read: false });
    });
    this.store.emit('inbox', { id });
    return true;
  }

  readInbox(id: string) {
    this.store.update('inbox', (s) => {
      const m = s.events.inbox.find((x) => x.id === id);
      if (m) m.read = true;
    });
  }

  markEventSeen(eventId: string) {
    this.store.update('event', (s) => {
      if (!s.events.seen.includes(eventId)) s.events.seen.push(eventId);
    });
  }

  setFlag(key: string, value: boolean | number | string) {
    this.store.update('flag', (s) => {
      s.flags[key] = value;
    });
  }

  updateSettings(patch: Partial<Omit<Settings, 'volume'>> & { volume?: Partial<Settings['volume']> }) {
    this.store.update('settings', (s) => {
      const { volume, ...rest } = patch;
      Object.assign(s.settings, rest);
      if (volume) Object.assign(s.settings.volume, volume);
    });
    this.store.emit('settings', { settings: this.s.settings });
  }

  setPlayerName(name: string) {
    this.store.update('name', (s) => {
      s.playerName = name.trim().slice(0, 24);
    });
  }
}

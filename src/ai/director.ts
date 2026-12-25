import { Emitter } from '@/core/events';
import type { Dialogue, DialogueEvents, DialogueLine, DialogueOption, Speaker, WorldEvent } from '@/game/dialogue';
import { World, type EncounterDef, type EncounterLine } from '@/game/world';
import type { DialogueDeps } from './index';
import { COMPANION_BANK } from './mock/companionBank';
import { NPC_EXTRA } from './mock/npcExtras';
import { fresh, recall, respond, type MockContext } from './mock/respond';
import { clockText, WEATHER_WORD } from './mock/text';
import { sanitizeTurnShape, type Action, type RawTurn, type Rejected, type TurnOption, type TurnRequest, type TurnSource } from './protocol';
import { HostedAdapter } from './hosted';
import { RemoteAdapter } from './remote';
import { buildRequest } from './request';
import { Rng } from './rng';

const NARRATOR: Speaker = { id: 'narrator', kind: 'narrator', name: '旁白' };
const PLAYER: Speaker = { id: 'player', kind: 'player', name: '你' };
const MAX_EXCHANGES = 9;

/**
 * Runs conversations and light events. Whoever writes a turn — a live model, the simulated
 * director or an authored encounter — it is sanitised, checked against the world and only
 * then applied through GameActions. Anything that does not exist is dropped.
 */
export class Director extends Emitter<DialogueEvents> implements Dialogue {
  status: { mode: 'mock' | 'live'; provider: string } = { mode: 'mock', provider: 'none' };
  target: Speaker | null = null;
  history: DialogueLine[] = [];
  /** refused actions, newest last (debugging and tests) */
  readonly rejected: Rejected[] = [];

  private remote = new RemoteAdapter();
  private hosted = new HostedAdapter();
  private model: RemoteAdapter | HostedAdapter = this.remote;
  private rng = new Rng();
  private mock: MockContext;
  private options = new Map<string, TurnOption>();
  private seq = 0;
  /** bumps whenever the current exchange becomes stale */
  private epoch = 0;
  private exchanges = 0;
  private busy = false;
  private transit: { mode: string; to: string } | null = null;
  private nextRemark = Infinity;
  private nextEvent = Infinity;
  private clock = 0;
  private pending: { at: number; run: () => void }[] = [];
  private fails = 0;

  constructor(private deps: DialogueDeps) {
    super();
    this.mock = { store: deps.store, rng: this.rng, used: new Set() };
    void this.connect();
  }

  /** our own server first, then whatever the hosting page offers; otherwise stay simulated */
  private async connect() {
    this.fails = 0;
    for (const m of [this.remote, this.hosted]) {
      const s = await m.status();
      if (!s.live) continue;
      this.model = m;
      return this.setStatus('live', s.provider);
    }
    this.setStatus('mock', 'none');
  }

  private setStatus(mode: 'mock' | 'live', provider: string) {
    if (this.status.mode === mode && this.status.provider === provider) return;
    this.status = { mode, provider };
    this.emit('status', this.status);
  }

  /* ───────────────────────── player input ───────────────────────── */

  async say(text: string) {
    text = text.trim().slice(0, 400);
    if (!text) return;
    this.push(PLAYER, text);
    await this.exchange({ kind: 'say', text });
  }

  async talkTo(id: string) {
    const s = this.deps.store.state;
    let sp: Speaker | null = null;
    if (id === 'companion') {
      const c = World.companion(s.companion.id);
      if (c) sp = { id: c.id, kind: 'companion', name: c.name };
    } else {
      const n = World.npc(id);
      if (n && n.node === s.location.node) sp = { id: n.id, kind: 'npc', name: n.name, role: n.role };
    }
    if (!sp) return;
    this.epoch++;
    this.busy = false;
    this.exchanges = 0;
    this.history = [];
    this.setOptions([]);
    this.target = sp;
    this.emit('target', sp);
    await this.exchange({ kind: 'talk', who: id });
  }

  async choose(option: DialogueOption) {
    const o = this.options.get(option.id);
    if (!o) return;
    this.setOptions([]);
    if (o.cmd?.startsWith('talk:')) return this.talkTo(o.cmd.slice(5));
    this.push(PLAYER, o.label);
    if (o.turn) return this.play(o.turn as RawTurn, 'event');
    await this.exchange({ kind: 'say', text: o.input });
  }

  leave() {
    const t = this.target;
    this.epoch++;
    this.busy = false;
    this.emit('thinking', false);
    this.setOptions([]);
    this.pending = [];
    if (!t) return;
    this.target = null;
    if (t.kind === 'npc') this.closeTalk(t.id);
    this.exchanges = 0;
    this.emit('target', null);
    this.deps.host.focusHotspot(null);
    this.nextRemark = this.clock + 30;
  }

  /** write one journal entry for a conversation in which something was shared */
  private closeTalk(npcId: string) {
    const npc = World.npc(npcId), ex = NPC_EXTRA[npcId];
    if (!npc || this.exchanges < 2) return;
    const said = this.history.filter((l) => l.speaker.id === npcId && l.text.length > 24);
    const best = said.sort((a, b) => b.text.length - a.text.length)[0];
    if (!best) return;
    this.deps.actions.addJournal({ kind: 'talk', title: `和${npc.name}聊了一会儿`, text: `「${best.text}」`, fictional: true });
    this.emit('effect', { kind: 'journal', text: '已记入旅行手账' });
    const bank = COMPANION_BANK[this.deps.store.state.companion.id ?? ''];
    if (bank && ex && this.rng.chance(0.7)) this.later(5, () => this.ambient(fresh(this.mock, bank.afterNpc)));
  }

  /* ───────────────────────── one exchange ───────────────────────── */

  private async exchange(input: TurnRequest['input']) {
    if (this.busy) this.epoch++;
    const epoch = ++this.epoch;
    this.busy = true;
    this.setOptions([]);
    this.exchanges++;
    this.nextRemark = this.clock + 70;
    this.emit('thinking', true);
    const wrapUp = this.target?.kind === 'npc' && this.exchanges >= MAX_EXCHANGES;
    const req = buildRequest({ store: this.deps.store, host: this.deps.host, target: this.target, history: this.history, events: this.eligible(), transit: this.transit, wrapUp }, input);
    let turn: unknown;
    let source: TurnSource = 'mock';
    if (this.status.mode === 'live') {
      try {
        turn = await this.model.turn(req);
        if (!sanitizeTurnShape(turn).turn.lines.length) throw new Error('empty turn');
        source = 'model';
        this.fails = 0;
      } catch (err) {
        console.warn('[ai] live turn failed, using the simulated director', err);
        turn = undefined;
        if (++this.fails >= 2) {
          this.setStatus('mock', 'none');
          this.later(60, () => void this.connect());
        }
      }
    }
    if (epoch !== this.epoch) return;
    if (turn === undefined) {
      const raw = respond(req, this.mock);
      if (wrapUp && this.target?.kind === 'npc') {
        const npc = World.npc(this.target.id)!;
        raw.lines = [...(raw.lines ?? []), { speaker: npc.id, text: fresh(this.mock, npc.lines.leave) }];
        raw.actions = [...(raw.actions ?? []), { type: 'end_conversation' }];
      }
      turn = raw;
      await sleep(420 + this.rng.next() * 380);
      if (epoch !== this.epoch) return;
    }
    await this.play(turn, source, epoch);
  }

  /** Sanitise → reveal lines → apply actions → offer options. */
  private async play(raw: unknown, source: TurnSource, epoch = ++this.epoch) {
    const { turn, dropped } = sanitizeTurnShape(raw, source !== 'model');
    for (const d of dropped) this.rejected.push({ what: d.what, reason: d.reason });
    this.busy = true;
    let shown = 0;
    for (const l of turn.lines) {
      const sp = this.speaker(l.speaker, l.extra);
      if (!sp) { this.rejected.push({ what: 'line', reason: `speaker "${l.speaker}" is not here` }); continue; }
      if (shown) await sleep(Math.min(4200, 900 + this.history[this.history.length - 1].text.length * 62));
      if (epoch !== this.epoch) return;
      this.emit('thinking', false);
      this.push(sp, l.text, { factual: l.factual });
      shown++;
    }
    this.emit('thinking', false);
    let end = false;
    let after: (() => void) | null = null;
    if (turn.actions.length && shown) await sleep(Math.min(1500, 350 + this.history[this.history.length - 1].text.length * 22));
    if (epoch !== this.epoch) return;
    for (const a of turn.actions) {
      if (a.type === 'end_conversation') { end = true; continue; }
      const r = this.apply(a, source);
      if (typeof r === 'string') {
        this.rejected.push({ action: a, what: a.type, reason: r });
        console.info('[ai] refused', a.type, '—', r);
      } else if (typeof r === 'function') after = r;
    }
    if (this.rejected.length > 60) this.rejected.splice(0, this.rejected.length - 60);
    this.busy = false;
    if (after) return after();
    if (end) {
      await sleep(Math.min(4200, 1200 + (this.history[this.history.length - 1]?.text.length ?? 0) * 60));
      if (epoch === this.epoch) this.leave();
      return;
    }
    this.setOptions(turn.options);
  }

  private speaker(id: string, extra?: { name: string; role?: string }): Speaker | null {
    const s = this.deps.store.state;
    if (id === 'narrator') return NARRATOR;
    const c = World.companion(s.companion.id);
    if (c && (id === 'companion' || id === c.id)) return { id: c.id, kind: 'companion', name: c.name };
    if (id === 'extra' && extra) return { id: 'extra', kind: 'npc', name: extra.name, role: extra.role };
    const n = World.npc(id);
    return n && (n.node === s.location.node || this.deps.host.mode === 'transit') ? { id: n.id, kind: 'npc', name: n.name, role: n.role } : null;
  }

  /**
   * World check + execution of one action. Returns true when applied, a reason when refused,
   * or a function to run once the turn is over (things that leave the current scene).
   */
  private apply(a: Action, source: TurnSource): true | string | (() => void) {
    const { actions, store, host } = this.deps, s = store.state;
    const inPlace = host.mode === 'place';
    const note = (kind: DialogueEvents['effect']['kind'], text: string) => this.emit('effect', { kind, text });
    const here = (npc: string) => World.npc(npc)?.node === s.location.node || source !== 'model';
    switch (a.type) {
      case 'goto_node': {
        if (!inPlace) return 'not in a place';
        if (!World.links(s.location.node!).some((l) => l.to === a.node)) return `no way from here to "${a.node}"`;
        return () => void host.goNode(a.node);
      }
      case 'focus_hotspot':
        if (!inPlace || !World.hotspot(s.location.node!, a.hotspot)) return `no hotspot "${a.hotspot}" here`;
        host.focusHotspot(a.hotspot);
        return true;
      case 'do_activity': {
        const def = World.activity(a.activity);
        if (!inPlace || !def || !World.activitiesAt(s.location.node!).some((x) => x.activity.id === a.activity)) return `activity "${a.activity}" is not offered here`;
        actions.doActivity(a.activity);
        note('collect', def.item ? `${def.kind === 'food' ? '尝过' : '收下'}了${def.item.name}` : def.label);
        this.push(NARRATOR, def.text);
        return true;
      }
      case 'advance_time':
      case 'set_time':
        if (!inPlace) return 'time can only pass in a place';
        if (!(a.type === 'advance_time' ? actions.advanceTime(a.hours) : actions.setTime(a.tod))) return 'invalid time';
        note('time', `时间来到${clockText(s.clock.tod)}`);
        return true;
      case 'set_weather':
        if (!inPlace) return 'not in a place';
        if (!actions.setWeather(a.weather)) return `this place cannot show "${a.weather}"`;
        note('weather', `天气转为${WEATHER_WORD[a.weather]}`);
        return true;
      case 'affinity': return here(a.npc) && actions.adjustAffinity(a.npc, a.delta) ? true : 'person is not here';
      case 'bond': return actions.adjustBond(a.delta) ? true : 'no companion';
      case 'remember': {
        if (!s.companion.id) return 'no companion to remember';
        if (!actions.addMemory(a.text, a.kind)) return 'already remembered';
        note('memory', `${World.companion(s.companion.id)!.name}记住了这一刻`);
        return true;
      }
      case 'journal':
        actions.addJournal({ kind: 'note', title: a.title, text: a.text, fictional: true });
        note('journal', '已记入旅行手账');
        return true;
      case 'plan_next': {
        if (a.destination && (a.destination === s.location.dest || !actions.setPlan(a.destination, a.note ?? ''))) return `"${a.destination}" cannot be planned`;
        if (!a.destination) actions.setPlan(null);
        note('plan', a.destination ? `下一站：${World.dest(a.destination)!.name}` : '计划先放一放');
        return true;
      }
      case 'npc_note': {
        if (!here(a.npc) || !actions.noteAbout(a.npc, a.note)) return 'person is not here';
        const i = NPC_EXTRA[a.npc]?.topics.indexOf(a.note) ?? -1;
        if (i >= 0) actions.markTold(a.npc, i);
        return true;
      }
      case 'trigger_event': {
        const e = this.eligible().find((x) => x.id === a.event);
        if (!e) return `event "${a.event}" is not possible now`;
        return () => this.startEncounter(e);
      }
      case 'take_photo': {
        if (!host.openCamera) return 'no camera';
        return () => host.openCamera!();
      }
      case 'open_globe': {
        if (!inPlace || !host.openGlobe) return 'cannot leave from here';
        return () => void host.openGlobe!();
      }
      case 'meet': return actions.meet(a.npc) ? true : 'unknown person';
      case 'inbox': return actions.pushInbox(a.npc, a.text) ? true : 'unknown sender';
      default: return 'unhandled';
    }
  }

  /* ───────────────────────── the world speaks first ───────────────────────── */

  notify(e: WorldEvent) {
    const s = this.deps.store.state;
    const bank = COMPANION_BANK[s.companion.id ?? ''];
    const remark = (delay: number, pool: readonly string[] | undefined, p = 1) => {
      if (bank && pool?.length && this.rng.chance(p)) this.later(delay, () => this.ambient(fresh(this.mock, pool)));
    };
    switch (e.type) {
      case 'transit':
        if (e.phase === 'start') {
          this.transit = { mode: e.mode, to: e.to };
          this.pending = [];
          this.nextEvent = this.clock + 24 + this.rng.next() * 8;
          if (this.rng.chance(0.5)) this.later(16, () => this.tryRecall());
          else remark(16, bank?.transit[e.mode === 'train' ? 'train' : 'flight']);
        } else if (e.phase === 'end') {
          this.transit = null;
          this.nextEvent = Infinity;
          this.leave();
        }
        break;
      case 'arrive':
        remark(9, bank?.arrive[e.dest]);
        this.nextRemark = this.clock + 60;
        this.nextEvent = this.clock + 45 + this.rng.next() * 30;
        this.maybeLetter();
        break;
      case 'node':
        remark(8, bank?.node[e.node] ?? bank?.musing);
        this.nextRemark = this.clock + 60;
        this.nextEvent = this.clock + 40 + this.rng.next() * 30;
        break;
      case 'secret': remark(6, bank?.secret); break;
      case 'look': remark(7, bank?.look, 0.35); break;
      case 'activity': {
        const k = World.activity(e.activity)?.kind;
        remark(7, k === 'food' ? bank?.food : k === 'souvenir' ? bank?.souvenir : k === 'rest' ? bank?.rest : undefined, 0.8);
        break;
      }
      case 'photo': remark(3, bank?.photo, 0.6); break;
      case 'weather': remark(5, bank?.weather[e.weather as keyof typeof bank.weather], 0.5); break;
      case 'globe':
        this.nextEvent = Infinity;
        remark(7, !s.location.dest ? bank?.home : World.openDestinations.every((d) => s.visited[d.id]) ? bank?.allVisited : undefined);
        break;
      default: break;
    }
  }

  update(dt: number) {
    this.clock += dt;
    for (const p of this.pending.filter((x) => x.at <= this.clock)) {
      this.pending.splice(this.pending.indexOf(p), 1);
      p.run();
    }
    if (this.target || this.busy) return;
    const mode = this.deps.host.mode;
    if (this.clock > this.nextEvent) {
      this.nextEvent = this.clock + 90 + this.rng.next() * 60;
      const pool = this.eligible();
      const i = this.rng.weighted(pool.map((e) => e.weight));
      if (i >= 0 && (mode === 'transit' || this.rng.chance(0.75))) this.startEncounter(pool[i]);
    }
    if (mode === 'place' && this.clock > this.nextRemark) {
      this.nextRemark = this.clock + 75 + this.rng.next() * 60;
      const bank = COMPANION_BANK[this.deps.store.state.companion.id ?? ''];
      if (bank && !(this.rng.chance(0.45) && this.tryRecall())) this.ambient(fresh(this.mock, bank.musing));
    }
  }

  private later(seconds: number, run: () => void) {
    this.pending.push({ at: this.clock + seconds, run });
  }

  private ambient(text: string) {
    const s = this.deps.store.state, c = World.companion(s.companion.id);
    if (!c || !text || !s.settings.companionChatter || this.target || this.busy) return false;
    this.push({ id: c.id, kind: 'companion', name: c.name }, text, { ambient: true });
    return true;
  }

  private tryRecall() {
    const r = recall(this.mock);
    if (!r || !this.ambient(r.text)) return false;
    this.deps.actions.markRecalled(r.id);
    return true;
  }

  /** authored encounters that fit the present moment */
  private eligible(): EncounterDef[] {
    const s = this.deps.store.state, mode = this.deps.host.mode;
    return World.encounters.filter((e) => {
      if (e.kind !== 'encounter' || e.where.mode !== mode) return false;
      const w = e.where, c = e.when ?? {};
      if (mode === 'transit') {
        if (!this.transit || (w.transport && !w.transport.includes(this.transit.mode as never)) || (w.dest && !w.dest.includes(this.transit.to))) return false;
      } else if ((w.dest && !w.dest.includes(s.location.dest ?? '')) || (w.node && !w.node.includes(s.location.node ?? ''))) return false;
      if (s.events.seen.includes(e.id)) return false;
      if (c.weather && !c.weather.includes(s.weather)) return false;
      if (c.tod && !(c.tod[0] <= c.tod[1] ? s.clock.tod >= c.tod[0] && s.clock.tod < c.tod[1] : s.clock.tod >= c.tod[0] || s.clock.tod < c.tod[1])) return false;
      if (c.companion && !s.companion.id) return false;
      if (c.seen?.some((x) => !s.events.seen.includes(x)) || c.met?.some((x) => !s.people[x])) return false;
      return true;
    });
  }

  private toTurn(lines: EncounterLine[], actions: Action[] | undefined): RawTurn {
    const comp = this.deps.store.state.companion.id;
    const out: RawTurn = { lines: [], actions: actions ?? [] };
    for (const l of lines) {
      const text = typeof l.text === 'string' ? l.text : comp ? l.text[comp] : undefined;
      if (!text || (l.who === 'companion' && !comp)) continue;
      out.lines!.push(typeof l.who === 'string' ? { speaker: l.who, text } : 'npc' in l.who ? { speaker: l.who.npc, text } : { speaker: 'extra', text, extra: l.who });
    }
    return out;
  }

  private startEncounter(e: EncounterDef) {
    this.deps.actions.markEventSeen(e.id);
    const t = this.toTurn(e.lines, e.actions);
    t.options = e.choices?.map((c) => ({ label: c.label, kind: c.kind, input: c.label, turn: this.toTurn(c.lines, c.actions) }));
    void this.play(t, 'event');
  }

  /** a letter from someone met in an earlier place */
  private maybeLetter() {
    const s = this.deps.store.state;
    const m = World.encounters.find((e) => e.kind === 'message' && !s.events.seen.includes(e.id) && e.when?.met?.every((n) => (s.people[n]?.talks ?? 0) > 0) && e.when.away !== s.location.dest);
    if (!m) return;
    this.later(26, () => {
      this.deps.actions.markEventSeen(m.id);
      const text = m.lines.map((l) => (typeof l.text === 'string' ? l.text : '')).filter(Boolean).join('\n');
      const from = m.lines.map((l) => (typeof l.who === 'object' && 'npc' in l.who ? l.who.npc : '')).find(Boolean) ?? m.when!.met![0];
      if (m.actions?.length) for (const a of m.actions) this.apply(a, 'event');
      if (!m.actions?.some((a) => a.type === 'inbox') && text) this.deps.actions.pushInbox(from, text);
    });
  }

  /* ───────────────────────── plumbing ───────────────────────── */

  private push(speaker: Speaker, text: string, o: { factual?: boolean; ambient?: boolean } = {}) {
    const line: DialogueLine = { id: `l${++this.seq}`, speaker, text, at: Date.now(), ...(o.factual ? { factual: true } : {}), ...(o.ambient ? { ambient: true } : {}) };
    this.history.push(line);
    if (this.history.length > 40) this.history.shift();
    this.emit('line', line);
  }

  private setOptions(list: TurnOption[]) {
    this.options.clear();
    const out = list.map((o) => {
      const id = `o${++this.seq}`;
      this.options.set(id, o);
      return { id, label: o.label, kind: o.kind };
    });
    this.emit('options', out);
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

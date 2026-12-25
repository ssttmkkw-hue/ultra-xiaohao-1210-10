/**
 * AI director protocol — shared, build-free module.
 *
 * Imported by BOTH sides:
 *   - the Node server (server/index.mjs), directly
 *   - the browser client (src/ai/protocol.ts), through Vite
 * so it must stay plain ESM JavaScript with no imports and no DOM / Node APIs.
 * Types live next to it in protocol.d.mts.
 *
 * It knows nothing about the game world. It only guarantees SHAPE and LIMITS:
 * what a turn request may contain (server-side) and what a turn response may contain
 * (server-side, and again client-side before the world-aware validator runs).
 */

export const PROTOCOL_VERSION = 1;

export const LIMITS = Object.freeze({
  /** request body, bytes */
  maxBody: 32 * 1024,
  /** what the player typed */
  maxInput: 400,
  maxHistory: 10,
  maxMemories: 8,
  /** response */
  maxLines: 6,
  maxLineText: 280,
  maxActions: 8,
  maxOptions: 4,
  maxLabel: 24,
  maxOptionInput: 120,
  /** affinity / bond change per action */
  maxDelta: 2,
  /** advance_time */
  maxHours: 12,
  maxMemoryText: 80,
  maxJournalTitle: 60,
  maxJournalText: 400,
  maxNote: 120,
  maxCaption: 60,
  maxMessage: 300,
});

export const WEATHERS = Object.freeze(['clear', 'cloudy', 'rain', 'snow', 'fog']);
export const MEMORY_KINDS = Object.freeze(['food', 'place', 'person', 'weather', 'transit', 'photo', 'talk']);
export const OPTION_KINDS = Object.freeze(['ask', 'go', 'do', 'leave', 'plan', 'wait']);
export const MODES = Object.freeze(['place', 'transit', 'globe', 'flyover']);

/** Actions a model may request. */
export const MODEL_ACTIONS = Object.freeze([
  'goto_node',
  'focus_hotspot',
  'do_activity',
  'advance_time',
  'set_time',
  'set_weather',
  'affinity',
  'bond',
  'remember',
  'journal',
  'plan_next',
  'npc_note',
  'end_conversation',
  'trigger_event',
  'take_photo',
  'open_globe',
]);

/** Actions only authored content (encounters) and the simulated director may use. */
export const INTERNAL_ACTIONS = Object.freeze(['meet', 'inbox']);

export const ALL_ACTIONS = Object.freeze([...MODEL_ACTIONS, ...INTERNAL_ACTIONS]);

/* ────────────────────────────── JSON schema ────────────────────────────── */

const obj = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const act = (type, properties = {}, required = Object.keys(properties)) =>
  obj({ type: { type: 'string', enum: [type] }, ...properties }, ['type', ...required]);
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });

/**
 * JSON Schema of a turn response. Used for structured outputs where the provider
 * supports it; kept within the common subset (no recursion, no numeric/length
 * constraints, every object closed) — limits are enforced in code instead.
 */
export const TURN_SCHEMA = obj(
  {
    lines: {
      type: 'array',
      description: '本回合出现的台词与旁白，按顺序。通常 1–3 条。',
      items: obj(
        {
          speaker: str('"narrator"、"companion"，或在场人物的 id'),
          text: str('1–3 句简体中文'),
          factual: { type: 'boolean', description: '仅当这句话陈述的是确凿的现实世界知识时为 true' },
        },
        ['speaker', 'text'],
      ),
    },
    actions: {
      type: 'array',
      description: '让世界发生变化的动作。可以为空。',
      items: {
        anyOf: [
          act('goto_node', { node: str('nodes 中的 id') }),
          act('focus_hotspot', { hotspot: str('hotspots 中的 id') }),
          act('do_activity', { activity: str('activities 中的 id') }),
          act('advance_time', { hours: num('0–12') }),
          act('set_time', { tod: num('当地时间 0–24，只能向后') }),
          act('set_weather', { weather: { type: 'string', enum: [...WEATHERS] } }),
          act('affinity', { npc: str('在场人物 id'), delta: num('-2..2') }),
          act('bond', { delta: num('-2..2') }),
          act('remember', { text: str('无主语短句'), kind: { type: 'string', enum: [...MEMORY_KINDS] } }),
          act('journal', { title: str('标题'), text: str('正文') }),
          act('plan_next', { destination: { anyOf: [{ type: 'string' }, { type: 'null' }] }, note: str('一句话理由') }, ['destination']),
          act('npc_note', { npc: str('人物 id'), note: str('聊过什么') }),
          act('end_conversation'),
          act('trigger_event', { event: str('events 中的 id') }),
          act('take_photo', { caption: str('照片说明') }, []),
          act('open_globe'),
        ],
      },
    },
    options: {
      type: 'array',
      description: '2–4 个接下来的选择，其中一个是离开/结束。',
      items: obj(
        {
          label: str('≤12 字'),
          kind: { type: 'string', enum: [...OPTION_KINDS] },
          input: str('点选后等同于玩家说出的一句话'),
        },
        ['label', 'kind', 'input'],
      ),
    },
  },
  ['lines', 'actions', 'options'],
);

/* ────────────────────────────── text hygiene ────────────────────────────── */

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g;

/** Trim, drop control / bidi characters, collapse whitespace and cap the length (by code points). */
export function cleanText(value, max = 280) {
  if (typeof value !== 'string') return '';
  let s = value.replace(CONTROL, '').replace(/\r\n?/g, '\n').replace(/[ \t　]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  if (s.length > max) {
    const cp = Array.from(s);
    if (cp.length > max) {
      s = cp.slice(0, max).join('');
      // prefer to stop at the end of a sentence if one is reasonably close
      const cut = Math.max(s.lastIndexOf('。'), s.lastIndexOf('！'), s.lastIndexOf('？'), s.lastIndexOf('」'), s.lastIndexOf('……') + 1);
      if (cut > max * 0.6) s = s.slice(0, cut + 1);
      else s = s.replace(/[，、；：,;:\s]+$/, '') + '…';
    }
  }
  return s;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fin = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN);
const idOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,47}$/.test(v.trim()) ? v.trim() : '');
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ────────────────────────────── defensive JSON ────────────────────────────── */

/**
 * Extract a JSON object from model output. Tolerates code fences, prose around the
 * object, a BOM, smart quotes around keys and trailing commas. Returns null when
 * nothing object-like can be recovered. Never throws.
 */
export function parseModelJson(input) {
  if (isObj(input)) return input;
  if (typeof input !== 'string') return null;
  let text = input.replace(/^﻿/, '').trim();
  if (!text || text.length > 200_000) return null;
  const tryParse = (s) => {
    try {
      const v = JSON.parse(s);
      return isObj(v) ? v : null;
    } catch {
      return null;
    }
  };
  let out = tryParse(text);
  if (out) return out;
  // ```json ... ``` fences
  const fence = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence) {
    out = tryParse(fence[1].trim());
    if (out) return out;
    text = fence[1].trim();
  }
  // first balanced {...} region (string-aware)
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end < 0) return null;
  const region = text.slice(start, end + 1);
  out = tryParse(region);
  if (out) return out;
  // last resort: trailing commas
  return tryParse(region.replace(/,\s*([}\]])/g, '$1'));
}

/* ────────────────────────────── turn response ────────────────────────────── */

const ACTION_ALIASES = {
  goto: 'goto_node',
  go: 'goto_node',
  move: 'goto_node',
  go_to_node: 'goto_node',
  focus: 'focus_hotspot',
  look: 'focus_hotspot',
  activity: 'do_activity',
  wait: 'advance_time',
  weather: 'set_weather',
  time: 'set_time',
  memory: 'remember',
  note: 'npc_note',
  plan: 'plan_next',
  end: 'end_conversation',
  leave: 'end_conversation',
  event: 'trigger_event',
  photo: 'take_photo',
};

/**
 * Normalise one action object to its canonical shape, or return a string reason for rejecting it.
 * Purely structural: ids are checked for form, not for existence.
 */
export function normalizeAction(raw, allowInternal = false) {
  if (!isObj(raw)) return 'not an object';
  let type = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : typeof raw.action === 'string' ? raw.action.trim().toLowerCase() : '';
  type = ACTION_ALIASES[type] ?? type;
  if (!ALL_ACTIONS.includes(type)) return `unknown action type "${String(raw.type ?? raw.action).slice(0, 40)}"`;
  if (INTERNAL_ACTIONS.includes(type) && !allowInternal) return `action "${type}" is not available to the model`;
  const anyId = (...keys) => {
    for (const k of keys) {
      const v = idOf(raw[k]);
      if (v) return v;
    }
    return '';
  };
  switch (type) {
    case 'goto_node': {
      const node = anyId('node', 'id', 'target', 'to');
      return node ? { type, node } : 'goto_node without a node id';
    }
    case 'focus_hotspot': {
      const hotspot = anyId('hotspot', 'id', 'target');
      return hotspot ? { type, hotspot } : 'focus_hotspot without a hotspot id';
    }
    case 'do_activity': {
      const activity = anyId('activity', 'id', 'target');
      return activity ? { type, activity } : 'do_activity without an activity id';
    }
    case 'advance_time': {
      const hours = fin(raw.hours ?? raw.value ?? raw.amount);
      if (!(hours > 0)) return 'advance_time needs hours > 0';
      return { type, hours: Math.round(clamp(hours, 0.05, LIMITS.maxHours) * 100) / 100 };
    }
    case 'set_time': {
      const tod = fin(raw.tod ?? raw.time ?? raw.value ?? raw.hour);
      if (!Number.isFinite(tod) || tod < 0 || tod > 24) return 'set_time needs tod within 0..24';
      return { type, tod: Math.round((tod % 24) * 100) / 100 };
    }
    case 'set_weather': {
      const weather = typeof raw.weather === 'string' ? raw.weather.trim().toLowerCase() : typeof raw.value === 'string' ? raw.value.trim().toLowerCase() : '';
      return WEATHERS.includes(weather) ? { type, weather } : 'set_weather with an unknown weather';
    }
    case 'affinity': {
      const npc = anyId('npc', 'id', 'target');
      const delta = fin(raw.delta ?? raw.value ?? raw.amount);
      if (!npc) return 'affinity without an npc id';
      if (!Number.isFinite(delta)) return 'affinity without a numeric delta';
      const d = Math.round(clamp(delta, -LIMITS.maxDelta, LIMITS.maxDelta));
      return d === 0 ? 'affinity delta rounds to 0' : { type, npc, delta: d };
    }
    case 'bond': {
      const delta = fin(raw.delta ?? raw.value ?? raw.amount);
      if (!Number.isFinite(delta)) return 'bond without a numeric delta';
      const d = Math.round(clamp(delta, -LIMITS.maxDelta, LIMITS.maxDelta));
      return d === 0 ? 'bond delta rounds to 0' : { type, delta: d };
    }
    case 'remember': {
      const text = cleanText(raw.text ?? raw.memory, LIMITS.maxMemoryText);
      if (!text) return 'remember without text';
      const kind = typeof raw.kind === 'string' && MEMORY_KINDS.includes(raw.kind) ? raw.kind : 'talk';
      return { type, text, kind };
    }
    case 'journal': {
      const text = cleanText(raw.text ?? raw.body, LIMITS.maxJournalText);
      const title = cleanText(raw.title, LIMITS.maxJournalTitle) || cleanText(text, 16);
      return text ? { type, title, text } : 'journal without text';
    }
    case 'plan_next': {
      const d = raw.destination ?? raw.dest ?? raw.id ?? raw.target;
      const note = cleanText(raw.note, LIMITS.maxNote);
      if (d === null || d === '' || d === 'none') return { type, destination: null, note };
      const destination = idOf(d);
      return destination ? { type, destination, note } : 'plan_next without a destination id';
    }
    case 'npc_note': {
      const npc = anyId('npc', 'id', 'target');
      const note = cleanText(raw.note ?? raw.text, LIMITS.maxNote);
      return npc && note ? { type, npc, note } : 'npc_note needs npc and note';
    }
    case 'end_conversation':
    case 'open_globe':
      return { type };
    case 'trigger_event': {
      const event = anyId('event', 'id', 'target');
      return event ? { type, event } : 'trigger_event without an event id';
    }
    case 'take_photo':
      return { type, caption: cleanText(raw.caption ?? raw.text, LIMITS.maxCaption) };
    case 'meet': {
      const npc = anyId('npc', 'id');
      return npc ? { type, npc } : 'meet without an npc id';
    }
    case 'inbox': {
      const npc = anyId('npc', 'from', 'id');
      const text = cleanText(raw.text ?? raw.message, LIMITS.maxMessage);
      return npc && text ? { type, npc, text } : 'inbox needs npc and text';
    }
  }
  return 'unhandled action';
}

/**
 * Bring an arbitrary value into the turn-response shape. Never throws; anything
 * that cannot be understood is dropped and reported in `dropped`.
 *
 * `trusted` (authored content / simulated director) additionally keeps internal
 * actions, named extra speakers and pre-baked option payloads.
 */
export function sanitizeTurnShape(input, trusted = false) {
  const dropped = [];
  const turn = { lines: [], actions: [], options: [] };
  const raw = parseModelJson(input);
  if (!raw) {
    dropped.push({ what: 'turn', reason: 'not a JSON object' });
    return { turn, dropped, ok: false };
  }

  // lines — also accept a few common variants a model may produce
  let lines = raw.lines ?? raw.dialogue ?? raw.messages;
  if (typeof lines === 'string') lines = [{ speaker: 'narrator', text: lines }];
  if (isObj(lines)) lines = [lines];
  if (Array.isArray(lines)) {
    for (const l of lines) {
      if (turn.lines.length >= LIMITS.maxLines) {
        dropped.push({ what: 'line', reason: 'too many lines' });
        break;
      }
      const entry = typeof l === 'string' ? { speaker: 'narrator', text: l } : l;
      if (!isObj(entry)) {
        dropped.push({ what: 'line', reason: 'not an object' });
        continue;
      }
      const text = cleanText(entry.text ?? entry.content, LIMITS.maxLineText);
      const speaker = typeof entry.speaker === 'string' ? entry.speaker.trim().slice(0, 48) : typeof entry.who === 'string' ? entry.who.trim().slice(0, 48) : '';
      if (!text || !speaker) {
        dropped.push({ what: 'line', reason: 'missing speaker or text' });
        continue;
      }
      const line = { speaker, text };
      if (entry.factual === true) line.factual = true;
      if (trusted && isObj(entry.extra) && typeof entry.extra.name === 'string') {
        line.extra = { name: cleanText(entry.extra.name, 16), role: cleanText(entry.extra.role, 24) || undefined };
      }
      turn.lines.push(line);
    }
  } else if (lines !== undefined) {
    dropped.push({ what: 'lines', reason: 'not an array' });
  }

  // actions
  let actions = raw.actions ?? raw.action_list;
  if (isObj(actions)) actions = [actions];
  if (Array.isArray(actions)) {
    for (const a of actions) {
      if (turn.actions.length >= LIMITS.maxActions) {
        dropped.push({ what: 'action', reason: 'too many actions' });
        break;
      }
      const n = normalizeAction(a, trusted);
      if (typeof n === 'string') dropped.push({ what: 'action', reason: n });
      else turn.actions.push(n);
    }
  } else if (actions !== undefined && actions !== null) {
    dropped.push({ what: 'actions', reason: 'not an array' });
  }

  // options
  const options = raw.options ?? raw.choices;
  if (Array.isArray(options)) {
    for (const o of options) {
      if (turn.options.length >= LIMITS.maxOptions) break;
      const entry = typeof o === 'string' ? { label: o } : o;
      if (!isObj(entry)) continue;
      const label = cleanText(entry.label ?? entry.text, LIMITS.maxLabel);
      if (!label) continue;
      const kind = typeof entry.kind === 'string' && OPTION_KINDS.includes(entry.kind) ? entry.kind : 'ask';
      const opt = { label, kind, input: cleanText(entry.input, LIMITS.maxOptionInput) || label };
      if (trusted) {
        if (entry.turn !== undefined) opt.turn = entry.turn;
        if (typeof entry.cmd === 'string') opt.cmd = entry.cmd.slice(0, 64);
      }
      turn.options.push(opt);
    }
  }

  return { turn, dropped, ok: true };
}

/* ────────────────────────────── turn request ────────────────────────────── */

const strField = (v, max) => cleanText(typeof v === 'string' ? v : '', max);
const strList = (v, maxItems, maxLen) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, maxItems).map((x) => cleanText(x, maxLen)).filter(Boolean) : []);
const numField = (v, a, b, def) => {
  const n = fin(v);
  return Number.isFinite(n) ? clamp(n, a, b) : def;
};

/**
 * Whitelist-copy a turn request sent by a client. Everything is length-limited;
 * unknown fields are discarded, so a client cannot smuggle a system prompt,
 * a model name or sampling parameters to the provider.
 * Returns { ok: true, request } or { ok: false, error }.
 */
export function sanitizeRequest(body) {
  if (!isObj(body)) return { ok: false, error: 'body must be a JSON object' };
  if (body.v !== PROTOCOL_VERSION) return { ok: false, error: 'unsupported protocol version' };
  const mode = MODES.includes(body.mode) ? body.mode : null;
  if (!mode) return { ok: false, error: 'invalid mode' };

  const inp = body.input;
  if (!isObj(inp)) return { ok: false, error: 'missing input' };
  let input;
  if (inp.kind === 'say') {
    const text = strField(inp.text, LIMITS.maxInput);
    if (!text) return { ok: false, error: 'empty input text' };
    input = { kind: 'say', text };
  } else if (inp.kind === 'talk') {
    const who = inp.who === 'companion' ? 'companion' : idOf(inp.who);
    if (!who) return { ok: false, error: 'invalid talk target' };
    input = { kind: 'talk', who };
  } else return { ok: false, error: 'invalid input kind' };

  const request = { v: PROTOCOL_VERSION, mode, input };

  if (isObj(body.place)) {
    const p = body.place;
    request.place = {
      dest: idOf(p.dest),
      destName: strField(p.destName, 24),
      country: strField(p.country, 40),
      node: idOf(p.node),
      nodeName: strField(p.nodeName, 40),
      blurb: strField(p.blurb, 120),
      indoor: p.indoor === true,
      tod: numField(p.tod, 0, 24, 12),
      day: Math.round(numField(p.day, 1, 100000, 1)),
      weather: WEATHERS.includes(p.weather) ? p.weather : 'clear',
      weathers: strList(p.weathers, 5, 10).filter((w) => WEATHERS.includes(w)),
    };
    if (!request.place.dest || !request.place.node) request.place = null;
  } else request.place = null;

  const list = (v, max, fn) => (Array.isArray(v) ? v.filter(isObj).slice(0, max).map(fn).filter(Boolean) : []);

  request.nodes = list(body.nodes, 8, (n) => {
    const id = idOf(n.id);
    return id ? { id, name: strField(n.name, 40), tags: strList(n.tags, 12, 16), via: strField(n.via, 8) || 'walk' } : null;
  });
  request.hotspots = list(body.hotspots, 12, (h) => {
    const id = idOf(h.id);
    if (!id) return null;
    const o = { id, kind: strField(h.kind, 10), label: strField(h.label, 40) };
    const caption = strField(h.caption, 200);
    if (caption) {
      o.caption = caption;
      o.factual = h.factual === true;
    }
    return o;
  });
  request.activities = list(body.activities, 10, (a) => {
    const id = idOf(a.id);
    return id ? { id, label: strField(a.label, 40), kind: strField(a.kind, 10) } : null;
  });
  request.npcs = list(body.npcs, 6, (n) => {
    const id = idOf(n.id);
    return id ? { id, name: strField(n.name, 16), role: strField(n.role, 24) } : null;
  });
  request.destinations = list(body.destinations, 16, (d) => {
    const id = idOf(d.id);
    return id ? { id, name: strField(d.name, 16), open: d.open === true, visited: d.visited === true, current: d.current === true } : null;
  });
  request.events = list(body.events, 6, (e) => {
    const id = idOf(e.id);
    return id ? { id, title: strField(e.title, 40) } : null;
  });

  if (isObj(body.target)) {
    const t = body.target;
    if (t.kind === 'companion') request.target = { kind: 'companion' };
    else if (t.kind === 'npc' && idOf(t.id)) {
      request.target = {
        kind: 'npc',
        id: idOf(t.id),
        name: strField(t.name, 16),
        role: strField(t.role, 24),
        persona: strField(t.persona, 400),
        voice: strField(t.voice, 160),
        interests: strList(t.interests, 6, 24),
        samples: strList(t.samples, 8, 200),
        tips: list(t.tips, 5, (x) => {
          const text = strField(x.text, 200);
          if (!text) return null;
          const o = { text };
          for (const k of ['node', 'hotspot', 'activity']) if (idOf(x[k])) o[k] = idOf(x[k]);
          return o;
        }),
        talks: Math.round(numField(t.talks, 0, 9999, 0)),
        affinity: Math.round(numField(t.affinity, -5, 10, 0)),
        notes: strList(t.notes, 6, 120),
        wrapUp: t.wrapUp === true,
      };
    } else request.target = null;
  } else request.target = null;

  if (isObj(body.companion) && idOf(body.companion.id)) {
    const c = body.companion;
    request.companion = {
      id: idOf(c.id),
      name: strField(c.name, 16),
      persona: strField(c.persona, 400),
      voice: strField(c.voice, 160),
      likes: strList(c.likes, 6, 24),
      dislikes: strList(c.dislikes, 6, 24),
      feeling: strField(c.feeling, 160),
      bond: Math.round(numField(c.bond, -5, 20, 0)),
      memories: list(c.memories, LIMITS.maxMemories, (m) => {
        const text = strField(m.text, LIMITS.maxMemoryText);
        return text ? { text, kind: strField(m.kind, 10), where: strField(m.where, 40), day: Math.round(numField(m.day, 1, 100000, 1)) } : null;
      }),
    };
  } else request.companion = null;

  request.history = list(body.history, LIMITS.maxHistory, (h) => {
    const text = strField(h.text, LIMITS.maxLineText);
    return text ? { speaker: strField(h.speaker, 48), name: strField(h.name, 16), text } : null;
  });

  const plan = isObj(body.plan) ? body.plan : {};
  request.plan = { next: idOf(plan.next) || null, note: strField(plan.note, LIMITS.maxNote) };

  if (isObj(body.transit)) {
    request.transit = { mode: strField(body.transit.mode, 10), to: idOf(body.transit.to), toName: strField(body.transit.toName, 16) };
  }
  request.player = { name: strField(isObj(body.player) ? body.player.name : '', 24) };

  return { ok: true, request };
}

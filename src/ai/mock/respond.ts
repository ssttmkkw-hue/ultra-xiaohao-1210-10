import type { Store } from '@/game/store';
import type { Memory } from '@/game/types';
import { World } from '@/game/world';
import type { Action, RawTurn, TurnLine, TurnRequest, WeatherId } from '../protocol';
import type { Rng } from '../rng';
import { COMPANION_BANK, type CompanionBank } from './companionBank';
import { NPC_EXTRA } from './npcExtras';
import { dayPart, fill, firstOf, hasAny, labelParts, norm, scorePhrases, WEATHER_WORD } from './text';

/**
 * The simulated director: rules plus written lines, no network. It receives the same request
 * a live model would and answers with the same turn shape, so everything downstream
 * (validation, execution, UI) is exercised identically.
 */

const WORDS = {
  leave: ['再见', '拜拜', '告辞', '先走了', '我走了', '不聊了', '回头见', '再走走'],
  thanks: ['谢谢', '多谢', '感谢', '辛苦', '你真好', '好听', '真好', '喜欢你'],
  rude: ['滚', '闭嘴', '烦死', '讨厌你', '傻', '无聊的人', '笨蛋'],
  story: ['故事', '讲讲', '说说', '聊聊', '从前', '以前', '后来呢', '还有呢', '继续', '然后呢', '为什么来', '你是谁', '你在做什么', '在干什么', '做什么的'],
  tip: ['推荐', '建议', '哪里', '哪儿', '去哪', '有什么好', '附近', '值得', '怎么玩', '适合', '隐藏', '秘密', '没人知道'],
  memory: ['记得', '回忆', '还记不记得', '上次', '之前我们'],
  tired: ['累', '歇', '休息', '困', '走不动', '坐一会', '坐坐', '发呆'],
  hungry: ['饿', '吃', '喝', '冷', '暖和', '咖啡', '美食', '热的'],
  photo: ['拍照', '拍一张', '照片', '合影', '相机'],
  opinion: ['觉得', '喜欢这', '怎么样', '好看吗', '开心吗', '你呢'],
  next: ['下一站', '接下来去', '商量', '然后去哪', '下一个地方', '计划', '去别的'],
  globe: ['出发', '看地图', '看地球', '打开地球', '换个国家', '离开这里', '起飞'],
  train: ['火车', '列车', '坐车', '车站'],
  wait: ['等一会', '等等', '待一会', '过一会', '等下', '再待', '等一等', '多待'],
  where: ['这是哪', '什么地方', '哪里啊', '在哪', '窗外', '还有多久', '介绍'],
};
const DEST_ALIAS: Record<string, string[]> = {
  switzerland: ['瑞士', '雪山', '阿尔卑斯', '湖边', '布里恩茨', '火锅'],
  kyoto: ['京都', '日本', '鸟居', '神社', '伏见', '稻荷'],
  iceland: ['冰岛', '极光', '冰川', '冰河湖', '冰湖', '北极光'],
  paris: ['巴黎', '法国', '铁塔', '埃菲尔', '塞纳河', '左岸', '可颂'],
  venice: ['威尼斯', '意大利', '贡多拉', '水城', '运河', '水上城市'], egypt: ['埃及', '金字塔'],
};
const TIMES: [string[], number][] = [
  [['日出', '清晨', '早上', '早晨', '天亮', '明天一早'], 6.6], [['上午'], 9.5], [['中午', '正午'], 12], [['下午'], 15],
  [['日落', '傍晚', '黄昏', '夕阳', '落日'], 17.7], [['极光', '深夜', '半夜', '午夜'], 23], [['天黑', '晚上', '夜里', '夜晚', '灯笼', '点灯', '星星'], 20.5],
];
const SKY: [string[], WeatherId][] = [
  [['下雪', '下点雪', '下场雪', '来场雪', '飘雪', '雪天', '来点雪'], 'snow'], [['下雨', '下点雨', '下场雨', '来场雨', '听雨', '雨天', '来点雨', '淋雨'], 'rain'], [['起雾', '有雾', '雾天', '来点雾', '大雾'], 'fog'], [['多云', '阴天', '云多'], 'cloudy'], [['放晴', '晴天', '天晴', '出太阳', '雨停', '雾散', '雪停', '晴朗'], 'clear'],
];

export interface MockContext {
  store: Store;
  rng: Rng;
  /** recently used lines, to avoid repeating */
  used: Set<string>;
}

const memoryLine = (bank: CompanionBank, m: Memory, rng: Rng): string => {
  const pool = (bank.recall as Record<string, string[]>)[m.kind] ?? bank.recall.generic;
  const item = m.text.match(/(?:吃了|买了)(.+)$/)?.[1] ?? m.text;
  return fill(rng.pick(pool.length ? pool : bank.recall.generic) ?? '', { dest: World.dest(m.dest)?.name ?? '路上', what: m.text, item });
};

export function fresh(c: MockContext, pool: readonly string[] | undefined): string {
  if (!pool?.length) return '';
  const left = pool.filter((l) => !c.used.has(l));
  const line = c.rng.pick(left.length ? left : pool)!;
  c.used.add(line);
  if (c.used.size > 160) c.used.delete(c.used.values().next().value!);
  return line;
}

/** An unprompted recollection, preferring what has been brought up least and happened elsewhere. */
export function recall(c: MockContext): { text: string; id: string } | null {
  const s = c.store.state, bank = COMPANION_BANK[s.companion.id ?? ''];
  if (!bank) return null;
  const list = s.companion.memories.filter((m) => m.recalled < 2 && (m.dest !== s.location.dest || m.day < s.clock.day));
  if (!list.length) return null;
  const min = Math.min(...list.map((m) => m.recalled));
  const m = c.rng.pick(list.filter((x) => x.recalled === min))!;
  return { text: memoryLine(bank, m, c.rng), id: m.id };
}

export function respond(req: TurnRequest, c: MockContext): RawTurn {
  const s = c.store.state, rng = c.rng;
  const raw = req.input.kind === 'say' ? req.input.text : '';
  const t = norm(raw);
  const npc = req.target?.kind === 'npc' ? World.npc(req.target.id) : undefined;
  const ex = npc ? NPC_EXTRA[npc.id] : undefined;
  const bank = COMPANION_BANK[s.companion.id ?? ''] as CompanionBank | undefined;
  const mate = !!bank && (req.target?.kind === 'companion' || (!npc && !!bank));
  const actions: Action[] = [];
  const lines: TurnLine[] = [];
  const who = npc ? npc.id : mate ? 'companion' : 'narrator';
  const say = (text: string | undefined, factual = false) => { if (text) lines.push({ speaker: who, text, ...(factual ? { factual } : {}) }); };
  const tell = (text: string, factual = false) => { lines.push({ speaker: 'narrator', text, ...(factual ? { factual } : {}) }); };
  const place = req.place;

  /* ───────── starting a conversation ───────── */
  if (req.input.kind === 'talk') {
    if (npc) {
      const p = s.people[npc.id];
      actions.push({ type: 'meet', npc: npc.id });
      if (p && p.talks > 0 && ex) {
        const topic = p.told.length ? ex.topics[p.told[p.told.length - 1]] : undefined;
        say(ex.after && s.events.seen.includes(ex.after.event) && p.talks < 2 ? ex.after.greet : topic ? fill(fresh(c, ex.returnGreets), { topic }) : fresh(c, ex.returnPlain));
      } else say(fresh(c, npc.lines.greet));
      return { lines, actions, options: npcOptions(req) };
    }
    if (bank) {
      say(fresh(c, bank.greet));
      return { lines, options: mateOptions(req, s.companion.memories.length > 0) };
    }
    return { lines: [{ speaker: 'narrator', text: '你一个人旅行，身边只有风声。' }] };
  }

  /* ───────── leaving ───────── */
  if (req.target && hasAny(t, WORDS.leave)) {
    if (hasAny(t, WORDS.thanks) && npc) actions.push({ type: 'affinity', npc: npc.id, delta: 1 });
    say(npc ? fresh(c, ex?.bye ?? npc.lines.leave) : '好。');
    return { lines, actions: [...actions, { type: 'end_conversation' }] };
  }
  /* ───────── what a character will not do ───────── */
  if (npc && ex && ex.refuse.keywords.some((k) => t.includes(norm(k)))) {
    say(ex.refuse.line);
    return { lines, options: npcOptions(req) };
  }
  if (npc && hasAny(t, WORDS.rude)) {
    say(fresh(c, ex?.cold));
    return { lines, actions: [{ type: 'affinity', npc: npc.id, delta: -1 }], options: npcOptions(req) };
  }

  /* ───────── wishes that change the world (time, sky, places, things to do) ───────── */
  const mentioned = Object.entries(DEST_ALIAS).find(([id, al]) => id !== place?.dest && hasAny(t, al));
  const clockWord = TIMES.find(([w]) => hasAny(t, w));
  const at = t.match(/(\d{1,2})点/), dur = t.match(/(半|一|两|三|四|五|六|\d{1,2})个?(?:多)?小时/);
  const skyWord = SKY.find(([w]) => hasAny(t, w));
  if (place) {
    const wantsStay = hasAny(t, [...WORDS.wait, '待到', '等到', '到了', '直到', '想看', '等']) || (clockWord && t.length <= 8);
    let tod: number | undefined;
    if (at) { tod = Number(at[1]) % 24; if (tod < 12 && hasAny(t, ['晚上', '下午', '傍晚', '夜'])) tod += 12; }
    else if (clockWord && wantsStay && !(mentioned && clockWord[1] === 23)) tod = clockWord[1];
    if (tod !== undefined) {
      actions.push({ type: 'set_time', tod });
      if (place.dest === 'iceland' && t.includes('极光') && place.weather !== 'clear') actions.push({ type: 'set_weather', weather: 'clear' });
    } else if (dur) actions.push({ type: 'advance_time', hours: ({ 半: 0.5, 一: 1, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6 } as Record<string, number>)[dur[1]] ?? Number(dur[1]) });
    else if (hasAny(t, WORDS.wait)) actions.push({ type: 'advance_time', hours: 1 });
    if (skyWord) {
      if (place.weathers.includes(skyWord[1])) actions.push({ type: 'set_weather', weather: skyWord[1] });
      else { tell(`这里等不来${WEATHER_WORD[skyWord[1]]}天。这个季节，${place.nodeName}多半是${place.weathers.map((w) => WEATHER_WORD[w]).join('、')}。`); return { lines, actions, options: worldOptions(req) }; }
    }
    if (actions.length) {
      const end = tod ?? (s.clock.tod + (actions[0].type === 'advance_time' ? actions[0].hours : 0)) % 24;
      const sky = actions.find((a) => a.type === 'set_weather');
      if (npc) say(rng.chance(0.5) ? fresh(c, npc.lines.idle) : '那就等。这里别的没有，时间有。');
      else if (bank) say(sky?.type === 'set_weather' && bank.weather[sky.weather]?.length ? fresh(c, bank.weather[sky.weather]) : end >= 19 || end < 5 ? fresh(c, bank.time.night) : end >= 16.5 ? fresh(c, bank.time.dusk) : end < 9 ? fresh(c, bank.time.dawn) : fresh(c, bank.agree));
      else tell(tod !== undefined || dur ? `你没有赶路。光一点一点移过去，等回过神来，已经是${dayPart(end)}了。` : '天色慢慢变了。');
      if (end >= 16.5 && end < 19.5) actions.push({ type: 'remember', text: `在${place.nodeName}等到了日落`, kind: 'place' });
      return { lines, actions, options: worldOptions(req) };
    }
  }

  /* ───────── another destination ───────── */
  if (mentioned && !(npc && !hasAny(t, ['去', '飞', '想']))) {
    const d = World.dest(mentioned[0]);
    if (d && !d.open) { tell(`${d.name}的航线还没有开放。眼下能去的是${World.openDestinations.map((x) => x.name).join('、')}。`); return { lines, options: worldOptions(req) }; }
    if (d) {
      if (bank && !npc) say(bank.prefs[d.id] < 1.6 && bank.reluctant[d.id] ? bank.reluctant[d.id] : fresh(c, bank.planConfirm) || fresh(c, bank.agree));
      else tell(`下一站，${d.name}。${d.tagline}`);
      return { lines, actions: [{ type: 'plan_next', destination: d.id, note: raw.slice(0, 40) }], options: [{ label: `现在就去${d.name}`, kind: 'go', input: '出发' }, { label: '再待一会儿', kind: 'wait', input: '再待一会儿' }] };
    }
  }
  if (place && (hasAny(t, WORDS.globe) || (hasAny(t, ['走吧']) && s.plan.next))) {
    const d = World.dest(s.plan.next);
    if (bank && !npc) say(fresh(c, bank.agree)); else tell(d ? `你收好东西，准备去${d.name}。` : '你想看看世界还有多大。');
    return { lines, actions: [{ type: 'open_globe' }] };
  }

  /* ───────── things here ───────── */
  if (place && !(npc && hasAny(t, WORDS.story))) {
    const loop = req.nodes.find((n) => n.via === 'train');
    if (loop && hasAny(t, WORDS.train)) {
      tell('红色的小火车正好进站。');
      return { lines, actions: [{ type: 'goto_node', node: loop.id }] };
    }
    const acts = req.activities.map((a) => {
      const def = World.activity(a.id)!;
      let sc = scorePhrases(t, [...labelParts(a.label), def.item?.name ?? '', ...labelParts(def.item?.name ?? '')]);
      if (a.kind === 'food' && hasAny(t, WORDS.hungry) && !npc) sc += 5;
      if (a.kind === 'rest' && hasAny(t, WORDS.tired)) sc += 5;
      return { a, sc };
    }).filter((x) => x.sc >= 4).sort((x, y) => y.sc - x.sc);
    if (acts.length) {
      const food = acts[0].a.kind === 'food', rest = acts[0].a.kind === 'rest';
      if (bank && !npc) say(fresh(c, food ? bank.food : rest ? bank.rest : bank.agree)); else if (npc) say(fresh(c, ex?.warm));
      return { lines, actions: [{ type: 'do_activity', activity: acts[0].a.id }], options: npc ? npcOptions(req) : worldOptions(req) };
    }
    const looks = req.hotspots.filter((h) => h.kind === 'look').map((h) => ({ h, sc: scorePhrases(t, labelParts(h.label)) })).filter((x) => x.sc >= 4).sort((x, y) => y.sc - x.sc);
    if (looks.length && !npc) {
      if (looks[0].h.caption) tell(looks[0].h.caption, looks[0].h.factual);
      return { lines, actions: [{ type: 'focus_hotspot', hotspot: looks[0].h.id }], options: worldOptions(req) };
    }
    const folk = req.npcs.find((n) => !npc && (scorePhrases(t, [n.name, ...labelParts(n.role), ...(NPC_EXTRA[n.id]?.aliases ?? [])]) >= 4 || hasAny(t, ['找人聊', '找个人', '当地人', '居民'])));
    if (folk) return { lines: [{ speaker: 'narrator', text: `你朝${folk.name}走过去。` }], options: [{ label: `和${folk.name}聊聊`, kind: 'ask', input: `和${folk.name}聊聊`, cmd: `talk:${folk.id}` }] };
    if (!npc && hasAny(t, WORDS.photo)) { if (bank) say(fresh(c, bank.photo)); return { lines, actions: [{ type: 'take_photo' }], options: worldOptions(req) }; }
  }

  /* ───────── talking with a character ───────── */
  if (npc && ex) {
    const p = s.people[npc.id];
    if (hasAny(t, WORDS.thanks)) { say(fresh(c, ex.warm)); return { lines, actions: [{ type: 'affinity', npc: npc.id, delta: 1 }], options: npcOptions(req) }; }
    if (hasAny(t, WORDS.tip) || hasAny(t, WORDS.hungry)) {
      const tips = npc.lines.tips.filter((x) => !c.used.has(x.text));
      const tip = rng.pick(tips.length ? tips : npc.lines.tips);
      if (tip) {
        c.used.add(tip.text);
        say(tip.text);
        if (tip.hotspot && place && World.hotspot(place.node, tip.hotspot)) actions.push({ type: 'focus_hotspot', hotspot: tip.hotspot });
        const act = World.activity(tip.activity);
        return { lines, actions, options: [...(act ? [{ label: act.label.slice(0, 14), kind: 'do' as const, input: act.label }] : []), ...npcOptions(req)].slice(0, 4) };
      }
    }
    // a story: the one the words point at, otherwise the next untold one
    const told = p?.told ?? [];
    const scored = npc.lines.stories.map((st, i) => ({ i, sc: scorePhrases(t, [ex.topics[i] ?? '', ...labelParts(ex.topics[i] ?? ''), ...npc.interests.flatMap(labelParts).filter((w) => norm(st).includes(norm(w)))]) - (told.includes(i) ? 3 : 0) })).sort((a, b) => b.sc - a.sc);
    let pick = scored[0]?.sc >= 4 ? scored[0].i : -1;
    if (pick < 0 && (hasAny(t, WORDS.story) || rng.chance(0.55))) pick = npc.lines.stories.findIndex((_, i) => !told.includes(i));
    if (pick >= 0) {
      say(npc.lines.stories[pick]);
      c.store.state.people[npc.id] && told.length < 20 && actions.push({ type: 'npc_note', npc: npc.id, note: ex.topics[pick] ?? '聊了一会儿' });
      if (!told.includes(pick)) {
        actions.push({ type: 'affinity', npc: npc.id, delta: 1 });
        if (told.length === 1) actions.push({ type: 'remember', text: `听${npc.name}讲了${ex.topics[pick]}`, kind: 'person' });
      }
      return { lines, actions, options: npcOptions(req), };
    }
    say(told.length >= npc.lines.stories.length && hasAny(t, WORDS.story) ? ex.spent : fresh(c, npc.lines.idle));
    return { lines, options: npcOptions(req) };
  }

  /* ───────── the companion ───────── */
  if (bank) {
    const comp = World.companion(s.companion.id)!;
    const opts = mateOptions(req, s.companion.memories.length > 0);
    if (hasAny(t, WORDS.memory)) {
      const m = rng.pick(s.companion.memories);
      if (m) { say(memoryLine(bank, m, rng)); actions.push({ type: 'bond', delta: 1 }); } else say('我们才刚出发。还没攒下什么可以忘的。');
      return { lines, actions, options: opts };
    }
    if (hasAny(t, WORDS.next) || hasAny(t, WORDS.tip) || (req.mode === 'globe' && !t)) {
      if (place && hasAny(t, WORDS.tip) && !hasAny(t, WORDS.next) && bank.wants[place.node]) {
        const w = bank.wants[place.node], act = World.activity(w.activity);
        say(w.text);
        return { lines, options: [...(act && req.activities.some((a) => a.id === act.id) ? [{ label: act.label.slice(0, 14), kind: 'do' as const, input: act.label }] : []), ...opts].slice(0, 4) };
      }
      const cand = World.openDestinations.filter((d) => d.id !== s.location.dest);
      const i = rng.weighted(cand.map((d) => (bank.prefs[d.id] ?? 1) * (s.visited[d.id] ? 0.25 : 1)));
      const d = cand[Math.max(0, i)];
      say(cand.every((x) => s.visited[x.id]) ? fresh(c, bank.allVisited) : fresh(c, bank.pitch[d.id]) || `去${d.name}？`);
      return { lines, options: ([{ label: `好，去${d.name}`, kind: 'plan', input: `我们去${d.name}` }, ...cand.filter((x) => x !== d).map((x) => ({ label: `我更想去${x.name}`, kind: 'plan' as const, input: `我想去${x.name}` })), { label: '还没想好', kind: 'wait' as const, input: '算了，以后再说' }] as Opt[]).slice(0, 4) };
    }
    if (hasAny(t, ['算了', '以后再说', '还没想好', '不用', '不去', '不要'])) say(fresh(c, bank.shrug));
    else if (hasAny(t, WORDS.thanks)) { say(fresh(c, bank.agree)); actions.push({ type: 'bond', delta: 1 }); }
    else if (hasAny(t, WORDS.tired)) say(fresh(c, bank.tired));
    else if (hasAny(t, WORDS.hungry)) say(fresh(c, bank.hungry));
    else if (hasAny(t, WORDS.opinion) && place && bank.opinion[place.dest]) say(bank.opinion[place.dest]);
    else if (hasAny(t, WORDS.story) || t.includes(norm(comp.name))) { say(fresh(c, bank.story)); actions.push({ type: 'bond', delta: 1 }); }
    else if (req.mode === 'transit' && hasAny(t, WORDS.where) && req.transit) { tell(`你们正在去${req.transit.toName}的路上。`); say(fresh(c, bank.transit.flight)); }
    else if (hasAny(t, WORDS.where) && place) tell(World.dest(place.dest)!.intro, true);
    else say(fresh(c, rng.chance(0.6) ? bank.idle : bank.musing));
    return { lines, actions, options: opts };
  }

  /* ───────── alone ───────── */
  if (hasAny(t, WORDS.next) || hasAny(t, WORDS.tip)) {
    if (place && !hasAny(t, WORDS.next)) { const h = rng.pick(req.hotspots.filter((x) => x.kind !== 'move')); if (h) { tell(`${h.label}就在不远处。`); return { lines, actions: [{ type: 'focus_hotspot', hotspot: h.id }], options: worldOptions(req) }; } }
    const cand = World.openDestinations.filter((d) => d.id !== s.location.dest);
    const d = rng.pick(cand.filter((x) => !s.visited[x.id])) ?? rng.pick(cand)!;
    tell(`${d.name}：${d.tagline}`);
    return { lines, options: cand.map((x) => ({ label: `去${x.name}`, kind: 'plan' as const, input: `我想去${x.name}` })) };
  }
  if (req.transit && req.mode === 'transit') tell(`你正在去${req.transit.toName}的路上。不用做什么，看着窗外就好。`);
  else if (place && hasAny(t, WORDS.where)) tell(World.dest(place.dest)!.intro, true);
  else if (place) tell('你想了想，暂时没有动。可以试着说「待到日落」「找点热的」或者「和这里的人聊聊」。');
  else tell('地球慢慢转着。说一个想去的地方，或者想看的东西，比如「我想看极光」。');
  return { lines, options: worldOptions(req) };
}

type Opt = NonNullable<RawTurn['options']>[number];

function npcOptions(req: TurnRequest): Opt[] {
  if (req.target?.kind !== 'npc') return [];
  const n = req.target.talks;
  return [
    { label: n > 0 && req.history.length > 3 ? '后来呢' : '听听这里的故事', kind: 'ask', input: '讲讲你的故事' },
    { label: '附近有什么值得去', kind: 'ask', input: '有什么推荐的地方' },
    { label: '谢谢，我再走走', kind: 'leave', input: '谢谢，再见' },
  ];
}
function mateOptions(req: TurnRequest, memories: boolean): Opt[] {
  return [
    ...(req.mode === 'transit' ? [] : [{ label: '商量下一站', kind: 'plan' as const, input: '下一站去哪里' }]),
    { label: '你觉得这里怎么样', kind: 'ask', input: '你觉得这里怎么样' },
    memories ? { label: '还记得之前吗', kind: 'ask', input: '还记得之前吗' } : { label: '说说你自己', kind: 'ask', input: '说说你自己的故事' },
    { label: '没事了', kind: 'leave', input: '再见' },
  ];
}
function worldOptions(req: TurnRequest): Opt[] {
  return req.target?.kind === 'npc' ? npcOptions(req) : req.target ? mateOptions(req, true) : [];
}
export { firstOf };

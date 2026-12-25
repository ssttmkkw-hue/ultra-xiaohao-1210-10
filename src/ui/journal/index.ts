import type { JournalEntry, PhotoMeta } from '@/game/types';
import { World } from '@/game/world';
import type { OverlayHandle, UI } from '../context';
import { clear, h, setOn, svgEl } from '../dom';
import { motifIcon } from '../icons';
import { blobToCanvas, contextName, makePostcard, NO_DOWNLOAD, saveFile, toBlob } from '../postcard';
import { cnNum, fmtDate, fmtKm, haversineKm, isWeChat, todWord, WEATHER_WORD } from '../util';
import { iconButton, link, seal } from '../widgets';
import { stampEl, stampInk, tilt } from './stamps';
import '../styles/journal.css';

type Section = 'diary' | 'passport' | 'photos' | 'keepsakes';
const TABS: [Section, string][] = [['diary', '日记'], ['passport', '护照'], ['photos', '相册'], ['keepsakes', '见闻']];
const KIND: Partial<Record<JournalEntry['kind'], string>> = { depart: '出发', arrive: '抵达', place: '走到', event: '偶遇', talk: '交谈', food: '味道', souvenir: '物件', photo: '照片', note: '随笔' };

/** The travel journal: an actual book of paper, lit by whatever scene is behind it. */
export function openJournal(ui: UI, section?: string) {
  if (ui.hasOverlay('journal')) return;
  const { store } = ui.game;
  const s = store.state;
  const urls: string[] = [];
  let current: Section = TABS.some(([t]) => t === section) ? (section as Section) : 'diary';

  const photoUrl = async (id: string) => {
    const b = await store.getPhoto(id);
    if (!b) return null;
    const u = URL.createObjectURL(b);
    urls.push(u);
    return u;
  };
  const print = (p: PhotoMeta, cls = '') => {
    const img = h('img', { alt: p.caption || contextName(p) });
    const btn = h('button', { class: `jr-print ${cls}`.trim(), type: 'button', style: `--tilt:${tilt(p.id, 1.8)}deg`, onclick: () => void openPhoto(p) }, img, h('span', { text: p.caption || contextName(p) }));
    void photoUrl(p.id).then((u) => (u ? (img.src = u) : btn.classList.add('lost')));
    return btn;
  };

  /* ───────── 日记 ───────── */
  const trip = () => {
    let km = 0;
    for (const l of s.legs) {
      const a = l.from === 'home' ? s.home : World.dest(l.from), b = World.dest(l.to);
      if (a && b) km += haversineKm(a, b);
    }
    return { km, countries: Object.keys(s.visited).length, people: Object.keys(s.people).length };
  };
  const summary = () => {
    const t = trip(), names = Object.keys(s.visited).map((d) => World.dest(d)?.name).filter(Boolean), mate = World.companion(s.companion.id);
    const bits = [`${mate ? `和${mate.name}一起，` : '一个人，'}走了${cnNum(s.clock.day)}天，飞过约 ${fmtKm(t.km)} 公里，到过${names.join('、')}。`];
    if (t.people) bits.push(`认识了${Object.keys(s.people).map((p) => World.npc(p)?.name).filter(Boolean).join('、')}。`);
    const food = s.foods.map((f) => World.activity(f.activity)?.item?.name).filter(Boolean);
    if (food.length) bits.push(`记住的味道是${food.slice(-3).join('、')}。`);
    if (s.plan.next) bits.push(`下一站想去${World.dest(s.plan.next)?.name}。`);
    return bits.join('');
  };
  const diary = () => {
    const box = h('div.jr-diary');
    if (!s.journal.length) return empty('还没有写下什么。', '从地球上选一个地方，出发以后，这里会一页一页记满。');
    if (s.stamps.length) box.appendChild(h('p.jr-summary', { text: summary() }));
    const days = new Map<string, JournalEntry[]>();
    for (const e of [...s.journal].reverse()) {
      const k = `${e.day}|${e.dest ?? ''}`;
      days.set(k, [...(days.get(k) ?? []), e]);
    }
    for (const [k, list] of days) {
      const [day, dest] = k.split('|');
      const sec = h('section.jr-day', null, h('h3', null, `第${cnNum(Number(day))}天`, h('small', { text: World.dest(dest)?.name ?? '路上' })));
      for (const e of list) {
        const p = e.photo ? s.photos.find((x) => x.id === e.photo) : undefined;
        if (e.photo && !p) continue;
        sec.appendChild(h('article.jr-entry', { class: `k-${e.kind}` }, h('span.jr-kind', { text: KIND[e.kind] ?? '' }), h('div', null, h('h4', { text: e.title }), e.text ? h('p', { text: e.text }) : null, p ? print(p, 'inline') : null)));
      }
      box.appendChild(sec);
    }
    return box;
  };

  /* ───────── 护照 ───────── */
  const map = () => {
    // equirectangular crop: lat 78 … −42
    const X = (lon: number) => ((lon + 180) / 360) * 1000, Y = (lat: number) => ((78 - lat) / 120) * 333.3;
    let arcs = '';
    s.legs.forEach((l, i) => {
      const a = l.from === 'home' ? s.home : World.dest(l.from), b = World.dest(l.to);
      if (!a || !b) return;
      const x0 = X(a.lon), y0 = Y(a.lat), x1 = X(b.lon), y1 = Y(b.lat), lift = Math.min(80, Math.hypot(x1 - x0, y1 - y0) * 0.24) * (i % 2 ? 0.7 : 1);
      arcs += `<path d="M${x0} ${y0}Q${(x0 + x1) / 2} ${(y0 + y1) / 2 - lift} ${x1} ${y1}"/>`;
    });
    const dots = World.destinations.map((d) => `<circle cx="${X(d.lon)}" cy="${Y(d.lat)}" r="${s.visited[d.id] ? 4.5 : 2.6}" class="${s.visited[d.id] ? 'on' : ''}"/>`).join('');
    const box = h('div.jr-map', { 'aria-label': '走过的路线' });
    box.append(h('div.jr-map-img', { style: `background-image:url("${import.meta.env.BASE_URL}assets/journal-map.webp")` }), svgEl(`<svg viewBox="0 0 1000 333.3" aria-hidden="true"><g class="arcs">${arcs}</g><circle class="home" cx="${X(s.home.lon)}" cy="${Y(s.home.lat)}" r="3.4"/><g class="dots">${dots}</g></svg>`));
    return box;
  };
  const passport = () => {
    const t = trip();
    const grid = h('div.jr-stamps');
    for (const d of World.openDestinations) {
      const list = s.stamps.filter((x) => x.dest === d.id);
      const st = list[list.length - 1];
      const art = stampEl(d, st ? { at: st.at, day: st.day, uid: `j${d.id}` } : { ghost: true, uid: `j${d.id}` });
      grid.appendChild(h('figure.jr-stamp', { class: st ? '' : 'ghost', style: `color:${st ? stampInk(d) : 'var(--j-ink-3)'};--tilt:${tilt(d.id, 8)}deg` }, art, h('figcaption', null, d.name, h('small', { text: st ? (list.length > 1 ? `来过${cnNum(list.length)}次` : fmtDate(st.at)) : '还没去过' }))));
    }
    return h('div.jr-passport', null, map(), h('p.jr-line', { text: s.legs.length ? `${cnNum(s.legs.length)}段旅程，约 ${fmtKm(t.km)} 公里，${cnNum(t.countries)}个国家。` : '第一段航线还没有画上去。' }), grid);
  };

  /* ───────── 相册 ───────── */
  const photos = () => {
    if (!s.photos.length) return empty('相册还空着。', '在任何一处风景里点相机，就能留下一张明信片。');
    return h('div.jr-photos', null, [...s.photos].reverse().map((p) => print(p)));
  };
  async function openPhoto(p: PhotoMeta) {
    const blob = await store.getPhoto(p.id);
    if (!blob) return ui.toast('这张照片的底片已经不在这台设备上了');
    const card = await makePostcard(await blobToCanvas(blob), p, s.playerName), out = await toBlob(card), url = URL.createObjectURL(out);
    const close = () => { setOn(view, false); ui.popOverlay(vh); window.setTimeout(() => { view.remove(); URL.revokeObjectURL(url); }, 650); };
    const vh: OverlayHandle = { name: 'postcard', close };
    const view = h('div.overlay.jr-view', { role: 'dialog', 'aria-label': '明信片' }, h('div.veil', { onclick: close }),
      h('div.jr-view-in', null, h('img', { src: url, alt: p.caption || contextName(p) }),
        h('p', { text: isWeChat() ? '长按图片可以保存或转发' : `${contextName(p)}，${todWord(p.tod)}，${WEATHER_WORD[p.weather]}` }),
        h('div.jr-view-links', null,
          link('导出明信片', () => void saveFile(out, `world-roamer-${p.id}.jpg`, ui.touch).then((r) => r === 'unavailable' && ui.toast(NO_DOWNLOAD)), { icon: 'download' }),
          link('删除', async () => {
            if (!(await ui.confirm({ title: '删掉这张照片？', yes: '删掉', no: '留着' }))) return;
            await store.deletePhoto(p.id);
            store.update('photo-delete', (st) => { st.photos = st.photos.filter((x) => x.id !== p.id); st.journal = st.journal.filter((e) => e.photo !== p.id); });
            close();
            render();
          }, { icon: 'trash' }),
          link('合上', close, { icon: 'close' }))));
    ui.root.appendChild(view);
    ui.pushOverlay(vh);
    requestAnimationFrame(() => setOn(view, true));
  }

  /* ───────── 见闻 ───────── */
  const keepsakes = () => {
    const box = h('div.jr-keep');
    const uniq = [...new Set([...s.foods, ...s.souvenirs].map((c) => c.activity))];
    if (uniq.length) {
      box.append(h('h3', { text: '尝过的，带走的' }), h('div.jr-items', null, uniq.map((id) => {
        const a = World.activity(id);
        return a?.item ? h('div.jr-item', null, motifIcon(a.item.icon), h('div', null, h('h4', null, a.item.name, h('small', { text: World.dest(a.destination)?.name ?? '' })), h('p', { text: a.item.desc }), a.fact ? h('p.jr-fact', null, a.fact, seal()) : null)) : null;
      })));
    }
    const folk = Object.keys(s.people).map((id) => World.npc(id)).filter((n) => !!n);
    if (folk.length) {
      box.append(h('h3', { text: '遇见的人' }), h('div.jr-folk', null, folk.map((n) => {
        const p = s.people[n!.id], notes = p.notes.slice(-3);
        const warm = p.affinity >= 5 ? '像老朋友一样' : p.affinity >= 2 ? '聊得来' : p.affinity < 0 ? '有点不高兴' : '一面之缘';
        return h('div.jr-person', null, h('h4', null, n!.name, h('small', { text: `${n!.role}，${World.dest(n!.destination)?.name ?? ''}` })), h('p', { text: `${n!.look}。${notes.length ? `聊过${notes.join('、')}。` : ''}${warm}。` }));
      })));
      box.append(h('p.jr-foot', { text: '手账里的人物与他们的故事都是虚构的。带「实」标记的是真实知识。' }));
    }
    const c = World.companion(s.companion.id);
    if (c && s.companion.memories.length) {
      box.append(h('h3', { text: `${c.name}记得的事` }), h('ul.jr-mem', null, [...s.companion.memories].reverse().slice(0, 14).map((m) => h('li', null, m.text, h('small', { text: `第${cnNum(m.day)}天` })))));
    }
    return box.childElementCount ? box : empty('口袋还是空的。', '吃点什么，带走点什么，或者停下来和人说说话。');
  };

  const empty = (a: string, b: string) => h('div.jr-empty', null, h('p', { text: a }), h('small', { text: b }));

  /* ───────── book ───────── */
  const page = h('div.jr-page.scroll');
  const tabs = h('nav.jr-tabs', { role: 'tablist' });
  const render = () => {
    clear(tabs);
    for (const [id, name] of TABS) tabs.appendChild(h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === current), class: id === current ? 'on' : '', onclick: () => { if (id === current) return; current = id; ui.sfx('page-turn'); render(); } }, name));
    clear(page);
    page.appendChild({ diary, passport, photos, keepsakes }[current]());
    page.scrollTop = 0;
    page.classList.remove('turn');
    void page.offsetWidth;
    page.classList.add('turn');
  };
  const el = h('div.overlay.jr', { role: 'dialog', 'aria-modal': 'true', 'aria-label': '旅行手账' }, h('div.veil', { onclick: () => close() }),
    h('div.jr-book', null, h('header.jr-head', null, h('h2', { text: '旅行手账' }), tabs, iconButton('close', '合上', () => close(), 'jr-close')), page));
  const handle: OverlayHandle = { name: 'journal', close };
  function close() {
    setOn(el, false);
    ui.popOverlay(handle);
    ui.sfx('ui-close');
    window.setTimeout(() => { el.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); }, 650);
  }
  render();
  ui.root.appendChild(el);
  ui.pushOverlay(handle);
  ui.sfx('page-turn');
  requestAnimationFrame(() => setOn(el, true));
}

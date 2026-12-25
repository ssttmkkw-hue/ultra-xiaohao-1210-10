import type { UI, OverlayHandle } from '../context';
import { h, clear, setOn } from '../dom';
import { motifIcon } from '../icons';
import { link, seal } from '../widgets';
import { World } from '@/game/world';
import { stampEl, stampInk, tilt } from '../journal/stamps';
import '../styles/cards.css';

const KIND_WORD: Record<string, [string, string]> = {
  food: ['味道', 'A taste'],
  souvenir: ['物件', 'A keepsake'],
  culture: ['体验', 'An experience'],
  rest: ['小憩', 'A pause'],
  photo: ['取景', 'A view'],
};

/** Captions, the activity card, the arrival title card and the passport-stamp moment. */
export function mountCards(ui: UI) {
  const { game } = ui;

  /* ───────── caption (look / secret) ───────── */
  let capTimer = 0;
  let capEl: HTMLElement | null = null;
  const hideCaption = () => {
    window.clearTimeout(capTimer);
    const el = capEl;
    if (!el) return;
    capEl = null;
    el.classList.remove('in');
    window.setTimeout(() => el.remove(), 900);
  };
  game.on('caption', ({ label, text, factual, secret }) => {
    const slot = ui.lowerSlot;
    if (!slot) return;
    if (capEl) {
      capEl.remove();
      capEl = null;
    }
    const el = h(
      'button.cap',
      { type: 'button', class: secret ? 'secret' : '', 'aria-label': '收起', onclick: hideCaption },
      h('span.cap-head', null, secret ? h('span.cap-found', null, h('i'), '发现', h('i')) : null, h('span.cap-label', { text: label })),
      h('span.cap-text', null, text, factual ? seal() : h('span.seal.story', { title: '虚构的故事', text: '故' })),
    );
    slot.appendChild(el);
    capEl = el;
    requestAnimationFrame(() => el.classList.add('in'));
    if (secret) ui.sfx('notify', 0.6);
    window.clearTimeout(capTimer);
    capTimer = window.setTimeout(hideCaption, Math.max(6000, text.length * 120) + 1200);
  });
  ui.onMode(() => hideCaption());
  game.on('title', () => hideCaption());

  /* ───────── activity card ───────── */
  let actClose: (() => void) | null = null;
  game.on('activity', ({ id }) => {
    const act = World.activity(id);
    if (!act) return;
    actClose?.();
    const [zh, en] = KIND_WORD[act.kind] ?? KIND_WORD.culture;
    const close = () => {
      if (actClose !== close) return;
      actClose = null;
      window.clearTimeout(timer);
      setOn(el, false);
      ui.popOverlay(handle);
      window.setTimeout(() => el.remove(), 800);
    };
    const el = h(
      'div.overlay.act',
      { role: 'dialog', 'aria-label': act.label, onclick: () => close() },
      h('div.act-veil'),
      h(
        'div.act-body',
        null,
        h('div.act-kicker', null, h('span.kicker', { text: en }), h('span.kicker-zh', { text: zh })),
        h('h3.act-label', { text: act.label }),
        h('p.act-text', { text: act.text }),
        act.item
          ? h(
              'div.act-item',
              null,
              h('span.act-icon', null, motifIcon(act.item.icon)),
              h('span.act-item-t', null, h('b', null, act.item.name, act.item.nameEn ? h('em.latin', { text: act.item.nameEn }) : null), h('small', { text: act.item.desc })),
            )
          : null,
        act.fact ? h('p.act-fact', null, seal(), h('span', { text: act.fact })) : null,
        h('div.act-foot', null, h('span.act-noted', null, h('i'), act.item ? '已收进手账' : '已记入手账'), link('继续', () => close())),
      ),
    );
    const handle: OverlayHandle = { name: 'activity', light: true, close };
    actClose = close;
    ui.root.appendChild(el);
    ui.pushOverlay(handle);
    ui.sfx(act.kind === 'food' ? 'sip' : 'notify', 0.7);
    requestAnimationFrame(() => setOn(el, true));
    const chars = act.text.length + (act.fact?.length ?? 0) + (act.item?.desc.length ?? 0);
    const timer = window.setTimeout(close, Math.max(14000, chars * 200));
  });
  ui.onMode(() => actClose?.());

  /* ───────── arrival / scene title card ───────── */
  const card = h('div.tcard');
  ui.root.appendChild(card);
  let cardTimer = 0;
  let cardSeq = 0;
  game.on('title', ({ kicker, title, subtitle, hold }) => {
    const seq = ++cardSeq;
    window.clearTimeout(cardTimer);
    clear(card);
    card.append(
      h('div.tcard-haze'),
      h('div.tcard-body', null, kicker ? h('div.tcard-kicker', { class: /^[\x00-\x7f]+$/.test(kicker) ? 'latin' : 'zh', text: kicker }) : null, h('h2.tcard-title', { text: title }), h('i.tcard-rule'), subtitle ? h('p.tcard-sub', { class: /^[\x00-\x7f·]+$/.test(subtitle) ? 'latin' : 'zh', text: subtitle }) : null),
    );
    setOn(card, false);
    const holdMs = Math.max(1200, (hold ?? 2.6) * 1000);
    let entered = false;
    const offEnter = game.app.scenes.on('enter', () => {
      entered = true;
    });
    // wait for the cover to close before the words appear
    cardTimer = window.setTimeout(() => {
      if (seq !== cardSeq) return;
      setOn(card, true);
      const t0 = performance.now();
      const tryHide = () => {
        if (seq !== cardSeq) return offEnter();
        // never leave while the next scene is still loading under the cover
        if (!entered && performance.now() - t0 < 20000) {
          cardTimer = window.setTimeout(tryHide, 300);
          return;
        }
        offEnter();
        setOn(card, false);
      };
      cardTimer = window.setTimeout(tryHide, holdMs);
    }, 620);
  });

  /* ───────── passport stamp ───────── */
  let pendingStamp: string | null = null;
  const playStamp = (destId: string) => {
    const d = World.dest(destId);
    const st = [...game.store.state.stamps].reverse().find((s) => s.dest === destId);
    if (!d || !st) return;
    const art = h('span.stampfx-art', { style: `color:${stampInk(d)};--r:${tilt(d.id + st.at, 9).toFixed(1)}deg` }, stampEl(d, { at: st.at, day: st.day, uid: 'fx' }));
    const el = h(
      'button.stampfx',
      { type: 'button', 'aria-label': '查看护照', onclick: () => { hide(); ui.openJournal('passport'); } },
      h('span.stampfx-page', null, h('span.stampfx-head.latin', { text: 'Passport · Entry' }), art, h('span.stampfx-foot', null, h('b', { text: `入境 · ${d.name}` }), h('small', { text: `第 ${st.day} 天 · 已盖进护照` }))),
    );
    const hide = () => {
      setOn(el, false);
      window.setTimeout(() => el.remove(), 900);
    };
    ui.root.appendChild(el);
    requestAnimationFrame(() => setOn(el, true));
    window.setTimeout(() => {
      art.classList.add('thump');
      ui.sfx('stamp');
    }, 700);
    window.setTimeout(hide, 5200);
  };
  game.on('stamp', ({ dest }) => {
    pendingStamp = dest;
  });
  game.on('place:enter', ({ arrival }) => {
    if (!arrival || !pendingStamp) return;
    const d = pendingStamp;
    pendingStamp = null;
    window.setTimeout(() => game.mode === 'place' && playStamp(d), 2600);
  });
}

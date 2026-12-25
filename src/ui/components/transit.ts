import type { UI } from '../context';
import type { SceneTimeline } from '@/core/types';
import { h, append, clear, setOn } from '../dom';
import { icon, type IconName } from '../icons';
import { World } from '@/game/world';
import { roman } from '../util';
import { aiBadge } from './aibadge';
import '../styles/transit.css';

const MODE_WORD: Record<string, [string, string]> = {
  flight: ['航班', 'Flight'],
  train: ['列车', 'Railway'],
  road: ['公路', 'Road'],
  ship: ['航船', 'Ferry'],
  walk: ['步行', 'On foot'],
  flyover: ['飞越世界', 'Fly-over'],
};

/** Transit & fly-over: letterbox, chapter cards, a hairline of progress, controls that step back. */
export function mountTransit(ui: UI) {
  const { game } = ui;
  const layer = ui.layer('transit chrome dims');

  const route = h('div.tr-route');
  const topBar = h('div.lb.lb-top', null, route, aiBadge(ui, 'tr-badge'));
  const fill = h('i.tr-fill');
  const ticks = h('div.tr-ticks');
  const progress = h('div.tr-progress', null, fill, ticks);
  const now = h('div.tr-now');
  const controls = h('div.tr-controls');
  const botBar = h('div.lb.lb-bot', null, progress, now, controls);
  const card = h('div.tr-card');
  layer.append(topBar, botBar, card);

  /* controls */
  const ctl = (name: IconName, label: string, fn: () => void) => {
    const b = h('button.tc', { type: 'button', 'aria-label': label, onclick: () => { ui.sfx('ui-tap'); fn(); poke(); } }, icon(name), h('span', { text: label }));
    controls.appendChild(b);
    return b;
  };
  const setCtl = (b: HTMLElement, name: IconName, label: string, active = false) => {
    b.querySelector('svg')!.replaceWith(icon(name));
    b.querySelector('span')!.textContent = label;
    b.setAttribute('aria-label', label);
    b.classList.toggle('is-active', active);
  };
  const bPause = ctl('pause', '暂停', () => { const tl = game.timeline; if (tl) tl.paused = !tl.paused; });
  const bLinger = ctl('linger', '自由欣赏', () => {
    const tl = game.timeline;
    if (!tl) return;
    tl.linger = !tl.linger;
    ui.toast(tl.linger ? '自由欣赏：旅程会停留在最美的一段，不急着抵达' : '继续前往目的地', 'state');
  });
  ctl('camera', '拍照', () => ui.takePhoto());
  ctl('immersive', '沉浸', () => game.setImmersive(true));
  const bSkip = ctl('skip', '跳过', () => game.skipTransit());

  /* auto-hide */
  let hideTimer = 0;
  const poke = () => {
    if (game.mode !== 'transit' && game.mode !== 'flyover') return;
    layer.classList.add('awake');
    ui.root.classList.add('tr-awake');
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      layer.classList.remove('awake');
      ui.root.classList.remove('tr-awake');
    }, 3200);
  };
  ui.scope.on(window, 'pointermove', poke, { passive: true });
  ui.scope.on(window, 'pointerdown', poke, { passive: true });
  ui.scope.on(window, 'keydown', poke);

  /* route line */
  game.on('transit:start', ({ mode, from, to, toNode }) => {
    clear(route);
    const [zh, en] = MODE_WORD[mode] ?? MODE_WORD.flight;
    const s = game.store.state;
    let a = '', b = '', codes = '';
    if (mode === 'flyover') {
      a = '飞越世界';
    } else if (from === to && World.dest(to)) {
      a = World.dest(to)!.airport.name;
      b = World.node(toNode)?.name ?? '';
    } else if (from === 'home' || World.dest(from)) {
      const fd = World.dest(from);
      const td = World.dest(to);
      a = fd ? fd.name : s.home.name;
      b = td?.name ?? '';
      if (td && mode === 'flight') codes = `${fd ? fd.airport.code : 'PVG'} – ${td.airport.code}`;
    } else {
      a = World.node(from)?.name ?? '';
      b = World.node(toNode)?.name ?? World.dest(to)?.name ?? '';
    }
    append(route, [
      h('span.kicker', { text: en }),
      h('span.tr-route-main', null, a, b ? h('i.tr-arrow', null, icon('arrowR')) : null, b || null),
      codes ? h('span.tr-codes.latin', { text: codes }) : mode !== 'flyover' && mode !== 'flight' ? h('span.tr-codes.zh', { text: zh }) : null,
    ]);
    setCtl(bSkip, 'skip', mode === 'flyover' ? '结束' : '跳过');
    now.textContent = '';
    setOn(card, false);
  });

  /* chapter cards */
  let cardTimer = 0;
  let chapterIdx = -1;
  game.on('transit:chapter', ({ title, subtitle }) => {
    if (!title) return;
    const tl = game.timeline;
    const list = tl?.chapters ?? [];
    const i = list.findIndex((c) => c.title === title);
    chapterIdx = i;
    const no = i >= 0 ? roman(i + 1) : '';
    clear(card);
    append(card, [
      h('div.kicker', null, no ? `Chapter ${no}` : 'On the way', list.length && no ? h('span.tr-of', { text: ` / ${roman(list.length)}` }) : null),
      h('h3.tr-card-title', { text: title }),
      subtitle ? h('p.tr-card-sub', { text: subtitle }) : null,
    ]);
    setOn(card, false);
    void card.offsetWidth;
    setOn(card, true);
    window.clearTimeout(cardTimer);
    cardTimer = window.setTimeout(() => setOn(card, false), 4600);
    clear(now);
    append(now, [no ? h('span.latin', { text: no }) : null, h('span', { text: title })]);
  });

  /* progress + state mirrors */
  let tlRef: SceneTimeline | null = null;
  let lastP = -1;
  let wasPaused = false;
  let wasLinger = false;
  const buildTicks = (tl: SceneTimeline) => {
    clear(ticks);
    for (const c of tl.chapters ?? []) {
      if (c.at <= 0 || c.at >= tl.duration) continue;
      ticks.appendChild(h('i', { style: `left:${((c.at / tl.duration) * 100).toFixed(2)}%` }));
    }
  };
  ui.scope.add(
    game.app.onFrame(() => {
      if (game.mode !== 'transit' && game.mode !== 'flyover') return;
      const tl = game.timeline;
      if (tl !== tlRef) {
        tlRef = tl;
        lastP = -1;
        if (tl) buildTicks(tl);
        setOn(botBar, !!tl, 'has-tl');
      }
      if (!tl) return;
      const p = tl.duration > 0 ? Math.min(1, Math.max(0, tl.position / tl.duration)) : 0;
      if (Math.abs(p - lastP) > 0.0004) {
        lastP = p;
        fill.style.transform = `scaleX(${p.toFixed(4)})`;
      }
      if (tl.paused !== wasPaused) {
        wasPaused = tl.paused;
        setCtl(bPause, tl.paused ? 'play' : 'pause', tl.paused ? '继续' : '暂停', tl.paused);
        layer.classList.toggle('paused', tl.paused);
      }
      if (tl.linger !== wasLinger) {
        wasLinger = tl.linger;
        setCtl(bLinger, 'linger', tl.linger ? '欣赏中' : '自由欣赏', tl.linger);
      }
    }),
  );

  ui.onMode((mode) => {
    const on = mode === 'transit' || mode === 'flyover';
    setOn(layer, on);
    if (on) {
      wasPaused = false;
      wasLinger = false;
      setCtl(bPause, 'pause', '暂停');
      setCtl(bLinger, 'linger', '自由欣赏');
      layer.classList.remove('paused');
      poke();
    } else {
      setOn(card, false);
      tlRef = null;
      void chapterIdx;
    }
  });
}

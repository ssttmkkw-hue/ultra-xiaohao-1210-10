import type { UI } from '../context';
import type { GlobeSceneApi } from '@/game/controller';
import type { DestinationDef } from '@/game/types';
import { h, clear, setOn } from '../dom';
import { icon } from '../icons';
import { cta, iconButton, link } from '../widgets';
import { World } from '@/game/world';
import { flightTime, fmtKm, haversineKm, localTime } from '../util';
import '../styles/globe.css';

interface Label {
  id: string;
  el: HTMLElement;
  btn: HTMLButtonElement;
  w: number;
  h: number;
  x: number;
  y: number;
  op: number;
  side: 1 | -1;
  crowded: boolean;
  priority: number;
  shown: boolean;
  /** distance from the 3D pin's centre to the label edge (the pin has a size) */
  off: number;
}

const HINT_FLAG = 'ui:globe-hint';

/** Globe mode: destination labels that ride the 3D markers, the destination column and a minimal top bar. */
export function mountGlobe(ui: UI) {
  const { game } = ui;
  const store = game.store;

  const layer = ui.layer('globe chrome dims');
  const labelsEl = h('div.glabels');
  const top = h(
    'header.gtop.shadow',
    null,
    h('div.gtop-mark.latin', { text: 'World Roamer' }),
    h(
      'nav.gtop-nav',
      null,
      link('飞越世界', () => { ui.sfx('ui-open'); void game.enterFlyover(); }, { icon: 'plane', cls: 'gtop-fly' }),
      iconButton('journal', '旅行手账', () => ui.openJournal(), 'tip-down'),
      iconButton('settings', '设置', () => ui.openSettings(), 'tip-down'),
    ),
  );
  const foot = h('div.gfoot.shadow');
  const panel = h('aside.gpanel');
  layer.append(h('div.scrim.top'), labelsEl, top, foot, panel);

  /* ───────── labels ───────── */
  const labels = new Map<string, Label>();
  let hovered: string | null = null;
  let frame = 0;

  const buildLabels = () => {
    clear(labelsEl);
    labels.clear();
    const s = store.state;
    const mk = (id: string, name: string, sub: string, state: string, priority: number, off: number, extra?: Node | null) => {
      const btn = h(
        'button.glabel-b',
        { type: 'button', onclick: () => { if (id !== 'home') { ui.sfx('ui-tap'); game.selectDestination(id); } } },
        h('span.glabel-name', { text: name }),
        h('span.glabel-sub', null, extra ?? null, sub),
      );
      const el = h('div.glabel', { 'data-state': state, style: `--off:${off}px` }, btn);
      labelsEl.appendChild(el);
      labels.set(id, { id, el, btn, w: 0, h: 0, x: -9999, y: -9999, op: -1, side: 1, crowded: false, priority, shown: false, off });
    };
    for (const d of World.destinations) {
      const here = s.location.dest === d.id;
      const visited = !!s.visited[d.id];
      const planned = s.plan.next === d.id;
      if (here) mk(d.id, d.name, '你在这里', 'here', 5, 30);
      else if (!d.open) mk(d.id, d.name, '即将开放', 'closed', 1, 14);
      else if (planned) mk(d.id, d.name, s.companion.id ? '旅伴的提议' : '下一站', 'planned', 4, 24);
      else mk(d.id, d.name, d.nameEn, visited ? 'visited' : 'open', visited ? 3 : 2, 24, visited ? icon('check', 'glabel-tick') : null);
    }
    mk('home', s.home.name, s.location.dest ? '出发地' : '出发地 · 你在这里', s.location.dest ? 'home' : 'here', s.location.dest ? 0.5 : 1.5, s.location.dest ? 12 : 28);
    // measure once; names are static while the globe is open
    for (const L of labels.values()) {
      const r = L.btn.getBoundingClientRect();
      L.w = r.width;
      L.h = r.height;
    }
  };

  const overlap = (a: number[], b: number[], m = 5) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
  const rectOf = (L: Label, side: number) => (side > 0 ? [L.x + L.off, L.y - L.h / 2 + 8, L.x + L.off + L.w, L.y + L.h / 2 - 8] : [L.x - L.off - L.w, L.y - L.h / 2 + 8, L.x - L.off, L.y + L.h / 2 - 8]);

  /** greedy de-collision, run a few times a second; hysteresis keeps sides stable */
  const layout = () => {
    const vw = window.innerWidth;
    const order = [...labels.values()].filter((L) => L.shown).sort((a, b) => (b.id === game.selected ? 10 : b.priority) - (a.id === game.selected ? 10 : a.priority));
    const placed: number[][] = [];
    for (const L of order) {
      let ok = false;
      for (const side of [L.side, -L.side] as (1 | -1)[]) {
        const r = rectOf(L, side);
        if (r[0] < 6 || r[2] > vw - 6) continue;
        if (placed.some((p) => overlap(p, r))) continue;
        if (L.side !== side) {
          L.side = side;
          L.el.classList.toggle('left', side < 0);
        }
        placed.push(r);
        ok = true;
        break;
      }
      if (L.crowded === ok) {
        L.crowded = !ok;
        L.el.classList.toggle('crowded', !ok);
      }
    }
  };

  const tick = () => {
    if (game.mode !== 'globe') return;
    const scene = game.app.scenes.current as Partial<GlobeSceneApi> | null;
    const ms = scene?.markers?.();
    if (!ms) return;
    for (const m of ms) {
      const L = labels.get(m.id);
      if (!L) continue;
      const op = m.visible ? Math.min(1, Math.max(0, (m.facing - 0.12) / 0.38)) : 0;
      if (Math.abs(m.x - L.x) > 0.05 || Math.abs(m.y - L.y) > 0.05) {
        L.x = m.x;
        L.y = m.y;
        L.el.style.transform = `translate3d(${m.x.toFixed(1)}px,${m.y.toFixed(1)}px,0)`;
      }
      if (Math.abs(op - L.op) > 0.02 || (op === 0) !== (L.op === 0) || (op === 1) !== (L.op === 1)) {
        L.op = op;
        L.el.style.opacity = op.toFixed(2);
        const shown = op > 0.25;
        if (shown !== L.shown) {
          L.shown = shown;
          L.el.classList.toggle('off', !shown);
        }
      }
    }
    if (frame++ % 10 === 0) layout();
  };
  ui.scope.add(game.app.onFrame(tick));

  game.on('globe:hover', ({ dest }) => {
    if (hovered) labels.get(hovered)?.el.classList.remove('hover');
    hovered = dest;
    if (dest) labels.get(dest)?.el.classList.add('hover');
  });

  /* ───────── destination column ───────── */
  let leaving = false;

  const fact = (label: string, value: string, unit?: string) => h('div.gp-fact', null, h('dt', { text: label }), h('dd.latin', null, value, unit ? h('small', { text: unit }) : null));

  const renderPanel = (d: DestinationDef) => {
    const s = store.state;
    clear(panel);
    const here = s.location.dest === d.id;
    const planned = s.plan.next === d.id;
    const from = World.dest(s.location.dest) ?? s.home;
    const km = haversineKm(from, d);
    const ft = flightTime(km);
    panel.style.setProperty('--accent', d.accent);
    const tags: string[] = [];
    if (here) tags.push('你在这里');
    if (planned) tags.push(s.companion.id ? '旅伴的提议' : '计划中的下一站');
    if (!here && s.visited[d.id]) tags.push('去过');

    const actions = h('div.gp-actions');
    if (!d.open) {
      actions.append(h('div.gp-closed', null, h('span', { text: '尚未开放' }), h('small', { text: '这一站还在筹备中，地图上先为你留着位置。' })));
    } else if (here) {
      actions.append(cta('回到这里', () => leave(() => game.closeGlobe()), { small: World.node(s.location.node)?.name }));
    } else {
      actions.append(
        cta('启程', async () => {
          if (!store.state.companion.chosen) {
            const ok = await ui.chooseCompanion();
            if (!ok) return;
          }
          ui.sfx('ui-open');
          setOn(panel, false);
          void game.travelTo(d.id, 'flight');
        }, { small: `由 ${'name' in from ? from.name : ''} 飞往 ${d.airport.name}` }),
      );
    }

    panel.append(
      h('div.gp-scrim'),
      h(
        'div.gp-body.scroll',
        null,
        h('div.gp-kicker', null, h('span.kicker-zh', { text: d.country }), h('span.kicker', { text: d.countryEn })),
        h('h2.gp-name', null, d.name, h('span.gp-en.latin', { text: d.nameEn })),
        tags.length ? h('div.gp-tags', null, tags.map((t) => h('span', { text: t }))) : null,
        h('i.gp-rule'),
        h('p.gp-tagline', { text: d.tagline }),
        d.open ? h('p.gp-intro', { text: d.intro }) : null,
        planned && s.plan.note ? h('p.gp-note', { text: `「${s.plan.note}」` }) : null,
        h(
          'dl.gp-facts',
          null,
          fact('机场', d.airport.code),
          fact('当地时间', localTime(d.utcOffset)),
          here ? null : fact('距离', fmtKm(km), 'km'),
          here ? null : fact('航程', ft.hh ? `${ft.hh}` : `${ft.mm}`, ft.hh ? (ft.mm ? `h ${ft.mm}m` : 'h') : 'min'),
        ),
        actions,
      ),
      iconButton('close', '关闭', () => game.selectDestination(null), 'gp-close tip-left'),
    );
  };

  const leave = (fn: () => unknown) => {
    if (leaving) return;
    leaving = true;
    ui.sfx('ui-close');
    ui.setBusy(true);
    void Promise.resolve(fn()).finally(() => (leaving = false));
  };

  game.on('globe:select', ({ dest }) => {
    for (const L of labels.values()) L.el.classList.toggle('selected', L.id === dest);
    const d = World.dest(dest);
    ui.root.classList.toggle('globe-selected', !!d);
    if (d) {
      renderPanel(d);
      // restart the entrance
      setOn(panel, false);
      void panel.offsetWidth;
      setOn(panel, true);
      dismissHint();
    } else setOn(panel, false);
  });

  /* ───────── foot: first-time hint, way back ───────── */
  let hintOn = false;
  const dismissHint = () => {
    if (!hintOn) return;
    hintOn = false;
    foot.querySelector('.ghint')?.classList.add('gone');
    game.actions.setFlag(HINT_FLAG, true);
  };
  const renderFoot = () => {
    clear(foot);
    const s = store.state;
    const node = World.node(s.location.node);
    if (node) foot.append(link(`返回 ${node.name}`, () => leave(() => game.closeGlobe()), { icon: 'back', cls: 'gback' }));
    hintOn = !s.flags[HINT_FLAG];
    if (hintOn) foot.append(h('p.ghint', { text: '拖动旋转地球 · 选择一个目的地' }));
  };
  ui.scope.on(window, 'pointerdown', () => game.mode === 'globe' && hintOn && window.setTimeout(dismissHint, 1200), { passive: true });

  const sync = () => {
    const on = game.mode === 'globe';
    if (on) {
      leaving = false;
      buildLabels();
      renderFoot();
      ui.setAccent(null);
    } else {
      setOn(panel, false);
      ui.root.classList.remove('globe-selected');
    }
    setOn(layer, on);
  };
  ui.onMode(sync);
  game.store.on('plan', () => game.mode === 'globe' && buildLabels());
  sync();
}

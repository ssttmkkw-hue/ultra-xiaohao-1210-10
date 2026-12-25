import { Vector3 } from 'three';
import type { UI, OverlayHandle } from '../context';
import type { HotspotKind, NodeDef } from '@/game/types';
import { h, clear, setOn } from '../dom';
import { icon, type IconName } from '../icons';
import { iconButton } from '../widgets';
import { World } from '@/game/world';
import { isNight, todToClock, todWord, WEATHER_WORD } from '../util';
import '../styles/place.css';

const KIND_ICON: Record<HotspotKind, IconName> = { move: 'hsMove', npc: 'hsNpc', look: 'hsLook', activity: 'hsActivity', secret: 'hsSecret' };
const KIND_WORD: Record<HotspotKind, string> = { move: '前往', npc: '交谈', look: '细看', activity: '体验', secret: '发现' };
const VIA_WORD: Record<string, string> = { walk: '步行', train: '列车', road: '公路', ship: '渡船', flight: '航班' };

interface Marker {
  id: string;
  kind: HotspotKind;
  el: HTMLElement;
  x: number;
  y: number;
  on: boolean;
  near: boolean;
  done: boolean;
  left: boolean;
}

/** Place HUD: where you are, a few quiet entries, and markers that live in the scenery. */
export function mountPlace(ui: UI) {
  const { game } = ui;
  const store = game.store;

  const layer = ui.layer('place chrome dims');
  const spots = h('div.hs-layer');

  /* ───────── location block (also opens the scene list) ───────── */
  const locKicker = h('span.loc-kicker.kicker-zh');
  const locName = h('span.loc-name');
  const locTime = h('span.loc-time.latin');
  const locWord = h('span.loc-word');
  const locWeather = h('span.loc-weather');
  const locDay = h('span.loc-day');
  const locNote = h('div.loc-note');
  const loc = h(
    'button.loc.shadow',
    { type: 'button', 'aria-label': '场景', onclick: () => toggleScenes() },
    locKicker,
    h('span.loc-row', null, locName, h('i.loc-more', null, icon('chevD'))),
    h('span.loc-meta', null, locTime, locWord, h('i.sep'), locWeather, h('i.sep'), locDay),
  );
  const scenes = h('div.scenes');

  /* ───────── dock ───────── */
  const dock = h(
    'nav.dock',
    { 'aria-label': '功能' },
    iconButton('globe', '地球', () => { ui.sfx('ui-open'); ui.setBusy(true); void game.openGlobe(); }),
    iconButton('journal', '手账', () => ui.openJournal()),
    iconButton('camera', '拍照', () => ui.takePhoto()),
    iconButton('immersive', '沉浸', () => game.setImmersive(true)),
    iconButton('settings', '设置', () => ui.openSettings()),
  );

  /* ───────── stroll ───────── */
  const bBack = iconButton('chevD', '后退', () => game.place?.stroll?.step(-1), 'stroll-b');
  const bFwd = iconButton('chevU', '前行', () => game.place?.stroll?.step(1), 'stroll-f');
  const stroll = h('div.stroll', null, bBack, h('span.stroll-label', { text: '漫步' }), bFwd);

  /* ───────── off-screen exits ───────── */
  const edgeL = h('button.hs-edge.left', { type: 'button' });
  const edgeR = h('button.hs-edge.right', { type: 'button' });
  let edgeLId = '', edgeRId = '';
  edgeL.addEventListener('click', () => edgeLId && game.focusHotspot(edgeLId));
  edgeR.addEventListener('click', () => edgeRId && game.focusHotspot(edgeRId));

  layer.append(h('div.scrim.top'), h('div.scrim.bottom'), spots, edgeL, edgeR, loc, locNote, scenes, stroll, dock);

  /* ───────── location text ───────── */
  const renderLoc = () => {
    const s = store.state;
    const dest = game.currentDest;
    const node = game.currentNode;
    if (!dest || !node) return;
    locKicker.textContent = dest.country;
    locName.textContent = node.name;
    locTime.textContent = todToClock(s.clock.tod);
    locWord.textContent = todWord(s.clock.tod);
    clear(locWeather);
    const w = s.weather;
    const wi: IconName = w === 'clear' ? (isNight(s.clock.tod) ? 'moon' : 'sun') : w === 'cloudy' ? 'cloudy' : w;
    locWeather.append(icon(wi), node.indoor ? `室内 · ${WEATHER_WORD[w]}` : WEATHER_WORD[w]);
    locDay.textContent = `第 ${s.clock.day} 天`;
    ui.setAccent(dest.accent);
  };
  store.on('time', renderLoc);
  store.on('weather', renderLoc);

  let noteTimer = 0;
  const note = (text: string) => {
    locNote.textContent = text;
    setOn(locNote, true);
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => setOn(locNote, false), 4200);
  };
  ui.stateNote = (text: string) => {
    if (game.mode === 'place' && !ui.overlayOpen) note(text);
    else ui.toast(text, 'state');
  };

  /* ───────── scene list ───────── */
  let scenesOpen = false;
  const scenesHandle: OverlayHandle = { name: 'scenes', light: true, close: () => toggleScenes(false) };
  const routeVia = (from: string, to: NodeDef): { direct: boolean; via?: string; mid?: string } => {
    const direct = World.links(from).find((l) => l.to === to.id);
    if (direct) return { direct: true, via: direct.via };
    for (const l of World.links(from)) if (World.links(l.to).some((m) => m.to === to.id)) return { direct: false, mid: World.node(l.to)?.name };
    return { direct: false };
  };
  const renderScenes = () => {
    clear(scenes);
    const dest = game.currentDest;
    const cur = game.currentNode;
    if (!dest || !cur) return;
    const visited = store.state.visited[dest.id]?.nodes ?? [];
    scenes.append(
      h('div.scenes-head', null, h('span.kicker-zh', { text: `${dest.name} · 场景` }), h('span.kicker', { text: `${dest.nodes.length} scenes` })),
      h(
        'ul',
        null,
        dest.nodes.map((n) => {
          const here = n.id === cur.id;
          const r = here ? null : routeVia(cur.id, n);
          const state = here ? '此刻' : r!.direct ? (VIA_WORD[r!.via ?? 'walk'] ?? '前往') : r!.mid ? `经${r!.mid}` : '未相连';
          return h(
            'li',
            null,
            h(
              'button.scene-item',
              {
                type: 'button',
                class: here ? 'here' : r!.direct ? 'linked' : 'far',
                disabled: here || !r!.direct,
                onclick: () => {
                  toggleScenes(false);
                  ui.sfx('ui-tap');
                  void game.goNode(n.id);
                },
              },
              h('i.scene-dot'),
              h('span.scene-name', null, n.name, h('small.latin', { text: n.nameEn })),
              h('span.scene-state', null, state, !here && r!.direct ? icon('chevR') : null, !here && !visited.includes(n.id) ? h('em', { text: '未去过' }) : null),
            ),
          );
        }),
      ),
    );
  };
  const toggleScenes = (on = !scenesOpen) => {
    if (on === scenesOpen) return;
    scenesOpen = on;
    if (on) {
      renderScenes();
      ui.pushOverlay(scenesHandle);
      ui.sfx('ui-tap');
    } else ui.popOverlay(scenesHandle);
    setOn(scenes, on);
    loc.classList.toggle('open', on);
  };
  ui.scope.on(window, 'pointerdown', (e: PointerEvent) => {
    if (scenesOpen && !scenes.contains(e.target as Node) && !loc.contains(e.target as Node)) toggleScenes(false);
  });

  /* ───────── hotspots ───────── */
  const markers = new Map<string, Marker>();
  let armed: string | null = null;
  let armTimer = 0;
  let px = -9999, py = -9999;
  let mouse = !ui.touch;

  ui.scope.on(window, 'pointermove', (e: PointerEvent) => {
    mouse = e.pointerType === 'mouse';
    if (mouse) { px = e.clientX; py = e.clientY; }
  }, { passive: true });
  ui.scope.on(window, 'pointerdown', (e: PointerEvent) => { mouse = e.pointerType === 'mouse'; }, { passive: true, capture: true });

  const buildMarkers = () => {
    clear(spots);
    markers.clear();
    armed = null;
    const node = game.currentNode;
    if (!node) return;
    for (const d of node.hotspots) {
      const btn = h(
        'button.hs-b',
        { type: 'button', 'aria-label': `${KIND_WORD[d.kind]}：${d.label}` },
        h('span.hs-ring', null, icon(KIND_ICON[d.kind])),
        h('span.hs-label', null, h('small', { text: KIND_WORD[d.kind] }), h('span', { text: d.label })),
      );
      const el = h('div.hs', { 'data-kind': d.kind }, btn);
      const m: Marker = { id: d.id, kind: d.kind, el, x: -9999, y: -9999, on: false, near: false, done: false, left: false };
      btn.addEventListener('click', () => {
        if (!mouse && !m.near) {
          // touch: the first tap names the place, the second goes there
          armed = m.id;
          window.clearTimeout(armTimer);
          armTimer = window.setTimeout(() => (armed = null), 4200);
          ui.sfx('ui-tap', 0.5);
          return;
        }
        armed = null;
        ui.sfx('ui-tap');
        void game.activateHotspot(m.id);
      });
      spots.appendChild(el);
      markers.set(d.id, m);
    }
  };

  const v = new Vector3();
  let frame = 0;
  const tick = () => {
    if (game.mode !== 'place') return;
    const list = game.hotspots();
    const vw = window.innerWidth;
    // touch: the marker nearest the centre of the view names itself
    let centre: string | null = null;
    if (!mouse) {
      let best = 0.3;
      for (const p of list) if (p.onScreen && p.revealed && p.centerDist < best) { best = p.centerDist; centre = p.def.id; }
    }
    for (const p of list) {
      const m = markers.get(p.def.id);
      if (!m) continue;
      const on = p.onScreen && p.revealed;
      if (on !== m.on) { m.on = on; m.el.classList.toggle('on', on); }
      if (!on) continue;
      if (Math.abs(p.x - m.x) > 0.05 || Math.abs(p.y - m.y) > 0.05) {
        m.x = p.x; m.y = p.y;
        m.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
      }
      const near = mouse ? Math.hypot(px - p.x, py - p.y) < (m.near ? 150 : 84) : armed === m.id || (armed === null && centre === m.id);
      if (near !== m.near) { m.near = near; m.el.classList.toggle('near', near); }
      if (p.done !== m.done) { m.done = p.done; m.el.classList.toggle('done', p.done); }
      const left = p.x > vw * 0.7;
      if (left !== m.left) { m.left = left; m.el.classList.toggle('left', left); }
    }
    for (const m of markers.values()) if (m.on && !list.some((p) => p.def.id === m.id)) { m.on = false; m.el.classList.remove('on'); }

    if (frame++ % 6 === 0) updateEdges();
    const st = game.place?.stroll;
    if (st) {
      if (bFwd.disabled !== !st.canForward) bFwd.disabled = !st.canForward;
      if (bBack.disabled !== !st.canBack) bBack.disabled = !st.canBack;
    }
  };
  ui.scope.add(game.app.onFrame(tick));

  /** exits that are behind you or off to the side get a tiny chevron on the matching edge */
  const updateEdges = () => {
    const place = game.place;
    const node = game.currentNode;
    let l: { id: string; label: string; a: number } | null = null;
    let r: { id: string; label: string; a: number } | null = null;
    if (place && node) {
      const cam = place.camera;
      const proj = game.hotspots();
      for (const hs of place.hotspots()) {
        const def = node.hotspots.find((d) => d.id === hs.id);
        if (!def || def.kind !== 'move') continue;
        const p = proj.find((q) => q.def.id === hs.id);
        if (!p || p.onScreen || !p.revealed) continue;
        v.copy(hs.position).applyMatrix4(cam.matrixWorldInverse);
        const a = Math.atan2(v.x, -v.z);
        if (a < 0 && (!l || a > l.a)) l = { id: def.id, label: def.label, a };
        if (a >= 0 && (!r || a < r.a)) r = { id: def.id, label: def.label, a };
      }
    }
    const set = (el: HTMLElement, cur: string, next: typeof l, ic: IconName) => {
      const id = next?.id ?? '';
      if (id !== cur) {
        clear(el);
        if (next) el.append(icon(ic), h('span', { text: next.label }));
        el.setAttribute('aria-label', next ? `转向：${next.label}` : '');
        setOn(el, !!next);
      }
      return id;
    };
    edgeLId = set(edgeL, edgeLId, l, 'chevL');
    edgeRId = set(edgeR, edgeRId, r, 'chevR');
  };

  /* ───────── lifecycle ───────── */
  game.on('place:enter', () => {
    renderLoc();
    buildMarkers();
    setOn(stroll, !!game.place?.stroll);
    ui.setBusy(false);
  });
  // node changes on foot keep `mode === 'place'`: step back while the title card plays
  game.on('title', () => {
    if (game.mode === 'place') ui.setBusy(true);
    toggleScenes(false);
  });
  ui.onMode((mode) => {
    const on = mode === 'place';
    setOn(layer, on);
    if (on) {
      renderLoc();
      if (!markers.size) buildMarkers();
      setOn(stroll, !!game.place?.stroll);
    } else {
      toggleScenes(false);
      clear(spots);
      markers.clear();
      edgeLId = set0(edgeL);
      edgeRId = set0(edgeR);
    }
  });
  const set0 = (el: HTMLElement) => { clear(el); setOn(el, false); return ''; };
}

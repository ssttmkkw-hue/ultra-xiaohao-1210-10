import type { UI } from '../context';
import type { GlobeSceneApi } from '@/game/controller';
import { h, clear, setOn } from '../dom';
import { icon } from '../icons';
import { cta, link } from '../widgets';
import { World } from '@/game/world';
import '../styles/title.css';

/** Title screen: wordmark, one invitation, one quiet call to action. */
export function mountTitle(ui: UI) {
  const { game } = ui;
  const layer = ui.layer('title');
  const scrim = h('div.title-scrim');
  const block = h(
    'div.title-block',
    null,
    h('div.title-kicker.latin', { style: '--d:200ms' }, 'A journey from your room'),
    h('h1.title-word.latin', { 'aria-label': 'World Roamer' }, h('span', { text: 'World' }), ' ', h('span', { text: 'Roamer' })),
    h('div.title-zh', { style: '--d:900ms', text: '世界漫游者' }),
    h('i.title-rule', { style: '--d:1300ms' }),
    h('p.title-invite', { style: '--d:1500ms', text: '坐在房间里，出发去世界。' }),
  );
  const actions = h('div.title-actions');
  const sound = h('div.title-sound', { style: '--d:2700ms' }, icon('headphones'), h('span', { text: '建议佩戴耳机' }));
  const coord = h('div.title-coord.latin', { style: '--d:2700ms' });
  layer.append(scrim, block, actions, sound, coord);

  let leaving = false;

  const render = () => {
    const s = game.store.state;
    const node = World.node(s.location.node);
    const dest = World.dest(s.location.dest);
    const resume = game.store.resumed && !!node && !!dest;
    clear(actions);
    const go = () => {
      if (leaving) return;
      leaving = true;
      setOn(layer, false);
      // must run inside the user gesture: unlocks audio
      void game.begin();
      ui.sfx('ui-open');
    };
    const main = resume ? cta('继续旅程', go, { small: `第 ${s.clock.day} 天 · ${dest!.name} · ${node!.name}` }) : cta('开始旅程', go);
    main.style.setProperty('--d', '1900ms');
    const links = h('div.title-links', { style: '--d:2300ms' });
    links.append(
      link('飞越世界', () => {
        if (leaving) return;
        leaving = true;
        setOn(layer, false);
        ui.sfx('ui-open');
        void game.enterFlyover();
      }),
    );
    if (game.store.resumed && (s.journal.length || s.stamps.length)) links.append(link('旅行手账', () => ui.openJournal()));
    links.append(link('设置', () => ui.openSettings()));
    if (game.store.resumed)
      links.append(
        link(
          '重新开始',
          async () => {
            const ok = await ui.confirm({ title: '重新开始旅程？', text: '手账、护照章与照片都会被清空，此操作无法撤销。', yes: '清空并重新开始', no: '再想想' });
            if (!ok) return;
            await game.store.reset();
            (game.app.scenes.current as Partial<GlobeSceneApi> | null)?.setData?.(game.globeData());
            render();
          },
          { cls: 'faint' },
        ),
      );
    actions.append(main, links);
    const lat = s.home.lat, lon = s.home.lon;
    coord.textContent = `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}  —  ${s.home.nameEn}`;
  };

  const sync = () => {
    const on = game.mode === 'title';
    if (on) {
      leaving = false;
      render();
    }
    setOn(layer, on && !leaving);
  };
  ui.onMode(sync);
  game.store.on('reset', () => game.mode === 'title' && render());
  sync();
}

import type { UI, OverlayHandle } from '../context';
import { h, setOn } from '../dom';
import { link } from '../widgets';
import { COMPANIONS } from '@/game/world';
import { roman } from '../util';
import '../styles/companion.css';

/**
 * First departure: who travels with you. Typographic, no avatars.
 * Resolves true once a choice (including "alone") has been recorded.
 */
export function mountCompanion(ui: UI) {
  const { game } = ui;

  ui.chooseCompanion = () =>
    new Promise<boolean>((resolve) => {
      if (!COMPANIONS.length) {
        game.actions.chooseCompanion(null);
        resolve(true);
        return;
      }
      let done = false;
      const finish = (ok: boolean, id?: string | null) => {
        if (done) return;
        done = true;
        if (ok) game.actions.chooseCompanion(id ?? null);
        ui.sfx(ok ? 'ui-tap' : 'ui-close');
        setOn(el, false);
        ui.popOverlay(handle);
        window.setTimeout(() => el.remove(), 700);
        resolve(ok);
      };
      const words = (label: string, list: string[]) =>
        list.length ? h('p.cmp-words', null, h('span.cmp-words-k', { text: label }), h('span.cmp-words-v', null, list.slice(0, 4).map((w) => h('span', { text: w })))) : null;
      const el = h(
        'div.overlay.cmp',
        { role: 'dialog', 'aria-modal': 'true', 'aria-label': '选择旅伴' },
        h('div.veil'),
        h(
          'div.cmp-body.scroll',
          null,
          h(
            'header.cmp-head',
            null,
            h('div.kicker', { text: 'Travelling companion' }),
            h('h2.cmp-title', { text: '与谁同行' }),
            h('p.cmp-lead', { text: '旅伴会记得你们一起走过的路，也会有自己的想法。当然，也可以一个人上路。' }),
          ),
          h(
            'ol.cmp-list',
            null,
            COMPANIONS.slice(0, 3).map((c, i) =>
              h(
                'li',
                { style: `--d:${300 + i * 140}ms` },
                h(
                  'button.cmp-item',
                  { type: 'button', onclick: () => finish(true, c.id) },
                  h('span.cmp-no.latin', { text: roman(i + 1).toLowerCase() + '.' }),
                  h('span.cmp-name', { text: c.name }),
                  h('span.cmp-sum', { text: c.summary }),
                  words('喜欢', c.likes),
                  words('不太喜欢', c.dislikes),
                  h('span.cmp-go', null, h('i'), '同行'),
                ),
              ),
            ),
          ),
          h('footer.cmp-foot', null, link('独自旅行', () => finish(true, null)), link('再看看地球', () => finish(false), { cls: 'faint' })),
        ),
      );
      const handle: OverlayHandle = { name: 'companion', close: () => finish(false) };
      ui.root.appendChild(el);
      ui.pushOverlay(handle);
      ui.sfx('ui-open');
      requestAnimationFrame(() => setOn(el, true));
    });
}

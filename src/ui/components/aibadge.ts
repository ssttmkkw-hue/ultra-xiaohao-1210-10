import type { UI } from '../context';
import { h } from '../dom';

/**
 * Honest label for the AI layer: 「模拟模式」 when the local scripted director is answering,
 * 「AI 已连接」 when a real model is. Tap / hover explains.
 */
export function aiBadge(ui: UI, cls = ''): HTMLElement {
  const dlg = ui.game.dialogue;
  const text = h('span.aib-text');
  const tip = h('span.aib-tip');
  const el = h('button', { class: `aib ${cls}`.trim(), type: 'button' }, h('i.aib-dot'), text, tip);
  const render = (st: { mode: 'mock' | 'live'; provider: string }) => {
    const live = st.mode === 'live';
    el.dataset.mode = st.mode;
    text.textContent = live ? 'AI 已连接' : '模拟模式';
    tip.textContent = live
      ? `已连接真实 AI${st.provider && st.provider !== 'none' ? `（${st.provider}）` : ''}。人物与故事为虚构，带「实」标记的内容为真实知识。`
      : '当前为本地模拟导演，未连接真实 AI。对话来自预先写好的脚本与规则。';
    el.setAttribute('aria-label', `${text.textContent}：${tip.textContent}`);
  };
  render(dlg?.status ?? { mode: 'mock', provider: 'none' });
  ui.scope.add(dlg?.on('status', render));
  let timer = 0;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    el.classList.toggle('open');
    window.clearTimeout(timer);
    if (el.classList.contains('open')) timer = window.setTimeout(() => el.classList.remove('open'), 5200);
  });
  el.addEventListener('blur', () => el.classList.remove('open'));
  return el;
}

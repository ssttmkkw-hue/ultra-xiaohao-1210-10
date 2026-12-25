import type { OverlayHandle, UI } from '../context';
import { h, setOn, type Child } from '../dom';
import { saveFile } from '../postcard';
import type { Settings } from '@/game/types';
import { voiceSupported } from '../voice';
import { iconButton, link } from '../widgets';
import '../styles/settings.css';

export function openSettings(ui: UI) {
  if (ui.hasOverlay('settings')) return;
  const { store, actions } = ui.game;
  const s = () => store.state.settings;
  const row = (label: string, control: Child, note?: string) => h('div.set-row', null, h('div.set-label', null, label, note ? h('small', { text: note }) : null), h('div.set-ctl', null, control));

  const slider = (key: keyof Settings['volume'], label: string) => {
    const input = h('input.set-range', { type: 'range', min: '0', max: '100', value: String(Math.round(s().volume[key] * 100)), 'aria-label': label });
    const paint = () => input.style.setProperty('--v', `${input.value}%`);
    input.addEventListener('input', () => { paint(); actions.updateSettings({ volume: { ...s().volume, [key]: Number(input.value) / 100 } }); });
    paint();
    return row(label, input);
  };
  const choice = <T extends string | number>(label: string, get: () => T, opts: [T, string][], set: (v: T) => void, note?: string) => {
    const box = h('div.set-choice', { role: 'radiogroup', 'aria-label': label });
    const paint = () => box.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('on', opts[i][0] === get()); b.setAttribute('aria-checked', String(opts[i][0] === get())); });
    for (const [v, t] of opts) box.appendChild(h('button', { type: 'button', role: 'radio', onclick: () => { set(v); paint(); ui.sfx('ui-tap', 0.5); } }, t));
    paint();
    return row(label, box, note);
  };
  const onOff = (label: string, key: 'voiceGuide' | 'companionChatter' | 'reducedMotion', note?: string) =>
    choice(label, () => (s()[key] ? 1 : 0), [[0, '关'], [1, '开']], (v) => actions.updateSettings({ [key]: v === 1 }), note);

  const name = h('input.field', { type: 'text', maxlength: '16', value: store.state.playerName, placeholder: '署在明信片上', autocomplete: 'off', 'aria-label': '你的名字' });
  name.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') close(); });
  name.addEventListener('input', () => store.update('name', (st) => { st.playerName = name.value.trim(); }));

  const el = h('div.overlay.set', { role: 'dialog', 'aria-modal': 'true', 'aria-label': '设置' },
    h('div.veil', { onclick: () => close() }),
    h('div.set-sheet.scroll', null,
      h('div.set-head', null, h('h2', { text: '设置' }), iconButton('close', '关闭', () => close())),
      h('section', null, h('h3', { text: '声音' }), slider('master', '总音量'), slider('music', '音乐'), slider('ambience', '环境声'), slider('sfx', '音效'), slider('voice', '语音导览'),
        voiceSupported() ? onOff('朗读实景介绍', 'voiceGuide', '用设备自带的中文语音，只读真实知识') : null),
      h('section', null, h('h3', { text: '旅途' }),
        choice('交通时长', () => s().rideLength, [[0.6, '短'], [1, '标准'], [1.6, '长']], (v) => actions.updateSettings({ rideLength: v }), '每段路都可以随时跳过或停留'),
        onOff('旅伴主动说话', 'companionChatter'), row('你的名字', name)),
      h('section', null, h('h3', { text: '画面' }),
        choice('画质', () => s().quality, [['auto', '自动'], ['low', '流畅'], ['medium', '均衡'], ['high', '精细']], (v) => actions.updateSettings({ quality: v })),
        onOff('减少动态效果', 'reducedMotion')),
      h('section', null, h('h3', { text: '存档' }),
        h('p.set-note', { text: '旅程自动保存在这台设备的浏览器里，不会上传。清除浏览器数据会一并清除存档。' }),
        h('div.set-links', null,
          link('导出文字存档', () => void saveFile(new Blob([store.exportSave()], { type: 'application/json' }), 'world-roamer-save.json', false), { icon: 'download' }),
          link('重新开始', async () => {
            if (!(await ui.confirm({ title: '重新开始旅程？', text: '印章、照片、手账和旅伴的记忆都会清空，无法恢复。', yes: '全部清空', no: '保留' }))) return;
            await store.reset();
            location.reload();
          }, { icon: 'trash' }))),
    ));
  const handle: OverlayHandle = { name: 'settings', close };
  function close() {
    setOn(el, false);
    ui.popOverlay(handle);
    ui.sfx('ui-close');
    window.setTimeout(() => el.remove(), 650);
  }
  ui.root.appendChild(el);
  ui.pushOverlay(handle);
  ui.sfx('ui-open');
  requestAnimationFrame(() => setOn(el, true));
}

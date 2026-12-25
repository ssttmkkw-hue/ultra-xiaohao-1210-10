import type { OverlayHandle, UI } from '../context';
import { clear, h, setOn } from '../dom';
import { makePostcard, NO_DOWNLOAD, saveFile, toBlob } from '../postcard';
import { isWeChat } from '../util';
import { cta, iconButton, link } from '../widgets';
import '../styles/photo.css';

type Format = 'full' | 'square' | 'tall';
const FORMATS: [Format, string][] = [['full', '原幅'], ['square', '方形'], ['tall', '竖幅']];
let last: Format = 'full';

/** A quiet viewfinder over the living scene, then a postcard to caption, keep and send. */
export function takePhoto(ui: UI) {
  if (ui.hasOverlay('photo')) return;
  const frame = h('div.cam-frame', null, h('i.tl'), h('i.tr'), h('i.bl'), h('i.br'));
  const picks = h('div.cam-formats');
  const shutter = h('button.cam-shutter', { type: 'button', 'aria-label': '按下快门', onclick: () => void shoot() }, h('i'));
  const finder = h('div.cam-finder', null, frame, h('div.cam-bar', null, picks, shutter, iconButton('close', '收起相机', () => close(), 'cam-close')));
  const proof = h('div.cam-proof.scroll');
  const el = h('div.overlay.cam', { role: 'dialog', 'aria-label': '相机' }, finder, proof);
  const handle: OverlayHandle = { name: 'photo', close };
  let busy = false;

  const rect = () => {
    const W = innerWidth, H = innerHeight;
    if (last === 'full') return { x: 0, y: 0, w: W, h: H };
    const bar = 132, ratio = last === 'square' ? 1 : 4 / 5;
    const hh = Math.min(H - bar - 24, (W - 36) / ratio), w = hh * ratio;
    return { x: (W - w) / 2, y: Math.max(20, (H - bar - hh) / 2), w, h: hh };
  };
  const layout = () => {
    const r = rect(), inset = last === 'full' ? 18 : 0;
    frame.style.cssText = `left:${r.x + inset}px;top:${r.y + inset}px;width:${r.w - inset * 2}px;height:${r.h - inset * 2}px`;
    finder.classList.toggle('masked', last !== 'full');
    clear(picks);
    for (const [id, name] of FORMATS) picks.appendChild(h('button', { type: 'button', class: id === last ? 'on' : '', 'aria-pressed': String(id === last), onclick: () => { last = id; layout(); } }, name));
  };

  async function shoot() {
    if (busy) return;
    busy = true;
    const full = await ui.game.capture();
    ui.flash();
    ui.sfx('shutter');
    const r = rect(), k = full.width / innerWidth;
    const pic = document.createElement('canvas');
    pic.width = Math.round(r.w * k);
    pic.height = Math.round(r.h * k);
    pic.getContext('2d')!.drawImage(full, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, pic.width, pic.height);
    const s = ui.game.store.state, inPlace = ui.mode === 'place';
    const meta = { id: '', dest: inPlace ? s.location.dest : null, node: inPlace ? s.location.node : null, context: inPlace ? 'place' : ui.mode === 'flyover' ? 'flyover' : ui.mode === 'transit' ? (ui.game.app.scenes.currentId ?? 'transit') : ui.mode, at: Date.now(), tod: s.clock.tod, weather: s.weather, caption: '' };
    const tl = ui.game.timeline, wasPaused = tl?.paused;
    if (tl) tl.paused = true;

    const holder = h('div.cam-card');
    const img = h('img', { alt: '明信片' });
    holder.appendChild(img);
    let url = '';
    let card: HTMLCanvasElement;
    const render = async () => {
      card = await makePostcard(pic, meta, s.playerName);
      const b = await toBlob(card, 0.9);
      if (url) URL.revokeObjectURL(url);
      img.src = url = URL.createObjectURL(b);
    };
    await render();
    let timer = 0;
    const input = h('input.field', { type: 'text', maxlength: '28', placeholder: '写一句话', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': '明信片上的话' });
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') handle.close(); });
    input.addEventListener('input', () => { meta.caption = input.value.trim(); window.clearTimeout(timer); timer = window.setTimeout(() => void render(), 350); });
    const done = () => {
      if (tl) tl.paused = !!wasPaused;
      window.setTimeout(() => url && URL.revokeObjectURL(url), 1500);
    };
    let kept = false;
    const keep = async () => {
      if (kept) return;
      kept = true;
      await ui.game.savePhoto(pic, meta.caption);
    };
    const tip = isWeChat() ? h('p.cam-tip', { text: '长按图片可以保存或转发' }) : null;
    clear(proof);
    proof.append(
      h('div.cam-proof-in', null, holder, h('div.cam-side', null, input, tip,
        cta('收进手账', async () => { await keep(); ui.toast('照片已收进手账', 'state'); done(); close(); }, { arrow: false }),
        h('div.cam-links', null,
          link('导出明信片', async () => {
            window.clearTimeout(timer);
            await render();
            await keep();
            const r2 = await saveFile(await toBlob(card), `world-roamer-${Date.now().toString(36)}.jpg`, ui.touch);
            if (r2 !== 'cancelled') ui.toast(r2 === 'unavailable' ? NO_DOWNLOAD : r2 === 'shared' ? '已寄出' : '明信片已导出', 'state');
          }, { icon: 'download' }),
          link('重拍', () => { done(); el.classList.remove('proofing'); handle.close = close; busy = false; }, { icon: 'back' }),
        ),
      )),
    );
    handle.close = () => { done(); close(); };
    el.classList.add('proofing');
  }

  function close() {
    window.removeEventListener('resize', layout);
    setOn(el, false);
    ui.popOverlay(handle);
    window.setTimeout(() => el.remove(), 650);
  }
  window.addEventListener('resize', layout);
  layout();
  ui.root.appendChild(el);
  ui.pushOverlay(handle);
  requestAnimationFrame(() => setOn(el, true));
}

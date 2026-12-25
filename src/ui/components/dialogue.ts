import type { UI, OverlayHandle } from '../context';
import type { DialogueLine, DialogueOption } from '@/game/dialogue';
import { h, clear, setOn } from '../dom';
import { icon, type IconName } from '../icons';
import { iconButton, seal } from '../widgets';
import { World } from '@/game/world';
import { fmtDate } from '../util';
import { aiBadge } from './aibadge';
import '../styles/dialogue.css';

const OPT_ICON: Record<string, IconName> = { ask: 'optAsk', go: 'optGo', do: 'optDo', leave: 'optLeave', plan: 'optPlan', wait: 'optWait' };

/** Types text in quickly while reserving its final layout; `finish()` completes at once. */
function typeText(el: HTMLElement, text: string, instant: boolean) {
  const shown = document.createTextNode(instant ? text : '');
  const rest = h('span.rest', { text: instant ? '' : text });
  el.append(shown, rest);
  let raf = 0;
  let done = instant;
  const t0 = performance.now();
  const cps = text.length > 80 ? 70 : 46;
  const step = () => {
    const n = Math.min(text.length, Math.floor(((performance.now() - t0) / 1000) * cps) + 1);
    shown.data = text.slice(0, n);
    rest.textContent = text.slice(n);
    if (n < text.length) raf = requestAnimationFrame(step);
    else done = true;
  };
  if (!instant) raf = requestAnimationFrame(step);
  return {
    get done() {
      return done;
    },
    finish() {
      cancelAnimationFrame(raf);
      shown.data = text;
      rest.textContent = '';
      done = true;
    },
    duration: instant ? 0 : (text.length / cps) * 1000,
  };
}

/**
 * The AI layer, kept light: subtitles, understated choices, a pen-line of free input,
 * an honest status badge, and letters that arrive later.
 */
export function mountDialogue(ui: UI) {
  const { game } = ui;
  const dlg = game.dialogue;
  const store = game.store;

  const layer = ui.layer('dlg chrome dims');
  const capSlot = h('div.cap-slot');
  const ambient = h('div.sub-ambient');
  const sub = h('div.sub');
  const think = h('div.sub-think', { 'aria-label': '正在思考' }, h('i'), h('i'), h('i'));
  const opts = h('div.opts');
  const lower = h('div.lower', null, capSlot, ambient, sub, think, opts);
  ui.lowerSlot = capSlot;

  /* ───────── subtitles ───────── */
  const log: DialogueLine[] = [];
  let typing: ReturnType<typeof typeText> | null = null;
  let hideTimer = 0;
  let ambientTimer = 0;

  const whoEl = (l: DialogueLine) =>
    l.speaker.kind === 'narrator' ? null : h('div.sub-who', null, h('span', { text: l.speaker.kind === 'player' ? '你' : l.speaker.name }), l.speaker.role ? h('small', { text: l.speaker.role }) : null);

  const scheduleHide = (ms: number) => {
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      if (dlg.target) return;
      sub.classList.add('fade');
      window.setTimeout(() => sub.classList.contains('fade') && clear(sub), 900);
    }, ms);
  };

  const showLine = (l: DialogueLine) => {
    window.clearTimeout(hideTimer);
    sub.classList.remove('fade');
    typing?.finish();
    // the line before stays as a dim echo while a conversation is running
    const prev = sub.querySelector('.sub-line:not(.prev)');
    sub.querySelectorAll('.sub-line.prev').forEach((n) => n.remove());
    if (prev) {
      if (dlg.target || prev.classList.contains('k-player')) prev.classList.add('prev');
      else prev.remove();
    }
    const text = h('p.sub-text');
    const el = h('div.sub-line', { class: `k-${l.speaker.kind}` }, whoEl(l), text);
    const instant = ui.reduced || l.speaker.kind === 'player';
    typing = typeText(text, l.text, instant);
    if (l.factual) text.append(seal());
    sub.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    if (!dlg.target) scheduleHide(typing.duration + Math.max(6000, l.text.length * 170));
  };

  const showAmbient = (l: DialogueLine) => {
    clear(ambient);
    const el = h('p.sub-amb', null, h('span', { text: l.text }), l.factual ? seal() : null, l.speaker.kind !== 'narrator' ? h('small', { text: `—— ${l.speaker.name}` }) : null);
    ambient.appendChild(el);
    requestAnimationFrame(() => el.classList.add('in'));
    window.clearTimeout(ambientTimer);
    ambientTimer = window.setTimeout(() => {
      el.classList.remove('in');
      window.setTimeout(() => el.remove(), 1200);
    }, Math.max(5200, l.text.length * 190));
  };

  ui.scope.add(
    dlg.on('line', (l) => {
      log.push(l);
      if (log.length > 80) log.shift();
      if (histOpen) renderHist();
      histBtn.classList.toggle('has', log.length > 0);
      if (l.ambient) showAmbient(l);
      else showLine(l);
    }),
  );
  sub.addEventListener('click', () => {
    if (typing && !typing.done) typing.finish();
    else if (!dlg.target) scheduleHide(0);
  });

  ui.scope.add(dlg.on('thinking', (on) => setOn(think, on)));

  /* ───────── options ───────── */
  let currentOpts: DialogueOption[] = [];
  const renderOpts = () => {
    clear(opts);
    const list = [...currentOpts];
    const inTalk = !!dlg.target;
    for (const o of list) {
      opts.appendChild(
        h('button.opt', { type: 'button', class: o.kind === 'leave' ? 'leave' : '', onclick: () => { ui.sfx('ui-tap'); clear(opts); void dlg.choose(o); } }, icon(OPT_ICON[o.kind ?? 'ask'] ?? 'optAsk'), h('span', { text: o.label })),
      );
    }
    if (inTalk && !list.some((o) => o.kind === 'leave')) {
      opts.appendChild(h('button.opt.leave', { type: 'button', onclick: () => { ui.sfx('ui-close'); dlg.leave(); } }, icon('optLeave'), h('span', { text: '告辞' })));
    }
    setOn(opts, opts.childElementCount > 0);
  };
  ui.scope.add(dlg.on('options', (list) => { currentOpts = list ?? []; renderOpts(); }));
  ui.scope.add(
    dlg.on('target', (t) => {
      layer.classList.toggle('talking', !!t);
      openLabel.textContent = t ? `对${t.name}说点什么……` : '想做点什么？';
      input.placeholder = t ? `对${t.name}说……` : '想做点什么？';
      if (!t) {
        currentOpts = [];
        scheduleHide(5200);
      }
      renderOpts();
    }),
  );
  ui.scope.add(dlg.on('effect', (e) => e.text && ui.stateNote(e.text)));

  /* ───────── free input ───────── */
  const openLabel = h('span.inbar-ph', { text: '想做点什么？' });
  const openBtn = h('button.inbar-open', { type: 'button', 'aria-label': '输入想做的事', onclick: () => open() }, icon('pen'), openLabel);
  const input = h('input.inbar-input', { type: 'text', placeholder: '想做点什么？', maxlength: '120', enterkeyhint: 'send', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': '想做点什么' }) as HTMLInputElement;
  const sendBtn = iconButton('arrowR', '发送', () => send(), 'inbar-send');
  const form = h('form.inbar-form', { onsubmit: (e: Event) => { e.preventDefault(); send(); } }, input, sendBtn);
  const histBtn = iconButton('lines', '对话记录', () => toggleHist(), 'inbar-hist');
  const sugg = h('div.inbar-sugg');
  const inbar = h('div.inbar.shadow', null, sugg, h('div.inbar-row', null, openBtn, form, histBtn, aiBadge(ui)));
  const hist = h('div.hist.scroll');

  const suggestions = (): string[] => {
    const s = store.state;
    const mate = s.companion.id ? '和旅伴商量下一站' : '下一站去哪里好';
    if (dlg.target) return ['这里有什么故事', '附近有什么值得去的', '谢谢，我再走走'];
    if (game.mode === 'globe') return ['推荐一个适合现在去的地方', '我想看极光', mate];
    if (game.mode === 'transit' || game.mode === 'flyover') return ['窗外是什么地方', '还有多久到', s.companion.id ? '和旅伴聊聊' : '到了之后先去哪里'];
    const byDest: Record<string, string[]> = {
      switzerland: ['找一家能看到雪山的咖啡馆', '在这里待到日落'],
      kyoto: ['找个地方喝茶听雨', '等灯笼亮起来'],
      iceland: ['去等一场极光', '在这里待到天黑'],
      paris: ['找个露天座喝杯咖啡', '等铁塔亮灯'],
      venice: ['坐一程贡多拉', '等水边的灯亮起来'],
    };
    return [...(byDest[s.location.dest ?? ''] ?? ['四处走走', '在这里待到日落']), mate];
  };
  const renderSugg = () => {
    clear(sugg);
    if (input.value.trim()) return;
    for (const t of suggestions()) {
      sugg.appendChild(h('button.sugg', { type: 'button', onpointerdown: (e: Event) => e.preventDefault(), onclick: () => { input.value = t; send(); } }, t));
    }
  };

  let isOpen = false;
  const open = () => {
    if (game.mode === 'title' || game.mode === 'boot') return;
    if (!isOpen) {
      isOpen = true;
      inbar.classList.add('open');
      ui.root.classList.add('input-open');
      renderSugg();
      ui.sfx('ui-tap', 0.5);
    }
    input.focus({ preventScroll: true });
    syncKeyboard();
  };
  const close = () => {
    if (!isOpen) return;
    isOpen = false;
    inbar.classList.remove('open');
    ui.root.classList.remove('input-open');
    input.blur();
    ui.root.style.setProperty('--kb', '0px');
  };
  ui.focusInput = open;
  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    renderSugg();
    ui.sfx('ui-tap');
    void dlg.say(text.slice(0, 120));
    if (ui.touch) close();
  };
  input.addEventListener('input', renderSugg);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  input.addEventListener('blur', () => window.setTimeout(() => { if (document.activeElement !== input && !input.value.trim()) close(); }, 180));

  // keep the line above the on-screen keyboard
  const vv = window.visualViewport;
  const syncKeyboard = () => {
    if (!vv || !isOpen) return;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    ui.root.style.setProperty('--kb', `${Math.round(kb)}px`);
  };
  if (vv) {
    ui.scope.on(vv, 'resize', syncKeyboard);
    ui.scope.on(vv, 'scroll', syncKeyboard);
  }

  /* ───────── history ───────── */
  let histOpen = false;
  const histHandle: OverlayHandle = { name: 'history', light: true, close: () => toggleHist(false) };
  const renderHist = () => {
    clear(hist);
    if (!log.length) hist.append(h('p.hist-empty', { text: '还没有对话。' }));
    for (const l of log) {
      hist.appendChild(
        h('div.hist-line', { class: `k-${l.speaker.kind}${l.ambient ? ' amb' : ''}` }, h('span.hist-who', { text: l.speaker.kind === 'player' ? '你' : l.speaker.kind === 'narrator' ? '旁白' : l.speaker.name }), h('p', null, l.text, l.factual ? seal() : null)),
      );
    }
    hist.scrollTop = hist.scrollHeight;
  };
  const toggleHist = (on = !histOpen) => {
    if (on === histOpen) return;
    histOpen = on;
    if (on) {
      renderHist();
      ui.pushOverlay(histHandle);
      ui.sfx('ui-tap');
    } else ui.popOverlay(histHandle);
    setOn(hist, on);
    histBtn.classList.toggle('is-active', on);
    if (on) requestAnimationFrame(() => (hist.scrollTop = hist.scrollHeight));
  };
  ui.scope.on(window, 'pointerdown', (e: PointerEvent) => {
    if (histOpen && !hist.contains(e.target as Node) && !histBtn.contains(e.target as Node)) toggleHist(false);
  });

  /* ───────── inbox ───────── */
  const inboxBtn = h('button.inbox-note.shadow', { type: 'button', onclick: () => openLetter() }, icon('mail'), h('span'));
  const renderInbox = (announce = false) => {
    const unread = store.state.events.inbox.filter((m) => !m.read && World.npc(m.from));
    inboxBtn.querySelector('span')!.textContent = unread.length > 1 ? `收到 ${unread.length} 封来信` : '收到一条来信';
    setOn(inboxBtn, unread.length > 0);
    if (announce && unread.length) ui.sfx('notify');
  };
  store.on('inbox', () => renderInbox(true));
  store.on('reset', () => renderInbox());
  const openLetter = () => {
    const msg = store.state.events.inbox.find((m) => !m.read && World.npc(m.from));
    if (!msg) return renderInbox();
    const npc = World.npc(msg.from)!;
    const dest = World.dest(npc.destination);
    const closeLetter = () => {
      setOn(el, false);
      ui.popOverlay(handle);
      ui.sfx('ui-close');
      window.setTimeout(() => el.remove(), 700);
      game.actions.readInbox(msg.id);
      renderInbox();
    };
    const el = h(
      'div.overlay.letter',
      { role: 'dialog', 'aria-modal': 'true' },
      h('div.veil', { onclick: () => closeLetter() }),
      h(
        'article.letter-paper',
        null,
        h('div.letter-kicker.latin', { text: 'A letter' }),
        h('h3.letter-from', null, npc.name, h('small', { text: npc.role })),
        h('p.letter-text', { text: msg.text }),
        h('div.letter-foot', null, h('span', { text: dest ? `寄自 ${dest.name}` : '' }), h('span.latin', { text: fmtDate(msg.at) })),
        h('span.letter-tag', { text: '故事' }),
        iconButton('close', '收起', () => closeLetter(), 'letter-close'),
      ),
    );
    const handle: OverlayHandle = { name: 'letter', close: closeLetter };
    ui.root.appendChild(el);
    ui.pushOverlay(handle);
    ui.sfx('page-turn');
    requestAnimationFrame(() => setOn(el, true));
  };

  layer.append(lower, hist, inbar, inboxBtn);

  const sync = () => {
    const m = game.mode;
    const on = m === 'place' || m === 'globe' || m === 'transit' || m === 'flyover';
    setOn(layer, on);
    if (!on) close();
    else if (isOpen) renderSugg();
    renderInbox();
  };
  ui.onMode((mode, prev) => {
    // lines belong to the place they were said in
    if (mode !== prev && (prev === 'place' || mode === 'title')) {
      clear(sub);
      clear(ambient);
    }
    toggleHist(false);
    sync();
  });
  sync();
}

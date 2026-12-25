import type { UI } from './context';
import { World } from '@/game/world';

/**
 * Optional spoken guide: real-world notes only, read with the browser's own Chinese voice.
 * No external service; silently absent where the browser has no speech synthesis.
 */
export const voiceSupported = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

export function mountVoice(ui: UI) {
  if (!voiceSupported()) return;
  const set = () => ui.game.store.state.settings;
  const speak = (text: string) => {
    const s = set();
    const vol = s.volume.voice * s.volume.master;
    if (!s.voiceGuide || !text || vol <= 0.01) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.92;
    u.volume = Math.min(1, vol);
    const v = speechSynthesis.getVoices().find((x) => /^zh[-_]?(CN|Hans)/i.test(x.lang)) ?? speechSynthesis.getVoices().find((x) => /^zh/i.test(x.lang));
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  };
  ui.game.on('caption', (c) => c.factual && speak(c.text));
  ui.game.on('activity', ({ id }) => speak(World.activity(id)?.fact ?? ''));
  ui.game.on('place:enter', ({ dest, arrival }) => arrival && window.setTimeout(() => ui.mode === 'place' && speak(dest.intro), 5200));
  ui.onMode(() => speechSynthesis.cancel());
  ui.game.store.on('settings', () => !set().voiceGuide && speechSynthesis.cancel());
}

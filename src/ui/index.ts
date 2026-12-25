import type { GameController } from '@/game/controller';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import './styles/tokens.css';
import './styles/base.css';
import { UI } from './context';
import { mountSystem } from './components/system';
import { mountTitle } from './components/title';
import { mountGlobe } from './components/globe';
import { mountCompanion } from './components/companion';
import { mountTransit } from './components/transit';
import { mountPlace } from './components/place';
import { mountDialogue } from './components/dialogue';
import { mountCards } from './components/cards';
import { mountVoice } from './voice';

/**
 * Mounts the DOM interface over the canvas. The UI talks to `game` only.
 *
 * Layers (bottom → top): mode chrome (title / globe / transit / place) · lower third
 * (captions + subtitles) · cards · overlays (journal, photo, settings…) · system.
 * Heavy overlays are separate chunks, loaded the first time they are opened.
 */
export function mountUI(game: GameController) {
  const root = document.getElementById('ui')!;
  root.classList.add('wr');
  const ui = new UI(game, root);

  mountTitle(ui);
  mountGlobe(ui);
  mountTransit(ui);
  mountPlace(ui);
  mountDialogue(ui);
  mountCards(ui);
  mountCompanion(ui);
  mountSystem(ui);
  mountVoice(ui);

  /* lazily loaded overlays */
  let journalBusy = false;
  ui.openJournal = (section) => {
    if (journalBusy || game.mode === 'boot') return;
    journalBusy = true;
    void import('./journal')
      .then((m) => m.openJournal(ui, section))
      .finally(() => (journalBusy = false));
  };
  ui.openSettings = () => void import('./components/settings').then((m) => m.openSettings(ui));
  ui.takePhoto = () => void import('./components/photo').then((m) => m.takePhoto(ui));
  game.openCamera = () => ui.takePhoto();

  /* keyboard (desktop) */
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (e.key === 'Escape') {
      if (ui.closeTop()) return e.preventDefault();
      if (game.immersive) return game.setImmersive(false);
      if (typing) (t as HTMLElement).blur();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const inWorld = game.mode === 'place' || game.mode === 'globe' || game.mode === 'transit' || game.mode === 'flyover';
    switch (e.code) {
      case 'KeyJ':
        if (ui.hasOverlay('journal')) ui.closeTop();
        else if (!ui.overlayOpen && game.mode !== 'boot') ui.openJournal();
        break;
      case 'KeyP':
        if (!ui.overlayOpen && inWorld && game.mode !== 'globe') ui.takePhoto();
        break;
      case 'KeyH':
        if (!ui.overlayOpen && inWorld) game.setImmersive(!game.immersive);
        break;
      case 'Space': {
        const tl = game.timeline;
        if (tl && !ui.overlayOpen) {
          tl.paused = !tl.paused;
          e.preventDefault();
        }
        break;
      }
      case 'Enter':
      case 'NumpadEnter':
        if (!ui.overlayOpen && inWorld && !game.immersive) {
          e.preventDefault();
          ui.focusInput();
        }
        break;
    }
  });

  // warm the display fonts so the first title frame is not a fallback face
  void Promise.all([
    document.fonts.load('500 40px "Cormorant Garamond"'),
    document.fonts.load('italic 400 16px "Cormorant Garamond"'),
    document.fonts.load('400 16px "Cormorant Garamond"'),
    document.fonts.load('italic 600 16px "Cormorant Garamond"'),
  ]).catch(() => {});

  // keep the page from zooming / rubber-banding under the UI
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  root.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA' && t.tagName !== 'IMG') e.preventDefault();
  });

  (window as any).__wr.ui = ui;
  return ui;
}

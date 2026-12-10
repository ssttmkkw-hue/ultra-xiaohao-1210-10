import type { App } from '@/core/app';
import { GameController } from './controller';
import { createDialogue } from '@/ai';
import { mountUI } from '@/ui';

/** Game entry: wires controller, AI dialogue and UI, then opens the title screen. */
export async function startGame(app: App) {
  const game = new GameController(app);
  game.dialogue = createDialogue({ store: game.store, actions: game.actions, host: game });
  (window as any).__wr.game = game;
  void app.initAudio().then(() => {
    // re-apply volumes on the real engine
    game.actions.updateSettings({});
  });
  mountUI(game);
  await game.start();
  (window as any).__wr.ready = true;
}

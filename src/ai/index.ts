import { Emitter } from '@/core/events';
import type { Dialogue, DialogueEvents, DirectorHost } from '@/game/dialogue';
import type { GameActions } from '@/game/actions';
import type { Store } from '@/game/store';

export interface DialogueDeps {
  store: Store;
  actions: GameActions;
  host: DirectorHost;
}

/** Placeholder dialogue — replaced by the AI director module. */
class NullDialogue extends Emitter<DialogueEvents> implements Dialogue {
  status = { mode: 'mock' as const, provider: 'none' };
  target = null;
  history = [];
  async say() {}
  async talkTo() {}
  async choose() {}
  leave() {}
  notify() {}
  update() {}
}

export function createDialogue(_deps: DialogueDeps): Dialogue {
  return new NullDialogue();
}

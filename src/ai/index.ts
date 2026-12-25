import type { Dialogue, DirectorHost } from '@/game/dialogue';
import type { GameActions } from '@/game/actions';
import type { Store } from '@/game/store';
import { Director } from './director';

export interface DialogueDeps {
  store: Store;
  actions: GameActions;
  host: DirectorHost;
}

/** Starts with the simulated director; switches to the live model when our server reports one. */
export function createDialogue(deps: DialogueDeps): Dialogue {
  return new Director(deps);
}

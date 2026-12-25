import type { Emitter } from '@/core/events';
import type { TransportMode } from './types';

/**
 * Dialogue / AI-director contract between the UI (consumer) and the AI module (implementation).
 * The UI never talks to a model directly; it calls these methods and renders the events.
 */

export interface Speaker {
  /** npc id, companion id, 'narrator' or 'player' */
  id: string;
  kind: 'npc' | 'companion' | 'narrator' | 'player';
  name: string;
  role?: string;
}

export interface DialogueLine {
  id: string;
  speaker: Speaker;
  text: string;
  /** real-world knowledge (UI shows a small 「实」 mark). Unmarked character speech is fiction. */
  factual?: boolean;
  /** unprompted remark (companion musing, overheard line): render as a light caption, not a conversation */
  ambient?: boolean;
  at: number;
}

export interface DialogueOption {
  id: string;
  /** short label, e.g. 「问问这里的故事」 */
  label: string;
  /** hint icon for the UI */
  kind?: 'ask' | 'go' | 'do' | 'leave' | 'plan' | 'wait';
}

/** A visible consequence of a turn, e.g. 「时间来到傍晚」「已记入旅行手账」 */
export interface DialogueEffect {
  kind: 'time' | 'weather' | 'move' | 'journal' | 'plan' | 'bond' | 'collect' | 'event' | 'memory';
  text: string;
}

export interface DialogueEvents extends Record<string, unknown> {
  line: DialogueLine;
  /** replaces the current option set ([] clears) */
  options: DialogueOption[];
  thinking: boolean;
  /** who the player is in conversation with (null = nobody; free input goes to the "world") */
  target: Speaker | null;
  effect: DialogueEffect;
  /** adapter status changed */
  status: { mode: 'mock' | 'live'; provider: string };
}

/** Things happening in the world that the director may react to (companion remarks, encounters...). */
export type WorldEvent =
  | { type: 'depart'; to: string; mode: TransportMode }
  | { type: 'transit'; mode: TransportMode; phase: 'start' | 'chapter' | 'end'; to: string; chapter?: string }
  | { type: 'arrive'; dest: string; node: string; first: boolean }
  | { type: 'node'; node: string; from: string | null }
  | { type: 'look'; node: string; hotspot: string }
  | { type: 'secret'; node: string; hotspot: string }
  | { type: 'activity'; activity: string }
  | { type: 'photo' }
  | { type: 'time'; tod: number }
  | { type: 'weather'; weather: string }
  | { type: 'globe' }
  | { type: 'flyover'; phase: 'start' | 'end' };

export interface Dialogue extends Emitter<DialogueEvents> {
  readonly status: { mode: 'mock' | 'live'; provider: string };
  readonly target: Speaker | null;
  /** lines of the current session, oldest first (capped) */
  readonly history: readonly DialogueLine[];
  /** free natural-language input from the player */
  say(text: string): Promise<void>;
  /** start talking to an NPC (npc id) or the companion ('companion') */
  talkTo(id: string): Promise<void>;
  choose(option: DialogueOption): Promise<void>;
  /** end the current conversation politely */
  leave(): void;
  /** world → director */
  notify(event: WorldEvent): void;
  /** per-frame tick (timers for unprompted remarks / encounters) */
  update(dt: number): void;
}

/**
 * What the director is allowed to ask of the host game besides GameActions.
 * Implemented by the GameController.
 */
export interface DirectorHost {
  /** current high-level mode */
  readonly mode: 'boot' | 'title' | 'globe' | 'transit' | 'place' | 'flyover';
  /** Move within the current destination, playing transport / transitions. Resolves false if not possible. */
  goNode(nodeId: string): Promise<boolean>;
  /** Turn the camera toward a hotspot of the current node. */
  focusHotspot(hotspotId: string | null): void;
  /** Leave the current place for the globe to choose the next leg. */
  openGlobe?(): Promise<void>;
  /** Raise the camera (photo mode). */
  openCamera?(): void;
  /** Show a one-line notice (state changes, hints). */
  notice(text: string, kind?: 'info' | 'state' | 'fact'): void;
}

/** Types for protocol.mjs (shared between the Node server and the Vite client). */

export const PROTOCOL_VERSION: 1;

export const LIMITS: Readonly<{
  maxBody: number;
  maxInput: number;
  maxHistory: number;
  maxMemories: number;
  maxLines: number;
  maxLineText: number;
  maxActions: number;
  maxOptions: number;
  maxLabel: number;
  maxOptionInput: number;
  maxDelta: number;
  maxHours: number;
  maxMemoryText: number;
  maxJournalTitle: number;
  maxJournalText: number;
  maxNote: number;
  maxCaption: number;
  maxMessage: number;
}>;

export type WeatherId = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog';
export type MemoryKind = 'food' | 'place' | 'person' | 'weather' | 'transit' | 'photo' | 'talk';
export type OptionKind = 'ask' | 'go' | 'do' | 'leave' | 'plan' | 'wait';
export type RequestMode = 'place' | 'transit' | 'globe' | 'flyover';

export const WEATHERS: readonly WeatherId[];
export const MEMORY_KINDS: readonly MemoryKind[];
export const OPTION_KINDS: readonly OptionKind[];
export const MODES: readonly RequestMode[];
export const MODEL_ACTIONS: readonly string[];
export const INTERNAL_ACTIONS: readonly string[];
export const ALL_ACTIONS: readonly string[];
export const TURN_SCHEMA: Record<string, unknown>;

/**
 * The closed set of things a turn may ask the game to do.
 * Every one is re-validated against the world and the current state before it runs.
 */
export type Action =
  | { type: 'goto_node'; node: string }
  | { type: 'focus_hotspot'; hotspot: string }
  | { type: 'do_activity'; activity: string }
  | { type: 'advance_time'; hours: number }
  | { type: 'set_time'; tod: number }
  | { type: 'set_weather'; weather: WeatherId }
  | { type: 'affinity'; npc: string; delta: number }
  | { type: 'bond'; delta: number }
  | { type: 'remember'; text: string; kind: MemoryKind }
  | { type: 'journal'; title: string; text: string }
  | { type: 'plan_next'; destination: string | null; note?: string }
  | { type: 'npc_note'; npc: string; note: string }
  | { type: 'end_conversation' }
  | { type: 'trigger_event'; event: string }
  | { type: 'take_photo'; caption?: string }
  | { type: 'open_globe' }
  /** authored content / simulated director only */
  | { type: 'meet'; npc: string }
  /** authored content / simulated director only */
  | { type: 'inbox'; npc: string; text: string };

export type ActionType = Action['type'];

export interface TurnLine {
  /** 'narrator' | 'companion' | npc id | (trusted only) 'extra' with `extra` set */
  speaker: string;
  text: string;
  factual?: boolean;
  /** trusted sources only: an unnamed bystander who speaks once */
  extra?: { name: string; role?: string };
}

export interface TurnOption {
  label: string;
  kind: OptionKind;
  /** what choosing this option "says" */
  input: string;
  /** trusted sources only: a pre-authored turn played when chosen */
  turn?: unknown;
  /** trusted sources only: 'leave' | 'talk:<id>' */
  cmd?: string;
}

export interface Turn {
  lines: TurnLine[];
  actions: Action[];
  options: TurnOption[];
}

export interface Dropped {
  what: string;
  reason: string;
}

export interface TurnRequest {
  v: 1;
  mode: RequestMode;
  input: { kind: 'say'; text: string } | { kind: 'talk'; who: string };
  place: {
    dest: string;
    destName: string;
    country: string;
    node: string;
    nodeName: string;
    blurb: string;
    indoor: boolean;
    tod: number;
    day: number;
    weather: WeatherId;
    weathers: WeatherId[];
  } | null;
  nodes: { id: string; name: string; tags: string[]; via: string }[];
  hotspots: { id: string; kind: string; label: string; caption?: string; factual?: boolean }[];
  activities: { id: string; label: string; kind: string }[];
  npcs: { id: string; name: string; role: string }[];
  destinations: { id: string; name: string; open: boolean; visited: boolean; current: boolean }[];
  events: { id: string; title: string }[];
  target:
    | null
    | { kind: 'companion' }
    | {
        kind: 'npc';
        id: string;
        name: string;
        role: string;
        persona: string;
        voice: string;
        interests: string[];
        samples: string[];
        tips: { text: string; node?: string; hotspot?: string; activity?: string }[];
        talks: number;
        affinity: number;
        notes: string[];
        wrapUp: boolean;
      };
  companion: null | {
    id: string;
    name: string;
    persona: string;
    voice: string;
    likes: string[];
    dislikes: string[];
    feeling: string;
    bond: number;
    memories: { text: string; kind: string; where: string; day: number }[];
  };
  history: { speaker: string; name: string; text: string }[];
  plan: { next: string | null; note: string };
  transit?: { mode: string; to: string; toName: string };
  player: { name: string };
}

export function cleanText(value: unknown, max?: number): string;
export function parseModelJson(input: unknown): Record<string, unknown> | null;
export function normalizeAction(raw: unknown, allowInternal?: boolean): Action | string;
export function sanitizeTurnShape(input: unknown, trusted?: boolean): { turn: Turn; dropped: Dropped[]; ok: boolean };
export function sanitizeRequest(body: unknown): { ok: true; request: TurnRequest } | { ok: false; error: string };

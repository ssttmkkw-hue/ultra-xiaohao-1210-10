/**
 * AI director protocol (client side).
 *
 * The wire format, its JSON schema and the shape-level sanitisers live in
 * `server/shared/protocol.mjs` so that the Node server can import the very same
 * module without a build step. This file re-exports them with types and adds the
 * few client-only types.
 */
export {
  PROTOCOL_VERSION,
  LIMITS,
  WEATHERS,
  MEMORY_KINDS,
  OPTION_KINDS,
  MODEL_ACTIONS,
  INTERNAL_ACTIONS,
  ALL_ACTIONS,
  TURN_SCHEMA,
  cleanText,
  parseModelJson,
  normalizeAction,
  sanitizeTurnShape,
  sanitizeRequest,
} from '../../server/shared/protocol.mjs';

export type {
  Action,
  ActionType,
  Dropped,
  MemoryKind,
  OptionKind,
  RequestMode,
  Turn,
  TurnLine,
  TurnOption,
  TurnRequest,
  WeatherId,
} from '../../server/shared/protocol.mjs';

import type { Action, TurnLine, TurnOption } from '../../server/shared/protocol.mjs';

/** Where a turn came from. Only 'model' is untrusted; all three are validated against the world. */
export type TurnSource = 'model' | 'mock' | 'event';

/** A turn before validation, as authored by the simulated director or an encounter. */
export interface RawTurn {
  lines?: TurnLine[];
  actions?: Action[];
  options?: (Partial<TurnOption> & { label: string })[];
}

/** An action the validator refused, with the reason (kept for debugging). */
export interface Rejected {
  action?: Action;
  what: string;
  reason: string;
}

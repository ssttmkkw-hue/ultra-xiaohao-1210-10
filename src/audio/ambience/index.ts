import { Layer, type Core } from '../core';
import type { AmbienceId } from '../types';
import { cafe } from './interior';
import { kyotoShrine, kyotoStreet, kyotoTea } from './kyoto';
import { alpine, arcticNight, lake, ocean, space, waterfall } from './nature';
import { parisQuay, veniceCanal } from './europe';
import { airport, cabin, road, ship, train, windHigh } from './transport';

type Id = Exclude<AmbienceId, 'none'>;

/**
 * builder + level trim per ambience. Trims were set from offline renders
 * (tools/audio-check.mjs) so that the beds land where the mix wants them at the
 * default volume settings: loud places ≈ −20 dBFS RMS, quiet rooms ≈ −27,
 * near-silences (space, arctic night) far lower.
 */
const AMBIENCES: Record<Id, { build: (L: Layer) => void; trim: number; voices?: number }> = {
  space: { build: space, trim: 1 },
  airport: { build: airport, trim: 1 },
  cabin: { build: cabin, trim: 1 },
  train: { build: train, trim: 1 },
  'wind-high': { build: windHigh, trim: 1 },
  alpine: { build: alpine, trim: 1, voices: 36 },
  lake: { build: lake, trim: 1 },
  cafe: { build: cafe, trim: 1 },
  'kyoto-street': { build: kyotoStreet, trim: 1, voices: 40 },
  'kyoto-shrine': { build: kyotoShrine, trim: 1 },
  'kyoto-tea': { build: kyotoTea, trim: 1, voices: 36 },
  ocean: { build: ocean, trim: 1 },
  waterfall: { build: waterfall, trim: 1 },
  'arctic-night': { build: arcticNight, trim: 1 },
  road: { build: road, trim: 1 },
  ship: { build: ship, trim: 1 },
  'paris-quay': { build: parisQuay, trim: 1 },
  'venice-canal': { build: veniceCanal, trim: 1 },
};

export const AMBIENCE_IDS = Object.keys(AMBIENCES) as Id[];

export function isAmbience(id: string): id is Id {
  return Object.prototype.hasOwnProperty.call(AMBIENCES, id);
}

/** build an ambience layer (silent until `fadeIn`) */
export function createAmbience(core: Core, id: Id, params?: Record<string, number>): Layer {
  const def = AMBIENCES[id];
  const L = new Layer(core, 'ambience', 0);
  L.trim = def.trim;
  if (def.voices) L.maxVoices = def.voices;
  def.build(L);
  if (params) for (const k in params) L.setParam(k, params[k], true);
  return L;
}

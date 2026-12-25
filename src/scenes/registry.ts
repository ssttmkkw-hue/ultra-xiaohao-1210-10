import type { SceneFactory } from '@/core/types';

/**
 * Scene registry. Every scene is a lazily loaded chunk so the first paint only
 * downloads the globe. Keys are stable ids used by the game flow and dev harness.
 */
export const SCENES: Record<string, SceneFactory> = {
  globe: () => import('./globe'),
  flight: () => import('./flight'),
  train: () => import('./train'),
  flyover: () => import('./flyover'),
  'place-ch-lake': () => import('./places/switzerland/lake'),
  'place-kyo-torii': () => import('./places/kyoto/torii'),
  'place-is-lagoon': () => import('./places/iceland/lagoon'),
  'place-par-seine': () => import('./places/france/seine'),
  'place-ven-rio': () => import('./places/italy/rio'),
};

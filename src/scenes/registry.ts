import type { SceneFactory } from '@/core/types';

const placeholder: SceneFactory = () => import('./dev/placeholder');

/**
 * Scene registry. Every scene is a lazily loaded chunk so the first paint only
 * downloads the globe. Keys are stable ids used by the game flow and dev harness.
 * Entries pointing at `placeholder` are not built yet.
 */
export const SCENES: Record<string, SceneFactory> = {
  globe: () => import('./globe'),
  flight: () => import('./flight'),
  train: () => import('./train'),
  flyover: () => import('./flyover'),
  'place-ch-lake': () => import('./places/switzerland/lake'),
  'place-kyo-torii': () => import('./places/kyoto/torii'),
  'place-is-lagoon': () => import('./places/iceland/lagoon'),

  placeholder,
  'dev-sky': () => import('./dev/skyTest'),
  'dev-terrain': () => import('./dev/terrainTest'),
};

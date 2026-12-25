import type { SceneFactory } from '@/core/types';

const placeholder: SceneFactory = () => import('./dev/placeholder');

/**
 * Scene registry. Every scene is a lazily loaded chunk so the first paint only
 * downloads the globe. Keys are stable ids used by the game flow and dev harness.
 * Entries pointing at `placeholder` are not built yet.
 */
export const SCENES: Record<string, SceneFactory> = {
  globe: () => import('./globe'),
  flight: placeholder,
  train: placeholder,
  flyover: placeholder,
  // road: () => import('./road'),

  'place-ch-lake': placeholder,
  'place-ch-alp': placeholder,
  'place-ch-cafe': placeholder,
  'place-kyo-street': placeholder,
  'place-kyo-torii': () => import('./places/kyoto/torii'),
  'place-kyo-tea': placeholder,
  'place-is-beach': placeholder,
  'place-is-falls': placeholder,
  'place-is-lagoon': placeholder,

  placeholder,
  'dev-sky': () => import('./dev/skyTest'),
  'dev-terrain': () => import('./dev/terrainTest'),
};

import { NullAudio } from './index';
import type { AudioEngine } from './types';

/** Placeholder — the real WebAudio engine replaces this file. */
export function createEngine(): AudioEngine {
  return new NullAudio();
}

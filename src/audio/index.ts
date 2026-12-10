import type { AudioEngine, Bus } from './types';
export * from './types';

/** Silent fallback used until the real engine is loaded / when WebAudio is unavailable. */
export class NullAudio implements AudioEngine {
  unlocked = false;
  private vol: Record<Bus, number> = { master: 0.8, music: 0.6, ambience: 0.8, voice: 0.8, sfx: 0.7 };
  async unlock() {
    this.unlocked = true;
  }
  setAmbience() {}
  setParam() {}
  setMusic() {}
  sfx() {}
  setVolume(bus: Bus, v: number) {
    this.vol[bus] = v;
  }
  getVolume(bus: Bus) {
    return this.vol[bus];
  }
  setMuted() {}
  update() {}
}

/** Create the audio engine. Replaced by the real implementation in ./engine. */
export async function createAudio(): Promise<AudioEngine> {
  try {
    const mod = await import('./engine');
    return mod.createEngine();
  } catch (err) {
    console.warn('[audio] falling back to silent engine', err);
    return new NullAudio();
  }
}

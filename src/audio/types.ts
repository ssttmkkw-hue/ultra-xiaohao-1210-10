/**
 * Audio contract. Scenes and UI talk only to this interface.
 * Everything is synthesised at runtime with WebAudio (no audio files → no
 * licensing issues, tiny download, works offline and behind restrictive networks).
 */

/** Continuous environmental beds. One bed is active at a time (cross-faded). */
export type AmbienceId =
  | 'space' // globe: near-silence, airy shimmer
  | 'airport' // terminal murmur, distant announcements chime, rolling suitcases
  | 'cabin' // aircraft interior: engine roar + air-conditioning hiss. params: thrust(0..1), altitude(0..1), ground(0..1)
  | 'train' // rail rhythm + carriage hum. params: speed(0..1), tunnel(0..1)
  | 'wind-high' // flying over the world: wind rush. params: speed(0..1), altitude(0..1)
  | 'alpine' // meadow: breeze, cowbells far away, birds, distant waterfall
  | 'lake' // lapping water, gentle breeze, birds, distant church bell
  | 'cafe' // interior: quiet chatter, cups, espresso machine now and then, fire crackle
  | 'kyoto-street' // evening street: footsteps on stone, distant shamisen-like notes, cicada/crow by time, wind chime
  | 'kyoto-shrine' // forest shrine: cicadas/birds, wind in cedar, distant bell
  | 'kyoto-tea' // tea house: rain on roof, shishi-odoshi (bamboo knock), kettle simmer
  | 'ocean' // big surf on a beach, wind. params: intensity(0..1)
  | 'waterfall' // roaring falls, spray. params: distance(0..1)
  | 'arctic-night' // still cold night: faint wind, ice creaks, silence
  | 'road' // car interior: tyre/wind noise. params: speed(0..1)
  | 'ship' // hull water wash, gulls, low engine
  | 'paris-quay' // river quay: far traffic, terrace murmur, cups, laps, a barge going by
  | 'venice-canal' // small canal: water on stone, footsteps, voices from windows, bells over the roofs
  | 'none';

/** Generative music cues. Sparse, long-form, never a short loop. */
export type MusicId =
  | 'theme' // title / globe: wide, hopeful, slow
  | 'departure' // light anticipation, used at gate / take-off
  | 'cruise' // above the clouds: floating, suspended
  | 'alps' // warm, pastoral: strings pad + alpine-ish plucked motif
  | 'kyoto' // in-scale (miyako-bushi / yo) koto-like plucks + shakuhachi-like breathy lead
  | 'iceland' // sparse felt-piano + bowed pads, lots of space
  | 'paris' // slow left-bank waltz: felt piano, a breath of flute
  | 'venice' // barcarolle in 6/8: harp rocking, tines, long pads
  | 'soaring' // the fly-over: builds, orchestral-feeling swells
  | 'journal' // quiet music-box/piano for the travel journal
  | null;

export type SfxId =
  | 'ui-tap'
  | 'ui-open'
  | 'ui-close'
  | 'page-turn'
  | 'stamp'
  | 'shutter'
  | 'chime' // cabin / station announcement chime
  | 'train-horn'
  | 'door'
  | 'bell' // temple / church bell
  | 'cowbell'
  | 'whoosh' // transitions, tunnel entry
  | 'notify' // a message arrives
  | 'coin'
  | 'sip';

export type Bus = 'master' | 'music' | 'ambience' | 'voice' | 'sfx';

export interface AudioEngine {
  /** Must be called from a user gesture once; safe to call repeatedly. */
  unlock(): Promise<void>;
  readonly unlocked: boolean;
  setAmbience(id: AmbienceId, opts?: { fade?: number; params?: Record<string, number> }): void;
  /** Continuously update a parameter of the active ambience (e.g. speed, tunnel). */
  setParam(name: string, value: number): void;
  setMusic(id: MusicId, opts?: { fade?: number }): void;
  sfx(id: SfxId, opts?: { volume?: number; pan?: number; pitch?: number }): void;
  setVolume(bus: Bus, value: number): void;
  getVolume(bus: Bus): number;
  /** Duck everything smoothly (e.g. when the page is hidden). */
  setMuted(muted: boolean): void;
  /** Speak a short line with the platform TTS if the voice bus is enabled. No-op when unavailable. */
  speak?(text: string, opts?: { lang?: string; rate?: number; pitch?: number }): void;
  /** Called every frame by the app. */
  update(dt: number): void;
}

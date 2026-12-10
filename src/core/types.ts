import type * as THREE from 'three';
import type { PostPipeline } from '@/gfx/post';
import type { Quality } from './quality';
import type { Input } from './input';
import type { AudioEngine } from '@/audio';

/** Everything a scene needs from the host application. */
export interface SceneContext {
  renderer: THREE.WebGLRenderer;
  post: PostPipeline;
  quality: Quality;
  input: Input;
  audio: AudioEngine;
  /** CSS-pixel viewport size. */
  size: Viewport;
  /** Ask the host to leave this scene (e.g. journey finished). */
  emit(event: string, payload?: unknown): void;
}

export interface Viewport {
  w: number;
  h: number;
  aspect: number;
  portrait: boolean;
}

export type SceneParams = Record<string, unknown>;

/**
 * A full-screen experience (globe, flight, train, a place...).
 * Lifecycle: init → (update, render)* → dispose.
 * `render` must draw through ctx.post (post.render / post.begin+post.end) so that
 * every scene shares the same tone-mapping, bloom, grade and transition fades.
 */
export interface GameScene {
  readonly id: string;
  init(ctx: SceneContext, params: SceneParams): Promise<void> | void;
  update(dt: number, time: number): void;
  render(): void;
  resize(view: Viewport): void;
  dispose(): void;
  /** Optional: camera used for projecting world-space hotspots into the HUD. */
  readonly camera?: THREE.Camera;
  /** Optional: scenes with a timeline (transport) can be paused / sought. */
  timeline?: SceneTimeline;
  /** Optional hook used by the dev harness / tests: jump to a named state. */
  debug?(cmd: string, value?: unknown): void;
}

/** Transport-style scenes expose their timeline so the HUD can skip / pause / linger. */
export interface SceneTimeline {
  /** seconds */
  readonly duration: number;
  /** seconds, 0..duration */
  position: number;
  paused: boolean;
  /** When true the scene loops its most scenic segment instead of finishing. */
  linger: boolean;
  /** Named chapters for the HUD progress line. */
  readonly chapters?: { at: number; title: string; subtitle?: string }[];
  skip(): void;
}

export type TimeOfDay = number; // local solar hours, 0..24
export type Weather = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog';

/** A world-space interactable inside a place scene. */
export interface Hotspot {
  id: string;
  /** World position the marker is anchored to. */
  position: THREE.Vector3;
  /** Hidden until the camera is near / looking at it (for hidden spots). */
  hidden?: boolean;
  /** Max distance from camera at which marker is shown (world units). */
  range?: number;
}

/** Explorable place nodes additionally implement this. */
export interface PlaceScene extends GameScene {
  readonly camera: THREE.PerspectiveCamera;
  hotspots(): Hotspot[];
  setTimeOfDay(hours: TimeOfDay, immediate?: boolean): void;
  setWeather(weather: Weather, immediate?: boolean): void;
  /** Smoothly turn the camera toward a hotspot (when the player selects it). */
  focus?(hotspotId: string | null): void;
  /** Enter/leave photo mode: hide nothing in 3D, but may widen FOV limits etc. */
  setPhotoMode?(on: boolean): void;
  /** Present when the node can be strolled along a path (HUD shows forward / back chevrons). */
  stroll?: Stroll;
}

/** Walking along a predefined path between stops. */
export interface Stroll {
  /** 0..1 along the path */
  readonly progress: number;
  readonly canForward: boolean;
  readonly canBack: boolean;
  /** walk to the next / previous stop */
  step(dir: 1 | -1): void;
}

export type SceneFactory = () => Promise<{ default: new () => GameScene }>;

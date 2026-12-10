import { Emitter } from '@/core/events';
import type { GameState, JournalEntry, Memory, PhotoMeta, Weather } from './types';
import { HOME } from './world/destinations';

const SAVE_KEY = 'world-roamer.save.v1';
const DB_NAME = 'world-roamer';
const PHOTO_STORE = 'photos';

export function createInitialState(): GameState {
  const now = Date.now();
  return {
    v: 1,
    startedAt: now,
    savedAt: now,
    playerName: '',
    home: { ...HOME },
    location: { dest: null, node: null },
    clock: { tod: 9, day: 1 },
    weather: 'clear',
    visited: {},
    legs: [],
    stamps: [],
    photos: [],
    foods: [],
    souvenirs: [],
    people: {},
    companion: { id: null, bond: 0, memories: [], chosen: false },
    journal: [],
    plan: { next: null, note: '' },
    events: { seen: [], inbox: [] },
    secrets: [],
    flags: {},
    settings: {
      volume: { master: 0.85, music: 0.55, ambience: 0.8, voice: 0.8, sfx: 0.7 },
      quality: 'auto',
      voiceGuide: false,
      companionChatter: true,
      reducedMotion: false,
      rideLength: 1,
    },
  };
}

export interface StoreEvents extends Record<string, unknown> {
  /** any mutation; `reason` is a short tag such as 'node', 'time', 'journal' */
  change: { reason: string; state: GameState };
  /** player arrived at a destination for the first time this trip leg */
  arrive: { dest: string; node: string; first: boolean };
  /** current node changed (also fired on arrive) */
  node: { dest: string; node: string; from: string | null };
  time: { tod: number; day: number };
  weather: { weather: Weather };
  journal: { entry: JournalEntry };
  stamp: { dest: string };
  photo: { photo: PhotoMeta };
  memory: { memory: Memory };
  collect: { activity: string; kind: 'food' | 'souvenir' };
  secret: { node: string; hotspot: string };
  inbox: { id: string };
  plan: { next: string | null };
  settings: { settings: GameState['settings'] };
  reset: {};
}

/**
 * Single mutable game state with change events and debounced persistence.
 * Mutate only through `update` (or the higher-level GameActions).
 */
export class Store extends Emitter<StoreEvents> {
  state: GameState;
  /** true when a previous save was found and loaded */
  resumed = false;
  private saveTimer = 0;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor() {
    super();
    const loaded = this.load();
    this.state = loaded ?? createInitialState();
    this.resumed = !!loaded;
    window.addEventListener('pagehide', () => this.saveNow());
    document.addEventListener('visibilitychange', () => document.hidden && this.saveNow());
  }

  update(reason: string, fn: (s: GameState) => void) {
    fn(this.state);
    this.emit('change', { reason, state: this.state });
    this.scheduleSave();
  }

  private load(): GameState | null {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || data.v !== 1) return null;
      // forward-compatible merge: defaults first, then saved fields
      const base = createInitialState();
      const merged: GameState = {
        ...base,
        ...data,
        settings: { ...base.settings, ...(data.settings ?? {}), volume: { ...base.settings.volume, ...(data.settings?.volume ?? {}) } },
        companion: { ...base.companion, ...(data.companion ?? {}) },
        events: { ...base.events, ...(data.events ?? {}) },
        plan: { ...base.plan, ...(data.plan ?? {}) },
        clock: { ...base.clock, ...(data.clock ?? {}) },
        location: { ...base.location, ...(data.location ?? {}) },
      };
      return merged;
    } catch (err) {
      console.warn('[store] could not read save, starting fresh', err);
      return null;
    }
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = window.setTimeout(() => this.saveNow(), 800);
  }

  saveNow() {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    try {
      this.state.savedAt = Date.now();
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.state));
    } catch (err) {
      console.warn('[store] save failed', err);
    }
  }

  /** Wipe everything and start over. */
  async reset() {
    try {
      localStorage.removeItem(SAVE_KEY);
      const db = await this.db();
      await new Promise<void>((res) => {
        const tx = db.transaction(PHOTO_STORE, 'readwrite');
        tx.objectStore(PHOTO_STORE).clear();
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      });
    } catch {
      /* ignore */
    }
    const settings = this.state.settings;
    this.state = createInitialState();
    this.state.settings = settings;
    this.resumed = false;
    this.emit('reset', {});
    this.emit('change', { reason: 'reset', state: this.state });
    this.saveNow();
  }

  /** Export / import the save as JSON text (photos are not included). */
  exportSave(): string {
    return JSON.stringify(this.state);
  }

  /* ───────── photo blobs (IndexedDB; falls back to memory) ───────── */

  private memPhotos = new Map<string, Blob>();

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(PHOTO_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.dbPromise;
  }

  async putPhoto(id: string, blob: Blob) {
    this.memPhotos.set(id, blob);
    try {
      const db = await this.db();
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(PHOTO_STORE, 'readwrite');
        tx.objectStore(PHOTO_STORE).put(blob, id);
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    } catch (err) {
      console.warn('[store] photo kept in memory only', err);
    }
  }

  async getPhoto(id: string): Promise<Blob | null> {
    const mem = this.memPhotos.get(id);
    if (mem) return mem;
    try {
      const db = await this.db();
      return await new Promise((res) => {
        const req = db.transaction(PHOTO_STORE).objectStore(PHOTO_STORE).get(id);
        req.onsuccess = () => res((req.result as Blob) ?? null);
        req.onerror = () => res(null);
      });
    } catch {
      return null;
    }
  }

  async deletePhoto(id: string) {
    this.memPhotos.delete(id);
    try {
      const db = await this.db();
      db.transaction(PHOTO_STORE, 'readwrite').objectStore(PHOTO_STORE).delete(id);
    } catch {
      /* ignore */
    }
  }
}

export const uid = (prefix = '') => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

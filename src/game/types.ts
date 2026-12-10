import type { AmbienceId, MusicId } from '@/audio/types';
import type { Weather } from '@/core/types';

export type { Weather };

/* ───────────────────────────── static world data ───────────────────────────── */

export type TransportMode = 'flight' | 'train' | 'road' | 'ship' | 'walk';

export interface DestinationDef {
  id: string;
  /** 中文名，如「京都」 */
  name: string;
  nameEn: string;
  country: string;
  countryEn: string;
  /** one short evocative line shown on the globe card */
  tagline: string;
  /** 2–3 sentences, real-world description */
  intro: string;
  lat: number;
  lon: number;
  /** arrival airport (real) */
  airport: { code: string; name: string };
  /** UTC offset hours used to display local time */
  utcOffset: number;
  /** UI accent colour for this region (hex) */
  accent: string;
  music: MusicId;
  /** false = shown on the globe as "coming later", not selectable */
  open: boolean;
  /** node the player arrives at */
  arrivalNode: string;
  nodes: NodeDef[];
  /** stamp artwork key used by the journal */
  stamp: { shape: 'round' | 'oval' | 'rect' | 'hex'; motif: string };
}

export interface NodeDef {
  id: string;
  name: string;
  nameEn: string;
  /** one sentence mood line for title cards */
  blurb: string;
  /** scene registry id */
  scene: string;
  ambience: AmbienceId;
  /** default local solar time when first arriving (hours) */
  defaultTod: number;
  /** weathers this scene can render */
  weathers: Weather[];
  defaultWeather: Weather;
  indoor?: boolean;
  /** free-form tags the AI director can match player wishes against */
  tags: string[];
  hotspots: HotspotDef[];
}

export type HotspotKind = 'move' | 'npc' | 'look' | 'activity' | 'secret';

export interface HotspotDef {
  id: string;
  kind: HotspotKind;
  /** short label shown next to the marker */
  label: string;
  /** move: destination node id */
  to?: string;
  /** move: how you get there (train/road play a transport scene) */
  via?: TransportMode;
  /** npc id */
  npc?: string;
  /** activity id */
  activity?: string;
  /** look/secret: caption shown when examined */
  caption?: string;
  /** true if `caption` is real-world knowledge (shown with a small 「实」 mark); false = fictional flavour */
  factual?: boolean;
}

export interface NpcDef {
  id: string;
  name: string;
  /** e.g. 「咖啡馆老板」 */
  role: string;
  destination: string;
  node: string;
  /** age / look in a few words — used for the journal portrait caption */
  look: string;
  /** personality & background, written for the AI system prompt */
  persona: string;
  /** how they talk */
  voice: string;
  /** things they care about / tend to bring up by themselves */
  interests: string[];
  /** scripted fragments used by the mock adapter (and as style anchors for the real model) */
  lines: {
    greet: string[];
    /** short stories / opinions they volunteer */
    stories: string[];
    /** local recommendations; may reference node/hotspot/activity ids via actions */
    tips: { text: string; node?: string; hotspot?: string; activity?: string }[];
    /** ways they end the conversation because of their own life */
    leave: string[];
    /** small talk replies when nothing matches */
    idle: string[];
  };
}

export interface ActivityDef {
  id: string;
  destination: string;
  kind: 'food' | 'souvenir' | 'culture' | 'rest' | 'photo';
  /** e.g. 「来一份芝士火锅」 */
  label: string;
  /** what happens, 1–3 sentences, second person */
  text: string;
  /** hours the clock advances */
  hours?: number;
  /** if set, clock jumps to this local time (e.g. rest until sunset) */
  until?: number;
  /** collectible added to the journal */
  item?: { name: string; nameEn?: string; desc: string; icon: string };
  /** real-world note about the dish / craft (shown with 「实」 mark) */
  fact?: string;
}

export interface CompanionDef {
  id: string;
  name: string;
  /** one line shown when choosing */
  summary: string;
  persona: string;
  voice: string;
  likes: string[];
  dislikes: string[];
  /** destination id → feeling */
  affinities: Record<string, string>;
}

/* ───────────────────────────── save state ───────────────────────────── */

export interface Leg {
  from: string; // destination id or 'home'
  to: string;
  mode: TransportMode;
  at: number; // epoch ms
}

export interface Stamp {
  dest: string;
  at: number;
  /** in-game day number */
  day: number;
}

export interface PhotoMeta {
  id: string;
  dest: string | null;
  node: string | null;
  /** where it was taken if not in a place, e.g. 'flight', 'train', 'flyover' */
  context: string;
  at: number;
  tod: number;
  weather: Weather;
  caption: string;
}

export interface Collected {
  activity: string;
  at: number;
  dest: string;
}

export interface PersonState {
  met: number;
  lastSeen: number;
  talks: number;
  /** -5..10 */
  affinity: number;
  /** short notes about what was shared, newest last */
  notes: string[];
  /** indices of scripted stories already told (mock adapter) */
  told: number[];
}

export interface Memory {
  id: string;
  at: number;
  day: number;
  dest: string | null;
  node: string | null;
  /** short third-person-free description, e.g. 「在茶屋的缘侧听了一下午雨」 */
  text: string;
  /** food | place | person | weather | transit | photo | talk */
  kind: string;
  /** times this memory has been brought up again */
  recalled: number;
}

export type JournalKind = 'depart' | 'arrive' | 'place' | 'event' | 'talk' | 'food' | 'souvenir' | 'photo' | 'note' | 'summary';

export interface JournalEntry {
  id: string;
  at: number;
  day: number;
  dest: string | null;
  node: string | null;
  kind: JournalKind;
  title: string;
  text: string;
  /** true when the content is invented story (characters, events) rather than real-world fact */
  fictional: boolean;
  photo?: string;
}

export interface InboxMessage {
  id: string;
  from: string; // npc id
  at: number;
  text: string;
  read: boolean;
}

export interface Settings {
  volume: { master: number; music: number; ambience: number; voice: number; sfx: number };
  quality: 'auto' | 'low' | 'medium' | 'high';
  /** speak short guide lines with TTS */
  voiceGuide: boolean;
  /** companion makes unprompted remarks */
  companionChatter: boolean;
  reducedMotion: boolean;
  /** seconds a default transport ride lasts, scaled: 0.6 short … 1 normal … 1.6 long */
  rideLength: number;
}

export interface GameState {
  v: 1;
  startedAt: number;
  savedAt: number;
  /** traveller's name for postcards (optional) */
  playerName: string;
  home: { name: string; nameEn: string; lat: number; lon: number };
  /** where the player currently is. dest = null → not yet departed (at home, on the globe). */
  location: { dest: string | null; node: string | null };
  /** local solar time at the current place + trip day counter */
  clock: { tod: number; day: number };
  weather: Weather;
  visited: Record<string, { first: number; last: number; count: number; nodes: string[] }>;
  legs: Leg[];
  stamps: Stamp[];
  photos: PhotoMeta[];
  foods: Collected[];
  souvenirs: Collected[];
  people: Record<string, PersonState>;
  companion: { id: string | null; bond: number; memories: Memory[]; chosen: boolean };
  journal: JournalEntry[];
  plan: { next: string | null; note: string };
  events: { seen: string[]; inbox: InboxMessage[] };
  /** found secret hotspots, "nodeId/hotspotId" */
  secrets: string[];
  flags: Record<string, boolean | number | string>;
  settings: Settings;
}

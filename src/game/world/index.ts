import type { ActivityDef, CompanionDef, DestinationDef, HotspotDef, NodeDef, NpcDef } from '../types';
import { DESTINATIONS, HOME } from './destinations';
import { NPCS } from './npcs';
import { ACTIVITIES } from './activities';
import { COMPANIONS } from './companions';
import { ENCOUNTERS } from './events';
import type { EncounterDef } from './events';

export { DESTINATIONS, HOME, NPCS, ACTIVITIES, COMPANIONS, ENCOUNTERS };
export type { EncounterDef, EncounterLine, EncounterChoice, EncounterSpeaker } from './events';

const destMap = new Map<string, DestinationDef>(DESTINATIONS.map((d) => [d.id, d]));
const nodeMap = new Map<string, { dest: DestinationDef; node: NodeDef }>();
for (const dest of DESTINATIONS) for (const node of dest.nodes) nodeMap.set(node.id, { dest, node });
const npcMap = new Map<string, NpcDef>(NPCS.map((n) => [n.id, n]));
const actMap = new Map<string, ActivityDef>(ACTIVITIES.map((a) => [a.id, a]));
const compMap = new Map<string, CompanionDef>(COMPANIONS.map((c) => [c.id, c]));
const encMap = new Map<string, EncounterDef>(ENCOUNTERS.map((e) => [e.id, e]));

/** Read-only lookups over the static world. All return undefined for unknown ids. */
export const World = {
  destinations: DESTINATIONS,
  openDestinations: DESTINATIONS.filter((d) => d.open),
  home: HOME,
  dest: (id: string | null | undefined) => (id ? destMap.get(id) : undefined),
  node: (id: string | null | undefined) => (id ? nodeMap.get(id)?.node : undefined),
  destOfNode: (id: string | null | undefined) => (id ? nodeMap.get(id)?.dest : undefined),
  npc: (id: string | null | undefined) => (id ? npcMap.get(id) : undefined),
  activity: (id: string | null | undefined) => (id ? actMap.get(id) : undefined),
  companion: (id: string | null | undefined) => (id ? compMap.get(id) : undefined),
  hotspot: (nodeId: string, hotspotId: string): HotspotDef | undefined =>
    nodeMap.get(nodeId)?.node.hotspots.find((h) => h.id === hotspotId),
  npcsAt: (nodeId: string) => NPCS.filter((n) => n.node === nodeId),
  /** light encounters / messages (all fictional), see world/events.ts */
  encounters: ENCOUNTERS,
  encounter: (id: string | null | undefined) => (id ? encMap.get(id) : undefined),
  /** activities offered by the hotspots of a node */
  activitiesAt: (nodeId: string) =>
    (nodeMap.get(nodeId)?.node.hotspots ?? []).filter((h) => h.kind === 'activity' && h.activity && actMap.has(h.activity)).map((h) => ({ hotspot: h, activity: actMap.get(h.activity!)! })),
  /** nodes reachable from a node via its move hotspots */
  links: (nodeId: string) =>
    (nodeMap.get(nodeId)?.node.hotspots ?? []).filter((h) => h.kind === 'move' && h.to).map((h) => ({ hotspot: h, to: h.to!, via: h.via ?? 'walk' })),
};

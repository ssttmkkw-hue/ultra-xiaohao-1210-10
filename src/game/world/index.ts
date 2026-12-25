import type { ActivityDef, CompanionDef, DestinationDef, HotspotDef, NodeDef, NpcDef } from '../types';
import { DESTINATIONS, HOME } from './destinations';
import { NPCS as ALL_NPCS } from './npcs';
import { ACTIVITIES } from './activities';
import { COMPANIONS } from './companions';
import { ENCOUNTERS as ALL_ENCOUNTERS } from './events';
import type { EncounterDef } from './events';

/*
 * Written content may be ahead of the scenes that exist. Everything below is filtered
 * against the nodes and hotspots that are actually built, so characters, tips and
 * encounters for future places stay in the data files without ever reaching the player.
 */
const builtNodes = new Set(DESTINATIONS.flatMap((d) => d.nodes.map((n) => n.id)));
const builtHotspots = new Set(DESTINATIONS.flatMap((d) => d.nodes.flatMap((n) => n.hotspots.map((h) => h.id))));
const offered = new Set(DESTINATIONS.flatMap((d) => d.nodes.flatMap((n) => n.hotspots.map((h) => h.activity))));
const NPCS: NpcDef[] = ALL_NPCS.filter((n) => builtNodes.has(n.node)).map((n) => ({
  ...n,
  lines: {
    ...n.lines,
    tips: n.lines.tips.filter((t) => (!t.node || builtNodes.has(t.node)) && (!t.hotspot || builtHotspots.has(t.hotspot)) && (!t.activity || offered.has(t.activity))),
  },
}));
const npcIds = new Set(NPCS.map((n) => n.id));
const ENCOUNTERS: EncounterDef[] = ALL_ENCOUNTERS.filter((e) => {
  if (e.where.node && !e.where.node.some((n) => builtNodes.has(n))) return false;
  if (e.where.transport?.every((t) => t === 'road')) return false;
  if (e.when?.minNodes && e.when.minNodes > 1) return false;
  if (e.when?.met?.some((n) => !npcIds.has(n)) || e.lines.some((l) => typeof l.who === 'object' && 'npc' in l.who && !npcIds.has(l.who.npc))) return false;
  const ok = (a: { type: string; node?: string; npc?: string; activity?: string }) =>
    (!a.node || builtNodes.has(a.node)) && (!a.npc || npcIds.has(a.npc)) && (!a.activity || offered.has(a.activity));
  return (e.actions ?? []).every(ok);
}).map((e) => ({
  ...e,
  choices: e.choices?.filter((c) => (c.actions ?? []).every((a: any) => (!a.node || builtNodes.has(a.node)) && (!a.activity || offered.has(a.activity)))),
}));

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

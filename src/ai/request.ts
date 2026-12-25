import type { DialogueLine, DirectorHost, Speaker } from '@/game/dialogue';
import type { Store } from '@/game/store';
import { World } from '@/game/world';
import type { RequestMode, TurnRequest } from './protocol';
import type { EncounterDef } from '@/game/world';

export interface RequestContext {
  store: Store;
  host: DirectorHost;
  target: Speaker | null;
  history: readonly DialogueLine[];
  events: EncounterDef[];
  transit: { mode: string; to: string } | null;
  wrapUp: boolean;
}

/**
 * Everything a director may know this turn. It lists the *only* nodes, hotspots,
 * activities, people and events that exist, so nothing else can be referred to.
 */
export function buildRequest(c: RequestContext, input: TurnRequest['input']): TurnRequest {
  const s = c.store.state;
  const mode = (['place', 'transit', 'globe', 'flyover'].includes(c.host.mode) ? c.host.mode : 'globe') as RequestMode;
  const dest = World.dest(s.location.dest);
  const node = World.node(s.location.node);
  const here = mode === 'place' && dest && node;
  const comp = World.companion(s.companion.id);
  const npc = c.target?.kind === 'npc' ? World.npc(c.target.id) : undefined;
  const person = npc ? s.people[npc.id] : undefined;
  return {
    v: 1,
    mode,
    input,
    place: here
      ? {
          dest: dest.id, destName: dest.name, country: dest.country, node: node.id, nodeName: node.name, blurb: node.blurb, indoor: !!node.indoor,
          tod: Math.round(s.clock.tod * 100) / 100, day: s.clock.day, weather: s.weather, weathers: node.weathers,
        }
      : null,
    nodes: here ? World.links(node.id).map((l) => ({ id: l.to, name: l.hotspot.label, tags: World.node(l.to)?.tags ?? [], via: l.via })) : [],
    hotspots: here ? node.hotspots.filter((h) => h.kind !== 'secret' || s.secrets.includes(`${node.id}/${h.id}`)).map((h) => ({ id: h.id, kind: h.kind, label: h.label, caption: h.caption, factual: h.factual })) : [],
    activities: here ? World.activitiesAt(node.id).map((a) => ({ id: a.activity.id, label: a.activity.label, kind: a.activity.kind })) : [],
    npcs: here ? World.npcsAt(node.id).map((n) => ({ id: n.id, name: n.name, role: n.role })) : [],
    destinations: World.destinations.map((d) => ({ id: d.id, name: d.name, open: d.open, visited: !!s.visited[d.id], current: d.id === s.location.dest })),
    events: c.events.map((e) => ({ id: e.id, title: e.title })),
    target: npc
      ? {
          kind: 'npc', id: npc.id, name: npc.name, role: npc.role, persona: npc.persona, voice: npc.voice, interests: npc.interests,
          samples: [...npc.lines.greet.slice(0, 2), ...npc.lines.stories.slice(0, 3), ...npc.lines.idle.slice(0, 2)],
          tips: npc.lines.tips, talks: person?.talks ?? 0, affinity: person?.affinity ?? 0, notes: person?.notes ?? [], wrapUp: c.wrapUp,
        }
      : c.target?.kind === 'companion' ? { kind: 'companion' } : null,
    companion: comp
      ? {
          id: comp.id, name: comp.name, persona: comp.persona, voice: comp.voice, likes: comp.likes, dislikes: comp.dislikes,
          feeling: comp.affinities[s.location.dest ?? ''] ?? '', bond: s.companion.bond,
          memories: s.companion.memories.slice(-8).map((m) => ({ text: m.text, kind: m.kind, where: World.dest(m.dest)?.name ?? '路上', day: m.day })),
        }
      : null,
    history: c.history.slice(-10).map((l) => ({ speaker: l.speaker.kind === 'npc' ? l.speaker.id : l.speaker.kind, name: l.speaker.name, text: l.text })),
    plan: { next: s.plan.next, note: s.plan.note },
    transit: c.transit ? { mode: c.transit.mode, to: c.transit.to, toName: World.dest(c.transit.to)?.name ?? '' } : undefined,
    player: { name: s.playerName },
  };
}

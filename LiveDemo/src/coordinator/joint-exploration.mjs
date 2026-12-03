import {witnessedInteractions} from './companion-context.mjs';
import {scopeOf} from './cooperative-memory.mjs';

// The pair is a proposed experiment, never a claim about how a lever is wired.
export function explorationOptions(o) {
  if (!Number.isInteger(o.agent_context?.experience_sequence)) return [];
  const visible = o.known_objects.filter(x => x.visibility === 'visible');
  const goals = visible.filter(({state:s}) => s?.approach_route === 'blocked' &&
    (s.role === 'player' || (s.kind === 'lever' && s.device_active === false &&
      ['ai','both','either'].includes(s.interaction_actor))));
  const sources = visible.filter(({state:s,view_context:v}) => s?.kind === 'lever' &&
    s.device_active === false && ['player','both','either'].includes(s.interaction_actor) &&
    Number.isFinite(v?.player_distance_m) && v.player_distance_m <= 8);
  return sources.sort((a,b)=>a.view_context.player_distance_m-b.view_context.player_distance_m || a.id.localeCompare(b.id))
    .flatMap(s => goals.filter(g => g.id !== s.id && (!g.state.last_seen_scope || !s.state.last_seen_scope ||
      g.state.last_seen_scope===s.state.last_seen_scope)).sort((a,b)=>a.id.localeCompare(b.id))
      .map(g => ({source:s.id, destination:g.id}))).slice(0,8);
}

export function explorationRoute(o, id) {
  const target = o.known_objects.find(x => x.id === id && x.visibility === 'visible');
  if (target?.state?.approach_route === 'blocked') return 'blocked';
  if (target?.state?.approach_route === 'walkable' &&
      o.available_actions.some(a => a.target_id === id && a.action === 'move_to')) return 'walkable';
  return null;
}

export class JointExploration {
  constructor(option, observation, now) {
    Object.assign(this, option);
    this.scope = scopeOf(observation);
    this.floor = observation.agent_context.experience_sequence;
    this.expires = now + 30000;
  }
  sample(o, now) {
    if (this.scope !== scopeOf(o) || now >= this.expires) return 'expired';
    const route = explorationRoute(o,this.destination);
    if (!route) return 'expired';
    if (!this.event) {
      const witness = witnessedInteractions(o).find(f => f.by === 'player' && f.target_id === this.source &&
        o.agent_context.related_episodes.some(e => e.episode_id === f.event && e.trigger_sequence > this.floor));
      if (!witness) return 'waiting';
      this.event = witness.event;
      this.witnessedAt = now;
    }
    if (route === 'walkable') return 'walkable';
    // Allow time for a moving mechanism and the engine's route sample to catch up.
    return now - this.witnessedAt >= 2000 ? 'blocked' : 'waiting';
  }
}

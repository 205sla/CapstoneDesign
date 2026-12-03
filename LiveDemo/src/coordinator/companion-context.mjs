// Read-only evidence. Nothing selected here enters a candidate, guard or condition.
export function cooperationTargets(coordinator) {
  const ids = new Set();
  const ledger = coordinator.cooperation?.memory;
  for (const plan of [ledger?.agreement, ledger?.roles, ledger?.proposal]) {
    for (const step of plan?.steps ?? []) {
      ids.add(step.target_id);
      for (const condition of [...(step.when ?? []), ...(step.until ?? [])]) {
        ids.add(condition.target_id);
        if (condition.subject_id) ids.add(condition.subject_id);
      }
    }
  }
  const operationTarget = coordinator.operation?.action?.target_id;
  if (operationTarget) ids.add(operationTarget);
  for (const id of coordinator.cooperation?.openQuestion?.candidate_ids ?? []) ids.add(id);
  return ids;
}

export function liftRoutes(observation) {
  const objects = observation.known_objects;
  const known = objects.filter(o => typeof o.state?.lift_route === 'string');
  const routes = known.map(lift => {
    const route = {lift:lift.label, scope:lift.state.last_seen_scope, visibility:lift.visibility, route:lift.state.lift_route};
    const atStop = ['property.bAtStart','property.bAtEnd'].some(key=>flag(lift.state[key])===true);
    if (lift.visibility !== 'visible' || !atStop || flag(lift.state['property.bMoving']) !== false) return route;
    const nearby = objects.filter(o=>o.visibility==='visible' && o.state.last_seen_scope===route.scope &&
      ['lever','door','waypoint'].includes(o.state.kind) && Math.abs(o.position[2]-lift.position[2])<=150)
      .map(o=>({o, distance:Math.hypot(...o.position.map((v,i)=>v-lift.position[i]))}))
      .filter(x=>x.distance<=800).sort((a,b)=>a.distance-b.distance || a.o.id.localeCompare(b.o.id))[0];
    if (nearby) route.near_docked_cabin = {label:nearby.o.label,kind:nearby.o.state.kind,color:nearby.o.state.color,
      distance_m:Math.round(nearby.distance/100)};
    return route;
  });
  for (const past of observation.agent_context?.past_lift_routes ?? []) {
    if (!known.some(o=>o.id===past.id)) routes.push({lift:past.label,scope:past.scope,visibility:'remembered',route:past.route});
  }
  return routes;
}

const publicChanges = new Map([
  ['property.bDoorOpen', 'door_open'], ['property.bMoving', 'moving'],
  ['property.bEffectActive', 'effect_active'], ['property.bAtEnd', 'at_end']
]);
const flag = value => value === true || value === 'True' ? true :
  value === false || value === 'False' ? false : null;

// Historical evidence may outlive the object's current observation. It never
// grants an action candidate or asserts that an old effect is still present.
export function witnessedInteractions(observation) {
  const c = observation.agent_context;
  if (!c) return [];
  const objects = new Map(observation.known_objects.map(o=>[o.id,o]));
  const facts = [];
  for (const episode of c.related_episodes ?? []) {
    let record;
    try { record=JSON.parse(episode.detail); } catch { continue; }
    const a=record?.action, result=record?.action_result;
    if (record?.episode_id!==episode.episode_id || record.semantics!=='witnessed_action_window_not_causal_proof' ||
        a?.origin!=='interaction' || result?.outcome!=='accepted' || result.entity_id!==a.entity_id ||
        result.action_event_id!==a.action_event_id || !a.action_event_id?.startsWith(c.observation_session+':')) continue;
    const metadata=record.target_metadata ?? objects.get(a.entity_id)?.state;
    if (!metadata || metadata.valid===false) continue;
    const changes=[];
    for (const change of record.changes ?? []) {
      if (change.entity_id===a.entity_id) continue;
      for (const [key,field] of publicChanges) {
        const before=flag(change.before?.state?.[key]), after=flag(change.after?.state?.[key]);
        if (before!==null && after!==null && before!==after)
          changes.push({target_id:change.entity_id,kind:change.after?.metadata?.kind,
            color:change.after?.metadata?.color,field,before,after});
      }
    }
    facts.push({event:episode.episode_id,at_game_s:episode.game_time_seconds,scope_ids:episode.scope_ids,
      target_id:a.entity_id,kind:metadata.kind,color:metadata.color,
      by:a.instigator_id===c.agent_id?'ai':objects.get(a.instigator_id)?.state?.role==='player'?'player':'unknown',
      changes:changes.slice(0,8),semantics:'past_cooccurrence_not_causal_proof_not_current_state'});
  }
  return facts.slice(0,3);
}

export function transferHypotheses(observation, episodes) {
  const hypotheses=[];
  for (const object of observation.known_objects) {
    if (object.visibility!=='visible' || !object.state?.kind || !object.state?.color || object.state.color==='unknown') continue;
    const sources=episodes.filter(e=>e.target_id!==object.id && e.kind===object.state.kind && e.color===object.state.color && e.changes.length);
    if (!sources.length) continue;
    hypotheses.push({target_id:object.id,kind:object.state.kind,color:object.state.color,
      status:'untested_on_this_target',basis:'same_public_kind_and_color_not_verified_wiring',
      examples:sources.map(e=>({episode_id:e.event,scope_ids:e.scope_ids,observed_changes:e.changes}))});
    if(hypotheses.length===6)break;
  }
  return hypotheses;
}

export function witnessedInteraction(observation, focus = new Set()) {
  const context = observation.agent_context;
  if (!context?.related_episodes?.length) return null;
  const objects = new Map(observation.known_objects.map(o => [o.id, o]));
  const labelOf = object => observation.known_objects.some(o => o.id !== object.id && o.label === object.label)
    ? object.id : object.label;
  let fallback = null;
  for (const episode of context.related_episodes) {
    let record;
    try { record = JSON.parse(episode.detail); } catch { continue; }
    const action = record?.action, result = record?.action_result;
    if (record?.episode_id !== episode.episode_id || record.semantics !== 'witnessed_action_window_not_causal_proof' ||
        action?.origin !== 'interaction' || result?.outcome !== 'accepted' ||
        typeof action.action_event_id !== 'string' || result.action_event_id !== action.action_event_id || result.entity_id !== action.entity_id) continue;
    const target = objects.get(action.entity_id);
    if (!target || !action.action_event_id.startsWith(context.observation_session + ':')) continue;
    const changes = Array.isArray(record.changes) ? record.changes : [];
    const related = focus.has(target.id) || changes.some(change => focus.has(change?.entity_id));
    if (!related && !episode.scope_ids.some(id => context.active_scope_ids.includes(id))) continue;
    const by = action.instigator_id === context.agent_id ? 'ai' :
      objects.get(action.instigator_id)?.state.role === 'player' ? 'player' : 'unknown';
    const fact = {event:episode.episode_id, at_game_s:Math.round(episode.game_time_seconds * 10) / 10,
      by, interacted:labelOf(target)};
    for (const change of changes) {
      const other = objects.get(change?.entity_id);
      if (!other || other.id === target.id) continue;
      for (const [key, name] of publicChanges) {
        const before = flag(change.before?.state?.[key]), after = flag(change.after?.state?.[key]);
        if (before !== null && after !== null && before !== after) {
          fact.also_observed = {target:labelOf(other), field:name, value:after};
          break;
        }
      }
      if (fact.also_observed) break;
    }
    if (Buffer.byteLength(JSON.stringify(fact)) > 320) continue;
    if (related) return fact;
    fallback ??= fact;
  }
  return fallback;
}

// Initialize at the current event cursor on entry. A re-ranked old episode or
// an ACK arriving after a boundary change cannot start a new conversation.
export class DiscoveryCursor {
  sample(observation, fact) {
    const c = observation.agent_context;
    const boundary = JSON.stringify([observation.map_instance_id, c.observation_session,
      c.respawn_epoch ?? 0, [...c.active_scope_ids].sort()]);
    if (this.boundary !== boundary) {
      this.boundary = boundary;
      this.floor = c.experience_sequence;
    }
    const episode = fact?.also_observed && c.related_episodes?.find(e => e.episode_id === fact.event);
    if (!episode || episode.trigger_sequence <= this.floor) return null;
    return {boundary, sequence:episode.trigger_sequence, event:fact.event};
  }
  consume(discovery) {
    if (!discovery || this.boundary !== discovery.boundary || discovery.sequence <= this.floor) return false;
    this.floor = discovery.sequence;
    return true;
  }
}
// Possible role handoffs are planning evidence. Distances don't establish
// the player's route or grant the AI access from a hypothetical new position.
export function exchangeHandoffs(scene,memory){
  const patterns=memory?.witnessed_patterns?.filter(p=>p.effect==='companions_exchanged_positions')??[];
  if(!patterns.length || !scene.spatial?.relations)return [];
  const subjects=new Map(scene.spatial.subjects.map(s=>[s.id,s.role]));
  const distances=new Map(scene.spatial.relations.map(r=>[r.target_id,
    Object.fromEntries(r.from.map(v=>[subjects.get(v.subject_id),v.distance_m]))]));
  const switches=scene.objects.filter(o=>o.state?.interaction_actor==='player')
    .map(o=>({o,pattern:patterns.find(p=>p.kind===o.state.kind && p.color===o.state.color),range:distances.get(o.id)?.player}))
    .filter(x=>x.pattern && Number.isFinite(x.range)).sort((a,b)=>a.range-b.range);
  if(!switches.length)return [];
  const nearest=switches[0];
  return scene.objects.filter(o=>o.state?.kind==='lever' && o.state.interaction_actor==='ai' &&
      o.state.approach_route==='blocked' && o.state.device_active===false)
    .map(o=>({o,d:distances.get(o.id)})).filter(({d})=>Number.isFinite(d?.player)&&Number.isFinite(d.agent)&&d.player<d.agent)
    .sort((a,b)=>a.d.player-b.d.player).slice(0,2)
    .map(({o,d})=>({player_switch:nearest.o.id,blocked_ai_target:o.id,prior_exchange_ids:nearest.pattern.example_ids,
      player_distance_to_switch_m:nearest.range,player_distance_to_ai_target_m:d.player,ai_distance_to_target_m:d.agent,
      status:'possible_handoff_recheck_both_routes_after_exchange'}));
}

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

const publicChanges = new Map([
  ['property.bDoorOpen', 'door_open'], ['property.bMoving', 'moving'],
  ['property.bEffectActive', 'effect_active'], ['property.bAtEnd', 'at_end']
]);
const flag = value => value === true || value === 'True' ? true :
  value === false || value === 'False' ? false : null;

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

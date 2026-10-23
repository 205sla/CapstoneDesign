// Synthetic fixtures; never evidence of engine or model execution.
const identity = { schema_version: 2, session_id: 'session-1', map_instance_id: 'map-1' };
export function example(interaction = null) {
  const action = interaction ? { action: 'interact', target_id: 'lever-1', arguments: { interaction_id: interaction } } : { action: 'move_to', target_id: 'lever-1', arguments: {} };
  const observation = { ...identity, observation_revision: 1, observed_at: '2026-10-23T00:00:00Z', observer_id: 'npc-1', map_id: 'fixture', coordinate_frame: { kind: 'world', unit: 'cm', origin: [0, 0, 0], axes: { x: 'forward', y: 'right', z: 'up' }, handedness: 'left' }, known_objects: [{ id: 'lever-1', kind: interaction === 'hold' ? 'plate' : 'lever', label: 'Example target', position: [100, 0, 0], visibility: 'visible', state: {}, capabilities: { move_to: true, interactions: ['activate_once', 'hold'], interaction_actor: 'ai' } }], available_actions: [{ ...action, candidate_id: 'candidate-1', guard_token: 'guard-1', depends_on: ['lever-1'] }], execution_idle: true };
  const request = { ...identity, request_id: 'request-1', task_id: 'task-1', task_epoch: 1, observation_revision: 1 };
  const input = { ...request, user_request: { text: 'Fixture request', utterance_ids: [], source: 'text' }, dialogue: [], memory: [], observation, current_execution: null, recent_results: [] };
  const decision = { ...request, kind: 'action', candidate_id: 'candidate-1', action };
  const command = { ...request, operation_id: 'operation-1', candidate_id: 'candidate-1', action, guard_token: 'guard-1', deadline_unix_ms: 2000 };
  const base = { ...identity, task_id: 'task-1', task_epoch: 1, operation_id: 'operation-1' };
  const accepted = { ...base, sequence: 1, status: 'accepted', phase: null, result: null, error: null };
  const completed = { ...base, sequence: 2, status: 'completed', phase: null, result: { confirmed: true, ...(interaction ? { interaction_applied: true } : { arrived: true }) }, error: null };
  const entries = [{ type: 'hello', value: { ...identity, supported_actions: ['move_to', 'interact'] } }, { type: 'decision_input', value: input }, { type: 'decision_response', value: decision }, { type: 'observation', value: structuredClone(observation) }, { type: 'execution_command', value: command }, { type: 'execution_event', value: accepted }];
  if (interaction === 'hold') entries.push(
    { type: 'execution_event', value: { ...base, sequence: 2, status: 'running', phase: 'holding', result: { confirmed: true, contact_held: true }, error: null } },
    { type: 'cancel', value: base },
    { type: 'execution_event', value: { ...base, sequence: 3, status: 'cancelled', phase: null, result: { confirmed: true, stopped: true, released: true }, error: null } },
  ); else entries.push({ type: 'execution_event', value: completed });
  return { now_unix_ms: 1000, entries };
}

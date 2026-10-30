import { mockObservation } from '../../src/coordinator/mock.mjs';
const envelope = input => Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k => [k,input[k]]));
export function validGradeFixture() {
  const context = { schema_version: 1, session_id: 's', map_instance_id: 'm', observer_id: 'npc' };
  const observation = mockObservation(context), targetId = 'fixture_plate';
  observation.available_actions.push({ candidate_id: 'interact_1', action: 'interact', target_id: targetId, arguments: {}, guard_token: 'g', depends_on: [targetId] });
  const input = { schema_version: 1, session_id: 's', map_instance_id: 'm', request_id: 'r', task_id: 't', task_epoch: 1,
    observation_revision: 1, request_phase: 'selection', user_request: { text: '작동해 줘', source: 'text', utterance_ids: [] },
    dialogue: [], memory: [], observation, current_execution: null, recent_results: [] };
  const action = { action: 'interact', target_id: targetId, arguments: {} };
  const response = { ...envelope(input), kind: 'action', candidate_id: 'interact_1', action };
  const command = { ...envelope(input), operation_id: 'op', candidate_id: 'interact_1', action, guard_token: 'g', deadline_unix_ms: Date.now() + 10000 };
  const event = { schema_version: 1, session_id: 's', map_instance_id: 'm', operation_id: 'op', task_id: 't', task_epoch: 1,
    sequence: 2, status: 'completed', phase: null, error: null, result: { confirmed: true, detail: 'actual interaction', arrived: true, interaction_applied: true } };
  return { specification: { expected_goal: 'interaction', event: 'none' }, targetId, commands: [command], events: [event],
    decisions: [{ input, response }], mutation: { ok: true, trigger_verified: true },
    initial: { target: { id: targetId, actor_path: '/Game/Fixture.Target', active: false, position: [300,0,0] }, npc: { position: [0,0,0] } },
    final: { target: { id: targetId, actor_path: '/Game/Fixture.Target', active: true, position: [300,0,0] }, npc: { position: [180,0,0] } },
    policyResult: { terminal: { task_id: 't', task_epoch: 1, state: 'completed' }, replans: 0, final_operation: { ...event, action } } };
}

import { mkdir, writeFile } from 'node:fs/promises';
import { schemas } from '../src/coordinator/contracts.mjs';
import { mockObservation } from '../src/coordinator/mock.mjs';

const folder = new URL('../docs/coordinator/contracts/', import.meta.url);
await mkdir(folder, { recursive: true });
const context = { schema_version: 1, session_id: 'session_sample', map_instance_id: 'map_run_sample', observer_id: 'companion_sample' };
const observation = mockObservation(context); observation.observed_at = '2026-09-30T00:00:00.000Z';
const identity = { schema_version: 1, session_id: context.session_id, map_instance_id: context.map_instance_id,
  request_id: 'decision_sample', task_id: 'task_sample', task_epoch: 1, observation_revision: 1 };
const action = { action: 'hold_plate', target_id: 'fixture_plate', arguments: { until: 'player_passed', exit_id: 'fixture_exit' } };
const examples = {
  observation,
  decision_input: { ...identity, user_request: { text: '내가 문을 통과할 때까지 파란 발판을 밟고 있어', utterance_ids: ['utterance_sample'], source: 'text' },
    dialogue: [{ utterance_id: 'utterance_sample', speaker: 'user', text: '파란 발판을 밟고 있어', task_id: 'task_sample',
      source: 'confirmed_text', status: 'confirmed', start_ms: null, end_ms: null },
    { utterance_id: 'assistant_sample', speaker: 'assistant', text: '확인할게', task_id: 'task_sample',
      source: 'live_transcript', status: 'fragment', start_ms: 100, end_ms: 200 }],
    memory: [{ source: 'user_request', task_id: 'task_sample', text: '플레이어 통과까지 유지' }],
    observation, current_execution: null, recent_results: [] },
  decision_response: { ...identity, kind: 'action', candidate_id: 'hold_1', action },
  execution_command: { ...identity, operation_id: 'operation_sample', candidate_id: 'hold_1', action,
    guard_token: 'guard_1', deadline_unix_ms: 1790726405000 },
  execution_event: { schema_version: 1, session_id: context.session_id, map_instance_id: context.map_instance_id,
    task_id: 'task_sample', task_epoch: 1, operation_id: 'operation_sample', sequence: 4, status: 'running', phase: 'waiting_for_player',
    result: { confirmed: true, detail: '실제 접촉 확인 후 통과 대기', arrived: true, plate_held: true }, error: null },
};
for (const [name, schema] of Object.entries(schemas)) {
  await writeFile(new URL(`${name}.schema.json`, folder), JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', title: `Provisional ${name} v1`, ...schema }, null, 2) + '\n');
  await writeFile(new URL(`${name}.valid.json`, folder), JSON.stringify(examples[name], null, 2) + '\n');
  await writeFile(new URL(`${name}.invalid.json`, folder), JSON.stringify({ ...examples[name], schema_version: 99 }, null, 2) + '\n');
}
await writeFile(new URL('decision_response.ask.json', folder), JSON.stringify({ ...identity, kind: 'ask', question: '어느 발판인가요?' }, null, 2) + '\n');
await writeFile(new URL('execution_event.failed.json', folder), JSON.stringify({ ...examples.execution_event, status: 'failed', phase: null,
  result: { confirmed: true, detail: '실제 이동 실패' }, error: 'navigation_failed' }, null, 2) + '\n');
await writeFile(new URL('semantic-failures.json', folder), JSON.stringify([
  { name: 'hidden_target', expected: 'undisclosed_action_target', description: 'known_objects에서 fixture_exit을 제거하고 행동 후보의 exit_id는 유지' },
  { name: 'invented_arguments', expected: 'action_not_available', description: '유효한 hold_plate args의 exit_id를 관측의 다른 ID로 교체' },
  { name: 'arrival_only', expected: 'hold_not_completed', event: { ...examples.execution_event, status: 'completed', phase: null,
    result: { confirmed: true, detail: '도착만 확인', arrived: true } } },
], null, 2) + '\n');
console.log('Exported provisional schemas and samples to LiveDemo/docs/coordinator/contracts');

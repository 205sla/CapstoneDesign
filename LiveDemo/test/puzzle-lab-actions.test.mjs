import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { schemas, validate, validateObservation, allowedCandidate, revalidateDecision } from '../src/coordinator/contracts.mjs';
import { mockObservation } from '../src/coordinator/mock.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';

const context = { schema_version: 1, session_id: 'lab_session', map_instance_id: 'lab_instance', observer_id: 'companion' };
test('generated schemas match runtime contracts after Puzzle Lab extension', async () => {
  for (const [name, schema] of Object.entries(schemas)) {
    const saved = JSON.parse(await readFile(new URL(`../docs/coordinator/contracts/${name}.schema.json`, import.meta.url)));
    const { $schema, title, ...runtime } = saved;
    assert.deepEqual(runtime, schema, name);
  }
});
function fixture(action) {
  const observation = mockObservation(context);
  observation.map_id = 'puzzle_lab';
  observation.known_objects = [{ id: 'entity-device', kind: 'interactable', label: '레버 1', position: [0, 0, 0],
    visibility: 'visible', state: { device_active: false } }];
  observation.available_actions = [{ candidate_id: `${action}:entity-device`, action, target_id: 'entity-device', arguments: {},
    guard_token: 'guard', depends_on: ['entity-device'] }];
  const input = { schema_version: 1, session_id: context.session_id, map_instance_id: context.map_instance_id,
    request_id: 'request', task_id: 'task', task_epoch: 1, observation_revision: observation.observation_revision,
    user_request: { text: '레버 1과 한 번 상호작용해', utterance_ids: [], source: 'text' },
    dialogue: [], memory: [], observation, current_execution: null, recent_results: [] };
  return { observation, input };
}

test('Puzzle Lab empty-argument actions are exact allowlists, not arbitrary function calls', () => {
  for (const name of ['interact', 'occupy_plate']) {
    const { observation, input } = fixture(name);
    validateObservation(observation, context); validate('decision_input', input);
    const candidate = observation.available_actions[0];
    const decision = { candidate_id: candidate.candidate_id, action: { action: name, target_id: 'entity-device', arguments: {} } };
    assert.equal(allowedCandidate(decision, observation), candidate);
    const changed = structuredClone(observation); changed.observation_revision++;
    changed.known_objects[0].state.device_active = true;
    assert.throws(() => revalidateDecision(decision, observation, changed), /execution_precondition_changed/);
    const hidden = structuredClone(observation); hidden.known_objects[0].visibility = 'remembered';
    assert.throws(() => validateObservation(hidden, context), /undisclosed_action_target/);
    const extra = structuredClone(input); extra.observation.available_actions[0].arguments.force = true;
    assert.throws(() => validate('decision_input', extra), /invalid_schema/);
    decision.action.action = 'execute_blueprint_function';
    assert.throws(() => allowedCandidate(decision, observation), /action_not_available/);
  }
  // Existing passage-long action still requires its own distinct arguments.
  assert.equal(schemas.execution_command.properties.action.anyOf.some((s) => s.properties.action.const === 'hold_plate'), true);
});

test('Puzzle Lab action model receives new candidates and no hardcoded old door solution (offline fake fetch)', async () => {
  for (const name of ['interact', 'occupy_plate']) {
    const { input, observation } = fixture(name);
    let body;
    const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'offline-fixture',
      fetchImpl: async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
          content: JSON.stringify({ kind: 'action', candidate_id: observation.available_actions[0].candidate_id }),
        } }] }), { headers: { 'content-type': 'application/json' } });
      } });
    const result = await model.decide(input);
    assert.equal(result.action.action, name);
    assert.deepEqual(result.action.arguments, {});
    assert.match(body.messages[0].content, /occupy_plate/);
    assert.doesNotMatch(body.messages[0].content, /문을 열거나 통과하도록 돕는 요청은 AI 발판의 hold_plate/);
    assert.doesNotMatch(JSON.stringify(body.messages), /example:hold_ai/);
    assert.deepEqual(body.response_format.json_schema.schema.anyOf[0].properties.candidate_id.enum,
      [observation.available_actions[0].candidate_id]);
  }
});

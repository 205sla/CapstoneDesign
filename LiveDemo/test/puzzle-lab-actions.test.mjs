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
          content: JSON.stringify({ desired_device_active: null, kind: 'action', candidate_id: JSON.parse(body.messages.at(-1).content).available_candidates[0].candidate_id }),
        } }] }), { headers: { 'content-type': 'application/json' } });
      } });
    const result = await model.decide(input);
    assert.equal(result.action.action, name);
    assert.equal(result.candidate_id, observation.available_actions[0].candidate_id);
    assert.deepEqual(result.action.arguments, {});
    assert.match(body.messages[0].content, /occupy_plate/);
    assert.doesNotMatch(body.messages[0].content, /문을 열거나 통과하도록 돕는 요청은 AI 발판의 hold_plate/);
    assert.doesNotMatch(JSON.stringify(body.messages), /example:hold_ai/);
    assert.deepEqual(body.response_format.json_schema.schema.anyOf[0].properties.candidate_id.enum,
      [JSON.parse(body.messages.at(-1).content).available_candidates[0].candidate_id]);
  }
});

test('a literal missing or different Lab target cannot be silently substituted by a schema-valid candidate', async () => {
  for (const [label, request, expected] of [
    ['BP_LabLever', 'BP_LabPlate 발판을 밟아 줘', 'ask'],
    ['BP_LabPlate2', 'BP_LabPlate 발판을 밟아 줘', 'ask'],
    ['BP_LabPlate2', 'BP_LabPlate2 발판을 밟아 줘', 'action'],
  ]) {
    const { input, observation } = fixture('occupy_plate');
    observation.known_objects[0].label = label;
    input.user_request.text = request;
    const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'offline-fixture',
      fetchImpl: async (_url, options) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ desired_device_active: null, kind: 'action', candidate_id: JSON.parse(JSON.parse(options.body).messages.at(-1).content).available_candidates[0].candidate_id }),
      } }] })) });
    assert.equal((await model.decide(input)).kind, expected);
  }
});

test('Lab model context preserves current facts and whole recent utterances while bounding old history', async () => {
  const { input, observation } = fixture('occupy_plate');
  input.dialogue = Array.from({ length: 20 }, (_, i) => ({ speaker: i % 2 ? 'assistant' : 'user', text: `${i}:` + '과거 대화 '.repeat(70), utterance_id: `old-${i}` }));
  input.dialogue.at(-1).text = '발판을 밟지 마. 설명만 해 줘.';
  input.recent_results = Array.from({ length: 20 }, (_, i) => ({ operation_id: `old-${i}`, action: { action: 'wait', target_id: null, arguments: { duration_ms: 1000 } }, status: 'completed', result: { confirmed: true } }));
  const original = structuredClone(input);
  let payload;
  const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'offline-fixture',
    fetchImpl: async (_url, options) => {
      payload = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"kind":"keep_current"}' } }] }));
    } });
  await model.decide(input);
  const compact = payload.decision_input;
  assert.deepEqual(compact.user_request, original.user_request);
  assert.deepEqual(compact.observation.known_objects, original.observation.known_objects);
  assert.equal(compact.observation.available_actions, undefined);
  assert.ok(compact.dialogue.length <= 6);
  assert.ok(compact.dialogue.reduce((n, d) => n + d.text.length, 0) <= 2000);
  assert.equal(compact.dialogue.at(-1).text, input.dialogue.at(-1).text, 'never truncate a negation');
  assert.equal(compact.recent_results.length, 4);
  assert.equal(compact.history_window.omitted_results, 16);
  assert.equal(compact.history_window.omitted_dialogue, 20 - compact.dialogue.length);
  assert.equal(payload.available_candidates[0].guard_token, undefined);
  assert.equal(payload.available_candidates[0].target_label, observation.known_objects[0].label);
  assert.deepEqual(input, original, 'runtime validation still owns complete guards and history');
});

test('Lab display keys stay unique and map only to the exact current guarded candidate', async () => {
  const { input, observation } = fixture('occupy_plate');
  const original = observation.available_actions[0];
  observation.known_objects[0].view_context = { player_right_m: -3, player_forward_m: 1, player_distance_m: 4 };
  observation.known_objects.push({ ...structuredClone(observation.known_objects[0]), id: 'other-device',
    view_context: { player_right_m: 3, player_forward_m: 1, player_distance_m: 4 } });
  observation.available_actions.push({ ...structuredClone(original), candidate_id: 'occupy_plate:other-device', target_id: 'other-device',
    guard_token: 'different-guard', depends_on: ['other-device'] });
  let reply, keys;
  const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'offline-fixture',
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      keys = JSON.parse(body.messages.at(-1).content).available_candidates.map(c => c.candidate_id);
      assert.equal(new Set(keys).size, 2, 'duplicate target labels cannot collide');
      if (!reply) { assert.match(keys[0], /왼쪽 발판 밟기/); assert.match(keys[1], /오른쪽 발판 밟기/); }
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ desired_device_active: null, kind: 'action', candidate_id: reply ?? keys[1] }),
      } }] }));
    } });
  const result = await model.decide(input);
  assert.equal(result.candidate_id, 'occupy_plate:other-device');
  assert.equal(allowedCandidate(result, observation).guard_token, 'different-guard');
  reply = original.candidate_id;
  await assert.rejects(model.decide(input), /action_not_available/, 'raw IDs cannot bypass the model-facing allowlist');
  reply = keys[1]; observation.available_actions.reverse();
  await assert.rejects(model.decide(input), /action_not_available/, 'a display key from an older candidate ordering is rejected');
});

test('a model-stated desired device state cannot toggle an already satisfied observation', async () => {
  for (const [active, desired, expected] of [[false,false,'ask'],[true,true,'ask'],[true,false,'action'],[false,true,'action'],[false,null,'action']]) {
    const {input,observation}=fixture('interact');
    observation.known_objects[0].state.device_active=active;
    const model = new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'fixture',fetchImpl:async (_url,options)=>{
      const body=JSON.parse(options.body), payload=JSON.parse(body.messages.at(-1).content);
      assert.equal(payload.available_candidates[0].target_device_active,active);
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
        desired_device_active:desired,kind:'action',candidate_id:payload.available_candidates[0].candidate_id,
      })}}]}));
    }});
    const result=await model.decide(input);
    assert.equal(result.kind,expected);
    if(expected==='ask') assert.equal('action' in result,false);
  }
});

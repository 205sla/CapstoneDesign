import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { ChatActionModel, discoveredChatModel } from '../src/coordinator/chat-action-model.mjs';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { MockWorld, mockObservation } from '../src/coordinator/mock.mjs';

const input = JSON.parse(await readFile(new URL('../docs/coordinator/contracts/decision_input.valid.json', import.meta.url)));
const content = (value, finish_reason = 'stop') => JSON.stringify({ choices: [{ finish_reason, message: { content: JSON.stringify(value) } }] });
const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn) { for (let i = 0; i < 200; i++) { if (fn()) return; await pause(); } assert.fail('timed out'); }
async function backend(t, handler) {
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const part of req) chunks.push(part);
    await handler(JSON.parse(Buffer.concat(chunks)), res);
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
}

test('SJY chat HTTP adapter supplies full context and copies only the exact advertised candidate', async (t) => {
  let received;
  const candidate = input.observation.available_actions[0];
  const url = await backend(t, (body, res) => { received = body; res.end(content({ kind: 'action', candidate_id: candidate.candidate_id })); });
  const result = await new ChatActionModel({ url, model: 'fixture' }).decide(input);
  assert.equal(received.model, 'fixture'); assert.equal(received.stream, false);
  assert.deepEqual(JSON.parse(received.messages.at(-1).content).decision_input, input);
  assert.equal(result.request_id, input.request_id);
  assert.deepEqual(result.action, { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments });
});

test('chat decoding allows only the current request candidates and leaves no action branch when none are available', async (t) => {
  const requests = [];
  const url = await backend(t, (body, res) => {
    requests.push(body);
    assert.equal(body.response_format.type, 'json_schema');
    assert.equal(body.response_format.json_schema.strict, true);
    const schema = body.response_format.json_schema.schema;
    const action = schema.anyOf?.find((entry) => entry.properties.kind.const === 'action');
    const ids = JSON.parse(body.messages.at(-1).content).available_candidates.map((candidate) => candidate.candidate_id);
    if (ids.length) {
      assert.deepEqual(action.properties.candidate_id.enum, ids);
      assert.equal(action.additionalProperties, false);
      res.end(content({ kind: 'action', candidate_id: ids[0] }));
    } else {
      assert.equal(action, undefined); assert.equal(schema.properties.kind.const, 'ask');
      res.end(content({ kind: 'ask', question: '지금 가능한 행동이 없어요. 잠시 기다릴까요?' }));
    }
  });
  const model = new ChatActionModel({ url, model: 'fixture' });
  const first = await model.decide(input);
  const changed = structuredClone(input);
  changed.observation.available_actions.forEach((candidate) => { candidate.candidate_id = `fresh:${candidate.candidate_id}`; });
  const second = await model.decide(changed);
  assert.notEqual(first.candidate_id, second.candidate_id);
  changed.observation.available_actions = [];
  const empty = await model.decide(changed);
  assert.equal(empty.kind, 'ask'); assert.equal('action' in empty, false);
  assert.equal(requests.length, 3);
});

test('SJY chat adapter refuses invented candidates, extra actions, truncation, invalid JSON and HTTP failures', async (t) => {
  let mode;
  const url = await backend(t, (_body, res) => {
    if (mode === 'http') { res.statusCode = 500; res.end('private error'); }
    else if (mode === 'json') res.end('bad JSON');
    else if (mode === 'size') res.end('x'.repeat(70000));
    else res.end(content(mode === 'extra' ? { kind: 'action', candidate_id: 'x', code: 'run' } :
      { kind: 'action', candidate_id: mode === 'example' ? 'example:hold_ai' : 'invented' }, mode === 'truncated' ? 'length' : 'stop'));
  });
  const model = new ChatActionModel({ url, model: 'fixture' });
  for (const [key, error] of [['http', 'model_http_error'], ['json', 'model_invalid_json'], ['size', 'model_response_too_large'],
    ['extra', 'model_invalid_decision'], ['truncated', 'model_incomplete'], ['invented', 'action_not_available'], ['example', 'action_not_available']]) {
    mode = key; await assert.rejects(model.decide(input), new RegExp(error));
  }
});

test('clarification stays a question and never emits movement', async (t) => {
  const url = await backend(t, (_body, res) => res.end(content({ kind: 'ask', question: '어느 발판인가요?' })));
  const response = await new ChatActionModel({ url, model: 'fixture' }).decide(input);
  assert.equal(response.kind, 'ask'); assert.equal('action' in response, false);
});

test('new command waits for cancelled HTTP inference to settle; stale decision never executes', async (t) => {
  const responses = []; let inFlight = 0, maximum = 0;
  const url = await backend(t, (body, res) => {
    inFlight++; maximum = Math.max(maximum, inFlight);
    responses.push(() => { inFlight--; res.end(content({ kind: 'action', candidate_id: JSON.parse(body.messages.at(-1).content).decision_input.observation.available_actions[0].candidate_id })); });
  });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: new ChatActionModel({ url, model: 'fixture' }) });
  t.after(() => runtime.close());
  let executions = 0; runtime.coordinator.on('execution_command', () => executions++);
  runtime.submit({ command_id: 'one', text: '첫 번째 이동' }); await until(() => responses.length === 1);
  runtime.cancel(); runtime.submit({ command_id: 'two', text: '두 번째 이동' });
  await pause(30); assert.equal(responses.length, 1); assert.equal(executions, 0); assert.equal(runtime.coordinator.modelUnsettled, true);
  responses[0](); await until(() => responses.length === 2); assert.equal(executions, 0);
  responses[1](); await until(() => executions === 1);
  assert.equal(runtime.coordinator.task.command_id, 'two'); assert.equal(maximum, 1);
});

test('failed transport after cancellation retains the unresolved-model lock', async (t) => {
  let reject;
  const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'fixture',
    fetchImpl: () => new Promise((_resolve, fail) => { reject = fail; }) });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: model }); t.after(() => runtime.close());
  runtime.submit({ command_id: 'one', text: '이동' }); await until(() => reject);
  runtime.cancel(); reject(new Error('network disconnected')); await pause(20);
  assert.equal(runtime.coordinator.modelUnsettled, true);
  assert.throws(() => runtime.restart(), /previous_model_work_unresolved/);
});

class Socket extends EventEmitter {
  readyState = 1; sent = [];
  send(bytes) {
    const message = JSON.parse(bytes); this.sent.push(message);
    if (message.type === 'game.observation.request') queueMicrotask(() => this.emit('message', Buffer.from(JSON.stringify({
      type: 'game.observation', request_id: message.request_id, observation: mockObservation(message.context) }))));
  }
}
const hello = (action_model) => ({ game: { schema_version: 1, map_instance_id: 'map', observer_id: 'npc', action_model } });
test('model discovery is loopback only; explicit contract config and injected fixtures take precedence', async (t) => {
  assert.throws(() => discoveredChatModel({ protocol: 'chat_completions', url: 'https://untrusted.example/api', model: 'x' }), /nonlocal/);
  const url = await backend(t, (_body, res) => res.end(content({ kind: 'ask', question: '대상은?' })));
  const discovered = { protocol: 'chat_completions', url, model: 'fixture' };
  for (const [extra, injected, expected] of [[{}, null, 'chat_completions'], [{ ACTION_MODEL_URL: url }, null, 'contract_http'], [{}, { decide() {} }, 'injected']]) {
    const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'unreal', ...extra }, actionModel: injected });
    runtime.attachUnreal(new Socket(), hello(discovered)); assert.equal(runtime.snapshot().model, expected); runtime.close();
  }
});

test('Tab/shortcut socket input is session-bound and duplicate stop cannot cancel a newer command', async (t) => {
  const url = await backend(t, (_body, res) => res.end(content({ kind: 'ask', question: '어느 발판인가요?' })));
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'unreal' } }); t.after(() => runtime.close());
  const socket = new Socket(); runtime.attachUnreal(socket, hello({ protocol: 'chat_completions', url, model: 'fixture' }));
  const send = (body) => socket.emit('message', Buffer.from(JSON.stringify({ type: 'game.input.request', ...runtime.coordinator.context, ...body })));
  send({ session_id: 'old', command_id: 'stale', kind: 'submit', text: '이동' }); assert.equal(runtime.coordinator.task, null);
  send({ command_id: 'first', kind: 'submit', text: '그 발판' }); await until(() => runtime.coordinator.task?.state === 'asking');
  assert.equal(socket.sent.at(-1).question, '어느 발판인가요?');
  send({ command_id: 'stop1', kind: 'cancel' });
  send({ command_id: 'second', kind: 'submit', text: 'AI 발판' }); await until(() => runtime.coordinator.task?.state === 'asking');
  const epoch = runtime.coordinator.epoch;
  send({ command_id: 'stop1', kind: 'cancel' }); assert.equal(runtime.coordinator.epoch, epoch);
  send({ command_id: 'second', kind: 'submit', text: '다른 내용' }); assert.equal(socket.sent.at(-1).error, 'command_id_conflict');
  assert.equal(runtime.coordinator.task.text, 'AI 발판');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { ChatActionModel, discoveredChatModel } from '../src/coordinator/chat-action-model.mjs';
import { HttpActionModel } from '../src/coordinator/adapters.mjs';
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

test('recovery admission cannot promote past instructions or an unverified assistant promise into current intent', async t => {
  const recovered = structuredClone(input);
  recovered.request_phase = 'admission'; recovered.user_request.source = 'voice_recovered';
  recovered.user_request.text = '내가 문을';
  recovered.dialogue.push({ speaker: 'assistant', text: '접수했어. 발판을 밟고 있을게.' });
  const before = structuredClone(recovered), payloads = [];
  const url = await backend(t, (body, res) => {
    payloads.push(JSON.parse(body.messages.at(-1).content));
    res.end(content({ kind: 'ask', question: '문에서 무엇을 해 드릴까요?' }));
  });
  const model = new ChatActionModel({ url, model: 'fixture' });
  assert.equal((await model.decide(recovered)).kind, 'ask');
  const sent = payloads[0].decision_input;
  assert.equal(sent.user_request.text, '내가 문을');
  assert.deepEqual(sent.current_execution, recovered.current_execution);
  assert.deepEqual(sent.observation, recovered.observation);
  assert.deepEqual(sent.dialogue, []); assert.deepEqual(sent.memory, []);
  assert.deepEqual(recovered, before, 'coordinator history must remain intact');
  recovered.request_phase = 'selection'; await model.decide(recovered);
  assert.deepEqual(payloads[1].decision_input, recovered, 'admitted selection retains the full context');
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
      assert.equal(action, undefined); assert.ok(schema.anyOf.some(branch => branch.properties.kind.const === 'ask'));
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

test('admission HTTP schema permits intent only and rejects a candidate even if the server ignores decoding constraints', async t => {
  const request = structuredClone(input); request.request_phase = 'admission';
  request.observation.execution_idle = false; request.observation.available_actions = [];
  let kind = 'keep_current';
  const url = await backend(t, (body, res) => {
    const branches = body.response_format.json_schema.schema.anyOf;
    assert.equal(branches.some(branch => branch.properties.kind.const === 'action'), false);
    assert.deepEqual(branches.find(branch => branch.properties.kind.enum).properties.kind.enum, ['keep_current', 'replace', 'cancel']);
    res.end(content(kind === 'action' ? { kind, candidate_id: 'invented' } : { kind }));
  });
  const model = new ChatActionModel({ url, model: 'fixture' });
  for (kind of ['keep_current', 'replace', 'cancel']) assert.equal((await model.decide(request)).kind, kind);
  kind = 'action'; await assert.rejects(model.decide(request), /model_invalid_decision/);
});

test('a question at the advertised decoding limit satisfies the coordinator contract', async (t) => {
  let character, extra = 0;
  const url = await backend(t, (body, res) => {
    const schema = body.response_format.json_schema.schema;
    const question = schema.anyOf.find(branch => branch.properties.kind.const === 'ask').properties.question;
    res.end(content({ kind: 'ask', question: character.repeat(question.maxLength + extra) }));
  });
  for (character of ['a', '😀']) {
    const result = await new ChatActionModel({ url, model: 'fixture' }).decide(input);
    assert.equal(result.kind, 'ask'); assert.equal('action' in result, false);
    assert.equal([...result.question].length, 300);
  }
  extra = 1;
  for (character of ['a', '😀']) {
    await assert.rejects(new ChatActionModel({ url, model: 'fixture' }).decide(input), /invalid_schema/);
  }
});

test('HTTP disconnect before cancellation does not release unconfirmed remote model work', async (t) => {
  for (const Model of [ChatActionModel, HttpActionModel]) {
  let requests = 0, active = 0, maximum = 0, completeFirst;
  const url = await backend(t, async (_body, res) => {
    requests++; active++; maximum = Math.max(maximum, active);
    if (requests === 1) {
      const work = new Promise(resolve => { completeFirst = resolve; });
      res.destroy(); await work; active--; return;
    }
    res.end(content({ kind: 'ask', question: '어느 발판인가요?' })); active--;
  });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: new Model({ url, model: 'fixture' }) });
  t.after(() => { completeFirst?.(); runtime.close(); });
  runtime.submit({ command_id: 'first', text: '첫 이동' });
  await until(() => runtime.coordinator.task?.state === 'failed');
  assert.equal(active, 1);
  runtime.submit({ command_id: 'second', text: '다음 이동' }); await pause(30);
  assert.equal(requests, 1); assert.equal(maximum, 1);
  assert.equal(runtime.coordinator.task.state, 'blocked'); assert.equal(runtime.coordinator.modelUnsettled, true);
  assert.throws(() => runtime.restart(), /previous_model_work_unresolved/);
  }
});

test('an adapter-owned timeout and an interrupted body retain the remote-work lock', async (t) => {
  for (const mode of ['timeout', 'body', 'size']) {
    let requests = 0;
    const url = await backend(t, (_body, res) => {
      requests++;
      if (mode === 'body') { res.writeHead(200); res.write('{"choices":['); setTimeout(() => res.destroy(), 10); }
      if (mode === 'size') res.end('x'.repeat(70000));
    });
    const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_MODEL_TIMEOUT_MS: '1000' },
      actionModel: new ChatActionModel({ url, model: 'fixture', timeoutMs: 200 }) });
    t.after(() => runtime.close());
    runtime.submit({ command_id: 'first', text: '첫 요청' }); await until(() => runtime.coordinator.task.state === 'failed');
    assert.equal(runtime.coordinator.task.error, mode === 'size' ? 'model_response_too_large' : 'model_transport_unconfirmed');
    assert.equal(runtime.coordinator.modelUnsettled, true, mode);
    runtime.submit({ command_id: 'second', text: '다음 요청' }); await pause(20);
    assert.equal(requests, 1, mode); assert.equal(runtime.coordinator.task.state, 'blocked', mode);
  }
});

test('complete HTTP/JSON errors release model work while failed connection establishment can be retried', async (t) => {
  let mode = 'http';
  const server = createServer(async (req, res) => {
    for await (const _ of req) { /* Drain request before sending a completed response. */ }
    if (mode === 'http') { res.statusCode = 500; res.end('unavailable'); }
    else if (mode === 'json') res.end('invalid json');
    else res.end(content({ kind: 'ask', question: '어느 발판인가요?' }));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' },
    actionModel: new ChatActionModel({ url: `http://127.0.0.1:${port}/v1/chat/completions`, model: 'fixture' }) });
  t.after(() => runtime.close());
  runtime.submit({ command_id: 'offline', text: '서버 시작 전 요청' }); await until(() => runtime.coordinator.task.state === 'failed');
  assert.equal(runtime.coordinator.task.error, 'model_connection_failed'); assert.equal(runtime.coordinator.modelUnsettled, false);
  server.listen(port, '127.0.0.1'); await once(server, 'listening');
  for (mode of ['http', 'json', 'ok']) {
    runtime.submit({ command_id: mode, text: `다음 요청 ${mode}` });
    await until(() => ['failed', 'asking'].includes(runtime.coordinator.task.state));
    assert.equal(runtime.coordinator.modelUnsettled, false, mode);
    assert.equal(runtime.coordinator.task.state, mode === 'ok' ? 'asking' : 'failed', mode);
  }
  assert.equal(runtime.world.executions.length, 0);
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

test('late connection refusal after cancel is distinguishable from uncertain remote transport failure', async (t) => {
  let reject;
  const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'fixture',
    fetchImpl: () => new Promise((_resolve, fail) => { reject = fail; }) });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: model }); t.after(() => runtime.close());
  runtime.submit({ command_id: 'one', text: '이동' }); await until(() => reject);
  runtime.cancel(); reject(new TypeError('fetch failed', { cause: Object.assign(new Error('connect failed'), { code: 'ECONNREFUSED' }) }));
  await runtime.coordinator.pumpPromise;
  assert.equal(runtime.coordinator.modelUnsettled, false);
  assert.doesNotThrow(() => runtime.restart());
});

test('multi-address connection failures permit retry only when every attempt failed before sending', async () => {
  const connect = code => Object.assign(new Error('address attempt failed'), { code, syscall: 'connect' });
  const read = Object.assign(new Error('body interrupted'), { code: 'ETIMEDOUT', syscall: 'read' });
  for (const [errors, unconfirmed] of [
    [[connect('ETIMEDOUT'), connect('ECONNREFUSED')], false],
    [[connect('ECONNREFUSED'), read], true],
    [[], true],
  ]) {
    const cause = Object.assign(new AggregateError(errors, 'connect attempts failed'), { code: errors[0]?.code });
    const model = new ChatActionModel({ url: 'http://localhost:1234/v1/chat/completions', model: 'fixture',
      fetchImpl: async () => { throw new TypeError('fetch failed', { cause }); } });
    await assert.rejects(model.decide(input), error => {
      assert.equal(error.remoteWorkUnconfirmed, unconfirmed);
      assert.equal(error.code, unconfirmed ? 'model_transport_unconfirmed' : 'model_connection_failed');
      return true;
    });
  }
});

test('a fully drained contract HTTP error releases remote work even when cancellation races with parsing', async (t) => {
  let runtime;
  const model = new HttpActionModel({ url: 'http://localhost:1234/decision', fetchImpl: async () => ({
    ok: false, body: { getReader: () => ({
      read: async () => { runtime.cancel(); return { done: true }; }, releaseLock() {},
    }) },
  }) });
  runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: model }); t.after(() => runtime.close());
  runtime.submit({ command_id: 'one', text: '이동' }); await runtime.coordinator.pumpPromise;
  assert.equal(runtime.coordinator.task.state, 'cancelled');
  assert.equal(runtime.coordinator.modelUnsettled, false);
  assert.doesNotThrow(() => runtime.restart());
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import WebSocket from 'ws';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { LiveSession, sessionConfig } from '../src/live-session.mjs';
import { HttpActionModel } from '../src/coordinator/adapters.mjs';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { mockObservation, MockActionModel } from '../src/coordinator/mock.mjs';
import { schemas, validate, validateObservation } from '../src/coordinator/contracts.mjs';

const tick = () => new Promise((resolve) => setTimeout(resolve, 3));
async function until(fn) { for (let i = 0; i < 1000; i++) { if (fn()) return; await tick(); } assert.fail('timed out'); }
const response = (input) => new MockActionModel().decide(input);
async function localServer(handler) {
  const server = createServer(handler); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { server, url: `http://127.0.0.1:${server.address().port}/decide` };
}

test('HTTP model and shared Unreal socket exchange actual bytes; fixture endpoints receive combined input', async (t) => {
  let received;
  const backend = await localServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    received = JSON.parse(Buffer.concat(chunks)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(await response(received)));
  }); t.after(() => { backend.server.closeAllConnections(); backend.server.close(); });
  const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_URL: backend.url } });
  const port = await demo.listen(); t.after(() => demo.close()); const origin = `http://127.0.0.1:${port}`;
  const ws = new WebSocket(`${origin.replace('http:', 'ws:')}/unreal`, { headers: { 'X-GPTLive-Bridge': '1' } });
  await once(ws, 'open'); t.after(() => ws.terminate());
  let command;
  ws.on('message', (bytes) => {
    const message = JSON.parse(bytes);
    if (message.type === 'game.observation.request') ws.send(JSON.stringify({ type: 'game.observation', request_id: message.request_id, observation: mockObservation(message.context) }));
    if (message.type === 'game.action.execute') {
      command = message.command;
      ws.send(JSON.stringify({ type: 'game.execution.event', event: { schema_version: 1, session_id: command.session_id,
        map_instance_id: command.map_instance_id, task_id: command.task_id, task_epoch: command.task_epoch,
        operation_id: command.operation_id, sequence: 1, status: 'accepted', phase: null, result: null, error: null } }));
    }
    if (message.type === 'print') ws.send(JSON.stringify({ type: 'result', job_id: message.job_id, text: message.text, ok: true, screen: true, logged: true }));
  });
  ws.send(JSON.stringify({ type: 'hello', protocol: 1, game: { schema_version: 1, map_instance_id: 'map_socket_1', observer_id: 'companion' } }));
  await until(() => demo.game.coordinator);
  demo.game.coordinator.memory.add({ speaker: 'assistant', text: '같이 진행하자.' });
  const body = { command_id: randomUUID(), text: '파란 발판 밟고 있어' };
  const result = await fetch(`${origin}/api/game/request`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(result.status, 202); await until(() => demo.game.coordinator.task.state === 'accepted');
  assert.equal(received.user_request.text, body.text); assert.equal(received.dialogue[0].speaker, 'assistant');
  assert.equal(received.observation.observer_id, 'companion'); assert.equal(command.request_id, received.request_id);
  assert.equal((await demo.broker.execute({ name: 'print_to_screen', arguments: '{"text":"회귀"}' })).ok, true);
  const forbidden = await fetch(`${origin}/api/game/cancel`, { method: 'POST', headers: { Origin: 'http://untrusted.example' } });
  assert.equal(forbidden.status, 403);
  ws.close(); await until(() => demo.game.coordinator.task.state === 'unknown');
  assert.equal(demo.game.coordinator.task.error, 'executor_disconnected');
});

test('HTTP adapter rejects invalid JSON, oversized responses, non-success and redirects', async (t) => {
  for (const [kind, expected] of [['json', 'model_invalid_json'], ['size', 'model_response_too_large'], ['error', 'model_http_error'], ['redirect', 'model_transport_unconfirmed']]) {
    const backend = await localServer((_req, res) => {
      if (kind === 'error') { res.statusCode = 500; res.end('private stack'); }
      else if (kind === 'redirect') { res.writeHead(302, { Location: 'http://127.0.0.1:1' }); res.end(); }
      else res.end(kind === 'size' ? 'x'.repeat(2000) : 'bad JSON');
    });
    try { await assert.rejects(new HttpActionModel({ url: backend.url, maxBytes: 1000 }).decide({}, { signal: AbortSignal.timeout(1000) }), new RegExp(expected)); }
    finally { backend.server.closeAllConnections(); backend.server.close(); }
  }
});

class VoiceSocket extends EventEmitter {
  readyState = 0; bufferedAmount = 0; sent = [];
  send(bytes) {
    const event = JSON.parse(bytes); this.sent.push(event);
    if (event.type === 'session.start') queueMicrotask(() => this.receive({ type: 'session.started', session: { id: 'live_mock' } }));
    if (/^session\.(thinking|commentary)\.append$/.test(event.type)) queueMicrotask(() => this.receive({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
    if (event.type === 'session.close') queueMicrotask(() => this.receive({ type: 'session.closed', usage: {} }));
  }
  receive(e) { this.emit('message', Buffer.from(JSON.stringify(e))); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
  open() { this.readyState = 1; this.emit('open'); }
}

test('native client delegation keeps synthetic audio flowing while action model is pending and holding', async (t) => {
  let finish, input;
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, actionModel: { decide: (i) => { input = i; return new Promise((r) => { finish = r; }); } } });
  t.after(() => runtime.close());
  const socket = new VoiceSocket(), events = [];
  const session = new NativeLiveSession({ broker: {}, env: { COORDINATOR_MODE: 'mock' }, onEvent: (e) => events.push(e),
    socketFactory: () => socket, dialogueFactory: (options) => runtime.createDialogue(options) });
  const starting = session.create('synthetic-no-real-credential'); socket.open(); await starting;
  assert.deepEqual(socket.sent[0].session.delegation, { type: 'client' });
  socket.receive({ type: 'session.input_transcript.delta', event_id: 'fragment_1', start_ms: 0, end_ms: 100, delta: '파란 발판을 밟고 있어' });
  socket.receive({ type: 'session.delegation.created', offset_ms: 50, delegation: { id: 'delegation_1', target: 'client' } });
  await until(() => finish);
  assert.equal(input.user_request.source, 'voice_delegated');
  session.appendAudio('AAA='); socket.receive({ type: 'session.output_audio.delta', delta: 'AQI=' });
  socket.receive({ type: 'session.output_transcript.delta', event_id: 'fragment_2', start_ms: 150, end_ms: 200, delta: '확인 중이야.' });
  assert.equal(session.inputBytes, 2); assert.equal(session.outputBytes, 2); assert.equal(events.at(-1).delta, '확인 중이야.');
  finish(await response(input)); await until(() => runtime.coordinator.task.state === 'accepted');
  runtime.advance('holding'); session.appendAudio('AAA='); socket.receive({ type: 'session.output_audio.delta', delta: 'AQI=' });
  assert.equal(session.inputBytes, 4); assert.equal(session.outputBytes, 4);
  assert.equal(socket.sent.some((e) => e.type === 'response.create'), false);
  assert.equal((await session.close()).finalized, true); assert.equal(runtime.coordinator.closed, false);
  await until(() => runtime.coordinator.task.state === 'cancelled');
  assert.equal(runtime.coordinator.operation.result.confirmed, true);
  assert.ok(runtime.coordinator.memory.utterances.length > 0);
  assert.equal(runtime.dialogue, null);
});

test('WebRTC game mode selects same client delegation adapter; old print configuration remains default', async (t) => {
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' } }); t.after(() => runtime.close());
  const socket = new VoiceSocket(); let config;
  const session = new LiveSession({ broker: {}, env: { COORDINATOR_MODE: 'mock' },
    clientFactory: () => ({ live: { create: async (body) => { config = body.session; return { session: { id: 'webrtc_mock' }, transport: { sdp: 'fake' } }; } } }),
    socketFactory: () => { setImmediate(() => socket.open()); return socket; }, dialogueFactory: (o) => runtime.createDialogue(o) });
  await session.create('mock_offer', 'synthetic-key'); session.markStarted();
  assert.deepEqual(config.delegation, { type: 'client' }); assert.equal(sessionConfig({}).delegation.type, 'responses');
  assert.equal(sessionConfig({}).delegation.responses.tools.length, 1);
  await session.close(); assert.equal(runtime.coordinator.closed, false);
  runtime.submit({ command_id: 'text_after_webrtc', text: '어느 발판이야?' });
  await until(() => runtime.coordinator.task.state === 'asking');
});

test('exported schemas and every normal/failure example agree with runtime contracts', async () => {
  const folder = new URL('../docs/coordinator/contracts/', import.meta.url);
  for (const [name, schema] of Object.entries(schemas)) {
    const document = JSON.parse(await readFile(new URL(`${name}.schema.json`, folder)));
    const { $schema, title, ...shape } = document; assert.deepEqual(shape, schema);
    validate(name, JSON.parse(await readFile(new URL(`${name}.valid.json`, folder))));
    assert.throws(() => validate(name, JSON.parse('null')), /unsupported_schema_version/);
    const bad = JSON.parse(await readFile(new URL(`${name}.invalid.json`, folder)));
    assert.throws(() => validate(name, bad), /unsupported_schema_version/);
  }
  const observation = JSON.parse(await readFile(new URL('observation.valid.json', folder)));
  validateObservation(observation, observation);
  validate('decision_response', JSON.parse(await readFile(new URL('decision_response.ask.json', folder))));
  validate('execution_event', JSON.parse(await readFile(new URL('execution_event.failed.json', folder))));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { once, EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { PrintBroker, validateCall } from '../src/print-broker.mjs';
import { createDemoServer } from '../src/server.mjs';

class FakeSocket extends EventEmitter {
  readyState = 1;
  sent = [];
  send(data, callback) { this.sent.push(JSON.parse(data)); callback?.(); }
  reply(result) { this.emit('message', Buffer.from(JSON.stringify(result))); }
}
const request = (text = '안녕하세요', extras = {}) => ({ name: 'print_to_screen', arguments: JSON.stringify({ text }), ...extras });
const success = (job) => ({ type: 'result', job_id: job.job_id, text: job.text, ok: true, screen: true, logged: true });

test('literal text and 200 Unicode code points; rejects malformed/unknown calls', () => {
  for (const text of ['안녕하세요', '테스트 123', '준비 완료', 'quit; $(echo nope)', '🙂'.repeat(200)])
    assert.equal(validateCall('print_to_screen', JSON.stringify({ text })), text);
  for (const args of ['{', '{}', 'null', '[]', '{"text":1}', '{"text":" "}', '{"text":"hi","command":"quit"}', JSON.stringify({ text: '🙂'.repeat(201) }), JSON.stringify({ text: '\ud800' })])
    assert.throws(() => validateCall('print_to_screen', args));
  assert.throws(() => validateCall('exec', '{"text":"quit"}'), /unknown_function/);
});

test('no Unreal connection produces failure; it never fabricates success', async () => {
  const broker = new PrintBroker();
  assert.equal((await broker.execute(request())).error, 'unreal_disconnected');
});

test('send is pending until actual correlated screen AND log acknowledgment', async () => {
  const broker = new PrintBroker({ timeoutMs: 100 });
  const socket = new FakeSocket(); broker.attach(socket);
  const pending = broker.execute(request());
  assert.equal(broker.recent[0].state, 'pending');
  socket.reply({ ...success(socket.sent[0]), job_id: 'wrong-job' });
  assert.equal(broker.recent[0].state, 'pending');
  socket.reply(success(socket.sent[0]));
  assert.equal((await pending).ok, true);
});

test('same ID and same call are idempotent; new request of same text executes again', async () => {
  const broker = new PrintBroker(); const socket = new FakeSocket(); broker.attach(socket);
  const first = broker.execute(request('안녕하세요', { jobId: 'duplicate-job-1', callKey: 'session:call_1' }));
  const again = broker.execute(request('안녕하세요', { jobId: 'duplicate-job-1' }));
  assert.equal(first, again);
  socket.reply(success(socket.sent[0])); await first;
  assert.deepEqual(await broker.execute(request('안녕하세요', { callKey: 'session:call_1' })), await first);
  assert.equal(socket.sent.length, 1);
  assert.equal((await broker.execute(request('다른 문구', { jobId: 'duplicate-job-1' }))).error, 'job_id_conflict');
  const later = broker.execute(request('안녕하세요', { callKey: 'session:call_2' }));
  assert.equal(socket.sent.length, 2);
  assert.notEqual(socket.sent[0].job_id, socket.sent[1].job_id);
  socket.reply(success(socket.sent[1])); await later;
});

test('timeout and late success remain failure; disconnect resolves pending calls', async () => {
  const broker = new PrintBroker({ timeoutMs: 20 }); const socket = new FakeSocket(); broker.attach(socket);
  const result = await broker.execute(request());
  assert.equal(result.error, 'unreal_timeout');
  socket.reply(success(socket.sent[0]));
  assert.equal(broker.recent[0].state, 'failed');
  const pending = broker.execute(request());
  socket.emit('close');
  assert.equal((await pending).error, 'unreal_disconnected');
});

test('a receipt or partial acknowledgment is not successful execution', async () => {
  const broker = new PrintBroker(); const socket = new FakeSocket(); broker.attach(socket);
  const pending = broker.execute(request());
  socket.reply({ type: 'result', job_id: socket.sent[0].job_id, ok: true });
  assert.equal((await pending).error, 'invalid_unreal_result');
});

test('confirmed output locks preserve partial results and stay failed on same-ID retries', async () => {
  for (const [screen, logged, error] of [[false, true, 'screen_output_locked'], [true, false, 'console_output_locked'], [false, false, 'outputs_locked']]) {
    const broker = new PrintBroker(); const socket = new FakeSocket(); broker.attach(socket);
    const pending = broker.execute(request()); const job = socket.sent[0];
    socket.reply({ ...success(job), ok: false, screen, logged, execution_confirmed: true, error,
      ...(!screen && { screen_error: 'screen_output_locked' }), ...(!logged && { console_error: 'console_output_locked' }) });
    const result = await pending;
    assert.equal(result.ok, false); assert.equal(result.screen, screen); assert.equal(result.logged, logged);
    assert.equal(result.execution_confirmed, true); assert.equal(result.error, error);
    assert.equal(broker.recent[0].state, 'failed'); assert.ok(broker.recent[0].duration_ms >= 0);
    assert.deepEqual(await broker.execute(request(job.text, { jobId: job.job_id })), result);
    assert.equal(socket.sent.length, 1);
    const fresh = broker.execute(request(job.text)); socket.reply(success(socket.sent[1]));
    assert.equal((await fresh).ok, true); assert.notEqual(socket.sent[1].job_id, job.job_id);
  }
});

test('malformed or mismatched partial ACK cannot claim execution', async () => {
  for (const changes of [{ text: 'wrong' }, { screen: 'false' }, { logged: true, screen: true }, { execution_confirmed: false }]) {
    const broker = new PrintBroker(); const socket = new FakeSocket(); broker.attach(socket);
    const pending = broker.execute(request());
    socket.reply({ ...success(socket.sent[0]), ok: false, screen: false, logged: true,
      error: 'screen_output_locked', execution_confirmed: true, ...changes });
    const result = await pending;
    assert.equal(result.error, 'invalid_unreal_result'); assert.equal(result.execution_confirmed, false);
  }
});

test('HTTP + real local WebSocket transport; loopback/origin/key protections', async (t) => {
  const demo = createDemoServer({ port: 0, timeoutMs: 100, env: {} });
  const port = await demo.listen();
  t.after(() => demo.close());
  const url = `http://127.0.0.1:${port}`;
  const post = (path, data, origin = url) => fetch(url + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  assert.equal(demo.server.address().address, '127.0.0.1');
  assert.equal((await post('/api/test-print', request(), 'https://evil.example')).status, 403);
  assert.equal((await post('/api/session', { sdp: 'test' })).status, 400);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/unreal`, { headers: { 'X-GPTLive-Bridge': '1' }, origin: 'http://127.0.0.1' });
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'hello', protocol: 1 }));
  await once(demo.broker, 'change');
  socket.on('message', (data) => socket.send(JSON.stringify(success(JSON.parse(data)))));
  const response = await post('/api/test-print', request('테스트 123'));
  assert.equal((await response.json()).text, '테스트 123');
  const browserSocket = new WebSocket(`ws://127.0.0.1:${port}/unreal`, { origin: url });
  const rejected = new Promise((resolve) => browserSocket.once('error', resolve));
  await rejected;
  assert.ok(browserSocket.readyState >= WebSocket.CLOSING);
  socket.close();
  await once(socket, 'close');
});

test('HTTP accepts a one-session key only from the local POST and never returns or caches it', async (t) => {
  const syntheticKey = 'synthetic-local-input-not-a-real-key';
  const captured = [];
  const demo = createDemoServer({ port: 0, env: { OPENAI_API_KEY: 'ignored-environment-value' },
    sessionFactory: ({ env, onChange }) => ({
      state: 'idle',
      snapshot() { return { state: this.state }; },
      async create(sdp, apiKey) {
        captured.push({ sdp, apiKey, env }); this.id = 'mock_live'; this.state = 'connected'; onChange();
        return { session: { id: 'mock_live' }, transport: { type: 'webrtc', sdp: 'mock-answer' } };
      },
      async close() { this.state = 'closed'; onChange(); return { state: this.state, finalized: true }; },
    }),
  });
  const port = await demo.listen(); t.after(() => demo.close());
  const url = `http://127.0.0.1:${port}`;
  const post = (data, path = '/api/session', origin = url) => fetch(url + path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  let response = await post({ sdp: 'offer' });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'missing_api_key' });
  assert.equal(captured.length, 0);
  response = await post({ sdp: 'offer', api_key: syntheticKey }, '/api/session', 'https://evil.example');
  assert.equal(response.status, 403); assert.equal(captured.length, 0);
  response = await post({ sdp: 'offer', api_key: `${syntheticKey}\r\nnope` });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'invalid_api_key' });
  response = await post({ sdp: 'offer', api_key: syntheticKey });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.text()).includes(syntheticKey), false);
  assert.equal(captured[0].apiKey, syntheticKey);
  assert.equal(captured[0].env.OPENAI_API_KEY, undefined);
  response = await fetch(url + '/api/status');
  const status = await response.json();
  assert.equal(status.key_mode, 'per_session_input');
  assert.equal(JSON.stringify(status).includes(syntheticKey), false);
  assert.equal(JSON.stringify(status).includes('ignored-environment-value'), false);
  const events = new AbortController();
  response = await fetch(url + '/api/events', { signal: events.signal });
  const chunk = await response.body.getReader().read(); events.abort();
  assert.equal(new TextDecoder().decode(chunk.value).includes(syntheticKey), false);
  assert.equal((await post({ id: 'mock_live' }, '/api/session/close')).status, 200);
  response = await post({ sdp: 'new-offer' });
  assert.equal(response.status, 400); assert.equal(captured.length, 1);
  response = await fetch(url + '/.env');
  assert.equal(response.status, 404);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { LiveSession, validateApiKey } from '../src/live-session.mjs';

const syntheticKey = 'synthetic-private-test-value';

class FakeSideband extends EventEmitter {
  readyState = 0;
  sent = [];
  send(data) { this.sent.push(JSON.parse(data)); this.emit('command', JSON.parse(data)); }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  close() { this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}
const next = () => new Promise((resolve) => setImmediate(resolve));

function fixture(execute = async () => ({ ok: false, error: 'unreal_disconnected', job_id: 'job_test' })) {
  const socket = new FakeSideband();
  const captured = {};
  const session = new LiveSession({ broker: { execute }, env: { OPENAI_API_KEY: 'synthetic-private-test-value' },
    clientFactory: (options) => {
      captured.options = options;
      return { live: { create: async (body) => { captured.body = body;
        return { session: { id: 'live_opaque' }, transport: { type: 'webrtc', sdp: 'answer' } }; } } };
    },
    socketFactory: (url, options) => {
      Object.assign(captured, { url, headers: options.headers });
      setImmediate(() => { socket.readyState = 1; socket.emit('open'); });
      return socket;
    },
  });
  return { session, socket, captured };
}

test('SDK creates Live JSON session, authenticated sideband attaches, no session.start is sent', async () => {
  const { session, socket, captured } = fixture();
  const answer = await session.create('offer', syntheticKey);
  assert.equal(captured.body.session.model, 'gpt-live-1');
  assert.deepEqual(captured.body.transport, { type: 'webrtc', sdp: 'offer' });
  assert.equal(captured.url, 'wss://api.openai.com/v1/live/sessions/live_opaque/attach');
  assert.equal(captured.headers.Authorization, 'Bearer synthetic-private-test-value');
  assert.equal(captured.options.apiKey, syntheticKey);
  assert.equal(captured.options.logLevel, 'off');
  assert.equal(session.env.OPENAI_API_KEY, undefined);
  assert.equal(session.client, undefined);
  assert.equal(session.apiKey, undefined);
  assert.equal(JSON.stringify(answer).includes('synthetic-private-test-value'), false);
  assert.equal(socket.sent.length, 0);
  session.markStarted();
  assert.equal(session.state, 'connected');
  socket.on('command', (event) => {
    if (event.type === 'session.close') setImmediate(() => socket.receive({ type: 'session.closed', reason: 'close_requested', usage: { seconds: 7 } }));
  });
  const result = await session.close();
  assert.equal(result.finalized, true); assert.deepEqual(result.usage, { seconds: 7 });
  assert.equal(socket.readyState, 3);
  assert.deepEqual(socket.sent.map((event) => event.type), ['session.close']);
});

test('stop drains pending tool output and resumed response before sending session.close', async () => {
  let finish;
  const { session, socket } = fixture(() => new Promise((resolve) => { finish = resolve; }));
  await session.create('offer', syntheticKey); session.markStarted();
  const wrap = (event) => ({ type: 'response.event', delegation_id: 'item_1', event });
  socket.receive(wrap({ type: 'response.created', response: { id: 'resp_1' } }));
  socket.receive(wrap({ type: 'response.output_item.done', item: { type: 'function_call', status: 'completed',
    call_id: 'call_1', name: 'print_to_screen', arguments: '{"text":"안녕"}' } }));
  socket.receive(wrap({ type: 'response.completed', response: { id: 'resp_1', status: 'completed', output: [] } }));
  socket.on('command', (event) => {
    if (event.type === 'response.create') setImmediate(() => {
      socket.receive(wrap({ type: 'response.created', response: { id: 'resp_2' } }));
      socket.receive(wrap({ type: 'response.completed', response: { id: 'resp_2', status: 'completed', output: [] } }));
    });
    if (event.type === 'session.close') setImmediate(() => socket.receive({ type: 'session.closed', usage: { seconds: 2 } }));
  });
  const closing = session.close();
  await next(); assert.equal(socket.sent.length, 0);
  finish({ ok: true, screen: true, logged: true, text: '안녕', job_id: 'job_123456' });
  assert.equal((await closing).finalized, true);
  assert.deepEqual(socket.sent.map((event) => event.type), ['response.item.create', 'response.create', 'session.close']);
});

test('transport loss is incomplete finalization; SDK error details are not exposed', async () => {
  const { session, socket } = fixture(); await session.create('offer', syntheticKey); session.markStarted();
  socket.close();
  assert.equal(session.snapshot().finalized, false);
  assert.equal(session.snapshot().error, 'incomplete_finalization');
  await session.close();
  const failed = new LiveSession({ broker: {}, env: { OPENAI_API_KEY: 'synthetic' },
    clientFactory: () => ({ live: { create: async () => { throw new Error('private request headers'); } } }) });
  await assert.rejects(failed.create('offer', syntheticKey), /live_connection_failed/);
  assert.equal(JSON.stringify(failed.snapshot()).includes('private request headers'), false);
});

test('key must be supplied for every session; invalid keys and environment fallback are rejected', async () => {
  assert.equal(validateApiKey(`  ${syntheticKey}  `), syntheticKey);
  for (const value of [undefined, null, '', '   ']) assert.throws(() => validateApiKey(value), /missing_api_key/);
  for (const value of [123, {}, ['key'], 'key\r\nInjected: yes', 'key with spaces', '가나다', 'x'.repeat(513)])
    assert.throws(() => validateApiKey(value), /invalid_api_key/);
  const { session, captured } = fixture();
  await assert.rejects(session.create('offer'), /missing_api_key/);
  assert.equal(captured.options, undefined);
});

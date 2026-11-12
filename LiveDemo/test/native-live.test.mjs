import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:http';
import WebSocket from 'ws';
import { NativeLiveSession, decodePCM, nativeSessionConfig } from '../src/native-live-session.mjs';
import { sessionConfig } from '../src/live-session.mjs';
import { createDemoServer } from '../src/server.mjs';
import {CoordinatorRuntime} from '../src/coordinator/runtime.mjs';

const next = () => new Promise((resolve) => setImmediate(resolve));
const key = 'synthetic-native-test-key';

test('native start rejects missing game before creating either external voice service',async t=>{
 let created=0;const demo=createDemoServer({port:0,env:{COORDINATOR_MODE:'unreal'},nativeSessionFactory:()=>{created++;throw Error('must_not_create');}});
 const port=await demo.listen(),ws=new WebSocket(`ws://127.0.0.1:${port}/native`,{headers:{'X-GPTLive-Native':'1'}});
 t.after(async()=>{ws.terminate();await demo.close();});const messages=[];ws.on('message',b=>messages.push(JSON.parse(b)));await once(ws,'open');
 ws.send(JSON.stringify({type:'voice.start',api_key:key}));await until(()=>messages.some(e=>e.type==='error'));
 assert.equal(messages.find(e=>e.type==='error').code,'game_not_connected');assert.equal(created,0);
 assert.equal(JSON.stringify(messages).includes(key),false);
});

test('voice preflight rejects dead transport and binds a start to its original game identity',t=>{
 const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock'}});t.after(()=>runtime.close());
 const ticket=runtime.preflightVoice();runtime.coordinator.context.map_instance_id='new-world';
 assert.throws(()=>runtime.createDialogue({send:()=>{},expectedContext:ticket}),{code:'game_session_changed'});
 runtime.config.mode='unreal';runtime.transport={socket:{readyState:3},close:()=>{}};
 assert.throws(()=>runtime.preflightVoice(),{code:'game_not_connected'});
 assert.throws(()=>runtime.createDialogue({send:()=>{}}),{code:'game_not_connected'});
});
class Upstream extends EventEmitter {
  readyState = 0;
  bufferedAmount = 0;
  sent = [];
  send(raw) {
    const event = JSON.parse(raw); this.sent.push(event); this.emit('command', event);
    if (event.type === 'session.close') queueMicrotask(() => this.receive({ type: 'session.closed', usage: { seconds: 1 } }));
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
  open() { this.readyState = 1; this.emit('open'); }
}
function fixture(options = {}) {
  const socket = new Upstream(), captured = {}, events = [];
  const session = new NativeLiveSession({ broker: { execute: async () => ({ ok: false, error: 'unreal_disconnected' }) },
    onEvent: (event) => events.push(event), env: { OPENAI_API_KEY: 'must-not-be-used' },
    socketFactory: (url, config) => { Object.assign(captured, { url, config }); return socket; }, ...options });
  return { socket, session, captured, events };
}
async function start(f) {
  const pending = f.session.create(key);
  f.socket.open(); f.socket.receive({ type: 'session.started', session: { id: 'live_native_test' } });
  await pending;
}

test('native Live uses session.start, PCM24k and Responses config, never WebRTC/Realtime fields', async () => {
  const f = fixture();
  const pending = f.session.create(key);
  f.session.appendAudio('AAA='); assert.equal(f.socket.sent.length, 0);
  f.socket.open();
  assert.equal(f.captured.url, 'wss://api.openai.com/v1/live/sessions');
  assert.equal(f.captured.config.headers.Authorization, `Bearer ${key}`);
  const command = f.socket.sent[0];
  assert.equal(command.type, 'session.start'); assert.deepEqual(command.session, nativeSessionConfig({}));
  assert.equal(command.session.client, undefined); assert.equal(command.session.audio.format.rate, 24000);
  assert.equal(command.session.delegation.responses.tools[0].name, 'print_to_screen');
  assert.equal(f.session.state, 'connecting');
  f.socket.receive({ type: 'session.started', session: { id: 'live_native_test' } }); await pending;
  f.session.appendAudio('AAA=');
  assert.deepEqual(f.socket.sent[1], { type: 'session.input_audio.append', audio: 'AAA=' });
  assert.equal(JSON.stringify(f.session.snapshot()).includes(key), false);
  assert.equal(f.session.env.OPENAI_API_KEY, undefined);
  assert.equal((await f.session.close()).finalized, true);
});

test('ordered playback/transcripts, mute, PCM validation and backpressure are explicit', async () => {
  const f = fixture(); await start(f);
  for (const audio of ['AAA=', 'AQI=']) f.socket.receive({ type: 'session.output_audio.delta', delta: audio });
  f.socket.receive({ type: 'session.input_transcript.delta', delta: '안녕하세요' });
  f.socket.receive({ type: 'session.output_transcript.delta', delta: '안녕!' });
  assert.deepEqual(f.events.map((e) => e.audio || e.delta), ['AAA=', 'AQI=', '안녕하세요', '안녕!']);
  const timing = f.session.snapshot().output_timing;
  assert.equal(timing.packets, 2); assert.ok(timing.max_gap_ms >= 0);
  assert.deepEqual(Object.keys(timing).sort(), ['max_gap_ms', 'packets'], 'timing carries no PCM or transcript');
  f.session.setMuted(true); f.session.appendAudio('AAA=');
  assert.equal(f.session.inputBytes, 0);
  f.session.setMuted(false); f.session.appendAudio('AAA='); assert.equal(f.session.inputBytes, 2);
  for (const value of ['', 'AA==', '!!!!', 'AB==', 'AAAAAAA=', 'A'.repeat(64004), null, {}])
    assert.throws(() => decodePCM(value), /invalid_pcm/);
  f.socket.bufferedAmount = 192001;
  assert.throws(() => f.session.appendAudio('AAA='), /audio_backpressure/);
  await f.session.close();
  const count = f.events.length;
  f.socket.receive({ type: 'session.output_audio.delta', delta: 'AAA=' });
  assert.equal(f.events.length, count);
});

test('completed function only; actual execution result precedes backend continuation', async () => {
  let finish, calls = 0;
  const f = fixture({ broker: { execute: () => { calls++; return new Promise((resolve) => { finish = resolve; }); } } });
  await start(f);
  const wrap = (event) => f.socket.receive({ type: 'response.event', delegation_id: 'delegation_1', event });
  wrap({ type: 'response.created', response: { id: 'response_1' } });
  wrap({ type: 'response.function_call_arguments.delta', delta: '{"text":' });
  assert.equal(calls, 0);
  wrap({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'call_1', name: 'print_to_screen', arguments: '{"text":"안녕"}' } });
  assert.equal(calls, 0);
  wrap({ type: 'response.completed', response: { id: 'response_1', status: 'completed', output: [] } });
  assert.equal(calls, 1); assert.equal(f.socket.sent.length, 1);
  finish({ ok: true, screen: true, logged: true, text: '안녕', job_id: 'job_123456' }); await next();
  assert.deepEqual(f.socket.sent.slice(1).map((e) => e.type), ['response.item.create', 'response.create']);
  assert.equal(JSON.parse(f.socket.sent[1].item.output).ok, true);
  wrap({ type: 'response.created', response: { id: 'response_2' } });
  wrap({ type: 'response.completed', response: { id: 'response_2', status: 'completed', output: [] } });
  await f.session.close();
});

test('large upstream PCM deltas are split into ordered bounded native frames without truncation', async () => {
  const f = fixture(); await start(f);
  const bytes = Buffer.alloc(96002);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
  f.socket.receive({ type: 'session.output_audio.delta', delta: bytes.toString('base64') });
  assert.equal(f.events.length, 3);
  assert.deepEqual(Buffer.concat(f.events.map((event) => Buffer.from(event.audio, 'base64'))), bytes);
  assert.equal(f.session.outputBytes, bytes.length);
  assert.equal(f.session.snapshot().output_timing.packets, 1, 'splitting local frames must not inflate upstream packet count');
  await f.session.close();
});

test('cancel while connecting and startup timeout cannot orphan a session; errors redact details', async () => {
  const f = fixture();
  const pending = f.session.create(key);
  const rejected = assert.rejects(pending, /session_cancelled/);
  await f.session.close(); await rejected; assert.equal(f.socket.readyState, 3);
  const timeout = fixture({ startupTimeoutMs: 10 });
  await assert.rejects(timeout.session.create(key), /openai_timeout/);
  assert.equal(timeout.socket.readyState, 3);
  const unauthorized = fixture();
  const created = unauthorized.session.create(key);
  unauthorized.socket.emit('unexpected-response', {}, { statusCode: 401, resume() {} });
  await assert.rejects(created, /openai_http_401/);
  assert.equal(JSON.stringify(unauthorized.session.snapshot()).includes(key), false);
});

test('actual WebSocket handshake rejection preserves HTTP cause through terminate and close', async (t) => {
  const server = createServer();
  server.on('upgrade', (_request, socket) => socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const session = new NativeLiveSession({ broker: {}, env: {},
    socketFactory: (_url, options) => new WebSocket(`ws://127.0.0.1:${server.address().port}`, options) });
  await assert.rejects(session.create(key), /openai_http_401/);
  await next();
  assert.equal(session.snapshot().error, 'openai_http_401');
  const closed = await session.close();
  assert.equal(closed.error, 'openai_http_401');
  assert.equal(closed.finalized, false);
  assert.equal(closed.id, null);
  assert.equal(JSON.stringify(closed).includes(key), false);
});

async function connect(port, path, header) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/${path}`, { headers: header });
  socket.messages = [];
  socket.on('message', (raw) => socket.messages.push(JSON.parse(raw)));
  await once(socket, 'open'); return socket;
}
async function until(check) {
  const deadline = Date.now() + 3000;
  while (!check()) { if (Date.now() > deadline) throw new Error('test timeout'); await new Promise((r) => setTimeout(r, 5)); }
}

test('native control transport: header guard, key secrecy, manual ACK/dedup, no event injection, disconnect cleanup', async () => {
  let upstream;
  const demo = createDemoServer({ port: 0, env: {}, nativeSessionFactory: (options) => {
    upstream = new Upstream();
    upstream.on('command', (e) => {
      if (e.type === 'session.start') queueMicrotask(() => upstream.receive({ type: 'session.started', session: { id: 'live_local' } }));
    });
    return new NativeLiveSession({ ...options, socketFactory: () => { queueMicrotask(() => upstream.open()); return upstream; } });
  } });
  const port = await demo.listen();
  let native, unreal;
  try {
    const browser = new WebSocket(`ws://127.0.0.1:${port}/native`);
    browser.on('error', () => {});
    const [error] = await once(browser, 'error'); assert.match(error.message, /403/);
    native = await connect(port, 'native', { 'X-GPTLive-Native': '1' });
    native.send(JSON.stringify({ type: 'test.print', text: '미연결 시험' }));
    await until(() => native.messages.some((m) => m.type === 'print.result'));
    assert.equal(native.messages.find((m) => m.type === 'print.result').result.error, 'unreal_disconnected');
    unreal = await connect(port, 'unreal', { 'X-GPTLive-Bridge': '1' });
    unreal.send('{"type":"hello","protocol":1}'); await until(() => demo.broker.connected);
    const request = { type: 'test.print', job_id: 'native_job_123', text: '안녕하세요' };
    native.send(JSON.stringify(request));
    await until(() => unreal.messages.length === 1);
    assert.equal(demo.snapshot().recent[0].state, 'pending');
    unreal.send(JSON.stringify({ type: 'result', job_id: request.job_id, text: request.text, ok: true, screen: true, logged: true }));
    await until(() => demo.snapshot().recent[0].state === 'succeeded');
    native.send(JSON.stringify(request)); await next(); assert.equal(unreal.messages.length, 1);
    native.send(JSON.stringify({ type: 'response.item.create', item: { type: 'function_call_output' } }));
    await until(() => native.messages.some((e) => e.code === 'unsupported_native_event'));
    native.send(JSON.stringify({ type: 'voice.start', api_key: key }));
    await until(() => demo.snapshot().live.state === 'connected');
    assert.equal(JSON.stringify(native.messages).includes(key), false);
    assert.equal(JSON.stringify(demo.snapshot()).includes(key), false);
    native.send(JSON.stringify({ type: 'audio.input', audio: 'AAA=' }));
    await until(() => upstream.sent.some((e) => e.type === 'session.input_audio.append'));
    native.close(); await once(native, 'close');
    await until(() => demo.snapshot().live.finalized);
    assert.equal(upstream.sent.at(-1).type, 'session.close');
  } finally { native?.terminate(); unreal?.terminate(); await demo.close(); }
});

test('native ASR authority and browser delegation have distinct dialogue policies', () => {
 const native=nativeSessionConfig({COORDINATOR_MODE:'unreal'}),browser=sessionConfig({COORDINATOR_MODE:'unreal'});
 assert.match(native.instructions,/완성된 발화를 별도로 인식해/);
 assert.doesNotMatch(native.instructions,/Generate <\|SpawnThinking\|>/);
 assert.match(browser.instructions,/Generate <\|SpawnThinking\|>/);
 assert.doesNotMatch(browser.instructions,/입력 경로: 이 네이티브/);
 assert.deepEqual(native.delegation,{type:'client'});
});

test('Live barge-in clears once, rejects queued speech, recovers after quiet without closing', async () => {
  const f=fixture(); await start(f);
  const loud=Buffer.alloc(960); for(let i=0;i<960;i+=2)loud.writeInt16LE(1000,i);
  // One click must not interrupt; sustained voice must.
  f.session.appendAudio(loud.toString('base64'));
  assert.equal(f.events.filter(e=>e.type==='audio.clear').length,0);
  for(let i=0;i<7;i++)f.session.appendAudio(loud.toString('base64'));
  assert.equal(f.events.filter(e=>e.type==='audio.clear').length,1);
  assert.ok(f.socket.sent.some(e=>e.type==='session.instructions.append'));
  const before=f.events.filter(e=>e.type==='audio.output').length;
  f.socket.receive({type:'session.output_audio.delta',delta:loud.toString('base64')});
  assert.equal(f.events.filter(e=>e.type==='audio.output').length,before);
  for(let i=0;i<40;i++)f.session.appendAudio(Buffer.alloc(960).toString('base64'));
  f.socket.receive({type:'session.output_audio.delta',delta:Buffer.alloc(9600).toString('base64')});
  f.socket.receive({type:'session.output_audio.delta',delta:loud.toString('base64')});
  assert.equal(f.events.filter(e=>e.type==='audio.output').length,before+1);
  assert.equal(f.session.state,'connected');
  assert.ok(!f.socket.sent.some(e=>e.type==='session.close'||e.type==='response.cancel'));
  await f.session.close();
});

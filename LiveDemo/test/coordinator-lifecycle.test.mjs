import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { MockActionModel, mockObservation } from '../src/coordinator/mock.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { LiveSession } from '../src/live-session.mjs';
import { createDemoServer } from '../src/server.mjs';

const pause = (ms = 3) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn) { for (let i = 0; i < 500; i++) { if (fn()) return; await pause(); } assert.fail('condition not reached'); }
function runtime(t, options = {}) {
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, ...options });
  t.after(() => r.close()); return r;
}
const submit = (r, text = '파란 발판을 밟고 있어') => r.submit({ command_id: randomUUID(), text });
const transcript = (d, text, start, end, speaker = 'input') => d.handle({ type: `session.${speaker}_transcript.delta`,
  event_id: randomUUID(), start_ms: start, end_ms: end, delta: text });
const delegate = (d, offset, id = randomUUID()) => d.handle({ type: 'session.delegation.created', offset_ms: offset,
  delegation: { id, target: 'client' } });

test('voice disposal preserves text routing but waits for the owned execution cancellation ACK', async (t) => {
  const r = runtime(t); let cancellation;
  const ack = r.world.cancel.bind(r.world);
  r.world.cancel = async (command) => { cancellation = command; };
  const d = r.createDialogue({ send() {} }), c = r.coordinator;
  submit(r); await until(() => c.task.state === 'accepted'); r.advance('holding');
  d.dispose(); d.dispose();
  assert.equal(c.closed, false); assert.equal(r.coordinator, c); assert.equal(r.dialogue, null);
  await until(() => cancellation);
  submit(r, '파란 발판으로 이동해'); await until(() => c.task.state === 'blocked');
  assert.equal(c.actionModel.inputs.length, 1); assert.equal(r.world.executions.length, 1);
  const replacement = r.createDialogue({ send() {} });
  assert.equal(replacement.coordinator, c); // A new voice session cannot bypass the outstanding ACK.
  await ack(cancellation); await until(() => r.world.executions.length === 2);
  assert.equal(c.actionModel.inputs.length, 2); assert.equal(c.operation.action.action, 'move_to');
  assert.equal(c.results[0].status, 'cancelled'); assert.equal(c.results[0].result.confirmed, true);
});

test('voice disposal preserves the model lock and ignores the old inference result', async (t) => {
  let first, release, calls = 0;
  const model = { decide: (input) => {
    if (++calls === 1) { first = input; return new Promise((resolve) => { release = resolve; }); }
    return new MockActionModel().decide(input);
  } };
  const r = runtime(t, { actionModel: model }), d = r.createDialogue({ send() {} });
  submit(r); await until(() => release); d.dispose();
  submit(r, '파란 발판으로 이동해'); await pause(20);
  assert.equal(r.world.executions.length, 0); assert.equal(r.coordinator.modelUnsettled, true);
  assert.equal(calls, 1); assert.throws(() => r.restart(), /previous_model_work_unresolved/);
  release(await new MockActionModel().decide(first));
  await until(() => r.world.executions.length === 1);
  assert.equal(calls, 2); assert.equal(r.world.command.action.action, 'move_to');
  assert.notEqual(r.world.command.task_id, first.task_id);
});

test('ordinary conversation stays context and a later confirmed stop cancels without model selection', async (t) => {
  const r = runtime(t); submit(r); await until(() => r.coordinator.task.state === 'accepted'); r.advance('holding');
  const d = r.createDialogue({ send() {} });
  transcript(d, '지금 뭐 하고 있어?', 0, 300);
  transcript(d, '발판을 밟고 기다리고 있어.', 400, 700, 'output');
  transcript(d, '작업 취소해 ', 800, 900); transcript(d, '줘.', 910, 1000); delegate(d, 1100);
  assert.equal(d.draft.text, '작업 취소해 줘.'); assert.equal(d.draft.kind, 'cancel');
  assert.equal(r.world.cancellations.length, 0); // It remains a confirmation draft.
  d.confirm({ draft_id: d.draft.draft_id }); await until(() => r.coordinator.task.state === 'cancelled');
  assert.equal(r.world.cancellations.length, 1); assert.equal(r.coordinator.actionModel.inputs.length, 1);
  assert.ok(r.coordinator.memory.utterances.some((u) => u.text === '지금 뭐 하고 있어?'));
});

test('current request retains all its fragments and earlier conversation remains model context', async (t) => {
  const r = runtime(t), d = r.createDialogue({ send() {} });
  transcript(d, '안녕하세요.', 0, 100); transcript(d, '안녕하세요.', 200, 300, 'output');
  transcript(d, '파란 발판으로 가서 ', 400, 500); transcript(d, '멈춰.', 510, 600); delegate(d, 700);
  assert.equal(d.draft.text, '파란 발판으로 가서 멈춰.'); assert.equal(d.draft.kind, 'request');
  d.confirm({ draft_id: d.draft.draft_id }); await until(() => r.world.executions.length === 1);
  const input = r.coordinator.actionModel.inputs[0];
  assert.equal(input.user_request.text, '파란 발판으로 가서 멈춰.');
  assert.equal(input.user_request.utterance_ids.length, 1);
  assert.ok(input.dialogue.some((u) => u.speaker === 'assistant' && u.text === '안녕하세요.'));
  transcript(d, '작업 취소', 800, 900); transcript(d, '하지 마.', 910, 1000); delegate(d, 1100);
  assert.equal(d.draft.kind, 'request'); assert.equal(r.world.cancellations.length, 0);
});

test('early delegation waits for late transcript fragments and never executes or reuses a stale confirmation', async (t) => {
  const r = runtime(t), sent = [], d = r.createDialogue({ send(event) { sent.push(event); } });
  delegate(d, 1000, 'early'); assert.equal(d.draft, null);
  transcript(d, '파란 발판을 ', 0, 400);
  const first = d.draft.draft_id;
  delegate(d, 1000, 'early'); assert.equal(d.draft.draft_id, first);
  transcript(d, '밟고 있어', 410, 800);
  assert.equal(d.draft.text, '파란 발판을 밟고 있어'); assert.notEqual(d.draft.draft_id, first);
  assert.equal(sent.filter((e) => e.type === 'session.commentary.append').length, 0);
  assert.throws(() => d.confirm({ draft_id: first }), /stale_voice_draft/);
  assert.equal(r.coordinator.actionModel.inputs.length, 0);
  const final = d.draft.draft_id; d.confirm({ draft_id: final });
  delegate(d, 1000, 'early'); assert.equal(d.draft, null);
  assert.throws(() => d.confirm({ draft_id: final }), /stale_voice_draft/);
  await until(() => r.world.executions.length === 1);
  assert.equal(r.coordinator.actionModel.inputs.length, 1);
});

test('speech starting after a delegation discards it until a fresh one covers the request', (t) => {
  const r = runtime(t), d = r.createDialogue({ send() {} });
  delegate(d, 500, 'too_early'); transcript(d, '파란 발판으로 이동해', 600, 700);
  assert.equal(d.draft, null); assert.equal(d.pendingDelegation, null);
  delegate(d, 800, 'current'); const old = d.draft.draft_id;
  transcript(d, ' 아니, 밟고 있어', 900, 1000);
  assert.equal(d.draft, null); assert.throws(() => d.confirm({ draft_id: old }), /stale_voice_draft/);
  delegate(d, 600, 'stale_offset'); assert.equal(d.draft, null);
  delegate(d, 1100, 'correction'); assert.match(d.draft.text, /아니, 밟고 있어/);
  d.dispose(); transcript(d, '멈춰', 1200, 1300); delegate(d, 1400);
  assert.equal(d.draft, null); assert.equal(d.pendingDelegation, null);
});

test('Live delegation at the start of its final delta preserves the whole request in either arrival order', async (t) => {
  // Actual Live run 02: final "기다려" was 14400..14600, delegation offset 14400.
  for (const delegationFirst of [false, true]) {
    const r = runtime(t), sent = [], d = r.createDialogue({ send(event) { sent.push(event); } });
    transcript(d, '내가 문을 통과할 때까지 파란 발판을 밟고', 9400, 14000);
    if (delegationFirst) delegate(d, 14400);
    const incompleteToken = d.draft?.draft_id;
    transcript(d, ' 기다려', 14400, 14600);
    if (!delegationFirst) delegate(d, 14400);
    assert.equal(d.draft.text, '내가 문을 통과할 때까지 파란 발판을 밟고 기다려');
    assert.equal(d.draft.kind, 'request');
    assert.equal(r.coordinator.actionModel.inputs.length, 0);
    assert.equal(r.world.executions.length, 0);
    if (incompleteToken) assert.throws(() => d.confirm({ draft_id: incompleteToken }), /stale_voice_draft/);
    assert.equal(sent.filter((event) => event.type === 'session.commentary.append').length, 0);
    d.confirm({ draft_id: d.draft.draft_id });
    await until(() => r.world.executions.length === 1);
    assert.equal(r.world.command.action.action, 'hold_plate');
    assert.equal(r.coordinator.actionModel.inputs.length, 1);
  }
});

test('a delta spanning delegation retains negation and subsequent speech still invalidates confirmation', (t) => {
  const r = runtime(t), d = r.createDialogue({ send() {} });
  transcript(d, '작업 취소', 0, 300); delegate(d, 500);
  const affirmative = d.draft.draft_id;
  transcript(d, '하지 마.', 400, 600);
  assert.equal(d.draft.text, '작업 취소하지 마.'); assert.equal(d.draft.kind, 'request');
  assert.throws(() => d.confirm({ draft_id: affirmative }), /stale_voice_draft/);
  const negative = d.draft.draft_id;
  transcript(d, ' 계속 기다려.', 700, 900);
  assert.equal(d.draft, null); assert.equal(d.pendingDelegation, null);
  assert.throws(() => d.confirm({ draft_id: negative }), /stale_voice_draft/);
  assert.equal(r.world.cancellations.length, 0); assert.equal(r.coordinator.actionModel.inputs.length, 0);
  delegate(d, 900); assert.equal(d.draft.text, '작업 취소하지 마. 계속 기다려.');
});

test('synchronous cancellation ACK wakes the newest queued text request exactly once', async (t) => {
  const r = runtime(t); submit(r); await until(() => r.coordinator.task.state === 'accepted'); r.advance('holding');
  const next = submit(r, '파란 발판으로 이동해');
  await until(() => r.world.executions.length === 2);
  assert.equal(r.world.cancellations.length, 1); assert.equal(r.coordinator.actionModel.inputs.length, 3);
  assert.equal(r.world.command.task_id, next.task_id); assert.equal(r.coordinator.pending, false);
  await pause(10); assert.equal(r.world.executions.length, 2);
});

test('late greeting fragments remain conversation and cannot turn a suffix into a command', (t) => {
  const r = runtime(t), d = r.createDialogue({ send() {} });
  delegate(d, 500, 'early_greeting');
  transcript(d, '안녕', 0, 100); transcript(d, '하세요.', 110, 300);
  assert.equal(d.draft, null); assert.equal(r.coordinator.task, null);
  transcript(d, '파란 발판으로 이동해', 600, 800);
  assert.equal(d.draft, null);
  delegate(d, 900); assert.equal(d.draft.text, '파란 발판으로 이동해');
});

class VoiceSocket extends EventEmitter {
  readyState = 0; bufferedAmount = 0; sent = [];
  send(bytes) {
    const event = JSON.parse(bytes); this.sent.push(event);
    if (event.type === 'session.start') queueMicrotask(() => this.receive({ type: 'session.started', session: { id: randomUUID() } }));
    if (/^session\.(thinking|commentary)\.append$/.test(event.type)) queueMicrotask(() => this.receive({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
    if (event.type === 'session.close') queueMicrotask(() => this.receive({ type: 'session.closed', usage: {} }));
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  open() { this.readyState = 1; this.emit('open'); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}
class GameSocket extends EventEmitter { readyState = 1; send() {} }
const hello = (id) => ({ type: 'hello', protocol: 1, game: { schema_version: 1, map_instance_id: id, observer_id: 'npc' } });

test('game replacement explicitly finalizes WebRTC voice and invalidates the old draft', async (t) => {
  const r = runtime(t, { env: { COORDINATOR_MODE: 'unreal' }, actionModel: new MockActionModel() });
  r.attachUnreal(new GameSocket(), hello('old'));
  const socket = new VoiceSocket();
  const live = new LiveSession({ broker: {}, env: { COORDINATOR_MODE: 'unreal' },
    clientFactory: () => ({ live: { create: async () => ({ session: { id: 'mock' }, transport: { sdp: 'mock' } }) } }),
    socketFactory: () => { setImmediate(() => socket.open()); return socket; }, dialogueFactory: (o) => r.createDialogue(o) });
  t.after(() => live.close()); await live.create('mock-offer', 'synthetic-key'); live.markStarted();
  const d = r.dialogue; transcript(d, '파란 발판을 밟고 있어', 0, 100); delegate(d, 200); const token = d.draft.draft_id;
  r.attachUnreal(new GameSocket(), hello('new'));
  await until(() => live.finalized);
  assert.equal(live.error, 'game_reconnected'); assert.equal(live.state, 'closed');
  assert.equal(d.closed, true); assert.equal(d.pending.size, 0);
  assert.throws(() => d.confirm({ draft_id: token }), /dialogue_closed/);
  assert.equal(r.coordinator.context.map_instance_id, 'new'); assert.equal(r.coordinator.closed, false);
});

test('real local native/game sockets recover from game reconnect and voice stop without stale input', async (t) => {
  const sessions = [], clients = [], status = [];
  const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal' }, actionModel: new MockActionModel(),
    nativeSessionFactory: (options) => {
      const socket = new VoiceSocket();
      // This transport-lifecycle fixture injects legacy caption events; production Unreal uses completed transcription.
      const session = new NativeLiveSession({ ...options, env: { ...options.env, COORDINATOR_MODE: 'mock' }, socketFactory: () => { setImmediate(() => socket.open()); return socket; } });
      sessions.push({ session, socket }); return session;
    } });
  t.after(async () => { for (const client of clients) client.terminate(); await demo.close(); });
  const port = await demo.listen(), base = `ws://127.0.0.1:${port}`;
  async function connectGame(id) {
    const ws = new WebSocket(`${base}/unreal`, { headers: { 'X-GPTLive-Bridge': '1' } }); clients.push(ws);
    await once(ws, 'open');
    ws.on('message', (bytes) => {
      const m = JSON.parse(bytes);
      if (m.type === 'game.observation.request') ws.send(JSON.stringify({ type: 'game.observation', request_id: m.request_id, observation: mockObservation(m.context) }));
    });
    ws.send(JSON.stringify(hello(id))); await until(() => demo.game.coordinator?.context.map_instance_id === id); return ws;
  }
  const firstGame = await connectGame('before');
  const native = new WebSocket(`${base}/native`, { headers: { 'X-GPTLive-Native': '1' } }); clients.push(native);
  native.on('message', (bytes) => { const m = JSON.parse(bytes); if (m.type === 'status') status.push(m); });
  await once(native, 'open');
  const send = (message) => native.send(JSON.stringify(message));
  send({ type: 'voice.start', api_key: 'synthetic-key' }); await until(() => sessions[0]?.session.state === 'connected');
  const old = demo.game.dialogue;
  transcript(old, '파란 발판으로 이동해', 0, 100); delegate(old, 200); const oldToken = old.draft.draft_id;
  firstGame.close(); await until(() => !demo.broker.connected);
  await connectGame('after'); await until(() => sessions[0].session.finalized);
  await until(() => status.some((s) => s.live.error === 'game_reconnected' && s.live.state === 'closed'));
  assert.equal(old.closed, true); assert.throws(() => old.confirm({ draft_id: oldToken }), /dialogue_closed/);
  send({ type: 'voice.start', api_key: 'synthetic-key' }); await until(() => sessions[1]?.session.state === 'connected');
  assert.equal(demo.game.dialogue.coordinator, demo.game.coordinator);
  sessions[0].socket.receive({ type: 'session.input_transcript.delta', event_id: 'late_old', delta: 'old', start_ms: 300, end_ms: 400 });
  assert.equal(demo.game.coordinator.memory.utterances.length, 0);
  sessions[1].socket.receive({ type: 'session.input_transcript.delta', event_id: 'fresh', delta: '어느 발판이야?', start_ms: 0, end_ms: 100 });
  sessions[1].socket.receive({ type: 'session.delegation.created', offset_ms: 200, delegation: { id: 'fresh', target: 'client' } });
  send({ type: 'task.confirm', draft_id: demo.game.dialogue.draft.draft_id });
  await until(() => demo.game.coordinator.task?.state === 'asking');
  send({ type: 'voice.stop' }); await until(() => sessions[1].session.finalized);
  send({ type: 'task.submit', request: { command_id: 'text_after_stop', text: '다음은 뭐야?' } });
  await until(() => demo.game.coordinator.task?.command_id === 'text_after_stop' && demo.game.coordinator.task.state === 'asking');
  assert.equal(demo.game.coordinator.closed, false); assert.equal(demo.game.dialogue, null);
});

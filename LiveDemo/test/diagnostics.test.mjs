import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import { GameplayDiagnostics, diagnosticEmitter } from '../src/diagnostics.mjs';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { createDemoServer } from '../src/server.mjs';

const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 600; i++) { if (check()) return; await pause(); }
  assert.fail('condition not reached');
}
async function recorder(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'capstone-diagnostics-'));
  const log = new GameplayDiagnostics({ directory, ...options });
  t.after(() => log.close()); return log;
}
async function readLog(log) {
  const files = (await readdir(log.directory)).filter((f) => f.endsWith('.jsonl')).sort();
  const text = (await Promise.all(files.map((file) => readFile(join(log.directory, file), 'utf8')))).join('');
  return { text, rows: text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
}
const transcript = (d, text, start, end, id, speaker = 'input') => d.handle({
  type: `session.${speaker}_transcript.delta`, delta: text, start_ms: start, end_ms: end, event_id: id });
const delegate = (d, offset, id) => d.handle({ type: 'session.delegation.created', event_id: `event_${id}`,
  offset_ms: offset, delegation: { id, target: 'client' } });

test('diagnostic records are readable before shutdown and exclude credentials/media recursively', async (t) => {
  const log = await recorder(t);
  const secret = 'sk-diagnosticSyntheticSecret0123456789';
  log.record('privacy.fixture', { api_key: secret, headers: { Authorization: `Bearer ${secret}` }, audio: 'PRIVATE_AUDIO_BASE64',
    nested: { sdp: 'PRIVATE_SDP', env: { ANY_SECRET: 'PRIVATE_ENV' }, answer: `설명 ${secret}` }, text: '발판을 밟고 기다려.' });
  const beforeClose = await readLog(log);
  assert.equal(log.closed, false);
  for (const privateValue of [secret, 'PRIVATE_AUDIO_BASE64', 'PRIVATE_SDP', 'PRIVATE_ENV'])
    assert.equal(beforeClose.text.includes(privateValue), false);
  assert.ok(beforeClose.text.includes('발판을 밟고 기다려.'));
  const event = beforeClose.rows.at(-1);
  assert.ok(event.at.endsWith('Z')); assert.ok(event.at_kst.endsWith('+09:00'));
  assert.equal(Date.parse(event.at), Date.parse(event.at_kst));
  assert.equal(event.sequence, 2); assert.ok(event.elapsed_ms >= 0);
  log.close();
  assert.equal((await readLog(log)).rows.at(-1).event, 'diagnostics.closed');
});

test('rotation/caps and oversized records are explicit and never overwrite earlier evidence', async (t) => {
  const log = await recorder(t, { maxFileBytes: 2048, maxFiles: 2, maxRecordBytes: 1024 });
  const firstPath = log.file;
  log.record('oversized', { text: '가'.repeat(3000) });
  for (let i = 0; i < 40; i++) log.record('rotation.fixture', { index: i, text: 'x'.repeat(80) });
  assert.equal(log.snapshot().capped, true);
  assert.ok(log.snapshot().dropped_events > 0);
  const { rows } = await readLog(log);
  assert.ok(rows.some((r) => r.event === 'diagnostics.record_truncated' && r.data.original_event === 'oversized'));
  assert.equal(rows.at(-1).event, 'diagnostics.limit_reached');
  assert.ok((await readFile(firstPath, 'utf8')).includes('diagnostics.started'));
  const files = await readdir(log.directory); assert.equal(files.length, 2);
  for (const file of files) assert.ok((await readFile(join(log.directory, file))).length <= 2048);
});

test('disabled/unwritable log destinations and throwing sinks do not stop gameplay', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'capstone-diagnostics-disabled-'));
  const disabled = new GameplayDiagnostics({ directory, enabled: false });
  disabled.record('not_saved'); disabled.close(); assert.deepEqual(await readdir(directory), []);
  const occupied = join(directory, 'occupied'); await writeFile(occupied, 'keep');
  const failed = new GameplayDiagnostics({ directory: occupied });
  assert.ok(failed.snapshot().error); assert.doesNotThrow(() => failed.record('ignored'));
  failed.close(); assert.equal(await readFile(occupied, 'utf8'), 'keep');
  const sink = { record() { throw new Error('recording_failed'); } };
  assert.doesNotThrow(() => diagnosticEmitter(sink)('event'));
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, diagnostics: sink });
  t.after(() => r.close());
  r.submit({ command_id: 'logging_failure', text: '파란 발판을 밟고 있어' });
  await until(() => r.coordinator.task.state === 'accepted');
  assert.equal(r.world.executions.length, 1);
});

test('late transcript invalidation, stale confirm, and unsupported progress speech remain distinguishable', async (t) => {
  const log = await recorder(t);
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, diagnostics: log });
  t.after(() => r.close());
  const d = r.createDialogue({ send() {}, liveSessionId: 'live_trace_fixture' });
  transcript(d, '발판을 밟고', 0, 400, 'first'); delegate(d, 500, 'delegation_one');
  const old = d.draft.draft_id;
  transcript(d, ' 기다려.', 510, 700, 'late');
  assert.equal(d.draft, null);
  assert.throws(() => r.confirm({ draft_id: old }), /stale_voice_draft/);
  transcript(d, '앱에 전달되는 중이야.', 800, 900, 'claim', 'output');
  const { rows } = await readLog(log);
  assert.ok(rows.some((e) => e.event === 'draft.created' && e.data.draft_id === old));
  const discarded = rows.find((e) => e.event === 'delegation.discarded');
  assert.equal(discarded.data.reason, 'speech_after_delegation');
  assert.equal(discarded.data.offset_ms, 500); assert.equal(discarded.data.fragment_start_ms, 510);
  assert.ok(rows.some((e) => e.event === 'request.confirm_rejected' && e.data.code === 'stale_voice_draft'));
  assert.ok(rows.some((e) => e.event === 'live.event' && e.data.delta === '앱에 전달되는 중이야.'));
  assert.equal(rows.some((e) => e.event === 'model.call_started'), false);
  assert.equal(r.coordinator.actionModel.inputs.length, 0);
  assert.ok(rows.filter((e) => e.event === 'live.event').every((e) => e.data.live_session_id === 'live_trace_fixture'));
});

test('transcript without delegation and out-of-order transcript rejection have separate evidence', async (t) => {
  const log = await recorder(t);
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' }, diagnostics: log });
  t.after(() => r.close()); const d = r.createDialogue({ send() {} });
  transcript(d, '계단이 있는 발판을 밟아줘.', 0, 400, 'no_delegate');
  transcript(d, '요청해볼게.', 500, 700, 'claim_no_delegate', 'output');
  let rows = (await readLog(log)).rows;
  assert.equal(rows.some((e) => e.event === 'live.event' && e.data.type === 'session.delegation.created'), false);
  assert.equal(rows.some((e) => e.event === 'draft.created'), false);
  delegate(d, 800, 'later'); const token = d.draft.draft_id;
  transcript(d, '늦은 조각', 100, 200, 'out_of_order');
  rows = (await readLog(log)).rows;
  const rejected = rows.find((e) => e.event === 'dialogue.event_rejected');
  assert.equal(rejected.data.code, 'transcript_out_of_order'); assert.equal(rejected.data.draft_id, token);
});

class VoiceSocket extends EventEmitter {
  readyState = 0; bufferedAmount = 0;
  send(bytes) {
    const event = JSON.parse(bytes);
    if (event.type === 'session.start') queueMicrotask(() => this.receive({ type: 'session.started', session: { id: 'live_native_trace' } }));
    if (event.type === 'session.close') queueMicrotask(() => this.receive({ type: 'session.closed', usage: {} }));
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  open() { this.readyState = 1; this.emit('open'); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}

test('native socket records confirmed request through model/execution and survives relay shutdown without key/audio', async (t) => {
  const log = await recorder(t); let voice;
  const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'mock' }, diagnostics: log,
    nativeSessionFactory: (options) => {
      voice = new VoiceSocket();
      return new NativeLiveSession({ ...options, socketFactory: () => { queueMicrotask(() => voice.open()); return voice; } });
    } });
  const port = await demo.listen();
  const client = new WebSocket(`ws://127.0.0.1:${port}/native`, { headers: { 'X-GPTLive-Native': '1' } });
  let demoClosed = false;
  t.after(async () => { client.terminate(); if (!demoClosed) await demo.close(); });
  await once(client, 'open');
  client.send(JSON.stringify({ type: 'voice.start', api_key: 'syntheticCredentialNeverRecordMe' }));
  await until(() => demo.snapshot().live.state === 'connected');
  client.send(JSON.stringify({ type: 'audio.input', audio: 'AQIDBA==' }));
  voice.receive({ type: 'session.output_audio.delta', delta: 'BQYHCA==' });
  const d = demo.game.dialogue;
  transcript(d, '파란 발판을 밟고 있어', 0, 300, 'request'); delegate(d, 400, 'delegate_native');
  const draftId = d.draft.draft_id;
  client.send(JSON.stringify({ type: 'task.confirm', draft_id: draftId }));
  await until(() => demo.game.coordinator.task?.state === 'accepted');
  demo.game.advance('holding'); demo.game.advance('player_passed');
  await until(() => demo.game.coordinator.task.state === 'completed');
  const status = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
  assert.equal(status.diagnostics.directory, log.directory);
  client.close(); await once(client, 'close'); await demo.close(); demoClosed = true;
  const { rows, text } = await readLog(log);
  for (const value of ['syntheticCredentialNeverRecordMe', 'AQIDBA==', 'BQYHCA==']) assert.equal(text.includes(value), false);
  for (const event of ['client.request', 'request.confirm_received', 'draft.confirmed', 'coordinator.decision_input',
    'model.call_started', 'model.call_returned', 'coordinator.decision_response', 'coordinator.execution_command',
    'coordinator.execution_result', 'dialogue.closed', 'diagnostics.closed']) assert.ok(rows.some((r) => r.event === event), event);
  assert.ok(rows.some((r) => r.event === 'coordinator.update' && r.data.detail.state === 'completed'));
  assert.ok(rows.some((r) => r.event === 'model.call_returned' && r.data.response.kind === 'action'));
});

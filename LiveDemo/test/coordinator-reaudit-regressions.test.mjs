import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { MockActionModel } from '../src/coordinator/mock.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  const end = Date.now() + 3000;
  while (Date.now() < end) { if (fn()) return; await pause(5); }
  assert.fail('reaudit regression timed out');
}
const identity = input => Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id',
  'task_id', 'task_epoch', 'observation_revision'].map(key => [key, input[key]]));
function fixture(t, actionModel = null, env = {}) {
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_VOICE_SETTLE_MS: '100', ...env }, actionModel });
  const observe = r.world.getObservation.bind(r.world), sent = [];
  r.world.getObservation = async context => {
    const observation = await observe(context);
    if (r.coordinator.operation && !['completed', 'failed', 'cancelled'].includes(r.coordinator.operation.status)) {
      observation.execution_idle = false; observation.available_actions = [];
    }
    return observation;
  };
  const d = r.createDialogue({ timelineNow: () => 0, send(event) {
    sent.push(event);
    queueMicrotask(() => d.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
  } });
  const transcript = (delta, start_ms, end_ms, speaker = 'input') => d.handle({
    type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms, end_ms });
  const delegate = (offset_ms, id = randomUUID()) => d.handle({
    type: 'session.delegation.created', delegation: { id, target: 'client' }, offset_ms });
  t.after(() => r.close());
  return { r, d, sent, transcript, delegate };
}
async function hold(f) {
  const task = f.r.submit({ command_id: 'original', text: '파란 발판을 밟고 있어' });
  await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
  return task;
}

test('R1: a new ID repeating the running instruction supersedes pending replacement; an ID retry does not', async t => {
  const model = new MockActionModel(); let release, input, signal;
  const f = fixture(t, { decide: (i, options) => i.request_phase === 'admission'
    ? new Promise(resolve => { release = resolve; input = i; signal = options.signal; }) : model.decide(i) });
  const original = await hold(f), operation = f.r.coordinator.operation.operation_id;
  f.r.submit({ command_id: 'replacement', text: '파란 발판으로 이동해' }); await until(() => release);
  f.r.submit({ command_id: 'original', text: original.text });
  assert.equal(f.r.coordinator.admission.command_id, 'replacement'); assert.equal(signal.aborted, false);
  f.r.submit({ command_id: 'latest-keep-original', text: original.text });
  assert.equal(signal.aborted, true);
  assert.equal(f.r.coordinator.admission, null);
  assert.equal(f.r.coordinator.modelUnsettled, true);
  release({ ...identity(input), kind: 'replace' }); await f.r.coordinator.pumpPromise;
  assert.equal(f.r.coordinator.operation.operation_id, operation);
  assert.equal(f.r.coordinator.task.phase, 'holding');
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.r.world.executions.length, 1);
  f.r.submit({ command_id: 'later-move', text: '파란 발판으로 이동해' });
  await until(() => input.user_request.text === '파란 발판으로 이동해' && !signal.aborted);
  release({ ...identity(input), kind: 'replace' }); await until(() => f.r.world.executions.length === 2);
  assert.equal(f.r.world.command.action.action, 'move_to');
});

test('R2: split correction before model completion withdraws old execution and keeps its target at default settling', async t => {
  const model = new MockActionModel(); let first, release, signal;
  const f = fixture(t, { decide: (input, options) => {
    if (!first) { first = input; signal = options.signal; return new Promise(resolve => { release = resolve; }); }
    return model.decide(input);
  } }, { COORD_VOICE_SETTLE_MS: '600' });
  f.transcript('파란 발판으로 이동해.', 0, 400); f.delegate(300); await until(() => release);
  f.transcript(' 아', 500, 600);
  assert.equal(signal.aborted, true);
  // Even an uncooperative model resolving between the two word fragments must not dispatch.
  release(await model.decide(first)); await f.r.coordinator.pumpPromise;
  f.transcript('니, 밟고 기다려.', 600, 800);
  assert.equal(f.r.world.executions.length, 0);
  f.delegate(700); await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.text, '파란 발판으로 이동해. 아니, 밟고 기다려.');
  assert.equal(f.r.world.command.action.action, 'hold_plate'); assert.equal(f.r.world.cancellations.length, 0);
});

test('R2: arbitrary correction-prefix splits preserve an owned action until semantic admission', async t => {
  for (const pieces of [[' ', '아', '니, 밟고 기다려.'], [' 말', '고, 밟고 기다려.'],
    [' 하', '지 말고 밟고 기다려.'], [' 취', '소하', '지 마.'], [' 멈', '추', '지 마.']]) {
    const f = fixture(t);
    f.transcript('파란 발판을 밟고 있어.', 0, 400); f.delegate(300);
    await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
    const operation = f.r.coordinator.operation.operation_id;
    pieces.forEach((piece, index) => f.transcript(piece, 500 + index * 100, 600 + index * 100));
    assert.equal(f.r.world.cancellations.length, 0);
    assert.equal(f.r.coordinator.operation.operation_id, operation);
    assert.equal(f.r.coordinator.task.phase, 'holding');
    f.delegate(500 + pieces.length * 100 - 1);
    assert.equal(f.d.draft.text, '파란 발판을 밟고 있어.' + pieces.join(''));
  }
});

test('R3: empty, answered and greeting-only delegations expire without disturbing the owned action', async t => {
  const fixtures = ['empty', 'answered', 'greeting'].map(kind => {
    const f = fixture(t, null, { COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000' }); return { kind, f };
  });
  for (const { kind, f } of fixtures) {
    await hold(f);
    if (kind === 'answered') { f.transcript('지금 뭐 하고 있어?', 0, 100); f.transcript('발판을 유지해.', 100, 200, 'output'); }
    if (kind === 'greeting') f.transcript('안녕.', 0, 100);
    f.delegate(300);
  }
  await pause(1200);
  for (const { kind, f } of fixtures) {
    assert.equal(f.d.pendingDelegation, null, kind); assert.equal(f.d.error, 'voice_transcript_incomplete', kind);
    assert.equal(f.d.draft, null); assert.equal(f.r.world.executions.length, 1); assert.equal(f.r.world.cancellations.length, 0);
    assert.equal(f.r.coordinator.task.phase, 'holding');
    const repair = f.sent.filter(e => e.type === 'session.commentary.append' && e.content.includes('말끝'));
    assert.equal(repair.length, 1);
    assert.match(repair[0].content, /다시.*[?？]/);
    f.transcript('파란 발판으로 이동해.', 2000, 2400); f.delegate(2300);
    await until(() => f.r.world.executions.length === 2); assert.equal(f.d.error, null);
  }
});

test('R3: fragments and delegation retries do not renew the same transcript deadline', async t => {
  const f = fixture(t, null, { COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000' });
  f.delegate(500, 'same-delegation'); await pause(650);
  f.transcript('파란 발판', 0, 100); f.delegate(500, 'same-delegation'); f.delegate(500, 'same-offset-new-id');
  await pause(550);
  assert.equal(f.d.pendingDelegation, null); assert.equal(f.d.error, 'voice_transcript_incomplete');
  const repair = f.sent.filter(e => e.type === 'session.commentary.append' && e.content.includes('말끝'));
  assert.equal(repair.length, 1);
  assert.match(repair[0].content, /다시.*[?？]/);
  assert.equal(f.r.world.executions.length, 0);
});

test('R3: a covered transcript near its deadline can settle, while discarded or stopped requests never expire later', async t => {
  const f = fixture(t, null, { COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000', COORD_VOICE_SETTLE_MS: '600' });
  const stopped = fixture(t, null, { COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000' });
  const discarded = fixture(t, null, { COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000' });
  f.delegate(300); stopped.delegate(300); discarded.delegate(300);
  stopped.d.stopNewWork(); discarded.r.cancel();
  await pause(750); f.transcript('파란 발판으로 이동해.', 0, 400);
  await until(() => f.r.world.executions.length === 1);
  for (const g of [f, stopped, discarded]) {
    assert.equal(g.d.error, null);
    assert.equal(g.sent.some(e => /다시 말씀/.test(e.content)), false);
  }
});

test('R6: a late admission cancel preserves confirmed terminal task, result and dialogue', async t => {
  for (const outcome of ['completed', 'failed', 'cancelled']) {
    const model = new MockActionModel(); let release, input;
    const f = fixture(t, { decide: i => i.request_phase === 'admission'
      ? new Promise(resolve => { input = i; release = resolve; }) : model.decide(i) });
    await hold(f); f.r.submit({ command_id: 'stop-before-completion', text: '이제 그만해' }); await until(() => release);
    if (outcome === 'completed') f.r.advance('player_passed');
    else if (outcome === 'failed') f.r.advance('failed');
    else f.r.world.report('cancelled', null, { confirmed: true, detail: 'fixture engine stopped' });
    const terminalTask = structuredClone(f.r.coordinator.task), results = structuredClone(f.r.coordinator.results);
    release({ ...identity(input), kind: 'cancel' }); await f.r.coordinator.pumpPromise;
    assert.deepEqual(f.r.coordinator.task, terminalTask, outcome);
    assert.deepEqual(f.r.coordinator.results, results); assert.equal(f.r.world.cancellations.length, 0);
    assert.equal(f.r.coordinator.admission.state, 'unchanged');
    assert.match(f.sent.at(-1).content, /이미 끝난/);
    assert.equal(f.sent.some(e => /실행 전 요청을 취소/.test(e.content)), false);
    // The explicit button/API has the same terminal-result protection.
    f.r.cancel(); assert.deepEqual(f.r.coordinator.task, terminalTask); assert.deepEqual(f.r.coordinator.results, results);
  }
});

test('R6: cancel admission still stops an active operation and accepts only its engine acknowledgement', async t => {
  const model = new MockActionModel();
  const f = fixture(t, { decide: i => i.request_phase === 'admission'
    ? { ...identity(i), kind: 'cancel' } : model.decide(i) });
  await hold(f);
  const cancel = f.r.world.cancel.bind(f.r.world); let command;
  f.r.world.cancel = async c => { command = c; };
  f.r.submit({ command_id: 'stop-active', text: '이제 그만해' }); await until(() => command);
  assert.equal(f.r.coordinator.task.state, 'cancelling');
  await cancel(command);
  assert.equal(f.r.coordinator.task.state, 'cancelled'); assert.equal(f.r.coordinator.task.result.confirmed, true);
  assert.equal(f.r.world.cancellations.length, 1);
});

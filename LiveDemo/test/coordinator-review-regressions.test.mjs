import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { MockActionModel } from '../src/coordinator/mock.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  const end = Date.now() + 3000;
  while (Date.now() < end) { if (fn()) return; await pause(5); }
  assert.fail('review regression timed out');
}
function fixture(t, actionModel = null) {
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_VOICE_SETTLE_MS: '100' }, actionModel });
  const clock = { ms: 0 }, sent = [];
  const d = runtime.createDialogue({ timelineNow: () => clock.ms, send(event) {
    sent.push(event);
    queueMicrotask(() => d.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
  } });
  const transcript = (delta, start_ms, end_ms, speaker = 'input') => d.handle({
    type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms, end_ms });
  const delegate = offset_ms => d.handle({ type: 'session.delegation.created', delegation: { id: randomUUID(), target: 'client' }, offset_ms });
  t.after(() => runtime.close());
  return { r: runtime, d, clock, sent, transcript, delegate };
}
async function hold(f) {
  f.r.submit({ command_id: randomUUID(), text: '파란 발판을 밟고 있어' });
  await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
  return f.r.coordinator.operation.operation_id;
}

test('F1: negated stop, information and unclear requests preserve the real coordinator execution', async t => {
  for (const text of ['작업 취소하지 마.', '지금 뭐 하고 있어?', '저거 부탁해']) {
    const f = fixture(t), operation = await hold(f);
    f.transcript(text, 1000, 1400); f.delegate(1300);
    await until(() => ['unchanged', 'asking'].includes(f.r.coordinator.admission?.state));
    assert.equal(f.r.coordinator.operation.operation_id, operation);
    assert.equal(f.r.coordinator.task.phase, 'holding');
    assert.equal(f.r.world.cancellations.length, 0);
    assert.equal(f.r.world.executions.length, 1);
    assert.equal(f.r.coordinator.actionModel.inputs.at(-1).request_phase, 'admission');
  }
});

test('F1: replacement requires admission, engine cancellation ACK, then fresh candidate selection', async t => {
  const model = new MockActionModel(); let release;
  const f = fixture(t, { decide: input => input.request_phase === 'admission'
    ? new Promise(resolve => { release = async () => resolve(await model.decide(input)); }) : model.decide(input) });
  const operation = await hold(f), cancel = f.r.world.cancel.bind(f.r.world); let cancellation;
  f.r.world.cancel = async command => { cancellation = command; };
  f.transcript('파란 발판으로 이동해.', 1000, 1400); f.delegate(1300);
  await until(() => release);
  assert.equal(f.r.coordinator.operation.operation_id, operation); assert.equal(cancellation, undefined);
  await release(); await until(() => cancellation);
  assert.equal(f.r.world.executions.length, 1); assert.equal(model.inputs.length, 2);
  await cancel(cancellation); await until(() => f.r.world.executions.length === 2);
  assert.equal(model.inputs.at(-1).request_phase, 'selection');
  assert.equal(f.r.world.command.action.action, 'move_to');
});

test('F1: failed or malformed admission cannot stop the current action', async t => {
  for (const kind of ['error', 'action']) {
    const model = new MockActionModel();
    const f = fixture(t, { decide: async input => {
      if (input.request_phase !== 'admission') return model.decide(input);
      if (kind === 'error') throw new Error('unavailable');
      return model.decide({ ...input, request_phase: 'selection' });
    } });
    await hold(f); f.r.submit({ command_id: randomUUID(), text: '파란 발판으로 이동해' });
    await until(() => f.r.coordinator.admission?.state === 'failed');
    assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.r.coordinator.task.phase, 'holding');
  }
});

test('an admission response delivered after explicit cancel cannot restart execution or overlap model calls', async t => {
  const model = new MockActionModel(); let release;
  const f = fixture(t, { decide: input => input.request_phase === 'admission'
    ? new Promise(resolve => { release = async () => resolve(await model.decide(input)); }) : model.decide(input) });
  await hold(f);
  f.r.submit({ command_id: randomUUID(), text: '파란 발판으로 이동해.' }); await until(() => release);
  f.r.cancel(); assert.equal(f.r.coordinator.modelUnsettled, true);
  f.r.submit({ command_id: randomUUID(), text: '파란 발판을 밟고 있어.' }); await pause(20);
  assert.equal(f.r.world.executions.length, 1);
  await release(); await until(() => f.r.world.executions.length === 2);
  assert.equal(f.r.world.command.action.action, 'hold_plate'); assert.equal(f.r.world.cancellations.length, 1);
});

test('F2: a suffix delayed beyond the old 600 ms timer stays in the same negated request', async t => {
  const f = fixture(t); await hold(f);
  f.transcript('작업 취소', 1000, 1300); f.delegate(1500);
  await pause(750);
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.d.lastRequest, null);
  f.transcript('하지 마.', 1400, 1600);
  await until(() => f.r.coordinator.admission?.state === 'unchanged');
  assert.equal(f.d.lastRequest.text, '작업 취소하지 마.');
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.r.world.executions.length, 1);
});

test('F2: a late correction withdraws preflight work and retains the target for the next delegation', async t => {
  const model = new MockActionModel(); let first, finish;
  const f = fixture(t, { decide: input => {
    if (!first) { first = input; return new Promise(resolve => { finish = resolve; }); }
    return model.decide(input);
  } });
  f.transcript('파란 발판으로 이동해.', 0, 400); f.delegate(300);
  await until(() => finish);
  f.transcript(' 아니, 밟고 기다려.', 500, 800); f.delegate(700);
  finish(await model.decide(first));
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.r.world.command.action.action, 'hold_plate');
  assert.equal(f.d.lastRequest.text, '파란 발판으로 이동해. 아니, 밟고 기다려.');
});

test('F2: incomplete transcript expires without execution and a fresh spoken request recovers', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('작업 취소', 0, 300); f.delegate(500); f.clock.ms = 1000;
  await until(() => f.d.error === 'voice_transcript_incomplete');
  assert.equal(f.d.draft, null); assert.equal(f.r.coordinator.task, null);
  f.transcript('하지 마.', 400, 600); f.delegate(500); await pause(150);
  assert.equal(f.d.lastRequest, null);
  f.transcript('파란 발판으로 이동해.', 2000, 2400); f.delegate(2300);
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.text, '파란 발판으로 이동해.'); assert.equal(f.d.error, null);
});

test('a correction after confirmed completion preserves that result while collecting the next request', async t => {
  const f = fixture(t);
  f.transcript('파란 발판으로 이동해.', 0, 400); f.delegate(300);
  await until(() => f.r.world.executions.length === 1);
  f.r.world.report('completed', null, { confirmed: true, detail: 'actual fixture arrival', arrived: true });
  const completed = f.r.coordinator.task.task_id;
  f.transcript(' 아니, 밟고 기다려.', 500, 800);
  assert.equal(f.r.coordinator.task.state, 'completed'); assert.equal(f.r.coordinator.task.task_id, completed);
  assert.equal(f.r.coordinator.operation.result.confirmed, true);
  f.delegate(700); await until(() => f.r.world.executions.length === 2);
  assert.equal(f.r.world.command.action.action, 'hold_plate');
});

test('F3: UI cancel or typed replacement rejects late prior audio and permits genuinely new speech', async t => {
  for (const cancel of [true, false]) {
    const f = fixture(t);
    f.transcript('부탁인데 ', 0, 300);
    f.clock.ms = 800;
    if (cancel) f.r.cancel(); else f.r.submit({ command_id: randomUUID(), text: '파란 발판으로 이동해' });
    f.transcript('파란 발판을 밟고 있어.', 400, 600); f.delegate(500);
    await pause(150);
    assert.equal(f.r.world.executions.length, cancel ? 0 : 1); assert.equal(f.d.lastRequest, null);
    f.transcript('파란 발판을 밟고 있어.', 2000, 2400); f.delegate(2300);
    await until(() => f.r.world.executions.length === (cancel ? 1 : 2));
    assert.equal(f.r.world.command.action.action, 'hold_plate');
  }
});

test('F4: an early delegation cannot consume an answered question while holding', async t => {
  const f = fixture(t); await hold(f);
  f.transcript('지금 뭐 하고 있어?', 800, 1100);
  f.transcript('발판을 밟고 기다리고 있어.', 1200, 1800, 'output');
  f.delegate(5000); await pause(750);
  assert.equal(f.d.draft, null); assert.equal(f.d.lastRequest, null);
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.r.coordinator.actionModel.inputs.length, 1);
  f.transcript('파란 발판으로 이동해.', 4800, 5200);
  await until(() => f.r.world.executions.length === 2);
  assert.equal(f.d.lastRequest.text, '파란 발판으로 이동해.');
});

test('F6: stopping voice cancels immediately before outstanding context ACKs, keeping engine ACK tracking', async t => {
  const f = fixture(t); await hold(f);
  await pause(5); f.d.send = () => {};
  f.d.append('session.thinking.append', null, 'pending');
  const cancel = f.r.world.cancel.bind(f.r.world); let cancellation;
  f.r.world.cancel = async command => { cancellation = command; };
  f.d.stopNewWork(); await until(() => cancellation);
  assert.equal(f.d.busy, true); assert.equal(f.r.coordinator.task.state, 'cancelling');
  assert.equal(f.r.coordinator.closed, false);
  await cancel(cancellation);
  assert.equal(f.r.coordinator.task.state, 'cancelled'); assert.equal(f.d.busy, true);
});

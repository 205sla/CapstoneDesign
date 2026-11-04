import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  const end = Date.now() + 3000;
  while (Date.now() < end) { if (check()) return; await pause(5); }
  assert.fail('automatic voice condition not reached');
}
function fixture(t) {
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_VOICE_SETTLE_MS: '100' } });
  const sent = [], d = r.createDialogue({ send(event) {
    sent.push(event);
    queueMicrotask(() => d.handle({ type: event.type.replace('.append', '.appended'), client_event_id: event.event_id }));
  } });
  t.after(() => r.close());
  const transcript = (delta, start_ms, end_ms, speaker = 'input') => d.handle({
    type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms, end_ms });
  const delegate = (offset_ms, id = randomUUID()) => d.handle({
    type: 'session.delegation.created', delegation: { id, target: 'client' }, offset_ms });
  return { r, d, sent, transcript, delegate };
}

test('a delegated voice request executes automatically once; transcript alone and duplicate delegations do not execute', async (t) => {
  const { r, d, sent, transcript, delegate } = fixture(t);
  transcript('파란 발판을 밟고 있어', 0, 400);
  await pause(130); assert.equal(r.coordinator.task, null);
  delegate(300, 'hold');
  await until(() => r.world.executions.length === 1);
  assert.equal(r.coordinator.task.source, 'voice_delegated');
  assert.equal(r.world.command.action.action, 'hold_plate');
  assert.equal(d.snapshot().mode, 'automatic'); assert.equal(d.draft, null);
  assert.equal(d.lastRequest.text, '파란 발판을 밟고 있어');
  delegate(300, 'hold'); delegate(300, 'same_utterance');
  await pause(130);
  assert.equal(r.coordinator.actionModel.inputs.length, 1); assert.equal(r.world.executions.length, 1);
  assert.equal(sent.some((event) => /확정을 누르|확인하고/.test(event.content)), false);
});

test('assistant backchannels during speech preserve the whole delegated instruction', async (t) => {
  const { r, transcript, delegate } = fixture(t);
  transcript('파란 발판을 ', 0, 200);
  transcript('응.', 200, 400, 'output');
  transcript('밟고 ', 400, 600);
  transcript('알겠어.', 600, 800, 'output');
  transcript('기다려.', 800, 1000); delegate(900);
  await until(() => r.world.executions.length === 1);
  assert.equal(r.coordinator.actionModel.inputs[0].user_request.text, '파란 발판을 밟고 기다려.');
  assert.equal(r.world.command.action.action, 'hold_plate');
});

test('early delegation waits for transcript and settling includes a late negation instead of cancelling', async (t) => {
  const { r, d, transcript, delegate } = fixture(t);
  r.submit({ command_id: randomUUID(), text: '파란 발판을 밟고 있어' });
  await until(() => r.world.executions.length === 1);
  delegate(1500);
  await pause(130); assert.equal(r.world.cancellations.length, 0);
  transcript('작업 취소', 1000, 1300);
  await pause(60); transcript('하지 마.', 1400, 1600);
  assert.equal(r.world.cancellations.length, 0); assert.equal(d.draft.kind, 'request');
  await until(() => r.coordinator.admission?.state === 'unchanged');
  const request = r.coordinator.actionModel.inputs.at(-1).user_request;
  assert.equal(request.text, '작업 취소하지 마.'); assert.equal(request.source, 'voice_delegated');
  assert.equal(r.world.cancellations.length, 0);
});

test('a correction after the delegation cancels its timer and waits for a fresh delegation', async (t) => {
  const { r, transcript, delegate } = fixture(t);
  transcript('파란 발판으로 이동해.', 0, 300); delegate(200);
  await pause(50); transcript(' 아니, 밟고 기다려.', 500, 700);
  await pause(130); assert.equal(r.coordinator.task, null);
  delegate(600);
  await until(() => r.world.executions.length === 1);
  assert.equal(r.coordinator.actionModel.inputs[0].user_request.text, '파란 발판으로 이동해. 아니, 밟고 기다려.');
  assert.equal(r.world.command.action.action, 'hold_plate');
});

test('a map question stays conversation; an explicit stop then cancels without a second model call', async (t) => {
  const { r, d, transcript, delegate } = fixture(t);
  transcript('파란 발판을 밟고 있어', 0, 300); delegate(200);
  await until(() => r.world.executions.length === 1); r.advance('holding');
  transcript('문은 어디 있어?', 800, 1100);
  transcript('앞쪽에 문이 있어.', 1200, 1500, 'output');
  await pause(130); assert.equal(r.coordinator.actionModel.inputs.length, 1);
  transcript('멈춰.', 1600, 1800); delegate(1700);
  await until(() => r.coordinator.task.state === 'cancelled');
  assert.equal(r.world.cancellations.length, 1); assert.equal(r.coordinator.actionModel.inputs.length, 1);
  assert.equal(d.lastRequest.kind, 'cancel');
  transcript('파란 발판으로 이동해.', 2100, 2400); delegate(2300);
  await until(() => r.world.executions.length === 2);
  assert.equal(r.coordinator.task.text, '파란 발판으로 이동해.');
});

test('a new voice instruction waits for the previous engine cancellation ACK before replacing the action', async (t) => {
  const { r, transcript, delegate } = fixture(t);
  transcript('파란 발판을 밟고 있어', 0, 300); delegate(200);
  await until(() => r.world.executions.length === 1);
  const cancel = r.world.cancel.bind(r.world); let pending;
  r.world.cancel = async (command) => { pending = command; };
  transcript('파란 발판으로 이동해.', 800, 1100); delegate(1000);
  await until(() => r.coordinator.task.state === 'blocked');
  assert.equal(r.world.executions.length, 1); assert.equal(r.coordinator.actionModel.inputs.length, 2);
  await cancel(pending);
  await until(() => r.world.executions.length === 2);
  assert.equal(r.world.command.action.action, 'move_to');
});

test('stopping, disconnecting, or replacing voice cancels pending automatic submission', async (t) => {
  for (const close of [(d) => d.stopNewWork(), (d) => d.dispose(), (d, r) => r.createDialogue({ send() {} })]) {
    const { r, d, transcript, delegate } = fixture(t);
    transcript('파란 발판을 밟고 있어', 0, 300); delegate(200);
    close(d, r); await pause(130);
    assert.equal(r.world.executions.length, 0); assert.equal(r.coordinator.task, null);
  }
});

test('malformed or out-of-order transcript cancels the automatic submission', async (t) => {
  for (const delta of [42, '하지 마.']) {
    const { r, d, transcript, delegate } = fixture(t);
    transcript('작업 취소', 200, 400); delegate(500);
    transcript(delta, 0, 100);
    await pause(130);
    assert.ok(d.error); assert.equal(d.draft, null); assert.equal(r.coordinator.task, null);
  }
});

test('automatic submission errors are visible and do not retry or escape the timer', async (t) => {
  const { r, d, sent, transcript, delegate } = fixture(t); let calls = 0;
  r.coordinator.submit = () => { calls++; throw Object.assign(new Error('blocked'), { code: 'execution_outcome_unknown' }); };
  transcript('파란 발판을 밟고 있어', 0, 300); delegate(200);
  await until(() => d.error);
  assert.equal(d.error, 'execution_outcome_unknown');
  const failure = sent.filter(event => event.type === 'session.commentary.append');
  assert.equal(failure.length, 1, 'failure is surfaced once');
  assert.match(failure[0].content, /못|않/);
  assert.doesNotMatch(failure[0].content, /execution_outcome_unknown|접수|전달/);
  await pause(130); assert.equal(calls, 1); assert.equal(d.lastRequest, null);
});

test('explicit cancel or a newer typed instruction supersedes an unsettled voice request', async (t) => {
  for (const cancel of [true, false]) {
    const { r, d, transcript, delegate } = fixture(t);
    transcript('파란 발판을 밟고 있어', 0, 300); delegate(400, 'old_voice');
    if (cancel) r.cancel();
    else r.submit({ command_id: randomUUID(), text: '파란 발판으로 이동해' });
    await pause(150);
    assert.equal(d.draft, null); assert.equal(d.lastRequest, null);
    assert.equal(r.world.executions.length, cancel ? 0 : 1);
    if (!cancel) assert.equal(r.world.command.action.action, 'move_to');
    delegate(400, 'late_old_voice'); await pause(130);
    assert.equal(r.world.executions.length, cancel ? 0 : 1);
  }
});

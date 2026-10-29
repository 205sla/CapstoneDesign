import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, ms = 6000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) assert.fail('voice movement follow-up timed out'); await pause(10); }
}
function setup(t, decide) {
  const calls = [], diagnostics = [];
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' },
    diagnostics: { record(event, data) { diagnostics.push({ event, data }); } },
    actionModel: { async decide(input) {
      calls.push(structuredClone(input));
      const identity = Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k => [k,input[k]]));
      return { ...identity, ...decide(input) };
    } } });
  const dialogue = runtime.createDialogue({ send(event) {
    queueMicrotask(() => dialogue.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
  } });
  t.after(() => runtime.close());
  const say = (delta, speaker, start_ms, end_ms) => dialogue.handle({ type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms, end_ms });
  const submit = text => runtime.coordinator.submit({ command_id: randomUUID(), text, source: 'voice_recovered' });
  return { runtime, dialogue, calls, diagnostics, say, submit };
}
const move = input => {
  const c = input.observation.available_actions.find(c => c.action === 'move_to');
  return { kind: 'action', candidate_id: c.candidate_id, action: { action: c.action, target_id: c.target_id, arguments: c.arguments } };
};

test('an immediate answer carries only the unresolved user request and model question into admission and selection', async t => {
  const f = setup(t, input => input.request_phase !== 'admission' ? move(input) :
    input.user_request.text === '이동해줘' ? { kind: 'ask', question: '어떤 위치로 이동할까요?' } :
      input.user_request.text === '현재 상태를 알려줘' ? { kind: 'keep_current' } : { kind: 'replace' });
  f.submit('이동해줘');
  await until(() => f.runtime.coordinator.admission?.state === 'asking');
  f.runtime.coordinator.memory.add({ speaker: 'assistant', text: '내가 버튼을 누를게.' });
  f.submit('레버가 있는 곳으로');
  await until(() => f.runtime.world.executions.length === 1);
  for (const input of f.calls.slice(1)) {
    assert.deepEqual(input.clarification_context, { user_request: '이동해줘', question: '어떤 위치로 이동할까요?' });
    assert.equal(input.user_request.text, '레버가 있는 곳으로');
  }
  assert.equal(f.runtime.world.executions.length, 1);
  f.submit('현재 상태를 알려줘');
  await until(() => f.calls.length === 4);
  assert.equal(f.calls.at(-1).clarification_context, undefined);
});

test('cancel, correction and expiry remove pending clarification; a negative reply remains the latest request', async t => {
  for (const mode of ['cancel', 'correction', 'expiry', 'negative']) {
    const f = setup(t, input => input.user_request.text === '레버 해' ?
      { kind: 'ask', question: '레버를 어떻게 할까요?' } : { kind: 'keep_current' });
    f.submit('레버 해'); await until(() => f.runtime.coordinator.admission?.state === 'asking');
    if (mode === 'cancel') f.runtime.coordinator.cancel();
    if (mode === 'correction') f.runtime.coordinator.withdraw(f.runtime.coordinator.admission.command_id);
    if (mode === 'expiry') f.runtime.coordinator.pendingClarification.created_at -= 60001;
    f.submit('아니, 하지 마'); await until(() => f.calls.length === 2);
    assert.equal(f.calls[1].user_request.text, '아니, 하지 마');
    assert.equal(Boolean(f.calls[1].clarification_context), mode === 'negative');
    assert.equal(f.runtime.world.executions.length, 0);
    assert.equal(f.runtime.world.cancellations.length, 0);
  }
});

test('chat adapter exposes bounded clarification in both phases without importing assistant promises into admission', async t => {
  const f = setup(t, () => ({ kind: 'keep_current' }));
  f.submit('올려줘'); await until(() => f.calls.length === 1);
  const input = f.calls[0];
  input.observation.map_id = 'puzzle_lab';
  input.clarification_context = { user_request: '레버 해', question: '레버를 어떻게 할까요?' };
  input.dialogue.push({ speaker: 'assistant', text: '버튼을 눌러 줄게.' });
  for (const request_phase of ['admission','selection']) {
    let body;
    const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'fixture',
      fetchImpl: async (_url, options) => {
        body = JSON.parse(options.body);
        return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ kind: 'ask', question: 'fixture' }) } }] }));
      } });
    await model.decide({ ...input, request_phase });
    const user = JSON.parse(body.messages.at(-1).content);
    assert.deepEqual(user.clarification_context, input.clarification_context);
    assert.equal(user.latest_user_request.replace(/[.]$/, ''), '올려줘');
    if (request_phase === 'admission') assert.deepEqual(user.decision_input.dialogue, []);
  }
});

test('recorded noun-form movement reaches admission before the later acknowledgement can erase it', async t => {
  const f = setup(t, input => input.request_phase === 'admission' ?
    (input.user_request.text === '응' ? { kind: 'keep_current' } : { kind: 'replace' }) : move(input));
  // Exact input offsets from the 23:49:56 human run. No Live delegation arrived.
  f.say(' 레버', 'input', 60000, 60200);
  f.say('가 있는 곳', 'input', 60400, 60600);
  f.say('으로', 'input', 60600, 60800);
  f.say(' 이동', 'input', 60800, 61000);
  f.say('레버가 있는 곳으로 가 달라는 거지?', 'output', 61000, 63000);
  await pause(4680); // Actual delay from the last input delta to "응".
  f.say(' 응', 'input', 65400, 65600);
  assert.equal(f.runtime.world.executions.length, 1);
  assert.equal(f.calls[0].user_request.text, '레버가 있는 곳으로 이동');
  assert.equal(f.calls[0].request_phase, 'admission');
});

test('a false submitted claim is diagnosed and a nearby negative correction never dispatches', async t => {
  const f = setup(t, () => ({ kind: 'keep_current' }));
  f.say('레버가 있는 곳으로 이동', 'input', 0, 1000);
  f.say('이동 요청을 앱에 전달했어.', 'output', 1000, 1400);
  f.say(' 아니, 가지 마', 'input', 1400, 1800);
  await until(() => f.calls.length === 1);
  assert.equal(f.calls[0].user_request.text, '레버가 있는 곳으로 이동 아니, 가지 마');
  assert.ok(f.diagnostics.some(e => e.event === 'speech.ungrounded_claim' && e.data.claim === 'submitted'));
  assert.equal(f.runtime.world.executions.length, 0);
  assert.equal(f.runtime.world.cancellations.length, 0);
});

test('a receipt claim requires the submitted words, not just an utterance ID reused by a correction', async t => {
  const f = setup(t, () => ({ kind: 'keep_current' }));
  f.say('레버로 이동해줘', 'input', 0, 1000);
  await until(() => f.dialogue.lastRequest);
  f.say('요청을 앱에 전달했어.', 'output', 1000, 1400);
  assert.equal(f.diagnostics.filter(e => e.event === 'speech.ungrounded_claim').length, 0);
  f.say(' 아니, 가지 마', 'input', 1400, 1800);
  f.say('요청을 앱에 전달했어.', 'output', 2000, 2400);
  assert.ok(f.diagnostics.some(e => e.event === 'speech.ungrounded_claim' && e.data.claim === 'submitted'));
  assert.equal(f.runtime.world.executions.length, 0);
});

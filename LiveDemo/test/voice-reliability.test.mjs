import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';
import { VoiceTestClock } from './helpers/voice-clock.mjs';

const fixture = name => JSON.parse(readFileSync(new URL(`fixtures/voice-incidents/${name}.json`, import.meta.url), 'utf8'));
function setup(t, decide = () => ({ kind: 'keep_current' })) {
  const calls = [], events = [], clock = new VoiceTestClock();
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' },
    diagnostics: { record(event, data) { events.push({ event, data }); } },
    actionModel: { async decide(input) {
      calls.push(structuredClone(input));
      const identity = Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k => [k, input[k]]));
      return { ...identity, ...await decide(input) };
    } } });
  let dialogue;
  dialogue = runtime.createDialogue({ clock, timelineNow: clock.now, send(e) {
    queueMicrotask(() => dialogue.handle({ type: e.type.replace(/append$/, 'appended'), client_event_id: e.event_id }));
  } });
  const say = (text, start, end, speaker = 'input') => dialogue.handle({ type: `session.${speaker}_transcript.delta`,
    event_id: randomUUID(), delta: text, start_ms: start, end_ms: end });
  t.after(() => runtime.close());
  return { runtime, dialogue, clock, calls, events, say };
}

for (const name of ['closest-followup', 'button-repeat']) test(`VR-002 recorded ${name}: every pending user turn reaches one admission`, async t => {
  const trace = fixture(name), f = setup(t);
  f.runtime.coordinator.pendingClarification = { command_id: 'seed-question', created_at: performance.now(), context: trace.initial_clarification };
  for (const e of trace.events) {
    await f.clock.advance(e.receipt_ms - f.clock.time);
    f.dialogue.handle({ ...e, event_id: randomUUID() });
  }
  await f.clock.advance(7000);
  assert.equal(f.calls.length, trace.expected.submissions);
  assert.equal(f.calls[0].user_request.text.trim(), trace.expected.latest_user_text);
  assert.equal(f.calls[0].pending_user_turns[0].text.trim(), trace.expected.preserved_user_text);
  assert.deepEqual(f.calls[0].clarification_context, trace.initial_clarification);
  assert.equal(f.dialogue.turnBuffer.pending().length, 0);
  assert.equal(f.dialogue.snapshot().voice_turns.filter(x => x.state === 'submitted').length, 2);
  assert.equal(f.events.filter(x => x.event === 'request.auto_submitted').length, 1);
  f.dialogue.handle({ type: 'session.delegation.created', delegation: { id: randomUUID(), target: 'client' }, offset_ms: trace.events.at(-1).end_ms + 200 });
  await f.clock.advance(6000);
  assert.equal(f.calls.length, 1, 'a late delegation must not replay any buffered turn');
});

test('VR-002 a later negative or new target stays latest while the earlier pending text remains evidence', async t => {
  for (const latest of ['아니, 누르지 마', '아니, 레버로 이동해']) {
    const f = setup(t);
    f.say('가장 가까운', 1000, 1600);
    f.say('버튼을 말한 거지?', 1800, 2600, 'output');
    await f.clock.advance(3694);
    f.say(latest, 5000, 6000);
    await f.clock.advance(7000);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].user_request.text, latest);
    assert.equal(f.calls[0].pending_user_turns[0].text, '가장 가까운');
    assert.equal(f.runtime.world.executions.length, 0, 'routing never chooses or executes the earlier action itself');
  }
});

test('VR-002 voice cancel, typed replacement, shutdown and submission errors give every pending turn an outcome', async t => {
  for (const mode of ['cancel','typed','stop','rejected']) {
    const f = setup(t);
    f.say('가장 가까운', 1000, 1600);
    if (mode === 'cancel') f.runtime.cancel();
    if (mode === 'typed') f.runtime.submit({ command_id: randomUUID(), text: '상태를 알려줘' });
    if (mode === 'stop') f.dialogue.stopNewWork();
    if (mode === 'rejected') f.runtime.coordinator.submit = () => { throw Object.assign(new Error(), { code: 'execution_outcome_unknown' }); };
    await f.clock.advance(7000);
    assert.equal(f.dialogue.turnBuffer.pending().length, 0);
    assert.equal(f.events.filter(x => x.event === 'request.auto_submitted').length, 0, 'failed submissions are never reported as accepted');
    assert.ok(f.events.some(x => x.event === 'voice.turn' && x.data.state === 'discarded'));
  }
});

test('VR-002 expired or overflowing turns are explicit failures and cannot silently reappear', async t => {
  const f = setup(t);
  f.say('오래된 대상', 0, 200);
  f.clock.time = 16000;
  f.say('설명 끝.', 300, 800, 'output');
  f.say('응', 17000, 17200);
  await f.clock.advance(7000);
  assert.equal(f.calls[0].user_request.text, '응');
  assert.equal(f.calls[0].pending_user_turns, undefined);
  assert.ok(f.events.some(x => x.event === 'voice.turn' && x.data.reason === 'expired'));
  const g = setup(t);
  for (let i = 0; i < 9; i++) {
    g.say(`대상 ${i}`, i * 3000, i * 3000 + 200);
    g.say('계속 말해.', i * 3000 + 400, i * 3000 + 600, 'output');
  }
  await g.clock.advance(7000);
  assert.equal(g.dialogue.error, 'voice_pending_capacity');
  assert.equal(g.calls.length, 0);
  assert.equal(g.dialogue.turnBuffer.pending().length, 0);
});

for (const phase of ['admission', 'selection']) test(`VR-002 acknowledgement during ${phase} retains the original inference`, async t => {
  let release, delayed = false;
  const f = setup(t, input => {
    if (!delayed && input.request_phase === phase) {
      delayed = true;
      return new Promise(resolve => { release = resolve; });
    }
    return { kind: delayed ? 'keep_current' : 'replace' };
  });
  f.say('버튼을 눌러줘', 0, 1000);
  await f.clock.advance(7000);
  assert.equal(typeof release, 'function');
  const retained = phase === 'admission' ? f.runtime.coordinator.admission : f.runtime.coordinator.task;
  const count = f.calls.length;
  f.say('들었어.', 1200, 1600, 'output');
  f.say('응', 8000, 8200);
  await f.clock.advance(7000);
  const pending = phase === 'admission' ? f.runtime.coordinator.admission : f.runtime.coordinator.task;
  assert.equal(pending, retained);
  assert.equal(f.calls.length, count);
  assert.equal(f.runtime.world.executions.length, 0);
  const duplicate = f.runtime.coordinator.submit({ command_id: f.dialogue.lastRequest.request_id, text: '응', source: 'voice_recovered', utterance_ids: f.dialogue.lastRequest.utterance_ids });
  assert.equal(duplicate.task_id, pending.task_id, 'a retry of the original incoming payload remains idempotent');
  release({ kind: phase === 'admission' ? 'replace' : 'keep_current' });
  await f.clock.advance(0);
  assert.equal(f.calls.at(-1).user_request.text, '버튼을 눌러줘');
  assert.equal(f.calls.length, phase === 'admission' ? count + 1 : count);
  assert.equal(f.runtime.world.executions.length, 0, 'fixture keep_current does not create an action');
  assert.ok(f.events.some(e => e.event === 'request.continued'));
  assert.equal(f.events.some(e => e.event === 'request.cohort_merged'), false);
});

test('VR-003 both model phases receive pending user words; admission sees disclosed target context without assistant claims', async t => {
  const f = setup(t);
  f.say('가장 가까운', 0, 400); f.say('버튼을 누를게.', 600, 1400, 'output');
  f.say('응', 4000, 4200); await f.clock.advance(7000);
  const input = f.calls[0]; input.observation.map_id = 'puzzle_lab';
  input.observation.known_objects = [{ id: 'button', kind: 'interactable', label: 'BP_LabButton', visibility: 'visible', position: [0,0,0], state: {}, view_context: { player_distance_m: 2, player_right_m: 0, player_forward_m: 2 } }];
  for (const request_phase of ['admission','selection']) {
    let payload;
    const model = new ChatActionModel({ url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'stub', fetchImpl: async (_url, options) => {
      payload = JSON.parse(options.body);
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"kind":"keep_current"}' } }] }));
    } });
    await model.decide({ ...input, request_phase });
    const user = JSON.parse(payload.messages.at(-1).content);
    assert.deepEqual(user.pending_user_turns, input.pending_user_turns);
    if (request_phase === 'admission') {
      assert.equal(user.observed_objects.objects[0].label, 'BP_LabButton');
      assert.deepEqual(user.decision_input.dialogue, []);
      assert.equal(JSON.stringify(user).includes('버튼을 누를게'), false);
    }
  }
});

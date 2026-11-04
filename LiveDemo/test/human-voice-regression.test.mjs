import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { dialogueGameFacts } from '../src/coordinator/dialogue-game-context.mjs';

const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) {
  const end = Date.now() + 5000;
  while (!check()) { if (Date.now() > end) assert.fail('human voice regression timed out'); await pause(10); }
}
function fixture(t, decision = { kind: 'ask', question: '레버에서 어떤 행동을 할까요?' }) {
  const calls = [], sent = [], diagnostics = [];
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_VOICE_TRANSCRIPT_WAIT_MS: '1000' },
    diagnostics: { record(event, data) { diagnostics.push({ event, data }); } },
    actionModel: { async decide(input) {
      calls.push(structuredClone(input));
      return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(k => [k,input[k]])), ...(typeof decision === 'function' ? decision(input) : decision) };
    } } });
  let d = r.createDialogue({ send(e) { sent.push(e); queueMicrotask(() => d.handle({ type: e.type.replace(/append$/, 'appended'), client_event_id: e.event_id })); } });
  t.after(() => r.close());
  const say = (text, speaker = 'input', start_ms = 0, end_ms = 1000) => d.handle({ type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta: text, start_ms, end_ms });
  return { r, d, calls, sent, diagnostics, say };
}

test('recorded clipped command asks through the same admission model; false arrival has no execution authority', async t => {
  const f = fixture(t);
  f.say('레버'); f.say(' 좀', 'input', 1000,1200); f.say(' 닫','input',1200,1400);
  f.say('응, 레버 지금 닫으려고 움직일게.', 'output', 1600,3000);
  await until(() => f.r.coordinator.admission?.state === 'asking');
  f.say('레버 앞에 도착했어. 지금 닫을게.', 'output',4000,6000);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].request_phase,'admission');
  assert.equal(f.calls[0].user_request.text,'레버 좀 닫');
  assert.equal(f.r.world.executions.length,0);
  assert.ok(f.diagnostics.some(e => e.event === 'speech.ungrounded_claim'));
  assert.ok(f.sent.some(e => e.type === 'session.commentary.append' && /잘못 말했어|앞서 말했어/.test(e.content)));
  assert.equal(f.sent.some(e => e.type === 'session.instructions.append'),false);
});

test('unlisted free speech is admitted without a promise or a known verb suffix', async t => {
  const f = fixture(t);
  f.say('저 레버 한번 다뤄 볼래');
  await until(() => f.calls.length === 1);
  assert.equal(f.calls[0].user_request.text, '저 레버 한번 다뤄 볼래');
  assert.equal(f.calls[0].request_phase,'admission');
  f.d.handle({ type:'session.delegation.created', delegation:{id:'late',target:'client'},offset_ms:1200 });
  await pause(1300); assert.equal(f.calls.length,1); assert.equal(f.r.world.executions.length,0);
});

test('complete command and negative correction both reach admission with their actual words', async t => {
  for (const text of ['레버 좀 닫아봐.', '레버 좀 닫아봐. 아니, 닫지 마.']) {
    const f = fixture(t, { kind:'keep_current' });
    f.say(text); await until(() => f.r.coordinator.admission?.state === 'unchanged');
    assert.equal(f.calls[0].user_request.text,text);
    assert.equal(f.calls[0].request_phase,'admission');
    assert.equal(f.r.world.executions.length,0); assert.equal(f.r.world.cancellations.length,0);
  }
});

test('completion, question and negated completion are distinguished; stale completion cannot justify a new request', async t => {
  const f = fixture(t);
  f.say('레버 좀 닫');
  for (const text of ['아직 도착하지 않았어.', '도착했어?', '도착했을 때 알려줄게.']) {
    f.say(text, 'output',1000,2000);
    f.d.open.delete('assistant'); // Distinct complete assistant utterances.
  }
  assert.equal(f.diagnostics.filter(e => e.event === 'speech.ungrounded_claim').length,0);
  f.say('레버 앞에 도착했어.', 'output',3000,4000);
  f.say(' 도착했어.', 'output',4000,5000);
  assert.equal(f.diagnostics.filter(e => e.event === 'speech.ungrounded_claim').length,1);
  assert.equal(f.r.world.executions.length,0);
});

test('recorded 17-part Lab context is compact without losing devices, states, targets or player-relative positions', () => {
  const recorded = JSON.parse(readFileSync(new URL('./fixtures/puzzle-lab-human-context.json',import.meta.url),'utf8'));
  const observation = { map_id:recorded.map, coordinate_frame:recorded.coordinate_frame, execution_idle:recorded.execution_idle,
    known_objects:recorded.objects, available_actions:recorded.available_actions };
  const original = structuredClone(observation);
  const facts = dialogueGameFacts(observation);
  assert.deepEqual(observation,original,'action observations are never rewritten');
  assert.equal(facts.objects.length,9);
  assert.equal(facts.available_actions.length,recorded.available_actions.length);
  assert.equal(facts.objects.find(o => o.label==='BP_LabLever').state.device_active,false);
  assert.equal(facts.objects.find(o => o.label==='BP_LabDoor').state.door_open,false);
  for (const object of facts.objects) {
    assert.deepEqual(object.view_context,recorded.objects.find(o => o.label===object.label).view_context);
  }
  assert.ok(facts.available_actions.every(a => a.target_id===null || facts.objects.some(o=>o.id===a.target_id)));
  assert.doesNotMatch(JSON.stringify(facts),/observation_session|component\.Device|property\.bDoorOpen/);
  const bytes=Buffer.byteLength(JSON.stringify(facts));
  assert.ok(bytes <= 3500,`recorded full map is bounded to 11 chunks rather than 17: ${bytes}`);
  const copy=structuredClone(observation); copy.known_objects[0].label=copy.known_objects[1].label;
  const duplicate=dialogueGameFacts(copy);
  assert.equal(new Set(duplicate.objects.map(o=>o.id)).size,duplicate.objects.length);
});

test('engine-confirmed current progress is allowed but a previous completion cannot ground a new request', async t => {
  const f=fixture(t,input=>{
    if(input.request_phase==='admission') return {kind:'replace'};
    const c=input.observation.available_actions.find(c=>c.action==='move_to');
    return {kind:'action',candidate_id:c.candidate_id,action:{action:c.action,target_id:c.target_id,arguments:c.arguments}};
  });
  f.say('파란 발판으로 이동해.');
  await until(()=>f.r.world.executions.length===1);
  f.say('지금 움직일게.', 'output',2000,3000);
  assert.equal(f.diagnostics.filter(e=>e.event==='speech.ungrounded_claim').length,0);
  f.r.world.report('completed',null,{confirmed:true,arrived:true,detail:'fixture arrival'});
  f.d.open.delete('assistant');
  f.say('도착했어.', 'output',4000,5000);
  assert.equal(f.diagnostics.filter(e=>e.event==='speech.ungrounded_claim').length,0);
  f.say('레버 좀 닫', 'input',20000,22000);
  f.d.open.delete('assistant');
  f.say('도착했어.', 'output',23000,24000);
  assert.equal(f.diagnostics.filter(e=>e.event==='speech.ungrounded_claim').length,1);
});

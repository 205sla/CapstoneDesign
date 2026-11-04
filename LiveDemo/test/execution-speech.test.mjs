import test from 'node:test';
import assert from 'node:assert/strict';
import { executionStatusQuestion, executionSpeech, spokenExecutionFact } from '../src/coordinator/execution-speech.mjs';
import { SpeechNotice } from '../src/coordinator/speech-notice.mjs';
import { VoiceTestClock } from './helpers/voice-clock.mjs';

function state(map = 'forest') {
  const context = { session_id: 'session', map_instance_id: map, observer_id: 'companion' };
  return { context, task: { task_id: 'task', task_epoch: 2, state: 'completed' },
    operation: { ...context, task_id: 'task', task_epoch: 2, operation_id: 'operation', target_label: 'any object',
      action: { action: 'move_to', target_id: 'arbitrary-id' }, status: 'completed', result: { confirmed: true, arrived: true } } };
}
test('read-only status queries are narrow; action/negation/compound utterances remain with the model', () => {
  for (const text of ['도착했어?', '지금 도착했어?', '다 왔니?', '끝났어?', '지금 뭐 하고 있어?', '진행 상태 알려줘'])
    assert.ok(executionStatusQuestion(text), text);
  for (const text of ['도착하면 눌러줘', '도착했어? 레버 눌러줘', '아니 도착하지 마', '레버 앞으로 가줘', '응', '도착했어? 아니 멈춰'])
    assert.equal(executionStatusQuestion(text), null, text);
});
test('verified status uses common execution contracts across arbitrary maps and labels', () => {
  for (const map of ['forest', 'warehouse', 'future-map-without-puzzle-objects']) {
    const c = state(map);
    assert.equal(executionSpeech(c, 'arrival').text, '목표 지점에 도착했어.');
    c.operation.target_label = '언덕 정상';
    assert.equal(executionSpeech(c).kind, 'arrived');
    c.operation.result.arrived = false; assert.equal(executionSpeech(c).kind, 'unknown');
    c.operation.action.action = 'interact'; c.operation.result.interaction_applied = true;
    assert.equal(executionSpeech(c, 'arrival').kind, 'interacted');
    assert.match(executionSpeech(c, 'arrival').text, /도착 여부가 확인된 이동 결과는 없어/);
    c.operation.result.confirmed = false; assert.notEqual(executionSpeech(c).kind, 'interacted');
  }
});
test('stale identity, new intent, pending stop and failures cannot reuse old success', () => {
  for (const mutate of [c => c.operation.session_id = 'old', c => c.operation.map_instance_id = 'old',
    c => c.operation.task_epoch = 1, c => c.task.task_id = 'new', c => c.closed = true]) {
    const c = state(); mutate(c); assert.equal(executionSpeech(c).kind, 'unknown');
  }
  const c = state(); c.admission = { task_id: 'new', state: 'assessing' }; assert.equal(executionSpeech(c).kind, 'assessing');
  delete c.admission; c.task.state = 'cancelling'; assert.equal(executionSpeech(c).kind, 'cancelling');
  c.task.state = 'failed'; c.operation.status = 'failed'; assert.equal(executionSpeech(c).kind, 'failed');
  c.operation.status = 'cancelled'; c.task.state = 'cancelled'; c.operation.result.stopped = true;
  assert.equal(executionSpeech(c).kind, 'stopped');
});
test('spoken evidence rejects questions, promises, negation and unrelated speech', () => {
  for (const text of ['도착했어?', '아직 도착하지 않았어.', '도착하면 알려줄게.', '도착했다고 할 수 없어.', '도착했지만 아직 결과를 확인 못했어.', '지금 이동 중이야.', '응.'])
    assert.equal(spokenExecutionFact('arrived', text), false, text);
  for (const text of ['목표 지점에 도착했어.', '응, 다 왔어.', '그 앞에 와 있어.', '레버 근처까지 이동은 끝났어.', '그 앞까지 왔어.'])
    assert.equal(spokenExecutionFact('arrived', text), true, text);
  for (const text of ['레버 조작은 방금 완료됐어.', '상호작용을 완료했어.', '한 번 작동했어.'])
    assert.equal(spokenExecutionFact('interacted', text), true, text);
  for (const text of ['조작이 완료되면 알려줄게.', '상호작용 완료 전이야.', '조작은 완료되지 않았어.'])
    assert.equal(spokenExecutionFact('interacted', text), false, text);
});

test('failure paraphrases are recognized without accepting opposite meanings', () => {
  for(const text of ['이번엔 완료 처리가 안 됐어.','조작이 안 됐어.','실행하지 못했어.','요청한 행동은 실패했어.','못 했어.','조작이 되지 않았어.'])
    assert.equal(spokenExecutionFact('failed',text),true,text);
  for(const text of ['실패하지 않았어.','실패할 것 같아.','완료 처리가 안 됐어?','아까는 실패했지만 이번에는 성공했어.','실패했다고 말할 수 없어.','아직 완료 안 됐어.','안 되면 다시 할게.','안 된 것 같아.'])
    assert.equal(spokenExecutionFact('failed',text),false,text);
});

test('status variations remain read only but compound instructions remain model input', () => {
  for(const text of ['조작 다 했어?','작업은 끝났어?','지금 이동 완료됐어?']) assert.ok(executionStatusQuestion(text),text);
  for(const text of ['끝났어? 다시 눌러줘','조작 다 했어? 아니 멈춰','문 닫았어?']) assert.equal(executionStatusQuestion(text),null,text);
});
function noticeFixture() {
  const clock = new VoiceTestClock(), sends = [], events = [], c = state(); let busy = false;
  const n = new SpeechNotice({ clock, requireAudio: true, current: f => executionSpeech(c, f.query).key === f.key,
    canSpeak: () => !busy, send: (type, text, ack) => sends.push({ type, text, ack }),
    diagnose: (event, data) => events.push({ event, data: structuredClone(data) }) });
  const announce = () => n.announce(executionSpeech(c), { audioNowMs: 1000 });
  return { n, c, clock, sends, events, announce, busy: value => busy = value };
}

test('failure paraphrase plus voiced output prevents a duplicate retry and uses verified error only', async () => {
  const f = noticeFixture(); f.c.task.state='failed'; f.c.operation.status='failed'; f.c.operation.error='move_request_failed';
  const fact=executionSpeech(f.c); assert.match(fact.text,/가는 길을 확인하지 못해서/); assert.doesNotMatch(fact.text,/막혔/);
  f.announce(); f.n.observeAudio(); f.n.observeTranscript({delta:'이번엔 완료 처리가 안 됐어.',end_ms:2000});
  await f.clock.advance(10000);
  assert.equal(f.n.snapshot().state,'speech_observed'); assert.equal(f.sends.length,1);
  f.c.operation.result.confirmed=false; assert.equal(executionSpeech(f.c).kind,'unknown');
});

test('observed location and finished-interaction paraphrases satisfy a status answer without a retry', async () => {
  for(const [kind,text] of [['arrived','응, 맞아. 지금 목표 앞이야.'],['arrived','응, 지금 목표 앞에 있어.'],['arrived','응, 목표 앞에 그대로 있어.'],
    ['arrived','응, 이미 도착해서 거기 있어.'],['interacted','응, 장치 조작은 이미 끝났어.'],['interacted','조작 한 번 했어.'],['interacted','조작 방금 했어.']]) {
    const f=noticeFixture();
    if(kind==='interacted') {f.c.operation.action.action='interact';f.c.operation.result.interaction_applied=true;}
    f.n.observeAudio();f.n.observeTranscript({delta:text,end_ms:3000});await f.clock.advance(1000);
    f.n.announce(executionSpeech(f.c),{sinceAudioMs:2000,audioNowMs:4000,reason:'status_query'});
    await f.clock.advance(10000);
    assert.equal(f.n.snapshot().state,'speech_observed');assert.equal(f.sends.length,0);
  }
  for(const text of ['지금 목표 앞이야?','지금 목표 앞이야라고 말할 수 없어.','너는 지금 목표 앞이야.','플레이어가 지금 목표 앞이야.','도착해서 누를게.'])
    assert.equal(spokenExecutionFact('arrived',text),false,text);
  for(const text of ['조작이 끝났어?','조작이 끝났다고 할 수 없어.','조작이 끝나면 알려줄게.'])
    assert.equal(spokenExecutionFact('interacted',text),false,text);
});

test('short answers use matching terminal status context, never bare acknowledgments or ongoing work', () => {
  const query = {reason:'status_query',query:'completion'};
  assert.equal(spokenExecutionFact('interacted','응, 끝났어.',query),true);
  assert.equal(spokenExecutionFact('arrived','응, 여기 그대로 있어.',{...query,query:'arrival'}),true);
  for(const kind of ['moving','failed','unknown','assessing','running']) assert.equal(spokenExecutionFact(kind,'응, 끝났어.',query),false,kind);
  for(const text of ['응.','맞아.','응, 끝났어?','응, 끝났어. 아니 아직 안 끝났어.','응, 끝나면 알려줄게.'])
    assert.equal(spokenExecutionFact('interacted',text,query),false,text);
  assert.equal(spokenExecutionFact('interacted','응, 여기 그대로 있어.',{...query,query:'arrival'}),false);
  assert.equal(spokenExecutionFact('interacted','응, 끝났어.',{...query,reason:'completion'}),false);
});

test('short status answer during ASR suppresses extra speech while retaining task evidence checks', async () => {
  const f=noticeFixture();f.c.operation.action.action='interact';f.c.operation.result.interaction_applied=true;
  f.n.observeAudio();f.n.observeTranscript({delta:'응, 끝났어.',end_ms:3000});await f.clock.advance(1000);
  f.n.announce(executionSpeech(f.c,'completion'),{sinceAudioMs:2000,audioNowMs:4000,reason:'status_query'});
  await f.clock.advance(10000);assert.equal(f.sends.length,0);assert.equal(f.n.snapshot().state,'speech_observed');
  const g=noticeFixture();g.n.observeAudio();g.n.observeTranscript({delta:'응, 여기 그대로 있어.',end_ms:3000});await g.clock.advance(1000);
  g.n.announce(executionSpeech(g.c,'arrival'),{sinceAudioMs:2000,audioNowMs:4000,reason:'status_query'});
  await g.clock.advance(10000);assert.equal(g.sends.length,0);assert.equal(g.n.snapshot().state,'speech_observed');
});
test('context ACK alone is never success: one bounded retry then explicit unconfirmed', async () => {
  const f = noticeFixture(); f.announce(); f.sends[0].ack(true);
  assert.equal(f.n.snapshot().state, 'pending'); assert.equal(f.n.snapshot().context_accepted, true);
  await f.clock.advance(5000); assert.equal(f.sends.length, 2);
  assert.equal(f.sends[1].type, 'session.instructions.append'); assert.match(f.sends[1].text, /목표 지점에 도착했어/);
  await f.clock.advance(30000); assert.equal(f.sends.length, 2); assert.equal(f.n.snapshot().state, 'unconfirmed');
  assert.equal(f.clock.timers.size, 0);
});
test('matching transcript plus voiced PCM resolves notice; neither alone is enough', async () => {
  const f = noticeFixture(); f.announce();
  f.n.observeAudio(); f.n.observeTranscript({ delta: '지금 이동 중이야.', end_ms: 2000 });
  await f.clock.advance(700); assert.equal(f.n.snapshot().state, 'pending');
  f.n.observeTranscript({ delta: '목표 지점에 도착했어.', end_ms: 3000 });
  await f.clock.advance(700); assert.equal(f.n.snapshot().state, 'speech_observed');
  await f.clock.advance(10000); assert.equal(f.sends.length, 1);
  const g = noticeFixture(); g.announce(); g.n.observeTranscript({ delta: '도착했어.', end_ms: 2000 });
  await g.clock.advance(700); assert.equal(g.n.snapshot().state, 'pending');
  g.n.observeAudio(); assert.equal(g.n.snapshot().state, 'speech_observed');
});
test('trailing negation, pre-notice output and delayed ACK cannot confirm wrong notice', async () => {
  const f = noticeFixture(); f.announce(); f.n.observeAudio();
  f.n.observeTranscript({ delta: '도착했어.', end_ms: 999 });
  await f.clock.advance(700); assert.equal(f.n.snapshot().state, 'pending');
  f.n.observeTranscript({ delta: '도착했다고 ', end_ms: 2000 }); await f.clock.advance(300);
  f.n.observeTranscript({ delta: '말할 수 없어.', end_ms: 2200 }); await f.clock.advance(700);
  assert.equal(f.n.snapshot().state, 'pending');
  const old = f.sends[0]; f.n.cancel('user_speech'); f.c.task.task_id = 'new'; f.announce();
  old.ack(true); assert.equal(f.n.snapshot().context_accepted, false); f.n.cancel('test_end');
});
test('new intent and user/mute/shutdown cancellation prevent retries and release timers', async () => {
  for (const reason of ['user_speech', 'microphone_muted', 'voice_stopped']) {
    const f = noticeFixture(); f.announce(); f.n.cancel(reason); await f.clock.advance(20000);
    assert.equal(f.sends.length, 1); assert.equal(f.n.snapshot().state, 'cancelled'); assert.equal(f.clock.timers.size, 0);
  }
  const f = noticeFixture(); f.announce(); f.c.admission = { task_id: 'new', state: 'assessing' };
  await f.clock.advance(6000); assert.equal(f.sends.length, 1); assert.equal(f.n.snapshot().state, 'cancelled');
});
test('answer generated during local ASR is recognized without duplicate notification', async () => {
  const f = noticeFixture(); f.n.observeTranscript({ delta: '목표 지점에 도착했어.', end_ms: 3000 }); f.n.observeAudio();
  await f.clock.advance(1000);
  f.n.announce(executionSpeech(f.c, 'arrival'), { sinceAudioMs: 2000, audioNowMs: 4000, reason: 'status_query' });
  assert.equal(f.n.snapshot().state, 'speech_observed'); assert.equal(f.sends.length, 0);
});

test('ASR finishing inside an answer preserves every prefix and in-flight delta, without phrase-specific recovery', async () => {
  // Development reproduction: arrival answer split at the ASR completion.
  // Separate contrasts: other target, operation and word boundaries, fixed
  // before running. This exercises timing, not extra semantic regex patterns.
  for (const [action, text] of [['move_to','응, 레버 앞에 와 있어.'], ['move_to','응, 목적지에 서 있어.'], ['interact','장치를 한 번 조작했어.']]) {
    for (let split=1; split<text.length; split++) {
      const f=noticeFixture();f.c.operation.action.action=action;
      if(action==='interact') f.c.operation.result.interaction_applied=true;
      f.n.observeAudio();f.n.observeTranscript({delta:text.slice(0,split),end_ms:3000});
      f.n.announce(executionSpeech(f.c, action==='move_to'?'arrival':'completion'),{sinceAudioMs:2000,audioNowMs:5000,reason:'status_query'});
      // Below the playback clock at announcement but after the retained prefix.
      f.n.observeTranscript({delta:text.slice(split),end_ms:4000});f.n.observeAudio();
      await f.clock.advance(2000);
      assert.equal(f.n.snapshot().state,'speech_observed',`${text} split ${split}`);
      assert.equal(f.sends.length,0,`${text} split ${split}`);
    }
  }
});

test('a retained answer prefix is not positive evidence when its continuation negates completion',async()=>{
  const f=noticeFixture();f.n.observeAudio();f.n.observeTranscript({delta:'도착했다고 ',end_ms:3000});
  f.n.announce(executionSpeech(f.c,'arrival'),{sinceAudioMs:2000,audioNowMs:5000,reason:'status_query'});
  f.n.observeTranscript({delta:'말할 수 없어.',end_ms:4000});f.n.observeAudio();await f.clock.advance(700);
  assert.equal(f.n.snapshot().state,'pending');assert.equal(f.sends.length,0);
  f.c.operation.map_instance_id='new-map';await f.clock.advance(6000);
  assert.equal(f.n.snapshot().state,'cancelled');assert.equal(f.sends.length,0);
});

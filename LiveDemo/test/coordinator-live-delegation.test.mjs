import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  const end = Date.now() + 4000;
  while (Date.now() < end) { if (fn()) return; await pause(5); }
  assert.fail('live delegation condition timed out');
}
function fixture(t) {
  const r = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_VOICE_SETTLE_MS: '100' } });
  const sent = [], d = r.createDialogue({ timelineNow: () => 0, send(event) {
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

test('real Live trace: delegation 200 ms after the final input is submitted automatically once', async t => {
  const f = fixture(t);
  f.transcript('내가 문을 통과할 때까지 파란 발판을 밟고', 9600, 12800);
  f.transcript(' 기다려', 12800, 13000); f.delegate(13200, 'actual-offset');
  f.transcript('응,', 13400, 13600, 'output');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.r.world.command.action.action, 'hold_plate');
  assert.equal(f.d.lastRequest.source, 'voice_delegated');
  f.delegate(13200, 'actual-offset'); await pause(130);
  assert.equal(f.r.world.executions.length, 1); assert.equal(f.d.error, null);
});

test('real Live endpoint equality executes once without needing a spoken acknowledgment', async t => {
  const f = fixture(t);
  f.transcript('내가 문을 통과할 때까지 파란 발판을 밟고 기다', 78400, 81600);
  f.transcript('려', 81600, 81800); f.delegate(81800, 'exact-endpoint');
  await pause(800); assert.equal(f.r.world.executions.length, 0, 'allow delayed tail corrections');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.source, 'voice_delegated');
  assert.equal(f.d.lastRequest.text, '내가 문을 통과할 때까지 파란 발판을 밟고 기다려');
  f.delegate(81800, 'exact-endpoint'); await pause(100);
  assert.equal(f.r.world.executions.length, 1);
});

test('late negation during exact-endpoint settle still prevents cancellation', async t => {
  const f = fixture(t);
  f.r.submit({ command_id: 'holding', text: '파란 발판을 밟고 있어' });
  await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
  f.transcript('작업 취소', 1000, 1300); f.delegate(1300);
  await pause(800);
  assert.equal(f.r.world.cancellations.length, 0);
  f.transcript('하지 마.', 1300, 1600);
  await until(() => f.r.coordinator.admission?.state === 'unchanged');
  assert.equal(f.d.lastRequest.text, '작업 취소하지 마.');
  assert.equal(f.r.world.cancellations.length, 0);
});

test('real Live handoff after overlapping spoken acknowledgment does not wait for another spoken acknowledgment', async t => {
  const f = fixture(t);
  f.transcript('내가 문을 통과할 때까지 파란 발판을 밟고', 78200, 81200);
  f.transcript('네,', 81400, 81600, 'output');
  f.transcript(' 기다려', 81600, 81800);
  f.transcript(' 지금 그 요청 전달할게요.', 81600, 83600, 'output');
  f.delegate(83800, 'after-spoken-handoff');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.delegation_id, 'after-spoken-handoff');
  assert.equal(f.d.lastRequest.source, 'voice_delegated'); assert.equal(f.d.error, null);
  assert.equal(f.r.coordinator.actionModel.inputs.length, 1);
  assert.equal(f.sent.some(e => e.type === 'session.instructions.append'), false);
});

test('late input negation after a post-delegation backchannel still prevents cancellation', async t => {
  const f = fixture(t);
  f.r.submit({ command_id: 'initial-hold', text: '파란 발판을 밟고 있어' });
  await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
  f.transcript('작업 취소', 1000, 1300); f.delegate(1500);
  f.transcript('응', 1600, 1800, 'output');
  await pause(750);
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.d.lastRequest, null);
  f.transcript('하지 마.', 1400, 1600);
  await until(() => f.r.coordinator.admission?.state === 'unchanged');
  assert.equal(f.d.lastRequest.text, '작업 취소하지 마.');
  assert.equal(f.r.world.cancellations.length, 0);
});

test('old conversation and output before delegation do not replace missing input evidence', async t => {
  for (const distant of [true, false]) {
    const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
    f.transcript('작업 취소', 1000, 1300);
    f.transcript('응', distant ? 5000 : 1300, distant ? 5200 : 1400, 'output');
    f.delegate(distant ? 5000 : 1500);
    await until(() => f.d.error === 'voice_transcript_incomplete');
    assert.equal(f.r.world.executions.length, 0); assert.equal(f.d.lastRequest, null);
  }
});

test('actual missing-delegation reply requests one Live reroute; only its genuine delegation executes', async t => {
  const f = fixture(t);
  f.transcript('내가 문을 통과할 때까지 파란 발판을 밟고 기다려', 17600, 21000);
  f.transcript('알겠어, 내가 파란 발판으로 가서 네가 문 통과할 때까지 밟고 있을게.', 21200, 25400, 'output');
  await until(() => f.sent.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')));
  assert.equal(f.r.coordinator.task, null); assert.equal(f.d.lastRequest, null);
  assert.equal(f.d.pending.size, 0, 'quiet recovery ACK is handled');
  assert.equal(f.sent.some(e => e.type === 'session.instructions.append'), false, 'recovery must not inject interrupting instructions');
  f.transcript('기다리고 있을게.', 26000, 27000, 'output');
  assert.equal(f.sent.filter(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')).length, 1);
  f.delegate(28000, 'real-redelegation');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.delegation_id, 'real-redelegation');
  assert.equal(f.d.lastRequest.text, '내가 문을 통과할 때까지 파란 발판을 밟고 기다려');
  assert.equal(f.r.coordinator.actionModel.inputs.length, 1);
});

test('unanswered Live retry sends the full user sentence to the same action AI once; late delegation does not duplicate it', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('파란 발판을 밟고 기다려', 0, 400);
  f.transcript('내가 발판을 밟고 있을게.', 600, 2000, 'output');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.source, 'voice_recovered'); assert.equal(f.d.lastRequest.delegation_id, null);
  assert.equal(f.r.coordinator.actionModel.inputs[0].user_request.text, '파란 발판을 밟고 기다려');
  f.transcript('계속 밟고 있을게.', 2200, 3000, 'output'); await pause(150);
  f.delegate(3200); await pause(1300);
  assert.equal(f.r.world.executions.length, 1); assert.equal(f.r.coordinator.actionModel.inputs.length, 2);
  assert.deepEqual(f.r.coordinator.actionModel.inputs.map(i => i.request_phase), ['admission', 'selection']);
  assert.equal(f.d.pendingDelegation, null); assert.equal(f.d.error, null);
  assert.equal(f.sent.filter(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')).length, 1);
});

test('recovered negation and information cannot cancel an owned execution despite a false Live promise', async t => {
  for (const text of ['작업 취소하지 마.', '지금 뭐 하고 있어?']) {
    const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
    f.r.submit({ command_id: 'hold', text: '파란 발판을 밟고 있어' });
    await until(() => f.r.world.executions.length === 1); f.r.advance('holding');
    f.transcript(text, 1000, 1400);
    f.transcript('작업 취소할게.', 1600, 2200, 'output');
    await until(() => f.r.coordinator.admission?.state === 'unchanged');
    assert.equal(f.d.lastRequest.source, 'voice_recovered');
    assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.r.world.executions.length, 1);
  }
});

test('a split delayed correction while waiting for Live rerouting invalidates recovery without executing its prefix', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('작업 취소', 1000, 1300);
  f.transcript('작업 취소할게.', 1600, 2200, 'output');
  await until(() => f.sent.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')));
  f.transcript('하', 1400, 1500); f.transcript('지 마.', 1500, 1700);
  await pause(1200);
  assert.equal(f.r.world.cancellations.length, 0); assert.equal(f.d.lastRequest, null);
});

test('new speech, typed replacement and voice shutdown invalidate pending delegation recovery', async t => {
  for (const mode of ['speech', 'text', 'stop']) {
    const f = fixture(t);
    f.transcript('파란 발판을 밟고 기다려', 0, 400);
    f.transcript('내가 발판을 밟고 있을게.', 600, 2000, 'output');
    await until(() => f.sent.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')));
    const previousRecovery = f.d.recovery;
    if (mode === 'speech') f.transcript('아니, 하지 마.', 3000, 3400);
    if (mode === 'text') f.r.submit({ command_id: 'typed', text: '파란 발판으로 이동해' });
    if (mode === 'stop') f.d.stopNewWork();
    assert.notEqual(f.d.recovery, previousRecovery, 'old recovery must be invalidated');
    if (mode === 'speech') {
      assert.ok(f.d.recovery.through_index > previousRecovery.through_index);
      assert.equal(f.d.recovery.requested, false, 'new speech has its own wait');
    } else assert.equal(f.d.recovery, null);
    f.delegate(2800); await pause(1400);
    assert.equal(f.r.world.executions.length, mode === 'text' ? 1 : 0);
  }
});

test('greetings and factual replies never trigger missing-delegation recovery', async t => {
  const f = fixture(t);
  f.transcript('안녕하세요', 0, 400);
  f.transcript('안녕. 발판으로 갈게.', 600, 1000, 'output');
  await pause(1300);
  f.transcript('문은 어디에 있어?', 2000, 2400);
  f.transcript('앞쪽에 문이 있고 발판을 밟으면 열려.', 2600, 4000, 'output');
  await pause(1300);
  assert.equal(f.sent.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')), false);
  assert.equal(f.r.coordinator.task, null);
});

test('real Live interleaved greeting keeps 안녕 + 하세요 intact and never recovers a suffix as a command', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('맵 관측', 800, 1400, 'output');
  f.transcript('안', 1600, 1800); f.transcript(' 받', 1600, 1800, 'output');
  f.transcript('녕', 1800, 2000); f.transcript('았', 1800, 2000, 'output');
  f.transcript('어', 2000, 2200, 'output'); f.transcript('하세요', 2200, 2400);
  assert.equal(f.d.currentUserFragments().map(e => e.text).join(''), '안녕하세요');
  f.transcript('먼저 진행할게.', 2600, 3000, 'output'); await pause(2300);
  assert.equal(f.d.lastRequest, null); assert.equal(f.r.coordinator.actionModel.inputs.length, 0);
  assert.equal(f.sent.some(e => e.content.startsWith('[game_task unsubmitted]')), false);
  assert.ok(f.sent.every(e => e.type === 'session.commentary.append' && e.content.startsWith('정정합니다.')),
    'an unsolicited execution promise is corrected without submitting the greeting');
  f.transcript('파란 발판으로 이동해', 3100, 3500);
  assert.equal(f.d.currentUserFragments().map(e => e.text).join(''), '파란 발판으로 이동해', 'a new command must not inherit the greeting');
});

test('a claimed acceptance with no delegation also requests rerouting without treating speech as an ACK', async t => {
  for (const reply of ['네, 요청 접수했어요.', '응, 요청 이해했어, 진행할게.']) {
  const f = fixture(t);
  f.transcript('파란 발판을 밟고 기다려', 0, 400);
  f.transcript(reply, 600, 2000, 'output');
  await until(() => f.sent.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')));
  assert.equal(f.r.coordinator.task, null); assert.equal(f.r.world.executions.length, 0);
  f.delegate(2800); await until(() => f.r.world.executions.length === 1);
  }
});

test('overlapping acceptance is detected even when only its last syllable follows the user transcript', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('파란 발판을 ', 1000, 1500);
  f.transcript('네, 요청 접수했', 1600, 1900, 'output');
  f.transcript('밟고 기다려', 1600, 2000);
  f.transcript('어요.', 2000, 2200, 'output');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.text, '파란 발판을 밟고 기다려');
  assert.equal(f.d.lastRequest.source, 'voice_recovered');
});

test('a fresh recovered request clears an earlier incomplete-transcript error', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.delegate(300); await until(() => f.d.error === 'voice_transcript_incomplete');
  f.transcript('파란 발판을 밟고 기다려', 2000, 2400);
  f.transcript('내가 발판을 밟고 있을게.', 2500, 3000, 'output');
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.error, null); assert.equal(f.d.lastRequest.source, 'voice_recovered');
});

test('idle recovered incomplete speech is admitted before selection and cannot execute a guessed action', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('내가 문을', 1000, 1400);
  f.transcript('발판으로 이동할게.', 1600, 2200, 'output');
  await until(() => f.r.coordinator.admission?.state === 'asking');
  assert.equal(f.r.coordinator.task, null); assert.equal(f.r.world.executions.length, 0);
  assert.equal(f.r.coordinator.actionModel.inputs.length, 1);
  assert.equal(f.r.coordinator.actionModel.inputs[0].request_phase, 'admission');
});

test('an explicit spoken request with neither reply nor delegation is recovered after the bounded wait', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('파란 발판을 밟고 기다려', 1000, 1400);
  await pause(750); assert.equal(f.r.coordinator.task, null);
  await until(() => f.r.world.executions.length === 1);
  assert.equal(f.d.lastRequest.source, 'voice_recovered'); assert.equal(f.d.lastRequest.delegation_id, null);
  assert.deepEqual(f.r.coordinator.actionModel.inputs.map(i => i.request_phase), ['admission', 'selection']);
  assert.ok(f.sent.some(e => e.content === '새 요청의 뜻을 확인 중입니다. 아직 실행하지 않았습니다.'));
});

test('Puzzle Lab polite device and wait requests reach the same admission model even with no Live reply', async t => {
  for (const text of ['레버를 작동시켜줘.', '버튼을 눌러 주세요.', '여기서 1초 기다려줘.', '발판을 밟아 줘.']) {
    await t.test(text, async t => {
      const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
      // A routing hint must never bypass admission, even for a clear imperative.
      f.r.coordinator.actionModel.decide = async input => {
        f.r.coordinator.actionModel.inputs.push(structuredClone(input));
        return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(k => [k, input[k]])), kind: 'keep_current' };
      };
      f.transcript(text, 1000, 1800);
      await until(() => f.r.coordinator.admission?.state === 'unchanged');
      assert.equal(f.d.lastRequest.source, 'voice_recovered');
      assert.equal(f.r.coordinator.actionModel.inputs.length, 1);
      assert.equal(f.r.coordinator.actionModel.inputs[0].user_request.text, text);
      assert.equal(f.r.coordinator.actionModel.inputs[0].request_phase, 'admission');
      assert.equal(f.r.world.executions.length, 0);
    });
  }
});

test('device questions and a late negation do not execute a recovered imperative prefix', async t => {
  const f = fixture(t); f.r.config.voiceTranscriptWaitMs = 1000;
  f.transcript('버튼을 누르면 뭐가 돼?', 1000, 1800);
  await until(() => f.d.lastRequest?.text === '버튼을 누르면 뭐가 돼?');
  assert.equal(f.r.world.executions.length, 0);
  f.transcript('레버를 작동시켜 줘.', 5000, 5800);
  await until(() => f.d.recovery?.requested);
  f.transcript(' 아니, 작동시키지 마.', 5800, 6400);
  await pause(2300);
  assert.equal(f.r.world.executions.length, 0); assert.equal(f.r.world.cancellations.length, 0);
  assert.ok(!f.d.lastRequest || f.d.lastRequest.text !== '레버를 작동시켜 줘.', 'the superseded imperative is not submitted');
});

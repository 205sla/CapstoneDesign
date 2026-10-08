import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';

function fixture(t, env = {}) {
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', ...env } });
  t.after(() => runtime.close());
  const dialogue = runtime.createDialogue({ send() {} });
  let offset = 0;
  const transcript = (text, speaker = 'input') => {
    dialogue.handle({ type: `session.${speaker}_transcript.delta`, event_id: randomUUID(),
      delta: text, start_ms: offset, end_ms: offset + 200 });
    offset += 200;
  };
  const delegate = () => dialogue.handle({ type: 'session.delegation.created', event_id: randomUUID(),
    offset_ms: offset, delegation: { id: randomUUID(), target: 'client' } });
  return { runtime, dialogue, transcript, delegate };
}
async function accepted(runtime) {
  for (let i = 0; i < 500; i++) {
    if (runtime.coordinator.task?.state === 'accepted') return;
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
  assert.fail('confirmed fixture did not reach execution');
}

test('small Live transcript chunks during ordinary conversation do not poison a later request', async (t) => {
  const { runtime: r, dialogue: d, transcript, delegate } = fixture(t);
  transcript('안녕.');
  const reply = '안녕. 지금 보이는 게임 상황을 설명해 주면 같이 도와줄게. '.repeat(3);
  for (const character of reply) transcript(character, 'output');
  assert.equal(d.error, null);
  const request = '파란 발판을 밟고 기다려.';
  for (const part of ['파란 ', '발판을 ', '밟고 ', '기다려.']) transcript(part);
  delegate();
  assert.equal(d.error, null); assert.equal(d.draft?.text, request);
  assert.equal(r.coordinator.actionModel.inputs.length, 0); assert.equal(r.world.executions.length, 0);
  const token = d.draft.draft_id;
  for (const character of '요청 후보가 화면에 있어. 내용을 확인하고 확정 버튼을 눌러줘.'.repeat(3)) transcript(character, 'output');
  assert.equal(d.error, null); assert.equal(d.draft?.draft_id, token);
  d.confirm({ draft_id: token }); await accepted(r);
  assert.equal(r.coordinator.actionModel.inputs.length, 1);
  assert.equal(r.coordinator.actionModel.inputs[0].user_request.text, request);
  assert.ok(r.coordinator.actionModel.inputs[0].dialogue.some((u) => u.text === reply));
});

test('a request with over sixty deltas keeps its prefix and negation until explicit confirmation', async (t) => {
  const { runtime: r, dialogue: d, transcript, delegate } = fixture(t);
  const request = '작업을 취소하지 마. ' + '주변을 확인하고 '.repeat(8) + '파란 발판으로 이동해.';
  assert.ok([...request].length > 60);
  for (const character of request) transcript(character);
  delegate();
  assert.equal(d.error, null); assert.equal(d.draft?.text, request); assert.equal(d.draft?.kind, 'request');
  assert.equal(r.world.cancellations.length, 0); assert.equal(r.coordinator.actionModel.inputs.length, 0);
  d.confirm({ draft_id: d.draft.draft_id }); await accepted(r);
  assert.equal(r.coordinator.actionModel.inputs[0].user_request.text, request);
  assert.equal(r.world.cancellations.length, 0);
});

test('whole old utterances roll out of bounded history without disabling new voice requests', async (t) => {
  const { runtime: r, dialogue: d, transcript, delegate } = fixture(t, { COORD_MAX_UTTERANCES: '4' });
  for (let i = 0; i < 30; i++) {
    transcript(`상황을 같이 살펴보자 ${i}.`); transcript('좋아.', 'output');
    assert.equal(d.error, null);
    assert.ok(r.coordinator.memory.utterances.length <= 4);
  }
  const request = '파란 발판을 밟고 있어'; transcript(request); delegate();
  assert.equal(d.error, null); assert.equal(d.draft?.text, request);
  d.confirm({ draft_id: d.draft.draft_id }); await accepted(r);
  assert.equal(r.coordinator.actionModel.inputs[0].user_request.text, request);
  assert.ok(d.fragments.every((f) => !f.text.includes('살펴보자 0.')));
});

test('oversized or actually missing transcript data still cannot become a partial command', (t) => {
  for (const type of ['utterance_size', 'event_capacity']) {
    const { runtime: r, dialogue: d, transcript, delegate } = fixture(t, { COORD_MAX_TRANSCRIPT_EVENTS: '10' });
    if (type === 'utterance_size') { transcript('파'.repeat(2000)); transcript('란'.repeat(2001)); }
    else for (let i = 0; i < 11; i++) transcript('말');
    assert.equal(d.error, type === 'utterance_size' ? 'utterance_capacity' : 'transcript_capacity');
    transcript('멈춰.'); delegate();
    assert.equal(d.error, 'incomplete_transcript_use_text'); assert.equal(d.draft, null);
    assert.equal(r.coordinator.actionModel.inputs.length, 0); assert.equal(r.world.cancellations.length, 0);
  }
});

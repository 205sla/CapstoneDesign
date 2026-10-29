// Regression for the failed 23:48 human session: replay transcript transport,
// while Qwen decisions, navigation, interaction, and ACKs are all real.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function testMovementFollowups({ demo, coordinator, report, trial, fixture, observe, until, pause }) {
  let dialogue;
  dialogue = demo.game.createDialogue({ timelineNow: () => 0, send(event) {
    queueMicrotask(() => dialogue.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
  } });
  let clock = 10000;
  const say = (delta, speaker = 'input', start = clock, end = start + 1000) =>
    dialogue.handle({ type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms: start, end_ms: end });
  async function request(text) {
    clock += 20000;
    const prior = dialogue.lastRequest?.request_id;
    say(text);
    await until(() => dialogue.lastRequest?.request_id && dialogue.lastRequest.request_id !== prior, 15000, 'followup_submission');
    return dialogue.lastRequest.request_id;
  }
  async function ask(text) {
    const count = report.execution.filter(e => e.status === 'accepted').length;
    const id = await request(text);
    await until(() => coordinator.admission?.command_id === id && ['asking','unchanged','failed'].includes(coordinator.admission.state), 30000, 'followup_question');
    assert.equal(coordinator.admission.state, 'asking', JSON.stringify(coordinator.admission));
    assert.equal(report.execution.filter(e => e.status === 'accepted').length, count);
    // The backend question is spoken, so the next answer is a distinct turn.
    say(coordinator.admission.question, 'output', clock + 1000, clock + 2000);
  }
  async function completed(id, action, label) {
    await until(() => coordinator.task?.command_id === id && ['completed','failed','asking','unknown'].includes(coordinator.task.state), 45000, 'followup_completion');
    assert.equal(coordinator.task.state, 'completed', JSON.stringify(coordinator.task));
    assert.equal(coordinator.operation.action.action, action);
    assert.equal(coordinator.operation.action.target_id, (await observe()).known_objects.find(o => o.label === label)?.id);
    assert.equal(coordinator.operation.result.confirmed, true);
  }
  try {
    await trial('movement_recorded_noun_then_acknowledgement', async entry => {
      const before = await fixture('inspect');
      const accepted = report.execution.filter(e => e.status === 'accepted').length;
      say(' 레버', 'input', 60000, 60200);
      say('가 있는 곳', 'input', 60400, 60600);
      say('으로', 'input', 60600, 60800);
      say(' 이동', 'input', 60800, 61000);
      say('레버가 있는 곳으로 가 달라는 거지?', 'output', 61000, 63000);
      await pause(4680);
      entry.request_before_ack = structuredClone(dialogue.lastRequest);
      assert.equal(entry.request_before_ack?.text, '레버가 있는 곳으로 이동');
      const id = dialogue.lastRequest.request_id;
      say(' 응', 'input', 65400, 65600);
      await completed(id, 'move_to', 'BP_LabLever');
      await pause(6500); // Admission of the acknowledgement must keep the result.
      assert.equal(report.execution.filter(e => e.status === 'accepted').length - accepted, 1);
      const after = await fixture('inspect');
      entry.displacement_cm = Math.hypot(...after.npc.position.map((v,i) => v-before.npc.position[i]));
      assert.ok(entry.displacement_cm > 100, 'NPC must physically move, without teleporting it');
      clock = 80000;
    });
    await trial('movement_lever_clarification_and_raise', async entry => {
      await ask('레버 해');
      entry.question = coordinator.admission.question;
      const id = await request('올려줘');
      await completed(id, 'interact', 'BP_LabLever');
      assert.equal((await fixture('inspect')).devices.find(d => d.label === 'BP_LabLever').active, true);
      entry.request = structuredClone(coordinator.task);
    });
    await trial('movement_destination_answer_to_button', async entry => {
      const before = await fixture('inspect');
      await ask('이동해줘');
      const id = await request('버튼이 있는 곳으로');
      await completed(id, 'move_to', 'BP_LabButton');
      const after = await fixture('inspect');
      entry.displacement_cm = Math.hypot(...after.npc.position.map((v,i) => v-before.npc.position[i]));
      assert.ok(entry.displacement_cm > 100);
    });
    await trial('movement_negative_reply_and_information_do_not_execute', async () => {
      await ask('이동해줘');
      const accepted = report.execution.filter(e => e.status === 'accepted').length;
      for (const text of ['아니, 하지 마', '레버의 상태를 설명해 줘']) {
        const id = await request(text);
        await until(() => coordinator.admission?.command_id === id && ['unchanged','asking','failed'].includes(coordinator.admission.state), 30000, 'followup_no_action');
        assert.equal(coordinator.admission.state, 'unchanged');
      }
      assert.equal(report.execution.filter(e => e.status === 'accepted').length, accepted);
    });
  } finally { dialogue.dispose(); }
}

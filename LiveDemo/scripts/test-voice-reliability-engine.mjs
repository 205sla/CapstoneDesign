import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { VoiceTestClock } from '../test/helpers/voice-clock.mjs';

// Real model + real navigation/interaction; recorded transcript timing uses an
// explicit virtual receipt clock. This does not call Live or test microphone audio.
export async function testVoiceReliabilityEngine({ demo, coordinator, report, trial, fixture, observe, until }) {
  async function scenario(name, work) {
    await trial(name, async entry => {
      const clock = new VoiceTestClock();
      let dialogue;
      dialogue = demo.game.createDialogue({ clock, timelineNow: clock.now, send(e) {
        queueMicrotask(()=>dialogue.handle({type:e.type.replace(/append$/,'appended'),client_event_id:e.event_id}));
      } });
      const before = await fixture('inspect');
      const count = report.execution.filter(e=>e.status==='accepted').length;
      const say=(delta,start=0,end=start+1000,speaker='input')=>dialogue.handle({type:`session.${speaker}_transcript.delta`,event_id:randomUUID(),delta,start_ms:start,end_ms:end});
      try {
        await work({entry,dialogue,clock,say});
        entry.receipt_clock='virtual replay; inference and engine run in real time';
        entry.before=before; entry.after=await fixture('inspect');
        entry.accepted_commands=report.execution.filter(e=>e.status==='accepted').length-count;
        entry.voice_turns=dialogue.snapshot().voice_turns;
        entry.displacement_cm=Math.hypot(...entry.after.npc.position.map((value,i)=>value-before.npc.position[i]));
      } finally { dialogue.dispose(); }
    });
  }
  async function terminal(dialogue, expected, label) {
    const id=dialogue.lastRequest?.request_id;
    assert.ok(id,'voice request must actually submit');
    await until(()=>coordinator.task?.command_id===id&&['completed','failed','asking','unknown'].includes(coordinator.task.state)||
      coordinator.admission?.command_id===id&&['asking','unchanged','failed'].includes(coordinator.admission.state),60000,'reliability_terminal');
    assert.equal(coordinator.task?.command_id===id?coordinator.task.state:coordinator.admission.state,expected);
    if (expected==='completed') {
      assert.equal(coordinator.operation.action.target_id,(await observe()).known_objects.find(o=>o.label===label)?.id);
      assert.equal(coordinator.operation.result.confirmed,true);
      assert.equal(coordinator.operation.result.arrived,true);
      assert.equal(coordinator.operation.result.interaction_applied,true);
    }
  }
  for(const [name,text,label] of [['lever','일단 레버를 당겨줘','BP_LabLever'],['button','어, 버튼을 눌러줘','BP_LabButton']])
    await scenario(`reliability_direct_${name}`,async({entry,dialogue,clock,say})=>{
      // AI-scoped maps disclose only entered rooms. An unseen device must not
      // be replaced by a different visible device to satisfy this old scenario.
      const visible=(await observe()).known_objects.some(o=>o.label===label&&o.visibility==='visible');
      entry.expected_commands=visible?1:0;
      entry.expected_state=visible?'completed':'asking';
      say(text); await clock.advance(7000); await terminal(dialogue,entry.expected_state,label);
    });
  await scenario('reliability_recorded_closest_then_yes',async({entry,dialogue,clock})=>{
    const trace=JSON.parse(await readFile(new URL('../test/fixtures/voice-incidents/closest-followup.json',import.meta.url),'utf8'));
    const visible=(await observe()).known_objects.some(o=>o.label==='BP_LabButton'&&o.visibility==='visible');
    entry.expected_commands=visible?1:0;
    entry.expected_state=visible?'completed':'asking';
    coordinator.pendingClarification={command_id:'recorded-question',created_at:performance.now(),context:trace.initial_clarification};
    entry.seeded_clarification=trace.initial_clarification;
    for(const event of trace.events) { await clock.advance(event.receipt_ms-clock.time);dialogue.handle({...event,event_id:randomUUID()}); }
    await clock.advance(7000);
    assert.equal(dialogue.lastRequest.pending_user_turns[0].text.trim(),'가장 가까운');
    await terminal(dialogue,entry.expected_state,'BP_LabButton');
  });
  for(const [name,text,expected] of [['clipped','레버 좀 닫','asking'],['information','레버의 상태를 설명해 줘','unchanged']])
    await scenario(`reliability_no_execution_${name}`,async({dialogue,clock,say})=>{
      const count=report.execution.filter(e=>e.status==='accepted').length;
      say(text); await clock.advance(7000); await terminal(dialogue,expected);
      assert.equal(report.execution.filter(e=>e.status==='accepted').length,count);
    });
  await scenario('reliability_pending_negative',async({dialogue,clock,say})=>{
    const count=report.execution.filter(e=>e.status==='accepted').length;
    say('버튼을 눌러줘');say('들었어.',1200,1800,'output');
    await clock.advance(1200);say('아니, 누르지 마',3000,4000);
    await clock.advance(7000);await terminal(dialogue,'unchanged');
    assert.equal(report.execution.filter(e=>e.status==='accepted').length,count);
  });
  for(const entry of report.trials.filter(t=>t.name.startsWith('reliability_')&&t.ok)) {
    assert.equal(entry.accepted_commands,entry.expected_commands??0);
    if(entry.name.includes('direct_')&&entry.expected_commands===1) assert.ok(entry.displacement_cm>100,'NPC must physically navigate without teleportation');
  }
}

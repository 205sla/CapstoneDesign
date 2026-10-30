import assert from 'node:assert/strict';

// Real local action model + engine. Final transcript injection is explicit;
// microphone/STT and Live are independently exercised by the companion tests.
export async function testNaturalCooperationEngine({demo,coordinator:c,report,trial,fixture,observe,until,pause}) {
  let d, serial=0;
  d=demo.game.createDialogue({timelineNow:()=>0,send:e=>queueMicrotask(()=>d.handle({type:e.type+'ed',client_event_id:e.event_id}))});
  d.useCompletedTranscription();
  const start=()=>{const id=String(++serial);d.transcriptionStarted({id});return id;};
  const end=(text,id,latest=true)=>d.completedTranscript({id,text,start_ms:Number(id)*5000,end_ms:Number(id)*5000+1200,latest});
  const say=text=>end(text,start());
  const accepted=()=>report.execution.filter(e=>e.status==='accepted').length;
  const done=async()=>{
    await until(()=>!c.modelUnsettled&&!c.pumping&&['completed','asking','failed','unchanged','cancelled','unknown'].includes(c.task?.state),90000,'natural_terminal');
    return c.task;
  };
  const check=async(name,work)=>trial(name,async entry=>{
    const n=accepted(),calls=report.decisions.length;entry.before=await fixture('inspect');
    await work(entry);entry.accepted=accepted()-n;entry.model_calls=report.decisions.length-calls;
    entry.after=await fixture('inspect');entry.turns=d.snapshot().voice_turns;
  });
  try {
    await check('natural_information_absent_button',async entry=>{
      entry.button_visible=(await observe()).known_objects.some(o=>o.label==='BP_LabButton'&&o.visibility==='visible');
      say('버튼이 어딨어?');assert.equal((await done()).state,'unchanged');
      assert.equal(c.operation,null);
    });
    await check('natural_correct_target_and_move',async entry=>{
      c.pendingClarification={command_id:'old-button-question',created_at:performance.now(),context:{user_request:'버튼이 어딨어?',question:'버튼이 어디에 있나요?'}};
      const n=accepted();say('아니 레버 앞으로 가줘');assert.equal((await done()).state,'completed');
      assert.equal(accepted()-n,1);assert.equal(c.operation.action.action,'move_to');
      assert.equal(c.operation.action.target_id,(await observe()).known_objects.find(o=>o.label==='BP_LabLever').id);
      const after=await fixture('inspect');assert.ok(Math.hypot(...after.npc.position.map((v,i)=>v-entry.before.npc.position[i]))>100);
      assert.equal(after.devices.find(o=>o.label==='BP_LabLever').active,false,'move must not interact');
    });
    await check('natural_already_at_approach',async entry=>{
      say('레버 앞으로 가줘');assert.equal((await done()).state,'completed');
      assert.equal(c.operation.result.arrived,true);
      const after=await fixture('inspect');
      assert.ok(Math.hypot(...after.npc.position.map((v,i)=>v-entry.before.npc.position[i]))<5,'already at goal must not take another approach path');
      assert.equal(after.devices.find(o=>o.label==='BP_LabLever').active,false);
    });
    await check('natural_repeat_and_ack_during_selection',async()=>{
      const n=accepted(),calls=report.decisions.length;say('레버 당겨줘');await until(()=>c.task?.state==='deciding',5000);
      const task=c.task.task_id,epoch=c.epoch;say('레버 당겨줘');say('어, 어, 맞아');
      assert.equal(c.task.task_id,task);assert.equal(c.epoch,epoch);
      assert.equal((await done()).state,'completed');assert.equal(accepted()-n,1);assert.equal(report.decisions.length-calls,1);
      assert.equal(c.operation.action.action,'interact');assert.equal(c.operation.result.interaction_applied,true);
      assert.equal((await fixture('inspect')).devices.find(o=>o.label==='BP_LabLever').active,true);
    });
    await check('natural_complete_tail_close',async()=>{
      say('레버 다시 닫아줘');assert.equal((await done()).state,'completed');
      assert.equal(c.operation.result.interaction_applied,true);
      assert.equal((await fixture('inspect')).devices.find(o=>o.label==='BP_LabLever').active,false);
    });
    await check('natural_negative_before_dispatch',async()=>{
      const n=accepted();say('레버 당겨줘');await until(()=>c.task?.state==='deciding',5000);
      const id=start();await pause(100);end('아니, 당기지 마',id);
      assert.ok(['unchanged','cancelled'].includes((await done()).state));assert.equal(accepted(),n);
      assert.equal((await fixture('inspect')).devices.find(o=>o.label==='BP_LabLever').active,false);
    });
    await check('natural_cancel_before_dispatch',async()=>{
      const n=accepted(),calls=report.decisions.length;say('레버 당겨줘');await until(()=>c.task?.state==='deciding',5000);
      say('멈춰');assert.equal((await done()).state,'cancelled');assert.equal(accepted(),n);assert.equal(report.decisions.length-calls,1);
    });
    await check('natural_new_request_after_cancel',async()=>{
      say('레버 당겨줘');assert.equal((await done()).state,'completed');
      assert.equal((await fixture('inspect')).devices.find(o=>o.label==='BP_LabLever').active,true);
    });
    for (const [name,oldRequest,question,text] of [
      ['door_question','문 앞으로 가줘','문이 관측에 없어요. 문이 있는 곳을 확인해 주세요.','레버 다시 조작해줘'],
      ['how_question','레버 다시 조작해줘','레버를 어떻게 조작할까요?','레버 조작해줘']
    ]) await check(`natural_operate_after_${name}`,async entry=>{
      c.pendingClarification={command_id:`old-${name}`,created_at:performance.now(),context:{user_request:oldRequest,question}};
      const n=accepted();say(text);assert.equal((await done()).state,'completed');
      assert.equal(accepted()-n,1);assert.equal(c.operation.action.action,'interact');
      assert.equal(c.operation.action.target_id,(await observe()).known_objects.find(o=>o.label==='BP_LabLever').id);
      assert.equal(c.operation.result.interaction_applied,true);
      assert.equal((await fixture('inspect')).devices.find(o=>o.label==='BP_LabLever').active,
        !entry.before.devices.find(o=>o.label==='BP_LabLever').active,'generic operate must toggle exactly once');
    });
    await check('natural_pending_command_then_status',async entry=>{
      const first=start(),second=start(),third=start();
      end('레버 다시 조작해줘',first,false);end('끝났어?',second,false);end('조작 다 했어?',third);
      assert.equal(d.lastRequest.text,'레버 다시 조작해줘');assert.equal(d.lastRequest.utterance_ids.length,1);
      assert.equal((await done()).state,'completed');assert.equal(c.operation.result.interaction_applied,true);
      const after=await fixture('inspect');
      assert.equal(after.devices.find(o=>o.label==='BP_LabLever').active,!entry.before.devices.find(o=>o.label==='BP_LabLever').active);
      assert.ok(Math.hypot(...after.npc.position.map((v,i)=>v-entry.before.npc.position[i]))<1,'reachable interaction must not move the NPC');
      const n=accepted(),calls=report.decisions.length;
      say('끝났어?');say('조작 다 했어?');await pause(300);
      assert.equal(accepted(),n);assert.equal(report.decisions.length,calls);
      assert.equal(d.turnBuffer.pending().length,0);
    });
  } finally {d.dispose();}
}

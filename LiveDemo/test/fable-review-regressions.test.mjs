import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { HttpActionModel, ResponsesActionModel } from '../src/coordinator/adapters.mjs';
import { VoiceTestClock } from './helpers/voice-clock.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';
import { readFile } from 'node:fs/promises';

const tick=()=>new Promise(setImmediate);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const identity=input=>Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));
async function until(check){for(let i=0;i<100;i++){if(check())return;await tick();}assert.fail('condition not reached');}
function runtime(t,actionModel){const r=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock'},actionModel});t.after(()=>r.close());return r;}

test('cancelled task and every duplicate command alias return current terminal state',async t=>{
 const gate=deferred();const r=runtime(t,{decide:()=>gate.promise});
 const request={command_id:'original',text:'파란 발판으로 이동해'};
 r.submit(request);await until(()=>r.coordinator.task.state==='deciding');
 r.submit({...request,command_id:'alias'});r.cancel();
 assert.equal(r.submit(request).state,'cancelled');
 assert.equal(r.submit({...request,command_id:'alias'}).state,'cancelled');
 gate.resolve(null);
});

test('withdrawn and superseded admissions publish terminal state and do not stay assessing',t=>{
 const r=runtime(t,{decide:()=>new Promise(()=>{})}),updates=[];
 r.coordinator.on('request_update',e=>updates.push(e));
 const request={command_id:'voice',text:'이동해 줘',source:'voice_recovered'};
 r.coordinator.submit(request);r.coordinator.withdraw('voice');
 assert.equal(r.coordinator.submit(request).state,'cancelled');
 assert.ok(updates.some(e=>e.command_id==='voice'&&e.state==='cancelled'));
 r.coordinator.submit({...request,command_id:'next'});
 r.coordinator.submit({command_id:'replacement',text:'멈춰',source:'text'});
 assert.equal(r.coordinator.commands.get('next').state,'cancelled');
});

test('contract HTTP keeps draining a locally cancelled request then releases the model slot',async t=>{
 const gate=deferred();let transportSignal,body;
 const model=new HttpActionModel({url:'http://127.0.0.1:1234/decision',fetchImpl:async(_url,options)=>{
  transportSignal=options.signal;body=JSON.parse(options.body);await gate.promise;
  if(transportSignal.aborted)throw new DOMException('aborted','AbortError');
  return new Response(JSON.stringify({...identity(body),kind:'ask',question:'어느 발판인가요?'}));
 }});
 const r=runtime(t,model);r.submit({command_id:'http',text:'발판으로 이동'});
 await until(()=>transportSignal);r.cancel();
 assert.equal(transportSignal.aborted,false,'local cancellation must not sever the only completion channel');
 gate.resolve();await until(()=>!r.coordinator.modelUnsettled);
 assert.doesNotThrow(()=>r.restart());
});

test('standalone Responses action adapter drains and discards a locally cancelled response',async()=>{
 const gate=deferred();let transportSignal;
 const model=new ResponsesActionModel({model:'fixture',client:{responses:{create:async(_body,options)=>{
  transportSignal=options.signal;await gate.promise;return {status:'completed',output_text:'{}'};
 }}}});
 const controller=new AbortController(),pending=model.decide({}, {signal:controller.signal});
 await until(()=>transportSignal);controller.abort();
 assert.equal(transportSignal.aborted,false);gate.resolve();assert.equal(await pending,null);
});

test('late transcript that removes submission evidence still has a finite delegation deadline',async t=>{
 const r=runtime(t),clock=new VoiceTestClock();let d;
 d=r.createDialogue({clock,timelineNow:()=>0,send:e=>queueMicrotask(()=>d.handle({type:e.type.replace(/append$/,'appended'),client_event_id:e.event_id}))});
 const speech=(delta,start_ms,end_ms,speaker='input')=>d.handle({type:`session.${speaker}_transcript.delta`,event_id:randomUUID(),delta,start_ms,end_ms});
 speech('파란 발판을 밟아',0,1000);
 d.handle({type:'session.delegation.created',delegation:{id:'late-tail',target:'client'},offset_ms:1500});
 speech('응',1200,1700,'output');assert.ok(d.submitTimer);
 speech(' 주세요',1300,1450);assert.equal(d.submissionEvidence(),null);
 await clock.advance(r.config.voiceTranscriptWaitMs+100);
 assert.equal(d.pendingDelegation,null);
 assert.equal(d.error,'voice_transcript_incomplete');
 assert.equal(r.world.executions.length,0);
});

test('retry of an engine command rejected before acceptance reports the same rejection',t=>{
 const r=runtime(t),sent=[];
 r.transport={socket:{readyState:1},send:e=>sent.push(e),close(){}};
 r.coordinator.operation={status:'unknown',action:{action:'wait'}};
 const message={...r.coordinator.context,command_id:'retry',kind:'submit',text:'다시 이동해'};
 r.gameInput(message);r.gameInput(message);
 assert.deepEqual(sent.slice(-2).map(e=>e.error),['execution_outcome_unknown','execution_outcome_unknown']);
 assert.deepEqual(sent.slice(-2).map(e=>e.command_id),['retry','retry']);
});

test('maximum valid pending-turn text remains valid when reused as clarification context',async t=>{
 const calls=[];const r=runtime(t,{decide:async input=>{calls.push(input);return {...identity(input),kind:'ask',question:'어느 대상인가요?'};}});
 const pending=Array.from({length:8},(_,i)=>({utterance_id:`u${i}`,text:'가'.repeat(500),start_ms:i*1000,end_ms:i*1000+500}));
 r.coordinator.submit({command_id:'max-turns',text:pending.at(-1).text,source:'voice_recovered',utterance_ids:pending.map(t=>t.utterance_id),pending_user_turns:pending});
 await until(()=>r.coordinator.admission?.state==='asking');
 r.coordinator.submit({command_id:'answer',text:'오른쪽',source:'voice_recovered'});
 await until(()=>r.coordinator.admission?.state!=='assessing');
 assert.equal(r.coordinator.admission.state,'asking');
 assert.equal(calls[1].clarification_context.user_request.length,4007);
});

test('literal target validation respects explicit exclusion and retained pending turns',async()=>{
 for(const [text,pending,label,expected] of [
  ['BP_LabLever 말고 버튼을 눌러줘',null,'BP_LabButton','action'],
  ['응',['BP_LabButton을 눌러줘','응'],'BP_LabLever','ask'],
 ]){
  const input=JSON.parse(await readFile(new URL('fixtures/voice-incidents/button-after-lever.json',import.meta.url),'utf8')).input;
  input.user_request.text=text;delete input.clarification_context;delete input.pending_user_turns;
  if(pending)input.pending_user_turns=pending.map((text,i)=>({utterance_id:`u${i}`,text,start_ms:i*1000,end_ms:i*1000+500}));
  const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'fixture',fetchImpl:async(_url,options)=>{
   const body=JSON.parse(options.body),payload=JSON.parse(body.messages.at(-1).content);
   const candidate=payload.available_candidates.find(c=>c.target_label===label&&c.action==='interact');assert.ok(candidate);
   return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'action',candidate_id:candidate.candidate_id,desired_device_active:null})}}]}));
  }});
  assert.equal((await model.decide(input)).kind,expected);
 }
});

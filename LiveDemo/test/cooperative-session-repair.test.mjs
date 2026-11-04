import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {executionSpeech} from '../src/coordinator/execution-speech.mjs';
import {cooperativeDecision} from '../src/coordinator/cooperative-model.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let n=0;n<400;n++){if(fn())return;await pause(10);}assert.fail('condition did not settle');}
const keep={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
function setup(t,decide=()=>keep){
 const context={session_id:'repair',map_instance_id:'arbitrary-area',observer_id:'partner'},world=new MockWorld(),inputs=[],events=[];
 const observation=()=>mockObservation(context);
 const c=new Coordinator({context,observationProvider:{getObservation:async()=>observation(),subscribe:()=>()=>{}},actionExecutor:world,
  actionModel:{cooperate:async(i,o)=>{inputs.push(i);return decide(i,o);}},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>c.close());return {c,world,inputs,events,observation};
}
const say=(c,text)=>{const e=c.memory.add({speaker:'assistant',text,status:'confirmed'});c.cooperation.assistant(e);return e;};
function completed(c){return {...c.context,task_id:'old',task_epoch:1,operation_id:'old-operation',action:{action:'move_to',target_id:'fixture_exit'},status:'completed',result:{confirmed:true,arrived:true}};}

test('new failed task cannot borrow a previous completed operation for speech evidence',async t=>{
 const f=setup(t);f.c.task={task_id:'new',task_epoch:2,state:'failed'};f.c.operation=completed(f.c);
 const notice=executionSpeech(f.c);assert.equal(notice.kind,'failed');assert.equal(notice.operation_id,null);
 let checked;f.c.actionModel.verifySpeech=async i=>{checked=i;return {verdict:'consistent'};};
 assert.equal((await f.c.verifySpeech(notice,'이번에는 출발하지 못했어.')).verdict,'consistent');
 assert.equal(checked.evidence.action,null);assert.equal(checked.evidence.result,null);assert.equal(checked.evidence.status,'failed');
 assert.deepEqual(checked.related_results,[]);
});

test('task epoch and observer changes invalidate previously generated speech notices',async t=>{
 for(const change of ['epoch','observer']){
  const f=setup(t);f.c.task={task_id:'old',task_epoch:1,state:'completed'};f.c.operation=completed(f.c);
  const notice=executionSpeech(f.c);let calls=0;f.c.actionModel.verifySpeech=async()=>{calls++;return {verdict:'consistent'};};
  if(change==='epoch')f.c.task.task_epoch++;else f.c.context.observer_id='replacement-partner';
  assert.equal((await f.c.verifySpeech(notice,'관찰 지점에 도착했어.')).verdict,'unverifiable');assert.equal(calls,0);
 }
});

test('a later cancellation crosses interleaved assistant commentary in the next user interpretation',async t=>{
 let finish,first=true;
 const f=setup(t,i=>{if(first){first=false;return new Promise(r=>finish=()=>r(keep));}
  return {...keep,intent:i.user_turns.at(-1)?.text==='그만하자'?'cancel':'keep',basis:'direct',evidence_ids:i.user_turns.map(t=>t.utterance_id)};});
 f.c.submit({command_id:'old',text:'출구 쪽을 맡아줘.'});await until(()=>finish);
 say(f.c,'그쪽으로 가볼게.');f.c.submit({command_id:'stop',text:'그만하자'});finish();
 await until(()=>f.inputs.filter(i=>i.trigger==='user').length>1);
 const nextUser=f.inputs.filter(i=>i.trigger==='user')[1];
 assert.equal(nextUser.user_turns.at(-1).text,'그만하자');
 await until(()=>!f.c.cooperation.users.length&&!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);
});

test('unresolved-target progress is contradicted by captured idle, but not by missing observation',async t=>{
 for(const observed of [true,false]){
  const f=setup(t,i=>({...keep,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,phase:'in_progress',action:'move_to',target_id:null}]}));
  if(observed)f.c.cooperation.lastObservation=f.observation();
  say(f.c,'지금 그쪽으로 걸어가고 있어.');await until(()=>f.c.cooperation.processedAssistants.size>0);
  assert.equal(f.events.some(e=>e.event==='speech.ungrounded_claim'),observed);
  assert.equal(f.events.some(e=>e.event==='speech.unverifiable_claim'),!observed);
 }
});

for(const change of ['input','world'])test(`retired ${change} between meaning and plan prevents the second HTTP call`,async()=>{
 let calls=0,current=true;const events=[];
 const model={model:'fixture',url:'http://127.0.0.1:1/unused',reasoningEffort:null,timeoutMs:1000,maxBytes:65536,
 diagnose:(event,data)=>events.push({event,data}),fetch:async()=>{calls++;if(change==='input')current=false;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
 intent:'request',basis:'direct',timing:'now',meaning:'move',question:'',evidence_ids:['user'],next_step:null})}}]}));}};
 const input={trigger:'user',ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],
 user_turns:[{utterance_id:'user',speaker:'user',text:'관찰 지점으로 가줘.',order:1}],assistant_turns:[],dialogue:[],
 observation:{objects:[],affordances:[]},current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[]};
 const result=await cooperativeDecision(model,input,{current:()=>current,beforePlan:async()=>change!=='world'});
 assert.equal(result,null);assert.equal(calls,1);assert.ok(events.some(e=>e.event==='model.cooperative_plan_skipped'));
});

test('confirmed cancellation keeps the original operation epoch as stop evidence',async t=>{
 const f=setup(t);f.c.operation={...completed(f.c),status:'cancelled',cancelRequested:true,
  action:{action:'hold_plate',target_id:'fixture_plate',arguments:{until:'cancelled'}},result:{confirmed:true,stopped:true,released:true}};
 f.c.task={task_id:'old',task_epoch:2,state:'cancelled'};
 const notice=executionSpeech(f.c);assert.equal(notice.kind,'stopped');assert.equal(notice.evidence_scope,'operation');
 let input;f.c.actionModel.verifySpeech=async i=>{input=i;return {verdict:'consistent'};};
 assert.equal((await f.c.verifySpeech(notice,'발판에서 내려왔어.')).verdict,'consistent');assert.equal(input.evidence.result.released,true);
});

for(const phase of ['moving','holding'])test(`unknown-target progress does not invent a contradiction during actual ${phase}`,async t=>{
 const f=setup(t,i=>({...keep,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,phase:'in_progress',action:phase==='moving'?'move_to':'hold_plate',target_id:null}]}));
 f.c.cooperation.lastObservation=f.observation();f.c.operation={...completed(f.c),status:'running',phase,action:{action:'hold_plate',target_id:'fixture_plate'},result:{confirmed:true,plate_held:phase==='holding'}};
 say(f.c,phase==='moving'?'지금 그쪽으로 가는 중이야.':'그걸 계속 밟고 있어.');await until(()=>f.c.cooperation.processedAssistants.size>0);
 assert.equal(f.events.filter(e=>e.event==='speech.ungrounded_claim').length,0);
});

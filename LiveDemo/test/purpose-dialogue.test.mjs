import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext,validateRoleIntent,roleToolForContext,roleTool} from '../src/coordinator/structured-role.mjs';
import {validateShape} from '../src/coordinator/contracts.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('purpose reviewer keeps evidence groups separate and refuses one unsupported implication',async()=>{
 const requests=[],model=new ChatActionModel({url:'http://test.invalid',model:'existing-action-model',fetchImpl:async(url,options)=>{
  const body=JSON.parse(options.body);requests.push(JSON.parse(body.messages[1].content));
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({premise_meaning:'observed meaning',entailed:requests.length===1,question:requests.length===1?'':'독립 지지가 확인돼?'})}}]}));
 }});
 const completion={target_id:'bridge',key:'destination',equals:true},safety={target_id:'bridge',key:'enabled',equals:true};
 const answer=await model.assessHoldPurpose({purpose:{description:'통과 지원',completion:[completion],safety:[safety]},public_state_schema:[
  {id:'bridge',fields:[{key:'destination'},{key:'enabled'},{key:'unrelated'}]},{id:'other',fields:[{key:'destination'}]},
 ]},{});
 assert.equal(answer.supported,false);assert.equal(answer.question,'독립 지지가 확인돼?');
 assert.deepEqual(requests.map(r=>r.premises),[[completion],[safety]]);
 assert.deepEqual(requests.map(r=>r.public_state_schema),[[{id:'bridge',fields:[{key:'destination'}]}],[{id:'bridge',fields:[{key:'enabled'}]}]]);
});
async function until(fn){for(let i=0;i<300;i++){if(fn())return;await pause(10);}assert.fail('timeout');}
function fixture(t,seed=41){
 const world=new MockWorld(),id={session_id:'purpose',map_instance_id:'map-'+seed,observer_id:'agent'};
 const state={crossing_complete:false,independent_support:false,visible:true,scope:'room'},calls=[],sent=[];let c;
 const observe=async()=>{const o=mockObservation(id);o.agent_context={agent_id:'agent',observation_session:'obs',active_scope_ids:[state.scope],experience_sequence:0,entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0,recent_experiences:[]};
  o.known_objects[0].id='p-'+seed;o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
  o.known_objects[1].id='route-'+seed;o.known_objects[1].state={crossing_complete:state.crossing_complete,independent_support:state.independent_support};
  if(!state.visible)o.known_objects[1].visibility='remembered';
  o.known_objects.push({...structuredClone(o.known_objects[0]),id:'partner-'+seed,state:{role:'player',kind:'character'}});
  o.available_actions[0]={...o.available_actions[0],target_id:'p-'+seed,depends_on:['p-'+seed],arguments:{until:'cancelled'}};
  o.available_actions[1]={...o.available_actions[1],target_id:'partner-'+seed,depends_on:['partner-'+seed]};
  o.execution_idle=!c?.operation||['completed','cancelled','failed'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];return o;};
 const model={cooperate(){assert.fail('third interpretation path');},assessHoldPurpose:async input=>{calls.push(input);return {supported:true,question:''};},
 scoreRoleCandidates:async i=>({scores:i.candidates.map(x=>({candidate_id:x.candidate_id,suitable:true,suitability:90}))})};
 c=new Coordinator({context:id,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,
 config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'})});
 world.cancel=async cmd=>world.cancellations.push(cmd);
 const d=new RealtimeRoleDialogue({coordinator:c,send:e=>sent.push(e)});t.after(()=>{d.dispose();c.close();});
 const envelope=async(extra={})=>{const context={...roleContext(await observe(),c.cooperation.snapshot()),context_id:'ctx',turn_id:'turn'};
 const pred=key=>context.condition_catalog.find(p=>p.condition.key===key&&p.condition.equals===true).id;
 return {context,role:{turn_id:'turn',context_id:'ctx',intent:'assign',goal:'maintain_contact',target_ids:['p-'+seed],activation:'immediate',release_on:[],join_player_id:'partner-'+seed,
 release_current_hold:false,meaning:'통과 지원 후 합류',question:'',reply:'quiet',hold_purpose:{description:'동료 통과 지원',completion_on:[pred('crossing_complete')],safe_release_on:[pred('independent_support')]},...extra}};};
 let serial=0; const submit=async(extra={})=>{const e=await envelope(extra);e.role.turn_id=e.context.turn_id='submit-'+(++serial);const u=c.memory.add({speaker:'user',text:'통과를 도와주고 안전해지면 합류해'});return c.cooperation.submitRole({...e,utterance_ids:[u.utterance_id]});};
 const change=async values=>{Object.assign(state,values);c.cooperation.changed();await pause(160);};
 return {c,d,world,state,sent,calls,model,envelope,submit,change};
}
for(const seed of [41,89])test(`purpose ${seed}: both predicates and physical release precede reunion`,async t=>{
 const f=fixture(t,seed);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 assert.equal(f.c.cooperation.memory.agreement.hold_purpose.description,'동료 통과 지원');
 await f.change({crossing_complete:true});assert.equal(f.world.cancellations.length,0);
 await f.change({crossing_complete:false,independent_support:true});assert.equal(f.world.cancellations.length,0);
 await f.change({crossing_complete:true});await until(()=>f.world.cancellations.length===1);assert.equal(f.world.executions.length,1);
 f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'test physical release'});await until(()=>f.world.executions.length===2);
 assert.equal(f.world.command.action.target_id,'partner-'+seed);assert.equal(f.calls.length,1);
});
test('safety lost during release ACK blocks automatic reunion',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 await f.change({crossing_complete:true,independent_support:true});await until(()=>f.world.cancellations.length===1);
 await f.change({independent_support:false});f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'test physical release'});await pause(200);
 assert.equal(f.world.executions.length,1);
});
for(const change of [{visible:false},{scope:'another-room'}])test('unknown or changed scope cannot authorize release '+JSON.stringify(change),async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 await f.change({...change,crossing_complete:true,independent_support:true});assert.equal(f.world.cancellations.length,0);
});
test('explicit continued hold replaces old purpose without another contact action',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 await f.submit({hold_purpose:null,join_player_id:null});await until(()=>f.c.admission?.state==='unchanged');
 assert.equal(f.c.cooperation.memory.agreement.hold_purpose,undefined);
 await f.change({crossing_complete:true,independent_support:true});assert.equal(f.world.cancellations.length,0);assert.equal(f.world.executions.length,1);
});
test('action AI rejects unsupported purpose without dispatch',async t=>{
 const f=fixture(t);f.model.assessHoldPurpose=async()=>({supported:false,question:'독립 지지가 확인되는 조건이 있어?'});
 await f.submit();await until(()=>f.c.admission?.state==='asking');assert.equal(f.world.executions.length,0);
});
test('empty, proximity or invented predicates cannot serve as release safety',async t=>{
 const f=fixture(t),e=await f.envelope();const near=e.context.condition_catalog.find(p=>p.condition.subject_id);
 e.role.hold_purpose.safe_release_on=[];assert.throws(()=>validateRoleIntent(e.role,e.context),{code:'invalid_schema'});
 e.role.hold_purpose.safe_release_on=[near.id];assert.throws(()=>validateRoleIntent(e.role,e.context),{code:'dialogue_unverified_release_safety'});
 e.role.hold_purpose.safe_release_on=['invented'];assert.throws(()=>validateRoleIntent(e.role,e.context),{code:'dialogue_predicate_not_public'});
});
test('turn tool exposes current references and only actual players for reunion',async t=>{
 const f=fixture(t),e=await f.envelope(),tool=roleToolForContext(e.context);
 e.role.turn_parts={user_report:null,ai_request:'통과 지원 후 합류'};
 e.role.response_need='none';
 e.role.target_selection='specific';
 const {turn_id,context_id,...semantic}=e.role;validateShape(tool.parameters,semantic);
 assert.deepEqual(tool.parameters.properties.join_player_id.enum,[null,'partner-41']);
 assert.throws(()=>validateShape(tool.parameters,{...semantic,join_player_id:'route-41'}),{code:'invalid_schema'});
 assert.throws(()=>validateShape(tool.parameters,{...semantic,release_on:['stale-condition']}),{code:'invalid_schema'});
 assert.equal(tool.parameters.properties.context_id,undefined);
 assert.ok(roleTool.parameters.properties.join_player_id.anyOf,'per-turn binding does not mutate shared schema');
});
test('movement and contact each speak once; changing detail does not repeat notice; failures audible',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('moving');
 const speech=()=>f.sent.filter(e=>e.type==='response.create'&&e.response.metadata.kind==='speak');assert.equal(speech().length,1);
 f.d.activeResponse=null;f.world.advance('holding');assert.equal(speech().length,2);f.d.activeResponse=null;
 f.c.operation.result.detail='another timestamp';f.d.publishFacts();assert.equal(speech().length,2);
 f.c.operation.status='failed';f.d.publishFacts();assert.equal(speech().length,3);
});
test('automatic release and child activation cannot add an intermediate progress notice',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.d.activeResponse=null;f.sent.length=0;
 await f.change({crossing_complete:true,independent_support:true});await until(()=>f.world.cancellations.length===1);
 f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'released'});await until(()=>f.world.executions.length===2);
 assert.equal(f.sent.filter(e=>e.type==='response.create').length,0);
 f.world.report('completed',null,{confirmed:true,arrived:true,detail:'arrived'});
 assert.equal(f.sent.filter(e=>e.type==='response.create').length,1);
});
for(const reply of ['answer','quiet'])test('dialogue semantic reply policy '+reply,async t=>{
 const f=fixture(t);f.d.speechStarted('turn');await f.d.committed('turn');f.d.activeResponse=null;
 const e=await f.envelope({intent:'keep',goal:'none',target_ids:[],hold_purpose:null,join_player_id:null,reply});e.role.context_id=f.d.turns.get('turn').context.context_id;
 await f.d.acceptCall({call_id:'reply-'+reply,name:'interpret_cooperative_turn',arguments:JSON.stringify(e.role)},'turn');
 assert.equal(f.sent.filter(e=>e.type==='response.create'&&e.response.metadata.kind==='speak').length,reply==='answer'?1:0);
 assert.equal(f.world.executions.length,0);
});

test('ambiguous role asks once through coordinator, including after prior contact',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.d.activeResponse=null;f.sent.length=0;
 f.d.speechStarted('turn');await f.d.committed('turn');f.d.activeResponse=null;
 const e=await f.envelope({intent:'ask',goal:'none',target_ids:[],release_on:[],hold_purpose:null,join_player_id:null,reply:'answer',question:'어느 대상으로 가면 돼?'});
 e.role.context_id=f.d.turns.get('turn').context.context_id;
 await f.d.acceptCall({call_id:'ambiguous',name:'interpret_cooperative_turn',arguments:JSON.stringify(e.role)},'turn');
 await until(()=>f.c.admission?.state==='asking');f.d.activeResponse=null;f.d.flushResponse();
 assert.equal(f.sent.filter(e=>e.type==='response.create'&&e.response.metadata.kind==='speak').length,1);
 f.c.admission.state='unchanged';f.d.publishFacts();assert.equal(f.d.pendingNotice,null);
});

test('explicit hold replacement waits for release and speaks only arrival',async t=>{
 const f=fixture(t);await f.submit();await until(()=>f.world.executions.length===1);f.world.advance('holding');f.d.activeResponse=null;f.sent.length=0;
 await f.submit({goal:'approach',target_ids:['partner-41'],hold_purpose:null,join_player_id:null,release_current_hold:true});
 await until(()=>f.world.cancellations.length===1);assert.equal(f.world.executions.length,1);
 f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'replacement release'});
 await until(()=>f.world.executions.length===2);assert.equal(f.sent.filter(e=>e.type==='response.create').length,0);
 f.world.report('completed',null,{confirmed:true,arrived:true,detail:'replacement arrived'});
 assert.equal(f.sent.filter(e=>e.type==='response.create').length,1);
});



import test from 'node:test';
import assert from 'node:assert/strict';
import {CooperativeMemory,conditionsHold} from '../src/coordinator/cooperative-memory.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
const context={session_id:'test',map_instance_id:'island',observer_id:'friend'};
function world(){const o=mockObservation(context);o.known_objects[0].state={kind:'plate',interaction_actor:'ai',pressed:false};return o;}
const user=[{utterance_id:'u2',order:2,speaker:'user',text:'우린 이 역할로 진행하자'}];
const assistant=[{utterance_id:'a1',order:1,speaker:'assistant',text:'여기는 내가 맡아볼까?'}];
const hold={key:'support',actor:'ai',activation:'immediate',action:'hold_plate',target_id:'fixture_plate',after:[],when:[],
  until:[{target_id:'fixture_exit',key:'open',equals:true}],desired_active:null};
const join={key:'join',actor:'ai',activation:'immediate',action:'move_to',target_id:'fixture_exit',after:['support'],when:[],until:[],desired_active:null};
const plan=()=>({goal:'함께 통과하기',steps:structuredClone([hold,join])});

test('speech evidence includes only verified predecessors of this operation within its live scope and lifetime',()=>{
 let now=0;const m=new CooperativeMemory({now:()=>now,agreementTtlMs:100}),o=world();
 m.authorize(plan(),user,o);m.start('support','held',o);
 m.execution({operation_id:'held',status:'running',phase:'holding',result:{confirmed:true,plate_held:true}});
 assert.deepEqual(m.priorExecutionEvidence('held',o),[]);
 o.known_objects[1].state.open=true;
 m.execution({operation_id:'held',status:'cancelled',result:{confirmed:true,stopped:true,released:true}});
 m.start('join','arriving',o);m.execution({operation_id:'arriving',status:'completed',result:{confirmed:true,arrived:true}});
 const proof=m.priorExecutionEvidence('arriving',o);assert.equal(proof.length,1);assert.equal(proof[0].operation_id,'held');assert.equal(proof[0].result.released,true);
 assert.deepEqual(m.priorExecutionEvidence('some-other-operation',o),[]);
 assert.deepEqual(m.priorExecutionEvidence('arriving',{...o,map_instance_id:'restarted'}),[]);
 assert.deepEqual(m.priorExecutionEvidence('arriving',{...o,agent_context:{active_scope_ids:['new-room']}}),[]);
 proof[0].result.released=false;assert.equal(m.priorExecutionEvidence('arriving',o)[0].result.released,true);
 now=100;assert.deepEqual(m.priorExecutionEvidence('arriving',o),[]);
});
test('proposal alone has no authority; acceptance preserves exact roles/targets beyond dialogue',()=>{
 const m=new CooperativeMemory(),o=world();const p=m.propose(plan(),assistant,o);
 assert.deepEqual(m.eligible(o),[]);m.accept(p.id,user,o);assert.equal(m.eligible(o)[0].target_id,'fixture_plate');
 assert.equal(m.agreement.accepted_by[0].utterance_id,'u2');assert.deepEqual(m.agreement.provenance,assistant);
});
test('target disappearance and permission changes expire proposal, never substitute',()=>{
 for(const mutation of [o=>o.known_objects.shift(),o=>o.known_objects[0].state.interaction_actor='player']){
  const m=new CooperativeMemory(),o=world(),p=m.propose(plan(),assistant,o);mutation(o);
  assert.throws(()=>m.accept(p.id,user,o),/cooperation_stale_proposal/);assert.equal(m.agreement,null);assert.equal(m.proposal,null);
 }
});
test('scope and TTL expiration cannot resurrect accepted authority',()=>{
 let now=0;const m=new CooperativeMemory({now:()=>now,agreementTtlMs:100}),o=world();m.authorize(plan(),user,o);now=101;
 assert.deepEqual(m.eligible(o),[]);assert.equal(m.archive.at(-1).retired_reason,'expired');
 now=0;m.authorize(plan(),user,o);o.agent_context={active_scope_ids:['new-room'],observation_session:'new'};
 assert.deepEqual(m.eligible(o),[]);assert.equal(m.archive.at(-1).retired_reason,'scope_changed');
});
test('release predicates require current public truth and physical release before continuation',()=>{
 const m=new CooperativeMemory(),o=world();m.authorize(plan(),user,o);m.start('support','op1',o);
 const op={operation_id:'op1',status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};m.execution(op);
 assert.equal(m.mayRelease('op1',o),false);o.known_objects[1].state.open=true;assert.equal(m.mayRelease('op1',o),true);
 assert.deepEqual(m.eligible(o),[]);
 m.execution({...op,status:'cancelled',result:{confirmed:true,stopped:true}});assert.deepEqual(m.eligible(o),[]);
 m.execution({...op,status:'cancelled',result:{confirmed:true,stopped:true,released:true}});assert.equal(m.eligible(o)[0].key,'join');
 assert.throws(()=>m.start('support','duplicate',o),/not_authorized/);
});
test('future, missing, remembered and unrelated state cannot satisfy a condition',()=>{
 const o=world(),condition=hold.until[0];assert.equal(conditionsHold([condition],o),false);
 o.known_objects[1].state.open='True';assert.equal(conditionsHold([condition],o),true);
 o.known_objects[1].visibility='remembered';assert.equal(conditionsHold([condition],o),false);
 assert.equal(conditionsHold([],o),false);assert.equal(conditionsHold([{...condition,key:'hidden'}],o),false);
});
test('execution proof exclusively updates progress, duplicate and unknown events do not',()=>{
 const m=new CooperativeMemory(),o=world();m.authorize({goal:'가까이 가기',steps:[{...join,after:[]}]},user,o);m.start('join','op',o);
 assert.equal(m.execution({operation_id:'op',status:'completed',result:{confirmed:true}}),false);
 assert.equal(m.execution({operation_id:'other',status:'completed',result:{confirmed:true,arrived:true}}),false);
 assert.equal(m.execution({operation_id:'op',status:'completed',result:{confirmed:true,arrived:true}}),true);
 assert.equal(m.agreement,null);assert.equal(m.archive.at(-1).status,'completed');
 assert.equal(m.execution({operation_id:'op',status:'completed',result:{confirmed:true,arrived:true}}),false);
});
test('wrong speaker, hidden condition, invalid DAG, mismatched affordance and model-authored progress are rejected',()=>{
 const m=new CooperativeMemory(),o=world();assert.throws(()=>m.authorize(plan(),assistant,o),/evidence/);
 assert.throws(()=>m.propose(plan(),user,o),/evidence/);
 for(const mutate of [p=>p.steps[0].until[0].key='hidden',p=>p.steps[0].after=['join'],p=>p.steps[0].status='completed',p=>p.steps[0].action='interact']){
  const p=plan();mutate(p);assert.throws(()=>m.authorize(p,user,o));assert.equal(m.agreement,null);
 }
});
test('explicit revocation and failed progress never auto retry once actions',()=>{
 const m=new CooperativeMemory(),o=world();m.authorize(plan(),user,o);m.start('support','op',o);
 m.execution({operation_id:'op',status:'failed',result:{confirmed:true,stopped:true,released:true}});
 assert.equal(m.agreement.status,'suspended');assert.deepEqual(m.eligible(o),[]);m.clear('cancelled');
 assert.equal(m.agreement,null);assert.deepEqual(m.eligible(o),[]);
});

test('temporary pause revokes signals and offers without releasing a dependent hold; resume is scoped',()=>{
 const m=new CooperativeMemory(),o=world();m.authorize(plan(),user,o);m.start('support','op',o);
 m.execution({operation_id:'op',status:'running',phase:'holding',result:{confirmed:true,plate_held:true}});
 m.propose({goal:'다른 방법',steps:[{...join,after:[]}]},assistant,o);
 m.pause(user);o.known_objects[1].state.open=true;
 assert.equal(m.proposal,null);assert.equal(m.mayRelease('op',o),false);assert.equal(m.agreement.steps[0].status,'holding');
 m.resume(user,o);assert.equal(m.mayRelease('op',o),true);
 m.pause(user);o.map_instance_id='restart';assert.throws(()=>m.resume(user,o),/no_paused/);
});

test('human role declarations persist independently without granting AI execution or claiming completion',()=>{
 const m=new CooperativeMemory(),o=world();m.authorize(plan(),user,o);const id=m.agreement.id;
 m.recordRoleNote('내가 먼 쪽을 살피기로 함',user,o);
 assert.equal(m.agreement.id,id);assert.equal(m.roles.actor,'player');assert.equal(m.roles.completion,'unverified');
 assert.equal(m.roles.target_id,null);assert.equal(m.roles.provenance[0].utterance_id,'u2');
 o.map_instance_id='restarted';m.observe(o);assert.equal(m.roles,null);assert.equal(m.agreement,null);
});

test('interaction confirmation alone cannot establish an explicitly requested resulting state',()=>{
 const m=new CooperativeMemory(),o=world();o.known_objects[0].state={kind:'lever',interaction_actor:'ai',device_active:false};
 m.authorize({goal:'켜기',steps:[{...hold,action:'interact',until:[],desired_active:true}]},user,o);m.start('support','toggle',o);
 m.execution({operation_id:'toggle',status:'completed',result:{confirmed:true,interaction_applied:true,observation_revision_floor:o.observation_revision}});
 assert.equal(m.agreement.steps[0].status,'verifying');m.observe(o);
 assert.equal(m.agreement.steps[0].status,'verifying','a pre-application sample cannot fail the goal');
 m.observe({...o,observation_revision:o.observation_revision+1});
 assert.equal(m.agreement.status,'suspended');assert.equal(m.agreement.steps[0].result.reason,'goal_not_observed');
});

test('OFF waits across an in-flight sample, missing state and cached reads in both engine generations',()=>{
 for(const hasFloor of [true,false]){
  const m=new CooperativeMemory(),o=world();
  const device=o.known_objects[1];device.state={kind:'lever',interaction_actor:'ai',device_active:true};
  m.authorize({goal:'끄기',steps:[{...hold,action:'interact',target_id:device.id,until:[],desired_active:false}]},user,o);
  m.start('support','off',o);
  m.execution({operation_id:'off',status:'completed',result:{confirmed:true,interaction_applied:true,...(hasFloor?{observation_revision_floor:6}:{})}});
  m.observe(o,'off');m.observe({...o,observation_revision:5});
  assert.equal(m.agreement.steps[0].status,'verifying');
  delete device.state.device_active;m.observe({...o,observation_revision:7},'off');
  assert.equal(m.agreement.steps[0].status,'verifying');
  device.state.device_active=false;m.observe({...o,observation_revision:8},'off');
  assert.equal(m.agreement,null);assert.equal(m.archive.at(-1).steps[0].result.observed_goal_satisfied,true);
 }
});

test('same room respawn retires roles and cannot revive even a previously confirmed physical hold',()=>{
 const m=new CooperativeMemory(),o=world();
 o.agent_context={active_scope_ids:['room'],observation_session:'one',respawn_epoch:1};
 m.authorize(plan(),user,o);m.start('support','held',o);
 const op={operation_id:'held',status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};
 m.execution(op);assert.ok(m.currentCommitment(op,o));
 o.agent_context.respawn_epoch++;assert.equal(m.observe(o)[0].reason,'scope_changed');
 assert.deepEqual(m.eligible(o),[]);assert.equal(m.currentCommitment(op,o),null);
});

test('player completion respects predecessors and unknown state cannot unlock AI continuation',()=>{
 const m=new CooperativeMemory(),o=world();o.known_objects[0].state.interaction_actor='any';
 const p=plan();p.steps.push({key:'human',actor:'player',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:['support'],when:[{target_id:'fixture_exit',key:'player_passed',equals:true}],until:[],desired_active:null});
 m.authorize(p,user,o);o.known_objects[1].state.player_passed=true;m.observe(o);
 assert.equal(m.agreement.steps[2].status,'pending');
});

test('an unobservable human role can coexist with AI work but never authorizes a dependent action',()=>{
 const m=new CooperativeMemory(),o=world();const human={...join,key:'human',actor:'player',after:[]};
 m.authorize({goal:'역할 나누기',steps:[human,hold]},user,o);
 assert.equal(m.agreement.steps[0].status,'declared');assert.equal(m.eligible(o)[0].key,'support');
 assert.throws(()=>m.authorize({goal:'관측 없는 의존',steps:[human,{...hold,after:['human']}]},user,o),/unobservable_dependency/);
 assert.equal(m.agreement.steps[0].status,'declared');
});

test('unresolved alternatives preserve provenance without any executable steps or acceptance authority',()=>{
 const m=new CooperativeMemory(),o=world(),p=m.propose({goal:'왼쪽 또는 오른쪽을 어떻게 나눌지 선택',steps:[]},assistant,o,true);
 assert.equal(p.ambiguous,true);assert.deepEqual(p.steps,[]);assert.deepEqual(p.provenance,assistant);
 assert.throws(()=>m.accept(p.id,user,o),/cooperation_ambiguous_proposal/);assert.equal(m.agreement,null);
 assert.throws(()=>m.propose({goal:'구체적 제안인 척',steps:[]},assistant,o,false),/cooperation_invalid_plan/);
 o.map_instance_id='another';m.observe(o);assert.equal(m.proposal,null);
});

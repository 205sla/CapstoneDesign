import test from 'node:test';
import assert from 'node:assert/strict';
import {CooperativeMemory} from '../src/coordinator/cooperative-memory.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
import {executionSpeech} from '../src/coordinator/execution-speech.mjs';
import {cooperativeDialogueLayers} from '../src/coordinator/dialogue-game-context.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {validateObservation,revalidateDecision} from '../src/coordinator/contracts.mjs';
import {liftRoutes} from '../src/coordinator/companion-context.mjs';

const ctx={session_id:'s',map_instance_id:'workshop',observer_id:'friend'};
const o=mockObservation(ctx);
const cabin=o.known_objects[0];
cabin.kind='observed_object';cabin.state={kind:'platform',interaction_actor:'none',lift_route:'seen lower=(0,0,0) upper=(0,0,500) cm'};
o.available_actions=['solo','together'].map(party=>({candidate_id:'ride:'+party,guard_token:'dock',action:'ride_lift',target_id:cabin.id,
  depends_on:[cabin.id],arguments:{destination:'upper',party}}));
const evidence=[{speaker:'user',utterance_id:'u',order:1,text:'그걸 같이 타고 위에 가자'}];
const step={key:'ride',actor:'ai',action:'ride_lift',target_id:cabin.id,activation:'immediate',after:[],when:[],until:[],desired_active:null,ride:{destination:'upper',party:'together'}};
const plan={goal:'같은 리프트 타기',steps:[step]};
test('a lift request binds both destination and party, independently of lever permissions',()=>{
  validateObservation(o,ctx,32768);
  const memory=new CooperativeMemory();memory.authorize(plan,evidence,o);
  let dispatch;
  CooperativeController.prototype.dispatch.call({memory,c:{startCooperativeStep:a=>{dispatch=a;}},revocation:0},step,o);
  assert.deepEqual(dispatch.candidate.arguments,step.ride);
  for(const ride of [{party:'solo',destination:'lower'},{party:'all',destination:'upper'}]){
    assert.throws(()=>new CooperativeMemory().authorize({...plan,steps:[{...step,ride}]},evidence,o),/lift_unavailable/);
  }
  const remote=structuredClone(o);remote.known_objects[0].visibility='remembered';remote.available_actions=[];
  assert.throws(()=>new CooperativeMemory().authorize(plan,evidence,remote),/unobserved/);
  assert.throws(()=>new CooperativeMemory().authorize(plan,evidence,{...o,available_actions:[]}),/lift_unavailable/);
});
test('joint completion requires joint destination contact in addition to actual AI disembarkation',()=>{
  const memory=new CooperativeMemory();memory.authorize(plan,evidence,o);memory.start('ride','op',o);
  const op={operation_id:'op',status:'completed',result:{confirmed:true,ai_boarded:true,ai_disembarked:true}};
  assert.equal(memory.execution(op),false);assert.equal(memory.agreement.steps[0].status,'active');
  op.result.pair_boarded=true;assert.equal(memory.execution(op),false);
  op.result.pair_at_stop=true;assert.equal(memory.execution(op),true);assert.equal(memory.archive.at(-1).status,'completed');
  const c={context:ctx,task:{task_id:'t',task_epoch:1,state:'completed'},operation:{...op,...ctx,task_id:'t',task_epoch:1,action:{action:'ride_lift',arguments:step.ride}}};
  assert.match(executionSpeech(c).text,/둘이 탄 채/);
  c.operation.result={confirmed:true,ai_boarded:true,ai_disembarked:true};
  assert.doesNotMatch(executionSpeech(c).text,/우리|같이|너도/);
});
test('cabin travel preserves a local stop choice, changed authorization or destination never does',()=>{
  const a=o.available_actions[0],d={candidate_id:a.candidate_id,action:{action:a.action,target_id:a.target_id,arguments:a.arguments}};
  const fresh=structuredClone(o);fresh.known_objects[0].position[2]+=200;
  assert.equal(revalidateDecision(d,o,fresh).candidate_id,a.candidate_id);
  fresh.available_actions[0].guard_token='revoked';assert.throws(()=>revalidateDecision(d,o,fresh),/precondition_changed/);
  fresh.available_actions.length=0;assert.throws(()=>revalidateDecision(d,o,fresh),/not_available/);
});
test('a remembered route survives catalogue truncation and carries no action',()=>{
  const sparse={known_objects:[],agent_context:{past_lift_routes:[{id:'e',label:'화물 승강기',scope:'온실',route:'seen lower=(0,0,0) upper=? cm'}]}};
  assert.deepEqual(liftRoutes(sparse),[{lift:'화물 승강기',scope:'온실',route:'seen lower=(0,0,0) upper=? cm',visibility:'remembered'}]);
});
test('an in-transit cabin retains witnessed stops without sending live position updates to speech',()=>{
  const sample=structuredClone(o);sample.map_id='puzzle_lab';
  sample.known_objects[0].state['property.bMoving']='True';
  const projected=()=>cooperativeDialogueLayers(sample,null,new Set(),false).layers;
  const original=projected();sample.known_objects[0].position[2]+=200;
  assert.deepEqual(projected().spatial,original.spatial);assert.equal(original.state.lift_routes[0].route,cabin.state.lift_route);
});

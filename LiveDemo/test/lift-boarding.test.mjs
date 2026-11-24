import test from 'node:test';
import assert from 'node:assert/strict';
import {CooperativeMemory} from '../src/coordinator/cooperative-memory.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {validateObservation} from '../src/coordinator/contracts.mjs';
import {routeExplanation} from '../src/coordinator/test1016-action.mjs';

const ctx={session_id:'s',map_instance_id:'dock',observer_id:'friend'};
function fixture(){
  const o=mockObservation(ctx),deck=o.known_objects[0];
  deck.kind='observed_object';deck.state={kind:'platform',interaction_actor:'unknown',movement_goal:'stand_on_platform',approach_route:'walkable'};
  o.available_actions=[{candidate_id:'board',guard_token:'docked',action:'move_to',target_id:deck.id,arguments:{},depends_on:[deck.id]},
    {candidate_id:'trip',guard_token:'docked',action:'ride_lift',target_id:deck.id,arguments:{destination:'upper',party:'solo'},depends_on:[deck.id]}];
  const step={key:'s1',actor:'ai',action:'move_to',target_id:deck.id,activation:'immediate',after:[],when:[],until:[],desired_active:null};
  const memory=new CooperativeMemory();memory.authorize({goal:'stand on deck',steps:[step]},[{speaker:'user',utterance_id:'u',order:1,text:'먼저 타서 기다려'}],o);
  return {o,deck,step,memory};
}
test('standing on a platform dispatches the contact move without authorizing a trip',()=>{
  const {o,step,memory}=fixture();validateObservation(o,ctx,32768);let sent;
  CooperativeController.prototype.dispatch.call({memory,c:{startCooperativeStep:a=>{sent=a;}},revocation:0},step,o);
  assert.equal(sent.candidate.action,'move_to');assert.deepEqual(sent.candidate.arguments,{});
  memory.start('s1','op',o);
  assert.equal(memory.execution({operation_id:'op',status:'completed',result:{confirmed:true,arrived:true,ai_boarded:true,ai_disembarked:false}}),true);
});
test('a departed deck blocks boarding instead of substituting an available lift trip',()=>{
  const {o,deck,step,memory}=fixture();o.available_actions=o.available_actions.filter(a=>a.action==='ride_lift');
  deck.state.approach_route='blocked';deck.state.route_reason='lift_not_docked';let sent=false,notice;
  CooperativeController.prototype.dispatch.call({memory,c:{config:{test1016Turns:true},startCooperativeStep:()=>{sent=true;},admissionNotice:(kind,detail)=>{notice={kind,detail};}},revocation:0,publish:()=>{}},step,o,{task_id:'t'});
  assert.equal(sent,false);assert.equal(memory.agreement.status,'suspended');assert.equal(notice.kind,'asking');assert.match(notice.detail.question,/정차/);assert.doesNotMatch(notice.detail.question,/레버/);
});
test('unsupported and distant platform explanations preserve the observed cause',()=>{
  for(const reason of ['lift_boarding_unsupported','lift_dock_too_far']){
    const text=routeExplanation({state:{kind:'platform',approach_route:'blocked',route_reason:reason}});
    assert.match(text,/발판/);assert.doesNotMatch(text,/레버|올라갔|도착했/);
  }
});

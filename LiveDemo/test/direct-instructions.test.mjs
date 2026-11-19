import test from 'node:test';
import assert from 'node:assert/strict';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext,validateRoleIntent,roleCandidates,structuredRoleDecision,roleToolForContext,roleRejectionEvidence} from '../src/coordinator/structured-role.mjs';
function fixture(){
 const o=mockObservation({session_id:'direct',map_instance_id:'room-83',observer_id:'ai'}),base=o.known_objects[0];
 o.known_objects=['ai','player','none'].map((actor,i)=>({...structuredClone(base),id:`control-${i}`,label:`device ${i}`,state:{kind:'lever',interaction_actor:actor,color:'teal'}}));
 o.available_actions=o.known_objects.map(x=>({...structuredClone(o.available_actions[1]),action:'interact',target_id:x.id,candidate_id:'use-'+x.id,depends_on:[x.id]}));
 const context={...roleContext(o,{agreement:null}),turn_id:'t',context_id:'c'};
 const role={turn_id:'t',context_id:'c',intent:'assign',goal:'activate_once',target_ids:['control-0'],target_selection:'specific',activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,hold_purpose:null,meaning:'authorized instruction',question:'',reply:'quiet',response_need:'none',turn_parts:{user_report:null,ai_request:'operate'}};
 return {o,context,role};
}
test('authorized alternatives exclude forbidden objects without discarding the allowed assignment',async()=>{
 const {o,context,role}=fixture();role.target_ids=['control-1','control-0','control-2'];role.target_selection='any_matching';
 validateRoleIntent(role,context);assert.deepEqual(roleCandidates(role,o).map(c=>c.target_id),['control-0']);
 let calls=0;const model={scoreRoleCandidates:async input=>{calls++;assert.equal(input.candidates.length,1);return {scores:input.candidates.map(c=>({candidate_id:c.candidate_id,suitable:true,suitability:90}))};}};
 const result=await structuredRoleDecision(model,{role,context,utterance_ids:['u']},{ongoing_commitment:null},o,{});
 assert.equal(calls,1);assert.equal(result.intent,'request');assert.equal(result.plan.steps[0].target_id,'control-0');
});
test('specific forbidden target cannot be silently substituted, and ambiguity is not permission to choose',()=>{
 const {context,role}=fixture();
 assert.throws(()=>validateRoleIntent({...role,target_ids:['control-1']},context),{code:'dialogue_target_forbidden'});
 assert.throws(()=>validateRoleIntent({...role,target_ids:['control-0','control-1']},context),{code:'dialogue_ambiguous_target'});
 assert.throws(()=>validateRoleIntent({...role,target_selection:'any_matching',target_ids:['control-1','control-2']},context),{code:'dialogue_target_forbidden'});
 assert.throws(()=>validateRoleIntent({...role,target_selection:'any_matching',target_ids:['hidden','control-0']},context),{code:'dialogue_target_not_public'});
 validateRoleIntent({...role,goal:'approach',target_ids:['control-1']},context);
});
function signalFixture(){const f=fixture();f.role={...f.role,intent:'signal',goal:'none',target_ids:[]};
 f.context.ledger.agreement={status:'active',scope:f.context.scope,expires_at:Date.now()+60000,steps:[{key:'wait',actor:'ai',status:'pending',activation:'user_signal',after:[]}]};return f;}
test('only a real pending user-signal role exposes and accepts signal, even when other automatic steps exist',async()=>{
 const {o,context,role}=signalFixture();validateRoleIntent(role,context);assert.ok(roleToolForContext(context).parameters.properties.intent.enum.includes('signal'));
 const result=await structuredRoleDecision({}, {role,context,utterance_ids:['u']},{eligible_steps:['automatic','wait']},o,{});
 assert.equal(result.next_step,'wait');assert.equal(result.basis,'agreement_signal');
});
for(const state of ['absent','expired','other-scope','suspended','completed','moving','human','immediate','dependency'])test(`signal rejected before acknowledgement: ${state}`,()=>{
 const {context,role}=signalFixture(),a=context.ledger.agreement,s=a.steps[0];
 if(state==='absent')context.ledger.agreement=null;
 if(state==='expired')a.expires_at=Date.now()-1;
 if(state==='other-scope')a.scope='another room';
 if(state==='suspended')a.status='suspended';
 if(state==='completed')s.status='completed';
 if(state==='moving')s.status='active';
 if(state==='human')s.actor='player';
 if(state==='immediate')s.activation='immediate';
 if(state==='dependency')s.after=['unfinished'];
 assert.equal(roleToolForContext(context).parameters.properties.intent.enum.includes('signal'),false);
 assert.throws(()=>validateRoleIntent(role,context),{code:'dialogue_no_pending_signal'});
});
test('invalid ask fields report that interpretation failure rather than a cancellation',()=>{
 const {context,role}=fixture();const evidence=roleRejectionEvidence('dialogue_nonaction_has_role',{...role,intent:'ask'},context);
 assert.equal(evidence.intent,'ask');assert.equal(evidence.category,'role_fields');
});

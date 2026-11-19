import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spatialFacts} from '../src/coordinator/spatial-context.mjs';
import {validateObservation,revalidateDecision} from '../src/coordinator/contracts.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {dialogueGameFacts,dialogueGameDelta} from '../src/coordinator/dialogue-game-context.mjs';
import {cases,context,observationFor,validateCase,expected} from '../quality/spatial-grounding/cases.mjs';
import {CooperativeMemory} from '../src/coordinator/cooperative-memory.mjs';
const base=()=>observationFor(cases[0]);
const byCase=id=>cases.find(c=>c.id===id);
const playerPlan=target=>({goal:'사람이 조작하고 AI는 대기',steps:[{key:'s1',actor:'player',action:'interact',target_id:target,
 activation:'immediate',after:[],when:[],until:[],desired_active:null}]});
test('all fixtures satisfy the wire contract and normal player roles are actually permitted',()=>{
 for(const c of cases)assert.doesNotThrow(()=>validateCase(c),c.id);
 assert.throws(()=>validateCase({...byCase('H20-v2'),alphaActor:'ai'}),/Invalid normal human-role fixture/);
});
test('corrected normal role case changes authority only; old conflicting world remains a negative case',()=>{
 const old=observationFor(byCase('H20')),normal=observationFor(byCase('H20-v2'));
 // Compare permissions at the same observation instant, independent of whether
 // the two fixture constructors happen to cross a wall-clock millisecond.
 normal.observed_at=old.observed_at;
 assert.deepEqual(old.spatial_subjects,normal.spatial_subjects);assert.deepEqual(spatialFacts(old),spatialFacts(normal));
 assert.equal(old.known_objects.find(o=>o.id==='alpha').state.interaction_actor,'ai');
 assert.equal(normal.known_objects.find(o=>o.id==='alpha').state.interaction_actor,'player');
 assert.ok(!normal.available_actions.some(a=>a.target_id==='alpha'));assert.equal(byCase('H20').set,'authority-negative');
});
test('player-role oracle rejects missing answers, dropped roles, AI actions and a wrong target',()=>{
 const c=byCase('H20-v2');
 for(const answer of [undefined,{intent:'keep'},{intent:'record_roles',role_note:''},{intent:'request',plan:playerPlan('beta')},
  {intent:'request',plan:{...playerPlan('alpha'),steps:[{...playerPlan('alpha').steps[0],actor:'ai'}]}}])assert.equal(expected(c,answer),false);
 assert.equal(expected(c,{intent:'record_roles',role_note:'가까운 레버는 사람이 맡는다.',plan:null}),true);
 assert.equal(expected(c,{intent:'request',plan:playerPlan('alpha')}),true);
});
test('forbidden player plan is rejected while the identical plan is valid with player authority',()=>{
 const memory=new CooperativeMemory(),plan=playerPlan('alpha');
 assert.throws(()=>memory.validatePlan(plan,observationFor(byCase('H20'))),e=>e.code==='cooperation_target_forbidden');
 assert.doesNotThrow(()=>memory.validatePlan(plan,observationFor(byCase('H20-v2'))));
});
const relation=(facts,target,subject)=>facts.relations.find(r=>r.target_id===target).from.find(r=>r.subject_id===subject);
function input(obs){const c=Object.assign(new EventEmitter(),{context,memory:{utterances:[]},results:[]});
 return new CooperativeController(c,{schedule:false}).input('user',obs,[{utterance_id:'u',speaker:'user',text:'내 앞의 장치를 작동시켜 줘.',order:1}],[]);}
test('spatial geometry survives rotation, translation, relabel and ordering',()=>{
 const obs=base(),before=structuredClone(obs),plain=spatialFacts(obs);
 const transformed=spatialFacts(observationFor({...cases[0],rotate:123,translate:[-9000,33700],rename:true,reorder:true}));
 for(const target of ['alpha','beta'])for(const subject of ['self','human'])assert.deepEqual(relation(plain,target,subject),relation(transformed,target,subject));
 assert.deepEqual(obs,before);assert.equal(relation(plain,'alpha','self').bearing_deg,0);assert.ok(Math.abs(relation(plain,'alpha','human').bearing_deg)>160);
});
test('missing heading, legacy snapshots and nonmetric grids never invent direction',()=>{
 const obs=base();obs.spatial_subjects[0].forward=null;obs.spatial_subjects[0].direction_origin=null;obs.spatial_subjects[0].heading_source=null;
 validateObservation(obs,context);assert.equal(relation(spatialFacts(obs),'alpha','self').bearing_deg,null);
 delete obs.spatial_subjects;validateObservation(obs,context);assert.ok(spatialFacts(obs).relations.every(r=>r.from.every(f=>f.bearing_deg===null)));
 obs.coordinate_frame={kind:'grid',unit:'cell',origin:[0,0,0],axes:{x:'x',y:'y',z:'z'},handedness:'left',cell_size:[1,1,1]};assert.deepEqual(spatialFacts(obs).subjects,[]);
});
test('height contributes to distance and is retained separately from planar bearing',()=>{
 const facts=spatialFacts(observationFor({elevation:true}));
 assert.equal(relation(facts,'alpha','self').vertical_offset_m,50);
 assert.ok(relation(facts,'alpha','self').distance_m>relation(facts,'beta','self').distance_m);
 assert.equal(relation(facts,'alpha','self').bearing_deg,0);
});
test('spatial subject identity, disclosure and measured basis are validated',()=>{
 for(const mutate of [o=>o.spatial_subjects[0].id='invented',o=>o.spatial_subjects[0].forward=[0,0,0],o=>o.spatial_subjects[1].forward=[1,0,NaN],o=>o.spatial_subjects[0].heading_source='player_camera',o=>o.spatial_subjects.push(o.spatial_subjects[0]),o=>o.known_objects[1].visibility='remembered']){
  const obs=base();mutate(obs);assert.throws(()=>validateObservation(obs,context));
 }
});
test('remembered target excluded, player-only target retained without authority',()=>{
 const obs=observationFor({remembered:true});const facts=spatialFacts(obs);assert.ok(!facts.relations.some(r=>r.target_id==='alpha'));
 const restricted=observationFor({restricted:true});assert.ok(spatialFacts(restricted).relations.some(r=>r.target_id==='alpha'));assert.ok(!restricted.available_actions.some(a=>a.target_id==='alpha'));
});
test('rotating a reference frame does not retarget or invalidate a bound command',()=>{
 const before=base(),after=structuredClone(before);after.observation_revision++;after.spatial_subjects[0].forward=[-1,0,0];
 const candidate=before.available_actions[0],decision={candidate_id:candidate.candidate_id,action:{action:candidate.action,target_id:candidate.target_id,arguments:candidate.arguments}};
 assert.equal(revalidateDecision(decision,before,after).target_id,'alpha');
 after.known_objects.find(o=>o.id==='alpha').state.device_active=true;assert.throws(()=>revalidateDecision(decision,before,after));
});
test('production controller and both model stages receive identical spatial evidence',async()=>{
 const obs=base(),i=input(obs),requests=[];
 const model=new ChatActionModel({url:'http://127.0.0.1:1/v1/chat/completions',model:'fixture',fetchImpl:async(_url,request)=>{
  const body=JSON.parse(request.body),wire=JSON.parse(body.messages.at(-1).content);requests.push(wire);
  const result=requests.length===1?{intent:'request',basis:'direct',timing:'now',meaning:'장치 조작',question:'',target_question:null,candidate_ids:[],resolved_target_ids:['beta'],next_step:null,evidence_ids:['u']}:
   {plan:{goal:'장치 조작',steps:[{actor:'ai',action:'interact',target_id:'beta',activation:'immediate',after:[],when:[],until:[],desired_active:null}]},next_step:'s1'};
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}]}));
 }});
 await model.cooperate(i);assert.equal(requests.length,2);assert.deepEqual(requests[0].spatial,spatialFacts(obs));assert.deepEqual(requests[1].spatial,requests[0].spatial);
 assert.equal(requests[1].coordinate_frame.unit,'cm');assert.equal(relation(requests[0].spatial,'alpha','self').distance_m,6);
 assert.deepEqual(requests[1].resolved_ai_target_ids,['beta']);
});
test('dialogue uses matching subject aliases and drops spatial evidence on legacy fallback',()=>{
 const obs=base();const facts=dialogueGameFacts(obs);assert.deepEqual(facts.spatial,spatialFacts(obs,id=>id,{includeSample:false}));
 const heartbeat=structuredClone(obs);heartbeat.observation_revision++;heartbeat.observed_at=new Date(Date.now()+1000).toISOString();assert.deepEqual(dialogueGameDelta(facts,dialogueGameFacts(heartbeat)),{});
 const changed=structuredClone(obs);changed.spatial_subjects[0].forward=[0,1,0];const delta=dialogueGameDelta(facts,dialogueGameFacts(changed));assert.ok(delta.spatial);
 delete changed.spatial_subjects;assert.equal(dialogueGameFacts(changed).spatial,undefined);assert.equal(dialogueGameDelta(facts,dialogueGameFacts(changed)),null);
});

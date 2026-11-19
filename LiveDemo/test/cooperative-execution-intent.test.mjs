import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let n=0;n<600;n++){if(f())return;await pause(5);}assert.fail('execution intent test deadline');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const step={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const info=i=>({...base,evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'retain',question_disposition:'retain'});
const request=i=>({...base,intent:'request',basis:'direct',plan:{goal:'inspect courtyard exit',steps:[step]},evidence_ids:[i.user_turns.at(-1).utterance_id],next_step:'s1'});
function setup(t,decide,env={}){
 const context={session_id:'execution-intent',map_instance_id:'courtyard',observer_id:'partner'},world=new MockWorld(),inputs=[],events=[];
 let mutate=()=>{};
 world.getObservation=async()=>{const o=mockObservation(context);o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];
  o.known_objects.find(x=>x.id==='fixture_exit').view_context={player_distance_m:20,player_right_m:-5,player_forward_m:19};mutate(o);return o;};
 const c=new Coordinator({context,observationProvider:{getObservation:world.getObservation,subscribe:()=>()=>{}},actionExecutor:world,
 actionModel:{cooperate:async(i,o)=>{inputs.push(i);return decide(i,o);}},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',...env}),onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>c.close());return {c,world,inputs,events,setMutation:fn=>mutate=fn};
}
function say(c,text){const e=c.memory.add({speaker:'assistant',text,status:'confirmed'});c.cooperation.assistant(e);return e;}

for(const change of ['view','position','state','affordance'])test(`bound target provisional validity distinguishes ${change}`,async t=>{
 let finish;const f=setup(t,i=>!finish?new Promise(r=>finish=()=>r(request(i))):info(i));
 f.c.submit({command_id:'go',text:'Approach the courtyard exit'});await until(()=>finish);
 f.c.holdVoiceInput('new');finish();await until(()=>f.c.cooperation.provisional);
 f.setMutation(o=>{const target=o.known_objects.find(x=>x.id==='fixture_exit');
  if(change==='view')target.view_context={player_distance_m:18,player_right_m:18,player_forward_m:0.5};
  if(change==='position')target.position[0]+=100;
  if(change==='state')target.state.open=true;
  if(change==='affordance')o.available_actions=o.available_actions.filter(a=>a.target_id!=='fixture_exit');});
 f.c.releaseVoiceInput('new');
 await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,change==='view'?1:0);
 assert.equal(f.events.some(e=>e.event==='cooperation.provisional_resumed'),change==='view');
 if(change!=='view')assert.ok(f.events.some(e=>e.event==='cooperation.provisional_discarded'&&e.data.reason==='public_or_execution_changed'));
});
test('unresolved spatial question keeps view evidence in validity',async t=>{
 let finish;const f=setup(t,i=>!finish?new Promise(r=>finish=()=>r({...base,intent:'ask',basis:'ambiguous_reference',question:'Which side?',candidate_ids:['fixture_exit'],evidence_ids:[i.user_turns[0].utterance_id]})):info(i));
 f.c.submit({command_id:'ask',text:'Go to the one on my left'});await until(()=>finish);f.c.holdVoiceInput('new');finish();await until(()=>f.c.cooperation.provisional);
 f.setMutation(o=>{o.known_objects.find(x=>x.id==='fixture_exit').view_context.player_right_m=5;});f.c.releaseVoiceInput('new');
 await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
 assert.ok(f.events.some(e=>e.event==='cooperation.provisional_discarded'&&e.data.reason==='public_or_execution_changed'));
});

for(const source of ['user','assistant'])test(`new user input between ${source} meaning and plan yields the second call`,async t=>{
 let finish,planned=0;const f=setup(t,async(i,o)=>{
  if(!finish){await new Promise(r=>finish=r);if(!await o.beforePlan())return null;planned++;}
  return i.trigger==='user'?request(i):{...base,basis:'none'};
 });
 if(source==='user')f.c.submit({command_id:'old',text:'Inspect the area'});
 else {say(f.c,'Shall I inspect the area?');f.c.cooperation.kick();}
 await until(()=>finish);f.c.submit({command_id:'latest',text:'Approach the courtyard exit instead'});finish();
 await until(()=>f.world.executions.length===1);assert.equal(planned,0);
 assert.ok(f.events.some(e=>['cooperation.plan_yielded','cooperation.assistant_yielded'].includes(e.event)));
 assert.equal(f.inputs[1].user_turns.at(-1).text,'Approach the courtyard exit instead');
});

test('slow model request is held with original text; later real input uses the next settled slot',async t=>{
 let started=false,active=0,peak=0;
 const f=setup(t,async(i,o)=>{active++;peak=Math.max(peak,active);try{
  if(!started){started=true;return await new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(Object.assign(new Error('test cancelled'),{remoteWorkUnconfirmed:false})),{once:true}));}
  return {...request(i),question_disposition:'supersede'};
 }finally{active--;}},{COORD_COOPERATIVE_MODEL_TIMEOUT_MS:'80'});
 f.c.submit({command_id:'old',text:'Go to the earlier destination'});await until(()=>started);
 f.c.submit({command_id:'new',text:'Actually approach the courtyard exit'});
 await until(()=>f.world.executions.length===1);
 assert.equal(peak,1);assert.ok(f.events.some(e=>e.event==='cooperation.model_wait_held'));
 assert.equal(f.inputs[1].open_question.source_turns[0].text,'Go to the earlier destination');
 assert.equal(f.inputs[1].user_turns.at(-1).text,'Actually approach the courtyard exit');
 assert.equal(f.c.cooperation.openQuestion,null);
});

test('a timed out unsettled adapter cannot release the model slot or execute a late answer',async t=>{
 let finish;const f=setup(t,i=>!finish?new Promise(r=>finish=()=>r(request(i))):info(i),{COORD_COOPERATIVE_MODEL_TIMEOUT_MS:'30'});
 f.c.submit({command_id:'old',text:'Approach exit'});await until(()=>finish&&f.c.cooperation.openQuestion);
 f.c.submit({command_id:'new',text:'Wait please'});await pause(55);
 assert.equal(f.c.modelUnsettled,true);assert.equal(f.inputs.length,1);assert.equal(f.world.executions.length,0);
 finish();await until(()=>f.inputs.length===2&&!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
});

const objective=i=>({...base,intent:'objective',basis:'direct',objective_goal:'Inspect the courtyard together without operating equipment',evidence_ids:[i.user_turns.at(-1).utterance_id]});
const commitment=i=>({...base,intent:'propose',basis:'none',plan:{goal:'Approach the courtyard exit',steps:[step]},
 evidence_ids:[i.assistant_turns[0].utterance_id],self_committed:true,objective_id:i.delegated_objective?.id??null});
async function delegate(f){f.c.submit({command_id:'goal',text:'Let us inspect the courtyard together. Do not operate equipment.'});await until(()=>f.c.cooperation.objective?.state==='available'&&!f.c.cooperation.busy);}

test('delegated future intent uses original user task and dispatches exactly once',async t=>{
 const f=setup(t,i=>i.trigger==='user'?objective(i):i.trigger==='assistant'?commitment(i):{...base,basis:'none'});
 await delegate(f);assert.equal(f.world.executions.length,0);
 const e=say(f.c,'I will approach the courtyard exit now.');f.c.cooperation.kick();await until(()=>f.world.executions.length===1);
 const d=f.c.cooperation.objective,a=f.c.cooperation.memory.agreement;
 assert.equal(d.state,'consumed');assert.equal(a.delegated_objective_id,d.id);assert.equal(a.accepted_by[0].speaker,'user');
 assert.equal(a.provenance[0].utterance_id,e.utterance_id);assert.equal(f.c.task.command_id,'goal');
 say(f.c,'I will approach the courtyard exit now.');f.c.cooperation.kick();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,1);
});

for(const kind of ['no_objective','question','past','different_goal','expired','conditional','two_steps','hold','player_action','unavailable','role_conflict','scope'])
test(`assistant commitment cannot grant execution: ${kind}`,async t=>{
 const f=setup(t,i=>{
  if(i.trigger==='user')return objective(i);if(i.trigger!=='assistant')return {...base,basis:'none'};
  const a=commitment(i);
  if(kind==='question')a.self_committed=false;
  if(kind==='past')return {...base,basis:'none',self_committed:false,objective_id:null};
  if(kind==='different_goal')a.objective_id=null;
  if(kind==='conditional')a.plan.steps=[{...step,activation:'user_signal'}];
  if(kind==='two_steps')a.plan.steps=[step,{...step,key:'s2'}];
  if(kind==='hold')a.plan.steps=[{...step,action:'hold_plate',target_id:'fixture_plate'}];
  if(kind==='player_action')a.plan.steps=[{...step,actor:'player'}];
  return a;
 });
 if(kind!=='no_objective')await delegate(f);else await f.c.cooperation.observe();
 if(kind==='expired')f.c.cooperation.objective.expires_at=Date.now()-1;
 if(kind==='role_conflict')f.c.cooperation.memory.recordRoleNote('Player handles the courtyard exit',f.c.cooperation.objective.source_turns,await f.c.cooperation.observe());
 if(kind==='scope')f.setMutation(o=>o.agent_context={agent_id:'observer',observation_session:'new',active_scope_ids:['new-area'],experience_sequence:0,recent_experiences:[],entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0});
 if(kind==='unavailable')f.setMutation(o=>o.available_actions=o.available_actions.filter(a=>a.target_id!=='fixture_exit'));
 const e=say(f.c,'I will approach the courtyard exit now.');f.c.cooperation.kick();
 await until(()=>f.c.cooperation.processedAssistants.has(e.utterance_id)&&!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);
});

for(const followup of ['information','cancel','new_request','failed_input'])test(`input arriving during commitment compilation: ${followup}`,async t=>{
 let finish;const f=setup(t,i=>{
  if(i.trigger==='assistant'&&!finish)return new Promise(r=>finish=()=>r(commitment(i)));
  if(i.trigger!=='user')return {...base,basis:'none'};
  if(!f.c.cooperation.objective)return objective(i);
  if(followup==='cancel')return {...base,intent:'cancel',basis:'direct',evidence_ids:[i.user_turns.at(-1).utterance_id]};
  if(followup==='new_request')return request(i);
  return info(i);
 });
 await delegate(f);say(f.c,'I will approach the courtyard exit.');f.c.cooperation.kick();await until(()=>finish);
 if(followup==='failed_input'){
  f.c.holdVoiceInput('failed');f.c.cooperation.holdFailedInput({id:'failed',reason:'empty'});f.c.releaseVoiceInput('failed');
 }else f.c.submit({command_id:'followup',text:followup});
 finish();await until(()=>!f.c.cooperation.busy&&!f.c.cooperation.users.length);
 if(followup==='information'||followup==='new_request')await until(()=>f.world.executions.length===1);
 else assert.equal(f.world.executions.length,0);
 assert.equal(f.c.cooperation.objective.state,followup==='information'?'consumed':'revoked');
 if(followup==='new_request')assert.equal(f.c.task.command_id,'followup');
 if(followup==='failed_input')assert.equal(f.c.cooperation.openQuestion.source_turns[0].text,'Let us inspect the courtyard together. Do not operate equipment.');
});

test('a revised assistant transcript cannot execute the earlier commitment',async t=>{
 let finish;const f=setup(t,i=>i.trigger==='user'?objective(i):!finish?new Promise(r=>finish=()=>r(commitment(i))):{...base,basis:'none'});
 await delegate(f);const e=say(f.c,'I will approach the courtyard exit');f.c.cooperation.kick();await until(()=>finish);
 e.text+=' after you give the signal.';f.c.cooperation.assistant(e);finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);assert.ok(f.events.some(e=>e.event==='cooperation.stale_proposal'&&e.data.reason==='transcript_revision'));
});

test('input failure preserves the delegated goal even after dialogue window eviction',async t=>{
 const f=setup(t,i=>objective(i));await delegate(f);const original=f.c.cooperation.objective.source_turns;
 f.c.memory.utterances.length=0;f.c.holdVoiceInput('failed');
 f.c.cooperation.holdFailedInput({id:'failed',reason:'empty'});
 assert.deepEqual(f.c.cooperation.openQuestion.source_turns,original);
 assert.equal(f.c.cooperation.objective.state,'revoked');assert.equal(f.world.executions.length,0);
});

test('delegated objective exposes executable candidates, never merely observed objects',async t=>{
 const f=setup(t,i=>objective(i));await delegate(f);
 let d=f.c.cooperation.objectiveInput();
 assert.deepEqual(d.candidates.map(a=>[a.action,a.target_id]),[['move_to','fixture_exit']]);
 f.setMutation(o=>o.available_actions=o.available_actions.filter(a=>a.target_id!=='fixture_exit'));
 await f.c.cooperation.observe();d=f.c.cooperation.objectiveInput();assert.deepEqual(d.candidates,[]);
 assert.ok(f.c.cooperation.lastObservation.known_objects.some(o=>o.id==='fixture_exit'));
});

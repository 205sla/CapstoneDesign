import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
import {cooperativeDecision} from '../src/coordinator/cooperative-model.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<500;i++){if(fn())return;await pause(5);}assert.fail('grounding timeout');}
const keep={intent:'keep',basis:'none',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const move={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
function setup(t,decide){
 const context={session_id:'grounding',map_instance_id:'garden',observer_id:'partner'},world=new MockWorld(),inputs=[],events=[],sent=[];
 let open=false;
 const c=new Coordinator({context,config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),
  observationProvider:{getObservation:async()=>{const o=mockObservation(context);o.known_objects[1].state.open=open;
   o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];return o;},subscribe:()=>()=>{}},
  actionExecutor:world,actionModel:{cooperate:async(i,o)=>{inputs.push(i);return decide(i,o);}},onDiagnostic:(event,data)=>events.push({event,data})});
 const d=new GameDialogueAdapter({coordinator:c,config:c.config,send:e=>sent.push(e)});
 t.after(()=>{d.dispose();c.close();});return {c,d,world,inputs,events,sent,open:()=>open=true};
}
const say=(f,text)=>{const t=f.c.memory.add({speaker:'assistant',text,status:'confirmed'});f.c.cooperation.assistant(t);return t;};
const proposal=i=>({...keep,intent:'propose',plan:{goal:i.assistant_turns[0].text,steps:[move]},evidence_ids:[i.assistant_turns[0].utterance_id]});

test('latest stable offer is interpreted before twelve old comments; older audit does not replace it',async t=>{
 const f=setup(t,i=>i.trigger==='assistant'?proposal(i):keep);f.c.holdVoiceInput('fixture');
 for(let n=0;n<12;n++)say(f,`Observation ${n}`);const latest=say(f,'Shall I approach the garden gate?');f.c.releaseVoiceInput('fixture');
 await until(()=>!f.c.cooperation.busy&&f.c.cooperation.processedAssistants.size===13);
 assert.equal(f.inputs[0].assistant_turns[0].utterance_id,latest.utterance_id);
 assert.equal(f.inputs[0].audit_turns.length,3);assert.equal(f.inputs.length,4);
 assert.ok(f.inputs.slice(1).every(i=>i.audit_only));
 assert.equal(f.c.cooperation.memory.proposal.goal,latest.text);assert.equal(f.world.executions.length,0);
});
test('auditing an earlier offer leaves its raw provenance available to a later user acceptance',async t=>{
 const f=setup(t,i=>({...keep,basis:i.trigger==='user'?'information':'none',evidence_ids:i.user_turns.map(t=>t.utterance_id)}));
 f.c.holdVoiceInput('fixture');const offered=say(f,'Shall I approach the gate?');say(f,'The lamps are on.');f.c.releaseVoiceInput('fixture');
 await until(()=>!f.c.cooperation.busy&&f.c.cooperation.processedAssistants.size===2);
 f.c.submit({command_id:'answer',text:'Yes, approach the gate you offered.'});await until(()=>f.inputs.some(i=>i.trigger==='user'));
 const i=f.inputs.find(i=>i.trigger==='user');assert.ok(i.pending_offers.some(t=>t.utterance_id===offered.utterance_id));
 assert.equal(f.world.executions.length,0);
});
test('a batch audits each turn against its own captured world and emits one correction',async t=>{
 const f=setup(t,i=>({...keep,physical_claims:[],role_claims:[],state_claims:[...i.assistant_turns,...i.audit_turns].map(t=>({utterance_id:t.utterance_id,kind:'state',target_id:'fixture_exit',key:'open',equals:true}))}));
 await f.c.cooperation.observe();f.c.holdVoiceInput('fixture');const old=say(f,'The gate is open.');
 f.open();await f.c.cooperation.observe();const latest=say(f,'The gate has now opened.');f.c.releaseVoiceInput('fixture');
 await until(()=>!f.c.cooperation.busy&&f.c.cooperation.auditedAssistants.size===2);
 const claims=f.events.filter(e=>e.event==='speech.public_claim');
 assert.equal(claims.find(e=>e.data.claim.utterance_id===old.utterance_id).data.verdict,'contradicts');
 assert.equal(claims.find(e=>e.data.claim.utterance_id===latest.utterance_id).data.verdict,'consistent');
 assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,1);
});
test('unknown role and equivalent boolean are logged without a false spoken correction',async t=>{
 const f=setup(t,i=>({...keep,role_claims:[{utterance_id:i.assistant_turns[0].utterance_id,actor:'ai',action:'interact',target_id:null}],
  state_claims:[{utterance_id:i.assistant_turns[0].utterance_id,kind:'state',target_id:'fixture_exit',key:'open',equals:'False'}]}));
 await f.c.cooperation.observe();say(f,'The gate is closed; I could take a device.');f.c.cooperation.kick();
 await until(()=>!f.c.cooperation.busy&&f.c.cooperation.auditedAssistants.size===1);
 assert.deepEqual(f.events.filter(e=>e.event==='speech.public_claim').map(e=>e.data.verdict),['unverifiable','consistent']);
 assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,0);
});
test('two contradictory facts in one assessment produce one commentary and both quiet facts',async t=>{
 const f=setup(t,i=>({...keep,state_claims:['open','locked'].map(key=>({utterance_id:i.assistant_turns[0].utterance_id,kind:'state',target_id:'fixture_exit',key,equals:true}))}));
 await f.c.cooperation.observe();const e=say(f,'The gate is open and locked.');
 f.c.cooperation.assistants.get(e.utterance_id).public_at_speech.find(o=>o.id==='fixture_exit').state.locked=false;
 f.c.cooperation.assistants.get(e.utterance_id).public_at_last_delta.find(o=>o.id==='fixture_exit').state.locked=false;
 f.c.cooperation.kick();await until(()=>!f.c.cooperation.busy&&f.c.cooperation.auditedAssistants.size===1);
 assert.equal(f.events.filter(e=>e.event==='speech.public_claim'&&e.data.verdict==='contradicts').length,2);
 assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,1);
 assert.equal(f.sent.filter(e=>e.content?.startsWith('companion_correction ')).length,2);
});
test('old statements cannot create a fresh proposal after their speech lifetime',async t=>{
 const f=setup(t,i=>proposal(i));const old=say(f,'I will approach the gate.');
 f.c.cooperation.assistants.get(old.utterance_id).received_at-=31000;f.c.cooperation.kick();
 await until(()=>!f.c.cooperation.busy&&f.c.cooperation.processedAssistants.has(old.utterance_id));
 assert.equal(f.inputs[0].audit_only,true);assert.equal(f.c.cooperation.memory.proposal,null);assert.equal(f.world.executions.length,0);
});
test('clarifying again retains the original absolute question lifetime',async t=>{
 const f=setup(t,()=>keep);await f.c.cooperation.observe();
 const task={command_id:'question',utterance_ids:[],question:'Which device?',candidate_ids:['fixture_exit']};
 f.c.cooperation.rememberClarification(task);const original=f.c.cooperation.openQuestion.createdAt-=12000;
 f.c.cooperation.rememberClarification({...task,question:'Which colour?'});
 assert.equal(f.c.cooperation.openQuestion.createdAt,original);assert.equal(f.c.cooperation.openQuestion.attempts,2);
 assert.equal(f.c.cooperation.questionInput().candidate_domain,'previous_interpretation_not_user_constraint');
});

test('a later assistant revision prevents an earlier in-flight commitment from executing',async t=>{
 let finish;const f=setup(t,i=>{
  if(i.trigger==='user')return {...keep,intent:'objective',basis:'direct',objective_goal:'Explore without operating devices',evidence_ids:[i.user_turns[0].utterance_id]};
  if(!finish)return new Promise(r=>finish=()=>r({...proposal(i),self_committed:true,objective_id:i.delegated_objective.id}));
  return keep;
 });
 f.c.submit({command_id:'goal',text:'Explore the area. You may choose where to approach, but operate nothing.'});
 await until(()=>f.c.cooperation.objective?.state==='available'&&!f.c.cooperation.busy);
 say(f,'I will approach the garden gate.');f.c.cooperation.kick();await until(()=>finish);
 say(f,'Actually, I will stay here until we decide.');finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);
 assert.ok(f.events.some(e=>e.event==='cooperation.delegation_rejected'&&e.data.code==='cooperation_delegation_speech_superseded'));
});

test('latest real user correction can replace a candidate premise, while retaining original request evidence',async t=>{
 const f=setup(t,i=>i.open_question?{...keep,intent:'revise',basis:'direct',plan:{goal:'Approach exit instead',steps:[move]},
   evidence_ids:[i.user_turns.at(-1).utterance_id],question_disposition:'supersede',next_step:'s1'}:
  {...keep,intent:'ask',basis:'ambiguous_reference',question:'Which plate?',candidate_ids:['fixture_plate'],evidence_ids:[i.user_turns[0].utterance_id]});
 f.c.submit({command_id:'original',text:'Approach the nearer object.'});await until(()=>f.c.cooperation.openQuestion&&!f.c.cooperation.busy);
 f.c.submit({command_id:'correction',text:'Not the plate; approach the garden exit.'});await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs[1].open_question.source_turns[0].text,'Approach the nearer object.');
 assert.equal(f.c.cooperation.openQuestion,null);assert.ok(f.events.some(e=>e.event==='cooperation.clarification_premise_revised'));
});

function modelFixture(responses){const calls=[];return {calls,model:{model:'fixture',backend:'local',reasoningEffort:null,cooperativeMaxTokens:1400,diagnose:()=>{},
 fetch:async(_url,opts)=>{calls.push(JSON.parse(opts.body));return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(responses.shift())}}]}),{status:200,headers:{'content-type':'application/json'}});},
 url:'http://127.0.0.1:1/v1/chat/completions',timeoutMs:1000}};}
test('user referent binding rejects a plan that silently changes targets',async()=>{
 const u={utterance_id:'u',speaker:'user',text:'Approach gate',order:1};
 const input={trigger:'user',reference_tracking:true,identity:{},ledger:{},dialogue:[u],user_turns:[u],assistant_turns:[],invalidated:[],recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
  observation:{objects:['gate','other'].map(id=>({id,label:id,kind:'waypoint',state:{},position:[0,0,0]})),affordances:[]}};
 const frame={intent:'request',basis:'direct',meaning:'Approach gate',timing:'now',evidence_ids:['u'],question:'',next_step:null,resolved_target_ids:['gate']};
 const {key,...unkeyed}=move;
 const f=modelFixture([frame,{plan:{goal:'Approach',steps:[{...unkeyed,target_id:'other'}]},next_step:'s1'}]);
 await assert.rejects(()=>cooperativeDecision(f.model,input,{}),e=>e.code==='cooperation_referent_changed');
 assert.deepEqual(JSON.parse(f.calls[1].messages[1].content).resolved_ai_target_ids,['gate']);
});

test('a reply in progress cannot reinterpret its own preceding user turn',async t=>{
 const f=setup(t,()=>keep);const earlier=say(f,'Shall I walk to the arch?');
 f.c.holdVoiceInput('spoken');
 const user=f.c.memory.add({speaker:'user',text:'Please do.',status:'confirmed'});
 f.c.cooperation.bindVoice('spoken',user);
 const later=say(f,'Already there.');
 const input=f.c.cooperation.input('user',await f.c.cooperation.observe(),[f.c.cooperation.receipt(user)],[]);
 assert.ok(input.dialogue.some(u=>u.utterance_id===earlier.utterance_id));
 assert.ok(!input.dialogue.some(u=>u.utterance_id===later.utterance_id));
 assert.deepEqual(input.pending_offers.map(u=>u.utterance_id),[earlier.utterance_id]);
});

test('one question owns the speaking turn across notifications, but fresh microphone input reopens spatial updates',async t=>{
 const f=setup(t,()=>keep);f.d.useCompletedTranscription();await f.c.cooperation.observe();
 const context=f.d.gameContext,scope=1;
 Object.assign(context,{status:'accepted',fingerprint:'scene',latest:{fingerprint:'scene'},committedScope:scope});
 assert.equal(context.spatial.canPublish(scope),true);
 const task={command_id:'question',utterance_ids:[],question:'어느 출구야?',candidate_ids:['fixture_exit']};
 f.c.cooperation.rememberClarification(task);
 const event={...task,state:'asking'};f.c.emit('request_update',event);f.d.askOnce(event);f.c.emit('request_update',event);
 assert.equal(f.sent.filter(m=>m.type==='session.commentary.append').length,1);
 assert.equal(f.d.awaitedReplyId,task.question_id);
 assert.equal(context.spatial.canPublish(scope),false);
 const fact=f.sent.find(m=>m.content?.startsWith('companion_request '));
 assert.equal(JSON.parse(fact.content.slice('companion_request '.length)).turn_owner,'player');
 f.d.transcriptionStarted({id:'reply'});assert.equal(f.d.awaitedReplyId,null);
 assert.equal(context.spatial.canPublish(scope),true);
 f.c.cooperation.clearQuestion('answer');f.d.askOnce(event);
 assert.equal(f.sent.filter(m=>m.type==='session.commentary.append').length,1);
});

test('target clarification compares only executable options and the requested history exclusion',async()=>{
 const u={utterance_id:'u',speaker:'user',text:'아까 누른 거 말고 네가 누를 수 있는 것.',order:1};
 const ids=['east','west','used','human'];
 const input={trigger:'user',question_tracking:true,reference_tracking:true,execution_intent_tracking:true,identity:{},ledger:{},dialogue:[u],user_turns:[u],assistant_turns:[],invalidated:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
  recent_results:[{status:'completed',action:{action:'interact',target_id:'used'},result:{confirmed:true,interaction_applied:true}}],
  observation:{objects:ids.map(id=>({id,label:id,kind:'button',state:{},position:[0,0,0]})),affordances:ids.flatMap(id=>id==='human'?[{action:'move_to',target_id:id}]:[{action:'interact',target_id:id}])}};
 const frame={intent:'ask',basis:'ambiguous_reference',meaning:'남은 버튼 구별',timing:'none',evidence_ids:['u'],question:'누가 어떤 걸 누를까?',next_step:null,candidate_ids:ids,resolved_target_ids:[],
  target_question:{action:'interact',exclude_my_recent_interactions:true,options:ids.map(id=>({id,description:id}))}};
 const f=modelFixture([frame]);const answer=await cooperativeDecision(f.model,input,{});
 assert.deepEqual(answer.candidate_ids,['east','west']);assert.equal(answer.plan,null);
 assert.match(answer.question,/east.*west/);assert.doesNotMatch(answer.question,/used|human/);
 const wire=JSON.parse(f.calls[0].messages[1].content);
 assert.deepEqual(wire.public_targets.filter(o=>o.previously_interacted_by_ai).map(o=>o.id),['used']);
});

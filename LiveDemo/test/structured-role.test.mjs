import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext,validateRoleIntent,roleCandidates,chooseScoredCandidate} from '../src/coordinator/structured-role.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let n=0;n<350;n++){if(fn())return;await pause(10);}assert.fail('role test timeout');}
const config=coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'});
function fixture(t,{seed=17,score=null}={}){
 const identity={session_id:'role-test',map_instance_id:`room-${seed}`,observer_id:'agent'},world=new MockWorld();let latched=false,open=false,move=true;
 const ids={plate:`pad-${seed*13}`,player:`human-${seed*7}`,door:`gate-${seed*3}`};
 let c;const observe=async()=>{
   const o=mockObservation(identity);const plate=o.known_objects[0];plate.id=ids.plate;plate.label='유지 장치';plate.state={kind:'plate',interaction_actor:'ai'};
   o.known_objects[1].id=ids.door;o.known_objects[1].state={open,latched};
   o.known_objects.push({...structuredClone(plate),id:ids.player,label:'사람',kind:'character',state:{role:'player',kind:'character'}});
   o.available_actions[0]={...o.available_actions[0],target_id:ids.plate,depends_on:[ids.plate],arguments:{until:'cancelled'}};
   o.available_actions[1]={...o.available_actions[1],target_id:ids.player,depends_on:[ids.player]};
   if(!move)o.available_actions.splice(1,1);
   o.execution_idle=!c?.operation||['completed','failed','cancelled'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];
   return o;
 };
 const calls=[];const model={cooperate:()=>assert.fail('action model must not interpret language'),scoreRoleCandidates:async(input)=>{
   calls.push(input);return score?score(input):{scores:input.candidates.map(c=>({candidate_id:c.candidate_id,suitable:true,suitability:95}))};
 }};
 c=new Coordinator({context:identity,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,config});
 const sent=[],dialogue=new RealtimeRoleDialogue({coordinator:c,send:e=>sent.push(e)});
 t.after(()=>{dialogue.dispose();c.close();});
 const context=async turn=>({...roleContext(await observe(),c.cooperation.snapshot()),context_id:`context-${turn}`,turn_id:turn});
 const role=async(turn,extra={})=>{const contextValue=await context(turn);return {context:contextValue,role:{turn_id:turn,context_id:contextValue.context_id,intent:'assign',goal:'maintain_contact',target_ids:[ids.plate],activation:'immediate',release_on:[contextValue.condition_catalog.find(p=>p.condition.target_id===ids.door&&p.condition.key==='latched'&&p.condition.equals===true).id],join_player_id:ids.player,release_current_hold:false,meaning:'유지 후 조건 충족 시 합류',question:'',...extra}};};
 const submit=async(turn,extra)=>{const e=await role(turn,extra),u=c.memory.add({speaker:'user',text:'테스트 원문'});return c.cooperation.submitRole({...e,utterance_ids:[u.utterance_id]});};
 return {c,world,ids,calls,sent,dialogue,role,submit,observe,open:()=>{open=true;c.cooperation.changed();},latch:()=>{latched=true;c.cooperation.changed();},move:value=>{move=value;c.cooperation.changed();}};
}
for(const seed of [17,23])test(`separated roles seed ${seed}: local selection, temporary open holds, physical release then one join`,async t=>{
 const f=fixture(t,{seed});f.world.cancel=async command=>{f.world.cancellations.push(command);};
 await f.submit('first');await until(()=>f.world.executions.length===1);f.world.advance('holding');
 assert.equal(f.calls.length,1);assert.deepEqual(Object.keys(f.calls[0]).sort(),['candidates','role']);
 f.open();await pause(seed===17?120:250);assert.equal(f.world.cancellations.length,0);
 await f.submit('question',{intent:'keep',goal:'none',target_ids:[],release_on:[],join_player_id:null,meaning:'현황 질문'});
 await until(()=>f.c.admission.state==='unchanged');assert.equal(f.calls.length,1);
 f.move(false);f.latch();await until(()=>f.world.cancellations.length===1);assert.equal(f.world.executions.length,1);
 f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'physical release'});await pause(120);assert.equal(f.world.executions.length,1);
 f.move(true);await until(()=>f.world.executions.length===2);assert.equal(f.world.command.action.target_id,f.ids.player);
 f.world.report('completed',null,{confirmed:true,arrived:true,detail:'physical arrival'});await pause(120);
 assert.equal(f.world.executions.length,2);assert.equal(f.calls.length,1);
});
test('intent boundary rejects unobserved/player-only targets, unknown conditions, non-action payloads and stale IDs',async t=>{
 const f=fixture(t),{role,context}=await f.role('one');
 for(const change of [{target_ids:['hidden']},{release_on:['hidden-condition']},{intent:'keep'},{context_id:'old'},{turn_id:'old'},{join_player_id:'unknown'}])
  assert.throws(()=>validateRoleIntent({...role,...change},context));
 const forbidden=structuredClone(context);forbidden.objects.find(o=>o.id===f.ids.plate).state.interaction_actor='player';
 assert.throws(()=>validateRoleIntent(role,forbidden),{code:'dialogue_target_forbidden'});
 assert.equal(f.world.executions.length,0);
});
test('candidate score cannot manufacture unavailable candidates and suitability is distinct from code utility',()=>{
 const candidates=[{candidate_id:'a',utility:0},{candidate_id:'b',utility:1}];
 assert.equal(chooseScoredCandidate(candidates,[{candidate_id:'a',suitable:true,suitability:90},{candidate_id:'b',suitable:true,suitability:88}]).selected,'b');
 assert.equal(chooseScoredCandidate(candidates,[{candidate_id:'a',suitable:true,suitability:90},{candidate_id:'b',suitable:false,suitability:100}]).selected,'a');
 for(const scores of [[{candidate_id:'a',suitable:true,suitability:90}],[{candidate_id:'a',suitable:true,suitability:90},{candidate_id:'a',suitable:true,suitability:100}],[{candidate_id:'a',suitable:true,suitability:90},{candidate_id:'outside',suitable:true,suitability:100}]])assert.throws(()=>chooseScoredCandidate(candidates,scores));
});
test('defer from action AI asks without execution or a room-plan fallback',async t=>{
 const f=fixture(t,{score:i=>({scores:i.candidates.map(c=>({candidate_id:c.candidate_id,suitable:false,suitability:0}))})});
 await f.submit('defer');await until(()=>f.c.admission.state==='asking');assert.equal(f.world.executions.length,0);
});
test('late action scores after explicit cancellation cannot execute',async t=>{
 let finish;const f=fixture(t,{score:i=>new Promise(r=>{finish=()=>r({scores:i.candidates.map(c=>({candidate_id:c.candidate_id,suitable:true,suitability:100}))});})});
 await f.submit('slow');await until(()=>finish);f.c.cancel();finish();await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
});
test('same semantic turn is single-use',async t=>{
 const f=fixture(t);await f.submit('duplicate');assert.rejects(f.submit('duplicate'),{code:'dialogue_turn_already_consumed'});await until(()=>f.world.executions.length===1);assert.equal(f.calls.length,1);
});

test('orphan start signal is repaired by the same dialogue AI before any acknowledgement or execution',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('orphan');await f.dialogue.committed('orphan');f.dialogue.activeResponse=null;
 const e=await f.role('orphan',{intent:'signal',goal:'none',target_ids:[],release_on:[],join_player_id:null});
 e.role.context_id=f.dialogue.turns.get('orphan').context.context_id;
 await f.dialogue.acceptCall({call_id:'invalid-signal',name:'interpret_cooperative_turn',arguments:JSON.stringify(e.role)},'orphan');
 assert.equal(f.dialogue.turns.get('orphan').repair_attempted,true);assert.equal(f.world.executions.length,0);
 assert.equal(f.sent.filter(x=>x.type==='response.create'&&x.response.metadata.kind==='speak').length,0);
 f.dialogue.activeResponse=null;const corrected=await f.role('orphan');corrected.role.context_id=e.role.context_id;
 await f.dialogue.acceptCall({call_id:'corrected-assignment',name:'interpret_cooperative_turn',arguments:JSON.stringify(corrected.role)},'orphan');
 await until(()=>f.world.executions.length===1);assert.equal(f.calls.length,1);
});
test('dialogue audio turn requires a full current tool call, never a transcript/assistant promise',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('audio1');await f.dialogue.committed('audio1');
 assert.ok(f.c.voiceInputs.size);assert.equal(f.world.executions.length,0);
 const turn=f.dialogue.turns.get('audio1'),base=await f.role('audio1');
 const role={...base.role,context_id:turn.context.context_id};
 await f.dialogue.acceptCall({call_id:'call1',name:'interpret_cooperative_turn',arguments:JSON.stringify(role)},'audio1');
 await until(()=>f.world.executions.length===1||f.c.admission?.state==='failed'||f.sent.some(e=>e.item?.type==='function_call_output'&&JSON.parse(e.item.output).status==='rejected'));assert.equal(f.world.executions.length,1,JSON.stringify({admission:f.c.admission,sent:f.sent.filter(e=>e.item?.type==='function_call_output')}));assert.equal(f.c.voiceInputs.size,0);
 await f.dialogue.acceptCall({call_id:'call1',name:'interpret_cooperative_turn',arguments:JSON.stringify(role)},'audio1');
 assert.equal(f.world.executions.length,1);
});
test('a new speech onset invalidates an old tool response without dropping the new input gate',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('old');await f.dialogue.committed('old');
 const turn=f.dialogue.turns.get('old'),base=await f.role('old');
 f.dialogue.speechStarted('new');await f.dialogue.acceptCall({call_id:'old-call',name:'interpret_cooperative_turn',arguments:JSON.stringify({...base.role,context_id:turn.context.context_id})},'old');
 assert.ok(f.c.voiceInputs.has('roles-new'));assert.equal(f.world.executions.length,0);
 await f.dialogue.committed('new');assert.equal(f.dialogue.pendingSpeech.size,0);
});
test('arbitrary scores do not broaden a role target or hold arguments',async t=>{
 const f=fixture(t),o=await f.observe(),{role}=await f.role('scope');
 assert.ok(roleCandidates(role,o).every(c=>c.target_id===f.ids.plate&&c.arguments.until==='cancelled'));
 o.available_actions[0].arguments.until='player_passed';assert.equal(roleCandidates(role,o).length,0);
});
test('deferred start does not act on acknowledgement; signal dispatches once',async t=>{
 const f=fixture(t);await f.submit('wait',{activation:'user_signal'});await until(()=>f.c.admission.state==='unchanged');
 await f.submit('ack',{intent:'keep',goal:'none',target_ids:[],release_on:[],join_player_id:null});await until(()=>f.c.admission.state==='unchanged');
 assert.equal(f.world.executions.length,0);
 await f.submit('signal',{intent:'signal',goal:'none',target_ids:[],release_on:[],join_player_id:null});await until(()=>f.world.executions.length===1);
 assert.equal(f.world.executions.length,1);
});
test('ordinary JSON response is not accepted as a tool call; interpretation request explicitly requires the tool',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('json-only');await f.dialogue.committed('json-only');
 const create=f.sent.find(e=>e.type==='response.create');assert.equal(create.response.tool_choice,'required');assert.equal(create.response.tools[0].name,'interpret_cooperative_turn');
 await f.dialogue.handle({type:'response.done',response:{id:'r1',status:'completed',metadata:{kind:'interpret',turn_id:'json-only'},output:[{type:'message',content:[{type:'output_text',text:'{}'}]}]}});
 assert.equal(f.world.executions.length,0);assert.equal(f.c.voiceInputs.size,0);
});
test('accepting a role acknowledges before local selection finishes without claiming execution',async t=>{
 let finish;const f=fixture(t,{score:i=>new Promise(r=>finish=()=>r({scores:i.candidates.map(c=>({candidate_id:c.candidate_id,suitable:true,suitability:90}))}))});
 f.dialogue.speechStarted('voice');await f.dialogue.committed('voice');f.dialogue.activeResponse=null;
 const turn=f.dialogue.turns.get('voice'),e=await f.role('voice');
 await f.dialogue.acceptCall({call_id:'call-voice',name:'interpret_cooperative_turn',arguments:JSON.stringify({...e.role,context_id:turn.context.context_id})},'voice');
 await until(()=>finish);const speech=f.sent.filter(e=>e.type==='response.create'&&e.response.metadata.kind==='speak');
 assert.equal(speech.length,1);assert.equal(speech[0].response.metadata.purpose,'request_ack');
 assert.equal(f.world.executions.length,0);
 const evidence=JSON.parse(speech[0].response.input[0].content[0].text).notice_to_speak;
 assert.equal(evidence.request_received.intent,'assign');assert.equal(evidence.execution,undefined);
 finish();await until(()=>f.world.executions.length===1);
});
test('ending dialogue preserves confirmed dependent hold; explicit game cancel still releases it',async t=>{
 const f=fixture(t);await f.submit('hold');await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.dialogue.dispose();assert.equal(f.world.cancellations.length,0);assert.equal(f.c.operation.phase,'holding');
 f.c.cancel();await until(()=>f.world.cancellations.length===1);
});
test('only a correlated already-finished response cancellation is nonfatal and cancellation is sent once',t=>{
 const f=fixture(t);f.dialogue.cancelResponse('response-1');f.dialogue.cancelResponse('response-1');
 const cancels=f.sent.filter(e=>e.type==='response.cancel');assert.equal(cancels.length,1);
 assert.equal(f.dialogue.handleProtocolError({error:{code:'response_cancel_not_active',event_id:cancels[0].event_id}}),true);
 assert.equal(f.dialogue.handleProtocolError({error:{code:'response_cancel_not_active',event_id:'unrelated'}}),false);
 assert.equal(f.dialogue.handleProtocolError({error:{code:'invalid_request',event_id:cancels[0].event_id}}),false);
});
test('distance utility uses disclosed agent entity identity and centimeters, never player distance as AI distance',async t=>{
 const f=fixture(t),o=await f.observe(),{role}=await f.role('distance');
 o.agent_context={agent_id:'self-entity'};o.known_objects.push({id:'self-entity',position:[0,0,0],visibility:'visible'});
 assert.equal(roleCandidates(role,o)[0].distance_cm,300);assert.equal(roleCandidates(role,o)[0].utility,0.25);
 o.coordinate_frame.unit='m';assert.equal(roleCandidates(role,o)[0].distance_cm,null);
});
test('inconsistent tool fields can be repaired once without execution or new authority',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('repair');await f.dialogue.committed('repair');f.dialogue.activeResponse=null;
 const turn=f.dialogue.turns.get('repair'),e=await f.role('repair');
 const invalid={...e.role,context_id:turn.context.context_id,intent:'self_role',goal:'none',target_ids:[],release_on:[]};
 await f.dialogue.acceptCall({call_id:'bad-1',name:'interpret_cooperative_turn',arguments:JSON.stringify(invalid)},'repair');
 assert.equal(f.world.executions.length,0);assert.ok(f.c.voiceInputs.has('roles-repair'));assert.equal(turn.repair_attempted,true);
 await f.dialogue.acceptCall({call_id:'bad-2',name:'interpret_cooperative_turn',arguments:JSON.stringify(invalid)},'repair');
 assert.equal(f.world.executions.length,0);assert.equal(f.c.voiceInputs.size,0);
});

test('current tool context typo permits one repair but an expired turn never does',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('context-repair');await f.dialogue.committed('context-repair');f.dialogue.activeResponse=null;
 const turn=f.dialogue.turns.get('context-repair'),e=await f.role('context-repair');
 await f.dialogue.acceptCall({call_id:'wrong-context',name:'interpret_cooperative_turn',arguments:JSON.stringify(e.role)},'context-repair');
 assert.equal(turn.repair_attempted,true);assert.equal(f.world.executions.length,0);
 f.dialogue.speechStarted('expired');await f.dialogue.committed('expired');f.dialogue.activeResponse=null;
 const old=f.dialogue.turns.get('expired');old.created_at=Date.now()-61000;
 await f.dialogue.acceptCall({call_id:'expired-context',name:'interpret_cooperative_turn',arguments:JSON.stringify(e.role)},'expired');
 assert.equal(old.repair_attempted,undefined);assert.equal(f.world.executions.length,0);
});

test('semantic tool arguments bind only to the captured current turn in code',async t=>{
 const f=fixture(t);f.dialogue.speechStarted('bound');await f.dialogue.committed('bound');f.dialogue.activeResponse=null;
 let interpreted;f.dialogue.diagnose=(name,data)=>{if(name==='dialogue.structured_intent')interpreted=data.role;};
 const e=await f.role('bound'),{turn_id,context_id,...semantic}=e.role;
 await f.dialogue.acceptCall({call_id:'no-opaque-ids',name:'interpret_cooperative_turn',arguments:JSON.stringify(semantic)},'bound');
 await until(()=>f.world.executions.length===1);
 assert.equal(interpreted.context_id,f.dialogue.turns.get('bound').context.context_id);
 assert.equal(interpreted.turn_id,'bound');
});

test('speech arriving before response.created cancels even a turnless engine notice', async t=>{
 const f=fixture(t),d=f.dialogue;
 d.activeResponse={id:null,metadata:{kind:'speak',turn_id:''}};
 d.speechStarted('independent-onset');
 await d.handle({type:'response.created',response:{id:'late-notice',metadata:{kind:'speak',turn_id:''}}});
 assert.ok(f.sent.some(e=>e.type==='response.cancel'&&e.response_id==='late-notice'));
 assert.ok(d.pendingSpeech.has('independent-onset'));
 assert.equal(f.world.executions.length,0);
});

test('late turnless response is cancelled even after new speech commits',async t=>{
 const f=fixture(t),d=f.dialogue;
 d.activeResponse={id:null,metadata:{kind:'speak',turn_id:''},revision:d.revision};
 d.speechStarted('committed-before-created');
 await d.committed('committed-before-created');
 assert.equal(d.pendingSpeech.size,0);
 await d.handle({type:'response.created',response:{id:'late-after-commit',metadata:{kind:'speak',turn_id:''}}});
 assert.ok(f.sent.some(e=>e.type==='response.cancel'&&e.response_id==='late-after-commit'));
 assert.equal(f.world.executions.length,0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext,validateRoleIntent} from '../src/coordinator/structured-role.mjs';
import {JevClient,JevActionModel,roleCatalogue,interpretTurn} from '../src/jev-live/decision.mjs';
import {JevLiveDialogue} from '../src/jev-live/session.mjs';
import {LocalBoundActionModel,LocalChatDecisionClient} from '../src/jev-live/local-chat-decision.mjs';
import {clarification} from '../src/jev-live/decision.mjs';
import {validate} from '../src/coordinator/contracts.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<300;i++){if(fn())return;await pause(10);}assert.fail('timeout');}

// Timing expectations fixed before model benchmarking: 1800 ms total observed
// silence AND 1700 ms transcript quiet; never infer transcript completion.
function timingFixture(t){
 const f=fixture(t),commits=[];let now=0,stops=0;
 const d=new JevLiveDialogue({coordinator:f.c,client:{stopPrefill:()=>stops++},liveSend:()=>{},now:()=>now});
 clearInterval(d.poll);t.after(()=>d.dispose());d.committed=async(id,text)=>commits.push({id,text,at:now});
 const delta=text=>d.handle({type:'session.input_transcript.delta',event_id:String(Math.random()),start_ms:0,end_ms:1000,delta:text});
 return {d,commits,delta,set:v=>now=v,stops:()=>stops};
}
test('confirmed VAD silence is counted once; transcript quiet is still required',t=>{
 const f=timingFixture(t);f.d.speechOnset({id:1,start_ms:0});f.delta('와 줘.');
 f.set(1000);f.d.speechEnd({id:1,end_ms:1000,silence_ms:1000});
 f.set(1799);f.d.finishTurn();assert.equal(f.commits.length,0);
 f.set(1800);f.d.finishTurn();assert.equal(f.commits.length,1);assert.equal(f.commits[0].at,1800);
});
test('late suffix, negation and resumed speech postpone final inference without losing text',t=>{
 const f=timingFixture(t);f.d.speechOnset({id:1,start_ms:0});f.delta('레버 쪽으로 가');
 f.set(1000);f.d.speechEnd({id:1,end_ms:1000,silence_ms:1000});
 f.set(1600);f.delta('지 마.');f.set(1800);f.d.finishTurn();assert.equal(f.commits.length,0);
 f.set(1900);f.d.speechOnset({id:2,start_ms:1900});f.set(4000);f.d.finishTurn();assert.equal(f.commits.length,0);
 f.delta(' 여기서 기다려.');f.d.speechEnd({id:2,end_ms:3000,silence_ms:1000});
 f.set(5699);f.d.finishTurn();assert.equal(f.commits.length,0);
 f.set(5700);f.d.finishTurn();assert.equal(f.commits[0].text,'레버 쪽으로 가지 마. 여기서 기다려.');
});
test('missing silence metadata and transcript-only fallback retain conservative waits',t=>{
 const f=timingFixture(t);f.d.speechOnset({id:1,start_ms:0});f.delta('안녕.');
 f.set(1000);f.d.speechEnd({id:1,end_ms:0});f.set(2799);f.d.finishTurn();assert.equal(f.commits.length,0);
 f.set(2800);f.d.finishTurn();assert.equal(f.commits.length,1);
 const g=timingFixture(t);g.delta('어디에 있어?');g.set(1799);g.d.finishTurn();assert.equal(g.commits.length,0);
 g.set(1800);g.d.finishTurn();assert.equal(g.commits.length,1);
});
test('late revision invalidates old inference and disabling input stops warming',t=>{
 const f=timingFixture(t);f.d.speechOnset({id:1,start_ms:0});f.delta('가.');
 f.set(1000);f.d.speechEnd({id:1,end_ms:0,silence_ms:1000});f.set(1800);f.d.finishTurn();
 const old=f.commits[0].id;f.set(1900);f.delta(' 아니, 멈춰.');
 assert.notEqual(f.d.audioTurn.id,old);assert.equal(f.d.audioTurn.committed,false);
 assert.ok(f.d.pendingSpeech.has(f.d.audioTurn.id));
 const stops=f.stops();f.d.discardPendingRequest();assert.ok(f.stops()>stops);assert.equal(f.d.audioTurn,null);
});
test('pluggable local whole-turn decision binds once through Live adapter to audited v1 execution',async t=>{
 const f=fixture(t),events=[],trace=[];let calls=0;
 f.world.on('event',e=>trace.push(e));
 const client={model:'local-fixture',backend:'live_local_chat',diagnose:()=>{},interpret:async({text,context})=>{
  calls++;return {...clarification(context,text),intent:'assign',goal:'approach',target_ids:['person'],question:'',
   turn_parts:{user_report:null,ai_request:text},response_need:'none',reply:'quiet'};
 }};
 f.c.actionModel=new LocalBoundActionModel(client);
 const dialogue=new JevLiveDialogue({coordinator:f.c,client,liveSend:()=>{},diagnose:(event,data)=>events.push({event,data})});
 t.after(()=>dialogue.dispose());
 dialogue.speechStarted('local-turn');await dialogue.committed('local-turn','동료에게 와 줘.');
 await until(()=>f.world.executions.length===1);
 const command=f.world.executions[0];validate('execution_command',command);
 f.world.advance('moving');f.world.report('completed',null,{confirmed:true,arrived:true,detail:'mock arrival'});
 for(const e of trace){validate('execution_event',e);assert.equal(e.operation_id,command.operation_id);assert.equal(e.task_id,command.task_id);}
 assert.deepEqual(trace.map(e=>e.status),['accepted','running','completed']);
 assert.deepEqual(trace.map(e=>e.sequence),[1,2,3]);assert.equal(calls,1);
 assert.equal(events.find(e=>e.event==='dialogue.request_bound').data.turn_id,'local-turn');
 assert.equal(dialogue.snapshot().backend,'live_local_chat');
});
test('local representation failure is an internal notice without user clarification or engine command',async t=>{
 const f=fixture(t),notices=[],events=[];
 const client={interpret:async()=>{throw Object.assign(Error('local_decision_invalid'),{code:'local_decision_invalid'});}};
 const d=new JevLiveDialogue({coordinator:f.c,client,liveSend:()=>{},diagnose:(event,data)=>events.push({event,data})});
 t.after(()=>d.dispose());d.system=value=>notices.push(value);
 d.speechStarted('bad-output');await d.committed('bad-output','명확한 장치 요청');
 await until(()=>notices.some(n=>n.type==='intent_error'));
 const notice=notices.find(n=>n.type==='intent_error');
 assert.equal(notice.reason,'local_decision_invalid');assert.equal(notice.failure_kind,'internal_processing');
 assert.equal(notice.user_request_ambiguous,false);assert.equal(f.world.executions.length,0);
 assert.ok(!events.some(e=>e.event==='local.intent_returned'));assert.equal(f.c.voiceInputs.size,0);
});
function fixture(t){
 const identity={session_id:'jev-fixture',map_instance_id:'changed-room',observer_id:'agent'};
 const world=new MockWorld();let c,latched=false;
 const observe=async()=>{
  const o=mockObservation(identity);o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
  o.known_objects[1].state={kind:'door',open:true,latched};
  o.known_objects.push({...structuredClone(o.known_objects[0]),id:'person',label:'동료',kind:'character',state:{kind:'character',role:'player'}});
  o.available_actions[0].arguments={until:'cancelled'};o.available_actions[1].target_id='person';o.available_actions[1].depends_on=['person'];
  o.execution_idle=!c?.operation||['completed','cancelled','failed'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];return o;
 };
 const client={diagnose:()=>{},choose:()=>assert.fail('unexpected semantic call')};
 const actionModel=new JevActionModel(client);
 c=new Coordinator({context:identity,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel,
  config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'})});
 t.after(()=>c.close());
 return {c,world,actionModel,observe,latch:()=>{latched=true;c.cooperation.changed();}};
}
test('Jev binding admits only one fresh action and never ranks ambiguous or foreign candidates',async()=>{
 const m=new JevActionModel({diagnose:()=>{}}),role={goal:'approach',target_ids:['person']};
 const a={candidate_id:'fresh',action:'move_to',target_id:'person'};
 assert.equal((await m.scoreRoleCandidates({role,candidates:[a]})).scores[0].suitable,true);
 for(const candidates of [[a,{...a,candidate_id:'other'}],[{...a,target_id:'foreign'}],[{...a,action:'interact'}]])
  assert.ok((await m.scoreRoleCandidates({role,candidates})).scores.every(s=>!s.suitable));
 await assert.rejects(m.cooperate(),/requires_bound_user_turn/);
});
test('public semantic catalogue does not offer forbidden interaction or invent executable guard tokens',async t=>{
 const f=fixture(t),o=await f.observe();o.known_objects[0].state.interaction_actor='player';
 const entries=roleCatalogue(roleContext(o,{}),o.available_actions);
 assert.ok(!entries.some(e=>e.target_id===o.known_objects[0].id&&e.goal==='maintain_contact'));
 assert.ok(entries.every(e=>!e.guard_token&&!e.candidate_id));
});
for(const backend of ['Jev','local'])test(`${backend} selected conditional hold uses release acknowledgement before follow-up, no second model ranking`,async t=>{
 const f=fixture(t),o=await f.observe(),context={...roleContext(o,f.c.cooperation.snapshot()),turn_id:'hold',context_id:'ctx'};
 const latch=context.condition_catalog.find(p=>p.condition.key==='latched'&&p.condition.equals===true).id;
 const choices=[['request','none'],['maintain_contact','hold_join'],['a5'],['immediate','no','replace','person'],[latch,'none','none','none','none','none'],['yes']];
 const text='유지하다 잠금이 풀리면 합류해 줘.';
 const client=new LocalChatDecisionClient({model:'fixture'});
 client.json=async input=>input.assignment_review?{reason:'single supported hold lifecycle',ai_action_count:1}:
  {understanding:'조건 충족 후 해제와 합류가 있는 유지 역할',user_act:'request_ai_action',ai_tasks:[{goal:'maintain_contact',target_id:o.known_objects[0].id}],
   activation:'immediate',release_on:[latch],join_player_id:'person',release_current_hold:false,hold_purpose:null,response_need:'none',question:''};
 if(backend==='local')f.c.actionModel=new LocalBoundActionModel(client);
 const role=backend==='local'?await client.interpret({text,context}):await interpretTurn({choose:async()=>choices.shift()},{text,context});
 // The test supplies model decisions; it verifies binding/state transitions, not language accuracy.
 assert.equal(role.goal,'maintain_contact');validateRoleIntent(role,context);
 const u=f.c.memory.add({speaker:'user',text:'새 합성 요청'});
 f.world.cancel=async cmd=>{f.world.cancellations.push(cmd);};
 f.c.cooperation.submitRole({role,context,utterance_ids:[u.utterance_id]});
 await until(()=>f.world.executions.length===1);f.world.advance('holding');await pause(100);
 assert.equal(f.world.cancellations.length,0,'temporary open must not release');
 f.latch();await until(()=>f.world.cancellations.length===1);assert.equal(f.world.executions.length,1);
 f.world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'fixture release'});
 await until(()=>f.world.executions.length===2);assert.equal(f.world.executions[1].action.target_id,'person');
});
test('late Jev result after newer speech onset cannot submit a role or release the new gate',async t=>{
 const f=fixture(t);let resolve;
 const client={choose:()=>new Promise(r=>resolve=r)};
 const dialogue=new JevLiveDialogue({coordinator:f.c,client,liveSend:()=>{}});t.after(()=>dialogue.dispose());
 dialogue.speechStarted('old');await dialogue.committed('old','이리 와 줘.');await until(()=>resolve);
 dialogue.speechStarted('new');resolve(['social','none']);await pause(100);
 assert.equal(f.world.executions.length,0);assert.ok(f.c.voiceInputs.has('roles-new'));
});
test('unsupported completion returns ask without engine command fields',async t=>{
 const f=fixture(t),o=await f.observe(),context={...roleContext(o,{}),turn_id:'unsupported',context_id:'ctx'};
 const choices=[['request','none'],['unsupported','single'],['unsupported']];
 const role=await interpretTurn({choose:async()=>choices.shift()},{text:'날아서 다음 방으로 넘어가 줘.',context});
 assert.equal(role.intent,'ask');validateRoleIntent(role,context);assert.deepEqual(role.target_ids,[]);
});
test('client requires local pinned service and refuses altered release metadata',()=>{
 assert.throws(()=>new JevClient({url:'https://example.com'}),/loopback/);
 assert.throws(()=>new JevClient().checkVersion({model:'other',integrity:{ok:true}}),/release_mismatch/);
});
test('observation-only mode records even a positive interpretation without submitting or executing',async t=>{
 const f=fixture(t),events=[];
 const choices=[['request','none'],['approach','single'],['a7'],['immediate','no'],['yes']];
 const client={choose:async()=>choices.shift()};
 const dialogue=new JevLiveDialogue({coordinator:f.c,client,observeOnly:true,liveSend:()=>{},diagnose:(event,data)=>events.push({event,data})});
 t.after(()=>dialogue.dispose());
 dialogue.speechStarted('observe');await dialogue.committed('observe','동료에게 가 줘.');
 await until(()=>events.some(e=>e.event==='jev.observed_role'));
 assert.equal(events.find(e=>e.event==='jev.observed_role').data.role.intent,'assign');
 assert.equal(f.world.executions.length,0);assert.equal(f.c.admission??null,null);assert.equal(f.c.voiceInputs.size,0);
});

test('information and self reports never ask for action targets or release conditions',async t=>{
 const f=fixture(t),context={...roleContext(await f.observe(),{}),turn_id:'nonaction',context_id:'ctx'};
 for(const [speech,response,intent] of [['question','none','keep'],['report','none','self_role'],['social','social','keep']]){
  let calls=0;
  const role=await interpretTurn({choose:async()=>{assert.equal(++calls,1);return [speech,response];}},
   {text:'새 합성 비행동 발화',context});
  assert.equal(role.intent,intent);assert.equal(role.question,'');assert.deepEqual(role.target_ids,[]);
  if(speech==='question'){assert.equal(role.response_need,'information');assert.equal(role.reply,'answer');}
  validateRoleIntent(role,context);
 }
});

test('single device operation binds public color without inventing release conditions',async t=>{
 const f=fixture(t),o=await f.observe();
 o.known_objects.push({...structuredClone(o.known_objects[0]),id:'switch',label:'Device_27',state:{kind:'lever',color:'orange',interaction_actor:'ai'}});
 const context={...roleContext(o,{}),turn_id:'operate',context_id:'ctx'},events=[];
 let stage=0;
 const role=await interpretTurn({diagnose:(event,data)=>events.push({event,data}),choose:async(state,questions)=>{
  switch(stage++){
   case 0:return ['request','none'];
   case 1:return ['activate_once','single'];
   case 2:{const entry=Object.entries(questions[0].crit).find(([,v])=>v==='주황색 레버');assert.ok(entry);return [entry[0]];}
   case 3:return ['immediate','no'];
   case 4:return ['yes'];
   default:assert.fail('unexpected extra confirmation');
  }
 }},{text:'저 주황색 레버로 가서 당겨 줘.',context});
 validateRoleIntent(role,context);assert.equal(role.intent,'assign');assert.deepEqual(role.target_ids,['switch']);
 assert.deepEqual(role.release_on,[]);assert.equal(role.question,'');assert.equal(events.length,0);
});

test('named player-only device cannot be replaced by an AI-operable same-color device',async t=>{
 const f=fixture(t),o=await f.observe();
 for(const actor of ['ai','player'])o.known_objects.push({...structuredClone(o.known_objects[0]),id:'switch-'+actor,label:'Device_'+actor,state:{kind:'lever',color:'blue',interaction_actor:actor}});
 const context={...roleContext(o,{}),turn_id:'forbidden',context_id:'ctx'},events=[];let stage=0;
 const role=await interpretTurn({diagnose:(event,data)=>events.push({event,data}),choose:async(state,qs)=>{
  if(stage++===0)return ['request','none'];if(stage===2)return ['activate_once','single'];
  const options=Object.entries(qs[0].crit);
  assert.ok(options.some(([,v])=>v.includes('파란색 레버')&&v.includes('AI 조작용')));
  const forbidden=options.find(([,v])=>v.includes('사용자 조작용'));assert.ok(forbidden);return [forbidden[0]];
 }},{text:'사용자용 파란 레버를 조작해.',context});
 assert.equal(role.intent,'ask');assert.deepEqual(role.target_ids,[]);
 assert.equal(events.at(-1).data.reason,'forbidden_target');assert.doesNotMatch(role.question,/끝낼|종료/);
 validateRoleIntent(role,context);
});

test('unsupported sequence is not silently reduced to its first operation',async t=>{
 const f=fixture(t),context={...roleContext(await f.observe(),{}),turn_id:'sequence',context_id:'ctx'};
 const choices=[['request','none'],['activate_once','other_sequence']];
 const role=await interpretTurn({choose:async()=>{assert.ok(choices.length);return choices.shift();}},
  {text:'장치를 조작한 다음 다른 곳으로 가 줘.',context});
 assert.equal(role.intent,'ask');assert.match(role.question,/순서/);assert.doesNotMatch(role.question,/끝낼|종료/);
});

test('omitted earlier sentence rejects a falsely approved full interpretation',async t=>{
 const f=fixture(t),context={...roleContext(await f.observe(),{}),turn_id:'omission',context_id:'ctx'},events=[];
 const choices=[['request','none'],['approach','single'],['a7'],['immediate','no'],['yes'],['no']];
 const role=await interpretTurn({diagnose:(event,data)=>events.push({event,data}),choose:async()=>choices.shift()},
  {text:'먼저 발판을 맡아 줘. 그 뒤에 합류해.',context});
 assert.equal(role.intent,'ask');assert.equal(events.at(-1).data.reason,'interpretation_mismatch');
 assert.equal(events.at(-1).data.sentence,'먼저 발판을 맡아 줘.');assert.deepEqual(role.target_ids,[]);
});

test('unsupported action gets at most one semantic reassessment and still requires a complete valid role',async t=>{
 const f=fixture(t),context={...roleContext(await f.observe(),{}),turn_id:'reassess',context_id:'ctx'},events=[];
 const choices=[['request','none'],['unsupported','single'],['maintain_contact'],['a5'],['user_signal','no','preserve','none'],['yes']];
 const role=await interpretTurn({diagnose:(event,data)=>events.push({event,data}),choose:async()=>{assert.ok(choices.length);return choices.shift();}},
  {text:'발판을 맡고 내 신호 뒤에 시작해.',context});
 validateRoleIntent(role,context);assert.equal(role.intent,'assign');assert.equal(role.activation,'user_signal');
 assert.equal(events.filter(e=>e.event==='jev.goal_reassessment').length,1);assert.equal(choices.length,0);
});

test('unresolved target gets one public spatial reassessment without forcing execution',async t=>{
 const f=fixture(t),context={...roleContext(await f.observe(),{}),turn_id:'spatial',context_id:'ctx'};let stage=0;
 const role=await interpretTurn({choose:async(state,qs)=>{
  if(stage++===0)return ['request','none'];if(stage===2)return ['approach','single'];
  if(stage===3)return ['ask'];
  assert.equal(stage,4);assert.deepEqual(state.public_positions['사용자'],context.objects.find(o=>o.state?.role==='player').position);
  assert.ok(qs[0].crit.ask);return ['ask'];
 }},{text:'저쪽에 있는 대상으로 이동해.',context});
 assert.equal(role.intent,'ask');assert.deepEqual(role.target_ids,[]);assert.doesNotMatch(role.question,/끝낼|종료/);
});

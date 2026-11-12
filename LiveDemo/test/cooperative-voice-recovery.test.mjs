import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';

const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let n=0;n<400;n++){if(f())return;await pause(5);}assert.fail('voice recovery deadline');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const info=i=>({...base,evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'retain',question_disposition:'retain'});
const request=(i,target='fixture_exit')=>({...info(i),intent:'request',basis:'direct',pending_disposition:'supersede',question_disposition:'answer',
 plan:{goal:'Visit the requested waypoint',steps:[{key:'s1',actor:'ai',action:'move_to',target_id:target,activation:'immediate',after:[],when:[],until:[],desired_active:null}]},next_step:'s1'});
function fixture(t,decide){
 const context={session_id:'recovery',map_instance_id:'courtyard',observer_id:'companion'},world=new MockWorld(),events=[],inputs=[],sent=[];
 const observe=async()=>{const o=mockObservation(context);o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];
 o.available_actions[0].arguments={until:'cancelled'};
 o.available_actions.push({...o.available_actions[1],candidate_id:'move-other',target_id:'fixture_plate',depends_on:['fixture_plate']});return o;};
 const c=new Coordinator({context,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,
  config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),actionModel:{cooperate:async(i,options)=>{inputs.push(i);return decide(i,options);}},onDiagnostic:(event,data)=>events.push({event,data})});
 const d=new GameDialogueAdapter({coordinator:c,config:c.config,send:e=>sent.push(e),diagnose:(event,data)=>events.push({event,data})});d.useCompletedTranscription();
 // Exercise the production native event -> completed-transcription adapter path;
 // this is synthetic worker output, not an API/microphone claim.
 const native={state:'connected',executor:d,onEvent:()=>{},speechBaseMs:0,startupSuppressed:{}};
 const emit=e=>NativeLiveSession.prototype.transcriptionEvent.call(native,e);
 const start=id=>emit({type:'speech_start',id,start_ms:id*1000});
 const end=(id,text,latest=true)=>emit({type:'transcript',id,item_id:`item-${id}`,text,start_ms:id*1000,end_ms:id*1000+500,latest});
 const reject=id=>emit({type:'rejected',id,item_id:`item-${id}`,reason:'no_recognized_speech',start_ms:id*1000,end_ms:id*1000+500,latest:true});
 const say=(id,text)=>{start(id);end(id,text);};
 t.after(()=>{d.dispose();c.close();});return {c,d,world,events,inputs,sent,start,end,reject,say};
}

test('completed prefix survives rejected audio and unrelated talk until explicit recovery',async t=>{
 const f=fixture(t,i=>i.user_turns.at(-1).text==='다시 그 지점으로 와 줘.'?request(i):info(i));
 f.start(1);f.start(2);f.end(1,'출구 지점으로 와 줘.',false);f.reject(2);
 await pause(25);assert.ok(f.c.cooperation.openQuestion);assert.equal(f.inputs.length,0);assert.equal(f.world.executions.length,0);
 assert.equal(f.c.cooperation.openQuestion.source_turns[0].text,'출구 지점으로 와 줘.');
 const q=f.c.cooperation.openQuestion.id;
 for(const [id,text] of [[3,'주변에는 뭐가 있어?'],[4,'알겠어.']]){
  f.say(id,text);await until(()=>!f.c.cooperation.busy);assert.equal(f.c.cooperation.openQuestion.id,q);assert.equal(f.world.executions.length,0);
 }
 f.say(5,'다시 그 지점으로 와 줘.');await until(()=>f.world.executions.length===1);
 assert.equal(f.world.command.action.target_id,'fixture_exit');assert.equal(f.c.cooperation.openQuestion,null);
});

test('an in-flight result remains question evidence across an ASR failure, without polling or dispatch',async t=>{
 let finish,signal;const f=fixture(t,(i,o)=>{if(!finish){signal=o.signal;return new Promise(r=>finish=()=>r(request(i)));}return request(i);});
 f.say(1,'출구로 이동해 줘.');await until(()=>finish);const original=f.c.cooperation.users[0];
 f.start(2);f.reject(2);finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(signal.aborted,false);assert.ok(f.c.cooperation.openQuestion.saved_decision);assert.ok(f.c.cooperation.openQuestion.tasks.includes(original));
 assert.equal(f.c.cooperation.provisional,null);assert.equal(f.c.cooperation.users.includes(original),false);
 assert.equal(f.world.executions.length,0);await pause(150);assert.equal(f.inputs.length,1);
 f.say(3,'아까 말한 출구 이동을 계속해 줘.');await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs.length,2);assert.equal(f.c.cooperation.openQuestion,null);
});

for(const mode of ['replace','cancel'])test(`uncertain input resolves only to the later ${mode}`,async t=>{
 let finish;const f=fixture(t,i=>{if(!finish)return new Promise(r=>finish=()=>r(request(i)));
  return mode==='replace'?{...request(i,'fixture_plate'),intent:'revise',question_disposition:'supersede'}:
   {...info(i),intent:'cancel',basis:'direct',pending_disposition:'withdraw',question_disposition:'withdraw'};});
 f.say(1,'출구로 가 줘.');await until(()=>finish);f.start(2);f.reject(2);finish();await until(()=>!f.c.cooperation.busy);
 f.say(3,mode==='replace'?'출구 말고 받침 앞으로 와 줘.':'아까 부탁한 건 하지 마.');
 await until(()=>!f.c.cooperation.busy);await pause(30);
 assert.equal(f.world.executions.length,mode==='replace'?1:0);
 if(mode==='replace')assert.equal(f.world.command.action.target_id,'fixture_plate');
 assert.equal(f.c.cooperation.openQuestion,null);assert.equal(f.c.cooperation.provisional,null);
});

test('duplicate rejection cannot replace a question or reset its deadline',async t=>{
 const f=fixture(t,info);f.start(1);f.start(2);f.end(1,'출구로 와 줘.',false);f.reject(2);
 const q=f.c.cooperation.openQuestion;assert.ok(q);f.reject(2);assert.equal(f.c.cooperation.openQuestion.id,q.id);
 f.start(3);f.reject(3);assert.equal(f.c.cooperation.openQuestion.createdAt,q.createdAt);
 assert.equal(f.inputs.length,0);assert.equal(f.world.executions.length,0);
});

test('failure onset order allows a later completed instruction to resolve the gap',async t=>{
 const f=fixture(t,i=>request(i));f.start(1);f.start(2);f.end(1,'출구로 와 줘.',false);f.start(3);
 f.reject(2);const floor=f.c.cooperation.openQuestion.floor_order;f.end(3,'출구 대신 받침 앞으로 와 줘.');
 await until(()=>f.world.executions.length===1);assert.ok(f.inputs[0].user_turns.at(-1).order>floor);
});

test('input uncertainty expires without releasing retained requests',async t=>{
 let finish;const f=fixture(t,i=>new Promise(r=>finish=()=>r(request(i))));f.say(1,'출구로 가 줘.');await until(()=>finish);
 f.start(2);f.reject(2);finish();await until(()=>!f.c.cooperation.busy);
 f.c.cooperation.openQuestion.createdAt-=61000;f.c.cooperation.expirePending();f.c.cooperation.kick();await pause(100);
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.users.length,0);assert.equal(f.c.cooperation.provisional,null);assert.equal(f.c.cooperation.openQuestion,null);
});

test('a completed cached plan is held by the question and cannot resume on silence',async t=>{
 let finish;const f=fixture(t,i=>new Promise(r=>finish=()=>r(request(i))));f.say(1,'출구로 와 줘.');await until(()=>finish);
 f.start(2);finish();await until(()=>f.c.cooperation.provisional);f.reject(2);await pause(120);
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.provisional,null);
 assert.equal(f.c.cooperation.openQuestion.saved_decision.plan.steps[0].target_id,'fixture_exit');assert.equal(f.inputs.length,1);
});

test('repeated failure during an answer preserves that answer as context without authorizing it',async t=>{
 let finish;const f=fixture(t,i=>new Promise(r=>finish=()=>r(request(i))));
 f.start(1);f.start(2);f.end(1,'출구로 와 줘.',false);f.reject(2);const q=f.c.cooperation.openQuestion;
 f.say(3,'그대로 이동해 줘.');await until(()=>finish);f.start(4);f.reject(4);finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.c.cooperation.openQuestion.id,q.id);assert.equal(f.c.cooperation.openQuestion.createdAt,q.createdAt);
 assert.ok(f.c.cooperation.openQuestion.source_turns.some(t=>t.text==='그대로 이동해 줘.'));assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.users.length,0);
});

test('uncertainty preserves an existing target question; assistant speech is not its answer',async t=>{
 const f=fixture(t,i=>i.trigger==='assistant'?{...base,basis:'none'}:i.user_turns.at(-1).text==='출구 지점으로 와 줘.'?request(i):
  {...info(i),intent:'ask',basis:'ambiguous_reference',question:'출구와 받침 중 어디일까?',candidate_ids:['fixture_exit','fixture_plate']});
 f.say(1,'그쪽으로 와 줘.');await until(()=>f.c.cooperation.openQuestion);const candidates=f.c.cooperation.openQuestion.candidate_ids;
 f.start(2);f.reject(2);assert.deepEqual(f.c.cooperation.openQuestion.candidate_ids,candidates);
 const a=f.c.memory.add({speaker:'assistant',text:'출구로 가면 되겠네.',status:'confirmed'});f.c.cooperation.assistant(a);f.c.cooperation.kick();await until(()=>f.c.cooperation.processedAssistants.has(a.utterance_id));
 assert.ok(f.c.cooperation.openQuestion);assert.equal(f.world.executions.length,0);
 f.say(3,'출구 지점으로 와 줘.');await until(()=>f.world.executions.length===1);
 assert.equal(f.c.cooperation.openQuestion,null);
});

for(const boundary of ['scope','detach','withdraw'])test(`held request is retired on ${boundary} without late execution`,async t=>{
 let finish;const f=fixture(t,i=>new Promise(r=>finish=()=>r(request(i))));f.say(1,'출구로 와 줘.');await until(()=>finish);
 const id=f.c.cooperation.users[0].command_id;f.start(2);f.reject(2);
 if(boundary==='withdraw')f.c.withdraw(id);
 if(boundary==='detach')f.c.cooperation.detachDialogue();
 if(boundary==='scope'){
  const get=f.c.observationProvider.getObservation;f.c.observationProvider.getObservation=async()=>({...await get(),agent_context:{agent_id:'companion',observation_session:'another',active_scope_ids:['other'],experience_sequence:0,recent_experiences:[],entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0}});
  await f.c.cooperation.observe();
 }
 finish();await until(()=>!f.c.cooperation.busy);await pause(30);
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.openQuestion,null);assert.equal(f.c.cooperation.users.length,0);
 assert.equal(f.c.cooperation.provisional,null);
});

test('idle rejected speech creates no fabricated request or confirmation',async t=>{
 const f=fixture(t,i=>request(i));f.start(1);f.reject(1);await pause(20);
 assert.equal(f.c.cooperation.openQuestion,null);assert.equal(f.inputs.length,0);assert.equal(f.sent.filter(e=>e.type==='session.commentary.append').length,0);
 f.say(2,'출구로 와 줘.');await until(()=>f.world.executions.length===1);assert.equal(f.inputs.length,1);
});

test('model output citing only the old request cannot answer input uncertainty',async t=>{
 const f=fixture(t,i=>({...request(i),evidence_ids:[i.open_question.source_turns[0].utterance_id]}));
 f.start(1);f.start(2);f.end(1,'출구로 와 줘.',false);f.reject(2);f.say(3,'응.');await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);assert.ok(f.c.cooperation.openQuestion);
});

test('known-text admission failure is reported as processing failure, not missing audio',async t=>{
 const f=fixture(t,i=>request(i));f.c.submit=()=>{throw Object.assign(Error('capacity'),{code:'cooperation_pending_capacity'});};
 f.say(1,'출구로 와 줘.');await pause(20);assert.equal(f.c.cooperation.questionInput().reason,'input_unprocessed');assert.equal(f.world.executions.length,0);
 assert.ok(f.sent.some(e=>e.content?.includes('말은 들었지만 처리하지 못했어')));
 assert.equal(f.events.some(e=>e.event==='transcription.authority_held'),false);
});

test('an uncertain replacement never releases the physical hold; explicit cancellation can',async t=>{
 let finish;const f=fixture(t,i=>{
  if(i.user_turns.at(-1).text==='받침을 밟고 유지해 줘.'){
   const a=request(i,'fixture_plate');a.plan.steps[0].action='hold_plate';return a;
  }
  if(!finish)return new Promise(r=>finish=()=>r(request(i)));
  return {...info(i),intent:'cancel',basis:'direct',question_disposition:'withdraw'};
 });
 f.say(1,'받침을 밟고 유지해 줘.');await until(()=>f.world.executions.length===1);f.world.advance('holding');await until(()=>!f.c.cooperation.busy);
 f.say(2,'출구로 이동해 줘.');await until(()=>finish);f.start(3);f.reject(3);finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.cancellations.length,0);assert.equal(f.world.executions.length,1);assert.equal(f.c.operation.phase,'holding');
 f.say(4,'지금 맡은 일은 멈추고 발판에서 내려와.');await until(()=>f.world.cancellations.length===1);
 assert.equal(f.world.executions.length,1);
});

test('user followup and resume precede an old audit, whose contradiction is still reported once',async t=>{
 let finish;const f=fixture(t,i=>{
  if(i.trigger==='assistant')return {...base,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,target_id:'fixture_exit',action:'move_to',phase:'completed'}]};
  if(!finish)return new Promise(r=>finish=()=>r(request(i)));return info(i);
 });
 f.start(1);const a=f.c.memory.add({speaker:'assistant',text:'출구 앞에 도착했어.',status:'confirmed'});f.c.cooperation.assistant(a);
 f.c.cooperation.assistants.get(a.utterance_id).received_at-=20000;
 f.end(1,'출구로 와 줘.');await until(()=>finish);f.say(2,'주변에는 뭐가 있어?');finish();await until(()=>f.world.executions.length===1);
 assert.deepEqual(f.inputs.slice(0,2).map(i=>i.trigger),['user','user']);f.world.report('completed',null,{confirmed:true,arrived:true,detail:'fixture arrival'});
 await until(()=>f.c.cooperation.processedAssistants.has(a.utterance_id));
 assert.equal(f.inputs.filter(i=>i.trigger==='assistant').length,1);assert.ok(f.events.some(e=>e.event==='speech.ungrounded_claim'));
});

test('failed input at final checking parks the undispatched task and revalidates on recovery',async t=>{
 const f=fixture(t,i=>request(i));let rejected=false;
 f.c.on('update',e=>{if(e.state==='checking'&&!rejected){rejected=true;f.start(2);f.reject(2);}});
 f.say(1,'출구로 와 줘.');await until(()=>f.c.cooperation.openQuestion&&!f.c.pumping&&!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);assert.ok(f.c.cooperation.deferred);
 f.say(3,'계속 출구 앞으로 이동해 줘.');await until(()=>f.world.executions.length===1);
 assert.equal(f.c.cooperation.deferred,null);assert.equal(f.c.cooperation.openQuestion,null);
});

test('a rejection for an already completed item cannot revoke a newer request',async t=>{
 let finish;const f=fixture(t,i=>new Promise(r=>finish=()=>r(request(i))));f.say(1,'출구로 와 줘.');await until(()=>finish);
 f.reject(1);assert.equal(f.c.cooperation.openQuestion,null);assert.ok(f.events.some(e=>e.event==='transcription.rejection_ignored'));
 finish();await until(()=>f.world.executions.length===1);
});

test('ask with answer disposition still retains the question when a target disappeared',async t=>{
 const f=fixture(t,i=>({...info(i),intent:'ask',basis:'unknown_reference',question:'출구를 찾을 수 없어. 어디를 말한 거야?',question_disposition:'answer',candidate_ids:[]}));
 f.start(1);f.start(2);f.end(1,'출구로 와 줘.',false);f.reject(2);f.say(3,'부탁한 출구로 이동해 줘.');
 await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);assert.ok(f.c.cooperation.openQuestion);
 assert.ok(f.c.cooperation.openQuestion.source_turns.some(t=>t.text==='출구로 와 줘.'));
});

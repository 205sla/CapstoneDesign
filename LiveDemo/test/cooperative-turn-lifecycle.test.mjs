import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let n=0;n<400;n++){if(fn())return;await pause(10);}assert.fail('lifecycle condition did not settle');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const step={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const offer=i=>({...base,intent:'propose',basis:'none',plan:{goal:'inspect a disclosed waypoint',steps:[step]},evidence_ids:i.assistant_turns.map(t=>t.utterance_id)});
const request=i=>({...base,intent:'request',basis:'direct',plan:{goal:'inspect a disclosed waypoint',steps:[step]},evidence_ids:[i.user_turns.at(-1).utterance_id],next_step:'s1'});
function setup(t,decide){
 const context={session_id:'lifecycle',map_instance_id:'gallery',observer_id:'partner'},world=new MockWorld(),inputs=[],diagnostics=[];
 let observation=()=>mockObservation(context);
 world.getObservation=async()=>{const o=observation();o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];return o;};
 const c=new Coordinator({context,observationProvider:{getObservation:world.getObservation,subscribe:()=>()=>{}},actionExecutor:world,
  actionModel:{cooperate:async (i,options)=>{inputs.push(i);return decide(i,options);}},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),onDiagnostic:(event,data)=>diagnostics.push({event,data})});
 t.after(()=>c.close());return {c,world,inputs,diagnostics,setObservation:fn=>observation=fn};
}
function assistant(c,text){const e=c.memory.add({speaker:'assistant',text,status:'confirmed'});c.cooperation.assistant(e);return e;}

test('overlapping acceptance voice retains immutable read-only offer but cannot dispatch before input settles',async t=>{
 let finish,first=true;
 const f=setup(t,i=>{
  if(i.trigger==='assistant'){
   if(first){first=false;return new Promise(r=>finish=()=>r(offer(i)));}return offer(i);
  }
  return {...base,intent:'accept',basis:'proposal_acceptance',proposal_id:i.ledger.proposal?.id??null,evidence_ids:[i.user_turns.at(-1).utterance_id],next_step:'s1'};
 });
 assistant(f.c,'내가 저 지점까지 가서 볼까?');await until(()=>finish);
 f.c.holdVoiceInput('accept');f.c.submit({command_id:'accept',text:'응, 부탁해.'});finish();
 await until(()=>!f.c.cooperation.busy);assert.ok(f.c.cooperation.memory.proposal,'spoken offer must survive pending acceptance');assert.equal(f.world.executions.length,0);
 f.c.releaseVoiceInput('accept');await until(()=>f.world.executions.length===1);assert.equal(f.world.command.action.target_id,'fixture_exit');
});

test('pending information question is consumed without erasing the earlier unexecuted instruction',async t=>{
 let finish,first=true;
 const f=setup(t,i=>{
  if(first){first=false;return new Promise(r=>finish=()=>r(request(i)));}
  return i.user_turns.at(-1)?.text==='주변은 어때?'?{...base,evidence_ids:[i.user_turns.at(-1).utterance_id]}:request(i);
 });
 f.c.submit({command_id:'move',text:'관찰 지점까지 가 줘.'});await until(()=>finish);
 f.c.submit({command_id:'question',text:'주변은 어때?'});finish();await until(()=>!f.c.cooperation.busy);
 await until(()=>f.world.executions.length===1);assert.equal(f.world.command.action.target_id,'fixture_exit');
 assert.equal(f.world.cancellations.length,0);assert.equal(f.world.executions.length,1);
});

test('explicit cancellation during offer compilation cannot publish or execute a late proposal',async t=>{
 let finish;const f=setup(t,i=>new Promise(r=>finish=()=>r(offer(i))));
 assistant(f.c,'그 장치는 내가 맡아볼까?');await until(()=>finish);f.c.cancel();finish();
 await until(()=>!f.c.cooperation.busy);assert.equal(f.c.cooperation.memory.proposal,null);assert.equal(f.world.executions.length,0);
});

test('a correction arriving during old interpretation executes only its new target',async t=>{
 let finish,first=true;const f=setup(t,i=>{
  if(first){first=false;return new Promise(r=>finish=()=>r({...request(i),plan:{goal:'old',steps:[{...step,target_id:'fixture_plate'}]}}));}
  return {...request(i),intent:'revise'};
 });
 f.c.submit({command_id:'old',text:'처음 지점으로 가줘.'});await until(()=>finish);
 f.c.submit({command_id:'correction',text:'아니, 출구 쪽으로 바꿔.'});finish();await until(()=>f.world.executions.length===1);
 assert.equal(f.world.command.action.target_id,'fixture_exit');assert.equal(f.world.executions.length,1);
});

for(const cancel of [false,true])test(`unresolved speech parks a not-yet-dispatched agreement; ${cancel?'cancellation revokes':'information resumes once'}`,async t=>{
 const f=setup(t,i=>i.user_turns.at(-1).text==='새 질문'?{...base,intent:cancel?'cancel':'keep',basis:cancel?'direct':'information',evidence_ids:[i.user_turns.at(-1).utterance_id]}:request(i));
 let gated=false;
 f.c.on('update',event=>{if(!gated&&event.state==='checking'){gated=true;f.c.holdVoiceInput('next');f.c.submit({command_id:'next',text:'새 질문'});f.c.releaseVoiceInput('next');}});
 f.c.submit({command_id:'original',text:'관찰 지점으로 이동'});
 await until(()=>cancel?f.c.cooperation.memory.agreement===null&&gated:f.world.executions.length===1);
 assert.equal(f.world.executions.length,cancel?0:1);assert.equal(f.c.history.some(e=>e.state==='failed'),false);
});

test('delayed ASR reserves onset order and cannot merge post-onset output into the earlier offer',async t=>{
 const f=setup(t,()=>base),d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:()=>{}});t.after(()=>d.dispose());d.useCompletedTranscription();
 const say=(id,text,start,end)=>d.transcript({type:'session.output_transcript.delta',event_id:id,delta:text,start_ms:start,end_ms:end});
 say('a','내가 저 지점으로 ',100,500);const first=f.c.memory.utterances.at(-1),order=f.c.cooperation.receipt(first).order;
 d.transcriptionStarted({id:'u',start_ms:1000});say('lag','가볼까?',500,900);say('post','그럼 가볼게.',1100,1500);
 assert.equal(first.text,'내가 저 지점으로 가볼까?');assert.equal(f.c.cooperation.receipt(first).order,order);
 assert.equal(f.c.memory.utterances.filter(x=>x.speaker==='assistant').length,2);
 d.completedTranscript({id:'u',text:'응, 그렇게 하자.',start_ms:1000,end_ms:1400,latest:true});
 const user=f.c.memory.utterances.find(x=>x.speaker==='user'),second=f.c.memory.utterances.find(x=>x.speaker==='assistant'&&x!==first);
 assert.ok(f.c.cooperation.receipt(user).order>order);assert.ok(f.c.cooperation.receipt(user).order<f.c.cooperation.receipt(second).order);
});

test('assistant silence gap gives subsequent response separate evidence without changing the first order',t=>{
 const f=setup(t,()=>base),d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:()=>{}});t.after(()=>d.dispose());d.useCompletedTranscription();
 for(const [event_id,delta,start_ms,end_ms] of [['a','도착했어.',0,700],['b','주변을 볼까?',2200,2800]])d.transcript({type:'session.output_transcript.delta',event_id,delta,start_ms,end_ms});
 assert.deepEqual(f.c.memory.utterances.map(x=>x.text),['도착했어.','주변을 볼까?']);
});

for(const confirmed of [false,true])test(`semantic physical claim uses engine evidence captured at speech (${confirmed})`,async t=>{
 const f=setup(t,i=>({...base,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,phase:'completed',action:'move_to',target_id:'fixture_exit'}]}));
 if(confirmed)f.c.operation={operation_id:'done',action:{action:'move_to',target_id:'fixture_exit'},status:'completed',result:{confirmed:true,arrived:true}};
 assistant(f.c,'나는 그 지점에 서 있어.');
 // Completion arriving later must not retroactively prove a claim made while idle.
 if(!confirmed)f.c.operation={operation_id:'late',action:{action:'move_to',target_id:'fixture_exit'},status:'completed',result:{confirmed:true,arrived:true}};
 await until(()=>f.c.cooperation.processedAssistants.size>0);
 assert.equal(f.diagnostics.some(e=>e.event==='speech.ungrounded_claim'),!confirmed);assert.equal(f.world.executions.length,0);
});

test('optional assistant timeout cannot indefinitely starve a queued user and never overlaps the model slot',async t=>{
 let running=0,peak=0;
 const f=setup(t,async(i,{signal})=>{running++;peak=Math.max(peak,running);try{
  if(i.trigger==='assistant')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{remoteWorkUnconfirmed:true})),{once:true}));
  return request(i);
 }finally{running--;}});
 f.c.actionModel.isolatedStatelessRequests=true;f.c.config.assistantModelTimeoutMs=60;
 assistant(f.c,'내가 저 지점으로 가볼까?');await until(()=>running===1);f.c.submit({command_id:'direct',text:'저기로 가 줘.'});
 await until(()=>f.world.executions.length===1);assert.equal(peak,1);assert.ok(f.diagnostics.some(x=>['cooperation.offer_unplanned','cooperation.assistant_yielded'].includes(x.event)));
});

for(const released of [false,true])test(`physical release claim requires contact release in addition to stopping (${released})`,async t=>{
 const f=setup(t,i=>({...base,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,phase:'completed',action:'release_hold',target_id:'fixture_plate'}]}));
 f.c.operation={operation_id:'hold',action:{action:'hold_plate',target_id:'fixture_plate'},status:'cancelled',result:{confirmed:true,stopped:true,released}};
 assistant(f.c,'받침에서 내려왔어.');await until(()=>f.c.cooperation.processedAssistants.size>0);
 assert.equal(f.diagnostics.some(e=>e.event==='speech.ungrounded_claim'),!released);assert.equal(f.world.executions.length,0);
});

test('repeated pre-dispatch questions do not spend physical retry budget or duplicate movement',async t=>{
 const f=setup(t,i=>i.user_turns.at(-1).text==='주변 질문'?{...base,evidence_ids:[i.user_turns.at(-1).utterance_id]}:request(i));let questions=0;
 f.c.on('update',event=>{if(event.state==='checking'&&questions<3){questions++;f.c.holdVoiceInput('question');f.c.submit({command_id:'question-'+questions,text:'주변 질문'});f.c.releaseVoiceInput('question');}});
 f.c.submit({command_id:'move',text:'관찰 지점으로 이동'});await until(()=>f.world.executions.length===1);
 assert.equal(questions,3);assert.equal(f.world.executions.length,1);assert.equal(f.c.cooperation.memory.agreement.steps[0].attempts,1);
});

test('speech verifier receives the same public spatial fields and observer identity without remembered entities',async t=>{
 const f=setup(t,()=>base);let input;
 f.setObservation(()=>{const o=mockObservation(f.c.context);o.agent_context={agent_id:'fixture_plate',observation_session:'spatial',active_scope_ids:['gallery'],experience_sequence:0,entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0,recent_experiences:[]};o.known_objects[0].view_context={player_forward_m:-1,player_right_m:0,player_distance_m:1};return o;});
 f.c.actionModel.verifySpeech=async i=>{input=i;return {verdict:'consistent'};};
 f.c.operation={operation_id:'arrived',action:{action:'move_to',target_id:'fixture_exit'},status:'completed',result:{confirmed:true,arrived:true}};
 assert.equal((await f.c.verifySpeech({operation_id:'arrived',kind:'arrived'},'도착했고 네 뒤쪽에 있어.')).verdict,'consistent');
 assert.equal(input.observer_entity_id,'fixture_plate');assert.equal(input.observation[0].view_context.player_forward_m,-1);assert.ok(input.observation[0].position);
});

for(const modelFailure of [false,true])test(`failed decisions retain truthful failure class (${modelFailure?'model':'authority'})`,async t=>{
 const f=setup(t,i=>{if(modelFailure)throw Object.assign(Error('connection failed'),{code:'model_connection_failed'});return {...request(i),evidence_ids:[]};});
 f.c.submit({command_id:'failure',text:'그쪽으로 가 줘.'});await until(()=>f.c.admission?.state==='failed');
 assert.equal(f.c.admission.reason_class,modelFailure?'model_unavailable':'decision_unverified');assert.equal(f.world.executions.length,0);
});


test('a long speech verification keeps its slot through model settlement and a possible suffix recheck',async t=>{
 const f=setup(t,()=>base);let finish;
 f.c.actionModel.verifySpeech=()=>new Promise(r=>finish=()=>r({verdict:'consistent'}));
 const checking=f.c.verifySpeech({kind:'idle',operation_id:null,query:'status'},'여기서 기다리고 있어.');
 await until(()=>finish);
 // Simulate the initial short reservation expiring during a slow real model.
 f.c.speechVerificationUntil=0;assistant(f.c,'주변을 더 살펴볼까?');
 await pause(30);assert.equal(f.inputs.length,0);assert.equal(f.c.speechVerificationActive,true);
 finish();assert.equal((await checking).verdict,'consistent');await pause(30);
 assert.equal(f.inputs.length,0,'modelSettled must not steal the next suffix check slot');
 assert.equal(f.c.speechVerificationActive,false);
 f.c.speechVerificationUntil=0;f.c.cooperation.kick();await until(()=>f.inputs.length===1);
 assert.equal(f.world.executions.length,0);
});


for(const mode of ['contact','approaching','unconfirmed','other_target'])test(`arrival as part of a hold requires same-target confirmed physical contact (${mode})`,async t=>{
 const f=setup(t,i=>({...base,basis:'none',physical_claims:[{utterance_id:i.assistant_turns[0].utterance_id,phase:'completed',action:'move_to',target_id:'fixture_plate'}]}));
 f.c.operation={operation_id:'holding',action:{action:'hold_plate',target_id:mode==='other_target'?'fixture_exit':'fixture_plate'},status:'running',phase:mode==='approaching'?'moving':'holding',result:{confirmed:mode!=='unconfirmed',plate_held:mode!=='approaching'}};
 assistant(f.c,'발판 자리에 와서 서 있어.');await until(()=>f.c.cooperation.processedAssistants.size>0);
 assert.equal(f.diagnostics.some(e=>e.event==='speech.ungrounded_claim'),mode!=='contact');assert.equal(f.world.executions.length,0);
});

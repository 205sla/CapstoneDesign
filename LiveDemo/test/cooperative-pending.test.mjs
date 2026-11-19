import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let n=0;n<500;n++){if(f())return;await pause(5);}assert.fail('pending test deadline');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const step={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const ask=i=>({...base,intent:'ask',basis:'ambiguous_reference',question:'어느 지점인가요?',candidate_ids:['fixture_plate','fixture_exit'],evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'unresolved',question_disposition:'retain'});
const info=i=>({...base,evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'retain',question_disposition:'retain'});
const request=i=>({...base,intent:'request',basis:'direct',plan:{goal:'inspect waypoint',steps:[step]},evidence_ids:[i.user_turns.at(-1).utterance_id],next_step:'s1',pending_disposition:'supersede',question_disposition:'answer'});
function setup(t,decide,settings={}){
 const context={session_id:'pending',map_instance_id:'courtyard',observer_id:'partner'},world=new MockWorld(),inputs=[],events=[];
 let observation=()=>mockObservation(context);
 world.getObservation=async()=>{const o=observation();o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];return o;};
 const c=new Coordinator({context,observationProvider:{getObservation:world.getObservation,subscribe:()=>()=>{}},actionExecutor:world,
 actionModel:{cooperate:async(i,o)=>{inputs.push(i);return decide(i,o);}},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',...settings}),onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>c.close());return {c,world,inputs,events,setObservation:fn=>observation=fn};
}
function say(c,text){const e=c.memory.add({speaker:'assistant',text,status:'confirmed'});c.cooperation.assistant(e);return e;}
test('Test1016 can resume an answer to the same open question after a repeated request during planning',async t=>{
 let resolveAnswer;
 const f=setup(t,i=>{
   if(!i.open_question)return ask(i);
   if(i.pending_request){assert.equal(i.pending_request.reusable,true);return info(i);}
   return new Promise(resolve=>{resolveAnswer=()=>resolve(request(i));});
 },{COORD_TEST1016_TURNS:'1'});
 f.c.submit({command_id:'ambiguous',text:'저쪽 길로 가 줘.'});
 await until(()=>f.c.cooperation.openQuestion);
 f.c.submit({command_id:'point',text:'출구 쪽으로.'});await until(()=>resolveAnswer);
 f.c.holdVoiceInput('more');resolveAnswer();await until(()=>f.c.cooperation.provisional);
 f.c.submit({command_id:'again',text:'응, 그 출구야.'});f.c.releaseVoiceInput('more');
 await until(()=>f.world.executions.length===1);
 assert.ok(f.events.some(e=>e.event==='cooperation.provisional_resumed'));
 assert.equal(f.c.cooperation.openQuestion,null);
 assert.equal(f.inputs.filter(i=>i.trigger==='user').length,3);
});
test('a clue arriving before a drafted question is spoken joins the original request without authorizing the draft',async t=>{
 let finish;
 const f=setup(t,i=>!finish?new Promise(r=>{finish=()=>r(ask(i));}):request(i));
 f.c.submit({command_id:'original',text:'Approach the marker.'});await until(()=>finish);
 f.c.holdVoiceInput('clue');finish();await until(()=>f.c.cooperation.provisional);
 f.c.submit({command_id:'clue',text:'The one by the garden exit.'});
 f.c.releaseVoiceInput('clue');await until(()=>f.world.executions.length===1);
 assert.deepEqual(f.inputs[1].user_turns.map(t=>t.text),['Approach the marker.','The one by the garden exit.']);
 assert.equal(f.inputs[1].pending_request,undefined);
 assert.equal(f.events.filter(e=>e.event==='cooperation.clarification_opened').length,0);
 assert.equal(f.world.executions[0].action.target_id,'fixture_exit');
});
for(const onsetOnly of [true,false])test(`in-flight result survives speech; original evaluation is used once (${onsetOnly})`,async t=>{
 let finish,signal,active=0,peak=0;
 const f=setup(t,async(i,o)=>{active++;peak=Math.max(peak,active);try{if(!finish){signal=o.signal;return await new Promise(r=>finish=()=>r(request(i)));}return info(i);}finally{active--;}});
 f.c.submit({command_id:'move',text:'Go to the courtyard exit.'});await until(()=>finish);
 f.c.holdVoiceInput('next');if(!onsetOnly)f.c.submit({command_id:'info',text:'What can you see?'});
 assert.equal(signal.aborted,false);finish();await until(()=>f.c.cooperation.provisional);assert.equal(f.world.executions.length,0);
 f.c.releaseVoiceInput('next');await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs.filter(i=>i.user_turns.length===1&&i.user_turns[0].text.startsWith('Go')).length,1);
 assert.equal(f.inputs.length,onsetOnly?1:2);assert.equal(peak,1);
 assert.ok(f.events.some(e=>e.event==='cooperation.provisional_resumed'));
});
test('three overlapping information turns make durable progress without recomputing original',async t=>{
 const releases=[];const f=setup(t,i=>new Promise(r=>releases.push(()=>r(i.pending_request?info(i):request(i)))));
 f.c.submit({command_id:'move',text:'Move to exit'});await until(()=>releases.length===1);
 f.c.submit({command_id:'q1',text:'What is nearby?'});releases[0]();await until(()=>releases.length===2);
 f.c.submit({command_id:'q2',text:'And the other side?'});releases[1]();await until(()=>releases.length===3);
 f.c.submit({command_id:'q3',text:'Okay'});releases[2]();await until(()=>releases.length===4);releases[3]();
 await until(()=>f.world.executions.length===1);assert.equal(f.inputs.length,4);assert.equal(f.inputs.filter(i=>!i.pending_request).length,1);
});
for(const mode of ['correction','cancel','detach','withdraw'])test(`late provisional cannot override ${mode}`,async t=>{
 let finish;const f=setup(t,i=>!finish?new Promise(r=>finish=()=>r(request(i))):mode==='cancel'?{...info(i),intent:'cancel',basis:'direct',pending_disposition:'withdraw'}:{...request(i),intent:'revise'});
 const original=f.c.memory.add({speaker:'user',text:'First target'});
 f.c.submit({command_id:'original',text:'First target',source:'voice_transcribed',utterance_ids:[original.utterance_id]});await until(()=>finish);
 if(mode==='detach')f.c.cooperation.detachDialogue();else if(mode==='withdraw')f.c.withdraw('original');
 else f.c.submit({command_id:'new',text:mode});
 finish();await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,mode==='correction'?1:0);
 if(mode==='correction')assert.equal(f.world.command.action.target_id,'fixture_exit');
});
test('changed device state invalidates a provisional before re-evaluation',async t=>{
 let finish,n=0;const f=setup(t,i=>{n++;if(n===1)return new Promise(r=>finish=()=>r(request(i)));return info(i);});
 f.c.submit({command_id:'move',text:'Move there'});await until(()=>finish);f.c.holdVoiceInput('q');finish();await until(()=>f.c.cooperation.provisional);
 f.setObservation(()=>{const o=mockObservation(f.c.context);o.known_objects[1].state.open=true;return o;});f.c.releaseVoiceInput('q');
 await until(()=>n===2&&!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
 assert.ok(f.events.some(e=>e.data.reason==='public_or_execution_changed'));
});
for(const kind of ['provisional','deferred'])test(`unresolved clarification blocks ${kind} and expiry never executes`,async t=>{
 let finish,first=true;const f=setup(t,i=>{if(first){first=false;return kind==='provisional'?new Promise(r=>finish=()=>r(request(i))):request(i);}return ask(i);});
 if(kind==='deferred')f.c.on('update',e=>{if(e.state==='checking'&&!finish){finish=true;f.c.holdVoiceInput('q');f.c.submit({command_id:'q',text:'Actually, the other one?'});f.c.releaseVoiceInput('q');}});
 f.c.submit({command_id:'move',text:'Move there'});
 if(kind==='provisional'){await until(()=>finish);f.c.submit({command_id:'q',text:'Actually, the other one?'});finish();}
 await until(()=>f.c.cooperation.openQuestion&&!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
 f.c.cooperation.openQuestion.createdAt-=61000;f.c.cooperation.expirePending();f.c.cooperation.kick();await pause(25);
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.deferred,null);
});
test('question survives side conversation and own answer; only later user resolves original request',async t=>{
 const f=setup(t,i=>i.trigger==='assistant'?{...base,basis:'none',intent:'propose',plan:{goal:'own answer',steps:[step]},evidence_ids:i.assistant_turns.map(t=>t.utterance_id)}:
   i.user_turns.at(-1).text==='go there'?ask(i):i.user_turns.at(-1).text==='what is nearby?'?info(i):request(i));
 f.c.submit({command_id:'ambiguous',text:'go there'});await until(()=>f.c.cooperation.openQuestion);const id=f.c.cooperation.openQuestion.id;
 f.c.submit({command_id:'info',text:'what is nearby?'});await until(()=>!f.c.cooperation.busy&&f.c.cooperation.users.length===0);
 assert.equal(f.c.cooperation.openQuestion.id,id);say(f.c,'Yes, that one. I am going now.');
 await until(()=>f.c.cooperation.processedAssistants.size);assert.equal(f.c.cooperation.memory.proposal,null);assert.equal(f.c.cooperation.openQuestion.id,id);
 f.c.submit({command_id:'answer',text:'the exit waypoint'});await until(()=>f.world.executions.length===1);
 const input=f.inputs.at(-1);assert.equal(input.open_question.id,id);assert.equal(input.open_question.source_turns[0].text,'go there');assert.equal(f.c.cooperation.openQuestion,null);
});
test('a new unrelated target cannot masquerade as answering the open question',async t=>{
 const f=setup(t,i=>i.open_question?request(i):{...ask(i),candidate_ids:['fixture_plate']});
 f.c.submit({command_id:'q',text:'which plate'});await until(()=>f.c.cooperation.openQuestion);
 f.c.submit({command_id:'bad',text:'yes'});await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);assert.ok(f.c.cooperation.openQuestion);
});
test('old evidence in a retain decision is rejected visibly and never consumes the original silently',async t=>{
 let finish,n=0;const f=setup(t,i=>{n++;if(n===1)return new Promise(r=>finish=()=>r(request(i)));if(n===2)return {...info(i),evidence_ids:[i.user_turns[0].utterance_id]};return info(i);});
 f.c.submit({command_id:'old',text:'move'});await until(()=>finish);f.c.submit({command_id:'new',text:'question'});finish();await until(()=>!f.c.cooperation.busy);
 assert.ok(f.events.some(e=>e.event==='cooperation.disposition_rejected'));assert.equal(f.world.executions.length,0);
});
test('pending user followup precedes routine audit while retaining preceding offer evidence',async t=>{
 let finish,seenOffer;const f=setup(t,i=>{if(i.trigger==='assistant')return {...base,basis:'none',intent:'propose',plan:{goal:'offer',steps:[step]},evidence_ids:i.assistant_turns.map(t=>t.utterance_id)};
 if(!finish)return new Promise(r=>finish=()=>r(request(i)));seenOffer=i.pending_offers;return info(i);});
 const a=say(f.c,'Could I check the exit?');f.c.cooperation.assistants.get(a.utterance_id).received_at-=5000;f.c.cooperation.assistants.get(a.utterance_id).settle_at=0;
 f.c.submit({command_id:'old',text:'go'});await until(()=>finish);f.c.submit({command_id:'info',text:'where'});finish();await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs[1].trigger,'user');assert.ok(seenOffer.some(o=>o.utterance_id===a.utterance_id));
 assert.equal(f.events.some(e=>e.event==='cooperation.changed'&&e.data.reason==='proposed'),false);
});
test('native authority receives deduplicated silent request states within append capacity',t=>{
 const f=setup(t,()=>base),sent=[],d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:m=>sent.push(m)});t.after(()=>d.dispose());d.useCompletedTranscription();
 const e={command_id:'one',task_id:'one',state:'assessing'};d.requestListener(e);d.requestListener(e);d.requestListener({...e,state:'unchanged'});
 const facts=sent.filter(m=>m.content?.startsWith('companion_request'));
 assert.equal(facts.length,2);assert.ok(facts.every(m=>m.type==='session.thinking.append'));assert.ok(facts[1].content.includes('no_action'));
 for(let n=0;n<40;n++)d.requestListener({...e,command_id:'many'+n});assert.ok(d.pending.size<=31);
});

for(const boundary of ['scope','ttl','transcript','operation'])test(`provisional rechecks ${boundary} before authorization`,async t=>{
 let finish,n=0;const f=setup(t,i=>++n===1?new Promise(r=>finish=()=>r(request(i))):info(i));
 f.c.submit({command_id:'move',text:'Move there'});await until(()=>finish);f.c.holdVoiceInput('speech');finish();await until(()=>f.c.cooperation.provisional);
 if(boundary==='scope')f.setObservation(()=>{const o=mockObservation(f.c.context);o.agent_context={agent_id:'observer',observation_session:'changed',active_scope_ids:['other'],experience_sequence:0,recent_experiences:[],entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0};return o;});
 if(boundary==='ttl')f.c.cooperation.provisional.returnedAt-=46000;
 if(boundary==='transcript')f.c.memory.utterances[0].text='Corrected evidence';
 if(boundary==='operation')f.c.operation={operation_id:'other',status:'completed',action:{action:'move_to',target_id:'fixture_plate'},result:{confirmed:true,arrived:true}};
 f.c.releaseVoiceInput('speech');await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);
 assert.ok(f.events.some(e=>e.event==='cooperation.provisional_discarded'));
});
test('a question expiring during answer inference cannot authorize the late answer',async t=>{
 let finish;const f=setup(t,i=>i.open_question?new Promise(r=>finish=()=>r(request(i))):ask(i));
 f.c.submit({command_id:'question',text:'go there'});await until(()=>f.c.cooperation.openQuestion);
 f.c.submit({command_id:'answer',text:'exit'});await until(()=>finish);f.c.cooperation.openQuestion.createdAt-=61000;finish();
 await until(()=>!f.c.cooperation.busy);assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.openQuestion,null);
 assert.equal(f.c.admission.reason,'clarification_expired_or_replaced');
});

test('unrelated person movement does not recompile a bound stationary destination',async t=>{
 let finish,n=0,moved=false;const f=setup(t,i=>++n===1?new Promise(r=>finish=()=>r(request(i))):info(i));
 f.setObservation(()=>{const o=mockObservation(f.c.context);o.known_objects.push({id:'person',kind:'player',label:'person',position:[moved?100:0,0,0],visibility:'visible',state:{role:'player'}});return o;});
 f.c.submit({command_id:'move',text:'go to exit'});await until(()=>finish);f.c.holdVoiceInput('speech');finish();await until(()=>f.c.cooperation.provisional);
 moved=true;f.c.releaseVoiceInput('speech');await until(()=>f.world.executions.length===1);assert.equal(n,1);
});
test('a cached replacement cannot release a hold after the dependent person moved',async t=>{
 let finish,n=0,moved=false;const f=setup(t,i=>++n===1?new Promise(r=>finish=()=>r({...request(i),hold_transition:'replace_safe'})):info(i));
 f.c.operation={operation_id:'hold',status:'running',phase:'holding',action:{action:'hold_plate',target_id:'fixture_plate'},result:{confirmed:true,plate_held:true}};
 f.setObservation(()=>{const o=mockObservation(f.c.context);o.known_objects.push({id:'person',kind:'player',label:'person',position:[moved?100:0,0,0],visibility:'visible',state:{role:'player'}});return o;});
 f.c.submit({command_id:'replace',text:'come over'});await until(()=>finish);f.c.holdVoiceInput('speech');finish();await until(()=>f.c.cooperation.provisional);
 moved=true;f.c.releaseVoiceInput('speech');await until(()=>n===2&&!f.c.cooperation.busy);assert.equal(f.world.cancellations.length,0);assert.equal(f.world.executions.length,0);
});

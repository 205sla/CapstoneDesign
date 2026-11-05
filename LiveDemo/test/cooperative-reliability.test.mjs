import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
import {CooperativeMemory} from '../src/coordinator/cooperative-memory.mjs';
import {auditCompanionClaims} from '../src/coordinator/companion-claims.mjs';
import {companionFactMessages} from '../src/coordinator/companion-facts.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<300;i++){if(fn())return;await pause(10);}assert.fail('reliability condition timed out');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const move={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const hold={...move,action:'hold_plate',target_id:'fixture_plate'};
const answer=(i,steps=[move])=>({...base,intent:'request',basis:'direct',plan:{goal:'help partner',steps},evidence_ids:[i.user_turns.at(-1).utterance_id],next_step:steps[0].key});
function fixture(t,decide=()=>base){
 const context={session_id:'reliability',map_instance_id:'map',observer_id:'companion'},world=new MockWorld(),inputs=[],sent=[];
 const c=new Coordinator({context,config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),observationProvider:{getObservation:async()=>{
  const o=mockObservation(context);o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};o.available_actions[0].arguments={until:'cancelled'};o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];return o;
 },subscribe:()=>()=>{}},actionExecutor:world,actionModel:{cooperate:async i=>{inputs.push(i);return decide(i);}}});
 t.after(()=>c.close());return {c,world,inputs,sent};
}
test('a separate rejected audio item preserves the preceding valid transcript without executing it',async t=>{
 const f=fixture(t,i=>answer(i));const d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:e=>f.sent.push(e)});t.after(()=>d.dispose());d.useCompletedTranscription();
 d.transcriptionStarted({id:1,start_ms:100});d.transcriptionStarted({id:2,start_ms:600});
 d.completedTranscript({id:1,item_id:'valid',text:'관찰 지점으로 와 줘.',start_ms:100,end_ms:500,latest:false});
 const id=d.turnBuffer.snapshot().find(x=>x.text.includes('관찰')).utterance_id;
 d.rejectTranscription({id:2,item_id:'noise',reason:'no_recognized_speech'});await pause(50);
 assert.equal(d.turnBuffer.snapshot().find(x=>x.utterance_id===id).state,'held');
 assert.equal(f.world.executions.length,0);assert.equal(d.turnBuffer.pending().length,0);
});

test('long UTF8 facts keep full IDs, conditions and labels within each transport frame',()=>{
 const fact={agreement_id:'agreement-unique',revision:99,goal:'긴 설명😃'.repeat(80),conditions:[{target_id:'아주 긴 대상'.repeat(20),equals:true}]};
 const frames=companionFactMessages('companion_role',fact);assert.ok(frames.length>1);
 const parts=frames.map(s=>{assert.ok(Buffer.byteLength(s)<=390);return JSON.parse(s.slice('companion_fact_part '.length));});
 assert.ok(parts.every(p=>p.id===parts[0].id&&p.total===parts.length));
 assert.equal(parts.map(p=>p.text).join(''),`companion_role ${JSON.stringify(fact)}`);
});

test('same held role reauthorization carries observations without executing twice',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?answer(i,[hold]):base);f.c.submit({command_id:'first',text:'받침을 맡아 줘.'});
 await until(()=>f.world.executions.length===1);f.world.advance('holding');await until(()=>!f.c.cooperation.busy);
 const step=f.c.cooperation.memory.agreement.steps[0];step.observed_effects=[{target_id:'fixture_exit',key:'open',before:false,during:true,causal_proof:false}];
 const original=step.operation_id,baseline=structuredClone(step.public_baseline);
 f.c.submit({command_id:'extend',text:'그 받침을 유지하는 역할을 계속 맡아 줘.'});
 await until(()=>f.c.admission?.command_id==='extend'&&f.c.admission.state==='unchanged');
 const next=f.c.cooperation.memory.agreement.steps[0];assert.equal(next.operation_id,original);assert.equal(next.observed_effects.length,1);
 assert.deepEqual(next.public_baseline,baseline);assert.equal(f.world.executions.length,1);assert.equal(f.world.cancellations.length,0);
});

test('a safe replacement judgment cannot release a hold after relevant evidence changed during inference',async t=>{
 let resolve,position=100;const f=fixture(t,i=>i.trigger!=='user'?base:i.user_turns.at(-1).text==='유지'?answer(i,[hold]):new Promise(r=>resolve=()=>r({...answer(i),hold_transition:'replace_safe'})));
 const get=f.c.observationProvider.getObservation;f.c.observationProvider.getObservation=async()=>{const o=await get();o.known_objects.push({id:'person',label:'partner',kind:'character',visibility:'visible',position:[position,0,0],state:{role:'player'}});return o;};
 f.c.submit({command_id:'hold',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.submit({command_id:'move',text:'합류해 줘.'});await until(()=>resolve);position=900;resolve();
 await until(()=>f.c.admission.state==='asking');assert.equal(f.world.cancellations.length,0);assert.equal(f.world.executions.length,1);
});

test('accepting an extension of the same dependent hold preserves contact and does not ask to release',async t=>{
 const f=fixture(t,i=>i.trigger!=='user'?base:i.pending_offers.length?
  {...answer(i,[hold]),intent:'accept',basis:'proposal_acceptance',compiled_offer:i.pending_offers[0],hold_transition:'retain'}:answer(i,[hold]));
 f.c.submit({command_id:'hold',text:'받침을 유지해 줘.'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.cooperation.memory.agreement.steps[0].observed_effects=[{target_id:'fixture_exit',key:'open',before:false,during:true,causal_proof:false}];
 f.c.holdVoiceInput('accept');const e=f.c.memory.add({speaker:'assistant',text:'내가 이 받침은 계속 맡을까?',status:'confirmed'});f.c.cooperation.assistant(e);
 f.c.submit({command_id:'yes',text:'응, 계속 맡아줘.'});f.c.releaseVoiceInput('accept');
 await until(()=>f.c.admission?.command_id==='yes'&&f.c.admission.state==='unchanged');
 assert.equal(f.world.executions.length,1);assert.equal(f.world.cancellations.length,0);assert.equal(f.c.cooperation.memory.agreement.steps[0].status,'holding');
 assert.equal(f.c.cooperation.memory.agreement.steps[0].observed_effects.length,1);
});

test('a correction uses its own evidence instead of the latest unrelated success',t=>{
 const f=fixture(t),d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:e=>f.sent.push(e)});t.after(()=>d.dispose());
 f.c.operation={operation_id:'other',action:{action:'move_to',target_id:'fixture_exit'},status:'completed',result:{confirmed:true,arrived:true}};
 f.c.emit('speech_ungrounded',{claim:{utterance_id:'old-speech'},execution_at_speech:{status:'accepted',phase:null}});
 const packet=f.sent.find(e=>e.content.startsWith('companion_correction '));const fact=JSON.parse(packet.content.slice('companion_correction '.length));
 assert.equal(fact.actual_status,'accepted');assert.equal(fact.utterance_id,'old-speech');assert.ok(!packet.content.includes('arrived'));
 f.c.emit('speech_ungrounded',{kind:'world',claim:{utterance_id:'door-claim',target_id:'fixture_exit',key:'open'},target:'출구',verdict:'contradicts',actual_value:false});
 const correction=JSON.parse(f.sent.filter(e=>e.content.startsWith('companion_correction ')).at(-1).content.slice('companion_correction '.length));
 assert.equal(correction.actual_value,false);assert.equal(correction.target_id,'fixture_exit');
});

test('shared permissions stay valid and a world-state transition during speech stays uncertain',()=>{
 const before={id:'shared',visibility:'visible',state:{interaction_actor:'both',open:false}};
 const a=auditCompanionClaims({role_claims:[{actor:'player',action:'interact',target_id:'shared'}],state_claims:[{kind:'state',target_id:'shared',key:'open',equals:true}]},
  {public_at_speech:[before],public_at_last_delta:[{...before,state:{...before.state,open:true}}]});
 assert.deepEqual(a.map(v=>v.verdict),['consistent','unverifiable']);
});
test('pending user meaning gets a slot before commentary while retaining preceding offer evidence',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?answer(i):base);f.c.holdVoiceInput('setup');
 for(let n=0;n<8;n++){const e=f.c.memory.add({speaker:'assistant',text:`공개 관측 설명 ${n}`,status:'confirmed'});f.c.cooperation.assistant(e);}
 f.c.submit({command_id:'direct',text:'저 지점으로 와 줘.'});f.c.releaseVoiceInput('setup');
 await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs[0].trigger,'user');assert.equal(f.inputs[0].pending_offers.length,8);
});
test('scope retirement preserves actual hold evidence and later release but not future permission',()=>{
 const m=new CooperativeMemory(),o=mockObservation({session_id:'r',map_instance_id:'map',observer_id:'ai'});
 o.agent_context={observation_session:'obs',active_scope_ids:['entry','inner']};o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
 m.authorize({goal:'hold',steps:[hold]},[{speaker:'user',utterance_id:'u',text:'여기를 맡아',order:1}],o);m.start('s1','op',o);
 const op={operation_id:'op',action:{action:'hold_plate',target_id:'fixture_plate'},status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};m.execution(op);
 o.agent_context.active_scope_ids=['inner'];m.observe(o);
 assert.equal(m.agreement,null);assert.equal(m.eligible(o).length,0);assert.equal(m.mayRelease('op',o),false);
 assert.equal(m.currentCommitment(op,o).status,'holding');
 m.execution({...op,status:'cancelled',phase:null,result:{confirmed:true,stopped:true,released:true}});
 assert.equal(m.archive.at(-1).steps[0].status,'released');assert.equal(m.archive.at(-1).status,'expired');
 o.map_instance_id='restart';assert.equal(m.currentCommitment(op,o),null);
});
test('acceptance compiles only the referenced preceding offer with both provenances',async t=>{
 const f=fixture(t,i=>({...answer(i),intent:'accept',basis:'proposal_acceptance',compiled_offer:i.pending_offers[0]}));
 f.c.holdVoiceInput('setup');const offered=f.c.memory.add({speaker:'assistant',text:'저 지점은 내가 맡아볼까?',status:'confirmed'});f.c.cooperation.assistant(offered);
 f.c.submit({command_id:'yes',text:'응, 그쪽은 부탁해.'});f.c.releaseVoiceInput('setup');await until(()=>f.world.executions.length===1);
 assert.equal(f.inputs[0].trigger,'user');assert.equal(f.c.cooperation.memory.agreement.provenance[0].utterance_id,offered.utterance_id);
 assert.equal(f.c.cooperation.memory.agreement.accepted_by[0].text,'응, 그쪽은 부탁해.');
});
test('a claimed offer absent from captured pending evidence cannot authorize execution',async t=>{
 const f=fixture(t,i=>({...answer(i),intent:'accept',basis:'proposal_acceptance',compiled_offer:{utterance_id:'invented'}}));
 f.c.submit({command_id:'yes',text:'좋아.'});await until(()=>f.c.admission?.state==='asking');assert.equal(f.world.executions.length,0);
});

test('an unprocessed offer that expires during interpretation cannot gain a renewed authority',async t=>{
 let complete;const f=fixture(t,i=>new Promise(r=>complete=()=>r({...answer(i),intent:'accept',basis:'proposal_acceptance',compiled_offer:i.pending_offers[0]})));
 f.c.holdVoiceInput('setup');const e=f.c.memory.add({speaker:'assistant',text:'내가 저 지점을 맡을까?',status:'confirmed'});f.c.cooperation.assistant(e);
 f.c.submit({command_id:'accept',text:'그래.'});f.c.releaseVoiceInput('setup');await until(()=>complete);
 f.c.cooperation.memory.proposalTtlMs=0;complete();await until(()=>f.c.admission?.state==='asking');assert.equal(f.world.executions.length,0);
});

test('repeated hold revisions keep the newest dependencies after scope retirement',()=>{
 const m=new CooperativeMemory(),o=mockObservation({session_id:'r',map_instance_id:'m',observer_id:'a'});
 o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};o.agent_context={observation_session:'obs',active_scope_ids:['one']};
 const user=[{speaker:'user',utterance_id:'u',text:'유지',order:1}],plan={goal:'hold',steps:[hold]};m.authorize(plan,user,o);m.start('s1','op',o);
 const op={operation_id:'op',action:{action:'hold_plate',target_id:'fixture_plate'},status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};m.execution(op);
 m.authorize(plan,user,o);m.carryExecution('op',m.agreement.steps[0]);m.agreement.steps[0].observed_effects=[{target_id:'fixture_exit',key:'open',before:false,during:true}];
 const latest={goal:'new condition',steps:[{...hold,until:[{target_id:'fixture_exit',key:'open',equals:true}]}]};
 m.authorize(latest,user,o);m.carryExecution('op',m.agreement.steps[0]);const id=m.agreement.id;
 o.agent_context.active_scope_ids=['two'];m.observe(o);const current=m.currentCommitment(op,o);
 assert.equal(current.agreement_id,id);assert.equal(current.until.length,1);assert.equal(current.observed_effects.length,1);assert.equal(current.authority_current,false);
 m.execution({...op,status:'cancelled',result:{confirmed:true,stopped:true,released:true}});assert.equal(m.archive.at(-1).steps[0].status,'released');
});
test('public hold association is bounded, noncausal and cannot supply automatic release authority',()=>{
 let now=0;const m=new CooperativeMemory({now:()=>now}),o=mockObservation({session_id:'r',map_instance_id:'m',observer_id:'a'});
 o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};o.known_objects[1].state={powered:false,other:false};
 m.authorize({goal:'support',steps:[hold]},[{speaker:'user',utterance_id:'u',text:'받쳐줘',order:1}],o);m.start('s1','op',o);
 const op={operation_id:'op',action:{action:'hold_plate',target_id:'fixture_plate'},status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};
 m.execution(op);m.observeHoldEffects(op,o);o.known_objects[1].state.powered=true;now=500;m.observeHoldEffects(op,o);
 const evidence=m.currentCommitment(op,o).observed_effects;assert.equal(evidence.length,1);assert.equal(evidence[0].causal_proof,false);
 assert.equal(m.mayRelease('op',o),false);now=2500;o.known_objects[1].state.other=true;m.observeHoldEffects(op,o);
 assert.equal(m.currentCommitment(op,o).observed_effects.length,1);
});
test('role audit distinguishes forbidden, observed allowed, and unobserved assignment; passage is not a move completion',()=>{
 const turn={public_at_speech:[{id:'support',label:'받침',visibility:'visible',state:{interaction_actor:'ai',powered:false}}]};
 const result=auditCompanionClaims({role_claims:[{actor:'player',action:'hold_plate',target_id:'support'},{actor:'ai',action:'hold_plate',target_id:'support'},{actor:'player',action:'hold_plate',target_id:null}],
  state_claims:[{kind:'state',target_id:'support',key:'powered',equals:true},{kind:'passage',target_id:'support',key:null,equals:null}]},turn);
 assert.deepEqual(result.map(x=>x.verdict),['contradicts','consistent','unverifiable','contradicts','unverifiable']);
});

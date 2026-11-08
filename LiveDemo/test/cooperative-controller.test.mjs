import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<250;i++){if(fn())return;await pause(10);}assert.fail('cooperative timeout');}
const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const hold={key:'h',actor:'ai',activation:'immediate',action:'hold_plate',target_id:'fixture_plate',after:[],when:[],until:[{target_id:'fixture_exit',key:'open',equals:true}],desired_active:null};
const join={key:'j',actor:'ai',activation:'immediate',action:'move_to',target_id:'fixture_exit',after:['h'],when:[],until:[],desired_active:null};
function fixture(t,decide){
 const context={session_id:'coop',map_instance_id:'room',observer_id:'agent'},world=new MockWorld();let opened=false,moveAvailable=true;
 world.getObservation=async()=>{
  const o=mockObservation(context);o.known_objects[0].state={kind:'plate',interaction_actor:'ai',pressed:false};o.known_objects[1].state.open=opened;
  o.available_actions[0].arguments={until:'cancelled'};o.available_actions[0].depends_on=['fixture_plate'];
  o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];
  if(!moveAvailable)o.available_actions.splice(1,1);
  o.execution_idle=!c.operation||['completed','failed','cancelled'].includes(c.operation.status);
  if(!o.execution_idle)o.available_actions=[];
  return o;
 };
 world.cancel=async command=>{world.cancellations.push(command);world.report('cancelled',null,{confirmed:true,detail:'physical exit fixture',stopped:true,released:true});};
 const inputs=[],model={cooperate:async input=>{inputs.push(input);return decide(input);}};
 const c=new Coordinator({context,observationProvider:{getObservation:world.getObservation,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,
  config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'})});
 t.after(()=>c.close());return {c,world,inputs,open:()=>{opened=true;c.cooperation.changed();},
  moveAvailable:value=>{moveAvailable=value;c.cooperation.changed();}};
}
const request=(input,steps)=>({...base,intent:'request',basis:'direct',plan:{goal:'함께 진행하기',steps},evidence_ids:input.user_turns.map(t=>t.utterance_id),next_step:steps[0].key});
test('reactive hold waits for release evidence and a fresh move affordance without a world model call',async t=>{
 const f=fixture(t,input=>{
  assert.equal(input.trigger,'user');
  return {...request(input,[hold,join]),reactive_hold:true};
 });
 f.world.cancel=async command=>{f.world.cancellations.push(command);};
 f.c.submit({command_id:'hold',text:'발판을 맡아줘.'});
 await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.moveAvailable(false);f.open();
 await until(()=>f.world.cancellations.length===1);
 assert.equal(f.world.executions.length,1);
 f.world.report('cancelled',null,{confirmed:true,detail:'release evidence',stopped:true,released:true});
 await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,1);
 assert.equal(f.c.cooperation.memory.agreement.steps[1].status,'pending');
 f.moveAvailable(true);
 await until(()=>f.world.executions.length===2);
 assert.equal(f.world.command.action.action,'move_to');
 assert.equal(f.inputs.length,1);
});
test('typed roles dispatch through existing preflight, hold survives questions, public change releases then reunites once',async t=>{
 const f=fixture(t,input=>{
  if(input.trigger==='user')return input.user_turns.at(-1).text==='역할 합의'?request(input,[hold,join]):base;
  if(input.release_permitted)return {...base,release:true};
  return {...base,next_step:input.eligible_steps[0]??null};
 });
 f.c.submit({command_id:'agreement',text:'역할 합의'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.submit({command_id:'question',text:'지금 바깥 풍경은 어때?'});await until(()=>f.c.admission?.state==='unchanged');
 assert.equal(f.world.cancellations.length,0);assert.equal(f.c.operation.phase,'holding');
 f.open();await until(()=>f.world.executions.length===2);assert.equal(f.world.cancellations.length,1);
 assert.equal(f.world.command.action.action,'move_to');assert.equal(f.c.results[0].result.released,true);
 f.world.report('completed',null,{confirmed:true,detail:'arrived fixture',arrived:true});await pause(800);
 assert.equal(f.world.executions.length,2);assert.equal(f.c.cooperation.memory.agreement,null);
 let speechInput;f.c.actionModel.verifySpeech=async input=>{speechInput=input;return {verdict:'consistent'};};
 await f.c.verifySpeech({kind:'arrived',operation_id:f.c.operation.operation_id,query:'status'},'발판에서 내려와 네 곁에 도착했어.');
 assert.equal(speechInput.related_results.length,1);assert.equal(speechInput.related_results[0].result.released,true);
 assert.equal(speechInput.evidence.result.arrived,true);assert.equal(f.world.executions.length,2);
});
test('same command ID cannot repeat a physical action',async t=>{
 const f=fixture(t,i=>request(i,[{...join,after:[]}]));
 f.c.submit({command_id:'same',text:'같이 가자'});await until(()=>f.world.executions.length===1);
 f.c.submit({command_id:'same',text:'같이 가자'});assert.equal(f.world.executions.length,1);assert.equal(f.inputs.length,1);
});
test('late semantic result after explicit cancellation cannot create an agreement or execution',async t=>{
 let resolve,input;const f=fixture(t,i=>{input=i;return new Promise(r=>resolve=r);});
 f.c.submit({command_id:'old',text:'여기는 네가 맡아'});await until(()=>resolve);f.c.cancel();
 resolve(request(input,[hold]));await until(()=>!f.c.cooperation.busy);
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.memory.agreement,null);
});
test('assistant proposal alone cannot execute, later user acceptance uses exact proposal target',async t=>{
 const f=fixture(t,i=>i.trigger==='assistant'?{...base,intent:'propose',plan:{goal:'가까이 보기',steps:[{...join,after:[]}]},evidence_ids:i.assistant_turns.map(t=>t.utterance_id)}:
  {...base,intent:'accept',basis:'proposal_acceptance',proposal_id:i.ledger.proposal.id,evidence_ids:i.user_turns.map(t=>t.utterance_id),next_step:'j'});
 const entry=f.c.memory.add({speaker:'assistant',text:'그쪽은 내가 볼까?'});f.c.cooperation.assistant(entry);f.c.cooperation.kick();
 await until(()=>f.c.cooperation.memory.proposal);assert.equal(f.world.executions.length,0);
 f.c.submit({command_id:'accept',text:'응 그러자'});await until(()=>f.world.executions.length===1);
 assert.equal(f.world.command.action.target_id,'fixture_exit');assert.equal(f.c.cooperation.memory.agreement.accepted_by[0].text,'응 그러자');
});
test('unconfirmed release blocks continuation and does not report success',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?request(i,[hold,join]):{...base,release:i.release_permitted});
 f.world.cancel=async()=>{f.world.cancellations.push(1);f.world.report('cancelled',null,{confirmed:true,detail:'missing release',stopped:true});};
 f.c.submit({command_id:'hold',text:'맡고 나중에 합류'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.open();await until(()=>f.world.cancellations.length===1);await pause(800);
 assert.equal(f.world.executions.length,1);assert.equal(f.c.operation.status,'running');assert.equal(f.c.cooperation.memory.agreement.steps[0].status,'holding');
});

test('withdraw removes a voice correction from the queue and invalidates its in-flight response',async t=>{
 let finish,input;const f=fixture(t,i=>{input=i;return new Promise(r=>finish=r);});
 f.c.submit({command_id:'withdrawn',text:'이전 말'});await until(()=>finish);f.c.withdraw('withdrawn');
 finish(request(input,[hold]));await until(()=>!f.c.cooperation.busy);
 assert.equal(f.c.cooperation.users.length,0);assert.equal(f.world.executions.length,0);
});

test('continuous world notifications are coalesced without starving the release',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?request(i,[hold,join]):{...base,release:i.release_permitted,next_step:i.release_permitted?null:i.eligible_steps[0]??null});
 f.c.submit({command_id:'start',text:'역할 합의'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 const tick=setInterval(()=>f.c.cooperation.changed(),20);t.after(()=>clearInterval(tick));f.open();
 await until(()=>f.world.executions.length===2);assert.equal(f.world.cancellations.length,1);
});

test('premature signal does not persist authorization while an unrelated hold is active',async t=>{
 const future={...join,after:[],activation:'user_signal'};
 const f=fixture(t,i=>i.user_turns.at(-1)?.text==='시작'?request(i,[hold,future]):{...base,basis:'agreement_signal',next_step:'j'});
 f.c.submit({command_id:'start',text:'시작'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.submit({command_id:'signal',text:'이제 이쪽'});await until(()=>f.c.admission?.state==='asking');
 assert.equal(f.c.cooperation.memory.agreement.steps[1].signal_evidence,undefined);assert.equal(f.world.cancellations.length,0);
});

test('physical replacement uses the already chosen step without a second semantic decision',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?{...request(i,i.user_turns.at(-1).text==='유지'?[hold]:[{...join,after:[]}]),hold_transition:'release_explicit'}:base);
 const notices=[];f.c.on('request_update',e=>notices.push(e));
 f.c.submit({command_id:'old',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.submit({command_id:'new',text:'대신 이동'});await until(()=>f.world.executions.length===2);
 assert.equal(f.world.command.action.action,'move_to');assert.equal(f.inputs.filter(i=>i.trigger==='world').length,0);
 assert.ok(!notices.some(n=>n.command_id==='new'&&n.state==='cancelled'));
});

test('an acknowledgement arriving before a proposal cannot authorize that later proposal',async t=>{
 let release;const f=fixture(t,async i=>{
  if(i.trigger==='assistant')return {...base,intent:'propose',plan:{goal:'도움',steps:[{...join,after:[]}]},evidence_ids:i.assistant_turns.map(t=>t.utterance_id)};
  if(!i.ledger.proposal&&!release)await new Promise(r=>release=r);
  return {...base,intent:'accept',basis:'proposal_acceptance',proposal_id:f.c.cooperation.memory.proposal?.id??null,evidence_ids:i.user_turns.map(t=>t.utterance_id),next_step:'j'};
 });
 f.c.submit({command_id:'early',text:'응'});await until(()=>release);
 const e=f.c.memory.add({speaker:'assistant',text:'내가 저기로 갈까?'});f.c.cooperation.assistant(e);
 // A new receipt invalidates old interpretation; retry keeps original arrival order.
 f.c.cooperation.generation++;release();await until(()=>f.c.admission?.state==='asking');
 assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.memory.agreement,null);
});

test('accepted public release gets the next free slot ahead of a growing commentary backlog',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?request(i,[hold,join]):i.trigger==='world'?{...base,basis:'none',release:i.release_permitted,next_step:i.release_permitted?null:i.eligible_steps[0]??null}:{...base,basis:'none'});
 f.c.submit({command_id:'role',text:'유지한 뒤 문이 열리면 합류'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 const before=f.inputs.length;
 for(let n=0;n<12;n++){const e=f.c.memory.add({speaker:'assistant',text:`주변 설명 ${n}`,status:'confirmed'});f.c.cooperation.assistant(e);}
 f.open();await until(()=>f.world.executions.length===2);
 assert.equal(f.inputs[before].trigger,'world');assert.equal(f.world.cancellations.length,1);assert.equal(f.world.command.action.action,'move_to');
});

test('adding a conditional follow-up retains exact physical hold ownership without duplicate entry',async t=>{
 const f=fixture(t,i=>i.trigger==='user'?request(i,i.user_turns.at(-1).text==='유지'?[{...hold,until:[]}]:[hold,join]):{...base,release:i.release_permitted,next_step:i.release_permitted?null:i.eligible_steps[0]??null});
 f.c.submit({command_id:'start',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');const op=f.c.operation.operation_id;
 f.c.submit({command_id:'extend',text:'조건이 되면 합류'});await until(()=>f.c.admission?.state==='unchanged');
 assert.equal(f.c.operation.operation_id,op);assert.equal(f.world.executions.length,1);assert.equal(f.world.cancellations.length,0);
 assert.equal(f.c.cooperation.memory.agreement.steps[0].operation_id,op);
 assert.equal(f.c.cooperation.memory.agreement.steps[0].contact_confirmed,true);
 f.open();await until(()=>f.world.executions.length===2);
 assert.equal(f.world.cancellations.length,1);assert.equal(f.world.command.action.action,'move_to');
});

test('cancellation requires direct authority and cancelling an idle session settles without a fake stop',async t=>{
 const f=fixture(t,i=>i.user_turns.at(-1).text==='시작'?request(i,[hold]):{...base,intent:'cancel',basis:'information',evidence_ids:i.user_turns.map(t=>t.utterance_id)});
 f.c.submit({command_id:'start',text:'시작'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.submit({command_id:'bad-cancel',text:'상태 질문'});await until(()=>f.c.admission?.state==='asking');assert.equal(f.world.cancellations.length,0);
 const g=fixture(t,i=>({...base,intent:'cancel',basis:'direct',evidence_ids:i.user_turns.map(t=>t.utterance_id)}));
 g.c.submit({command_id:'idle-cancel',text:'이제 쉬어도 돼'});await until(()=>g.c.admission?.state==='unchanged');assert.equal(g.world.cancellations.length,0);assert.equal(g.c.operation,null);
});

test('already satisfied goal ends admission without repeating a toggle or claiming an action',async t=>{
 const step={...hold,action:'interact',until:[],desired_active:true};const f=fixture(t,i=>request(i,[step]));
 const get=f.c.observationProvider.getObservation;f.c.observationProvider.getObservation=async(...args)=>{const o=await get(...args);o.known_objects[0].state={kind:'lever',interaction_actor:'ai',device_active:true};o.available_actions[0].action='interact';o.available_actions[0].arguments={};return o;};
 f.c.submit({command_id:'already',text:'켜 줘'});await until(()=>f.c.admission?.state==='unchanged');assert.equal(f.world.executions.length,0);assert.equal(f.c.cooperation.memory.agreement,null);
});

test('a plan that keeps an existing hold but asks to start another immediate step cannot release it',async t=>{
 const f=fixture(t,i=>i.user_turns.at(-1).text==='유지'?request(i,[hold]):{...request(i,[hold,{...join,after:[]}]),next_step:'j'});
 f.c.submit({command_id:'hold',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');const id=f.c.cooperation.memory.agreement.id;
 f.c.submit({command_id:'conflict',text:'유지하면서 바로 이동'});await until(()=>f.c.admission?.state==='asking');assert.equal(f.world.cancellations.length,0);assert.equal(f.c.cooperation.memory.agreement.id,id);
});

test('voice transport disposal preserves an owned cooperative hold; explicit cancel still releases',async t=>{
 const {GameDialogueAdapter}=await import('../src/coordinator/dialogue-adapter.mjs');const f=fixture(t,i=>request(i,[hold]));
 f.c.submit({command_id:'hold',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');const id=f.c.operation.operation_id;
 const d=new GameDialogueAdapter({coordinator:f.c,send(){},config:f.c.config});d.dispose();
 assert.equal(f.c.operation.operation_id,id);assert.equal(f.c.operation.status,'running');assert.equal(f.world.cancellations.length,0);assert.ok(f.c.cooperation.memory.agreement);
 f.c.cancel();await until(()=>f.world.cancellations.length===1);assert.equal(f.c.operation.result.released,true);
});

test('idle status speech uses the same semantic checker but cannot certify a nonexistent completion',async t=>{
 const f=fixture(t,()=>base);let input,calls=0;f.c.actionModel.verifySpeech=async i=>{calls++;input=i;return {verdict:'consistent'};};
 assert.equal((await f.c.verifySpeech({kind:'idle',operation_id:null,query:'status',text:'지금은 아무것도 하고 있지 않아.'},'지금은 쉬고 있어.')).verdict,'consistent');
 assert.equal(calls,1);assert.equal(input.evidence.action,null);
 assert.equal((await f.c.verifySpeech({kind:'interacted',operation_id:null},'조작했어.')).verdict,'unverifiable');assert.equal(calls,1);
});

test('settled stateless API failure releases only its local slot without executing an answer',async t=>{
 const f=fixture(t,()=>{throw Object.assign(new Error('transport failed'),{code:'model_transport_unconfirmed',remoteWorkUnconfirmed:true});});
 f.c.actionModel.isolatedStatelessRequests=true;f.c.submit({command_id:'failed',text:'첫 요청'});await until(()=>f.c.admission?.state==='failed');
 assert.equal(f.c.modelUnsettled,false);assert.equal(f.world.executions.length,0);
 f.c.actionModel.cooperate=async i=>request(i,[{...join,after:[]}]);f.c.submit({command_id:'next',text:'다시 명확한 요청'});await until(()=>f.world.executions.length===1);
});

test('an uncertain physical release settles the replacement request as failed and cannot dispatch it',async t=>{
 const f=fixture(t,i=>({...request(i,i.user_turns.at(-1).text==='유지'?[hold]:[{...join,after:[]}]),hold_transition:'release_explicit'}))
 f.c.submit({command_id:'hold',text:'유지'});await until(()=>f.world.executions.length===1);f.world.advance('holding');
 f.c.config.cancelTimeoutMs=40;f.world.cancel=async()=>{};f.c.submit({command_id:'replace',text:'대신 합류'});
 await until(()=>f.c.admission?.state==='failed');assert.equal(f.c.admission.error,'release_unconfirmed');assert.equal(f.world.executions.length,1);assert.equal(f.c.cooperation.deferred,null);
});

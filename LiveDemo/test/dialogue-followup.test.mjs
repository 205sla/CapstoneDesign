import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
import {validateRoleIntent,roleRejectionEvidence} from '../src/coordinator/structured-role.mjs';

function fixture(){
 const c=Object.assign(new EventEmitter(),{cooperation:{memory:{agreement:null}},voiceInputs:new Set(),config:{maxCommands:100}});
 const sent=[],d=new RealtimeRoleDialogue({coordinator:c,send:e=>sent.push(e)});
 const speech=()=>sent.filter(e=>e.type==='response.create'&&e.response.metadata.kind==='speak');
 return {c,d,sent,speech,done(){d.activeResponse=null;d.flushResponse();}};
}
test('request state changes never revive an earlier completed operation',()=>{
 const {c,d,speech,done}=fixture();c.operation={operation_id:'one',status:'completed',result:{confirmed:true,arrived:true}};
 d.publishFacts();assert.equal(speech().length,1);done();
 c.admission={task_id:'q',state:'asking',question:'어느 쪽?'};d.publishFacts();assert.equal(speech().length,2);done();
 c.admission={task_id:'next',state:'assessing'};d.publishFacts();done();assert.equal(speech().length,2);
 c.operation={...c.operation,operation_id:'two'};d.publishFacts();assert.equal(speech().length,3);done();
 c.operation.status='failed';d.publishFacts();assert.equal(speech().length,4);
});
test('pending obsolete milestones are dropped; latest question owns its evidence',()=>{
 const {c,d,sent,speech,done}=fixture();d.activeResponse={id:'busy'};
 c.operation={operation_id:'old',status:'completed',result:{confirmed:true,arrived:true}};d.publishFacts();
 c.operation={operation_id:'new',status:'running',phase:'moving'};d.publishFacts();done();assert.equal(speech().length,1);
 assert.equal(JSON.parse(speech()[0].response.input[0].content[0].text).notice_to_speak.execution.phase,'moving');
 c.admission={task_id:'ask',state:'asking',question:'어느 대상?'};d.publishFacts();done();
 assert.equal(speech().length,2);assert.ok(sent.some(e=>e.item?.content?.[0]?.text.includes('notice_to_speak')));
 c.admission.state='unchanged';d.publishFacts();c.admission.state='asking';d.publishFacts();done();assert.equal(speech().length,2);
 c.admission.task_id='different-request';d.publishFacts();assert.equal(speech().length,3);
});

test('an initial acknowledgement does not consume a pending physical result',()=>{
 const {c,d,speech,done}=fixture();d.activeResponse={id:'interpret'};
 c.operation={operation_id:'quick-operation',status:'completed',result:{confirmed:true,arrived:true}};
 d.publishFacts();d.queueResponse('speak','turn',{request_received:{intent:'assign',meaning:'접근 요청',activation:'immediate'}});
 done();assert.equal(speech().length,1);assert.equal(speech()[0].response.metadata.purpose,'request_ack');
 done();assert.equal(speech().length,2);
 assert.equal(JSON.parse(speech()[1].response.input[0].content[0].text).notice_to_speak.execution.status,'completed');
 done();assert.equal(speech().length,2);
});
test('explicit replacement consumes release milestone while a pure stop still speaks',()=>{
 const {c,d,speech,done}=fixture();
 c.admission={task_id:'replace',state:'assessing',stop_requested:true,structured_role:{role:{intent:'assign'}}};
 c.operation={operation_id:'held',status:'cancelled',result:{confirmed:true,stopped:true,released:true}};d.publishFacts();assert.equal(speech().length,0);
 c.admission.state='unchanged';d.publishFacts();done();assert.equal(speech().length,0);
 c.operation={...c.operation,operation_id:'other-stop'};d.publishFacts();assert.equal(speech().length,1);
});

test('scoped notices use only selected evidence and retain completed speech for follow-up',async()=>{
 const {c,d,sent,speech}=fixture();
 c.operation={operation_id:'arrive',status:'completed',action:{action:'move_to',target_id:'platform-x'},result:{confirmed:true,arrived:true}};
 c.cooperation.lastObservation={known_objects:[{id:'platform-x',label:'작업대',visibility:'visible',state:{unrelated_secret:'not speech evidence'}}]};
 d.publishFacts();const response=speech()[0].response;
 assert.equal(response.conversation,'none');assert.equal(response.input.length,1);
 const evidence=JSON.parse(response.input[0].content[0].text).notice_to_speak;
 assert.equal(evidence.target_label,'작업대');assert.equal(JSON.stringify(evidence).includes('unrelated_secret'),false);
 await d.handle({type:'response.done',response:{id:'spoken',metadata:response.metadata,status:'completed',output:[{content:[{transcript:'작업대에 도착했어.'}]}]}});
 assert.equal(sent.filter(e=>e.item?.role==='assistant').length,1);
 assert.equal(sent.find(e=>e.item?.role==='assistant').item.content[0].text,'작업대에 도착했어.');
 await d.handle({type:'response.done',response:{id:'cancelled',metadata:response.metadata,status:'cancelled',output:[]}});
 assert.equal(sent.filter(e=>e.item?.role==='assistant').length,1);
});

const context={turn_id:'t',context_id:'c',condition_catalog:[],objects:[{id:'platform-x',label:'작업대',state:{kind:'plate',interaction_actor:'player',device_active:false}}]};
const base={turn_id:'t',context_id:'c',intent:'keep',goal:'none',target_ids:[],activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,meaning:'해석',question:'',reply:'quiet',hold_purpose:null};
test('clause consistency rejects lost directives, supports reports alone and old stored turns',()=>{
 for(const intent of ['keep','self_role'])assert.throws(()=>validateRoleIntent({...base,intent,turn_parts:{user_report:'도착함',ai_request:'내게 이동'}},context),{code:'dialogue_request_intent_conflict'});
 validateRoleIntent({...base,turn_parts:{user_report:'도착함',ai_request:null}},context);validateRoleIntent(base,context);
 const move={...base,intent:'assign',goal:'approach',target_ids:['platform-x']};
 validateRoleIntent({...move,turn_parts:{user_report:'옆에 있음',ai_request:'작업대로 이동'}},context);
 assert.throws(()=>validateRoleIntent({...move,turn_parts:{user_report:'옆에 있음',ai_request:null}},context),{code:'dialogue_request_intent_conflict'});
});
for(const actor of ['player','none'])for(const active of [true,false])test(`permission reason is independent of activation: ${actor}/${active}`,()=>{
 const ctx=structuredClone(context);ctx.objects[0].state={kind:'plate',interaction_actor:actor,device_active:active};
 const r={...base,intent:'assign',goal:'maintain_contact',target_ids:['platform-x']};
 assert.throws(()=>validateRoleIntent(r,ctx),{code:'dialogue_target_forbidden'});
 const evidence=roleRejectionEvidence('dialogue_target_forbidden',r,ctx);
 assert.equal(evidence.category,'actor_permission');assert.equal(evidence.targets[0].interaction_actor,actor);
 assert.equal(Object.hasOwn(evidence.targets[0],'device_active'),false);
 validateRoleIntent({...r,goal:'approach'},ctx);
 assert.equal(roleRejectionEvidence('dialogue_target_not_public',r,ctx).category,'observation');
});

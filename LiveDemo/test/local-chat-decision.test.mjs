import test from 'node:test';
import assert from 'node:assert/strict';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext} from '../src/coordinator/structured-role.mjs';
import {clarification} from '../src/jev-live/decision.mjs';
import {validateDecision,LocalChatDecisionClient,LocalBoundActionModel,localDecisionInput,localDecisionMessages} from '../src/jev-live/local-chat-decision.mjs';
import {requestTimelines} from '../src/request-timeline.mjs';
import {createServer} from 'node:http';
const context={...roleContext(mockObservation({session_id:'s',map_instance_id:'m',observer_id:'a'}),{}),turn_id:'turn',context_id:'context'};
const target=context.objects[0].id;
function decision(){
 return {understanding:'AI에게 지정한 대상으로 이동을 요청함.',user_act:'request_ai_action',ai_tasks:[{goal:'approach',target_id:target}],
  activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,response_need:'none',question:'',hold_purpose:null};
}
const nonaction=(user_act='ask_information',response_need='information',question='')=>({understanding:'사용자 발화의 의미',user_act,response_need,question});
test('whole-turn decision retains source text without model-generated quotes',()=>{
 const text='나는 기다릴게. 너는 가 줘.',v=decision(text);
 const role=validateDecision(v,{text,context});
 assert.equal(role.intent,'assign');assert.equal(role.meaning,text);assert.equal(role.turn_parts.ai_request,text);
 assert.equal(role.turn_id,context.turn_id);
 assert.throws(()=>validateDecision({...v,clauses:[]},{text,context}),/invalid_schema/);
});
test('question, human actor, independent sequence and changed target cannot become a single command',()=>{
 for(const change of [{user_act:'human_intention'},{ai_tasks:[{goal:'approach',target_id:null}]}]){
  const v={...decision(),...change};
  assert.throws(()=>validateDecision(v,{text:'대상으로 가 줘.',context}));
 }
 const v={...decision(),ai_tasks:[{goal:'activate_once',target_id:target},{goal:'approach',target_id:target}]};
 assert.equal(validateDecision(v,{text:'먼저 가. 또 가.',context}).intent,'ask');
 assert.deepEqual(validateDecision(v,{text:'먼저 가. 또 가.',context}).target_ids,[]);
});
test('model-classified question has no action authority; incomplete join cannot execute',()=>{
 const v=nonaction();
 const role=validateDecision(v,{text:'어떤 장치야?',context});
 assert.equal(role.intent,'keep');assert.deepEqual(role.target_ids,[]);assert.equal(role.response_need,'information');
 assert.throws(()=>validateDecision({...decision(),join_player_id:'missing'},{text:'합류해.',context}));
});
test('local endpoint is explicit; invalid representation repairs once then fails internally',async()=>{
 assert.throws(()=>new LocalChatDecisionClient({url:'https://example.com',model:'x'}),/loopback/);
 assert.throws(()=>new LocalChatDecisionClient(),/id_required/);
 const c=new LocalChatDecisionClient({model:'fixture'});let calls=0;
 c.json=async()=>{calls++;return {...decision(),ai_tasks:[]};};
 await assert.rejects(c.interpret({text:'대상으로 가 줘.',context}),/local_decision_invalid/);assert.equal(calls,2);
 const model=new LocalBoundActionModel(c);assert.equal(model.model,'fixture');
 assert.equal((await model.scoreRoleCandidates({role:{goal:'approach',target_ids:[target]},candidates:[{candidate_id:'x',target_id:target,action:'interact'}]})).scores[0].suitable,false);
});
test('current text stays separate from history and repair',()=>{
 const input=localDecisionInput({text:'설명만 해 줘.',context,history:[{speaker:'user',text:'장치를 작동해.'}]});
 const messages=localDecisionMessages({...input,representation_repair:{reason:'invalid_schema'}},'policy');
 assert.deepEqual(JSON.parse(messages.at(-1).content),{current_user_text:'설명만 해 줘.'});
 assert.equal(JSON.parse(messages[1].content).reference_history[0].text,'장치를 작동해.');
});
test('valid repair returns once; ambiguity and forbidden target do not trigger repair',async()=>{
 const c=new LocalChatDecisionClient({model:'fixture'}),inputs=[];
 c.reviewAssignment=async()=>({ai_action_count:1,reason:'fixture'});
 c.json=async input=>{inputs.push(input);return inputs.length===1?{...decision(),ai_tasks:[]}:decision();};
 assert.equal((await c.interpret({text:'대상으로 가 줘.',context})).intent,'assign');assert.equal(inputs.length,2);
 assert.equal(inputs[1].current_user_text,inputs[0].current_user_text);assert.ok(inputs[1].representation_repair);
 let calls=0;c.json=async()=>{calls++;return nonaction('clarification_needed','coordination','어느 장치를 말해?');};
 assert.equal((await c.interpret({text:'그거 해 줘.',context})).intent,'ask');assert.equal(calls,1);
 const forbidden=structuredClone(context);forbidden.objects[0].state.interaction_actor='player';
 calls=0;c.json=async()=>{calls++;return {...decision(),ai_tasks:[{goal:'activate_once',target_id:target}]};};
 assert.equal((await c.interpret({text:'그걸 조작해.',context:forbidden})).intent,'ask');assert.equal(calls,1);
});
test('abort prevents retry and transport failure is not user ambiguity',async()=>{
 const c=new LocalChatDecisionClient({model:'fixture'}),abort=new AbortController();let calls=0;
 c.json=async()=>{calls++;abort.abort();return {...decision(),ai_tasks:[]};};
 await assert.rejects(c.interpret({text:'이동해.',context},{signal:abort.signal}));assert.equal(calls,1);
 calls=0;c.json=async()=>{calls++;throw Error('llama_http_500');};
 await assert.rejects(c.interpret({text:'이동해.',context}),/llama_http_500/);assert.equal(calls,1);
});
test('assignment review blocks a model-omitted second action without executing a prefix',async()=>{
 const c=new LocalChatDecisionClient({model:'fixture'});let calls=0;
 c.json=async input=>{calls++;return input.assignment_review?
  {ai_action_count:2,reason:'two independent jobs'}:decision();};
 const role=await c.interpret({text:'두 작업을 순서대로 맡아.',context});
 assert.equal(calls,2);assert.equal(role.intent,'ask');assert.deepEqual(role.target_ids,[]);
});
test('assignment mismatch has one repair budget, then internal failure; cancellation during review cannot return',async()=>{
 const c=new LocalChatDecisionClient({model:'fixture'});let calls=0;
 c.json=async input=>{calls++;return input.assignment_review?
  {ai_action_count:0,reason:'human role or information question'}:decision();};
 await assert.rejects(c.interpret({text:'역할을 수행해.',context}),/local_decision_invalid/);assert.equal(calls,4);
 const abort=new AbortController();calls=0;
 c.json=async input=>{calls++;if(input.assignment_review){abort.abort();return {ai_action_count:1,reason:'fixture'};}return decision();};
 await assert.rejects(c.interpret({text:'역할을 수행해.',context},{signal:abort.signal}));assert.equal(calls,2);
});
test('human intention stays nonexecuting and release purpose keeps public predicates',()=>{
 const human=validateDecision(nonaction('human_intention','none'),{text:'내 역할은 내가 맡아.',context});
 assert.equal(human.intent,'self_role');assert.deepEqual(human.target_ids,[]);
 const observation=mockObservation({session_id:'hold',map_instance_id:'changed',observer_id:'agent'});
 observation.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
 observation.known_objects[1].state={kind:'door',open:true,latched:false};
 const ctx={...roleContext(observation,{}),turn_id:'h',context_id:'h'};
 const predicate=ctx.condition_catalog.find(p=>p.condition.key==='latched'&&p.condition.equals===true).id;
 const value={...decision(),ai_tasks:[{goal:'maintain_contact',target_id:ctx.objects[0].id}],activation:'user_signal',
  hold_purpose:{description:'독립적으로 열린 문 확보',completion_on:[predicate],safe_release_on:[predicate]}};
 const role=validateDecision(value,{text:'신호 뒤 유지하다 독립 지지가 확보되면 해제해.',context:ctx});
 assert.equal(role.activation,'user_signal');assert.deepEqual(role.hold_purpose,value.hold_purpose);assert.equal(role.release_current_hold,false);
 value.hold_purpose.safe_release_on=['private_predicate'];assert.throws(()=>validateDecision(value,{text:'유지해.',context:ctx}),/invalid_schema/);
});
test('timeline separates internal model output failure from permission and user ambiguity',()=>{
 const events=[['local.representation_rejected','invalid_schema'],['local.permission_rejected','dialogue_target_forbidden'],['dialogue.turn_rejected','local_decision_invalid']];
 const result=requestTimelines(events.map(([event,reason],sequence)=>({event,sequence,elapsed_ms:sequence,data:{turn_id:'a',reason}})));
 assert.deepEqual(result.requests[0].failures.map(f=>f.layer),['model_output','permission','model_output']);
});

test('timeline joins explicit task/utterance/operation identities despite overlap and never assigns nearby audio',()=>{
 const data=[['live_role.audio_ended',{turn_id:'a'}],['live_role.input_committed',{turn_id:'a',text:'request'}],
 ['dialogue.turn_context',{turn_id:'a',utterance_ids:['u']}],['jev.turn_started',{turn_id:'a'}],
 ['local.intent_returned',{turn_id:'a'}],['request.execution_bound',{task_id:'exec',source_task_id:'role',utterance_ids:['u']}],
 ['dialogue.request_bound',{turn_id:'a',task_id:'role',utterance_ids:['u']}],
 ['live_role.audio_started',{turn_id:'b'}],['coordinator.execution_command',{detail:{task_id:'exec',operation_id:'op'}}],
 ['engine.event',{detail:{operation_id:'op',status:'running',phase:'moving'}}],
 ['live.audio_segment_received',{near_turn_id:'b',correlation:'temporal_only'}],
 ['live_role.revised_after_commit',{turn_id:'a',replacement_turn_id:'c'}]];
 const result=requestTimelines(data.map(([event,data],i)=>({event,data,sequence:i,elapsed_ms:i*100})));
 const a=result.requests.find(r=>r.turn_id==='a');
 assert.deepEqual(a.operation_ids,['op']);assert.equal(a.timings.vad_end_to_moving_ms,900);
 assert.equal(a.timings.first_playback_ms,null);assert.equal(a.replacement_turn_id,'c');
 assert.equal(result.uncorrelated.length,1);
 assert.deepEqual(result.requests.find(r=>r.turn_id==='b').operation_ids,[]);
});

test('local HTTP path validates model, assignment review and truncation',async t=>{
 let count=0,truncate=false;const events=[];
 const server=createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'fixture'}]}));return;}
  let body='';for await(const chunk of req)body+=chunk;
  const value=JSON.parse(body);count++;
  assert.equal(value.model,'fixture');assert.equal(value.response_format.type,'json_schema');
  assert.equal(value.stream,false);assert.equal(value.messages[1].role,'user');
  const output=value.response_format.json_schema.schema.properties?.ai_action_count?{ai_action_count:1,reason:'fixture'}:decision();
  res.end(JSON.stringify({choices:[{finish_reason:truncate?'length':'stop',message:{content:JSON.stringify(output)}}]}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const client=new LocalChatDecisionClient({url:`http://127.0.0.1:${server.address().port}/v1`,model:'fixture',diagnose:(event,data)=>events.push({event,data})});
 assert.equal((await client.probe()).ok,true);
 const role=await client.interpret({text:'대상으로 가 줘.',context});
 assert.equal(role.intent,'assign');assert.equal(count,2);
 assert.equal(events[0].data.turn_id,context.turn_id);assert.equal(events[0].data.call_id,events[1].data.call_id);
 truncate=true;await assert.rejects(client.interpret({text:'대상으로 가 줘.',context}),/incomplete/);
 const aborted=new AbortController();aborted.abort();
 await assert.rejects(client.interpret({text:'대상으로 가 줘.',context},{signal:aborted.signal}));assert.equal(count,3);
});

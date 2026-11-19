import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {LlamaPrefillDecisionClient} from '../src/jev-live/llama-prefill.mjs';
import {localDecisionInput} from '../src/jev-live/local-chat-decision.mjs';
import {validateShape} from '../src/coordinator/contracts.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<200;i++){if(fn())return;await pause(5);}assert.fail('timeout');}
const body=text=>({text,context:{turn_id:'t',context_id:'c',observation_revision:1,objects:[],condition_catalog:[]},history:[]});
const schema={type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false};

test('cache input preserves established prompt order and fresh context',()=>{
 const a=body('first'),b=body('first');b.context.turn_id='new';b.context.observation_revision=99;
 assert.notDeepEqual(localDecisionInput(a),localDecisionInput(b));
 b.context.objects=[{id:'other-room'}];assert.notDeepEqual(localDecisionInput(a),localDecisionInput(b));
 assert.deepEqual(Object.keys(localDecisionInput(a)),['current_user_text','history','context']);
});

test('warming coalesces deltas, discards output and keeps only the latest waiting input',async t=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture',prefillDelayMs:1}),seen=[],events=[];let release;
 t.after(()=>c.stopPrefill());c.diagnose=(e,d)=>events.push({e,d});
 c.prompt=async input=>input.current_user_text;
 c.post=async(path,payload)=>{assert.equal(payload.n_predict,0);seen.push(payload.prompt);
  if(seen.length===1)await new Promise(r=>release=r);
  return {tokens_predicted:1,content:'not a decision',timings:{cache_n:10}};};
 c.queuePrefill(body('a'));await until(()=>release);
 for(const text of ['ab','abc','final prefix'])c.queuePrefill(body(text));
 assert.equal(seen.length,1);release();await until(()=>events.length===4);
 assert.deepEqual(seen,['a','final prefix']);
 assert.ok(events.filter(x=>x.e.endsWith('returned')).every(x=>x.d.discarded_output_tokens===1));
 assert.ok(!events.some(x=>x.e==='local.model_returned'));
});

test('final inference aborts outstanding warm work and blocks new partial work until it finishes',async t=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture',prefillDelayMs:1});t.after(()=>c.stopPrefill());
 let warmStarted=false,finalRelease,aborted=false;const calls=[];
 c.prompt=async input=>JSON.stringify(input);
 c.post=async(path,payload,signal)=>{
  calls.push(payload);
  if(payload.n_predict===0){warmStarted=true;return new Promise((resolve,reject)=>{
   signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true});
  });}
  await new Promise(r=>finalRelease=r);return {content:'{"ok":true}',stop_type:'eos',tokens_predicted:5};
 };
 c.queuePrefill(body('partial'));await until(()=>warmStarted);
 const result=c.json({current_user_text:'complete'},schema,'policy');await until(()=>finalRelease);
 c.queuePrefill(body('stale'));assert.equal(aborted,true);finalRelease();
 assert.deepEqual(await result,{ok:true});await pause(10);assert.equal(calls.length,2);
});

test('discard/mute removes queued prefill, and unexpected output disables warming',async t=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture',prefillDelayMs:1});t.after(()=>c.stopPrefill());let calls=0;
 c.prompt=async()=>'';c.post=async()=>{calls++;return {tokens_predicted:2};};
 c.queuePrefill(body('cancel'));c.stopPrefill();await pause(15);assert.equal(calls,0);
 c.queuePrefill(body('unsupported'));await until(()=>!c.prefillEnabled);
 c.queuePrefill(body('never'));await pause(15);assert.equal(calls,1);
});

test('LocalFast sends condition data only for a hold and retains its target',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture'}),calls=[];
 const condition={id:'p1',condition:{target_id:'entity-door',key:'open',equals:true},holds:false};
 const fixture=body('hold');
 fixture.context.objects=[{id:'entity-pad',state:{kind:'plate',observation_session:'unneeded'}}];
 fixture.context.condition_catalog=[condition];
 fixture.context.ledger={archive:['old execution'],agreement:null};
 let goal='activate_once';
 c.json=async(input,schema)=>{
  calls.push({input,schema});
  return {ai_tasks:[{goal,target_id:'entity-pad'}],release_on:input.context.condition_catalog?['p1']:[]};
 };
 assert.deepEqual((await c.decide(fixture,null,{})).release_on,[]);
 assert.equal(calls.length,1);
 assert.equal(calls[0].input.context.condition_catalog,undefined);
 assert.equal(calls[0].input.context.ledger.archive,undefined);
 assert.deepEqual(calls[0].input.context.objects[0].state,{kind:'plate'});
 goal='maintain_contact';
 assert.deepEqual((await c.decide(fixture,null,{})).release_on,['p1']);
 assert.deepEqual(calls[2].input.context.condition_catalog,{p1:['entity-door','open',true,false]});
 assert.deepEqual(calls[2].input.context.initial_action,{goal,target_id:'entity-pad'});
 c.json=async input=>({ai_tasks:[{goal,target_id:input.context.initial_action?'entity-other':'entity-pad'}]});
 await assert.rejects(c.decide(fixture,null,{}),/dialogue_condition_action_mismatch/);
});

test('LocalFast token budget trims old history and reserves space for generation',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture',contextSize:20,maxTokens:5});
 let size=16;
 c.post=async(path,payload)=>{
  if(path==='/apply-template')return {prompt:JSON.stringify(payload.messages)};
  assert.equal(path,'/tokenize');
  return {tokens:Array(payload.content.includes('oldest')?16:size).fill(1)};
 };
 const input={current_user_text:'current',context:{objects:[]},history:['oldest','recent','latest']};
 size=15;
 const prompt=await c.prompt(input,'policy',undefined,schema);
 assert.ok(prompt.includes('recent'));
 assert.ok(!prompt.includes('oldest'));
 size=16;
 await assert.rejects(c.prompt(input,'policy',undefined,schema),/local_prompt_budget/);
});

test('target clarification recovers the requested action and checks the player frame',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture'}),fixture=body('operate the panel behind me');
 fixture.context.objects=[{id:'x',view_context:{player_forward_m:5}},{id:'y',view_context:{player_forward_m:-2}}];
 const clarification={user_act:'clarification_needed',understanding:'panel',question:'Which panel?',response_need:'coordination'};
 const deferred={user_act:'defer_target',goal:'activate_once',candidate_ids:['x','y'],player_direction:'behind',question:'Which?',understanding:'panel'};
 const replies=[clarification,deferred];
 c.json=async()=>replies.shift();
 const action=await c.decide(fixture,null,{});
 assert.deepEqual(action.ai_tasks,[{goal:'activate_once',target_id:'y'}]);
 c.json=async()=>({...action,player_direction:'front'});
 await assert.rejects(c.decide(fixture,null,{}),/direction_mismatch/);
 c.json=async()=>({...deferred,player_direction:'none'});
 assert.deepEqual((await c.decide(fixture,null,{})).pending_action.candidate_ids,['x','y']);
});

test('LocalFast validates single and multiple immediate tasks from one model call',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture'});
 const fixture=body('operate the right panel');
 fixture.context.objects=[
  {id:'entity-panel',state:{interaction_actor:'ai'},view_context:{player_right_m:4}},
  {id:'entity-door',state:{interaction_actor:'ai'},view_context:{player_right_m:-4}}
 ];
 let calls=0;
 const task={action:'activate_once',number:1,direction:'right'};
 let tasks=[task];
 c.json=async(input,schema)=>{
  calls++;
  assert.equal(input.current_user_text,fixture.text);
  assert.ok(schema.anyOf.some(branch=>branch.properties.immediate_tasks));
  assert.ok(schema.anyOf.every(branch=>!branch.properties.understanding));
  return {immediate_tasks:tasks};
 };
 const role=await c.interpret(fixture);
 assert.equal(role.intent,'assign');
 assert.deepEqual(role.target_ids,['entity-panel']);
 assert.equal(calls,1);
 tasks=[task,{action:'approach',number:2,direction:'left'}];
 fixture.text='operate the right panel, then go to the left door';
 const sequence=await c.interpret(fixture);
 assert.equal(sequence.intent,'ask');
 assert.deepEqual(sequence.target_ids,[]);
 assert.equal(calls,2);
});

test('LocalFast resolves player-relative targets using kind, color, distance and direction',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture'});
 const fixture=body('여기 있는 보라색 패널 눌러줘');
 fixture.context.scope='room';
 const panel=(id,forward,right,{color='purple',actor='ai'}={})=>({
  id,kind:'interactable',state:{kind:'panel',color,interaction_actor:actor},
  view_context:{player_forward_m:forward,player_right_m:right,player_distance_m:Math.hypot(forward,right)}
 });
 fixture.context.objects=[panel('far-front',8,2),panel('near-right',1,3),panel('red-front',2,0,{color:'red'})];
 let direction='none',calls=0;
 c.json=async(_input,responseSchema)=>{
  calls++;
  const result={spatial_task:{action:'activate_once',object_kind:'panel',color:'purple',direction}};
  validateShape(responseSchema,result,'fixture');
  return result;
 };
 assert.deepEqual((await c.interpret(fixture)).target_ids,['near-right']);
 direction='front';
 fixture.text='내 앞에 있는 보라색 패널 눌러줘';
 assert.deepEqual((await c.interpret(fixture)).target_ids,['far-front']);
 fixture.context.objects.push(panel('similar-front',8.5,0));
 let pending;
 const ambiguous=await c.interpret({...fixture,onPending:result=>{pending=result.action;}});
 assert.equal(ambiguous.intent,'ask');
 assert.deepEqual(ambiguous.target_ids,[]);
 assert.deepEqual(new Set(pending.candidate_ids),new Set(['far-front','similar-front']));
 direction='behind';
 assert.equal((await c.interpret({...fixture,text:'내 뒤 보라색 패널 눌러줘'})).intent,'ask');
 direction='none';
 fixture.context.objects.push(panel('human-only',0.5,0,{actor:'player'}));
 const forbidden=await c.interpret(fixture);
 assert.equal(forbidden.intent,'ask');
 assert.deepEqual(forbidden.target_ids,[]);
 assert.equal(calls,5);
});

test('LocalFast resolves a clarification using the earlier action and current eligible objects',async()=>{
 const c=new LlamaPrefillDecisionClient({model:'fixture'});
 const fixture=body('move to a panel');
 fixture.context.scope='room';
 fixture.context.objects=['entity-a','entity-b'].map(id=>({id,state:{interaction_actor:'ai'}}));
 let pending;
 c.json=async()=>({user_act:'defer_target',understanding:'Choose a panel',goal:'approach',
  candidate_ids:['entity-a','entity-b'],question:'Which panel?'});
 const ask=await c.interpret({...fixture,onPending:result=>{pending=result.action;}});
 assert.equal(ask.intent,'ask');
 assert.equal(pending.text,fixture.text);
 assert.deepEqual(pending.candidate_ids,['entity-a','entity-b']);
 fixture.context.objects.shift();
 c.json=async(input,schema)=>{
  assert.deepEqual(input.context.pending_request.eligible_ids,['entity-b']);
  assert.deepEqual(schema.anyOf.at(-1).properties.target_id.enum,['entity-b']);
  return {user_act:'resolve_target',understanding:'The remaining panel',target_id:'entity-b'};
 };
 const role=await c.interpret({...fixture,text:'the one on my left',pending});
 assert.equal(role.intent,'assign');
 assert.equal(role.goal,'approach');
 assert.deepEqual(role.target_ids,['entity-b']);
 for(const [user_act,response_need,intent] of [['ask_information','information','keep'],['cancel_ai_task','none','cancel']]){
  c.json=async()=>({user_act,response_need,understanding:'New speech act',question:''});
  assert.equal((await c.interpret({...fixture,text:'follow-up',pending})).intent,intent);
 }
});

test('native HTTP uses same rendered messages for prefill/final, fresh state, schema and truncation rejection',async t=>{
 const requests=[];let truncated=false;
 const server=createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');
  if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'fixture'}]}));return;}
  let text='';for await(const chunk of req)text+=chunk;const payload=JSON.parse(text);requests.push({url:req.url,payload});
  res.end(JSON.stringify(req.url==='/apply-template'?{prompt:JSON.stringify(payload.messages)}:
   {content:'{"ok":true}',stop_type:truncated?'limit':'eos',tokens_predicted:payload.n_predict===0?1:5,timings:{cache_n:123}}));
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const c=new LlamaPrefillDecisionClient({model:'fixture',url:`http://127.0.0.1:${server.address().port}/v1`,prefillDelayMs:1});t.after(()=>c.stopPrefill());
 await c.probe();c.queuePrefill(body('partial'));await until(()=>requests.length===2&&!c.warming);
 assert.deepEqual(await c.json({current_user_text:'final',context:{objects:['new']}},schema,'policy'),{ok:true});
 const final=requests.at(-1).payload;assert.deepEqual(final.json_schema,schema);assert.equal(final.id_slot,0);
 assert.ok(final.prompt.includes('final'));assert.ok(final.prompt.includes('new'));assert.ok(!final.prompt.includes('partial'));
 truncated=true;await assert.rejects(c.json({},schema,'policy'),/incomplete/);
});

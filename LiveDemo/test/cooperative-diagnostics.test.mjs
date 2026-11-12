import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readModelResponse,modelRequestTrace} from '../src/coordinator/model-http.mjs';
import {OpenAIActionModel} from '../src/coordinator/openai-action-model.mjs';
import {structuredModelCall} from '../src/coordinator/cooperative-model.mjs';
import {GameplayDiagnostics} from '../src/diagnostics.mjs';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<300;i++){if(fn())return;await pause(5);}assert.fail('diagnostic probe deadline');}

test('transport trace separates waiting for headers/body and never sends trace or records private response headers',async()=>{
 const events=[];let headers,stream;
 const pending=readModelResponse(async(_url,request)=>{
  assert.equal(Object.getOwnPropertySymbols(request).length,0);assert.equal(request.body,'{"unchanged":true}');
  return new Promise(r=>headers=r);
 },'https://fixture.invalid',{method:'POST',body:'{"unchanged":true}',[modelRequestTrace]:{emit:(event,data)=>events.push({event,data})}},1000);
 assert.deepEqual(events.map(e=>e.event),['model.http_started']);assert.equal(events[0].data.stage,'awaiting_response_headers');
 headers(new Response(new ReadableStream({start(c){stream=c;}}),{headers:{'x-request-id':'req-fixture','set-cookie':'privateCookie','authorization':'privateAuthorization'}}));
 await until(()=>events.some(e=>e.event==='model.http_headers'));
 assert.equal(events.at(-1).data.stage,'reading_response_body');assert.equal(events.at(-1).data.provider_request_id,'req-fixture');
 stream.enqueue(Buffer.from('hello'));stream.close();assert.equal((await pending).text,'hello');
 assert.equal(events.at(-1).event,'model.http_completed');assert.equal(events.at(-1).data.received_bytes,5);
 assert.ok(!JSON.stringify(events).includes('privateCookie'));assert.ok(!JSON.stringify(events).includes('privateAuthorization'));
});

test('transport failures distinguish pre-header connection failure from aborted body without asserting remote stop',async()=>{
 const events=[],trace={[modelRequestTrace]:{emit:(event,data)=>events.push({event,data})}};
 await assert.rejects(readModelResponse(async()=>{throw new Error('secret error',{cause:{code:'ECONNREFUSED'}});},'http://fixture.invalid',trace,100),e=>e.code==='model_connection_failed'&&e.remoteWorkUnconfirmed===false);
 assert.equal(events.at(-1).data.received_response_headers,false);assert.equal(events.at(-1).data.cause_code,'ECONNREFUSED');
 let stream;const abort=new AbortController();
 const pending=readModelResponse(async()=>new Response(new ReadableStream({start(c){stream=c;abort.signal.addEventListener('abort',()=>c.error(new Error('private error')));}})),
  'http://fixture.invalid',{...trace,signal:abort.signal},100);
 await until(()=>events.some(e=>e.event==='model.http_headers'));abort.abort();
 await assert.rejects(pending,e=>e.code==='model_transport_unconfirmed'&&e.remoteWorkUnconfirmed===true);
 assert.equal(events.at(-1).data.stage,'reading_response_body');assert.equal(events.at(-1).data.signal_aborted,true);
 assert.ok(events.some(e=>e.event==='model.http_abort_requested'&&e.data.remote_stop_confirmed===false));
 assert.ok(!JSON.stringify(events).includes('private error'));
});

test('throwing transport diagnostic sink cannot change output',async()=>{
 assert.deepEqual(await readModelResponse(async()=>new Response('ok'),'http://fixture.invalid',{[modelRequestTrace]:{emit(){throw Error('sink unavailable');}}},100),{ok:true,text:'ok'});
});

test('API provider traces correlate evaluation, unique retry calls and token usage without changing authentication or payload',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'cooperative-trace-')),key=join(dir,'key.txt');await writeFile(key,'privateFixtureCredential');
 const events=[];let calls=0;
 const model=new OpenAIActionModel({keyFile:key,onDiagnostic:(event,data)=>events.push({event,data}),fetchImpl:async(_url,request)=>{
  calls++;assert.equal(Object.getOwnPropertySymbols(request).length,0);const body=JSON.parse(request.body);
  assert.equal(body.max_completion_tokens,8192);assert.equal(body.store,false);assert.ok(!JSON.stringify(body).includes('evaluation-fixture'));
  assert.equal(request.headers.Authorization,'Bearer privateFixtureCredential');
  return new Response(JSON.stringify({model:'fixture',usage:{completion_tokens:7},choices:[{finish_reason:calls===1?'length':'stop',message:{content:JSON.stringify({answer:{ok:true}})}}]}),{headers:{'x-request-id':'req-'+calls}});
 }});
 const result=await structuredModelCall(model,{name:'retry_probe',schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false},policy:'JSON',input:{public:true}},{evaluationId:'evaluation-fixture'});
 assert.deepEqual(result,{ok:true});assert.equal(calls,2);
 const requests=events.filter(e=>e.event==='model.cooperative_request');assert.equal(requests.length,2);
 assert.notEqual(requests[0].data.call_id,requests[1].data.call_id);assert.equal(requests[1].data.parent_call_id,requests[0].data.call_id);
 assert.equal(requests[1].data.evaluation_id,'evaluation-fixture');
 const provider=events.filter(e=>e.event==='model.http_headers'&&e.data.layer==='provider');assert.equal(provider.length,2);
 assert.equal(provider[1].data.call_id,requests[1].data.call_id);assert.equal(provider[1].data.provider_request_id,'req-2');
 assert.equal(events.find(e=>e.event==='model.cooperative_response').data.usage.completion_tokens,7);
 assert.ok(!JSON.stringify(events).includes('privateFixtureCredential'));
});

const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
test('real cooperative entry point retains evaluation identity in language and world calls',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'cooperative-entry-trace-')),key=join(dir,'key.txt');await writeFile(key,'fixture-only');
 const events=[],model=new OpenAIActionModel({keyFile:key,onDiagnostic:(event,data)=>events.push({event,data}),fetchImpl:async(_url,request)=>{
  const body=JSON.parse(request.body),kind=body.response_format.json_schema.name;
  const answer=kind==='cooperative_meaning'?{intent:'keep',basis:'information',timing:'none',meaning:'정보 질문',question:'',next_step:null,evidence_ids:[]}:{...base,basis:'none'};
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({answer})}}]}));
 }});
 const input={ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:[],assistant_turns:[],dialogue:[],
  observation:{objects:[],affordances:[]},current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};
 for(const trigger of ['user','world'])await model.cooperate({...input,trigger},{evaluationId:'eval-'+trigger});
 assert.deepEqual(events.filter(e=>e.event==='model.cooperative_request').map(e=>e.data.evaluation_id),['eval-user','eval-world']);
});
function fixture(t,decide){
 const events=[],context={session_id:'trace',map_instance_id:'room',observer_id:'agent'},world=new MockWorld();
 const c=new Coordinator({context,observationProvider:{getObservation:async()=>mockObservation(context),subscribe:()=>()=>{}},actionExecutor:world,
  actionModel:{cooperate:decide},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>c.close());return {c,events,world};
}
test('pending speech retains a provisional with exact cause while execution stays blocked',async t=>{
 let resolve,options,input;const f=fixture(t,async(i,o)=>{input=i;options=o;return new Promise(r=>resolve=r);});
 f.c.submit({command_id:'one',text:'공개 대상 살펴보기'});await until(()=>resolve);f.c.holdVoiceInput('speech-fixture');
 resolve({...base,intent:'request',basis:'direct',evidence_ids:input.user_turns.map(t=>t.utterance_id),plan:{goal:'approach',steps:[{key:'s1',actor:'ai',action:'move_to',target_id:'fixture_plate',activation:'immediate',after:[],when:[],until:[],desired_active:null}]},next_step:'s1'});
 await until(()=>f.events.some(e=>e.event==='cooperation.provisional_stored'));
 const saved=f.events.find(e=>e.event==='cooperation.provisional_stored').data;
 assert.deepEqual(saved.reasons,['voice_input_pending']);assert.deepEqual(saved.pending_voice_ids,['speech-fixture']);
 assert.equal(saved.captured_generation,saved.current_generation);assert.equal(saved.evaluation_id,options.evaluationId);
 assert.equal(f.world.executions.length,0);assert.ok(f.events.some(e=>e.event==='voice.input_pending'));
});
test('new user input records changed generation and durable information consumption',async t=>{
 let resolve;let calls=0;const f=fixture(t,async()=>++calls===1?new Promise(r=>resolve=r):base);
 f.c.submit({command_id:'first',text:'첫 질문'});await until(()=>resolve);f.c.submit({command_id:'correction',text:'다른 질문'});resolve(base);
 await until(()=>!f.c.cooperation.busy);
 const submissions=f.events.filter(e=>e.event==='cooperation.queue_changed'&&e.data.reason==='submit');
 assert.ok(submissions[1].data.generation>submissions[0].data.generation);
 assert.deepEqual(submissions[1].data.pending_requests.map(t=>t.command_id),['first','correction']);
 assert.equal(f.events.filter(e=>e.event==='cooperation.information_consumed').length,2);
 assert.equal(calls,2);assert.equal(f.world.executions.length,0);
});

test('normal close preserves a terminal summary even when append-only event capacity was exhausted',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'cooperative-cap-'));const log=new GameplayDiagnostics({directory,maxFileBytes:2048,maxFiles:1});
 for(let i=0;i<40;i++)log.record('fixture',{index:i,text:'x'.repeat(80)});
 assert.equal(log.snapshot().capped,true);const first=await readFile(log.file,'utf8');log.close();
 assert.equal(await readFile(log.file,'utf8'),first);const summary=JSON.parse(await readFile(join(log.directory,'summary.json'),'utf8'));
 assert.equal(summary.capped,true);assert.ok(summary.dropped_events>0);assert.equal(summary.closed,true);
});

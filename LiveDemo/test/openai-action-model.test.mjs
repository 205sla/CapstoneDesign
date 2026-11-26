import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {OpenAIActionModel} from '../src/coordinator/openai-action-model.mjs';
import {ActionModelStatus} from '../src/coordinator/action-model-status.mjs';
import {structuredModelCall} from '../src/coordinator/cooperative-model.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {createDemoServer} from '../src/server.mjs';
import {CoordinatorRuntime} from '../src/coordinator/runtime.mjs';
import {EventEmitter} from 'node:events';
async function keyFixture(t){const dir=await mkdtemp(join(tmpdir(),'coop-api-test-')),file=join(dir,'key.txt');await writeFile(file,'test-only-credential');t.after(async()=>{await unlink(file);await rmdir(dir);});return file;}

test('explicit API backend ignores discovered local model and its incompatible token limit',async t=>{
 const keyFile=await keyFixture(t);
 for(const budget of ['8192','256']){
  const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'unreal',COORD_ACTION_BACKEND:'openai',
   COORD_ACTION_API_KEY_FILE:keyFile,ACTION_MODEL_ID:'gpt-6.1-terra',ACTION_MODEL_MAX_OUTPUT_TOKENS:budget}});
  t.after(()=>runtime.close());
  const socket=new EventEmitter();socket.readyState=1;socket.send=()=>{};socket.close=()=>{socket.readyState=3;socket.emit('close');};
  runtime.attachUnreal(socket,{game:{schema_version:1,map_instance_id:'api-test-world',observer_id:'companion',
   action_model:{protocol:'chat_completions',url:'http://127.0.0.1:1234/v1/chat/completions',model:'local-advertised'}}});
  assert.equal(runtime.bridgeModel,null);
  assert.equal(runtime.coordinator.actionModel.backend,'openai');
  assert.equal(runtime.coordinator.actionModel.model,'gpt-6.1-terra');
  runtime.close();
 }
});

test('API launcher budget can start a relay while local and excessive budgets remain rejected',async t=>{
 const env={COORDINATOR_MODE:'unreal',COORD_ACTION_BACKEND:'openai',COORD_COOPERATIVE_PLAY:'1',
  ACTION_MODEL_PROTOCOL:'chat_completions',ACTION_MODEL_ID:'gpt-6.1-sol',ACTION_MODEL_MAX_OUTPUT_TOKENS:'8192'};
 const demo=createDemoServer({port:0,env});t.after(()=>demo.close());const port=await demo.listen();
 const status=await (await fetch(`http://127.0.0.1:${port}/api/game/status`)).json();assert.equal(status.mode,'unreal');
 assert.equal(demo.game.config.modelMaxOutputTokens,8192);
 for(const value of ['8193','100000','0','NaN'])assert.throws(()=>coordinatorConfig({...env,ACTION_MODEL_MAX_OUTPUT_TOKENS:value}),/invalid_coordinator_config/);
 assert.throws(()=>coordinatorConfig({...env,COORD_ACTION_BACKEND:'local'}),/invalid_coordinator_config/);
 assert.equal(coordinatorConfig({...env,COORD_ACTION_BACKEND:'local',ACTION_MODEL_MAX_OUTPUT_TOKENS:'4096'}).modelMaxOutputTokens,4096);
});
test('selected API action model authenticates only the fixed origin and preserves typed output without leaking credentials into prompts',async t=>{
 const keyFile=await keyFixture(t),requests=[],events=[];
 const model=new OpenAIActionModel({keyFile,onDiagnostic:(event,data)=>events.push({event,data}),fetchImpl:async(url,request)=>{
  requests.push({url,request});return new Response(JSON.stringify({model:'gpt-6.1-sol',choices:[{finish_reason:'stop',message:{content:JSON.stringify({answer:{ok:true}})}}]}));
 }});
 const result=await structuredModelCall(model,{name:'check',schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false},policy:'JSON only',input:{public:true}});
 assert.deepEqual(result,{ok:true});const body=JSON.parse(requests[0].request.body);
 assert.equal(body.store,false);assert.equal(requests[0].request.redirect,'error');assert.equal(requests[0].request.headers.Authorization,'Bearer test-only-credential');
 assert.ok(!JSON.stringify(body).includes('credential'));assert.ok(!JSON.stringify(events).includes('credential'));
 await assert.rejects(model.fetch('https://example.com/v1/chat/completions',{body:'{}'}),/endpoint_mismatch/);assert.equal(requests.length,1);
});
test('API status distinguishes authentication failure and model availability without inference',async t=>{
 const keyFile=await keyFixture(t);let auth=false,calls=0;
 const model=new OpenAIActionModel({keyFile,fetchImpl:async(url,request)=>{calls++;assert.equal(request.method,'GET');return auth?new Response(JSON.stringify({id:model.model})):new Response('{}',{status:401});}});
 const status=new ActionModelStatus({intervalMs:100000});t.after(()=>status.close());
 status.configure({kind:'openai',model:model.model,probe:model.probe});await new Promise(r=>setTimeout(r,20));assert.equal(status.snapshot().state,'auth_required');
 auth=true;await status.poll(status.generation);assert.equal(status.snapshot().state,'connected');assert.equal(calls,2);
});
test('API errors and refusal never become usable model actions',async t=>{
 const keyFile=await keyFixture(t),model=new OpenAIActionModel({keyFile,fetchImpl:async()=>new Response('{"error":{"code":"invalid_api_key"}}',{status:401})});
 await assert.rejects(structuredModelCall(model,{name:'check',schema:{type:'object',properties:{}},policy:'JSON',input:{}}),/model_http_error/);
});

test('truncated action output is never accepted; a single bounded retry must be complete',async t=>{
 const keyFile=await keyFixture(t);let calls=0;
 const model=new OpenAIActionModel({keyFile,fetchImpl:async()=>new Response(JSON.stringify({choices:[{finish_reason:++calls===1?'length':'stop',message:{content:JSON.stringify({answer:{ok:true}})}}]}))});
 const spec={name:'retry',schema:{type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false},policy:'JSON',input:{}};
 assert.deepEqual(await structuredModelCall(model,spec),{ok:true});assert.equal(calls,2);
 calls=0;model.fetch=async()=>{calls++;return new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'{"ok":true}'}}]}));};
 await assert.rejects(structuredModelCall(model,spec),/model_incomplete/);assert.equal(calls,2);
 const abort=new AbortController();calls=0;model.fetch=async()=>{calls++;abort.abort();return new Response(JSON.stringify({choices:[{finish_reason:'length',message:{content:'{"ok":true}'}}]}));};
 assert.equal(await structuredModelCall(model,spec,{signal:abort.signal}),null);assert.equal(calls,1);
});

test('stateless API cancellation reaches its HTTP reader without claiming remote computation stopped',async t=>{
 const keyFile=await keyFixture(t),abort=new AbortController();let called=false;
 const model=new OpenAIActionModel({keyFile,fetchImpl:async(_url,request)=>{
  called=true;return new Promise((_resolve,reject)=>request.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true}));
 }});
 const pending=structuredModelCall(model,{name:'bounded',schema:{type:'object',properties:{}},policy:'JSON',input:{}},{signal:abort.signal});
 await new Promise(r=>setImmediate(r));assert.equal(called,true);abort.abort();await assert.rejects(pending,/model_transport_unconfirmed/);
 assert.equal(model.cancellation,'local_only');assert.equal(model.isolatedStatelessRequests,true);
});

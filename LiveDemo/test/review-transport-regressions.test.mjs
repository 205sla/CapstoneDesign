import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import { createDemoServer } from '../src/server.mjs';
import { LiveSession } from '../src/live-session.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { validate } from '../src/coordinator/contracts.mjs';

class Upstream extends EventEmitter {
 readyState=0;
 open(){this.readyState=1;this.emit('open');}
 receive(e){this.emit('message',Buffer.from(JSON.stringify(e)));}
 send(raw){const e=JSON.parse(raw);if(e.type==='session.start')queueMicrotask(()=>this.receive({type:'session.started',session:{id:'owned-native'}}));if(e.type==='session.close')queueMicrotask(()=>this.receive({type:'session.closed'}));}
 close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}
 terminate(){this.close();}
}
const identity={schema_version:1,session_id:'s',map_instance_id:'m',request_id:'r',task_id:'t',task_epoch:1,observation_revision:1};
test('strict contracts reject inherited-property names with a typed contract error',()=>{
 for(const [key,value] of [['toString','x'],['valueOf',[1]],['hasOwnProperty',false]])
  assert.throws(()=>validate('decision_response',{...identity,kind:'ask',question:'어느 대상인가요?',[key]:value}),{code:'invalid_schema'});
});

test('malformed upstream error codes stay visible on native and WebRTC sessions',async t=>{
 for(const native of [false,true])for(const code of [null,undefined,123]){
  const socket=new Upstream();
  const options={broker:{},env:{},socketFactory:()=>{queueMicrotask(()=>socket.open());return socket;},
   clientFactory:()=>({live:{create:async()=>({session:{id:'owned-browser'},transport:{sdp:'answer'}})}})};
  const session=native?new NativeLiveSession(options):new LiveSession(options);t.after(()=>session.close());
  if(native)await session.create('synthetic-key');else{await session.create('offer','synthetic-key');session.markStarted();}
  socket.receive({type:'error',error:{code}});
  assert.equal(session.snapshot().error,'live_error');
 }
});

test('browser close targets only its own current WebRTC session',async t=>{
 let session;
 const demo=createDemoServer({port:0,env:{},sessionFactory:()=>session={state:'idle',id:null,
  snapshot(){return {state:this.state,id:this.id};},async create(){this.id='owned-browser';this.state='connected';return {session:{id:this.id},transport:{sdp:'answer'}};},
  async close(){this.state='closed';return {state:this.state,finalized:true};}}});
 await demo.listen();t.after(()=>demo.close());const origin=`http://127.0.0.1:${demo.server.address().port}`;
 const post=(path,body)=>fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
 assert.equal((await post('/api/session',{api_key:'synthetic-key',sdp:'offer'})).status,201);
 for(const body of [{},{id:'another-tab'}]){assert.equal((await post('/api/session/close',body)).status,409);assert.equal(session.state,'connected');}
 assert.equal((await post('/api/session/close',{id:'owned-browser'})).status,200);assert.equal(session.state,'closed');
});

test('browser cleanup cannot close an active native voice session even with its ID',async t=>{
 let session;
 const demo=createDemoServer({port:0,env:{},nativeSessionFactory:options=>session=new NativeLiveSession({...options,socketFactory:()=>{const socket=new Upstream();queueMicrotask(()=>socket.open());return socket;}})});
 await demo.listen();t.after(()=>demo.close());const origin=`http://127.0.0.1:${demo.server.address().port}`;
 const ws=new WebSocket(origin.replace('http','ws')+'/native',{headers:{'X-GPTLive-Native':'1'}});await once(ws,'open');t.after(()=>ws.close());
 ws.send(JSON.stringify({type:'voice.start',api_key:'synthetic-key'}));
 for(let i=0;i<100&&session?.state!=='connected';i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(session.state,'connected');
 for(const body of [{},{id:session.id}]){const response=await fetch(origin+'/api/session/close',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});assert.equal(response.status,409);assert.equal(session.state,'connected');}
});

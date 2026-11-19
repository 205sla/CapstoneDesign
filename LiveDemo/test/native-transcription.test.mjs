import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {NativeLiveSession} from '../src/native-live-session.mjs';
import {CoordinatorRuntime} from '../src/coordinator/runtime.mjs';
import {analyzeVoiceSession,voiceSessionMarkdown} from '../src/coordinator/voice-session-report.mjs';
async function until(f){for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}assert.fail('condition timeout');}
class Socket extends EventEmitter {
 readyState=1;bufferedAmount=0;sent=[];
 send(raw){const e=JSON.parse(raw);this.sent.push(e);
  if(e.type==='session.start')queueMicrotask(()=>this.receive({type:'session.started',session:{id:'synthetic-live'}}));
  if(e.type.endsWith('.append'))queueMicrotask(()=>this.receive({type:e.type+'ed',client_event_id:e.event_id}));
  if(e.type==='session.close')queueMicrotask(()=>this.receive({type:'session.closed'}));}
 receive(e){this.emit('message',Buffer.from(JSON.stringify(e)));}
 close(){this.readyState=3;this.emit('close');}terminate(){this.close();}
}
async function fixture(t,{waitForLoad=false,env={}}={}){
 const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock'},actionModel:{async decide(i){return {
  ...Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,i[k]])),kind:'keep_current'};}}});
 const events=[],socket=new Socket();let worker,load,opens=0;
 const session=new NativeLiveSession({env:{COORDINATOR_MODE:'unreal',...env},onEvent:e=>events.push(e),
  dialogueFactory:o=>runtime.createDialogue(o),socketFactory:()=>{opens++;queueMicrotask(()=>socket.emit('open'));return socket;},
  speechFactory:options=>worker={...options,ready:false,closed:false,resets:0,pushes:0,
   async start(){if(waitForLoad)await new Promise(r=>load=r);this.ready=true;},close(){this.closed=true;},
   reset(){this.resets++;},push(){this.pushes++;}}});
 t.after(async()=>{await session.close();runtime.close();});
 return {session,runtime,events,socket,get worker(){return worker;},get opens(){return opens;},release:()=>load()};
}
test('native microphone finals replace upstream captions and delegation; mute and shutdown discard work',async t=>{
 const f=await fixture(t);await f.session.create('synthetic-key');
 assert.equal(f.session.snapshot().command_transcription,'gpt_live_transcribe');
 f.session.appendAudio(Buffer.alloc(960).toString('base64'));assert.equal(f.worker.pushes,1);
 f.worker.onEvent({type:'speech_start',id:1});
 f.worker.onEvent({type:'transcript',id:1,text:'레버 당겨줘',start_ms:0,end_ms:1000,latest:true});
 assert.equal(f.runtime.dialogue.lastRequest.text,'레버 당겨줘');
 f.socket.receive({type:'session.input_transcript.delta',event_id:'wrong',delta:'a young girl',start_ms:0,end_ms:1000});
 assert.equal(f.events.some(e=>e.delta==='a young girl'),false);
 assert.equal(f.runtime.dialogue.snapshot().transcript_authority,'gpt_live_transcribe');
 f.session.setMuted(true);assert.equal(f.worker.resets,1);
 const count=f.runtime.coordinator.commands.size;
 f.worker.onEvent({type:'transcript',id:2,text:'버튼 눌러줘',start_ms:2000,end_ms:3000,latest:true});
 assert.equal(f.runtime.coordinator.commands.size,count);
 await f.session.close();assert.equal(f.worker.closed,true);
});
test('cancel during transcription connection cannot open a late Live connection',async t=>{
 const f=await fixture(t,{waitForLoad:true});const pending=f.session.create('synthetic-key');
 const rejected=assert.rejects(pending,/session_cancelled/);
 await until(()=>f.worker);await f.session.close();f.release();await rejected;
 assert.equal(f.opens,0);assert.equal(f.worker.closed,true);
});

test('human partials are presentation only; only final text reaches the game executor',async t=>{
 const f=await fixture(t);await f.session.create('synthetic-key');f.worker.onEvent({type:'speech_start',id:1});
 f.worker.onEvent({type:'partial_transcript',id:1,text:'레버 당겨',item_id:'p1'});
 assert.equal(f.events.at(-1).type,'presentation.user');assert.equal(f.events.at(-1).phase,'delta');
 assert.equal(f.runtime.coordinator.commands.size,0);assert.equal(f.runtime.dialogue.lastRequest?.text,undefined);
 f.worker.onEvent({type:'transcript',id:1,text:'레버 당기지 마.',start_ms:0,end_ms:1000,latest:true});
 assert.equal(f.runtime.dialogue.lastRequest.text,'레버 당기지 마.');
 f.session.setMuted(true);assert.equal(f.events.at(-1).phase,'cancel');
 const count=f.events.length;f.worker.onEvent({type:'partial_transcript',id:1,text:'늦은 결과'});assert.equal(f.events.length,count);
});
test('TV enable flag reaches the real transcription factory, disabled mode keeps completed-only transport',async t=>{
 for(const enabled of ['0','1']){
  const f=await fixture(t,{env:{TV_HEAD_EXPRESSIONS:enabled}});await f.session.create('synthetic-key');
  assert.equal(f.worker.streamPartials,enabled==='1');
 }
});
test('silent startup cannot speak or prime map narration; first microphone speech opens without buffering',async t=>{
 const f=await fixture(t);await f.session.create('synthetic-key');
 const sentBefore=f.socket.sent.filter(e=>e.type.endsWith('.append'));
 assert.equal(sentBefore.length,0,'no game context before the user speaks');
 const audio=Buffer.alloc(960,40).toString('base64');
 f.socket.receive({type:'session.output_audio.delta',delta:audio});
 f.socket.receive({type:'session.output_transcript.delta',event_id:'unsolicited',delta:'나 레버 위치 알려줘',start_ms:0,end_ms:500});
 assert.equal(f.events.length,0,'startup output stays off the microphone/speaker UI path');
 assert.equal(f.runtime.dialogue.open.has('assistant'),false,'unheard output cannot enter conversation memory');
 assert.equal(f.session.snapshot().startup_suppressed.audio_bytes,960);
 assert.equal(f.session.snapshot().startup_suppressed.transcript_deltas,1);
 f.worker.onEvent({type:'speech_start',id:1});
 await until(()=>f.socket.sent.some(e=>e.type==='session.thinking.append'));
 f.socket.receive({type:'session.output_audio.delta',delta:audio});
 f.socket.receive({type:'session.output_transcript.delta',event_id:'reply',delta:'응',start_ms:1000,end_ms:1200});
 assert.equal(f.events.filter(e=>e.type==='audio.output').length,1);
 assert.equal(f.events.find(e=>e.speaker==='ai').delta,'응');
});
test('transcription service failure closes the voice session without falling back to damaged Live authority',async t=>{
 for (const muted of [false, true]) {
  const f=await fixture(t);await f.session.create('synthetic-key');
  if (muted) f.session.setMuted(true);
  f.worker.onEvent({type:'error',code:'transcription_timeout'});await until(()=>f.session.state==='closed');
  assert.equal(f.runtime.coordinator.commands.size,0);assert.equal(f.worker.closed,true);assert.equal(f.session.error,'transcription_timeout');
 }
});

test('native feedback requires voiced PCM and status questions never enter action selection', async t => {
 const f=await fixture(t);await f.session.create('synthetic-key');
 f.worker.onEvent({type:'speech_start',id:1});
 f.worker.onEvent({type:'transcript',id:1,text:'도착했어?',start_ms:0,end_ms:1000,latest:true});
 const notice=f.runtime.dialogue.speechNotice;
 await until(()=>notice.snapshot()?.attempts===1);
 assert.equal(f.runtime.coordinator.commands.size,0);assert.equal(notice.snapshot().kind,'idle');
 f.socket.receive({type:'session.output_audio.delta',delta:Buffer.alloc(960).toString('base64')});
 f.socket.receive({type:'session.output_transcript.delta',event_id:'idle-reply',delta:'지금 진행 중인 행동이나 확인된 완료 결과는 없어.',start_ms:2000,end_ms:3000});
 await new Promise(r=>setTimeout(r,650));assert.equal(notice.snapshot().state,'pending');
 f.socket.receive({type:'session.output_audio.delta',delta:Buffer.alloc(960,40).toString('base64')});
 assert.equal(notice.snapshot().state,'speech_observed');
});

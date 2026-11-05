import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {TypedVoiceInput} from '../src/typed-voice-input.mjs';
import {synthesizeTypedVoice, MAX_TYPED_PCM} from '../src/typed-voice-provider.mjs';
import {attachNativeController} from '../src/native-controller.mjs';

const next = () => new Promise(r=>setImmediate(r));
function fixture(options={}) {
  let clock=0, current=true; const audio=[],events=[];
  const session={state:'connected',muted:false,appendAudio:raw=>audio.push(Buffer.from(raw,'base64'))};
  const input=new TypedVoiceInput({session,send:e=>events.push(e),automatic:false,now:()=>clock,
    isCurrent:()=>current,synthesize:async()=>Buffer.alloc(1920,1),...options});
  return {input,session,audio,events,tick:ms=>{clock=ms;input.tick();},changeWorld:()=>{current=false;}};
}
const request=(id='a',text='이쪽은 내가 맡을게.')=>({utterance_id:id,text});

test('typed PCM is paced continuously, including silence; no text is appended to Live',async()=>{
 const f=fixture();await f.input.speak(request());assert.equal(f.audio.length,0);
 f.tick(20);assert.equal(f.audio[0].length,960);assert.equal(f.input.state,'speaking');
 f.tick(40);assert.equal(f.input.state,'idle');assert.equal(f.events.at(-1).sent_bytes,1920);
 f.tick(100);assert.equal(f.audio.length,5);assert.ok(f.audio.slice(2).every(b=>b.every(v=>v===0)));
 f.input.close();
});
test('duplicate and concurrent speech cannot restart or overwrite an utterance',async()=>{
 let resolve;const f=fixture({synthesize:()=>new Promise(r=>resolve=r)});
 const first=f.input.speak(request());
 await assert.rejects(f.input.speak(request()),/tts_duplicate/);
 await assert.rejects(f.input.speak(request('b')),/tts_busy/);
 resolve(Buffer.alloc(960,1));await first;f.tick(20);
 await assert.rejects(f.input.speak(request()),/tts_duplicate/);f.input.close();
});
test('cancelled synthesis cannot speak later, including after another utterance starts',async()=>{
 const resolves=[];const f=fixture({synthesize:()=>new Promise(r=>resolves.push(r))});
 const old=f.input.speak(request());f.input.cancel();const newer=f.input.speak(request('b'));
 resolves[0](Buffer.alloc(960,3));await old;assert.equal(f.input.state,'synthesizing');
 resolves[1](Buffer.alloc(960,7));await newer;f.tick(20);assert.ok(f.audio[0].every(v=>v===7));f.input.close();
});
test('cancel during speech drops remaining PCM without cancelling a game task',async()=>{
 const f=fixture();await f.input.speak(request());f.tick(20);f.input.cancel();f.tick(40);
 assert.ok(f.audio[1].every(v=>v===0));assert.equal(f.events.find(e=>e.state==='cancelled').sent_bytes,960);f.input.close();
});
test('map identity change cancels pending synthesis and closes its voice session',async()=>{
 let resolve,closed=0;const f=fixture({synthesize:()=>new Promise(r=>resolve=r),onFatal:()=>closed++});
 const pending=f.input.speak(request());f.changeWorld();f.tick(20);resolve(Buffer.alloc(960,1));await pending;
 assert.equal(closed,1);assert.equal(f.audio.length,0);assert.equal(f.input.closed,true);
});
test('disconnect during synthesis cannot write into a replacement session',async()=>{
 let resolve;const f=fixture({synthesize:()=>new Promise(r=>resolve=r)});const p=f.input.speak(request());
 f.input.close();resolve(Buffer.alloc(960,1));await p;f.tick(20);assert.equal(f.audio.length,0);
});
test('mute discards queued audio; unmute never resumes old speech',async()=>{
 const f=fixture();await f.input.speak(request());f.session.muted=true;f.tick(20);
 await assert.rejects(f.input.speak(request('b')),/tts_muted/);f.session.muted=false;f.tick(40);
 assert.ok(f.audio[0].every(v=>v===0));f.input.close();
});
test('long clock stalls stop transmission instead of sending a burst of delayed speech',async()=>{
 let closed=0;const f=fixture({onFatal:()=>closed++});await f.input.speak(request());f.tick(600);
 assert.equal(closed,1);assert.equal(f.audio.length,0);assert.equal(f.events.find(e=>e.code)?.code,'tts_audio_clock_stalled');
});
test('provider error is explicit, no text fallback or automatic repeat, manual retry allowed',async()=>{
 let count=0;const f=fixture({synthesize:async()=>{if(++count===1)throw Error('private upstream URL');return Buffer.alloc(960,1);}});
 await f.input.speak(request());assert.equal(f.events.at(-1).code,'tts_synthesis_failed');assert.equal(f.audio.length,0);
 await f.input.speak(request('b'));f.tick(20);assert.equal(f.audio.length,1);f.input.close();
});
test('malformed, empty and oversized inputs fail without provider work',async()=>{
 let calls=0;const f=fixture({synthesize:async()=>{calls++;return Buffer.alloc(960,1);}});
 for(const req of [request('a',' '),request('a','가'.repeat(301)),request('../a')])await assert.rejects(f.input.speak(req),/tts_invalid/);
 assert.equal(calls,0);f.input.close();
 await assert.rejects(synthesizeTypedVoice('x',{voice:'arbitrary-command'}),/tts_invalid_voice/);
 await assert.rejects(synthesizeTypedVoice('a\u0000b'),/tts_invalid_text/);
});
test('invalid or unbounded PCM never reaches Live',async()=>{
 for(const pcm of [Buffer.alloc(0),Buffer.alloc(3),Buffer.alloc(MAX_TYPED_PCM+2)]){
  const f=fixture({synthesize:async()=>pcm});await f.input.speak(request());f.tick(20);
  assert.equal(f.events.find(e=>e.code)?.code,'tts_invalid_audio');assert.ok(f.audio.every(b=>b.every(v=>v===0)));f.input.close();
 }
});

function controllerFixture(){
 const ws=new EventEmitter();ws.readyState=1;ws.bufferedAmount=0;const events=[];ws.send=s=>events.push(JSON.parse(s));
 let live,typed,context={map_instance_id:'one'};let submitted=0;
 attachNativeController(ws,{broker:{},snapshot:()=>({}),publish:()=>{},getLive:()=>live,setLive:s=>{live=s;},env:{},
  game:{preflightVoice:()=>context,createDialogue:()=>{},submit:()=>{submitted++;}},
  sessionFactory:()=>({state:'idle',muted:false,audio:[],async create(){this.state='connected';},async close(){this.state='closed';},
    setMuted(value){this.muted=value;},appendAudio(data){this.audio.push(data);}}),
  typedVoiceFactory:options=>(typed=new TypedVoiceInput({...options,automatic:false,synthesize:async()=>Buffer.alloc(960,1)}))});
 return {ws,events,get live(){return live;},get typed(){return typed;},get submitted(){return submitted;},
  emit:async e=>{ws.emit('message',Buffer.from(JSON.stringify(e)),false);await next();},
  start:async mode=>{ws.emit('message',Buffer.from(JSON.stringify({type:'voice.start',api_key:'synthetic-typed-test-key',input_mode:mode})),false);await next();}};
}
test('native typed input is owned, rejects microphone mixing, and never submits typed text as a task',async()=>{
 const f=controllerFixture();await f.start('tts');await f.emit({type:'tts.speak',...request()});
 assert.equal(f.typed.state,'speaking');assert.equal(f.submitted,0);
 await f.emit({type:'audio.input',audio:'AAA='});assert.equal(f.events.at(-1).code,'tts_microphone_disabled');
 await f.emit({type:'voice.stop'});assert.equal(f.live.state,'closed');assert.equal(f.typed.closed,true);
 assert.equal(JSON.stringify(f.events).includes('synthetic-typed-test-key'),false);f.ws.emit('close');
});
test('legacy microphone clients stay unchanged and cannot accidentally invoke TTS',async()=>{
 const f=controllerFixture();await f.start(undefined);await f.emit({type:'audio.input',audio:'AAA='});assert.equal(f.live.audio.length,1);
 await f.emit({type:'tts.speak',...request()});assert.equal(f.events.at(-1).code,'tts_mode_required');f.ws.emit('close');
});
test('native disconnect cancels its synthetic source and voice session',async()=>{
 const f=controllerFixture();await f.start('tts');f.ws.emit('close');await next();assert.equal(f.typed.closed,true);assert.equal(f.live.state,'closed');
});

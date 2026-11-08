import test from 'node:test';
import assert from 'node:assert/strict';
import {SpeechNotice} from '../src/coordinator/speech-notice.mjs';
import {VoiceTestClock} from './helpers/voice-clock.mjs';
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(verify){const clock=new VoiceTestClock(),sent=[],events=[];let current=true;
 const n=new SpeechNotice({clock,verify,requireAudio:true,current:()=>current,send:(type,text)=>sent.push({type,text}),diagnose:(name,data)=>events.push({name,data})});
 n.announce({key:'key',kind:'interacted',text:'actual completed interaction',operation_id:'op'});
 return {n,clock,sent,events,invalidate:()=>current=false};}
test('semantic verification accepts outcome wording with audio and prevents retry',async()=>{
 const f=fixture(async()=>({verdict:'consistent'}));f.n.observeAudio();f.n.observeTranscript({delta:'레버는 켜져 있고 문도 열린 상태야.',end_ms:2000});
 await f.clock.advance(700);await tick();assert.equal(f.n.snapshot().state,'speech_observed');
 await f.clock.advance(10000);assert.equal(f.sent.length,1);
});
test('positive regex cannot bypass semantic contradiction; ACK is not speech proof',async()=>{
 const f=fixture(async()=>({verdict:'contradicts'}));f.n.observeAudio();f.n.observeTranscript({delta:'조작을 완료했어. 문도 열렸어.',end_ms:2000});
 await f.clock.advance(700);await tick();assert.equal(f.n.snapshot().state,'pending');
 await f.clock.advance(10000);assert.equal(f.n.snapshot().state,'unconfirmed');assert.equal(f.sent.length,2);
});
test('verification arriving after a negation suffix, new turn or invalidation never confirms an old answer',async()=>{
 for(const mode of ['suffix','cancel','scope']){
  let resolve;const f=fixture(()=>new Promise(r=>resolve=r));f.n.observeAudio();f.n.observeTranscript({delta:'다 했다고 ',end_ms:2000});
  await f.clock.advance(700);assert.ok(resolve);
  if(mode==='suffix')f.n.observeTranscript({delta:'말할 수 없어.',end_ms:2200});else if(mode==='cancel')f.n.cancel('user_speech');else f.invalidate();
  resolve({verdict:'consistent'});await tick();assert.notEqual(f.n.snapshot().state,'speech_observed',mode);
 }
});
test('missing audio and unavailable model are never promoted to success',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;return {verdict:'consistent'};});
 f.n.observeTranscript({delta:'조작했어.',end_ms:2000});await f.clock.advance(700);await tick();assert.equal(calls,0);
 const g=fixture(async()=>({verdict:'unavailable'}));g.n.observeAudio();g.n.observeTranscript({delta:'조작했어.',end_ms:2000});
 await g.clock.advance(700);await tick();assert.equal(g.n.snapshot().state,'pending');
});

test('a late semantic check can finish after the generation window without bypassing evidence or waiting forever',async()=>{
 let done;const f=fixture(()=>new Promise(r=>done=r));f.n.observeAudio();f.n.observeTranscript({delta:'목표에 도착했어. 다음은 어디를 볼까?',end_ms:2000});
 await f.clock.advance(16000);assert.equal(f.n.snapshot().state,'pending');done({verdict:'consistent'});await tick();assert.equal(f.n.snapshot().state,'speech_observed');
 const g=fixture(()=>new Promise(()=>{}));g.n.observeAudio();g.n.observeTranscript({delta:'도착했어.',end_ms:2000});await g.clock.advance(31000);assert.equal(g.n.snapshot().state,'unconfirmed');
});

test('occupied action model defers verification independently of ongoing audio but remains bounded and evidence gated',async()=>{
 for(const verdict of ['consistent','contradicts','unavailable']){
  let available=false,calls=0;
  const f=fixture(async()=>{calls++;return {verdict:available?verdict:'unavailable'};});
  f.n.observeAudio();f.n.observeTranscript({delta:'너 있는 쪽에 도착했어.',end_ms:2000});
  await f.clock.advance(700);await tick();assert.equal(f.n.snapshot().state,'pending');
  // It is not safe to start a new spoken turn, but reading the existing reply
  // must still be possible once the same action model becomes available.
  f.n.canSpeak=()=>false;
  await f.clock.advance(16000);await tick();assert.equal(f.n.snapshot().state,'pending');
  available=true;await f.clock.advance(300);await tick();
  if(verdict==='consistent')assert.equal(f.n.snapshot().state,'speech_observed');
  else {await f.clock.advance(16000);await tick();assert.equal(f.n.snapshot().state,'unconfirmed');}
  assert.ok(calls>=2);assert.equal(f.sent.length,1);
 }
});

test('completion crossing a spoken sentence verifies its complete text with temporal context, never an orphan tail',async()=>{
 const checked=[],clock=new VoiceTestClock();
 const n=new SpeechNotice({clock,verify:async(notice,text)=>{checked.push([text,notice.pre_completion_transcript]);return {verdict:'consistent'};},requireAudio:true,current:()=>true,send:()=>{}});
 n.observeTranscript({delta:'도착',start_ms:0,end_ms:200,utterance_id:'same'});await clock.advance(30);
 n.announce({key:'completion',kind:'arrived',text:'도착 확인',operation_id:'op'},{audioNowMs:350});
 n.observeAudio();await clock.advance(700);await tick();assert.deepEqual(checked,[]);
 // A generated token can arrive behind playback time and still be essential.
 n.observeTranscript({delta:'했어!',start_ms:200,end_ms:300,utterance_id:'same'});await clock.advance(700);await tick();
 assert.deepEqual(checked,[['도착했어!','도착']]);assert.equal(n.snapshot().state,'speech_observed');
});

test('crossing-turn negation and an already completed pre-event claim are kept for semantic rejection',async()=>{
 for(const [prefix,suffix] of [['조작했다고 ','말할 수 없어.'],['다 조작했어','.']]){
  const checked=[],clock=new VoiceTestClock();
  const n=new SpeechNotice({clock,verify:async(notice,text)=>{checked.push([text,notice.pre_completion_transcript]);return {verdict:'unverifiable'};},requireAudio:true,current:()=>true,send:()=>{}});
  n.observeTranscript({delta:prefix,end_ms:200,utterance_id:'same'});await clock.advance(20);
  n.announce({kind:'interacted',operation_id:'op'});n.observeAudio();n.observeTranscript({delta:suffix,end_ms:400,utterance_id:'same'});
  await clock.advance(700);await tick();assert.deepEqual(checked,[[prefix+suffix,prefix]]);assert.equal(n.snapshot().state,'pending');
 }
});

test('a completion retry checks its fresh reply and requires fresh audio',async()=>{
 const checked=[];
 const f=fixture(async(notice,text)=>{
  checked.push([text,notice.pre_completion_transcript]);
  return {verdict:text==='스위치를 작동시켰어.'?'consistent':'unverifiable'};
 });
 f.n.observeAudio();
 f.n.observeTranscript({delta:'아직 스위치를 누르는 중이야.',end_ms:2000});
 await f.clock.advance(700);await tick();
 await f.clock.advance(4500);
 assert.equal(f.sent.length,2);
 f.n.observeTranscript({delta:'예전 응답의 중복 델타',end_ms:2000});
 f.n.observeTranscript({delta:'스위치를 작동시켰어.',end_ms:3000});
 await f.clock.advance(700);await tick();
 assert.equal(f.n.snapshot().state,'pending');
 f.n.observeAudio();await tick();
 assert.equal(f.n.snapshot().state,'speech_observed');
 assert.deepEqual(checked.map(([text])=>text),['아직 스위치를 누르는 중이야.','스위치를 작동시켰어.']);
});

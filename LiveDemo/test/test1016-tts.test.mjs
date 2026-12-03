import test from 'node:test';
import assert from 'node:assert/strict';
import {test1016Speech} from '../src/test1016-tts.mjs';
import {Test1016VoiceSession} from '../src/test1016-voice-session.mjs';

const settings = {TEST1016_TTS_PROVIDER:'elevenlabs', ELEVENLABS_VOICE_ID:'test-voice', ELEVENLABS_API_KEY:'test-key'};

test('Korean synthesis sends only the final line and consistent settings, plays aligned PCM and stops on interruption',async()=>{
  const calls=[], events=[];
  const adapter=test1016Speech(settings,async(url,options)=>{
    calls.push({url,...options});
    return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(107));c.enqueue(new Uint8Array(3733));c.close();}}));
  });
  const voice=new Test1016VoiceSession({synthesis:adapter,onEvent:e=>events.push(e)});
  const ctrl=new AbortController();
  assert.equal(await voice.speak('여기야.',ctrl.signal,()=>true),true);
  assert.deepEqual(events.filter(e=>e.type==='audio.output').map(e=>Buffer.from(e.audio,'base64').length),[1920,1920]);
  assert.equal(events.at(-1).cancelled,false);
  await assert.rejects(voice.speak('갈게.',ctrl.signal,()=>true,()=>ctrl.abort()),{name:'AbortError'});
  assert.equal(events.at(-1).cancelled,true);
  assert.equal(calls[1].signal.aborted,true);
  assert.equal(calls[0].url,'https://api.elevenlabs.io/v1/text-to-speech/test-voice/stream?output_format=pcm_24000');
  const request=JSON.parse(calls[0].body);
  assert.deepEqual(request,{text:'여기야.',model_id:'eleven_flash_v2_5',language_code:'ko',voice_settings:{speed:1,stability:0.75,similarity_boost:0.8}});
  assert.deepEqual(request.voice_settings,JSON.parse(calls[1].body).voice_settings);
  assert.ok(!JSON.stringify(voice.snapshot()).includes('test-key'));
});

test('explicit provider rejects incomplete settings and exposes only an HTTP status on refusal',async()=>{
  assert.equal(test1016Speech({}).model,'gpt-4o-mini-tts');
  assert.throws(()=>test1016Speech({...settings,ELEVENLABS_API_KEY:''}),/key_missing/);
  assert.throws(()=>test1016Speech({...settings,ELEVENLABS_SPEED:'1.5'}),/settings_invalid/);
  const adapter=test1016Speech(settings,async()=>new Response('sensitive response',{status:401}));
  await assert.rejects(adapter.stream(null,'test',new AbortController().signal),{message:'elevenlabs_http_401'});
});

test('a stalled response or partial PCM retries the same line once; late bytes never play twice',async()=>{
  for(const stall of ['headers','partial-pcm']){
    const late=Promise.withResolvers(),calls=[],events=[],diagnostics=[];
    let stream;
    const adapter={stream(_client,line,signal){
      calls.push({line,signal});
      if(calls.length===2)return new Response(new Uint8Array(1920));
      if(stall==='headers')return late.promise;
      return new Response(new ReadableStream({start(c){stream=c;c.enqueue(new Uint8Array(20));}}));
    }};
    const voice=new Test1016VoiceSession({synthesis:adapter,firstAudioTimeoutMs:30,onEvent:e=>events.push(e)});
    voice.executor={diagnose:(name,data)=>diagnostics.push([name,data.phase])};
    let starts=0;
    assert.equal(await voice.speak('내가 먼저 갈게.',new AbortController().signal,()=>true,()=>starts++),true);
    if(stream){stream.enqueue(new Uint8Array(1900));stream.close();}
    else late.resolve(new Response(new Uint8Array(1920)));
    await new Promise(setImmediate);
    assert.deepEqual(calls.map(c=>c.line),['내가 먼저 갈게.','내가 먼저 갈게.']);
    assert.equal(calls[0].signal.aborted,true);
    assert.equal(starts,1);
    assert.equal(events.filter(e=>e.type==='audio.output').length,1);
    assert.deepEqual(diagnostics,[['turn_voice.first_audio_timeout',stall==='headers'?'awaiting_response':'awaiting_pcm']]);
  }
});

test('two silent attempts surface a timeout; interruption and stale context suppress the retry',async()=>{
  for(const outcome of ['timeout','interrupt','changed']){
    let calls=0,current=true;
    const ctrl=new AbortController();
    const voice=new Test1016VoiceSession({firstAudioTimeoutMs:20,synthesis:{stream(){calls++;return new Promise(()=>{});}}});
    const pending=voice.speak('여기 있어.',ctrl.signal,()=>current);
    if(outcome==='interrupt')ctrl.abort();
    if(outcome==='changed')current=false;
    if(outcome==='timeout')await assert.rejects(pending,/speech_first_audio_timeout/);
    else assert.equal(await pending,false);
    assert.equal(calls,outcome==='timeout'?2:1);
  }
});

test('one immediate caption survives two silent attempts without any false audio-start receipt',async()=>{
 const events=[];let began=0,captions=0;
 const voice=new Test1016VoiceSession({firstAudioTimeoutMs:12,onEvent:e=>events.push(e),
   synthesis:{stream:()=>new Promise(()=>{})}});
 const result=voice.speak('여긴 발판이 보여.',new AbortController().signal,()=>true,()=>began++,()=>captions++);
 assert.deepEqual(events.map(e=>e.type),['transcript']);
 await assert.rejects(result,/speech_first_audio_timeout/);
 assert.equal(began,0);assert.equal(captions,1);assert.equal(events.at(-1).cancelled,true);
});

test('a response later than the former four-second deadline plays once and a repeated short cue reuses its PCM',async()=>{
 const events=[];let calls=0;
 const voice=new Test1016VoiceSession({onEvent:e=>events.push(e),synthesis:{async stream(){
   calls++;await new Promise(resolve=>setTimeout(resolve,4100));return new Response(new Uint8Array(1920));
 }}});
 for(let i=0;i<2;i++)assert.equal(await voice.speak('발판이 멈췄어!',new AbortController().signal,()=>true),true);
 assert.equal(calls,1);
 assert.equal(events.filter(e=>e.type==='audio.output').length,2);
 assert.equal(events.filter(e=>e.type==='transcript').length,2);
});

test('unheard answers use local PCM once when remote headers or the first packet stall, and keep the primary voice when healthy',async()=>{
 for(const phase of ['headers','partial','healthy','local-failed','user-interrupt']){
  const events=[],diagnostics=[],input=new AbortController(),late=Promise.withResolvers();
  const pcm=()=>new Response(Buffer.alloc(1920,17));
  let fallbackCalls=0,remoteSignal;
  const voice=new Test1016VoiceSession({localSpeechDelayMs:15,firstAudioTimeoutMs:400,
    onEvent:e=>events.push(e),synthesis:{stream:async(_c,_text,s)=>{
      remoteSignal=s;
      if(phase==='healthy')return pcm();
      if(phase==='partial')return new Response(new ReadableStream({start(c){c.enqueue(Buffer.alloc(12));}}));
      return late.promise;
    }},localSpeech:async text=>{
      fallbackCalls++;
      assert.equal(text,'저쪽 길이 열렸어.');
      if(phase==='local-failed'){late.resolve(pcm());throw Error('no_local_voice');}
      return pcm();
    }});
  voice.executor={diagnose:n=>diagnostics.push(n)};
  const result=voice.speak('저쪽 길이 열렸어.',input.signal,()=>true);
  if(phase==='user-interrupt'){await new Promise(setImmediate);input.abort();}
  assert.equal(await result,phase!=='user-interrupt');
  late.resolve(pcm());await new Promise(setImmediate);
  const backup=['headers','partial'].includes(phase);
  assert.equal(remoteSignal.aborted,backup || phase==='user-interrupt',phase);
  assert.equal(fallbackCalls,['healthy','user-interrupt'].includes(phase)?0:1,phase);
  assert.equal(diagnostics.includes('turn_voice.local_audio_started'),backup,phase);
  assert.equal(events.filter(e=>e.type==='audio.output').length,phase==='user-interrupt'?0:1,phase);
  assert.equal(events.filter(e=>e.type==='transcript').length,1,phase);
  assert.equal(voice.shortClips.size,['healthy','local-failed'].includes(phase)?1:0,phase);
 }
});

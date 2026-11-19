// Controlled transport experiment. Synthetic Korean input; real Live output.
// Runs only the context feed in product arms; no action AI, face AI, or Unreal.
import WebSocket from 'ws';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
import {DialogueGameContext} from '../src/coordinator/dialogue-game-context.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {pathToFileURL} from 'node:url';
import {contextMotionObservation} from './context-motion-fixture.mjs';
import {diagnosticSourceHashes} from '../src/diagnostics.mjs';
const arg=n=>process.argv.find(s=>s.startsWith(`--${n}=`))?.slice(n.length+3);
const output=resolve(arg('output')??''),condition=arg('condition');
const sha=b=>createHash('sha256').update(b).digest('hex');
const text='오늘은 작은 도서관을 함께 둘러볼 거야. 입구에서는 안내 지도를 확인하고 조용히 걸어가면 돼. 왼쪽 서가에는 여행과 역사에 관한 책들이 가지런히 놓여 있어. 창가의 밝은 자리에서는 마음에 드는 책을 편하게 읽을 수 있어. 필요한 책을 찾기 어렵다면 안내 데스크에 물어보면 돼. 책을 다 읽은 다음에는 정해진 반납대에 올려놓아 줘. 잠깐 쉬고 싶으면 복도 끝의 작은 휴게실을 이용할 수 있어. 마지막으로 가지고 온 물건을 챙기고 천천히 집으로 돌아가면 돼.';
const request='준비한 안내문을 처음부터 끝까지 차분하게 읽어 줘.';
if(!arg('output'))throw Error('output_required');
await mkdir(output,{recursive:false});
if(process.argv.includes('--prepare')){
 const pcm=await synthesizeTypedVoice(request);
 await writeFile(join(output,'input.pcm'),pcm);
 await writeFile(join(output,'fixture.json'),JSON.stringify({request,text,input_sha256:sha(pcm),rate:24000,channels:1,format:'s16le'},null,2));
 console.log(JSON.stringify({prepared:true,seconds:pcm.length/48000,output}));
}else{
 if(!['none','during','before','during-heavy','product-before','product-after'].includes(condition)||!arg('fixture')||!arg('key-file'))throw Error('invalid_arguments');
 const product=condition.startsWith('product-'),probe=process.argv.includes('--protocol-probe');
 if(condition==='product-before'&&!arg('baseline-module'))throw Error('baseline_module_required');
 const contextSource=condition==='product-before'?pathToFileURL(resolve(arg('baseline-module'))):new URL('../src/coordinator/dialogue-game-context.mjs',import.meta.url);
 const Context=condition==='product-before'?(await import(contextSource)).DialogueGameContext:DialogueGameContext;
 const fixture=JSON.parse(await readFile(join(arg('fixture'),'fixture.json'),'utf8'));
 const spoken=await readFile(join(arg('fixture'),'input.pcm'));
 if(sha(spoken)!==fixture.input_sha256)throw Error('fixture_hash_mismatch');
 const payload=JSON.stringify({map:'synthetic_library',scope:'read_only_fixture',objects:Array.from({length:12},(_,i)=>({
  id:`shelf_${i}`,label:`shelf_${i}`,kind:'shelf',visible:true,position:[i*200,100,0],state:{open:false,active:false,description:'The shelf is unchanged. This is background data and not a request to speak.'}}))});
 const fragments=[];let fragment='';
 for(const char of payload){if(Buffer.byteLength(fragment+char)>320){fragments.push(fragment);fragment='';}fragment+=char;}
 if(fragment)fragments.push(fragment);
 const session={model:'gpt-live-1',store:false,delegation:{type:'client'},audio:{format:{type:'audio/pcm',rate:24000},output:{voice:'marin'}},
  instructions:`너는 한국어 낭독 도우미다. 사용자가 읽어 달라고 말하기 전에는 조용히 기다린다. 요청을 받으면 아래 안내문을 순서대로 빠짐없이 한 번만 차분하게 읽는다. 다른 인사나 해설을 추가하지 않는다. 배경 상태 자료가 도착해도 낭독을 다시 시작하거나 내용을 바꾸지 않는다. 다음은 읽을 안내문이다.\n${fixture.text}`};
 if(probe)session.instructions=await readFile(new URL('../prompts/game-live.ko.txt',import.meta.url),'utf8');
 const seconds=70,inputStartMs=12000,contextMs=arg('context-start-ms')===undefined?
  (condition==='before'?1000:condition==='during-heavy'||product?18000:22000):Number(arg('context-start-ms'));
 if(!Number.isFinite(contextMs)||contextMs<0||contextMs>=seconds*1000)throw Error('invalid_context_start');
 const dynamic=process.argv.includes('--dynamic'),motion=process.argv.includes('--motion');
 const schedule=condition==='during-heavy'?Array.from({length:10},(_,i)=>contextMs+i*4000):[contextMs];
 const trace=[],audio=[],pending=new Map(),contextAwaiters=new Map();let socket,started=false,closed=false,origin=0,closeAt=null,pcmBytes=0,lastOutputAt,maxGap=0,maxLate=0,err,feed;
 const now=()=>performance.now()-origin;
 const log=(event,data={})=>trace.push({elapsed_ms:now(),event,...data});
 const send=e=>socket.send(JSON.stringify(e));
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 await writeFile(join(output,'expectations.json'),JSON.stringify({condition,seconds,inputStartMs,contextMs,schedule,
  fixture,session_config_sha256:sha(JSON.stringify(session)),payload_sha256:sha(payload),payload_bytes:Buffer.byteLength(payload),fragment_count:fragments.length,
  preregistered:'Same synthetic input and exact requested passage. Compare Live captions and two offline ASRs of received PCM; note passage coverage and internal missing endings. Context-before vs context-during controls equal facts and message count. Reject runs with input stalls or context errors before shutdown. Timing is fixed in advance. One run per arm is exploratory; replication or held-out passage required before generalization.',
   product_context:product,product_source_sha256:product?sha(await readFile(contextSource)):null,motion,probe,sources:diagnosticSourceHashes(),
   state_schedule:dynamic?[{at_ms:28000,door_open:true},{at_ms:40000,door_open:false}]:[],
   scope:'No user microphone data, action AI, expression classifier or Unreal'},null,2));
 try{
  let key=(await readFile(arg('key-file'),'utf8')).trim();
  socket=new WebSocket('wss://api.openai.com/v1/live/sessions',{headers:{Authorization:`Bearer ${key}`},handshakeTimeout:15000});key='';
  await new Promise((ok,no)=>{
   const timer=setTimeout(()=>no(Error('startup_timeout')),25000);
   socket.on('open',()=>send({type:'session.start',session}));
   socket.on('error',()=>no(Error('socket_error')));
   socket.on('unexpected-response',(_req,res)=>{res.resume();no(Error(`http_${res.statusCode}`));});
   socket.on('close',()=>{closed=true;if(!started){clearTimeout(timer);no(Error('closed_before_started'));}});
   socket.on('message',bytes=>{
    const e=JSON.parse(bytes.toString());
    if(e.type==='session.started'){started=true;origin=performance.now();clearTimeout(timer);ok();return;}
    if(e.type==='session.output_audio.delta'){
     const pcm=Buffer.from(e.delta,'base64'),at=now();let square=0,peak=0;
     for(let i=0;i<pcm.length;i+=2){const v=pcm.readInt16LE(i);square+=v*v;peak=Math.max(peak,Math.abs(v));}
     if(lastOutputAt!==undefined)maxGap=Math.max(maxGap,at-lastOutputAt);lastOutputAt=at;
     log(e.type,{offset:pcmBytes,bytes:pcm.length,rms:Math.sqrt(square/(pcm.length/2)),peak});audio.push(pcm);pcmBytes+=pcm.length;return;
    }
    if(e.type.endsWith('.appended')){log(e.type,{start_ms:e.start_ms,end_ms:e.end_ms,client_event_id:e.client_event_id,ack_latency_ms:pending.has(e.client_event_id)?now()-pending.get(e.client_event_id):null});pending.delete(e.client_event_id);contextAwaiters.get(e.client_event_id)?.(true);}
    else if(e.type.includes('transcript'))log(e.type,{delta:e.delta,start_ms:e.start_ms,end_ms:e.end_ms});
    else if(e.type==='error'){const id=e.client_event_id??e.error?.client_event_id;log(e.type,{code:e.error?.code,client_event_id:id});contextAwaiters.get(id)?.(false);}
    else log(e.type,{reason:e.reason});
    if(e.type==='session.closed'){closed=true;socket.close();}
   });
  });
  if(product){
   const context={session_id:'controlled_session',map_instance_id:'controlled_map',observer_id:'companion'};
   let revision=0;
   const observationProvider={getObservation(){
    if(motion) {
      const at=now(),o=contextMotionObservation(context,++revision,at,{dynamic,objectCount:process.argv.includes('--crowded')?15:6});
      if(probe) {
        // Hold the target consistently to the person's right while they move;
        // later withdraw measured heading instead of inventing a direction.
        const player=o.spatial_subjects[1],angle=.1*Math.sin(at/1000);
        player.forward=at<45000?[Math.cos(angle),Math.sin(angle),0]:null;
        if(at>=45000) {player.direction_origin=null;player.heading_source=null;}
        for(const object of o.known_objects)delete object.view_context;
      }
      return o;
    }
    const o=mockObservation(context,{revision:++revision});
    if(dynamic)o.known_objects[1].state.open=now()>=28000&&now()<40000;
    for(let i=0;i<14;i++)o.known_objects.push({...o.known_objects[0],id:`shelf_${i}`,label:`shelf_${i}`,kind:'shelf',position:[200*i,300,0],
     state:{active:false,description:'The shelf is visible and unchanged. This background fact does not ask the assistant to speak.'}});
    return o;
   }};
   feed=new Context({coordinator:{context,closed:false,observationProvider,bounded:async(_name,fn)=>fn(new AbortController().signal)},
    config:coordinatorConfig({}),capacity:()=>31-pending.size,onChange(){},diagnose:log,
    append:(content,priority)=>new Promise(resolveAck=>{
     const event_id=randomUUID(),timer=setTimeout(()=>settle(false),15000);
     const settle=ok=>{clearTimeout(timer);contextAwaiters.delete(event_id);pending.delete(event_id);resolveAck(ok);};
     contextAwaiters.set(event_id,settle);pending.set(event_id,now());
     send({type:'session.thinking.append',event_id,delegation_id:null,content});log('context.sent',{event_id,content,priority});
    })});
  }
  let injected=0;
  for(let frame=0;frame<seconds*50;frame++){
   await pause(Math.max(0,origin+frame*20-performance.now()));maxLate=Math.max(maxLate,now()-frame*20);
   if(product&&!injected&&now()>=contextMs){injected++;feed.start();}
   if(!product&&condition!=='none'&&injected<schedule.length&&now()>=schedule[injected]){
    injected++;
    for(let i=0;i<=fragments.length;i++){
     const content=i===fragments.length?`[game_context ${injected} complete]`:`[game_context ${injected} ${i+1}/${fragments.length}]\n${fragments[i]}`;
     const event_id=randomUUID();pending.set(event_id,now());send({type:'session.thinking.append',event_id,delegation_id:null,content});log('context.sent',{event_id,content});
    }
   }
   const pcm=Buffer.alloc(960),offset=frame*960-inputStartMs*48;
   if(offset>=0&&offset<spoken.length)spoken.copy(pcm,0,offset,Math.min(offset+960,spoken.length));
   if(socket.bufferedAmount>192000)throw Error('input_backpressure');
   send({type:'session.input_audio.append',audio:pcm.toString('base64')});
  }
  feed?.stop();closeAt=now();send({type:'session.close'});const deadline=performance.now()+12000;
  while(!closed&&performance.now()<deadline)await pause(50);
  if(!closed)throw Error('close_timeout');
 }catch(e){err=/^[a-z0-9_]+$/.test(e.message)?e.message:'experiment_failed';process.exitCode=1;}
 finally{
  feed?.stop();for(const settle of [...contextAwaiters.values()])settle(false);
  if(socket?.readyState!==WebSocket.CLOSED)socket?.terminate();
  await writeFile(join(output,'output.pcm'),Buffer.concat(audio));
  await writeFile(join(output,'trace.jsonl'),trace.map(e=>JSON.stringify(e)).join('\n')+'\n');
  const report={condition,model:session.model,output_bytes:pcmBytes,max_input_lateness_ms:maxLate,max_output_packet_gap_ms:maxGap,
   context_unacknowledged:pending.size,context_count:trace.filter(e=>e.event==='context.sent').length,close_at_ms:closeAt,closed,error:err??null,
   transcript:trace.filter(e=>e.event==='session.output_transcript.delta').map(e=>e.delta).join(''),errors:trace.filter(e=>e.event==='error')};
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,transcript:undefined,output}));
 }
}

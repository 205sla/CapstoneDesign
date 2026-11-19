// Diagnostic only: replay recorded microphone PCM into Live without Unreal/actions.
// Compare received PCM with its transcript; context is an independent replay arm.
import WebSocket from 'ws';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {nativeSessionConfig, decodePCM} from '../src/native-live-session.mjs';
const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
const arm=arg('arm'), seconds=Number(arg('seconds')??76), output=resolve(arg('output')??'');
if(!['without-context','recorded-context'].includes(arm)||!arg('output')||!arg('key-file')||!arg('input')||!arg('events')||!arg('timing')||!(seconds>0&&seconds<=120))throw Error('invalid_arguments');
const rows=(await readFile(arg('events'),'utf8')).replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(JSON.parse);
const timing=(await readFile(arg('timing'),'utf8')).replace(/^\uFEFF/,'').trim().split(/\r?\n/).map(JSON.parse);
const voiceStart=rows.find(x=>x.event==='client.request'&&x.data.request_type==='voice.start');
const inputStart=Date.parse(voiceStart.at)+timing.find(x=>x.stream==='input').elapsed_ms;
const input=(await readFile(arg('input'))).subarray(0,Math.floor(seconds*24000)*2);
if(input.length!==seconds*48000)throw Error('input_too_short');
const updates=rows.filter(x=>x.event==='context.sent').map(x=>({at:Date.parse(x.at)-inputStart,source_sequence:x.sequence,
  event:{type:x.data.type,event_id:randomUUID(),delegation_id:null,content:x.data.content}})).filter(x=>x.at>=0&&x.at<seconds*1000);
const session=nativeSessionConfig({COORDINATOR_MODE:'unreal'});
await mkdir(output,{recursive:false});
await writeFile(join(output,'expectations.json'),JSON.stringify({scope:'Recorded microphone PCM, real Live provider, no Unreal, action AI, expression AI or playback. No product fix.',
 arm,seconds,input_sha256:createHash('sha256').update(input).digest('hex'),session_config_sha256:createHash('sha256').update(JSON.stringify(session)).digest('hex'),
 context_count:arm==='recorded-context'?updates.length:0,
 assessment:'Compare received-audio local ASR to Live captions; record replacement characters, context ACK lag, PCM zero runs and packet gaps. One pair is exploratory, not causal proof or human listening verification.',
 controls:'Same original microphone PCM at 20ms pacing, same model, instructions, voice and format. Context arm replays original text/timing including original state/correction messages; generated dialogue is stochastic and will differ.'},null,2));
const trace=[],chunks=[],pending=new Map(),start=performance.now();
let socket,closed=false,sessionId,inputSent=0,contextSent=0,lastAudioAt,origin,err,maxGap=0,maxLateness=0;
const record=(event,data={})=>trace.push({elapsed_ms:Math.round((performance.now()-start)*1000)/1000,event,...data});
const send=event=>{if(socket.readyState!==WebSocket.OPEN)throw Error('socket_closed');socket.send(JSON.stringify(event));};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 let key=(await readFile(arg('key-file'),'utf8')).trim();
 socket=new WebSocket('wss://api.openai.com/v1/live/sessions',{headers:{Authorization:`Bearer ${key}`},handshakeTimeout:15000,maxPayload:2*1024*1024});key='';
 await new Promise((resolveStarted,reject)=>{
  const timeout=setTimeout(()=>reject(Error('start_timeout')),25000);
  socket.on('open',()=>send({type:'session.start',session}));
  socket.on('error',()=>reject(Error('connection_failed')));
  socket.on('close',()=>{closed=true;clearTimeout(timeout);if(!sessionId)reject(Error('closed_before_start'));});
  socket.on('unexpected-response',(_req,response)=>{response.resume();reject(Error(`http_${response.statusCode}`));});
  socket.on('message',data=>{
   const e=JSON.parse(data.toString());
   if(e.type==='session.output_audio.delta'){
    const pcm=decodePCM(e.delta,1500000),now=performance.now();
    if(lastAudioAt!==undefined)maxGap=Math.max(maxGap,now-lastAudioAt);lastAudioAt=now;
    let square=0,peak=0;for(let i=0;i<pcm.length;i+=2){const v=pcm.readInt16LE(i);square+=v*v;peak=Math.max(peak,Math.abs(v));}
    record(e.type,{bytes:pcm.length,rms:Math.sqrt(square/(pcm.length/2)),peak,offset:chunks.reduce((n,c)=>n+c.length,0)});chunks.push(pcm);return;
   }
   if(e.type==='error'){record('error',{code:e.error?.code,client_event_id:e.client_event_id??e.error?.client_event_id});return;}
   if(e.type.endsWith('.appended')){const sent=pending.get(e.client_event_id);record(e.type,{client_event_id:e.client_event_id,start_ms:e.start_ms,end_ms:e.end_ms,ack_latency_ms:sent===undefined?null:performance.now()-sent});pending.delete(e.client_event_id);}
   else if(e.type.includes('transcript'))record(e.type,{delta:e.delta,start_ms:e.start_ms,end_ms:e.end_ms,event_id:e.event_id});
   else record(e.type,{reason:e.reason});
   if(e.type==='session.started'){clearTimeout(timeout);sessionId=e.session.id;resolveStarted();}
   if(e.type==='session.closed'){closed=true;socket.close();}
  });
 });
 origin=performance.now();let cursor=0;
 for(let offset=0;offset<input.length;offset+=960){
  const due=origin+offset/48;await pause(Math.max(0,due-performance.now()));
  maxLateness=Math.max(maxLateness,performance.now()-due);
  if(arm==='recorded-context')while(cursor<updates.length&&updates[cursor].at<=performance.now()-origin){
   const u=updates[cursor++];pending.set(u.event.event_id,performance.now());send(u.event);record('context.sent',{source_sequence:u.source_sequence,...u.event});contextSent++;
  }
  if(socket.bufferedAmount>192000)throw Error('audio_backpressure');
  send({type:'session.input_audio.append',audio:input.subarray(offset,offset+960).toString('base64')});inputSent+=Math.min(960,input.length-offset);
 }
 send({type:'session.close'});
 const limit=performance.now()+12000;while(!closed&&performance.now()<limit)await pause(50);
 if(!closed)throw Error('close_timeout');
}catch(e){err=/^[a-z0-9_]+$/.test(e.message)?e.message:'diagnostic_failed';process.exitCode=1;}
finally{
 if(socket?.readyState!==WebSocket.CLOSED)socket?.terminate();
 await writeFile(join(output,'output.pcm'),Buffer.concat(chunks));
 await writeFile(join(output,'trace.jsonl'),trace.map(x=>JSON.stringify(x)).join('\n')+'\n');
 const transcripts=trace.filter(x=>x.event==='session.output_transcript.delta');
 const report={arm,seconds,model:session.model,input_bytes:inputSent,context_sent:contextSent,output_bytes:chunks.reduce((n,c)=>n+c.length,0),packets:chunks.length,
  max_packet_gap_ms:maxGap,max_input_lateness_ms:maxLateness,context_unacknowledged:pending.size,closed,error:err??null,
  replacement_characters:transcripts.reduce((n,x)=>n+(x.delta?.match(/\uFFFD/g)?.length??0),0),transcript:transcripts.map(x=>x.delta).join(''),errors:trace.filter(x=>x.event==='error')};
 await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,transcript:undefined,output}));
}

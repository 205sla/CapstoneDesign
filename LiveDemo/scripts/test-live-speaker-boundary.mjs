// Exploratory 2x2 probe. Synthetic input only, no microphone, Unreal, action AI
// or expression model. The short prompt is an experimental fixture, never loaded
// by the product. Captions are not proof of what a human heard.
import WebSocket from 'ws';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
const arg=n=>process.argv.find(s=>s.startsWith(`--${n}=`))?.slice(n.length+3),sha=b=>createHash('sha256').update(b).digest('hex');
if(!arg('output')||!arg('key-file'))throw Error('output_and_key_file_required');
const out=resolve(arg('output'));await mkdir(out,{recursive:false});
const texts=['안녕. 난 정원 입구에서 기다리고 있어. 너는 어디야?','내가 가까운 청록 손잡이를 살펴볼게. 너는 아직 움직이지 않았지?','난 이미 도착했어. 너도 도착했니?'];
const prompts={product:await readFile(new URL('../prompts/game-live.ko.txt',import.meta.url),'utf8'),
 short:'너는 한국어로 협동 퍼즐을 함께 하는 동료다. 짧은 반말로 자연스럽게 응답한다. 네가 하는 말의 나는 AI 캐릭터이며 상대방은 사람이다. 상대방이 한 일과 네가 한 일을 구분한다. 앱의 공개 상태는 배경 사실이다. 실제 행동은 앱이 확인한 실행 결과로만 말한다. 미확인 위치나 성공을 꾸며내지 않는다.\nBackchannel policy: 사용자가 끝까지 말하도록 기다린다.\nInterruption policy: 사람이 말하면 멈추고 듣는다.\nDelegation policy: 이 시험에서는 실행 없이 정보 질문에만 답한다.'};
const context={scope:'synthetic-garden',participants:{assistant:'partner',human_players:['human']},objects:[
 {id:'partner',label:'AI 동료',kind:'agent',position:[0,0,90],state:{}},{id:'human',label:'사람',kind:'player',position:[3000,0,90],state:{role:'player'}},
 {id:'entry',label:'정원 입구',kind:'waypoint',position:[3000,0,90],state:{}},{id:'handle',label:'청록 손잡이',kind:'lever',position:[3500,0,90],state:{color:'teal',interaction_actor:'player',active:false}}],available_actions:[]};
const pieces=[];let piece='';for(const ch of JSON.stringify(context)){if(Buffer.byteLength(piece+ch)>300){pieces.push(piece);piece='';}piece+=ch;}if(piece)pieces.push(piece);
const facts=[...pieces.map((s,i)=>`[game_context 1 ${i+1}/${pieces.length}]\n${s}`),'[game_context 1 complete]',
 'companion_execution '+JSON.stringify({status:'idle',operation_id:null,action:null,result:null})];
if(facts.some(f=>Buffer.byteLength(f)>400))throw Error('context_too_large');
const arms=[['product',false],['short',true],['product',true],['short',false]],schedule=[4000,24000,44000],duration=65;
await writeFile(join(out,'runner-at-execution.mjs'),await readFile(new URL(import.meta.url)));
await writeFile(join(out,'expectations.json'),JSON.stringify({at:new Date().toISOString(),texts,arms,schedule,duration,context,facts,
 runner_sha256:sha(await readFile(new URL(import.meta.url))),
 instructions:'Before runs: same PCM, 20 ms pacing, no output-to-input feedback. Compare full first-person user sentence copies and unsupported AI arrival in captions. A single run per arm is exploratory; do not infer causal superiority or deploy the short prompt from this sample. Acknowledging/rephrasing a question is not parroting. Reject transport/startup failures and mark input lateness. No generated text/audio is suppressed.',prompts},null,2),{flag:'wx'});
const pcm=[];for(let i=0;i<texts.length;i++){const b=await synthesizeTypedVoice(texts[i]);pcm.push(b);await writeFile(join(out,`synthetic-${i}.pcm`),b);}
await writeFile(join(out,'inputs.json'),JSON.stringify(pcm.map((b,i)=>({text:texts[i],sha256:sha(b),bytes:b.length,rate:24000,channels:1})),null,2));
let key=(await readFile(arg('key-file'),'utf8')).trim();
async function run([promptName,withContext],index){
 const trace=[],audio=[],name=`${index}-${promptName}-${withContext?'context':'none'}`,dir=join(out,name);await mkdir(dir);
 let socket,origin=0,started=false,closed=false,bytes=0,maxLate=0,error=null;
 const now=()=>performance.now()-origin,log=(event,data={})=>trace.push({at_ms:now(),event,...data}),send=e=>socket.send(JSON.stringify(e)),pause=ms=>new Promise(r=>setTimeout(r,ms));
 try{
  socket=new WebSocket('wss://api.openai.com/v1/live/sessions',{headers:{Authorization:'Bearer '+key},handshakeTimeout:15000});
  await new Promise((ok,no)=>{const timer=setTimeout(()=>no(Error('startup_timeout')),25000);
   socket.on('open',()=>send({type:'session.start',session:{model:'gpt-live-1',store:false,delegation:{type:'client'},audio:{format:{type:'audio/pcm',rate:24000},output:{voice:'marin'}},instructions:prompts[promptName]}}));
   socket.on('error',()=>{clearTimeout(timer);no(Error('socket_error'));});
   socket.on('unexpected-response',(_req,res)=>{clearTimeout(timer);res.resume();no(Error(`http_${res.statusCode}`));});
   socket.on('close',()=>{closed=true;if(!started){clearTimeout(timer);no(Error('closed_before_started'));}});
   socket.on('message',b=>{const e=JSON.parse(b.toString());if(e.type==='session.started'){started=true;origin=performance.now();clearTimeout(timer);ok();return;}
    if(e.type==='session.output_audio.delta'){const b=Buffer.from(e.delta,'base64');audio.push(b);log(e.type,{offset:bytes,bytes:b.length});bytes+=b.length;return;}
    if(e.type.includes('transcript'))log(e.type,{delta:e.delta,start_ms:e.start_ms,end_ms:e.end_ms});
    else if(e.type==='error')log(e.type,{code:e.error?.code,message:e.error?.message});
    else log(e.type,{client_event_id:e.client_event_id});
    if(e.type==='session.closed'){closed=true;socket.close();}
   });
  });
  let injected=false;
  for(let frame=0;frame<duration*50;frame++){
   await pause(Math.max(0,origin+frame*20-performance.now()));maxLate=Math.max(maxLate,now()-frame*20);
   if(withContext&&!injected&&frame>=50){injected=true;for(const content of facts){const event_id=randomUUID();send({type:'session.thinking.append',event_id,delegation_id:null,content});log('context.sent',{event_id,content});}}
   const b=Buffer.alloc(960);for(let i=0;i<pcm.length;i++){const offset=frame*960-schedule[i]*48;if(offset>=0&&offset<pcm[i].length)pcm[i].copy(b,0,offset,Math.min(offset+960,pcm[i].length));}
   if(socket.bufferedAmount>192000)throw Error('input_backpressure');send({type:'session.input_audio.append',audio:b.toString('base64')});
  }
  send({type:'session.close'});const deadline=performance.now()+10000;while(!closed&&performance.now()<deadline)await pause(50);if(!closed)throw Error('close_timeout');
 }catch(e){error=/^[a-z0-9_]+$/.test(e.message)?e.message:'probe_failed';}
 finally{if(socket?.readyState!==WebSocket.CLOSED)socket?.terminate();
  await writeFile(join(dir,'output.pcm'),Buffer.concat(audio));await writeFile(join(dir,'trace.jsonl'),trace.map(e=>JSON.stringify(e)).join('\n')+'\n');
  const report={name,prompt:promptName,withContext,model:'gpt-live-1',error,closed,max_input_lateness_ms:maxLate,output_bytes:bytes,
   transcript:trace.filter(e=>e.event==='session.output_transcript.delta').map(e=>e.delta).join(''),errors:trace.filter(e=>e.event==='error')};
  await writeFile(join(dir,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));return report;
 }
}
const reports=[];for(let i=0;i<arms.length;i+=2)reports.push(...await Promise.all(arms.slice(i,i+2).map((a,j)=>run(a,i+j))));key='';
await writeFile(join(out,'report.json'),JSON.stringify(reports,null,2));process.exitCode=reports.some(r=>r.error||r.errors.length)?1:0;

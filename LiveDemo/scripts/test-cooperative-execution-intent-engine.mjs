// Real action model + Test1016. Default: controlled transcription events (not
// real speech). --live: synthetic PCM through actual Live + transcription.
// Separate ephemeral server/Unreal process; no physical mic or asset writes.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createDemoServer} from '../src/server.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify a new --output and --key-file');
const root=fileURLToPath(new URL('../../',import.meta.url)),out=resolve(arg('output')),realLive=process.argv.includes('--live');
await mkdir(out,{recursive:false});
const goal=process.argv.includes('--explicit-role')?
 '인공지능 파트너에게 이번 구역 탐색을 맡길게. 장치를 조작하지 말고, 이동해서 살펴볼 곳은 스스로 정해 줘.':
 '우리 같이 이 구역을 살펴보자. 장치는 조작하지 말고, 네가 이동해서 살펴볼 곳 하나를 직접 골라 줘.';
const followup=process.argv.includes('--ask-intent')?'어떤 장치 앞으로 이동할 거야? 누구용인지랑 색깔도 알려 줘.':null;
const report={at:new Date().toISOString(),real_live:realLive,human_test:false,goal,followup,
 evidence:realLive?'synthetic PCM + real Live/ASR + Terra + Test1016':'controlled user/assistant transcript events + real Terra + Test1016',
 expectations:{goal_only_commands:0,commitment_commands:1,action:'move_to',arrived:true,repeat_commands:1},sources:diagnosticSourceHashes(),events:[],transcripts:[],execution:[],checks:[]};
await writeFile(join(out,'expectations.json'),JSON.stringify(report,null,2));
const diagnostics=new GameplayDiagnostics({directory:join(out,'diagnostics'),metadata:{source_sha256:report.sources,fixture:'execution_intent'}});
const record=diagnostics.record.bind(diagnostics);diagnostics.record=(event,data)=>{record(event,data);if(event.startsWith('cooperation.')||event.startsWith('transcription.')||event.startsWith('model.cooperative_')||event==='speech.ungrounded_claim')report.events.push({at:Date.now(),event,data});};
const model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(e,d)=>diagnostics.record(e,d)});
const demo=createDemoServer({port:0,diagnostics,actionModel:model,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1',COORD_MODEL_TIMEOUT_MS:'90000',COORD_PREFLIGHT_REPLANS:'0'}});
const port=await demo.listen(),pause=ms=>new Promise(r=>setTimeout(r,ms));let child,live,dialogue,exited=false,audioTimer;
let queued=Buffer.alloc(0),offset=0;
async function until(f,ms=90000,label='condition'){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await f())return;if(exited)throw Error('engine_exited');if(report.audio_error)throw Error(report.audio_error);await pause(100);}throw Error('timeout_'+label);}
function streamAudio(){
 const began=performance.now();let sent=0;
 audioTimer=setInterval(()=>{
  if(live.state!=='connected')return;
  const due=Math.floor((performance.now()-began)/20);
  if(due-sent>25){report.audio_error='synthetic_audio_clock_stalled';clearInterval(audioTimer);return;}
  while(sent<due){
   const frame=Buffer.alloc(960);
   if(offset<queued.length){queued.copy(frame,0,offset,Math.min(offset+960,queued.length));offset+=960;}
   try{live.appendAudio(frame.toString('base64'));}catch{report.audio_error='audio_send_failed';clearInterval(audioTimer);return;}
   sent++;
  }
  report.audio_pacing={elapsed_ms:Math.round(performance.now()-began),pcm_ms:sent*20};
 },10);
}
async function speak(pcm){queued=Buffer.concat([Buffer.alloc(9600),pcm,Buffer.alloc(72000)]);offset=0;await until(()=>offset>=queued.length,30000,'audio_sent');}
const save=()=>writeFile(join(out,'report.json'),JSON.stringify({...report,live:live?.snapshot()},null,2));
const check=name=>{report.checks.push(name);console.log('PASS',name);};
try{
 const pcm=realLive?await synthesizeTypedVoice(goal):null,followupPcm=realLive&&followup?await synthesizeTypedVoice(followup):null;
 const env={...process.env};delete env.OPENAI_API_KEY;
 child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
  [join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`],
  {cwd:root,env,windowsHide:true,stdio:'ignore'});child.on('error',e=>report.spawn_error=e.message);child.once('exit',()=>exited=true);
 await until(()=>demo.game.coordinator,180000,'game');const c=demo.game.coordinator;demo.game.transport.on('execution',e=>report.execution.push({at:Date.now(),...e}));
 await pause(1500);report.before=await c.cooperation.observe();
 if(realLive){
  live=new NativeLiveSession({env:{COORDINATOR_MODE:'unreal'},dialogueFactory:o=>demo.game.createDialogue(o),onEvent:e=>{
   if(e.type==='transcript')report.transcripts.push({at:Date.now(),...e});
   if(e.type==='error')report.events.push({at:Date.now(),event:'live.error',data:{code:e.code}});
  }});
  await live.create((await readFile(arg('key-file'),'utf8')).trim());check('real_live_and_transcription_connected');
  streamAudio();await speak(pcm);
 }else{
  dialogue=demo.game.createDialogue({send:e=>queueMicrotask(()=>dialogue?.handle({type:e.type+'ed',client_event_id:e.event_id})),timelineNow:()=>10000});
  dialogue.useCompletedTranscription();
  dialogue.transcriptionStarted({id:'goal'});
  dialogue.completedTranscript({id:'goal',text:goal,start_ms:100,end_ms:2000,latest:true});
 }
 await until(()=>c.cooperation.objective,60000,'objective');
 assert.equal(report.execution.length,0);check('goal_recorded_without_command');await save();
 if(followupPcm){
  await pause(2500);await speak(followupPcm);
 }
 if(!realLive){
  const target=report.before.known_objects.find(o=>o.state.kind==='lever'&&o.state.color==='yellow'&&o.state.interaction_actor==='ai');assert.ok(target);report.target=target;
  report.commitment='나는 인공지능 전용 노란 레버 앞으로 이동할게. 조작은 하지 않고 앞에서 살펴볼게.';
  dialogue.handle({type:'session.output_transcript.delta',event_id:randomUUID(),start_ms:2500,end_ms:5000,delta:report.commitment});
 }
 await until(()=>c.operation?.status==='completed',120000,'arrival');report.operation=c.operation;report.after=await c.cooperation.observe();
 assert.equal(c.cooperation.objective.state,'consumed');assert.equal(c.operation.action.action,'move_to');
 assert.equal(c.operation.result?.confirmed,true);assert.equal(c.operation.result?.arrived,true);
 if(report.target)assert.equal(c.operation.action.target_id,report.target.id);
 assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);check('delegated_intent_arrived_once');
 const agreement=[c.cooperation.memory.agreement,...c.cooperation.memory.archive].find(p=>p?.delegated_objective_id===c.cooperation.objective.id);
 assert.ok(agreement?.delegated_objective_id);assert.equal(agreement.accepted_by[0].speaker,'user');
 assert.ok(agreement.provenance.every(t=>t.speaker==='assistant'));check('user_consent_and_assistant_intent_remain_distinct');
 if(!realLive){
  dialogue.handle({type:'session.output_transcript.delta',event_id:randomUUID(),start_ms:9000,end_ms:11000,delta:report.commitment});
  await until(()=>c.cooperation.assistants.size>=2,10000,'repeat_receipt');
  await until(()=>!c.cooperation.busy&&[...c.cooperation.assistants.values()].every(t=>c.cooperation.processedAssistants.get(t.utterance_id)===t.text),45000,'repeat_settled');
 }else await pause(8000);
 assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);check('consumed_goal_cannot_repeat');report.ok=true;
}catch(error){report.ok=false;report.error=error.stack;report.pending=demo.game.coordinator?.cooperation?.diagnosticState();console.error(error.message);}
finally{clearInterval(audioTimer);if(live)await live.close().catch(()=>{});dialogue?.dispose();await save();child?.kill();await demo.close();diagnostics.close();}
console.log(JSON.stringify({ok:report.ok,report:join(out,'report.json')}));if(!report.ok)process.exitCode=1;

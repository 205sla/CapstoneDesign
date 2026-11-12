// Actual typed speech -> TTS -> dialogue audio/transcript -> Decisions -> Unreal TV.
// Synthetic input, real providers and real engine; this is not a human usability test.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile,rename,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createDemoServer} from '../src/server.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url)),keyFile=arg('key-file');
if(!keyFile||!arg('output'))throw Error('--key-file and a new --output directory required');
const output=resolve(arg('output')),backend=arg('backend')??'live',map=arg('map')??'LV_ProceduralCoop';
if(!['live','realtime_roles'].includes(backend)||!/^[A-Za-z0-9_]+$/.test(map))throw Error('invalid arguments');
await mkdir(output);
const Session=backend==='live'?NativeLiveSession:(await import('../src/native-realtime-session.mjs')).NativeRealtimeSession;
const pause=ms=>new Promise(r=>setTimeout(r,ms));let live,child,exited=false;
const report={scope:'Synthetic Korean typed input; actual Edge TTS, dialogue provider, Decisions and Unreal playback',backend,map,
 inputs:['안녕! 만나서 정말 반가워. 오늘 같이 퍼즐을 풀 생각에 신나!'],checks:[],transcripts:[],expressions:[],frames:[],errors:[],ok:false};
if(process.argv.includes('--gratitude'))report.inputs=['나에게 고맙다는 말을 밝고 기쁘게 한 문장으로 해 줘'];
const requireListener=process.argv.includes('--listener');
if(requireListener)report.inputs=['정말 고마워. 네가 함께 해 줘서 너무 기쁘다. 앞으로도 잘 부탁해.'];
if(requireListener&&arg('listener-text'))report.inputs=[arg('listener-text')];
const requireExpressive=process.argv.includes('--gratitude');
await writeFile(join(output,'expectations.json'),JSON.stringify({input:report.inputs,require_non_neutral:requireExpressive,expected:'AI transcript and non-silent playback; a Decisions result displayed on the matching playing utterance; detached head restored when disabled'},null,2));
const diagnostics={snapshot:()=>({enabled:true}),close(){},record(event,data){
 if(event==='presentation.expression')report.expressions.push({at:Date.now(),...data});
 if(event==='client.error')report.errors.push(data);
}};
const demo=createDemoServer({port:0,diagnostics,env:{COORDINATOR_MODE:'unreal',TV_HEAD_EXPRESSIONS:'1',COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1',
 COORD_DIALOGUE_BACKEND:backend,COORD_ACTION_BACKEND:'openai',COORD_ACTION_API_KEY_FILE:keyFile,ACTION_MODEL_URL:'https://api.openai.com/v1/chat/completions',
 ACTION_MODEL_ID:'gpt-6.1-terra',ACTION_MODEL_REASONING_EFFORT:'high',ACTION_MODEL_PROTOCOL:'chat_completions',ACTION_MODEL_MAX_OUTPUT_TOKENS:'8192',COORD_MODEL_TIMEOUT_MS:'120000'},
 nativeSessionFactory:options=>live=new Session({...options,onEvent:event=>{
  if(event.type==='transcript'||event.type==='presentation.user')report.transcripts.push({at:Date.now(),...event});
  if(event.type==='error')report.errors.push({at:Date.now(),code:event.code});
  options.onEvent(event);
 }})});
const port=await demo.listen();
async function until(fn,ms=20000){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('engine_exited');await pause(100);}throw Error('timeout');}
async function fixture(step,extra={}){
 const id=randomUUID();await writeFile(join(output,'command.tmp'),JSON.stringify({id,step,...extra}));
 for(let attempt=0;;attempt++){
  try{await rename(join(output,'command.tmp'),join(output,'command.json'));break;}
  catch(error){if(!['EPERM','EBUSY'].includes(error.code)||attempt>=20)throw error;await pause(20);}
 }
 let r;await until(async()=>{try{r=JSON.parse(await readFile(join(output,'result.json'),'utf8'));return r.id===id;}catch{return false;}},120000);
 assert.ok(r.ok,r.error);return r;
}
try{
 child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
  join(root,'CapstoneDesign.uproject'),`/Game/Maps/${map}`,'-game','-RenderOffscreen','-windowed','-ResX=1280','-ResY=960','-unattended','-nosplash',
  '-GPTLiveCoordinator','-GPTLiveTypedVoice',`-GPTLivePort=${port}`,`-GPTLiveKeyFile=${keyFile}`,'-CoopSeed=42','-EnablePlugins=PythonScriptPlugin',
  `-ExecCmds=py '${join(root,'LiveDemo/scripts/tv-head-fixture.py').replaceAll('\\','/')}'`,`-abslog=${join(output,'unreal.log')}`],
  {cwd:root,windowsHide:true,stdio:'ignore',env:{...process.env,CAPSTONE_TV_TEST_DIR:output,CAPSTONE_TV_TEST_MAP:map}});
 child.once('exit',()=>exited=true);child.once('error',()=>exited=true);
 report.initial=await fixture('inspect');assert.equal(report.initial.parts.length,2);assert.ok(report.initial.head_hidden);report.checks.push('tv_attached_to_runtime_companion');
 await fixture('camera');await pause(6000);await fixture('camera');
 await until(async()=>{const r=await fixture('start');return r.accepted;});await until(()=>live?.state==='connected',45000);
 report.checks.push('actual_voice_connected');await pause(1000);
 assert.equal((await fixture('speak',{text:report.inputs[0]})).accepted,true);
 await until(async()=>{
  const r=await fixture('inspect');report.frames.push({at:Date.now(),expression:r.expression,source:r.expression_source,status:r.status,mouth:r.mouth});
  return (!requireListener||report.frames.some(f=>f.source==='user'&&f.expression==='happy'&&f.mouth<.02))&&r.mouth>.02&&(!requireExpressive||r.expression!=='neutral')&&report.transcripts.some(t=>t.speaker==='ai')&&report.expressions.some(e=>e.type==='expression.result'&&e.expression_id===r.expression);
 },70000);if(requireListener){assert.ok(report.expressions.some(e=>e.source==='user'&&e.expression_id==='happy'));report.checks.push('actual_human_transcription_decision_displayed_while_listening');}report.checks.push('actual_ai_speech_decision_displayed_during_playback');
 await fixture('screenshot',{name:backend==='live'?'live-speech':'realtime-speech'});
 await until(async()=>{try{return (await stat(join(output,(backend==='live'?'live-speech':'realtime-speech')+'.png'))).size>1000;}catch{return false;}});
 await live.close();await until(async()=>{const r=await fixture('inspect');return r.expression==='neutral'&&r.mouth<.02;});report.checks.push('disconnect_returns_neutral');
 const before=await fixture('inspect');await fixture('walk');await pause(2500);const after=await fixture('inspect');
 report.movement={before:before.npc_position,after:after.npc_position};
 assert.ok(Math.hypot(...after.npc_position.map((v,i)=>v-before.npc_position[i]))>20);assert.equal(after.parts.length,2);report.checks.push('companion_walks_with_tv_attached');
 const detached=await fixture('disable_head');await pause(100);const restored=await fixture('inspect');
 assert.equal(restored.parts.length,0);assert.equal(restored.head_hidden,false);report.checks.push('disable_restores_original_head');
 await fixture('enable_head');await pause(100);assert.equal((await fixture('inspect')).parts.length,2);report.checks.push('enable_reattaches_tv');
 report.ok=true;
}catch(error){report.error=error.message;process.exitCode=1;}
finally{
 await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
 if(child&&!exited){try{await fixture('quit');await pause(1000);}catch{}if(!exited)child.kill();}
 await demo.close();console.log(JSON.stringify({ok:report.ok,backend,checks:report.checks,error:report.error,output}));
}

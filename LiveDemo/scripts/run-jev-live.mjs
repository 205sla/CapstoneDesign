import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {existsSync,createWriteStream} from 'node:fs';
import {homedir} from 'node:os';
import {createDemoServer} from '../src/server.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
import {JevClient,JevActionModel} from '../src/jev-live/decision.mjs';
import {NativeJevLiveSession} from '../src/jev-live/session.mjs';
import {LocalChatDecisionClient,LocalBoundActionModel} from '../src/jev-live/local-chat-decision.mjs';
import {LlamaPrefillDecisionClient} from '../src/jev-live/llama-prefill.mjs';
import {writeRequestReport} from '../src/request-timeline-report.mjs';

const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const smoke=process.argv.includes('--smoke'),serverOnly=process.argv.includes('--server-only');
const observeOnly=process.argv.includes('--observe-only');
const localModel=process.argv.find(a=>a.startsWith('--local-model='))?.slice(14);
const llamaPrefill=process.argv.includes('--llama-prefill');
if(llamaPrefill&&!localModel)throw Error('--llama-prefill requires --local-model');
const localUrl=process.argv.find(a=>a.startsWith('--local-url='))?.slice(12)??(llamaPrefill?'http://127.0.0.1:18346/v1':'http://127.0.0.1:1234/v1');
const keyFile=process.argv.find(a=>a.startsWith('--key-file='))?.slice(11)??join(homedir(),'Desktop/GPTliveKey.txt');
const dir=join(root,'LiveDemo/docs/coordinator/evidence',localModel?'live-local-chat':'20261113-jev-v4',String(Date.now()));await mkdir(dir,{recursive:true});
const diag=new GameplayDiagnostics({directory:dir,metadata:{experiment:localModel?'GPT Live + local structured decision + deterministic code':'GPT Live + local Jev v4 + deterministic code',smoke,local_model:localModel??null,source_sha256:diagnosticSourceHashes()}});
const diagnose=(event,data)=>diag.record(event,data);
const contextSize=Number(process.env.LOCAL_FAST_CONTEXT_SIZE??16384);
if(llamaPrefill&&(!Number.isInteger(contextSize)||contextSize<4096||contextSize>32768))throw Error('invalid_local_fast_context_size');
const client=localModel?new (llamaPrefill?LlamaPrefillDecisionClient:LocalChatDecisionClient)({url:localUrl,model:localModel,diagnose,contextSize}):new JevClient({diagnose});
const env={...process.env,COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles',COORD_ACTION_BACKEND:'local',COORD_MODEL_TIMEOUT_MS:'45000'};
let demo,engine,model,closing=false;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function stop(){if(closing)return;closing=true;await demo?.close();if(model&&model.exitCode===null)model.kill();if(smoke&&engine?.exitCode===null)engine.kill();diag.close();
 try{console.log(JSON.stringify(await writeRequestReport(diag.directory)));}catch(e){console.error('요청별 보고서 생성 실패:',e.message);}}
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>void stop().finally(()=>process.exit(0)));
try{
 console.log('Live + 로컬 결정 실행 준비 중입니다. 모델 상태와 오류를 이 창에 표시합니다.');
 let ready=false;try{await client.probe();ready=true;}catch(e){if(e.message==='jev_release_mismatch')throw e;}
 if(!ready){
  if(localModel)throw Error('local_model_not_ready: Start the local OpenAI-compatible server and load the exact --local-model ID.');
  console.log('Jev 모델을 GPU에 불러오는 중입니다. 준비가 끝나면 Unreal 에디터를 엽니다.');
  const out=createWriteStream(join(dir,'model.stdout.log'),{flags:'a'}),err=createWriteStream(join(dir,'model.stderr.log'),{flags:'a'});
  model=spawn(join(root,'LiveDemo/local-checks/jev-style-v4/.venv/Scripts/python.exe'),['-u',join(root,'LiveDemo/scripts/serve-jev-v4.py')],{cwd:root,windowsHide:false,stdio:['ignore','pipe','pipe']});
  model.stdout.pipe(process.stdout,{end:false});model.stderr.pipe(process.stderr,{end:false});
  model.stdout.pipe(out);model.stderr.pipe(err);
  out.on('error',e=>console.error('모델 로그 저장 실패:',e.message));err.on('error',e=>console.error('모델 오류 로그 저장 실패:',e.message));
  let spawnError;model.on('error',e=>spawnError=e);
  for(let i=0;i<120;i++){
   if(spawnError||model.exitCode!==null)throw spawnError??Error('Jev startup failed; see '+dir);
   try{await client.probe();ready=true;break;}catch(e){if(e.message==='jev_release_mismatch')throw e;}
   if(i>0&&i%10===0)console.log('모델 준비를 기다리고 있습니다…');
   await pause(1000);
  }
  if(!ready)throw Error('Jev startup timeout');
 }
 demo=createDemoServer({port:18185,env,diagnostics:diag,actionModel:localModel?new LocalBoundActionModel(client):new JevActionModel(client),
  nativeSessionFactory:options=>new NativeJevLiveSession({...options,runtime:demo.game,jevClient:client,observeOnly,diagnose:(event,data)=>diag.record(event,data)})});
 await demo.listen();
 const map=smoke?'/Game/Maps/LV_ProceduralCoop?Seed=17':'/Game/Maps/LV_Test1016';
 if(!serverOnly){
  console.log('Unreal 에디터를 표시합니다: '+map);
  engine=spawn(process.env.JEV_UNREAL_EDITOR??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe',
   [join(root,'CapstoneDesign.uproject'),map,'-nosplash','-GPTLiveCoordinator','-GPTLivePort=18185',...(existsSync(keyFile)?[`-GPTLiveKeyFile=${keyFile}`]:[]),...(smoke?['-game','-nullrhi','-unattended','-nosound','-GPTLiveNoVoice']:[]),`-abslog=${join(dir,'unreal.log')}`],{cwd:root,windowsHide:false,stdio:'inherit'});
  engine.on('error',e=>{console.error(e.message);process.exitCode=1;void stop();});engine.on('exit',code=>{if(code)process.exitCode=code;void stop();});
 }
 const info={ready:true,pid:process.pid,engine_pid:engine?.pid,model_pid:model?.pid,port:18185,model_port:Number(new URL(client.url).port),map,smoke,serverOnly,observeOnly,llamaPrefill,dir,diagnostics_directory:diag.directory,model:await client.probe(),realtime_api:false};
 await writeFile(join(dir,'launch.json'),JSON.stringify(info,null,2));console.log(JSON.stringify(info));
 if(!serverOnly&&!smoke)console.log('LV_Test1016 에디터에서 Play 후 기존 음성 패널로 연결하세요. 이 터미널은 유지하세요.');
 console.log(observeOnly?'관찰 모드: 로컬 판단만 기록, NPC 실행 없음.':'로컬 판단을 코드로 검증한 뒤 NPC를 실행합니다.');
}catch(e){console.error(e.message);await stop();process.exitCode=1;}

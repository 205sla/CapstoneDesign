// Real native panel methods -> installed Edge TTS -> Live/ASR -> Terra -> Unreal.
// No microphone, text-as-transcript shortcut, pawn teleport, or asset save.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createDemoServer} from '../src/server.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url));
const output=resolve(arg('output')??'');const editor=arg('editor'),keyFile=arg('key-file');
if(!arg('output')||!editor||!keyFile)throw Error('Specify --output=NEW_DIR --editor=UnrealEditor-Cmd.exe --key-file=PATH');
const map=arg('map')??'LV_Test1016_Observation';if(!/^[A-Za-z0-9_]+$/.test(map))throw Error('Invalid map');
await mkdir(output);
const expectations={greeting:'authoritative Korean transcript and non-silent AI audio',lever:'unique visible AI yellow lever becomes active after actual interact',
 question:'authoritative door question and AI speech',cancel:'cancel during synthesis produces no additional user transcript',input:'native TTS with invalid physical mic index'};
const texts={greeting:'안녕. 오늘도 같이 퍼즐을 풀어 보자.',lever:'네가 조작할 수 있는 노란 레버를 한 번 당겨 줘.',question:'잠깐, 지금 문은 열려 있어?',cancel:'내가 먼저 건너가 볼 테니까 잠시 기다려 줘. 아직 출발하지는 말고 내가 다시 이야기할 때까지 여기에서 기다리면 돼.'};
if(arg('variant')==='alternate') Object.assign(texts,{greeting:'안녕, 같이 시작해 보자.',lever:'노란 레버를 한 번 당겨 줄래?',question:'지금 보이는 문 상태가 어때?'});
const report={expectations,texts,map,human_test:false,events:[],transcripts:[],execution:[],checks:[],errors:[],ok:false};
await writeFile(join(output,'expectations.json'),JSON.stringify({expectations,texts},null,2));
let live,child,exited=false,voicedBytes=0,lastVoice=0;
const diagnostics=new GameplayDiagnostics({directory:join(output,'diagnostics'),metadata:{source_sha256:diagnosticSourceHashes(),fixture:'typed_voice_real_native_edge_live_terra'}});
const demo=createDemoServer({port:0,diagnostics,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1',
 COORD_ACTION_BACKEND:'openai',COORD_ACTION_API_KEY_FILE:keyFile,ACTION_MODEL_URL:'https://api.openai.com/v1/chat/completions',ACTION_MODEL_ID:'gpt-6.1-terra',ACTION_MODEL_REASONING_EFFORT:'high',ACTION_MODEL_PROTOCOL:'chat_completions',ACTION_MODEL_MAX_OUTPUT_TOKENS:'8192',COORD_MODEL_TIMEOUT_MS:'120000',COORD_PREFLIGHT_REPLANS:'0'},
 nativeSessionFactory:options=>{
  live=new NativeLiveSession({...options,onEvent:event=>{
   if(event.type==='transcript')report.transcripts.push({at:Date.now(),...event});
   if(event.type==='audio.output'){
    const pcm=Buffer.from(event.audio,'base64');
    for(let i=0;i+1<pcm.length;i+=2)if(Math.abs(pcm.readInt16LE(i))>200){voicedBytes+=pcm.length;lastVoice=Date.now();break;}
   }
   if(event.type==='error')report.errors.push({at:Date.now(),code:event.code});
   options.onEvent(event);
  }});return live;
 }});
const originalRecord=diagnostics.record.bind(diagnostics);
diagnostics.record=(event,data)=>{if(event.startsWith('tts.'))report.events.push({at:Date.now(),event,...data});originalRecord(event,data);};
const port=await demo.listen(),pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,ms=60000,label='condition'){const end=Date.now()+ms;while(Date.now()<end){if(await check())return;if(exited)throw Error('engine_exited');await pause(100);}throw Error('timeout_'+label);}
async function fixture(step,extra={}){
 const id=randomUUID();await writeFile(join(output,'command.tmp'),JSON.stringify({id,step,...extra}));await rename(join(output,'command.tmp'),join(output,'command.json'));
 let result;await until(async()=>{try{result=JSON.parse(await readFile(join(output,'result.json'),'utf8'));return result.id===id;}catch{return false;}},10000,'fixture_'+step);
 assert.ok(result.ok,result.error);return result;
}
const save=()=>writeFile(join(output,'report.json'),JSON.stringify({...report,voiced_bytes:voicedBytes,live:live?.snapshot()},null,2));
const check=name=>{report.checks.push(name);console.log('PASS',name);};
async function quiet(){await pause(4000);await until(()=>Date.now()-lastVoice>3000,45000,'quiet');}
async function speak(name,words){
 await quiet();const before=report.transcripts.length,bytes=voicedBytes;
 const sent=await fixture('speak',{text:texts[name]});assert.equal(sent.accepted,true);
 await until(()=>report.transcripts.slice(before).some(e=>e.speaker==='user'&&e.source==='completed_transcription'&&words.every(w=>e.delta.includes(w))),45000,'asr_'+name);
 await until(()=>report.transcripts.slice(before).some(e=>e.speaker==='ai')&&voicedBytes>bytes,60000,'reply_'+name);
 check(name+'_real_asr_and_ai_audio');await save();
}
try{
 child=spawn(editor,[join(root,'CapstoneDesign.uproject'),`/Game/Maps/${map}`,'-game',...(process.argv.includes('--interactive')?['-windowed','-ResX=1400','-ResY=1000']:['-nullrhi','-nosound']),'-unattended','-nosplash',
  '-GPTLiveCoordinator','-GPTLiveTypedVoice',`-GPTLivePort=${port}`,`-GPTLiveKeyFile=${keyFile}`,`-abslog=${join(output,'unreal.log')}`,
  '-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/typed-voice-fixture.py').replaceAll('\\','/')}'`],
  {cwd:root,windowsHide:!process.argv.includes('--interactive'),stdio:'ignore',env:{...process.env,CAPSTONE_TYPED_VOICE_TEST_DIR:output,CAPSTONE_TYPED_VOICE_MAP:map}});
 child.once('exit',()=>{exited=true;});child.once('error',()=>{exited=true;});report.owned_pid=child.pid;
 await until(()=>demo.game.coordinator,180000,'game');
 demo.game.transport.on('execution',e=>report.execution.push({at:Date.now(),...e}));
 const observe=()=>demo.game.coordinator.observationProvider.getObservation(demo.game.coordinator.context,{});
 report.initial=await observe();
 const targets=report.initial.known_objects.filter(o=>o.visibility==='visible'&&o.state.kind==='lever'&&o.state.color==='yellow'&&o.state.interaction_actor==='ai');
 assert.equal(targets.length,1);const target=targets[0];assert.equal(target.state.device_active,false);
 await until(async()=>{const r=await fixture('start');return r.accepted;},20000,'native_start');
 await until(()=>live?.state==='connected',45000,'live_connected');
 check('native_tts_connected_without_microphone');
 await speak('greeting',['안녕']);
 await speak('lever',['노란','레버']);
 await until(async()=>{const o=await observe();return o.known_objects.find(x=>x.id===target.id)?.state.device_active===true;},150000,'lever_active');
 report.after_lever=await fixture('inspect');check('actual_yellow_lever_active');
 await speak('question',['문']);
 await quiet();const before=report.transcripts.filter(e=>e.speaker==='user'&&e.source==='completed_transcription').length;
 const cancelled=await fixture('speak_cancel',{text:texts.cancel});assert.equal(cancelled.accepted,true);
 await until(()=>report.events.some(e=>e.state==='cancelled'),10000,'cancel_ack');await pause(5000);
 assert.equal(report.transcripts.filter(e=>e.speaker==='user'&&e.source==='completed_transcription').length,before);
 check('cancelled_synthesis_not_transcribed');report.ok=true;
 if(process.argv.includes('--ui-wait')) {
  await writeFile(join(output,'ui-ready.json'),JSON.stringify({ready:true}));await save();
  await until(async()=>{try{await readFile(join(output,'ui-done.json'));return true;}catch{return false;}},300000,'ui_review');
 }
}catch(error){report.ok=false;report.error=error.stack;console.error(error.message);}
finally{
 try{if(!exited)await fixture('quit');}catch{}
 if(live)await live.close().catch(()=>{});await save();await demo.close();
 if(child&&!exited)child.kill();diagnostics.close();
}
if(!report.ok)process.exitCode=1;

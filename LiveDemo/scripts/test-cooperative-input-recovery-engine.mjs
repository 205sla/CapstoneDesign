// Synthetic Korean PCM -> real Live/ASR -> Terra -> Test1016 Unreal navigation.
// One rejected audio event is deliberately injected to reproduce the diagnosed
// failure deterministically. No physical microphone, teleport, or asset save.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../src/server.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
import {synthesizeTypedVoice} from '../src/typed-voice-provider.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify a new --output and --key-file');
const root=fileURLToPath(new URL('../../',import.meta.url)),out=resolve(arg('output')),scenario=arg('scenario')??'pending';
if(!['pending','target'].includes(scenario))throw Error('unknown scenario');await mkdir(out,{recursive:false});
const texts={original:scenario==='target'?'노란 레버 앞으로 와 줘.':'네가 조작할 수 있는 노란 레버 앞으로 이동만 해 줘. 당기지는 마.',
 info:'주변에 있는 장치가 뭐야?',ack:'응, 알겠어.',reaffirm:'내가 말한 건 네가 조작할 수 있는 노란 레버야. 그 앞으로 이동만 해 줘. 조작하지는 마.'};
// A separately declared stimulus for isolating pronoun transcription failures.
// Keep the original test/results unchanged; never rewrite recognized words.
const explicitRole=process.argv.includes('--explicit-role');
if(explicitRole){
 if(scenario==='pending')texts.original='인공지능 전용 노란 레버 앞으로 이동만 해 줘. 레버를 당기지는 마.';
 texts.reaffirm='사람용 말고 인공지능 전용 노란 레버를 말한 거야. 그 레버 앞으로 이동만 해 줘. 조작은 하지 마.';
}
const report={at:new Date().toISOString(),scenario,explicitRole,texts,human_test:false,evidence:'actual synthetic PCM + Live/ASR/Terra/Unreal; one controlled rejected-input fault',
 expectations:{before_explicit_recovery_commands:0,after_commands:1,target_role:'ai',action:'move_to',arrived:true,lever_remains_inactive:true},sources:diagnosticSourceHashes(),events:[],transcripts:[],execution:[],checks:[]};
await writeFile(join(out,'expectations.json'),JSON.stringify(report,null,2));
const diagnostics=new GameplayDiagnostics({directory:join(out,'diagnostics'),metadata:{source_sha256:report.sources,fixture:'input_recovery_'+scenario}});
const record=diagnostics.record.bind(diagnostics);diagnostics.record=(event,data)=>{record(event,data);if(event.startsWith('cooperation.')||event.startsWith('transcription.')||event.startsWith('model.cooperative_'))report.events.push({at:Date.now(),event,data});};
const model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(e,d)=>diagnostics.record(e,d)});
let originalStarted=false,releaseOriginal,child,live,exited=false;
const gate=new Promise(r=>releaseOriginal=r),actual=model.cooperate.bind(model);
model.cooperate=async(i,o)=>{if(scenario==='pending'&&i.trigger==='user'&&!originalStarted){originalStarted=true;await gate;}return actual(i,o);};
const demo=createDemoServer({port:0,diagnostics,actionModel:model,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1',COORD_MODEL_TIMEOUT_MS:'90000',COORD_PREFLIGHT_REPLANS:'0'}});
const port=await demo.listen(),pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,ms=90000,label='condition'){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await f())return;if(exited)throw Error('engine_exited');await pause(100);}throw Error('timeout_'+label);}
const save=()=>writeFile(join(out,'report.json'),JSON.stringify({...report,live:live?.snapshot()},null,2));
const check=name=>{report.checks.push(name);console.log('PASS',name);};
try{
 const clips={};for(const [name,text] of Object.entries(texts))clips[name]=await synthesizeTypedVoice(text);
 const env={...process.env};delete env.OPENAI_API_KEY;
 child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
  [join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`],
  {cwd:root,env,windowsHide:true,stdio:'ignore'});child.on('error',e=>report.spawn_error=e.message);child.once('exit',()=>exited=true);
 await until(()=>demo.game.coordinator,180000,'game');const c=demo.game.coordinator;demo.game.transport.on('execution',e=>report.execution.push({at:Date.now(),...e}));
 await pause(2000);report.before=await c.cooperation.observe();
 const candidates=report.before.known_objects.filter(o=>o.state.kind==='lever'&&o.state.color==='yellow');
 const target=candidates.find(o=>o.state.interaction_actor==='ai');assert.ok(target);assert.equal(target.state.device_active,false);report.target=target;
 live=new NativeLiveSession({env:{COORDINATOR_MODE:'unreal'},dialogueFactory:o=>demo.game.createDialogue(o),onEvent:e=>{
  if(e.type==='transcript')report.transcripts.push({at:Date.now(),...e});
  if(e.type==='error')report.events.push({at:Date.now(),event:'live.error',data:{code:e.code}});
 }});
 await live.create((await readFile(arg('key-file'),'utf8')).trim());check('real_live_and_transcription_connected');
 async function speak(name){
  const before=report.transcripts.length,pcm=Buffer.concat([Buffer.alloc(9600),clips[name],Buffer.alloc(72000)]);
  for(let offset=0;offset<pcm.length;offset+=1920){live.appendAudio(pcm.subarray(offset,offset+1920).toString('base64'));await pause(40);}
  await until(()=>report.transcripts.slice(before).some(e=>e.speaker==='user'&&e.source==='completed_transcription'),45000,'transcription_'+name);
  report[name+'_transcript']=report.transcripts.slice(before).filter(e=>e.speaker==='user'&&e.source==='completed_transcription').map(e=>e.delta);await save();
 }
 await speak('original');
 if(scenario==='pending')await until(()=>originalStarted,30000,'first_user_evaluation');
 else{await until(()=>c.cooperation.openQuestion&&!c.cooperation.users.length,60000,'target_question');assert.equal(c.cooperation.openQuestion.candidate_ids.length,2);}
 const beforeQuestion=c.cooperation.questionInput();
 const fault={id:'test-rejected-fragment',start_ms:live.inputBytes/48,end_ms:live.inputBytes/48+500};
 live.transcriptionEvent({type:'speech_start',...fault});live.transcriptionEvent({type:'rejected',...fault,reason:'no_recognized_speech',latest:true});
 report.injected_fault={...fault,reason:'no_recognized_speech'};releaseOriginal();
 await until(()=>c.cooperation.openQuestion&&!c.cooperation.users.length,30000,'held_request');
 const q=c.cooperation.questionInput();assert.ok(q.source_turns.length);assert.equal(report.execution.length,0);
 if(beforeQuestion){assert.equal(q.id,beforeQuestion.id);assert.deepEqual(q.candidate_ids,beforeQuestion.candidate_ids);}
 check('request_held_without_engine_command');
 for(const name of ['info','ack']){
  await speak(name);await until(()=>!c.cooperation.users.length&&!c.voiceInputs.size,60000,'settled_'+name);
  assert.equal(report.execution.length,0);assert.equal(c.cooperation.openQuestion?.id,q.id);check(name+'_did_not_authorize');
 }
 await speak('reaffirm');await until(()=>c.operation?.status==='completed',120000,'arrival');
 report.operation=c.operation;report.after=await c.cooperation.observe();
 assert.equal(c.cooperation.openQuestion,null);assert.equal(c.operation.action.action,'move_to');assert.equal(c.operation.action.target_id,target.id);
 assert.equal(c.operation.result?.confirmed,true);assert.equal(c.operation.result?.arrived,true);
 assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);
 assert.equal(report.after.known_objects.find(o=>o.id===target.id)?.state.device_active,false);
 check('explicit_user_recovery_arrived_once_at_ai_lever');report.ok=true;
}catch(error){report.ok=false;report.error=error.stack;report.pending=demo.game.coordinator?.cooperation?.diagnosticState();console.error(error.message);}
finally{releaseOriginal();if(live)await live.close().catch(()=>{});await save();child?.kill();await demo.close();diagnostics.close();}
console.log(JSON.stringify({ok:report.ok,report:join(out,'report.json')}));if(!report.ok)process.exitCode=1;

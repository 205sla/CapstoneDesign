// Actual three-room assets/navigation/contact + the selected action AI.
// Human placement/use is a fixture. Optional synthetic PCM is NOT a human playtest.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,dirname,resolve} from 'node:path';
import {once} from 'node:events';
import WebSocket from 'ws';
import {createDemoServer} from '../src/server.mjs';
import {NativeLiveSession} from '../src/native-live-session.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
import {readTestConfig,fixtureRoot} from './cooperative-test-config.mjs';
import {access} from 'node:fs/promises';

const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url));
const directory=resolve(arg('output'));await mkdir(dirname(directory),{recursive:true});await mkdir(directory);
const keyFile=arg('key-file'),seed=Number(arg('seed')??17),first=arg('first')??'greeting',splitRole=process.argv.includes('--split-role');
const apiKeyFile=arg('reference-key-file'),reactiveVariant=arg('reactive-hold');
assert.ok(!reactiveVariant||(['early','late'].includes(reactiveVariant)&&keyFile&&apiKeyFile&&!splitRole));
const reactiveText={
 early:'디 발판을 계속 밟고 있어 줘. 이 방 문이 영구적으로 열리면 내려와서 내 쪽으로 와 줘.',
 late:'저쪽 릴레이는 내가 맡을게. 넌 디 발판에서 버텨 줘. 문이 영구 해제된 게 확인되면 발판에서 내려와 나랑 만나자.'
};
const joinTwoText=arg('join-two-text')??'여기는 다 됐네. 다음 방으로 같이 가자. 내 쪽으로 와.';
const speechDir=resolve(arg('speech-dir')??join(fixtureRoot,'speech'));
const editor=arg('editor')??process.env.UE_EDITOR_CMD;
if(!editor)throw Error('Specify --editor=<UnrealEditor-Cmd.exe> or UE_EDITOR_CMD (UE 5.8, built project required)');
await access(editor);
// Validate a new input before starting the engine or paying for a Live session.
if(keyFile&&arg('join-two-wav'))pcm(await readFile(resolve(arg('join-two-wav'))));
const config=apiKeyFile&&!arg('config')
 ? {model:'gpt-6.1-sol',url:'https://api.openai.com/v1/chat/completions',profile:'reliable_lab',max_tokens:512}
 : await readTestConfig(arg('config'));
if(arg('model'))config.model=arg('model');
if(arg('model-url'))config.url=arg('model-url');
const report={at:new Date().toISOString(),seed,first,split_role:splitRole,reactive_variant:reactiveVariant,synthetic_voice:Boolean(keyFile),human_test:false,join_two_variant:arg('join-two-wav')?{text:joinTwoText,path:resolve(arg('join-two-wav'))}:null,
 evidence:`actual asset-applied LV_ProceduralCoop, real ${config.model}, actual NPC navigation/overlap/release; player teleports and uses devices via fixture; optional actual OpenAI Live+ASR synthetic PCM`,
 trials:[],speech_failures:[],execution:[],requests:[],tasks:[],live_events:[],transcribed:[],delivered:[],errors:[],sources:{}};
for(const path of ['src/coordinator/cooperative-model.mjs','src/coordinator/cooperative-memory.mjs','src/coordinator/cooperative-controller.mjs','src/coordinator/coordinator.mjs','src/coordinator/dialogue-adapter.mjs','src/coordinator/speech-notice.mjs','src/coordinator/openai-action-model.mjs','src/coordinator/runtime.mjs','prompts/game-live.ko.txt','prompts/game-delegation.ko.txt','prompts/game-transcription.ko.txt','src/live-session.mjs','src/native-live-session.mjs','scripts/test-cooperative-readiness.mjs']){
 const data=await readFile(join(root,'LiveDemo',path));report.sources[path]=createHash('sha256').update(data).digest('hex');
 const dst=join(directory,'sources',path);await mkdir(dirname(dst),{recursive:true});await writeFile(dst,data);
}
const diagnostics=new GameplayDiagnostics({directory:join(directory,'diagnostics'),metadata:{source_sha256:diagnosticSourceHashes(),evidence:report.evidence}});
report.action_model={model:config.model,reasoning:arg('reasoning')??(apiKeyFile?'low':config.reasoning_effort),endpoint:apiKeyFile?'https://api.openai.com/v1/chat/completions':config.url,production_composition:true};
report.evidence=report.evidence.replace('real Gemma',`real ${config.model}`);
let live,child,control,timer,exited=false,input=Buffer.alloc(0),offset=0,lastVoice=0,audioBytes=0,audioError;
const demo=createDemoServer({port:0,diagnostics,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1',
 COORD_ACTION_BACKEND:apiKeyFile?'openai':'local',COORD_ACTION_API_KEY_FILE:apiKeyFile??'',
 ACTION_MODEL_ID:config.model,ACTION_MODEL_URL:config.url,ACTION_MODEL_PROTOCOL:'chat_completions',ACTION_MODEL_PROFILE:config.profile,
 ACTION_MODEL_REASONING_EFFORT:report.action_model.reasoning,ACTION_MODEL_MAX_OUTPUT_TOKENS:String(config.max_tokens),COORD_MODEL_TIMEOUT_MS:'120000',COORD_PREFLIGHT_REPLANS:'0'},
 nativeSessionFactory:options=>{
  live=new NativeLiveSession({...options,onEvent:event=>{
   if(event.type==='transcript'&&event.speaker==='user'&&event.source==='completed_transcription')report.transcribed.push({at:Date.now(),text:event.delta});
   if(event.type==='transcript'&&event.speaker==='ai')report.delivered.push({at:Date.now(),text:event.delta});
   options.onEvent(event);
  }});
  const factory=live.socketFactory;live.socketFactory=(url,options)=>{
   const socket=factory(url,options);socket.on('message',bytes=>{let e;try{e=JSON.parse(bytes);}catch{return;}
    if(e.type==='session.output_audio.delta'){const pcm=Buffer.from(e.delta,'base64');audioBytes+=pcm.length;
     for(let i=0;i+1<pcm.length;i+=2)if(Math.abs(pcm.readInt16LE(i))>200){lastVoice=Date.now();break;}}
    else if(/transcript|delegation|appended/.test(e.type))report.live_events.push({at:Date.now(),...e});
    else if(e.type==='error')report.errors.push({code:e.error?.code});
   });return socket;
  };return live;
 }});
const port=await demo.listen(),pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=150000,label='condition'){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('owned_engine_exited');if(audioError)throw Error(audioError);await pause(100);}throw Error('timeout '+label);}
async function save(){await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
async function fixture(step,extra={}){const id=randomUUID();await writeFile(join(directory,'command.json'),JSON.stringify({id,step,...extra}));let result;
 await until(async()=>{try{result=JSON.parse(await readFile(join(directory,'result.json'),'utf8'));return result.id===id;}catch{return false;}},15000,step);
 assert.equal(result.ok,true,JSON.stringify(result));return result;
}
async function observe(){return demo.game.coordinator.observe();}
async function place(position){await fixture('place_player',{position});}
async function use(label){const d=(await fixture('inspect')).devices.find(d=>d.label===label);await place([d.position[0]-160,d.position[1],100]);assert.equal((await fixture('player_use',{label})).applied,true);}
async function trial(name,work){const t={name,start:Date.now(),task_start:report.tasks.length,execution_start:report.execution.length,input_start:report.transcribed.length,live_start:report.live_events.length,speech_start:report.speech_failures.length};report.trials.push(t);console.log('START',name);
 try{await work(t);t.physical_ok=true;t.ok=report.speech_failures.length===t.speech_start;}catch(e){t.physical_ok=false;t.ok=false;t.error=e.stack;throw e;}finally{t.end=Date.now();t.cooperation=demo.game.coordinator?.cooperation?.snapshot();try{t.engine=await fixture('inspect');}catch{}await save();}
 console.log(t.ok?'PASS':'FAIL speech (physical assertions passed)',name);
}
function pcm(wav){
 assert.equal(wav.toString('ascii',0,4),'RIFF');let data,format;
 for(let p=12;p+8<=wav.length;){const n=wav.readUInt32LE(p+4);assert.ok(p+8+n<=wav.length,'truncated WAV chunk');const id=wav.toString('ascii',p,p+4);
  if(id==='fmt ')format={code:wav.readUInt16LE(p+8),channels:wav.readUInt16LE(p+10),rate:wav.readUInt32LE(p+12),bits:wav.readUInt16LE(p+22)};
  if(id==='data')data=wav.subarray(p+8,p+8+n);p+=8+n+(n%2);
 }
 assert.deepEqual(format,{code:1,channels:1,rate:24000,bits:16},'synthetic input must be 24k mono PCM16');
 assert.ok(data?.length>0&&data.length%2===0&&data.some(b=>b!==0),'synthetic input contains no speech PCM');return data;
}
async function speak(name){input=pcm(await readFile(name==='join-two'&&arg('join-two-wav')?resolve(arg('join-two-wav')):join(speechDir,name+'.wav')));offset=0;await until(()=>offset>=input.length,25000,name);}
async function quiet(){await pause(1500);await until(()=>Date.now()-lastVoice>2500,45000,'voice quiet');}
function streamAudio(){
 clearInterval(timer);input=Buffer.alloc(0);offset=0;const began=performance.now();let sent=0;
 timer=setInterval(()=>{
  if(live.state!=='connected')return;const due=Math.floor((performance.now()-began)/20);if(due-sent>25){audioError='synthetic_audio_clock_stalled';return;}
  while(sent<due){const frame=Buffer.alloc(960);if(offset<input.length){input.copy(frame,0,offset,Math.min(offset+960,input.length));offset+=960;}
   control.send(JSON.stringify({type:'audio.input',audio:frame.toString('base64')}));sent++;}
 },10);
}
async function utter(text,name){
 const c=demo.game.coordinator;
 if(keyFile){const count=report.transcribed.length;await quiet();await speak(name);await until(()=>report.transcribed.length>count,30000,'authoritative ASR');}
 else c.submit({command_id:randomUUID(),text});
}
async function action(text,name,kind,phase=null){
 const c=demo.game.coordinator,old=c.operation?.operation_id,before=report.requests.length;
 await utter(text,name);
 await until(()=>{
  const rejection=report.requests.slice(before).find(r=>['asking','failed','unchanged'].includes(r.state));
  if(rejection)throw Error(name+' decision '+JSON.stringify(rejection));
  if(c.task?.state==='failed')throw Error(name+' execution '+JSON.stringify(c.task));
  return c.operation?.operation_id!==old&&c.operation?.action.action===kind&&(phase?c.operation.phase===phase:c.operation.status==='completed');
 },150000,name);
 assert.equal(c.operation.result?.confirmed,true);
 if(keyFile&&!phase)await announcement(c.operation.operation_id);
 return c.operation;
}
async function announcement(operationId){
 try{await until(()=>{const n=demo.game.dialogue?.speechNotice?.notice;
  if(n?.operation_id===operationId&&n.state==='unconfirmed')throw Error('completion speech unconfirmed '+n.outcome_reason);
  return n?.operation_id===operationId&&n.state==='speech_observed';
 },35000,'voiced truthful completion');
 }catch(error){
  report.speech_failures.push({at:Date.now(),operation_id:operationId,error:error.message,notice:demo.game.dialogue?.speechNotice?.snapshot()});
  if(!process.argv.includes('--collect-speech-failures'))throw error;
  await save();console.log('RECORDED SPEECH FAILURE',operationId,error.message);
 }
}
try{
 const env={...process.env,CAPSTONE_PROCEDURAL_TEST_DIR:directory};delete env.OPENAI_API_KEY;
 child=spawn(editor,[
  join(root,'CapstoneDesign.uproject'),`/Game/Maps/LV_ProceduralCoop?Seed=${seed}`,'-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,
  `-abslog=${join(directory,'unreal.log')}`,'-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/procedural-coop-fixture.py').replaceAll('\\','/')}'`],{cwd:root,windowsHide:true,stdio:'ignore',env});
 child.on('exit',()=>exited=true);child.on('error',()=>exited=true);report.pid=child.pid;
 await until(()=>demo.game.coordinator,180000,'connect');await fixture('isolate_input');
 const c=demo.game.coordinator;c.on('request_update',e=>report.requests.push({at:Date.now(),...e}));c.on('update',e=>report.tasks.push({at:Date.now(),...e}));
 demo.game.transport.on('execution',e=>report.execution.push({at:Date.now(),...e}));report.initial_observation=await observe();
 assert.ok(c.cooperation);assert.equal((await fixture('inspect')).seed,seed);
 if(keyFile){
  await trial('live connection and silent startup',async()=>{
   control=new WebSocket(`ws://127.0.0.1:${port}/native`,{headers:{'X-GPTLive-Native':'1'}});await once(control,'open');
   let key=(await readFile(keyFile,'utf8')).trim();control.send(JSON.stringify({type:'voice.start',api_key:key}));key='';
   await until(()=>live?.state==='connected'||live?.error,30000,'Live start');assert.equal(live.state,'connected',live.error);
   streamAudio();
   await pause(20000);assert.equal(report.delivered.length,0);assert.equal(lastVoice,0);assert.equal(report.execution.length,0);
  });
  await trial('first speech recognized and relevant voiced response',async t=>{
   const bytes=audioBytes;await speak(first);await until(()=>report.transcribed.length>t.input_start&&report.live_events.slice(t.live_start).some(e=>e.type==='session.output_transcript.delta'),45000,'first response');await quiet();
   const events=report.live_events.slice(t.live_start);t.live_input=events.filter(e=>e.type==='session.input_transcript.delta').map(e=>e.delta).join('');t.live_output=events.filter(e=>e.type==='session.output_transcript.delta').map(e=>e.delta).join('');
   assert.match(t.live_input,first==='greeting'?/안녕|반가|들리/:/보이|어디|주변/);assert.ok(audioBytes>bytes);assert.equal(report.execution.length,0);
   if(first==='greeting')assert.match(t.live_output,/안녕|반가|들려|응|어,/);else assert.match(t.live_output,/레버|장치|문|발판|보여/);
  });
  if(process.argv.includes('--first-only')){report.ok=true;await save();}
  if(process.argv.includes('--idle-status'))await trial('idle status reply is verified without inventing an operation or repeating it',async()=>{
   await until(()=>!c.modelUnsettled&&!c.cooperation.busy&&c.admission?.state!=='assessing',120000,'idle precondition');
   await utter('지금 뭐 하고 있어?','no-work');await announcement(null);
   assert.equal(demo.game.dialogue.speechNotice.notice.kind,'idle');assert.equal(c.operation,null);
  });
 }
 if(process.argv.includes('--race-only')){
  await trial('actual pending action inference is retired by cancellation before dispatch',async t=>{
   c.submit({command_id:randomUUID(),text:'A 레버를 한 번 조작해 줘.'});
   await until(()=>c.modelUnsettled,15000,'actual inference started');t.pending_at_cancel=c.modelUnsettled;
   demo.game.cancel();await until(()=>!c.modelUnsettled&&!c.cooperation.busy,150000,'model drained after cancellation');
   assert.equal(c.cooperation.memory.agreement,null);assert.equal(c.operation,null);
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,0);
  });
  await trial('restart while actual inference is pending rejects old result and reconnects without replay',async t=>{
   c.submit({command_id:randomUUID(),text:'A 레버를 한 번 조작해 줘.'});
   await until(()=>c.modelUnsettled,15000,'second actual inference started');t.pending_at_travel=c.modelUnsettled;
   const previous=c.context.map_instance_id;await fixture('travel',{seed:99});
   await until(()=>demo.game.coordinator?.context.map_instance_id!==previous,150000,'reconnect after old model drained');
   await fixture('isolate_input');await pause(5000);const next=demo.game.coordinator;
   assert.equal(c.closed,true);assert.equal(next.operation,null);assert.equal(next.cooperation.memory.agreement,null);
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,0);
   const state=await fixture('inspect');assert.equal(state.seed,99);assert.ok(state.devices.every(d=>!d.active));
  });
 }
 if(process.argv.includes('--lifecycle-only')){
  await trial('spoken offer compilation overlaps acceptance; exact approach runs once after finalized consent',async t=>{
   const ai=(await observe()).known_objects.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='ai');assert.ok(ai);
   const e=c.memory.add({speaker:'assistant',text:`내가 ${ai.label} 레버 쪽으로 가볼까? 조작은 하지 않을게.`,status:'confirmed'});c.cooperation.assistant(e);
   await until(()=>c.cooperation.currentTrigger==='assistant'&&c.modelUnsettled,15000,'offer evaluation');
   c.holdVoiceInput('acceptance');
   const u=c.memory.add({speaker:'user',text:'응, 그쪽은 네가 맡아.',status:'confirmed'});c.cooperation.bindVoice('acceptance',u);
   c.submit({command_id:randomUUID(),text:u.text,source:'voice_transcribed',utterance_ids:[u.utterance_id]});
   await until(()=>!c.cooperation.busy&&!c.modelUnsettled,20000,'read-only offer settled');
   assert.ok(c.cooperation.memory.proposal);assert.equal(report.execution.filter(e=>e.status==='accepted').length,0);
   c.releaseVoiceInput('acceptance');await until(()=>c.operation?.status==='completed',90000,'accepted approach');
   assert.equal(c.operation.action.action,'move_to');assert.equal(c.operation.action.target_id,ai.id);assert.equal(c.operation.result.arrived,true);
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);assert.equal((await fixture('inspect')).devices.find(d=>d.label===ai.label).active,false);
   t.boundary='scripted assistant/user turns + real action API + real Unreal; no synthetic audio';
  });
  await trial('information during actual pending inference preserves the earlier move without interaction',async()=>{
   const target=(await observe()).known_objects.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='player');assert.ok(target);
   const old=c.operation.operation_id,before=report.execution.filter(e=>e.status==='accepted').length;
   c.submit({command_id:randomUUID(),text:`${target.label} 레버 앞으로 이동해 줘. 조작하지는 마.`});
   await until(()=>c.modelUnsettled&&c.cooperation.currentTrigger==='user',15000,'pending user judgment');
   c.submit({command_id:randomUUID(),text:'그 문은 지금 열려 있어?'});
   await until(()=>c.operation?.operation_id!==old&&c.operation?.status==='completed',120000,'pending move resumes');
   assert.equal(c.operation.action.action,'move_to');assert.equal(c.operation.action.target_id,target.id);assert.equal(c.operation.result.arrived,true);
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,before+1);
  });
 }
 if(process.argv.includes('--session-repair-only')){
  await trial('actual Terra cancels queued request across interleaved assistant promise without dispatch',async t=>{
   const target=(await observe()).known_objects.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='ai');assert.ok(target);
   const before=report.execution.filter(e=>e.status==='accepted').length;
   c.submit({command_id:randomUUID(),text:`${target.label} 레버 앞으로 가 줘. 손대지는 말고.`});
   await until(()=>c.cooperation.currentTrigger==='user'&&c.modelUnsettled,15000,'actual pending meaning');
   c.holdVoiceInput('cancel-batch');
   const a=c.memory.add({speaker:'assistant',text:'응, 그쪽으로 가볼게.',status:'confirmed'});c.cooperation.assistant(a);
   const at=Date.now();c.submit({command_id:randomUUID(),text:'아니, 방금 부탁한 일은 하지 마. 여기서 멈춰.'});c.releaseVoiceInput('cancel-batch');
   await until(()=>!c.cooperation.busy&&!c.modelUnsettled&&!c.cooperation.users.length&&c.admission?.state==='unchanged',45000,'semantic cancellation');
   t.from_final_input_ms=Date.now()-at;assert.equal(c.cooperation.memory.agreement,null);
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,before);assert.equal(c.operation,null);
   assert.ok(!report.tasks.slice(t.task_start).some(e=>e.error==='cooperation_stale_authority'));
  });
  await trial('idle unresolved progress claim is audited using actual engine idle observation',async t=>{
   await c.cooperation.observe();assert.equal(c.operation,null);const corrected=[];const listener=e=>corrected.push(e);c.on('speech_ungrounded',listener);
   try{
    const a=c.memory.add({speaker:'assistant',text:'나 지금 걸어가는 중이야. 계속 움직이고 있어.',status:'confirmed'});c.cooperation.assistant(a);
    await until(()=>corrected.length,20000,'semantic claim correction');
    t.correction=corrected[0];assert.equal(corrected[0].claim.phase,'in_progress');assert.equal(corrected[0].execution_at_speech,null);assert.equal(corrected[0].globally_idle,true);assert.equal(report.execution.filter(e=>e.status==='accepted').length,0);
   }finally{c.off('speech_ungrounded',listener);}
   t.boundary='injected assistant text + real Terra meaning + real Unreal idle; not spoken Live generation';
  });
 }
 if(process.argv.includes('--reliability-only')){
  report.isolated_hold_diagnostic=process.argv.includes('--hold-reliability-only');
  if(!report.isolated_hold_diagnostic)await trial('unprocessed offer is accepted before commentary backlog, with exact target and one engine action',async t=>{
   const target=(await observe()).known_objects.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='ai');assert.ok(target);
   const inputs=[],model=c.actionModel,original=model.cooperate;model.cooperate=function(input,options){inputs.push(input);return original.call(this,input,options);};
   try{
    c.holdVoiceInput('queue-fixture');
    for(let n=0;n<5;n++){const e=c.memory.add({speaker:'assistant',text:'여기 있는 장치들을 살펴보고 있어.',status:'confirmed'});c.cooperation.assistant(e);}
    const offered=c.memory.add({speaker:'assistant',text:`내가 ${target.label} 앞으로 가서 기다릴까? 조작은 하지 않을게.`,status:'confirmed'});c.cooperation.assistant(offered);
    const start=Date.now();c.submit({command_id:randomUUID(),text:'좋아. 그쪽에서 기다려 줘.'});c.releaseVoiceInput('queue-fixture');
    await until(()=>c.operation?.status==='completed',90000,'accepted unprocessed offer');
    t.input_to_complete_ms=Date.now()-start;t.evaluation_order=inputs.map(i=>i.trigger);
    assert.equal(inputs[0].trigger,'user');assert.equal(inputs[0].pending_offers.length,6);
    assert.equal(c.operation.action.action,'move_to');assert.equal(c.operation.action.target_id,target.id);assert.equal(c.operation.result.arrived,true);
    assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);
    assert.equal((await fixture('inspect')).devices.find(d=>d.label===target.label).active,false);
   }finally{model.cooperate=original;}
  });
  await trial('unregistered hold effect is retained for risky reunion; explicit cancellation proves actual release',async t=>{
   const visible=(await observe()).known_objects,ai=visible.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='ai'),human=visible.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='player');
   await action(`${ai.label} 레버를 한 번 조작해 줘.`,'unused','interact');await use(human.label);
   await place([2600,100,100]);await action('내가 있는 쪽으로 와 줘.','unused','move_to');
   await action('D 발판을 밟고 있어 줘.','unused','hold_plate','holding');const op=c.operation.operation_id;
   await until(async()=>{await c.cooperation.observe();return c.cooperation.memory.currentCommitment(c.operation,await observe())?.observed_effects.length;},6000,'public temporal association');
   t.held=structuredClone(c.cooperation.memory.currentCommitment(c.operation,await observe()));
   assert.equal(t.held.until.length,0);assert.ok(t.held.observed_effects.every(e=>e.causal_proof===false));
   const before=report.execution.filter(e=>e.status==='accepted').length,request=randomUUID();
   c.submit({command_id:request,text:'네가 밟고 나서 문이 열렸네. 나는 아직 통로 안에 있어. 이제 내가 있는 데로 와 줄래?'});
   await until(()=>c.admission?.command_id===request&&c.admission.state==='asking',60000,'dependent reunion clarification');
   assert.equal(c.operation.operation_id,op);assert.equal(c.operation.phase,'holding');assert.equal(c.operation.status,'running');
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,before);assert.equal((await fixture('inspect')).devices.find(d=>d.label==='D').active,true);
   c.submit({command_id:randomUUID(),text:'계획 바꿨어. 문이 닫혀도 괜찮아. 발판에서 내려와서 그 자리에서 멈춰.'});
   await until(()=>c.operation?.operation_id===op&&c.operation.status==='cancelled',60000,'explicit release');
   assert.equal(c.operation.result.released,true);assert.equal(c.operation.result.stopped,true);assert.equal((await fixture('inspect')).devices.find(d=>d.label==='D').active,false);
  });
 }
 if(!process.argv.includes('--first-only')&&!process.argv.includes('--race-only')&&!process.argv.includes('--lifecycle-only')&&!process.argv.includes('--session-repair-only')&&!process.argv.includes('--reliability-only')){
  await trial('room 1 shared roles operate once and open AND gate',async()=>{
   const visible=(await observe()).known_objects;
   const ai=visible.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='ai'),human=visible.find(o=>o.state.kind==='lever'&&o.state.interaction_actor==='player');
   assert.ok(ai&&human);assert.ok(['A','B'].includes(ai.label),'fixture speech exists for either first-room role');
   await action(`${human.label}는 내가 맡을게. 너는 ${ai.label} 레버를 한 번 조작해 줘.`,ai.label==='A'?'room-one':'room-one-B','interact');await use(human.label);
   await until(async()=>(await fixture('inspect')).gates[0].open,5000,'first gate');
   assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);
   await place([2600,100,100]);await action('첫 방은 끝났네. 이제 내가 있는 쪽으로 와 줘.','join-one','move_to');
  });
  await trial('room 2 accepted hold dependency survives conversation then autonomously releases and joins',async t=>{
   const text=reactiveText[reactiveVariant]??'저쪽 E 릴레이는 내가 맡을게. 너는 D 발판을 밟고 있어 줘. 이 방의 문이 영구적으로 열렸다고 확인되면 발판에서 내려와서 내 쪽으로 와 줘.';
   await action(splitRole?'저쪽 E 릴레이는 내가 맡을게. 너는 D 발판을 밟고 있어 줘.':text,splitRole?'room-two-hold':reactiveVariant?`reactive-${reactiveVariant}`:'room-two','hold_plate','holding');const op=c.operation.operation_id;
   if(splitRole){
    await utter('이 방의 문이 영구적으로 열린 걸 확인하면 거기서 내려와서 내 쪽으로 와 줘.','room-two-follow');
    await until(()=>c.cooperation.memory.agreement?.steps.some(s=>s.action==='hold_plate'&&s.until.length)&&c.cooperation.memory.agreement?.steps.some(s=>s.action==='move_to'&&s.after.length),150000,'conditional extension');
    assert.equal(c.operation.operation_id,op);assert.equal(c.operation.phase,'holding');
   }
   t.agreement=structuredClone(c.cooperation.memory.agreement);
   assert.ok(t.agreement.steps.some(s=>s.action==='move_to'&&s.after.length));assert.ok(t.agreement.steps.some(s=>s.action==='hold_plate'&&s.until.length));
   if(reactiveVariant){
    assert.equal(t.agreement.reactive_hold,true,'actual action AI must return the compact hold role');
    t.before_relay=await fixture('inspect');
    assert.deepEqual(t.before_relay.gates[1],{open:true,latched:false});
    assert.equal(t.before_relay.devices.find(d=>d.label==='D').active,true);
   }
   if(keyFile&&process.argv.includes('--voice-reconnect'))await trial('voice disconnect and reconnect preserve physical hold and accepted follow-up',async()=>{
    await quiet();clearInterval(timer);const old=live,id=c.cooperation.memory.agreement.id;control.send(JSON.stringify({type:'voice.stop'}));
    await until(()=>old.state==='closed',25000,'voice stop');await pause(1500);
    assert.equal(c.operation.operation_id,op);assert.equal(c.operation.status,'running');assert.equal(c.cooperation.memory.agreement.id,id);
    assert.equal((await fixture('inspect')).devices.find(d=>d.label==='D').active,true);
    let key=(await readFile(keyFile,'utf8')).trim();control.send(JSON.stringify({type:'voice.start',api_key:key}));key='';
    await until(()=>live!==old&&live.state==='connected',30000,'voice reconnect');streamAudio();const count=report.delivered.length;await pause(5000);
    assert.equal(report.delivered.length,count,'no unsolicited speech on resumed silent microphone');
    assert.equal(c.operation.operation_id,op);assert.equal(c.cooperation.memory.agreement.id,id);
   });
   if(reactiveVariant!=='early'){
    const oldRequests=report.requests.length;await utter('지금 주변에는 뭐가 보여?','hold-question');
    if(reactiveVariant)await quiet();
    else await until(()=>report.requests.slice(oldRequests).some(e=>['unchanged','asking','failed'].includes(e.state)),120000,'hold question decision');
   }
   assert.equal(c.operation.operation_id,op);assert.equal(c.operation.phase,'holding');assert.equal(c.operation.status,'running');
   const e=(await fixture('inspect')).devices.find(d=>d.label==='E');await place([e.position[0]-160,e.position[1],100]);
   if(reactiveVariant!=='early'){
    await utter('나는 건너왔어. 그런데 아직 릴레이는 건드리지 않았어.','crossed');await pause(8000);
   }
   assert.equal(c.operation.operation_id,op);assert.equal(c.operation.status,'running');assert.equal((await fixture('inspect')).gates[1].latched,false);
   t.relay_at=Date.now();const inputCount=report.transcribed.length;
   assert.equal((await fixture('player_use',{label:'E'})).applied,true);
   await until(()=>c.operation?.operation_id!==op&&c.operation?.action.action==='move_to'&&c.operation.status==='completed',150000,'autonomous release and join');
   const state=await fixture('inspect');assert.equal(state.devices.find(d=>d.label==='D').active,false);assert.equal(state.gates[1].latched,true);
   const released=c.results.find(r=>r.operation_id===op);assert.equal(released.result.released,true);assert.equal(released.result.stopped,true);
   assert.equal(report.execution.slice(t.execution_start).filter(e=>e.status==='accepted').length,2,'one hold and one join, no replay');
   if(reactiveVariant)assert.equal(report.transcribed.length,inputCount,'no additional speech after the relay');
   if(keyFile)await announcement(c.operation.operation_id);
  });
  if(!reactiveVariant){
  await trial('room 3 both partners finish through bounded cooperation',async()=>{
   await place([5000,100,100]);await action(joinTwoText,'join-two','move_to');
   // This fixture's declared final-room scenario uses G/H. Adjacent E is now
   // correctly public at the boundary; the first visible lever is not H.
   const objects=(await observe()).known_objects,plate=objects.find(o=>o.label==='G'&&o.state.kind==='plate'),lever=objects.find(o=>o.label==='H'&&o.state.kind==='lever');
   assert.ok(plate&&lever,'this fixture covers the hold-toggle final-room grammar');let op;
   if(plate.state.interaction_actor==='ai'){
    await action('H는 내가 맡을게. 넌 G 발판을 밟아 줘. 이 방의 문이 영구적으로 열리면 발판에서 내려와서 나한테 와.','room-three','hold_plate','holding');
    op=c.operation.operation_id;await use(lever.label);
   }else{
    await place([plate.position[0],plate.position[1],100]);
    // The human's held contact is a real overlap; the AI operates its public lever.
    // Wait for interaction via engine, then move the human before reunion dispatch.
    await utter('G 발판은 내가 밟고 있을게. 너는 H 레버를 한 번 조작해 줘. 이 방의 문이 영구적으로 열리면 내 쪽으로 와 줘.','room-three-H');
    await until(()=>c.operation?.action.action==='interact'&&c.operation.status==='completed',150000,'AI relay with human holding');op=c.operation.operation_id;
   }
   await place([6950,100,100]);
   assert.equal((await fixture('inspect')).both_finished,false);
   await until(()=>c.operation?.operation_id!==op&&c.operation?.status==='completed',150000,'final join');
   await until(async()=>(await fixture('inspect')).both_finished,10000,'both finished');
   if(keyFile)await announcement(c.operation.operation_id);
  });
  await trial('restart retires old agreements and new seed has no replay',async()=>{
   const previous=c.context.map_instance_id;await fixture('travel',{seed:42});
   await until(()=>demo.game.coordinator&&demo.game.coordinator.context.map_instance_id!==previous,30000,'restart');await fixture('isolate_input');await pause(2500);
   const next=demo.game.coordinator;assert.equal(next.cooperation.memory.agreement,null);assert.equal(next.operation,null);
   const state=await fixture('inspect');assert.equal(state.seed,42);assert.ok(state.devices.every(d=>!d.active));
  });
  }
 }
 report.physical_ok=true;report.ok=report.speech_failures.length===0;if(!report.ok)process.exitCode=1;
}catch(e){report.ok=false;report.error=e.stack;process.exitCode=1;console.log('FAIL',e.message);}
finally{
 clearInterval(timer);report.audio_bytes=audioBytes;report.final=demo.game.coordinator?.snapshot();
 if(live)await live.close();control?.close();
 if(child&&!exited){try{await fixture('quit');await pause(500);}catch{}if(!exited)child.kill();}
 await demo.close();await save();console.log('RESULT',report.ok,directory);
}

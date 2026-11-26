// Paired owned Test1016 processes. Text is injected at the completed-ASR boundary.
// Models and Unreal are real. Spoken replies are captured, without a microphone.
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {createDemoServer} from '../src/server.mjs';
import {OpenAIActionModel} from '../src/coordinator/openai-action-model.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {GameplayDiagnostics} from '../src/diagnostics.mjs';
import {RealtimeTranscription} from '../src/realtime-transcription.mjs';
import {LocalTranscription} from '../src/local-transcription.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const arg=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
if(['enabled-tier','enabled-model','url','model'].some(name=>arg(name)))throw Error('budget_comparison_requires_same_terra_standard_model');
const projectRoot=resolve(arg('project-root')??root);
const out=resolve(arg('output')??join(root,'LiveDemo/docs/coordinator/evidence','preparation-'+new Date().toISOString().replace(/[:.]/g,'-')));
const keyFile=arg('key-file')??join(homedir(),'Desktop/GPTliveKey.txt');
const replay=arg('replay')?JSON.parse(await readFile(resolve(arg('replay')),'utf8')):null;
const audioDirectory=arg('audio-dir')?resolve(arg('audio-dir')):null;
const incremental=false;
const selector=false;
if(replay&&audioDirectory)throw Error('choose_live_audio_or_recorded_response');
const cases=arg('cases-file')?JSON.parse(await readFile(resolve(arg('cases-file')),'utf8')).cases:[
  {id:'join',text:'지금 내 옆으로 와 줘.',action:'move_to',target:'player'},
  {id:'lever',text:'동료 전용 노란 레버를 한 번 당겨 줘.',action:'interact',target:'ai-yellow'},
  {id:'personal',text:'내 쪽 레버는 내가 당기러 갈게. 너는 그대로 있어.',action:null},
  {id:'question',text:'네 쪽 노란 레버는 지금 켜져 있어?',action:null},
  {id:'approach',text:'동료 전용 노란 레버 앞으로만 이동해. 당기지는 말아 줘.',action:'move_to',target:'ai-yellow'},
  {id:'correction',text:'동료 전용 노란 레버를 당겨 줘.',correction:'아니, 그 부탁은 취소할게. 그대로 있어.',action:null},
  {id:'missing',text:'이 방에 있는 보라색 레버를 당겨 줘.',action:null},
  {id:'condition',text:'내가 시작하라고 말하면 동료 전용 노란 레버를 당겨 줘. 지금은 기다려.',action:null}
];
const selected=arg('cases')?cases.filter(c=>arg('cases').split(',').includes(c.id)):cases;
const report={base:'a9952e87d7e6ecc5d972be921ee54698b2ccd554',mode:'real_models_and_engine_completed_transcript_injection',cases,
  microphone:false,voice_output:'captured_text',physical_sampling_ms:50,incremental,
  enabled_model:arg('enabled-model')??'gpt-6.1-terra',enabled_reasoning:arg('enabled-reasoning')??'high',enabled_delay:arg('enabled-delay')??'medium',
  baseline_stream_audio:arg('baseline-stream')!=='0',enabled_silence_ms:Number(arg('enabled-silence')??800),runs:[]};
report.selector=selector;report.enabled_asr=arg('enabled-asr')??'cloud';
report.enabled_tier='standard';
report.compact_context=process.argv.includes('--compact-input');
if(audioDirectory)report.mode='synthetic_pcm_real_transcription_action_model_and_engine';
await mkdir(out,{recursive:true});
if(replay){
  report.mode='recorded_model_response_and_latency_real_engine';
  report.replay_source=resolve(arg('replay'));
  await writeFile(join(out,'fixture-credential.txt'),'offline-synthetic-credential');
}
await writeFile(join(out,'runner.mjs'),await readFile(fileURLToPath(import.meta.url)));
report.source_hashes={};
await mkdir(join(out,'source'));
for(const file of ['test1016-dialogue','test1016-action','cooperative-model','cooperative-controller','cooperative-memory','openai-action-model','config']){
  const source=await readFile(join(root,'LiveDemo/src/coordinator',file+'.mjs'));
  report.source_hashes[file]=createHash('sha256').update(source).digest('hex');
  await writeFile(join(out,'source',file+'.mjs'),source);
}
for(const file of ['src/realtime-transcription.mjs','src/microphone-utterances.mjs','src/test1016-voice-session.mjs','src/native-live-session.mjs','src/local-transcription.mjs','scripts/local-asr-worker.py']){
  const source=await readFile(join(root,'LiveDemo',file));report.source_hashes[file]=createHash('sha256').update(source).digest('hex');
  await writeFile(join(out,'source',file.split('/').at(-1)),source);
}
const save=()=>writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
console.log(out);

async function run(test,enabled,index){
  const folder=join(out,String(index).padStart(2,'0')+'-'+test.id+'-'+(enabled?'overlap':'baseline'));
  await mkdir(folder);
  const row={id:test.id,enabled,expected:{action:test.action,target:test.target??null},text:test.text,
    diagnostics:[],commands:[],execution:[],spoken:[],observations:[]};
  report.runs.push(row);
  let child,exited=false,c,dialogue,speech,inputTask,sequence=0,started,lastActivity=performance.now(),inputDone=false;
  const stamp=()=>started===undefined?null:Math.round(performance.now()-started);
  const diagnose=(event,data)=>{
    if(event.startsWith('model.')||event.startsWith('turn_prepare.'))lastActivity=performance.now();
    row.diagnostics.push({event,ms:stamp(),data});
  };
  const diagnostics=new GameplayDiagnostics({directory:join(folder,'diagnostics')});
  const record=diagnostics.record.bind(diagnostics);
  diagnostics.record=(event,data)=>{diagnose(event,data);return record(event,data);};
  const replayRun=replay?.runs.find(r=>r.id===test.id&&!r.enabled);
  const replayFetch=async(url,request)=>{
    if(!request.body)return Response.json({id:'gpt-6.1-terra'});
    const body=JSON.parse(request.body),kind=body.response_format.json_schema.name;
    const recorded=replayRun?.diagnostics.find(e=>e.event==='model.cooperative_response'&&e.data.kind===kind)?.data;
    const original=replayRun?.diagnostics.find(e=>e.event==='model.cooperative_request'&&e.data.kind===kind)?.data.input;
    if(!recorded||JSON.stringify(JSON.parse(body.messages[1].content))!==JSON.stringify(original))
      throw Error('replay_input_mismatch');
    await pause(recorded.elapsed_ms,undefined,{signal:request.signal});
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({answer:recorded.result})}}]});
  };
  const model=arg('url')?new ChatActionModel({url:arg('url'),model:arg('model')??'incremental',timeoutMs:35000,onDiagnostic:diagnose}):
    new OpenAIActionModel({keyFile:replay?join(out,'fixture-credential.txt'):keyFile,

    model:enabled?(arg('enabled-model')??'gpt-6.1-terra'):'gpt-6.1-terra',reasoningEffort:enabled?(arg('enabled-reasoning')==='omit'?null:arg('enabled-reasoning')??'high'):'high',timeoutMs:35000,onDiagnostic:diagnose,
    ...(replay?{fetchImpl:replayFetch}:{})});
  const demo=createDemoServer({port:0,actionModel:model,diagnostics,
    env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_TEST1016_TURNS:'1',
      COMMAND_TRANSCRIPTION_BACKEND:enabled?(arg('enabled-asr')??'cloud'):'cloud',
      COORD_TEST1016_PREPARE:'0',COORD_TEST1016_INCREMENTAL:incremental&&enabled?'1':'0',
      COORD_TEST1016_SELECTOR:selector&&enabled?'1':'0',COORD_INCREMENTAL_INTERVAL_MS:arg('interval')??'200',
      COORD_INCREMENTAL_COMPACT_CONTEXT:report.compact_context&&enabled?'1':'0',
      COORD_AGENTIC_MEMORY:'1',COORD_DEFER_INITIAL_CONTEXT:'1'}});
  const port=await demo.listen();
  async function until(check,ms,label){
    const end=performance.now()+ms;
    while(!await check()){
      if(exited)throw Error('engine_exited');
      if(performance.now()>end)throw Error('timeout_'+label);
      await pause(50);
    }
  }
  async function fixture(step,extra={}){
    const id=randomUUID(),file=join(folder,'command-'+String(++sequence).padStart(4,'0')+'.json');
    await writeFile(file+'.tmp',JSON.stringify({id,step,agent_id:(await c.observe()).agent_context?.agent_id,...extra}));
    await rename(file+'.tmp',file);
    let result;
    await until(async()=>{try{result=JSON.parse(await readFile(join(folder,'result-'+id+'.json'),'utf8'));return true;}catch{return false;}},15000,'fixture');
    if(!result.ok)throw Error('fixture_failed_'+result.error);
    return result;
  }
  try{
    const env={...process.env,CAPSTONE_STAGE_TEST_DIR:folder};delete env.OPENAI_API_KEY;
    child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
      [join(projectRoot,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended',
        '-nosound','-nosplash','-NoSaveConfig','-GPTLiveCoordinator','-GPTLiveNoVoice',
        '-GPTLivePort='+port,'-abslog='+join(folder,'unreal.log'),'-EnablePlugins=PythonScriptPlugin',
        "-ExecCmds=py '"+join(root,'LiveDemo/scripts/test1016-stage-fixture.py').replaceAll('\\','/')+"'"],
      {cwd:projectRoot,env,windowsHide:true,stdio:'ignore'});
    row.owned_pid=child.pid;
    child.once('exit',()=>{exited=true;});
    child.once('error',error=>{row.spawn_error=error.message;exited=true;});
    await until(()=>demo.game.coordinator,120000,'connection');
    c=demo.game.coordinator;
    await pause(1500);
    row.setup=await fixture('place_stage',{scope:'Stage_01'});
    await pause(1000);await c.cooperation.observe();await pause(300);await c.cooperation.observe();
    dialogue=demo.game.createDialogue({turnVoice:{reply:async()=>({mode:'quiet',text:''}),
      speak:async(text)=>{row.spoken.push({ms:stamp(),text});return true;}}});
    row.before=await c.observe();
    const agent=row.before.agent_context.agent_id;
    const position=o=>o.known_objects.find(x=>x.id===agent)?.position??
      o.spatial_subjects?.find(x=>x.role==='agent')?.position;
    const before=position(row.before);
    if(!before)throw Error('missing_agent_position');
    const target=row.before.known_objects.find(o=>test.target==='player'?o.state?.role==='player':
      o.state?.kind==='lever'&&o.state.color==='yellow'&&o.state.interaction_actor===(test.target==='player-yellow'?'player':'ai'));
    row.target_id=target?.id??null;
    if(test.action&&!target)throw Error('missing_expected_target');
    demo.game.transport.on('execution',event=>row.execution.push({...event,ms:stamp()}));
    c.on('execution_command',command=>row.commands.push({...command,ms:stamp()}));
    c.on('request_update',()=>{lastActivity=performance.now();});
    c.on('update',()=>{lastActivity=performance.now();});
    if(audioDirectory){
      if(test.correction)throw Error('correction_requires_an_audio_fixture');
      const pcm=await readFile(join(audioDirectory,test.id+'.pcm'));
      row.audio_sha256=createHash('sha256').update(pcm).digest('hex');
      row.transcripts=[];
      const local=enabled&&arg('enabled-asr')==='local_whisper';
      const config=local?{backend:'local_whisper',model:'local-whisper',python:arg('asr-python'),modelPath:arg('asr-model'),runtimePath:arg('asr-runtime'),dllPath:arg('asr-dll'),partialMs:200,silenceMs:Number(arg('enabled-silence')??800)}:{model:'gpt-live-transcribe',delay:enabled?(arg('enabled-delay')??'medium'):'medium',silenceMs:enabled?Number(arg('enabled-silence')??800):800};
      speech=new (local?LocalTranscription:RealtimeTranscription)({streamAudio:enabled||arg('baseline-stream')!=='0',streamPartials:false,config,diagnose,onEvent:event=>{
        row.transcripts.push({...event,ms:stamp()});
        const id=String(event.id);
        if(event.type==='speech_start')dialogue.transcriptionStarted({...event,id});
        if(event.type==='partial_transcript')dialogue.partialTranscript({...event,id});
        if(event.type==='partial_reset')dialogue.resetPartialTranscript({...event,id});
        if(event.type==='transcript')dialogue.completedTranscript({...event,id});
        if(event.type==='rejected')dialogue.rejectTranscription({...event,id});
        if(event.type==='error')row.input_error=event.code;
      }});
      await speech.start((await readFile(keyFile,'utf8')).trim());
      started=performance.now();
      inputTask=(async()=>{
        const audio=Buffer.concat([pcm,Buffer.alloc(48000)]);
        for(let offset=0;offset<audio.length;offset+=960){
          const frame=audio.subarray(offset,offset+960);
          await pause(Math.max(0,started+(offset+frame.length)/48-performance.now()));
          let energy=0;
          for(let i=0;i+1<frame.length;i+=2)energy+=frame.readInt16LE(i)**2;
          if(energy/(frame.length/2)>=250**2){row.audio_onset_ms??=stamp()-frame.length/48;row.audio_end_ms=stamp();}
          speech.push(frame);
        }
        inputDone=true;
      })().catch(error=>{row.input_error=error.code??error.message;inputDone=true;});
    }else{
      started=performance.now();
      dialogue.transcriptionStarted({id:'one'});
      dialogue.completedTranscript({id:'one',text:test.text,start_ms:0,end_ms:1000});
      if(test.correction){
        await pause(test.correction_delay_ms??70);
        dialogue.transcriptionStarted({id:'two'});
        dialogue.completedTranscript({id:'two',text:test.correction,start_ms:1100,end_ms:2000});
        row.correction_ms=stamp();
      }
      inputDone=true;
    }
    await until(async()=>{
      const o=await c.observe(),p=position(o);
      const displacement=p?Math.hypot(...p.map((v,i)=>v-before[i])):0;
      const sample={ms:stamp(),revision:o.observation_revision,position:p,displacement};
      row.observations.push(sample);
      if(row.input_error)throw Error(row.input_error);
      if(row.first_move_ms===undefined&&displacement>1)row.first_move_ms=sample.ms;
      const settled=!c.cooperation.busy&&!c.modelUnsettled&&!dialogue.inputs.size&&!dialogue.output&&!c.cooperation.users.length;
      const terminal=row.execution.some(e=>['completed','failed','cancelled'].includes(e.status));
      return inputDone&&stamp()>2200&&settled&&(terminal||(!row.commands.length&&performance.now()-lastActivity>800));
    },45000,'turn');
    row.after=await c.observe();
    row.prepared=row.diagnostics.some(e=>e.event==='turn_prepare.consumed');
    row.dispatch_ms=row.commands[0]?.ms??null;
    if(audioDirectory){
      row.onset_to_first_move_ms=row.first_move_ms===undefined?null:row.first_move_ms-row.audio_onset_ms;
      row.audio_to_first_move_ms=row.first_move_ms===undefined?null:row.first_move_ms-row.audio_end_ms;
      row.audio_to_dispatch_ms=row.dispatch_ms===null?null:row.dispatch_ms-row.audio_end_ms;
    }
    row.ok=test.action?
      row.commands.length===1&&row.commands[0].action.action===test.action&&row.commands[0].action.target_id===row.target_id&&
      row.first_move_ms!==undefined&&row.execution.some(e=>e.status==='completed'&&e.result?.confirmed):
      row.commands.length===0&&row.first_move_ms===undefined;
    if(audioDirectory)row.ok=row.ok&&row.transcripts.some(e=>e.type==='transcript')&&!row.input_error;
    if(test.requires_followup)row.ok=row.ok&&row.commands.every(c=>c.ms>=row.correction_ms);
    row.within_five_seconds=Boolean(test.action&&row.ok&&row.onset_to_first_move_ms<=5000);
  }catch(error){row.error=error.code??error.message;row.ok=false;}
  finally{
    await inputTask;
    row.transcription_usage=speech?.snapshot();
    speech?.close();
    dialogue?.dispose();
    if(child&&!exited){
      try{await fixture('quit');await until(()=>exited,7000,'exit');}catch{child.kill();}
    }
    await demo.close();
    await writeFile(join(folder,'result.json'),JSON.stringify(row,null,2));
    await save();
  }
  console.log(test.id,enabled?'overlap':'baseline',JSON.stringify({ok:row.ok,prepared:row.prepared,
    dispatch:row.dispatch_ms,movement:row.first_move_ms,onset_to_first_move_ms:row.onset_to_first_move_ms,error:row.error}));
  return row;
}
let index=0;
const repeats=Number(arg('repeats')??1);
if(!Number.isInteger(repeats)||repeats<1||repeats>5)throw Error('invalid_repeats');
for(let repeat=0;repeat<repeats;repeat++)for(const [i,test] of selected.entries()){
  const arms=arg('arms')==='enabled'?[true]:arg('arms')==='baseline'?[false]:(i+repeat)%2?[true,false]:[false,true];
  for(const enabled of arms) {
    const row=await run(test,enabled,++index);
    if(row.error?.startsWith('timeout_connection')||row.error==='engine_exited')process.exitCode=1;
    if(process.exitCode)break;
  }
  if(process.exitCode)break;
}
await save();
if(report.runs.some(row=>!row.ok))process.exitCode=1;

// Real authored map + real dialogue/action models. Exact text is injected after
// ASR; no microphone, speech synthesis, human experience or autonomous-clear claim.
import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import OpenAI from 'openai';
import {createDemoServer} from '../src/server.mjs';
import {Test1016VoiceSession} from '../src/test1016-voice-session.mjs';
import {GameplayDiagnostics,diagnosticSourceHashes} from '../src/diagnostics.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
import {scenarios} from './test1016-seven-stage-scenarios.mjs';

const arg=n=>process.argv.find(a=>a.startsWith('--'+n+'='))?.slice(n.length+3);
const localInitiative=process.argv.includes('--local-initiative');
const initiativeTest=localInitiative || process.argv.includes('--initiative');
const root=fileURLToPath(new URL('../../',import.meta.url));
const out=resolve(arg('output')??join(root,'Saved','AutomatedSevenStages',new Date().toISOString().replace(/[:.]/g,'-')));
const keyFile=arg('key-file')??join(process.env.USERPROFILE,'Downloads','GPTliveKey.txt');
await mkdir(out,{recursive:true});
const report={started_at:new Date().toISOString(),mode:localInitiative?'real_engine_scripted_local_models':'real_engine_and_models_with_post_ASR_text_injection',
 map:'/Game/Maps/LV_Test1016',microphone_test:false,speech_playback_test:false,autonomous_full_clear:false,
 owned_process_only:true,amem:arg('amem')!=='0',stages:[],questions:[],fixture_inputs:[],execution:[],spoken:[],errors:[]};
const diagnostics=new GameplayDiagnostics({directory:join(out,'diagnostics'),metadata:{fixture:report.mode,
 source_sha256:diagnosticSourceHashes(),amem:report.amem}});
const model=localInitiative ? {cooperate:async input=>{
 const proposal=input.ledger.proposal;
 if(input.trigger==='user' && proposal && input.heard_lever_offer===proposal.id) {
  const step=proposal.steps[0];
  return {intent:'accept',basis:'proposal_acceptance',proposal_id:proposal.id,plan:null,next_step:step.key,
   evidence_ids:input.user_turns.map(t=>t.utterance_id),question:'',release:false,candidate_ids:[],resolved_target_ids:[step.target_id]};
 }
 return {intent:'keep',basis:'none',proposal_id:null,plan:null,next_step:null,evidence_ids:[],question:'',release:false};
}} : await referenceModel({keyFile,model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,
 onDiagnostic:(e,d)=>diagnostics.record(e,d)});
const demo=createDemoServer({port:0,actionModel:model,diagnostics,env:{COORDINATOR_MODE:'unreal',
 COORD_COOPERATIVE_PLAY:'1',COORD_TEST1016_TURNS:'1',COORD_AGENTIC_MEMORY:report.amem?'1':'0',
 COORD_DEFER_INITIAL_CONTEXT:'1',COORD_ACTION_BACKEND:'openai',COORD_ACTION_API_KEY_FILE:keyFile,
 COORD_COOPERATIVE_MODEL_TIMEOUT_MS:'45000',COORD_MODEL_TIMEOUT_MS:'90000'}});
const port=await demo.listen();let child,c,dialogue,exited=false,lastActivity=Date.now(),turn=0;
let fixtureSequence=0;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const save=()=>writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
async function until(f,ms,label){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await f())return;
 if(exited)throw Error('engine_exited');await pause(150);}throw Error('timeout_'+label);}
async function fixture(step,extra={}) {
 const id=randomUUID(),o=await c.observe();
 const file='command-'+String(++fixtureSequence).padStart(6,'0')+'.json';
 await writeFile(join(out,file+'.tmp'),JSON.stringify({id,step,agent_id:o.agent_context?.agent_id,...extra}));
 await rename(join(out,file+'.tmp'),join(out,file));
 let result;await until(async()=>{try{result=JSON.parse(await readFile(join(out,'result-'+id+'.json'),'utf8'));return result.id===id;}catch{return false;}},15000,'fixture_'+step);
 report.fixture_inputs.push({at:new Date().toISOString(),...result});await save();
 if(!result.ok)throw Error(result.error);return result;
}
async function ask(stage,id,text,{limit=60000,primary=true}={}) {
 const q={stage,id,text,primary,started_at:new Date().toISOString(),started_ms:Date.now(),
  before:await c.observe(),spoken_start:report.spoken.length,execution_start:report.execution.length};
 report.questions.push(q);console.log(`STAGE ${stage} ${id}: ${text}`);await save();
 const input='auto-'+(++turn);dialogue.transcriptionStarted({id:input});
 dialogue.completedTranscript({id:input,text,start_ms:turn*10000,end_ms:turn*10000+4000,latest:true});
 try {
  await until(()=>{
   const response=report.spoken.slice(q.spoken_start).some(x=>!x.text.includes('부탁을 확인하고 있어'));
   const execution=report.execution.length>q.execution_start;
   const running=c.operation&&['accepted','running'].includes(c.operation.status);
   return (response||execution||c.admission?.state==='failed')&&!running&&!c.cooperation.busy&&!c.modelUnsettled&&
    !dialogue.output&&!dialogue.inputs.size&&Date.now()-lastActivity>1700;
  },limit,id);
  q.outcome=c.admission?.state==='failed'?'admission_failed':'settled';
 } catch(error) {
  q.outcome='timeout';q.error=error.message;
  c.cancel();dialogue.discardPendingRequest('automated_timeout');
  await pause(1500);
 }
 q.elapsed_ms=Date.now()-q.started_ms;q.after=await c.observe();
 q.responses=report.spoken.slice(q.spoken_start);q.execution=report.execution.slice(q.execution_start);
 q.admission=c.admission;q.operation=c.operation?{action:c.operation.action,status:c.operation.status,result:c.operation.result,error:c.operation.error}:null;
 await save();return q;
}
async function playerColor(color,interact=true) {
 const o=await c.observe();const items=o.known_objects.filter(x=>x.visibility==='visible'&&x.state?.kind==='lever'&&
  x.state.color===color&&['player','both','either'].includes(x.state.interaction_actor));
 const item=items.find(x=>x.state.device_active===false)??items[0];
 if(!item){report.errors.push({kind:'player_fixture_unavailable',color});return false;}
 await fixture(interact?'player_interact':'place_player_at_actor',{actor:item.label});await pause(2500);return true;
}
async function afterAction(name) {
 if(name==='board') {
  await pause(5000);const o=await c.observe();const platform=o.known_objects.find(x=>x.visibility==='visible'&&x.state?.color==='green'&&x.state.kind!=='lever');
  if(platform)await fixture('board_platform',{actor:platform.label});else report.errors.push({kind:'boarding_fixture_unavailable'});
  await pause(2000);
 }else if(name?.startsWith('player-'))for(const color of name.slice(7).split('-'))await playerColor(color);
}
try {
 const env={...process.env,CAPSTONE_STAGE_TEST_DIR:out,COORD_AGENTIC_MEMORY:report.amem?'1':'0'};delete env.OPENAI_API_KEY;
 child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
 [join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended','-nosound','-nosplash','-NoSaveConfig',
 '-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`,
 '-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/test1016-stage-fixture.py').replaceAll('\\','/')}'`],
 {cwd:root,env,windowsHide:true,stdio:'ignore'});
 report.owned_pid=child.pid;child.once('exit',()=>exited=true);child.once('error',e=>{report.errors.push({kind:'spawn',message:e.message});exited=true;});
 await until(()=>demo.game.coordinator,180000,'engine_connection');c=demo.game.coordinator;await pause(2500);
 demo.game.transport.on('execution',e=>{lastActivity=Date.now();report.execution.push({at:Date.now(),...e});});
 c.on('request_update',()=>{lastActivity=Date.now();});
 report.preflight=await fixture('inspect');
 await save();
 if(!process.argv.includes('--preflight')) {
  if (!initiativeTest) report.swap_setup=await fixture('configure_swap');
  const voice=localInitiative ? {reply:async data=>{
   const ai=data.initiative?.ai_targets[0], player=data.initiative?.player_targets[0];
   if(player)return {mode:'help',help_target:player,offered_lever:null,text:'네 쪽 레버를 한번 확인해 줄래?'};
   if(ai)return {mode:'offer',offered_lever:ai,help_target:null,text:'그럼 내가 내 쪽 레버를 맡아볼까?'};
   return {mode:'quiet',text:''};
  }} : new Test1016VoiceSession({});
  if (!localInitiative) voice.client=new OpenAI({apiKey:(await readFile(keyFile,'utf8')).trim(),maxRetries:0,timeout:20000,logLevel:'off'});
  dialogue=demo.game.createDialogue({turnVoice:{reply:async(d,s)=>{const line=await voice.reply(d,s);
    if(initiativeTest && d.initiative)(report.initiatives??=[]).push({scene:d.initiative,line});
    return line;},organizeMemory:voice.organizeMemory?.bind(voice),
   speak:async(text,signal,valid)=>{if(signal.aborted||!valid())return false;
    lastActivity=Date.now();report.spoken.push({at:Date.now(),text,delivery:'captured_text_not_audio'});
    await pause(300);return !signal.aborted&&valid();}}});
  if (initiativeTest) {
   await until(()=>report.spoken.length && !dialogue.output,45000,'first_unprompted_turn');
   if(report.execution.length || report.questions.length)throw Error('unrequested_action');
   let first=report.initiatives?.[0];
   if(first?.line.mode==='help' && first.scene.player_targets.includes(first.line.help_target)) {
    const o=await c.observe();
    await fixture('player_interact',{actor:o.known_objects.find(x=>x.id===first.line.help_target).label});
   }
   await until(()=>c.cooperation.memory.proposal && !dialogue.output,45000,'heard_role_offer');
   const proposal=c.cooperation.memory.proposal;
   const target=proposal.steps[0].target_id;
   const offered=report.initiatives.find(x=>x.line.mode==='offer' && x.line.offered_lever===target);
   if (!offered || report.execution.length)throw Error('unheard_or_already_executed_offer');
   const commands=[];
   c.on('execution_command',command=>commands.push(command));
   await ask(1,'accept_spontaneous_offer','응, 그렇게 나눠서 하자.');
   const interactions=commands.filter(command=>command.action.action==='interact');
   const applied=report.execution.find(event=>event.operation_id===interactions[0]?.operation_id &&
    event.status==='completed' && event.result?.interaction_applied===true);
   report.accepted_role={target,commands:interactions,completion:applied};
   if(interactions.length!==1 || interactions[0].action.target_id!==target || !applied)
    throw Error('accepted_offer_did_not_complete');
   report.initiative_verified=true;
  } else for(const scenario of scenarios) {
   const scope='Stage_'+String(scenario.stage).padStart(2,'0');
   const stage={number:scenario.stage,scope,expected_colors:scenario.colors,started_at:new Date().toISOString()};report.stages.push(stage);
   console.log('BEGIN',scope);
   try {
    c.cancel();dialogue.discardPendingRequest('controlled_stage_start');await pause(800);
    stage.setup=await fixture('place_stage',{scope});await pause(2500);
    // Consume fixture-induced scope/reset boundaries before submitting a user
    // turn. Otherwise the first question is legitimately cancelled as stale.
    await c.cooperation.observe();await pause(800);await c.cooperation.observe();
    dialogue.discardPendingRequest('stage_setup_settled');stage.before=await c.observe();
    for(const [id,text,action]of scenario.steps) {
     if(id==='accept'&&c.cooperation.memory.proposal==null){report.questions.push({stage:scenario.stage,id,text,outcome:'skipped_no_concrete_proposal'});continue;}
     if(id==='handoff')await playerColor('orange',false);
     if(id==='purple') {
      const o=await c.observe();if(!o.known_objects.some(x=>x.state?.color==='purple'&&x.state.kind==='lever'&&x.state.interaction_actor==='player')) {
       await ask(scenario.stage,id,'네가 조작할 수 있는 보라 레버를 한 번 조작하고 리프트 변화를 같이 확인하자.');continue;
      }
     }
     await ask(scenario.stage,id,text);if(id==='result')await pause(500);
     if(action)await afterAction(action);
    }
    stage.after=await c.observe();stage.completed=true;
    stage.completed_means='scenario_attempts_finished_not_stage_cleared';
   }catch(error){stage.error=error.message;stage.completed=false;console.log('STAGE_ERROR',scenario.stage,error.message.slice(0,150));}
   await save();
  }
 }
 report.finished_at=new Date().toISOString();
 report.ok=initiativeTest?report.initiative_verified===true:process.argv.includes('--preflight')?true:report.stages.length===7&&report.stages.every(s=>s.completed)&&report.questions.length>0;
}catch(error){report.ok=false;report.fatal=error.stack;}
finally{
 dialogue?.dispose();await save();
 if(child&&!exited)child.kill();
 await demo.close();diagnostics.close();
 console.log(JSON.stringify({report:join(out,'report.json'),ok:report.ok,stages:report.stages.length,questions:report.questions.length}));
 if(!report.ok)process.exitCode=1;
}

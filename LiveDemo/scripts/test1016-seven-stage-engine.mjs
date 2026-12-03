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
const explorationTest=process.argv.includes('--local-exploration');
const passageTest=process.argv.includes('--local-passage');
const respawnTest=process.argv.includes('--local-respawn');
const stageTour=process.argv.includes('--local-stage-tour');
const routeChain=process.argv.includes('--local-route-continuation');
const feedbackTest=process.argv.includes('--local-feedback-recovery');
const exitTest=process.argv.includes('--local-joint-exit'),timingTest=process.argv.includes('--local-shared-timing');
const movingPartner=process.argv.includes('--local-moving-partner');
const autonomyTest=movingPartner || exitTest || timingTest || feedbackTest || routeChain || respawnTest || passageTest || process.argv.includes('--local-autonomy');
const localInitiative=stageTour || autonomyTest || explorationTest || process.argv.includes('--local-initiative');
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
 if(movingPartner && input.trigger==='user'){
  const target=input.observation.objects.find(x=>x.state.role==='player').id;
  const step={actor:'ai',action:'move_to',key:'s1',target_id:target,activation:'immediate',after:[],when:[],until:[],desired_active:null};
  return {intent:'request',basis:'direct',proposal_id:null,plan:{goal:'플레이어 옆으로 합류',steps:[step]},next_step:'s1',
    evidence_ids:input.user_turns.map(t=>t.utterance_id),question:'',release:false,candidate_ids:[],resolved_target_ids:[target]};
 }
 const proposal=input.ledger.proposal;
 if(input.trigger==='user' && proposal && input.heard_lever_offer===proposal.id) {
  const step=proposal.steps[0];
  return {intent:'accept',basis:'proposal_acceptance',proposal_id:proposal.id,plan:null,next_step:step.key,
   evidence_ids:input.user_turns.map(t=>t.utterance_id),question:'',release:false,candidate_ids:[],resolved_target_ids:[step.target_id]};
 }
 return {intent:'keep',basis:'none',proposal_id:null,plan:null,next_step:null,evidence_ids:[],question:'',release:false};
}} : await referenceModel({keyFile,model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,
 onDiagnostic:(e,d)=>diagnostics.record(e,d)});
let questionOnly=false;
if(autonomyTest) model.chooseIndependentAction=async input=>{
 if(movingPartner)return 'wait';
 if(exitTest || timingTest){
  (report.autonomy_inputs??=[]).push({options:input.options.map(a=>[a.action,input.scene.objects.find(o=>o.id===a.target_id)?.label]),
    joint_exit:input.joint_exit,effects:input.experience?.map(e=>e.effect)});
  if(input.joint_exit)return 'exit_sequence';
  const target=input.options.findIndex(a=>a.action==='interact' && input.scene.objects.find(o=>o.id===a.target_id)?.state.color===(exitTest?'yellow':questionOnly?'blue':'orange'));
  return target<0?'wait':String(target);
 }
 if(feedbackTest){
  const index=input.options.findIndex(a=>a.action==='interact' && input.scene.objects.find(o=>o.id===a.target_id)?.state.color==='green');
  return input.spoken_plan && index>=0?String(index):'wait';
 }
 if(routeChain){
  const color=id=>input.scene.objects.find(o=>o.id===id)?.state.color;
  const index=input.options.findIndex(o=>o.action==='interact' && color(o.target_id)==='orange');
  if(index<0)return 'wait';
  const target=input.blocked_own_targets.find(id=>color(id)==='yellow');
  const used=input.scene.objects.some(o=>o.state.interaction_actor==='ai' && o.state.color==='orange' && o.state.device_active);
  return used && target?{choice:String(index),when_reachable:target}:String(index);
 }
 if(questionOnly && !input.dialogue.some(t=>t.text==='여기서는 뭐부터 할까?'))return 'wait';
 const index=input.options.findIndex(o=>o.action==='interact');
 return index<0?'wait':String(index);
};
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
  if (autonomyTest) {
   await fixture('place_stage',{scope:exitTest?'Stage_07':timingTest?'Stage_06':feedbackTest?'Stage_05':routeChain?'Stage_02':'Stage_01'});await pause(1200);
   if(exitTest || timingTest){
    await fixture('configure_swap');
    // Establish exchange evidence in this engine run before the decision under test.
    await playerColor('blue');await c.cooperation.observe();
    await fixture('place_stage',{scope:exitTest?'Stage_07':'Stage_06'});await pause(1500);
    if(exitTest){
      await fixture('player_interact',{actor:'BP_Lever_Green5'});
      await fixture('setup_companion_at_device',{actor:'Lever_9'});
      await fixture('place_player_at_actor',{actor:'BP_Lever_Blue8'});
    }else await fixture('setup_companion_at_device',{actor:'BP_Lever_Orange9',offset:[-382,44,-37]}); // Observed walkable departure in the human run.
   }
  } else if (explorationTest) {
   await fixture('place_stage',{scope:'Stage_02'});await pause(1800);
   if (!await playerColor('orange',false)) throw Error('exploration_fixture_source_missing');
  }
  const voice=localInitiative ? {reply:async data=>{
   if(data.joint_exit && data.purpose==='initiative')return {mode:'help',help_target:data.joint_exit.player_switch,
     text:'준비되면 네 쪽 레버로 자리를 바꾸자. 나는 열린 문으로 갈게. 너는 발판을 타고 돌아올 수 있는지 봐 줘.'};
   if(data.initiative?.timing)return {mode:'offer',offered_lever:data.initiative.timing.id,text:data.initiative.timing.reason+'. 준비되면 내가 당길게.'};
   if(feedbackTest && data.purpose==='question')return {mode:'next_step',text:'초록 레버부터 당겨 보자.'};
   if(respawnTest && data.purpose==='question'){
    if(data.player_requested_wait)return {mode:'reply',text:'기다리고 있어.'};
    if(!data.next_step_planning)throw Error('question_planner_missing');
    return {mode:'next_step',text:'이쪽 길이 열려 있어.'};
   }
   if (explorationTest) {
    const targets=new Set(data.scene.objects.filter(x=>x.state.kind==='lever' && x.state.color==='orange' &&
      x.state.interaction_actor==='ai').map(x=>x.id));
    const index=data.initiative?.experiments?.findIndex(x=>targets.has(x.destination));
    return index>=0?{mode:'explore',experiment:index,text:'네 쪽 레버 당겨 봐. 여기서 내가 볼게.'}:{mode:'quiet',text:''};
   }
   const ai=data.initiative?.ai_targets[0], player=data.initiative?.player_targets[0];
   if(player)return {mode:'help',help_target:player,offered_lever:null,text:'네 쪽 레버를 한번 확인해 줄래?'};
   if(ai)return {mode:'offer',offered_lever:ai,help_target:null,text:'그럼 내가 내 쪽 레버를 맡아볼까?'};
   return {mode:'quiet',text:''};
  }} : new Test1016VoiceSession({});
  if (!localInitiative) voice.client=new OpenAI({apiKey:(await readFile(keyFile,'utf8')).trim(),maxRetries:0,timeout:20000,logLevel:'off'});
  dialogue=demo.game.createDialogue({turnVoice:{reply:async(d,s)=>{const line=await voice.reply(d,s);
    if(initiativeTest && d.initiative)(report.initiatives??=[]).push({scene:d.initiative,line});
    return line;},organizeMemory:voice.organizeMemory?.bind(voice),
   speak:async(text,signal,valid,onStart,onCaption)=>{if(signal.aborted||!valid())return false;
    if(feedbackTest){
     onCaption?.();
     if(dialogue.lastKey?.startsWith('stage/') && !report.injected_intro_timeout){
      report.injected_intro_timeout=true;throw Error('speech_first_audio_timeout');
     }
    }
    if(passageTest && dialogue.lastKey?.startsWith('door/')){
     report.interrupted_exit={announcement_selected_ms:Date.now()};
     const id='empty-input-at-exit';
     dialogue.transcriptionStarted({id});await pause(100);
     dialogue.rejectTranscription({id,reason:'no_recognized_speech'});
     return false;
    }
    onStart?.();
    lastActivity=Date.now();report.spoken.push({at:Date.now(),key:dialogue.lastKey,text,delivery:'captured_text_not_audio'});
    await pause(feedbackTest && text==='초록 레버부터 당겨 보자.'?13000:routeChain && text==='당겼어.'?3500:300);return !signal.aborted&&valid();}}});
  if(exitTest || timingTest){
   const commands=[];c.on('execution_command',cmd=>commands.push({at:Date.now(),operation:cmd.operation_id,action:cmd.action}));
   const applied=()=>report.execution.filter(e=>e.status==='completed' && e.result?.interaction_applied);
   await until(()=>applied().length===1,45000,'solo_device');await pause(800);
   if(timingTest){
    questionOnly=true;
    await fixture('player_interact',{actor:'BP_Lever_Red6'});
    await until(()=>report.spoken.some(s=>s.text.includes('준비되면 내가')),45000,'shared_timing');
    await pause(1500);if(applied().length!==1 || commands.length!==1)throw Error('unconfirmed_shared_pull');
    const solo=commands[0],reason=report.spoken.find(s=>s.key==='moving/'+solo.operation);
    const setup=await c.observe(), color=id=>setup.known_objects.find(o=>o.id===id)?.state.color;
    if(color(solo.action.target_id)!=='orange' || !reason?.text.includes('내 쪽에서만') || reason.at>=applied()[0].at)
      throw Error('solo_action_missing_concurrent_reason');
    await ask(6,'ready','응, 지금 준비됐어. 당겨 줘.');
    await until(()=>applied().length===2,20000,'confirmed_shared_pull');
    if(commands.length!==2 || color(commands[1].action.target_id)!=='blue' || report.questions.length!==1 ||
       commands[1].at<report.questions[0].started_ms)throw Error('wrong_ready_dispatch');
    report.shared_timing={solo_completed:true,reason:reason.text,reason_after_dispatch_ms:reason.at-solo.at,
      reason_before_completion_ms:applied()[0].at-reason.at,withheld_until_ready:true,ready_completions:applied().length-1};
   }else{
    await fixture('player_interact',{actor:'BP_LabLever12'});await pause(900);
    await fixture('place_player_at_actor',{actor:'BP_Lever_Blue8'});
    await until(()=>report.spoken.some(s=>s.text.includes('열린 문으로')),45000,'exit_sequence');
    const swapAt=Date.now();
    await fixture('player_interact',{actor:'BP_Lever_Blue8'});
    await until(()=>commands.some(e=>e.action.action==='move_to') && report.execution.some(e=>e.status==='completed' && e.result?.arrived && !e.result.interaction_applied),45000,'ai_crossed');
    await fixture('join_at_exit');await pause(1200);
    const final=await fixture('inspect');
    report.joint_exit={commands,clear:final.clear,player_return_simulated:true,voice_commands:report.questions.length};
    const planned=report.autonomy_inputs.find(x=>x.joint_exit)?.joint_exit;
    if(!final.clear || report.questions.length || commands.length!==2 || commands[1].action.target_id!==planned?.door ||
      commands[1].at<swapAt || !report.spoken.some(s=>s.at>=swapAt && s.key.startsWith('door/') && s.text.includes('출구까지 갈 수 있어')))
      throw Error('exit_sequence_or_zone_not_confirmed');
   }
   report.initiative_verified=true;
  }else if(movingPartner){
   const o=await c.observe();
   const start=o.spatial_subjects.find(s=>s.role==='agent').position;
   const lever=o.known_objects.find(x=>x.state?.interaction_actor==='ai' && x.state.approach_route==='walkable');
   if(!lever)throw Error('no_walking_lane');
   const point=t=>[start[0]+(lever.position[0]-start[0])*t,start[1]+(lever.position[1]-start[1])*t,start[2]+12];
   await fixture('place_player_on_floor',{point:point(.35)});await pause(500);
   const trip=ask(1,'join','내 옆으로 와.');
   await until(()=>report.execution.some(e=>e.phase==='moving'),12000,'follow_started');
   await fixture('place_player_on_floor',{point:point(.80)});
   await trip;
   const end=await c.observe(), ai=end.spatial_subjects.find(s=>s.role==='agent').position;
   const player=end.spatial_subjects.find(s=>s.role==='player').position;
   const metres=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])/100;
   report.moving_partner={player_shift_m:metres(point(.35),player),final_separation_m:metres(ai,player),
     completions:report.execution.filter(e=>e.status==='completed' && e.result?.arrived).length};
   if(report.moving_partner.completions!==1 || report.moving_partner.player_shift_m<5 ||
       report.moving_partner.final_separation_m>3)throw Error('did_not_rejoin_current_player');
   report.initiative_verified=true;
  }else if(feedbackTest){
   await until(()=>report.spoken.some(s=>s.key.startsWith('stage/')) && !dialogue.output,30000,'intro_recovered');
   await ask(5,'lift-plan','어디부터 시작할까?');
   const op=report.execution.find(e=>e.status==='completed' && e.result?.interaction_applied);
   const reaction=()=>report.spoken.find(s=>s.key.startsWith('mechanism/') && s.text.startsWith('발판이'));
   await until(()=>reaction(),15000,'lift_reaction_after_speech');
   if(!op || reaction().at-op.at<=6500 || report.spoken.filter(s=>s.key.startsWith('stage/')).length!==1)throw Error('feedback_recovery_invalid');
   report.feedback_recovery={reaction:reaction().text,after_pull_ms:reaction().at-op.at};
   report.initiative_verified=true;
  }else if(stageTour){
   for(let i=1;i<=7;i++){
    const scope='Stage_'+String(i).padStart(2,'0');
    await fixture('place_stage',{scope});
    const intros=()=>report.spoken.filter(s=>s.key?.startsWith('stage/') && JSON.parse(s.key.slice(6))[2]===scope);
    await until(()=>intros().length===1 && !dialogue.output,10000,'introduction_'+scope);
    await pause(800);
    if(intros().length!==1)throw Error('repeated_introduction_'+scope);
   }
   await fixture('place_stage',{scope:'Stage_01'});await pause(2000);
   const intros=report.spoken.filter(s=>s.key?.startsWith('stage/'));
   if(intros.length!==7)throw Error('unexpected_stage_introduction_count');
   report.stage_introductions=intros;report.initiative_verified=true;
  }else if(routeChain){
   const commands=[];
   c.on('execution_command',cmd=>commands.push({at:Date.now(),...cmd}));
   const applied=()=>report.execution.filter(e=>e.status==='completed' && e.result?.interaction_applied);
   await until(()=>applied().length===1,45000,'first_orange');
   if(!await playerColor('orange'))throw Error('missing_player_orange');
   await until(()=>applied().length===3,45000,'yellow_after_second_orange');
   const o=await c.observe();
   const colors=commands.map(cmd=>o.known_objects.find(x=>x.id===cmd.action.target_id)?.state.color);
   if(colors.join()!=='orange,orange,yellow' || report.questions.length)throw Error('unexpected_route_sequence');
   report.route_chain={colors,from_second_pull_to_yellow_command_ms:commands[2].at-applied()[1].at};
   report.initiative_verified=true;
  }else if (autonomyTest) {
   const commands=[];c.on('execution_command',command=>commands.push(command));
   await until(()=>report.execution.some(e=>e.status==='running'),45000,'independent_start_without_player_input');
   const own=commands.find(cmd=>cmd.action.action==='interact');
   if(!own || report.questions.length)throw Error('autonomous_interact_missing');
   if(passageTest || respawnTest)await until(()=>report.execution.some(e=>e.operation_id===own.operation_id && e.status==='completed') && !dialogue.output,45000,'own_lever_settled');
   async function fall(){
    const epoch=(await c.observe()).agent_context.respawn_epoch;
    await fixture('player_fall');
    await until(()=>c.cooperation.lastObservation?.agent_context?.respawn_epoch>epoch,10000,'fall_recovered');
   }
   if(respawnTest){
    if(!report.spoken[0]?.key?.startsWith('stage/') || !report.spoken[0].text.includes('닫혀') || !report.spoken[0].text.includes('하나씩'))throw Error('opening_clue_missing');
    await fall();
    if(c.cooperation.mapTravelPaused)throw Error('respawn_paused_autonomy');
   }
   if(!await playerColor('yellow'))throw Error('player_role_missing');
   await until(()=>report.execution.some(e=>e.operation_id===own.operation_id && e.status==='completed' && e.result?.interaction_applied),45000,'autonomous_interaction_completed');
   await until(async()=>(await c.observe()).known_objects.some(x=>x.visibility==='visible' && x.state?.last_seen_scope==='Stage_01' &&
     [true,'True'].includes(x.state?.['property.bDoorOpen'])),12000,'stage_one_door_open');
   report.autonomy={target:own.action.target_id,additional_player_voice_turns:report.questions.length,door_open:true};
   if(passageTest || respawnTest){
    await until(()=>commands.some(cmd=>cmd.action.action==='move_to'),12000,'exit_move_after_empty_input');
    const move=commands.find(cmd=>cmd.action.action==='move_to');
    await until(()=>report.execution.some(e=>e.operation_id===move.operation_id && e.status==='completed' && e.result?.arrived===true),45000,'exit_arrival');
    if(commands.filter(cmd=>cmd.action.action==='move_to').length!==1)throw Error('expected_one_crossing');
    if(passageTest)Object.assign(report.interrupted_exit,{destination:move.action.target_id,arrived:true,moves:1});
    if(respawnTest){
     report.respawn={opening:report.spoken[0].text,exit_arrived:true};
     questionOnly=true;
     await fixture('place_stage',{scope:'Stage_02'});await pause(1800);
     const count=commands.length;
     const q=await ask(2,'next-step','여기서는 뭐부터 할까?');
     const step=commands[count];
     if(q.outcome!=='settled' || commands.length!==count+1 || step.action.action!=='interact' ||
        !report.execution.some(e=>e.operation_id===step.operation_id && e.result?.interaction_applied) ||
        c.cooperation.memory.proposal)throw Error('question_did_not_complete_one_solo_action');
     const stop=await ask(2,'stop','멈춰.');
     if(!c.cooperation.mapTravelPaused || !stop.responses.some(x=>x.text.includes('기다릴게')))throw Error('stop_not_acknowledged');
     const stoppedCount=commands.length;await fall();
     await ask(2,'paused-question','다음엔 뭐부터 할까?');
     if(!c.cooperation.mapTravelPaused || commands.length!==stoppedCount)throw Error('explicit_stop_lost');
     Object.assign(report.respawn,{next_step:step.action,post_stop_commands:commands.length-stoppedCount});
    }
   }
   report.initiative_verified=true;
  } else if (explorationTest) {
   await until(()=>dialogue.passage?.experiment && !dialogue.output,45000,'exploration_proposed');
   const {source,destination}=dialogue.passage.experiment;
   const before=await c.observe();
   if (report.execution.length || before.available_actions.some(a=>a.target_id===destination && a.action==='move_to'))
    throw Error('exploration_route_initially_available');
   const commands=[];
   c.on('execution_command',command=>commands.push(command));
   const input=await fixture('player_interact',{actor:before.known_objects.find(x=>x.id===source).label});
   if (!input.accepted) throw Error('player_pull_rejected');
   await until(()=>report.execution.some(e=>e.status==='completed' && e.result?.arrived),45000,'walk_arrived');
   if (commands.length!==1 || commands[0].action.action!=='move_to' || commands[0].action.target_id!==destination)
    throw Error('unexpected_exploration_command');
   report.exploration={source,destination,commands};report.initiative_verified=true;
  } else if (initiativeTest) {
   await until(()=>report.initiatives?.length && report.spoken.some(s=>s.key?.startsWith('conversation/initiative/')) && !dialogue.output,45000,'first_unprompted_turn');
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
}catch(error){report.ok=false;report.fatal=error.stack;
 if((exitTest || timingTest) && c && !exited)try{report.failure_observation=await c.observe();}catch{}
}
finally{
 dialogue?.dispose();await save();
 if(child&&!exited)child.kill();
 await demo.close();diagnostics.close();
 console.log(JSON.stringify({report:join(out,'report.json'),ok:report.ok,stages:report.stages.length,questions:report.questions.length}));
 if(!report.ok)process.exitCode=1;
}

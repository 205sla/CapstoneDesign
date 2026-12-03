import {spawn} from 'node:child_process';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {createDemoServer} from '../src/server.mjs';
import {AgenticPuzzleMemory} from '../src/coordinator/agentic-puzzle-memory.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
const root=process.cwd(),out=resolve(process.env.CAPSTONE_FIX_ENGINE_OUTPUT??'Docs/Reports/20261122/Fixes/Engine');await mkdir(out,{recursive:true});
const report={mode:'real_Test1016_engine_controlled_setup_and_player_inputs_no_models_no_microphone',fixtures:[],events:[],checks:[],errors:[]};
const save=()=>writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
const demo=createDemoServer({port:0,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'0'},
 actionModel:{decide:async()=>{throw Error('This fixture never calls a model');}}});
const port=await demo.listen();let exited=false,child,c,sequence=0;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,ms=30000){const end=Date.now()+ms;while(Date.now()<end){if(await f())return;if(exited)throw Error('engine_exited');await pause(80);}throw Error('bounded_wait_timeout');}
async function fixture(step,extra={}){const id=randomUUID(),name='command-'+String(++sequence).padStart(5,'0')+'.json';
 await writeFile(join(out,name+'.tmp'),JSON.stringify({id,step,...extra}));await rename(join(out,name+'.tmp'),join(out,name));let r;
 await until(async()=>{try{r=JSON.parse(await readFile(join(out,'result-'+id+'.json'),'utf8'));return r.id===id;}catch{return false;}});
 report.fixtures.push(r);await save();assert.equal(r.ok,true,r.error);return r;}
async function dispatch(action,target){const o=await c.observe(),candidate=o.available_actions.find(a=>a.action===action&&a.target_id===target);
 if(!candidate){report.missing_candidate_observation=o;await save();}assert.ok(candidate,'Expected real engine candidate '+action);const id=randomUUID();
 const command={schema_version:1,session_id:c.context.session_id,map_instance_id:c.context.map_instance_id,request_id:randomUUID(),task_id:randomUUID(),task_epoch:1,
 observation_revision:o.observation_revision,operation_id:id,candidate_id:candidate.candidate_id,
 action:{action:candidate.action,target_id:candidate.target_id,arguments:candidate.arguments},guard_token:candidate.guard_token,deadline_unix_ms:Date.now()+10000};
 await demo.game.transport.actionExecutor.execute(command);return id;}
try {
 const env={...process.env,CAPSTONE_FIX_TEST_DIR:out};delete env.OPENAI_API_KEY;
 child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
 join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended','-nosound','-nosplash','-NoSaveConfig',
 '-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`,
 '-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/test-playtest-fixes-fixture.py').replaceAll('\\','/')}'`],
 {cwd:root,env,windowsHide:true,stdio:'ignore'});
 report.owned_pid=child.pid;child.on('exit',()=>{exited=true;});child.on('error',e=>{exited=true;report.errors.push({stage:'spawn',code:e.code});});
 await until(()=>demo.game.coordinator,180000);c=demo.game.coordinator;
 demo.game.transport.on('execution',e=>{report.events.push(e);});await pause(1500);
 await fixture('inspect');await pause(1000);
 let state=await fixture('inspect'),anchor=state.positions.agent;
 await fixture('pair',{agent:anchor,player:[anchor[0],anchor[1]-700,anchor[2]+8]});await pause(800);
 let o=await c.observe(),player=o.known_objects.find(x=>x.state?.role==='player');assert.ok(player);
 const move=await dispatch('move_to',player.id);
 await until(()=>report.events.some(e=>e.operation_id===move&&e.phase==='moving'));
 await fixture('player_move',{position:[anchor[0]+400,anchor[1]-1200,anchor[2]+8]});
 await until(()=>report.events.some(e=>e.operation_id===move&&['completed','failed'].includes(e.status)));
 const result=report.events.find(e=>e.operation_id===move&&['completed','failed'].includes(e.status));
 assert.equal(result.status,'completed',JSON.stringify(result));
 report.checks.push({name:'sampled_player_goal_remains_the_arrival_goal',ok:true,result});await save();
 await fixture('player_move',{position:[anchor[0],anchor[1]-700,anchor[2]+600]});o=await c.observe();
 report.blocked_observation=o;await save();
 assert.ok(!o.available_actions.some(a=>a.action==='move_to'&&a.target_id===player.id));
 const blocked=o.known_objects.find(x=>x.id===player.id);assert.equal(blocked.state.approach_route,'blocked');
 assert.ok(blocked.state.route_reason);report.checks.push({name:'unsupported_player_goal_not_advertised',ok:true,reason:blocked.state.route_reason});await save();
 await fixture('stage',{scope:'Stage_06'});await pause(1000);
 const coop=new CooperativeController(c,{schedule:false});o=await coop.observe();
 const role={speaker:'user',utterance_id:'fixture-role',order:1,text:'나는 레버를 맡을게.'};
 coop.memory.recordRoleNote(role.text,[role],o);
 const blue=o.known_objects.find(x=>x.state?.color==='blue'&&x.state?.kind==='lever'&&x.state?.interaction_actor==='player');assert.ok(blue);
 const swap=await fixture('blue',{actor:blue.label});assert.equal(swap.accepted,true);await pause(200);
 state=await fixture('inspect');const ep=state.state.action_episodes.find(e=>e.target_metadata.color==='blue');
 assert.equal(ep.action_result.outcome,'accepted');assert.ok(ep.physical_changes.length>=1);
 const m=new AgenticPuzzleMemory({persist:false}),obs=await coop.observe();m.ingest(ep,obs);
 const resumed=coop.exchangeContext(obs);
 assert.equal(resumed?.commitments[0]?.goal,role.text);assert.equal(coop.memory.roles,null);
 assert.equal(coop.memory.agreement,null);assert.equal(coop.memory.proposal,null);
 report.checks.push({name:'real_exchange_retains_fixture_player_role_without_dispatch',ok:true});
 coop.close();
 assert.equal(obs.agent_context.position_exchange_epoch,o.agent_context.respawn_epoch+1);
 assert.equal(obs.agent_context.position_exchange_epoch,obs.agent_context.respawn_epoch);
 report.checks.push({name:'intentional_exchange_identifies_the_exact_physical_epoch',ok:true,before:o.agent_context.respawn_epoch,after:obs.agent_context.position_exchange_epoch});
 assert.equal(m.notes.size,1);assert.ok(m.notes.get(ep.episode_id).fact.effects.some(e=>e.field==='actor.location'));
 report.checks.push({name:'real_exchange_keeps_outcome_and_position_witness',ok:true,episode:ep,notes:m.export('')});
 report.ok=true;await save();
}catch(e){report.ok=false;report.errors.push({code:e.code??e.message,stack:e.stack});await save();process.exitCode=1;}
finally{if(child&&!exited){try{await fixture('quit');await until(()=>exited,10000);}catch{child.kill();}}await demo.close();await save();}
console.log(JSON.stringify({ok:report.ok,checks:report.checks.map(x=>x.name),report:join(out,'report.json'),errors:report.errors}));

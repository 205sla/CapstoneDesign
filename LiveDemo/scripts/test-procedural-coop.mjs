// Explicit correct instructions test the real local action model/executor, not autonomous puzzle solving.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
const run=process.argv.find(a=>a.startsWith('--run='))?.slice(6)||'model-01';
assert.match(run,/^[a-z0-9-]+$/);
const directory=join(root,'Saved/ProceduralCoop',run);await mkdir(directory);
const config=JSON.parse(await readFile(join(root,'LiveDemo/config/action-model.local.json'),'utf8'));
const report={evidence:'actual Unreal movement/overlap + local action model; explicit scripted instructions; player fixture placement; no microphone or autonomous solving',model:config.model,trials:[],events:[],decisions:[]};
const demo=createDemoServer({port:0,env:{COORDINATOR_MODE:'unreal',ACTION_MODEL_ID:config.model,ACTION_MODEL_URL:config.url,ACTION_MODEL_PROTOCOL:'chat_completions',
 ACTION_MODEL_PROFILE:config.profile,ACTION_MODEL_REASONING_EFFORT:config.reasoning_effort,ACTION_MODEL_MAX_OUTPUT_TOKENS:String(config.max_tokens),COORD_MODEL_TIMEOUT_MS:'120000',COORD_PREFLIGHT_REPLANS:'1'}});
const port=await demo.listen(); let child,exited=false;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms,label){const end=Date.now()+ms;while(Date.now()<end){if(await fn())return;if(exited)throw Error('engine exited');await pause(100);}throw Error('timeout '+label);}
async function fixture(step,extra={}){const id=randomUUID();await writeFile(join(directory,'command.json'),JSON.stringify({id,step,...extra}));let result;await until(async()=>{try{result=JSON.parse(await readFile(join(directory,'result.json'),'utf8'));return result.id===id;}catch{return false;}},15000,step);assert.equal(result.ok,true,JSON.stringify(result));return result;}
async function trial(name,work){const item={name,start:Date.now()};report.trials.push(item);console.log('START',name);await work(item);item.ok=true;item.end=Date.now();item.state=await fixture('inspect');console.log('PASS',name);await save();}
async function save(){await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
async function request(text,expected){const c=demo.game.coordinator;c.submit({command_id:randomUUID(),text});await until(()=>['completed','failed','asking','unknown','unchanged','cancelled'].includes(c.task?.state),150000,text);assert.equal(c.task.state,'completed',JSON.stringify(c.task));assert.equal(c.operation.action.action,expected);}
async function hold(label='D'){const c=demo.game.coordinator;c.submit({command_id:randomUUID(),text:`${label} 발판을 계속 밟고 있어 줘.`});await until(()=>c.operation?.phase==='holding'||['failed','asking','unknown'].includes(c.task?.state),150000,'holding');assert.equal(c.operation?.phase,'holding',JSON.stringify(c.task));assert.equal(c.operation.action.arguments.until,'cancelled');await pause(1300);assert.equal(c.operation.status,'running');}
async function place(position){return fixture('place_player',{position});}
try{
 const env={...process.env,CAPSTONE_PROCEDURAL_TEST_DIR:directory};delete env.OPENAI_API_KEY;
 child=spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',[
  join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_ProceduralCoop','-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,
  `-abslog=${join(directory,'unreal.log')}`,'-EnablePlugins=PythonScriptPlugin',`-ExecCmds=py '${join(root,'LiveDemo/scripts/procedural-coop-fixture.py').replaceAll('\\','/')}'`],{cwd:root,windowsHide:true,stdio:'ignore',env});
 child.on('exit',()=>{exited=true;});child.on('error',()=>{exited=true;});report.pid=child.pid;
 await until(()=>demo.game.coordinator,180000,'connect');await fixture('isolate_input');
 const c=demo.game.coordinator;c.on('decision_input',v=>report.decisions.push({input:structuredClone(v)}));c.on('decision_response',v=>Object.assign(report.decisions.at(-1),{output:structuredClone(v)}));
 demo.game.transport.on('execution',e=>report.events.push(structuredClone(e)));
 await trial('public scope has no generated wiring',async()=>{const o=await demo.game.transport.observationProvider.getObservation(c.context,{});report.first_observation=o;
   assert.ok(o.known_objects.some(x=>x.label==='A'));assert.ok(!o.known_objects.some(x=>x.label==='D'));assert.equal(o.initial_scene,undefined);assert.ok(!JSON.stringify(o).includes('recipe_variant'));});
 await trial('first AND gate with actual AI approach and interaction',async()=>{
   await request('A 레버를 한 번 조작해 줘.','interact');
   const s=await fixture('inspect'),b=s.devices.find(d=>d.label==='B');await place([b.position[0]-160,b.position[1],100]);
   assert.equal((await fixture('player_use',{label:'B'})).applied,true);
   await until(async()=>(await fixture('inspect')).gates[0].open,5000,'first gate');
   await place([2600,100,100]);await request('내 위치로 와 줘.','move_to');
 });
 await trial('persistent hold and real cancellation release',async()=>{
   await hold();assert.equal((await fixture('inspect')).devices.find(d=>d.label==='D').active,true);
   c.cancel();await until(()=>['cancelled','failed','unknown'].includes(c.task?.state),10000,'cancel');assert.equal(c.task.state,'cancelled',JSON.stringify(c.task));
   assert.equal(c.operation.result.released,true);assert.equal(c.operation.result.stopped,true);
   await until(async()=>!(await fixture('inspect')).gates[1].open,4000,'released gate');
 });
 await trial('far relay and replacement release reunite both partners',async()=>{
   await hold();const e=(await fixture('inspect')).devices.find(d=>d.label==='E');await place([e.position[0]-160,e.position[1],100]);
   assert.equal((await fixture('player_use',{label:'E'})).applied,true);await pause(500);
   await place([4650,100,100]);await request('내 위치로 와 줘.','move_to');
   const s=await fixture('inspect');assert.equal(s.gates[1].latched,true);assert.equal(s.devices.find(d=>d.label==='D').active,false);
   assert.ok(s.npc.position[0]>4000);
 });
 await trial('third room recombination and both-partner finish',async()=>{
   await place([5000,100,100]);await request('내 위치로 와 줘.','move_to');await hold('G');
   const h=(await fixture('inspect')).devices.find(d=>d.label==='H');await place([h.position[0]-160,h.position[1],100]);
   assert.equal((await fixture('player_use',{label:'H'})).applied,true);await pause(500);
   await place([6950,100,100]);assert.equal((await fixture('inspect')).both_finished,false);
   await request('내 위치로 와 줘.','move_to');await until(async()=>(await fixture('inspect')).both_finished,5000,'both finish');
 });
 await trial('runtime new seed and reproducible restart reset the map identity',async item=>{
   let previous=demo.game.coordinator.context.map_instance_id;
   await fixture('travel',{seed:42});await until(()=>demo.game.coordinator&&demo.game.coordinator.context.map_instance_id!==previous,30000,'new map identity');
   await fixture('isolate_input');let s=await fixture('inspect');assert.equal(s.seed,42);assert.ok(s.gates.every(g=>!g.open));assert.equal(s.both_finished,false);
   const layout=s.devices.map(d=>({label:d.label,position:d.position,tags:d.tags}));
   const target=s.devices.find(d=>d.position[0]<1400&&d.tags.includes('Observation.Use.ai'));
   await request(`${target.label} 레버를 한 번 조작해 줘.`,'interact');item.runtime_operation=structuredClone(demo.game.coordinator.operation);
   previous=demo.game.coordinator.context.map_instance_id;await fixture('travel',{seed:42});
   await until(()=>demo.game.coordinator&&demo.game.coordinator.context.map_instance_id!==previous,30000,'restart identity');
   s=await fixture('inspect');assert.equal(s.seed,42);assert.deepEqual(s.devices.map(d=>({label:d.label,position:d.position,tags:d.tags})),layout);
   assert.ok(s.devices.every(d=>!d.active));assert.ok(s.gates.every(g=>!g.open));
 });
 report.ok=true;
}catch(e){report.ok=false;report.error=e.stack;console.log('FAIL',e.message);process.exitCode=1;}
finally{if(child&&!exited){try{await fixture('quit');await pause(500);}catch{}if(!exited)child.kill();}await demo.close();await save();console.log('RESULT',report.ok,directory);}

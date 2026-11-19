// Actual Test1016 observation map, navigation and action model. The follow-up is
// an injected text turn with a simulated voice gate, NOT microphone/Live evidence.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../src/server.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const root=fileURLToPath(new URL('../../',import.meta.url)),out=resolve(arg('output'));await mkdir(out,{recursive:true});
const reaffirm=process.argv.includes('--reaffirm');
const report={at:new Date().toISOString(),evidence:'actual Unreal Test1016 navigation + action model; injected text and voice gate; no Live, microphone, asset save',expectations:{commands:1,target_label:'Lever_01',meaning_calls:1,followup_calls:1,plan_calls:1,arrived:true,reaffirm},events:[],execution:[],requests:[]};
report.sources={};
for(const name of ['src/coordinator/cooperative-controller.mjs','src/coordinator/cooperative-model.mjs','src/coordinator/coordinator.mjs','src/coordinator/dialogue-adapter.mjs','scripts/test-cooperative-pending-engine.mjs'])report.sources[name]=createHash('sha256').update(await readFile(join(root,'LiveDemo',name))).digest('hex');
const events=report.events,model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
let originalStarted,releaseOriginal;const gate=new Promise(r=>releaseOriginal=r);
const actual=model.cooperate.bind(model);let userCalls=0;
model.cooperate=async(i,o)=>{if(i.trigger==='user'&&++userCalls===1){const answer=await actual(i,o);originalStarted=true;await gate;return answer;}return actual(i,o);};
const demo=createDemoServer({port:0,actionModel:model,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_MODEL_TIMEOUT_MS:'90000',COORD_PREFLIGHT_REPLANS:'0'}});
const port=await demo.listen();let child;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,ms=90000){const deadline=Date.now()+ms;while(Date.now()<deadline){if(await f())return;if(child?.exitCode!==null&&child?.exitCode!==undefined)throw Error('engine_exited');await pause(100);}throw Error('test_timeout');}
try{
 const env={...process.env};delete env.OPENAI_API_KEY;
 child=spawn(arg('editor')??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
 [join(root,'CapstoneDesign.uproject'),'/Game/Maps/LV_Test1016','-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',`-GPTLivePort=${port}`,`-abslog=${join(out,'unreal.log')}`],{cwd:root,env,windowsHide:true,stdio:'ignore'});
 child.on('error',error=>report.spawn_error=error.message);
 await until(()=>demo.game.coordinator,180000);const c=demo.game.coordinator;assert.ok(c.cooperation);
 c.on('request_update',e=>report.requests.push(e));demo.game.transport.on('execution',e=>report.execution.push(e));
 await pause(2500);report.before=await c.cooperation.observe();
 const target=report.before.known_objects.find(o=>o.label==='Lever_01');assert.ok(target);report.target=target;
 c.submit({command_id:'move',text:'Lever_01 앞으로 이동해 줘. 조작하지는 마.'});await until(()=>originalStarted);
 c.holdVoiceInput('followup');c.submit({command_id:'info',text:reaffirm?'응, Lever_01 앞으로만 가 줘. 조작은 하지 마.':'그런데 지금 주변에 어떤 장치들이 보여?'});releaseOriginal();
 await until(()=>c.cooperation.provisional);assert.equal(report.execution.length,0);
 c.releaseVoiceInput('followup');
 await until(()=>c.operation?.status==='completed'||c.admission?.state==='failed'||c.task?.state==='failed');
 report.task=c.task;report.operation=c.operation;report.after=await c.cooperation.observe();
 assert.equal(c.operation?.action.target_id,target.id);assert.equal(c.operation?.result?.confirmed,true);assert.equal(c.operation?.result?.arrived,true);
 assert.equal(report.execution.filter(e=>e.status==='accepted').length,1);
 assert.equal(events.filter(e=>e.event==='model.cooperative_request'&&e.data.kind==='cooperative_meaning').length,1);
 assert.equal(events.filter(e=>e.event==='model.cooperative_request'&&e.data.kind==='cooperative_followup').length,1);
 assert.equal(events.filter(e=>e.event==='model.cooperative_request'&&e.data.kind==='cooperative_plan').length,1);
 report.ok=true;
}catch(error){report.ok=false;report.error=error.stack;report.task=demo.game.coordinator?.task;report.pending=demo.game.coordinator?.cooperation?.diagnosticState();}
finally{releaseOriginal();child?.kill();await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));await demo.close();console.log(JSON.stringify({ok:report.ok,error:report.error,report:join(out,'report.json')}));if(!report.ok)process.exitCode=1;}

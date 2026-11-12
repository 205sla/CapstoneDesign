// Real Realtime dialogue + local Qwen selector + Unreal. Typed user inputs; fixture player; real NPC physics.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../src/server.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {NativeRealtimeSession} from '../src/native-realtime-session.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const seed=Number(process.argv[2]), delay=Number(process.argv[3]);
assert.ok(Number.isSafeInteger(seed)&&seed>=0&&Number.isSafeInteger(delay)&&delay>=0);
const output=join(root,'Saved','RoleSeparatedEngine',`${seed}-${delay}-${randomUUID().slice(0,8)}`);
await mkdir(output,{recursive:true});
const report={seed,delay,dialogue:'gpt-realtime',action:'role-action-qwen',input:'typed',player:'fixture',audio_bytes:0,model_calls:[],execution:[],ok:false};
const keyFile=process.argv[4];assert.ok(keyFile,'key file argument required');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let child,exited=false,assignment;
const trace=(name,data)=>report.model_calls.push({name,data,at:Date.now()});
const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'role-action-qwen',reasoningEffort:'none',onDiagnostic:trace});
const demo=createDemoServer({port:0,actionModel:model,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'}});
let voice;
async function until(test,label,timeout=60000){
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){
    if(await test())return;
    if(voice?.error)throw Error(voice.error);
    assert.ok(!exited,'Unreal exited before '+label);
    await sleep(60);
  }
  assert.fail('Timeout: '+label);
}
async function fixture(step,extra={}){
  const id=randomUUID();
  await writeFile(join(output,'command.json'),JSON.stringify({id,step,...extra}));
  let result;
  await until(async()=>{
    try{result=JSON.parse(await readFile(join(output,'result.json'),'utf8'));return result.id===id;}
    catch{return false;}
  },step);
  assert.ok(result.ok,JSON.stringify(result));
  return result;
}
const place=position=>fixture('place_player',{position});
async function use(device){
  await place([device.position[0]-160,device.position[1],100]);
  assert.equal((await fixture('player_use',{label:device.label})).applied,true);
}
try{
  const port=await demo.listen();
  const editor=process.env.CAPSTONE_UNREAL_CMD??'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe';
  child=spawn(editor,[join(root,'CapstoneDesign.uproject'),`/Game/Maps/LV_ProceduralCoop?Seed=${seed}`,
    '-game','-nullrhi','-unattended','-nosound','-nosplash','-GPTLiveCoordinator','-GPTLiveNoVoice',
    `-GPTLivePort=${port}`,`-abslog=${join(output,'unreal.log')}`,'-EnablePlugins=PythonScriptPlugin',
    `-ExecCmds=py '${join(root,'LiveDemo/scripts/procedural-coop-fixture.py').replaceAll('\\','/')}'`],
    {cwd:root,env:{...process.env,CAPSTONE_PROCEDURAL_TEST_DIR:output},windowsHide:true,stdio:'ignore'});
  child.on('exit',()=>exited=true);
  child.on('error',()=>exited=true);
  await until(()=>demo.game.coordinator,'bridge',120000);
  const c=demo.game.coordinator;
  voice=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>{if(e.type==='audio.output')report.audio_bytes+=Buffer.from(e.audio,'base64').length;else trace('voice',e);},
    dialogueFactory:options=>new RealtimeRoleDialogue({...options,coordinator:c,diagnose:trace})});
  await voice.create((await readFile(keyFile,'utf8')).trim());
  const say=text=>voice.executor.submitText({command_id:randomUUID(),text});
  demo.game.transport.on('execution',event=>report.execution.push(event));
  await fixture('isolate_input');
  assert.equal((await fixture('inspect')).seed,seed);
  const first=(await c.observe()).known_objects.filter(o=>o.visibility==='visible'&&o.state.kind==='lever');
  const ai=first.find(o=>o.state.interaction_actor==='ai'), human=first.find(o=>o.state.interaction_actor==='player');
  assignment={action:'interact',target:ai.id};
  say(delay?`${ai.label} 레버는 네가 한 번 작동시켜 줘.`:`${ai.label} 레버를 조작해 줘.`);
  await until(()=>c.operation?.result?.interaction_applied,'first lever');
  await use(human);
  await until(async()=>(await fixture('inspect')).gates[0].open,'first gate');
  await place([2600,100,100]);
  const player=(await c.observe()).known_objects.find(o=>o.state.role==='player');
  assignment={action:'move_to',target:player.id};
  say(delay?'이제 내가 있는 자리로 합류해 줘.':'내 쪽으로 와.');
  await until(()=>c.operation?.action.action==='move_to'&&c.operation?.result?.arrived,'second room');
  await until(()=>!voice.executor.activeResponse&&!voice.executor.factsPending,'first arrival audio');

  const objects=(await c.observe()).known_objects.filter(o=>o.visibility==='visible');
  const plate=objects.find(o=>o.state.kind==='plate'&&o.state.interaction_actor==='ai');
  report.public_objects=objects;
  const gate=objects.find(o=>o.state.kind==='door'&&Object.entries(o.state).some(([key,value])=>/permanent/i.test(key)&&[false,'False'].includes(value)));
  assert.ok(gate,'an unlatched door is publicly observed');
  const condition=Object.keys(gate.state).find(key=>/permanent/i.test(key));
  assignment={action:'hold_plate',target:plate.id,gate:gate.id,condition,player:player.id};
  report.assignment=assignment;
  const inspection=await fixture('inspect');
  const relay=inspection.devices.find(d=>d.position[0]>3700&&d.position[0]<4800&&d.tags.includes('Observation.Use.player'));
  assert.ok(relay);
  say(delay?`내가 ${relay.label} 쪽을 맡을게. ${plate.label} 발판을 지켜 주고, 문이 영구 해제된 걸 보면 내 쪽으로 와.`:
    `${plate.label} 위에서 기다려 줘. 문이 영구적으로 열리면 내려와서 나랑 만나자.`);
  await until(()=>c.operation?.phase==='holding','physical contact');
  const holdId=c.operation.operation_id;
  assert.equal(c.cooperation.memory.agreement.reactive_hold,true);
  assert.ok(c.cooperation.memory.agreement.hold_purpose,'purpose is retained by the two-model path');
  const moveCount=report.execution.filter(e=>e.status==='accepted').length;
  const before=await fixture('inspect');
  assert.deepEqual(before.gates[1],{open:true,latched:false});
  if(delay){
    say('지금 뭐가 보여?');
    await until(()=>c.admission?.state==='unchanged'&&!c.cooperation.busy,'information turn');
    await sleep(delay);
  }
  const stillHolding=await fixture('inspect');
  assert.equal(c.operation.operation_id,holdId);
  assert.equal(stillHolding.devices.find(d=>d.label===plate.label).active,true);
  assert.deepEqual(stillHolding.gates[1],{open:true,latched:false});
  await use(relay);
  await until(()=>c.operation?.operation_id!==holdId&&c.operation?.action.action==='move_to'&&c.operation?.result?.arrived,'rejoin');
  const release=c.results.find(result=>result.operation_id===holdId);
  assert.equal(release.result.stopped,true);
  assert.equal(release.result.released,true);
  const after=await fixture('inspect');
  assert.deepEqual(after.gates[1],{open:true,latched:true});
  assert.equal(after.devices.find(d=>d.label===plate.label).active,false);
  assert.equal(report.execution.filter(e=>e.status==='accepted').length,moveCount+1);
  assert.ok(!report.model_calls.some(e=>e.name==='model.cooperative_request'&&!['role_candidate_scores','hold_purpose_review'].includes(e.data.kind)),'same action AI reviews purpose and scores candidates');
  await until(()=>!voice.executor.activeResponse&&!voice.executor.factsPending,'completion audio');
  Object.assign(report,{before,stillHolding,after,release,ok:true});
}catch(error){
  report.error=error.stack;
  process.exitCode=1;
}finally{
  if(child&&!exited){try{await fixture('quit');}catch{}if(!exited)child.kill();}
  await voice?.close();
  await demo.close();
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(output);
}

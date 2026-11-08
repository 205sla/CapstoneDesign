// Real Unreal bridge and coordinator, with fixed language decisions at the HTTP boundary.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDemoServer} from '../src/server.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const seed=Number(process.argv[2]), delay=Number(process.argv[3]);
assert.ok(Number.isSafeInteger(seed)&&seed>=0&&Number.isSafeInteger(delay)&&delay>=0);
const output=join(root,'Saved','ReactiveHold',`${seed}-${delay}-${randomUUID().slice(0,8)}`);
await mkdir(output,{recursive:true});
const report={seed,delay,model_calls:[],execution:[],ok:false};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let child,exited=false,assignment;
const model=new ChatActionModel({url:'http://localhost/fixture',model:'fixed-test-responses',fetchImpl:async(_url,options)=>{
  const request=JSON.parse(options.body), kind=request.response_format.json_schema.name;
  const input=JSON.parse(request.messages[1].content);
  report.model_calls.push(kind);
  let answer;
  if(kind==='cooperative_meaning'){
    const turn=input.current_utterances.at(-1);
    const information=turn.text.endsWith('?');
    answer={intent:information?'keep':'request',basis:information?'information':'direct',meaning:turn.text,
      timing:information?'none':'now',question:'',evidence_ids:[turn.utterance_id],next_step:null};
    const fields=request.response_format.json_schema.schema.properties;
    if(fields.hold_transition)answer.hold_transition='retain';
    if(fields.proposal_source)answer.proposal_source=null;
  }else if(kind==='cooperative_plan'&&assignment.action==='hold_plate'){
    const release=input.condition_catalog.find(p=>p.condition.target_id===assignment.gate&&
      p.condition.key===assignment.condition&&p.condition.equals===true);
    assert.ok(release,'agreed release condition is public');
    answer={hold_role:{plate_id:assignment.target,activation:'immediate',release_on:[release.id],join_player_id:assignment.player}};
  }else if(kind==='cooperative_plan'){
    answer={plan:{goal:input.meaning,steps:[{actor:'ai',action:assignment.action,target_id:assignment.target,activation:'immediate'}]},next_step:'s1'};
  }else assert.fail(`Unexpected model request: ${kind}`);
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(answer)}}]}));
}});
const demo=createDemoServer({port:0,actionModel:model,env:{COORDINATOR_MODE:'unreal',COORD_COOPERATIVE_PLAY:'1'}});
async function until(test,label,timeout=25000){
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){
    if(await test())return;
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
  const say=text=>c.submit({command_id:randomUUID(),text});
  demo.game.transport.on('execution',event=>report.execution.push(event));
  await fixture('isolate_input');
  assert.equal((await fixture('inspect')).seed,seed);
  const first=(await c.observe()).known_objects.filter(o=>o.visibility==='visible'&&o.state.kind==='lever');
  const ai=first.find(o=>o.state.interaction_actor==='ai'), human=first.find(o=>o.state.interaction_actor==='player');
  assignment={action:'interact',target:ai.id};
  say(`${ai.label} 레버를 조작해 줘.`);
  await until(()=>c.operation?.result?.interaction_applied,'first lever');
  await use(human);
  await until(async()=>(await fixture('inspect')).gates[0].open,'first gate');
  await place([2600,100,100]);
  const player=(await c.observe()).known_objects.find(o=>o.state.role==='player');
  assignment={action:'move_to',target:player.id};
  say('내 쪽으로 와.');
  await until(()=>c.operation?.action.action==='move_to'&&c.operation?.result?.arrived,'second room');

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
  const moveCount=report.execution.filter(e=>e.status==='accepted').length;
  const before=await fixture('inspect');
  assert.deepEqual(before.gates[1],{open:true,latched:false});
  if(delay){
    say('지금 뭐가 보여?');
    await until(()=>report.model_calls.at(-1)==='cooperative_meaning'&&!c.cooperation.busy,'information turn');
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
  assert.ok(!report.model_calls.includes('cooperative_decision'),'world continuation needs no model plan');
  Object.assign(report,{before,stillHolding,after,release,ok:true});
}catch(error){
  report.error=error.stack;
  throw error;
}finally{
  if(child&&!exited){try{await fixture('quit');}catch{}if(!exited)child.kill();}
  await demo.close();
  await writeFile(join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(output);
}

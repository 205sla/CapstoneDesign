// Real Realtime dialogue. --fixture-selector explicitly isolates dialogue from
// the local model; its results must never be reported as a two-model engine test.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {NativeRealtimeSession} from '../src/native-realtime-session.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const fixtureSelector=process.argv.includes('--fixture-selector');
const keyFile=process.argv.find(a=>a.startsWith('--key-file='))?.slice(11);assert.ok(keyFile,'--key-file required');
const speechFile=process.argv.find(a=>a.startsWith('--speech-file='))?.slice(14);
const output=new URL(`../../Saved/RoleSeparated/${Date.now()}/`,import.meta.url);await mkdir(output,{recursive:true});
const report={dialogue:'gpt-realtime',action:fixtureSelector?'FIXTURE':'local role-action-qwen',world:'MOCK',input:speechFile?'synthetic speech then typed question':'typed',checks:[],events:[],audio_bytes:0,ok:false};
const record=(name,data)=>report.events.push({at:Date.now(),name,data});
const model=fixtureSelector?{cooperate(){throw Error('unexpected semantic call');},scoreRoleCandidates:async input=>{
 record('fixture.scores',input);return {scores:input.candidates.map(c=>({candidate_id:c.candidate_id,suitable:true,suitability:90}))};
}}:new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'role-action-qwen',reasoningEffort:'none',onDiagnostic:record});
const world=new MockWorld(),identity={session_id:'role-real-dialogue',map_instance_id:'synthetic-room',observer_id:'agent'};
let latched=false;
const observe=async()=>{
 const o=mockObservation(identity);o.known_objects[0].label='노란 발판';o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
 o.known_objects[1].label='통로 문';o.known_objects[1].state={open:!!c.operation,permanently_unlocked:latched};
 o.known_objects.push({...structuredClone(o.known_objects[0]),id:'teammate',label:'플레이어',kind:'character',state:{role:'player',kind:'character'}});
 o.available_actions[0].arguments={until:'cancelled'};o.available_actions[0].depends_on=['fixture_plate'];
 o.available_actions[1].target_id='teammate';o.available_actions[1].depends_on=['teammate'];
 o.execution_idle=!c.operation||['completed','cancelled','failed'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];return o;
};
const c=new Coordinator({context:identity,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,
 config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'}),onDiagnostic:record});
world.cancel=async cmd=>{world.cancellations.push(cmd);world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'mock release'});};
const session=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>{
 if(e.type==='audio.output')report.audio_bytes+=Buffer.from(e.audio,'base64').length;else record('voice',e);
},dialogueFactory:options=>new RealtimeRoleDialogue({...options,coordinator:c,diagnose:record})});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const deadline=Date.now()+45000;while(Date.now()<deadline){if(fn())return;if(session.error)throw Error(session.error);await pause(80);}throw Error(`timeout:${label}`);}
try{
 await session.create((await readFile(keyFile,'utf8')).trim());
 const say=text=>session.executor.submitText({command_id:randomUUID(),text});
 if(speechFile){
   const wav=await readFile(speechFile);assert.equal(wav.toString('ascii',0,4),'RIFF');let pcm,format;
   for(let offset=12;offset+8<=wav.length;){const tag=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4);
     if(tag==='fmt ')format=wav.subarray(offset+8,offset+8+size);if(tag==='data')pcm=wav.subarray(offset+8,offset+8+size);offset+=8+size+(size%2);}
   assert.ok(pcm&&format);assert.equal(format.readUInt16LE(0),1);assert.equal(format.readUInt16LE(2),1);assert.equal(format.readUInt32LE(4),24000);assert.equal(format.readUInt16LE(14),16);
   const audio=Buffer.concat([Buffer.alloc(24000),pcm,Buffer.alloc(48000)]);
   for(let offset=0;offset<audio.length;offset+=4800){session.appendAudio(audio.subarray(offset,offset+4800).toString('base64'));await pause(100);}
 }else say('노란 발판을 계속 밟아 줘. 통로 문이 영구적으로 해제되면 내려와서 나한테 와.');
 await until(()=>world.executions.length===1,'hold selection');assert.equal(world.command.action.action,'hold_plate');
 assert.equal(c.cooperation.memory.agreement.steps[0].until[0].key,'permanently_unlocked');
 report.checks.push('dialogue_role_and_release_condition');world.advance('holding');
 await until(()=>!session.executor.activeResponse,'spoken acknowledgement');
 say('지금 문이 열려 있는 거야?');
 await until(()=>c.admission?.state==='unchanged','information');assert.equal(world.cancellations.length,0);report.checks.push('information_preserves_hold');
 latched=true;c.cooperation.changed();await until(()=>world.executions.length===2,'autonomous reunion');
 assert.equal(world.command.action.target_id,'teammate');assert.equal(world.cancellations.length,1);report.checks.push('mock_release_then_autonomous_join');
 world.report('completed',null,{confirmed:true,arrived:true,detail:'mock arrival'});
 await until(()=>!session.executor.activeResponse&&!session.executor.factsPending,'completion speech');
 assert.ok(report.audio_bytes>0);report.checks.push('generated_audio_received');
 if(process.argv.includes('--contrasts')){
   const cases=[['수고했어.','keep'],['다시 발판을 밟지는 마. 지금은 그대로 있어.','keep'],['문이 왜 열렸는지 설명해 줄 수 있어?','keep'],['그 역할은 취소해.','cancel']];
   report.contrasts=[];
   for(const [text,expected] of cases){
     await until(()=>!session.executor.activeResponse&&!session.executor.factsPending,'contrast idle');
     const start=report.events.length,count=world.executions.length;const submitted=say(text);
     await until(()=>report.events.slice(start).some(e=>e.name==='dialogue.structured_intent'&&e.data.turn_id===submitted.turn_id),'contrast intent');
     const actual=report.events.slice(start).find(e=>e.name==='dialogue.structured_intent'&&e.data.turn_id===submitted.turn_id).data.role.intent;
     await until(()=>!c.cooperation.busy&&!session.executor.activeResponse,'contrast settled');
     report.contrasts.push({text,expected,actual,executions_before:count,executions_after:world.executions.length});
     assert.equal(actual,expected);assert.equal(world.executions.length,count);
   }
   report.checks.push('four_unused_dialogue_contrasts');
 }
 report.ok=true;
}catch(error){report.error=error.message;process.exitCode=1;}
finally{await session.close();c.close();await writeFile(new URL('report.json',output),JSON.stringify(report,null,2));console.log(JSON.stringify({output:output.pathname,ok:report.ok,error:report.error,checks:report.checks}));}

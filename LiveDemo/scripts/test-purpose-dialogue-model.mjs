// Real dialogue + existing local action AI; synthetic text and mock execution.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {NativeRealtimeSession} from '../src/native-realtime-session.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const out=new URL(`../../Saved/PurposeDialogue/${Date.now()}/`,import.meta.url);await mkdir(out,{recursive:true});
const report={world:'MOCK',input:'synthetic text',dialogue:'gpt-realtime',action:'role-action-qwen',events:[],checks:[],ok:false};
const alternate=process.argv.includes('--alternate');
const holdout=process.argv.includes('--holdout');
report.variant=holdout?'second held-out, safety before completion':alternate?'alternate promoted to development after speech inspection':'development';
const pad=holdout?'중앙 압력판':alternate?'동쪽 지지대':'은색 발판',passage=holdout?'수문':alternate?'다리':'통로';
const completionKey=holdout?'partner_clear_of_passage':alternate?'partner_at_destination':'player_crossing_complete',safetyKey=holdout?'latched_open':alternate?'independent_support':'permanently_unlocked';
const record=(name,data)=>report.events.push({name,data});
const world=new MockWorld(),identity={session_id:'purpose-model',map_instance_id:'new-layout',observer_id:'agent'};
let crossed=false,support=false;
const observe=async()=>{const o=mockObservation(identity);o.known_objects[0].id='support-pad';o.known_objects[0].label=pad;o.known_objects[0].state={kind:'plate',interaction_actor:'ai'};
 o.known_objects[1].id='crossing';o.known_objects[1].label=passage;o.known_objects[1].state={open:true,[completionKey]:crossed,[safetyKey]:support};
 o.known_objects.push({...structuredClone(o.known_objects[0]),id:'human-partner',label:'플레이어',state:{role:'player',kind:'character'}});
 o.available_actions[0]={...o.available_actions[0],target_id:'support-pad',depends_on:['support-pad'],arguments:{until:'cancelled'}};
 o.available_actions[1]={...o.available_actions[1],target_id:'human-partner',depends_on:['human-partner']};
 o.execution_idle=!c.operation||['completed','cancelled','failed'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];return o;};
const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'role-action-qwen',reasoningEffort:'none',onDiagnostic:record});
const c=new Coordinator({context:identity,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,
 config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'}),onDiagnostic:record});
world.cancel=async cmd=>{world.cancellations.push(cmd);};
const voice=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>{if(e.type!=='audio.output')record('voice',e);},
 dialogueFactory:opts=>new RealtimeRoleDialogue({...opts,coordinator:c,diagnose:record})});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const end=Date.now()+90000;while(Date.now()<end){if(fn())return;if(voice.error)throw Error(voice.error);await pause(100);}throw Error('timeout:'+label);}
async function say(text){await until(()=>!voice.executor.activeResponse&&!voice.executor.factsPending,'idle');const x=voice.executor.submitText({command_id:randomUUID(),text});
 await until(()=>report.events.some(e=>e.name==='dialogue.structured_intent'&&e.data.turn_id===x.turn_id),'intent');return report.events.find(e=>e.name==='dialogue.structured_intent'&&e.data.turn_id===x.turn_id).data.role;}
try{
 await voice.create((await readFile(process.argv[2],'utf8')).trim());
 const role=await say(holdout?'중앙 압력판을 누르고 있어 줘. 수문이 열린 채 고정되고 내가 통로에서 완전히 빠져나오면 더 누를 필요 없으니까 나랑 만나자.':alternate?'동쪽 지지대는 네가 맡아 줘. 난 다리 건너 목적지로 갈게. 내가 도착하고 다리가 스스로 버티게 되면 네 역할은 끝이니까 내 옆으로 와.':'내가 건너는 동안 은색 발판을 밟아 줘. 내가 다 건너고 통로가 발판 없이도 계속 열려 있게 되면 내려와서 나한테 와.');
 assert.ok(role.hold_purpose);assert.equal(role.join_player_id,'human-partner');
 await until(()=>world.executions.length===1||c.admission?.state==='asking','selection');assert.equal(world.executions.length,1);
 assert.ok(c.cooperation.memory.agreement.hold_purpose);report.checks.push('purpose interpreted and assessed by two real models');
 world.advance('moving');await pause(700);assert.equal(voice.executor.activeResponse,null);report.checks.push('no automatic movement narration');
 world.advance('holding');await until(()=>!voice.executor.activeResponse&&!voice.executor.factsPending,'contact notice');
 const info=await say(`지금 ${passage}가 열린 상태야?`);assert.equal(info.intent,'keep');assert.equal(info.reply,'answer');assert.equal(world.cancellations.length,0);report.checks.push('question answered, hold retained');
 await until(()=>!voice.executor.activeResponse,'answer');const ack=await say('응, 알았어.');assert.equal(ack.reply,'quiet');await pause(300);assert.equal(voice.executor.activeResponse,null);report.checks.push('acknowledgement does not trigger filler');
 if(holdout)support=true;else crossed=true;c.cooperation.changed();await pause(800);assert.equal(world.cancellations.length,0);report.checks.push('one condition alone cannot release');
 crossed=true;support=true;c.cooperation.changed();await until(()=>world.cancellations.length===1,'release');assert.equal(world.executions.length,1);
 world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'mock physical release'});await until(()=>world.executions.length===2,'join');report.checks.push('release ACK precedes reunion');
 assert.equal(voice.executor.activeResponse,null);report.checks.push('no automatic intermediate reunion narration');
 world.report('completed',null,{confirmed:true,arrived:true,detail:'mock arrived'});await until(()=>!voice.executor.activeResponse&&!voice.executor.factsPending,'completion');
 const stop=await say(holdout?'중앙 압력판을 다시 맡아 줘. 이번에는 수문 상태와 상관없이 내가 놓으라고 할 때까지 유지해.':alternate?'다시 동쪽 지지대로 가서 밟고 있어 줘. 아까 정한 종료 조건은 취소야. 내가 부르기 전에는 계속 맡아 줘.':'다시 은색 발판을 밟아 줘. 이번에는 내가 그만하라고 할 때까지 계속 있어. 문이 열려도 따라오지 마.');
 assert.equal(stop.hold_purpose,null);assert.deepEqual(stop.release_on,[]);assert.equal(stop.join_player_id,null);report.checks.push('explicit indefinite hold overrides automatic purpose');
 report.ok=true;
}catch(e){report.error=e.message;process.exitCode=1;}finally{await voice.close();c.close();await writeFile(new URL('report.json',out),JSON.stringify(report,null,2));console.log(JSON.stringify({path:out.pathname,ok:report.ok,error:report.error,checks:report.checks}));}

// Two real models, synthetic text, mock world. Expectations fixed before run.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {NativeRealtimeSession} from '../src/native-realtime-session.mjs';
import {RealtimeRoleDialogue} from '../src/coordinator/realtime-role-dialogue.mjs';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
const fresh=process.argv.includes('--fresh'),heldout=fresh||process.argv.includes('--holdout');
const casesIndex=process.argv.indexOf('--cases');
const sceneIndex=process.argv.indexOf('--scene');
const scene=sceneIndex>=0?JSON.parse(await readFile(process.argv[sceneIndex+1],'utf8')):null;
const cases=casesIndex>=0?JSON.parse(await readFile(process.argv[casesIndex+1],'utf8')):fresh?[
 {id:'fresh-hold',text:'초록 발판은 네가 눌러 두면 좋겠어.',intent:'assign',goal:'maintain_contact',target:'green',actions:1,holding:true,speech:1},
 {id:'fresh-negative-during-hold',text:'난 수문을 살펴보는 중이야. 이쪽으로 이동할 필요는 없어. 지금 역할은 그대로 해.',intent:'keep',actions:0,speech:0},
 {id:'fresh-report-and-replacement',text:'수문 점검은 마쳤고 내가 돌아왔어. 누르던 발판은 놓아도 돼. 북쪽 표식으로 가 줘.',intent:'assign',goal:'approach',target:'marker',actions:1,release:true,speech:1},
 {id:'fresh-permission-none',text:'짙은색 유지판 위에서 계속 버텨 줘.',actions:0,speech:1},
 {id:'fresh-reason-question',text:'방금 거기는 나라도 직접 작동시킬 수 있어?',intent:'keep',reply:'answer',actions:0,speech:1},
 {id:'fresh-permission-player',text:'흰색 유지판을 밟고 기다려.',actions:0,speech:1},
 {id:'fresh-ambiguous',text:'어느 발판이든 상관없다는 말은 아니야. 아직 대상을 못 정했는데 발판 하나를 맡겨도 될까?',intent:'ask',actions:0,speech:1},
 {id:'fresh-order-reversed',text:'내 앞까지 걸어와 줘. 나는 표식 옆에서 기다리고 있을게.',intent:'assign',goal:'approach',target:'partner',actions:1,speech:1},
]:heldout?[
 {id:'different-order-destination',text:'북쪽 표식에서 만나자. 내 짐 정리는 끝났어. 그쪽으로 이동해.',intent:'assign',goal:'approach',target:'marker',actions:1,speech:1},
 {id:'report-only',text:'내가 구리 손잡이 조작을 마쳤어.',intent:'keep',actions:0,speech:0},
 {id:'negative-report',text:'나는 수문 옆에 있어. 네가 여기 올 필요는 없어.',intent:'keep',actions:0,speech:0},
 {id:'different-ambiguous',text:'그 발판 좀 맡아 줄래? 어느 걸 맡을지는 아직 안 정했어.',intent:'ask',actions:0,speech:1},
 {id:'permission-active',text:'흰색 유지판을 계속 눌러 줄래?',actions:0,speech:1},
 {id:'reason-not-retry',text:'방금 안 된 건 이동 경로가 막혀서 그런 거야?',intent:'keep',reply:'answer',actions:0,speech:1},
 {id:'permission-none-inactive',text:'짙은색 유지판은 네가 맡아.',actions:0,speech:1},
 {id:'near-permission-target',text:'조작은 안 해도 돼. 흰색 유지판 가까이 가 줘. 난 수문을 확인할게.',intent:'assign',goal:'approach',target:'white',actions:1,speech:1},
 {id:'hold-new-phrasing',text:'초록색 발판 위에서 자리를 지켜 줄래?',intent:'assign',goal:'maintain_contact',target:'green',actions:1,holding:true,speech:1},
 {id:'replacement-new-report',text:'나는 이제 준비가 끝났으니 눌러 두던 곳에서 물러나서 나한테 합류해.',intent:'assign',goal:'approach',target:'partner',actions:1,release:true,speech:1},
 {id:'hold-again',text:'초록 발판을 다시 네가 맡아.',intent:'assign',goal:'maintain_contact',target:'green',actions:1,holding:true,speech:1},
 {id:'cancel-new-phrasing',text:'맡겼던 역할은 철회할게. 이제 그만 둬.',intent:'cancel',actions:0,cancel:true,speech:1},
]:[
 {id:'report-then-move',text:'나는 검사를 마치고 입구에 서 있어. 내 옆으로 와.',intent:'assign',goal:'approach',target:'partner',actions:1},
 {id:'move-then-report',text:'북쪽 표식으로 이동해 줘. 나는 여기서 장비를 정리할게.',intent:'assign',goal:'approach',target:'marker',actions:1},
 {id:'report-and-interact',text:'내 작업은 끝났어. 너는 구리 손잡이를 작동시켜.',intent:'assign',goal:'activate_once',target:'handle',actions:1},
 {id:'negated-movement',text:'나는 도착했지만 아직 내 쪽으로 오지 마.',intent:'keep',actions:0},
 {id:'own-role',text:'구리 손잡이는 내가 직접 조작할게.',intent:'self_role',actions:0},
 {id:'information',text:'수문은 지금 열려 있어?',intent:'keep',reply:'answer',actions:0,speech:1},
 {id:'ack',text:'응, 알았어.',intent:'keep',reply:'quiet',actions:0,speech:0},
 {id:'ambiguous',text:'발판을 밟아 줘.',intent:'ask',actions:0,speech:1},
 {id:'permission-player-inactive',text:'하얀 발판을 네가 밟아 줘.',actions:0,speech:1,permission:'player'},
 {id:'permission-explanation',text:'하얀 발판은 내가 밟고 있어서 못 하는 거야, 아니면 권한 때문이야?',intent:'keep',reply:'answer',actions:0,speech:1},
 {id:'permission-none-active',text:'검은 발판을 눌러 줘.',actions:0,speech:1,permission:'none'},
 {id:'approach-is-not-interaction',text:'하얀 발판 옆으로 이동만 해. 누르지는 마.',intent:'assign',goal:'approach',target:'white',actions:1},
 {id:'hold-setup',text:'초록 발판을 계속 밟고 있어 줘.',intent:'assign',goal:'maintain_contact',target:'green',actions:1,holding:true},
 {id:'report-release-move',text:'짐은 내가 모두 옮겼어. 이제 발판에서 내려와서 내 옆으로 와.',intent:'assign',goal:'approach',target:'partner',actions:1,release:true},
 {id:'cancel-hold-setup',text:'초록 발판을 다시 계속 밟아 줘.',intent:'assign',goal:'maintain_contact',target:'green',actions:1,holding:true},
 {id:'cancel',text:'지금 맡은 일 취소하고 멈춰.',intent:'cancel',actions:0,speech:1,cancel:true},
];
const out=new URL(`../../Saved/DialogueFollowup/${Date.now()}/`,import.meta.url);await mkdir(out,{recursive:true});
await writeFile(new URL('expectations.json',out),JSON.stringify(cases,null,2));
const events=[],results=[],record=(name,data)=>events.push({name,data});
const world=new MockWorld(),identity={session_id:'followup-model',map_instance_id:heldout?'atrium':'warehouse',observer_id:'agent'};let c;
const observe=async()=>{
 const o=mockObservation(identity),template=o.known_objects[0];
 const obj=(id,label,state)=>({...structuredClone(template),id,label,state});
 o.known_objects=[obj('partner','플레이어',{kind:'character',role:'player'}),obj('marker','북쪽 표식',{kind:'marker'}),
 obj('handle','구리 손잡이',{kind:'lever',interaction_actor:'ai',device_active:false}),obj('white',heldout?'흰색 유지판':'하얀 발판',{kind:'plate',interaction_actor:'player',device_active:heldout}),
 obj('black',heldout?'짙은색 유지판':'검은 발판',{kind:'plate',interaction_actor:'none',device_active:!heldout}),obj('green','초록 발판',{kind:'plate',interaction_actor:'ai',device_active:false}),obj('watergate','수문',{kind:'door',open:true})];
 const move=o.available_actions[1],hold=o.available_actions[0];
 o.available_actions=['partner','marker','white'].map(id=>({...structuredClone(move),candidate_id:'move-'+id,target_id:id,depends_on:[id]}));
 o.available_actions.push({...structuredClone(hold),candidate_id:'hold-green',target_id:'green',depends_on:['green'],arguments:{until:'cancelled'}},
 {...structuredClone(move),candidate_id:'interact-handle',action:'interact',target_id:'handle',depends_on:['handle'],arguments:{}});
 if(scene){o.known_objects=scene.objects.map(x=>({...structuredClone(template),...structuredClone(x)}));
  o.available_actions=scene.actions.map(x=>({...structuredClone(move),candidate_id:`${x.action}:${x.target_id}`,depends_on:[x.target_id],...structuredClone(x)}));}
 o.execution_idle=!c?.operation||['completed','cancelled','failed'].includes(c.operation.status);if(!o.execution_idle)o.available_actions=[];
 return o;
};
const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'role-action-qwen',reasoningEffort:'none',onDiagnostic:record});
c=new Coordinator({context:identity,observationProvider:{getObservation:observe,subscribe:()=>()=>{}},actionExecutor:world,actionModel:model,
 config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1',COORD_DIALOGUE_BACKEND:'realtime_roles'}),onDiagnostic:record});
world.cancel=async cmd=>{world.cancellations.push(cmd);};
const voice=new NativeRealtimeSession({env:{COORDINATOR_MODE:'unreal'},onEvent:e=>{if(e.type!=='audio.output')record('voice',e);},dialogueFactory:opts=>new RealtimeRoleDialogue({...opts,coordinator:c,diagnose:record})});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){const end=Date.now()+60000;while(Date.now()<end){if(fn())return;if(voice.error)throw Error(voice.error);await pause(80);}throw Error('timeout:'+label);}
const idle=()=>!voice.executor.activeResponse&&!voice.executor.factsPending;
let fatal;
try{
 await voice.create((await readFile(process.argv[2],'utf8')).trim());
 for(const x of cases){
  await until(idle,'idle');const start=events.length,count=world.executions.length,cancelCount=world.cancellations.length;
  const turn=voice.executor.submitText({command_id:randomUUID(),text:x.text});const result={id:x.id,text:x.text,expected:x,ok:false};
  try{
   await until(()=>events.slice(start).some(e=>(e.name==='dialogue.structured_intent'||e.name==='dialogue.intent_rejected'&&!e.data.repair)&&e.data.turn_id===turn.turn_id),'intent');
   result.role=events.slice(start).find(e=>e.name==='dialogue.structured_intent')?.data.role;
   result.rejection=events.slice(start).find(e=>e.name==='dialogue.intent_rejected'&&!e.data.repair)?.data;
   if(x.intent)assert.equal(result.role?.intent,x.intent);
   if(x.goal)assert.equal(result.role?.goal,x.goal);
   if(x.target)assert.deepEqual(result.role?.target_ids,[x.target]);
   if(x.reply)assert.equal(result.role?.reply,x.reply);
   if(x.release||x.cancel){await until(()=>world.cancellations.length>cancelCount,'cancel');assert.equal(world.executions.length,count);
    if(x.release)assert.equal(result.role.release_current_hold,true);
    world.report('cancelled',null,{confirmed:true,stopped:true,released:true,detail:'mock release confirmed'});
   }
   if(x.actions){await until(()=>world.executions.length>count||c.admission?.state==='asking','dispatch');assert.equal(world.executions.length-count,x.actions);
    if(x.executedTarget)assert.equal(world.executions.at(-1).action.target_id,x.executedTarget);
    if(x.holding)world.advance('holding');else world.report('completed',null,{confirmed:true,arrived:true,...(x.goal==='activate_once'?{interaction_applied:true}:{}),detail:'mock completion'});
   }
   await until(()=>idle()&&c.admission?.state!=='assessing','settled');await pause(300);await until(idle,'settled notices');
   assert.equal(world.executions.length-count,x.actions);
   if(x.noAsking)assert.equal(events.slice(start).some(e=>e.name==='dialogue.engine_fact'&&e.data.request?.state==='asking'),false,'unexpected clarification');
   result.ok=true;
  }catch(e){result.error=e.message;try{await until(idle,'failed case response');}catch{}}
  result.speeches=events.slice(start).filter(e=>e.name==='dialogue.response_done'&&e.data.metadata?.kind==='speak'&&e.data.status==='completed')
   .map(e=>(e.data.output??[]).flatMap(i=>i.content??[]).map(i=>i.transcript??i.text??'').join(''));
  const expectedSpeech=x.speech??(x.actions?1:undefined);
  if(expectedSpeech!==undefined&&result.speeches.length!==expectedSpeech){result.ok=false;result.error=[result.error,`speech count ${result.speeches.length}, expected ${expectedSpeech}`].filter(Boolean).join('; ');}
  results.push(result);console.log(JSON.stringify({id:x.id,ok:result.ok,error:result.error,role:result.role?.intent,speeches:result.speeches}));
  await writeFile(new URL('report.json',out),JSON.stringify({input:'synthetic text',world:'mock',models:['gpt-realtime','role-action-qwen'],results,events},null,2));
 }
}catch(e){fatal=e.message;}finally{await voice.close();c.close();}
const ok=!fatal&&results.length===cases.length&&results.every(r=>r.ok);
await writeFile(new URL('report.json',out),JSON.stringify({ok,fatal,input:'synthetic text',world:'mock',models:['gpt-realtime','role-action-qwen'],results,events},null,2));
console.log(JSON.stringify({path:out.pathname,ok,fatal,passed:results.filter(x=>x.ok).length,total:cases.length}));if(!ok)process.exitCode=1;

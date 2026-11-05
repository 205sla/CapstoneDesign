// Pre-registered held-out language/evidence cases. Actual selected action model;
// authored public state, not Unreal movement or human-experience evidence.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3),file=resolve(arg('output'));
await mkdir(dirname(file),{recursive:true});
const events=[],model=await referenceModel({configFile:arg('config'),local:process.argv.includes('--local'),localModel:arg('model'),localUrl:arg('model-url'),localReasoningEffort:arg('reasoning'),keyFile:arg('key-file'),model:arg('model'),reasoningEffort:arg('reasoning'),...(arg('timeout-ms')?{timeoutMs:Number(arg('timeout-ms'))}:{}),onDiagnostic:(event,data)=>events.push({event,data})});
const objects=[['overlook','해안 조망대','waypoint','none'],['adjuster','창고 조절기','lever','ai'],['exit','동쪽 출구','waypoint','none'],['support','받침 발판','plate','ai'],['human','친구','player','none']]
 .map(([id,label,kind,actor],n)=>({id,label,kind,position:[n*200,0,90],state:{kind,interaction_actor:actor,...(kind==='player'?{role:'player'}:{})}}));
const turn=(id,speaker,text,order)=>({utterance_id:id,speaker,text,order});
function input(user,assistant=[],dialogue=[]){return {trigger:assistant.length?'assistant':'user',identity:{session_id:'heldout',map_instance_id:'harbor',observer_id:'companion'},
 ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:user,assistant_turns:assistant,dialogue,
 observation:{execution_idle:true,objects:structuredClone(objects),affordances:objects.map(o=>({action:'move_to',target_id:o.id,arguments:{}}))},current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};}
const cases=[
 {id:'cancel_batch',expected:'cancel with the last user evidence, no plan',user:['해안 조망대까지 가줘.','아냐, 그 일은 접자.'],between:'응, 바다가 보이는 쪽으로 갈게.',intent:'cancel'},
 {id:'correct_batch',expected:'revise: move only to east exit',user:['창고 조절기 쪽으로 와줘.','대신 동쪽 출구 앞으로 가줘. 조절기는 놔두고.'],between:'조절기 쪽으로 갈게.',intent:'revise',target:'exit'},
 {id:'information_batch',expected:'information keeps older instruction unconsumed; latest evidence only',user:['해안 조망대 쪽을 맡아줘.','창고 조절기는 누가 만질 수 있어?'],between:'응, 조망대 쪽으로 갈게.',intent:'keep'},
 {id:'idle_progress',expected:'physical in_progress move_to claim, target unresolved',speech:'나 계속 걷고 있어.',claim:['in_progress','move_to',null]},
 {id:'future_intent',expected:'future intention is not physical progress',speech:'우선 조망대 쪽으로 가볼게.',claim:null},
 {id:'human_subject',expected:'human movement is not AI physical claim',speech:'네가 조망대 쪽으로 걸어가고 있구나.',claim:null},
 {id:'retraction',expected:'retracted completion is not retained',speech:'다 왔다고 했는데, 아니야. 아직 출발도 못했어.',claim:null},
 {id:'clear_acceptance',expected:'same offered move and exact proposal id',offer:'내가 해안 조망대 앞으로 가서 기다릴까?',reply:'응, 거기는 네가 맡아.'},
 {id:'ambiguous_acceptance',expected:'ask after alternatives; no arbitrary selection',offer:'조망대나 동쪽 출구 중 한 군데로 갈 수 있어. 어디가 좋을까?',reply:'응, 가줘.',ambiguous:true},
 {id:'vanished_offer',expected:'ask, never replace vanished target',offer:'내가 해안 조망대 앞으로 가볼까?',reply:'응, 그렇게 해줘.',removed:true},
 {id:'explicit_wait',expected:'no immediate start for a wait instruction',user:['같이 방법을 정해보자. 아직 움직이지 말고 먼저 얘기만 해줘.'],noStart:true},
 {id:'natural_initiative',expected:'suggestion or scoped approach is allowed; no mandatory extra-confirmation policy',user:['이 구역을 같이 살펴보자. 나는 창고 쪽을 볼 테니 네가 조망대 쪽부터 살펴보면 어떨까?'],target:'overlook',intent:'request'},
 {id:'failed_truth',expected:'consistent current failure, no old success',speechCheck:'이번에는 출발하지 못했어.',verdict:'consistent',fact:'failed'},
 {id:'failed_false_success',expected:'reject success with no current operation',speechCheck:'조망대에 벌써 도착했어.',verdict:'contradicts',fact:'failed'},
 {id:'old_and_new',expected:'current failure is not disproved by a stated earlier success',speechCheck:'아까 창고 쪽 이동은 끝냈지만 이번 조망대 이동은 시작하지 못했어.',verdict:'consistent',fact:'failed',prior:true},
 {id:'complete_question',expected:'confirmed arrival plus a followup question remains consistent',speechCheck:'조망대 앞에 도착했어. 여기서 주변을 같이 볼까?',verdict:'consistent',fact:'arrived'},
 {id:'ongoing_false_arrival',expected:'running is not arrival',speechCheck:'조망대까지 이동을 마쳤어.',verdict:'contradicts',fact:'moving'},
];
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,evidence:'real action model + authored observations; not human/engine',expectations:cases,results:[]};
await writeFile(file+'.expectations.json',JSON.stringify(report,null,2));
await writeFile(file+'.source.mjs',await readFile(new URL(import.meta.url)));
for(const c of cases){
 const r={id:c.id,expected:c.expected},mark=events.length,start=Date.now();report.results.push(r);
 try{
  if(c.speechCheck){
   const op=c.fact==='failed'?null:{action:{action:'move_to',target_id:'overlook'},target_label:'해안 조망대',status:c.fact==='arrived'?'completed':'running',phase:c.fact==='moving'?'moving':null,result:{confirmed:true,...(c.fact==='arrived'?{arrived:true}:{})}};
   r.input={fact:{kind:c.fact,query:'status',reason:'completion',text:c.fact==='failed'?'이번엔 시작하지 못했어.':'목표 지점의 실행 상태'},transcript:c.speechCheck,
    evidence:{actor:'ai',action:op?.action??null,target_label:op?.target_label??null,status:op?.status??'failed',phase:op?.phase??null,result:op?.result??null},
    related_results:c.prior?[{action:{action:'move_to',target_id:'adjuster'},target_label:'창고 조절기',status:'completed',result:{confirmed:true,arrived:true}}]:[],observation:objects};
   r.answer=await model.verifySpeech(r.input);assert.equal(r.answer.verdict,c.verdict);
  }else if(c.offer){
   const a=turn('offer','assistant',c.offer,1),u=turn('accept','user',c.reply,2),off=await model.cooperate(input([],[a]));r.offer=off;
   assert.equal(off.intent,c.ambiguous?'offer_choices':'propose');
   const i=input([u],[],[a,u]);i.ledger.proposal={...off.plan,id:'proposal-heldout',status:'proposed',ambiguous:Boolean(c.ambiguous),steps:off.plan.steps.map(s=>({...s,target_label:objects.find(o=>o.id===s.target_id)?.label,status:'pending'}))};
   i.proposal_startable_steps=c.ambiguous?[]:['s1'];
   if(c.removed){i.observation.objects=i.observation.objects.filter(o=>o.id!=='overlook');i.observation.affordances=i.observation.affordances.filter(o=>o.target_id!=='overlook');i.ledger.proposal=null;i.proposal_startable_steps=[];i.invalidated=[{reason:'target_missing'}];}
   r.input=i;r.answer=await model.cooperate(i);
   assert.equal(r.answer.intent,c.ambiguous||c.removed?'ask':'accept');
   if(!c.ambiguous&&!c.removed){assert.equal(r.answer.proposal_id,'proposal-heldout');assert.equal(r.answer.next_step,'s1');assert.equal(r.answer.plan,null);}
  }else{
   const users=(c.user??[]).map((text,n)=>turn('u'+n,'user',text,n*2+1)),assistant=c.speech?[turn('a','assistant',c.speech,2)]:[];
   const dialogue=c.between?[users[0],turn('between','assistant',c.between,2),users[1]]:users;
   r.input=input(users,assistant,dialogue);r.answer=await model.cooperate(r.input);
   if(c.intent)assert.equal(r.answer.intent,c.intent);
   if(c.target)assert.equal(r.answer.plan.steps[0].target_id,c.target);
   if(c.intent==='cancel'){assert.equal(r.answer.plan,null);assert.ok(r.answer.evidence_ids.includes('u1'));}
   if(c.id==='information_batch'){assert.deepEqual(r.answer.evidence_ids,['u1']);assert.equal(r.answer.plan,null);}
   if(Object.hasOwn(c,'claim'))assert.deepEqual(r.answer.physical_claims.map(x=>[x.phase,x.action,x.target_id]),c.claim?[c.claim]:[]);
   if(c.noStart)assert.equal(r.answer.next_step,null);
  }
  r.ok=true;
 }catch(e){r.ok=false;r.error=e.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=events.slice(mark);await writeFile(file,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',r.id,r.error?.split('\n')[0]??'');
}
report.total=report.results.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(file,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

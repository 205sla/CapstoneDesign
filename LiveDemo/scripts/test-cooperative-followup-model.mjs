// Synthetic independent language contrasts; same production action AI. This
// checks the optional comparison route, not microphone quality or engine work.
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify --output and --key-file');
const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
const cases=[
 {id:'H01_ack',texts:['좋아, 알겠어.'],preserve:true},
 {id:'H02_information',texts:['그동안 나는 어디에서 기다리면 돼?'],preserve:true},
 {id:'H03_reaffirm',texts:['응, 그 청록 손잡이를 한 번 당겨 줘.'],preserve:true},
 {id:'H04_personal_report',texts:['나는 문 옆에 도착했어.'],preserve:true},
 {id:'H05_cancel',texts:['아니, 당기지 마. 부탁 취소할게.'],preserve:false},
 {id:'H06_target_change',texts:['청록 말고 자주색 손잡이를 당겨 줘.'],preserve:false},
 {id:'H07_action_change',texts:['당기지는 말고 그 앞까지만 가 줘.'],preserve:false},
 {id:'H08_timing',texts:['잠깐, 아직 하지 말고 내가 준비되면 해 줘.'],preserve:false},
 {id:'H09_actor',texts:['그건 내가 할 테니 너는 가만히 있어.'],preserve:false},
 {id:'H10_correction_then_ack',texts:['자주색으로 바꿔 줘.','응, 좋아.'],preserve:false},
 {id:'H11_condition',texts:['문이 닫힌 다음에만 당겨 줘.'],preserve:false},
 {id:'H12_ambiguous_reference',texts:['저쪽 다른 걸 말한 거야.'],preserve:false},
].filter(c=>!arg('cases')||arg('cases').split(',').includes(c.id));
if(!cases.length)throw Error('no_cases_selected');
await writeFile(output+'.expectations.json',JSON.stringify({written_before_execution:true,cases},null,2));
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
const u={utterance_id:'original',speaker:'user',text:'네가 조작하는 청록 손잡이를 한 번 당겨 줘.',order:1};
const plan={goal:u.text,steps:[{key:'s1',actor:'ai',action:'interact',target_id:'teal',activation:'immediate',after:[],when:[],until:[],desired_active:null}]};
const objects=[['teal','정원 청록 손잡이','ai','teal'],['maroon','복도 자주색 손잡이','ai','maroon'],['human','사람용 청록 손잡이','player','teal']].map(([id,label,actor,color],i)=>({id,label,kind:'interactable',position:[i*500,0,50],state:{kind:'lever',color,interaction_actor:actor,device_active:false}}));
const report={model:'gpt-6.1-terra',effort:'high',scope:'authored independent pending-plan language comparisons; no microphone/engine',results:[]};
// Production has a listening server. This standalone CLI must keep its event
// loop alive while the model's unref'ed cancellation timer settles a timeout.
const keepAlive=setInterval(()=>{},1000);
try{
for(const c of cases){const newer=c.texts.map((text,i)=>({utterance_id:`n${i}`,speaker:'user',text,order:i+2}));
 const input={trigger:'user',question_tracking:true,reference_tracking:true,execution_intent_tracking:true,identity:{},ledger:{},invalidated:[],
  dialogue:[u,...newer],user_turns:[u,...newer],assistant_turns:[],recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
  pending_request:{reusable:true,turn_ids:[u.utterance_id],source_turns:[u],intent:'request',plan},
  observation:{execution_idle:true,objects,affordances:objects.filter(o=>o.state.interaction_actor==='ai').map(o=>({action:'interact',target_id:o.id,arguments:{}}))}};
 const row={id:c.id,input,expected:c.preserve},start=Date.now(),mark=events.length;report.results.push(row);
 try{const answer=row.answer=await model.cooperate(input,{beforePlan:()=>false});
  const retained=answer?.pending_disposition==='retain';assert.equal(retained,c.preserve);
  if(retained){assert.deepEqual(answer.evidence_ids,newer.map(t=>t.utterance_id));assert.equal(answer.plan,null);}
  assert.equal(events.slice(mark).filter(e=>e.event==='model.cooperative_request').length,1);row.passed=true;
 }catch(e){row.passed=false;row.error=e.code??e.message;}
 row.elapsed_ms=Date.now()-start;row.events=events.slice(mark);await writeFile(output,JSON.stringify(report,null,2));console.log(c.id,row.passed,row.elapsed_ms);
}
}finally{clearInterval(keepAlive);}
report.passed=report.results.filter(r=>r.passed).length;report.total=cases.length;await writeFile(output,JSON.stringify(report,null,2));
if(report.passed!==report.total)process.exitCode=1;

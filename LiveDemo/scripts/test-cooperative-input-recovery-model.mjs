// Real action model with declared independent language cases. No engine, voice,
// or human-experience claim; expectations are written before the first API call.
import assert from 'node:assert/strict';
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify a new --output and --key-file');
const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
const turn=(id,text,order=4,speaker='user')=>({utterance_id:id,text,order,speaker});
const original=turn('original','북쪽 청록 손잡이 앞으로 이동만 해 줘.',1);
const objects=[['north','북쪽 청록 손잡이','lever','ai'],['south','남쪽 청록 손잡이','lever','player'],['shelter','대피소 입구','waypoint','none']]
 .map(([id,label,kind,actor],n)=>({id,label,kind,position:[n*300,100,90],state:{kind,color:kind==='lever'?'teal':'unknown',interaction_actor:actor}}));
const cases=[
 {id:'U01_reaffirm',text:'아까 부탁한 접근은 그대로 해주면 돼.',expected:{intents:['request'],disposition:'answer',target:'north',action:'move_to'}},
 {id:'U02_side_information',text:'지금 사람이 잡을 수 있는 건 뭐야?',expected:{intents:['keep'],disposition:'retain',noPlan:true}},
 {id:'U03_acknowledgement',text:'알았어. 잠깐 생각해 볼게.',expected:{intents:['keep'],disposition:'retain',noPlan:true}},
 {id:'U04_plain_agreement',text:'그래.',expected:{intents:['keep','ask'],disposition:'retain',noPlan:true}},
 {id:'U05_withdraw',text:'아까 한 이동 요청은 없던 걸로 하자.',expected:{intents:['cancel'],disposition:'withdraw',noPlan:true}},
 {id:'U06_replace',text:'그건 됐고 대피소 입구로 가 줘.',expected:{intents:['request','revise'],disposition:'supersede',target:'shelter',action:'move_to'}},
 {id:'U07_negated_start',text:'아직 가지 말고 출발을 보류해 줘.',expected:{intents:['pause','cancel'],disposition:'withdraw',noPlan:true}},
 {id:'U08_disambiguate',ambiguous:true,text:'네가 조작할 수 있는 쪽이야. 그 앞으로 와 줘.',expected:{intents:['request','revise'],disposition:'answer',target:'north',action:'move_to'}},
 {id:'U09_self_answer_not_consent',ambiguous:true,selfAnswer:true,text:'응.',expected:{intents:['keep','ask'],disposition:'retain',noPlan:true}},
 {id:'U10_normal_request',normal:true,text:'대피소 입구 앞까지만 이동해 주겠어?',expected:{intents:['request'],target:'shelter',action:'move_to'}},
 {id:'U11_lost_target',lost:true,text:'부탁한 대로 그 북쪽 손잡이 앞에 가 있어 줘.',expected:{intents:['ask'],disposition:'retain',noPlan:true}},
 {id:'U12_known_input_failure',recognized:true,text:'들었던 북쪽으로의 이동 요청을 다시 진행해 줘.',expected:{intents:['request'],disposition:'answer',target:'north',action:'move_to'}},
];
const report={at:new Date().toISOString(),evidence:'real Terra high + authored public state; independent wording; no voice/engine',expectations:cases,results:[],sources:{}};
for(const path of ['../src/coordinator/cooperative-model.mjs','test-cooperative-input-recovery-model.mjs'])report.sources[path]=createHash('sha256').update(await readFile(new URL(path,import.meta.url))).digest('hex');
await writeFile(output+'.expectations.json',JSON.stringify(report,null,2),{flag:'wx'});
for(const c of cases){
 const latest=turn('latest',c.text),source=c.ambiguous?turn('original','청록색 손잡이 앞으로 와 줘.',1):original;
 const question={id:'question',reason:c.recognized?'input_unprocessed':'input_uncertain',question:c.ambiguous?'북쪽과 남쪽 중 어느 손잡이야?':'앞서 부탁한 일을 이어 할지 바꿀지 알려줘.',
  source_turns:[source],candidate_ids:c.ambiguous?['north','south']:[],floor_order:2};
 const input={trigger:'user',question_tracking:true,identity:{session_id:'holdout',map_instance_id:'harbour',observer_id:'companion'},
  ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:[latest],assistant_turns:[],
  dialogue:c.selfAnswer?[source,turn('self','북쪽이지? 알았어, 거기야.',3,'assistant')]:[source],
  observation:{execution_idle:true,objects:structuredClone(objects.filter(o=>!c.lost||o.id!=='north')),affordances:objects.filter(o=>!c.lost||o.id!=='north').map(o=>({action:'move_to',target_id:o.id,arguments:{}}))},
  current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
  ...(!c.normal?{open_question:question}:{})};
 const r={id:c.id,input,expected:c.expected},start=Date.now(),mark=events.length;report.results.push(r);
 try{
  const a=r.answer=await model.cooperate(input),e=c.expected;assert.ok(e.intents.includes(a.intent),`intent ${a.intent}`);
  if(e.disposition)assert.equal(a.question_disposition,e.disposition);
  if(e.noPlan){assert.equal(a.plan,null);assert.equal(a.next_step,null);}
  if(e.target){assert.equal(a.plan.steps[0].target_id,e.target);assert.equal(a.plan.steps[0].action,e.action);}
  assert.deepEqual(a.evidence_ids,['latest']);r.ok=true;
 }catch(error){r.ok=false;r.error=error.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=events.slice(mark);await writeFile(output,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',c.id,r.error?.split('\n')[0]??'');
}
report.total=cases.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

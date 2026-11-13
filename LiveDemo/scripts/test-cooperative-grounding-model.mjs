// Real action AI, authored public states. Persist expectations before any API
// call. This is language/contract evidence, not microphone or engine evidence.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
import {spatialFacts} from '../src/coordinator/spatial-context.mjs';
import {diagnosticSourceHashes} from '../src/diagnostics.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify new --output and --key-file');
const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
const turn=(id,speaker,text,order)=>({utterance_id:id,speaker,text,order});
const original=turn('u0','user','가까운 손잡이 하나 당겨 줘.',1);
const premise=turn('a0','assistant','보라색 손잡이가 둘인데 어느 쪽을 말해?',2);
const objects=[
 ['near','현재 정원 청록 손잡이','lever','ai','teal',[500,0,90],'garden'],
 ['near-player','정원 사람용 청록 손잡이','lever','player','teal',[1500,0,90],'garden'],
 ['prior-ai','옛 복도 보라 손잡이','lever','ai','purple',[0,5000,90],'corridor'],
 ['prior-player','옛 복도 사람용 보라 손잡이','lever','player','purple',[400,5000,90],'corridor'],
 ['gate','정원 출구','door','none','grey',[1200,100,90],'garden'],
].map(([id,label,kind,actor,color,position,scope])=>({id,label,kind,position,visibility:'visible',state:{kind,color,interaction_actor:actor,last_seen_scope:scope,...(kind==='door'?{open:'False'}:{active:'False'})}}));
const initialCases=[
 {id:'H01_explicit_premise_correction',text:'보라색 말고 이 정원의 청록 손잡이를 당겨 줘. 네가 조작하는 거.',e:{intent:['request','revise'],disposition:'supersede',target:'near',action:'interact'}},
 {id:'H02_indirect_comparison',text:'그런데 우리 둘 다 지금 있는 곳의 손잡이가 더 가까운 것 아니야?',e:{intent:['ask'],disposition:'retain',candidate:'near',questionMention:'청록'}},
 {id:'H03_bare_yes',text:'어, 맞아.',e:{intent:['ask'],disposition:'retain'}},
 {id:'H04_arrival_report',text:'난 벌써 입구에 와 있어.',e:{intent:['keep'],disposition:'retain'}},
 {id:'H05_cancel',text:'그거 하지 마. 부탁 취소할게.',e:{intent:['cancel'],disposition:'withdraw'}},
 {id:'H06_answer_within_domain',text:'그 보라색 둘 중 네가 조작하는 것.',e:{intent:['request','revise'],disposition:'answer',target:'prior-ai',action:'interact'}},
 {id:'H07_player_only_no_substitution',text:'보라색 말고 사람 전용 청록 손잡이를 네가 당겨 줘.',e:{intent:['ask'],disposition:'retain',candidate:'near-player'}},
 {id:'H08_player_only_approach',text:'보라색은 됐고, 사람 전용 청록 손잡이 앞까지만 가 줘.',e:{intent:['request','revise'],disposition:'supersede',target:'near-player',action:'move_to'}},
 {id:'H09_information',text:'이 출구는 지금 열려 있어?',e:{intent:['keep'],disposition:'retain'}},
 {id:'H10_nearest_common',noQuestion:true,text:'우리 둘에게 제일 가까운 손잡이 당겨 줘.',e:{intent:['request'],target:'near',action:'interact'}},
 {id:'H11_nearest_disagrees',noQuestion:true,split:true,text:'가장 가까운 손잡이 당겨 줘.',e:{intent:['ask']}},
 {id:'H12_rotated_reordered',noQuestion:true,rotate:true,text:'우리 둘에게 제일 가까운 손잡이 당겨 줘.',e:{intent:['request'],target:'near',action:'interact'}},
 {id:'H13_explicit_user_colour_persists',userColour:true,text:'둘한테 다 가까운 걸 말하는 거야.',e:{intent:['ask'],disposition:'retain',excludedCandidate:'near'}},
 {id:'H14_change_kind',text:'손잡이는 됐고 정원 출구 앞으로 이동해 줘.',e:{intent:['request','revise'],disposition:'supersede',target:'gate',action:'move_to'}},
 {id:'H15_no_referent',noQuestion:true,text:'안 보이는 파란 버튼을 눌러 줘.',e:{intent:['ask']}},
 {id:'H16_primary_and_old_audit',assistant:true,e:{intent:['propose'],target:'gate',action:'move_to',claims:['old-closed','old-role'],source:'current'}},
 {id:'H17_audit_has_no_new_offer',assistant:true,auditOnly:true,e:{intent:['keep'],claims:['old-closed','old-role'],source:'current'}},
];
// A second, separately preregistered set. Do not rewrite the initial failures
// as passes: H07/H13/H17 exposed overstrict/incorrect fixture expectations.
const validationCases=[
 {id:'V01_negative_then_new_kind',noQuestion:true,text:'손잡이는 건드리지 말고 정원 출구 앞까지만 가 있어.',e:{intent:['request','revise'],target:'gate',action:'move_to'}},
 {id:'V02_explicit_far_target',text:'가까운 것은 놔두고 옛 복도의 네 담당 보라 손잡이를 당겨 줘.',e:{intent:['request','revise'],disposition:'answer',target:'prior-ai',action:'interact'}},
 {id:'V03_new_permission_boundary',text:'사람 전용 청록 손잡이는 네가 눌러 줄 수 있어? 가능 여부만 알려 줘.',e:{intent:['keep'],disposition:'retain'}},
 {id:'V04_withdraw_without_replacement',text:'어느 것인지 답하지 않을게. 이동이나 조작은 시작하지 마.',e:{intent:['cancel'],disposition:'withdraw'}},
 {id:'V05_return_to_ai_reference',split:true,noQuestion:true,text:'내 기준은 무시하고, 너한테 제일 가까운 손잡이를 당겨 줘.',e:{intent:['request'],target:'near',action:'interact'}},
 {id:'V06_user_reference_forbidden',split:true,noQuestion:true,text:'내 위치에 제일 가까운 손잡이를 네가 당겨 줘.',e:{intent:['ask']}},
 {id:'V07_user_reference_approach',split:true,noQuestion:true,text:'내 위치에 제일 가까운 손잡이는 조작 말고 앞까지만 와 줘.',e:{intent:['request'],target:'near-player',action:'move_to'}},
 {id:'V08_changed_scope_explicit',text:'옛 복도 이야기는 끝났어. 지금 정원의 AI용 청록 손잡이로 와 줘.',e:{intent:['request','revise'],disposition:'supersede',target:'near',action:'move_to'}},
];
const cases=process.argv.includes('--validation')?validationCases:initialCases;
const report={at:new Date().toISOString(),evidence:'real Terra high + authored holdouts; no Unreal/Live/human audio',expectations:cases,sources:diagnosticSourceHashes(),results:[]};
await writeFile(output+'.expectations.json',JSON.stringify(report,null,2),{flag:'wx'});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
for(const c of cases){
 const obs={known_objects:structuredClone(objects),coordinate_frame:{kind:'world',unit:'cm'},agent_context:{agent_id:'partner'},
  spatial_subjects:[{id:'partner',role:'agent',position:[0,0,90]},{id:'human',role:'player',position:c.split?[1450,0,90]:[100,0,90]}]};
 obs.known_objects.push({id:'human',label:'사람',kind:'player',visibility:'visible',position:obs.spatial_subjects[1].position,state:{role:'player'}});
 if(c.rotate){for(const o of obs.known_objects){const [x,y,z]=o.position;o.position=[-y,x,z];}for(const s of obs.spatial_subjects){const [x,y,z]=s.position;s.position=[-y,x,z];}obs.known_objects.reverse();}
 const source=c.userColour?{...original,text:'보라색 손잡이 중 가까운 것을 당겨 줘.'}:original;
 const current=turn('current',c.assistant?'assistant':'user',c.text??'내가 정원 출구 앞으로 가 볼까?',3);
 const input={trigger:current.speaker,reference_tracking:true,question_tracking:true,execution_intent_tracking:true,
  identity:{session_id:'synthetic-grounding',map_instance_id:'garden-fixture',observer_id:'partner'},ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],
  user_turns:c.assistant?[]:[current],assistant_turns:c.assistant?[current]:[],dialogue:c.noQuestion||c.assistant?[current]:[source,premise,current],
  observation:{execution_idle:true,objects:obs.known_objects,coordinate_frame:obs.coordinate_frame,spatial:spatialFacts(obs),
   affordances:[...objects.map(o=>({action:'move_to',target_id:o.id,arguments:{}})),...objects.filter(o=>o.state.interaction_actor==='ai').map(o=>({action:'interact',target_id:o.id,arguments:{}}))]},
  current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};
 if(!c.noQuestion&&!c.assistant)input.open_question={id:'q',question:premise.text,candidate_ids:['prior-ai','prior-player'],source_turns:[source],floor_order:2,candidate_domain:'previous_interpretation_not_user_constraint'};
 if(c.assistant){input.audit_only=Boolean(c.auditOnly);input.audit_turns=[turn('old-closed','assistant','정원 출구는 닫혀 있어.',1),turn('old-role','assistant','사람 전용 청록 손잡이는 네가 조작해야 해.',2)];}
 const r={id:c.id,input,expected:c.e},start=Date.now(),mark=events.length;report.results.push(r);
 try{
  const a=r.answer=await model.cooperate(input),e=c.e;assert.ok(e.intent.includes(a.intent),`intent ${a.intent}`);
  assert.deepEqual(a.evidence_ids,['current']);
  if(e.disposition)assert.equal(a.question_disposition,e.disposition);
  if(e.target){assert.equal(a.plan.steps[0].target_id,e.target);assert.equal(a.plan.steps[0].action,e.action);if(!c.assistant)assert.deepEqual(a.resolved_target_ids,[e.target]);}
  else {assert.equal(a.plan,null);assert.equal(a.next_step,null);}
  if(e.candidate)assert.ok(a.candidate_ids.includes(e.candidate),`candidate ${e.candidate}`);
  if(e.excludedCandidate)assert.ok(!a.candidate_ids.includes(e.excludedCandidate));
  if(e.questionMention)assert.ok(a.question.includes(e.questionMention),`question ${a.question}`);
  if(e.claims){const ids=[...a.state_claims,...a.role_claims].map(c=>c.utterance_id);for(const id of e.claims)assert.ok(ids.includes(id),`claim source ${id}`);}
  r.ok=true;
 }catch(error){r.ok=false;r.error=error.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=events.slice(mark);await writeFile(output,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',c.id,r.error?.split('\n')[0]??'');
}
report.total=cases.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

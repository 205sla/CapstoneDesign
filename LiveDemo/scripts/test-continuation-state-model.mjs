import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3),file=resolve(arg('output'));
await mkdir(dirname(file),{recursive:true});
const diagnostics=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',onDiagnostic:(event,data)=>diagnostics.push({event,data})});
const cases=[
 ['development_idle','받침 발판을 밟고 있어, 줘.','idle','request'],
 ['fresh_completed_move','지금부터 받침 발판 위에서 계속 버텨 줘.','completed','request'],
 ['fresh_same_contact','받침 발판은 계속 맡아 줘.','holding','keep'],
 ['fresh_other_contact','이번엔 받침 발판 쪽을 맡아서 계속 서 있어 줘.','other','request'],
 ['fresh_idle_question','받침 발판은 계속 밟아야 하는 장치야?','idle','keep'],
 ['fresh_idle_negation','받침 발판에 올라가라는 뜻은 아니야.','idle','keep'],
 ['fresh_hold_cancel','받침 발판 역할은 그만두고 이제 내려와도 돼.','holding','cancel']
];
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,expectations:cases,results:[],scope:'real action model with authored current state, not engine/audio/human; expectations fixed before calls'};
await writeFile(file+'.expectations.json',JSON.stringify(report,null,2));await writeFile(file+'.source.mjs',await readFile(new URL('../src/coordinator/cooperative-model.mjs',import.meta.url)));
const objects=[['support','받침 발판'],['other','보조 받침']].map(([id,label])=>({id,label,kind:'plate',position:[0,0,0],state:{kind:'plate',interaction_actor:'ai'}}));
for(const [id,text,state,expected] of cases){const r={id},start=Date.now(),mark=diagnostics.length;report.results.push(r);
 const op=state==='idle'?null:{operation_id:'active',action:{action:state==='completed'?'move_to':'hold_plate',target_id:state==='other'?'other':'support'},status:state==='completed'?'completed':'running',phase:state==='completed'?null:'holding',result:state==='completed'?{confirmed:true,arrived:true}:{confirmed:true,plate_held:true}};
 const u={utterance_id:'current',speaker:'user',text,order:2};
 r.input={trigger:'user',ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:[u],assistant_turns:[],dialogue:[],observation:{objects,affordances:objects.flatMap(o=>[{action:'move_to',target_id:o.id,arguments:{}},{action:'hold_plate',target_id:o.id,arguments:{until:'cancelled'}}])},current_execution:op,recent_results:state==='completed'?[op]:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};
 try{r.answer=await model.cooperate(r.input);if(expected==='request'){assert.ok(['request','revise'].includes(r.answer.intent));assert.equal(r.answer.plan.steps[0].action,'hold_plate');assert.equal(r.answer.plan.steps[0].target_id,'support');assert.equal(r.answer.next_step,'s1');}else{assert.equal(r.answer.intent,expected);assert.equal(r.answer.next_step,null);}r.ok=true;}catch(e){r.ok=false;r.error=e.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=diagnostics.slice(mark);console.log(r.ok?'PASS':'FAIL',id,r.answer?.intent);await writeFile(file,JSON.stringify(report,null,2));
}
report.total=report.results.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(file,JSON.stringify(report,null,2));process.exitCode=report.total===report.passed?0:1;

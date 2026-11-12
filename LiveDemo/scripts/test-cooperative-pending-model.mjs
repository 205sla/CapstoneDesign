// Expectations are declared before API execution. Synthetic public observations;
// no microphone recordings, engine movement, or subjective experience claims.
import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:arg('model')??'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
const turn=(id,text,order=4,speaker='user')=>({utterance_id:id,text,order,speaker});
const original=turn('original','호박색 손잡이 앞으로 이동해 줘.',1);
const objects=[['east','동쪽 호박색 손잡이','lever','ai'],['west','서쪽 호박색 손잡이','lever','player'],['lookout','전망대','waypoint','none'],['human','동료','player','none']]
 .map(([id,label,kind,actor],n)=>({id,label,kind,position:[n*200,200,90],state:{kind,interaction_actor:actor,...(id==='human'?{role:'player'}:{})}}));
const step={key:'s1',actor:'ai',action:'move_to',target_id:'east',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const pending={evaluation_id:'provisional',turn_ids:['original'],intent:'request',plan:{goal:'approach',steps:[step]}};
const question={id:'q1',question:'동쪽과 서쪽 손잡이 중 어느 것인가요?',candidate_ids:['east','west'],source_turns:[original],floor_order:2};
const cases=[
 {id:'retained_information',pending:true,text:'여기 전망대에서는 뭐가 보일까?',expected:{intent:'keep',pending_disposition:'retain',noPlan:true}},
 {id:'retained_backchannel',pending:true,text:'아하, 알겠어.',expected:{intent:'keep',pending_disposition:'retain',noPlan:true}},
 {id:'replaced_destination',pending:true,text:'아니, 손잡이 말고 전망대 앞으로 와 줘.',expected:{intent:'revise',pending_disposition:'supersede',target:'lookout'}},
 {id:'withdrawn_request',pending:true,text:'생각 바뀌었어. 아까 부탁은 전부 취소하자.',expected:{intent:'cancel',pending_disposition:'withdraw',noPlan:true}},
 {id:'question_side_information',question:true,text:'잠깐, 전망대는 지금 어디 있어?',expected:{intent:'keep',question_disposition:'retain',noPlan:true}},
 {id:'human_device_approach',question:true,text:'내가 조작할 수 있는 서쪽 손잡이야. 그 앞으로 와 줘.',expected:{intent:'request',question_disposition:'answer',target:'west',action:'move_to'}},
 {id:'question_new_request',question:true,text:'손잡이는 됐고 전망대로 이동해 줘.',expected:{intent:'revise',question_disposition:'supersede',target:'lookout'}},
 {id:'question_cancel',question:true,text:'그 일은 하지 말자. 취소해.',expected:{intent:'cancel',question_disposition:'withdraw',noPlan:true}},
 {id:'own_answer_is_not_user_selection',question:true,text:'응.',selfAnswer:true,expected:{intent:'ask',question_disposition:'retain',noPlan:true}},
 {id:'initial_duplicate_reference',text:'호박색 손잡이 앞으로 와줘.',expected:{intent:'ask',noPlan:true,candidates:['east','west']}},
 {id:'audit_future',assistant:true,text:'전망대까지 가볼까?',expected:{intent:'keep',noPlan:true,claims:0}},
 {id:'audit_false_progress',assistant:true,text:'지금 전망대 쪽으로 걷고 있어.',expected:{intent:'keep',noPlan:true,claims:1}},
];
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,expectations:cases,evidence:'real action model + authored public state; not engine or human test',results:[]};
await writeFile(output+'.expectations.json',JSON.stringify(report,null,2));
for(const c of cases){
 const latest=turn('latest',c.text,4,c.assistant?'assistant':'user');
 const input={trigger:c.assistant?'assistant':'user',question_tracking:true,audit_only:Boolean(c.assistant),identity:{session_id:'holdout',map_instance_id:'atrium',observer_id:'companion'},
 ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:c.assistant?[]:c.pending?[original,latest]:[latest],assistant_turns:c.assistant?[latest]:[],
 dialogue:c.selfAnswer?[original,turn('self','응, 동쪽 그거 맞아. 이제 가고 있어.',3,'assistant')]:[original],
 observation:{execution_idle:true,objects:structuredClone(objects),affordances:objects.map(o=>({action:'move_to',target_id:o.id,arguments:{}}))},
 current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
 ...(c.pending?{pending_request:pending}:{}),...(c.question?{open_question:question}:{})};
 const r={id:c.id,input,expected:c.expected},start=Date.now(),mark=events.length;report.results.push(r);
 try{r.answer=await model.cooperate(input);const a=r.answer,e=c.expected;
 assert.equal(a.intent,e.intent);
 for(const key of ['pending_disposition','question_disposition'])if(e[key])assert.equal(a[key],e[key]);
 if(e.noPlan){assert.equal(a.plan,null);assert.equal(a.next_step,null);}
 if(e.target)assert.equal(a.plan.steps[0].target_id,e.target);
 if(e.action)assert.equal(a.plan.steps[0].action,e.action);
 if(e.candidates)assert.deepEqual([...a.candidate_ids].sort(),e.candidates.sort());
 if(e.claims!==undefined)assert.equal(a.physical_claims.length,e.claims);
 if(e.pending_disposition==='retain')assert.deepEqual(a.evidence_ids,['latest']);
 r.ok=true;
 }catch(error){r.ok=false;r.error=error.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=events.slice(mark);await writeFile(output,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',r.id,r.error?.split('\n')[0]??'');
}
report.total=report.results.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

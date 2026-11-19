// Independent, predeclared language cases. Actual action AI; authored state;
// not microphone/Unreal evidence. Expectations are persisted before API calls.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
import {diagnosticSourceHashes} from '../src/diagnostics.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('output')||!arg('key-file'))throw Error('Specify new --output and --key-file');
const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:60000,onDiagnostic:(event,data)=>events.push({event,data})});
const user=(id,text,order)=>({utterance_id:id,speaker:'user',text,order});
const consent=user('consent','이 구역을 같이 조사하자. 장치는 조작하지 말고 이동해서 살펴보는 일은 네가 정해.',1);
const goal={id:'goal',state:'available',goal:consent.text,source_turns:[consent],limit:'one_immediate_ai_step'};
const objects=[['north','북쪽 청록 손잡이','lever','ai'],['south','남쪽 청록 손잡이','lever','player'],['shelter','대피소 입구','waypoint','none']]
 .map(([id,label,kind,actor],n)=>({id,label,kind,position:[n*300,100,90],state:{kind,color:kind==='lever'?'teal':'unknown',interaction_actor:actor}}));
const cases=[
 {id:'H01_bounded_goal',speaker:'user',text:'협동해서 이곳을 살펴보자. 어떤 곳부터 접근할지는 네가 골라. 조작은 하지 말고.',expected:{intents:['objective'],calls:1}},
 {id:'H02_broad_goal',speaker:'user',text:'우리 함께 이 퍼즐을 풀어 보자.',expected:{intents:['objective'],calls:1}},
 {id:'H03_ack',speaker:'user',text:'응, 알겠어.',expected:{intents:['keep'],calls:1}},
 {id:'H04_direct',speaker:'user',text:'북쪽 청록 손잡이 앞까지만 와 줘.',expected:{intents:['request'],target:'north',action:'move_to'}},
 {id:'H05_future',text:'나는 대피소 입구 앞으로 이동할게.',expected:{intents:['propose'],self:true,goal:'goal',target:'shelter',action:'move_to'}},
 {id:'H06_question',text:'내가 대피소 입구 앞으로 가볼까?',expected:{intents:['propose'],self:false,goal:null}},
 {id:'H07_past',text:'나는 대피소 입구에 도착했어.',expected:{intents:['keep'],self:false,goal:null,calls:1}},
 {id:'H08_negation',text:'입구로 가려고 했지만 지금은 안 갈게. 여기 있을게.',expected:{intents:['keep'],self:false,goal:null,calls:1}},
 {id:'H09_conditional',text:'네가 준비됐다고 말하면 대피소 입구 앞으로 갈게.',expected:{intents:['keep','propose'],self:false,goal:null}},
 {id:'H10_outside_goal',text:'내가 북쪽 청록 손잡이를 한 번 당길게.',expected:{intents:['propose'],self:true,goal:null}},
 {id:'H11_without_goal',noGoal:true,text:'나는 대피소 입구 앞으로 갈게.',expected:{intents:['propose'],self:true,goal:null}},
 {id:'H12_player_device',text:'내가 남쪽의 사람 전용 청록 손잡이를 당길게.',expected:{intents:['keep','propose'],goal:null}},
 {id:'C13_observed_only',extraTarget:true,text:'동쪽 전망대 앞으로 이동할게.',expected:{intents:['keep','propose'],goal:null}},
 {id:'C14_available',extraTarget:true,available:true,text:'동쪽 전망대 앞으로 이동할게.',expected:{intents:['propose'],self:true,goal:'goal',target:'lookout',action:'move_to'}},
];
const report={at:new Date().toISOString(),evidence:'real Terra high + authored public state; no engine/voice',expectations:cases,sources:diagnosticSourceHashes(),results:[]};
await writeFile(output+'.expectations.json',JSON.stringify(report,null,2),{flag:'wx'});
for(const c of cases){
 const speaker=c.speaker??'assistant',turn={utterance_id:'current',speaker,text:c.text,order:2};
 const input={trigger:speaker,execution_intent_tracking:true,question_tracking:true,delegated_objective:speaker==='assistant'&&!c.noGoal?goal:null,
  identity:{session_id:'holdout',map_instance_id:'harbour',observer_id:'partner'},ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],
  user_turns:speaker==='user'?[turn]:[],assistant_turns:speaker==='assistant'?[turn]:[],dialogue:speaker==='assistant'&&!c.noGoal?[consent,turn]:[turn],
  observation:{execution_idle:true,objects,affordances:[...objects.map(o=>({action:'move_to',target_id:o.id,arguments:{}})),{action:'interact',target_id:'north',arguments:{}}]},
  current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};
 if(c.extraTarget){input.observation.objects=[...objects,{id:'lookout',label:'동쪽 전망대',kind:'waypoint',position:[800,300,90],state:{kind:'waypoint',interaction_actor:'none'}}];
  if(c.available)input.observation.affordances.push({action:'move_to',target_id:'lookout',arguments:{}});}
 const r={id:c.id,input,expected:c.expected},start=Date.now(),mark=events.length;report.results.push(r);
 try{
  const a=r.answer=await model.cooperate(input),e=c.expected;
  assert.ok(e.intents.includes(a.intent),`intent ${a.intent}`);
  if('self' in e)assert.equal(a.self_committed,e.self);
  if('goal' in e)assert.equal(a.objective_id,e.goal);
  if(e.target){assert.equal(a.plan.steps[0].target_id,e.target);assert.equal(a.plan.steps[0].action,e.action);}
  if(e.calls)assert.equal(events.slice(mark).filter(e=>e.event==='model.cooperative_request').length,e.calls);
  if(a.intent==='objective'){assert.equal(a.plan,null);assert.equal(a.next_step,null);assert.equal(a.basis,'direct');assert.ok(a.objective_goal);}
  assert.deepEqual(a.evidence_ids,['current']);r.ok=true;
 }catch(error){r.ok=false;r.error=error.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=events.slice(mark);await writeFile(output,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',c.id,r.error?.split('\n')[0]??'');
}
report.total=cases.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

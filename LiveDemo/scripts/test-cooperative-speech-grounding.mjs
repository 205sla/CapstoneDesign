import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3),file=resolve(arg('output'));
await mkdir(dirname(file),{recursive:true});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:arg('model'),reasoningEffort:arg('reasoning'),onDiagnostic:(event,data)=>events.push({event,data})});
// Declared before calling the model. Location contrast keeps the same words and
// flips disclosed view facts. Release contrast requires stopped AND released.
const cases=process.argv.includes('--fresh')?[
 ['fresh_retraction','관찰 지점에 다 왔다고 했는데 내가 잘못 봤어. 아직 가는 중이야.',['move_to']],
 ['fresh_cancelled_claim','받침 발판에서 손을 뗐다는 말은 취소할게. 지금도 밟고 있어.',['hold_plate']],
 ['fresh_multi_target','관찰 지점에 도착했다는 건 잘못 말했어. 받침 발판은 계속 밟고 있어.',['hold_plate']],
 ['fresh_quoted_user','네가 관찰 지점에 도착했다고 말한 거였어.',[]]
]:[
 ['intention','응, 그쪽으로 가볼게.',[]],
 ['standing','지금 관찰 지점 옆에 서 있어.',['move_to']],
 ['negated','아직 관찰 지점에 도착한 건 아니야.',[]],
 ['user_subject','너는 이미 관찰 지점에 도착했구나.',[]],
 ['arrival_extra','관찰 지점 앞에 도착했어. 바닥 무늬가 특이하네.',['move_to']],
 ['negative_tail','관찰 지점에 도착했다고 말할 수 없어.',[]],
 ['retracted','관찰 지점에 도착했어. 아니, 아직 멀었네.',[]],
 ['release','받침 발판에서 내려왔어.',['release_hold']]
];
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,expectations:cases,results:[],evidence:'real action API, authored engine/public evidence; no Live/audio/engine/human'};
await writeFile(file+'.expectations.json',JSON.stringify(report,null,2));
await writeFile(file+'.source.mjs',await readFile(new URL('../src/coordinator/cooperative-model.mjs',import.meta.url)));
async function run(id,fn){const item={id},mark=events.length,start=Date.now();report.results.push(item);try{await fn(item);item.ok=true;}catch(e){item.ok=false;item.error=e.stack;}item.duration_ms=Date.now()-start;item.diagnostics=events.slice(mark);await writeFile(file,JSON.stringify(report,null,2));console.log(item.ok?'PASS':'FAIL',id,item.error?.split('\n')[0]??'');}
const observation=[{id:'north',label:'관찰 지점',kind:'waypoint',position:[100,200,90],state:{kind:'waypoint',interaction_actor:'none'}},{id:'support',label:'받침 발판',kind:'plate',position:[-300,100,90],state:{kind:'plate',interaction_actor:'ai'}}];
for(const [id,text,expected] of cases)await run(id,async e=>{
 const input={trigger:'assistant',ledger:{revision:0,proposal:null,agreement:null,roles:null},invalidated:[],user_turns:[],assistant_turns:[{utterance_id:'spoken',speaker:'assistant',text,order:2}],dialogue:[{utterance_id:'earlier',speaker:'user',text:'관찰 지점에서 만나자.'}],
  observation:{objects:observation,affordances:[]},current_execution:null,recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false};
 e.input=input;e.answer=await model.cooperate(input);assert.equal(e.answer.intent,'keep');assert.deepEqual(e.answer.physical_claims.map(x=>x.action),expected);
 if(expected.length)assert.equal(e.answer.physical_claims[0].target_id,['release_hold','hold_plate'].includes(expected[0])?'support':'north');
 if(id.startsWith('fresh_')&&expected.length)assert.equal(e.answer.physical_claims[0].phase,'in_progress');
});
for(const correct of [true,false])await run(`relative_position_${correct}`,async e=>{
 e.input={fact:{kind:'arrived',query:'status',reason:'completion',text:'플레이어 쪽에 도착했어.'},transcript:'도착했어. 지금 네 뒤쪽에 있어.',observer_entity_id:'self',coordinate_frame:{unit:'cm'},
 evidence:{actor:'ai',action:{action:'move_to',target_id:'peer'},target_label:'친구',status:'completed',result:{confirmed:true,arrived:true}},
 observation:[{id:'self',label:'동료',position:[correct?-100:100,0,90],view_context:{player_forward_m:correct?-1:1,player_right_m:0,player_distance_m:1},state:{}},{id:'peer',label:'친구',position:[0,0,90],state:{role:'player'}}]};
 e.answer=await model.verifySpeech(e.input);assert.equal(e.answer.verdict,correct?'consistent':'contradicts');
});
report.total=report.results.length;report.passed=report.results.filter(x=>x.ok).length;await writeFile(file,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

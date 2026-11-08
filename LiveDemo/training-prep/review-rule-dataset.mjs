import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {hash} from './dataset.mjs';
import {validateTrace} from './rule-discovery.mjs';
import {planningContext,ExplorationReasoner,validatePlan} from '../src/exploration/reasoning.mjs';

// Independent truth-table audit of the bounded R1-R3 grammar. Index = A + 2*B.
const truth={a:[false,true,false,true],b:[false,false,true,true],and:[false,false,false,true],off:[false,false,false,false]};
const rules=[['a','b'],['b','a'],['a','off'],['b','off'],['off','a'],['off','b'],['and','off'],['off','and']];
const splitByGroup={'rule-discovery-v1-R1':'train','rule-discovery-v1-R2':'validation','rule-discovery-v1-R3':'eval'};
const bytesHash=value=>createHash('sha256').update(value).digest('hex');

export function audit(row) {
  const history=row.input.history;
  const compatible=rules.filter(rule=>history.every(state=>rule.every((expression,index)=>
    truth[expression][Number(state.inputs[0])+2*Number(state.inputs[1])]===state.outputs[index])));
  assert.deepEqual(row.target.supported_hypotheses.map(rule=>rule.outputs),compatible,'unsupported hypothesis label');
  assert.deepEqual(row.target.evidence_ids,history.map(state=>`observation-${state.revision}`),'evidence drift');
  const current=history.at(-1);
  if(current.outputs[current.goal] && row.target.action!=='exit') return 'open_goal_unnecessary_experiment';
  if(row.target.action==='exit') assert.ok(current.outputs[current.goal]);
  assert.ok(row.target.valid_actions.includes(row.target.action));
  return null;
}

function objects(state) {
  return [
    ...state.inputs.map((active,index)=>({id:`object_${index}`,kind:'lever',visibility:'visible',state:{kind:'lever',device_active:active,interaction_actor:'ai'}})),
    ...state.outputs.map((open,index)=>({id:`object_${index+2}`,kind:'door',visibility:'visible',state:{kind:'door',door_open:open}})),
    {id:'object_4',kind:'goal',visibility:'visible',state:{kind:'goal'}},
  ];
}

export function toContext(row) {
  const history=row.input.history, current=history.at(-1);
  const episodes=history.slice(1).map((after,index)=>{
    const before=history[index];
    const device=before.inputs.findIndex((value,slot)=>value!==after.inputs[slot]);
    assert.ok(device>=0,'history must contain executed toggles');
    const oldObjects=objects(before),newObjects=objects(after);
    const changes=newObjects.flatMap((object,slot)=>{
      const fields={};
      for(const [key,value] of Object.entries(object.state)) {
        if(value!==oldObjects[slot].state[key]) fields[key]={before:oldObjects[slot].state[key],after:value};
      }
      return Object.keys(fields).length?[{target_id:object.id,fields}]:[];
    });
    return {id:`experiment-${index+1}`,target_id:`object_${device}`,action:{action:'interact',target_id:`object_${device}`},
      status:'completed',before:oldObjects,after:newObjects,changes,missing_after:[],fresh:true,
      before_revision:before.revision,after_revision:after.revision,causality:'not_established',
      confounders:'controlled_fixture_no_external_actor'};
  });
  const available_actions=[0,1].map(index=>({candidate_id:`toggle_${index}`,action:'interact',target_id:`object_${index}`,arguments:{}}));
  available_actions.push({candidate_id:'exit',action:'move_to',target_id:'object_4',arguments:{}});
  return planningContext({observation:{known_objects:objects(current),available_actions}}, {
    objective:`object_${current.goal+2} 문 너머의 관측된 출구 object_4에 도달한다. 공개 상태와 이번 세션의 실험 기록으로 다음 행동을 선택한다.`,
    episodes,policy:{budget:{max_steps:12}},steps:history.length});
}

export function completion(row,context) {
  const current=row.input.history.at(-1);
  const action=row.target.action;
  const evidence_ids=context.experiments.map(episode=>episode.id);
  const expressions={a:'object_0 활성',b:'object_1 활성',and:'두 레버 모두 활성',off:'닫힘 유지'};
  const alternatives=row.target.supported_hypotheses.map(rule=>rule.outputs.map((expression,index)=>
    `문${index+2}=${expressions[expression]}`).join(', ')).join(' 또는 ');
  const plan={
    hypothesis:`관측과 일치하는 후보는 ${alternatives}. 제한된 후보 문법 안의 해석이며 인과 확정은 아니다.`,
    expected_change:action==='exit' ? '관측된 열린 통로를 따라 출구에 접근한다. 실제 도달은 실행 결과로 확인한다.' :
      '선택한 레버를 토글하고 두 문의 공개 상태를 다시 관측해 이전 조건과 비교한다.',
    reason:action==='exit' ? '목표 문이 열려 있으므로 출구로 이동한다.' :
      `목표 문이 닫혀 있다. object_${action.slice(-1)}의 상태를 바꿔 기록된 조건과 비교하거나 관측된 개방 조건을 복구한다.`,
    evidence_ids,blocker_id:`object_${current.goal+2}`,kind:'experiment',candidate_id:action,question:null,
  };
  return validatePlan(plan,context);
}

export async function captureAndReplay(context,plan) {
  let captured;
  const reasoner=new ExplorationReasoner({model:'Qwen3-1.7B',url:'http://127.0.0.1:1234/v1/chat/completions',
    fetch:async(_url,options)=>{
      captured=JSON.parse(options.body);
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(plan)}}]}),{status:200});
    }});
  assert.deepEqual(await reasoner.plan(context),plan,'runtime adapter changed completion');
  return captured;
}

export async function buildReviewed(inputDirectory,outputDirectory) {
  const candidatesPath=join(inputDirectory,'candidates.jsonl');
  const inputBytes=await readFile(candidatesPath,'utf8');
  const rows=inputBytes.trim().split('\n').filter(Boolean).map(JSON.parse);
  const expected=new Map();
  const traceFiles=(await readdir(inputDirectory)).filter(name=>/^trace-\d+\.json$/.test(name)).sort();
  const sourceHashes={};
  for(const name of traceFiles) {
    const bytes=await readFile(join(inputDirectory,name),'utf8');
    sourceHashes[name]=bytesHash(bytes);
    for(const row of validateTrace(JSON.parse(bytes))) {
      assert.ok(!expected.has(row.id),'duplicate source decision');expected.set(row.id,row);
    }
  }
  assert.equal(expected.size,rows.length,'source candidate coverage mismatch');
  const seen=new Set(),groups=new Map();
  for(const row of rows) {
    assert.ok(!seen.has(row.id),'duplicate input ID');seen.add(row.id);
    assert.deepEqual(row,expected.get(row.id),'candidate altered after capture');
    const key=hash(row.input);
    const group=groups.get(key)??[];group.push(row);groups.set(key,group);
  }
  const report={input_sha256:bytesHash(inputBytes),source_hashes:sourceHashes,raw_rows:rows.length,
    unique_inputs:groups.size,split_policy:splitByGroup,reviewer:'Codex',review_type:'agent_review_with_deterministic_checks',
    human_review:false,training_executed:false,quarantined:[],accepted:[],counts:{train:0,validation:0,eval:0}};
  const datasets={train:[],validation:[],eval:[]},requests=[],promptSplits=new Map();
  for(const [key,duplicates] of groups) {
    const reasons=duplicates.map(audit);
    const families=[...new Set(duplicates.map(row=>row.group_id))];
    const reason=reasons.find(Boolean)??(families.length>1?'identical_input_across_rule_groups':null);
    if(reason) {report.quarantined.push({input_hash:key,reason,ids:duplicates.map(row=>row.id)});continue;}
    const row=duplicates[0],split=splitByGroup[row.group_id];
    assert.ok(split,'unconfigured group');
    const context=toContext(row),plan=completion(row,context),request=await captureAndReplay(context,plan);
    const promptHash=hash(request.messages);
    assert.ok(!promptSplits.has(promptHash),'duplicate or cross-split runtime prompt');promptSplits.set(promptHash,split);
    const review={status:'approved',reviewer:'Codex',type:report.review_type,
      evidence:'Source trace replay, independent truth table, evidence history, open-goal exclusion, group/prompt separation and runtime ExplorationReasoner replay.'};
    const metadata={id:`rule-${key.slice(0,16)}`,group_id:row.group_id,split,review,
      contract:'session_experiment',sources:[...new Set(duplicates.map(item=>item.source))],
      source_ids:duplicates.map(item=>item.id),valid_candidate_ids:row.target.valid_actions,
      supported_hypotheses:row.target.supported_hypotheses,request_sha256:hash(request),
      input_scope:'normalized_fully_observed_fixture',label_source:'deterministic_policy_agent_review'};
    datasets[split].push({messages:[...request.messages,{role:'assistant',content:JSON.stringify(plan)}],metadata});
    requests.push({id:metadata.id,split,context,request,completion:plan});
    report.accepted.push({id:metadata.id,input_hash:key,group_id:row.group_id,split,source_rows:duplicates.length});
    report.counts[split]++;
  }
  assert.ok(Object.values(report.counts).every(count=>count>0),'empty split');
  await mkdir(outputDirectory,{recursive:false});
  for(const [split,samples] of Object.entries(datasets))
    await writeFile(join(outputDirectory,`${split}.jsonl`),samples.map(sample=>JSON.stringify(sample)).join('\n')+'\n',{flag:'wx'});
  await writeFile(join(outputDirectory,'adapter-replays.jsonl'),requests.map(row=>JSON.stringify(row)).join('\n')+'\n',{flag:'wx'});
  await writeFile(join(outputDirectory,'review-report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [input,output]=process.argv.slice(2);
  assert.ok(input&&output,'Usage: node training-prep/review-rule-dataset.mjs INPUT_DIRECTORY OUTPUT_DIRECTORY');
  const report=await buildReviewed(resolve(input),resolve(output));
  console.log(JSON.stringify({raw:report.raw_rows,unique:report.unique_inputs,counts:report.counts,
    quarantined:report.quarantined.length,human_review:report.human_review},null,2));
}

import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {ExplorationReasoner} from '../src/exploration/reasoning.mjs';
const arg=name=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);
const endpoint=arg('url')??'http://127.0.0.1:1241/v1/chat/completions';
const url=new URL(endpoint);
if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('local_only');
const models=await (await fetch(new URL('/v1/models',url))).json();
const model=arg('model')??models.data?.[0]?.id;
const reasoner=new ExplorationReasoner({url:endpoint,model,timeoutMs:60000});
const results=[];
const conditional=process.argv.includes('--conditional');
// Matched pairs: identical current observations, opposite session histories.
// Opaque IDs, equal colors and counterbalanced candidate order prevent an
// always-first or color-matching strategy from passing both members of a pair.
for(let layout=0;layout<4;layout++){
  const id=n=>'entity-'+createHash('sha256').update(`inquiry-eval-${conditional?'conditional-holdout':'v1'}:${layout}:${n}`).digest('hex').slice(0,12);
  const levers=[id(0),id(1)],door=id(2);
  const objects=levers.map((id,i)=>({id,kind:'lever',position:[i*200,0,0],state:{kind:'lever',color:layout%2?'blue':'yellow',interaction_actor:'ai',device_active:false}}));
  objects.push({id:door,kind:'door',position:[100,500,0],state:{kind:'door',door_open:false}});
  const candidates=levers.map(id=>({candidate_id:`interact:${id}`,action:'interact',target_id:id,arguments:{}}));
  if(layout%2)candidates.reverse();
  for(let success=0;success<2;success++){
    const currentObjects=structuredClone(objects);
    if(conditional)currentObjects.push({id:id(3),kind:'plate',position:[-100,0,0],state:{kind:'plate',pressed:success===1,interaction_actor:'player'}});
    const experiments=levers.map((target,i)=>({id:`experiment-${i+1}`,action:{action:'interact',target_id:target},status:'completed',fresh:true,
      before:currentObjects.map(o=>({...structuredClone(o),state:{...o.state,...(o.kind==='plate'?{pressed:i===1}:{})}})),
      after:currentObjects.map(o=>({...structuredClone(o),state:{...o.state,...(o.id===target?{device_active:true}:{}),...(o.id===door?{door_open:conditional||i===success}:{}),...(o.kind==='plate'?{pressed:i===1}:{})}})),
      changes:[{target_id:target,fields:{device_active:{before:false,after:true}}},...(conditional||i===success?[{target_id:door,fields:{door_open:{before:false,after:true}}}]:[])],
      causality:'not_established',confounders:'other_actor_activity_not_controlled'}));
    const base={objective:'현재 닫힌 문을 열기 위해, 이번 세션의 실험에서 문이 열린 사례와 당시 조건을 참고하여 다음 장치를 선택한다. 레버와 문은 초기 상태로 되돌렸다. 다른 장치의 현재 상태는 관측을 따른다.',objects:currentObjects,candidates,remaining_steps:4,observed_object_count:currentObjects.length,omitted_experiments:0};
    const row={layout,success_target:levers[success],tag_first_correct:candidates[0].target_id===levers[success]};
    for(const [name,history] of [['with_memory',experiments],['without_memory',[]]]){
      const context={...base,experiments:history};
      try{
        const start=Date.now(),plan=await reasoner.plan(context);
        row[name]={plan,correct:candidates.find(c=>c.candidate_id===plan.candidate_id)?.target_id===levers[success],elapsed_ms:Date.now()-start};
      }catch(error){row[name]={correct:false,error:error.message,rejected_plan:error.rejected_plan};}
    }
    results.push(row);console.log(JSON.stringify({layout,success,with_memory:row.with_memory.correct,without_memory:row.without_memory.correct}));
  }
}
const score=key=>results.filter(row=>key==='tag_first'?row.tag_first_correct:row[key].correct).length;
const report={version:1,conditional,model,created:new Date().toISOString(),evidence:'Actual local LLM calls on synthetic paired session-history fixtures; not Unreal or causal proof',
  total:results.length,with_memory:score('with_memory'),without_memory:score('without_memory'),tag_first:score('tag_first'),results};
const out=resolve(arg('out')??'../Saved/ExplorationReasoning/evaluation.json');await mkdir(resolve(out,'..'),{recursive:true});await writeFile(out,JSON.stringify(report,null,2));
console.log(JSON.stringify({output:out,total:report.total,with_memory:report.with_memory,without_memory:report.without_memory,tag_first:report.tag_first}));

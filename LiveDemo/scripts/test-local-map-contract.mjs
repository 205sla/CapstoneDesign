// Real local model replay against recorded engine context. Never drives Unreal.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {LlamaPrefillDecisionClient} from '../src/jev-live/llama-prefill.mjs';
import {validateRoleIntent} from '../src/coordinator/structured-role.mjs';
import {diagnosticSourceHashes} from '../src/diagnostics.mjs';
const arg=name=>process.argv.find(a=>a.startsWith(name+'='))?.slice(name.length+1);
const root=fileURLToPath(new URL('..',import.meta.url));
if(!arg('--trace'))throw Error('--trace=<recorded events.jsonl> required');
const tracePath=resolve(arg('--trace')),source=await readFile(tracePath,'utf8');
const rows=source.trim().split('\n').map(JSON.parse);
const actual=rows.filter(r=>r.event==='dialogue.turn_context').at(-1)?.data.context;
if(!actual)throw Error('recorded_public_context_missing');
const suitePath=resolve(root,arg('--suite')??'quality/local-live-map-contract.json'),suiteSource=await readFile(suitePath,'utf8');
const suite=JSON.parse(suiteSource),group=arg('--group')??'development';
if(!Array.isArray(suite[group]))throw Error('unknown_group');
const targets={ai_lever:actual.objects.find(o=>o.state?.kind==='lever'&&o.state.interaction_actor==='ai')?.id,
 human_lever:actual.objects.find(o=>o.state?.kind==='lever'&&o.state.interaction_actor==='player')?.id,
 person:actual.objects.find(o=>o.state?.role==='player')?.id};
if(Object.values(targets).some(x=>!x))throw Error('recorded_scene_roles_missing');
const baseline=arg('--baseline');let Client=LlamaPrefillDecisionClient;
if(baseline){
 const directory=resolve(baseline);
 const dataUrl=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
 const rewrite=(source,original)=>source.replace(/from (['"])(\.[^'"]+)\1/g,(_all,quote,path)=>'from '+JSON.stringify(new URL(path,original).href));
 const chat=await readFile(join(directory,'local-chat-decision.mjs'),'utf8');
 const chatUrl=dataUrl(rewrite(chat,new URL('../src/jev-live/local-chat-decision.mjs',import.meta.url)));
 const native=await readFile(join(directory,'llama-prefill.mjs'),'utf8');
 const rewritten=rewrite(native.replace("'./local-chat-decision.mjs'",JSON.stringify(chatUrl)),new URL('../src/jev-live/llama-prefill.mjs',import.meta.url));
 Client=(await import(dataUrl(rewritten))).LlamaPrefillDecisionClient;
}
const name=arg('--label')??(baseline?'before':'after');
const dir=join(root,'docs/coordinator/evidence/20261119-local-contract-repair',`${Date.now()}-${name}-${group}`);await mkdir(dir,{recursive:true});
const prefill=process.argv.includes('--prefill');
const config={trace:tracePath,trace_sha256:createHash('sha256').update(source).digest('hex'),suite:suitePath,prefill,
 suite_sha256:createHash('sha256').update(suiteSource).digest('hex'),group,name,baseline:baseline??null,
 actual_engine_context:true,synthetic_text:true,engine_execution:false,source_sha256:diagnosticSourceHashes()};
await writeFile(join(dir,'configuration.json'),JSON.stringify(config,null,2));
const trace=[],client=new Client({url:arg('--url')??'http://127.0.0.1:18346/v1',model:arg('--model')??'live-local',prefill,diagnose:(event,data)=>trace.push({event,...data})});
await client.probe();const results=[];
for(const c of suite[group]){
 let context=structuredClone(actual),expectedTargets={...targets};context.turn_id='map-test-'+c.id;context.context_id='map-context-'+c.id;
 if(c.profile==='renamed'){
  const aliases=Object.fromEntries(Object.entries(targets).map(([k,v])=>[v,'unseen-'+k]));
  const remap=v=>typeof v==='string'?(aliases[v]??v):Array.isArray(v)?v.map(remap):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,v])=>[k,remap(v)])):v;
  context=remap(context);expectedTargets=Object.fromEntries(Object.entries(targets).map(([k,v])=>[k,aliases[v]]));
  for(const o of context.objects)if([expectedTargets.ai_lever,expectedTargets.human_lever].includes(o.id)){
   o.label=o.id===expectedTargets.ai_lever?'Handle_NPC':'Handle_Human';o.state.color='cyan';
  }
 }
 if(c.profile==='other_scope'){
  context.scope='independent-scope';context.objects=context.objects.filter(o=>o.id!==targets.ai_lever);
  context.condition_catalog=context.condition_catalog.filter(p=>!JSON.stringify(p).includes(targets.ai_lever));
 }
 const body={text:c.text,context,history:c.history??[]},offset=trace.length;let role,error;
 if(prefill){
  // Synthetic partial-transcript warming; never a human-audio timing claim.
  client.queuePrefill({...body,text:c.text.slice(0,Math.max(1,Math.floor(c.text.length/2)))});
  const deadline=performance.now()+5000;
  while(client.timer||client.warming){if(performance.now()>deadline)throw Error('test_prefill_timeout');await new Promise(r=>setTimeout(r,10));}
 }
 const start=performance.now();
 try{role=await client.interpret(body);validateRoleIntent(role,context);}catch(e){error=e.code??e.message;}
 const ok=!error&&Object.entries(c.expect).every(([k,v])=>k==='target'?role.target_ids.includes(expectedTargets[v]):role[k]===v);
 const result={id:c.id,profile:c.profile??'recorded',text:c.text,expect:c.expect,ok,role,error,elapsed_ms:performance.now()-start};results.push(result);
 await writeFile(join(dir,c.id+'.json'),JSON.stringify({input:body,result,trace:trace.slice(offset)},null,2));
 console.log(JSON.stringify({id:c.id,ok,intent:role?.intent,goal:role?.goal,error,ms:Math.round(result.elapsed_ms)}));
}
client.stopPrefill?.();
const times=results.map(r=>r.elapsed_ms).sort((a,b)=>a-b);
const summary={...config,passed:results.filter(r=>r.ok).length,total:results.length,
 median_ms:(times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2,
 repairs:trace.filter(e=>e.event==='local.repair_started').length,results};
await writeFile(join(dir,'summary.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({dir,passed:summary.passed,total:summary.total,median_ms:summary.median_ms,repairs:summary.repairs}));
if(results.some(r=>!r.ok))process.exitCode=1;

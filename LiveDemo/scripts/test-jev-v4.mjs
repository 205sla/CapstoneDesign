import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {roleContext,validateRoleIntent} from '../src/coordinator/structured-role.mjs';
import {JevClient,interpretTurn as currentInterpretTurn} from '../src/jev-live/decision.mjs';
import {LocalChatDecisionClient} from '../src/jev-live/local-chat-decision.mjs';
import {LlamaPrefillDecisionClient} from '../src/jev-live/llama-prefill.mjs';
import {diagnosticSourceHashes} from '../src/diagnostics.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const arg=name=>process.argv.find(a=>a.startsWith(name+'='))?.slice(name.length+1);
const group=arg('--group')??(process.argv.includes('--heldout')?'heldout':'development');
const phase=process.argv.includes('--recheck')?'regression':group;
const suite=arg('--suite')??'quality/jev-v4-synthetic.json';
const suiteDefinition=JSON.parse(await readFile(join(root,suite)));
const cases=suiteDefinition[group];
if(!Array.isArray(cases))throw Error('unknown_case_group');
// A preserved local source snapshot permits paired before/after evaluation.
// Resolve its sole relative dependency against the real implementation folder.
const baseline=arg('--baseline');
const source=baseline?(await readFile(join(root,baseline),'utf8')).replace("'../coordinator/structured-role.mjs'",JSON.stringify(new URL('../src/coordinator/structured-role.mjs',import.meta.url).href)):null;
const localModel=arg('--local-model');
const llamaPrefill=process.argv.includes('--llama-prefill');
if(llamaPrefill&&!localModel)throw Error('--llama-prefill requires --local-model');
if(localModel&&baseline)throw Error('baseline_is_jev_only');
const interpretTurn=localModel?(client,body,options)=>client.interpret(body,options):source?(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).interpretTurn:currentInterpretTurn;
const dir=join(root,'docs/coordinator/evidence',localModel?'live-local-chat':'20261113-jev-v4',`${Date.now()}-${phase}`);await mkdir(dir,{recursive:true});
const trace=[],diagnose=(event,data)=>trace.push({event,...data});
await writeFile(join(dir,'configuration.json'),JSON.stringify({suite,group,phase,llamaPrefill,localModel:localModel??null,localUrl:arg('--local-url')??null,source_sha256:diagnosticSourceHashes()},null,2));
const client=localModel?new (llamaPrefill?LlamaPrefillDecisionClient:LocalChatDecisionClient)({model:localModel,url:arg('--local-url')??(llamaPrefill?'http://127.0.0.1:18346/v1':'http://127.0.0.1:1234/v1'),diagnose}):new JevClient({diagnose});
await client.probe();
const o=mockObservation({session_id:'jev-synthetic',map_instance_id:'different-room',observer_id:'agent'});
const template=o.known_objects[0];
o.known_objects=[
 {id:'person',label:'사용자',kind:'character',state:{kind:'character',role:'player',interaction_actor:'none'},position:[150,0,0]},
 {id:'pad',label:'회색 발판',kind:'pressure_plate',state:{kind:'plate',interaction_actor:'ai'},position:[20,450,0]},
 {id:'lever',label:'민트 레버',kind:'interactable',state:{kind:'lever',color:'mint',interaction_actor:'ai'},position:[350,30,0]},
 {id:'human-lever',label:'보라색 레버',kind:'interactable',state:{kind:'lever',color:'purple',interaction_actor:'player'},position:[400,50,0]},
 {id:'gate',label:'문',kind:'door',state:{kind:'door',open:false,permanently_open:false},position:[700,0,0]}
].map(x=>({...structuredClone(template),...x,visibility:'visible'}));
if(suiteDefinition.objects)o.known_objects=suiteDefinition.objects.map(x=>({...structuredClone(template),...x,visibility:'visible'}));
const context={...roleContext(o,{agreement:null}),turn_id:'synthetic',context_id:'synthetic-context'};
const results=[];
for(const c of cases){
 const start=performance.now();let role,error;const offset=trace.length;
 try{role=await interpretTurn(client,{text:c.text,context,history:c.history??[]});validateRoleIntent(role,context);}catch(e){error=e.message;}
 const e=c.expect,releaseIds=[...(role?.release_on??[]),...(role?.hold_purpose?.completion_on??[]),...(role?.hold_purpose?.safe_release_on??[])];
 const ok=!error&&Object.entries(e).every(([k,v])=>k==='target'?role.target_ids.includes(v):k==='join'?role.join_player_id===v:k==='release_key'?releaseIds.some(id=>{const p=context.condition_catalog.find(x=>x.id===id)?.condition;return p?.key===v&&p.equals===true;}):role[k]===v);
 const result={id:c.id,text:c.text,expect:e,ok,elapsed_ms:Math.round(performance.now()-start),role,error};results.push(result);
 await writeFile(join(dir,c.id+'.json'),JSON.stringify({result,trace:trace.slice(offset)},null,2));console.log(JSON.stringify({id:c.id,ok,intent:role?.intent,goal:role?.goal,target:role?.target_ids,error,elapsed_ms:result.elapsed_ms}));
}
await writeFile(join(dir,'summary.json'),JSON.stringify({group,phase,suite,model:client.model,backend:client.backend??'jev',baseline:baseline??null,synthetic_only:true,engine:false,passed:results.filter(r=>r.ok).length,total:results.length,results},null,2));
console.log(JSON.stringify({dir,passed:results.filter(r=>r.ok).length,total:results.length}));if(results.some(r=>!r.ok))process.exitCode=1;

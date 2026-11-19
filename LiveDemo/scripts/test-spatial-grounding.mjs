// Real action-model interpretation/plan test with synthetic public observations.
// No engine dispatch, voice, hidden game state or human interaction is simulated as evidence.
import {EventEmitter} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {cases,context,validateCase,expected} from '../quality/spatial-grounding/cases.mjs';
import {CooperativeMemory} from '../src/coordinator/cooperative-memory.mjs';
const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
const live=fileURLToPath(new URL('../',import.meta.url)),source=arg('baseline')?resolve(arg('baseline'),'LiveDemo'):live;
const out=resolve(arg('output'));await mkdir(out,{recursive:false});
const {CooperativeController}=await import(pathToFileURL(join(source,'src/coordinator/cooperative-controller.mjs')));
const {OpenAIActionModel}=await import(pathToFileURL(join(source,'src/coordinator/openai-action-model.mjs')));
const requestedIds=arg('cases')?.split(',');
const selected=cases.filter(c=>requestedIds?requestedIds.includes(c.id):c.set===(arg('set')??'development'));
if(!selected.length||requestedIds?.some(id=>!selected.some(c=>c.id===id)))throw new Error('Unknown or empty case selection');
const observations=new Map(selected.map(c=>[c.id,validateCase(c)]));
const hashes={};
for(const name of ['quality/spatial-grounding/cases.mjs','src/coordinator/cooperative-model.mjs','src/coordinator/cooperative-controller.mjs','src/coordinator/contracts.mjs','src/coordinator/spatial-context.mjs']){
 const path=join(name.startsWith('quality/')?live:source,name);try{hashes[name]=createHash('sha256').update(await readFile(path)).digest('hex');}catch(e){if(e.code!=='ENOENT')throw e;}
}
const report={model:arg('model')??'gpt-6.1-terra',reasoning:'high',baseline:!!arg('baseline'),set:requestedIds?'selected':arg('set')??'development',source_hashes:hashes,
 evidence:'real model, synthetic observations, no engine dispatch/voice/human',cases:[]};
await writeFile(join(out,'expectations.json'),JSON.stringify(selected,null,2));
let next=0;
async function worker(){while(next<selected.length){const c=selected[next++],observation=observations.get(c.id),events=[];
 const current={utterance_id:'turn-'+c.id,speaker:c.speaker??'user',text:c.text,order:1};
 const owner=Object.assign(new EventEmitter(),{context,memory:{utterances:c.ack?[{utterance_id:'old',speaker:'assistant',text:'앞선 조작은 끝났어.'},current]:[current]},results:[]});
 const controller=new CooperativeController(owner,{schedule:false});
 const input=controller.input(current.speaker,observation,current.speaker==='user'?[current]:[],current.speaker==='assistant'?[current]:[]);
 const model=new OpenAIActionModel({keyFile:arg('key-file'),model:report.model,reasoningEffort:'high',onDiagnostic:(event,data)=>events.push({event,data})});
 const start=Date.now();let answer,error;
 try{answer=await model.cooperate(input,{signal:AbortSignal.timeout(180000),evaluationId:'spatial-'+c.id});}catch(e){error={code:e.code??e.name,message:e.message};}
 let planError=null;
 if(answer?.plan){try{new CooperativeMemory().validatePlan(answer.plan,observation);}catch(e){planError=e.code??e.message;}}
 const spatialPassed=!error&&expected(c,answer);
 const result={id:c.id,expected:{want:c.want,target:c.target??null},spatial_passed:spatialPassed,
  passed:spatialPassed&&!planError,plan_error:planError,answer,error,elapsed_ms:Date.now()-start};
 report.cases.push(result);await writeFile(join(out,c.id+'.json'),JSON.stringify({case:c,observation,input,events,...result},null,2));
 await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(result));
}}
await Promise.all([worker(),worker()]);
report.summary={passed:report.cases.filter(c=>c.passed).length,spatial_passed:report.cases.filter(c=>c.spatial_passed).length,
 total:selected.length,errors:report.cases.filter(c=>c.error).length,invalid_plans:report.cases.filter(c=>c.plan_error).length};
await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report.summary));
process.exitCode=report.summary.passed===report.summary.total?0:1;

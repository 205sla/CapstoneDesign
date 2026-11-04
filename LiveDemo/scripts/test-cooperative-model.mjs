import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
import {cases,holdoutCases,contextInput} from '../quality/companion-context-cases.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const path=resolve(arg('output')??'../Saved/CoopReadiness20261104/model-cooperative-dev-01.json');
const world=JSON.parse(await readFile(new URL('../test/fixtures/puzzle-lab-human-context.json',import.meta.url),'utf8'));
const report={at:new Date().toISOString(),evidence:'actual selected action AI, authored public context; former heldout is now DEVELOPMENT; model and endpoint identify the backend',sources:{},results:[]};
for(const name of ['src/coordinator/cooperative-controller.mjs','src/coordinator/cooperative-model.mjs','src/coordinator/cooperative-memory.mjs']) {
 report.sources[name]=createHash('sha256').update(await readFile(new URL('../'+name,import.meta.url))).digest('hex');
 const destination=resolve(path+'.sources',name);await mkdir(dirname(destination),{recursive:true});await copyFile(new URL('../'+name,import.meta.url),destination);
}
const model=arg('reference-key-file')?await referenceModel({model:arg('model')??'gpt-6-luna',keyFile:arg('reference-key-file'),reasoningEffort:arg('reasoning')??'none'}):new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:arg('model')??'google/gemma-4-12b-qat',profile:'reliable_lab',reasoningEffort:'none',maxOutputTokens:512});
report.model=model.model;report.endpoint=model.url;report.reasoning_effort=model.reasoningEffort;
const selected=[...cases,...holdoutCases].filter(c=>!arg('cases')||arg('cases').split(',').includes(c.id));
await mkdir(dirname(path),{recursive:true});
for(const test of selected){
 const before=contextInput({...test,absent:null,playerOnly:null},world),input=contextInput(test,world);
 const c=Object.assign(new EventEmitter(),{context:{session_id:input.session_id,map_instance_id:input.map_instance_id},
  memory:{utterances:input.dialogue},operation:input.current_execution,results:input.recent_results,diagnose:()=>{}});
 const controller=new CooperativeController(c,{schedule:false}),result={id:test.id,expected:test.expected,started_ms:Date.now()};
 try{
  result.history=[];c.memory.utterances=[];
  for(const [index,rawTurn] of input.dialogue.entries()){
   const turn={...rawTurn,order:index+1};
   c.memory.utterances.push(turn);
   const priorInput=controller.input(turn.speaker==='assistant'?'assistant':'user',before.observation,turn.speaker==='user'?[turn]:[],turn.speaker==='assistant'?[turn]:[]);
   const prior=await model.cooperate(priorInput);result.history.push({input:priorInput,output:prior});
   if(['propose','offer_choices'].includes(prior.intent))controller.memory.propose(prior.plan,[turn],before.observation,prior.intent==='offer_choices');
   else if(['request','revise'].includes(prior.intent)&&!controller.memory.gateMeaning(prior))controller.memory.authorize(prior.plan,[turn],before.observation);
   else if(prior.intent==='cancel')controller.memory.clear('cancelled');
  }
  if(test.completed&&controller.memory.agreement){
   for(const past of input.recent_results){const step=controller.memory.agreement?.steps.find(s=>s.target_id===past.action.target_id&&s.action===past.action.action);
    if(step){controller.memory.authorizeSignal(step.key,[{utterance_id:'recorded-signal',speaker:'user',text:'historical engine-linked execution'}],before.observation);controller.memory.start(step.key,past.operation_id,before.observation);controller.memory.execution(past);}}
  }
  const invalid=controller.memory.observe(input.observation);controller.invalidation=invalid;
  const turn={utterance_id:'current-user',order:input.dialogue.length+1,speaker:'user',text:test.text};c.memory.utterances=[...input.dialogue,turn];
  result.input=controller.input('user',input.observation,[turn],[]);result.output=await model.cooperate(result.input);
  const d=result.output;
  result.gate=controller.memory.gateMeaning(d);
  if(d.intent==='ask'||result.gate)result.actual='ask';
  else if(d.intent==='cancel')result.actual='cancel';
  else if(d.next_step!==null){
   if(d.intent==='accept')controller.memory.accept(d.proposal_id,[turn],input.observation);
   if(['request','revise'].includes(d.intent))controller.memory.authorize(d.plan,[turn],input.observation);
   const plan=controller.memory.agreement;
   const step=controller.memory.eligible(input.observation,{includeSignals:d.basis==='agreement_signal'}).find(s=>s.key===d.next_step);
   result.actual=!step?'rejected_unauthorized':test.holding?'replace':step?`${step.action}:${step.target_id}`:'invalid_step';
  }else result.actual='keep_current';
  result.ok=result.actual===test.expected;
 }catch(e){result.error=e.code??e.message;result.ok=false;}
 result.duration_ms=Date.now()-result.started_ms;controller.close();report.results.push(result);await writeFile(path,JSON.stringify(report,null,2));
 console.log(`${result.ok?'PASS':'FAIL'} ${test.id} ${result.actual??result.error}`);
}
report.passed=report.results.filter(r=>r.ok).length;report.total=report.results.length;await writeFile(path,JSON.stringify(report,null,2));
process.exitCode=report.passed===report.total?0:1;

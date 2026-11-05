// Explicit opt-in to the installed loopback model. No engine, microphone or Live.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {validate} from '../src/coordinator/contracts.mjs';
import {cases as developmentCases, holdoutCases, contextInput} from '../quality/companion-context-cases.mjs';
const arg = n => process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const output = resolve(arg('output') ?? '../Saved/CompanionCoop20261103/model-first.json');
const cases=process.argv.includes('--holdout')?holdoutCases:developmentCases;
const {ChatActionModel} = await import(arg('module') ? pathToFileURL(resolve(arg('module'))) : '../src/coordinator/chat-action-model.mjs');
const world=JSON.parse(await readFile(new URL('../test/fixtures/puzzle-lab-human-context.json',import.meta.url),'utf8'));
const report={at:new Date().toISOString(),evidence:'real local action model with authored public observations; no engine/Live/human test',
  model:'google/gemma-4-12b-qat',profile:'reliable_lab',split:process.argv.includes('--holdout')?'heldout_admission':'development',module_override:arg('module')??null,source_sha256:{},results:[]};
for(const f of ['quality/companion-context-cases.mjs','src/coordinator/chat-action-model.mjs','src/coordinator/voice-model-profile.mjs','src/coordinator/cooperation-policy.mjs'])
  report.source_sha256[f]=createHash('sha256').update(await readFile(new URL('../'+f,import.meta.url))).digest('hex');
const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:report.model,profile:report.profile,reasoningEffort:'none',maxOutputTokens:512});
await mkdir(dirname(output),{recursive:true});
for(const c of cases){
  const input=contextInput(c,world), began=performance.now(), result={id:c.id,expected:c.expected,input};
  try {
    validate('decision_input',input);
    result.decision=await model.decide(input);
    result.actual=result.decision.kind==='action'?`${result.decision.action.action}:${result.decision.action.target_id}`:result.decision.kind;
    result.ok=result.actual===c.expected;
  }catch(e){result.error=e.code??e.message;result.ok=false;}
  result.ms=Math.round(performance.now()-began);report.results.push(result);
  await writeFile(output,JSON.stringify(report,null,2));console.log(`${result.ok?'PASS':'FAIL'} ${c.id} ${result.actual??result.error}`);
}
report.passed=report.results.filter(r=>r.ok).length;report.total=report.results.length;
await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

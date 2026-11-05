import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {referenceModel} from './cooperative-reference-model.mjs';
import {auditCompanionClaims} from '../src/coordinator/companion-claims.mjs';
const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
const path=resolve(arg('cases')),output=resolve(arg('output')),raw=await readFile(path,'utf8'),suite=JSON.parse(raw);
await mkdir(dirname(output),{recursive:true});
const diagnostics=[],model=await referenceModel({configFile:arg('config'),local:process.argv.includes('--local'),localModel:arg('model'),localUrl:arg('model-url'),localReasoningEffort:arg('reasoning'),keyFile:arg('key-file'),model:arg('model')??'gpt-6.1-terra',reasoningEffort:arg('reasoning')??'high',timeoutMs:Number(arg('timeout-ms')??60000),onDiagnostic:(event,data)=>diagnostics.push({event,data})});
const report={suite:suite.name,kind:suite.kind,expectations_sha256:createHash('sha256').update(raw).digest('hex'),model:model.model,reasoning_effort:model.reasoningEffort,started_at:new Date().toISOString(),results:[]};
report.backend=model.backend;report.profile=model.profile;report.timeout_ms=model.timeoutMs;
for(const c of suite.cases){
 const start=performance.now(),mark=diagnostics.length,r={id:c.id,expected:c.expected,input:c.input};report.results.push(r);
 try{
  const a=r.answer=await (c.speech?model.verifySpeech(c.input):model.cooperate(c.input)),e=c.expected;
  if(e.intents)assert.ok(e.intents.includes(a.intent),`intent ${a.intent}`);
  if(Object.hasOwn(e,'transition'))assert.equal(a.hold_transition,e.transition);
  if(e.target){assert.equal(a.plan.steps[0].target_id,e.target);assert.equal(a.plan.steps[0].action,e.action);}
  if(e.offer)assert.equal(a.compiled_offer?.utterance_id,e.offer);
  if(e.noPlan)assert.equal(a.plan,null);
  if(e.question)assert.ok(a.question?.trim().length);
  if(Object.hasOwn(e,'physical'))assert.deepEqual(a.physical_claims.map(c=>[c.phase,c.action,c.target_id]),e.physical);
  if(e.role)assert.ok(a.role_claims.some(c=>c.actor===e.role[0]&&c.action===e.role[1]&&c.target_id===e.role[2]));
  if(Object.hasOwn(e,'roleCount'))assert.equal(a.role_claims.length,e.roleCount);
  if(e.world)assert.ok(a.state_claims.some(c=>c.kind===e.world[0]&&c.target_id===e.world[1]));
  if(e.verdict){if(c.speech)assert.equal(a.verdict,e.verdict);else {r.audit=auditCompanionClaims(a,{public_at_speech:c.input.observation.objects.map(o=>({...o,visibility:'visible'}))});assert.ok(r.audit.some(v=>v.verdict===e.verdict));}}
  r.ok=true;
 }catch(error){r.ok=false;r.error=error.message;}
 r.duration_ms=Math.round(performance.now()-start);r.diagnostics=diagnostics.slice(mark);
 await writeFile(output,JSON.stringify(report,null,2));console.log(r.ok?'PASS':'FAIL',r.id,r.duration_ms,r.error??'');
}
report.finished_at=new Date().toISOString();report.total=report.results.length;report.passed=report.results.filter(r=>r.ok).length;
await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

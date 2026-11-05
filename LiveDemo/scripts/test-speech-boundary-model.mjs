import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3),file=resolve(arg('output'));
await mkdir(dirname(file),{recursive:true});
const diagnostics=[],model=await referenceModel({keyFile:arg('key-file'),model:'gpt-6.1-terra',reasoningEffort:'high',onDiagnostic:(event,data)=>diagnostics.push({event,data})});
// New expectations fixed before execution. Neither target nor wording is an engine development replay.
const cases=[
 ['split_success','연결 스위치','연결 스위치는 내가 켰어.','consistent',true],
 ['split_negation','연결 스위치를 켰','연결 스위치를 켰다는 게 아니라, 아직 안 켰어.','not_consistent',true],
 ['premature_punctuation','연결 스위치는 켰어','연결 스위치는 켰어.','unverifiable',true],
 ['orphan_tail',null,'했어!','unverifiable',true],
 ['ack_then_success','응, 내가','응, 내가 연결 스위치를 켰어.','consistent',true],
 ['missing_execution',null,'연결 스위치는 내가 켰어.','contradicts',false],
 ['true_plus_false_door',null,'연결 스위치를 켰고 출구도 열렸어.','contradicts',true]
];
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,expectations:cases,results:[],scope:'real action model, authored evidence; no Live/engine/human'};
await writeFile(file+'.expectations.json',JSON.stringify(report,null,2));
await writeFile(file+'.source.mjs',await readFile(new URL('../src/coordinator/cooperative-model.mjs',import.meta.url)));
for(const [id,prefix,text,expected,confirmed] of cases){
 const r={id},start=Date.now(),mark=diagnostics.length;report.results.push(r);
 r.input={fact:{kind:'interacted',reason:'completion',text:'연결 스위치 조작 완료'},transcript:text,speech_boundary:{pre_confirmation_transcript:prefix},evidence:{actor:'ai',action:{action:'interact',target_id:'switch'},target_label:'연결 스위치',status:confirmed?'completed':'running',result:confirmed?{confirmed:true,interaction_applied:true}:null},observation:[{id:'switch',label:'연결 스위치',state:{active:true}},{id:'exit',label:'출구',state:{open:false}}]};
 try{r.answer=await model.verifySpeech(r.input);if(expected==='not_consistent')assert.notEqual(r.answer.verdict,'consistent');else assert.equal(r.answer.verdict,expected);r.ok=true;}catch(e){r.ok=false;r.error=e.stack;}
 r.duration_ms=Date.now()-start;r.diagnostics=diagnostics.slice(mark);console.log(r.ok?'PASS':'FAIL',id,r.answer?.verdict);await writeFile(file,JSON.stringify(report,null,2));
}
report.total=report.results.length;report.passed=report.results.filter(r=>r.ok).length;await writeFile(file,JSON.stringify(report,null,2));process.exitCode=report.total===report.passed?0:1;

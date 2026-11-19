import fs from 'node:fs/promises';
import {analyzeExpression} from '../src/expressions/decisions.mjs';
const arg=name=>process.argv.find(s=>s.startsWith(`--${name}=`))?.slice(name.length+3);
const keyFile=arg('key-file');if(!keyFile)throw Error('--key-file required (secret is never logged)');
let apiKey=(await fs.readFile(keyFile,'utf8')).trim();
const source=arg('source')??'ai';
const cases=JSON.parse(await fs.readFile(new URL(source==='user'?'../test/fixtures/listener-expression-cases.json':'../test/fixtures/expression-cases.json',import.meta.url),'utf8'));
const results=[];
try {
  for(const group of ['development','heldout'])for(const sample of cases[group]){
    const start=performance.now();let row;
    try{const answer=await analyzeExpression(sample.text,{apiKey,source,signal:AbortSignal.timeout(10000)});row={group,id:sample.id,allowed:sample.allowed,...answer,passed:sample.allowed.includes(answer.expression_id),latency_ms:Math.round(performance.now()-start)};}
    catch(error){row={group,id:sample.id,passed:false,error:/^expression_[a-z0-9_]+$/.test(error.message)?error.message:'request_failed',latency_ms:Math.round(performance.now()-start)};}
    results.push(row);console.log(JSON.stringify(row));
  }
}finally{apiKey='';}
const output=arg('output');
const report={date:'2026-11-12 KST',model:'gpt-6-luna',endpoint:'/v1/decisions',cases_sha256:(await import('node:crypto')).createHash('sha256').update(JSON.stringify(cases)).digest('hex'),results,
  passed:results.filter(r=>r.passed).length,total:results.length,scope:'Synthetic text API classification; not speech timing or human gameplay'};
if(output)await fs.writeFile(output,JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:report.passed,total:report.total}));
if(results.some(r=>r.error))process.exitCode=1;

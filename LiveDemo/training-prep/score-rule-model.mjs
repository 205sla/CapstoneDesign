import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {validatePlan} from '../src/exploration/reasoning.mjs';

const [requestsPath,outputsPath,reportPath]=process.argv.slice(2);
assert.ok(reportPath,'Usage: node score-rule-model.mjs REQUESTS OUTPUTS REPORT');
const requestBytes=await readFile(requestsPath);
const requests=requestBytes.toString('utf8').trim().split('\n').map(JSON.parse);
const output=JSON.parse(await readFile(outputsPath,'utf8'));
assert.equal(output.request_sha256,createHash('sha256').update(requestBytes).digest('hex'),'evaluation request drift');
assert.equal(output.completed,true,'incomplete generation');
assert.equal(output.rows.length,requests.length);
const byId=new Map(requests.map(row=>[row.id,row]));
const seen=new Set(),scores={train:{total:0,format:0,action:0},validation:{total:0,format:0,action:0},eval:{total:0,format:0,action:0}};
const details=[];
for(const row of output.rows) {
  assert.ok(!seen.has(row.id));seen.add(row.id);
  const reference=byId.get(row.id);assert.ok(reference);assert.equal(reference.split,row.split);
  const item={id:row.id,split:row.split,format:false,action:false};
  scores[row.split].total++;
  try {
    assert.equal(row.finish_reason,'stop','truncated generation');
    const plan=validatePlan(JSON.parse(row.content),reference.context);
    item.format=true;
    item.action=plan.kind===reference.completion.kind && plan.candidate_id===reference.completion.candidate_id;
    item.hypothesis=plan.hypothesis;
    scores[row.split].format++;
    scores[row.split].action+=Number(item.action);
  } catch(error) {item.error=error.message;}
  details.push(item);
}
const report={scores,details,hypothesis_review:'requires semantic review of raw outputs; not inferred from format/action accuracy',
  metric:'strict JSON/runtime contract; action exact match on this release whose accepted labels each have one valid action'};
await writeFile(reportPath,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify(scores));

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {manifest,simulate,validateTrace} from '../training-prep/rule-discovery.mjs';
import {audit,toContext,completion,captureAndReplay,buildReviewed} from '../training-prep/review-rule-dataset.mjs';

const rows=validateTrace(simulate(manifest(1000,'R1')));
test('review excludes an experiment when the goal passage is already open',()=>{
  const row=rows.find(row=>row.input.history.at(-1).outputs[row.input.history.at(-1).goal]&&row.target.action!=='exit');
  assert.ok(row);
  assert.equal(audit(row),'open_goal_unnecessary_experiment');
});

test('release deduplicates inputs, separates groups and rejects tampered candidates',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'rule-review-'));
  try {
    const all=[];
    for(let index=0;index<20;index++) {
      const spec=manifest(1000+index,['R1','R2','R3'][index%3]);
      for(const order of [0,1]) {
        const trace=simulate(spec,order);
        await writeFile(join(directory,`trace-${index*2+order}.json`),JSON.stringify(trace));
        all.push(...validateTrace(trace));
      }
    }
    await writeFile(join(directory,'candidates.jsonl'),all.map(row=>JSON.stringify(row)).join('\n'));
    const output=join(directory,'reviewed');
    const report=await buildReviewed(directory,output);
    assert.deepEqual(report.counts,{train:8,validation:12,eval:8});
    assert.equal(report.quarantined.length,22);
    const prompts=new Set(),groups=new Map();
    for(const split of ['train','validation','eval']) {
      const samples=(await readFile(join(output,`${split}.jsonl`),'utf8')).trim().split('\n').map(JSON.parse);
      for(const sample of samples) {
        const prompt=JSON.stringify(sample.messages.slice(0,-1));
        assert.ok(!prompts.has(prompt));prompts.add(prompt);
        const group=sample.metadata.group_id;
        assert.ok(!groups.has(group)||groups.get(group)===split);groups.set(group,split);
      }
    }
    all[0].target.action='exit';
    await writeFile(join(directory,'candidates.jsonl'),all.map(row=>JSON.stringify(row)).join('\n'));
    await assert.rejects(buildReviewed(directory,join(directory,'tampered')),/candidate altered/);
  } finally {
    assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
    await rm(directory,{recursive:true,force:true});
  }
});
test('independent table rejects unsupported hypotheses and evidence IDs',()=>{
  const row=structuredClone(rows.at(-1));
  row.target.supported_hypotheses=[{outputs:['off','off']}];
  assert.throws(()=>audit(row),/unsupported hypothesis/);
  const evidence=structuredClone(rows.at(-1));evidence.target.evidence_ids.push('future');
  assert.throws(()=>audit(evidence),/evidence drift/);
});
test('conversion uses actual runtime prompt, schema and adapter with only past public evidence',async()=>{
  for(const family of ['R1','R2','R3']) {
    for(const row of validateTrace(simulate(manifest(61057,family)))) {
      if(audit(row)||row.input.history.length===1) continue;
      const context=toContext(row),plan=completion(row,context);
      const request=await captureAndReplay(context,plan);
      assert.equal(request.response_format.json_schema.name,'session_experiment');
      assert.equal(context.experiments.length,row.input.history.length-1);
      assert.ok(context.experiments.every(item=>item.after_revision<=row.input.history.at(-1).revision));
      assert.ok(plan.evidence_ids.every(id=>context.experiments.some(item=>item.id===id)));
      const input=JSON.stringify(request.messages);
      for(const privateField of ['rule_hash','supported_hypotheses','source_ids','group_id','seed'])
        assert.ok(!input.includes(privateField));
    }
  }
});

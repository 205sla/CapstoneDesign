import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest,simulate,validateTrace,validateGrammar,label,candidates,observation} from '../training-prep/rule-discovery.mjs';

test('finite grammar is solvable and identifiable using four input conditions',()=>{
  assert.deepEqual(validateGrammar(),{rules:8,conditions:4,distinct_signatures:8});
});
test('independent seeds and both exploration orders produce valid complete traces',()=>{
  for (const seed of [27183,61057,9031,2147483647]) {
    for (const family of ['R1','R2','R3']) {
      const spec=manifest(seed,family);
      assert.deepEqual(manifest(seed,family),spec);
      for (const order of [0,1]) {
        const trace=simulate(spec,order), rows=validateTrace(trace);
        assert.ok(trace.steps.at(-1).after.reached);
        assert.ok(rows.length<=12);
        for (const row of rows) {
          assert.ok(!JSON.stringify(row.input).includes('rule'));
          assert.ok(!JSON.stringify(row.input).includes('seed'));
          assert.ok(row.input.history.every(o=>o.revision<=row.input.history.at(-1).revision));
          assert.equal(row.review.status,'pending');
        }
      }
    }
  }
});
test('same public evidence produces the same label regardless of hidden rule',()=>{
  const initial={revision:0,inputs:[false,false],outputs:[false,false],goal:0,reached:false};
  assert.deepEqual(label([initial]).valid_actions,['toggle_0','toggle_1']);
  assert.equal(candidates([initial]).length,8);
  const single={...initial,revision:1,inputs:[true,false]};
  assert.equal(label([initial,single]).hypothesis_status,'ambiguous');
  assert.deepEqual(label([initial,single]).valid_actions,['toggle_1']);
});
test('public observation rejects hidden fields',()=>{
  const initial=observation(manifest(17,'R1'),[false,false],0);
  assert.throws(()=>label([{...initial,seed:17}]));
});
test('engine importer rejects simulation relabeling, broken transitions and failures',()=>{
  const trace=simulate(manifest(17,'R3'));
  const mislabeled=structuredClone(trace);mislabeled.source='unreal';
  assert.throws(()=>validateTrace(mislabeled),/provenance/);
  const wrong=structuredClone(trace);wrong.steps[0].after.outputs=[true,true];
  assert.throws(()=>validateTrace(wrong),/transition mismatch/);
  const failed=structuredClone(trace);failed.steps[0].execution='failed';
  assert.throws(()=>validateTrace(failed),/separate review/);
  const future=structuredClone(trace);future.steps[1].before.revision=900;
  assert.throws(()=>validateTrace(future),/continuity/);
});

test('engine trace contract rejects overlapping operation times and false exit evidence',()=>{
  // Synthetic contract fixture only. Actual engine runs are recorded separately.
  const trace=simulate(manifest(17,'R3'));
  trace.source='unreal';
  trace.capture={engine_version:'fixture',project_revision:'fixture',raw_log:'fixture',execution_mode:'controlled_capsule_sweep'};
  trace.steps.forEach((step,index)=>Object.assign(step,{operation_id:`op-${index}`,started_ms:index*10,
    applied_ms:index*10+1,observed_ms:index*10+2,position:[0,0,90],exit_overlap:step.after.reached}));
  assert.ok(validateTrace(trace).length);
  const overlap=structuredClone(trace);overlap.steps[1].started_ms=1;
  assert.throws(()=>validateTrace(overlap),/overlapping operations/);
  const exit=structuredClone(trace);exit.steps.at(-1).exit_overlap=false;
  assert.throws(()=>validateTrace(exit),/exit evidence mismatch/);
});

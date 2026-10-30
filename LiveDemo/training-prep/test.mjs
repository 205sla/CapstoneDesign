import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {buildDataset,verifyCandidate,prepareInput,hash} from './dataset.mjs';
import {generateScenarios,scoreDecision} from './scenarios.mjs';

{

async function candidate() {
  const fixture = JSON.parse(await readFile(new URL('../test/fixtures/voice-incidents/button-after-lever.json',import.meta.url),'utf8'));
  const input = {...fixture.input,request_phase:'admission'};
  const model_options = {model:'offline-test',profile:'default'};
  let request;
  const model = new ChatActionModel({...model_options,url:'http://localhost:1234/v1/chat/completions',
    fetchImpl:async (_url,init)=>{request=JSON.parse(init.body);throw new Error('capture');}});
  await assert.rejects(()=>model.decide(input));
  assert.ok(request);
  return {format_version:1,contract_version:1,id:'sample',group_id:'new-map-family',scenario_id:'new-scenario',
    split:'train',input,model_options,request,completion:JSON.stringify({kind:'ask',question:'어떤 버튼인가요?'}),
    review:{status:'approved',reviewer:'test-fixture',evidence:'synthetic test only'}};
}
const heldout = [{group_id:'legacy-puzzle-lab',scenario_id:'reserved',request:{messages:[]}}];

test('reviewed raw model reply replays through the real adapter offline',async()=>{
  const row=await candidate();
  const prepared=await prepareInput(row);
  assert.deepEqual(prepared.request,row.request);
  const sample=await verifyCandidate(row);
  assert.equal(sample.messages.at(-1).content,row.completion);
  assert.equal((await buildDataset([row],heldout)).train.length,1);
});
test('unreviewed and invalid candidate decisions cannot enter training',async()=>{
  const row=await candidate();
  await assert.rejects(()=>verifyCandidate({...row,review:{status:'pending'}}),/review_required/);
  await assert.rejects(()=>verifyCandidate({...row,completion:'{"kind":"action","candidate_id":"invented"}'}));
});
test('prompt drift and mixed contract versions are rejected',async()=>{
  const row=await candidate();
  const drift=structuredClone(row);drift.request.messages[0].content+=' changed';
  await assert.rejects(()=>verifyCandidate(drift));
  await assert.rejects(()=>verifyCandidate({...row,contract_version:2}),/unsupported_version/);
});
test('reserved evaluation family and scenario cannot become training data',async()=>{
  const row=await candidate();
  for(const change of [{group_id:'legacy-puzzle-lab'},{scenario_id:'reserved'}]) {
    const result=await buildDataset([{...row,...change}],heldout);
    assert.equal(result.train.length,0);assert.equal(result.rejected[0].reason,'reserved_evaluation');
  }
});
test('duplicate prompts and cross-split families are blocked',async()=>{
  const row=await candidate();
  const duplicate=await buildDataset([row,{...row,id:'repeat'}],heldout);
  assert.equal(duplicate.train.length,1);assert.equal(duplicate.rejected[0].reason,'duplicate_prompt');
  const leakage=await buildDataset([row,{...row,id:'validation',split:'validation'}],heldout);
  assert.equal(leakage.validation.length,0);assert.equal(leakage.rejected[0].reason,'split_leakage');
});
test('empty evaluation manifest is not accepted',async()=>{
  await assert.rejects(()=>buildDataset([],[]),/evaluation_required/);
});
}

{
test('synthetic suite is reproducible, grouped and excludes labels from model input',async()=>{
  const rows=await generateScenarios();assert.equal(rows.length,64);
  assert.equal(hash(rows),hash(await generateScenarios()));
  const groups=new Map();
  for(const row of rows) {
    if(groups.has(row.group_id)) assert.equal(groups.get(row.group_id),row.split);
    groups.set(row.group_id,row.split);
    assert.equal(JSON.stringify(row.request).includes('label_basis'),false);
    assert.equal(JSON.stringify(row.request).includes('expected'),false);
    const objects=row.input.observation.known_objects;
    if(row.category==='missing') assert.ok(objects.every(o=>!o.label.includes('Button')));
    if(row.category==='unavailable') {
      const restricted=objects.find(o=>o.state.interaction_actor==='player');
      assert.ok(restricted);
      assert.ok(!row.input.observation.available_actions.some(a=>a.action==='interact' && a.target_id===restricted.id));
    }
  }
  assert.deepEqual(Object.fromEntries(['train','validation','eval'].map(s=>[s,rows.filter(r=>r.split===s).length])),{train:32,validation:16,eval:16});
});
test('raw wrong action cannot gain credit from adapter correction',()=>{
  assert.equal(scoreDecision({expected:{kind:'ask'},completion:'{"kind":"action"}',decision:{kind:'ask'}}),false);
  assert.equal(scoreDecision({expected:{kind:'action',action:'move_to',target_id:'a',interaction_goal:'not_applicable'},
    completion:'{"kind":"action","interaction_goal":"not_applicable"}',decision:{kind:'action',action:{action:'interact',target_id:'a'}}}),false);
});
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePolicy,assessTarget} from '../src/exploration/policy.mjs';
const policy={
  "version": 1,
  "policy_id": "example-only-not-a-game-rule",
  "allow": [
    {"kinds": ["lever", "plate"], "colors": [], "target_ids": [], "intents": ["observe"]},
    {"kinds": ["lever"], "colors": ["brown"], "target_ids": [], "intents": ["approach", "activate_once"]},
    {"kinds": ["plate"], "colors": ["blue"], "target_ids": [], "intents": ["approach", "hold"]}
  ],
  "deny": [
    {"kinds": [], "colors": ["red"], "target_ids": [], "intents": ["approach", "activate_once", "hold"]}
  ],
  "budget": {"max_steps": 4, "max_ms": 30000, "max_probes_per_target": 1}
};
const object=(color='brown',kind='lever',user='both')=>({id:'lever-1',label:'BP_RedLever',visibility:'visible',state:{color,kind,interaction_actor:user}});
test('constraint policy validates and explicit color plus kind are conjunctive',()=>{
  assert.equal(validatePolicy(policy),policy);
  assert.deepEqual(assessTarget(policy,object()).allowed_intents,['observe','approach','activate_once']);
  assert.deepEqual(assessTarget(policy,object('brown','plate')).allowed_intents,['observe']);
  assert.deepEqual(assessTarget(policy,object('blue','plate')).allowed_intents,['observe','approach','hold']);
});
test('deny wins over broader allow',()=>{
  const p=structuredClone(policy);p.allow.push({kinds:[],colors:[],target_ids:[],intents:['approach','activate_once']});
  assert.deepEqual(assessTarget(p,object('red')).allowed_intents,['observe']);
});
test('unknown color cannot bypass deny and label is never used as color evidence',()=>{
  const p=structuredClone(policy);p.allow.push({kinds:['lever'],colors:[],target_ids:[],intents:['activate_once']});
  assert.deepEqual(assessTarget(p,object('unknown')).allowed_intents,['observe']);
  assert.ok(assessTarget(policy,object('brown')).allowed_intents.includes('activate_once'));
});
test('remembered objects do not authorize exploration execution',()=>{
  assert.deepEqual(assessTarget(policy,{...object(),visibility:'remembered'}).allowed_intents,[]);
});
test('player-only and unknown permissions restrict probes but not observation',()=>{
  for(const actor of ['player','none','unknown']) assert.deepEqual(assessTarget(policy,object('brown','lever',actor)).allowed_intents,['observe','approach']);
});
test('exact ID narrows a rule without selecting another same-color target',()=>{
  const p=structuredClone(policy);p.allow[1].target_ids=['different-id'];
  assert.deepEqual(assessTarget(p,object()).allowed_intents,['observe']);
});
test('rechecking changed color removes previous permission',()=>{
  assert.ok(assessTarget(policy,object()).allowed_intents.includes('activate_once'));
  assert.deepEqual(assessTarget(policy,object('red')).allowed_intents,['observe']);
});
test('reject unknown fields, unsupported colors and unlimited budgets',()=>{
  assert.throws(()=>validatePolicy({...policy,auto_execute:true}),/invalid_fields/);
  const p=structuredClone(policy);p.allow[0].colors=['pink'];assert.throws(()=>validatePolicy(p),/invalid_list/);
  assert.throws(()=>validatePolicy({...policy,budget:{...policy.budget,max_steps:0}}),/invalid_budget/);
});
test('indigo is explicit metadata, not an implicit power or interaction permission',()=>{
  const p=structuredClone(policy);
  p.allow=[{kinds:['lever'],colors:['indigo'],target_ids:[],intents:['observe','approach','activate_once']}];
  p.deny=[];
  assert.equal(validatePolicy(p),p);
  assert.deepEqual(assessTarget(p,object('indigo')).allowed_intents,['observe','approach','activate_once']);
  assert.deepEqual(assessTarget(p,object('indigo','lever','player')).allowed_intents,['observe','approach']);
  assert.deepEqual(assessTarget(p,object('blue')).allowed_intents,[]);
  assert.deepEqual(assessTarget(p,object('unknown')).allowed_intents,[]);
});

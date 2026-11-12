import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePolicy,assessTarget} from '../src/exploration/policy.mjs';
import {validateObservation} from '../src/coordinator/contracts.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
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

test('platform and hazard metadata support observation without granting device interaction',()=>{
  const p=structuredClone(policy);
  p.allow=[{kinds:['platform','hazard'],colors:[],target_ids:[],intents:['observe','activate_once','hold']}];
  p.deny=[];
  for(const [kind,color] of [['platform','green'],['hazard','red']]) {
    const target=object(color,kind,'none');
    assert.deepEqual(assessTarget(p,target).allowed_intents,['observe']);
    assert.deepEqual(assessTarget(p,{...target,visibility:'remembered'}).allowed_intents,[]);
    assert.deepEqual(assessTarget(policy,target).allowed_intents,[]); // Existing lever/plate rules unchanged.
  }
  p.allow[0].kinds=['unsupported'];
  assert.throws(()=>validatePolicy(p),/invalid_list/);
});

test('platform and hazard JSON pass existing v1 transport as observed objects',()=>{
  const context={session_id:'fixture-session',map_instance_id:'fixture-map',observer_id:'companion'};
  const observation=mockObservation(context);
  const originalCandidates=structuredClone(observation.available_actions);
  for(const [kind,color] of [['platform','green'],['hazard','red']]) {
    observation.known_objects.push({id:`fixture_${kind}`,kind:'observed_object',label:`fixture_${kind}`,
      position:[100,0,0],visibility:'visible',state:{kind,color,interaction_actor:'none'}});
  }
  const roundtrip=JSON.parse(JSON.stringify(observation));
  assert.equal(validateObservation(roundtrip,context),roundtrip);
  assert.deepEqual(roundtrip.available_actions,originalCandidates);
  assert.deepEqual(roundtrip.known_objects.slice(-2).map(o=>o.state.kind),['platform','hazard']);
});

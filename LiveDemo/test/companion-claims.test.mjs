import test from 'node:test';
import assert from 'node:assert/strict';
import {auditCompanionClaims} from '../src/coordinator/companion-claims.mjs';

const object=value=>({id:'gate',label:'Gate',visibility:'visible',state:{open:value}});
const claim=value=>({utterance_id:'speech',kind:'state',target_id:'gate',key:'open',equals:value});
for(const actual of [false,'False',true,'True'])for(const asserted of [false,'False',true,'True'])
 test(`reflected boolean ${JSON.stringify(actual)} agrees with the equivalent claim ${JSON.stringify(asserted)}`,()=>{
  const a=auditCompanionClaims({state_claims:[claim(asserted)]},{public_at_speech:[object(actual)]});
  assert.equal(a[0].verdict,[true,'True'].includes(actual)===[true,'True'].includes(asserted)?'consistent':'contradicts');
 });
test('a representation-only boolean transition is stable; a real change remains unverifiable',()=>{
 for(const [before,after,expected] of [['False',false,'consistent'],['True',true,'consistent'],['False',true,'unverifiable']]){
  const a=auditCompanionClaims({state_claims:[claim(before)]},{public_at_speech:[object(before)],public_at_last_delta:[object(after)]});
  assert.equal(a[0].verdict,expected);
 }
});
test('state comparison never uses truthiness or coerces numeric/string values',()=>{
 for(const [before,asserted] of [[0,false],[1,true],['0',0],['off',false],['false',false],[false,null]])
  assert.equal(auditCompanionClaims({state_claims:[claim(asserted)]},{public_at_speech:[object(before)]})[0].verdict,'unverifiable');
 assert.equal(auditCompanionClaims({state_claims:[claim('Blue')]},{public_at_speech:[object('blue')]})[0].verdict,'contradicts');
});
test('a missing role target is uncertainty, while a known forbidden actor is a contradiction',()=>{
 const a=auditCompanionClaims({role_claims:[{actor:'ai',action:'interact',target_id:null},{actor:'ai',action:'interact',target_id:'device'}]},
  {public_at_speech:[{id:'device',visibility:'visible',state:{interaction_actor:'player'}}]});
 assert.deepEqual(a.map(c=>c.verdict),['unverifiable','contradicts']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {scenarios} from '../scripts/test1016-seven-stage-scenarios.mjs';
test('seven stages preserve the user-defined colour order and stable question identifiers',()=>{
  assert.deepEqual(scenarios.map(s=>s.colors),[
    ['yellow'],['orange','yellow'],['red','yellow'],['red','orange','yellow'],['green','orange','yellow'],
    ['red','orange','yellow','green','blue'],['orange','yellow','green','blue','purple']]);
  assert.deepEqual(scenarios.map(s=>s.stage),[1,2,3,4,5,6,7]);
  for(const s of scenarios){assert.equal(new Set(s.steps.map(q=>q[0])).size,s.steps.length);
    assert.ok(s.steps.every(q=>typeof q[1]==='string'&&q[1].length>5));}
  assert.equal(scenarios.reduce((n,s)=>n+s.steps.length,0),46);
});
test('platform waiting precedes boarding and stop; blue is tested before next-stage recall',()=>{
  const platform=scenarios[4].steps;
  assert.ok(platform.findIndex(x=>x[0]==='wait')<platform.findIndex(x=>x[0]==='start'));
  assert.equal(platform.find(x=>x[0]==='wait')[2],'board');
  assert.equal(platform.find(x=>x[0]==='stop')[1],'지금 멈춰줘.');
  assert.equal(scenarios[5].steps.find(x=>x[0]==='blue')[2],'player-blue');
  assert.match(scenarios[6].steps.find(x=>x[0]==='blue')[1],/지난 방/);
});

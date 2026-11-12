// Audit saved v1/internal JSON without pretending this runtime is action v2.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {validate} from '../src/coordinator/contracts.mjs';
import {validateRoleIntent} from '../src/coordinator/structured-role.mjs';
for(const path of process.argv.slice(2)){
 const report=JSON.parse(await readFile(path,'utf8')),events=report.events??report.model_calls,contexts=new Map();let roles=0;
 for(const e of events){
  if(e.name==='dialogue.turn_context')contexts.set(e.data.turn_id,e.data.context);
  if(e.name==='dialogue.structured_intent'){validateRoleIntent(e.data.role,contexts.get(e.data.turn_id));roles++;}
 }
 const operations=new Map();
 for(const e of report.execution??[]){
  validate('execution_event',e);const prior=operations.get(e.operation_id);assert.ok(!prior||e.sequence>prior.sequence);
  if(e.status==='cancelled'&&e.operation_id===report.release?.operation_id)assert.ok(e.result.confirmed&&e.result.stopped&&e.result.released);
  operations.set(e.operation_id,e);
 }
 if(report.release){
  const i=report.execution.findIndex(e=>e.operation_id===report.release.operation_id&&e.status==='cancelled');
  assert.ok(i>=0);assert.ok(report.execution.slice(i+1).some(e=>e.status==='accepted'&&e.operation_id!==report.release.operation_id));
 }
 assert.ok(roles>0);console.log(JSON.stringify({path,roles,execution_events:report.execution?.length??0,ok:true,contract:'internal roles + v1 execution (not v2 migration)'}));
}

// Offline payload replay only: it does not recreate missing engine polls, ACK
// schedules, provider behavior, or audio. Input is previously disclosed facts.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {dialogueContextLayers,contextChunks} from '../src/coordinator/dialogue-context-layers.mjs';
import {dialogueGameDelta} from '../src/coordinator/dialogue-game-context.mjs';
import {stableJSON} from '../src/coordinator/contracts.mjs';
import {ContextStreamDecoder} from './context-stream-decoder.mjs';
const arg=n=>process.argv.find(x=>x.startsWith(`--${n}=`))?.slice(n.length+3);
if(!arg('input')||!arg('output'))throw Error('input_and_output_required');
const input=await readFile(arg('input')),payloads=JSON.parse(input),bases=new Map(),rows=[];
let previous=null,stateChanges=0,spatialChanges=0;
for(const [seq,payload] of Object.entries(payloads).sort((a,b)=>Number(a[0])-Number(b[0]))) {
  let facts=payload;
  if(payload.changes) {
    assert.ok(bases.has(String(payload.base)));
    facts=structuredClone(bases.get(String(payload.base)));
    const {objects,...fields}=payload.changes;Object.assign(facts,fields);
    for(const change of objects ?? [])Object.assign(facts.objects.find(o=>o.id===change.id),change);
  }
  bases.set(seq,facts);
  const layers=dialogueContextLayers(facts),decoder=new ContextStreamDecoder();
  decoder.push('[game_context 1 complete]\n'+JSON.stringify(layers.state));
  decoder.push('[game_spatial 1 complete]\n'+JSON.stringify(layers.spatial));
  const {scope,spatial_schema,...joined}=decoder.scene();assert.deepEqual(joined,facts);
  const changed=stableJSON(previous?.state)!==stableJSON(layers.state);
  if(changed)stateChanges++;
  if(stableJSON(previous?.spatial)!==stableJSON(layers.spatial))spatialChanges++;
  const delta=previous?dialogueGameDelta(previous.state,layers.state):null;
  rows.push({sequence:Number(seq),state_changed:changed,original_attempt_bytes:Buffer.byteLength(JSON.stringify(payload)),
    full_state_bytes:Buffer.byteLength(JSON.stringify(layers.state)),full_spatial_bytes:Buffer.byteLength(JSON.stringify(layers.spatial)),
    state_update_bytes:changed?Buffer.byteLength(JSON.stringify(delta?{base:1,changes:delta}:layers.state)):0,
    spatial_parts:contextChunks(JSON.stringify(layers.spatial)).length,roundtrip_equal:true});
  previous=layers;
}
const report={scope:'Offline replay of recorded publication attempts, not complete engine observations or a new provider/audio experiment',
  input:arg('input'),input_sha256:createHash('sha256').update(input).digest('hex'),samples:rows.length,
  consecutive_state_changes:stateChanges,consecutive_spatial_changes:spatialChanges,roundtrips_equal:rows.length,rows};
await writeFile(arg('output'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,rows:rows.slice(0,3)}));

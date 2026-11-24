import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),out=path.join(root,'Docs/Reports/20261122/PlaySession'),run='2026-11-22T07-07-07-342Z-29152-7acd8527';
const dir=path.join(root,'Saved/GameplayDiagnostics',run);const rows=[];
for(const n of (await fs.readdir(dir)).filter(n=>n.endsWith('.jsonl')).sort())for(const s of (await fs.readFile(path.join(dir,n),'utf8')).trim().split('\n'))rows.push(JSON.parse(s));
const names={},actions=[],blueChanges=[],gaps=[],selected=[];let first;
for await(const s of readline.createInterface({input:createReadStream(path.join(root,'Saved/AI/Sessions/8EBF7C30-414B-C3B8-1C2C-BD8FB1BB8141/Observations.jsonl')),crlfDelay:Infinity})){
 const r=JSON.parse(s);first??=r;
 for(const e of r.added_entities??[])names[e.entity_id]={name:e.name,kind:e.public_metadata?.kind,color:e.public_metadata?.color,actor:e.public_metadata?.interaction_actor,room:e.puzzle_id};
 if(r.type==='action'||r.type==='action_result')actions.push({...r,target:names[r.entity_id??r.source_key]});
 if(r.utc>='2026-11-22T07:32:55'&&r.utc<'2026-11-22T07:33:00'){
  const changes=(r.changes??[]).filter(x=>/actor.location|Device.*Active/.test(x.property));if(changes.length)blueChanges.push({line:r.event_id,at:r.utc,changes:changes.map(x=>({...x,target:names[x.entity_id]}))});
 }
}
for await(const s of readline.createInterface({input:createReadStream(path.join(root,'Saved/AI/Sessions/8EBF7C30-414B-C3B8-1C2C-BD8FB1BB8141/Agents/entity-75bd3a816db0c23fa89a3358ce4df98c/Experiences.jsonl')),crlfDelay:Infinity})){const r=JSON.parse(s);if(r.type==='observation_gap')gaps.push(r);}
const m=JSON.parse(await fs.readFile(path.join(root,'Saved/AI/AgenticMemory/8EBF7C30-414B-C3B8-1C2C-BD8FB1BB8141/entity-75bd3a816db0c23fa89a3358ce4df98c.json'),'utf8'));
const stats=arr=>{const v=arr.filter(Number.isFinite).sort((a,b)=>a-b);return v.length?{n:v.length,min:v[0],median:v[Math.floor((v.length-1)*.5)],p95:v[Math.floor((v.length-1)*.95)],max:v.at(-1)}:null;};
const contexts=rows.filter(r=>r.event==='turn_voice.context').map(r=>({seq:r.sequence,at:r.at_kst,bytes:r.data.payload_bytes,observation_age_ms:Date.parse(r.at)-Date.parse(r.data.payload.scene.spatial?.observed_at),notes:r.data.payload.agentic_memory?.notes.map(n=>({id:n.id,color:n.fact.color,context:n.context})),recent_gaps:r.data.payload.recent_observation_events,dialogue:r.data.payload.dialogue}));
const replies=[];for(const r of rows.filter(r=>r.event==='transcription.result'&&r.data.type==='transcript')){const until=rows.find(x=>x.sequence>r.sequence&&x.event==='transcription.result');const ai=rows.find(x=>x.sequence>r.sequence&&x.sequence<(until?.sequence??Infinity)&&x.event==='turn_voice.selected'&&!['assessing/','room/','execution/'].some(k=>x.data.key.startsWith(k)));replies.push({seq:r.sequence,at:r.at_kst,text:r.data.text,reply_seq:ai?.sequence,reply:ai?.data.text,delay_ms:ai?Date.parse(ai.at)-Date.parse(r.at):null});}
const engine=await fs.readFile(path.join(root,'Saved/Logs/CapstoneDesign.log'),'utf8');const perf=engine.split('\n').filter(x=>x.includes('[PuzzleObservationPerf]')).map(x=>({line:x,...Object.fromEntries([...x.matchAll(/(entities|total|capture|compare|nav|publish|listeners)=([\d.]+)/g)].map(m=>[m[1],Number(m[2])]))}));
const result={targets:names,actions:actions.map(x=>({at:x.utc,type:x.type,event_id:x.event_id,action_event_id:x.action_event_id,target:x.target,instigator:x.instigator_kind,outcome:x.outcome})),blue_actions:actions.filter(x=>x.target?.color==='blue'),blue_changes:blueChanges,gaps,memory:{notes:m.notes.length,colors:m.notes.reduce((o,n)=>(o[n.fact.color]=(o[n.fact.color]??0)+1,o),{}),blue_notes:m.notes.filter(n=>n.fact.color==='blue')},organization_latency:stats(rows.filter(r=>r.event==='amem.organization_completed').map(r=>r.data.elapsed_ms)),context_bytes:stats(contexts.map(r=>r.bytes)),context_age_ms:stats(contexts.map(r=>r.observation_age_ms)),contexts,replies,first_non_assessing_reply_delay_ms:stats(replies.map(r=>r.delay_ms)),performance:{n:perf.length,total:stats(perf.map(r=>r.total)),publish:stats(perf.map(r=>r.publish)),listeners:stats(perf.map(r=>r.listeners)),samples:perf},voice_connections:rows.filter(r=>r.event==='connection.state'||r.event==='dialogue.started').map(r=>({at:r.at_kst,seq:r.sequence,data:r.data})),selected_errors:rows.filter(r=>['cooperation.error','cooperation.input_held','transcription.result','model.cooperative_request','model.cooperative_response'].includes(r.event)&&((r.sequence>2700&&r.sequence<2920)||(r.data.type==='rejected')))};
await fs.writeFile(path.join(out,'details.json'),JSON.stringify(result,null,2));
const evidence=path.join(out,'evidence');await fs.mkdir(evidence,{recursive:true});const preserved=[];
for(const n of (await fs.readdir(dir)).filter(n=>n.endsWith('.jsonl')||n==='summary.json')){const b=await fs.readFile(path.join(dir,n));await fs.writeFile(path.join(evidence,n),b);preserved.push({source:path.relative(root,path.join(dir,n)),saved:n,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')});}
const b=await fs.readFile(path.join(root,'Saved/Logs/CapstoneDesign.log'));await fs.writeFile(path.join(evidence,'CapstoneDesign.log'),b);preserved.push({source:'Saved/Logs/CapstoneDesign.log',saved:'CapstoneDesign.log',bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')});
await fs.writeFile(path.join(evidence,'selected-engine-actions.json'),JSON.stringify({actions:result.actions,blue_actions:result.blue_actions,blue_changes:blueChanges,gaps},null,2));
await fs.copyFile(path.join(root,'Saved/AI/AgenticMemory/8EBF7C30-414B-C3B8-1C2C-BD8FB1BB8141/entity-75bd3a816db0c23fa89a3358ce4df98c.json'),path.join(evidence,'agentic-memory-final.json'));
await fs.writeFile(path.join(out,'preservation.json'),JSON.stringify(preserved,null,2));
console.log(JSON.stringify({blue_actions:result.blue_actions.map(x=>({at:x.utc,type:x.type,target:x.target,instigator:x.instigator_kind})),gaps,memory:result.memory,organization_latency:result.organization_latency,context_bytes:result.context_bytes,context_age_ms:result.context_age_ms,reply_latency:result.first_non_assessing_reply_delay_ms,performance:{...result.performance,samples:undefined}},null,2));

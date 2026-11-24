import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import readline from 'node:readline';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(), out=path.join(root,'Docs/Reports/20261122/PlaySession');
await fs.mkdir(out,{recursive:true});
const run='2026-11-22T07-07-07-342Z-29152-7acd8527';
const dir=path.join(root,'Saved/GameplayDiagnostics',run),rows=[],manifest=[];
async function scan(file,visit){let n=0,errors=0,first,last;const hash=createHash('sha256');
 const stream=createReadStream(file);stream.on('data',c=>hash.update(c));
 for await(const line of readline.createInterface({input:stream,crlfDelay:Infinity})){if(!line.trim())continue;n++;try{const r=JSON.parse(line);first??=r;last=r;visit?.(r,n);}catch{errors++;}}
 const st=await fs.stat(file);manifest.push({path:path.relative(root,file),bytes:st.size,sha256:hash.digest('hex'),rows:n,parse_errors:errors});return{rows:n,errors,first,last};}
for(const name of (await fs.readdir(dir)).filter(n=>/^events-\d+\.jsonl$/.test(n)).sort())await scan(path.join(dir,name),r=>rows.push(r));
const by=e=>rows.filter(r=>r.event===e),count=(items,key)=>{const c={};for(const x of items){const k=key(x);c[k]=(c[k]??0)+1;}return c;};
const short=r=>({seq:r.sequence,at:r.at_kst,event:r.event,data:r.data});
const summary={run,start:rows[0].at_kst,end:rows.at(-1).at_kst,events:rows.length,event_counts:count(rows,r=>r.event),sequence_gaps:[],source_match:[],transcription:count(by('transcription.result'),r=>r.data.type),errors:rows.filter(r=>/failed|error|rejected|retired|not_delivered|stale_response/.test(r.event)).map(short)};
for(let i=1;i<rows.length;i++)if(rows[i].sequence!==rows[i-1].sequence+1)summary.sequence_gaps.push([rows[i-1].sequence,rows[i].sequence]);
for(const [name,sha]of Object.entries(rows[0].data.source_sha256)){let actual;try{actual=createHash('sha256').update(await fs.readFile(path.join(root,'LiveDemo',name))).digest('hex');}catch{}summary.source_match.push({path:name,match:sha===actual});}
const aiDir=path.join(root,'Saved/AI/Sessions/8EBF7C30-414B-C3B8-1C2C-BD8FB1BB8141');
const obsTypes={},expTypes={},scopes=[],expSamples={},obsSamples={},clock=[];let sessionStart;
const obs=await scan(path.join(aiDir,'Observations.jsonl'),(r,n)=>{obsTypes[r.type]=(obsTypes[r.type]??0)+1;obsSamples[r.type]??={line:n,event:r};if(r.type==='session_started')sessionStart=r;if(r.utc)clock.push({game:r.game_time_seconds,utc:r.utc});});
const exp=await scan(path.join(aiDir,'Agents/entity-75bd3a816db0c23fa89a3358ce4df98c/Experiences.jsonl'),(r,n)=>{expTypes[r.type]=(expTypes[r.type]??0)+1;expSamples[r.type]??={line:n,event:r};if(r.type==='scope_changed'||/respawn/.test(r.type))scopes.push({line:n,...r});});
for(const s of scopes){let lo=0,hi=clock.length-1;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(clock[mid].game<s.game_time_seconds)lo=mid+1;else hi=mid;}s.wall_at=clock[lo].utc;}
summary.observations={...obs,first:undefined,last:undefined,types:obsTypes,samples:obsSamples};summary.experiences={...exp,first:undefined,last:undefined,types:expTypes,samples:expSamples};summary.scopes=scopes;
function scopeAt(at){let value=[];for(const s of scopes)if(s.type==='scope_changed'&&Date.parse(s.wall_at)<=Date.parse(at))value=s.data.current_scopes;return value;}
const targetNames=new Map();for(const r of by('model.cooperative_request'))for(const t of r.data.input?.targets??[])if(t.id)targetNames.set(t.id,t.name);
for(const r of by('coordinator.decision_input'))for(const t of r.data.detail?.observation?.known_objects??[])targetNames.set(t.id,t.label);
const commands=by('coordinator.execution_command').map(r=>{const d=r.data.detail??r.data,id=d.operation_id;const result=by('coordinator.execution_result').find(x=>(x.data.detail??x.data).operation_id===id);const detail=result?.data.detail??result?.data;return{seq:r.sequence,at:r.at_kst,scope:scopeAt(r.at),operation_id:id,action:d.action,result:detail,elapsed_ms:result?Date.parse(result.at)-Date.parse(r.at):null};});
summary.commands=commands;summary.command_results=count(commands,r=>r.result?.status??'missing');summary.command_actions=count(commands,r=>r.action?.action);
const calls=by('model.cooperative_request').map(r=>{const result=by('model.cooperative_response').find(x=>x.data.call_id===r.data.call_id);const settled=by('model.cooperative_settled').find(x=>x.data.call_id===r.data.call_id);return{seq:r.sequence,at:r.at_kst,scope:scopeAt(r.at),call_id:r.data.call_id,evaluation_id:r.data.evaluation_id,kind:r.data.kind,input:r.data.input?.latest,result:result?.data.result,elapsed_ms:result?.data.elapsed_ms??settled?.data.elapsed_ms,outcome:settled?.data.outcome};});
summary.calls=calls;
const stats=a=>{const v=a.filter(Number.isFinite).sort((a,b)=>a-b);return v.length?{n:v.length,min:v[0],median:v[Math.floor((v.length-1)*.5)],p95:v[Math.floor((v.length-1)*.95)],max:v.at(-1)}:null;};
summary.model_latency={};for(const k of new Set(calls.map(x=>x.kind)))summary.model_latency[k]=stats(calls.filter(x=>x.kind===k).map(x=>x.elapsed_ms));
const timeline=[];for(const r of rows){let d=r.data,kind,text,extra;
 if(r.event==='transcription.result'){kind='USER '+d.type;text=d.text??'';extra={id:d.id,reason:d.reason,duration_ms:d.duration_ms,latest:d.latest};}
 else if(r.event==='turn_voice.selected'){kind='AI selected';text=d.text;extra={key:d.key,mode:d.mode};}
 else if(r.event==='coordinator.execution_command'){kind='EXEC';text=JSON.stringify(d.detail.action);extra={operation_id:d.detail.operation_id};}
 else if(r.event==='coordinator.execution_result'){kind='RESULT';text=JSON.stringify(d.detail);}
 else if(['cooperation.error','cooperation.clarification_opened','cooperation.input_held','passage.started','dialogue.started','turn_voice.interrupted','turn_voice.not_delivered'].includes(r.event)){kind=r.event;text=JSON.stringify(d);}
 if(kind)timeline.push({seq:r.sequence,at:r.at_kst,scope:scopeAt(r.at),kind,text,extra});}
await fs.writeFile(path.join(out,'timeline.json'),JSON.stringify(timeline,null,2));
await fs.writeFile(path.join(out,'timeline.md'),'# 세션 전체 대화·실행 타임라인\n\n'+timeline.map(r=>`- ${r.at.slice(11,23)} [${r.scope?.join('+')}] #${r.seq} **${r.kind}** ${r.text}`).join('\n')+'\n');
summary.playback=[];for(const id of ['D518DEF348D0E533DC2B428F0077BF99','DBD5B5BE452928CCF561C4AB8670EA2B','518B09FD46897E9F60B8E99207BE2C56']){let maxEmpty=0,packets=0,total=0,minRate=1,minSupply=1,prev,withinGaps=[],allGaps=[];const res=await scan(path.join(root,'Saved/VoiceDiagnostics',id,'playback-timing.jsonl'),r=>{packets++;total+=r.bytes??0;maxEmpty=Math.max(maxEmpty,r.empty_callbacks??0);minRate=Math.min(minRate,r.rate??1);minSupply=Math.min(minSupply,r.supply_rate??1);if(prev){const gap=r.elapsed_ms-prev.elapsed_ms;allGaps.push(gap);if(prev.queued_bytes>0&&gap>prev.queued_bytes/48)withinGaps.push({elapsed_ms:r.elapsed_ms,gap_ms:gap,previous_queued_ms:prev.queued_bytes/48});}prev=r;});summary.playback.push({id,packets,total,maxEmpty,minRate,minSupply,duration_ms:res.last?.elapsed_ms,gaps:stats(allGaps),buffer_exceeding_gaps:withinGaps.length,examples:withinGaps.sort((a,b)=>b.gap_ms-a.gap_ms).slice(0,8)});}
const unreal=await fs.readFile(path.join(root,'Saved/Logs/CapstoneDesign.log'),'utf8');await fs.writeFile(path.join(out,'unreal-findings.log'),unreal.split('\n').map((line,i)=>({line,i:i+1})).filter(x=>/Error:|Warning:|PuzzleRespawn|PuzzleClear|Playback (starved|starvation_refill|quiet_refill|stop)|PIE:|LogLoad: LoadMap/.test(x.line)).map(x=>`${x.i}: ${x.line}`).join('\n'));
summary.unreal={errors:unreal.split('\n').filter(x=>/Error:/.test(x)),warnings:unreal.split('\n').filter(x=>/Warning:/.test(x)),respawns:unreal.split('\n').filter(x=>/PuzzleRespawn/.test(x)),clears:unreal.split('\n').filter(x=>/PuzzleClear/.test(x))};
await fs.writeFile(path.join(out,'analysis.json'),JSON.stringify(summary,null,2));await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({events:summary.events,start:summary.start,end:summary.end,gaps:summary.sequence_gaps,sources:count(summary.source_match,r=>r.match),commands:summary.command_results,actions:summary.command_actions,latency:summary.model_latency,obs_types:obsTypes,exp_types:expTypes,scopes:scopes.map(s=>({at:s.wall_at,type:s.type,data:s.data})),playback:summary.playback,errors:summary.unreal.errors,respawns:summary.unreal.respawns,clears:summary.unreal.clears},null,2));

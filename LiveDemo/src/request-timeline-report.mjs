import {readdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {requestTimelines} from './request-timeline.mjs';
export async function writeRequestReport(directory){
 const root=resolve(directory),files=(await readdir(root)).filter(f=>/^events-\d+\.jsonl$/.test(f)).sort();
 if(!files.length)throw Error('no_event_parts');
 const rows=[];let malformed=0;
 for(const file of files)for(const line of (await readFile(join(root,file),'utf8')).split('\n').filter(Boolean)){
  try{rows.push(JSON.parse(line));}catch{malformed++;}
 }
 if(new Set(rows.map(r=>r.run_id)).size>1)throw Error('mixed_diagnostic_runs');
 const result={...requestTimelines(rows),source_files:files,malformed_lines:malformed,
  incomplete:malformed>0||rows.some(r=>['diagnostics.limit_reached','diagnostics.record_truncated'].includes(r.event))};
 const movements=new Map();
 let engineLog='';
 try{engineLog=await readFile(join(root,'..','unreal.log'),'utf8');}
 catch(error){if(error.code!=='ENOENT')throw error;}
 for(const match of engineLog.matchAll(/^\[(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d):(\d{3})\].*?\[PuzzleActionLatency\] first_move operation_id=([^\s]+)/gm)){
  const [,year,month,day,hour,minute,second,ms,operation]=match;
  movements.set(operation,Date.UTC(+year,+month-1,+day,+hour,+minute,+second,+ms));
 }
 const bySequence=new Map(rows.map(row=>[row.sequence,row]));
 for(const request of result.requests){
  const voice=request.events.findLast(event=>event.event==='live_role.audio_ended')?.data.estimated_last_voice_unix_ms;
  const delta=time=>Number.isFinite(voice)&&Number.isFinite(time)&&time>=voice?time-voice:null;
  request.action_latency=request.operation_ids.map(operation_id=>{
   const terminal=request.events.find(event=>event.event==='coordinator.execution_result'&&
    event.data.operation_id===operation_id&&['failed','completed','cancelled'].includes(event.data.status));
   const applied=terminal?.data.result?.interaction_applied===true;
   return {operation_id,status:terminal?.data.status??null,error:terminal?.data.error??null,
    last_voice_to_first_move_ms:delta(movements.get(operation_id)),
    last_voice_to_confirmed_interaction_ms:applied?delta(Date.parse(bySequence.get(terminal.sequence)?.at)):null};
  });
 }
 const output=join(root,`request-timeline-${Date.now()}.json`);
 await writeFile(output,JSON.stringify(result,null,2),{flag:'wx'});
 return {output,requests:result.requests.length,uncorrelated:result.uncorrelated.length,incomplete:result.incomplete};
}

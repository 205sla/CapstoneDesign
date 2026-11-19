// Read-only reconstruction. Join explicit identities, never nearest timestamps.
export function requestTimelines(rows){
 const turns=new Map(),tasks=new Map(),utterances=new Map(),operations=new Map(),evaluations=new Map(),agreements=new Map();
 const get=id=>{if(!turns.has(id))turns.set(id,{turn_id:id,events:[],operation_ids:[],transcript:null,replacement_turn_id:null});return turns.get(id);};
 for(const row of rows){
  const d=row.data??{},id=d.turn_id;
  if(id)get(id);
  if(id&&Array.isArray(d.utterance_ids))for(const u of d.utterance_ids)utterances.set(u,id);
  if(row.event==='dialogue.request_bound')tasks.set(d.task_id,id);
 }
 // Execution tasks may be created before the role acknowledgement is logged.
 for(const row of rows){const d=row.data??{};
  if(row.event==='request.execution_bound'){
   const id=tasks.get(d.source_task_id)??d.utterance_ids?.map(u=>utterances.get(u)).find(Boolean)??agreements.get(d.agreement_id);
   if(id){tasks.set(d.task_id,id);if(d.agreement_id)agreements.set(d.agreement_id,id);}
  }
  if(row.event==='cooperation.evaluation_started'){
   const id=tasks.get(d.task_id)??d.utterance_ids?.map(u=>utterances.get(u)).find(Boolean);
   if(id)evaluations.set(d.evaluation_id,id);
  }
 }
 for(const row of rows){const d=row.data?.detail??row.data??{};
  if(row.event==='coordinator.execution_command'&&tasks.has(d.task_id))operations.set(d.operation_id,tasks.get(d.task_id));
 }
 const uncorrelated=[];
 for(const row of rows){
  const outer=row.data??{},d=outer.detail??outer;
  const id=outer.turn_id??tasks.get(d.task_id)??operations.get(d.operation_id)??evaluations.get(d.evaluation_id);
  if(!id){if(['live.audio_segment_received','engine.event','coordinator.execution_command'].includes(row.event))uncorrelated.push(row);continue;}
  const t=get(id);
  t.events.push({event:row.event,elapsed_ms:row.elapsed_ms,sequence:row.sequence,data:d});
  if(row.event==='live_role.input_committed')t.transcript=d.text;
  if(row.event==='live_role.revised_after_commit')t.replacement_turn_id=d.replacement_turn_id;
  if(d.operation_id&&!t.operation_ids.includes(d.operation_id))t.operation_ids.push(d.operation_id);
 }
 const requests=[...turns.values()].map(t=>{
  const first=event=>t.events.find(e=>e.event===event)?.elapsed_ms??null;
  const end=first('live_role.audio_ended'),commit=first('live_role.input_committed');
  const start=first('jev.turn_started'),returned=first('local.intent_returned'),notice=first('local.notice_requested');
  const movement=t.events.find(e=>e.event==='engine.event'&&e.data.status==='running'&&e.data.phase==='moving')?.elapsed_ms??null;
  const duration=(a,b)=>a!=null&&b!=null&&b>=a?b-a:null;
  const failures=t.events.filter(e=>['dialogue.turn_rejected','dialogue.intent_rejected','local.semantic_rejected','local.representation_rejected','local.permission_rejected','local.model_failed','execution.preflight_rejected'].includes(e.event)||e.event==='engine.event'&&e.data.status==='failed');
  const classify=e=>e.event==='local.representation_rejected'||e.data.reason==='local_decision_invalid'?'model_output':e.event==='local.permission_rejected'?'permission':e.event==='local.semantic_rejected'?'interpretation_inconsistent':e.event==='local.model_failed'?'model_backend':
   e.event==='engine.event'?'engine_execution':e.event==='execution.preflight_rejected'?'execution_preflight':
   String(e.data.reason??'').includes('transcript')?'transcript':String(e.data.reason??'').includes('forbidden')?'permission':'interpretation_or_contract';
  return {...t,timings:{vad_end_to_commit_ms:duration(end,commit),commit_to_interpret_ms:duration(commit,start),
   interpret_ms:duration(start,returned),vad_end_to_moving_ms:duration(end,movement),commit_to_notice_request_ms:duration(commit,notice),
   first_audio_received_ms:null,first_playback_ms:null},
   limitations:['Live transcript commit is a local stability heuristic, not upstream STT completion.',
    'Live PCM has no response identity. Nearby audio is not attributed to this request.',
    'No client playback acknowledgement; audio receipt is not audible playback.',
    'Semantic correctness requires human review or a predefined independent expectation.'],
   failures:failures.map(e=>({layer:classify(e),event:e.event,reason:e.data.reason??e.data.error??e.data.result?.error??null})),
   model_calls:t.events.filter(e=>e.event==='local.model_returned').map(e=>({call_id:e.data.call_id,duration_ms:e.data.duration_ms,model:e.data.model})),
   engine_terminals:t.events.filter(e=>e.event==='engine.event'&&['completed','cancelled','failed'].includes(e.data.status)).map(e=>e.data)};
 });
 return {schema_version:1,requests,uncorrelated};
}

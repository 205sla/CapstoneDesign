import {readFile,readdir,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
const path=resolve(process.argv[2]);
const report=JSON.parse(await readFile(path,'utf8')),events=[];
for(const dir of await readdir(join(dirname(path),'diagnostics'),{withFileTypes:true})) {
 if(!dir.isDirectory())continue;
 for(const file of await readdir(join(dirname(path),'diagnostics',dir.name)))if(/^events-\d+\.jsonl$/.test(file))
  for(const line of (await readFile(join(dirname(path),'diagnostics',dir.name,file),'utf8')).split('\n')) {
   try{events.push(JSON.parse(line));}catch{}
  }
}
const rows=report.questions.map(q=>{
 if(!q.started_ms)return {stage:q.stage,id:q.id,text:q.text,outcome:q.outcome};
 const end=q.started_ms+(q.elapsed_ms??0);
 const trace=events.filter(e=>Date.parse(e.at)>=q.started_ms&&Date.parse(e.at)<=end);
 const responses=q.responses??[],first=responses.find(s=>!s.text.includes('부탁을 확인하고 있어'));
 const used=trace.filter(e=>e.event==='turn_voice.evidence').flatMap(e=>e.data.used_episode_ids??[]);
 return {stage:q.stage,id:q.id,text:q.text,outcome:q.outcome,elapsed_ms:q.elapsed_ms,
  first_substantive_captured_text_ms:first?first.at-q.started_ms:null,
  responses:responses.map(s=>s.text),admission_error:q.admission?.error??null,
  completed_operations:[...new Set((q.execution??[]).filter(e=>e.status==='completed').map(e=>e.operation_id))],
  failed_operations:(q.execution??[]).filter(e=>e.status==='failed').map(e=>({operation_id:e.operation_id,error:e.error})),
  retrieved_episode_ids:[...new Set(trace.filter(e=>e.event==='amem.retrieved').flatMap(e=>e.data.episode_ids??[]))],
  used_episode_ids:[...new Set(used)],
  scope_before:q.before?.agent_context?.active_scope_ids,scope_after:q.after?.agent_context?.active_scope_ids};
});
const summary={started_at:report.started_at,finished_at:report.finished_at,mode:report.mode,amem:report.amem,
 automation_finished:report.ok,autonomous_full_clear:false,microphone_test:false,speech_playback_test:false,
 questions_configured:46,questions_attempted:rows.filter(q=>q.elapsed_ms!=null).length,
 outcomes:rows.reduce((a,q)=>(a[q.outcome??'unfinished']=(a[q.outcome??'unfinished']??0)+1,a),{}),
 fixture_stage_placements:report.fixture_inputs.filter(x=>x.step==='place_stage'&&x.ok).length,
 runtime_swap_assignments:report.swap_setup?.runtime_only_assignments??[],
 stage_errors:report.stages.filter(s=>s.error).map(s=>({stage:s.number,error:s.error})),
 errors:report.errors,questions:rows};
const target=join(dirname(path),'summary.json');await writeFile(target,JSON.stringify(summary,null,2));
console.log(JSON.stringify({summary:target,attempted:summary.questions_attempted,outcomes:summary.outcomes,stage_errors:summary.stage_errors.length}));

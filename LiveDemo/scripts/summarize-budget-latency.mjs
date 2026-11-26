// Historical usage estimate, never a billing receipt or full dialogue-session cost.
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
const file=resolve(process.argv[2]);
const report=JSON.parse(await readFile(file,'utf8'));
const pricing={as_of:'2026-11-25',source:'https://developers.openai.com/api/docs/pricing',
  model:'gpt-6.1-terra',tier:'Standard',input:1,output:5,cached:0.05,cache_write_30m:1.25,asr_per_minute:0.017};
const rows=report.runs.map(run=>{
  const requested=new Set(run.diagnostics.filter(e=>e.event==='model.cooperative_request').map(e=>e.data.call_id));
  const usage=new Map(run.diagnostics.filter(e=>['model.cooperative_response','model.cooperative_incomplete'].includes(e.event)&&e.data.usage)
    .map(e=>[e.data.call_id,e.data]));
  let action=0,input=0,output=0;
  for(const {model,usage:u} of usage.values()){
    if(model!==pricing.model)throw Error('unexpected_model');
    const cached=u.prompt_tokens_details?.cached_tokens??0,write=u.prompt_tokens_details?.cache_write_tokens??0;
    const uncached=u.prompt_tokens-cached-write;
    if(!Number.isFinite(uncached)||uncached<0||!Number.isFinite(u.completion_tokens))throw Error('invalid_usage');
    action+=(uncached*pricing.input+cached*pricing.cached+write*pricing.cache_write_30m+u.completion_tokens*pricing.output)/1e6;
    input+=u.prompt_tokens;output+=u.completion_tokens;
  }
  const local=run.transcription_usage?.backend==='local_whisper';
  const seconds=local?0:run.transcription_usage?.billed_audio_seconds;
  const asr=Number.isFinite(seconds)?seconds*pricing.asr_per_minute/60:null;
  const unknown=[...requested].filter(id=>!usage.has(id)).length;
  return {id:run.id,enabled:run.enabled,correct:run.ok,error:run.error??null,
    onset_to_correct_first_move_ms:run.ok&&run.expected.action?run.onset_to_first_move_ms:null,
    observed_first_move_ms:run.onset_to_first_move_ms??null,
    within_five_seconds:run.within_five_seconds===true,
    action_requests:requested.size,completed_usage:usage.size,unknown_request_usage:unknown,
    input_tokens:input,output_tokens:output,action_known_usd:action,asr_reported_seconds:seconds??null,
    asr_known_usd:asr,known_subtotal_usd:action+(asr??0),
    asr_final_count:run.transcripts?.filter(e=>e.type==='transcript').length??0};
});
const arms=[false,true].filter(enabled=>rows.some(r=>r.enabled===enabled)).map(enabled=>{
  const r=rows.filter(r=>r.enabled===enabled);
  return {enabled,cases:r.length,correct:r.filter(x=>x.correct).length,within_five:r.filter(x=>x.within_five_seconds).length,
    known_subtotal_usd:r.reduce((s,x)=>s+x.known_subtotal_usd,0),unknown_request_usage:r.reduce((s,x)=>s+x.unknown_request_usage,0),
    action_requests:r.reduce((s,x)=>s+x.action_requests,0)};
});
const summary={scope:'Synthetic PCM/text, real action API and engine. Dialogue/TTS captured, not billed. Local hardware and unknown cancelled/retried usage excluded. Different cache states are not a controlled cost ratio.',pricing,rows,arms};
await writeFile(join(dirname(file),'cost-summary.json'),JSON.stringify(summary,null,2));
console.log(JSON.stringify({rows,arms},null,2));

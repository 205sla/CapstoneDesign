// Real local action-model gate; recorded observations, no engine/Live/audio.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { validate } from '../src/coordinator/contracts.mjs';
const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const {ChatActionModel} = await import(arg('module') ? pathToFileURL(resolve(arg('module'))) : '../src/coordinator/chat-action-model.mjs');
const exportInputs = arg('export-inputs');
const exported = [];
const url = arg('url') || 'http://127.0.0.1:1234/v1/chat/completions';
if (!['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname)) throw new Error('local_model_required');
const repeats = Number(arg('repeat') || 3);
const localFinal = arg('source') === 'voice_transcribed';
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 10) throw new Error('invalid_repeat');
const output = arg('output') ? resolve(arg('output')) : fileURLToPath(new URL(`../../Saved/VoiceReliability/model-${Date.now()}.json`, import.meta.url));
await mkdir(dirname(output), { recursive: true });
const allCases = JSON.parse(await readFile(new URL('../quality/voice-model-cases.json',import.meta.url),'utf8'));
const cases = arg('cases') ? allCases.filter(c=>arg('cases').split(',').includes(c.id)) : allCases;
if (!cases.length) throw new Error('no_matching_cases');
const world = JSON.parse(await readFile(new URL('../test/fixtures/puzzle-lab-human-context.json',import.meta.url),'utf8'));
const modelOptions = { url, model: arg('model') || 'qwen/qwen3-4b-2507',
  profile: arg('profile') || 'default', reasoningEffort: arg('reasoning') || null, maxOutputTokens: Number(arg('max-tokens') || 256) };
const model = new ChatActionModel(modelOptions);
const report = { at: new Date().toISOString(), evidence: 'real local action model; recorded observation with explicit scene variants; no engine or Live API',
  model: model.model, profile: model.profile, reasoning_effort: model.reasoningEffort, max_tokens: model.maxOutputTokens, url, repeats,
  module_override:arg('module')??null, case_filter:arg('cases')??null,
  input_source: localFinal ? 'voice_transcribed' : 'voice_recovered',
  source_sha256: {}, cases_sha256: createHash('sha256').update(JSON.stringify(cases)).digest('hex'), results: [] };
await mkdir(output+'.sources',{recursive:true});
for (const path of ['scripts/test-voice-model.mjs','test/fixtures/puzzle-lab-human-context.json','src/coordinator/chat-action-model.mjs','src/coordinator/voice-model-profile.mjs','src/coordinator/contracts.mjs','quality/voice-model-cases.json',
  ...new Set(cases.filter(c=>c.input_fixture).map(c=>'test/fixtures/voice-incidents/'+c.input_fixture))]) {
  const bytes = await readFile(new URL('../'+path,import.meta.url));
  report.source_sha256[path] = createHash('sha256').update(bytes).digest('hex');
  await writeFile(resolve(output+'.sources',path.replaceAll('/','__')),bytes);
}
for (let repeat = 1; repeat <= repeats; repeat++) for (const c of cases) {
  const objects = structuredClone(world.objects), actions = structuredClone(world.available_actions);
  const button = objects.find(o => o.label === 'BP_LabButton');
  if(c.scene==='button_active') button.state.device_active=true;
  if(c.scene==='reversed_order') { objects.reverse();actions.reverse(); }
  if (c.scene === 'two_buttons') {
    const extra = structuredClone(button); extra.id += '-second'; extra.label += '2';
    extra.view_context.player_distance_m += 20; extra.position[0] += 2000;
    objects.push(extra);
    actions.push(...actions.filter(a => a.target_id === button.id).map(a => ({...a,target_id:extra.id})));
  }
  const observation = { schema_version:1, session_id:'voice-eval',map_instance_id:'recorded-lab',observer_id:'companion',
    observation_revision:1,observed_at:new Date().toISOString(),map_id:world.map,coordinate_frame:world.coordinate_frame,execution_idle:true,
    known_objects:objects.filter(o => c.scene !== 'no_button' || o.id !== button.id),
    available_actions:actions.filter(a => c.scene !== 'no_button' || a.target_id !== button.id).map((a,i) => ({...a,candidate_id:`eval-${i}`,guard_token:'fixture',depends_on:a.target_id?[a.target_id]:[]})) };
  const turns = c.pending?.map((text,i) => ({utterance_id:`utterance-${i}`,text,start_ms:i*4000,end_ms:i*4000+1000}));
  let input = {schema_version:1,session_id:'voice-eval',map_instance_id:'recorded-lab',request_id:`req-${repeat}-${c.id}`,task_id:'task',task_epoch:1,
    observation_revision:1,request_phase:'admission',user_request:{text:c.text,source:'voice_recovered',utterance_ids:turns?.map(t=>t.utterance_id)||[]},
    dialogue:c.assistant?[{utterance_id:'assistant',speaker:'assistant',text:c.assistant,source:'live_transcript',status:'fragment',task_id:null,start_ms:0,end_ms:1000}]:[],
    memory:[],observation,current_execution:null,recent_results:[],...(turns?{pending_user_turns:turns}:{}),...(c.clarification?{clarification_context:c.clarification}:{})};
  if(c.input_fixture) input=JSON.parse(await readFile(new URL('../test/fixtures/voice-incidents/'+c.input_fixture,import.meta.url),'utf8')).input;
  if(localFinal) {input.user_request.source='voice_transcribed';input.request_phase=input.clarification_context?'admission':'selection';}
  if (exportInputs) {
    if (repeat !== 1) continue;
    for (const phase of input.request_phase === 'selection' ? ['selection'] : ['admission', 'selection']) {
      const decisionInput = {...input, request_phase: phase};
      validate('decision_input', decisionInput);
      let request;
      const capture = new ChatActionModel({...modelOptions, fetchImpl: async (_url, init) => {
        request = JSON.parse(init.body);
        throw new Error('offline_capture');
      }});
      try { await capture.decide(decisionInput); } catch (error) { if (!request) throw error; }
      exported.push({format_version: 1, contract_version: 1, id: `${c.id}:${phase}`,
        split: 'eval', group_id: 'legacy-puzzle-lab', scenario_id: c.id,
        evidence: 'offline fixture; no model or engine execution', expected: c,
        input: decisionInput, model_options: modelOptions, request,
        source_sha256: report.source_sha256});
    }
    continue;
  }

  const result={id:c.id,repeat,issues:c.issues,expected:c,ok:false};
  const began=performance.now();
  try {
    validate('decision_input',input);
    if(input.request_phase==='selection') {
      result.selection=await model.decide(input);
      result.ok=c.selection_kind ? result.selection.kind===c.selection_kind : c.action ?
        result.selection.action?.action===c.action&&result.selection.action?.target_id===input.observation.known_objects.find(o=>o.label===c.target)?.id :
        c.admission.includes(result.selection.kind);
    } else {
    result.admission=await model.decide(input);
    result.ok=c.admission.includes(result.admission.kind);
    if(result.admission.kind==='replace'&&(c.action||c.selection_kind)) {
      result.selection=await model.decide({...input,request_phase:'selection'});
      const target=input.observation.known_objects.find(o=>o.label===c.target);
      result.ok &&= c.selection_kind ? result.selection.kind===c.selection_kind : result.selection.action?.action===c.action&&result.selection.action?.target_id===target?.id;
    }
    }
  } catch(error) {result.ok=false;result.error=error.code||error.message;}
  result.duration_ms=Math.round(performance.now()-began);
  report.results.push(result);
  report.passed=report.results.filter(r=>r.ok).length;report.failed=report.results.length-report.passed;
  await writeFile(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({id:c.id,repeat,ok:result.ok,admission:result.admission?.kind,selection:result.selection?.kind,question:result.admission?.question||result.selection?.question,error:result.error}));
  if(result.error?.includes('connect') || result.error==='model_http_error') throw new Error('local_model_not_ready; partial report saved');
}
if (exportInputs) {
  const destination = resolve(exportInputs);
  await mkdir(dirname(destination), {recursive:true});
  await writeFile(destination, exported.map(row=>JSON.stringify(row)).join('\n')+'\n', {flag:'wx'});
  console.log(JSON.stringify({evaluation_inputs:exported.length, destination, network_calls:0}));
} else console.log(JSON.stringify({passed:report.passed,total:report.results.length,output}));
if(report.failed) process.exitCode=1;

import {createHash} from 'node:crypto';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {validate} from '../src/coordinator/contracts.mjs';

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function prepareInput({id,group_id,scenario_id,split,input,model_options}) {
  if (![id,group_id,scenario_id].every(v=>typeof v==='string' && v.trim()) ||
      !['train','validation','eval'].includes(split)) throw new Error('invalid_metadata');
  validate('decision_input',input);
  let request;
  const model=new ChatActionModel({...model_options,url:'http://127.0.0.1:1234/v1/chat/completions',
    fetchImpl:async (_url,init)=>{request=JSON.parse(init.body);throw new Error('offline_capture');}});
  try {await model.decide(input);} catch(error) {if(!request) throw error;}
  if(!request) throw new Error('missing_model_request');
  return {format_version:1,contract_version:1,id,group_id,scenario_id,split,input,model_options,request,
    evidence:'offline input capture; no model or engine execution'};
}

// Replay against the real adapter without contacting a model or game.
export async function verifyCandidate(row) {
  if (row.format_version !== 1 || row.contract_version !== 1) throw new Error('unsupported_version');
  if (!row.id || !row.group_id || !row.scenario_id) throw new Error('missing_identity');
  if (!['train','validation','eval'].includes(row.split)) throw new Error('invalid_split');
  if (row.review?.status !== 'approved' || !row.review.reviewer?.trim() || !row.review.evidence?.trim()) throw new Error('review_required');
  if (typeof row.completion !== 'string') throw new Error('missing_completion');
  const raw = JSON.parse(row.completion);
  validate('decision_input', row.input);
  let captured = false, rejected = false;
  const model = new ChatActionModel({...row.model_options,
    url:'http://127.0.0.1:1234/v1/chat/completions',
    onDiagnostic: (event) => { if(event === 'model.decision_rejected') rejected = true; },
    fetchImpl: async (_url, init) => {
      if (hash(JSON.parse(init.body)) !== hash(row.request)) throw new Error('request_drift');
      captured = true;
      return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:row.completion}}]}),
        {status:200,headers:{'content-type':'application/json'}});
    }});
  const decision = await model.decide(row.input);
  if (!captured || rejected || decision.kind !== raw.kind) throw new Error('adapter_corrected_response');
  return {messages:[...row.request.messages,{role:'assistant',content:row.completion}],
    metadata:{id:row.id,group_id:row.group_id,scenario_id:row.scenario_id,
      contract_version:1,request_sha256:hash(row.request),review:row.review,
      ...(row.label_source?{label_source:row.label_source}:{}),
      ...(row.teacher_completion?{teacher_completion_sha256:hash(row.teacher_completion)}:{})}};
}

export async function buildDataset(rows, evaluation) {
  if (!evaluation.length) throw new Error('evaluation_required');
  const reservedGroups = new Set(evaluation.map(r=>r.group_id));
  const reservedScenarios = new Set(evaluation.map(r=>r.scenario_id));
  const prompts = new Map(evaluation.map(r=>[hash(r.request.messages), 'eval']));
  const groups = new Map(), ids = new Set(), seen = new Set();
  const output = {train:[],validation:[],eval:[],rejected:[]};
  for (const row of rows) {
    try {
      if (ids.has(row.id)) throw new Error('duplicate_id');
      ids.add(row.id);
      if (row.split !== 'eval' && (reservedGroups.has(row.group_id) || reservedScenarios.has(row.scenario_id))) throw new Error('reserved_evaluation');
      const prompt = hash(row.request?.messages);
      if ((groups.has(row.group_id) && groups.get(row.group_id) !== row.split) ||
          (prompts.has(prompt) && prompts.get(prompt) !== row.split)) throw new Error('split_leakage');
      if (seen.has(prompt)) throw new Error('duplicate_prompt');
      const sample = await verifyCandidate(row);
      groups.set(row.group_id,row.split); prompts.set(prompt,row.split); seen.add(prompt);
      output[row.split].push(sample);
    } catch (error) { output.rejected.push({id:row.id ?? null,reason:error.code || error.message}); }
  }
  return output;
}

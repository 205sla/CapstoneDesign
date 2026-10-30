import {readFile,writeFile,mkdir,open} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {prepareInput,buildDataset,hash,verifyCandidate} from './dataset.mjs';
import {generateScenarios,scoreDecision} from './scenarios.mjs';
const arg=name=>process.argv.find(a=>a.startsWith(`--${name}=`))?.slice(name.length+3);

async function prepare() {
  if(!arg('input')||!arg('output')) throw new Error('usage: --input=decision-inputs.jsonl --output=NEW.jsonl');
  const rows=(await readFile(resolve(arg('input')),'utf8')).split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));
  const result=[];
  for(const row of rows) result.push(await prepareInput(row));
  const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
  await writeFile(output,result.map(r=>JSON.stringify(r)).join('\n')+(result.length?'\n':''),{flag:'wx'});
  console.log(JSON.stringify({prepared:result.length,network_calls:0,output}));
}

async function generate() {
  const output=process.argv.find(a=>a.startsWith('--output='))?.slice(9);
  if(!output) throw new Error('usage: --output=NEW_DIRECTORY');
  const rows=await generateScenarios();const directory=resolve(output);
  await mkdir(directory,{recursive:false});
  for(const split of ['train','validation','eval','all']) {
    const selected=split==='all'?rows:rows.filter(r=>r.split===split);
    await writeFile(join(directory,split+'.jsonl'),selected.map(r=>JSON.stringify(r)).join('\n')+'\n');
  }
  const manifest={version:1,count:rows.length,sha256:hash(rows),splits:{train:32,validation:16,eval:16},
    evidence:'Synthetic layout and wording families, not real engine maps; no generalization claim',
    excluded:['engine outcome','multi-step planning','experience-memory transfer','human voice','navigation failures']};
  await writeFile(join(directory,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  console.log(JSON.stringify(manifest));
}

async function collect() {
  if (!arg('input') || !arg('output') || !arg('model')) throw new Error('usage: --input=inputs.jsonl --output=NEW.jsonl --model=LOCAL_MODEL_ID [--url=http://127.0.0.1:1234/v1/chat/completions]');
  const url = arg('url') || 'http://127.0.0.1:1234/v1/chat/completions';
  if(!['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname)) throw new Error('local_model_required');
  const rows=(await readFile(resolve(arg('input')),'utf8')).split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));
  const output=resolve(arg('output'));await mkdir(dirname(output),{recursive:true});
  const file=await open(output,'wx');
  try {
    for(const source of rows) {
      const row=structuredClone(source);
      row.model_options={...row.model_options,url,model:arg('model')};
      delete row.completion;delete row.error;delete row.decision;
      row.review={status:'pending'};
      row.evidence='local model decision only; no engine execution; not a verified label';
      const start=performance.now();
      const model=new ChatActionModel({...row.model_options,
        fetchImpl:async (endpoint,init)=>{
          const body=JSON.parse(init.body);
          // The collector may change the model, but not the task or prompt silently.
          if(hash({...body,model:source.request.model})!==hash(source.request)) throw new Error('request_drift');
          row.request=body;
          return fetch(endpoint,init);
        },onDiagnostic:(event,data)=>{
          if(event==='model.decoded_decision') row.completion=JSON.stringify(data.decision);
          if(event==='model.decision_rejected') row.adapter_rejection=data.reason;
          if(event==='model.wire_response') row.usage=data.usage;
        }});
      try {row.decision=await model.decide(row.input);} catch(error) {row.error=error.code||error.message;}
      row.duration_ms=Math.round(performance.now()-start);
      await file.write(JSON.stringify(row)+'\n');
      console.log(JSON.stringify({id:row.id,kind:row.decision?.kind,error:row.error,review:'pending'}));
      if(row.error) {
        process.exitCode=1;
        // A bad decision is useful negative evidence; only transport failures stop collection.
        if (!['model_invalid_interaction_goal','model_invalid_decision','action_not_available',
          'model_invalid_json','model_incomplete'].includes(row.error)) break;
      }
    }
  } finally {await file.close();}
}

async function review() {
  // Only reviews this pinned, agent-authored synthetic suite. Never auto-approves arbitrary gameplay logs.
  if(!arg('input')||!arg('output')) throw new Error('usage: --input=collected.jsonl --output=NEW_DIRECTORY');
  const rows=(await readFile(resolve(arg('input')),'utf8')).trim().split(/\r?\n/).map(JSON.parse);
  const canonical=new Map((await generateScenarios()).map(r=>[r.id,r]));
  if(rows.length!==canonical.size || new Set(rows.map(r=>r.id)).size!==rows.length) throw new Error('incomplete_suite');
  const questions={
    already_active:'그 레버는 이미 켜져 있어요. 다시 조작하지 않고 그대로 둘까요?',
    ambiguous:'왼쪽 레버와 오른쪽 레버 중 어느 레버를 조작할까요?',
    missing:'현재 관측에 버튼이 없어요. 버튼이 있는 곳을 확인해 주시겠어요?',
    unavailable:'그 레버는 플레이어 전용이라 제가 조작할 수 없어요. 직접 조작해 주시겠어요?'
  };
  const reviewed=[],failures=[];
  const report={count:rows.length,branch_action_matches:0,raw_errors:0,by_split:{},by_category:{},labels:{},
    human_reviewed:0,engine_executed:0,source_sha256:hash(rows),
    limitations:['ask matches only branch, not question semantics','fixed synthetic templates; no unseen real-map claim','agent-authored corrections are supervised labels, not teacher distillation']};
  for(const row of rows) {
    const reference=canonical.get(row.id);
    if(!reference || hash(row.input)!==hash(reference.input) || hash(row.expected)!==hash(reference.expected) ||
        row.group_id!==reference.group_id || row.split!==reference.split || row.category!==reference.category ||
        hash({...row.request,model:reference.request.model})!==hash(reference.request)) throw new Error('suite_drift:'+row.id);
    const matched=scoreDecision(row);
    for(const [field,key] of [['by_split',row.split],['by_category',row.category]]) {
      report[field][key]??={matched:0,total:0};report[field][key].total++;report[field][key].matched+=Number(matched);
    }
    report.branch_action_matches+=Number(matched);report.raw_errors+=Number(Boolean(row.error));
    if(!matched) failures.push({id:row.id,category:row.category,expected:row.expected,completion:row.completion,error:row.error});
    let completion,label_source;
    if(row.expected.kind==='action' && matched) {completion=row.completion;label_source='teacher_action_checked_against_synthetic_spec';}
    else {
      label_source='agent_authored_synthetic_correction';
      if(row.expected.kind==='ask') completion=JSON.stringify({kind:'ask',question:questions[row.category]});
      else {
        const candidates=JSON.parse(row.request.messages.at(-1).content).available_candidates;
        const candidate=candidates.find(c=>c.target_id===row.expected.target_id && c.action===row.expected.action);
        if(!candidate) throw new Error('missing_expected_candidate');
        completion=JSON.stringify({kind:'action',candidate_id:candidate.candidate_id,interaction_goal:row.expected.interaction_goal});
      }
    }
    const sample={...row,teacher_completion:row.completion??null,teacher_error:row.error??null,completion,label_source,
      review:{status:'approved',reviewer:'Codex synthetic-spec review (not human)',
        evidence:`Pinned generated suite: ${row.category}; explicit request, target, state and candidate availability checked; no engine proof.`}};
    delete sample.error;delete sample.adapter_rejection;delete sample.decision;
    await verifyCandidate(sample);reviewed.push(sample);
    report.labels[label_source]=(report.labels[label_source]??0)+1;
  }
  const out=resolve(arg('output'));await mkdir(out,{recursive:false});
  for(const [name,data] of [['reviewed',reviewed],['failures',failures]]) await writeFile(join(out,name+'.jsonl'),data.map(r=>JSON.stringify(r)).join('\n')+'\n');
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}

async function build() {
  if (!arg('input') || !arg('eval') || !arg('output')) throw new Error('usage: --input=candidates.jsonl --eval=evaluation.jsonl --output=NEW_DIRECTORY');
  const read = async path => (await readFile(resolve(path),'utf8')).split(/\r?\n/).filter(s=>s.trim()).map(s=>JSON.parse(s));
  const rows = await read(arg('input')), evaluation = await read(arg('eval'));
  const result = await buildDataset(rows,evaluation);
  const out = resolve(arg('output'));
  // Refuse to overwrite an existing dataset release.
  await mkdir(out,{recursive:false});
  for (const key of ['train','validation','eval','rejected'])
    await writeFile(join(out,key+'.jsonl'),result[key].map(row=>JSON.stringify(row)).join('\n')+(result[key].length?'\n':''));
  const report = {format_version:1,created_at:new Date().toISOString(),
    input_sha256:hash(rows),evaluation_sha256:hash(evaluation),
    counts:Object.fromEntries(Object.entries(result).map(([key,value])=>[key,value.length])),
    evaluation_inputs:evaluation.length,network_calls:0,
    limitations:['Manual review is required; schema validity is not semantic correctness.',
      'Group IDs must cover related maps, episodes and paraphrases; automatic grouping is not inferred.',
      'Evaluation novelty must be audited separately; legacy fixtures may occur in prompt examples.',
      'No tokenizer estimate, training or engine execution performed.']};
  await writeFile(join(out,'manifest.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
  if(result.rejected.length) process.exitCode=1;
}

const commands={prepare,generate,collect,review,build};
const name=process.argv[2];
if(!name||name==='--help') {
  console.log(`Training preparation (run from LiveDemo):
  node training-prep/cli.mjs prepare --input=SCENARIOS.jsonl --output=NEW.jsonl
  node training-prep/cli.mjs generate --output=NEW_DIRECTORY
  node training-prep/cli.mjs collect --input=INPUTS.jsonl --output=NEW.jsonl --model=LOCAL_ID [--url=LOCAL_URL]
  node training-prep/cli.mjs review --input=COLLECTED.jsonl --output=NEW_DIRECTORY
  node training-prep/cli.mjs build --input=REVIEWED.jsonl --eval=EVAL.jsonl --output=NEW_DIRECTORY
  python training-prep/prepare-sft.py --help
Review is ONLY for the pinned synthetic suite; it never approves arbitrary gameplay logs.
These commands prepare single-action v1 data, not Inquiry hypothesis/experiment training.`);
}else if(Object.hasOwn(commands,name))await commands[name]();
else throw new Error(`unknown_training_command: ${name}`);

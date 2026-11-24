import json, pathlib, statistics, collections, shutil, hashlib
root = pathlib.Path(__file__).resolve().parents[4]
out = pathlib.Path(__file__).parent
evidence = root/'Docs/Evidence/20261121-SevenStageAutomation'
summary = json.loads((evidence/'summary.json').read_text(encoding='utf-8'))
baseline_dir = root/'Saved/GameplayDiagnostics/2026-11-21T00-44-20-733Z-29048-c5a461da'
def events(folder):
    return [json.loads(line) for f in sorted(folder.rglob('events-*.jsonl')) for line in f.open(encoding='utf-8')]
before, after = events(baseline_dir), events(evidence/'diagnostics')
session = root/'Saved/AI/Sessions/019A97C5-4006-FF4C-0940-60BDCC52029E'
agent_file = next((session/'Agents').rglob('CurrentState.json'))
agent = json.loads(agent_file.read_text(encoding='utf-8'))
memory_file = next((root/'Saved/AI/AgenticMemory/019A97C5-4006-FF4C-0940-60BDCC52029E').glob('*.json'))
memory = json.loads(memory_file.read_text(encoding='utf-8'))
shutil.copy2(memory_file, evidence/'agentic-memory-final.json')
q = summary['questions']
latency = [x['first_substantive_captured_text_ms']/1000 for x in q if x['first_substantive_captured_text_ms'] is not None]
stage = []
for n in range(1,8):
    rows=[x for x in q if x['stage']==n]
    ts=[x['first_substantive_captured_text_ms']/1000 for x in rows if x['first_substantive_captured_text_ms'] is not None]
    stage.append({'stage':n,'questions':len(rows),'text_answers':len(ts),'median_s':statistics.median(ts)})
files = {'observation':(session/'Observations.jsonl').stat().st_size,
         'experiences':(agent_file.parent/'Experiences.jsonl').stat().st_size,
         'agent_current':agent_file.stat().st_size,'world_current':(session/'CurrentState.json').stat().st_size,
         'diagnostics':sum(f.stat().st_size for f in (evidence/'diagnostics').rglob('events-*.jsonl'))}
def compact(e):return {k:e[k] for k in ['sequence','at','event','data']}
baseline_selected=[compact(e) for e in before if e['event']=='turn_voice.selected' and any(w in e['data'].get('text','') for w in ['레버 때문인지는','기억나는 건','단서로는 쓸','주황 레버가 다리를'])]
metrics={'baseline':{'run_id':baseline_dir.name,'duration_s':1516,'transcripts':71,'diagnostic_events':len(before),'execution_completed':19,'execution_total':19,'experience_events':22037,'action_episodes':59,'storage_bytes':{'observation':87099809,'experiences':121155834,'agent_current':1460790,'world_current':49248,'diagnostics':9793186}},
 'current':{'run_id':'2026-11-21T01-45-16-547Z','duration_s':643.082,'questions':len(q),'text_answers':len(latency),'median_text_s':statistics.median(latency),'max_text_s':max(latency),'diagnostic_events':len(after),'question_window_completed_ops':sum(len(x['completed_operations']) for x in q),'question_window_failed_ops':sum(len(x['failed_operations']) for x in q),'retrieval_questions':sum(bool(x['retrieved_episode_ids']) for x in q),'used_questions':sum(bool(x['used_episode_ids']) for x in q),'experience_events':agent['experience_sequence'],'action_episodes':len(agent['action_episodes']),'note_count':len(memory['notes']),'room_bundles':len(memory['rooms']),'memory_bytes':memory_file.stat().st_size,'storage_bytes':files,'stage_latency':stage,'amem_events':{k:v for k,v in collections.Counter(e['event'] for e in after).items() if k.startswith('amem.')}},
 'baseline_selected_quotes':baseline_selected,'current_questions':q,
 'limitations':['Different voice vs post-ASR text inputs, durations, questions, player assistance and stage coverage. No causal A/B performance claim.','Question-window operations are not directly comparable to session-wide operations.','Raw bytes and memory notes measure different representations. No raw deletion or compression ratio claim.']}
(out/'metrics.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
(evidence/'weekly-report-metrics.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:v for k,v in metrics['current'].items() if k not in ['stage_latency','amem_events']},ensure_ascii=False))

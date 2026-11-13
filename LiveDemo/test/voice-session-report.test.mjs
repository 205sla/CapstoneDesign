import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVoiceSession } from '../src/coordinator/voice-session-report.mjs';
import { incompleteVoiceQuestion } from '../src/coordinator/voice-model-profile.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';
import { readFileSync } from 'node:fs';
const rows = entries => entries.map(([event,data],i)=>({run_id:'run',sequence:i+1,at:'2026-10-16T00:00:00Z',event,data}));
const context = { session_id:'s',dialogue_id:'d' };

test('held input questions and cooperative aborts remain visible outside legacy counters',()=>{
 const report=analyzeVoiceSession(rows([
  ['cooperation.input_held',{...context,id:'held',reason:'input_unprocessed',question:'How should we continue?'}],
  ['model.cooperative_failed',{call_id:'c',evaluation_id:'e',kind:'cooperative_meaning',signal_aborted:true,code:'model_transport_unconfirmed'}],
  ['cooperation.assistant_yielded',{evaluation_id:'e',reason:'user_request'}],
  ['model.cooperative_followup',{evaluation_id:'f',relation:'preserve_information'}],
  ['cooperation.clarification_closed',{...context,id:'held',reason:'answer'}],
 ]));
 assert.equal(report.cooperation.questions_opened,1);assert.equal(report.cooperation.questions_answered,1);
 assert.equal(report.cooperation.model_failures.length,1);assert.equal(report.cooperation.assistant_yields.length,1);
 assert.equal(report.cooperation.followups.length,1);assert.equal(report.totals.model_failures,0);
});

test('status and speech accounting separates context ACK, generated speech and unconfirmed notices', () => {
  const report=analyzeVoiceSession(rows([
    ['status.query',{...context,id:'q',query:'arrival'}],
    ['speech.notice_sent',{...context,id:'n1',state:'pending',attempts:1}],
    ['speech.notice_ack',{...context,id:'n1',accepted:true}],
    ['speech.notice_sent',{...context,id:'n1',state:'pending',attempts:2,context_accepted:true}],
    ['speech.notice_outcome',{...context,id:'n1',state:'unconfirmed',attempts:2,context_accepted:true}],
    ['speech.notice_outcome',{...context,id:'n2',state:'speech_observed',attempts:0,context_accepted:false}],
  ]));
  assert.equal(report.totals.status_queries,1);assert.equal(report.totals.submissions,0);
  assert.equal(report.totals.feedback_speech_observed,1);assert.equal(report.totals.feedback_unconfirmed,1);
  assert.equal(report.execution_feedback.notices.length,2);
});

test('voice report traces input outcomes and distinguishes an accepted command from engine-confirmed completion', () => {
  const trace = rows([
    ['diagnostics.started',{}],
    ['live.event',{...context,type:'session.input_transcript.delta',event_id:'input1',delta:'버튼 눌러줘'}],
    ['voice.turn',{...context,input_event_id:'input1',utterance_id:'u1',text:'버튼 눌러줘',state:'pending'}],
    ['voice.turn',{...context,input_event_id:'input1',utterance_id:'u1',text:'버튼 눌러줘',state:'submitted',request_id:'r1'}],
    ['request.auto_submitted',{...context,draft_id:'r1',text:'버튼 눌러줘',kind:'request',utterance_ids:['u1']}],
    ['coordinator.decision_input',{detail:{session_id:'s',task_id:'t1',request_id:'m1',request_phase:'selection',user_request:{text:'버튼 눌러줘',utterance_ids:['u1']},dialogue:[]}}],
    ['coordinator.decision_response',{detail:{task_id:'t1',request_id:'m1',kind:'action'}}],
    ['coordinator.execution_command',{detail:{task_id:'t1',operation_id:'o1',action:{action:'interact',target_id:'button'}}}],
    ['engine.event',{detail:{operation_id:'o1',sequence:1,status:'accepted',result:null}}],
  ]);
  const pending = analyzeVoiceSession(trace);
  assert.equal(pending.totals.confirmed_completions,0);
  assert.deepEqual(pending.coverage.unaccounted_input_events,[]);
  assert.deepEqual(pending.requests[0].tasks,['t1']);
  trace.push({run_id:'run',sequence:10,event:'engine.event',data:{detail:{operation_id:'o1',sequence:2,status:'completed',result:{confirmed:true,arrived:true,interaction_applied:true}}}});
  assert.equal(analyzeVoiceSession(trace).totals.confirmed_completions,1);
});

test('voice report never reports missing/truncated/legacy evidence as zero loss', () => {
  const trace=rows([['diagnostics.started',{}],['live.event',{...context,type:'session.input_transcript.delta',event_id:'input1',delta:'가장 가까운'}],['diagnostics.closed',{}]]);
  const legacy=analyzeVoiceSession(trace);
  assert.equal(legacy.coverage.unaccounted_input_events,null);
  assert.equal(legacy.coverage.input_ledger,'unknown_legacy');
  trace.splice(2,0,{run_id:'run',sequence:4,event:'voice.turn',data:{...context,input_event_id:'other',utterance_id:'u1',state:'pending'}});
  const broken=analyzeVoiceSession(trace,['parse_error:events-001.jsonl:8']);
  assert.equal(broken.coverage.integrity,'incomplete');
  assert.equal(broken.coverage.unaccounted_input_events.length,1);
  assert.ok(broken.warnings.includes('pending_turns_at_process_close'));
});

test('voice rejection guard never chooses an action and distinguishes complete endings, noun commands and pending clarification', () => {
  const input=text=>({user_request:{source:'voice_recovered',text}});
  for(const text of ['레버 좀 닫','버튼을 누르','문을 열']) assert.ok(incompleteVoiceQuestion(input(text)));
  for(const text of ['레버 닫아봐','문 열지 마','레버 있는 곳으로 이동','응']) assert.equal(incompleteVoiceQuestion(input(text)),null);
  const answer={...input('응'),clarification_context:{user_request:'이동해줘',question:'어디로 이동할까요?'}};
  assert.ok(incompleteVoiceQuestion(answer));
  assert.equal(incompleteVoiceQuestion({...answer,pending_user_turns:[{text:'레버 있는 곳으로'},{text:'응'}]}),null);
  assert.ok(incompleteVoiceQuestion({...answer,pending_user_turns:[{text:'레버 좀 닫'},{text:'응'}]}));
});

test('reliable model contract keeps pressing separate from desired state and rejects malformed goal claims', async () => {
  const input=JSON.parse(readFileSync(new URL('fixtures/voice-incidents/button-after-lever.json',import.meta.url),'utf8')).input;
  for(const goal of ['operate_once','ensure_inactive','not_applicable','invented']) {
    const events=[];
    const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'fixture',profile:'reliable_lab',reasoningEffort:'none',maxOutputTokens:512,
      onDiagnostic:(event,data)=>{events.push({event,data});}, fetchImpl:async(_url,options)=>{
        const body=JSON.parse(options.body), payload=JSON.parse(body.messages.at(-1).content);
        assert.equal(body.reasoning_effort,'none');
        assert.equal(body.max_tokens,512);
        const candidate=payload.available_candidates.find(c=>c.target_label==='BP_LabButton'&&c.action==='interact');
        return new Response(JSON.stringify({model:'fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'action',candidate_id:candidate.candidate_id,interaction_goal:goal})}}]}));
      }});
    if(['not_applicable','invented'].includes(goal)) await assert.rejects(model.decide(input),/model_invalid/);
    else {
      const decision=await model.decide(input);
      assert.equal(decision.kind,goal==='operate_once'?'action':'keep_current');
    }
    assert.ok(events.some(e=>e.event==='model.wire_request'&&/^[a-f0-9]{64}$/.test(e.data.payload_sha256)));
    assert.ok(events.some(e=>e.event==='model.decoded_decision'&&e.data.decision.interaction_goal===goal));
  }
});

test('completed online transcription and failures remain distinct from historical worker logs', () => {
  const rows = [
    { run_id: 'r', event: 'transcription.result', data: { type: 'transcript', text: '레버 조작해줘' } },
    { run_id: 'r', event: 'transcription.error', data: { code: 'transcription_timeout' } },
    { run_id: 'r', event: 'local_stt.result', data: { type: 'transcript', text: 'historical' } },
  ];
  const report = analyzeVoiceSession(rows);
  assert.equal(report.totals.transcribed_turns, 1);
  assert.equal(report.totals.transcription_failures, 1);
  assert.equal(report.totals.local_transcripts, 1);
});

test('cooperative questions and rejected transcripts are counted without treating disconnect as a user answer',()=>{
 const events=[['cooperation.clarification_opened',{id:'q1',attempts:1}],['cooperation.clarification_opened',{id:'q1',attempts:2}],
  ['cooperation.clarification_closed',{id:'q1',reason:'supersede'}],['cooperation.clarification_opened',{id:'q2'}],
  ['cooperation.clarification_closed',{id:'q2',reason:'detached'}],['cooperation.clarification_opened',{id:'q3'}],
  ['cooperation.evaluation_returned',{evaluation_id:'e',trigger:'user',answer:{intent:'ask'},elapsed_ms:700}],
  ['transcription.result',{type:'rejected',reason:'no_recognized_speech'}],['speech.audit_skipped',{utterance_id:'a',reason:'captured_scope_changed'}]];
 const report=analyzeVoiceSession(events.map(([event,data],i)=>({run_id:'r',sequence:i+1,event,data})));
 assert.equal(report.cooperation.questions_opened,3);assert.equal(report.cooperation.question_events,4);
 assert.equal(report.cooperation.questions_answered,1);assert.equal(report.cooperation.questions_pending,1);
 assert.equal(report.cooperation.evaluations.length,1);assert.equal(report.cooperation.audits_skipped.length,1);
 assert.equal(report.totals.asks,0);assert.equal(report.totals.transcription_failures,0);assert.equal(report.totals.transcription_rejections,1);
});

test('a clarification re-ask with a new ID does not leave the previous attempt pending',()=>{
 const events=[['cooperation.clarification_opened',{id:'q1',attempts:1}],['cooperation.clarification_opened',{id:'q2',attempts:2}],
  ['cooperation.clarification_closed',{id:'q2',reason:'answer'}]];
 const report=analyzeVoiceSession(events.map(([event,data],i)=>({run_id:'r',sequence:i+1,event,data})));
 assert.equal(report.cooperation.questions_pending,0);assert.equal(report.cooperation.questions_answered,1);
 assert.equal(report.cooperation.questions[0].state,'reasked');
});

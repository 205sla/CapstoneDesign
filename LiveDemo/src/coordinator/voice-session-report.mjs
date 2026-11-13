// Read-only incident accounting. No model calls, audio access or game controls.
export function analyzeVoiceSession(rows, readErrors = []) {
  const warnings = [...readErrors], inputs = new Map(), accounted = new Set(), turns = new Map(),
    legacyTurns = new Map(), usedTurns = new Set(), submissions = new Map(), decisions = new Map(), tasks = new Map(), operations = new Map(), notices = new Map(), statusQueries = [];
  const scoped = (data, id) => `${data.dialogue_id ?? data.session_id ?? ''}:${id}`;
  const taskFor = id => {
    if (!tasks.has(id)) tasks.set(id, { task_id: id, requests: [], decisions: [], operations: [] });
    return tasks.get(id);
  };
  let sequence = 0, ledger = false, closed = false, ungrounded = 0, modelFailures = 0, legacyLocalTranscripts = 0, blockedSpeech = 0, approvedSpeech = 0, transcribedTurns = 0, transcriptionFailures = 0;
  const cooperativeQuestions=new Map(),cooperativeEvaluations=new Map(),auditSkipped=[],cooperativeFailures=[],assistantYields=[],followups=[];
  let cooperativeQuestionEvents=0,transcriptionRejections=0;
  const runs = new Set(rows.map(row => row.run_id).filter(Boolean));
  if (runs.size !== 1) warnings.push('mixed_or_missing_run_identity');
  for (const row of rows) {
    if (row.sequence !== sequence + 1) warnings.push(`sequence_gap:${sequence}->${row.sequence}`);
    sequence = row.sequence;
    const d = row.data ?? {}, detail = d.detail ?? d;
    if (row.event.startsWith('diagnostics.') && ['diagnostics.limit_reached', 'diagnostics.record_truncated'].includes(row.event)) warnings.push(row.event);
    if (JSON.stringify(d).includes('[TRUNCATED]')) warnings.push('truncated_payload');
    if (row.event === 'diagnostics.closed') closed = true;
    if (row.event === 'live.event' && d.type === 'session.input_transcript.delta') inputs.set(scoped(d, d.event_id), { event_id: d.event_id, text: d.delta, at: row.at });
    if (row.event === 'voice.turn') {
      ledger = true;
      if (d.input_event_id) accounted.add(scoped(d, d.input_event_id));
      turns.set(scoped(d, d.utterance_id), { ...d, at: row.at });
    }
    if (['transcript.ignored', 'dialogue.event_rejected'].includes(row.event) && d.event_id) accounted.add(scoped(d, d.event_id));
    if (['request.auto_submitted', 'draft.confirmed'].includes(row.event)) {
      submissions.set(d.draft_id, { request_id: d.draft_id, at: row.at, text: d.text, source: d.source,
        kind: d.kind, utterance_ids: d.utterance_ids ?? [], tasks: [] });
      for (const id of d.utterance_ids ?? []) usedTurns.add(`${d.session_id}:${id}`);
    }
    if (row.event === 'coordinator.decision_input') {
      const task = taskFor(detail.task_id);
      const request = { request_id: detail.request_id, phase: detail.request_phase, text: detail.user_request.text,
        utterance_ids: detail.user_request.utterance_ids, session_id: detail.session_id, at: row.at };
      task.requests.push(request); decisions.set(detail.request_id, request);
      for (const id of request.utterance_ids) usedTurns.add(`${detail.session_id}:${id}`);
      for (const turn of detail.dialogue ?? []) if (turn.speaker === 'user') legacyTurns.set(`${detail.session_id}:${turn.utterance_id}`, turn);
    }
    if (row.event === 'coordinator.decision_response') {
      const request = decisions.get(detail.request_id);
      if (request) request.decision = { kind: detail.kind, question: detail.question ?? null, action: detail.action ?? null };
      taskFor(detail.task_id).decisions.push({ request_id: detail.request_id, kind: detail.kind, question: detail.question ?? null });
    }
    if (row.event === 'coordinator.execution_command') {
      operations.set(detail.operation_id, { operation_id: detail.operation_id, task_id: detail.task_id, action: detail.action, at: row.at, status: 'sent', confirmed: false });
      taskFor(detail.task_id).operations.push(detail.operation_id);
    }
    if (row.event === 'engine.event' && operations.has(detail.operation_id)) {
      const op = operations.get(detail.operation_id);
      if ((detail.sequence ?? 0) > (op.event_sequence ?? -1)) Object.assign(op, { status: detail.status, event_sequence: detail.sequence,
        result: detail.result, confirmed: detail.result?.confirmed === true, error: detail.error, last_event_at: row.at });
    }
    if (row.event === 'speech.ungrounded_claim') ungrounded++;
    if (row.event === 'model.call_failed') modelFailures++;
    if (row.event === 'transcription.result' && d.type === 'transcript') transcribedTurns++;
    if (row.event === 'transcription.error') transcriptionFailures++;
    if (row.event === 'transcription.result' && d.type === 'rejected') transcriptionRejections++;
    if (row.event === 'cooperation.evaluation_returned' && d.evaluation_id) cooperativeEvaluations.set(d.evaluation_id,{trigger:d.trigger,elapsed_ms:d.elapsed_ms,intent:d.answer?.intent??null});
    if (row.event === 'model.cooperative_failed') cooperativeFailures.push({...d,at:row.at});
    if (row.event === 'cooperation.assistant_yielded') assistantYields.push({...d,at:row.at});
    if (row.event === 'model.cooperative_followup') followups.push({...d,at:row.at});
    if (['cooperation.clarification_opened','cooperation.input_held'].includes(row.event)) {
      if(d.attempts>1)for(const q of cooperativeQuestions.values())
        if(q.state==='open'&&q.id!==d.id&&scoped(q,'')===scoped(d,''))Object.assign(q,{state:'reasked',replaced_by:d.id});
      cooperativeQuestionEvents++;cooperativeQuestions.set(d.id,{...d,state:'open',at:row.at});
    }
    if (row.event === 'cooperation.clarification_closed') {
      const q=cooperativeQuestions.get(d.id)??{id:d.id,opening_not_recorded:true};
      cooperativeQuestions.set(d.id,{...q,state:'closed',close_reason:d.reason,closed_at:row.at});
    }
    if (row.event === 'speech.audit_skipped') auditSkipped.push({...d,at:row.at});
    if (row.event === 'local_stt.result' && d.type === 'transcript') legacyLocalTranscripts++;
    if (row.event === 'speech.playback_blocked') blockedSpeech++;
    if (row.event === 'speech.playback_approved') approvedSpeech++;
    if (row.event === 'status.query') statusQueries.push({ ...d, at: row.at });
    if (['speech.notice_sent', 'speech.notice_outcome'].includes(row.event)) notices.set(scoped(d, d.id), { ...d, at: row.at });
    if (row.event === 'speech.notice_ack' && d.accepted && notices.has(scoped(d, d.id))) notices.get(scoped(d, d.id)).context_accepted = true;
  }
  for (const task of tasks.values()) for (const submission of submissions.values())
    if (submission.utterance_ids.length && task.requests.some(request => submission.utterance_ids.every(id => request.utterance_ids.includes(id)))) submission.tasks.push(task.task_id);
  const unaccounted = ledger ? [...inputs].filter(([id]) => !accounted.has(id)).map(([, input]) => input) : null;
  const legacyCandidates = ledger ? [] : [...legacyTurns].filter(([id]) => !usedTurns.has(id)).map(([, turn]) => ({ utterance_id: turn.utterance_id, text: turn.text, start_ms: turn.start_ms, end_ms: turn.end_ms }));
  const pending = [...turns.values()].filter(turn => turn.state === 'pending');
  if (closed && pending.length) warnings.push('pending_turns_at_process_close');
  if (unaccounted?.length) warnings.push('input_events_without_recorded_outcome');
  if (!ledger) warnings.push('legacy_log_without_turn_ledger: exact input coverage is unknown');
  const report = { schema_version: 1, run_id: [...runs][0] ?? null, closed,
    evidence: 'relay transcripts, model decisions and engine ACKs only; does not certify microphone capture or audible speech quality',
    coverage: { integrity: warnings.some(w => /gap|truncat|limit|mixed|parse|read/.test(w)) ? 'incomplete' : 'recorded_events_only',
      input_ledger: ledger ? 'available' : 'unknown_legacy', input_fragments: inputs.size, unaccounted_input_events: unaccounted },
    totals: { submissions: submissions.size, model_decisions: [...tasks.values()].reduce((n,t) => n+t.decisions.length,0),
      asks: [...tasks.values()].reduce((n,t) => n+t.decisions.filter(d=>d.kind==='ask').length,0), engine_commands: operations.size,
      confirmed_completions: [...operations.values()].filter(op=>op.status==='completed'&&op.confirmed).length,
      transcribed_turns: transcribedTurns, transcription_failures: transcriptionFailures,
      transcription_rejections: transcriptionRejections,
      model_failures: modelFailures, local_transcripts: legacyLocalTranscripts,
      blocked_speech_segments: blockedSpeech, approved_speech_segments: approvedSpeech,
      ungrounded_spoken_claims: ungrounded, pending_turns: ledger ? pending.length : null,
      status_queries: statusQueries.length, feedback_speech_observed: [...notices.values()].filter(n => n.state === 'speech_observed').length,
      feedback_unconfirmed: [...notices.values()].filter(n => n.state === 'unconfirmed').length },
    cooperation: {evaluations:[...cooperativeEvaluations.values()],questions:[...cooperativeQuestions.values()],
      model_failures:cooperativeFailures,assistant_yields:assistantYields,followups,
      question_events:cooperativeQuestionEvents,questions_opened:[...cooperativeQuestions.values()].filter(q=>!q.opening_not_recorded).length,
      questions_answered:[...cooperativeQuestions.values()].filter(q=>['answer','supersede'].includes(q.close_reason)).length,
      questions_pending:[...cooperativeQuestions.values()].filter(q=>q.state==='open').length,audits_skipped:auditSkipped,
      evidence:'Separate cooperative path; legacy model_decisions/asks do not include these events. Closed on detach is not resolved by a user.'},
    execution_feedback: { notices: [...notices.values()], status_queries: statusQueries,
      evidence: 'context ACK is not speech; speech_observed requires matching generated transcript and voiced output PCM, not physical playback certification' },
    turns: [...turns.values()], requests: [...submissions.values()], tasks: [...tasks.values()], operations: [...operations.values()],
    legacy_unsubmitted_candidates: legacyCandidates, warnings: [...new Set(warnings)] };
  return report;
}

export function voiceSessionMarkdown(report) {
  const cell = text => String(text ?? '').replaceAll('|','\\|').replaceAll('\n',' / ');
  return `# 음성·행동 세션 점검\n\n회차: ${report.run_id}\n\n` +
    `접수 ${report.totals.submissions} · 모델 판단 ${report.totals.model_decisions} · 확인 질문 ${report.totals.asks} · 엔진 명령 ${report.totals.engine_commands} · 엔진 확인 완료 ${report.totals.confirmed_completions}\n\n` +
    `확정 마이크 전사 ${report.totals.transcribed_turns} · 전사 서비스 실패 ${report.totals.transcription_failures} · 전사 결과 거부 ${report.totals.transcription_rejections ?? 0}\n\n` +
    `협동 경로 판단 ${report.cooperation?.evaluations.length ?? 0} · 확인 질문 ${report.cooperation?.questions_opened ?? 0}개(알림 ${report.cooperation?.question_events ?? 0}회) · 사용자 답/정정으로 해소 ${report.cooperation?.questions_answered ?? 0} · 남은 질문 ${report.cooperation?.questions_pending ?? 0}. 위 기존 경로 판단/질문 집계와 별도다.\n\n` +
    `기존 경로 모델 실패 ${report.totals.model_failures} · 협동 경로 호출 실패/중단 ${report.cooperation?.model_failures?.length??0} · 사용자 요청으로 발언 검사 양보 ${report.cooperation?.assistant_yields?.length??0} · 후속 비교 ${report.cooperation?.followups?.length??0}. 중단에는 사용자 선점과 세션 종료도 포함하므로 원인을 별도로 확인한다.\n\n` +
    `수신 전사 이후만 점검한다. 마이크 원음·청취 품질과 성공을 동일시하지 않는다. 입력 대장: ${report.coverage.input_ledger}, 로그 범위: ${report.coverage.integrity}.\n\n` +
    `상태 조회 ${report.totals.status_queries ?? 0} · 안내 자막+유성 PCM 관찰 ${report.totals.feedback_speech_observed ?? 0} · 안내 미확인 ${report.totals.feedback_unconfirmed ?? 0}. 접수 ACK와 실제 사람 청취는 별도다.\n\n` +
    `| 요청 | 사용자 원문 | 연결된 판단 | 엔진 결과 |\n|---|---|---|---|\n` +
    report.requests.map(request => {
      const tasks = report.tasks.filter(task => request.tasks.includes(task.task_id));
      const ops = report.operations.filter(op => request.tasks.includes(op.task_id));
      return `| ${request.request_id} | ${cell(request.text)} | ${cell(tasks.flatMap(t=>t.decisions.map(d=>d.kind+(d.question?': '+d.question:''))).join(' → ')) || '없음'} | ${cell(ops.map(op=>`${op.action.action}: ${op.status} (confirmed=${op.confirmed})`).join(', ')) || '명령 없음'} |`;
    }).join('\n') + `\n\n## 확인할 항목\n\n` +
    (report.warnings.length ? report.warnings.map(w=>`- ${w}`).join('\n') : '- 기록된 범위에서 로그 누락 경고 없음') +
    `\n\n출력 전사에서 감지한 근거 없는 실행 주장 후보: ${report.totals.ungrounded_spoken_claims}건(부분 전사 감지이며 실제 재생 여부는 별도). 구형 로그의 미접수 의심 발화: ${report.legacy_unsubmitted_candidates.length}건(자동 실패 확정 아님). 자세한 ID·원문·엔진 근거는 같은 이름의 JSON에 보관한다.\n`;
}

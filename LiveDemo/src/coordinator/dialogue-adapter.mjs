import { randomUUID } from 'node:crypto';
import { fail } from './contracts.mjs';
import { diagnosticCode } from '../diagnostics.mjs';

const greeting = /^(안녕(?:하세요)?|반가워(?:요)?|고마워(?:요)?|감사합니다|hi|hello|thanks)[.!?\s]*$/i;
// Only a standalone, affirmative cancellation bypasses action-model selection.
// Negations and compound movement requests still go through the normal model.
const cancelText = /^(?:(?:작업|행동|이동)(?:을)?\s*)?(?:취소(?:해\s*(?:줘|주세요)?)?|멈춰(?:\s*(?:줘|주세요))?|정지(?:해\s*(?:줘|주세요)?)?|cancel|stop)[.!?\s]*$/i;
const brief = (value) => {
  let text = '', bytes = 0;
  for (const character of String(value).toWellFormed()) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 400) break;
    text += character; bytes += size;
  }
  return text;
};
const labels = { received: '요청을 접수했습니다.', observing: '게임 상태를 확인 중입니다.', deciding: '행동을 판단 중입니다.',
  checking: '실행 조건을 다시 확인 중입니다.', dispatching: '실행 요청을 보냈으며 접수 확인 전입니다.',
  accepted: '엔진이 실행 요청을 접수했습니다.', running: '엔진이 행동 진행을 보고했습니다.',
  completed: '엔진의 실제 결과로 작업 완료를 확인했습니다.', failed: '작업이 실패했습니다.',
  unknown: '실행 결과를 확인하지 못했습니다. 자동 재실행하지 않습니다.', cancelling: '취소를 요청했습니다. 정지 확인 전입니다.',
  cancelled: '작업 취소 상태입니다.', blocked: '이전 요청이나 실행의 종료 확인을 기다리고 있습니다.' };

/** Official GPT-Live events only. A transcript delta is NEVER a command. */
export class GameDialogueAdapter {
  constructor({ coordinator, send, onChange = () => {}, onDispose = () => {}, onInvalidated = () => {}, config, diagnose = () => {} }) {
    Object.assign(this, { coordinator, send, onChange, onDispose, onInvalidated, config });
    this.diagnose = (event, data) => { try { diagnose(event, data); } catch { /* logging cannot change dialogue */ } };
    this.seen = new Set(); this.delegations = new Set(); this.taskDelegations = new Map(); this.pending = new Map();
    this.fragments = []; this.open = new Map(); this.generation = 0; this.lastConfirmed = -1;
    this.pendingDelegation = null; this.lastDelegationOffset = -1;
    this.draft = null; this.closed = false; this.stopping = false; this.error = null; this.delivery = null;
    this.listener = (event) => this.update(event); coordinator.on('update', this.listener);
  }
  snapshot() { return { draft: this.draft ? structuredClone(this.draft) : null, error: this.error,
    delivery: this.delivery, pending_appends: this.pending.size }; }
  handle(event) {
    const beforeDraftId = this.draft?.draft_id ?? null;
    const beforeDelegationId = this.pendingDelegation?.id ?? null;
    if (['session.input_transcript.delta', 'session.output_transcript.delta', 'session.delegation.created',
      'session.commentary.appended', 'session.thinking.appended', 'error'].includes(event.type)) {
      this.diagnose('live.event', { type: event.type, event_id: event.event_id, delta: event.delta,
        start_ms: event.start_ms, end_ms: event.end_ms, offset_ms: event.offset_ms,
        delegation_id: event.delegation?.id, delegation_target: event.delegation?.target,
        client_event_id: event.client_event_id ?? event.error?.client_event_id, code: event.error?.code,
        closed: this.closed, stopping: this.stopping });
    }
    if (this.closed || this.stopping) return;
    try {
      if (['session.input_transcript.delta', 'session.output_transcript.delta'].includes(event.type)) this.transcript(event);
      else if (event.type === 'session.delegation.created' && event.delegation?.target === 'client') this.propose(event);
      else if (['session.commentary.appended', 'session.thinking.appended'].includes(event.type)) {
        const pending = this.pending.get(event.client_event_id);
        if (pending) { clearTimeout(pending.timer); this.pending.delete(event.client_event_id); this.delivery = 'context_accepted'; this.onChange(); }
      } else if (event.type === 'error') {
        const id = event.client_event_id ?? event.error?.client_event_id, pending = this.pending.get(id);
        if (pending) { clearTimeout(pending.timer); this.pending.delete(id); this.delivery = 'context_rejected'; this.onChange(); }
      }
    } catch (error) {
      this.diagnose('dialogue.event_rejected', { type: event.type, event_id: event.event_id,
        code: diagnosticCode(error), draft_id: beforeDraftId, pending_delegation_id: beforeDelegationId });
      if (event.type === 'session.input_transcript.delta') { this.inputIncomplete = true; this.draft = null; this.pendingDelegation = null; }
      this.error = error.code || 'dialogue_event_invalid'; this.onChange();
    }
  }
  transcript(event) {
    if (typeof event.event_id !== 'string' || typeof event.delta !== 'string' || !event.delta.length ||
        !Number.isFinite(event.start_ms) || !Number.isFinite(event.end_ms) || event.start_ms < 0 || event.end_ms < event.start_ms) fail('invalid_transcript');
    if (this.seen.has(event.event_id)) { this.diagnose('transcript.ignored', { reason: 'duplicate_event', event_id: event.event_id }); return; }
    if (this.seen.size >= this.config.maxTranscriptEvents) fail('transcript_capacity');
    this.seen.add(event.event_id);
    const speaker = event.type === 'session.input_transcript.delta' ? 'user' : 'assistant';
    const previous = this.open.get(speaker);
    if (previous && event.start_ms < previous.end_ms) { this.draft = null; fail('transcript_out_of_order'); }
    let entry = previous;
    if (!entry || !this.coordinator.memory.utterances.includes(entry) || this.lastSpeaker !== speaker || entry.status === 'confirmed') {
      if (!event.delta.trim()) return;
      entry = this.coordinator.memory.add({ speaker, text: event.delta, source: 'live_transcript', status: 'fragment',
        task_id: this.coordinator.task?.task_id ?? null, start_ms: event.start_ms, end_ms: event.end_ms });
      this.open.set(speaker, entry);
    } else {
      if (entry.text.length + event.delta.length > 4000) { this.draft = null; fail('utterance_capacity'); }
      entry.text += event.delta; entry.end_ms = event.end_ms;
    }
    this.lastSpeaker = speaker;
    this.fragments.push({ speaker, text: event.delta, utterance_id: entry.utterance_id, start_ms: event.start_ms, end_ms: event.end_ms, index: ++this.generation });
    // maxUtterances counts whole turns, not the many ~200 ms Live deltas in each
    // turn. Evict whole old turns: only the latest user turn becomes a draft.
    // Never drop the beginning (including negations) of the current request.
    // Per-utterance length and maxTranscriptEvents still bound retained data.
    const utteranceIds = [...new Set(this.fragments.map((f) => f.utterance_id))];
    if (utteranceIds.length > this.config.maxUtterances) {
      const retained = new Set(utteranceIds.slice(-this.config.maxUtterances));
      const before = this.fragments.length;
      this.fragments = this.fragments.filter((f) => retained.has(f.utterance_id));
      this.diagnose('transcript.history_trimmed', { utterances: utteranceIds.length - retained.size,
        fragments: before - this.fragments.length });
    }
    if (speaker === 'user') {
      if (this.draft) this.diagnose('draft.invalidated', { reason: 'new_user_fragment', draft_id: this.draft.draft_id,
        event_id: event.event_id, text: this.draft.text });
      this.draft = null; // Any new fragment invalidates an on-screen confirmation token.
      // offset_ms marks when delegation occurred, not when its transcript ends.
      // A fragment spanning that point still belongs to the confirmation draft;
      // speech starting after it needs a fresh delegation, not an old ID.
      if (this.pendingDelegation && event.start_ms > this.pendingDelegation.offset_ms) {
        this.diagnose('delegation.discarded', { reason: 'speech_after_delegation', delegation_id: this.pendingDelegation.id,
          offset_ms: this.pendingDelegation.offset_ms, fragment_start_ms: event.start_ms, event_id: event.event_id });
        this.lastConfirmed = Math.max(this.lastConfirmed, this.pendingDelegation.greetingThrough ?? -1);
        this.pendingDelegation = null;
      }
      this.refreshDraft();
    }
    this.onChange();
  }
  propose(event) {
    if (this.inputIncomplete) fail('incomplete_transcript_use_text');
    const id = event.delegation.id;
    if (typeof id !== 'string' || id.length > 100 || !Number.isFinite(event.offset_ms) || event.offset_ms < 0) fail('invalid_delegation');
    if (this.delegations.has(id)) { this.diagnose('delegation.ignored', { reason: 'duplicate_id', delegation_id: id }); return; }
    if (this.delegations.size >= this.config.maxCommands) fail('delegation_capacity');
    this.delegations.add(id);
    if (event.offset_ms < this.lastDelegationOffset) {
      this.diagnose('delegation.ignored', { reason: 'old_offset', delegation_id: id, offset_ms: event.offset_ms,
        latest_offset_ms: this.lastDelegationOffset }); return;
    }
    this.lastDelegationOffset = event.offset_ms;
    this.pendingDelegation = { id, offset_ms: event.offset_ms };
    if (this.draft) this.diagnose('draft.invalidated', { reason: 'new_delegation', draft_id: this.draft.draft_id });
    this.draft = null;
    this.refreshDraft();
    this.onChange();
  }
  refreshDraft() {
    if (!this.pendingDelegation || this.inputIncomplete) return;
    const { id, offset_ms } = this.pendingDelegation;
    const unconfirmed = this.fragments.filter((f) => f.speaker === 'user' && f.index > this.lastConfirmed);
    if (!unconfirmed.length) {
      this.diagnose('draft.waiting', { reason: 'awaiting_transcript', delegation_id: id });
      return; // Keep metadata pending until its transcript arrives.
    }
    // Live can delegate at the start of its final transcript delta. Keep that
    // whole delta (including negations), but never reuse the ID for newer speech.
    if (unconfirmed.some((f) => f.start_ms > offset_ms)) {
      this.diagnose('delegation.discarded', { reason: 'unconfirmed_speech_after_delegation', delegation_id: id,
        offset_ms, fragment_start_ms: unconfirmed.find((f) => f.start_ms > offset_ms).start_ms });
      this.pendingDelegation = null; return;
    }
    // Previous conversation remains in memory, but is not part of this command.
    // Keep all fragments of the latest user utterance, including negations and
    // corrections; testing only its last delta would misclassify compound speech.
    const current = unconfirmed.filter((f) => f.utterance_id === unconfirmed.at(-1).utterance_id);
    const text = current.map((f) => f.text).join('').trim();
    delete this.pendingDelegation.greetingThrough;
    if (!text || greeting.test(text)) {
      this.diagnose('draft.skipped', { reason: 'greeting_or_empty', delegation_id: id, text });
      // More covered deltas can extend a greeting ("안녕" + "하세요"). Keep
      // that utterance intact until newer speech moves beyond this delegation.
      this.pendingDelegation.greetingThrough = current.at(-1)?.index;
      return;
    }
    if (text.length > 4000) fail('utterance_capacity');
    this.draft = { draft_id: randomUUID(), delegation_id: id, generation: this.generation,
      text, kind: cancelText.test(text) ? 'cancel' : 'request',
      utterance_ids: [...new Set(current.map((f) => f.utterance_id))], through_index: current.at(-1).index };
    this.diagnose('draft.created', { ...this.draft });
    if (!this.pendingDelegation.announced) {
      this.pendingDelegation.announced = true;
      this.append('session.commentary.append', id, '인식한 요청이 화면에 있습니다. 내용을 확인하고 요청 확정을 누르면 처리하겠습니다.');
    }
    this.onChange();
  }
  confirm({ draft_id }) {
    if (this.closed || this.stopping) fail('dialogue_closed');
    const draft = this.draft;
    if (!draft || draft.draft_id !== draft_id) fail('stale_voice_draft');
    this.diagnose('draft.confirmed', { ...draft });
    // The app issues draft_id; retransmission cannot produce another task.
    this.draft = null; this.pendingDelegation = null; this.lastConfirmed = draft.through_index;
    this.submittingDelegation = draft.delegation_id;
    try {
      if (draft.kind === 'cancel') return this.coordinator.cancel();
      return this.coordinator.submit({ command_id: draft.draft_id, text: draft.text, source: 'voice_confirmed', utterance_ids: draft.utterance_ids });
    } finally { this.submittingDelegation = null; this.onChange(); }
  }
  update(event) {
    if (this.closed || this.stopping) return;
    if (this.submittingDelegation) this.taskDelegations.set(event.task_id, this.submittingDelegation);
    if (this.taskDelegations.size > this.config.maxHistory) this.taskDelegations.delete(this.taskDelegations.keys().next().value);
    if (event.task_id !== this.coordinator.task?.task_id || event.task_epoch !== this.coordinator.epoch) return;
    const id = this.taskDelegations.get(event.task_id) ?? null;
    const spoken = ['asking', 'completed', 'failed', 'unknown', 'cancelled'].includes(event.state);
    let content = event.state === 'asking' ? event.question : labels[event.state] || event.state;
    if (event.state === 'cancelled') content = event.result?.confirmed ? '엔진이 취소와 정지를 확인했습니다.' : '실행 전 요청을 취소했습니다.';
    if (event.phase === 'holding') content = '엔진이 발판 접촉과 유지를 확인했습니다. 전체 작업은 진행 중입니다.';
    if (event.phase === 'waiting_for_player') content = '발판을 계속 밟으며 플레이어 통과를 기다리고 있습니다. 전체 작업은 진행 중입니다.';
    if (event.error) content += ` 원인: ${event.error}.`;
    this.append(spoken ? 'session.commentary.append' : 'session.thinking.append', id, content);
  }
  append(type, delegation_id, content) {
    if (this.closed || this.stopping) return;
    if (this.pending.size >= 32) { this.diagnose('context.dropped', { reason: 'append_capacity', type, delegation_id }); this.error = 'dialogue_append_capacity'; return; }
    const event_id = randomUUID();
    const timer = setTimeout(() => {
      this.diagnose('context.timeout', { type, event_id, delegation_id });
      this.pending.delete(event_id); this.delivery = 'context_unconfirmed'; this.onChange();
    }, this.config.appendTimeoutMs);
    this.pending.set(event_id, { timer });
    try {
      this.send({ type, event_id, delegation_id, content: brief(content) }); this.delivery = 'context_sent';
      this.diagnose('context.sent', { type, event_id, delegation_id, content: brief(content) });
    } catch {
      this.diagnose('context.send_failed', { type, event_id, delegation_id });
      clearTimeout(timer); this.pending.delete(event_id); this.delivery = 'context_unconfirmed';
    }
  }
  get busy() { return false; } // Gameplay never blocks Live audio or voice shutdown.
  fail(code) { this.diagnose('dialogue.error', { code }); this.error = code; this.onChange(); }
  stopNewWork() { this.diagnose('dialogue.stopping'); this.stopping = true; }
  invalidate(code) {
    if (this.closed) return;
    this.error = code;
    this.dispose();
    this.onInvalidated(code);
  }
  dispose() {
    if (this.closed) return;
    this.diagnose('dialogue.closed', { error: this.error, draft_id: this.draft?.draft_id ?? null,
      pending_delegation_id: this.pendingDelegation?.id ?? null, pending_appends: this.pending.size,
      fragments: this.fragments.length, delegations_received: this.delegations.size });
    this.closed = true; this.coordinator.off('update', this.listener);
    for (const pending of this.pending.values()) clearTimeout(pending.timer);
    this.pending.clear(); this.seen.clear(); this.delegations.clear(); this.taskDelegations.clear();
    this.fragments.length = 0; this.open.clear(); this.draft = null; this.pendingDelegation = null; this.onDispose();
  }
}

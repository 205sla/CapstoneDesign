import { fail } from './contracts.mjs';

// Compound instructions and negations still require the action model.
export const cancelText = /^(?:(?:작업|행동|이동)(?:을)?\s*)?(?:취소(?:해\s*(?:줘|주세요)?)?|멈춰(?:\s*(?:줘|주세요))?|정지(?:해\s*(?:줘|주세요)?)?|cancel|stop)[.!?\s]*$/i;

export const isVoiceGreeting = text => /^(안녕(?:하세요)?|반가워(?:요)?|고마워(?:요)?|감사합니다|hi|hello|thanks)[.!?\s]*$/i.test(text.trim());

// A bounded ledger of received USER text. It neither infers intent nor runs
// actions. Every eviction/barrier/submission has an explicit diagnostic outcome.
export class VoiceTurnBuffer {
  constructor({ now, diagnose, historyLimit = 60, maxTurns = 8, maxChars = 4000, maxAgeMs = 15000 }) {
    Object.assign(this, { now, diagnose, historyLimit, maxTurns, maxChars, maxAgeMs });
    this.turns = new Map();
  }
  outcome(turn, state, reason, extra = {}) {
    Object.assign(turn, { state, reason, ...extra });
    this.diagnose('voice.turn', { ...turn });
  }
  touch(entry, index, eventId) {
    const prior = this.turns.get(entry.utterance_id);
    const turn = { ...prior, utterance_id: entry.utterance_id, text: entry.text,
      start_ms: entry.start_ms, end_ms: entry.end_ms, through_index: index,
      first_received_ms: prior?.first_received_ms ?? this.now(), last_received_ms: this.now(),
      input_event_id: eventId, request_id: null };
    this.turns.set(entry.utterance_id, turn);
    this.outcome(turn, 'pending', prior?.state === 'submitted' ? 'revised' : 'transcript_received');
    const pending = this.pending();
    if (pending.length > this.maxTurns || pending.reduce((n, t) => n + t.text.length, 0) > this.maxChars) {
      this.discard('pending_capacity'); fail('voice_pending_capacity');
    }
    while (this.turns.size > this.historyLimit) {
      const oldest = this.turns.values().next().value;
      if (oldest.state === 'pending') this.outcome(oldest, 'discarded', 'history_capacity');
      this.turns.delete(oldest.utterance_id);
    }
  }
  pending() {
    for (const turn of this.turns.values()) if (turn.state === 'pending' && this.now() - turn.last_received_ms > this.maxAgeMs)
      this.outcome(turn, 'discarded', 'expired');
    return [...this.turns.values()].filter(t => t.state === 'pending');
  }
  context() {
    const pending = this.pending();
    for (const turn of pending.slice(0, -1)) if (isVoiceGreeting(turn.text)) this.outcome(turn, 'ignored', 'greeting');
    return pending.filter(t => t.state === 'pending').map(({ utterance_id, text, start_ms, end_ms }) => ({ utterance_id, text, start_ms, end_ms }));
  }
  settle(ids, state, reason, requestId = null) {
    for (const id of ids) {
      const turn = this.turns.get(id);
      if (turn) this.outcome(turn, state, reason, { request_id: requestId });
    }
  }
  hold(reason, ids = []) {
    // Uncertain audio can suspend authority, but cannot erase another item's text.
    for (const turn of this.turns.values()) if (turn.state === 'pending' || ids.includes(turn.utterance_id))
      this.outcome(turn, 'held', reason);
  }
  discard(reason) {
    for (const turn of this.turns.values()) if (turn.state === 'pending')
      this.outcome(turn, isVoiceGreeting(turn.text) ? 'ignored' : 'discarded', isVoiceGreeting(turn.text) ? 'greeting' : reason);
  }
  snapshot() { return structuredClone([...this.turns.values()].slice(-this.historyLimit)); }
}

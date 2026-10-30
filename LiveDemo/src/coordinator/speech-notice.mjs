import { randomUUID } from 'node:crypto';
import { spokenExecutionFact } from './execution-speech.mjs';

// Tracks generated feedback independently from context ACKs. It never touches
// the action executor. Two sends at most; stale work and user speech cancel it.
export class SpeechNotice {
  constructor({ send, current, canSpeak = () => true, diagnose = () => {}, onChange = () => {},
    clock = { now: () => performance.now(), setTimeout, clearTimeout }, retryMs = 5000, requireAudio = false }) {
    Object.assign(this, { send, current, canSpeak, diagnose, onChange, clock, retryMs, requireAudio });
    this.history = []; this.audio = []; this.generation = 0;
  }
  snapshot() { return this.notice ? structuredClone(this.notice) : null; }
  announce(fact, { sinceAudioMs = null, audioNowMs = null, reason = 'completion' } = {}) {
    this.cancel('superseded');
    const now = this.clock.now();
    this.notice = { id: randomUUID(), ...fact, reason, state: 'pending', attempts: 0, context_accepted: false,
      created_ms: now, cutoff_audio_ms: audioNowMs, transcript: '', transcript_at_ms: null, audio_observed: false };
    // A reply may already have been generated while local ASR was finishing.
    // Only that question's newer output may satisfy its notification.
    if (Number.isFinite(sinceAudioMs)) {
      const recent = this.history.filter(x => x.end_ms > sinceAudioMs && now - x.at < 8000);
      this.notice.transcript = recent.map(x => x.text).join('');
      if (recent.length) this.notice.transcript_at_ms = recent.at(-1).at;
      this.notice.audio_observed = this.audio.some(t => now - t < 8000 && recent.some(x => Math.abs(x.at - t) < 2500));
      if (this.check()) return;
      this.notice.transcript = ''; this.notice.transcript_at_ms = null; this.notice.audio_observed = false;
    }
    this.attempt();
  }
  get pending() { return this.notice?.state === 'pending'; }
  valid() { return this.pending && this.current(this.notice); }
  attempt() {
    const n = this.notice;
    if (!this.valid()) { this.cancel('state_changed'); return; }
    const lastOutput = Math.max(this.history.at(-1)?.at ?? -Infinity, this.audio.at(-1) ?? -Infinity);
    if (!this.canSpeak() || (n.attempts > 0 && this.clock.now() - lastOutput < 1000)) {
      if (this.clock.now() - n.created_ms >= 15000) this.finish('unconfirmed', 'speech_busy');
      else this.arm(250, () => this.attempt());
      return;
    }
    if (n.attempts >= 2) { this.finish('unconfirmed', 'no_verified_reply'); return; }
    n.attempts++;
    this.quietUntil = this.clock.now() + 1600;
    const generation = this.generation, attempt = n.attempts;
    this.diagnose('speech.notice_sent', { ...n, require_audio: this.requireAudio });
    this.send(n.attempts === 1 ? 'session.commentary.append' : 'session.instructions.append',
      n.attempts === 1 ? n.text : `확인된 작업 상태를 아직 전달하지 못했다. 지금 다음 사실을 짧게 말해줘: ${n.text}`, accepted => {
        if (generation !== this.generation || this.notice !== n || !this.valid()) return;
        n.context_accepted ||= accepted === true;
        this.diagnose('speech.notice_ack', { id: n.id, attempt, accepted: accepted === true });
        this.onChange();
      });
    this.arm(this.retryMs, () => { if (!this.check()) this.attempt(); });
    this.onChange();
  }
  arm(ms, fn) { this.clock.clearTimeout(this.timer); this.timer = this.clock.setTimeout(fn, ms); this.timer?.unref?.(); }
  observeTranscript(event) {
    const now = this.clock.now();
    if (typeof event.delta !== 'string' || !Number.isFinite(event.end_ms)) return;
    this.history.push({ text: event.delta, at: now, end_ms: event.end_ms });
    this.history = this.history.filter(x => now - x.at < 8000).slice(-80);
    if (!this.valid()) { if (this.pending) this.cancel('state_changed'); return; }
    const n = this.notice;
    if (Number.isFinite(n.cutoff_audio_ms) && event.end_ms <= n.cutoff_audio_ms) return;
    n.transcript = (n.transcript + event.delta).slice(-1200); n.transcript_at_ms = now;
    // Wait briefly for a trailing negation/question rather than accepting an
    // incomplete positive stem at a token boundary.
    this.clock.clearTimeout(this.settleTimer);
    this.settleTimer = this.clock.setTimeout(() => this.check(), 600); this.settleTimer?.unref?.();
  }
  observeAudio() {
    const now = this.clock.now();
    this.audio.push(now); this.audio = this.audio.filter(t => now - t < 8000).slice(-100);
    if (this.valid() && now >= this.notice.created_ms) {
      this.notice.audio_observed = true;
      if (this.notice.transcript_at_ms !== null && now - this.notice.transcript_at_ms >= 600) this.check();
    }
  }
  check() {
    if (!this.valid()) { if (this.pending) this.cancel('state_changed'); return false; }
    const n = this.notice;
    if (spokenExecutionFact(n.kind, n.transcript, n) && (!this.requireAudio || n.audio_observed)) {
      this.finish(this.requireAudio ? 'speech_observed' : 'transcript_observed'); return true;
    }
    return false;
  }
  finish(state, reason = null) {
    this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.settleTimer);
    this.quietUntil = 0;
    if (this.notice) { Object.assign(this.notice, { state, outcome_reason: reason }); this.diagnose('speech.notice_outcome', this.snapshot()); }
    this.onChange();
  }
  cancel(reason) {
    this.generation++;
    if (this.pending) this.finish('cancelled', reason);
    this.clock.clearTimeout(this.timer); this.clock.clearTimeout(this.settleTimer); this.quietUntil = 0;
  }
  backgroundAllowed() { return this.clock.now() >= (this.quietUntil ?? 0); }
}

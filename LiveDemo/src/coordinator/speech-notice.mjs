import { randomUUID } from 'node:crypto';
import { spokenExecutionFact } from './execution-speech.mjs';

// Tracks generated feedback independently from context ACKs. It never touches
// the action executor. Two sends at most; stale work and user speech cancel it.
export class SpeechNotice {
  constructor({ send, current, canSpeak = () => true, diagnose = () => {}, onChange = () => {},
    clock = { now: () => performance.now(), setTimeout, clearTimeout }, retryMs = 5000, requireAudio = false, verify = null }) {
    Object.assign(this, { send, current, canSpeak, diagnose, onChange, clock, retryMs, requireAudio, verify });
    this.history = []; this.audio = []; this.generation = 0;
  }
  snapshot() { return this.notice ? structuredClone(this.notice) : null; }
  announce(fact, { sinceAudioMs = null, audioNowMs = null, reason = 'completion' } = {}) {
    this.cancel('superseded');
    const now = this.clock.now();
    this.notice = { id: randomUUID(), ...fact, reason, state: 'pending', attempts: 0, context_accepted: false,
      created_ms: now, cutoff_audio_ms: audioNowMs, transcript: '', transcript_at_ms: null, audio_observed: false };
    const last=this.history.at(-1);
    // An engine event may split one spoken sentence. Preserve its full prefix,
    // including tokens generated before the playback cutoff, so the verifier
    // never receives an orphan suffix or loses a trailing negation.
    if(reason==='completion'&&last?.utterance_id&&now-last.at<600){
      const prefix=last.utterance_text??this.history.filter(x=>x.utterance_id===last.utterance_id).map(x=>x.text).join('');
      this.notice.transcript=prefix;
      this.notice.pre_completion_transcript=prefix;
      this.notice.transcript_at_ms=last.at;
      this.notice.cutoff_audio_ms=last.end_ms;
      this.notice.awaiting_continuation=true;
      this.diagnose('speech.crossing_turn_preserved',{id:this.notice.id,utterance_id:last.utterance_id,prefix});
    }
    // A reply may already have been generated while local ASR was finishing.
    // Only that question's newer output may satisfy its notification.
    if (reason === 'status_query' && Number.isFinite(sinceAudioMs)) {
      const recent = this.history.filter(x => x.end_ms > sinceAudioMs && now - x.at < 8000);
      this.notice.transcript = recent.map(x => x.text).join('').slice(-1200);
      if (recent.length) this.notice.transcript_at_ms = recent.at(-1).at;
      this.notice.audio_observed = this.audio.some(t => now - t < 8000 && recent.some(x => Math.abs(x.at - t) < 2500));
      // ASR can finish midway through an answer. Keep its prefix and use the
      // last observed transcript boundary, not the current playback clock:
      // generated-but-not-yet-delivered deltas between them still belong to it.
      this.notice.cutoff_audio_ms = recent.at(-1)?.end_ms ?? sinceAudioMs;
      this.notice.reusing_reply = recent.length > 0;
      if (recent.length && now - recent.at(-1).at >= 600 && this.check()) return;
    }
    this.attempt();
  }
  get pending() { return this.notice?.state === 'pending'; }
  valid() { return this.pending && this.current(this.notice); }
  attempt() {
    const n = this.notice;
    if (!this.valid()) { this.cancel('state_changed'); return; }
    // Checking already generated speech does not require permission to start
    // another spoken turn. The shared action model may briefly be occupied.
    if(this.verify && n.transcript.trim())this.check();
    if(n.verifying || n.verification_deferred) {
      // Audio generation and serialized semantic verification have different deadlines.
      // A stable reply can be awaiting a fresh suffix check; never discard a
      // valid pending check merely because the 15s speech-generation window ended.
      if(this.clock.now()-n.created_ms>=30000)this.finish('unconfirmed','semantic_verification_pending');
      else this.arm(250,()=>this.attempt());
      return;
    }
    const lastOutput = Math.max(this.history.at(-1)?.at ?? -Infinity, this.audio.at(-1) ?? -Infinity);
    if (!this.canSpeak() || ((n.attempts > 0 || n.reusing_reply) && this.clock.now() - lastOutput < 1000)) {
      if (this.clock.now() - n.created_ms >= 15000) this.finish('unconfirmed', 'speech_busy');
      else this.arm(250, () => this.attempt());
      return;
    }
    if (n.reusing_reply && this.check()) return;
    if(n.verifying) { this.arm(250,()=>this.attempt()); return; }
    if (n.attempts >= 2) { this.finish('unconfirmed', 'no_verified_reply'); return; }
    if (n.attempts === 1 && n.reason === 'completion') {
      // The first reply has settled. A fresh request needs its own speech
      // evidence, including audio, while the prior reply remains in history.
      n.cutoff_audio_ms = this.history.at(-1)?.end_ms ?? n.cutoff_audio_ms;
      n.transcript = '';
      n.transcript_at_ms = null;
      n.pre_completion_transcript = null;
      n.awaiting_continuation = false;
      n.verified_transcript = null;
      n.audio_observed = false;
    }
    n.attempts++;
    this.quietUntil = this.clock.now() + 1600;
    const generation = this.generation, attempt = n.attempts;
    this.diagnose('speech.notice_sent', { ...n, require_audio: this.requireAudio });
    this.send(n.attempts === 1 ? 'session.commentary.append' : 'session.instructions.append',
      n.attempts === 1 ? n.text : `아직 이 사실을 말한 게 확인되지 않았다. 이 사실만 동료 입장에서 짧게 한 문장으로 알려줘: ${n.text}`, accepted => {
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
    this.history.push({ text: event.delta, at: now, end_ms: event.end_ms,utterance_id:event.utterance_id??null,utterance_text:event.utterance_text });
    this.history = this.history.filter(x => now - x.at < 8000).slice(-80);
    if (!this.valid()) { if (this.pending) this.cancel('state_changed'); return; }
    const n = this.notice;
    if (Number.isFinite(n.cutoff_audio_ms) && event.end_ms <= n.cutoff_audio_ms) return;
    n.awaiting_continuation=false;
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
    if(this.verify) {
      const transcript=n.transcript;
      if(n.awaiting_continuation || !transcript.trim() || n.verifying || (this.requireAudio&&!n.audio_observed) ||
          n.transcript_at_ms===null || this.clock.now()-n.transcript_at_ms<600 || n.verified_transcript===transcript)return false;
      n.verifying=true;const generation=this.generation;
      Promise.resolve(this.verify(n,transcript)).then(answer=>{
        if(generation!==this.generation || this.notice!==n || !this.valid())return;
        n.verifying=false;
        n.verification_deferred=answer?.verdict==='unavailable';
        this.diagnose('speech.semantic_verdict',{id:n.id,transcript,verdict:answer?.verdict,revised:n.transcript!==transcript});
        // Never promote a verified prefix over an unchecked negation or false-success suffix.
        if(n.transcript!==transcript){this.check();return;}
        if(answer?.verdict!=='unavailable')n.verified_transcript=transcript;
        if(answer?.verdict==='consistent' && (!this.requireAudio||n.audio_observed))this.finish(this.requireAudio?'speech_observed':'transcript_observed');
        else if(n.verification_deferred)this.arm(250,()=>this.attempt());
      }).catch(()=>{if(this.notice===n)n.verifying=false;});
      return false;
    }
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

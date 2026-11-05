import { synthesizeTypedVoice, MAX_TYPED_PCM } from './typed-voice-provider.mjs';

/** Owns synthetic microphone PCM for exactly one Live/world session.
 * Typed text goes only to TTS, never to dialogue context or task submission.
 */
export class TypedVoiceInput {
  constructor({ session, send, diagnose = () => {}, isCurrent = () => true, onFatal = () => {},
    synthesize = synthesizeTypedVoice, env = process.env, now = () => performance.now(), automatic = true }) {
    Object.assign(this, {session,send,diagnose,isCurrent,onFatal,synthesize,env,now});
    this.generation = 0; this.seen = new Set(); this.state = 'idle'; this.closed = false;
    this.pcm = Buffer.alloc(0); this.offset = 0; this.resetClock();
    if (automatic) { this.timer = setInterval(() => this.tick(), 10); this.timer.unref?.(); }
  }
  resetClock() { this.started = this.now(); this.frames = 0; }
  status(state, extra = {}) {
    this.state = state;
    const event = { type:'tts.status', state, utterance_id:this.id ?? null, ...extra };
    this.send(event); this.diagnose('tts.status', event);
  }
  current() { try { return !this.closed && this.isCurrent() && this.session.state === 'connected'; } catch { return false; } }
  async speak({text, utterance_id, voice}) {
    if (!this.current()) throw new Error('tts_session_unavailable');
    if (this.session.muted) throw new Error('tts_muted');
    if (typeof utterance_id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(utterance_id)) throw new Error('tts_invalid_id');
    if (this.seen.has(utterance_id)) throw new Error('tts_duplicate');
    if (['synthesizing','speaking'].includes(this.state)) throw new Error('tts_busy');
    if (typeof text !== 'string' || !text.trim() || text.length > 300) throw new Error('tts_invalid_text');
    if (this.seen.size >= 2048) throw new Error('tts_session_limit');
    this.seen.add(utterance_id); this.id = utterance_id;
    const generation = ++this.generation;
    this.abort = new AbortController();
    this.diagnose('tts.request', {utterance_id, text, provider:'edge-tts', voice:voice ?? 'ko-KR-SunHiNeural'});
    this.status('synthesizing');
    try {
      const pcm = await this.synthesize(text.trim(), {voice,signal:this.abort.signal,env:this.env});
      if (generation !== this.generation || !this.current() || this.session.muted) return;
      if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 || pcm.length > MAX_TYPED_PCM)
        throw new Error('tts_invalid_audio');
      this.pcm = pcm; this.offset = 0;
      this.status('speaking', {duration_ms:pcm.length/48});
    } catch (error) {
      if (generation === this.generation && this.current())
        this.status('error', {code:/^tts_[a-z_]+$/.test(error.message) ? error.message : 'tts_synthesis_failed'});
    }
  }
  cancel(reason = 'user_cancelled') {
    const sentBytes = this.offset;
    ++this.generation; this.abort?.abort(); this.abort = null;
    this.pcm = Buffer.alloc(0); this.offset = 0;
    if (['synthesizing','speaking'].includes(this.state)) this.status('cancelled', {reason,sent_bytes:sentBytes});
  }
  tick() {
    if (this.closed) return;
    if (!this.current()) { const closeSession = this.session.state === 'connected'; this.close('session_changed'); if (closeSession) this.onFatal(); return; }
    if (this.session.muted) { this.cancel('muted'); this.resetClock(); return; }
    const due = Math.floor((this.now() - this.started) / 20);
    if (due - this.frames > 25) {
      this.status('error', {code:'tts_audio_clock_stalled'}); this.close('clock_stalled'); this.onFatal(); return;
    }
    while (this.frames < due) {
      const frame = Buffer.alloc(960);
      if (this.state === 'speaking') {
        this.pcm.copy(frame,0,this.offset,Math.min(this.offset+960,this.pcm.length));
        this.offset += Math.min(960,this.pcm.length-this.offset);
      }
      try { this.session.appendAudio(frame.toString('base64')); }
      catch { this.status('error', {code:'tts_audio_transport_failed'}); this.close('transport_failed'); this.onFatal(); return; }
      ++this.frames;
      if (this.state === 'speaking' && this.offset >= this.pcm.length) {
        const sentBytes = this.offset;
        this.pcm = Buffer.alloc(0); this.offset = 0;
        this.status('idle', {sent_bytes:sentBytes});
      }
    }
  }
  close(reason = 'closed') {
    if (this.closed) return;
    this.cancel(reason); this.closed = true; clearInterval(this.timer);
  }
}

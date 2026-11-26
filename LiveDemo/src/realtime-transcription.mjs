import WebSocket from 'ws';
import { MicrophoneUtterances } from './microphone-utterances.mjs';

export function transcriptionConfig(env = {}) {
  const backend = env.COMMAND_TRANSCRIPTION_BACKEND ?? 'cloud';
  if (!['cloud','local_whisper'].includes(backend)) throw new Error('transcription_config_invalid');
  const model = env.COMMAND_TRANSCRIPTION_MODEL ?? 'gpt-live-transcribe';
  const delay = env.COMMAND_TRANSCRIPTION_DELAY ?? 'medium';
  const silenceMs = Number(env.COMMAND_TRANSCRIPTION_SILENCE_MS ?? 800);
  if (!Number.isInteger(silenceMs) || silenceMs < 400 || silenceMs > 2000)
    throw new Error('transcription_config_invalid');
  if (backend === 'local_whisper') {
    const partialMs = Number(env.COMMAND_LOCAL_ASR_PARTIAL_MS ?? 200);
    if (!env.COMMAND_LOCAL_ASR_PYTHON || !env.COMMAND_LOCAL_ASR_MODEL_PATH ||
        !Number.isInteger(partialMs) || partialMs < 100 || partialMs > 2000)
      throw new Error('transcription_config_invalid');
    return {backend, model:'local-whisper', silenceMs, partialMs,
      python:env.COMMAND_LOCAL_ASR_PYTHON, modelPath:env.COMMAND_LOCAL_ASR_MODEL_PATH,
      runtimePath:env.COMMAND_LOCAL_ASR_RUNTIME_PATH, dllPath:env.COMMAND_LOCAL_ASR_DLL_PATH};
  }
  if (model !== 'gpt-live-transcribe' || !['minimal', 'low', 'medium', 'high', 'xhigh'].includes(delay))
    throw new Error('transcription_config_invalid');
  return { model, delay, silenceMs };
}

// A speech service, not an action/reasoning model. Its only input is microphone
// PCM and fixed vocabulary hints; no observations, instructions or dialogue.
export class RealtimeTranscription {
  constructor({ config = transcriptionConfig(), onEvent, diagnose = () => {}, timeoutMs = 20000, streamPartials = false,
    streamAudio = streamPartials, startupTimeoutMs = 20000, socketFactory = (url, options) => new WebSocket(url, options) }) {
    Object.assign(this, { config: transcriptionConfig({ COMMAND_TRANSCRIPTION_MODEL: config.model, COMMAND_TRANSCRIPTION_DELAY: config.delay,
      COMMAND_TRANSCRIPTION_SILENCE_MS: config.silenceMs }),
      onEvent, diagnose, timeoutMs, startupTimeoutMs, socketFactory, streamPartials });
    // Transport audio while speaking without granting authority to partial text.
    this.streamingAudio = streamAudio || streamPartials;
    this.epoch = 0; this.closed = false; this.ready = false;
    this.pending = new Map(); this.turns = []; this.awaitingCommits = [];
    this.items = new Map(); this.earlyFinals = new Map(); this.lastItem = null;
    this.metrics = { committed_turns: 0, completed_turns: 0, ignored_events: 0, audio_bytes: 0, billed_audio_seconds: 0 };
    this.segmenter = new MicrophoneUtterances({
      silenceMs: this.config.silenceMs,
      onStart: event => {if(this.streamingAudio)this.streaming={id:event.id,epoch:this.epoch};this.emit({ type: 'speech_start', ...event });},
      onAudio: event => {if(this.streamingAudio)this.streamAudio(event);},
      onEnd: event => this.transcribe(event),
      onReject: event => {if(event.id){this.discardStreaming();this.emit({ type: 'rejected', ...event });}else this.diagnose('transcription.noise_ignored', { reason: event.reason });},
    });
  }
  snapshot() { return { model: this.config.model, delay: this.config.delay, silence_ms: this.config.silenceMs,
    streaming_audio: this.streamingAudio, ready: this.ready, closed: this.closed, ...this.metrics }; }
  emit(event) { if (!this.closed) this.onEvent(event); }
  send(event) {
    if (this.closed || this.socket?.readyState !== WebSocket.OPEN) throw new Error('transcription_not_connected');
    if (this.socket.bufferedAmount > 2 * 1024 * 1024) throw new Error('transcription_backpressure');
    this.socket.send(JSON.stringify(event));
  }
  async start(apiKey) {
    if (this.closed) throw new Error('session_cancelled');
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('missing_api_key');
    try {
      await new Promise((resolve, reject) => {
        this.startReject = reject;
        this.startTimer = setTimeout(() => this.failure('transcription_start_timeout'), this.startupTimeoutMs);
        this.socket = this.socketFactory('wss://api.openai.com/v1/realtime?intent=transcription', {
          headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 15000, maxPayload: 2 * 1024 * 1024,
        });
        this.socket.on('open', () => {
          if (this.closed) return;
          try {
            this.send({ type: 'session.update', session: { type: 'transcription', audio: { input: {
              format: { type: 'audio/pcm', rate: 24000 }, turn_detection: null,
              transcription: { model: this.config.model, delay: this.config.delay, languages: ['ko'], keywords: ['레버', '버튼', '발판'] },
            } } } });
          } catch { this.failure('transcription_start_failed'); }
        });
        this.socket.on('unexpected-response', (_request, response) => {
          response.resume(); this.failure(`transcription_http_${Number.isInteger(response.statusCode) ? response.statusCode : 'error'}`);
        });
        this.socket.on('error', () => this.failure('transcription_connection_failed'));
        this.socket.on('close', () => { if (!this.closed) this.failure('transcription_disconnected'); });
        this.socket.on('message', bytes => {
          if (this.closed) return;
          let event;
          try { event = JSON.parse(bytes.toString()); } catch { this.failure('transcription_invalid_event'); return; }
          if (event.type === 'session.updated' && !this.ready) {
            if (event.session?.type !== 'transcription' || event.session?.audio?.input?.transcription?.model !== this.config.model) {
              this.failure('transcription_configuration_mismatch'); return;
            }
            clearTimeout(this.startTimer); this.startReject = null; this.ready = true; resolve(); return;
          }
          this.handle(event);
        });
      });
    } catch (error) { this.close(); throw error; }
    finally { apiKey = ''; }
  }
  transcribe(event) {
    if (this.closed || !this.ready) return;
    if (this.pending.size >= 3 || this.awaitingCommits.length >= 6 || this.items.size >= 2048) {
      this.failure('transcription_capacity'); return;
    }
    const turn = { id: event.id, start_ms: event.start_ms, end_ms: event.end_ms, epoch: this.epoch, sent_at: performance.now() };
    if(this.streamingAudio){turn.partial_item_id=this.streaming?.item_id;this.streaming=null;}
    turn.timer = setTimeout(() => this.failure('transcription_timeout'), this.timeoutMs);
    this.pending.set(turn.id, turn); this.turns.push(turn); this.awaitingCommits.push(turn);
    try {
      // Delimit using client VAD, then commit a complete microphone utterance.
      // Partial deltas are never promoted to an executable user request.
      if(!this.streamingAudio)for (let offset = 0; offset < event.audio.length; offset += 24000)
        this.send({ type: 'input_audio_buffer.append', audio: event.audio.subarray(offset, offset + 24000).toString('base64') });
      this.send({ type: 'input_audio_buffer.commit' });
      this.metrics.audio_bytes += event.audio.length; this.metrics.committed_turns++;
    } catch (error) { this.failure(error.message.startsWith('transcription_') ? error.message : 'transcription_send_failed'); }
  }
  handle(event) {
    if (this.closed) return;
    if(event.type==='conversation.item.input_audio_transcription.delta'){
      if(!this.streamPartials||event.content_index!==0||typeof event.item_id!=='string'||typeof event.delta!=='string'||event.delta.length>4000)return;
      let turn=this.items.get(event.item_id);
      // Before commit, bind only the sole current input; unresolved old commits
      // and the first turn after a clear are deliberately final-transcript only.
      if(!turn&&this.streaming&&!this.awaitingCommits.length&&!this.blockPartialBinding){
        if(!this.streaming.item_id)this.streaming.item_id=event.item_id;
        if(this.streaming.item_id===event.item_id)turn=this.streaming;
      }
      if(turn&&turn.epoch===this.epoch&&!turn.completed)this.emit({type:'partial_transcript',id:turn.id,item_id:event.item_id,text:event.delta});
      return;
    }
    if (event.type === 'conversation.item.input_audio_transcription.failed' && this.items.has(event.item_id) &&
        (this.items.get(event.item_id).epoch !== this.epoch || this.items.get(event.item_id).completed)) {
      this.metrics.ignored_events++; return;
    }
    if (event.type === 'error' || event.type === 'conversation.item.input_audio_transcription.failed') {
      const code = event.error?.code;
      this.failure(typeof code === 'string' && /^[a-z0-9_]+$/i.test(code) ? `transcription_${code}` : 'transcription_failed'); return;
    }
    if (event.type === 'input_audio_buffer.committed') {
      if (this.items.has(event.item_id)) { this.metrics.ignored_events++; return; }
      const turn = this.awaitingCommits.shift();
      if (!turn || typeof event.item_id !== 'string' || !event.item_id || event.previous_item_id !== this.lastItem) {
        this.failure('transcription_commit_identity_mismatch'); return;
      }
      this.lastItem = event.item_id; turn.item_id = event.item_id; this.items.set(event.item_id, turn);
      if(turn.partial_item_id&&turn.partial_item_id!==event.item_id){
        // Provisional display identity is not authoritative. Revoke its face,
        // but keep the original commit/final contract for game input intact.
        this.emit({type:'partial_reset',id:turn.id});
        this.diagnose('transcription.partial_identity_reset',{id:turn.id});
      }
      if(turn.epoch===this.epoch)this.blockPartialBinding=false;
      const early = this.earlyFinals.get(event.item_id);
      if (early) { this.earlyFinals.delete(event.item_id); this.complete(turn, early); }
    } else if (event.type === 'conversation.item.input_audio_transcription.completed') {
      const turn = this.items.get(event.item_id);
      if (turn) this.complete(turn, event);
      else if (this.awaitingCommits.length && this.earlyFinals.size < 6 && typeof event.item_id === 'string') this.earlyFinals.set(event.item_id, event);
      else this.metrics.ignored_events++;
    }
  }
  complete(turn, event) {
    if (turn.epoch !== this.epoch || turn.completed || !this.pending.has(turn.id)) { this.metrics.ignored_events++; return; }
    if (event.content_index !== 0 || typeof event.transcript !== 'string' || event.transcript.length > 4000 ||
        !event.transcript.isWellFormed() || event.transcript.includes('\0')) { this.failure('transcription_invalid_result'); return; }
    turn.completed = true; turn.text = event.transcript.trim();
    if (event.usage?.type === 'duration' && Number.isFinite(event.usage.seconds) && event.usage.seconds >= 0)
      this.metrics.billed_audio_seconds += event.usage.seconds;
    // Different item completions may arrive out of order. Release them only in
    // microphone order so a delayed prefix cannot overwrite a later correction.
    while (this.turns[0]?.completed) {
      const next = this.turns.shift(); clearTimeout(next.timer); this.pending.delete(next.id);
      if (next.epoch !== this.epoch) continue;
      const result = { type: next.text ? 'transcript' : 'rejected', id: next.id, item_id: next.item_id,
        start_ms: next.start_ms, end_ms: next.end_ms, text: next.text,
        reason: next.text ? undefined : 'no_recognized_speech', duration_ms: performance.now() - next.sent_at,
        latest: !this.segmenter.active?.id && next.id === this.segmenter.serial };
      this.metrics.completed_turns++; this.diagnose('transcription.result', result); this.emit(result);
    }
  }
  push(bytes) { if (!this.closed && this.ready) this.segmenter.push(bytes); }
  streamAudio(event){
    if(this.closed||!this.ready)return;
    try{for(let offset=0;offset<event.audio.length;offset+=24000)this.send({type:'input_audio_buffer.append',audio:event.audio.subarray(offset,offset+24000).toString('base64')});}
    catch{this.failure('transcription_send_failed');}
  }
  discardStreaming(){
    if(!this.streamingAudio||!this.streaming)return;
    if(this.streaming.item_id)this.items.set(this.streaming.item_id,{...this.streaming,completed:true});
    this.streaming=null;this.blockPartialBinding=true;
    if(!this.closed&&this.ready)try{this.send({type:'input_audio_buffer.clear'});}catch{this.failure('transcription_reset_failed');}
  }
  reset() {
    this.discardStreaming();this.blockPartialBinding=true;
    this.epoch++; this.segmenter.reset();
    for (const turn of this.pending.values()) clearTimeout(turn.timer);
    this.pending.clear(); this.turns = []; this.earlyFinals.clear();
    // Keep pending commit tombstones and item IDs: a pre-mute ACK must never be
    // assigned to the next utterance. clear resets audio, not conversation IDs.
    if (!this.closed && this.ready) {
      try { this.send({ type: 'input_audio_buffer.clear' }); } catch { this.failure('transcription_reset_failed'); }
    }
  }
  failure(code) {
    if (this.closed) return;
    this.startReject?.(new Error(code)); this.startReject = null;
    this.diagnose('transcription.error', { code });
    this.emit({ type: 'error', code }); this.close();
  }
  close() {
    if (this.closed) return;
    this.closed = true; this.ready = false;
    clearTimeout(this.startTimer); this.startReject?.(new Error('session_cancelled')); this.startReject = null;
    this.reset(); this.items.clear(); this.awaitingCommits = []; this.socket?.terminate();
  }
}

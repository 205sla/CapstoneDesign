import WebSocket from 'ws';
import { randomUUID } from 'node:crypto';
import { MicrophoneUtterances } from './microphone-utterances.mjs';
import { LiveSession, sessionConfig, validateApiKey } from './live-session.mjs';
import { RealtimeTranscription, transcriptionConfig } from './realtime-transcription.mjs';

// GPT-Live primary WebSocket, NOT the Realtime API and NOT a WebRTC sideband.
export function nativeSessionConfig(env) {
  const { client: _browserOnly, ...session } = sessionConfig(env, { completedTranscription: env?.COORDINATOR_MODE === 'unreal' });
  return { ...session, audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } } };
}

export function decodePCM(audio, maxEncodedLength = 64000) {
  if (typeof audio !== 'string' || audio.length < 4 || audio.length > maxEncodedLength || audio.length % 4 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(audio))
    throw new Error('invalid_pcm');
  const bytes = Buffer.from(audio, 'base64');
  if (!bytes.length || bytes.length % 2 || bytes.toString('base64') !== audio) throw new Error('invalid_pcm');
  return bytes;
}

export class NativeLiveSession extends LiveSession {
  constructor({ onEvent = () => {}, startupTimeoutMs = 20000, speechFactory = options => new RealtimeTranscription(options), ...options }) {
    super(options);
    Object.assign(this, { onEvent, startupTimeoutMs, muted: false, inputBytes: 0, outputBytes: 0 });
    this.outputTiming = { packets: 0, max_gap_ms: 0 };
    this.userHasSpoken = false;
    this.playbackVAD = new MicrophoneUtterances({
      onStart: () => this.interruptPlayback(),
      onEnd: () => { this.inputSpeaking = false; },
      onReject: () => { this.inputSpeaking = false; },
    });
    this.outputAudioAvailable = true;
    this.startupSuppressed = { audio_bytes: 0, transcript_deltas: 0 };
    this.speechFactory = speechFactory;
    this.speechEnv = { COORDINATOR_MODE: options.env?.COORDINATOR_MODE ?? this.env.COORDINATOR_MODE,
      COMMAND_TRANSCRIPTION_MODEL: (options.env ?? process.env).COMMAND_TRANSCRIPTION_MODEL,
      COMMAND_TRANSCRIPTION_DELAY: (options.env ?? process.env).COMMAND_TRANSCRIPTION_DELAY };
  }

  snapshot() {
    return { ...super.snapshot(), transport: 'native_websocket', muted: this.muted,
      input_bytes: this.inputBytes, output_bytes: this.outputBytes,
      output_timing: { ...this.outputTiming }, startup_suppressed: { ...this.startupSuppressed },
      command_transcription: this.speechEnv.COORDINATOR_MODE === 'unreal'
        ? this.speech?.ready ? 'gpt_live_transcribe' : this.state === 'connecting' ? 'connecting' : 'unavailable' : 'live',
      transcription: this.speech?.snapshot?.() };
  }

  async create(apiKey) {
    this.timelineStartedAt = performance.now();
    apiKey = validateApiKey(apiKey);
    this.update('connecting');
    try {
      const config = this.speechEnv.COORDINATOR_MODE === 'unreal' ? transcriptionConfig(this.speechEnv) : null;
      if (this.state !== 'connecting') throw new Error('session_cancelled');
      if (config) {
        this.speech = this.speechFactory({ config, onEvent: event => this.transcriptionEvent(event),
          diagnose: (name, data) => this.executor?.diagnose?.(name, data) });
        await this.speech.start(apiKey);
        if (this.state !== 'connecting') throw new Error('session_cancelled');
      }
      await new Promise((resolve, reject) => {
        this.rejectStartup = reject;
        this.socket = this.socketFactory('wss://api.openai.com/v1/live/sessions', {
          headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 15000, maxPayload: 2 * 1024 * 1024,
        });
        this.startTimer = setTimeout(() => reject(new Error('openai_timeout')), this.startupTimeoutMs);
        this.socket.on('open', () => this.send({ type: 'session.start', session: nativeSessionConfig(this.env) }));
        this.socket.on('unexpected-response', (_request, response) => {
          // Never read/log the response body or request headers (which contain the key).
          const status = response.statusCode;
          response.resume();
          reject(new Error(Number.isInteger(status) ? `openai_http_${status}` : 'live_connection_failed'));
        });
        this.socket.on('message', (data) => {
          let event;
          try { event = JSON.parse(data.toString()); } catch { return; }
          if (event.type === 'session.started' && this.state === 'connecting') {
            this.id = event.session?.id;
            if (typeof this.id !== 'string') { reject(new Error('invalid_session_started')); return; }
            try {
              this.executor = this.createExecutor();
              if (this.speech) this.executor.useCompletedTranscription();
            }
            catch (error) { reject(error); return; }
            this.markStarted();
            resolve(this.snapshot());
          } else if (event.type === 'session.output_audio.delta' && this.state === 'connected') {
            try {
              const bytes = decodePCM(event.delta, 1500000);
              const receivedAt = performance.now();
              if (this.lastOutputAt !== undefined) this.outputTiming.max_gap_ms = Math.max(
                this.outputTiming.max_gap_ms, Math.round(receivedAt - this.lastOutputAt));
              this.lastOutputAt = receivedAt;
              this.outputTiming.packets++;
              this.outputBytes += bytes.length;
              if (!this.allowLivePlayback(bytes, receivedAt)) return;
              // Upstream chunk boundaries are arbitrary. Keep local frames bounded
              // without dropping, reordering or cutting through a PCM16 sample.
              if (this.speech && !this.userHasSpoken) this.startupSuppressed.audio_bytes += bytes.length;
              else {
                for (let i = 0; i < bytes.length; i += 2) if (Math.abs(bytes.readInt16LE(i)) > 200) {
                  this.executor?.observeOutputAudio?.(); break;
                }
                for (let offset = 0; offset < bytes.length; offset += 48000)
                  this.onEvent({ type: 'audio.output', audio: bytes.subarray(offset, offset + 48000).toString('base64') });
              }
            } catch { this.error = 'invalid_output_pcm'; this.onChange(); }
          } else if (['session.input_transcript.delta', 'session.output_transcript.delta'].includes(event.type)) {
            const startupOutput = this.speech && !this.userHasSpoken && event.type === 'session.output_transcript.delta';
            if (startupOutput) this.startupSuppressed.transcript_deltas++;
            if (!startupOutput && !(this.speech && event.type === 'session.input_transcript.delta') && typeof event.delta === 'string') this.onEvent({ type: 'transcript',
              speaker: event.type === 'session.input_transcript.delta' ? 'user' : 'ai', delta: event.delta.slice(0, 8000) });
          } else if (event.type === 'session.usage.updated') {
            this.usage = event.usage;
          } else if (event.type === 'session.closed') {
            clearTimeout(this.startTimer);
            this.finalized = true;
            this.usage = event.usage;
            this.executor?.dispose();
            this.speech?.close();
            this.update('closed');
            this.resolveClosed(true);
            reject(new Error('session_closed_before_ready'));
            this.socket.close();
          } else if (event.type === 'error') {
            this.error = typeof event.error?.code === 'string' && /^[a-z0-9_]+$/i.test(event.error.code) ? event.error.code : 'live_error';
            this.executor?.fail(this.error);
            this.onChange();
            if (this.state === 'connecting') reject(new Error(this.error));
          }
          this.executor?.handle(event, { outputSuppressed: Boolean(this.speech && !this.userHasSpoken) });
        });
        this.socket.on('error', (error) => {
          // terminate() after a rejected HTTP upgrade emits another socket error.
          // Preserve the original status (for example 401) so the user can fix it.
          this.error ||= ['EACCES', 'EPERM'].includes(error.code) ? 'openai_network_blocked' : 'openai_connection_failed';
          reject(new Error(this.error));
          this.onChange();
        });
        this.socket.on('close', () => {
          clearTimeout(this.startTimer);
          this.executor?.dispose();
          this.speech?.close();
          if (!this.finalized) {
            this.error ||= 'incomplete_finalization';
            this.update('disconnected');
            this.resolveClosed(false);
            reject(new Error(this.error));
          }
        });
      });
      return this.snapshot();
    } catch (error) {
      this.speech?.close();
      const startupError=/^[a-z0-9_]+$/i.test(error.message) ? error.message : 'live_connection_failed';
      // A world change after preflight can reject executor creation AFTER the
      // remote session started. Close that owned session and collect its ACK.
      if(this.id&&this.socket?.readyState===WebSocket.OPEN)await this.close();
      else this.socket?.terminate();
      this.error=startupError;this.update('error');
      throw new Error(this.error);
    } finally {
      clearTimeout(this.startTimer);
      apiKey = '';
      this.rejectStartup = null;
    }
  }

  appendAudio(audio) {
    if (this.state !== 'connected' || this.muted) return;
    const bytes = decodePCM(audio);
    if (this.socket.bufferedAmount > 192000) throw new Error('audio_backpressure');
    this.inputBytes += bytes.length;
    this.playbackVAD.push(bytes);
    // VAD timestamps count PCM, not wall time. Rebase after a mute/pause
    // while retaining that continuous cursor; do not reuse a pre-mute offset.
    this.speechBaseMs ??= performance.now() - this.timelineStartedAt - (this.inputBytes - bytes.length) / 48;
    this.speech?.push(bytes);
    this.send({ type: 'session.input_audio.append', audio });
  }

  interruptPlayback() {
    this.inputSpeaking = true;
    this.playbackBlocked = true;
    this.outputQuietMs = 0;
    this.blockedOutputAt = performance.now();
    this.onEvent({ type: 'audio.clear', reason: 'user_speech' });
    this.executor?.diagnose?.('audio.interrupted', { backend: 'live' });
    // Live is continuous: it has no response.cancel or output-done event.
    this.send({ type: 'session.instructions.append', event_id: randomUUID(), delegation_id: null,
      content: '사용자가 말을 시작했다. 지금 하던 발화를 중단하고 끝까지 들은 뒤 새 발화에 답하라. 이것은 게임 행동 취소 명령이 아니다.' });
  }

  allowLivePlayback(bytes, now) {
    if (!this.playbackBlocked) return true;
    let voiced = false;
    for (let i=0; i<bytes.length; i+=2) if (Math.abs(bytes.readInt16LE(i))>200) { voiced=true; break; }
    // A quiet output boundary is a recovery heuristic, not a server cancel ACK.
    const gap = this.blockedOutputAt === undefined ? 0 : now-this.blockedOutputAt;
    this.blockedOutputAt = now;
    if (!this.inputSpeaking && (this.outputQuietMs>=200 || gap>=500)) {
      this.playbackBlocked=false;this.blockedOutputAt=undefined;
      this.executor?.diagnose?.('audio.playback_resumed', { backend:'live', boundary:'output_quiet' });
      return true;
    }
    this.outputQuietMs = voiced ? 0 : this.outputQuietMs+bytes.length/48;
    return false;
  }

  transcriptionEvent(event) {
    // Muting discards microphone results, but a failed service must still close
    // the session and surface its error so reconnecting can restore authority.
    if (this.state !== 'connected' || (this.muted && event.type !== 'error')) return;
    const id = String(event.id);
    if (event.type === 'speech_start') {
      if (!this.userHasSpoken) {
        this.userHasSpoken = true;
        this.executor?.diagnose?.('speech.first_user_onset', { id, startup_suppressed: { ...this.startupSuppressed } });
      }
      this.executor?.transcriptionStarted({ id, start_ms: Number.isFinite(event.start_ms)?event.start_ms+(this.speechBaseMs??0):null });
    }
    else if (event.type === 'transcript') {
      this.executor?.completedTranscript({ ...event, id, audio_end_ms: event.end_ms,
        start_ms: event.start_ms + (this.speechBaseMs ?? 0), end_ms: event.end_ms + (this.speechBaseMs ?? 0) });
      this.onEvent({ type: 'transcript', speaker: 'user', delta: event.text,
        source: 'completed_transcription', utterance_id: id, item_id: event.item_id });
    } else if (event.type === 'rejected') this.executor?.rejectTranscription({ ...event, id });
    else if (event.type === 'error') {
      this.error = /^[a-z0-9_]+$/.test(event.code) ? event.code : 'transcription_failed';
      this.executor?.fail(this.error); void this.close();
    }
  }

  setMuted(muted) {
    if (typeof muted !== 'boolean') throw new Error('invalid_mute');
    if (this.state !== 'connected') return;
    this.muted = muted;
    if (muted) {
      this.playbackVAD.reset(); this.inputSpeaking=false;
      this.speech?.reset(); this.speechBaseMs = undefined;
      this.executor?.discardPendingRequest?.('microphone_muted');
    }
    this.send({ type: muted ? 'session.input_audio.mute' : 'session.input_audio.unmute' });
    this.onChange();
  }

  async close() {
    this.speech?.close();
    // No session.started was received after this failed connection. Cleanup must
    // not replace the authentication/timeout cause with incomplete_finalization.
    if (!this.id && ['error', 'disconnected'].includes(this.state)) return this.snapshot();
    if (this.state === 'connecting') {
      this.error = 'session_cancelled';
      this.rejectStartup?.(new Error(this.error));
      this.socket?.terminate();
      this.update('disconnected');
      return this.snapshot();
    }
    return super.close();
  }
}

import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import WebSocket from 'ws';
import { DelegationExecutor } from './delegation.mjs';
import { classifyOpenAIError } from './openai-errors.mjs';

const livePrompt = await readFile(new URL('../prompts/live.ko.txt', import.meta.url), 'utf8');
const backendPrompt = await readFile(new URL('../prompts/backend.ko.txt', import.meta.url), 'utf8');
const gamePrompt = await readFile(new URL('../prompts/game-live.ko.txt', import.meta.url), 'utf8');

export function validateApiKey(value) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim()))
    throw Object.assign(new Error('missing_api_key'), { status: 400 });
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(value.trim()))
    throw Object.assign(new Error('invalid_api_key'), { status: 400 });
  return value.trim();
}

const gameDelegationPrompt = await readFile(new URL('../prompts/game-delegation.ko.txt', import.meta.url), 'utf8');
const gameTranscriptionPrompt = await readFile(new URL('../prompts/game-transcription.ko.txt', import.meta.url), 'utf8');

export function sessionConfig(env = process.env, { completedTranscription = false } = {}) {
  if (env.COORDINATOR_MODE && env.COORDINATOR_MODE !== 'off') return {
    model: env.LIVE_MODEL || 'gpt-live-1', instructions: gamePrompt + '\n' + (completedTranscription ? gameTranscriptionPrompt : gameDelegationPrompt), store: false,
    client: { data_channel: { allowed_client_events: ['session.close'], allowed_server_events: 'all' } },
    delegation: { type: 'client' },
  };
  return {
    model: env.LIVE_MODEL || 'gpt-live-1',
    instructions: livePrompt,
    store: false,
    client: { data_channel: { allowed_client_events: ['session.close'], allowed_server_events: 'all' } },
    delegation: {
      type: 'responses',
      responses: {
        model: env.RESPONSES_MODEL || 'gpt-5.6-terra',
        instructions: backendPrompt,
        parallel_tool_calls: false,
        tool_choice: 'auto',
        tools: [{ type: 'function', name: 'print_to_screen', strict: true,
          description: '명시적으로 요청한 문구를 언리얼 화면과 Output Log 양쪽에 문자 그대로 출력한다. 각 채널 잠금으로 일부 또는 전체 실패할 수 있다. 실제 결과의 screen/logged와 실패 이유를 확인한다. 명령 실행이나 잠금 해제 기능은 없다.',
          parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 200 } },
            required: ['text'], additionalProperties: false } }],
      },
    },
  };
}

export class LiveSession {
  constructor({ broker, onChange = () => {}, env = process.env, dialogueFactory = null,
    clientFactory = (options) => new OpenAI(options), socketFactory = (url, options) => new WebSocket(url, options) }) {
    // Keep only non-secret configuration. Never fall back to an environment API key.
    Object.assign(this, { broker, onChange, dialogueFactory, env: { LIVE_MODEL: env.LIVE_MODEL, RESPONSES_MODEL: env.RESPONSES_MODEL,
      COORDINATOR_MODE: env.COORDINATOR_MODE }, clientFactory, socketFactory });
    this.state = 'idle';
    this.error = null;
    this.finalized = false;
    this.usage = null;
    this.backendUsage = new Map();
    this.closed = new Promise((resolve) => { this.resolveClosed = resolve; });
  }

  snapshot() {
    return { state: this.state, error: this.error, finalized: this.finalized, usage: this.usage,
      id: this.id ?? null, backend_responses: this.backendUsage.size };
  }
  update(state) { this.state = state; this.onChange(); }
  markStarted() {
    if (this.state !== 'connecting') return;
    clearTimeout(this.startTimer);
    this.update('connected');
    this.executor?.start?.();
  }
  send(event) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error('sideband_not_connected');
    this.socket.send(JSON.stringify(event));
  }

  createExecutor() {
    if (this.env.COORDINATOR_MODE && this.env.COORDINATOR_MODE !== 'off') {
      if (!this.dialogueFactory) throw new Error('game_dialogue_not_configured');
      return this.dialogueFactory({ send: (event) => this.send(event), onChange: this.onChange, liveSessionId: this.id,
        ...(this.turnVoice ? {turnVoice:this.turnVoice} : {}),
        // Starting before the create handshake gives a conservative upper bound
        // for both WebRTC and native session timestamps, even with late packets.
        timelineNow: () => Math.max(performance.now() - this.timelineStartedAt, (this.inputBytes ?? 0) / 48),
        audioNow: () => this.inputBytes === undefined ? null : this.inputBytes / 48,
        outputAudioAvailable: this.outputAudioAvailable === true,
        onInvalidated: (code) => {
          this.error = code;
          this.onChange();
          // Game replacement invalidates this voice session's pending context.
          // Surface the reason and finalize it; a new voice session starts fresh.
          void this.close().catch(() => { this.onChange(); });
        } });
    }
    return new DelegationExecutor({ sessionId: this.id, broker: this.broker,
      send: (event) => this.send(event), onError: (code) => { this.error = code; this.onChange(); },
      onUsage: (id, usage) => { this.backendUsage.set(id, usage); },
    });
  }

  async create(sdp, apiKey) {
    this.timelineStartedAt = performance.now();
    apiKey = validateApiKey(apiKey);
    let client;
    try {
      // Credentials exist only while opening this session, not in a reusable client/cache.
      // Disable SDK logging even when OPENAI_LOG is set in the launching shell.
      client = this.clientFactory({ apiKey, maxRetries: 0, timeout: 20000, logLevel: 'off' });
      this.update('connecting');
      const result = await client.live.create({ session: sessionConfig(this.env), transport: { type: 'webrtc', sdp } });
      this.id = result.session.id;
      this.executor = this.createExecutor();
      // Attach before returning the SDP answer so private tools have one owner from the start.
      this.socket = this.socketFactory(`wss://api.openai.com/v1/live/sessions/${encodeURIComponent(this.id)}/attach`, {
        headers: { Authorization: `Bearer ${apiKey}` }, handshakeTimeout: 15000,
      });
      this.socket.on('message', (data) => {
        let event;
        try { event = JSON.parse(data.toString()); } catch { return; }
        if (event.type === 'session.started') this.markStarted();
        if (event.type === 'session.usage.updated') this.usage = event.usage;
        if (event.type === 'session.closed') {
          this.finalized = true;
          this.usage = event.usage;
          this.reason = event.reason;
          clearTimeout(this.startTimer);
          this.executor.dispose();
          this.update('closed');
          this.resolveClosed(true);
          this.socket.close();
        }
        if (event.type === 'error') {
          // Do not log SDK errors, headers, audio, SDP, or keys. Preserve only a machine code.
          this.error = typeof event.error?.code === 'string' && /^[a-z0-9_]+$/i.test(event.error.code) ? event.error.code : 'live_error';
          this.executor.fail(this.error);
          this.onChange();
        }
        this.executor.handle(event);
      });
      this.socket.on('error', () => { this.error = 'sideband_connection_failed'; this.onChange(); });
      this.socket.on('close', () => {
        this.executor.dispose();
        if (!this.finalized) {
          this.error = 'incomplete_finalization';
          this.update('disconnected');
          this.resolveClosed(false);
        }
      });
      await new Promise((resolve, reject) => {
        this.socket.once('open', resolve);
        this.socket.once('error', () => reject(new Error('sideband_connection_failed')));
        this.socket.once('close', () => reject(new Error('sideband_closed_before_ready')));
      });
      // An attached sideband already belongs to a running Live session.
      this.executor?.start?.();
      // A browser that abandons its SDP answer must not leave a running orphan session.
      if (this.state === 'connecting') this.startTimer = setTimeout(() => { void this.close(); }, 30000);
      return result;
    } catch (error) {
      const failure = classifyOpenAIError(error);
      this.error = failure.code;
      this.update('error');
      // If attachment succeeded, close through the official Live command.
      if (this.socket?.readyState === WebSocket.OPEN) await this.close();
      else this.socket?.terminate();
      throw Object.assign(new Error(failure.code), { status: failure.status });
    } finally {
      // Drop application references. JavaScript/OS memory cannot be securely zeroed here.
      apiKey = '';
      client = null;
    }
  }

  async close() {
    if (this.closePromise) return this.closePromise;
    this.closePromise = this.finishClose();
    return this.closePromise;
  }

  async finishClose() {
    if (this.finalized) return this.snapshot();
    clearTimeout(this.startTimer);
    this.update('closing');
    this.executor?.stopNewWork();
    // Finish outstanding tool results and the resumed backend before session.close rejects new commands.
    const deadline = Date.now() + 10000;
    while (this.executor?.busy && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 30));
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.executor?.dispose();
      this.send({ type: 'session.close', event_id: `close_${randomUUID()}` });
      let timeout;
      await Promise.race([this.closed, new Promise((resolve) => { timeout = setTimeout(resolve, 8000); })]);
      clearTimeout(timeout);
    }
    if (!this.finalized) {
      this.error = 'incomplete_finalization';
      this.update('disconnected');
      this.socket?.terminate();
    }
    return this.snapshot();
  }
}

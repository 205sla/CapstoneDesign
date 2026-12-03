import { mkdirSync, openSync, writeSync, closeSync, fsyncSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const diagnosticsDirectory = fileURLToPath(new URL('../../Saved/GameplayDiagnostics/', import.meta.url));
const privateFields = /^(?:api_?key|authorization|headers|audio|input_audio|output_audio|sdp|env|password|secret|access_token|refresh_token)$/i;
const redactText = (text) => text.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]')
  .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');

// Call sites select fields first. This second boundary excludes credentials/media
// even when an unexpected model or game payload contains additional properties.
function sanitize(value, seen = new WeakSet(), depth = 0) {
  if (typeof value === 'string') return redactText(value.length > 65536 ? value.slice(0, 65536) + '[TRUNCATED]' : value);
  if (value == null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'object') return '[UNSUPPORTED]';
  if (depth > 20 || seen.has(value)) return '[TRUNCATED]';
  seen.add(value);
  const result = Array.isArray(value) ? value.slice(0, 1000).map((item) => sanitize(item, seen, depth + 1)) :
    Object.fromEntries(Object.entries(value).slice(0, 1000).map(([key, item]) =>
      [redactText(key), privateFields.test(key) ? '[OMITTED]' : sanitize(item, seen, depth + 1)]));
  seen.delete(value);
  return result;
}

/** Logging must never reject a game request or alter its completion/cancellation. */
export function diagnosticEmitter(recorder, context = () => ({})) {
  return (event, data = {}) => {
    try { recorder?.record(event, { ...context(), ...data }); } catch { /* observability only */ }
  };
}

export function diagnosticCode(error, fallback = 'unknown_error') {
  const code = error?.code ?? error?.message;
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,100}$/.test(code) ? code : fallback;
}

export function diagnosticSourceHashes() {
  const paths = ['src/diagnostics.mjs', 'src/server.mjs', 'src/native-controller.mjs', 'src/live-session.mjs',
    'src/native-live-session.mjs', 'src/typed-voice-input.mjs', 'src/typed-voice-provider.mjs', 'scripts/edge-tts-input.py',
    'src/microphone-utterances.mjs', 'src/realtime-transcription.mjs', 'src/coordinator/voice-continuation.mjs',
    'src/coordinator/runtime.mjs', 'src/coordinator/action-model-status.mjs', 'src/coordinator/dialogue-adapter.mjs', 'src/coordinator/voice-turn-buffer.mjs',
    'src/coordinator/execution-speech.mjs', 'src/coordinator/speech-notice.mjs',
    'src/coordinator/cooperative-memory.mjs', 'src/coordinator/cooperative-model.mjs', 'src/coordinator/cooperative-controller.mjs', 'src/coordinator/spatial-context.mjs',
    'src/coordinator/openai-action-model.mjs', 'src/coordinator/model-http.mjs',
    'src/coordinator/dialogue-game-context.mjs', 'src/coordinator/dialogue-context-layers.mjs', 'src/coordinator/dialogue-spatial-context.mjs',
    'src/coordinator/test1016-passage.mjs',
    'src/test1016-voice-session.mjs', 'src/test1016-tts.mjs', 'src/coordinator/joint-exploration.mjs', 'src/coordinator/independent-action.mjs', 'src/coordinator/test1016-action.mjs', 'src/coordinator/test1016-dialogue.mjs',
    'src/coordinator/companion-grounding.mjs', 'src/coordinator/companion-context.mjs',
    'src/coordinator/agentic-puzzle-memory.mjs', 'src/coordinator/companion-experience-policy.mjs',
    'src/coordinator/config.mjs', 'src/coordinator/contracts.mjs',
    'src/coordinator/coordinator.mjs', 'src/coordinator/chat-action-model.mjs', 'src/coordinator/voice-model-profile.mjs', 'src/coordinator/adapters.mjs',
    'prompts/game-live.ko.txt', 'prompts/game-delegation.ko.txt', 'prompts/game-transcription.ko.txt', 'package-lock.json'];
  return Object.fromEntries(paths.map((path) => {
    try { return [path, createHash('sha256').update(readFileSync(new URL(`../${path}`, import.meta.url))).digest('hex')]; }
    catch { return [path, null]; }
  }));
}

/** Append each bounded event immediately; never wait until PIE/session shutdown. */
export class GameplayDiagnostics {
  constructor({ directory = diagnosticsDirectory, enabled = true, maxFileBytes = 5 * 1024 * 1024,
    maxFiles = 32, maxRecordBytes = 512 * 1024, metadata = {} } = {}) {
    Object.assign(this, { enabled, maxFileBytes, maxFiles, maxRecordBytes });
    this.runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}-${randomUUID().slice(0, 8)}`;
    this.directory = join(directory, this.runId);
    this.started = performance.now(); this.sequence = 0; this.part = 0; this.bytes = 0;
    this.written = 0; this.dropped = 0; this.truncated = 0; this.closed = false; this.capped = false; this.error = null;
    if (!enabled) return;
    try {
      if (!Number.isSafeInteger(maxFileBytes) || maxFileBytes < 1024 || !Number.isSafeInteger(maxFiles) || maxFiles < 1 ||
          !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 256) throw new Error('invalid_diagnostic_limits');
      mkdirSync(this.directory, { recursive: true });
      this.rotate();
      this.record('diagnostics.started', { node: process.version, platform: process.platform, pid: process.pid,
        timestamps: 'at=UTC; at_kst=Asia/Seoul; elapsed_ms=relay process run',
        policy: 'dialogue text and selected game/model payloads; no credentials, headers, SDP, or recorded audio',
        retention: 'append-only parts; never overwrite; stop with explicit cap; summary.json on normal close',
        max_file_bytes: maxFileBytes, max_files: maxFiles, max_record_bytes:maxRecordBytes, ...metadata });
    } catch (error) { this.failure(error); }
  }
  rotate() {
    if (this.fd !== undefined) { closeSync(this.fd); this.fd = undefined; }
    this.file = join(this.directory, `events-${String(++this.part).padStart(3, '0')}.jsonl`);
    this.fd = openSync(this.file, 'wx'); this.bytes = 0;
  }
  write(line) {
    const buffer = Buffer.from(line);
    for (let offset = 0; offset < buffer.length;) {
      const count = writeSync(this.fd, buffer, offset, buffer.length - offset);
      if (!count) throw new Error('diagnostic_write_failed');
      offset += count;
    }
    this.bytes += buffer.length; this.written++;
  }
  record(event, data = {}) {
    if (!this.enabled || this.closed || this.error || this.capped) { this.dropped++; return; }
    try {
      const now = Date.now();
      const row = { schema_version: 1, run_id: this.runId, sequence: ++this.sequence,
        at: new Date(now).toISOString(), at_kst: new Date(now + 9 * 3600000).toISOString().replace('Z', '+09:00'),
        elapsed_ms: Math.round(performance.now() - this.started), event, data: sanitize(data) };
      let line = JSON.stringify(row) + '\n';
      const bytes = Buffer.byteLength(line);
      if (bytes > Math.min(this.maxRecordBytes, this.maxFileBytes - 512)) {
        this.truncated++;
        line = JSON.stringify({ ...row, event: 'diagnostics.record_truncated',
          data: { original_event: event, original_bytes: bytes } }) + '\n';
      }
      if (this.bytes + Buffer.byteLength(line) > this.maxFileBytes - 512) {
        if (this.part >= this.maxFiles) {
          this.write(JSON.stringify({ ...row, event: 'diagnostics.limit_reached', data: { max_files: this.maxFiles } }) + '\n');
          this.capped = true; this.dropped++; return;
        }
        this.rotate();
      }
      this.write(line);
    } catch (error) { this.failure(error); }
  }
  failure(error) {
    this.error = diagnosticCode(error, 'diagnostic_write_failed');
    try { if (this.fd !== undefined) closeSync(this.fd); } catch { /* best effort */ }
    this.fd = undefined;
    console.warn(`Gameplay diagnostics unavailable: ${this.error}`);
  }
  snapshot() {
    return { enabled: this.enabled, run_id: this.runId, directory: this.enabled ? this.directory : null,
      file: this.file ?? null, events_written: this.written, dropped_events: this.dropped,
      truncated_events: this.truncated, capped: this.capped, closed: this.closed, error: this.error };
  }
  close() {
    if (this.closed) return;
    this.record('diagnostics.closed', { events_written: this.written, dropped_events: this.dropped });
    try { if (this.fd !== undefined) { fsyncSync(this.fd); closeSync(this.fd); this.fd = undefined; } }
    catch (error) { this.failure(error); }
    this.closed = true;
    // The JSONL cap must not hide that later events were dropped. This small
    // terminal summary is outside the cap; it never replaces earlier evidence.
    if(this.enabled)try{writeFileSync(join(this.directory,'summary.json'),JSON.stringify(sanitize(this.snapshot()),null,2),{flag:'wx'});}
    catch { /* shutdown remains independent of diagnostics */ }
  }
}

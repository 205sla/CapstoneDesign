import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

export function validateCall(name, json) {
  if (name !== 'print_to_screen') throw new Error('unknown_function');
  if (typeof json !== 'string' || json.length > 4096) throw new Error('invalid_arguments');
  let args;
  try { args = JSON.parse(json); } catch { throw new Error('invalid_json'); }
  if (!args || Array.isArray(args) || typeof args !== 'object' ||
      Object.keys(args).length !== 1 || typeof args.text !== 'string') throw new Error('invalid_arguments');
  if (!args.text.trim() || [...args.text].length > 200 || !args.text.isWellFormed() || args.text.includes('\0'))
    throw new Error('invalid_text');
  return args.text;
}

export const validJobId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(id);
const failure = (job_id, error) => ({ job_id, ok: false, screen: false, logged: false, execution_confirmed: false, error });
const safeCode = (value) => typeof value === 'string' && /^[a-z_]{1,50}$/.test(value);

export class PrintBroker extends EventEmitter {
  constructor({ timeoutMs = 5000, maxJobs = 10000 } = {}) {
    super();
    this.timeoutMs = timeoutMs;
    this.maxJobs = maxJobs;
    this.jobs = new Map();
    this.calls = new Map();
    this.socket = null;
  }

  get connected() { return this.socket?.readyState === 1; }
  get recent() {
    return [...this.jobs.values()].slice(-20).reverse().map(({ job_id, call_id, source, text, state, result, duration_ms }) =>
      ({ job_id, call_id, source, text, state, result, duration_ms }));
  }

  attach(socket) {
    if (this.connected) return false;
    this.socket = socket;
    socket.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.type !== 'result' || socket !== this.socket) return;
      const job = this.jobs.get(msg.job_id);
      if (!job || job.state !== 'pending' || job.socket !== socket) return;
      if (Date.now() >= job.deadline) { this.finish(job, failure(job.job_id, 'unreal_timeout')); return; }
      if (msg.ok === true && msg.screen === true && msg.logged === true && msg.text === job.text) {
        this.finish(job, { job_id: job.job_id, ok: true, screen: true, logged: true,
          execution_confirmed: true, text: job.text, duplicate: msg.duplicate === true, display_seconds: 10 });
      } else if (msg.ok === false) {
        // A confirmed partial execution is still a failed two-channel operation.
        // Never erase the successful channel, nor trust malformed partial ACKs.
        if (msg.execution_confirmed === true && msg.text === job.text &&
            typeof msg.screen === 'boolean' && typeof msg.logged === 'boolean' && !(msg.screen && msg.logged)) {
          const result = { job_id: job.job_id, ok: false, screen: msg.screen, logged: msg.logged,
            execution_confirmed: true, text: job.text, duplicate: msg.duplicate === true,
            display_seconds: msg.screen ? 10 : 0, error: safeCode(msg.error) ? msg.error : 'unreal_failed' };
          for (const field of ['screen_error', 'console_error']) if (safeCode(msg[field])) result[field] = msg[field];
          this.finish(job, result);
        } else if (msg.screen === true || msg.logged === true || msg.execution_confirmed === true) {
          this.finish(job, failure(job.job_id, 'invalid_unreal_result'));
        } else this.finish(job, failure(job.job_id, safeCode(msg.error) ? msg.error : 'unreal_failed'));
      } else {
        this.finish(job, failure(job.job_id, 'invalid_unreal_result'));
      }
    });
    socket.once('close', () => this.detach(socket));
    socket.on('error', () => this.detach(socket));
    this.emit('change');
    return true;
  }

  detach(socket) {
    if (this.socket !== socket) return;
    this.socket = null;
    for (const job of this.jobs.values())
      if (job.state === 'pending' && job.socket === socket) this.finish(job, failure(job.job_id, 'unreal_disconnected'));
    this.emit('change');
  }

  execute({ name, arguments: args, callKey, call_id = null, source = 'live', jobId }) {
    let text;
    const id = jobId ?? this.calls.get(callKey) ?? randomUUID();
    if (!validJobId(id)) return Promise.resolve(failure(null, 'invalid_job_id'));
    try { text = validateCall(name, args); }
    catch (error) { return Promise.resolve(failure(id, error.message)); }

    const existing = this.jobs.get(id);
    if (existing) {
      if (existing.text !== text) return Promise.resolve(failure(id, 'job_id_conflict'));
      return existing.promise;
    }
    if (this.jobs.size >= this.maxJobs) return Promise.resolve(failure(id, 'dedup_capacity'));
    if (callKey) this.calls.set(callKey, id);
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    const job = { job_id: id, call_id, source, text, state: 'pending', result: null,
      resolve, promise, startedAt: performance.now(), deadline: Date.now() + this.timeoutMs, socket: this.socket };
    this.jobs.set(id, job);
    this.emit('change');
    if (!this.connected) this.finish(job, failure(id, 'unreal_disconnected'));
    else {
      job.timer = setTimeout(() => this.finish(job, failure(id, 'unreal_timeout')), this.timeoutMs);
      const request = { type: 'print', job_id: id, text, deadline_unix_ms: job.deadline };
      try {
        this.socket.send(JSON.stringify(request), (error) => {
          if (error) this.finish(job, failure(id, 'unreal_send_failed'));
        });
      } catch { this.finish(job, failure(id, 'unreal_send_failed')); }
    }
    return promise;
  }

  finish(job, result) {
    if (job.state !== 'pending') return;
    clearTimeout(job.timer);
    job.state = result.ok ? 'succeeded' : 'failed';
    job.result = result;
    job.duration_ms = Math.round(performance.now() - job.startedAt);
    job.resolve(result);
    this.emit('change');
  }

  close() {
    this.detach(this.socket);
  }
}

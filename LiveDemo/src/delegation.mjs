import { randomUUID } from 'node:crypto';

/** Only trusted upstream Live events (sideband or primary WS) may feed this executor. */
export class DelegationExecutor {
  constructor({ sessionId, broker, send, onError = () => {}, onUsage = () => {} }) {
    Object.assign(this, { sessionId, broker, send, onError, onUsage });
    this.current = new Map();
    this.batches = new Map();
    this.submitted = new Set();
    this.tasks = new Set();
    this.closed = false;
    this.stopping = false;
    this.faulted = false;
    this.awaitingContinuations = 0;
  }

  handle(envelope) {
    if (this.closed || envelope.type !== 'response.event') return;
    const event = envelope.event;
    const delegationId = envelope.delegation_id;
    if (!event || typeof delegationId !== 'string') return;
    if (event.type === 'response.created') {
      const responseId = event.response?.id;
      if (typeof responseId !== 'string') return this.fail('missing_response_id');
      const key = `${delegationId}:${responseId}`;
      if (!this.batches.has(key) && this.awaitingContinuations) this.awaitingContinuations--;
      this.current.set(delegationId, key);
      if (!this.batches.has(key)) this.batches.set(key, { responseId, delegationId, calls: new Map(), terminal: false });
      return;
    }
    const batch = this.batches.get(this.current.get(delegationId));
    // Ignore argument deltas / arguments.done: only completed output items carry authoritative calls.
    if (event.type === 'response.output_item.done' && event.item?.type === 'function_call') {
      if (!batch || batch.terminal) return this.fail('function_without_active_response');
      const item = event.item;
      if ((item.status !== undefined && item.status !== 'completed') || typeof item.call_id !== 'string')
        return this.fail('incomplete_function');
      const previous = batch.calls.get(item.call_id);
      if (previous && (previous.name !== item.name || previous.arguments !== item.arguments))
        return this.fail('conflicting_function_call');
      batch.calls.set(item.call_id, item);
      return;
    }
    if (!['response.completed', 'response.failed', 'response.incomplete'].includes(event.type)) return;
    if (!batch || batch.terminal || event.response?.id !== batch.responseId) return;
    batch.terminal = true;
    if (event.response?.usage) this.onUsage(batch.responseId, event.response.usage);
    if (event.type !== 'response.completed' || event.response?.status !== 'completed') return this.fail('backend_failed');
    // response.output is deliberately empty in Live snapshots. Use collected output_item.done items.
    if (!batch.calls.size || this.faulted) return;
    const task = this.run(batch).catch(() => this.fail('tool_result_submission_failed'));
    this.tasks.add(task);
    task.finally(() => this.tasks.delete(task));
  }

  async run(batch) {
    const outputs = [];
    for (const call of batch.calls.values()) {
      const callKey = `${this.sessionId}:${call.call_id}`;
      if (this.submitted.has(callKey)) continue;
      const result = this.stopping
        ? { ok: false, screen: false, logged: false, error: 'session_ending', job_id: null }
        : await this.broker.execute({ ...call, callKey, source: 'live' });
      outputs.push({ callKey, call, result });
    }
    if (this.closed || this.faulted || !outputs.length) return;
    let submittedCount = 0;
    for (const { callKey, call, result } of outputs) {
      if (this.submitted.has(callKey)) continue;
      this.send({ type: 'response.item.create', event_id: `tool_${randomUUID()}`,
        item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) } });
      this.submitted.add(callKey);
      submittedCount++;
    }
    // All results precede exactly one continuation. No model/body/delegation_id here.
    if (submittedCount) {
      this.awaitingContinuations++;
      this.send({ type: 'response.create', event_id: `continue_${randomUUID()}` });
    }
  }

  fail(code) { this.faulted = true; this.onError(code); }
  get busy() { return !this.faulted && (this.awaitingContinuations > 0 || this.tasks.size > 0 || [...this.batches.values()].some((batch) => !batch.terminal)); }
  stopNewWork() { this.stopping = true; }
  dispose() { this.closed = true; }
}

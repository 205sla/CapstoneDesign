import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ContractError, fail, validate, validateObservation, sameIdentity, allowedCandidate, revalidateDecision } from './contracts.mjs';
import { DialogueMemory } from './memory.mjs';

const terminal = new Set(['completed', 'failed', 'cancelled']);
const codeOf = (error, stage) => error instanceof ContractError ? error.code : `${stage}_failed`;
const summary = (op) => op ? ({ operation_id: op.operation_id, task_id: op.task_id, task_epoch: op.task_epoch,
  action: op.action, status: op.status, result: op.result ?? null }) : null;

/** No HTTP, socket, SDK, Blueprint fields, map names or model parsing in this class. */
export class Coordinator extends EventEmitter {
  constructor({ context, observationProvider, actionModel, actionExecutor, config, memory = new DialogueMemory(config), initialSceneProvider = null,
    onDiagnostic = () => {} }) {
    super();
    Object.assign(this, { context: { schema_version: 1, ...context }, observationProvider, actionModel, actionExecutor, config, memory, initialSceneProvider });
    this.diagnose = (event, data) => { try { onDiagnostic(event, { ...this.context, ...data }); } catch { /* diagnostic only */ } };
    this.epoch = 0; this.task = null; this.operation = null; this.closed = false; this.shutdown = new AbortController();
    this.commands = new Map(); this.results = []; this.history = []; this.timers = new Set();
    this.pending = false; this.pumping = false; this.modelUnsettled = false;
    this.unsubscribe = actionExecutor.subscribe((event) => this.executionEvent(event));
    this.unsubscribeObservation = observationProvider.subscribe?.((event) => {
      // Notifications never trigger speculative planning. A new map needs a fresh coordinator.
      if (event.type === 'disconnected' || (event.map_instance_id && event.map_instance_id !== this.context.map_instance_id)) this.disconnect();
    });
  }

  snapshot() {
    return structuredClone({ ...this.context, closed: this.closed, task_epoch: this.epoch,
      task: this.task, current_execution: summary(this.operation), recent_results: this.results,
      history: this.history, model_unsettled: this.modelUnsettled });
  }
  notice(state, extra = {}, task = this.task) {
    if (!task || this.closed) return;
    for (const key of ['phase', 'error', 'stage', 'question', 'result', 'execution_confirmed']) delete task[key];
    Object.assign(task, { state, ...extra });
    const event = { ...this.context, task_id: task.task_id, task_epoch: task.task_epoch,
      request_id: task.request_id ?? null, operation_id: this.operation?.operation_id ?? null,
      state, ...extra, at: new Date().toISOString() };
    this.history.push(event); this.history.splice(0, Math.max(0, this.history.length - this.config.maxHistory));
    this.emit('update', structuredClone(event));
  }
  submit({ command_id, text, source = 'text', utterance_ids = [] }) {
    if (this.closed) fail('session_closed');
    if (typeof command_id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(command_id)) fail('invalid_command_id');
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 || !text.isWellFormed() || text.includes('\0')) fail('invalid_request_text');
    if (!['text', 'voice_confirmed'].includes(source) || !Array.isArray(utterance_ids) || utterance_ids.length > 50 ||
        utterance_ids.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(id))) fail('invalid_request');
    text = text.trim();
    const old = this.commands.get(command_id);
    if (old) { if (old.text !== text) fail('command_id_conflict'); return structuredClone(old); }
    if (this.commands.size >= this.config.maxCommands) fail('session_command_capacity');
    // Repeated transport submissions cannot turn an uncertain outcome into a second execution.
    if (this.operation?.status === 'unknown') fail('execution_outcome_unknown');
    if (this.task?.text === text && !['completed', 'failed', 'cancelled', 'cancelling', 'asking'].includes(this.task.state)) {
      this.commands.set(command_id, this.task); return structuredClone(this.task);
    }
    this.invalidate();
    const task = { task_id: randomUUID(), task_epoch: this.epoch, text, source,
      utterance_ids: [...utterance_ids], state: 'received', command_id };
    this.task = task; this.commands.set(command_id, task);
    if (source === 'text') task.utterance_ids.push(this.memory.add({ speaker: 'user', text, task_id: task.task_id }).utterance_id);
    this.memory.bind(task.utterance_ids, task.task_id);
    this.notice('received');
    this.pending = true;
    if (this.operation && !terminal.has(this.operation.status)) void this.cancelOperation();
    this.kick();
    return structuredClone(task);
  }
  invalidate() { this.epoch++; this.controller?.abort(); }
  cancel() {
    if (this.closed) fail('session_closed');
    this.invalidate(); this.pending = false;
    if (this.task) this.task = { ...this.task, task_epoch: this.epoch };
    if (this.operation && !terminal.has(this.operation.status)) {
      if (this.operation.cancelRequested && this.operation.unconfirmedError) {
        this.notice('unknown', { stage: 'execution', error: this.operation.unconfirmedError, execution_confirmed: false });
      } else { this.notice('cancelling'); void this.cancelOperation(); }
    } else this.notice('cancelled', { execution_confirmed: false });
    return this.snapshot();
  }
  current(task) { return !this.closed && this.task === task && task.task_epoch === this.epoch; }
  kick() {
    if (!this.pumping && !this.closed) {
      this.pumping = true;
      this.pumpPromise = this.pump().finally(() => {
        this.pumping = false;
        // A synchronous cancellation ACK can arrive while pump() is returning
        // blocked. Recheck readiness after releasing the flag, without spinning
        // or bypassing an unresolved engine/model operation.
        if (this.pending && !this.modelUnsettled && (!this.operation || terminal.has(this.operation.status))) this.kick();
      });
    }
  }
  async pump() {
    while (this.pending && !this.closed) {
      if (this.modelUnsettled || (this.operation && !terminal.has(this.operation.status))) {
        this.notice('blocked', { error: this.modelUnsettled ? 'model_still_running' : 'previous_execution_unresolved' }); return;
      }
      this.pending = false;
      const task = this.task;
      this.controller = new AbortController();
      await this.run(task, this.controller.signal);
    }
  }
  async bounded(stage, fn, timeoutMs, signal) {
    const local = new AbortController();
    const relay = () => local.abort();
    signal?.addEventListener('abort', relay, { once: true });
    if (signal?.aborted) local.abort();
    let timer, onShutdown;
    // In particular, do not free the model slot on AbortSignal alone: the adapter
    // may not support cancellation. It must settle or remain explicitly blocked.
    const actual = Promise.resolve().then(() => fn(local.signal));
    if (stage === 'model') {
      this.modelUnsettled = true;
      actual.then(() => this.modelSettled(), (error) => {
        // Neither a locally aborted request nor an interrupted HTTP response
        // acknowledges that server computation stopped.
        // Explicit adapter evidence (including a connection that was never
        // established) takes precedence over a concurrent local cancellation.
        const unconfirmed = typeof error?.remoteWorkUnconfirmed === 'boolean' ? error.remoteWorkUnconfirmed :
          local.signal.aborted && this.actionModel.cancellation !== 'acknowledged';
        if (unconfirmed) {
          this.modelUnsettled = true;
          this.modelRemoteUnconfirmed = true;
        } else this.modelSettled();
      });
    }
    try {
      return await Promise.race([actual, new Promise((_, reject) => {
        onShutdown = () => { local.abort(); reject(new ContractError('session_closed')); };
        this.shutdown.signal.addEventListener('abort', onShutdown, { once: true });
        if (this.closed) { onShutdown(); return; }
        timer = setTimeout(() => { local.abort(); reject(new ContractError(`${stage}_timeout`)); }, timeoutMs);
        this.timers.add(timer);
      })]);
    } finally { clearTimeout(timer); this.timers.delete(timer); signal?.removeEventListener('abort', relay);
      this.shutdown.signal.removeEventListener('abort', onShutdown); }
  }
  modelSettled() {
    this.modelUnsettled = false;
    this.modelRemoteUnconfirmed = false;
    // The current pump consumes normal completions. This wakes a queued request
    // after an uncooperative model finally settles following a local timeout.
    if (!this.pumping) this.kick();
  }
  async observe(signal) {
    const obs = await this.bounded('observation', (s) => this.observationProvider.getObservation(this.context, { signal: s }), this.config.observationTimeoutMs, signal);
    validateObservation(obs, this.context, this.config.maxObservationBytes);
    const age = Date.now() - Date.parse(obs.observed_at);
    if (age > this.config.observationMaxAgeMs || age < -1000) fail('observation_stale');
    if (this.lastRevision !== undefined && obs.observation_revision < this.lastRevision) fail('observation_regressed');
    this.lastRevision = obs.observation_revision;
    return structuredClone(obs);
  }
  async run(task, signal) {
    let stage = 'observation';
    try {
      this.notice('observing');
      const observation = await this.observe(signal);
      if (!this.current(task)) return;
      if (!observation.execution_idle) fail('engine_execution_not_idle');
      task.request_id = randomUUID();
      const input = { ...this.context, request_id: task.request_id, task_id: task.task_id, task_epoch: task.task_epoch,
        observation_revision: observation.observation_revision,
        user_request: { text: task.text, source: task.source, utterance_ids: task.utterance_ids },
        dialogue: this.memory.related(task), memory: [{ source: 'user_request', task_id: task.task_id, text: task.text }],
        observation, current_execution: summary(this.operation), recent_results: structuredClone(this.results) };
      // observer_id belongs to observation, not the decision envelope.
      delete input.observer_id;
      // A preauthored whole-level graph would bypass per-agent discovery.
      if (this.initialSceneProvider && !observation.agent_context) {
        stage = 'initial_scene';
        input.initial_scene = await this.bounded(stage, (s) => this.initialSceneProvider.getInitialScene(
          this.context, structuredClone(observation), { signal: s }), this.config.observationTimeoutMs, signal);
        if (!this.current(task)) return;
      }
      validate('decision_input', input, this.config.maxInputBytes);
      this.emit('decision_input', structuredClone(input));
      stage = 'model'; this.notice('deciding');
      const decision = await this.bounded('model', async (s) => {
        const started = performance.now();
        const identity = { task_id: task.task_id, task_epoch: task.task_epoch, request_id: input.request_id };
        this.diagnose('model.call_started', identity);
        try {
          const response = await this.actionModel.decide(input, { signal: s });
          this.diagnose('model.call_returned', { ...identity, duration_ms: Math.round(performance.now() - started),
            stale: !this.current(task), aborted: s.aborted, response });
          return response;
        } catch (error) {
          this.diagnose('model.call_failed', { ...identity, duration_ms: Math.round(performance.now() - started),
            code: codeOf(error, 'model'), aborted: s.aborted, remote_work_unconfirmed: error?.remoteWorkUnconfirmed });
          throw error;
        }
      }, this.config.modelTimeoutMs, signal);
      if (!this.current(task)) return;
      validate('decision_response', decision, this.config.maxInputBytes);
      sameIdentity(decision, input, ['session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision']);
      this.emit('decision_response', structuredClone(decision));
      if (decision.kind === 'ask') { this.notice('asking', { question: decision.question }); return; }
      allowedCandidate(decision, observation);
      stage = 'preflight'; this.notice('checking');
      const fresh = await this.observe(signal);
      if (!this.current(task)) return;
      if (!fresh.execution_idle) fail('engine_execution_not_idle');
      const candidate = revalidateDecision(decision, observation, fresh);
      const command = { schema_version: 1, session_id: this.context.session_id, map_instance_id: this.context.map_instance_id,
        request_id: task.request_id, task_id: task.task_id, task_epoch: task.task_epoch,
        observation_revision: fresh.observation_revision, operation_id: randomUUID(),
        candidate_id: decision.candidate_id, action: decision.action, guard_token: candidate.guard_token,
        deadline_unix_ms: Date.now() + this.config.observationTimeoutMs };
      validate('execution_command', command);
      stage = 'execution';
      const op = { ...command, sequence: 0, status: 'dispatching', result: null };
      this.operation = op; this.armOperation(op, this.config.executionTimeoutMs, 'execution_timeout');
      this.notice('dispatching'); this.emit('execution_command', structuredClone(command));
      // Resolving execute means dispatched, never completed. Status comes ONLY from subscribe().
      await this.bounded('execution', (s) => this.actionExecutor.execute(command, { signal: s }), this.config.observationTimeoutMs, signal);
    } catch (error) {
      if (!this.current(task)) return;
      const code = codeOf(error, stage);
      if (stage === 'execution' && this.operation && !terminal.has(this.operation.status)) this.unknown(this.operation, code);
      else this.notice('failed', { stage, error: code });
    }
  }
  armOperation(op, delay, error) {
    clearTimeout(op.timer); this.timers.delete(op.timer);
    op.timer = setTimeout(() => this.unknown(op, error), delay); this.timers.add(op.timer);
  }
  unknown(op, error) {
    if (this.closed || op !== this.operation || terminal.has(op.status)) return;
    clearTimeout(op.timer); this.timers.delete(op.timer); op.status = 'unknown'; op.unconfirmedError = error;
    this.notice(this.pending ? 'blocked' : 'unknown', { stage: 'execution', error, execution_confirmed: false });
  }
  async cancelOperation() {
    const op = this.operation;
    if (!op || op.cancelRequested || terminal.has(op.status)) return;
    op.cancelRequested = true;
    delete op.unconfirmedError;
    this.armOperation(op, this.config.cancelTimeoutMs, 'cancel_timeout');
    try {
      await this.bounded('cancel', (signal) => this.actionExecutor.cancel({ schema_version: 1,
        session_id: op.session_id, map_instance_id: op.map_instance_id, operation_id: op.operation_id,
        task_id: op.task_id, task_epoch: op.task_epoch }, { signal }), this.config.cancelTimeoutMs);
    } catch (error) { this.unknown(op, codeOf(error, 'cancel')); }
  }
  executionEvent(event) {
    if (this.closed) return;
    const op = this.operation;
    try {
      validate('execution_event', event);
      if (!op) return;
      sameIdentity(event, op, ['session_id', 'map_instance_id', 'operation_id', 'task_id', 'task_epoch']);
      if (terminal.has(op.status) || event.sequence <= op.sequence) return;
      if (event.status === 'accepted' && !['dispatching', 'unknown'].includes(op.status)) fail('execution_state_regressed');
      if (terminal.has(event.status) && !event.result?.confirmed) fail('unconfirmed_execution_result');
      if (event.status === 'completed' && op.action.action === 'hold_plate' &&
          (event.result.player_passed !== true || event.result.held_until_passage !== true)) fail('hold_not_completed');
      if (event.status === 'completed' && op.action.action === 'occupy_plate' && event.result.plate_held !== true) fail('occupancy_not_confirmed');
      if (event.status === 'completed' && op.action.action === 'interact' && event.result.interaction_applied !== true) fail('interaction_not_confirmed');
      if (event.status === 'running' && ['holding', 'waiting_for_player'].includes(event.phase) && event.result?.plate_held !== true) fail('hold_not_confirmed');
      const changed = op.status !== event.status || op.phase !== event.phase || op.error !== event.error ||
        !isDeepStrictEqual(op.result, event.result);
      Object.assign(op, { sequence: event.sequence, status: event.status, phase: event.phase, result: event.result, error: event.error });
      const sameTask = this.task?.task_id === op.task_id && this.task?.task_epoch === op.task_epoch;
      if (terminal.has(op.status)) {
        clearTimeout(op.timer); this.timers.delete(op.timer);
        this.results.push(summary(op)); this.results.splice(0, Math.max(0, this.results.length - this.config.maxHistory));
        if (sameTask) this.notice(op.status, { phase: event.phase, result: event.result, error: event.error });
        else if (this.task?.state === 'cancelling' ||
          (this.task?.state === 'unknown' && this.task.task_id === op.task_id && op.cancelRequested)) {
          this.notice(op.status === 'cancelled' ? 'cancelled' : 'unknown',
            { result: event.result, error: op.status === 'cancelled' ? null : 'cancel_race_resolved' });
        }
        this.emit('execution_result', structuredClone(event));
        this.kick();
      } else {
        // A progress heartbeat cannot indefinitely postpone cancellation confirmation.
        if (!op.cancelRequested) this.armOperation(op, this.config.executionTimeoutMs, 'execution_timeout');
        // Heartbeats prove liveness without repeatedly replacing useful history
        // or sending identical context to the dialogue model.
        if (sameTask && changed) this.notice(op.status, { phase: event.phase, result: event.result, error: event.error });
      }
    } catch (error) { this.emit('rejected_event', { error: codeOf(error, 'execution') }); }
  }
  disconnect() {
    if (this.closed) return;
    this.invalidate(); this.pending = false;
    if (this.operation && !terminal.has(this.operation.status)) this.unknown(this.operation, 'executor_disconnected');
    else this.notice('failed', { stage: 'observation', error: 'observation_disconnected' });
  }
  close() {
    if (this.closed) return;
    this.invalidate(); this.closed = true; this.pending = false; this.shutdown.abort();
    if (this.operation && !terminal.has(this.operation.status) && !this.operation.cancelRequested) {
      // Best effort only. Neither aborting nor closing proves an engine action stopped.
      const op = this.operation;
      try { Promise.resolve(this.actionExecutor.cancel({ schema_version: 1, session_id: op.session_id,
        map_instance_id: op.map_instance_id, operation_id: op.operation_id, task_id: op.task_id, task_epoch: op.task_epoch },
      { signal: AbortSignal.timeout(this.config.cancelTimeoutMs) })).catch(() => {}); } catch { /* no transport */ }
    }
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear(); this.unsubscribe?.(); this.unsubscribeObservation?.(); this.memory.clear();
    this.commands.clear(); this.history.length = 0; this.results.length = 0; this.task = null;
    this.operation = null; this.removeAllListeners();
  }
}

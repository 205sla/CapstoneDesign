import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ContractError, fail, validate, validateObservation, validatePendingUserTurns, sameIdentity, allowedCandidate, revalidateDecision } from './contracts.mjs';
import { DialogueMemory } from './memory.mjs';
import { isVoiceContinuation } from './voice-continuation.mjs';
import { CooperativeController } from './cooperative-controller.mjs';
import { executionSpeech } from './execution-speech.mjs';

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
    this.epoch = 0; this.intentGeneration = 0; this.task = null; this.operation = null; this.closed = false; this.shutdown = new AbortController();
    this.commands = new Map(); this.commandSubmissions = new Map(); this.voiceInputs = new Set();
    this.results = []; this.history = []; this.timers = new Set();
    this.pending = false; this.pumping = false; this.modelUnsettled = false;
    if (config.cooperativePlay && typeof actionModel.cooperate === 'function') this.cooperation = new CooperativeController(this);
    this.unsubscribe = actionExecutor.subscribe((event) => this.executionEvent(event));
    this.unsubscribeObservation = observationProvider.subscribe?.((event) => {
      // Notifications never trigger speculative planning. A new map needs a fresh coordinator.
      if (event.type === 'disconnected' || (event.map_instance_id && event.map_instance_id !== this.context.map_instance_id)) this.disconnect();
      else this.cooperation?.changed();
    });
  }

  snapshot() {
    return structuredClone({ ...this.context, closed: this.closed, task_epoch: this.epoch,
      task: this.task, current_execution: summary(this.operation), recent_results: this.results,
      history: this.history, model_unsettled: this.modelUnsettled, proposed_request: this.admission ?? null,
      cooperation: this.cooperation?.snapshot() ?? null });
  }
  notice(state, extra = {}, task = this.task) {
    if (!task || this.closed) return;
    for (const key of ['phase', 'error', 'stage', 'question', 'result', 'execution_confirmed']) delete task[key];
    Object.assign(task, { state, ...extra });
    if (state === 'asking') this.rememberClarification(task);
    const event = { ...this.context, task_id: task.task_id, task_epoch: task.task_epoch,
      request_id: task.request_id ?? null, operation_id: this.operation?.operation_id ?? null,
      state, ...extra, at: new Date().toISOString() };
    this.history.push(event); this.history.splice(0, Math.max(0, this.history.length - this.config.maxHistory));
    this.emit('update', structuredClone(event));
  }
  submit({ command_id, text, source = 'text', utterance_ids = [], pending_user_turns }) {
    if (this.closed) fail('session_closed');
    if (typeof command_id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(command_id)) fail('invalid_command_id');
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 || !text.isWellFormed() || text.includes('\0')) fail('invalid_request_text');
    if (!['text', 'voice_confirmed', 'voice_delegated', 'voice_recovered', 'voice_transcribed'].includes(source) || !Array.isArray(utterance_ids) || utterance_ids.length > 50 ||
        utterance_ids.some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(id))) fail('invalid_request');
    text = text.trim();
    if (pending_user_turns) validatePendingUserTurns(pending_user_turns, text, utterance_ids);
    const old = this.commands.get(command_id);
    if (old) {
      const submitted = this.commandSubmissions.get(command_id) ?? { text: old.text, turns: old.submitted_pending_user_turns ?? null };
      if (submitted.text !== text || !isDeepStrictEqual(submitted.turns, pending_user_turns ?? null)) fail('command_id_conflict');
      return structuredClone(old);
    }
    if (this.commands.size >= this.config.maxCommands) fail('session_command_capacity');
    // Repeated transport submissions cannot turn an uncertain outcome into a second execution.
    if (this.operation?.status === 'unknown') fail('execution_outcome_unknown');
    if (this.cooperation) return this.cooperation.submit({ command_id, text, source, utterance_ids, pending_user_turns });
    // New external intent takes priority even while replacement admission is pending.
    this.intentGeneration++;
    const voice = value => ['voice_recovered', 'voice_delegated', 'voice_transcribed'].includes(value);
    const continuable = task => voice(task?.source) &&
      !['completed', 'failed', 'cancelled', 'cancelling', 'asking', 'unchanged', 'unknown'].includes(task.state);
    // Before withdrawing anything, retain the SAME in-flight inference/operation.
    // A completed interaction is deliberately excluded: a new repeat can toggle again.
    const continuing = voice(source) && [this.admission, this.task].find(task =>
      continuable(task) && isVoiceContinuation(text, task.text, pending_user_turns, task.pending_user_turns));
    if (continuing) {
      if (continuing === this.task) this.clearAdmission('superseded');
      this.commands.set(command_id, continuing);
      this.commandSubmissions.set(command_id, { text, turns: structuredClone(pending_user_turns ?? null) });
      this.memory.bind(utterance_ids, continuing.task_id);
      this.diagnose('request.continued', { command_id, task_id: continuing.task_id, retained_command_id: continuing.command_id, text });
      return structuredClone(continuing);
    }
    // Only the next request may answer this coordinator's unresolved question.
    // Keep the user's exact words separate; an assistant promise is not intent.
    const clarification = this.pendingClarification;
    this.pendingClarification = null;
    let clarification_context = clarification && performance.now() - clarification.created_at <= 60000
      ? structuredClone(clarification.context) : undefined;
    const submitted_pending_user_turns = pending_user_turns ? structuredClone(pending_user_turns) : null;
    const unfinished = this.admission?.state === 'assessing' ? this.admission :
      ['received', 'observing', 'deciding', 'checking', 'blocked'].includes(this.task?.state) &&
      this.operation?.task_id !== this.task?.task_id ? this.task : null;
    if (voice(source) && voice(unfinished?.source)) {
      // An unexecuted voice request remains pending while inference runs. Stop
      // stale selection immediately; a new correction may not erase its
      // earlier words or allow that stale selection to dispatch in the gap.
      this.withdraw(unfinished.command_id);
      const turnsOf = request => request.pending_user_turns ?? request.utterance_ids.map(id =>
        this.memory.utterances.find(u => u.utterance_id === id && u.speaker === 'user'))
        .filter(Boolean).map(({ utterance_id, text, start_ms, end_ms }) => ({ utterance_id, text, start_ms, end_ms }));
      const prior = turnsOf(unfinished), incoming = turnsOf({ pending_user_turns, utterance_ids });
      if (performance.now() - unfinished.received_at_ms <= 15000 && prior.length && incoming.length) {
        const combined = [...new Map([...prior, ...incoming].map(turn => [turn.utterance_id, turn])).values()];
        const ids = combined.map(turn => turn.utterance_id);
        try { validatePendingUserTurns(combined, text, ids); }
        catch (error) {
          this.diagnose('request.cohort_rejected', { command_id, superseded_command_id: unfinished.command_id, code: codeOf(error, 'cohort') });
          throw error;
        }
        pending_user_turns = combined; utterance_ids = ids;
        clarification_context ??= unfinished.clarification_context;
        this.diagnose('request.cohort_merged', { command_id, superseded_command_id: unfinished.command_id, utterance_ids: ids });
      } else this.diagnose('request.cohort_discarded', { command_id, superseded_command_id: unfinished.command_id,
        reason: 'expired_or_missing_voice_evidence' });
    }
    if (this.task?.text === text && isDeepStrictEqual(this.task.pending_user_turns, pending_user_turns) &&
        !['completed', 'failed', 'cancelled', 'cancelling', 'asking'].includes(this.task.state)) {
      // A new command ID is fresh intent even when it repeats the owned task.
      // Supersede a pending replacement without stopping that task or freeing
      // the model slot before the abandoned call actually settles.
      this.clearAdmission('superseded');
      this.commands.set(command_id, this.task);
      this.commandSubmissions.set(command_id, { text, turns: submitted_pending_user_turns });
      return structuredClone(this.task);
    }
    // An incoming question, negation or ambiguous instruction is not permission
    // to stop an owned action. The SAME action model first admits a replacement.
    // Busy engine observations intentionally offer no executable candidates.
    // Recovered voice has no Live handoff: admit its meaning even while idle.
    // A false spoken promise or truncated user sentence must not be handed
    // straight to the candidate-selection phase. Both phases use one model.
    if (source === 'voice_recovered' || (source === 'voice_transcribed' && clarification_context) ||
        (this.operation && !terminal.has(this.operation.status) && !this.operation.cancelRequested)) {
      this.clearAdmission('superseded');
      const task = { task_id: randomUUID(), task_epoch: this.epoch + 1, text, source,
        utterance_ids: [...utterance_ids], state: 'assessing', command_id, received_at_ms: performance.now(), submitted_pending_user_turns,
        ...(pending_user_turns ? { pending_user_turns: structuredClone(pending_user_turns) } : {}),
        ...(clarification_context ? { clarification_context } : {}) };
      if (source === 'text') task.utterance_ids.push(this.memory.add({ speaker: 'user', text }).utterance_id);
      this.admission = task; this.admissionPending = true; this.commands.set(command_id, task);
      this.commandSubmissions.set(command_id, { text, turns: submitted_pending_user_turns });
      this.memory.bind(task.utterance_ids, task.task_id);
      this.admissionNotice('assessing', {}, task); this.kick();
      return structuredClone(task);
    }
    this.invalidate();
    const task = { task_id: randomUUID(), task_epoch: this.epoch, text, source,
      utterance_ids: [...utterance_ids], state: 'received', command_id, received_at_ms: performance.now(), submitted_pending_user_turns,
      ...(pending_user_turns ? { pending_user_turns: structuredClone(pending_user_turns) } : {}),
      ...(clarification_context ? { clarification_context } : {}) };
    this.task = task; this.commands.set(command_id, task);
    this.commandSubmissions.set(command_id, { text, turns: submitted_pending_user_turns });
    if (source === 'text') task.utterance_ids.push(this.memory.add({ speaker: 'user', text, task_id: task.task_id }).utterance_id);
    this.memory.bind(task.utterance_ids, task.task_id);
    this.notice('received');
    this.pending = true;
    if (this.operation && !terminal.has(this.operation.status)) void this.cancelOperation();
    this.kick();
    return structuredClone(task);
  }
  clearAdmission(reason) {
    this.admissionController?.abort();
    if (this.admission?.state === 'assessing') this.admissionNotice('cancelled', { reason }, this.admission);
    this.admission = null; this.admissionPending = false;
  }
  holdVoiceInput(id) {
    if (!this.voiceInputs.has(id)) this.intentGeneration++; this.voiceInputs.add(id);
    this.cooperation?.beginVoice(id);this.cooperation?.parkUndispatched();
    this.diagnose('voice.input_pending',{input_id:id,pending_ids:[...this.voiceInputs],intent_generation:this.intentGeneration,
      cooperative_generation:this.cooperation?.generation??null,evaluation_id:this.cooperation?.currentEvaluationId??null});
  }
  releaseVoiceInput(id) {
    this.voiceInputs.delete(id);this.cooperation?.endVoice(id);
    this.diagnose('voice.input_settled',{input_id:id,pending_ids:[...this.voiceInputs],intent_generation:this.intentGeneration,
      cooperative_generation:this.cooperation?.generation??null,evaluation_id:this.cooperation?.currentEvaluationId??null});
    this.emit('voice_input_settled');
  }
  async waitForVoiceInput(signal) {
    while (this.voiceInputs.size && !signal.aborted && !this.closed) await new Promise(resolve => {
      const done = () => { this.off('voice_input_settled', done); signal.removeEventListener('abort', done); resolve(); };
      this.once('voice_input_settled', done); signal.addEventListener('abort', done, { once: true });
    });
  }
  advanceTaskEpoch() {
    const previous = this.task;
    this.task = { ...previous, task_epoch: this.epoch };
    // Duplicate IDs may alias this same task. All retries must see its latest
    // cancellation state while old async work retains the obsolete object.
    for (const [id, task] of this.commands) if (task === previous) this.commands.set(id, this.task);
  }
  invalidate(preserveAdmission = null) {
    this.epoch++; this.controller?.abort(); this.admissionController?.abort();
    if (this.admission !== preserveAdmission) this.clearAdmission('superseded');
    else { this.admission = null; this.admissionPending = false; }
    this.pendingClarification = null;
  }
  withdraw(commandId) {
    const withdrawn=this.cooperation?.withdraw(commandId);
    if(withdrawn){if(this.admission===withdrawn)this.admission=null;if(withdrawn.state!=='cancelled')this.admissionNotice('cancelled',{reason:'withdrawn'},withdrawn);return;}
    if (this.pendingClarification?.command_id === commandId) this.pendingClarification = null;
    if (this.admission?.command_id === commandId) {
      this.clearAdmission('withdrawn');
    } else if (this.task?.command_id === commandId && ['received', 'observing', 'deciding', 'checking', 'blocked'].includes(this.task.state) &&
        (!this.operation || this.operation.task_id !== this.task.task_id || terminal.has(this.operation.status))) {
      this.invalidate(); this.pending = false;
      this.advanceTaskEpoch();
      this.notice('cancelled', { execution_confirmed: false });
    }
  }
  admissionNotice(state, extra, task) {
    Object.assign(task, { state, ...extra });
    if (state === 'asking') this.rememberClarification(task);
    this.emit('request_update', structuredClone({ ...this.context, ...task }));
  }
  rememberClarification(task) {
    if(this.cooperation){this.cooperation.rememberClarification(task);return;}
    this.pendingClarification = { command_id: task.command_id, created_at: performance.now(),
      context: { user_request: task.pending_user_turns?.map(turn => turn.text.trim()).join('\n') || task.text, question: task.question } };
  }
  async admit(task, signal) {
    const current = () => !this.closed && this.admission === task && !signal.aborted;
    const operation = this.operation;
    try {
      const observation = await this.observe(signal);
      if (!current()) return;
      task.request_id = randomUUID();
      const input = this.decisionInput(task, observation, 'admission');
      validate('decision_input', input, this.config.maxInputBytes);
      this.emit('decision_input', structuredClone(input));
      const decision = await this.decide(input, signal, current);
      await this.waitForVoiceInput(signal);
      if (!current()) return;
      this.validateDecision(decision, input);
      if (decision.kind === 'keep_current') { this.admissionNotice('unchanged', {}, task); return; }
      if (decision.kind === 'ask') { this.admissionNotice('asking', { question: decision.question }, task); return; }
      if (decision.kind === 'cancel') {
        // Admission refers to the operation it observed, not a later task.
        // A real terminal result arriving during inference remains authoritative.
        if (this.operation !== operation || !operation || terminal.has(operation.status)) {
          this.admissionNotice('unchanged', { reason: 'execution_already_finished',
            operation_id: operation?.operation_id ?? null, execution_status: operation?.status ?? null }, task);
        } else this.cancel();
        return;
      }
      if (decision.kind !== 'replace') fail('invalid_admission_decision');
      this.invalidate(task); task.task_epoch = this.epoch; this.task = task;
      this.memory.bind(task.utterance_ids, task.task_id);
      this.notice('received'); this.pending = true;
      if (this.operation && !terminal.has(this.operation.status)) void this.cancelOperation();
      // Candidate selection runs only after the engine ACK and a fresh idle
      // observation. An admission decision can never dispatch an action.
    } catch (error) {
      if (current()) this.admissionNotice('failed', { error: codeOf(error, 'admission') }, task);
    }
  }
  decisionInput(task, observation, request_phase = 'selection') {
    const input = { ...this.context, request_id: task.request_id, task_id: task.task_id, task_epoch: task.task_epoch,
      request_phase, observation_revision: observation.observation_revision,
      user_request: { text: task.text, source: task.source, utterance_ids: task.utterance_ids },
      ...(task.clarification_context ? { clarification_context: structuredClone(task.clarification_context) } : {}),
      ...(task.pending_user_turns ? { pending_user_turns: structuredClone(task.pending_user_turns) } : {}),
      dialogue: this.memory.related(task), memory: [{ source: 'user_request', task_id: task.task_id, text: task.text }],
      observation, current_execution: summary(this.operation), recent_results: structuredClone(this.results) };
    delete input.observer_id;
    return input;
  }
  async decide(input, signal, current) {
    return this.bounded('model', async (s) => {
      const started = performance.now();
      const identity = { task_id: input.task_id, task_epoch: input.task_epoch, request_id: input.request_id, request_phase: input.request_phase };
      this.diagnose('model.call_started', identity);
      try {
        const response = await this.actionModel.decide(input, { signal: s });
        this.diagnose('model.call_returned', { ...identity, duration_ms: Math.round(performance.now() - started),
          stale: !current(), aborted: s.aborted, response });
        return response;
      } catch (error) {
        this.diagnose('model.call_failed', { ...identity, duration_ms: Math.round(performance.now() - started),
          code: codeOf(error, 'model'), aborted: s.aborted, remote_work_unconfirmed: error?.remoteWorkUnconfirmed });
        throw error;
      }
    }, this.config.modelTimeoutMs, signal);
  }
  validateDecision(decision, input) {
    validate('decision_response', decision, this.config.maxInputBytes);
    sameIdentity(decision, input, ['session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision']);
    this.emit('decision_response', structuredClone(decision));
  }
  cancel(reason='cancelled') {
    this.cooperation?.cancel(reason);
    this.intentGeneration++;
    return this.stopOwnedTask();
  }
  cancelForReplan(owner) {
    if (this.closed || this.admission || this.voiceInputs.size ||
        owner.intent_generation !== this.intentGeneration || owner.task_id !== this.task?.task_id ||
        owner.task_epoch !== this.task?.task_epoch || owner.operation_id !== this.operation?.operation_id ||
        owner.session_id !== this.context.session_id || owner.map_instance_id !== this.context.map_instance_id)
      fail('research_intent_superseded');
    return this.stopOwnedTask();
  }
  stopOwnedTask() {
    if (this.closed) fail('session_closed');
    this.clearAdmission('cancel_requested');
    this.invalidate(); this.pending = false;
    if ((!this.operation || terminal.has(this.operation.status)) && terminal.has(this.task?.state)) return this.snapshot();
    if (this.task) this.advanceTaskEpoch();
    if (this.operation && !terminal.has(this.operation.status)) {
      if (this.operation.cancelRequested && this.operation.unconfirmedError) {
        this.notice('unknown', { stage: 'execution', error: this.operation.unconfirmedError, execution_confirmed: false });
      } else { this.notice('cancelling'); void this.cancelOperation(); }
    } else this.notice('cancelled', { execution_confirmed: false });
    return this.snapshot();
  }
  current(task) { return !this.closed && this.task === task && task.task_epoch === this.epoch; }
  startCooperativeStep(authorization, userTask) {
    if (this.closed || (this.operation && !terminal.has(this.operation.status))) fail('previous_execution_unresolved');
    this.invalidate(userTask);
    const task = { task_id: randomUUID(), task_epoch: this.epoch, command_id: userTask?.command_id ?? `agreement-${randomUUID()}`,
      text: this.cooperation.memory.agreement.goal, source: userTask?.source ?? 'text', utterance_ids: userTask?.utterance_ids ?? [],
      state:'received', received_at_ms:performance.now(), cooperative:authorization };
    this.task=task;this.pending=true;
    if(userTask)this.commands.set(userTask.command_id,task);
    this.memory.bind(task.utterance_ids,task.task_id);
    this.notice('received');this.kick();
  }
  kick() {
    if (!this.pumping && !this.closed) {
      this.pumping = true;
      this.pumpPromise = this.pump().finally(() => {
        this.pumping = false;
        // A synchronous cancellation ACK can arrive while pump() is returning
        // blocked. Recheck readiness after releasing the flag, without spinning
        // or bypassing an unresolved engine/model operation.
        if (!this.modelUnsettled && (this.admissionPending ||
            (this.pending && (!this.operation || terminal.has(this.operation.status))))) this.kick();
        this.cooperation?.kick();
      });
    }
  }
  async pump() {
    while ((this.pending || this.admissionPending) && !this.closed) {
      if (this.admissionPending && !this.modelUnsettled) {
        this.admissionPending = false;
        this.admissionController = new AbortController();
        await this.admit(this.admission, this.admissionController.signal);
        continue;
      }
      if (!this.pending) return;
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
        if (unconfirmed && !this.actionModel.isolatedStatelessRequests) {
          this.modelUnsettled = true;
          this.modelRemoteUnconfirmed = true;
        } else {
          if(unconfirmed)this.diagnose('model.remote_compute_isolated',{reason:'stateless_api_request_settled_without_usable_response'});
          this.modelSettled();
        }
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
    if (!this.pumping) this.cooperation?.kick();
  }
  async verifySpeech(notice,transcript) {
    // Reserve the next idle model slot for an already spoken completion before optional assistant analysis.
    this.speechVerificationUntil=performance.now()+2000;
    if(typeof this.actionModel.verifySpeech!=='function' || this.closed || this.speechVerificationActive || this.modelUnsettled || this.pumping ||
        this.voiceInputs.size || this.cooperation?.busy || this.cooperation?.users.length || this.admission?.state==='assessing')return {verdict:'unavailable'};
    const generation=this.intentGeneration,retained=this.operation,task=this.task;
    const currentFact=executionSpeech(this,notice.query);
    if(notice.key&&notice.key!==currentFact.key)return {verdict:'unverifiable'};
    const taskFact=notice.evidence_scope==='task'||(!retained&&notice.operation_id===null&&
      ['idle','assessing','asking','cancelled','failed','unknown'].includes(notice.kind));
    if(notice.evidence_scope&&((notice.task_id??null)!==(task?.task_id??null)||
      (notice.task_epoch??null)!==(task?.task_epoch??null)||notice.operation_id!==currentFact.operation_id))return {verdict:'unverifiable'};
    const op=taskFact?null:retained;
    if(!taskFact&&(!op||op.operation_id!==notice.operation_id))return {verdict:'unverifiable'};
    this.speechVerificationActive=true;
    try {
      const observation=await this.observe();
      if(this.closed || generation!==this.intentGeneration || this.modelUnsettled || this.cooperation?.busy || this.pumping || this.voiceInputs.size)return {verdict:'unavailable'};
      const input={fact:{kind:notice.kind,query:notice.query,reason:notice.reason,text:notice.text},transcript,
        speech_boundary:{pre_confirmation_transcript:notice.pre_completion_transcript??null},
        evidence:{actor:'ai',action:op?.action??null,target_label:op?.target_label??null,status:op?.status??this.task?.state??'idle',phase:op?.phase??null,result:op?.result??null},
        related_results:op?(this.cooperation?.memory.priorExecutionEvidence(op.operation_id,observation)??[]):[],
        observer_entity_id:observation.agent_context?.agent_id??null,coordinate_frame:observation.coordinate_frame,
        observation:observation.known_objects.filter(o=>o.visibility==='visible').map(({id,label,state,position,view_context})=>({id,label,state,position,view_context}))};
      const verdict=await this.bounded('model',signal=>this.actionModel.verifySpeech(input,{signal}),this.config.modelTimeoutMs);
      if(generation!==this.intentGeneration || this.operation!==retained || this.task!==task ||
        (notice.key&&notice.key!==executionSpeech(this,notice.query).key))return {verdict:'unverifiable'};
      return verdict;
    }catch(error){this.diagnose('speech.verification_error',{code:codeOf(error,'speech')});return {verdict:'unavailable'};}
    finally {
      // modelSettled wakes cooperation before this promise reaches SpeechNotice.
      // Keep the slot reserved through that wake and any suffix recheck.
      this.speechVerificationUntil=performance.now()+2000;
      this.speechVerificationActive=false;
    }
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
      const input = this.decisionInput(task, observation);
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
      let decision;
      if (task.cooperative) {
        const candidate = task.cooperative.candidate;
        decision = { ...Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]])),
          kind:'action',candidate_id:candidate.candidate_id,action:{action:candidate.action,target_id:candidate.target_id,arguments:candidate.arguments} };
        // The semantic choice is already from the same action AI. It remains
        // bound to its original candidate/public preconditions through dispatch.
        revalidateDecision(decision,task.cooperative.observation,observation);
      } else decision = await this.decide(input, signal, () => this.current(task));
      await this.waitForVoiceInput(signal);
      if (!this.current(task)) return;
      this.validateDecision(decision, input);
      if (decision.kind === 'ask') { this.notice('asking', { question: decision.question }); return; }
      if (decision.kind === 'keep_current') { this.notice('unchanged'); return; }
      if (decision.kind === 'cancel') { this.cancel(); return; }
      if (decision.kind !== 'action') fail('invalid_selection_decision');
      allowedCandidate(decision, observation);
      stage = 'preflight'; this.notice('checking');
      let fresh;
      do {
        await this.waitForVoiceInput(signal);
        if (!this.current(task)) return;
        fresh = await this.observe(signal);
      } while (this.voiceInputs.size && this.current(task));
      if (!this.current(task)) return;
      if (!fresh.execution_idle) fail('engine_execution_not_idle');
      let candidate;
      try { candidate = revalidateDecision(decision, observation, fresh); }
      catch (error) {
        this.diagnose('execution.preflight_rejected', { task_id: task.task_id, request_id: task.request_id,
          code: codeOf(error, 'preflight'), candidate_id: decision.candidate_id,
          before_revision: observation.observation_revision, after_revision: fresh.observation_revision,
          target_before: observation.known_objects.find(o=>o.id===decision.action.target_id),
          target_after: fresh.known_objects.find(o=>o.id===decision.action.target_id) });
        throw error;
      }
      const command = { schema_version: 1, session_id: this.context.session_id, map_instance_id: this.context.map_instance_id,
        request_id: task.request_id, task_id: task.task_id, task_epoch: task.task_epoch,
        observation_revision: fresh.observation_revision, operation_id: randomUUID(),
        candidate_id: decision.candidate_id, action: decision.action, guard_token: candidate.guard_token,
        deadline_unix_ms: Date.now() + this.config.observationTimeoutMs };
      validate('execution_command', command);
      stage = 'execution';
      const op = { ...command, observer_id:this.context.observer_id, sequence: 0, status: 'dispatching', result: null,
        target_label: fresh.known_objects.find(o => o.id === decision.action.target_id)?.label ?? null,
        target_kind: fresh.known_objects.find(o => o.id === decision.action.target_id)?.state?.kind ?? null };
      if (task.cooperative) this.cooperation.authorizeDispatch(task,fresh,op.operation_id);
      this.operation = op; this.armOperation(op, this.config.executionTimeoutMs, 'execution_timeout');
      this.notice('dispatching'); this.emit('execution_command', structuredClone(command));
      // Resolving execute means dispatched, never completed. Status comes ONLY from subscribe().
      await this.bounded('execution', (s) => this.actionExecutor.execute(command, { signal: s }), this.config.observationTimeoutMs, signal);
    } catch (error) {
      if (!this.current(task)) return;
      const code = codeOf(error, stage);
      if (stage === 'preflight' && code === 'execution_precondition_changed' && !signal.aborted &&
          (task.preflight_replans ?? 0) < this.config.preflightReplans) {
        // No command has been sent. Ask the SAME action model again on a new
        // observation, once by default in the opt-in local profile. Never retry
        // a dispatched/unknown operation, and retain epoch/cancellation checks.
        task.preflight_replans = (task.preflight_replans ?? 0) + 1;
        this.diagnose('model.replan_requested', { task_id: task.task_id, previous_request_id: task.request_id,
          attempt: task.preflight_replans, reason: code });
        return this.run(task, signal);
      }
      if (stage === 'execution' && this.operation && !terminal.has(this.operation.status)) this.unknown(this.operation, code);
      else if(code==='cooperation_stale_authority')this.notice('cancelled',{reason:'superseded_before_dispatch',execution_confirmed:false});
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
      if (op.action.action === 'hold_plate' && op.action.arguments.until === 'cancelled' && terminal.has(event.status) &&
          (event.status === 'completed' || event.result?.released !== true || event.result?.stopped !== true)) fail('hold_release_not_confirmed');
      if (event.status === 'completed' && op.action.action === 'hold_plate' &&
          (event.result.player_passed !== true || event.result.held_until_passage !== true)) fail('hold_not_completed');
      if (event.status === 'completed' && op.action.action === 'occupy_plate' && event.result.plate_held !== true) fail('occupancy_not_confirmed');
      if (event.status === 'completed' && op.action.action === 'interact' && event.result.interaction_applied !== true) fail('interaction_not_confirmed');
      if (event.status === 'completed' && op.action.action === 'ride_lift' &&
          (!event.result.ai_boarded || !event.result.ai_disembarked ||
            (op.action.arguments.party === 'together' && !(event.result.pair_boarded && event.result.pair_at_stop)))) fail('lift_arrival_unconfirmed');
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
    this.cooperation?.cancel('disconnected');
    this.invalidate(); this.pending = false;
    if (this.operation && !terminal.has(this.operation.status)) this.unknown(this.operation, 'executor_disconnected');
    else if (this.task && !terminal.has(this.task.state) && this.task.state !== 'unchanged')
      this.notice('failed', { stage: 'observation', error: 'observation_disconnected' });
  }
  close() {
    if (this.closed) return;
    this.cooperation?.close();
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
    this.commands.clear(); this.commandSubmissions.clear(); this.voiceInputs.clear();
    this.history.length = 0; this.results.length = 0; this.task = null;
    this.operation = null; this.removeAllListeners();
  }
}

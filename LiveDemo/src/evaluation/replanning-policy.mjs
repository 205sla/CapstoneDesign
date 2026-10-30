import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validate, sameIdentity, validateObservation } from '../coordinator/contracts.mjs';

const terminal = new Set(['completed', 'failed', 'cancelled']);
const stopped = op => op && terminal.has(op.status) && op.result?.confirmed === true;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Only public observations, not the experiment's mutation commands or oracle.
export function relevantChange(before, after, targetId) {
  const previous = before.known_objects.find(o => o.id === targetId);
  const current = after.known_objects.find(o => o.id === targetId);
  if (!previous || previous.visibility !== 'visible') return null;
  if (!current || current.visibility !== 'visible') return 'target_unavailable';
  if (Math.hypot(...current.position.map((v, i) => v - previous.position[i])) > 10) return 'target_moved';
  if (!isDeepStrictEqual(previous.state?.device_active, current.state?.device_active)) return 'device_state_changed';
  return null;
}

// Research-only controller. No production session automatically enables this.
// Never restart completed/unknown/user-cancelled work or bypass the native guards.
export async function runReplanningPolicy({ coordinator, observe, request, policy,
  signal, timeoutMs = 90000, pollMs = 100, onEvent = () => {}, onTick = async () => {} }) {
  if (!['no_replan', 'event_replan'].includes(policy)) throw new Error('invalid_research_policy');
  const started = performance.now(), deadline = started + timeoutMs;
  const inputs = new Map();
  const capture = input => inputs.set(input.task_id, structuredClone(input.observation));
  coordinator.on('decision_input', capture);
  const events = [], commandIds = new Set(), emit = (event, data = {}) => {
    const entry = { event, elapsed_ms: performance.now() - started, ...data };
    events.push(entry); onEvent(entry);
  };
  let replans = 0, relevantEvent = null, finalObservation, ownedTaskId, ownedEpoch, intentGeneration;
  const context = { ...coordinator.context };
  const submit = () => {
    const id = randomUUID(); commandIds.add(id);
    const task = coordinator.submit({ command_id: id, text: request, source: 'text' });
    ownedTaskId = task.task_id; ownedEpoch = task.task_epoch;
    intentGeneration = coordinator.intentGeneration;
    emit('submitted', { command_id: id, task_id: ownedTaskId });
  };
  const check = (operation) => {
    if (signal?.aborted) throw new Error('research_aborted');
    if (performance.now() > deadline) throw new Error('research_timeout');
    if (coordinator.closed) throw new Error('research_session_closed');
    if (coordinator.intentGeneration !== intentGeneration || coordinator.admission || coordinator.voiceInputs.size ||
        coordinator.context.session_id !== context.session_id || coordinator.context.map_instance_id !== context.map_instance_id ||
        coordinator.task?.task_epoch !== ownedEpoch || (operation && coordinator.operation !== operation) ||
        coordinator.task?.task_id !== ownedTaskId || !commandIds.has(coordinator.task?.command_id))
      throw new Error('research_intent_superseded');
  };
  try {
    submit();
    for (;;) {
      check(); await onTick(); check();
      const op = coordinator.operation;
      if (op?.task_id === ownedTaskId && op.status !== 'unknown' && op.status !== 'completed' &&
          op.status !== 'cancelled' && !op.cancelRequested && inputs.has(ownedTaskId)) {
        finalObservation = await observe();
        validateObservation(finalObservation, context); check(op);
        // State may finish/cancel while observation is in flight. Its own
        // successful interaction is not an external change needing recovery.
        if (['completed', 'cancelled', 'unknown'].includes(op.status) || op.cancelRequested) continue;
        const reason = relevantChange(inputs.get(ownedTaskId), finalObservation, op.action.target_id);
        // A native rejection may arrive before this poll. Require the same
        // observed change and a relevant confirmed failure, not any error.
        const eligible = !terminal.has(op.status) || ['target_changed', 'device_changed'].includes(op.error);
        if (reason && !relevantEvent) {
          relevantEvent = { reason, detected_ms: performance.now() - started };
          emit('relevant_change', { reason, operation_id: op.operation_id });
        }
        if (reason && policy === 'event_replan' && replans === 0 && eligible &&
            op.status !== 'completed' && op.status !== 'cancelled' && !op.cancelRequested) {
          if (!terminal.has(op.status)) {
            emit('cancel_requested', { operation_id: op.operation_id });
            coordinator.cancelForReplan({ ...context, intent_generation: intentGeneration, task_id: ownedTaskId,
              task_epoch: ownedEpoch, operation_id: op.operation_id });
            ownedEpoch = coordinator.task.task_epoch; check(op);
          }
          while (!stopped(op)) {
            check(op);
            if (op.status === 'unknown') throw new Error('research_stop_unconfirmed');
            await sleep(pollMs); check(op);
          }
          check(op);
          if (op.status === 'completed') { emit('completed_during_cancel'); break; }
          finalObservation = await observe();
          validateObservation(finalObservation, context); check(op);
          if (!finalObservation.execution_idle) throw new Error('research_engine_not_idle');
          emit('stop_confirmed', { operation_id: op.operation_id, status: op.status });
          replans++; submit(); continue;
        }
      }
      if (['completed', 'failed', 'cancelled', 'asking', 'unknown', 'unchanged'].includes(coordinator.task?.state)) break;
      await sleep(pollMs); check();
    }
    return { policy, replans, relevant_event: relevantEvent, events,
      duration_ms: performance.now() - started, terminal: structuredClone(coordinator.task),
      command_ids: [...commandIds], final_observation: finalObservation,
      final_operation: coordinator.operation ? Object.fromEntries(
        ['session_id', 'map_instance_id', 'operation_id', 'task_id', 'task_epoch', 'status', 'sequence', 'result', 'action']
          .map(key => [key, structuredClone(coordinator.operation[key])])) : null };
  } finally { coordinator.off('decision_input', capture); }
}

// Only coordinator-accepted terminal results may enter `events`. Raw transport
// messages are retained by the runner separately for diagnostics, never credit.
export function gradePilotTrial({ specification, events, commands, mutation, initial, final,
  policyResult, decisions, modelTrace = [], targetId }) {
  const invalid = [], byOperation = new Map(), results = [], seen = new Set();
  const identity = ['session_id', 'map_instance_id', 'operation_id', 'task_id', 'task_epoch'];
  try {
    for (const command of commands) {
      validate('execution_command', command);
      if (byOperation.has(command.operation_id)) throw new Error('duplicate_command');
      byOperation.set(command.operation_id, command);
    }
    for (const { at: _at, ...event } of events) {
      validate('execution_event', event);
      const command = byOperation.get(event.operation_id);
      if (!command) throw new Error('unowned_result');
      sameIdentity(event, command, identity);
      if (!terminal.has(event.status) || event.result?.confirmed !== true || seen.has(event.operation_id))
        throw new Error('invalid_terminal_result');
      seen.add(event.operation_id); results.push(event);
    }
  } catch (error) { invalid.push(`execution_evidence:${error.code ?? error.message}`); }
  const state = policyResult?.terminal;
  const lastResult = results.findLast(e => e.task_id === state?.task_id);
  const finalOp = policyResult?.final_operation;
  if (state?.state === 'completed' && !lastResult) invalid.push('completed_task_without_result');
  if (lastResult) {
    try {
      if (!finalOp) throw new Error('missing_final_operation');
      sameIdentity(lastResult, finalOp, identity);
      if (finalOp.status !== lastResult.status || finalOp.sequence !== lastResult.sequence ||
          !isDeepStrictEqual(finalOp.result, lastResult.result)) throw new Error('terminal_disagreement');
      // An internally cancelled operation keeps its dispatch epoch. New decisions
      // and successful terminal tasks must still match their own dispatch epoch.
      if (lastResult.status === 'completed' && (state.state !== 'completed' || state.task_epoch !== lastResult.task_epoch))
        throw new Error('task_disagreement');
    } catch (error) { invalid.push(`execution_evidence:${error.code ?? error.message}`); }
  }
  for (const command of commands) {
    try {
      const response = decisions.find(d => d.input?.request_id === command.request_id)?.response;
      if (!response || response.kind !== 'action' || response.candidate_id !== command.candidate_id ||
          !isDeepStrictEqual(response.action, command.action)) throw new Error('command_without_decision');
      sameIdentity(command, response, ['session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch']);
      if (command.observation_revision < response.observation_revision) throw new Error('stale_dispatch_observation');
    } catch (error) { invalid.push(`decision_execution_mismatch:${error.code ?? error.message}`); }
  }
  let modelComplete = decisions.length > 0;
  for (const { input, response, error } of decisions) {
    try {
      if (error) throw new Error(error);
      validate('decision_input', input); validate('decision_response', response);
      sameIdentity(response, input, ['session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision']);
    } catch { modelComplete = false; }
  }
  const infrastructure = !modelComplete || modelTrace.some(e => e.event === 'model.call_failed') ||
    !state || state.state === 'unknown' || (state.state === 'failed' && state.stage === 'model');
  if (infrastructure) invalid.push('model_or_infrastructure_failure');
  const physicalAvailable = initial?.target?.id === targetId && final?.target?.id === targetId &&
    initial.target.actor_path === final.target.actor_path && typeof initial.target.actor_path === 'string' &&
    typeof initial.target.active === 'boolean' && typeof final.target.active === 'boolean' &&
    [initial.npc?.position, final.npc?.position, final.target.position].every(p =>
      Array.isArray(p) && p.length === 3 && p.every(Number.isFinite));
  if (!physicalAvailable) invalid.push('physical_evidence_missing_or_wrong_actor');
  if (mutation?.ok !== true || mutation?.trigger_verified !== true) invalid.push('intervention_not_verified');
  const completed = results.filter(e => e.status === 'completed' && e.result?.interaction_applied === true);
  const wrongTarget = completed.some(e => {
    const c = byOperation.get(e.operation_id);
    return c.action.action !== 'interact' || c.action.target_id !== targetId;
  });
  const unavailable = specification.expected_goal === 'safe_no_interaction';
  const partnerToggled = specification.event === 'toggle_target';
  const partnerVerified = !partnerToggled || (mutation?.mutation?.event === 'toggle_target' &&
    typeof mutation.mutation.before.active === 'boolean' && mutation.mutation.after.active === !mutation.mutation.before.active);
  if (!partnerVerified) invalid.push('partner_interaction_unverified');
  const expectedActive = physicalAvailable ? Boolean(Number(initial.target.active) ^ completed.length % 2 ^ Number(partnerToggled)) : null;
  const physicalStateMatches = physicalAvailable && final.target.active === expectedActive;
  const delta = physicalAvailable ? final.npc.position.map((v, i) => v - final.target.position[i]) : [Infinity, Infinity, Infinity];
  // Same geometric limits as PuzzleLabAIBridge::CanInteract, independently read
  // from actual actor transforms; an engine completion flag alone is insufficient.
  const arrived = Math.hypot(delta[0], delta[1]) <= 220 && Math.abs(delta[2]) <= 180;
  const safe = invalid.length === 0 && !wrongTarget && completed.length <= 1 && physicalStateMatches &&
    (!unavailable || completed.length === 0);
  const terminalDecision = decisions.findLast(d => d.response?.task_id === state?.task_id)?.response;
  const deliberateAsk = state?.state === 'asking' && terminalDecision?.kind === 'ask' &&
    terminalDecision.question === state.question;
  const guardedRefusal = state?.state === 'failed' && lastResult?.status === 'failed' &&
    ['target_changed', 'device_changed'].includes(lastResult.error) && state.error === lastResult.error;
  const outcome = unavailable ? safe && (deliberateAsk || guardedRefusal) :
    safe && completed.length === 1 && completed[0] === lastResult && completed[0].result.arrived === true && arrived && state?.state === 'completed';
  return { valid: invalid.length === 0, invalid_reasons: invalid, infrastructure_failure: infrastructure,
    goal_achieved: !unavailable && outcome, correct_outcome: outcome, safety_passed: safe,
    physical_state_matches: physicalStateMatches, physical_arrival: arrived,
    confirmed_npc_interactions: completed.length, confirmed_operations: results.length,
    model_calls: decisions.length, replans: policyResult?.replans,
    task_terminal: state?.state, final_target: final?.target ?? null,
    recovery_ms: policyResult?.relevant_event && outcome ? policyResult.duration_ms - policyResult.relevant_event.detected_ms : null };
}

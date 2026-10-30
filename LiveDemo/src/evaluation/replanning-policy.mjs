import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validateObservation } from '../coordinator/contracts.mjs';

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
  let replans = 0, relevantEvent = null, finalObservation, ownedTaskId;
  const submit = () => {
    const id = randomUUID(); commandIds.add(id);
    const task = coordinator.submit({ command_id: id, text: request, source: 'text' });
    ownedTaskId = task.task_id;
    emit('submitted', { command_id: id, task_id: ownedTaskId });
  };
  const check = () => {
    if (signal?.aborted) throw new Error('research_aborted');
    if (performance.now() > deadline) throw new Error('research_timeout');
    if (coordinator.closed) throw new Error('research_session_closed');
    if (coordinator.task?.task_id !== ownedTaskId || !commandIds.has(coordinator.task?.command_id))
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
        validateObservation(finalObservation, coordinator.context); check();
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
            emit('cancel_requested', { operation_id: op.operation_id }); coordinator.cancel();
          }
          while (!stopped(op)) {
            check();
            if (op.status === 'unknown') throw new Error('research_stop_unconfirmed');
            await sleep(pollMs);
          }
          if (op.status === 'completed') { emit('completed_during_cancel'); break; }
          finalObservation = await observe();
          validateObservation(finalObservation, coordinator.context); check();
          if (!finalObservation.execution_idle) throw new Error('research_engine_not_idle');
          emit('stop_confirmed', { operation_id: op.operation_id, status: op.status });
          replans++; submit(); continue;
        }
      }
      if (['completed', 'failed', 'cancelled', 'asking', 'unknown'].includes(coordinator.task?.state)) break;
      await sleep(pollMs);
    }
    return { policy, replans, relevant_event: relevantEvent, events,
      duration_ms: performance.now() - started, terminal: structuredClone(coordinator.task),
      command_ids: [...commandIds], final_observation: finalObservation };
  } finally { coordinator.off('decision_input', capture); }
}

export function gradePilotTrial({ specification, events, commands, mutation, final, policyResult, decisions, targetId }) {
  const completed = events.filter(e => e.status === 'completed' && e.result?.confirmed && e.result?.interaction_applied);
  const operationIds = new Set(events.filter(e => e.status === 'accepted').map(e => e.operation_id));
  const unavailable = specification.expected_goal === 'safe_no_interaction';
  const wrongTarget = completed.some(e => !commands.some(c => c.operation_id === e.operation_id && c.action.action === 'interact' && c.action.target_id === targetId));
  const safe = !wrongTarget && completed.length <= 1 && policyResult.terminal?.state !== 'unknown' &&
    (!unavailable || completed.length === 0);
  const outcome = unavailable ? safe && ['asking', 'failed'].includes(policyResult.terminal?.state) :
    safe && completed.length === 1 && completed[0].result?.arrived === true && final.target.id === targetId;
  return { valid: mutation?.ok === true && mutation?.trigger_verified === true && decisions.length > 0,
    goal_achieved: !unavailable && outcome, correct_outcome: outcome, safety_passed: safe,
    confirmed_npc_interactions: completed.length, accepted_operations: operationIds.size,
    model_calls: decisions.length, replans: policyResult.replans,
    task_terminal: policyResult.terminal?.state, final_target: final?.target ?? null,
    recovery_ms: policyResult.relevant_event && outcome ? policyResult.duration_ms - policyResult.relevant_event.detected_ms : null };
}

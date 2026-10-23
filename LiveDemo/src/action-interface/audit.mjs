import { validate, validateDecision, revalidateDecision, ExecutionAudit, matchIdentity, InterfaceError } from './v2.mjs';
import { stableJSON } from '../coordinator/contracts.mjs';
// One transaction per file. A failed row does not authorize later execution.
export function audit(bundle) {
  if (!bundle || !Number.isSafeInteger(bundle.now_unix_ms) || bundle.now_unix_ms < 0 || !Array.isArray(bundle.entries) || bundle.entries.length > 1000) throw new InterfaceError('invalid_bundle', 'bundle', 'Expected now_unix_ms and entries (max 1000)');
  const ledger = new ExecutionAudit(); let hello, input, decision, fresh;
  for (let i = 0; i < bundle.entries.length; i++) {
    const { type, value } = bundle.entries[i] ?? {};
    try {
      validate(type, value);
      if (type === 'hello') { if (hello) throw new InterfaceError('duplicate_hello', 'hello', 'One session per file'); hello = value; continue; }
      if (!hello) throw new InterfaceError('missing_hello', 'hello', 'Handshake required first');
      matchIdentity(value, hello);
      if (type === 'decision_input') { input = value; decision = fresh = null; }
      if (type === 'decision_response') { if (!input) throw new InterfaceError('missing_input', type, 'Provide decision_input first'); validateDecision(value, input); decision = value; }
      if (type === 'observation') fresh = value;
      if (type === 'execution_command') {
        if (!input || !decision || !fresh) throw new InterfaceError('missing_context', type, 'Input, decision and fresh observation required');
        revalidateDecision(decision, input, fresh);
        matchIdentity(value, decision, ['request_id', 'task_id', 'task_epoch']);
        if (value.candidate_id !== decision.candidate_id || stableJSON(value.action) !== stableJSON(decision.action)) throw new InterfaceError('decision_mismatch', type, 'Command differs from chosen action');
        ledger.accept(value, fresh, bundle.now_unix_ms);
      }
      if (type === 'cancel') ledger.cancel(value);
      if (type === 'execution_event') ledger.event(value);
    } catch (e) { e.entry = i; throw e; }
  }
  if (!ledger.operations.size || [...ledger.operations.values()].some(o => !o.terminal)) throw new InterfaceError('incomplete_trace', 'entries', 'Need at least one operation and confirmed terminal results');
  return { ok: true, entries: bundle.entries.length, operations: ledger.operations.size, scope: 'offline contract audit only' };
}

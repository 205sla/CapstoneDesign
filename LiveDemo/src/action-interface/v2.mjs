// Opt-in contract library. Never imported by the live v1 runtime.
import { schemas as v1, stableJSON } from '../coordinator/contracts.mjs';
const str = { type: 'string', minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_.:-]+$' };
const bool = { type: 'boolean' };
const num = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const obj = (properties, optional = []) => ({ type: 'object', properties, required: Object.keys(properties).filter(k => !optional.includes(k)), additionalProperties: false });
const arr = (items, maxItems = 100) => ({ type: 'array', items, maxItems });
const en = (...values) => ({ enum: values });
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const identity = { schema_version: { const: 2 }, session_id: str, map_instance_id: str };
const task = { ...identity, task_id: str, task_epoch: { ...num, minimum: 1 } };
const request = { ...task, request_id: str, observation_revision: num };
export const actionSchema = { anyOf: [
  obj({ action: { const: 'move_to' }, target_id: str, arguments: obj({}) }),
  obj({ action: { const: 'interact' }, target_id: str, arguments: obj({ interaction_id: en('activate_once', 'hold') }) }),
] };
const candidateSchema = { anyOf: actionSchema.anyOf.map(s => obj({ ...s.properties, candidate_id: str, guard_token: str, depends_on: arr(str, 30) })) };
const observation = structuredClone(v1.observation);
observation.properties.schema_version = identity.schema_version;
observation.properties.available_actions = arr(candidateSchema);
const entity = observation.properties.known_objects.items;
entity.properties.capabilities = obj({ move_to: bool, interactions: arr(en('activate_once', 'hold'), 2), interaction_actor: en('ai', 'player', 'both', 'none') });
entity.required.push('capabilities');
const summary = obj({ operation_id: str, task_id: str, task_epoch: { ...num, minimum: 1 }, status: en('accepted', 'running', 'completed', 'failed', 'cancelled', 'unknown'), action: actionSchema });
const input = structuredClone(v1.decision_input);
input.properties.schema_version = identity.schema_version;
input.properties.observation = observation;
input.properties.current_execution = nullable(summary);
input.properties.recent_results = arr(summary);
export const schemas = {
  hello: obj({ ...identity, supported_actions: arr(en('move_to', 'interact'), 2) }),
  observation,
  decision_input: input,
  decision_response: { anyOf: [obj({ ...request, kind: { const: 'action' }, candidate_id: str, action: actionSchema }), obj({ ...request, kind: { const: 'ask' }, question: { type: 'string', minLength: 1, maxLength: 300 } })] },
  execution_command: obj({ ...request, operation_id: str, candidate_id: str, action: actionSchema, guard_token: str, deadline_unix_ms: num }),
  cancel: obj({ ...task, operation_id: str }),
  execution_event: obj({ ...task, operation_id: str, sequence: { ...num, minimum: 1 }, status: en('accepted', 'running', 'completed', 'failed', 'cancelled'), phase: nullable(en('moving', 'interacting', 'holding', 'releasing')), result: nullable(obj({ confirmed: { const: true }, arrived: bool, interaction_applied: bool, contact_held: bool, stopped: bool, released: bool }, ['arrived', 'interaction_applied', 'contact_held', 'stopped', 'released'])), error: nullable(str) }),
};
export class InterfaceError extends Error {
  constructor(code, path, message) { super(message); this.code = code; this.path = path; }
}
function fail(code, path, message) { throw new InterfaceError(code, path, message); }
function check(value, s, path) {
  if (s.anyOf) {
    const errors = [];
    for (const branch of s.anyOf) { try { check(value, branch, path); return; } catch (e) { errors.push(e); } }
    // Report the deepest field error, not merely 'union mismatch'.
    throw errors.sort((a, b) => b.path.length - a.path.length)[0];
  }
  if ('const' in s && value !== s.const) fail('constant', path, `Expected ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.includes(value)) fail('enum', path, `Allowed: ${s.enum.join(', ')}`);
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (s.type && (s.type === 'integer' ? !Number.isSafeInteger(value) : type !== s.type)) fail('type', path, `Expected ${s.type}`);
  if (type === 'number' && (!Number.isFinite(value) || value < (s.minimum ?? -Infinity) || value > (s.maximum ?? Infinity))) fail('range', path, 'Number outside allowed range');
  if (type === 'string' && (!value.isWellFormed() || value.includes('\0') || [...value].length < (s.minLength ?? 0) || [...value].length > (s.maxLength ?? Infinity) || (s.pattern && !new RegExp(s.pattern).test(value)))) fail('string', path, 'Invalid string length, encoding or identifier');
  if (type === 'array') {
    if (value.length < (s.minItems ?? 0) || value.length > (s.maxItems ?? Infinity)) fail('size', path, 'Invalid array length');
    value.forEach((v, i) => check(v, s.items, `${path}[${i}]`));
  }
  if (type === 'object') {
    if (Object.keys(value).length > (s.maxProperties ?? Infinity)) fail('size', path, 'Too many fields');
    for (const k of s.required ?? []) if (!Object.hasOwn(value, k)) fail('required', `${path}.${k}`, 'Required field missing');
    for (const [k, v] of Object.entries(value)) {
      const field = Object.hasOwn(s.properties ?? {}, k) ? s.properties[k] : s.additionalProperties;
      if (!field || ['__proto__', 'constructor', 'prototype'].includes(k)) fail('unknown_field', `${path}.${k}`, 'Field is not in the contract');
      if (field !== true) check(v, field, `${path}.${k}`);
    }
  }
}
const equal = (a, b) => stableJSON(a) === stableJSON(b);
export function matchIdentity(a, b, keys = ['session_id', 'map_instance_id']) {
  for (const k of keys) if (a[k] !== b[k]) fail('identity_mismatch', k, 'Message belongs to another request/session/operation');
}
export function validate(name, value) {
  if (!Object.hasOwn(schemas, name)) fail('unknown_contract', name, 'Unknown contract name');
  if (Buffer.byteLength(JSON.stringify(value) ?? '') > 65536) fail('payload_too_large', name, 'Maximum 65536 UTF-8 bytes');
  if (value?.schema_version !== 2) fail('unsupported_schema_version', `${name}.schema_version`, 'Runtime v2 required; no implicit v1 conversion');
  check(value, schemas[name], name);
  if (name === 'hello' && (new Set(value.supported_actions).size !== 2)) fail('capability_mismatch', 'hello.supported_actions', 'This revision requires move_to and interact');
  if (name === 'observation') validateObservation(value);
  if (name === 'decision_input') {
    validate('observation', value.observation);
    matchIdentity(value, value.observation);
    if (value.observation_revision !== value.observation.observation_revision) fail('revision_mismatch', name, 'Input and observation revisions differ');
    if (value.observation.agent_context && value.initial_scene) fail('global_scene_leak', name, 'Per-agent observation must not include initial_scene');
  }
  return value;
}
function validateObservation(o) {
  if (!Number.isFinite(Date.parse(o.observed_at))) fail('invalid_time', 'observation.observed_at', 'Expected timestamp');
  if (o.coordinate_frame.kind === 'grid' && (!o.coordinate_frame.cell_size || o.coordinate_frame.cell_size.some(x => x <= 0))) fail('coordinate_frame', 'observation.coordinate_frame', 'Grid requires positive cell_size');
  const objects = new Map(o.known_objects.map(x => [x.id, x]));
  if (objects.size !== o.known_objects.length || new Set(o.available_actions.map(x => x.candidate_id)).size !== o.available_actions.length) fail('duplicate_id', 'observation', 'Duplicate object or candidate');
  if (!o.execution_idle && o.available_actions.length) fail('executor_busy', 'observation.available_actions', 'Busy executor cannot advertise new candidates');
  for (const c of o.available_actions) {
    const p = `observation.available_actions.${c.candidate_id}`;
    if (!c.depends_on.includes(c.target_id)) fail('missing_dependency', p, 'Target must be in depends_on');
    if ([c.target_id, ...c.depends_on].some(id => objects.get(id)?.visibility !== 'visible')) fail('undisclosed_target', p, 'Only currently visible objects can authorize actions');
    const cap = objects.get(c.target_id).capabilities;
    if (c.action === 'move_to' ? !cap.move_to : !['ai', 'both'].includes(cap.interaction_actor) || !cap.interactions.includes(c.arguments.interaction_id)) fail('capability_denied', p, 'Target does not allow this AI action');
  }
}
export function validateDecision(d, input) {
  validate('decision_input', input); validate('decision_response', d);
  matchIdentity(d, input, Object.keys(request));
  if (d.kind === 'ask') return null;
  return candidateFor(d, input.observation);
}
function candidateFor(d, o) {
  const c = o.available_actions.find(c => c.candidate_id === d.candidate_id);
  if (!c || !equal(d.action, { action: c.action, target_id: c.target_id, arguments: c.arguments })) fail('action_not_available', 'candidate_id', 'Choose an exact advertised candidate');
  return c;
}
export function validateCommand(command, fresh, now = Date.now()) {
  validate('execution_command', command); validate('observation', fresh); matchIdentity(command, fresh);
  if (command.observation_revision !== fresh.observation_revision) fail('stale_observation', 'observation_revision', 'Command must reference the rechecked observation');
  if (command.deadline_unix_ms <= now) fail('expired', 'deadline_unix_ms', 'Dispatch deadline elapsed');
  const c = candidateFor(command, fresh);
  if (c.guard_token !== command.guard_token) fail('guard_changed', 'guard_token', 'Execution conditions changed');
  return command;
}
export function revalidateDecision(decision, input, fresh) {
  const before = validateDecision(decision, input);
  if (!before) fail('question_not_action', 'kind', 'A question cannot execute');
  validate('observation', fresh); matchIdentity(fresh, input.observation);
  if (fresh.observation_revision < input.observation_revision) fail('stale_observation', 'observation_revision', 'Observation regressed');
  const after = candidateFor(decision, fresh);
  const project = (o, c) => ({ candidate: c, frame: o.coordinate_frame, objects: c.depends_on.map(id => {
    const { view_context: _view, ...conditions } = o.known_objects.find(x => x.id === id);
    return conditions;
  }) });
  if (!equal(project(input.observation, before), project(fresh, after))) fail('precondition_changed', 'candidate_id', 'Re-decide after relevant world/guard changes');
  return after;
}
// Offline receiver-side ledger. Do not use it as a physical execution or network service.
export class ExecutionAudit {
  constructor() { this.operations = new Map(); }
  accept(command, observation, now) {
    validate('execution_command', command);
    const old = this.operations.get(command.operation_id);
    if (old) {
      if (!equal(old.command, command)) fail('operation_conflict', 'operation_id', 'Same operation ID with different command');
      return { duplicate: true };
    }
    validateCommand(command, observation, now);
    if ([...this.operations.values()].some(o => !o.terminal)) fail('executor_busy', 'operation_id', 'Previous operation has no confirmed terminal event');
    this.operations.set(command.operation_id, { command: structuredClone(command), sequence: 0, terminal: false, cancelled: false });
    return { duplicate: false };
  }
  cancel(value) {
    validate('cancel', value);
    const op = this.operations.get(value.operation_id);
    if (!op) fail('unknown_operation', 'operation_id', 'No matching execution');
    matchIdentity(value, op.command, Object.keys(task).concat('operation_id'));
    if (op.terminal) fail('already_terminal', 'operation_id', 'Cannot cancel terminal operation');
    op.cancelled = true;
  }
  event(e) {
    validate('execution_event', e);
    const op = this.operations.get(e.operation_id);
    if (!op) fail('unknown_operation', 'operation_id', 'No matching command');
    matchIdentity(e, op.command, Object.keys(task).concat('operation_id'));
    if (op.terminal || e.sequence <= op.sequence) fail('event_order', 'sequence', 'Duplicate, reversed or post-terminal event');
    if ((!op.sequence && e.status !== 'accepted') || (op.sequence && e.status === 'accepted')) fail('event_transition', 'status', 'Expected accepted once before progress/terminal');
    const a = op.command.action, hold = a.arguments.interaction_id === 'hold';
    const terminal = ['completed', 'failed', 'cancelled'].includes(e.status);
    if ((terminal || e.phase === 'holding') && e.result?.confirmed !== true) fail('missing_evidence', 'result', 'Engine confirmation required');
    if (terminal && e.phase !== null) fail('event_phase', 'phase', 'Terminal phase must be null');
    if (e.status === 'accepted' && (e.phase !== null || e.result !== null || e.error !== null)) fail('event_phase', 'phase', 'accepted is receipt only');
    if (e.status === 'running' && !(a.action === 'move_to' ? ['moving'] : hold ? ['interacting', 'holding', 'releasing'] : ['interacting']).includes(e.phase)) fail('event_phase', 'phase', 'Phase incompatible with action');
    if (e.phase === 'holding' && (!hold || e.result?.contact_held !== true)) fail('missing_evidence', 'result.contact_held', 'Physical contact required');
    if (e.status === 'completed' && (hold || (a.action === 'move_to' ? e.result.arrived !== true : e.result.interaction_applied !== true))) fail('missing_evidence', 'result', 'Arrival/interaction proof required; hold ends through cancellation');
    if (e.status === 'cancelled' && (!op.cancelled || e.result.stopped !== true || (hold && e.result.released !== true))) fail('cancel_unconfirmed', 'result', 'Cancel request, stop and hold release confirmation required');
    if (e.status === 'failed' && (e.result.stopped !== true || (hold && e.result.released !== true))) fail('stop_unconfirmed', 'result', 'Terminal failure requires stop/release evidence; otherwise keep operation unresolved');
    if (e.status === 'failed' ? e.error === null : e.error !== null) fail('error_status', 'error', 'Only failed requires an error code');
    op.sequence = e.sequence; op.terminal = terminal;
    return e;
  }
}

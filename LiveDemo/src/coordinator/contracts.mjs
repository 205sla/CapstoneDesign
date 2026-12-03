// Provisional team contract v1. These schemas are also exported as JSON for teammates.
// The small validator below implements only the JSON Schema keywords used here.
export class ContractError extends Error {
  constructor(code, path = '') { super(code); this.code = code; this.path = path; }
}
export const fail = (code, path) => { throw new ContractError(code, path); };
const str = (maxLength = 200) => ({ type: 'string', minLength: 1, maxLength });
export const questionSchema = str(300);
const id = { ...str(100), pattern: '^[A-Za-z0-9_.:-]+$' };
const integer = (minimum = 0, maximum = Number.MAX_SAFE_INTEGER) => ({ type: 'integer', minimum, maximum });
const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const array = (items, maxItems = 100) => ({ type: 'array', items, maxItems });
const object = (properties, optional = []) => ({ type: 'object', properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)), additionalProperties: false });
const enumeration = (...values) => ({ enum: values });
const scalar = { anyOf: [str(300), { type: 'number' }, { type: 'boolean' }, { type: 'null' }] };
const state = { type: 'object', additionalProperties: scalar, maxProperties: 30 };
const point = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const identity = { schema_version: { const: 1 }, session_id: id, map_instance_id: id };
const taskIdentity = { ...identity, request_id: id, task_id: id, task_epoch: integer(1) };
const args = {
  move_to: object({}),
  // Puzzle Lab: one physical interaction, or verified entry (not passage-long hold).
  interact: object({}),
  ride_lift: object({destination:enumeration('lower','upper'),party:enumeration('solo','together')}),
  occupy_plate: object({}),
  hold_plate: { anyOf: [object({ until: { const: 'player_passed' }, exit_id: id }),
    object({ until: { const: 'cancelled' } })] },
  wait: object({ duration_ms: integer(1, 60000) }),
};
const actionShape = (name) => ({ action: { const: name }, target_id: name === 'wait' ? { type: 'null' } : id,
  arguments: args[name] });
export const actionSchema = { anyOf: Object.keys(args).map((name) => object(actionShape(name))) };
const candidateSchema = { anyOf: Object.keys(args).map((name) => object({ candidate_id: id,
  ...actionShape(name), guard_token: id, depends_on: array(id, 30) })) };
const utteranceSchema = object({ utterance_id: id, speaker: enumeration('user', 'assistant'), text: str(4000),
  task_id: nullable(id), source: enumeration('live_transcript', 'confirmed_text'),
  status: enumeration('fragment', 'confirmed'), start_ms: nullable({ type: 'number', minimum: 0 }), end_ms: nullable({ type: 'number', minimum: 0 }) });
export const pendingUserTurnsSchema = { ...array(object({ utterance_id: id, text: str(4000),
  start_ms: { type: 'number', minimum: 0 }, end_ms: { type: 'number', minimum: 0 } }), 8), minItems: 1 };
export function validatePendingUserTurns(turns, text, ids) {
  matches(turns, pendingUserTurnsSchema, 'pending_user_turns');
  if (turns.reduce((n, turn) => n + turn.text.length, 0) > 4000 ||
      new Set(turns.map(t => t.utterance_id)).size !== turns.length ||
      turns.some((t, i) => !ids.includes(t.utterance_id) || t.end_ms < t.start_ms ||
        (i > 0 && t.start_ms < turns[i - 1].end_ms)) || turns.at(-1).text.trim() !== text.trim()) fail('invalid_pending_user_turns');
}
const resultSchema = object({ confirmed: { const: true }, detail: str(400),
  arrived: { type: 'boolean' }, plate_held: { type: 'boolean' }, player_passed: { type: 'boolean' },
  held_until_passage: { type: 'boolean' }, interaction_applied: { type: 'boolean' },
  ai_boarded: {type:'boolean'}, ai_disembarked: {type:'boolean'}, pair_boarded: {type:'boolean'}, pair_at_stop: {type:'boolean'},
  observation_revision_floor: integer(), stopped: { type: 'boolean' }, released: { type: 'boolean' } },
  ['arrived', 'plate_held', 'player_passed', 'held_until_passage', 'interaction_applied', 'ai_boarded','ai_disembarked','pair_boarded','pair_at_stop','observation_revision_floor', 'stopped', 'released']);
const operationSummary = object({ operation_id: id, task_id: id, task_epoch: integer(1),
  status: str(40), action: actionSchema, result: nullable(resultSchema) });

// Kyungmin's exporter v2 is a static prior, NOT a v1 runtime observation.
// Preserve its authored IDs, graph edges, and XYZ objects without inventing live state.
const sceneId = str(200);
const sceneVector = object({ x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } });
const sceneEntity = object({ id: sceneId,
  role: enumeration('player', 'agent', 'pressure_plate', 'door', 'obstacle', 'goal', 'interactable'),
  position: sceneVector,
  rotation: object({ pitch: { type: 'number' }, yaw: { type: 'number' }, roll: { type: 'number' } }),
  affordances: array(str(100), 100),
  bounds: object({ origin: sceneVector, extent: sceneVector }),
}, ['bounds']);
export const initialSceneSchema = object({ schema_version: { const: 2 }, snapshot_type: { const: 'initial_only' },
  representation: { const: 'task_relevant_scene_subgraphs' }, generated_at_utc: str(40), map: sceneId,
  coordinate_system: { const: 'Unreal world coordinates, centimeters' }, player: nullable(sceneEntity),
  puzzles: array(object({ id: sceneId, entities: array(sceneEntity, 1000),
    relations: array(object({ subject: sceneId, predicate: str(100), object: sceneId }), 2000) }), 100),
  // A vocabulary advertised by the exporter; these are not executable candidates.
  available_actions: array(enumeration('move_to', 'follow_player', 'hold_position', 'hold_switch', 'interact', 'cancel_action', 'wait'), 7),
});
const initialSceneContext = object({ source_sha256: { ...str(64), pattern: '^[a-f0-9]{64}$' },
  omitted_relation_count: integer(), snapshot: initialSceneSchema });

export const schemas = {
  observation: object({ ...identity, observation_revision: integer(), observed_at: str(40),
    observer_id: id, map_id: id,
    coordinate_frame: object({ kind: enumeration('world', 'grid'), unit: str(30), origin: point,
      axes: object({ x: str(80), y: str(80), z: str(80) }), handedness: enumeration('left', 'right'),
      cell_size: point }, ['cell_size']),
    known_objects: array(object({ id, kind: str(60), label: str(100), position: point,
      visibility: enumeration('visible', 'remembered'), state,
      // Input-time reference for resolving a target, not its execution conditions.
      view_context: object({ player_distance_m: { type: 'number', minimum: 0 },
        player_right_m: { type: 'number' }, player_forward_m: { type: 'number' } }),
    }, ['view_context']), 200),
    available_actions: array(candidateSchema, 100),
    // Engine-owned gate: true only after it has verified there is no untracked operation.
    execution_idle: { type: 'boolean' },
    // Measured in the same world/cm observation. Never action state or guards.
    spatial_subjects: array(object({ id, role: enumeration('agent','player'), position: point,
      direction_origin: nullable(point), forward: nullable(point),
      heading_source: nullable(enumeration('pawn_forward','player_camera')), moving: {type:'boolean'} }), 8),
    // Engine-owned, per-Pawn knowledge. Absence preserves legacy map contracts.
    agent_context: object({ agent_id: id, observation_session: id, respawn_epoch: integer(), position_exchange_epoch: integer(),
      active_scope_ids: array(str(200), 100), experience_sequence: integer(),
      entity_samples_omitted: integer(), omitted_remembered_objects: integer(), omitted_experiences: integer(),
      recent_experiences: array(object({ event_id: id, type: enumeration('scope_changed', 'observation_gap',
        'entity_observed', 'entity_changed', 'entity_unobserved', 'action', 'action_result'),
        game_time_seconds: { type: 'number', minimum: 0 }, detail: str(2000) }), 16),
      related_episodes: array(object({ episode_id: id, trigger_sequence: integer(1), last_sequence: integer(1),
        game_time_seconds: { type: 'number', minimum: 0 }, scope_ids: array(str(200), 100), detail: str(10000) }), 3),
      omitted_episodes: integer(),
      past_lift_routes: array(object({id,label:str(100),scope:str(200),route:str(300)}),8),
      shared_object_session: {const:true},
    }, ['related_episodes', 'omitted_episodes', 'respawn_epoch','position_exchange_epoch','past_lift_routes','shared_object_session']),
  }, ['agent_context','spatial_subjects']),
  decision_response: { anyOf: [
    object({ ...taskIdentity, observation_revision: integer(), kind: { const: 'action' },
      candidate_id: id, action: actionSchema }),
    object({ ...taskIdentity, observation_revision: integer(), kind: { const: 'ask' }, question: questionSchema }),
    object({ ...taskIdentity, observation_revision: integer(), kind: enumeration('keep_current', 'replace', 'cancel') }),
  ] },
  execution_event: object({ ...identity, operation_id: id, task_id: id, task_epoch: integer(1),
    sequence: integer(1), status: enumeration('accepted', 'running', 'completed', 'failed', 'cancelled'),
    phase: nullable(enumeration('moving', 'holding', 'waiting_for_player', 'waiting','waiting_lift','boarding_lift','waiting_rider','riding_lift','leaving_lift')),
    result: nullable(resultSchema), error: nullable(id),
  }),
};
schemas.decision_input = object({ ...taskIdentity, observation_revision: integer(),
  user_request: object({ text: str(4000), utterance_ids: array(id, 50), source: enumeration('text', 'voice_confirmed', 'voice_delegated', 'voice_recovered', 'voice_transcribed') }),
  dialogue: array(utteranceSchema, 100),
  memory: array(object({ source: enumeration('user_request', 'engine_result'), task_id: id, text: str(4000) }), 100),
  observation: schemas.observation, current_execution: nullable(operationSummary),
  recent_results: array(operationSummary, 100),
  initial_scene: initialSceneContext,
  request_phase: enumeration('admission', 'selection'),
  // One unresolved coordinator question, consumed by the immediately next user request.
  // Up to eight pending turns total 4000 chars, plus seven joining newlines.
  clarification_context: object({ user_request: str(4007), question: questionSchema }),
  // Unsubmitted user turns only, chronological; no assistant text or old tasks.
  pending_user_turns: pendingUserTurnsSchema,
}, ['initial_scene', 'request_phase', 'clarification_context', 'pending_user_turns']);
schemas.execution_command = object({ ...taskIdentity, observation_revision: integer(), operation_id: id,
  candidate_id: id, action: actionSchema, guard_token: id, deadline_unix_ms: integer(1) });

function matches(value, schema, path) {
  if (schema.anyOf) {
    if (!schema.anyOf.some((branch) => { try { matches(value, branch, path); return true; } catch { return false; } })) fail('invalid_schema', path);
    return;
  }
  if ('const' in schema && value !== schema.const) fail('invalid_schema', path);
  if (schema.enum && !schema.enum.includes(value)) fail('invalid_schema', path);
  if (schema.type) {
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (schema.type === 'integer' ? !Number.isSafeInteger(value) : type !== schema.type) fail('invalid_schema', path);
  }
  if (typeof value === 'number' && (!Number.isFinite(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) fail('invalid_schema', path);
  if (typeof value === 'string') {
    // JSON Schema lengths count Unicode code points, not UTF-16 code units.
    const length = [...value].length;
    if (!value.isWellFormed() || value.includes('\0') || length < (schema.minLength ?? 0) ||
        length > (schema.maxLength ?? Infinity) || (schema.pattern && !new RegExp(schema.pattern).test(value))) fail('invalid_schema', path);
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) fail('invalid_schema', path);
    value.forEach((item, i) => matches(item, schema.items, `${path}[${i}]`));
  } else if (value && typeof value === 'object') {
    if (Object.keys(value).length > (schema.maxProperties ?? Infinity)) fail('invalid_schema', path);
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail('invalid_schema', `${path}.${key}`);
    for (const [key, item] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('invalid_schema', path);
      const field = Object.hasOwn(schema.properties ?? {}, key) ? schema.properties[key] : schema.additionalProperties;
      if (!field) fail('invalid_schema', `${path}.${key}`);
      if (field !== true) matches(item, field, `${path}.${key}`);
    }
  }
}
export function validate(name, value, maxBytes = 65536) {
  if (Buffer.byteLength(JSON.stringify(value) ?? '') > maxBytes) fail('payload_too_large');
  if (value?.schema_version !== 1) fail('unsupported_schema_version');
  matches(value, schemas[name], name);
  return value;
}
// Internal typed contracts share the same strict validator, without pretending
// that a cooperative-memory patch is a v1 engine execution command.
export function validateShape(schema, value, name = 'structured', maxBytes = 65536) {
  if (Buffer.byteLength(JSON.stringify(value) ?? '') > maxBytes) fail('payload_too_large');
  matches(value, schema, name); return value;
}
export function validateInitialScene(value, maxBytes = 1048576) {
  if (Buffer.byteLength(JSON.stringify(value) ?? '') > maxBytes) fail('initial_scene_too_large');
  if (value?.schema_version !== 2) fail('unsupported_initial_scene_version');
  matches(value, initialSceneSchema, 'initial_scene');
  if (!/Z$/.test(value.generated_at_utc) || !Number.isFinite(Date.parse(value.generated_at_utc))) fail('invalid_initial_scene_time');
  return value;
}
export function sameIdentity(value, context, keys = ['session_id', 'map_instance_id']) {
  if (keys.some((key) => value[key] !== context[key])) fail('identity_mismatch');
}
export function validateObservation(value, context, maxBytes) {
  validate('observation', value, maxBytes); sameIdentity(value, context);
  if (value.observer_id !== context.observer_id || !Number.isFinite(Date.parse(value.observed_at))) fail('invalid_observation');
  if (value.coordinate_frame.kind === 'grid' && (!value.coordinate_frame.cell_size || value.coordinate_frame.cell_size.some((n) => n <= 0))) fail('invalid_coordinate_frame');
  const objects = new Map(value.known_objects.map((item) => [item.id, item]));
  const subjectIds = new Set();
  for (const s of value.spatial_subjects ?? []) {
    const obj=objects.get(s.id);
    if(value.coordinate_frame.kind!=='world'||value.coordinate_frame.unit!=='cm'||subjectIds.has(s.id))fail('invalid_spatial_subject');
    subjectIds.add(s.id);
    if(s.role==='agent' ? s.id!==value.agent_context?.agent_id && !(obj?.kind==='agent'&&obj.visibility==='visible')
      : !(obj?.visibility==='visible'&&obj.state.role==='player'))fail('undisclosed_spatial_subject');
    if(s.forward===null ? s.direction_origin!==null||s.heading_source!==null
      : s.direction_origin===null||s.heading_source!==(s.role==='agent'?'pawn_forward':'player_camera')||
        Math.abs(Math.hypot(...s.forward)-1)>0.001||Math.abs(s.forward[2])>0.001)fail('invalid_spatial_heading');
  }
  if (objects.size !== value.known_objects.length || new Set(value.available_actions.map((a) => a.candidate_id)).size !== value.available_actions.length) fail('duplicate_object_or_candidate');
  for (const candidate of value.available_actions) {
    const references = [...candidate.depends_on, candidate.target_id, candidate.arguments.exit_id].filter(Boolean);
    if (references.some((ref) => objects.get(ref)?.visibility !== 'visible')) fail('undisclosed_action_target');
    if (candidate.target_id && !candidate.depends_on.includes(candidate.target_id)) fail('missing_action_dependency');
    if (candidate.arguments.exit_id && !candidate.depends_on.includes(candidate.arguments.exit_id)) fail('missing_action_dependency');
  }
  return value;
}
export const stableJSON = (value) => JSON.stringify(value, function (_key, item) {
  return item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item;
});
export function allowedCandidate(decision, observation) {
  const candidate = observation.available_actions.find((item) => item.candidate_id === decision.candidate_id);
  if (!candidate || stableJSON(decision.action) !== stableJSON({ action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments })) fail('action_not_available');
  return candidate;
}
export function liftDockIdentity(object) {
  return {id:object.id,label:object.label,kind:object.kind,visibility:object.visibility,
    route:object.state.lift_route,scope:object.state.last_seen_scope};
}
// v1 explicitly discloses only the current player's location across volumes.
// This is not permission to execute on remembered devices or other characters.
export function isPlayerLocationMove(observation, candidate) {
  const target = observation.known_objects.find(obj => obj.id === candidate.target_id);
  return observation.map_id === 'puzzle_lab' && candidate.action === 'move_to' &&
    target?.kind === 'character' && target.visibility === 'visible' && target.state?.role === 'player' &&
    target.state.observation_scope === 'player_location_exception' && ['snapshot_at_dispatch','recheck_on_arrival'].includes(target.state.movement_mode);
}
export function revalidateDecision(decision, before, after) {
  const old = allowedCandidate(decision, before), current = allowedCandidate(decision, after);
  if (after.observation_revision < before.observation_revision) fail('observation_regressed');
  // The chosen ID is bound to the model's input snapshot. Turning the camera
  // must neither retarget it nor invalidate an otherwise unchanged action.
  // Player-location moves sample coordinates at dispatch; identity/state/guards stay strict.
  const projection = (obs, candidate) => ({ candidate, frame: obs.coordinate_frame,
    objects: candidate.depends_on.map((id) => {
      const { view_context: _view, ...conditions } = obs.known_objects.find((obj) => obj.id === id);
      if (candidate.action === 'ride_lift' && id === candidate.target_id) return liftDockIdentity(conditions);
      if (id === candidate.target_id && isPlayerLocationMove(obs, candidate)) delete conditions.position;
      return conditions;
    }) });
  if (stableJSON(projection(before, old)) !== stableJSON(projection(after, current))) fail('execution_precondition_changed');
  return current;
}

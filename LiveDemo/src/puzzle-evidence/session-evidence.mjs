// Read-only, session-bound history projection. No newest-folder guessing or authored rule lookup.
import { open, realpath } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const entityId = /^entity-[a-f0-9]{32}$/i;
const property = /^(?:property\.|component\.[^.]+\.property\.)[\w]+$/u;
const actions = new Set(['Interact', 'Enter', 'Leave', 'AutoDeactivate', 'Reset', 'OccupantRemoved']);
const origins = new Set(['interaction', 'timer', 'test_reset', 'lifecycle']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const own = (o, k) => o && Object.hasOwn(o, k);
const failure = (code) => Object.assign(new Error(code), { code });
function scalar(value) {
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (typeof value !== 'string' || value.length > 80) return undefined;
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))) return Number(value);
  return undefined; // Do not forward arbitrary text, instructions, object references, or dialogue.
}
// The engine already selected these from this Pawn's witness memory. Do not
// resolve their old entity IDs against live/global files or turn them into rules.
function relatedEpisodes(context) {
  if (!own(context, 'related_episodes') && !own(context, 'omitted_episodes')) return [];
  const list = context.related_episodes;
  if (!Array.isArray(list) || list.length > 3 || !Number.isSafeInteger(context.omitted_episodes) || context.omitted_episodes < 0) {
    throw failure('invalid_agent_episode');
  }
  const ids = new Set();
  return list.map((episode) => {
    if (!episode || !Number.isSafeInteger(episode.trigger_sequence) || episode.trigger_sequence < 1 ||
        episode.episode_id !== `experience:${episode.trigger_sequence}` || ids.has(episode.episode_id) ||
        !Number.isSafeInteger(episode.last_sequence) || episode.last_sequence < episode.trigger_sequence ||
        episode.last_sequence > context.experience_sequence || !Number.isFinite(episode.game_time_seconds) || episode.game_time_seconds < 0 ||
        !Array.isArray(episode.scope_ids) || episode.scope_ids.length > 100 ||
        episode.scope_ids.some((id) => typeof id !== 'string' || !id.length || id.length > 200) ||
        typeof episode.detail !== 'string' || episode.detail.length > 10000) throw failure('invalid_agent_episode');
    let detail;
    try { detail = JSON.parse(episode.detail); } catch { throw failure('invalid_agent_episode'); }
    if (!detail || detail.episode_id !== episode.episode_id || detail.trigger_sequence !== episode.trigger_sequence ||
        detail.last_sequence !== episode.last_sequence || detail.game_time_seconds !== episode.game_time_seconds ||
        JSON.stringify(detail.scope_ids) !== JSON.stringify(episode.scope_ids) ||
        detail.semantics !== 'witnessed_action_window_not_causal_proof' ||
        !Array.isArray(detail.observed_before) || detail.observed_before.length > 8 ||
        !Array.isArray(detail.changes) || detail.changes.length > 8 ||
        !entityId.test(detail.action?.entity_id ?? '') || detail.action?.origin !== 'interaction' ||
        !actions.has(detail.action?.action) || detail.window_seconds !== 5 ||
        !['pending', 'next_action', 'window_elapsed', 'scope_changed', 'observation_gap', 'recording_stopped'].includes(detail.closed_by)) {
      throw failure('invalid_agent_episode');
    }
    for (const change of detail.changes) {
      const first = Number(/^experience:(\d+)$/.exec(change?.first_event_id ?? '')?.[1]);
      const last = Number(/^experience:(\d+)$/.exec(change?.last_event_id ?? '')?.[1]);
      if (!entityId.test(change?.entity_id ?? '') || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) ||
          first <= episode.trigger_sequence || last < first || last > episode.last_sequence) throw failure('invalid_agent_episode');
    }
    ids.add(episode.episode_id);
    return { ...episode, detail };
  });
}
async function containedFile(root, ...parts) {
  const base = await realpath(root), file = await realpath(join(base, ...parts));
  const rel = relative(base, file);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) throw failure('evidence_path_outside_root');
  return file;
}
async function boundedRead(file, limit, tail = false) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw failure('evidence_not_regular_file');
    if (!tail && info.size > limit) throw failure('evidence_snapshot_too_large');
    const start = tail ? Math.max(0, info.size - limit) : 0;
    const buffer = Buffer.alloc(Math.min(info.size, limit));
    let count = 0;
    while (count < buffer.length) {
      const { bytesRead } = await handle.read(buffer, count, buffer.length - count, start + count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== buffer.length || (await handle.stat()).size < info.size) throw failure('evidence_file_changed_during_read');
    return { bytes: buffer, start, fileBytes: info.size };
  } finally { await handle.close(); }
}

export class SessionEvidenceReader {
  constructor({ sessionsRoot, maxReadBytes = 2 * 1024 * 1024, maxEvents = 48, maxEvidenceBytes = 20000 } = {}) {
    if (typeof sessionsRoot !== 'string' || !sessionsRoot) throw new Error('sessions_root_required');
    if (![maxReadBytes, maxEvents, maxEvidenceBytes].every((v) => Number.isSafeInteger(v) && v > 0) || maxEvidenceBytes < 2048) {
      throw new Error('invalid_evidence_limits');
    }
    Object.assign(this, { sessionsRoot, maxReadBytes, maxEvents, maxEvidenceBytes });
  }
  async read(input) {
    const result = { schema_version: 1, status: 'unavailable', semantics: 'historical_observations_not_causal_proof',
      source_session_id: null, level_id: null, events: [],
      legacy_causal_graph: 'not_imported_no_matching_session_or_entity_identity',
      coverage: { bounded_tail: true, full_history: false, current_visible_entities_only: true,
        supported_boolean_numeric_properties_only: true, causal_attribution: 'unassigned' } };
    const known = input?.observation?.known_objects ?? [];
    // The per-agent engine projection is the authority. Never read the global journal
    // in this mode: matching IDs alone do not prove this Pawn witnessed an event.
    if (own(input?.observation, 'agent_context')) {
      const context = input.observation.agent_context;
      if (input.observation.map_id !== 'puzzle_lab' || !context || !uuid.test(context.observation_session ?? '') ||
          !entityId.test(context.agent_id ?? '') || !Array.isArray(context.recent_experiences) ||
          context.recent_experiences.length > 16 || !Number.isSafeInteger(context.experience_sequence) ||
          known.some(o => !o.state || (Object.hasOwn(o.state,'observation_session')
            ? o.state.observation_session !== context.observation_session : context.shared_object_session !== true))) {
        result.reason = 'invalid_agent_context'; return result;
      }
      const events = [];
      let last = 0;
      const types = new Set(['scope_changed', 'observation_gap', 'entity_observed', 'entity_changed', 'entity_unobserved', 'action', 'action_result']);
      for (const event of context.recent_experiences) {
        const sequence = /^experience:(\d+)$/.exec(event.event_id ?? '')?.[1];
        if (!sequence || Number(sequence) <= last || Number(sequence) > context.experience_sequence ||
            !types.has(event.type) || !Number.isFinite(event.game_time_seconds) || event.game_time_seconds < 0 ||
            typeof event.detail !== 'string' || event.detail.length > 2000) {
          result.reason = 'invalid_agent_experience'; return result;
        }
        let detail;
        try { detail = JSON.parse(event.detail); } catch { result.reason = 'invalid_agent_experience'; return result; }
        if (!detail || typeof detail !== 'object' || Array.isArray(detail)) { result.reason = 'invalid_agent_experience'; return result; }
        events.push({ ...event, detail }); last = Number(sequence);
      }
      let episodes;
      try { episodes = relatedEpisodes(context); }
      catch { result.reason = 'invalid_agent_episode'; return result; }
      result.status = 'available'; result.source_session_id = context.observation_session; result.events = events;
      result.related_episodes = episodes;
      result.provenance = { source: 'engine_agent_view', agent_id: context.agent_id,
        experience_sequence: context.experience_sequence };
      Object.assign(result.coverage, { current_visible_entities_only: false, witnessed_by_agent_only: true,
        supported_boolean_numeric_properties_only: false, omitted_experiences: context.omitted_experiences,
        entity_samples_omitted: context.entity_samples_omitted, omitted_remembered_objects: context.omitted_remembered_objects,
        older_projected_events_omitted: 0, omitted_episodes: context.omitted_episodes ?? 0,
        projected_episodes_omitted: 0 });
      while (result.events.length && Buffer.byteLength(JSON.stringify(result)) > this.maxEvidenceBytes) {
        result.events.shift(); result.coverage.older_projected_events_omitted++;
      }
      while (result.related_episodes.length && Buffer.byteLength(JSON.stringify(result)) > this.maxEvidenceBytes) {
        result.related_episodes.pop(); result.coverage.projected_episodes_omitted++;
      }
      return result;
    }
    const sessions = new Set(known.map((o) => o.state?.observation_session));
    if (input?.observation?.map_id !== 'puzzle_lab' || sessions.size !== 1 || !uuid.test([...sessions][0] ?? '')) {
      result.reason = 'missing_or_ambiguous_observation_session'; return result;
    }
    const session = [...sessions][0]; result.source_session_id = session;
    const visible = new Set(known.filter((o) => o.visibility === 'visible' && entityId.test(o.id)).map((o) => o.id));
    try {
      const currentPath = await containedFile(this.sessionsRoot, session, 'CurrentState.json');
      const current = await boundedRead(currentPath, this.maxReadBytes);
      const state = JSON.parse(current.bytes.toString('utf8'));
      if (state.schema_version !== 2 || state.session_id !== session || !state.recording || state.sample_valid !== true ||
          typeof state.level_id !== 'string' || !state.level_id.startsWith('/Game/') ||
          !Number.isSafeInteger(state.state_revision) || !Number.isFinite(state.game_time_seconds) ||
          [...visible].some((id) => !own(state.entities, id))) throw failure('evidence_snapshot_mismatch');
      if (state.io_error || state.validation_error) throw failure('evidence_recording_error');
      const logPath = await containedFile(this.sessionsRoot, session, 'Observations.jsonl');
      const log = await boundedRead(logPath, this.maxReadBytes, true);
      let bytes = log.bytes;
      if (log.start > 0) { const newline = bytes.indexOf(10); bytes = newline < 0 ? Buffer.alloc(0) : bytes.subarray(newline + 1); }
      // The writer may currently be appending the final line; never parse half an event.
      const end = bytes.lastIndexOf(10);
      result.coverage.incomplete_final_line = end < bytes.length - 1;
      bytes = end < 0 ? Buffer.alloc(0) : bytes.subarray(0, end + 1);
      const lines = bytes.toString('utf8').split('\n').filter(Boolean);
      let malformed = 0, excluded = 0, projected = 0, lastSequence = 0;
      const events = [];
      for (const line of lines) {
        let event; try { event = JSON.parse(line); } catch { malformed++; continue; }
        const sequence = typeof event.event_id === 'string' && event.event_id.startsWith(`${session}:`)
          ? Number(event.event_id.slice(session.length + 1)) : NaN;
        if (event.schema_version !== 2 || event.session_id !== session || event.level_id !== state.level_id ||
            !Number.isSafeInteger(sequence) || sequence <= lastSequence ||
            !Number.isSafeInteger(event.state_revision) || event.state_revision > state.state_revision ||
            !Number.isFinite(event.game_time_seconds) || event.game_time_seconds < 0 || event.game_time_seconds > state.game_time_seconds) {
          excluded++; continue;
        }
        lastSequence = sequence;
        const base = { event_id: event.event_id, type: event.type, game_time_seconds: event.game_time_seconds,
          state_revision: event.state_revision };
        if (event.type === 'action' && visible.has(event.source_key) && actions.has(event.action) && origins.has(event.origin)) {
          events.push({ ...base, source_id: event.source_key, action: event.action, origin: event.origin,
            instigator_id: visible.has(event.instigator_id) ? event.instigator_id : null,
            provenance: 'runtime_notification_not_inferred' });
        } else if (event.type === 'state_delta' && Array.isArray(event.changes)) {
          const changes = [];
          for (const change of event.changes) {
            if (!visible.has(change.key) || typeof change.property !== 'string' || change.property.length > 160 || !property.test(change.property)) continue;
            const before = scalar(change.before), after = scalar(change.after);
            if (before === undefined || after === undefined) continue;
            changes.push({ entity_id: change.key, property: change.property, before, after });
          }
          if (changes.length) events.push({ ...base, after_observation_gap: event.after_observation_gap === true,
            attribution: 'unassigned', changes: changes.slice(0, 24), omitted_change_count: Math.max(0, changes.length - 24) });
        } else if (['validation_error', 'session_ended'].includes(event.type)) {
          // Preserve gap markers without forwarding arbitrary error strings from the source file.
          events.push(base);
        }
        while (events.length > this.maxEvents) { events.shift(); projected++; }
      }
      result.status = 'available'; result.level_id = state.level_id; result.events = events;
      result.provenance = { current_state_sha256: sha256(current.bytes), log_read_sha256: sha256(log.bytes),
        log_start_byte: log.start, log_end_byte_exclusive: log.start + log.bytes.length,
        snapshot_state_revision: state.state_revision, snapshot_game_time_seconds: state.game_time_seconds };
      Object.assign(result.coverage, { file_prefix_omitted: log.start > 0, malformed_lines: malformed,
        excluded_lines: excluded, older_projected_events_omitted: projected, input_line_count: lines.length });
      while (result.events.length && Buffer.byteLength(JSON.stringify(result)) > this.maxEvidenceBytes) {
        result.events.shift(); result.coverage.older_projected_events_omitted++;
      }
      return result;
    } catch (error) {
      // History failure is visible, not silently replaced with another level/session's file.
      result.reason = ['ENOENT', 'EACCES', 'EPERM'].includes(error.code) ? 'evidence_file_unavailable'
        : error instanceof SyntaxError ? 'evidence_json_incomplete_or_invalid' : error.code ?? 'evidence_read_failed';
      return result;
    }
  }
}

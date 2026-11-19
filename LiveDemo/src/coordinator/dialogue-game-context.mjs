import { validateObservation, fail, stableJSON } from './contracts.mjs';
import { diagnosticCode } from '../diagnostics.mjs';
import { spatialFacts } from './spatial-context.mjs';
import { dialogueContextLayers, contextChunks, spatialChunks } from './dialogue-context-layers.mjs';
import { cooperationTargets, witnessedInteraction, DiscoveryCursor, liftRoutes } from './companion-context.mjs';
import { DialogueSpatialContext } from './dialogue-spatial-context.mjs';

// Keep executable guards and engine plumbing out of conversational facts.
const internalState = new Set(['approach_position_cm', 'acceptance_radius_cm', 'require_overlap',
  'command_target_enabled', 'command_role', 'passage_source', 'blueprint_ai_state', 'observation_session', 'omitted_state_fields']);
const labStateNames = { 'property.bDoorOpen': 'door_open', 'property.bPermanentlyUnlocked': 'permanently_unlocked', 'property.bAIOnPlate': 'ai_on_plate',
  'property.bPlayerOnPlate': 'player_on_plate', 'component.Condition.property.bIsSatisfied': 'condition_satisfied',
  'property.bMoving': 'moving', 'property.bAtStart': 'at_start', 'property.bAtEnd': 'at_end',
  'property.bBlocked': 'blocked', 'property.bEffectActive': 'effect_active', 'property.bHazardRunning': 'hazard_running' };
function publicState(state, lab) {
  return Object.fromEntries(Object.entries(state).filter(([key, value]) => !internalState.has(key) &&
    (!lab || key in labStateNames || (key === 'observation_scope' && value === 'player_location_exception') ||
      !/^(?:component\.|property\.|observation_scope$)/.test(key)))
    .map(([key, value]) => [labStateNames[key] && lab ? labStateNames[key] : key,
      lab && /^(?:True|False)$/.test(String(value)) ? value === 'True' :
        typeof value === 'number' && key.endsWith('_m') ? rounded(value) : value]));
}
const rounded = (value) => Number(value.toFixed(1));
const ordered = (values) => values.sort((a, b) => a.id.localeCompare(b.id));

export function dialogueGameFacts(observation, initialScene = null) {
  const known = new Set(observation.known_objects.map((object) => object.id));
  const lab = observation.map_id === 'puzzle_lab';
  // Labels are readable, stable session aliases only when unique. Exact runtime
  // IDs and the full observation remain untouched at the action-AI boundary.
  // A rename/visibility change that changes aliases forces a full snapshot.
  const counts = new Map();
  for (const object of observation.known_objects) counts.set(object.label, (counts.get(object.label) ?? 0) + 1);
  const aliases = new Map(observation.known_objects.map(object => [object.id,
    lab && counts.get(object.label) === 1 && !known.has(object.label) && /^BP_[A-Za-z0-9_]+$/.test(object.label) ? object.label : object.id]));
  const alias = id => aliases.get(id) ?? id;
  return {
    map: observation.map_id,
    coordinate_frame: observation.coordinate_frame,
    execution_idle: observation.execution_idle,
    // Delivery already owns revision/time. Repeating them inside facts would
    // force a new spatial delta on every unchanged observation heartbeat.
    ...(observation.spatial_subjects ? {spatial:spatialFacts(observation,alias,{includeSample:false})} : {}),
    ...(observation.agent_context ? {participants:{
      assistant:known.has(observation.agent_context.agent_id)?alias(observation.agent_context.agent_id):null,
      human_players:observation.known_objects.filter(o=>o.state.role==='player').map(o=>alias(o.id))}} : {}),
    ...(lab ? { observation_source: observation.known_objects.some(o => o.state.observation_scope === 'player_location_exception')
      ? 'filter_volumes_with_player_location_exception' : 'filter_volumes_not_camera' } : {}),
    objects: ordered(observation.known_objects.map((object) => ({
      id: alias(object.id), label: object.label,
      kind: object.state?.kind && object.state.kind !== 'unknown' ? object.state.kind :
        lab ? publicLabKind(object.label, object.kind) : object.kind, visibility: object.visibility,
      position: object.position.map(rounded),
      state: publicState(object.state, lab),
      ...(object.view_context ? { view_context: Object.fromEntries(Object.entries(object.view_context)
        .map(([key, value]) => [key, rounded(value)])) } : {}),
    }))),
    // Only relationships between already-disclosed objects. Static export data
    // must never introduce a hidden object or masquerade as a current state.
    // Per-agent discovery forbids authored relationships, even between public
    // endpoints or when a legacy observation already populated the cache.
    initial_relations: initialScene && !observation.agent_context ? initialScene.snapshot.puzzles.flatMap((puzzle) => puzzle.relations)
      .filter((edge) => known.has(edge.subject) && known.has(edge.object))
      .map(edge => ({ ...edge, subject: alias(edge.subject), object: alias(edge.object) })) : [],
    available_actions: observation.available_actions.map(({ action, target_id, arguments: args }) =>
      ({ action, target_id: alias(target_id), arguments: args })).sort((a, b) => stableJSON(a).localeCompare(stableJSON(b))),
  };
}

// Authored class vocabulary for display only; a lever's coordinates cannot be
// interpreted as a button's merely because both are generic interactors.
// A partial catalogue is for speech only. Never pass its subset into the
// action model, the condition catalogue or engine candidate validation.
export function cooperativeDialogueLayers(observation, initialScene, focus, recall, previousIds = new Set()) {
  const objects = observation.known_objects;
  const routes = liftRoutes(observation);
  const history = recall && witnessedInteraction(observation, focus);
  function project(selected) {
    let view = observation;
    if (selected.length !== objects.length) {
      const ids = new Set(selected.map(obj => obj.id));
      view = {...observation, known_objects:selected,
        available_actions:observation.available_actions.filter(a =>
          [a.target_id, a.arguments?.exit_id, ...(a.depends_on ?? [])].every(id => !id || ids.has(id)))};
    }
    const facts = dialogueGameFacts(view, initialScene);
    if (history) facts.witnessed_history = history;
    if (routes.length) facts.lift_routes = routes;
    if (view !== observation) facts.omitted_objects = objects.length - selected.length;
    return dialogueContextLayers(facts, view, {relativeOnly:true,stationaryRoutes:true});
  }
  const complete = project(objects);
  function fits(layers) {
    return Buffer.byteLength(JSON.stringify(layers.state)) <= 7500 && spatialChunks(layers.spatial, 360).length <= 5;
  }
  if (fits(complete)) return {layers:complete, ids:new Set()};
  const required = new Set(focus);
  for (const candidate of observation.available_actions) if (candidate.action==='ride_lift') required.add(candidate.target_id);
  for (const subject of observation.spatial_subjects ?? []) required.add(subject.id);
  const mandatory = objects.filter(o => required.has(o.id) || o.state.role === 'player');
  const others = objects.filter(o => !mandatory.includes(o));
  const agent = observation.spatial_subjects?.find(s => s.role === 'agent');
  const distanceBand = o => agent ? Math.floor(Math.hypot(...o.position.map((v,i) => v - agent.position[i])) / 500) : 0;
  others.sort((a,b) => Number(b.visibility === 'visible') - Number(a.visibility === 'visible') ||
    distanceBand(a) - distanceBand(b) || Number(previousIds.has(b.id)) - Number(previousIds.has(a.id)) || a.id.localeCompare(b.id));
  // Reserve room for labels and changes in relative bearings without churning
  // the catalogue at each camera turn. If mandatory facts alone exceed the
  // budget, the original per-channel unavailable handling remains authoritative.
  let count = Math.min(others.length, Math.max(0, 12 - mandatory.length));
  while (true) {
    const selected = [...mandatory, ...others.slice(0,count)];
    const layers = project(selected);
    if (fits(layers) || count === 0) return {layers, ids:new Set(selected.map(o => o.id))};
    count--;
  }
}

export function publicLabKind(label, fallback) {
  return /^BP_LabLever(?:_|\d|$)/.test(label) ? 'lever' : /^BP_LabButton(?:_|\d|$)/.test(label) ? 'button' :
    /^BP_LabPlate(?:_|\d|$)/.test(label) ? 'plate' : fallback;
}

// Deltas replace whole changed fields (not a recursive merge).
// Structural changes use a full snapshot so omitted objects/fields disappear.
export function dialogueGameDelta(previous, current) {
  if (!previous || previous.map !== current.map || previous.scope !== current.scope ||
      stableJSON(previous.coordinate_frame) !== stableJSON(current.coordinate_frame) ||
      stableJSON(previous.objects.map(o => o.id)) !== stableJSON(current.objects.map(o => o.id))) return null;
  const delta = {};
  if(Object.keys(previous).some(key=>!(key in current)))return null;
  for (const key of Object.keys(current).filter(key => key !== 'objects')) {
    if (stableJSON(previous[key]) !== stableJSON(current[key])) delta[key] = current[key];
  }
  const objects = [];
  for (let index = 0; index < current.objects.length; index++) {
    const before = previous.objects[index], after = current.objects[index];
    if (Object.keys(before).some(key => !(key in after))) return null;
    const change = { id: after.id };
    for (const key of Object.keys(after)) {
      if (stableJSON(before[key]) !== stableJSON(after[key])) change[key] = after[key];
    }
    if (Object.keys(change).length > 1) objects.push(change);
  }
  if (objects.length) delta.objects = objects;
  return delta;
}

/** Read-only Live context. Never submits a task, calls a model, or updates the
 * action coordinator's revision/guard state. Starts only on a ready Live transport. */
export class DialogueGameContext {
  constructor({ coordinator, config, append, capacity, diagnose, onChange, onDiscovery, canRefresh = () => true, canPublishSpatial = () => true }) {
    Object.assign(this, { coordinator, config, append, capacity, diagnose, onChange, onDiscovery, canRefresh });
    this.discovery = new DiscoveryCursor();
    this.controller = new AbortController(); this.sequence = 0; this.scopeSequence = 0; this.status = 'idle';
    this.intervalMs = Math.min(2000, Math.max(10, Math.floor(config.observationMaxAgeMs / 2)));
    this.spatial = new DialogueSpatialContext({config, append, capacity:()=>this.capacity(), diagnose, onChange,
      prepare:()=>this.refresh(false),
      isScopeValid:scope=>!!this.fingerprint && this.committedScope===scope &&
        Date.now()-Date.parse(this.observedAt)<=this.config.observationMaxAgeMs,
      canPublish:scope=>!this.stopped && !this.coordinator.closed && !this.publishing && this.canRefresh() &&
        canPublishSpatial() && this.status==='accepted' && this.fingerprint===this.latest?.fingerprint && this.committedScope===scope});
  }
  snapshot() { return { status: this.status, scope:this.committedScope ?? null, map_id: this.mapId ?? null,
    observation_revision: this.revision ?? null, observed_at: this.observedAt ?? null,
    error: this.error ?? null, invalidation_accepted: !!this.invalidationAccepted, spatial:this.spatial.snapshot() }; }
  get reading() { return !!(this.sampling || this.publishing || this.spatial.publishing); }
  change(status, error = null) { this.status = status; this.error = error; this.onChange(); }
  start() {
    if (this.started || this.stopped) return;
    this.started = true;
    this.unsubscribe = this.coordinator.observationProvider.subscribe?.((event) => {
      if (event.type === 'disconnected' || (event.map_instance_id && event.map_instance_id !== this.coordinator.context.map_instance_id)) {
        this.generation = (this.generation ?? 0) + 1;
        this.latest = null;
        this.discovery = new DiscoveryCursor();
        this.fingerprint = null;
        void this.unavailable('observation_disconnected');
      }
    });
    this.timer = setInterval(() => { void this.refresh(); }, this.intervalMs);
    this.timer.unref?.();
    void this.refresh();
  }
  onUserSpeech() {
    if (this.started && Date.now() - (this.lastReadAt ?? 0) >= 500) void this.refresh();
  }
  async unavailable(code, version = this.deliveryVersion ?? 0) {
    if (this.stopped || version !== (this.deliveryVersion ?? 0)) return;
    this.spatial.reset(code);
    this.publication = null;
    this.fingerprint = null;
    this.change('unavailable', code);
    // Local failure and model-side invalidation delivery are separate facts.
    // Only ACK permits deduplication; negative ACK/send failure/timeout retries.
    if (this.invalidationAccepted || this.invalidating || this.retryTimer) return;
    this.invalidating = true;
    this.diagnose('game_context.unavailable', { code });
    let accepted=false;
    try { accepted = await this.append('[game_context unavailable] 현재 맵 관측을 확인할 수 없습니다. 이전 관측을 현재 상태로 단정하지 마세요.', true); }
    catch { /* An adapter rejection is an unconfirmed invalidation, retried below. */ }
    if (this.stopped || version !== (this.deliveryVersion ?? 0)) return;
    this.invalidating = false;
    this.invalidationAccepted = accepted;
    this.onChange();
    if (!accepted) {
      const delay = Math.min(2000, this.intervalMs * 2 ** Math.min(this.retryCount ?? 0, 4));
      this.retryCount = (this.retryCount ?? 0) + 1;
      this.retryTimer = setTimeout(() => {
        if (this.stopped || version !== (this.deliveryVersion ?? 0)) return;
        this.retryTimer = null; void this.unavailable(this.error ?? code, version);
      }, delay);
      this.retryTimer.unref?.();
    }
  }
  async refresh(publish=true) {
    if (!this.started || this.stopped) return;
    // Engine reads have their own clock. A slow provider ACK or a speech window
    // must not make a healthy, unchanged world appear disconnected/stale.
    if (this.sampling) { this.refreshPending = true; return; }
    this.refreshPending = false;
    this.sampling = true; this.lastReadAt = Date.now();
    let generation = this.generation ?? 0;
    const coordinator = this.coordinator;
    const active = () => !this.stopped && !coordinator.closed && generation === (this.generation ?? 0);
    try {
      const observation = await coordinator.bounded('observation', (signal) =>
        coordinator.observationProvider.getObservation(coordinator.context, { signal }),
      this.config.observationTimeoutMs, this.controller.signal);
      if (!active()) return;
      validateObservation(observation, coordinator.context, this.config.maxObservationBytes);
      const assertFresh = () => {
        const age = Date.now() - Date.parse(observation.observed_at);
        if (age > this.config.observationMaxAgeMs || age < -1000) fail('observation_stale');
      };
      assertFresh();
      if (this.sampleRevision !== undefined && observation.observation_revision < this.sampleRevision) fail('observation_regressed');
      if (coordinator.initialSceneProvider && !observation.agent_context && !this.initialScene) {
        try {
          this.initialScene = await coordinator.bounded('initial_scene', (signal) =>
            coordinator.initialSceneProvider.getInitialScene(coordinator.context, observation, { signal }),
          this.config.observationTimeoutMs, this.controller.signal);
        } catch (error) {
          // An optional prior cannot hide a valid current observation.
          this.diagnose('game_context.prior_unavailable', { code: diagnosticCode(error) });
        }
      }
      if (!active()) return;
      let layers, discovery;
      if (this.config.cooperativePlay && observation.agent_context && observation.map_id === 'puzzle_lab') {
        const projection = cooperativeDialogueLayers(observation, this.initialScene, cooperationTargets(coordinator),
          this.config.companionRecall, this.selectedIds);
        layers = projection.layers;
        this.selectedIds = projection.ids;
        if (this.config.companionInitiative) discovery = this.discovery.sample(observation, layers.state.witnessed_history);
      } else {
        layers = dialogueContextLayers(dialogueGameFacts(observation, this.initialScene), observation, {relativeOnly:true});
      }
      const facts = layers.state;
      if (this.latest && this.latest.facts.scope !== facts.scope) {
        // A different dictionary/disclosure boundary must fence late complete
        // ACKs immediately, even during a speech window that defers new data.
        this.generation = generation = generation + 1;
        void this.unavailable('observation_scope_changed');
      }
      const fingerprint = stableJSON(facts);
      this.sampleRevision = observation.observation_revision;
      this.latest = { facts, spatialFacts:layers.spatial, discovery, fingerprint, generation, map_id: observation.map_id,
        observed_at: observation.observed_at, observation_revision: observation.observation_revision };
      this.offerSpatial();
      // Only an identical, validated local observation can renew the facts
      // currently published (or whose complete ACK is pending). An ACK itself
      // never extends validity; changed/removed facts do not renew an old map.
      if (this.publication?.fingerprint === fingerprint) this.renew(this.latest);
      if (this.fingerprint === fingerprint) {
        this.observedAt = observation.observed_at; this.revision = observation.observation_revision;
        // A capacity-deferred change may revert before it is sent. The already
        // published facts are current again; do not leave the UI in deferred.
        if (!this.publishing && this.status !== 'accepted') this.change('accepted');
        this.diagnose('game_context.revalidated', { observed_at: this.observedAt, observation_revision: this.revision });
      }
    } catch (error) {
      if (active()) {
        this.generation = generation + 1; this.latest = null;
        void this.unavailable(diagnosticCode(error));
      }
      return;
    } finally {
      this.sampling = false;
      if (this.refreshPending && !this.stopped) {
        this.refreshPending = false;
        queueMicrotask(() => { void this.refresh(); });
      }
    }
    if (active()) {
      if(publish)return this.publish();
      // A pre-publication sample can also discover a state/scope change.
      // Let its owner publish it without waiting recursively on spatial ACKs.
      queueMicrotask(()=>{void this.publish();});
    }
  }
  renew(sample) {
    const version = this.deliveryVersion;
    clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => { void this.unavailable('observation_stale', version); },
      Math.max(1, Date.parse(sample.observed_at) + this.config.observationMaxAgeMs - Date.now()));
    this.expiryTimer.unref?.();
  }
  offerSpatial() {
    // Catalog hashes are local equality proofs. The model sees an explicit,
    // monotonic scope number, replaced on every full publication/recovery.
    if(this.fingerprint && this.latest && this.committedFacts?.scope===this.latest.facts.scope)
      this.spatial.offer({...this.latest,facts:{...this.latest.spatialFacts,scope:this.committedScope}});
  }
  async publish() {
    if (this.stopped || this.publishing || !this.latest || !this.canRefresh()) return;
    const sample = this.latest, { facts, fingerprint, generation } = sample;
    if (fingerprint === this.fingerprint) return this.spatial.publish(); // No spoken heartbeat.
    const active = () => !this.stopped && !this.coordinator.closed && generation === (this.generation ?? 0);
    const currentProof = () => this.latest?.fingerprint === fingerprint && this.latest.generation === generation ? this.latest : sample;
    const assertFresh = () => {
      const age = Date.now() - Date.parse(currentProof().observed_at);
      if (age > this.config.observationMaxAgeMs || age < -1000) fail('observation_stale');
    };
    this.publishing = true;
    try {
      assertFresh();
      const sequence = ++this.sequence;
      const baseFingerprint = this.fingerprint;
      const delta = baseFingerprint ? dialogueGameDelta(this.committedFacts, facts) : null;
      const scope = delta ? this.committedScope : ++this.scopeSequence;
      // Freshness is enforced locally. ISO timestamps/revision counters are
      // transport metadata, not conversational facts; Live has echoed their
      // fragments into input transcripts during real concurrent audio tests.
      const payload = delta ? { base: this.committedSequence, changes: delta } : {...facts,scope};
      const parts = contextChunks(JSON.stringify(payload));
      const inline = !!delta && parts.length === 1;
      if (parts.length > 24) fail('dialogue_map_context_too_large');
      if (this.capacity() < (inline ? 1 : parts.length + 1)) {
        if (!this.observedAt || Date.now() - Date.parse(this.observedAt) >= this.config.observationMaxAgeMs)
          await this.unavailable('dialogue_append_capacity');
        else this.change('deferred', 'dialogue_append_capacity');
        return;
      }
      this.change('sending');
      // Commit only after every fragment was acknowledged. A failed fragment
      // must not leave a partially received snapshot looking like a complete map.
      const accepted = await Promise.all((inline ? [] : parts).map((part, index) =>
        this.append(`[game_context ${sequence} ${index + 1}/${parts.length}]\n${part}`)));
      if (!active()) return;
      if (accepted.some((ok) => !ok)) fail('dialogue_map_context_unconfirmed');
      // Expiry/disconnect invalidates the delta's base even if its fragments
      // were already in flight. Recover with a full, fresh snapshot next time.
      if (delta && this.fingerprint !== baseFingerprint) fail('dialogue_map_context_base_expired');
      assertFresh();
      // All parts are ACKed: transfer expiry ownership before sending complete.
      // Otherwise the previous snapshot's timer can append unavailable *after*
      // complete while its ACK is still in flight. The new deadline is still
      // observed_at + max age, never ACK time or a grace-period extension.
      const version = this.deliveryVersion = (this.deliveryVersion ?? 0) + 1;
      clearTimeout(this.retryTimer); this.retryTimer = null;
      this.invalidationAccepted = false; this.invalidating = false; this.retryCount = 0;
      this.publication = { fingerprint, version };
      if(!delta)this.spatial.reset('state_scope_replaced');
      this.renew(currentProof());
      const committed = await this.append(`[game_context ${sequence} complete]${inline ? `\n${parts[0]}` : ''}`);
      if (!active()) return;
      if (!committed) fail('dialogue_map_context_unconfirmed');
      assertFresh();
      if (this.publication?.version !== version) fail('dialogue_map_context_unconfirmed');
      const proof = currentProof();
      this.fingerprint = fingerprint; this.revision = proof.observation_revision;
      this.committedFacts = facts;
      this.committedScope = scope;
      this.committedSequence = sequence;
      this.mapId = sample.map_id; this.observedAt = proof.observed_at;
      this.change('accepted');
      this.offerSpatial();
      if (this.latest?.fingerprint === fingerprint && this.discovery.consume(sample.discovery)) {
        this.onDiscovery?.(sample.discovery.event);
      }
      this.diagnose('game_context.accepted', { observed_at: this.observedAt, observation_revision: this.revision, map_id: this.mapId,
        scope, object_count: facts.objects.length, parts: parts.length, unchanged: false, inline,
        update: delta ? 'delta' : 'full', content_bytes: Buffer.byteLength(JSON.stringify(payload)) });
    } catch (error) {
      if (active()) { this.fingerprint = null; await this.unavailable(diagnosticCode(error)); }
    } finally {
      this.publishing = false;
      // One latest sample, never a backlog of obsolete camera/state updates.
      // Retry a rejected unchanged sample on the next read, not in a tight loop.
      if (!this.stopped && !this.coordinator.closed && this.latest && this.latest !== sample && this.latest.fingerprint !== this.fingerprint)
        queueMicrotask(() => { void this.publish(); });
      else if (!this.stopped) await this.spatial.publish();
    }
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true; clearInterval(this.timer); clearTimeout(this.retryTimer); clearTimeout(this.expiryTimer);
    this.spatial.stop();
    this.unsubscribe?.(); this.controller.abort();
  }
}

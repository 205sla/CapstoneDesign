import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { ContractError, fail, sameIdentity, stableJSON, validateInitialScene } from './contracts.mjs';

/** Project only explicitly selected puzzle subgraphs from the unchanged exporter v2. */
export function prepareInitialScene(snapshot, { mapId, puzzleIds }) {
  validateInitialScene(snapshot);
  if (snapshot.map !== mapId) fail('initial_scene_map_mismatch');
  if (!Array.isArray(puzzleIds) || !puzzleIds.length || puzzleIds.some((id) => typeof id !== 'string' || !id) ||
      new Set(puzzleIds).size !== puzzleIds.length) fail('invalid_initial_scene_puzzles');
  const graphs = new Map(snapshot.puzzles.map((puzzle) => [puzzle.id, puzzle]));
  if (graphs.size !== snapshot.puzzles.length) fail('duplicate_initial_scene_puzzle');
  if (puzzleIds.some((id) => !graphs.has(id))) fail('initial_scene_puzzle_not_found');

  const entities = new Map();
  const register = (entity) => {
    if (entity.bounds && Object.values(entity.bounds.extent).some((n) => n < 0)) fail('invalid_initial_scene_bounds');
    const old = entities.get(entity.id);
    if (old && stableJSON(old) !== stableJSON(entity)) fail('ambiguous_initial_scene_id');
    entities.set(entity.id, entity);
  };
  if (snapshot.player) register(snapshot.player);
  const puzzles = puzzleIds.map((id) => {
    const graph = structuredClone(graphs.get(id));
    graph.entities.forEach(register);
    // Overlapping volumes can export the same entity into one graph more than once.
    graph.entities = [...new Map(graph.entities.map((entity) => [entity.id, entity])).values()];
    return graph;
  });
  let omitted = 0;
  for (const graph of puzzles) {
    const edges = new Map();
    for (const edge of graph.relations) {
      // The exporter may emit edges to ignored/out-of-volume actors. Do not pull
      // those actors (or their IDs) into the model's selected information scope.
      if (!entities.has(edge.subject) || !entities.has(edge.object)) { omitted++; continue; }
      edges.set(stableJSON(edge), edge);
    }
    graph.relations = [...edges.values()];
  }
  return { omitted_relation_count: omitted, snapshot: { ...structuredClone(snapshot), puzzles } };
}

/** Same-world prior from the engine's hello, captured once at BeginPlay.
 * The hash identifies the received JSON; it is not the optional file provider's byte hash. */
export class InitialSceneBridgeProvider {
  constructor({ snapshot, puzzleIds, mapInstanceId }) {
    validateInitialScene(snapshot, 65536);
    // Validate the declared selection before accepting the connection.
    prepareInitialScene(snapshot, { mapId: snapshot.map, puzzleIds });
    if (typeof mapInstanceId !== 'string' || !mapInstanceId) fail('invalid_initial_scene_config');
    this.source = structuredClone({ snapshot, puzzleIds, mapInstanceId });
    this.sha256 = createHash('sha256').update(stableJSON(snapshot)).digest('hex');
  }
  async getInitialScene(context, observation, { signal } = {}) {
    if (signal?.aborted) fail('initial_scene_aborted');
    if (context.map_instance_id !== this.source.mapInstanceId) fail('identity_mismatch');
    if (this.identity) sameIdentity(context, this.identity);
    else this.identity = { session_id: context.session_id, map_instance_id: context.map_instance_id };
    return { source_sha256: this.sha256, ...prepareInitialScene(this.source.snapshot,
      { mapId: observation.map_id, puzzleIds: this.source.puzzleIds }) };
  }
}

/** Read-only, opt-in local file boundary. Pin the bytes because Saved/AI is overwritten by PIE. */
export class InitialSceneFileProvider {
  constructor({ path, sha256, puzzleIds, maxBytes = 1048576 }) {
    if (typeof path !== 'string' || !path || !/^[a-fA-F0-9]{64}$/.test(sha256 ?? '') ||
        !Array.isArray(puzzleIds) || !puzzleIds.length || puzzleIds.some((id) => typeof id !== 'string' || !id.trim()) ||
        new Set(puzzleIds).size !== puzzleIds.length || !Number.isSafeInteger(maxBytes) || maxBytes < 1 ||
        maxBytes > 1048576) fail('invalid_initial_scene_config');
    Object.assign(this, { path, sha256: sha256.toLowerCase(), puzzleIds: [...puzzleIds], maxBytes });
  }

  async getInitialScene(context, observation, { signal } = {}) {
    if (this.identity) sameIdentity(context, this.identity);
    else this.identity = { session_id: context.session_id, map_instance_id: context.map_instance_id };
    let handle;
    try {
      if (signal?.aborted) fail('initial_scene_aborted');
      handle = await open(this.path, 'r');
      const stat = await handle.stat();
      if (!stat.isFile()) fail('initial_scene_not_a_file');
      if (stat.size > this.maxBytes) fail('initial_scene_too_large');
      const buffer = Buffer.alloc(this.maxBytes + 1);
      let size = 0;
      while (size < buffer.length) {
        if (signal?.aborted) fail('initial_scene_aborted');
        const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > this.maxBytes) fail('initial_scene_too_large');
      const bytes = buffer.subarray(0, size);
      if (createHash('sha256').update(bytes).digest('hex') !== this.sha256) fail('initial_scene_file_changed');
      let snapshot;
      try { snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { fail('invalid_initial_scene_json'); }
      const scene = prepareInitialScene(snapshot, { mapId: observation.map_id, puzzleIds: this.puzzleIds });
      return { source_sha256: this.sha256, ...scene };
    } catch (error) {
      if (error instanceof ContractError) throw error;
      fail('initial_scene_read_failed');
    } finally { await handle?.close(); }
  }
}

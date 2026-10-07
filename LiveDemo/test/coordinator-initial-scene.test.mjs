import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Coordinator } from '../src/coordinator/coordinator.mjs';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { validate, validateInitialScene, validateObservation } from '../src/coordinator/contracts.mjs';
import { InitialSceneBridgeProvider, InitialSceneFileProvider, prepareInitialScene } from '../src/coordinator/initial-scene.mjs';
import { MockWorld, mockObservation } from '../src/coordinator/mock.mjs';

// Synthetic fixture transcribed from exporter 7d46381; not a captured PIE export.
const bytes = await readFile(new URL('fixtures/kyungmin-initial-scene.v2.json', import.meta.url));
const scene = () => JSON.parse(bytes);
const hash = (value) => createHash('sha256').update(value).digest('hex');
const options = { mapId: 'LV_Kyungmin', puzzleIds: ['DefaultPuzzle'] };
const context = () => ({ session_id: randomUUID(), map_instance_id: randomUUID(), observer_id: 'companion' });
const liveObservation = (ctx) => ({ ...mockObservation(ctx), map_id: 'LV_Kyungmin' });
const envelope = (input) => Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((key) => [key, input[key]]));
const ask = (input) => ({ ...envelope(input), kind: 'ask', question: '어떤 발판인가요?' });
const hold = (input) => {
  const candidate = input.observation.available_actions.find((item) => item.action === 'hold_plate');
  return { ...envelope(input), kind: 'action', candidate_id: candidate.candidate_id,
    action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
};

test('engine hello prior is immutable, map-bound, session-bound and scoped before model input', async () => {
  const ctx = context(), source = scene();
  const provider = new InitialSceneBridgeProvider({ snapshot: source, puzzleIds: ['DefaultPuzzle'], mapInstanceId: ctx.map_instance_id });
  source.puzzles[0].entities[0].position.x = 999;
  const first = await provider.getInitialScene(ctx, liveObservation(ctx));
  assert.equal(first.snapshot.puzzles[0].entities[0].position.x, 300);
  first.snapshot.puzzles[0].entities[0].position.x = 1000;
  const second = await provider.getInitialScene(ctx, liveObservation(ctx));
  assert.equal(second.snapshot.puzzles[0].entities[0].position.x, 300);
  assert.equal(second.source_sha256, first.source_sha256);
  assert.equal(second.omitted_relation_count, 2);
  await assert.rejects(provider.getInitialScene({ ...ctx, map_instance_id: 'new_world' }, liveObservation(ctx)), /identity_mismatch/);
  await assert.rejects(provider.getInitialScene({ ...ctx, session_id: 'new_session' }, liveObservation(ctx)), /identity_mismatch/);
  await assert.rejects(provider.getInitialScene(ctx, { ...liveObservation(ctx), map_id: 'other_map' }), /initial_scene_map_mismatch/);
  await assert.rejects(provider.getInitialScene(ctx, liveObservation(ctx), { signal: AbortSignal.abort() }), /initial_scene_aborted/);
});

test('incomplete or invalid hello priors fail rather than silently dropping scope', () => {
  for (const settings of [
    { snapshot: scene(), puzzleIds: [], mapInstanceId: 'world' },
    { snapshot: scene(), puzzleIds: ['missing'], mapInstanceId: 'world' },
    { snapshot: scene(), puzzleIds: ['DefaultPuzzle'] },
    { snapshot: { ...scene(), snapshot_type: 'live' }, puzzleIds: ['DefaultPuzzle'], mapInstanceId: 'world' },
  ]) assert.throws(() => new InitialSceneBridgeProvider(settings));
});

async function fileFixture(t, contents = bytes) {
  const directory = await mkdtemp(join(tmpdir(), 'capstone-initial-scene-'));
  t.after(async () => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(directory.includes('capstone-initial-scene-'));
    await rm(directory, { recursive: true, force: true });
  });
  const path = join(directory, 'InitialGameState.json');
  await writeFile(path, contents);
  return { path, sha256: hash(contents), puzzleIds: options.puzzleIds };
}

test('exporter v2 is accepted as a prior but never as a live v1 observation', () => {
  validateInitialScene(scene());
  assert.throws(() => validateObservation(scene(), context()), /unsupported_schema_version/);
  const result = prepareInitialScene(scene(), options);
  assert.equal(result.snapshot.snapshot_type, 'initial_only');
  assert.deepEqual(result.snapshot.puzzles[0].entities[0].position, { x: 300, y: 0, z: 0 });
  assert.equal(result.snapshot.available_actions.includes('hold_switch'), true);
  assert.equal(result.snapshot.available_actions.includes('hold_plate'), false);
  assert.equal('observation_revision' in result.snapshot, false);
  assert.equal('execution_idle' in result.snapshot, false);
  assert.equal('state' in result.snapshot.puzzles[0].entities[0], false);
});

test('selected subgraphs keep authored relations and omit edges to excluded/ignored actors', () => {
  const original = scene();
  const result = prepareInitialScene(original, options);
  assert.equal(result.omitted_relation_count, 2);
  assert.deepEqual(result.snapshot.puzzles[0].relations, [original.puzzles[0].relations[0]]);
  assert.equal(JSON.stringify(result).includes('unselected_door'), false);
  assert.equal(JSON.stringify(result).includes('ignored_actor'), false);
  assert.equal(original.puzzles[0].relations.length, 3);
  assert.equal(prepareInitialScene(original, { ...options, puzzleIds: ['DefaultPuzzle', 'UnselectedPuzzle'] }).omitted_relation_count, 1);
});

test('overlapping identical entities deduplicate; conflicting IDs fail instead of choosing a target', () => {
  const snapshot = scene();
  snapshot.puzzles[0].entities.push(structuredClone(snapshot.puzzles[0].entities[0]));
  snapshot.puzzles[0].relations.push(structuredClone(snapshot.puzzles[0].relations[0]));
  assert.equal(prepareInitialScene(snapshot, options).snapshot.puzzles[0].entities.length, 2);
  assert.equal(prepareInitialScene(snapshot, options).snapshot.puzzles[0].relations.length, 1);
  snapshot.puzzles[0].entities[2].position.x++;
  assert.throws(() => prepareInitialScene(snapshot, options), /ambiguous_initial_scene_id/);
});

test('missing map/scope, unknown fields, changed schema, invalid geometry and duplicate puzzles fail', () => {
  assert.throws(() => prepareInitialScene(scene(), { ...options, mapId: 'OtherMap' }), /initial_scene_map_mismatch/);
  assert.throws(() => prepareInitialScene(scene(), { ...options, puzzleIds: [] }), /invalid_initial_scene_puzzles/);
  assert.throws(() => prepareInitialScene(scene(), { ...options, puzzleIds: ['missing'] }), /initial_scene_puzzle_not_found/);
  for (const [change, error] of [
    [(s) => { s.schema_version = 1; }, /unsupported_initial_scene_version/],
    [(s) => { s.current_door_open = true; }, /invalid_schema/],
    [(s) => { s.snapshot_type = 'live'; }, /invalid_schema/],
    [(s) => { s.generated_at_utc = 'invalid'; }, /invalid_initial_scene_time/],
    [(s) => { s.puzzles[0].entities[0].position.x = Infinity; }, /invalid_schema/],
    [(s) => { s.puzzles[0].entities[0].bounds.extent.x = -1; }, /invalid_initial_scene_bounds/],
    [(s) => { s.puzzles.push(structuredClone(s.puzzles[0])); }, /duplicate_initial_scene_puzzle/],
  ]) {
    const snapshot = scene(); change(snapshot);
    assert.throws(() => prepareInitialScene(snapshot, options), error);
  }
});

test('authored Unicode IDs are preserved in the prior, without manufacturing runtime candidate IDs', () => {
  const snapshot = scene();
  snapshot.player = null;
  snapshot.puzzles[0].entities[0].id = '파란 발판';
  snapshot.puzzles[0].relations[0].subject = '파란 발판';
  const result = prepareInitialScene(snapshot, options);
  assert.equal(result.snapshot.player, null);
  assert.equal(result.snapshot.puzzles[0].relations[0].subject, '파란 발판');
  assert.equal(result.snapshot.puzzles[0].entities[0].id, '파란 발판');
});

test('file loader pins bytes, rejects replacement and another instance, and never writes the source', async (t) => {
  const settings = await fileFixture(t);
  const provider = new InitialSceneFileProvider(settings), ctx = context();
  const result = await provider.getInitialScene(ctx, liveObservation(ctx));
  assert.equal(result.source_sha256, hash(bytes));
  assert.deepEqual(await readFile(settings.path), bytes);
  await assert.rejects(provider.getInitialScene(context(), liveObservation(ctx)), /identity_mismatch/);
  await writeFile(settings.path, Buffer.concat([bytes, Buffer.from('\n')]));
  await assert.rejects(provider.getInitialScene(ctx, liveObservation(ctx)), /initial_scene_file_changed/);
});

test('file loader rejects missing, malformed, oversized and aborted reads', async (t) => {
  const settings = await fileFixture(t, Buffer.from('invalid JSON'));
  const ctx = context(), obs = liveObservation(ctx);
  await assert.rejects(new InitialSceneFileProvider(settings).getInitialScene(ctx, obs), /invalid_initial_scene_json/);
  await assert.rejects(new InitialSceneFileProvider({ ...settings, path: `${settings.path}.missing` }).getInitialScene(ctx, obs), /initial_scene_read_failed/);
  await assert.rejects(new InitialSceneFileProvider({ ...settings, maxBytes: 4 }).getInitialScene(ctx, obs), /initial_scene_too_large/);
  await assert.rejects(new InitialSceneFileProvider(settings).getInitialScene(ctx, obs, { signal: AbortSignal.abort() }), /initial_scene_aborted/);
});

test('coordinator keeps prior separate from live candidates; unsupported exporter actions never execute', async (t) => {
  const settings = await fileFixture(t);
  const world = new MockWorld(), ctx = context(); let received;
  const coordinator = new Coordinator({ context: ctx, config: coordinatorConfig(),
    observationProvider: { getObservation: async (c) => liveObservation(c) }, actionExecutor: world,
    initialSceneProvider: new InitialSceneFileProvider(settings), actionModel: { decide: async (input) => {
      received = input;
      return { ...envelope(input), kind: 'action', candidate_id: 'hold_1',
        action: { action: 'hold_switch', target_id: 'fixture_plate', arguments: {} } };
    } } });
  t.after(() => { coordinator.close(); world.close(); });
  let logged; coordinator.on('decision_input', (input) => { logged = input; });
  coordinator.submit({ command_id: randomUUID(), text: '발판을 밟아줘' }); await coordinator.pumpPromise;
  assert.deepEqual(logged, received);
  validate('decision_input', received);
  assert.equal(received.initial_scene.snapshot.schema_version, 2);
  assert.equal(received.observation.schema_version, 1);
  assert.equal(received.observation.known_objects[0].state.pressed, false);
  assert.equal(received.observation.available_actions[0].action, 'hold_plate');
  assert.equal(coordinator.task.error, 'invalid_schema');
  assert.equal(world.executions.length, 0);
});

test('a prior never supplies missing live observations, and import failures prevent model calls', async (t) => {
  const settings = await fileFixture(t);
  for (const getObservation of [async () => scene(), async (c) => ({ ...liveObservation(c), map_id: 'WrongMap' })]) {
    const world = new MockWorld(); let calls = 0;
    const coordinator = new Coordinator({ context: context(), config: coordinatorConfig(),
      observationProvider: { getObservation }, actionExecutor: world, initialSceneProvider: new InitialSceneFileProvider(settings),
      actionModel: { decide: () => { calls++; throw new Error('must not run'); } } });
    t.after(() => { coordinator.close(); world.close(); });
    coordinator.submit({ command_id: randomUUID(), text: '이동해' }); await coordinator.pumpPromise;
    assert.equal(coordinator.task.state, 'failed'); assert.equal(calls, 0); assert.equal(world.executions.length, 0);
  }
});

test('an unchanged initial prior cannot bypass a changed live execution guard', async (t) => {
  const settings = await fileFixture(t), world = new MockWorld(); let revision = 1;
  const coordinator = new Coordinator({ context: context(), config: coordinatorConfig(),
    observationProvider: { getObservation: async (c) => {
      const observation = liveObservation(c); observation.observation_revision = revision;
      observation.available_actions[0].guard_token = `guard_${revision}`;
      return observation;
    } }, actionExecutor: world, initialSceneProvider: new InitialSceneFileProvider(settings),
    actionModel: { decide: async (input) => { revision++; return hold(input); } } });
  t.after(() => { coordinator.close(); world.close(); });
  coordinator.submit({ command_id: randomUUID(), text: '발판을 유지해' }); await coordinator.pumpPromise;
  assert.equal(coordinator.task.error, 'execution_precondition_changed'); assert.equal(world.executions.length, 0);
});

test('cancelling during prior loading discards its late result without calling the model', async (t) => {
  const world = new MockWorld(); let finish, calls = 0;
  const pending = new Promise((resolve) => { finish = resolve; });
  const coordinator = new Coordinator({ context: context(), config: coordinatorConfig(),
    observationProvider: { getObservation: async (c) => liveObservation(c) }, actionExecutor: world,
    initialSceneProvider: { getInitialScene: () => { coordinator.cancel(); return pending; } },
    actionModel: { decide: async (input) => { calls++; return ask(input); } } });
  t.after(() => { coordinator.close(); world.close(); });
  coordinator.submit({ command_id: randomUUID(), text: '이동해' });
  finish({ source_sha256: hash(bytes), ...prepareInitialScene(scene(), options) }); await coordinator.pumpPromise;
  assert.equal(coordinator.task.state, 'cancelled'); assert.equal(calls, 0); assert.equal(world.executions.length, 0);
});

test('optional configuration stays disabled by default and requires a pinned, explicit puzzle selection', () => {
  assert.equal(coordinatorConfig().initialScene, null);
  for (const env of [
    { COORD_INITIAL_SCENE_PATH: 'file.json' },
    { COORD_INITIAL_SCENE_PATH: 'file.json', COORD_INITIAL_SCENE_SHA256: hash(bytes), COORD_INITIAL_SCENE_PUZZLE_IDS: '[]' },
    { COORD_INITIAL_SCENE_PATH: 'file.json', COORD_INITIAL_SCENE_SHA256: hash(bytes), COORD_INITIAL_SCENE_PUZZLE_IDS: '["DefaultPuzzle", "DefaultPuzzle"]' },
  ]) assert.throws(() => coordinatorConfig({ COORDINATOR_MODE: 'unreal', ...env }), /invalid_initial_scene_config/);
});

test('runtime sends the selected prior, dialogue and live observation to the actual local HTTP boundary', async (t) => {
  const settings = await fileFixture(t); let received;
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received = JSON.parse(Buffer.concat(chunks));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(hold(received)));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'unreal',
    ACTION_MODEL_URL: `http://127.0.0.1:${server.address().port}/decide`,
    COORD_INITIAL_SCENE_PATH: settings.path, COORD_INITIAL_SCENE_SHA256: settings.sha256,
    COORD_INITIAL_SCENE_PUZZLE_IDS: JSON.stringify(settings.puzzleIds) } });
  const world = new MockWorld();
  t.after(() => { runtime.close(); world.close(); });
  runtime.start({ map_instance_id: 'map_real_http_fixture', observer_id: 'companion' },
    { getObservation: async (c) => liveObservation(c) }, world);
  runtime.coordinator.memory.add({ speaker: 'assistant', text: '초기 배치를 참고할게.' });
  runtime.submit({ command_id: randomUUID(), text: '플레이어 통과까지 발판을 유지해줘' }); await runtime.coordinator.pumpPromise;
  assert.equal(runtime.coordinator.task.state, 'accepted');
  assert.equal(received.initial_scene.source_sha256, settings.sha256);
  assert.equal(received.initial_scene.snapshot.puzzles.length, 1);
  assert.equal(received.initial_scene.omitted_relation_count, 2);
  assert.equal(received.dialogue[0].speaker, 'assistant');
  assert.equal(received.observation.map_id, 'LV_Kyungmin');
  assert.equal(world.executions.length, 1);
  world.advance('holding'); assert.equal(runtime.coordinator.task.state, 'running');
  world.advance('player_passed'); assert.equal(runtime.coordinator.task.state, 'completed');
});

// Actual LV_Kyungmin + Node/WebSocket/coordinator. Deterministic action selection only;
// no model API, voice, simulated game ACKs, asset saves, or other running editor processes.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
import { validateObservation } from '../src/coordinator/contracts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const playerFixture = process.argv.includes('--with-player-fixture');
const directory = join(root, 'Saved', 'CoordinatorConnection20261008', playerFixture ? 'player-fixture' : 'bridge');
await mkdir(directory, { recursive: true });
const report = { date: new Date().toISOString(), evidence: 'actual Unreal map and execution / deterministic test selector / no model or voice API', checks: [], observations: [], events: [] };
let selection = 'wait', lastInput;
const actionModel = { async decide(input) {
  lastInput = input;
  const candidate = input.observation.available_actions.find((a) => a.action === selection);
  assert.ok(candidate, `real engine must advertise ${selection}`);
  return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((key) => [key, input[key]])),
    kind: 'action', candidate_id: candidate.candidate_id,
    action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
} };
const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal' }, actionModel });
const port = await demo.listen();
const log = join(directory, 'unreal.log');
const engineEnv = { ...process.env }; delete engineEnv.OPENAI_API_KEY;
const extraArgs = [];
if (playerFixture) {
  engineEnv.CAPSTONE_COORDINATOR_TEST_DIR = directory;
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id: randomUUID(), step: 'inspect' }));
  // UE's ExecCmds parser converts single quotes to double quotes after extracting the outer argument.
  extraArgs.push('-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/coordinator-player-fixture.py').replaceAll('\\', '/')}'`);
}
const child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
  [join(root, 'CapstoneDesign.uproject'), '/Game/Maps/LV_Kyungmin', '-game', '-nullrhi', '-unattended', '-nosound', '-nosplash',
    '-GPTLiveCoordinator', '-GPTLiveNoVoice', `-GPTLivePort=${port}`, `-abslog=${log}`, ...extraArgs],
  { cwd: root, windowsHide: true, stdio: 'ignore', env: engineEnv });
let exited = false, launchError;
child.once('exit', () => { exited = true; });
child.once('error', (error) => { launchError = error; exited = true; });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return;
    if (exited) throw launchError || new Error('Owned Unreal process exited before verification');
    await pause(100);
  }
  throw new Error(`Timed out; coordinator task: ${JSON.stringify(demo.game.coordinator?.task)}`);
}
async function observe() {
  const context = demo.game.coordinator.context;
  const result = await demo.game.transport.observationProvider.getObservation(context, {});
  validateObservation(result, context); report.observations.push(result); return result;
}
function check(name) { report.checks.push(name); console.log(`PASS ${name}`); }
async function playerStep(step) {
  const id = randomUUID();
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id, step }));
  let result;
  await until(async () => {
    try { result = JSON.parse(await readFile(join(directory, 'player-result.json'), 'utf8')); return result.id === id; }
    catch { return false; }
  }, 10000);
  assert.equal(result.ok, true, JSON.stringify(result));
  (report.player_fixture ??= []).push(result);
  return result;
}
async function submit(action) {
  selection = action;
  demo.game.submit({ command_id: randomUUID(), text: `Integration verification: ${action}` });
  await until(() => ['completed', 'failed', 'cancelled', 'unknown'].includes(demo.game.coordinator.task?.state) ||
    ['waiting_for_player', 'holding', 'moving'].includes(demo.game.coordinator.task?.phase));
}
try {
  console.log('Waiting for actual LV_Kyungmin and its coordinator bridge...');
  await until(() => demo.game.coordinator, 180000);
  const coordinator = demo.game.coordinator;
  demo.game.transport.on('execution', (event) => report.events.push(event));
  await until(async () => (await observe()).execution_idle);
  const initialFile = join(root, 'Saved', 'AI', 'InitialGameState.json');
  const original = await readFile(initialFile);
  const initial = report.observations.at(-1);
  report.initial_file_sha256 = createHash('sha256').update(original).digest('hex');
  assert.equal(initial.map_id, 'LV_Kyungmin');
  for (const id of ['ai_plate', 'player_plate', 'door_01']) assert.ok(initial.known_objects.some((object) => object.id === id));
  assert.equal(initial.available_actions.some((a) => a.target_id === 'player_plate'), false);
  check('real authored scope, plate/door state and exact allowlisted candidates');

  await submit('wait');
  assert.equal(coordinator.task.state, 'completed');
  assert.equal(lastInput.initial_scene.snapshot.snapshot_type, 'initial_only');
  assert.deepEqual(lastInput.initial_scene.snapshot.puzzles.map((puzzle) => puzzle.id), ['two_plate_door']);
  assert.equal(lastInput.observation.map_id, lastInput.initial_scene.snapshot.map);
  report.model_input = lastInput;
  check('same-world initial prior + fresh observation reach coordinator; actual wait completes');

  // Tampered candidate guard must fail inside the game thread, without starting movement.
  const latest = await observe(), candidate = latest.available_actions.find((a) => a.action === 'move_to');
  const bad = { schema_version: 1, ...coordinator.context, task_id: 'test_reject', task_epoch: 1, request_id: randomUUID(),
    observation_revision: latest.observation_revision, operation_id: randomUUID(), candidate_id: candidate.candidate_id,
    action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments },
    guard_token: 'stale_guard', deadline_unix_ms: Date.now() + 5000 };
  delete bad.observer_id;
  await demo.game.transport.actionExecutor.execute(bad);
  await until(() => report.events.some((event) => event.operation_id === bad.operation_id));
  assert.equal(report.events.find((event) => event.operation_id === bad.operation_id).error, 'engine_precondition_failed');
  check('actual engine rejects stale guard before movement');

  await submit('move_to');
  assert.equal(coordinator.task.phase, 'moving');
  demo.game.cancel(); await until(() => coordinator.operation.status === 'cancelled');
  const stopped = await observe(), stoppedAgent = stopped.known_objects.find((o) => o.kind === 'agent');
  assert.equal(stopped.execution_idle, true); assert.equal(stoppedAgent.state.moving, false);
  await pause(200);
  assert.deepEqual((await observe()).known_objects.find((o) => o.kind === 'agent').position, stoppedAgent.position);
  check('cancelling an active owned MoveTo stops the real AI before the next command');

  await submit('hold_plate');
  await until(() => ['failed', 'unknown', 'completed'].includes(coordinator.task?.state) ||
    ['holding', 'waiting_for_player'].includes(coordinator.task?.phase), 35000);
  report.hold_state = structuredClone(coordinator.task);
  if (['holding', 'waiting_for_player'].includes(coordinator.task.phase)) {
    const current = await observe();
    assert.equal(current.execution_idle, false);
    assert.equal(current.known_objects.find((o) => o.id === 'ai_plate').state.pressed, true);
    assert.equal(coordinator.operation.result?.player_passed === true, false);
    check('real AIController movement and Blueprint plate contact reach holding without false completion');
    demo.game.cancel(); await until(() => coordinator.operation.status === 'cancelled');
    assert.equal(coordinator.operation.result.confirmed, true);
    check('actual engine confirms cancellation of owned hold');
  } else {
    assert.fail(`hold did not reach contact: ${JSON.stringify(coordinator.task)}`);
  }
  assert.equal(Buffer.compare(original, await readFile(initialFile)), 0);
  check('initial JSON file remains immutable throughout live queries and execution');
  const beforeSession = coordinator.context.session_id, beforeMap = coordinator.context.map_instance_id;
  demo.game.restart();
  assert.notEqual(demo.game.coordinator.context.session_id, beforeSession);
  assert.equal(demo.game.coordinator.context.map_instance_id, beforeMap);
  await submit('wait'); assert.equal(demo.game.coordinator.task.state, 'completed');
  check('new Node session reuses same engine prior with fresh session identity');
  if (playerFixture) {
    await playerStep('inspect');
    await submit('hold_plate');
    await until(() => ['holding', 'waiting_for_player'].includes(demo.game.coordinator.task?.phase));
    await playerStep('release_ai');
    await until(() => demo.game.coordinator.task?.state === 'failed');
    assert.equal(demo.game.coordinator.task.error, 'hold_interrupted');
    check('actual Blueprint contact loss fails holding instead of claiming completion');
    await until(async () => (await observe()).execution_idle);
    await submit('hold_plate');
    await until(() => ['holding', 'waiting_for_player'].includes(demo.game.coordinator.task?.phase));
    await playerStep('player_plate');
    await until(async () => (await observe()).known_objects.find((o) => o.id === 'door_01').state.open === true);
    assert.notEqual(demo.game.coordinator.task.state, 'completed');
    check('actual player-only plate opens the original Blueprint door; opening alone is not completion');
    await playerStep('door_exit');
    await until(() => demo.game.coordinator.task.state === 'completed');
    assert.equal(demo.game.coordinator.task.result.player_passed, true);
    assert.equal(demo.game.coordinator.task.result.held_until_passage, true);
    check('real door-exit overlap completes the held-plate operation');
    await playerStep('release_ai');
    await pause(100);
    assert.equal(demo.game.coordinator.task.state, 'completed');
    check('leaving the plate after confirmed passage cannot undo completion');
  }
  report.ok = true;
} catch (error) {
  report.ok = false; report.error = error.message; process.exitCode = 1; console.error(error);
} finally {
  if (!exited) child.kill();
  await demo.close();
  await writeFile(join(directory, 'unreal-report.json'), JSON.stringify(report, null, 2));
  console.log(`Evidence: ${join(directory, 'unreal-report.json')}`);
}

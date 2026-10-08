// Actual LV_Kyungmin + Node/WebSocket/coordinator. Default: deterministic selector.
// --sjy-chat: chat HTTP fixture; --sjy-live: actual installed Qwen. All modes use
// real game ACKs, save no assets and touch only their owned test process; no voice.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createDemoServer } from '../src/server.mjs';
import { validateObservation } from '../src/coordinator/contracts.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const playerFixture = process.argv.includes('--with-player-fixture');
const verifyViewContext = process.argv.includes('--verify-view-context');
assert.ok(!verifyViewContext || playerFixture, '--verify-view-context requires --with-player-fixture');
const liveModel = process.argv.includes('--sjy-live');
const sjyChat = liveModel || process.argv.includes('--sjy-chat');
const run = process.argv.find((arg) => arg.startsWith('--run='))?.slice(6) ?? '';
assert.match(run, /^[a-z0-9-]*$/);
const directory = join(root, 'Saved', sjyChat ? 'SJYCoordinator20261008' : 'CoordinatorConnection20261008', (liveModel ? 'real-qwen' : playerFixture ? 'player-fixture' : 'bridge') + (run ? `-${run}` : ''));
await mkdir(directory, { recursive: true });
const report = { date: new Date().toISOString(), evidence: 'actual Unreal map and execution / deterministic test selector / no model or voice API', checks: [], observations: [], events: [] };
let selection = 'wait', targetSelection = 'ai_plate', lastInput;
const actionModel = { async decide(input) {
  lastInput = input;
  const candidate = input.observation.available_actions.find((a) => a.action === selection && (selection !== 'move_to' || a.target_id === targetSelection));
  assert.ok(candidate, `real engine must advertise ${selection}`);
  return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((key) => [key, input[key]])),
    kind: 'action', candidate_id: candidate.candidate_id,
    action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
} };
let modelServer;
const modelEnv = {};
if (liveModel) {
  // Use the engine-advertised local endpoint, overriding only the installed model ID.
  modelEnv.ACTION_MODEL_ID = process.env.COORD_TEST_MODEL_ID || 'qwen/qwen3-4b-2507';
  report.evidence = 'actual local Qwen inference + Unreal LV_Kyungmin + SJY NPC executor; player passage uses explicit test-only teleports; no voice';
  report.model_id = modelEnv.ACTION_MODEL_ID;
} else if (sjyChat) {
  report.evidence = 'actual Unreal map + SJY NPC executor + Tab/shortcut entry points / deterministic chat-completions HTTP fixture / no real inference or voice';
  modelServer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks)); lastInput = JSON.parse(body.messages.at(-1).content).decision_input;
    assert.equal(body.model, 'sjy-http-fixture');
    const candidate = lastInput.observation.available_actions.find((a) => a.action === selection && (selection !== 'move_to' || a.target_id === targetSelection));
    const decision = selection === 'ask' ? { kind: 'ask', question: '어느 발판인가요?' } : { kind: 'action', candidate_id: candidate?.candidate_id };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }] }));
  });
  modelServer.listen(0, '127.0.0.1'); await once(modelServer, 'listening');
  Object.assign(modelEnv, { ACTION_MODEL_PROTOCOL: 'chat_completions', ACTION_MODEL_URL: `http://127.0.0.1:${modelServer.address().port}/v1/chat/completions`, ACTION_MODEL_ID: 'sjy-http-fixture' });
}
const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal', ...modelEnv }, actionModel: sjyChat ? null : actionModel });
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
async function until(fn, timeout = liveModel ? 130000 : 20000) {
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
async function playerStep(step, extra = {}) {
  const id = randomUUID();
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id, step, ...extra }));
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
  selection = action === 'move_player' ? 'move_to' : action;
  targetSelection = action === 'move_player' ? 'player_plate' : 'ai_plate';
  const text = { wait: '여기서 1초 기다려.', move_player: '플레이어 발판(player_plate)으로 이동해.', move_to: 'AI 발판(ai_plate)으로 이동해.', hold_plate: '내가 문을 통과할 때까지 AI 발판을 밟고 기다려.' }[action];
  demo.game.submit({ command_id: randomUUID(), text });
  await until(() => ['completed', 'failed', 'cancelled', 'unknown', 'asking'].includes(demo.game.coordinator.task?.state) ||
    ['waiting_for_player', 'holding', 'moving'].includes(demo.game.coordinator.task?.phase));
  assert.notEqual(demo.game.coordinator.task?.state, 'asking', JSON.stringify(demo.game.coordinator.task));
}
try {
  console.log('Waiting for actual LV_Kyungmin and its coordinator bridge...');
  await until(() => demo.game.coordinator, 180000);
  const coordinator = demo.game.coordinator;
  const recordModel = (current) => {
    let began;
    current.on('decision_input', (input) => { lastInput = input; began = Date.now(); });
    current.on('decision_response', (response) => (report.decisions ??= []).push({ text: lastInput.user_request.text, elapsed_ms: Date.now() - began, response }));
  };
  recordModel(coordinator);
  demo.game.transport.on('execution', (event) => report.events.push(event));
  await until(async () => (await observe()).execution_idle);
  const initialFile = join(root, 'Saved', 'AI', 'InitialGameState.json');
  const original = await readFile(initialFile);
  const initial = report.observations.at(-1);
  report.initial_file_sha256 = createHash('sha256').update(original).digest('hex');
  assert.equal(initial.map_id, 'LV_Kyungmin');
  for (const id of ['ai_plate', 'player_plate', 'door_01']) assert.ok(initial.known_objects.some((object) => object.id === id));
  assert.equal(initial.available_actions.some((a) => a.target_id === 'player_plate' && a.action === 'move_to'), true);
  assert.equal(initial.available_actions.some((a) => a.target_id === 'player_plate' && a.action === 'hold_plate'), false);
  check('real authored scope, plate/door state and exact allowlisted candidates');

  // Ambiguity must be tested before any named-target request establishes context.
  if (sjyChat && playerFixture) {
    selection = 'ask';
    await playerStep('submit', { text: '그 발판으로 가줘' });
    await until(() => ['asking', 'running', 'completed', 'failed'].includes(coordinator.task?.state));
    assert.equal(coordinator.task.state, 'asking', JSON.stringify(coordinator.task));
    const asked = await playerStep('inspect');
    assert.equal(asked.npc_status, coordinator.task.question); assert.equal(asked.direct_model_in_flight, false);
    check('Tab SubmitCommand routes through chat HTTP adapter and returns clarification to original widget');
    selection = 'wait';
    await playerStep('submit', { text: '그냥 여기서 기다려' });
    await until(() => coordinator.task?.state === 'completed');
    assert.ok(lastInput.dialogue.some((u) => u.text === '그 발판으로 가줘'));
    check('follow-up Tab input carries previous conversation and real engine observation');
    selection = 'move_to';
    await playerStep('shortcut');
    await until(() => coordinator.task?.phase === 'moving');
    const moving = await playerStep('inspect');
    assert.match(moving.npc_decision, /coordinator → move_to/); assert.equal(moving.direct_model_in_flight, false);
    assert.equal(coordinator.operation.action.target_id, 'ai_plate');
    check('numeric-1 entry uses coordinator validation then the SJY NPC movement executor');
    await playerStep('stop'); await until(() => coordinator.operation.status === 'cancelled');
    await until(async () => (await observe()).execution_idle);
    check('original stop button cancels coordinator-owned movement without calling the direct model');
  }

  if (verifyViewContext) {
    await playerStep('isolate_input');
    const plate = obs => obs.known_objects.find(object => object.id === 'ai_plate');
    const move = obs => obs.available_actions.find(action => action.action === 'move_to' && action.target_id === 'ai_plate');
    const before = await observe();
    assert.ok(plate(before).view_context);
    assert.equal('player_right_m' in plate(before).state, false);
    await playerStep('change_view');
    const after = await observe();
    assert.notDeepEqual(plate(before).view_context, plate(after).view_context);
    assert.equal(move(before).guard_token, move(after).guard_token);
    check('actual player camera rotation and translation update view context without changing execution guard');
    await playerStep('restore_view');

    // Change the real player's view after the model reads its observation but
    // before Node preflight and the engine's own CanExecuteGameAction check.
    const decide = coordinator.actionModel.decide.bind(coordinator.actionModel);
    coordinator.actionModel.decide = async (...args) => {
      const result = await decide(...args);
      report.view_decision_input = structuredClone(args[0]);
      await playerStep('change_view');
      report.view_before_preflight = await observe();
      return result;
    };
    try {
      await submit('move_to');
      await until(() => ['completed', 'failed', 'unknown'].includes(coordinator.task.state));
      assert.equal(coordinator.task.state, 'completed', JSON.stringify(coordinator.task));
      assert.equal(coordinator.operation.action.target_id, 'ai_plate');
      assert.notDeepEqual(plate(report.view_decision_input.observation).view_context, plate(report.view_before_preflight).view_context);
      check('real NPC reaches the chosen plate despite camera/player movement between model input and both execution checks');
    } finally { coordinator.actionModel.decide = decide; }
    await playerStep('restore_view'); await playerStep('release_ai');
    await until(async () => (await observe()).execution_idle);

    async function rejectOldCommand(snapshot, name) {
      const candidate = move(snapshot), operation_id = randomUUID();
      const command = { schema_version: 1, session_id: coordinator.context.session_id, map_instance_id: coordinator.context.map_instance_id,
        task_id: `view_guard_${name}`, task_epoch: 1, request_id: randomUUID(), observation_revision: snapshot.observation_revision,
        operation_id, candidate_id: candidate.candidate_id,
        action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments },
        guard_token: candidate.guard_token, deadline_unix_ms: Date.now() + 5000 };
      await demo.game.transport.actionExecutor.execute(command);
      await until(() => report.events.some(event => event.operation_id === operation_id));
      assert.equal(report.events.find(event => event.operation_id === operation_id).error, 'engine_precondition_failed');
    }
    const enabled = await observe();
    await playerStep('disable_ai_target');
    try {
      assert.equal(move(await observe()), undefined);
      await rejectOldCommand(enabled, 'disabled');
      check('actual engine still rejects an old command when the target is disabled');
    } finally { await playerStep('enable_ai_target'); }
    assert.notEqual(move(await observe()).guard_token, move(enabled).guard_token);
    await rejectOldCommand(enabled, 'reappeared');
    check('disappearing and reappearing candidates still invalidate old engine guards');
    const stationary = await observe();
    await playerStep('shift_ai_target');
    try {
      assert.notDeepEqual(plate(stationary).position, plate(await observe()).position);
      await rejectOldCommand(stationary, 'target_moved');
      check('actual target movement still invalidates execution even when view context is advisory');
    } finally { await playerStep('restore_ai_target'); }
  }

  await submit('wait');
  assert.equal(coordinator.task.state, 'completed');
  assert.equal(lastInput.initial_scene.snapshot.snapshot_type, 'initial_only');
  assert.deepEqual(lastInput.initial_scene.snapshot.puzzles.map((puzzle) => puzzle.id), ['two_plate_door']);
  assert.equal(lastInput.observation.map_id, lastInput.initial_scene.snapshot.map);
  report.model_input = lastInput;
  check('same-world initial prior + fresh observation reach coordinator; actual wait completes');

  await submit('move_player');
  await until(() => ['completed', 'failed'].includes(coordinator.task.state));
  assert.equal(coordinator.task.state, 'completed');
  assert.equal(coordinator.operation.action.target_id, 'player_plate');
  assert.equal((await observe()).known_objects.find((o) => o.id === 'player_plate').state.pressed, false);
  check('SJY executor can visit player plate without falsely activating its player-only puzzle rule');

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
    // Exercise voice lifecycle with the actual executor, without calling Live.
    const dialogue = demo.game.createDialogue({ send() {} });
    dialogue.dispose(); await until(() => coordinator.operation.status === 'cancelled');
    assert.equal(coordinator.operation.result.confirmed, true);
    assert.equal(coordinator.closed, false); assert.equal(demo.game.coordinator, coordinator);
    check('voice adapter disposal preserves coordinator and receives actual engine cancellation ACK');
    await submit('wait'); assert.equal(coordinator.task.state, 'completed');
    check('text input still completes a real action after voice adapter disposal');
  } else {
    assert.fail(`hold did not reach contact: ${JSON.stringify(coordinator.task)}`);
  }
  assert.equal(Buffer.compare(original, await readFile(initialFile)), 0);
  check('initial JSON file remains immutable throughout live queries and execution');
  const beforeSession = coordinator.context.session_id, beforeMap = coordinator.context.map_instance_id;
  demo.game.restart();
  recordModel(demo.game.coordinator);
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
    assert.equal((await observe()).available_actions.some((candidate) => candidate.action === 'hold_plate'), false);
    check('completed puzzle no longer advertises hold, so cancellation trials must precede passage');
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
  modelServer?.closeAllConnections(); modelServer?.close();
  await writeFile(join(directory, 'unreal-report.json'), JSON.stringify(report, null, 2));
  console.log(`Evidence: ${join(directory, 'unreal-report.json')}`);
}

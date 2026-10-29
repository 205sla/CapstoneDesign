// Real local Qwen + Unreal. Live events/ACKs are fixtures; no external voice API.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
import { GameplayDiagnostics, diagnosticSourceHashes } from '../src/diagnostics.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = process.argv.find(arg => arg.startsWith('--run='))?.slice(6) ?? new Date().toISOString().replace(/[^0-9]/g, '');
assert.match(run, /^[a-z0-9-]+$/);
const directory = join(root, 'Saved/ReviewFix20261011', run);
await mkdir(directory, { recursive: true });
const report = { at: new Date().toISOString(), evidence: 'actual Qwen and Unreal LV_Kyungmin, fixture Live transcripts/delegations/ACKs, no voice API',
  sources: diagnosticSourceHashes(), checks: [], decisions: [], execution: [], cancel_commands: [] };
const diagnostics = new GameplayDiagnostics({ directory: join(directory, 'diagnostics'), metadata: { source_sha256: report.sources, fixture: report.evidence } });
const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_ID: 'qwen/qwen3-4b-2507' }, diagnostics });
let child, exited = false, dialogue, clockMs = 0, ack = true;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (fn()) return; if (exited) throw new Error('owned_game_exited'); await pause(50); }
  throw new Error(`timeout:${report.stage}`);
}
function check(name) { report.checks.push(name); console.log(`PASS ${name}`); }
function speech(delta, start_ms, end_ms, speaker = 'input') { dialogue.handle({ type: `session.${speaker}_transcript.delta`, event_id: randomUUID(), delta, start_ms, end_ms }); }
function delegate(offset_ms) { dialogue.handle({ type: 'session.delegation.created', delegation: { id: randomUUID(), target: 'client' }, offset_ms }); }
async function kept(text, start) {
  const previous = demo.game.coordinator.admission?.task_id;
  speech(text, start, start + 400); delegate(start + 300);
  await until(() => demo.game.coordinator.admission?.task_id !== previous && demo.game.coordinator.admission?.state === 'unchanged');
}
try {
  const port = await demo.listen();
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id: 'isolate', step: 'isolate_input' }));
  const engineEnv = { ...process.env, CAPSTONE_COORDINATOR_TEST_DIR: directory }; delete engineEnv.OPENAI_API_KEY;
  child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
    [join(root, 'CapstoneDesign.uproject'), '/Game/Maps/LV_Kyungmin', '-game', '-nullrhi', '-unattended', '-nosound', '-nosplash',
      '-GPTLiveCoordinator', '-GPTLiveNoVoice', `-GPTLivePort=${port}`, `-abslog=${join(directory, 'unreal.log')}`,
      '-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/coordinator-player-fixture.py').replaceAll('\\', '/')}'`],
    { cwd: root, windowsHide: true, stdio: 'ignore', env: engineEnv });
  child.once('exit', () => { exited = true; }); child.once('error', () => { exited = true; });
  report.stage = 'game_start'; await until(() => demo.game.coordinator, 180000);
  const c = demo.game.coordinator, transport = demo.game.transport;
  c.on('decision_response', decision => report.decisions.push(decision));
  transport.on('execution', event => report.execution.push(event));
  const send = transport.send.bind(transport);
  transport.send = message => { if (message.type === 'game.action.cancel') report.cancel_commands.push(message); send(message); };
  demo.game.submit({ command_id: randomUUID(), text: '내가 문을 통과할 때까지 AI 발판을 밟고 기다려.' });
  report.stage = 'initial_hold'; await until(() => ['holding', 'waiting_for_player'].includes(c.task?.phase), 130000);
  const operation = c.operation.operation_id;
  const busy = await c.observe();
  assert.equal(busy.execution_idle, false); assert.equal(busy.available_actions.length, 0);
  check('Qwen selected hold_plate and Unreal physically holds; busy observation has no candidates');
  dialogue = demo.game.createDialogue({ timelineNow: () => clockMs, send(event) {
    if (ack) queueMicrotask(() => dialogue.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
  } });
  report.stage = 'negation_and_question';
  await kept('작업 취소하지 마.', 1000); await kept('지금 뭐 하고 있어?', 2600);
  assert.equal(c.operation.operation_id, operation); assert.equal(report.cancel_commands.length, 0);
  check('actual Qwen keeps the same held operation for negated cancellation and a delegated information question');
  report.stage = 'late_negation';
  const previous = dialogue.lastRequest.request_id;
  speech('작업 취소', 4000, 4300); delegate(4500); await pause(750);
  assert.equal(dialogue.lastRequest.request_id, previous); assert.equal(report.cancel_commands.length, 0);
  speech('하지 마.', 4400, 4600);
  await until(() => dialogue.lastRequest.request_id !== previous && c.admission?.state === 'unchanged');
  assert.equal(dialogue.lastRequest.text, '작업 취소하지 마.'); assert.equal(report.cancel_commands.length, 0);
  check('late negation beyond 600ms stays one request and does not stop the actual NPC');
  report.stage = 'answered_question_and_replacement';
  speech('지금 뭐 하고 있어?', 6000, 6300); speech('발판을 밟고 기다리고 있어.', 6400, 6800, 'output');
  const decisions = report.decisions.length;
  delegate(9000); await pause(750);
  assert.equal(dialogue.draft, null); assert.equal(report.decisions.length, decisions); assert.equal(report.cancel_commands.length, 0);
  speech('AI 발판으로 이동해.', 8800, 9200);
  await until(() => c.operation.operation_id !== operation && c.operation.status === 'completed', 130000);
  assert.equal(c.operation.action.action, 'move_to'); assert.equal(report.cancel_commands.length, 1);
  assert.deepEqual(report.decisions.slice(-2).map(d => d.kind), ['replace', 'action']);
  check('answered question stays context; actual replacement is admitted, cancelled, ACKed, then selected from fresh candidates');
  report.stage = 'audio_barrier';
  speech('부탁인데 ', 10000, 10300); clockMs = 11000; demo.game.cancel();
  const completed = c.operation.operation_id, count = report.decisions.length;
  speech('AI 발판을 밟고 기다려.', 10400, 10800); delegate(10700); await pause(750);
  assert.equal(report.decisions.length, count); assert.equal(c.operation.operation_id, completed);
  speech('AI 발판을 밟고 기다려.', 12000, 12400); delegate(12300);
  await until(() => c.operation.operation_id !== completed && ['holding', 'waiting_for_player'].includes(c.task?.phase), 130000);
  check('UI cancellation rejects old delayed audio while a fresh voice instruction reaches actual execution');
  report.stage = 'close_before_ack';
  await until(() => dialogue.pending.size === 0); ack = false;
  dialogue.append('session.thinking.append', null, 'withheld ACK'); dialogue.stopNewWork();
  await until(() => c.task?.state === 'cancelled');
  assert.equal(dialogue.busy, true); assert.equal(c.closed, false); assert.equal(c.operation.result.confirmed, true);
  check('voice stop cancels the actual game before a withheld context ACK while retaining engine confirmation');
  report.ok = true;
} catch (error) { report.ok = false; report.error = error.message; process.exitCode = 1; console.error(error.message); }
finally {
  report.final_game = demo.game.snapshot(); dialogue?.dispose();
  if (child && !exited) child.kill(); await demo.close();
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2)); console.log(directory);
}

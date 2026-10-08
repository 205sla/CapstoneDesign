// Billable, opt-in real GPT Live + installed Qwen + actual LV_Kyungmin.
// Synthetic Korean SAPI audio is paced at 24 kHz; player overlap uses the explicit
// test fixture. Never stores a key or records a human microphone. No assets saved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { GameplayDiagnostics, diagnosticSourceHashes } from '../src/diagnostics.mjs';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../../', import.meta.url));
const keyFile = arg('key-file');
const run = arg('run') ?? new Date().toISOString().replaceAll(/[^0-9]/g, '');
assert.match(run, /^[a-z0-9-]+$/);
const nativeUI = process.argv.includes('--native-ui');
const conversationFirst = process.argv.includes('--conversation-first');
if (!nativeUI && !keyFile) throw new Error('Explicit --key-file is required');
const directory = join(root, 'Saved', 'LiveGameplay20261008', run);
await mkdir(directory, { recursive: true });
const report = { date: new Date().toISOString(), evidence: 'real GPT Live/client delegation + real local Qwen + actual Unreal LV_Kyungmin; synthetic speech; automated confirmation and player teleports',
  native_ui: nativeUI, conversation_first: conversationFirst, checks: [], live_events: [], appends: [], decisions: [], tasks: [], execution: [], errors: [] };
let live, control, child, timer, exited = false, lastOutput = 0, audioBytes = 0, peak = 0, input = Buffer.alloc(0), inputOffset = 0;
let audioError, inputInHold = 0;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function check(name) { report.checks.push(name); console.log(`PASS ${name}`); }
async function until(fn, timeout = 30000, label = 'condition') {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    if (exited) throw new Error('owned_game_exited');
    if (audioError) throw new Error(audioError);
    if (live?.error) throw new Error(`live_${live.error}`);
    if (live?.finalized) throw new Error('live_closed_before_test_completed');
    if (demo.game.dialogue?.error) throw new Error(`dialogue_${demo.game.dialogue.error}`);
    await pause(100);
  }
  throw new Error(`timeout_${label}`);
}
async function untilTask(fn, timeout, label) {
  await until(() => {
    const task = demo.game.coordinator?.task;
    if (fn(task)) return true;
    if (['failed', 'unknown', 'asking'].includes(task?.state))
      throw new Error(`${label}_${task.state}_${task.error ?? task.stage ?? 'unexpected_result'}`);
    return false;
  }, timeout, label);
}
function capture(event) {
  if (event.type === 'session.output_audio.delta') {
    const pcm = Buffer.from(event.delta, 'base64'); audioBytes += pcm.length;
    let framePeak = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) framePeak = Math.max(framePeak, Math.abs(pcm.readInt16LE(i)));
    peak = Math.max(peak, framePeak);
    if (framePeak > 200) lastOutput = Date.now();
  } else if (/transcript|delegation|appended/.test(event.type)) report.live_events.push({ at: Date.now(), ...event });
  else if (event.type === 'error') report.errors.push({ type: event.type, code: event.error?.code, client_event_id: event.error?.client_event_id });
}
const diagnostics = new GameplayDiagnostics({ directory: join(directory, 'diagnostics'),
  metadata: { source_sha256: diagnosticSourceHashes(), fixture: 'automated synthetic speech; real Live/Qwen/Unreal' } });
const demo = createDemoServer({ port: 0, diagnostics, env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_ID: 'qwen/qwen3-4b-2507', COORD_MODEL_TIMEOUT_MS: '120000' },
  nativeSessionFactory: (options) => {
    live = new NativeLiveSession(options);
    const create = live.create.bind(live);
    live.create = (key) => {
      const promise = create(key);
      live.socket.on('message', (bytes) => { try { capture(JSON.parse(bytes)); } catch {} });
      return promise;
    };
    const send = live.send.bind(live);
    live.send = (event) => {
      if (/^session\.(thinking|commentary|instructions)\.append$/.test(event.type)) report.appends.push({ at: Date.now(), ...event });
      return send(event);
    };
    return live;
  } });
const port = await demo.listen();
report.port = port;
async function playerStep(step, extra = {}) {
  const id = randomUUID();
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id, step, ...extra }));
  let result;
  await until(async () => {
    try { result = JSON.parse(await readFile(join(directory, 'player-result.json'), 'utf8')); return result.id === id; } catch { return false; }
  }, 10000, `player_${step}`);
  assert.equal(result.ok, true, JSON.stringify(result));
  (report.player_fixture ??= []).push(result); return result;
}
async function observe() { return demo.game.transport.observationProvider.getObservation(demo.game.coordinator.context, {}); }
async function post(path, body = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const response = await fetch(`${origin}/api/game/${path}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await response.json(); assert.equal(response.ok, true, JSON.stringify(result)); return result;
}
async function speak(name) {
  const wav = await readFile(join(root, 'Saved/LiveGameplay20261008/speech', `${name}.wav`));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4), type = wav.toString('ascii', at, at + 4);
    if (type === 'fmt ') {
      assert.equal(wav.readUInt16LE(at + 8), 1); assert.equal(wav.readUInt16LE(at + 10), 1);
      assert.equal(wav.readUInt32LE(at + 12), 24000); assert.equal(wav.readUInt16LE(at + 22), 16);
    }
    if (type === 'data') { input = wav.subarray(at + 8, at + 8 + size); inputOffset = 0; break; }
    at += 8 + size + (size % 2);
  }
  console.log(`Speech ${name}`);
  await until(() => inputOffset >= input.length, 20000, `audio_${name}`);
}
async function quiet() { await until(() => Date.now() - lastOutput > 2500, 40000, 'speech_quiet'); }
async function confirmed(name) {
  const before = demo.game.dialogue?.generation ?? 0;
  await speak(name);
  await until(() => demo.game.dialogue?.draft?.generation > before, 25000, `draft_${name}`);
  const draft = structuredClone(demo.game.dialogue.draft);
  assert.equal(draft.kind, name === 'cancel' ? 'cancel' : 'request');
  (report.drafts ??= []).push(draft);
  console.log(`Draft ${JSON.stringify(draft.text)} (${draft.kind})`);
  await post('confirm', { draft_id: draft.draft_id });
  return draft;
}
try {
  const env = { ...process.env, CAPSTONE_COORDINATOR_TEST_DIR: directory }; delete env.OPENAI_API_KEY;
  child = spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe',
    [join(root, 'CapstoneDesign.uproject'), '/Game/Maps/LV_Kyungmin', '-game', '-windowed', '-ResX=1280', '-ResY=900', '-nosplash', '-unattended',
      ...(nativeUI ? [] : ['-GPTLiveNoVoice', '-nosound']), '-GPTLiveCoordinator', `-GPTLivePort=${port}`, `-abslog=${join(directory, 'unreal.log')}`,
      '-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/coordinator-player-fixture.py').replaceAll('\\', '/')}'`],
    { cwd: root, windowsHide: true, stdio: 'ignore', env });
  child.on('exit', () => { exited = true; }); child.on('error', () => { exited = true; });
  report.owned_pid = child.pid;
  console.log(`Waiting for real game; report folder ${directory}`);
  await until(() => demo.game.coordinator, 180000, 'game');
  const coordinator = demo.game.coordinator;
  const isolated = await playerStep('isolate_input');
  assert.equal(isolated.look_input_ignored, true); assert.equal(isolated.move_input_ignored, true);
  report.hardware_game_input = 'look and movement ignored in this owned automated test process; player overlap uses fixture commands';
  const provider = demo.game.transport.observationProvider;
  const getObservation = provider.getObservation.bind(provider);
  provider.getObservation = async (...args) => {
    const observation = await getObservation(...args);
    (report.observations ??= []).push(structuredClone(observation));
    return observation;
  };
  coordinator.on('decision_input', (i) => { report.decisions.push({ input: structuredClone(i), began: Date.now() }); });
  coordinator.on('decision_response', (r) => Object.assign(report.decisions.at(-1), { response: r, ended: Date.now() }));
  coordinator.on('update', (e) => { report.tasks.push({ at: Date.now(), ...e }); });
  demo.game.transport.on('execution', (e) => report.execution.push({ at: Date.now(), ...e }));
  report.initial_observation = await observe();
  check('actual game connected with discovered Qwen adapter');
  if (nativeUI) {
    console.log(`NATIVE_UI_READY http://127.0.0.1:${port} — connect voice in game, then mute its microphone to start synthetic fixtures`);
    await until(() => live?.state === 'connected' && live.muted, 180000, 'native_start_and_mute');
    // The real UI owns this session and renders/plays all output. The user's
    // microphone is closed; only this test's synthetic PCM feeds Live below.
    live.setMuted(false);
  } else {
    control = new WebSocket(`ws://127.0.0.1:${port}/native`, { headers: { 'X-GPTLive-Native': '1' } });
    await once(control, 'open');
    let key = (await readFile(keyFile, 'utf8')).trim();
    control.send(JSON.stringify({ type: 'voice.start', api_key: key })); key = '';
    await until(() => live?.state === 'connected', 30000, 'live_start');
  }
  check('real GPT Live session started with client delegation');
  timer = setInterval(() => {
    const frame = Buffer.alloc(960);
    if (inputOffset < input.length) { input.copy(frame, 0, inputOffset, Math.min(inputOffset + 960, input.length)); inputOffset += 960; }
    if (live?.state !== 'connected') return;
    try {
      if (nativeUI) live.appendAudio(frame.toString('base64'));
      else control.send(JSON.stringify({ type: 'audio.input', audio: frame.toString('base64') }));
    } catch { audioError = 'synthetic_audio_transport_failed'; }
    if (demo.game.coordinator.task?.phase === 'waiting_for_player') inputInHold += frame.length;
  }, 20);
  await pause(1000);
  await speak('greeting'); await pause(5000); await quiet();
  assert.equal(coordinator.task, null); assert.equal(demo.game.dialogue.draft, null);
  assert.ok(audioBytes > 0 && peak > 200);
  check('greeting produces spoken output without executing a game action');
  if (conversationFirst) {
    const deltaCount = () => report.live_events.filter((event) => /_transcript\.delta$/.test(event.type)).length;
    for (let round = 0; round < 2 && deltaCount() <= 60; round++) {
      await speak('conversation'); await pause(5000); await quiet();
    }
    report.pre_request_transcript_deltas = deltaCount();
    assert.ok(report.pre_request_transcript_deltas > 60, 'conversation must cross the previous sixty-delta limit');
    assert.equal(demo.game.dialogue.error, null); assert.equal(coordinator.task, null);
    check('over sixty real Live transcript deltas before first action do not disable voice requests');
  }
  const draft = await confirmed('hold'); assert.equal(draft.kind, 'request');
  await untilTask((task) => ['holding', 'waiting_for_player'].includes(task?.phase), 130000, 'real_hold');
  assert.equal(coordinator.operation.action.action, 'hold_plate');
  assert.equal(coordinator.operation.action.target_id, 'ai_plate');
  const held = await observe(); assert.equal(held.known_objects.find((o) => o.id === 'ai_plate').state.pressed, true);
  assert.equal(coordinator.task.state, 'running');
  check('spoken hold request confirms once, Qwen chooses hold_plate, NPC physically presses the authored AI plate');
  await quiet(); const beforeQuestion = audioBytes;
  await speak('progress'); await pause(5000); await quiet();
  assert.ok(audioBytes > beforeQuestion); assert.ok(inputInHold > 0);
  assert.equal(coordinator.task.state, 'running');
  check('Live receives and returns audio while NPC holds the plate; no premature completion');
  // Cancellation belongs before the one-shot exit completion. Passing the door
  // permanently removes hold_plate candidates in this authored puzzle instance.
  const callsBeforeCancel = report.decisions.length;
  const cancellation = await confirmed('cancel'); assert.equal(cancellation.kind, 'cancel');
  await untilTask((task) => task?.state === 'cancelled', 15000, 'cancel');
  assert.equal(coordinator.operation.result.confirmed, true);
  assert.equal(report.decisions.length, callsBeforeCancel);
  check('spoken cancellation after conversation stops the owned action without another model call');
  await playerStep('release_ai'); await quiet();
  await confirmed('hold'); await untilTask((task) => ['holding', 'waiting_for_player'].includes(task?.phase), 130000, 'second_hold');
  await playerStep('player_plate');
  await until(async () => (await observe()).known_objects.find((o) => o.id === 'door_01').state.open, 15000, 'door_open');
  assert.equal(coordinator.task.state, 'running');
  await playerStep('door_exit'); await untilTask((task) => task?.state === 'completed', 15000, 'passage');
  assert.equal(coordinator.task.result.held_until_passage, true);
  assert.equal(coordinator.task.result.player_passed, true);
  await pause(4000); await quiet();
  check('real Blueprint door and exit overlap complete the task and feedback reaches Live');
  assert.ok(audioBytes > 0 && peak > 200); assert.equal(live.backendUsage.size, 0);
  assert.ok(report.live_events.some((e) => e.type === 'session.commentary.appended'));
  await until(() => demo.game.dialogue.pending.size === 0, 15000, 'final_feedback_accepted');
  assert.equal(report.errors.length, 0);
  report.ok = true;
} catch (error) {
  report.ok = false; report.error = error.message; process.exitCode = 1;
  console.error(`FAIL ${error.message}`);
} finally {
  clearInterval(timer);
  report.final_game = demo.game.snapshot(); report.audio = { bytes_received: audioBytes, peak, input_bytes_while_holding: inputInHold };
  if (live) { await live.close(); report.live = live.snapshot(); }
  if (report.ok) {
    if (!report.live?.finalized || report.live.error || report.errors.length) {
      report.ok = false; report.error = report.live?.error || report.errors[0]?.code || 'live_finalization_missing'; process.exitCode = 1;
    } else check('Live session closes normally with final usage and no service errors');
  }
  control?.close();
  if (child && !exited) child.kill();
  await demo.close();
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`Evidence ${join(directory, 'report.json')}`);
}

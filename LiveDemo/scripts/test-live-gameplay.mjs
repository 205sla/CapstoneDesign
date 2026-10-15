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
import { dialogueGameFacts } from '../src/coordinator/dialogue-game-context.mjs';
import { checkMapAnswer, checkOpenDoorAnswer } from './game-answer-checks.mjs';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../../', import.meta.url));
const keyFile = arg('key-file');
const run = arg('run') ?? new Date().toISOString().replaceAll(/[^0-9]/g, '');
assert.match(run, /^[a-z0-9-]+$/);
const nativeUI = process.argv.includes('--native-ui');
const conversationFirst = process.argv.includes('--conversation-first');
const dropDelegations = process.argv.includes('--drop-delegations');
const mapMotion = process.argv.includes('--map-motion');
if (!nativeUI && !keyFile) throw new Error('Explicit --key-file is required');
const directory = join(root, 'Saved', 'AutoVoice20261011', run);
await mkdir(directory, { recursive: true });
const report = { date: new Date().toISOString(), evidence: 'real GPT Live/client delegation + real local Qwen + actual Unreal LV_Kyungmin; synthetic speech; automatic voice actions without confirmation; test player teleports',
  native_ui: nativeUI, conversation_first: conversationFirst, map_motion: mapMotion, fault_injection: dropDelegations ? 'drop real client delegations before adapter only' : null,
  dropped_delegations: [], checks: [], live_events: [], appends: [], decisions: [], tasks: [], execution: [], errors: [], audio_packets: [] };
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
    const packet = { at_ms: performance.now(), bytes: pcm.length };
    report.audio_packets.push(packet);
    let framePeak = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) framePeak = Math.max(framePeak, Math.abs(pcm.readInt16LE(i)));
    peak = Math.max(peak, framePeak);
    packet.peak = framePeak;
    if (framePeak > 200) lastOutput = Date.now();
  } else if (/transcript|delegation|appended/.test(event.type)) report.live_events.push({ at: Date.now(), ...event });
  else if (event.type === 'session.started') report.live_session_started = {
    at: Date.now(), id: event.session?.id, model: event.session?.model, delegation: event.session?.delegation };
  else if (event.type === 'error') report.errors.push({ type: event.type, code: event.error?.code, client_event_id: event.error?.client_event_id });
}
const diagnostics = new GameplayDiagnostics({ directory: join(directory, 'diagnostics'),
  metadata: { source_sha256: diagnosticSourceHashes(), fixture: 'automated synthetic speech; real Live/Qwen/Unreal' } });
report.map_context_events = [];
const recordDiagnostic = diagnostics.record.bind(diagnostics);
diagnostics.record = (event, data) => {
  if (event.startsWith('game_context.')) report.map_context_events.push({ at: Date.now(), event, ...data });
  return recordDiagnostic(event, data);
};
const demo = createDemoServer({ port: 0, diagnostics, env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_ID: 'qwen/qwen3-4b-2507', COORD_MODEL_TIMEOUT_MS: '120000' },
  nativeSessionFactory: (options) => {
    live = new NativeLiveSession(options);
    if (dropDelegations) {
      const createExecutor = live.createExecutor.bind(live);
      live.createExecutor = () => {
        const executor = createExecutor(), handle = executor.handle.bind(executor);
        executor.handle = event => {
          if (event.type === 'session.delegation.created' && event.delegation?.target === 'client') {
            report.dropped_delegations.push({ at: Date.now(), ...event }); return;
          }
          return handle(event);
        };
        return executor;
      };
    }
    const create = live.create.bind(live);
    live.create = (key) => {
      const promise = create(key);
      live.socket.on('message', (bytes) => { try { capture(JSON.parse(bytes)); } catch {} });
      return promise;
    };
    const send = live.send.bind(live);
    live.send = (event) => {
      if (event.type === 'session.start') report.live_session_requested = {
        model: event.session.model, delegation: event.session.delegation, instructions: event.session.instructions };
      if (/^session\.(thinking|commentary|instructions)\.append$/.test(event.type)) report.appends.push({ at: Date.now(), ...event });
      return send(event);
    };
    return live;
  } });
const port = await demo.listen();
// This test must never advance a voice request by invoking the legacy API.
demo.game.confirm = () => { throw new Error('confirmation_is_forbidden_in_auto_voice_test'); };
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
async function speak(name, fixture = 'AutoVoice20261011') {
  const wav = await readFile(join(root, 'Saved', fixture, 'speech', `${name}.wav`));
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
async function mapQuestion(name) {
  await quiet();
  const before = report.live_events.length, calls = report.decisions.length;
  await speak(name, 'MapContext20261011');
  await until(() => report.live_events.slice(before).some(e => e.type === 'session.output_transcript.delta'), 30000, `${name}_answer`);
  await pause(3000); await quiet();
  const events = report.live_events.slice(before);
  const result = { question: events.filter(e => e.type === 'session.input_transcript.delta').map(e => e.delta).join(''),
    answer: events.filter(e => e.type === 'session.output_transcript.delta').map(e => e.delta).join(''),
    observation: dialogueGameFacts(await observe()) };
  (report.map_questions ??= {})[name] = result;
  try {
    if (name === 'map') checkMapAnswer(result.answer, result.observation);
    else checkOpenDoorAnswer(result.answer, result.observation, result.question);
    result.passed = true;
  } catch (error) {
    // Preserve the strict answer verdict but finish collecting engine/timing
    // evidence. Any answer failure still fails the entire run at the end.
    result.passed = false; result.error = error.message;
    console.error(`ANSWER FAIL ${name}: ${error.message}`);
  }
  assert.equal(report.decisions.length, calls, 'a factual map question must not invoke the action AI');
  if (result.passed) check(`spoken ${name} question is answered from actual map facts without an action decision`);
}
async function spokenRequest(name) {
  const before = demo.game.dialogue?.lastRequest?.request_id;
  await speak(name);
  await until(() => demo.game.dialogue?.lastRequest && demo.game.dialogue.lastRequest.request_id !== before,
    25000, `automatic_${name}`);
  const request = structuredClone(demo.game.dialogue.lastRequest);
  assert.ok(['voice_delegated', 'voice_recovered'].includes(request.source));
  assert.equal(request.kind, name === 'cancel' && request.source === 'voice_delegated' ? 'cancel' : 'request');
  if (request.source === 'voice_recovered') {
    assert.equal(request.delegation_id, null);
    assert.ok(report.appends.some(e => e.type === 'session.thinking.append' && e.content.startsWith('[game_task unsubmitted]')), 'recovery is observable');
  } else assert.ok(report.live_events.some(e => e.type === 'session.delegation.created' && e.delegation?.id === request.delegation_id),
    'delegated request must identify a real upstream event');
  (report.automatic_requests ??= []).push(request);
  console.log(`Automatic request ${JSON.stringify(request.text)} (${request.kind})`);
  return request;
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
  // Windows may round a 20 ms interval up to ~31 ms. Pace PCM by elapsed
  // time, not callback count, or the service hears slowed/distorted speech.
  const audioStarted = performance.now(); let sentFrames = 0;
  timer = setInterval(() => {
    if (live?.state !== 'connected') return;
    const due = Math.floor((performance.now() - audioStarted) / 20);
    if (due - sentFrames > 25) { audioError = 'synthetic_audio_clock_stalled'; return; }
    while (sentFrames < due) {
      const frame = Buffer.alloc(960);
      if (inputOffset < input.length) { input.copy(frame, 0, inputOffset, Math.min(inputOffset + 960, input.length)); inputOffset += 960; }
      try {
        if (nativeUI) live.appendAudio(frame.toString('base64'));
        else control.send(JSON.stringify({ type: 'audio.input', audio: frame.toString('base64') }));
      } catch { audioError = 'synthetic_audio_transport_failed'; }
      if (demo.game.coordinator.task?.phase === 'waiting_for_player') inputInHold += frame.length;
      sentFrames++;
    }
    report.audio_pacing = { elapsed_ms: Math.round(performance.now() - audioStarted), pcm_ms: sentFrames * 20 };
  }, 10);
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
  if (mapMotion) {
    const began = Date.now();
    // Real view/distance changes exercise committed map updates (compact deltas
    // after the initial snapshot), not just unchanged heartbeats.
    // Five distinct positions per cycle avoid aliasing a two-position cycle
    // with the 2 s observation poll. Each cycle restores the original pose.
    for (let step = 0; step < 25; step++) {
      await playerStep(step % 5 === 4 ? 'restore_view' : 'change_view'); await pause(900);
    }
    report.map_motion_interval = { began, ended: Date.now() };
    const changed = report.map_context_events.filter(e => e.event === 'game_context.accepted' && !e.unchanged && e.at >= began);
    assert.ok(changed.length >= 5, 'motion must exercise repeated changed map deliveries');
    assert.ok(changed.some(e => e.update === 'delta'), 'real motion uses compact delta updates');
    check('actual camera and player motion exercise at least five changed map deliveries including compact deltas');
    await mapQuestion('map');
    assert.equal(coordinator.task, null);
  }
  const callsBeforeFirstHold = report.decisions.length;
  report.pre_action_decision_count = callsBeforeFirstHold;
  const request = await spokenRequest('hold'); assert.equal(request.kind, 'request');
  await untilTask((task) => ['holding', 'waiting_for_player'].includes(task?.phase), 130000, 'real_hold');
  assert.equal(coordinator.operation.action.action, 'hold_plate');
  assert.equal(coordinator.operation.action.target_id, 'ai_plate');
  const held = await observe(); assert.equal(held.known_objects.find((o) => o.id === 'ai_plate').state.pressed, true);
  assert.equal(coordinator.task.state, 'running');
  const firstCalls = callsBeforeFirstHold + (request.source === 'voice_recovered' ? 2 : 1);
  check('voice alone automatically reaches the same Qwen and NPC physically moves to and holds the authored AI plate');
  assert.equal(report.decisions.length, firstCalls);
  if (request.source === 'voice_recovered') assert.deepEqual(report.decisions.slice(callsBeforeFirstHold).map(d => d.input.request_phase), ['admission', 'selection']);
  await quiet(); const beforeQuestion = audioBytes;
  await speak('progress'); await pause(5000); await quiet();
  assert.ok(audioBytes > beforeQuestion); assert.ok(inputInHold > 0);
  assert.equal(coordinator.task.state, 'running');
  assert.equal(report.decisions.length, firstCalls);
  check('Live receives and returns audio while NPC holds the plate; no premature completion');
  // Cancellation belongs before the one-shot exit completion. Passing the door
  // permanently removes hold_plate candidates in this authored puzzle instance.
  const callsBeforeCancel = report.decisions.length;
  const cancellation = await spokenRequest('cancel');
  await untilTask((task) => task?.state === 'cancelled', cancellation.source === 'voice_recovered' ? 130000 : 15000, 'cancel');
  assert.equal(coordinator.operation.result.confirmed, true);
  assert.equal(report.decisions.length, callsBeforeCancel + (cancellation.source === 'voice_recovered' ? 1 : 0));
  check('spoken cancellation stops the owned action; recovered cancellation is admitted by the same action AI');
  await playerStep('release_ai');
  // An engine ACK can beat the asynchronous cancellation speech. Give that
  // response time to start before measuring a quiet gap for the next fixture.
  await pause(3500); await quiet();
  const second = await spokenRequest('hold'); await untilTask((task) => ['holding', 'waiting_for_player'].includes(task?.phase), 130000, 'second_hold');
  assert.equal(report.decisions.length, callsBeforeCancel + (cancellation.source === 'voice_recovered' ? 1 : 0) + (second.source === 'voice_recovered' ? 2 : 1));
  await playerStep('player_plate');
  await until(async () => (await observe()).known_objects.find((o) => o.id === 'door_01').state.open, 15000, 'door_open');
  assert.equal(coordinator.task.state, 'running');
  if (mapMotion) { await pause(3500); await mapQuestion('door'); assert.equal(coordinator.task.state, 'running'); }
  await playerStep('door_exit'); await untilTask((task) => task?.state === 'completed', 15000, 'passage');
  assert.equal(coordinator.task.result.held_until_passage, true);
  assert.equal(coordinator.task.result.player_passed, true);
  await pause(4000); await quiet();
  check('real Blueprint door and exit overlap complete the task and feedback reaches Live');
  assert.ok(audioBytes > 0 && peak > 200); assert.equal(live.backendUsage.size, 0);
  assert.ok(report.live_events.some((e) => e.type === 'session.commentary.appended'));
  await until(() => demo.game.dialogue.pending.size === 0, 15000, 'final_feedback_accepted');
  assert.equal(report.errors.length, 0);
  const acceptedMaps = report.map_context_events.filter(e => e.event === 'game_context.accepted');
  report.map_context_health = { accepted: acceptedMaps.length,
    changed: acceptedMaps.filter(e => !e.unchanged).length,
    unavailable: report.map_context_events.filter(e => e.event === 'game_context.unavailable'),
    max_accept_age_ms: Math.max(...acceptedMaps.map(e => e.at - Date.parse(e.observed_at))) };
  assert.ok(acceptedMaps.length > 0, 'map context was actually acknowledged');
  assert.equal(report.map_context_health.unavailable.length, 0, 'healthy engine path must not send unavailable, even transiently');
  assert.ok(report.map_context_health.max_accept_age_ms <= demo.game.coordinator.config.observationMaxAgeMs);
  check('all real map snapshots stay fresh; no stale or out-of-order unavailable is sent');
  if (dropDelegations) {
    assert.equal(report.automatic_requests.length, 3);
    assert.ok(report.automatic_requests.every(request => request.source === 'voice_recovered' && request.delegation_id === null));
    if (report.dropped_delegations.length) check('deliberately lost real delegation events recover all three requests without fake IDs or duplicate execution');
    else {
      report.fault_not_exercised = 'upstream generated no delegation events; natural omission recovered all three requests';
      console.log(`NOTE ${report.fault_not_exercised}`);
    }
  }
  assert.ok(Object.values(report.map_questions ?? {}).every(question => question.passed), 'strict map answer checks failed; timing and gameplay results retained');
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

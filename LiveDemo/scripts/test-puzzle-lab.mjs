// Actual authored Puzzle Lab + real local Qwen. --key-file also opts into a
// billable Live test using synthetic Korean PCM, not a human microphone.
// Owned Unreal process only; explicit player placement for two-plate testing,
// no NPC teleportation, asset saves, or manufactured device state.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { once } from 'node:events';
import WebSocket from 'ws';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { GameplayDiagnostics, diagnosticSourceHashes } from '../src/diagnostics.mjs';
import { testMovementFollowups } from './test-movement-followups.mjs';
import { testVoiceReliabilityEngine } from './test-voice-reliability-engine.mjs';
import { testNaturalCooperationEngine } from './test-natural-cooperation-engine.mjs';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../../', import.meta.url));
const run = arg('run') || 'baseline';
assert.match(run, /^[a-z0-9-]+$/);
const directory = arg('output') ? resolve(arg('output')) : join(root, 'Saved/PuzzleLabFix20261015', run), keyFile = arg('key-file');
await mkdir(dirname(directory), { recursive: true });
await mkdir(directory); // Exclusive reservation before any child, server, or model starts.
const dropDelegations = process.argv.includes('--drop-delegations');
const transcriptRecovery = process.argv.includes('--transcript-recovery');
const humanRegression = process.argv.includes('--human-voice-regression');
const movementFollowup = process.argv.includes('--movement-followup');
const voiceReliability = process.argv.includes('--voice-reliability');
const naturalCooperation = process.argv.includes('--natural-cooperation');
const conversationBoundaries = process.argv.includes('--conversation-boundaries');
const startupOnly = process.argv.includes('--startup-only');
const executionFeedback = process.argv.includes('--execution-feedback');
const dropFirstFeedback = process.argv.includes('--drop-first-feedback');
assert.ok(!dropFirstFeedback || executionFeedback, 'feedback fault injection requires execution feedback mode');
assert.ok(!executionFeedback || (conversationBoundaries && keyFile), 'execution feedback requires actual Live conversation boundary mode');
assert.ok(!startupOnly || (conversationBoundaries && keyFile), 'startup-only requires actual Live conversation boundary mode');
assert.ok(!naturalCooperation || transcriptRecovery, 'natural cooperation uses explicit final transcript replay');
assert.ok(!voiceReliability || transcriptRecovery, 'voice reliability requires transcript recovery mode');
assert.ok(!movementFollowup || transcriptRecovery, 'movement follow-up requires transcript recovery mode');
assert.ok(!humanRegression || transcriptRecovery, 'human wording regression requires transcript recovery mode');
assert.ok(!(keyFile && transcriptRecovery), 'transcript replay and actual Live are separate runs');
const speechDirectory = join(root, 'Saved/PuzzleLabFix20261015/speech');
const voiceCases = (arg('voice-cases') || 'wait:wait,lever:interact').split(',').map(value => value.split(':'));
for (const [name, action] of voiceCases) { assert.match(name, /^[a-z-]+$/); assert.ok(['wait', 'interact', 'move_to', 'occupy_plate', 'none', 'status'].includes(action)); }
if (keyFile) for (const name of ['greeting', 'map', ...voiceCases.map(c => c[0])])
  await readFile(join(speechDirectory, `${name}.wav`));
const report = { at: new Date().toISOString(), evidence: 'actual authored LV_PuzzleLab + real local Qwen; optional real Live with synthetic Korean PCM; no physical microphone/speaker certification',
  trials: [], decisions: [], tasks: [], execution: [], live_events: [], service_errors: [], map_events: [], speech_events: [], transcribed_inputs: [] };
report.rendering = 'NullRHI; native voice UI and engine audio output disabled';
report.human_microphone = false;
report.execution_feedback = executionFeedback;
report.fault_injection = dropDelegations ? 'drop real client delegations before dialogue adapter only' : null;
if (dropFirstFeedback) report.fault_injection = 'drop the first completion commentary before the Live socket; preserve actual model output and engine results';
report.dropped_delegations = [];
report.transcript_replay = transcriptRecovery;
report.action_model = { id: arg('model') || 'qwen/qwen3-4b-2507', profile: arg('profile') || 'default', reasoning: arg('reasoning') || null, max_tokens: Number(arg('max-tokens') || 256) };
report.preflight_replans = Number(arg('replans') || 0);
report.evidence = 'actual authored LV_PuzzleLab + selected local action model; transcript replay and real Live are separate; no physical microphone/speaker certification';
report.source_sha256 = {};
for (const path of ['Content/Maps/LV_PuzzleLab.umap', 'Content/Kyungmin/BP/BP_LabPlate.uasset', 'Source/CapstoneDesign/PuzzleLabAIBridge.cpp',
  'LiveDemo/src/coordinator/chat-action-model.mjs', 'LiveDemo/src/coordinator/voice-model-profile.mjs', 'LiveDemo/src/coordinator/voice-turn-buffer.mjs', 'LiveDemo/src/coordinator/dialogue-adapter.mjs',
  'LiveDemo/src/coordinator/coordinator.mjs', 'LiveDemo/src/coordinator/contracts.mjs', 'LiveDemo/scripts/test-movement-followups.mjs', 'LiveDemo/prompts/game-live.ko.txt',
  'LiveDemo/scripts/test-puzzle-lab.mjs', 'LiveDemo/scripts/test-voice-reliability-engine.mjs', 'LiveDemo/scripts/puzzle-lab-fixture.py',
  'LiveDemo/src/native-live-session.mjs', 'LiveDemo/src/microphone-utterances.mjs', 'LiveDemo/src/realtime-transcription.mjs']) {
  const bytes = await readFile(join(root, path)); report.source_sha256[path] = createHash('sha256').update(bytes).digest('hex');
  if (path.startsWith('LiveDemo/scripts/')) await writeFile(join(directory, path.split('/').at(-1)), bytes);
}
let live, child, control, exited = false, timer, input = Buffer.alloc(0), offset = 0, audioBytes = 0, peak = 0, lastVoiced = 0, audioError;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 30000, label = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    if (exited) throw new Error('owned_game_exited');
    if (audioError) throw new Error(audioError);
    await pause(100);
  }
  throw new Error(`timeout_${label}`);
}
async function save() { await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2)); }
const diagnostics = new GameplayDiagnostics({ directory: join(directory, 'diagnostics'), metadata: { source_sha256: diagnosticSourceHashes(), fixture: report.evidence } });
const record = diagnostics.record.bind(diagnostics);
diagnostics.record = (event, data) => {
  if (event.startsWith('game_context.')) report.map_events.push({ at: Date.now(), event, ...data });
  if (event.startsWith('speech.') || event === 'status.query') report.speech_events.push({ at: Date.now(), event, ...data });
  return record(event, data);
};
const demo = createDemoServer({ port: 0, diagnostics,
  env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_ID: report.action_model.id, ACTION_MODEL_PROFILE: report.action_model.profile,
    COORD_DEFER_INITIAL_CONTEXT: process.argv.includes('--defer-initial-context')?'1':'0',
    ACTION_MODEL_REASONING_EFFORT: report.action_model.reasoning || '', ACTION_MODEL_MAX_OUTPUT_TOKENS: String(report.action_model.max_tokens),
    COORD_PREFLIGHT_REPLANS: String(report.preflight_replans), COORD_MODEL_TIMEOUT_MS: '120000' },
  nativeSessionFactory: options => {
    live = new NativeLiveSession({ ...options, onEvent: event => {
      if (event.type === 'transcript' && event.speaker === 'user' && event.source === 'completed_transcription')
        report.transcribed_inputs.push({ at: Date.now(), text: event.delta, item_id: event.item_id, utterance_id: event.utterance_id });
      if (event.type === 'transcript' && event.speaker === 'ai')
        (report.delivered_ai_transcripts ??= []).push({ at: Date.now(), text: event.delta });
      if (event.type === 'audio.output') {
        const pcm = Buffer.from(event.audio, 'base64');
        let voiced = false;
        for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > 200) { voiced = true; break; }
        if (voiced) report.last_delivered_voice_at = Date.now();
      }
      options.onEvent(event);
    } });
    if (dropFirstFeedback) {
      const send = live.send.bind(live);
      live.send = event => {
        const notice = live.executor?.speechNotice?.snapshot();
        if (!report.dropped_feedback && event.type === 'session.commentary.append' && notice?.reason === 'completion' && notice.attempts === 1) {
          report.dropped_feedback = { at: Date.now(), event_id: event.event_id, notice_id: notice.id, content: event.content };
          return;
        }
        return send(event);
      };
    }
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
    const socketFactory = live.socketFactory;
    live.socketFactory = (url, options) => {
      const socket = socketFactory(url, options);
      socket.on('message', bytes => {
        let e; try { e = JSON.parse(bytes); } catch { return; }
        if (e.type === 'session.output_audio.delta') {
          const pcm = Buffer.from(e.delta, 'base64'); audioBytes += pcm.length;
          let packetPeak = 0;
          for (let i = 0; i + 1 < pcm.length; i += 2) packetPeak = Math.max(packetPeak, Math.abs(pcm.readInt16LE(i)));
          peak = Math.max(peak, packetPeak); if (packetPeak > 200) lastVoiced = Date.now();
        } else if (/transcript|delegation|appended/.test(e.type)) report.live_events.push({ at: Date.now(), ...e });
        else if (e.type === 'session.started') report.live_started = { model: e.session?.model, id: e.session?.id };
        else if (e.type === 'error') report.service_errors.push({ code: e.error?.code });
      });
      return socket;
    };
    return live;
  } });
const port = await demo.listen(); report.port = port;
async function fixture(step, extra = {}) {
  const id = randomUUID();
  await writeFile(join(directory, 'command.json'), JSON.stringify({ id, step, ...extra }));
  let result;
  await until(async () => { try { result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8')); return result.id === id; } catch { return false; } }, 12000, `fixture_${step}`);
  assert.equal(result.ok, true, JSON.stringify(result)); return result;
}
async function observe() { return demo.game.transport.observationProvider.getObservation(demo.game.coordinator.context, {}); }
async function trial(name, work) {
  const entry = { name, began: Date.now(), input_start: report.transcribed_inputs.length, decision_start: report.decisions.length, execution_start: report.execution.length, live_event_start: report.live_events.length };
  report.trials.push(entry); console.log(`START ${name}`);
  try { await work(entry); entry.ok = true; }
  catch (e) { entry.ok = false; entry.error = e.message; console.log(`FAIL ${name}: ${e.message}`); }
  entry.ended = Date.now();
  if (name.startsWith('voice_')) entry.transcripts = report.live_events.slice(entry.live_event_start).filter(e => /transcript/.test(e.type));
  entry.task = structuredClone(demo.game.coordinator?.task);
  try { entry.engine = await fixture('inspect'); entry.observation = await observe(); } catch (e) { entry.inspect_error = e.message; }
  console.log(`${entry.ok ? 'PASS' : 'RESULT'} ${name}`); await save(); return entry;
}
async function localRequest(text, action, label) {
  const previous = demo.game.coordinator.task?.task_id;
  await fixture('submit', { text });
  await until(() => demo.game.coordinator.task?.task_id !== previous && demo.game.coordinator.task &&
    ['completed', 'failed', 'cancelled', 'unknown', 'asking'].includes(demo.game.coordinator.task.state), 150000, 'local_terminal');
  const task = demo.game.coordinator.task;
  assert.equal(task.state, 'completed', JSON.stringify(task));
  assert.equal(demo.game.coordinator.operation?.action.action, action);
  if (label) {
    const observation = await observe();
    const object = observation.known_objects.find(o => o.label === label);
    assert.ok(object, `${label} is observed`);
    assert.equal(demo.game.coordinator.operation.action.target_id, object.id);
  }
  return task;
}
function pcm(wav) {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4), type = wav.toString('ascii', at, at + 4);
    if (type === 'fmt ') { assert.equal(wav.readUInt16LE(at + 8), 1); assert.equal(wav.readUInt16LE(at + 10), 1); assert.equal(wav.readUInt32LE(at + 12), 24000); assert.equal(wav.readUInt16LE(at + 22), 16); }
    if (type === 'data') return wav.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size % 2);
  }
  throw new Error('no_pcm_data');
}
async function speak(name) {
  input = pcm(await readFile(join(speechDirectory, `${name}.wav`))); offset = 0;
  await until(() => offset >= input.length, 20000, `speech_${name}`);
}
async function quiet() { await pause(2500); await until(() => Date.now() - lastVoiced > 2800, 40000, 'speech_quiet'); }
try {
  const env = { ...process.env, CAPSTONE_PUZZLE_LAB_TEST_DIR: directory }; delete env.OPENAI_API_KEY;
  child = spawn('C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
    [join(root, 'CapstoneDesign.uproject'), '/Game/Maps/LV_PuzzleLab', '-game', '-nullrhi', '-unattended', '-nosound', '-nosplash',
      '-GPTLiveCoordinator', '-GPTLiveNoVoice', `-GPTLivePort=${port}`, `-abslog=${join(directory, 'unreal.log')}`,
      '-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/puzzle-lab-fixture.py').replaceAll('\\', '/')}'`],
    { cwd: root, windowsHide: true, stdio: 'ignore', env });
  report.owned_pid = child.pid; child.on('exit', () => { exited = true; }); child.on('error', () => { exited = true; });
  await until(() => demo.game.coordinator, 180000, 'game');
  report.initial_engine = await fixture('isolate_input');
  const coordinator = demo.game.coordinator;
  coordinator.on('decision_input', value => report.decisions.push({ at: Date.now(), input: structuredClone(value) }));
  coordinator.on('decision_response', value => Object.assign(report.decisions.at(-1), { response: structuredClone(value), ended: Date.now() }));
  coordinator.on('update', value => report.tasks.push({ at: Date.now(), ...value }));
  demo.game.transport.on('execution', value => report.execution.push({ at: Date.now(), ...value }));
  report.initial_observation = await observe(); report.model_kind = demo.game.modelKind;
  assert.equal(report.initial_observation.map_id, 'puzzle_lab'); assert.equal(report.model_kind, 'chat_completions');
  await save(); console.log(`CONNECTED actual Puzzle Lab, ${report.initial_observation.known_objects.length} objects`);
  if (!process.argv.includes('--voice-only') && !transcriptRecovery) {
    await trial('plate_observation', async () => {
      for (const label of ['BP_LabPlate', 'BP_LabPlate2']) {
        const target = report.initial_observation.known_objects.find(o => o.label === label);
        assert.ok(target, `${label} observed`);
        assert.ok(report.initial_observation.available_actions.some(a => a.action === 'occupy_plate' && a.target_id === target.id));
        assert.equal(report.initial_observation.available_actions.filter(a => a.target_id === target.id).length, 1,
          'plate entry must always verify contact, including a simple movement request');
      }
    });
    await trial('local_wait', async () => { await localRequest('여기서 1초 기다려.', 'wait'); });
    report.navigation_before = await fixture('navigation_probe');
    await trial('local_lever', async () => { await localRequest('BP_LabLever 레버를 작동시켜 줘.', 'interact', 'BP_LabLever');
      const e = await fixture('inspect'); assert.equal(e.devices.find(d => d.label === 'BP_LabLever').active, true); assert.equal(e.devices.find(d => d.label === 'BP_LabDoor').satisfied, true); });
    await trial('open_door_navigation', async () => {
      await until(async () => { report.navigation_after_lever = await fixture('navigation_probe');
        const p = report.navigation_after_lever.navigation.find(p => p.target === 'BP_LabButton');
        return p.valid && !p.partial; }, 10000, 'door_navigation');
    });
    await trial('local_button', async () => { await localRequest('BP_LabButton 버튼을 눌러 줘.', 'interact', 'BP_LabButton');
      const e = await fixture('inspect'); assert.equal(e.devices.find(d => d.label === 'BP_LabButton').active, true); assert.equal(e.devices.find(d => d.label === 'BP_LabDoor2').satisfied, true);
      await pause(6000); const expired = await fixture('inspect'); assert.equal(expired.devices.find(d => d.label === 'BP_LabButton').active, false); });
    await trial('local_plate', async () => {
      await localRequest('BP_LabButton 버튼을 눌러 줘.', 'interact', 'BP_LabButton');
      await until(async () => { const e = await fixture('navigation_probe'); const p = e.navigation.find(p => p.target === 'BP_LabPlate'); return p.valid && !p.partial; }, 3000, 'second_door_navigation');
      await localRequest('BP_LabPlate 발판 위로 가서 밟고 있어 줘.', 'occupy_plate', 'BP_LabPlate');
      const plate = (await fixture('inspect')).devices.find(d => d.label === 'BP_LabPlate');
      assert.equal(plate.active, true); assert.equal(plate.overlapping_npc, true);
    });
    await trial('two_plate_door_and_release', async entry => {
      entry.player_placement = [-2280, -325, -100];
      await fixture('place_player', { position: entry.player_placement });
      await until(async () => (await fixture('inspect')).devices.find(d => d.label === 'BP_LabDoor3').satisfied, 5000, 'two_plates');
      entry.both_occupied = await fixture('inspect');
      await fixture('place_player', { position: [-2100, 0, -100] });
      await until(async () => { const e = await fixture('inspect'); return !e.devices.find(d => d.label === 'BP_LabPlate2').active && !e.devices.find(d => d.label === 'BP_LabDoor3').satisfied; }, 5000, 'player_release');
      await localRequest('BP_LabPlate2 발판 위로 가서 밟고 있어 줘.', 'occupy_plate', 'BP_LabPlate2');
      const e = await fixture('inspect');
      assert.equal(e.devices.find(d => d.label === 'BP_LabPlate').active, false);
      assert.equal(e.devices.find(d => d.label === 'BP_LabPlate2').overlapping_npc, true);
      assert.equal(e.devices.find(d => d.label === 'BP_LabDoor3').satisfied, false);
    });
  }
  if (movementFollowup) await testMovementFollowups({ demo, coordinator, report, trial, fixture, observe, until, pause });
  if (voiceReliability) await testVoiceReliabilityEngine({ demo, coordinator, report, trial, fixture, observe, until, pause });
  if (naturalCooperation) await testNaturalCooperationEngine({ demo, coordinator, report, trial, fixture, observe, until, pause });
  if (transcriptRecovery && !movementFollowup && !voiceReliability && !naturalCooperation) {
    // No external API in this mode: only synthetic transcript events through
    // the real watchdog, actual local Qwen, and actual Unreal execution.
    let dialogue;
    dialogue = demo.game.createDialogue({ timelineNow: () => 0, send(event) {
      queueMicrotask(() => dialogue.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
    } });
    let offset = 10000;
    const recoveryCases = humanRegression ? [
      ['clipped', '레버 좀 닫', 'ask'],
      ['already_closed', '레버 좀 닫아봐.', 'no_action'],
      ['open', '레버를 열어봐', 'interact', true],
      ['negative_correction', '레버 좀 닫아봐. 아니, 닫지 마', 'keep_current'],
      ['close', '레버 좀 닫아봐', 'interact', false],
      ['information', '레버의 현재 상태를 설명해 줘.', 'keep_current'],
    ] : [
      ['wait', '지금 여기서 1초 동안 기다려줘.', 'wait'],
      ['lever', '레버를 작동시켜줘.', 'interact'],
      ['button', '버튼을 눌러 주세요.', 'interact'],
    ];
    for (const [name, text, action, desiredActive] of recoveryCases) {
      await trial(`recovered_transcript_${name}`, async entry => {
        const previous = coordinator.task?.task_id, start = report.execution.length, calls = report.decisions.length;
        const beforeEngine = await fixture('inspect');
        const priorRequest = dialogue.lastRequest?.request_id;
        dialogue.handle({ type: 'session.input_transcript.delta', event_id: randomUUID(), delta: text, start_ms: offset, end_ms: offset + 2000 });
        await until(() => dialogue.lastRequest?.request_id && dialogue.lastRequest.request_id !== priorRequest, 15000, `recovery_submit_${name}`);
        const requestId = dialogue.lastRequest.request_id;
        if (['ask', 'no_action', 'keep_current'].includes(action)) {
          await until(() => (coordinator.admission?.command_id === requestId && ['asking', 'unchanged'].includes(coordinator.admission.state)) ||
            (coordinator.task?.command_id === requestId && ['asking', 'unchanged', 'failed', 'completed'].includes(coordinator.task.state)), 45000, `recovery_nonaction_${name}`);
          assert.equal(report.execution.length, start, 'clipped, negated, information or already-satisfied request must not execute');
          const result = coordinator.task?.command_id === requestId ? coordinator.task : coordinator.admission;
          assert.ok(['asking', 'unchanged'].includes(result.state), JSON.stringify(result));
          if (action === 'ask') assert.equal(result.state, 'asking');
          if (action === 'keep_current') assert.equal(result.state, 'unchanged');
          const afterEngine = await fixture('inspect');
          assert.equal(afterEngine.devices.find(d => d.label === 'BP_LabLever').active, beforeEngine.devices.find(d => d.label === 'BP_LabLever').active);
          entry.request = structuredClone(dialogue.lastRequest); entry.admission = structuredClone(coordinator.admission);
          return;
        }
        await until(() => coordinator.task?.task_id !== previous && coordinator.task && ['completed', 'failed', 'asking'].includes(coordinator.task.state), 45000, `recovery_${name}`);
        assert.equal(coordinator.task.state, 'completed', JSON.stringify(coordinator.task));
        assert.equal(coordinator.operation.action.action, action);
        assert.equal(dialogue.lastRequest.source, 'voice_recovered');
        if (desiredActive !== undefined) {
          const actual = await fixture('inspect');
          assert.equal(actual.devices.find(d => d.label === 'BP_LabLever').active, desiredActive);
          assert.equal(coordinator.operation.action.target_id, (await observe()).known_objects.find(o => o.label === 'BP_LabLever').id);
        }
        assert.deepEqual(report.decisions.slice(calls).map(d => d.input.request_phase), ['admission', 'selection']);
        entry.request = structuredClone(dialogue.lastRequest);
        // A delayed duplicate handoff must not repeat the interaction.
        dialogue.handle({ type: 'session.delegation.created', delegation: { id: randomUUID(), target: 'client' }, offset_ms: offset + 2200 });
        await pause(2000);
        assert.equal(report.execution.slice(start).filter(e => e.status === 'accepted').length, 1);
      });
      offset += 20000;
    }
    dialogue.dispose();
  }
  if (keyFile) {
    await trial('live_connect', async () => {
      control = new WebSocket(`ws://127.0.0.1:${port}/native`, { headers: { 'X-GPTLive-Native': '1' } }); await once(control, 'open');
      control.on('message', bytes => { try { const e = JSON.parse(bytes); if (e.type === 'error') report.service_errors.push({ code: e.code }); } catch {} });
      let key = (await readFile(keyFile, 'utf8')).trim(); control.send(JSON.stringify({ type: 'voice.start', api_key: key })); key = '';
      await until(() => live?.state === 'connected' || live?.error, 30000, 'live_start'); assert.equal(live.state, 'connected', live.error);
      const began = performance.now(); let sent = 0;
      timer = setInterval(() => {
        if (live?.state !== 'connected') return;
        const due = Math.floor((performance.now() - began) / 20);
        if (due - sent > 25) { audioError = 'synthetic_audio_clock_stalled'; return; }
        while (sent < due) {
          const frame = Buffer.alloc(960);
          if (offset < input.length) { input.copy(frame, 0, offset, Math.min(offset + 960, input.length)); offset += 960; }
          control.send(JSON.stringify({ type: 'audio.input', audio: frame.toString('base64') })); sent++;
        }
      }, 10);
    });
    if (live?.state === 'connected' && conversationBoundaries) {
      await trial('voice_startup_silence', async entry => {
        entry.duration_ms = 20000;
        await pause(entry.duration_ms);
        entry.raw_ai_text = report.live_events.filter(e => e.type === 'session.output_transcript.delta').map(e => e.delta).join('');
        entry.raw_last_voiced_at = lastVoiced;
        entry.delivered_ai_text = (report.delivered_ai_transcripts ?? []).map(e => e.text).join('');
        assert.equal(entry.delivered_ai_text.trim(), '', 'no assistant caption before the first human speech');
        assert.equal(report.last_delivered_voice_at, undefined, 'no voiced output before human speech');
        assert.equal(report.execution.length, 0);
        assert.equal(entry.raw_ai_text.trim(), '', 'model itself should wait rather than merely having its speech hidden');
        assert.equal(lastVoiced, 0, 'upstream PCM must also remain unvoiced before the first user speech');
      });
    }
    if (live?.state === 'connected' && !startupOnly) {
      // Start scripted speech after the initial observation is acknowledged;
      // connecting the socket alone does not prove context delivery is ready.
      if (!live.speech) await until(() => report.map_events.some(e => e.event === 'game_context.accepted'), 30000, 'initial_map_ack');
      await quiet();
      await trial('voice_greeting', async entry => {
        const before = report.live_events.length, executions = report.execution.length, bytes = audioBytes;
        await speak('greeting'); await until(() => report.live_events.slice(before).some(e => e.type === 'session.output_transcript.delta'), 30000, 'greeting'); await quiet();
        entry.transcripts = report.live_events.slice(before).filter(e => /transcript/.test(e.type));
        assert.ok(audioBytes > bytes && peak > 200); assert.equal(report.execution.length, executions);
        const heard = live.speech ? report.transcribed_inputs.slice(entry.input_start).map(e => e.text).join(' ') :
              entry.transcripts.filter(e => e.type === 'session.input_transcript.delta').map(e => e.delta).join('');
        assert.match(heard, /안녕|말.*들리/, 'greeting speech must be recognized, not just answered');
        const liveHeard = entry.transcripts.filter(e=>e.type==='session.input_transcript.delta').map(e=>e.delta).join('');
        assert.match(liveHeard,/안녕|말.*들리/,'Live itself must receive the first utterance; unrelated map narration is not a greeting pass');
        await until(() => report.map_events.some(e => e.event === 'game_context.accepted'), 30000, 'first_speech_map_ack');
      });
      await trial('voice_map_delivery_and_response', async entry => {
        const before = report.live_events.length, executions = report.execution.length;
        await speak('map'); await until(() => report.live_events.slice(before).some(e => e.type === 'session.output_transcript.delta'), 30000, 'map_answer'); await quiet();
        entry.transcripts = report.live_events.slice(before).filter(e => /transcript/.test(e.type));
        assert.equal(report.execution.length, executions); assert.ok(report.map_events.some(e => e.event === 'game_context.accepted'));
      });
      for (const [name, action] of voiceCases) {
        await trial(`voice_${name}`, async entry => {
          const initialEngine = await fixture('inspect');
          const previous = coordinator.task?.task_id, before = report.live_events.length;
          const executionStart = report.execution.length;
          const decisionStart = report.decisions.length, noticeBefore = demo.game.dialogue.speechNotice.snapshot()?.id;
          await speak(name);
          if (action === 'status') {
            await until(() => demo.game.dialogue.speechNotice.snapshot()?.reason === 'status_query' &&
              demo.game.dialogue.speechNotice.snapshot()?.id !== noticeBefore, 30000, 'read_only_status_query');
            await until(() => demo.game.dialogue.speechNotice.snapshot()?.state !== 'pending', 22000, 'status_speech');
            entry.feedback = demo.game.dialogue.speechNotice.snapshot();
            assert.equal(entry.feedback.state, 'speech_observed', JSON.stringify(entry.feedback));
            assert.equal(entry.feedback.kind, name.startsWith('arrival') ? 'arrived' : 'interacted');
            assert.equal(coordinator.task?.task_id, previous, 'status question preserves task identity');
            assert.equal(report.decisions.length, decisionStart, 'status question does not call action AI');
            assert.equal(report.execution.length, executionStart, 'status question does not re-execute');
            entry.terminal_engine = await fixture('inspect');
            assert.ok(entry.terminal_engine.npc.position.every((v, i) => Math.abs(v-initialEngine.npc.position[i]) < 1));
            await quiet();
            entry.transcripts = report.live_events.slice(before).filter(e => /transcript/.test(e.type));
            return;
          }
          if (action === 'none') {
            await pause(14000); await quiet();
            assert.equal(report.execution.length, executionStart, 'informational/negated request must not execute');
            const currentEngine = await fixture('inspect');
            assert.ok(currentEngine.npc.position.every((value, i) => Math.abs(value - initialEngine.npc.position[i]) < 1));
            const heard = live.speech ? report.transcribed_inputs.slice(entry.input_start).map(e => e.text).join(' ') :
              report.live_events.slice(before).filter(e => e.type === 'session.input_transcript.delta').map(e => e.delta).join('');
            assert.match(heard, name === 'do-not-press' ? /누르지\s*마/ : name === 'human-negate' ? /닫지\s*마/ :
              name === 'button-question' ? /버튼.*어디|버튼.*어딨어/ : /설명/, 'non-action control must retain its actual spoken meaning');
            if (name === 'button-question') {
              assert.equal((await observe()).known_objects.some(o=>o.label==='BP_LabButton'&&o.visibility==='visible'),false);
              const answer=report.live_events.slice(before).filter(e=>e.type==='session.output_transcript.delta').map(e=>e.delta).join('');
              assert.match(answer,/버튼.*(?:안\s*보|보이지\s*않|없)/);
              assert.doesNotMatch(answer,/\d+(?:[.]\d+)?\s*(?:미터|m)/,'an unseen button has no observed distance');
              assert.equal(coordinator.task?.state,'unchanged');
            }
            return;
          }
          await until(() => coordinator.task && coordinator.task.task_id !== previous, 30000, `voice_${name}_submission`);
          await until(() => coordinator.task?.task_id !== previous && coordinator.task && ['completed', 'failed', 'asking', 'unknown', 'unchanged'].includes(coordinator.task.state), 150000, `voice_${name}_terminal`);
          entry.terminal_engine = await fixture('inspect');
          if (name !== 'wait-explicit') assert.equal(coordinator.task.state, 'completed', JSON.stringify(coordinator.task));
          if (['lever', 'button', 'human-open', 'human-close'].includes(name)) {
            const label = name === 'button' ? 'BP_LabButton' : 'BP_LabLever';
            const target = (await observe()).known_objects.find(o => o.label === label);
            assert.equal(coordinator.operation?.action.target_id, target.id);
            assert.equal(entry.terminal_engine.devices.find(d => d.label === label).active, name !== 'human-close');
          }
          if (['lever-again', 'lever-operate'].includes(name)) {
            const target = (await observe()).known_objects.find(o => o.label === 'BP_LabLever');
            assert.equal(coordinator.operation?.action.target_id, target.id);
            assert.equal(coordinator.operation?.result?.interaction_applied, true);
            assert.equal(entry.terminal_engine.devices.find(d => d.label === 'BP_LabLever').active,
              !initialEngine.devices.find(d => d.label === 'BP_LabLever').active, 'operate toggles exactly once');
          }
          if (['plate-right', 'plate-left'].includes(name)) {
            const observation = await observe();
            const targets = observation.known_objects.filter(o => o.kind === 'pressure_plate' &&
              (name === 'plate-right' ? o.view_context.player_right_m > 0 : o.view_context.player_right_m < 0));
            assert.equal(targets.length, 1, 'player-relative plate identity must be unambiguous');
            assert.equal(coordinator.operation?.action.target_id, targets[0].id);
            const plate = entry.terminal_engine.devices.find(d => d.label === targets[0].label);
            assert.equal(plate.active, true); assert.equal(plate.overlapping_npc, true);
            const other = entry.terminal_engine.devices.find(d => d.mode?.includes('HOLD') && d.label !== plate.label);
            assert.ok(other); assert.equal(other.active, false, 'departed plate must release');
          }
          if (executionFeedback) {
            await until(() => demo.game.dialogue.speechNotice.snapshot()?.state !== 'pending', 22000, 'completion_speech');
            entry.feedback = demo.game.dialogue.speechNotice.snapshot();
            assert.equal(entry.feedback?.operation_id, coordinator.operation.operation_id);
            assert.equal(entry.feedback?.state, 'speech_observed', JSON.stringify(entry.feedback));
          }
          await quiet(); entry.transcripts = report.live_events.slice(before).filter(e => /transcript/.test(e.type));
          if (conversationBoundaries) {
            entry.raw_ai_text = entry.transcripts.filter(e => e.type === 'session.output_transcript.delta').map(e => e.delta).join('');
            assert.doesNotMatch(entry.raw_ai_text, /레버\s*(?:다시\s*)?조작해\s*줘|레버를?\s*어떻게\s*조작할까/,
              'assistant must neither echo user command nor ask how to perform a complete operate request');
          }
          entry.request = structuredClone(demo.game.dialogue.lastRequest);
          assert.ok(['voice_delegated', 'voice_recovered', 'voice_transcribed'].includes(entry.request.source));
          if (dropDelegations) assert.equal(entry.request.source, 'voice_recovered');
          // An already-idle NPC can correctly keep its position for the vague
          // "briefly wait here" comparison. Exact one-second wait stays strict.
          if (name === 'wait-explicit' && coordinator.task.state === 'unchanged') {
            const currentEngine = await fixture('inspect');
            assert.ok(currentEngine.npc.velocity.every(value => Math.abs(value) < 0.01));
            assert.ok(currentEngine.npc.position.every((value, i) => Math.abs(value - initialEngine.npc.position[i]) < 1));
            entry.semantic_result = 'already idle; delegated keep_current preserves position'; return;
          }
          assert.equal(coordinator.task.state, 'completed', JSON.stringify(coordinator.task)); assert.equal(coordinator.operation.action.action, action);
          const executed = report.execution.slice(executionStart).filter(e => e.status === 'accepted');
          assert.equal(executed.length, 1, 'one execution per spoken request');
        });
      }
    }
  }
} catch (e) { report.fatal = e.message; console.log(`FATAL ${e.message}`); }
finally {
  clearInterval(timer); report.audio = { bytes: audioBytes, peak }; report.final_game = demo.game.snapshot();
  if (live) { await live.close(); report.live = live.snapshot(); }
  control?.close();
  if (child && !exited) { try { await fixture('quit'); await pause(1000); } catch {} if (!exited) child.kill(); }
  await demo.close(); report.ok = !report.fatal && report.trials.every(t => t.ok) && report.service_errors.length === 0;
  await save(); console.log(`RESULT ${report.ok ? 'PASS' : 'FAIL'} ${join(directory, 'report.json')}`); if (!report.ok) process.exitCode = 1;
}

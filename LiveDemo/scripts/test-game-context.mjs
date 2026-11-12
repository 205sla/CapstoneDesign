// Actual LV_Kyungmin with read-only dialogue context. Default Live transport is
// an ACK fixture; explicit --key-file opts into a real, billable Live voice test.
// Action selection is deterministic. Player overlap uses the existing test fixture.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';
import { diagnosticSourceHashes } from '../src/diagnostics.mjs';
import { checkMapAnswer, checkOpenDoorAnswer } from './game-answer-checks.mjs';

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../../', import.meta.url)), keyFile = arg('key-file');
const run = arg('run') ?? new Date().toISOString().replaceAll(/[^0-9]/g, '');
assert.match(run, /^[a-z0-9-]+$/);
const directory = join(root, 'Saved/MapContext20261011', run);
await mkdir(directory, { recursive: true });
const report = { at: new Date().toISOString(), evidence: `actual Unreal LV_Kyungmin / ${keyFile ? 'real GPT Live, synthetic Korean speech' : 'Live ACK fixture, no voice API'} / deterministic action selector / test player teleports`,
  sources: diagnosticSourceHashes(), checks: [], snapshots: [], appends: [], transcripts: [], errors: [], model_calls: 0 };
let child, exited = false, dialogue, live, audioTimer, lastOutput = 0, input = Buffer.alloc(0), offset = 0;
const parts = new Map(), contextBases = new Map();
function captureAppend(event) {
  if (!/^session\.(thinking|commentary|instructions)\.append$/.test(event.type)) return;
  report.appends.push(event);
  const match = event.content.match(/^\[game_context (\d+) (\d+)\/(\d+)\]\n([\s\S]*)$/);
  if (match) { if (!parts.has(match[1])) parts.set(match[1], []); parts.get(match[1])[Number(match[2]) - 1] = match[4]; }
  if (event.content.startsWith('[game_context unavailable]')) contextBases.clear();
  const complete = event.content.match(/^\[game_context (\d+) complete\](?:\n([\s\S]+))?$/);
  if (complete) {
    const payload = JSON.parse(complete[2] ?? parts.get(complete[1]).join(''));
    let snapshot = payload;
    if (payload.changes) {
      assert.ok(contextBases.has(String(payload.base)), 'delta requires the matching published base');
      snapshot = structuredClone(contextBases.get(String(payload.base)));
      const { objects, ...fields } = payload.changes; Object.assign(snapshot, fields);
      for (const change of objects ?? []) {
        const object = snapshot.objects.find(o => o.id === change.id); assert.ok(object);
        Object.assign(object, change);
      }
    }
    contextBases.set(complete[1], snapshot); report.snapshots.push(snapshot);
  }
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await fn()) return;
    if (exited) throw new Error('owned_game_exited');
    if (live?.error) throw new Error(live.error);
    await pause(50);
  }
  throw new Error(`test_timeout:${report.stage ?? 'game_start'}`);
}
function check(name) { report.checks.push(name); console.log(`PASS ${name}`); }
const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal' }, actionModel: {
  async decide(request) {
    report.model_calls++;
    const candidate = request.observation.available_actions.find((c) => c.action === 'hold_plate');
    assert.ok(candidate);
    return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((key) => [key, request[key]])),
      kind: 'action', candidate_id: candidate.candidate_id,
      action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
  },
} });
const port = await demo.listen();
async function playerStep(step) {
  report.stage = `player_${step}`;
  const id = randomUUID();
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id, step }));
  let result;
  await until(async () => {
    try { result = JSON.parse(await readFile(join(directory, 'player-result.json'), 'utf8')); return result.id === id; }
    catch { return false; }
  });
  assert.equal(result.ok, true, JSON.stringify(result));
}
async function ask(name) {
  report.stage = `spoken_${name}_question`;
  const wav = await readFile(join(root, 'Saved/MapContext20261011/speech', `${name}.wav`));
  for (let at = 12; at + 8 <= wav.length;) {
    const size = wav.readUInt32LE(at + 4), type = wav.toString('ascii', at, at + 4);
    if (type === 'fmt ') {
      assert.equal(wav.readUInt16LE(at + 8), 1); assert.equal(wav.readUInt16LE(at + 10), 1);
      assert.equal(wav.readUInt32LE(at + 12), 24000); assert.equal(wav.readUInt16LE(at + 22), 16);
    }
    if (type === 'data') { input = wav.subarray(at + 8, at + 8 + size); offset = 0; break; }
    at += 8 + size + (size % 2);
  }
  assert.ok(input.length);
  const start = report.transcripts.length;
  await until(() => offset >= input.length, 20000);
  await until(() => report.transcripts.slice(start).some((e) => e.type === 'session.output_transcript.delta'), 30000);
  await until(() => Date.now() - lastOutput > 2500, 40000);
  assert.equal(dialogue.draft, null, 'a map question must not become an action request');
  (report.questions ??= {})[name] = report.transcripts.slice(start).filter(e => e.type === 'session.input_transcript.delta').map(e => e.delta).join('');
  return report.transcripts.slice(start).filter((e) => e.type === 'session.output_transcript.delta').map((e) => e.delta).join('');
}
try {
  await writeFile(join(directory, 'player-command.json'), JSON.stringify({ id: randomUUID(), step: 'inspect' }));
  const engineEnv = { ...process.env, CAPSTONE_COORDINATOR_TEST_DIR: directory }; delete engineEnv.OPENAI_API_KEY;
  child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
    [join(root, 'CapstoneDesign.uproject'), '/Game/Maps/LV_Kyungmin', '-game', '-nullrhi', '-unattended', '-nosound', '-nosplash',
      '-GPTLiveCoordinator', '-GPTLiveNoVoice', `-GPTLivePort=${port}`, `-abslog=${join(directory, 'unreal.log')}`,
      '-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/coordinator-player-fixture.py').replaceAll('\\', '/')}'`],
    { cwd: root, windowsHide: true, stdio: 'ignore', env: engineEnv });
  child.once('exit', () => { exited = true; });
  child.once('error', () => { exited = true; });
  await until(() => demo.game.coordinator, 180000);
  await playerStep('isolate_input');
  if (keyFile) {
    live = new NativeLiveSession({ broker: {}, env: { COORDINATOR_MODE: 'unreal' },
      dialogueFactory: (options) => (dialogue = demo.game.createDialogue(options)) });
    const send = live.send.bind(live); live.send = (event) => { captureAppend(event); send(event); };
    let key = (await readFile(keyFile, 'utf8')).trim();
    await live.create(key); key = '';
    live.socket.on('message', (bytes) => {
      const event = JSON.parse(bytes);
      if (event.type.endsWith('_transcript.delta')) {
        report.transcripts.push({ type: event.type, delta: event.delta, start_ms: event.start_ms, end_ms: event.end_ms });
        if (event.type === 'session.output_transcript.delta') lastOutput = Date.now();
      }
      if (event.type === 'error' || event.type === 'session.thinking.appended')
        (report.live_events ??= []).push({ type: event.type, client_event_id: event.client_event_id, code: event.error?.code });
    });
    const audioStarted = performance.now(); let sentFrames = 0;
    audioTimer = setInterval(() => {
      if (live.state !== 'connected') return;
      const due = Math.floor((performance.now() - audioStarted) / 20);
      if (due - sentFrames > 25) { report.errors.push('synthetic_audio_clock_stalled'); clearInterval(audioTimer); return; }
      while (sentFrames < due) {
        const frame = Buffer.alloc(960);
        if (offset < input.length) { input.copy(frame, 0, offset, Math.min(offset + 960, input.length)); offset += 960; }
        try { live.appendAudio(frame.toString('base64')); } catch (error) { report.errors.push(error.message); }
        sentFrames++;
      }
      report.audio_pacing = { elapsed_ms: Math.round(performance.now() - audioStarted), pcm_ms: sentFrames * 20 };
    }, 10);
  } else {
    dialogue = demo.game.createDialogue({ send(event) {
      captureAppend(event);
      queueMicrotask(() => dialogue.handle({ type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id }));
    } });
    dialogue.start();
  }
  report.stage = 'first_map_context_ack';
  await until(() => dialogue.gameContext.status === 'accepted');
  const first = report.snapshots.at(-1);
  assert.equal(first.map, 'LV_Kyungmin');
  for (const id of ['ai_plate', 'player_plate', 'door_01']) assert.ok(first.objects.some((o) => o.id === id));
  assert.ok(first.initial_relations.length >= 2);
  assert.equal(demo.game.coordinator.task, null); assert.equal(report.model_calls, 0);
  check('voice-ready context contains real map, plate descriptions, door state and scoped initial relations before a command');
  assert.ok(report.appends.every((e) => Buffer.byteLength(e.content) <= 400));
  check('all map fragments fit Live append limits and the complete snapshot is acknowledged');
  if (live) {
    const answer = await ask('map'); report.map_answer = answer;
    checkMapAnswer(answer, report.snapshots.at(-1));
    assert.equal(report.model_calls, 0); assert.equal(demo.game.coordinator.task, null);
    check('real Live answers a spoken map question with both plate roles and door information without requesting an action');
  }
  const beforeView = first.objects.find((o) => o.id === 'ai_plate').view_context;
  await playerStep('change_view');
  await until(() => JSON.stringify(report.snapshots.at(-1).objects.find((o) => o.id === 'ai_plate').view_context) !== JSON.stringify(beforeView));
  check('player camera change reaches dialogue context without an action request');
  await playerStep('restore_view');
  demo.game.submit({ command_id: randomUUID(), text: 'AI 발판을 밟고 기다려' });
  await until(() => ['holding', 'waiting_for_player'].includes(demo.game.coordinator.task?.phase), 35000);
  await until(() => report.snapshots.at(-1).objects.find((o) => o.id === 'ai_plate').state.pressed);
  assert.equal(report.model_calls, 1);
  check('context polling coexists with real NPC movement and reports physical plate contact');
  await playerStep('player_plate');
  await until(() => report.snapshots.at(-1).objects.find((o) => o.id === 'door_01').state.open === true);
  check('actual Blueprint door opening refreshes dialogue context without another model decision');
  if (live) {
    report.door_answer = await ask('door');
    checkOpenDoorAnswer(report.door_answer, report.snapshots.at(-1), report.questions.door);
    assert.equal(report.model_calls, 1);
    check('real Live answers a spoken door-state question from the refreshed engine observation');
  }
  demo.game.cancel(); await until(() => demo.game.coordinator.task.state === 'cancelled');
  if (live) { await live.close(); assert.equal(live.finalized, true); assert.equal(live.error, null); }
  else dialogue.dispose();
  const appendCount = report.appends.length;
  await pause(2200); assert.equal(report.appends.length, appendCount);
  check('voice shutdown stops context polling and leaves text coordinator usable');
  assert.equal(demo.game.coordinator.closed, false);
  assert.equal(report.errors.length, 0); report.ok = true;
} catch (error) {
  report.ok = false; report.error = error.message; process.exitCode = 1;
  console.error(`FAIL ${error.message}`);
} finally {
  clearInterval(audioTimer);
  if (live) { await live.close(); report.live = live.snapshot(); }
  dialogue?.dispose();
  if (child && !exited) child.kill();
  await demo.close();
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`Evidence: ${join(directory, 'report.json')}`);
}

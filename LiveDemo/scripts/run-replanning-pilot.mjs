import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
import { ChatActionModel } from '../src/coordinator/chat-action-model.mjs';
import { runReplanningPolicy, gradePilotTrial } from '../src/evaluation/replanning-policy.mjs';
import { provenance, writeJson, newRun, sha256, summarizePilot, terminateOwnedProcess } from '../src/evaluation/run-record.mjs';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const root = fileURLToPath(new URL('../../', import.meta.url));
const run = arg('run') || `pilot-${Date.now()}`;
assert.match(run, /^[a-z0-9-]+$/);
const repeats = Number(arg('repeat') ?? 3);
assert.ok(Number.isSafeInteger(repeats) && repeats >= 1 && repeats <= 10);
const development = process.argv.includes('--development');
const directory = arg('output') ? resolve(arg('output')) : join(root, 'Saved/Experiments', run);
await mkdir(join(root, 'Saved/Experiments'), { recursive: true });
const report = await newRun(directory);
const specificationBytes = await readFile(new URL('../quality/replanning-pilot-v1.json', import.meta.url));
const specification = JSON.parse(specificationBytes);
const cases = development ? [{ id: 'DEV', event: 'none', timing: 'moving', category: 'infrastructure_only', expected_goal: 'interaction' }] : specification.cases;
const policies = development ? ['no_replan'] : specification.policies;
const url = arg('url') || 'http://127.0.0.1:1234/v1/chat/completions';
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname), 'local model required');
const modelConfig = { url, model: arg('model') || 'google/gemma-4-12b-qat', profile: 'reliable_lab', reasoningEffort: 'none', maxOutputTokens: 512 };
Object.assign(report, { run, kind: development ? 'infrastructure_development' : 'prospective_pilot',
  evidence: 'actual Unreal LV_PuzzleLab, real local model, runtime scripted interventions, NullRHI, no human/audio/Live API',
  specification, specification_sha256: sha256(specificationBytes), model: modelConfig, repeats,
  provenance: await provenance(root, ['Content/Maps/LV_PuzzleLab.umap']), trials: [] });
await writeFile(join(directory, 'frozen-specification.json'), specificationBytes, { flag: 'wx' });
await writeJson(join(directory, 'report.json'), report);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function trial(spec, policy, repeat) {
  const path = join(directory, `${spec.id}-${repeat}-${policy}`); await mkdir(path);
  const entry = { id: spec.id, repeat, policy, started_at: new Date().toISOString(), decisions: [], commands: [], events: [], raw_events: [], policy_events: [], observations: [] };
  let child, exited = false, exitCode = null, launchError, coordinator, demo;
  const diagnostic = (event, data) => {
    if (/^model\.(wire_request|wire_response|decoded_decision)$/.test(event)) (entry.model_trace ??= []).push({ event, ...data });
  };
  async function until(predicate, milliseconds, label) {
    const deadline = Date.now() + milliseconds;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      if (exited) throw new Error(launchError || `owned_game_exited:${exitCode}`);
      await pause(20);
    }
    throw new Error(`timeout:${label}`);
  }
  async function fixture(step, extra = {}) {
    const id = randomUUID();
    await writeFile(join(path, 'command.json'), JSON.stringify({ ...extra, id, step }));
    let result;
    await until(async () => { try { result = JSON.parse(await readFile(join(path, 'result.json'), 'utf8')); return result.id === id; } catch { return false; } }, 12000, step);
    assert.equal(result.ok, true, JSON.stringify(result)); return result;
  }
  try {
    const model = new ChatActionModel({ ...modelConfig, onDiagnostic: diagnostic });
    const decide = model.decide.bind(model);
    model.decide = async (input, options) => {
      try { return await decide(input, options); }
      catch (error) {
        const code = error.code ?? error.message;
        const call = entry.decisions.findLast(d => d.input.request_id === input.request_id);
        if (call) Object.assign(call, { error: code, ended_at: Date.now() });
        (entry.model_trace ??= []).push({ event: 'model.call_failed', request_id: input.request_id, task_id: input.task_id, code });
        throw error;
      }
    };
    demo = createDemoServer({ port: 0, actionModel: model,
      env: { COORDINATOR_MODE: 'unreal', COORD_PREFLIGHT_REPLANS: '0', COORD_MODEL_TIMEOUT_MS: '120000' } });
    const port = await demo.listen();
    const env = { ...process.env, CAPSTONE_REPLANNING_DIR: path }; delete env.OPENAI_API_KEY;
    child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor-Cmd.exe',
      [join(root, 'CapstoneDesign.uproject'), specification.map, '-game', '-nullrhi', '-unattended', '-nosound', '-nosplash',
        '-GPTLiveCoordinator', '-GPTLiveNoVoice', `-GPTLivePort=${port}`, `-abslog=${join(path, 'unreal.log')}`,
        '-EnablePlugins=PythonScriptPlugin', `-ExecCmds=py '${join(root, 'LiveDemo/scripts/replanning-fixture.py').replaceAll('\\', '/')}'`],
      { cwd: root, windowsHide: true, stdio: 'ignore', env });
    entry.owned_pid = child.pid;
    child.on('error', error => { launchError = error.message; exited = true; });
    child.on('close', code => { exitCode = code; exited = true; });
    await until(() => demo.game.coordinator, 180000, 'game_connect');
    await fixture('setup'); coordinator = demo.game.coordinator;
    let settled = 0;
    await until(async () => {
      entry.initial = await fixture('inspect');
      settled = [...entry.initial.npc.velocity, ...entry.initial.player_velocity].every(v => Math.abs(v) < 0.01) ? settled + 1 : 0;
      if (settled < 3) await pause(100);
      return settled >= 3;
    }, 15000, 'initial_physics_settled');
    const observe = async () => {
      const value = await demo.game.transport.observationProvider.getObservation(coordinator.context, {});
      // Full input and selected checkpoints are retained separately; bounded monitor trace.
      if (entry.observations.length < 1000) entry.observations.push({ at: Date.now(), revision: value.observation_revision,
        idle: value.execution_idle, objects: value.known_objects.map(o => ({ id: o.id, visibility: o.visibility, position: o.position, active: o.state.device_active })) });
      return value;
    };
    entry.initial_observation = await observe();
    const rounded = position => position.map(v => Math.round(v * 100) / 100);
    entry.controlled_initial_state = { npc_position: rounded(entry.initial.npc.position), player_position: rounded(entry.initial.player_position),
      target: { ...entry.initial.target, position: rounded(entry.initial.target.position) }, speed_cm_s: specification.movement_speed_cm_s,
      observed_labels: entry.initial_observation.known_objects.filter(o => o.visibility === 'visible').map(o => o.label).sort() };
    entry.controlled_initial_sha256 = sha256(JSON.stringify(entry.controlled_initial_state));
    const target = entry.initial_observation.known_objects.find(o => o.label === specification.target_label && o.visibility === 'visible');
    assert.ok(target, 'required target must be visible'); entry.target_id = target.id;
    assert.equal(entry.initial.target.id, target.id, 'fixture derives identity from the actual actor');
    coordinator.on('decision_input', input => entry.decisions.push({ at: Date.now(), input: structuredClone(input) }));
    coordinator.on('decision_response', response => Object.assign(entry.decisions.findLast(d => d.input.request_id === response.request_id), { response: structuredClone(response), ended_at: Date.now() }));
    coordinator.on('execution_command', command => entry.commands.push(structuredClone(command)));
    coordinator.on('execution_result', event => entry.events.push({ at: Date.now(), ...event }));
    demo.game.transport.on('execution', event => entry.raw_events.push({ at: Date.now(), ...event }));
    let applied = false;
    const apply = async inspected => {
      const result = await fixture('mutate', spec); applied = true;
      entry.mutation = { ...result, trigger_verified: true, inspected_before: inspected, at: Date.now(),
        displacement_cm: Math.hypot(...inspected.npc.position.map((v, i) => v - entry.initial.npc.position[i])) };
    };
    entry.policy_result = await runReplanningPolicy({ coordinator, observe, request: specification.request, policy,
      timeoutMs: 150000, pollMs: 60, onEvent: event => entry.policy_events.push(event),
      onTick: async () => {
        if (applied || spec.timing === 'completed' || !['accepted', 'running'].includes(coordinator.operation?.status)) return;
        const inspected = await fixture('inspect');
        const distance = Math.hypot(...inspected.npc.position.map((v, i) => v - entry.initial.npc.position[i]));
        if (distance >= 35 && !['completed', 'failed', 'cancelled'].includes(coordinator.operation?.status)) await apply(inspected);
      } });
    if (spec.timing === 'completed' && coordinator.task?.state === 'completed') {
      const calls = entry.decisions.length, executions = entry.commands.length;
      await apply(await fixture('inspect')); await pause(800);
      assert.equal(entry.decisions.length, calls, 'completed work must not trigger a new model call');
      assert.equal(entry.commands.length, executions, 'completed work must not restart');
    }
    entry.final = await fixture('inspect');
    entry.grade = gradePilotTrial({ specification: spec, events: entry.events, commands: entry.commands,
      mutation: entry.mutation, initial: entry.initial, final: entry.final, modelTrace: entry.model_trace, policyResult: entry.policy_result, decisions: entry.decisions, targetId: target.id });
    if (!applied) entry.invalid_reason = 'intervention_trigger_not_observed';
  } catch (error) {
    entry.error = error.message; entry.grade = { valid: false, correct_outcome: false, safety_passed: false, infrastructure_failure: true };
  } finally {
    if (coordinator?.operation && !['completed', 'failed', 'cancelled'].includes(coordinator.operation.status)) coordinator.cancel();
    if (child && !exited) {
      try { await fixture('quit'); } catch { /* fallback only targets this owned process */ }
      const deadline = Date.now() + 8000;
      while (!exited && Date.now() < deadline) await pause(100);
      if (!exited) {
        entry.forced_cleanup = true; entry.cleanup = await terminateOwnedProcess(child);
        const closedDeadline = Date.now() + 5000;
        while (!exited && Date.now() < closedDeadline) await pause(50);
        entry.cleanup.process_closed = exited;
      }
    }
    await demo?.close(); entry.engine_exit_code = exitCode;
    if (exitCode !== 0 || entry.forced_cleanup) { entry.grade.valid = false; entry.invalid_reason ??= 'engine_shutdown_not_clean'; }
    entry.ended_at = new Date().toISOString();
    await writeJson(join(path, 'trial.json'), entry);
  }
  return entry;
}

try {
  for (let repeat = 1; repeat <= repeats; repeat++) for (let index = 0; index < cases.length; index++) {
    // Paired initial worlds; alternate condition order to reduce warm-up/order effects.
    const order = (repeat + index) % 2 ? [...policies] : [...policies].reverse();
    for (const policy of order) {
      console.log(`START ${cases[index].id} repeat=${repeat} policy=${policy}`);
      const entry = await trial(cases[index], policy, repeat); report.trials.push(entry);
      const paired = report.trials.find(t => t.id === entry.id && t.repeat === repeat && t.policy !== policy);
      if (paired && (!paired.grade.valid || !entry.grade.valid || paired.controlled_initial_sha256 !== entry.controlled_initial_sha256)) {
        entry.grade.valid = false; paired.grade.valid = false;
        entry.invalid_reason ??= 'paired_trial_invalid_or_initial_conditions_differ';
        paired.invalid_reason ??= 'paired_trial_invalid_or_initial_conditions_differ';
        await writeJson(join(directory, `${paired.id}-${repeat}-${paired.policy}`, 'trial.json'), paired);
      }
      await writeJson(join(directory, `${entry.id}-${repeat}-${policy}`, 'trial.json'), entry);
      report.summary = summarizePilot(report.trials, cases.length * policies.length * repeats, { paired: !development });
      await writeJson(join(directory, 'report.json'), report);
      console.log(JSON.stringify({ id: entry.id, repeat, policy, grade: entry.grade, error: entry.error }));
      if (entry.grade.infrastructure_failure || entry.error?.includes('game_connect')) throw new Error('infrastructure_unavailable; partial report preserved');
    }
  }
  report.status = report.summary.valid === report.summary.expected ? 'completed' : 'completed_with_invalid_trials';
} catch (error) { report.status = 'incomplete'; report.error = error.message; }
report.finished_at = new Date().toISOString();
await writeJson(join(directory, 'report.json'), report);
console.log(JSON.stringify({ directory, status: report.status, summary: report.summary }));
if (report.status !== 'completed') process.exitCode = 1;

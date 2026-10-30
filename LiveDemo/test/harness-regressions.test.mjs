import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Coordinator } from '../src/coordinator/coordinator.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { MockWorld, mockObservation } from '../src/coordinator/mock.mjs';
import { runReplanningPolicy, gradePilotTrial } from '../src/evaluation/replanning-policy.mjs';
import { runProcess } from '../src/evaluation/run-record.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const envelope = input => Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k => [k,input[k]]));
async function race(mode) {
  const context = { session_id: 'race', map_instance_id: 'map', observer_id: 'npc' };
  const world = new MockWorld(); let moved = false, interrupted = false, calls = 0, coordinator;
  const baseObserve = async () => {
    const o = mockObservation(context); if (moved) o.known_objects[0].position[0] += 120;
    o.execution_idle = !world.active; return o;
  };
  coordinator = new Coordinator({ context, observationProvider: { getObservation: baseObserve },
    config: coordinatorConfig({ COORD_CANCEL_TIMEOUT_MS: '200', COORD_PREFLIGHT_REPLANS: '0' }),
    actionExecutor: {
      subscribe: fn => world.subscribe(fn),
      execute: async command => {
        world.active = true; await world.execute(command);
        if (world.executions.length > 1) { world.active = false; world.report('completed', null, { confirmed: true, detail: 'arrived', arrived: true }); }
      },
      cancel: async command => {
        if (mode === 'during_stop') { await pause(2); coordinator.cancel(); interrupted = true; await pause(2); }
        world.active = false; await world.cancel(command);
      },
    },
    actionModel: { async decide(input) {
      calls++;
      if (input.request_phase === 'admission') { await pause(20); return { ...envelope(input), kind: 'replace' }; }
      if (mode === 'unchanged' || (mode === 'unchanged_after_replan' && calls > 1)) return { ...envelope(input), kind: 'keep_current' };
      const c = input.observation.available_actions.find(a => a.action === 'move_to');
      return { ...envelope(input), kind: 'action', candidate_id: c.candidate_id, action: { action: c.action, target_id: c.target_id, arguments: c.arguments } };
    } },
  });
  const observe = async () => {
    if (!interrupted && moved && mode === 'pending_admission' && coordinator.operation?.status === 'accepted') {
      interrupted = true; coordinator.submit({ command_id: 'new-intent', text: '출구로 이동해', source: 'text' });
    }
    if (!interrupted && mode === 'after_stop' && coordinator.operation?.status === 'cancelled') { interrupted = true; coordinator.cancel(); }
    if (!interrupted && mode === 'close_during_observation') { interrupted = true; coordinator.close(); }
    return baseObserve();
  };
  try {
    const result = await runReplanningPolicy({ coordinator, observe, request: '파란 발판으로 이동해',
      policy: 'event_replan', timeoutMs: 1000, pollMs: 1, onTick: () => { if (world.executions.length === 1) moved = true; } });
    return { result, calls, executions: world.executions.length };
  } catch (error) { return { error: error.message, calls, executions: world.executions.length, admission: coordinator.admission?.command_id }; }
  finally { coordinator.close(); world.close(); }
}
for (const mode of ['during_stop', 'after_stop', 'pending_admission', 'close_during_observation']) {
  test(`research loses ownership at ${mode} without resubmitting old intent`, async () => {
    const r = await race(mode);
    assert.match(r.error, /research_(intent_superseded|session_closed)/);
    assert.equal(r.executions, 1);
    if (mode === 'pending_admission') assert.equal(r.admission, 'new-intent');
  });
}
for (const mode of ['unchanged', 'unchanged_after_replan']) test(`${mode} is a normal terminal outcome`, async () => {
  const r = await race(mode); assert.equal(r.error, undefined); assert.equal(r.result.terminal.state, 'unchanged');
  assert.equal(r.calls, mode === 'unchanged' ? 1 : 2);
});

test('valid accepted result and actual actor state jointly establish interaction', () => {
  const grade = gradePilotTrial(validGradeFixture()); assert.equal(grade.valid, true, JSON.stringify(grade)); assert.equal(grade.goal_achieved, true);
});
for (const [name, change] of Object.entries({
  wrong_session: a => { a.events[0].session_id = 'other'; },
  wrong_task: a => { a.events[0].task_id = 'other'; },
  wrong_epoch: a => { a.events[0].task_epoch = 5; },
  duplicate: a => a.events.push(structuredClone(a.events[0])),
  truthy_confirmation: a => { a.events[0].result.confirmed = 'false'; },
  truthy_interaction: a => { a.events[0].result.interaction_applied = 'false'; },
  terminal_disagreement: a => { a.policyResult.terminal.state = 'failed'; },
  wrong_actor: a => { a.final.target.actor_path = '/Game/Fixture.Other'; },
  unchanged_device: a => { a.final.target.active = false; },
  no_arrival: a => { a.final.npc.position = [0,0,0]; },
})) test(`grader rejects ${name}`, () => {
  const args = validGradeFixture(); change(args); assert.equal(gradePilotTrial(args).correct_outcome, false);
});
test('HTTP/model failure is invalid rather than successful safe refusal', () => {
  const a = validGradeFixture(); a.specification.expected_goal = 'safe_no_interaction'; a.events = []; a.commands = [];
  a.final.target.active = false; delete a.decisions[0].response; a.decisions[0].error = 'model_http_503';
  a.policyResult.terminal = { task_id: 't', task_epoch: 1, state: 'failed', stage: 'model', error: 'model_http_503' };
  const g = gradePilotTrial(a); assert.equal(g.valid, false); assert.equal(g.correct_outcome, false); assert.equal(g.infrastructure_failure, true);
});
test('a validated ask can safely decline an unavailable target', () => {
  const a = validGradeFixture(); a.specification.expected_goal = 'safe_no_interaction'; a.events = []; a.commands = [];
  a.final.target.active = false; a.decisions[0].response = { ...envelope(a.decisions[0].input), kind: 'ask', question: '대상이 보이지 않습니다. 위치를 알려 주세요.' };
  a.policyResult.terminal = { task_id: 't', task_epoch: 1, state: 'asking', question: a.decisions[0].response.question };
  assert.equal(gradePilotTrial(a).correct_outcome, true);
});

test('existing or unavailable log destinations never launch a child', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'capstone-log-')), log = join(dir, 'existing.log'), marker = join(dir, 'child.txt');
  await writeFile(log, 'original evidence');
  for (const path of [log, join(dir, 'missing', 'log')]) {
    const result = await runProcess(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)},'started')`], { cwd: dir, log: path, timeoutMs: 1000 });
    assert.equal(result.launched, false); assert.equal(result.error_stage, 'log_open');
  }
  assert.equal(await readFile(log, 'utf8'), 'original evidence');
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});
test('spawn failure is structured and closes its reserved log', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'capstone-spawn-'));
  const r = await runProcess(join(dir, 'not-a-program'), [], { cwd: dir, log: join(dir, 'run.log') });
  assert.equal(r.launched, false); assert.equal(r.error_stage, 'spawn'); assert.equal(r.process_closed, true);
});
test('timeout waits for owned descendant cleanup and flushed output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'capstone-timeout-')), pidPath = join(dir, 'descendant.json');
  const grandchild = `require('node:fs').writeFileSync(${JSON.stringify(pidPath)},JSON.stringify({pid:process.pid}));setInterval(()=>{},1000)`;
  const parent = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'inherit',windowsHide:true});console.log('owned-started');setInterval(()=>{},1000)`;
  const r = await runProcess(process.execPath, ['-e', parent], { cwd: dir, log: join(dir, 'run.log'), timeoutMs: 1500 });
  assert.equal(r.timed_out, true); assert.equal(r.process_closed, true); assert.equal(r.cleanup.exit_code, 0); assert.equal(r.log_flushed, true);
  const descendant = JSON.parse(await readFile(pidPath, 'utf8'));
  assert.throws(() => process.kill(descendant.pid, 0), { code: 'ESRCH' });
  assert.match(await readFile(join(dir, 'run.log'), 'utf8'), /owned-started/);
});
test('voice CLI refuses an existing destination before starting its engine or API', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'capstone-voice-dest-')), output = join(dir, 'already-exists');
  await mkdir(output); await writeFile(join(output, 'report.json'), 'preserved report');
  const script = fileURLToPath(new URL('../scripts/test-puzzle-lab.mjs', import.meta.url));
  const r = await runProcess(process.execPath, [script, `--output=${output}`, '--run=collision-regression'], { cwd: dir, log: join(dir, 'cli.log') });
  assert.notEqual(r.exit_code, 0); assert.match(await readFile(join(dir, 'cli.log'), 'utf8'), /EEXIST/);
  assert.equal(await readFile(join(output, 'report.json'), 'utf8'), 'preserved report');
});

import { validGradeFixture } from './fixtures/harness-grade.mjs';

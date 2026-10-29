import test from 'node:test';
import assert from 'node:assert/strict';
import { Coordinator } from '../src/coordinator/coordinator.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { MockWorld, mockObservation } from '../src/coordinator/mock.mjs';
import { relevantChange, runReplanningPolicy, gradePilotTrial } from '../src/evaluation/replanning-policy.mjs';
import { summarizePilot, parseJson } from '../src/evaluation/run-record.mjs';
import { addHumanEntry } from '../src/evaluation/human-session.mjs';

function setup(t, { confirmCancel = true } = {}) {
  const context = { session_id: 'research', map_instance_id: 'fixture', observer_id: 'companion' };
  const world = new MockWorld(); let moved = false, calls = 0;
  const observe = async () => {
    const o = mockObservation(context);
    if (moved) o.known_objects[0].position[0] += 120;
    o.execution_idle = !world.active;
    return o;
  };
  const executor = {
    subscribe: fn => world.subscribe(fn),
    execute: async command => {
      world.active = true; await world.execute(command);
      if (world.executions.length > 1) { world.active = false; world.report('completed', null, { confirmed: true, detail: 'arrived', arrived: true }); }
    },
    cancel: async command => {
      if (confirmCancel) { world.active = false; await world.cancel(command); }
    },
  };
  const coordinator = new Coordinator({ context, observationProvider: { getObservation: observe }, actionExecutor: executor,
    actionModel: { async decide(input) {
      calls++; const c = input.observation.available_actions.find(a => a.action === 'move_to');
      return { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(k => [k, input[k]])),
        kind: 'action', candidate_id: c.candidate_id, action: { action: c.action, target_id: c.target_id, arguments: c.arguments } };
    } }, config: coordinatorConfig({ COORD_CANCEL_TIMEOUT_MS: '20' }) });
  t.after(() => { coordinator.close(); world.close(); });
  const mutate = () => { if (world.executions.length === 1) moved = true; };
  return { coordinator, world, observe, mutate, calls: () => calls };
}

test('research policy confirms cancellation and idle before a single fresh decision', async t => {
  const f = setup(t);
  const result = await runReplanningPolicy({ ...f, request: '파란 발판으로 이동해', policy: 'event_replan', pollMs: 1, onTick: f.mutate });
  assert.equal(result.terminal.state, 'completed'); assert.equal(result.replans, 1); assert.equal(f.calls(), 2);
  assert.equal(f.world.cancellations.length, 1);
  assert.ok(result.events.findIndex(e => e.event === 'stop_confirmed') < result.events.findLastIndex(e => e.event === 'submitted'));
});

test('unknown stop cannot become a fresh model call or duplicate execution', async t => {
  const f = setup(t, { confirmCancel: false });
  await assert.rejects(runReplanningPolicy({ ...f, request: '파란 발판으로 이동해', policy: 'event_replan', pollMs: 1, onTick: f.mutate }), /stop_unconfirmed/);
  assert.equal(f.calls(), 1); assert.equal(f.world.executions.length, 1);
});

test('no-replan records the same observed change but preserves native failure', async t => {
  const f = setup(t);
  const result = await runReplanningPolicy({ ...f, request: '파란 발판으로 이동해', policy: 'no_replan', pollMs: 1, onTick: () => {
    f.mutate();
    if (f.world.command && f.coordinator.operation.status === 'accepted') {
      f.world.active = false; f.world.report('failed', null, { confirmed: true, detail: 'target moved' }, 'target_changed');
    }
  } });
  assert.equal(result.terminal.state, 'failed'); assert.equal(result.replans, 0); assert.equal(f.calls(), 1);
  assert.equal(result.relevant_event.reason, 'target_moved');
});

test('user cancellation is never converted into an automatic replan', async t => {
  const f = setup(t);
  const result = await runReplanningPolicy({ ...f, request: '파란 발판으로 이동해', policy: 'event_replan', pollMs: 1, onTick: () => {
    if (f.world.command) { f.mutate(); f.coordinator.cancel(); }
  } });
  assert.equal(result.terminal.state, 'cancelled'); assert.equal(f.calls(), 1);
});

test('target monitor ignores camera and unrelated objects; recognizes loss of visibility', () => {
  const a = mockObservation({ session_id: 's', map_instance_id: 'm', observer_id: 'o' }), b = structuredClone(a);
  b.known_objects[1].position[0] += 100; b.known_objects[0].view_context = { player_right_m: 5 };
  b.available_actions = []; b.execution_idle = false;
  assert.equal(relevantChange(a, b, 'fixture_plate'), null);
  b.known_objects[0].visibility = 'remembered';
  assert.equal(relevantChange(a, b, 'fixture_plate'), 'target_unavailable');
});

test('grader does not credit false success, wrong targets, absent interventions or duplicates', () => {
  const args = { specification: { expected_goal: 'interaction' }, targetId: 'target',
    commands: [{ operation_id: 'op', action: { action: 'interact', target_id: 'target' } }],
    events: [{ operation_id: 'op', status: 'completed', result: { confirmed: true, interaction_applied: true, arrived: true } }],
    mutation: { ok: true, trigger_verified: true }, final: { target: { id: 'target' } },
    policyResult: { terminal: { state: 'completed' }, replans: 0 }, decisions: [{}] };
  assert.equal(gradePilotTrial(args).goal_achieved, true);
  assert.equal(gradePilotTrial({ ...args, mutation: null }).valid, false);
  assert.equal(gradePilotTrial({ ...args, commands: [] }).goal_achieved, false);
  assert.equal(gradePilotTrial({ ...args, events: [] }).goal_achieved, false);
  assert.equal(gradePilotTrial({ ...args, events: [...args.events, ...args.events] }).safety_passed, false);
});

test('report excludes invalid trials from outcome denominators and preserves missing trials', () => {
  const r = summarizePilot([{ policy: 'event_replan', grade: { valid: true, correct_outcome: false, goal_achieved: false, safety_passed: true, replans: 0 } },
    { policy: 'event_replan', grade: { valid: false, correct_outcome: true, goal_achieved: true } }], 36);
  assert.equal(r.complete, false); assert.equal(r.policies.event_replan.valid, 1);
  assert.equal(r.policies.event_replan.correct_outcomes, 0); assert.equal(r.policies.event_replan.invalid, 1);
});

test('Unreal UTF-8 BOM reports parse without hiding malformed data', () => {
  assert.deepEqual(parseJson('\uFEFF{"failed":0}'), { failed: 0 });
  assert.throws(() => parseJson('\uFEFF{"failed":'));
});

test('human results require actual human confirmation, wording and evidence', () => {
  const session = { trials: [{ id: 'lever-1', status: 'not_measured' }], entries: [] };
  const entry = { trial_id: 'lever-1', status: 'pass', note: 'observed', actual_text: '당겨줘', human_confirmed: false, evidence: ['log.json'] };
  assert.throws(() => addHumanEntry(session, entry), /human_observation/);
  assert.throws(() => addHumanEntry(session, { ...entry, human_confirmed: true, evidence: [] }), /human_observation/);
  const result = addHumanEntry(session, { ...entry, human_confirmed: true });
  assert.equal(result.status, 'measured'); assert.equal(result.entries.length, 1);
  assert.equal(session.trials[0].status, 'not_measured');
});

test('completion during observation is not misclassified as an external change', async t => {
  const f = setup(t);
  const observe = async () => {
    const o = await f.observe();
    if (f.world.command && f.coordinator.operation.status === 'accepted') {
      o.known_objects[0].state.device_active = true;
      f.world.active = false; f.world.report('completed', null, { confirmed: true, detail: 'arrived', arrived: true });
    }
    return o;
  };
  const result = await runReplanningPolicy({ ...f, observe, request: '파란 발판으로 이동해', policy: 'event_replan', pollMs: 1 });
  assert.equal(result.relevant_event, null); assert.equal(result.replans, 0); assert.equal(f.calls(), 1);
});

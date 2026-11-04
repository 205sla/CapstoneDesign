import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Coordinator } from '../src/coordinator/coordinator.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { MockWorld, MockActionModel, mockObservation } from '../src/coordinator/mock.mjs';
import { GameDialogueAdapter } from '../src/coordinator/dialogue-adapter.mjs';
import { mapKyungminState } from '../src/coordinator/adapters.mjs';

const turn = () => new Promise((done) => setImmediate(done));
const defer = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
async function until(fn) { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 2)); } assert.fail('condition not reached'); }
function fixture(t, options = {}) {
  const config = { ...coordinatorConfig(), observationTimeoutMs: 50, modelTimeoutMs: 80, cancelTimeoutMs: 50, executionTimeoutMs: 1000, ...options.config };
  const context = { session_id: randomUUID(), map_instance_id: randomUUID(), observer_id: 'companion' };
  const world = new MockWorld(options.objects), model = new MockActionModel();
  const c = new Coordinator({ context, config, observationProvider: options.observationProvider ?? world,
    actionModel: options.actionModel ?? model, actionExecutor: options.actionExecutor ?? world });
  t.after(() => { c.close(); world.close(); });
  return { c, world, model, context, config, submit: (text = '내가 문을 통과할 때까지 파란 발판을 밟고 있어', id = randomUUID()) => c.submit({ command_id: id, text }) };
}
const response = async (input) => new MockActionModel().decide(input);

test('persistent hold requires holding contact and physical release; passage proof cannot complete it', async (t) => {
  const f = fixture(t, {
    observationProvider: { getObservation: context => {
      const obs = mockObservation(context);
      obs.available_actions = [{ candidate_id: 'persistent', action: 'hold_plate', target_id: 'fixture_plate',
        arguments: { until: 'cancelled' }, guard_token: 'persistent_guard', depends_on: ['fixture_plate'] }];
      return obs;
    } },
    actionModel: { decide: input => ({
      ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(k => [k, input[k]])),
      kind: 'action', candidate_id: 'persistent', action: { action: 'hold_plate', target_id: 'fixture_plate', arguments: { until: 'cancelled' } },
    }) },
  });
  f.submit('내가 반대편 장치를 조작하는 동안 유지해'); await until(() => f.c.task.state === 'accepted');
  f.world.report('running', 'holding', { confirmed: true, plate_held: true, detail: 'Actual contact' });
  assert.equal(f.c.operation.phase, 'holding');
  f.world.report('completed', null, { confirmed: true, player_passed: true, held_until_passage: true, detail: 'Passage' });
  assert.equal(f.c.operation.status, 'running');
  f.world.report('cancelled', null, { confirmed: true, stopped: true, released: false, detail: 'Still on plate' });
  assert.equal(f.c.operation.status, 'running');
  f.world.report('cancelled', null, { confirmed: true, stopped: true, released: true, detail: 'Real release' });
  assert.equal(f.c.operation.status, 'cancelled');
});

test('per-agent observations cannot be augmented by an authored whole-level initial scene', async (t) => {
  const context = { agent_id: 'entity-' + 'a'.repeat(32), observation_session: '11111111-2222-3333-4444-555555555555',
    active_scope_ids: ['room_a'], experience_sequence: 0, entity_samples_omitted: 0,
    omitted_remembered_objects: 0, omitted_experiences: 0, recent_experiences: [] };
  const f = fixture(t, { observationProvider: { getObservation: (identity) => ({ ...mockObservation(identity), agent_context: context }) } });
  let calls = 0;
  f.c.initialSceneProvider = { getInitialScene() { calls++; throw new Error('undisclosed map graph'); } };
  f.submit(); await until(() => f.model.inputs.length > 0);
  assert.equal(calls, 0);
  assert.deepEqual(f.model.inputs[0].observation.agent_context, context);
  assert.equal(f.model.inputs[0].initial_scene, undefined);
});

test('Puzzle Lab completion requires actual occupancy or interaction, never arrival alone', async (t) => {
  for (const name of ['interact', 'occupy_plate']) {
    const f = fixture(t, {
      observationProvider: { getObservation: (context) => {
        const obs = mockObservation(context);
        obs.available_actions = [{ candidate_id: 'lab_action', action: name, target_id: 'fixture_plate',
          arguments: {}, guard_token: 'lab_guard', depends_on: ['fixture_plate'] }];
        return obs;
      } },
      actionModel: { decide: (input) => ({
        ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map((key) => [key, input[key]])),
        kind: 'action', candidate_id: 'lab_action', action: { action: name, target_id: 'fixture_plate', arguments: {} },
      }) },
    });
    f.submit('장치를 시험해'); await until(() => f.c.task.state === 'accepted');
    f.world.report('completed', null, { confirmed: true, detail: 'Arrival only', arrived: true });
    assert.equal(f.c.task.state, 'accepted');
    const proof = name === 'interact' ? { interaction_applied: true } : { plate_held: true };
    f.world.report('completed', null, { confirmed: true, detail: 'Engine proof', arrived: true, ...proof });
    assert.equal(f.c.task.state, 'completed');
    assert.equal(f.c.task.result.player_passed, undefined);
  }
});

test('confirmed standalone Korean stop/cancel requests cancel the owned hold without another model call', async (t) => {
  for (const text of ['작업 취소해 줘.', '행동을 취소해 주세요.', '멈춰.', '멈춰 줘.', '이동 정지해 줘.', 'stop']) {
    const f = fixture(t); f.submit(); await until(() => f.c.task.state === 'accepted'); f.world.advance('holding');
    const d = new GameDialogueAdapter({ coordinator: f.c, config: f.config, send() {} }); t.after(() => d.dispose());
    d.handle({ type: 'session.input_transcript.delta', event_id: randomUUID(), start_ms: 0, end_ms: 100, delta: text });
    d.handle({ type: 'session.delegation.created', offset_ms: 150, delegation: { id: randomUUID(), target: 'client' } });
    assert.equal(d.draft.kind, 'cancel', text);
    d.confirm({ draft_id: d.draft.draft_id }); await until(() => f.c.task.state === 'cancelled');
    assert.equal(f.c.operation.result.confirmed, true); assert.equal(f.model.inputs.length, 1);
  }
  for (const text of ['멈추지 마.', '작업 취소하지 마.', '문 앞에 가서 멈춰.']) {
    const f = fixture(t), d = new GameDialogueAdapter({ coordinator: f.c, config: f.config, send() {} }); t.after(() => d.dispose());
    d.handle({ type: 'session.input_transcript.delta', event_id: randomUUID(), start_ms: 0, end_ms: 100, delta: text });
    d.handle({ type: 'session.delegation.created', offset_ms: 150, delegation: { id: randomUUID(), target: 'client' } });
    assert.equal(d.draft.kind, 'request', text);
  }
});

test('one input contains request, both speakers, provenance, fresh observation; hold lifecycle requires actual passage', async (t) => {
  const f = fixture(t);
  f.c.memory.add({ speaker: 'user', text: '파란 발판을 기억해 줘' });
  f.c.memory.add({ speaker: 'assistant', text: '나는 벌써 도착했어' });
  f.submit(); await until(() => f.world.executions.length === 1);
  const input = f.model.inputs[0];
  assert.match(input.user_request.text, /파란 발판/);
  assert.deepEqual(new Set(input.dialogue.map((u) => u.speaker)), new Set(['user', 'assistant']));
  assert.equal(input.memory[0].source, 'user_request'); assert.equal(input.observation.known_objects[0].state.pressed, false);
  assert.equal(f.c.task.state, 'accepted');
  f.world.advance('moving'); assert.equal(f.c.task.phase, 'moving');
  f.world.advance('holding'); assert.equal(f.c.task.state, 'running');
  f.world.advance('waiting_for_player'); assert.equal(f.c.task.result.plate_held, true);
  f.world.report('completed', null, { confirmed: true, detail: '도착만 확인', arrived: true });
  assert.equal(f.c.task.state, 'running');
  f.world.advance('player_passed'); assert.equal(f.c.task.state, 'completed'); assert.equal(f.c.results.length, 1);
});

test('ambiguous target asks; invalid action, target, arguments, version, identity never execute', async (t) => {
  const f = fixture(t); f.submit('그거 밟아줘'); await until(() => f.c.task.state === 'asking'); assert.equal(f.world.executions.length, 0);
  for (const change of [
    (d) => { d.action.action = 'run_code'; }, (d) => { d.action.target_id = 'hidden'; },
    (d) => { d.action.arguments.code = 'anything'; }, (d) => { d.schema_version = 2; },
    (d) => { d.task_epoch++; }, (d) => { d.session_id = 'other'; },
  ]) {
    const g = fixture(t, { actionModel: { decide: async (i) => { const d = await response(i); change(d); return d; } } });
    g.submit(); await until(() => g.c.task.state === 'failed'); assert.equal(g.world.executions.length, 0);
  }
});

test('modified/cancelled task ignores a late uncooperative model response and serializes decisions', async (t) => {
  const pending = defer(); let first, calls = 0, aborted = false;
  const f = fixture(t, { actionModel: { decide: (i, { signal }) => {
    calls++; if (calls === 1) { first = i; signal.addEventListener('abort', () => { aborted = true; }); return pending.promise; }
    return response(i);
  } } });
  f.submit(); await until(() => calls === 1);
  const newTask = f.submit('파란 발판으로 이동해'); await turn(); assert.equal(calls, 1); assert.equal(aborted, true);
  pending.resolve(await response(first)); await until(() => f.world.executions.length === 1);
  assert.equal(f.world.executions[0].task_id, newTask.task_id); assert.equal(calls, 2);
  f.c.cancel(); await until(() => f.c.task.state === 'cancelled');
  assert.equal(f.world.cancellations.length, 1);
});

test('model timeout does not claim remote termination or start overlapping remote work', async (t) => {
  const pending = defer(); let first, calls = 0;
  const f = fixture(t, { config: { modelTimeoutMs: 15 }, actionModel: { decide: (i) => {
    calls++; if (calls === 1) { first = i; return pending.promise; } return response(i);
  } } });
  f.submit(); await until(() => f.c.task.error === 'model_timeout');
  assert.equal(f.c.modelUnsettled, true); f.submit('파란 발판으로 이동해'); await turn(); assert.equal(calls, 1);
  pending.resolve(await response(first)); await until(() => f.world.executions.length === 1);
  assert.equal(calls, 2); assert.equal(f.world.executions[0].action.action, 'move_to');
});

test('cancel during pending model invalidates its immutable epoch; closing releases a locally hung wait', async (t) => {
  const p = defer(); let input;
  const f = fixture(t, { actionModel: { decide: (i) => { input = i; return p.promise; } } });
  f.submit(); await until(() => input); f.c.cancel();
  p.resolve(await response(input)); await f.c.pumpPromise;
  assert.equal(f.c.task.state, 'cancelled'); assert.equal(f.world.executions.length, 0);
  const g = fixture(t, { actionModel: { decide: () => new Promise(() => {}) } });
  g.submit(); await until(() => g.c.task.state === 'deciding'); g.c.close(); await g.c.pumpPromise;
  assert.equal(g.c.timers.size, 0); assert.equal(g.c.pending, false);
});

test('a locally aborted HTTP-style model is not considered remotely cancelled', async (t) => {
  let calls = 0;
  const f = fixture(t, { actionModel: { cancellation: 'local_only', decide: (_i, { signal }) => {
    calls++; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('local socket closed')), { once: true }));
  } } });
  f.submit(); await until(() => calls === 1); f.submit('파란 발판으로 이동해');
  await until(() => f.c.task.state === 'blocked'); assert.equal(calls, 1); assert.equal(f.c.modelUnsettled, true);
});

test('proof that no model work was sent releases the slot even after local cancellation', async (t) => {
  for (const replacement of [false, true]) {
    const pending = defer(); let calls = 0;
    const f = fixture(t, { actionModel: { cancellation: 'local_only', decide: (i) => {
      calls++; return calls === 1 ? pending.promise : response(i);
    } } });
    f.submit(); await until(() => calls === 1);
    if (replacement) f.submit('파란 발판으로 이동해'); else f.c.cancel();
    pending.reject(Object.assign(new Error('connection refused before dispatch'), { remoteWorkUnconfirmed: false }));
    await f.c.pumpPromise;
    assert.equal(f.c.modelUnsettled, false);
    if (!replacement) f.submit('파란 발판으로 이동해');
    await until(() => f.world.executions.length === 1);
    assert.equal(calls, 2); assert.equal(f.world.command.action.action, 'move_to');
  }
});

test('identical progress heartbeats preserve history and dialogue while maintaining execution liveness', async (t) => {
  const f = fixture(t, { config: { executionTimeoutMs: 100 } }), sent = [];
  const d = new GameDialogueAdapter({ coordinator: f.c, config: f.config, send: e => sent.push(e) });
  t.after(() => d.dispose());
  f.submit(); await until(() => f.c.task.state === 'accepted'); f.world.advance('waiting_for_player');
  const history = structuredClone(f.c.history), appendCount = sent.length;
  for (let i = 0; i < 25; i++) f.world.advance('waiting_for_player');
  assert.deepEqual(f.c.history, history); assert.equal(sent.length, appendCount);
  // Keep receiving heartbeats beyond the original deadline, then let them stop.
  for (let i = 0; i < 4; i++) {
    await new Promise(resolve => setTimeout(resolve, 40));
    f.world.advance('waiting_for_player'); assert.equal(f.c.task.state, 'running');
  }
  const changed = { ...f.c.operation.result, detail: '유지 상태 추가 확인' };
  f.world.report('running', 'waiting_for_player', changed);
  assert.equal(f.c.task.result.detail, changed.detail); assert.equal(sent.length, appendCount,
    'diagnostic detail alone does not change the companion fact or prompt another utterance');
  await until(() => f.c.task.state === 'unknown'); assert.equal(f.c.task.error, 'execution_timeout');
});

test('late stop acknowledgment resolves cancel timeout and repeated cancel does not erase uncertainty', async (t) => {
  for (const repeat of [false, true]) {
    const f = fixture(t, { config: { cancelTimeoutMs: 15 } });
    f.world.cancel = async command => { f.world.cancellations.push(command); };
    f.submit(); await until(() => f.c.task.state === 'accepted'); f.c.cancel();
    await until(() => f.c.task.state === 'unknown');
    assert.equal(f.c.task.error, 'cancel_timeout');
    if (repeat) {
      // A delayed progress report proves the action was alive, not that stop
      // succeeded; it must not turn a retry into an imaginary new cancel.
      f.world.advance('waiting_for_player');
      f.c.cancel(); assert.equal(f.c.task.state, 'unknown'); assert.equal(f.c.task.error, 'cancel_timeout');
      assert.equal(f.world.cancellations.length, 1);
    }
    f.world.report('cancelled', null, { confirmed: true, detail: '지연된 실제 정지 확인' });
    assert.equal(f.c.task.state, 'cancelled'); assert.equal(f.c.task.result.confirmed, true);
    assert.equal(f.c.task.error, null);
  }
});

test('a newly submitted identical request during cancellation waits for stop then executes anew', async (t) => {
  const f = fixture(t);
  f.world.cancel = async command => { f.world.cancellations.push(command); };
  const first = f.submit(); await until(() => f.c.task.state === 'accepted');
  f.c.cancel(); assert.equal(f.c.task.state, 'cancelling');
  const next = f.submit(); assert.notEqual(next.task_id, first.task_id);
  await turn(); assert.equal(f.model.inputs.length, 1); assert.equal(f.world.cancellations.length, 1);
  f.world.report('cancelled', null, { confirmed: true, detail: '정지 확인' });
  await until(() => f.world.executions.length === 2);
  assert.equal(f.world.command.task_id, next.task_id);
  assert.equal(f.c.task.state, 'accepted'); assert.equal(f.model.inputs.length, 2);
});

test('a new request waits for actual cancellation; missing cancellation acknowledgment stays unknown', async (t) => {
  let f; const executor = { subscribe: (cb) => { executor.cb = cb; return () => {}; }, execute: async (command) => { executor.command = command; }, cancel: async () => {} };
  f = fixture(t, { actionExecutor: executor, config: { cancelTimeoutMs: 15 } });
  f.submit(); await until(() => executor.command); const old = executor.command;
  const newest = f.submit('파란 발판으로 이동해');
  await until(() => f.c.operation.status === 'unknown'); assert.equal(f.c.task.state, 'blocked');
  assert.equal(f.model.inputs.length, 2); // Selection + admission; no replacement selection before ACK.
  executor.cb({ schema_version: 1, session_id: old.session_id, map_instance_id: old.map_instance_id, operation_id: old.operation_id,
    task_id: old.task_id, task_epoch: old.task_epoch, sequence: 1, status: 'cancelled', phase: null,
    result: { confirmed: true, detail: '실제 정지 확인' }, error: null });
  await until(() => executor.command.task_id === newest.task_id); assert.equal(f.model.inputs.length, 3);
});

test('duplicate commands and results are idempotent; conflicting command rejected', async (t) => {
  const f = fixture(t), id = randomUUID(); const a = f.submit(undefined, id), b = f.submit(undefined, id);
  assert.equal(a.task_id, b.task_id); assert.throws(() => f.submit('different', id), /command_id_conflict/);
  await until(() => f.world.executions.length === 1);
  const result = f.world.advance('player_passed'); f.c.executionEvent(result); f.c.executionEvent({ ...result, sequence: result.sequence + 1 });
  f.submit(undefined, id); assert.equal(f.world.executions.length, 1); assert.equal(f.c.results.length, 1);
});

test('observation fails closed: unavailable, invalid, stale, hidden candidate; model never invoked', async (t) => {
  for (const provider of [
    { getObservation: async () => { throw new Error('network'); } },
    { getObservation: async () => new Promise(() => {}) },
    { getObservation: async (ctx) => ({ ...mockObservation(ctx), schema_version: 99 }) },
    { getObservation: async (ctx) => ({ ...mockObservation(ctx), observed_at: '2000-01-01T00:00:00.000Z' }) },
    { getObservation: async (ctx) => { const o = mockObservation(ctx); o.known_objects.pop(); return o; } },
  ]) {
    const f = fixture(t, { observationProvider: provider }); f.submit(); await until(() => f.c.task.state === 'failed');
    assert.equal(f.model.inputs.length, 0); assert.equal(f.world.executions.length, 0);
  }
});

test('unrelated revision change allowed; changed target/guard or world instance rejected at preflight', async (t) => {
  for (const variant of ['unrelated', 'target', 'guard', 'instance']) {
    let calls = 0;
    const f = fixture(t, { observationProvider: { getObservation: async (ctx) => {
      const o = mockObservation(ctx, { revision: ++calls });
      if (calls > 1) {
        if (variant === 'target') o.known_objects[0].state.pressed = true;
        if (variant === 'guard') o.available_actions[0].guard_token = 'changed';
        if (variant === 'instance') o.map_instance_id = 'another';
      }
      return o;
    } } });
    f.submit(); await until(() => ['accepted', 'failed'].includes(f.c.task.state));
    assert.equal(f.world.executions.length, variant === 'unrelated' ? 1 : 0);
  }
});

test('execution timeout stays unknown, prevents new ID retry, accepts only correlated late result', async (t) => {
  const f = fixture(t, { config: { executionTimeoutMs: 15 } }); f.submit(); await until(() => f.c.task.state === 'unknown');
  assert.equal(f.c.task.error, 'execution_timeout'); assert.throws(() => f.submit(), /execution_outcome_unknown/);
  const command = f.world.command;
  f.c.executionEvent({ schema_version: 1, ...command, sequence: 9, status: 'completed' });
  assert.equal(f.c.task.state, 'unknown');
  f.world.advance('player_passed'); assert.equal(f.c.task.state, 'completed');
});

test('opt-in preflight replan uses fresh observations and stays bounded before any dispatch', async t => {
  for (const continual of [false,true]) {
    let observations=0;
    const f=fixture(t,{config:{preflightReplans:1},observationProvider:{getObservation:async context=>{
      const observation=mockObservation(context,{revision:++observations});
      observation.available_actions[0].guard_token=continual?`guard-${observations}`:observations===1?'before':'after';
      return observation;
    }}});
    f.submit();await until(()=>['accepted','failed'].includes(f.c.task.state));
    assert.equal(f.model.inputs.length,2);
    assert.equal(f.model.inputs[1].observation_revision,3);
    assert.notEqual(f.model.inputs[0].request_id,f.model.inputs[1].request_id);
    assert.equal(f.c.task.preflight_replans,1);
    assert.equal(f.world.executions.length,continual?0:1);
    if(continual) assert.equal(f.c.task.error,'execution_precondition_changed');
  }
});

test('cancel during the replan prevents dispatch of its late result', async t => {
  let observations=0, modelCalls=0;
  const delayed=defer();
  const f=fixture(t,{config:{preflightReplans:1},observationProvider:{getObservation:async context=>{
    const observation=mockObservation(context,{revision:++observations});
    observation.available_actions[0].guard_token=observations===1?'before':'after';return observation;
  }},actionModel:{async decide(input){if(++modelCalls===2)await delayed.promise;return response(input);}}});
  f.submit();await until(()=>modelCalls===2);f.c.cancel();delayed.resolve();await turn();await turn();
  assert.equal(f.world.executions.length,0);assert.equal(f.c.task.state,'cancelled');
});

test('dispatch failure is unknown; real engine failure remains distinct from model failure', async (t) => {
  const executor = { subscribe: () => () => {}, execute: async () => { throw new Error('broken write'); }, cancel: async () => {} };
  const f = fixture(t, { actionExecutor: executor }); f.submit(); await until(() => f.c.task.state === 'unknown');
  assert.equal(f.c.task.error, 'execution_failed'); assert.equal(f.c.task.stage, 'execution');
  const g = fixture(t); g.submit(); await until(() => g.c.task.state === 'accepted'); g.world.advance('failed');
  assert.equal(g.c.task.state, 'failed'); assert.equal(g.c.task.error, 'navigation_failed'); assert.equal(g.c.task.result.confirmed, true);
  const h = fixture(t, { actionModel: { decide: async () => { throw new Error('offline'); } } });
  h.submit(); await until(() => h.c.task.state === 'failed'); assert.equal(h.c.task.stage, 'model'); assert.equal(h.world.executions.length, 0);
});

test('history/utterances stay bounded and command ledger refuses overflow instead of replaying old IDs', async (t) => {
  const f = fixture(t, { config: { maxHistory: 2, maxUtterances: 3, maxCommands: 2 } });
  for (let i = 0; i < 10; i++) f.c.memory.add({ speaker: 'user', text: `기억 ${i}` });
  assert.equal(f.c.memory.utterances.length, 3);
  f.submit('그거 밟아줘'); await f.c.pumpPromise;
  f.submit('저거 밟아줘'); await f.c.pumpPromise;
  assert.equal(f.c.history.length, 2); assert.throws(() => f.submit(), /session_command_capacity/);
});

test('connection loss invalidates pending decision; session close cleans subscriptions/memory and ignores old result', async (t) => {
  const p = defer(); let input;
  const f = fixture(t, { actionModel: { decide: (i) => { input = i; return p.promise; } } });
  f.submit(); await until(() => input); f.c.disconnect(); p.resolve(await response(input)); await turn();
  assert.equal(f.world.executions.length, 0); assert.equal(f.c.task.error, 'observation_disconnected');
  f.c.close(); assert.equal(f.c.timers.size, 0); assert.equal(f.world.listenerCount('event'), 0);
  assert.equal(f.c.memory.utterances.length, 0); assert.equal(f.c.commands.size, 0);
  const g = fixture(t, { actionModel: { decide: () => response(input) } });
  g.submit(); await until(() => g.c.task.state === 'failed'); assert.equal(g.world.executions.length, 0);
});

test('swappable object IDs and alternate model need no coordinator changes; enum semantics preserved', async (t) => {
  const f = fixture(t, { objects: { plateId: 'other_27', exitId: 'gate_Z' }, actionModel: { decide: response } });
  f.submit('other_27 밟고 있어'); await until(() => f.world.executions.length === 1);
  assert.equal(f.world.command.action.target_id, 'other_27');
  assert.deepEqual(mapKyungminState('WaitingForPlayer', { plate_held: true }), { status: 'running', phase: 'waiting_for_player' });
  assert.throws(() => mapKyungminState('Completed', { arrived: true }), /hold_not_completed/);
});

test('voice deltas/delegation produce confirmation draft only; greeting does not start model; correction invalidates token', async (t) => {
  const f = fixture(t), sent = [];
  const d = new GameDialogueAdapter({ coordinator: f.c, config: f.config, send: (e) => sent.push(e) }); t.after(() => d.dispose());
  const transcript = (delta, start, end, speaker = 'input') => d.handle({ type: `session.${speaker}_transcript.delta`, delta, start_ms: start, end_ms: end, event_id: randomUUID() });
  const delegate = (offset) => d.handle({ type: 'session.delegation.created', offset_ms: offset, delegation: { id: randomUUID(), target: 'client' } });
  transcript('안녕', 0, 100); delegate(150); assert.equal(d.draft, null); assert.equal(f.model.inputs.length, 0);
  transcript('파란 발판을 ', 200, 300); transcript('밟고 있어', 310, 400); delegate(500);
  const old = d.draft.draft_id; assert.equal(f.model.inputs.length, 0);
  transcript(' 아니, 파란 발판으로 이동해', 600, 800);
  assert.throws(() => d.confirm({ draft_id: old }), /stale_voice_draft/);
  delegate(900); const token = d.draft.draft_id;
  d.confirm({ draft_id: token }); assert.throws(() => d.confirm({ draft_id: token }), /stale_voice_draft/);
  await until(() => f.world.executions.length === 1);
  assert.equal(f.model.inputs[0].user_request.source, 'voice_confirmed');
  assert.equal(sent.some((e) => e.type === 'response.create'), false);
  transcript('계속 이야기할 수 있어?', 950, 1100); assert.equal(f.c.task.state, 'accepted');
  f.world.advance('holding'); assert.equal(d.closed, false);
  const append = sent.at(-1); d.handle({ type: 'session.thinking.appended', client_event_id: append.event_id });
  assert.equal(d.delivery, 'context_accepted');
  d.dispose(); assert.equal(d.pending.size, 0);
});

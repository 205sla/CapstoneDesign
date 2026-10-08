import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Coordinator } from '../src/coordinator/coordinator.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { validateObservation, revalidateDecision } from '../src/coordinator/contracts.mjs';
import { GameDialogueAdapter } from '../src/coordinator/dialogue-adapter.mjs';
import { MockWorld, MockActionModel, mockObservation } from '../src/coordinator/mock.mjs';

async function until(fn) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(resolve => setTimeout(resolve, 2)); }
  assert.fail('condition not reached');
}
const view = { player_distance_m: 10, player_right_m: 3, player_forward_m: 9 };
function fixture(t, { change = () => {}, decide = input => new MockActionModel().decide(input) } = {}) {
  let observations = 0;
  const world = new MockWorld(), config = coordinatorConfig();
  const context = { session_id: randomUUID(), map_instance_id: randomUUID(), observer_id: 'companion' };
  const coordinator = new Coordinator({ context, config, actionExecutor: world, actionModel: { decide },
    observationProvider: { getObservation: async ctx => {
      const obs = mockObservation(ctx, { revision: ++observations });
      obs.known_objects[0].view_context = { ...view };
      if (observations > 1) {
        // The named target is now left/behind and farther from the player.
        obs.known_objects[0].view_context = { player_distance_m: 12, player_right_m: -3, player_forward_m: -11 };
        change(obs);
      }
      return obs;
    } } });
  t.after(() => { coordinator.close(); world.close(); });
  return { coordinator, world, config, submit: text => coordinator.submit({ command_id: randomUUID(), text }) };
}

test('camera/relative-distance changes preserve the input-time target, including a relative request', async t => {
  for (const text of ['파란 발판으로 이동해', '오른쪽 발판으로 이동해']) {
    let input, finish, calls = 0;
    const f = fixture(t, { decide: value => { calls++; input = value; return new Promise(resolve => { finish = resolve; }); } });
    f.submit(text); await until(() => finish);
    assert.equal(input.observation.known_objects[0].view_context.player_right_m, 3);
    // Deterministic selector stands in for a model resolving the input-time right target.
    const candidate = input.observation.available_actions.find(action => action.action === 'move_to' &&
      input.observation.known_objects.find(object => object.id === action.target_id)?.view_context.player_right_m > 0);
    assert.ok(candidate);
    const selected = { ...Object.fromEntries(['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(key => [key, input[key]])),
      kind: 'action', candidate_id: candidate.candidate_id, action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
    finish(selected);
    await until(() => ['accepted', 'failed'].includes(f.coordinator.task.state));
    assert.equal(f.coordinator.task.state, 'accepted');
    assert.equal(f.world.executions.length, 1); assert.equal(calls, 1);
    assert.equal(f.world.command.action.target_id, selected.action.target_id);
    assert.deepEqual(input.observation.known_objects[0].view_context, view); // Input never rewritten with the new camera.
  }
});

test('view changes do not bypass target, puzzle, scope, world or execution guards', async t => {
  const changes = {
    position: obs => { obs.known_objects[0].position[0]++; },
    target_disabled: obs => { obs.known_objects[0].state.command_target_enabled = false; },
    plate_contact: obs => { obs.known_objects[0].state.pressed = true; },
    door_state: obs => { obs.known_objects[1].state.open = true; },
    hidden: obs => { obs.known_objects[0].visibility = 'remembered'; },
    missing: obs => { obs.known_objects.shift(); },
    guard: obs => { obs.available_actions[0].guard_token = 'new_guard'; },
    busy: obs => { obs.execution_idle = false; },
    world: obs => { obs.map_instance_id = 'other_world'; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const f = fixture(t, { change }); f.submit('내가 문을 통과할 때까지 파란 발판을 밟고 있어');
    await until(() => ['accepted', 'failed'].includes(f.coordinator.task.state));
    assert.equal(f.coordinator.task.state, 'failed', name);
    assert.equal(f.world.executions.length, 0, name);
  }
});

test('view_context accepts only reference measurements; legacy state still remains guarded', async () => {
  const context = { session_id: 'session', map_instance_id: 'map', observer_id: 'npc' };
  const before = mockObservation(context);
  validateObservation(before, context); // Existing producers need not add the optional field.
  before.known_objects[0].view_context = { ...view };
  validateObservation(before, context);
  for (const invalid of [{ ...view, pressed: false }, { ...view, player_distance_m: -1 }, { ...view, player_right_m: Infinity }]) {
    const obs = structuredClone(before); obs.known_objects[0].view_context = invalid;
    assert.throws(() => validateObservation(obs, context), /invalid_schema/);
  }
  const candidate = before.available_actions[0];
  const decision = { candidate_id: candidate.candidate_id, action: { action: candidate.action, target_id: candidate.target_id, arguments: candidate.arguments } };
  before.known_objects[0].state.player_distance_m = 10;
  const after = structuredClone(before); after.known_objects[0].state.player_distance_m = 11;
  assert.throws(() => revalidateDecision(decision, before, after), /execution_precondition_changed/);
});

test('real clarification delivery keeps the 400-byte limit without splitting Unicode characters', async t => {
  const fixed = '엔진이 발판 접촉과 유지를 확인했습니다. 전체 작업은 진행 중입니다.';
  const cases = [[fixed, fixed], ['가'.repeat(132) + '😀', '가'.repeat(132) + '😀'],
    ['가'.repeat(132) + 'a😀', '가'.repeat(132) + 'a'], ['😀'.repeat(120), '😀'.repeat(100)]];
  for (const [question, expected] of cases) {
    const f = fixture(t, { decide: async input => ({ ...Object.fromEntries(
      ['schema_version', 'session_id', 'map_instance_id', 'request_id', 'task_id', 'task_epoch', 'observation_revision'].map(key => [key, input[key]])),
      kind: 'ask', question }) });
    const sent = [];
    const dialogue = new GameDialogueAdapter({ coordinator: f.coordinator, config: f.config, send: event => sent.push(event) });
    t.after(() => dialogue.dispose());
    f.submit('어느 발판인지 알려 줘'); await until(() => f.coordinator.task.state === 'asking');
    const content = sent.filter(event => event.type === 'session.commentary.append').at(-1).content;
    assert.equal(content, expected); assert.ok(Buffer.byteLength(content) <= 400);
    assert.equal(content.isWellFormed(), true); assert.equal(content.includes('\uFFFD'), false);
    assert.equal(f.world.executions.length, 0);
  }
});

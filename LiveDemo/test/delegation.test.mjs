import test from 'node:test';
import assert from 'node:assert/strict';
import { DelegationExecutor } from '../src/delegation.mjs';
import { sessionConfig } from '../src/live-session.mjs';

const frame = (event, delegation_id = 'item_delegation') => ({ type: 'response.event', delegation_id, event });
const created = (id = 'resp_1') => frame({ type: 'response.created', response: { id } });
const done = (id = 'resp_1') => frame({ type: 'response.completed', response: { id, status: 'completed', output: [] } });
const call = (id = 'call_1', text = '안녕하세요') => frame({ type: 'response.output_item.done', item: {
  id: `fc_${id}`, type: 'function_call', status: 'completed', call_id: id, name: 'print_to_screen', arguments: JSON.stringify({ text }),
} });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(execute) {
  const commands = [], calls = [], errors = [];
  const handler = new DelegationExecutor({ sessionId: 'live_1', send: (event) => commands.push(event),
    broker: { execute: async (item) => { calls.push(item); return execute ? execute(item) : { ok: true, screen: true, logged: true, job_id: 'job_123456', text: JSON.parse(item.arguments).text }; } },
    onError: (code) => errors.push(code),
  });
  return { handler, commands, calls, errors };
}

test('Live config has separate prompts, one print tool, Responses delegation, no Realtime fields', () => {
  const config = sessionConfig({});
  assert.equal(config.model, 'gpt-live-1');
  assert.equal(config.delegation.type, 'responses');
  assert.equal(config.delegation.responses.tools.length, 1);
  assert.equal(config.delegation.responses.tools[0].name, 'print_to_screen');
  assert.notEqual(config.instructions, config.delegation.responses.instructions);
  assert.equal(config.delegation.responses.tool_choice, 'auto');
  assert.match(config.delegation.responses.instructions, /백이십삼/);
  assert.match(config.delegation.responses.instructions, /표기를 지정하면 그 지시를 우선/);
  assert.deepEqual(config.client.data_channel.allowed_client_events, ['session.close']);
  for (const key of ['type', 'modalities', 'turn_detection', 'input_audio_format', 'output_audio_format']) assert.equal(config[key], undefined);
});

test('partial arguments and unwrapped Realtime-shaped events cannot execute', async () => {
  const { handler, calls, commands } = setup();
  handler.handle(created());
  handler.handle(frame({ type: 'response.function_call_arguments.delta', delta: '{"text":' }));
  handler.handle(frame({ type: 'response.function_call_arguments.done', arguments: '{"text":"안녕"}' }));
  handler.handle(call().event);
  await tick();
  assert.equal(calls.length, 0); assert.equal(commands.length, 0);
});

test('completed nested item executes once, waits for Unreal, then submits result and resumes', async () => {
  let finish;
  const { handler, calls, commands } = setup(() => new Promise((resolve) => { finish = resolve; }));
  handler.handle(created()); handler.handle(call()); handler.handle(call());
  assert.equal(calls.length, 0);
  handler.handle(done());
  assert.equal(calls.length, 1); assert.equal(commands.length, 0);
  finish({ ok: true, screen: true, logged: true, job_id: 'job_123456', text: '안녕하세요' });
  await tick();
  assert.deepEqual(commands.map((event) => event.type), ['response.item.create', 'response.create']);
  assert.equal(commands[0].item.call_id, 'call_1');
  assert.equal(JSON.parse(commands[0].item.output).ok, true);
  assert.deepEqual(Object.keys(commands[1]).sort(), ['event_id', 'type']);
  assert.equal(handler.busy, true); // awaiting resumed backend lifecycle
  handler.handle(created('resp_2')); handler.handle(done('resp_2'));
  handler.handle(done()); await tick();
  assert.equal(handler.busy, false);
  assert.equal(commands.length, 2);
});

test('all pending function outputs precede one continuation', async () => {
  const { handler, commands } = setup();
  handler.handle(created()); handler.handle(call('call_a')); handler.handle(call('call_b', '준비 완료')); handler.handle(done());
  await tick();
  assert.deepEqual(commands.map((event) => event.type), ['response.item.create', 'response.item.create', 'response.create']);
});

test('output_item.done remains authoritative when optional function status is omitted', async () => {
  const { handler, calls } = setup();
  const event = call(); delete event.event.item.status;
  handler.handle(created()); handler.handle(event); handler.handle(done()); await tick();
  assert.equal(calls.length, 1);
});

test('Unreal failure is returned to the model without fabricated success', async () => {
  const { handler, commands } = setup(() => ({ ok: false, error: 'unreal_disconnected', job_id: 'job_failed' }));
  handler.handle(created()); handler.handle(call()); handler.handle(done()); await tick();
  assert.equal(JSON.parse(commands[0].item.output).ok, false);
  assert.equal(JSON.parse(commands[0].item.output).error, 'unreal_disconnected');
});

test('partial output failure reaches the backend before continuation, without automatic retry', async () => {
  const result = { job_id: 'locked_job_1', ok: false, screen: false, logged: true,
    execution_confirmed: true, text: '안녕하세요', error: 'screen_output_locked', screen_error: 'screen_output_locked' };
  const { handler, commands, calls } = setup(() => result);
  handler.handle(created()); handler.handle(call()); handler.handle(done()); await tick();
  assert.deepEqual(commands.map((event) => event.type), ['response.item.create', 'response.create']);
  assert.deepEqual(JSON.parse(commands[0].item.output), result);
  handler.handle(created('resp_confirmation')); handler.handle(done('resp_confirmation')); await tick();
  assert.equal(calls.length, 1); assert.equal(handler.busy, false);
  const config = sessionConfig({});
  assert.match(config.instructions, /한쪽만 출력/);
  assert.match(config.delegation.responses.instructions, /screen_output_locked/);
});

test('greetings or text-only backend replies never dispatch a tool', async () => {
  const { handler, calls, commands } = setup();
  handler.handle({ type: 'session.input_transcript.delta', delta: '안녕하세요' });
  handler.handle(created());
  handler.handle(frame({ type: 'response.output_item.done', item: { type: 'message', content: [] } }));
  handler.handle(done()); await tick();
  assert.equal(calls.length, 0); assert.equal(commands.length, 0);
  // This tests event routing only, not the real model's interpretation of Korean.
});

test('failed response never executes collected calls; disposed session cannot submit late results', async () => {
  const first = setup(); first.handler.handle(created()); first.handler.handle(call());
  first.handler.handle(frame({ type: 'response.failed', response: { id: 'resp_1', status: 'failed' } }));
  assert.equal(first.calls.length, 0); assert.deepEqual(first.errors, ['backend_failed']);
  let finish;
  const second = setup(() => new Promise((resolve) => { finish = resolve; }));
  second.handler.handle(created()); second.handler.handle(call()); second.handler.handle(done());
  second.handler.dispose(); finish({ ok: true }); await tick();
  assert.equal(second.commands.length, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { mockObservation } from '../src/coordinator/mock.mjs';
import { dialogueGameFacts } from '../src/coordinator/dialogue-game-context.mjs';
import {ContextStreamDecoder} from '../scripts/context-stream-decoder.mjs';
import { LiveSession } from '../src/live-session.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';

const pause = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await pause(); }
  assert.fail('condition not reached');
}
function decoded(events) {
  const decoder=new ContextStreamDecoder();
  for(const {content=''} of events)decoder.push(content);
  return decoder;
}
const snapshots=events=>decoded(events).states;
function fixture(t, env = {}) {
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', ...env } });
  const events = [], control = { ack: true, reject: false };
  let dialogue;
  dialogue = runtime.createDialogue({ send(event) {
    events.push(event);
    if (control.ack) dialogue.handle(control.reject && event.content.includes(' 1/') ?
      { type: 'error', client_event_id: event.event_id, error: { code: 'test_rejected' } } :
      { type: event.type.replace(/append$/, 'appended'), client_event_id: event.event_id });
  } });
  t.after(() => runtime.close());
  return { runtime, dialogue, feed: dialogue.gameContext, events, control };
}

test('first ready voice session receives actual map facts before any command or delegation', async (t) => {
  const { runtime, dialogue, feed, events } = fixture(t);
  assert.equal(events.length, 0);
  dialogue.start(); dialogue.start();
  await until(() => feed.status === 'accepted');
  const scene = snapshots(events)[0];
  assert.equal(scene.map, 'mock_puzzle');
  assert.equal(scene.objects.find((o) => o.kind === 'door').state.open, false);
  assert.equal(scene.objects.find((o) => o.kind === 'pressure_plate').label, '파란 발판');
  assert.equal(scene.coordinate_frame.unit, 'cm');
  assert.ok(events.every((e) => e.type === 'session.thinking.append' && e.delegation_id === null));
  assert.equal(runtime.coordinator.task, null);
  assert.equal(runtime.coordinator.actionModel.inputs.length, 0);
  assert.equal(runtime.world.executions.length, 0);
  assert.equal(runtime.coordinator.lastRevision, undefined);
  assert.equal(dialogue.snapshot().game_context.status, 'accepted');
});

test('feedback speech window defers periodic context but never blocks invalidation', async t => {
  const { dialogue, feed, events } = fixture(t);
  dialogue.start(); await until(() => feed.status === 'accepted');
  feed.canRefresh = () => false;
  const count = events.length; await feed.refresh(); assert.equal(events.length, count);
  await feed.unavailable('observation_stale');
  assert.equal(feed.status, 'unavailable'); assert.match(events.at(-1).content, /game_context unavailable/);
  feed.canRefresh = () => true; await feed.refresh(); assert.equal(feed.status, 'accepted');
});

test('ordinary conversation refreshes door state and view; identical observations revalidate without a model heartbeat', async (t) => {
  const { runtime, dialogue, feed, events } = fixture(t);
  dialogue.start(); await until(() => feed.status === 'accepted');
  const count = events.length; await feed.refresh();
  assert.equal(snapshots(events).length, 1);
  assert.equal(events.length, count);
  runtime.world.getObservation = (context) => {
    const observation = mockObservation(context, { revision: 2 });
    observation.known_objects[1].state.open = true;
    observation.known_objects[0].view_context = { player_right_m: -2, player_forward_m: 3, player_distance_m: 4 };
    return observation;
  };
  feed.lastReadAt = 0;
  dialogue.handle({ type: 'session.input_transcript.delta', event_id: 'question', start_ms: 0, end_ms: 100, delta: '문 열렸어?' });
  await until(() => feed.revision === 2);
  assert.equal(snapshots(events).at(-1).objects.find((o) => o.kind === 'door').state.open, true);
  assert.equal(decoded(events).scene().objects[1].view_context.player_right_m, -2);
  assert.equal(dialogue.draft, null); assert.equal(runtime.coordinator.task, null);
});

test('idle polling sees game changes with no user speech or action request', async (t) => {
  const { runtime, dialogue, feed, events } = fixture(t, { COORD_OBSERVATION_MAX_AGE_MS: '100' });
  dialogue.start(); await until(() => feed.status === 'accepted');
  runtime.world.getObservation = (context) => {
    const observation = mockObservation(context, { revision: 2 });
    observation.known_objects[0].state.pressed = true;
    return observation;
  };
  await until(() => feed.revision === 2);
  assert.equal(snapshots(events).at(-1).objects.find((o) => o.kind === 'pressure_plate').state.pressed, true);
  assert.equal(runtime.coordinator.actionModel.inputs.length, 0);
});

test('view changes use an independent compact channel; state field removal replaces state and object removal resets the whole map', async t => {
  const { runtime, dialogue, feed, events } = fixture(t);
  dialogue.start(); await until(() => feed.status === 'accepted'); clearInterval(feed.timer);
  const observation = mockObservation(runtime.coordinator.context, { revision: 2 });
  observation.known_objects[0].view_context = { player_right_m: 1, player_forward_m: 2, player_distance_m: 3 };
  runtime.world.getObservation = () => ({ ...observation, observed_at: new Date().toISOString() });
  let start = events.length;
  await feed.refresh();
  const update = events.slice(start);
  assert.equal(update.length, 1, 'small delta is a single complete message');
  assert.match(update[0].content, /^\[game_spatial \d+ complete\]/);
  assert.equal(snapshots(events).length,1,'rotation does not republish device state');
  assert.doesNotMatch(update[0].content, /"label"|"available_actions"/);
  assert.ok(events.every(e => !/observed_at|observation_revision|\d{4}-\d{2}-\d{2}T/.test(e.content)), 'transport metadata never enters spoken context');
  assert.equal(decoded(events).scene().objects.find(o => o.kind === 'pressure_plate').view_context.player_right_m, 1);
  observation.observation_revision++;
  observation.known_objects[0].state = { pressed: true };
  await feed.refresh();
  assert.deepEqual(snapshots(events).at(-1).objects.find(o => o.kind === 'pressure_plate').state, { pressed: true });
  observation.observation_revision++;
  observation.known_objects.pop(); observation.available_actions = [];
  start = events.length; await feed.refresh();
  assert.doesNotMatch(events.slice(start).map(e => e.content).join(''), /"changes":/);
  assert.equal(snapshots(events).at(-1).objects.length, 1);
});

test('rejected delta and missing optional object field recover with full snapshots', async t => {
  const { runtime, dialogue, feed, events, control } = fixture(t);
  let observation = mockObservation(runtime.coordinator.context);
  observation.known_objects[0].view_context = { player_right_m: 1, player_forward_m: 2, player_distance_m: 3 };
  runtime.world.getObservation = () => ({ ...observation, observed_at: new Date().toISOString() });
  dialogue.start(); await until(() => feed.status === 'accepted'); clearInterval(feed.timer);
  observation = structuredClone(observation); observation.observation_revision++;
  observation.known_objects[0].view_context.player_right_m = 2;
  observation.known_objects[0].state.description = '긴 변경분 거절 재현'.repeat(20);
  control.reject = true; await feed.refresh();
  assert.equal(feed.status, 'unavailable'); assert.equal(snapshots(events).length, 1);
  control.reject = false; let start = events.length; await feed.refresh();
  assert.equal(feed.status, 'accepted');
  assert.doesNotMatch(events.slice(start).map(e => e.content).join(''), /"changes":/);
  delete observation.known_objects[0].view_context; observation.observation_revision++;
  start = events.length; await feed.refresh();
  assert.doesNotMatch(events.slice(start).map(e => e.content).join(''), /"changes":/);
  assert.equal(decoded(events).scene().objects.find(o => o.kind === 'pressure_plate').view_context, undefined);
});

test('context preserves Unicode without clipping; sends complete only after every fragment ACK', async (t) => {
  const { runtime, dialogue, feed, events, control } = fixture(t);
  const description = '문🙂'.repeat(90);
  runtime.world.getObservation = (context) => {
    const observation = mockObservation(context);
    observation.known_objects[0].state.description = description;
    return observation;
  };
  control.ack = false; dialogue.start();
  await until(() => events.length > 2);
  assert.equal(snapshots(events).length, 0);
  for (const event of [...events]) dialogue.handle({ type: 'session.thinking.appended', client_event_id: event.event_id });
  await until(() => events.some((e) => /complete\]/.test(e.content)));
  const complete = events.at(-1);
  dialogue.handle({ type: 'session.thinking.appended', client_event_id: complete.event_id });
  await until(() => feed.status === 'accepted');
  assert.equal(snapshots(events)[0].objects.find((o) => o.kind === 'pressure_plate').state.description, description);
  assert.ok(events.every((e) => e.content.isWellFormed() && Buffer.byteLength(e.content) <= 400));
});

test('rejected fragments never commit a partial map and next refresh recovers', async (t) => {
  const { dialogue, feed, events, control } = fixture(t);
  control.reject = true; dialogue.start(); await until(() => feed.status === 'unavailable' && !feed.reading);
  assert.equal(snapshots(events).length, 0);
  assert.match(events.at(-1).content, /unavailable/);
  control.reject = false; await feed.refresh();
  assert.equal(feed.status, 'accepted'); assert.equal(snapshots(events).length, 1);
});

test('a slow append ACK cannot promote an expired observation to current map context', async (t) => {
  const { dialogue, feed, events, control } = fixture(t, { COORD_OBSERVATION_MAX_AGE_MS: '50' });
  control.ack = false; dialogue.start();
  await until(() => events.length > 2);
  clearInterval(feed.timer);
  await pause(70);
  control.ack = true;
  for (const event of [...events]) dialogue.handle({ type: 'session.thinking.appended', client_event_id: event.event_id });
  await until(() => feed.status === 'unavailable');
  assert.equal(feed.error, 'observation_stale');
  assert.equal(snapshots(events).length, 0);
});

test('an unavailable optional initial scene does not conceal current engine facts', async (t) => {
  const { runtime, dialogue, feed, events } = fixture(t);
  runtime.coordinator.initialSceneProvider = { getInitialScene() { throw new Error('initial_scene_read_failed'); } };
  dialogue.start(); await until(() => feed.status === 'accepted');
  assert.equal(snapshots(events)[0].objects.length, 2);
  assert.deepEqual(snapshots(events)[0].initial_relations, []);
});

test('per-agent voice context never reads or reuses authored whole-level relations', async t => {
  for (const cached of [false, true]) {
    const { runtime, dialogue, feed, events } = fixture(t);
    const observation = mockObservation(runtime.coordinator.context);
    observation.agent_context = { agent_id: 'entity-' + 'a'.repeat(32),
      observation_session: '11111111-2222-3333-4444-555555555555', active_scope_ids: ['room_a'],
      experience_sequence: 0, entity_samples_omitted: 0, omitted_remembered_objects: 0,
      omitted_experiences: 0, recent_experiences: [] };
    const prior = { snapshot: { puzzles: [{ relations: [
      { subject: 'fixture_plate', predicate: 'controls', object: 'fixture_exit' },
    ] }] } };
    let reads = 0;
    runtime.coordinator.initialSceneProvider = { getInitialScene() { reads++; return prior; } };
    runtime.world.getObservation = () => ({ ...observation, observed_at: new Date().toISOString() });
    if (cached) feed.initialScene = prior;
    // Both endpoints are public, but the authored causal edge is not witnessed evidence.
    assert.deepEqual(dialogueGameFacts(observation, prior).initial_relations, []);
    dialogue.start(); await until(() => feed.status === 'accepted');
    assert.equal(reads, 0);
    assert.deepEqual(snapshots(events)[0].initial_relations, []);
    assert.equal(snapshots(events)[0].objects.length, 2);
    await runtime.close();
  }
});

test('stale, mismatched and regressed observations invalidate old context without invoking a model', async (t) => {
  for (const [mutate, code] of [
    [(o) => { o.observed_at = '2000-01-01T00:00:00.000Z'; }, 'observation_stale'],
    [(o) => { o.map_instance_id = 'other_world'; }, 'identity_mismatch'],
    [(o) => { o.observation_revision = 0; }, 'observation_regressed'],
  ]) {
    const { runtime, dialogue, feed, events } = fixture(t);
    dialogue.start(); await until(() => feed.status === 'accepted');
    runtime.world.getObservation = (context) => { const o = mockObservation(context); mutate(o); return o; };
    await feed.refresh();
    assert.equal(feed.status, 'unavailable'); assert.equal(feed.error, code);
    assert.equal(snapshots(events).length, 1);
    assert.match(events.at(-1).content, /unavailable/);
    assert.equal(runtime.coordinator.actionModel.inputs.length, 0);
    dialogue.dispose();
  }
});

test('disconnect or voice disposal cannot publish a late observation from the old world', async (t) => {
  for (const disconnect of [false, true]) {
    const { runtime, dialogue, feed, events } = fixture(t);
    let finish;
    runtime.world.getObservation = (context) => new Promise((resolve) => { finish = () => resolve(mockObservation(context)); });
    dialogue.start(); await until(() => finish);
    if (disconnect) runtime.world.emit('event', { type: 'disconnected' });
    else dialogue.dispose();
    finish(); await until(() => !feed.reading);
    assert.equal(snapshots(events).length, 0);
    if (disconnect) assert.equal(feed.status, 'unavailable');
    else assert.equal(events.length, 0);
    dialogue.dispose();
  }
});

test('static relations stay scoped, remembered facts keep their label, and private guards are omitted', () => {
  const observation = mockObservation({ session_id: 's', map_instance_id: 'm', observer_id: 'ai' });
  observation.known_objects[1].visibility = 'remembered';
  const edges = [
    { subject: 'fixture_plate', predicate: 'controls', object: 'fixture_exit' },
    { subject: 'fixture_plate', predicate: 'near', object: 'secret_actor' },
  ];
  const facts = dialogueGameFacts(observation, { snapshot: { puzzles: [{ relations: edges }] } });
  assert.deepEqual(facts.initial_relations, edges.slice(0, 1));
  assert.equal(facts.objects.find((o) => o.id === 'fixture_exit').visibility, 'remembered');
  assert.equal(JSON.stringify(facts).includes('secret_actor'), false);
  assert.equal(JSON.stringify(facts).includes('guard_token'), false);
});

test('oversized context fails visibly instead of silently truncating objects', async (t) => {
  const { runtime, dialogue, feed, events } = fixture(t);
  runtime.world.getObservation = (context) => {
    const o = mockObservation(context);
    for (let i = 0; i < 14; i++) o.known_objects.push({ ...o.known_objects[0], id: `large_${i}`, state: { description: '가'.repeat(280) } });
    return o;
  };
  dialogue.start(); await until(() => feed.status === 'unavailable');
  assert.equal(feed.error, 'dialogue_map_context_too_large');
  assert.equal(snapshots(events).length, 0);
});

test('F5: unavailable delivery retries after send failure, negative ACK and timeout; deduplicates only after ACK', async t => {
  for (const mode of ['send', 'reject', 'timeout']) {
    const { runtime, dialogue, feed } = fixture(t, { COORD_OBSERVATION_MAX_AGE_MS: '400', COORD_APPEND_TIMEOUT_MS: '30' });
    dialogue.start(); await until(() => feed.status === 'accepted'); clearInterval(feed.timer);
    let attempts = 0;
    const send = dialogue.send;
    dialogue.send = event => {
      if (event.content.startsWith('[game_context unavailable]') && ++attempts === 1) {
        if (mode === 'send') throw new Error('transport_down');
        if (mode === 'reject') queueMicrotask(() => dialogue.handle({ type: 'error', client_event_id: event.event_id }));
        return;
      }
      send(event);
    };
    runtime.world.getObservation = () => { throw new Error('same_observation_error'); };
    await feed.refresh();
    assert.equal(feed.snapshot().invalidation_accepted, false);
    await until(() => feed.snapshot().invalidation_accepted);
    assert.equal(attempts, 2, mode);
    await feed.refresh(); await feed.refresh();
    assert.equal(attempts, 2, mode);
    dialogue.dispose();
  }
});

test('F5: full ordinary append queue reserves an invalidation slot when the committed map expires', async t => {
  const { dialogue, feed, events, control } = fixture(t, { COORD_OBSERVATION_MAX_AGE_MS: '100' });
  dialogue.start(); await until(() => feed.status === 'accepted'); clearInterval(feed.timer);
  control.ack = false;
  for (let i = 0; i < 40; i++) dialogue.append('session.thinking.append', null, `pending ${i}`);
  assert.equal(dialogue.pending.size, 31);
  await until(() => feed.status === 'unavailable');
  assert.match(events.at(-1).content, /^\[game_context unavailable\]/);
  assert.equal(dialogue.pending.size, 32);
  assert.equal(feed.snapshot().invalidation_accepted, false);
  dialogue.handle({ type: 'session.thinking.appended', client_event_id: events.at(-1).event_id });
  await until(() => feed.snapshot().invalidation_accepted);
});

test('spatial invalidation cannot consume the slot reserved for global state invalidation',async t=>{
  const {dialogue,feed,events,control}=fixture(t);
  dialogue.start();await until(()=>feed.spatial.status==='accepted');clearInterval(feed.timer);
  control.ack=false;
  for(let i=0;i<31;i++)dialogue.append('session.thinking.append',null,`pending ${i}`);
  assert.equal(dialogue.pending.size,31);
  await feed.spatial.unavailable('observation_stale');
  assert.equal(dialogue.pending.size,31);assert.ok(feed.spatial.retryTimer);
  const invalidating=feed.unavailable('observation_disconnected');
  assert.equal(dialogue.pending.size,32);assert.match(events.at(-1).content,/^\[game_context unavailable\]/);
  dialogue.handle({type:'session.thinking.appended',client_event_id:events.at(-1).event_id});await invalidating;
  assert.equal(feed.snapshot().invalidation_accepted,true);assert.equal(feed.spatial.retryTimer,null);
});

class VoiceSocket extends EventEmitter {
  readyState = 0; bufferedAmount = 0; sent = [];
  send(bytes) {
    const event = JSON.parse(bytes); this.sent.push(event);
    if (event.type === 'session.start') queueMicrotask(() => this.receive({ type: 'session.started', session: { id: 'test_live' } }));
    if (this.ack !== false && event.type === 'session.thinking.append') queueMicrotask(() => this.receive({ type: 'session.thinking.appended', client_event_id: event.event_id }));
    if (event.type === 'session.close') queueMicrotask(() => this.receive({ type: 'session.closed', usage: {} }));
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  open() { this.readyState = 1; this.emit('open'); }
  close() { this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}
test('native session.started and WebRTC sideband readiness both start map context automatically', async (t) => {
  for (const native of [true, false]) {
    const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' } });
    t.after(() => runtime.close());
    const socket = new VoiceSocket(), Class = native ? NativeLiveSession : LiveSession;
    const session = new Class({ broker: {}, env: { COORDINATOR_MODE: 'mock' },
      dialogueFactory: (options) => runtime.createDialogue(options),
      socketFactory: () => { setImmediate(() => socket.open()); return socket; },
      clientFactory: () => ({ live: { create: async () => ({ session: { id: 'test_live' }, transport: { sdp: 'fixture' } }) } }),
    });
    await (native ? session.create('synthetic-key') : session.create('fixture_offer', 'synthetic-key'));
    await until(() => runtime.dialogue?.gameContext.status === 'accepted');
    assert.equal(snapshots(socket.sent)[0].objects.length, 2);
    assert.equal(runtime.coordinator.task, null);
    session.markStarted();
    assert.equal((await session.close()).finalized, true);
    const count = socket.sent.length;
    await pause(10); assert.equal(socket.sent.length, count);
  }
});

test('voice close drains pending context ACKs while rejecting new speech and without waiting for game work', async (t) => {
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock' } });
  t.after(() => runtime.close());
  const socket = new VoiceSocket();
  const session = new NativeLiveSession({ broker: {}, env: { COORDINATOR_MODE: 'mock' },
    dialogueFactory: (options) => runtime.createDialogue(options),
    socketFactory: () => { setImmediate(() => socket.open()); return socket; } });
  await session.create('synthetic-key');
  await until(() => runtime.dialogue?.gameContext.status === 'accepted');
  const dialogue = runtime.dialogue;
  runtime.submit({ command_id: 'active_at_close', text: '파란 발판을 밟고 있어' });
  await until(() => runtime.world.executions.length === 1); runtime.advance('holding');
  await until(() => dialogue.pending.size === 0);
  socket.ack = false;
  dialogue.append('session.thinking.append', null, '마지막 확인된 게임 상태');
  const pending = socket.sent.at(-1);
  const closing = session.close();
  await until(() => runtime.world.cancellations.length === 1);
  assert.equal(runtime.coordinator.task.state, 'cancelled');
  assert.equal(dialogue.busy, true);
  assert.equal(socket.sent.some((e) => e.type === 'session.close'), false);
  socket.receive({ type: 'session.input_transcript.delta', event_id: 'late', delta: '밟아줘', start_ms: 0, end_ms: 100 });
  assert.equal(dialogue.fragments.length, 0);
  socket.receive({ type: 'session.thinking.appended', client_event_id: pending.event_id });
  assert.equal(dialogue.pending.size, 0);
  assert.equal((await closing).finalized, true);
  assert.equal(runtime.coordinator.closed, false);
});

test('initial context waits for complete microphone speech and a settled Live input rather than its first fragment',async t=>{
 const f=fixture(t,{COORD_DEFER_INITIAL_CONTEXT:'1'}),d=f.dialogue;d.useCompletedTranscription();
 d.transcriptionStarted({id:'first'});
 d.handle({type:'session.input_transcript.delta',event_id:'live-first',delta:'안녕',start_ms:0,end_ms:200});
 assert.equal(f.feed.started,undefined);await pause(20);assert.equal(snapshots(f.events).length,0);
 d.completedTranscript({id:'first',item_id:'first',text:'안녕',start_ms:0,end_ms:400,audio_end_ms:400,latest:true});
 assert.equal(f.feed.started,undefined);await pause(1050);await until(()=>f.feed.status==='accepted');
 assert.equal(snapshots(f.events).length,1);
});

test('dialogue identifies only publicly observed self and human participants, with no inferred self from labels',()=>{
 const o=mockObservation({session_id:'s',map_instance_id:'m',observer_id:'npc'});
 o.agent_context={agent_id:o.known_objects[0].id};o.known_objects[1].state.role='player';
 let facts=dialogueGameFacts(o);assert.equal(facts.participants.assistant,o.known_objects[0].id);assert.deepEqual(facts.participants.human_players,[o.known_objects[1].id]);
 o.agent_context.agent_id='not-observed';facts=dialogueGameFacts(o);assert.equal(facts.participants.assistant,null);
});

test('cooperative microphone leaves a greeting social and sends facts on the first substantive turn without waiting for Live',async t=>{
 for(const first of ['안녕, 반가워.','안녕, 여기에 뭐가 있어?']){
  const f=fixture(t,{COORD_COOPERATIVE_PLAY:'1',COORD_DEFER_INITIAL_CONTEXT:'1'}),d=f.dialogue;
  d.useCompletedTranscription();d.transcriptionStarted({id:'speech'});
  assert.equal(f.feed.started,undefined);
  d.handle({type:'session.input_transcript.delta',event_id:'first-word',delta:'안녕',start_ms:0,end_ms:120});
  assert.equal(f.feed.started,undefined);
  d.completedTranscript({id:'speech',text:first,start_ms:0,end_ms:240,audio_end_ms:240,latest:true});
  if(first==='안녕, 반가워.'){
    assert.equal(f.feed.started,undefined);
    d.transcriptionStarted({id:'next'});
    d.completedTranscript({id:'next',text:'무엇이 보여?',start_ms:600,end_ms:900,audio_end_ms:900,latest:true});
  }
  await until(()=>f.feed.status==='accepted');
  assert.equal(snapshots(f.events).length,1);
 }
});

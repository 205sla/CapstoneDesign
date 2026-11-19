import test from 'node:test';
import assert from 'node:assert/strict';
import { DialogueGameContext } from '../src/coordinator/dialogue-game-context.mjs';
import { coordinatorConfig } from '../src/coordinator/config.mjs';
import { mockObservation } from '../src/coordinator/mock.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function until(predicate) {
  for (let i = 0; i < 400; i++) { if (predicate()) return; await pause(5); }
  assert.fail('condition not reached');
}
function fixture(t, maxAge = 500, multipart = true) {
  const sent = [], events = [], control = { calls: 0, append: () => true };
  const coordinator = { context: { session_id: 's', map_instance_id: 'm', observer_id: 'ai' }, closed: false,
    bounded: async (_name, fn) => fn(new AbortController().signal),
    observationProvider: {
      getObservation(context) {
        if (control.error) throw new Error(control.error);
        const o = mockObservation(context, { revision: ++control.calls });
        o.known_objects[0].position[0] = control.calls;
        if (!multipart) o.known_objects[0].state.test_tick = control.calls;
        // Preserve multi-fragment ACK/expiry races after compact inline deltas.
        if (multipart) o.known_objects[0].state.description = '공개된 관측 내용'.repeat(20) + control.calls;
        return o;
      },
      subscribe(fn) { control.disconnect = () => fn({ type: 'disconnected' }); return () => {}; },
    } };
  const feed = new DialogueGameContext({ coordinator,
    config: coordinatorConfig({ COORD_OBSERVATION_MAX_AGE_MS: String(maxAge) }), capacity: () => 40,
    // These assertions isolate state delivery; spatial races have their own suite.
    append: async content => { if(!content.startsWith('[game_context '))return true; sent.push(content); return control.append(content); },
    diagnose: (event, data) => events.push({ event, ...data }), onChange: () => {} });
  t.after(() => feed.stop());
  const start = async () => { feed.start(); clearInterval(feed.timer); await until(() => !feed.reading); };
  return { feed, sent, events, control, start };
}

test('a previous expiry cannot invalidate a fresh complete while its ACK is pending', async t => {
  const { feed, sent, control, start } = fixture(t);
  await start(); await pause(310);
  const complete = deferred();
  control.append = content => content === '[game_context 2 complete]' ? complete.promise : true;
  const refresh = feed.refresh(); await until(() => sent.includes('[game_context 2 complete]'));
  await pause(250); // Previous observed_at + 500 ms has passed; new observation is fresh.
  assert.equal(sent.some(c => c.startsWith('[game_context unavailable]')), false);
  complete.resolve(true); await refresh;
  assert.equal(feed.status, 'accepted'); assert.equal(feed.revision, 2);
  assert.equal(sent.at(-1), '[game_context 2 complete]');
});

test('a stale expiry callback from an older publication is ignored', async t => {
  const { feed, sent, start } = fixture(t);
  await start(); const version = feed.deliveryVersion;
  await feed.refresh(); const count = sent.length;
  await feed.unavailable('observation_stale', version);
  assert.equal(sent.length, count); assert.equal(feed.status, 'accepted');
});

test('new complete ACK never extends the actual observation freshness deadline', async t => {
  const { feed, sent, control, start } = fixture(t, 150);
  const complete = deferred();
  control.append = content => content.endsWith(' complete]') ? complete.promise : true;
  const starting = start(); await until(() => sent.some(c => c.endsWith(' complete]')));
  await until(() => feed.status === 'unavailable');
  complete.resolve(true); await starting;
  assert.equal(feed.status, 'unavailable'); assert.equal(feed.error, 'observation_stale');
  assert.equal(feed.revision, undefined);
  assert.match(sent.at(-1), /^\[game_context unavailable\]/);
});

test('a rejected complete invalidates the new publication instead of retaining an old accepted map', async t => {
  const { feed, sent, control, start } = fixture(t);
  await start();
  control.append = content => content !== '[game_context 2 complete]';
  await feed.refresh();
  assert.equal(feed.status, 'unavailable'); assert.equal(feed.error, 'dialogue_map_context_unconfirmed');
  assert.match(sent.at(-1), /^\[game_context unavailable\]/);
});

test('an old invalidation ACK or rejection cannot change a newer publication or schedule its retry', async t => {
  for (const oldAck of [true, false]) {
    const { feed, sent, control, start } = fixture(t, 1000);
    await start(); const invalidation = deferred();
    control.append = content => content.startsWith('[game_context unavailable]') ? invalidation.promise : true;
    const invalidating = feed.unavailable('observation_stale');
    await feed.refresh();
    assert.equal(feed.status, 'accepted'); assert.equal(sent.at(-1), '[game_context 2 complete]');
    invalidation.resolve(oldAck); await invalidating;
    assert.equal(feed.status, 'accepted'); assert.equal(feed.invalidationAccepted, false);
    assert.equal(feed.invalidating, false); assert.equal(feed.retryTimer, null);
    feed.stop();
  }
});

test('an old invalidation retry is cancelled before the new complete ACK arrives', async t => {
  const { feed, sent, control, start } = fixture(t);
  control.error = 'observation_unavailable';
  control.append = () => false;
  await start(); assert.ok(feed.retryTimer);
  control.error = null; const complete = deferred();
  control.append = content => content.endsWith(' complete]') ? complete.promise : true;
  const refresh = feed.refresh(); await until(() => sent.some(c => c.endsWith(' complete]')));
  await pause(300); // Exceeds the old 250 ms invalidation retry delay.
  assert.equal(sent.filter(c => c.startsWith('[game_context unavailable]')).length, 1);
  complete.resolve(true); await refresh;
  assert.equal(feed.status, 'accepted'); assert.equal(feed.retryTimer, null);
});

test('reads continue during a slow append and coalesce into one latest publication', async t => {
  const { feed, sent, control, start } = fixture(t, 1000);
  const complete = deferred();
  t.after(() => complete.resolve(true));
  control.append = content => content === '[game_context 1 complete]' ? complete.promise : true;
  const starting = start(); await until(() => sent.includes('[game_context 1 complete]'));
  await feed.refresh(); await feed.refresh(); await feed.refresh();
  assert.equal(control.calls, 4, 'provider latency cannot stall engine observation');
  assert.equal(sent.filter(c => /complete\]/.test(c)).length, 1, 'only one in-flight publication');
  complete.resolve(true); await starting; await until(() => feed.revision === 4);
  assert.equal(control.calls, 4); assert.equal(feed.refreshPending, false);
  assert.equal(sent.at(-1), '[game_context 2 complete]');
  assert.equal(sent.filter(c => /complete\]/.test(c)).length, 2, 'intermediate observations were coalesced');
});

test('stop drops a queued refresh and does not publish a late complete ACK', async t => {
  const { feed, sent, events, control, start } = fixture(t, 1000);
  const complete = deferred();
  control.append = content => content.endsWith(' complete]') ? complete.promise : true;
  const starting = start(); await until(() => sent.some(c => c.endsWith(' complete]')));
  await feed.refresh(); feed.stop(); complete.resolve(true); await starting;
  assert.equal(control.calls, 2);
  assert.equal(events.some(e => e.event === 'game_context.accepted'), false);
});

test('disconnect while complete is pending invalidates immediately and its late ACK cannot restore the map', async t => {
  const { feed, sent, events, control, start } = fixture(t, 1000);
  const complete = deferred();
  control.append = content => content.endsWith(' complete]') ? complete.promise : true;
  const starting = start(); await until(() => sent.some(c => c.endsWith(' complete]')));
  control.disconnect(); complete.resolve(true); await starting;
  assert.equal(feed.status, 'unavailable'); assert.equal(feed.error, 'observation_disconnected');
  assert.equal(events.some(e => e.event === 'game_context.accepted'), false);
  assert.match(sent.at(-1), /^\[game_context unavailable\]/);
});

test('expiry during delta fragments cannot commit a patch against an invalid base; next read sends full map', async t => {
  const { feed, sent, control, start } = fixture(t, 150);
  await start(); const fragment = deferred();
  control.append = content => content.startsWith('[game_context 2 1/') ? fragment.promise : true;
  const refresh = feed.refresh(); await until(() => sent.some(c => c.startsWith('[game_context 2 1/')));
  await until(() => feed.status === 'unavailable');
  fragment.resolve(true); await refresh;
  assert.equal(sent.includes('[game_context 2 complete]'), false);
  const index = sent.length; control.append = () => true; await feed.refresh();
  assert.equal(feed.status, 'accepted');
  assert.doesNotMatch(sent.slice(index).join(''), /"changes":/);
});

test('inline complete transfers expiry before ACK and commits only after ACK', async t => {
  const { feed, sent, control, start } = fixture(t, 500, false);
  await start(); await pause(310);
  const ack = deferred();
  control.append = content => content.startsWith('[game_context 2 complete]\n') ? ack.promise : true;
  const index = sent.length, refresh = feed.refresh();
  await until(() => sent.length > index);
  assert.equal(sent.length, index + 1); assert.equal(feed.revision, 1);
  await pause(250);
  assert.equal(sent.some(c => c.startsWith('[game_context unavailable]')), false);
  ack.resolve(true); await refresh;
  assert.equal(feed.revision, 2); assert.equal(feed.status, 'accepted');
});

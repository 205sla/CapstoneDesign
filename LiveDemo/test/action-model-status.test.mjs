import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { ActionModelStatus } from '../src/coordinator/action-model-status.mjs';
import { createDemoServer } from '../src/server.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) {
  for (let i = 0; i < 400; i++) { if (fn()) return; await pause(5); }
  assert.fail('status did not arrive');
}
async function fixture(t) {
  const state = { mode: 'loaded', requests: [] };
  const server = createServer((req, res) => {
    state.requests.push([req.method, req.url]);
    if (state.mode === 'timeout') return;
    if (state.mode === 'auth') { res.writeHead(401); res.end(); return; }
    if (state.mode === 'invalid') { res.end('not JSON'); return; }
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/models') res.end(JSON.stringify({ data: [{ id: state.mode === 'missing' ? 'other' : 'fixture' }] }));
    else if (req.url === '/api/v1/models' && state.mode !== 'compatible') res.end(JSON.stringify({ models: [{
      key: 'fixture', loaded_instances: state.mode === 'unloaded' ? [] : [{ id: 'fixture' }],
    }] }));
    else { res.statusCode = 404; res.end('{}'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { state, server, port, target: { kind: 'chat_completions', model: 'fixture', url: `http://127.0.0.1:${port}/v1/chat/completions` } };
}

test('native status distinguishes loaded, unloaded, missing, offline, and restored action model without inference', async t => {
  const f = await fixture(t);
  const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'unreal', ACTION_MODEL_PROTOCOL: 'chat_completions',
    ACTION_MODEL_URL: f.target.url, ACTION_MODEL_ID: f.target.model } });
  demo.game.modelStatus.intervalMs = 20;
  const port = await demo.listen(); t.after(() => demo.close());
  const ws = new WebSocket(`ws://127.0.0.1:${port}/native`, { headers: { 'X-GPTLive-Native': '1' } });
  const updates = []; ws.on('message', bytes => updates.push(JSON.parse(bytes)));
  await once(ws, 'open'); t.after(() => ws.terminate());
  const state = () => updates.at(-1)?.game?.model_connection;
  await until(() => state()?.state === 'connected');
  assert.equal(state().tone, 'good'); assert.equal(state().model, 'fixture');
  assert.equal(updates.at(-1).live.state, 'idle', 'availability checks do not start voice');
  f.state.mode = 'unloaded'; await until(() => state()?.state === 'model_unloaded');
  assert.notEqual(state().tone, 'good', 'downloaded models are not necessarily loaded');
  f.state.mode = 'missing'; await until(() => state()?.state === 'model_missing');
  f.server.closeAllConnections(); await new Promise(resolve => f.server.close(resolve));
  await until(() => state()?.state === 'disconnected'); assert.equal(state().tone, 'bad');
  f.state.mode = 'loaded'; f.server.listen(f.port, '127.0.0.1'); await once(f.server, 'listening');
  await until(() => state()?.state === 'connected');
  const http = await (await fetch(`http://127.0.0.1:${port}/api/status`)).json();
  assert.equal(http.game.model_connection.state, 'connected');
  assert.ok(f.state.requests.every(([method, path]) => method === 'GET' && ['/v1/models', '/api/v1/models'].includes(path)));
  assert.equal(demo.game.coordinator, undefined, 'no game request or execution is needed for this indicator');
});

test('compatible endpoints without load metadata do not claim that the model is loaded', async t => {
  const f = await fixture(t); f.state.mode = 'compatible';
  const monitor = new ActionModelStatus({ intervalMs: 20 }); t.after(() => monitor.close());
  monitor.configure(f.target);
  await until(() => monitor.snapshot().state === 'connected_unverified');
  assert.equal(monitor.snapshot().tone, 'pending');
});

test('availability checks bound timeouts, expose auth/invalid responses, and recover automatically', async t => {
  const f = await fixture(t); f.state.mode = 'auth';
  const monitor = new ActionModelStatus({ intervalMs: 20, timeoutMs: 100 }); t.after(() => monitor.close());
  monitor.configure(f.target);
  await until(() => monitor.snapshot().state === 'auth_required');
  f.state.mode = 'invalid'; await until(() => monitor.snapshot().state === 'invalid_response');
  f.state.mode = 'timeout'; await until(() => monitor.snapshot().state === 'timeout');
  f.state.mode = 'loaded'; await until(() => monitor.snapshot().state === 'connected');
});

test('a late previous probe cannot overwrite a new target or publish after close', async () => {
  let resolveFetch; let calls = 0;
  const monitor = new ActionModelStatus({ fetchImpl: () => { calls++; return new Promise(resolve => { resolveFetch = resolve; }); } });
  monitor.configure({ kind: 'chat_completions', url: 'http://127.0.0.1:1234/v1/chat/completions', model: 'old' });
  monitor.configure({ kind: 'off' });
  resolveFetch(new Response(JSON.stringify({ data: [] })));
  await pause(30);
  assert.equal(monitor.snapshot().state, 'off'); assert.equal(calls, 1);
  monitor.close();
});

test('disabled, fixture, contract and remote model configurations never perform availability calls', () => {
  const monitor = new ActionModelStatus({ fetchImpl: () => assert.fail('must not probe') });
  for (const target of [{ kind: 'off' }, { kind: 'mock' }, { kind: 'injected' }, { kind: 'unconfigured' },
    { kind: 'contract_http', url: 'http://127.0.0.1:1234/decide' },
    { kind: 'chat_completions', url: 'https://example.com/v1/chat/completions', model: 'remote' }]) {
    monitor.configure(target); assert.notEqual(monitor.snapshot().tone, 'good');
  }
  monitor.close();
});

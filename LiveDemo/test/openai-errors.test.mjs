import test from 'node:test';
import assert from 'node:assert/strict';
import OpenAI from 'openai';
import { classifyOpenAIError } from '../src/openai-errors.mjs';
import { LiveSession } from '../src/live-session.mjs';
import { createDemoServer } from '../src/server.mjs';

const privateMessage = 'private diagnostic details that must never reach the browser';
const blocked = () => new OpenAI.APIConnectionError({ cause: new TypeError('fetch failed', {
  cause: new AggregateError([Object.assign(new Error(privateMessage), { code: 'EACCES' })]),
}) });

test('nested EACCES/EPERM are network permission failures, never fabricated upstream HTTP 502', () => {
  assert.deepEqual(classifyOpenAIError(blocked()), { code: 'openai_network_blocked', status: 503 });
  const cause = Object.assign(new Error(privateMessage), { code: 'EPERM' });
  cause.cause = cause;
  assert.deepEqual(classifyOpenAIError(new OpenAI.APIConnectionError({ cause })), { code: 'openai_network_blocked', status: 503 });
});

test('connection timeout is classified before its APIConnectionError parent', () => {
  assert.deepEqual(classifyOpenAIError(new OpenAI.APIConnectionTimeoutError()), { code: 'openai_timeout', status: 504 });
  const cause = Object.assign(new Error(privateMessage), { code: 'ENOTFOUND' });
  assert.deepEqual(classifyOpenAIError(new OpenAI.APIConnectionError({ cause })), { code: 'openai_connection_failed', status: 503 });
});

test('actual upstream HTTP statuses including 502 remain distinct from network errors', () => {
  for (const status of [400, 401, 403, 429, 500, 502, 503]) {
    const error = OpenAI.APIError.generate(status, { error: { message: privateMessage } }, privateMessage, new Headers());
    assert.deepEqual(classifyOpenAIError(error), { code: `openai_http_${status}`, status });
  }
});

test('status-less SDK and unknown errors return only a generic safe machine code', () => {
  for (const error of [new OpenAI.APIUserAbortError({ message: privateMessage }), new Error(privateMessage)])
    assert.deepEqual(classifyOpenAIError(error), { code: 'live_connection_failed', status: 502 });
});

test('HTTP session endpoint preserves safe network/HTTP distinction and never exposes details', async (t) => {
  const cases = [
    [blocked(), 503, 'openai_network_blocked'],
    [new OpenAI.APIConnectionTimeoutError(), 504, 'openai_timeout'],
    [new OpenAI.APIConnectionError({ cause: new Error(privateMessage) }), 503, 'openai_connection_failed'],
    [OpenAI.APIError.generate(502, { error: { message: privateMessage } }, privateMessage, new Headers()), 502, 'openai_http_502'],
  ];
  let failure;
  const demo = createDemoServer({ port: 0, env: {}, sessionFactory: (options) => new LiveSession({ ...options,
    clientFactory: () => ({ live: { create: async () => { throw failure; } } }),
  }) });
  const port = await demo.listen(); t.after(() => demo.close());
  const origin = `http://127.0.0.1:${port}`;
  for (const [error, status, code] of cases) {
    failure = error;
    const response = await fetch(`${origin}/api/session`, { method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sdp: 'synthetic-offer', api_key: 'synthetic-not-an-api-key' }),
    });
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: code });
    assert.equal(demo.snapshot().live.error, code);
    assert.equal(JSON.stringify(demo.snapshot()).includes(privateMessage), false);
  }
});

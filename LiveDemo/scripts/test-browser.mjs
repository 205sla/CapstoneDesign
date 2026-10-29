// Real headless Chrome + synthetic media device / Live events / Unreal ACKs.
// This is NOT a real OpenAI, physical microphone, or Unreal acceptance test.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { once } from 'node:events';
import { chromium } from '@playwright/test';
import WebSocket from 'ws';
import { createDemoServer } from '../src/server.mjs';

const demo = createDemoServer({ port: 0, env: {} });
const syntheticKey = 'synthetic-browser-value-not-an-api-key';
const port = await demo.listen();
const origin = `http://127.0.0.1:${port}`;
const run = process.argv.find(arg => arg.startsWith('--run='))?.slice(6);
if (run) assert.match(run, /^[a-z0-9-]+$/);
const dir = fileURLToPath(new URL(`../../Saved/GPTLiveDemo/${run ? `${run}/` : ''}`, import.meta.url));
await mkdir(dir, { recursive: true });
const report = { mode: 'actual Chrome / mock Live, synthetic microphone and Unreal', tests: [] };
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  report.browser = browser.version();
  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, permissions: ['microphone'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__tracks = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (window.__deny) throw new DOMException('denied', 'NotAllowedError');
      const stream = await original(constraints);
      window.__tracks.push(...stream.getTracks());
      if (window.__pausePermission) await new Promise(resolve => { window.__releasePermission = resolve; });
      if (window.__delay) await new Promise((resolve) => setTimeout(resolve, 400));
      return stream;
    };
    class MockChannel extends EventTarget {
      readyState = 'open';
      close() { this.readyState = 'closed'; this.dispatchEvent(new Event('close')); }
      send(data) { window.__sent = [...(window.__sent || []), JSON.parse(data)]; }
      emit(event) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) })); }
    }
    window.RTCPeerConnection = class extends EventTarget {
      iceGatheringState = 'complete';
      connectionState = 'new';
      addTrack() {}
      createDataChannel(label) { window.__channelLabel = label; this.channel = new MockChannel(); window.__channel = this.channel; return this.channel; }
      async createOffer() { return { type: 'offer', sdp: 'mock-sdp-offer' }; }
      async setLocalDescription(value) { this.localDescription = value; }
      async setRemoteDescription() { setTimeout(() => this.channel.emit({ type: 'session.started', session: { id: 'mock_live' } }), 30); }
      close() { this.connectionState = 'closed'; window.__peerClosed = true; }
    };
    const RealEventSource = window.EventSource;
    window.EventSource = class extends RealEventSource {
      constructor(...args) { super(...args); window.__statusEvents = this; }
    };
  });
  let creations = 0;
  await page.route('**/api/session', async (route) => {
    creations++;
    assert.equal(route.request().postDataJSON().api_key, syntheticKey);
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ session: { id: 'mock_live' }, transport: { type: 'webrtc', sdp: 'mock-answer' } }) });
  });
  await page.route('**/api/session/close', async (route) => {
    assert.equal(route.request().postDataJSON().id, 'mock_live', 'cleanup must target the session owned by this page');
    await page.evaluate(() => window.__channel?.emit({ type: 'session.closed', usage: { seconds: 1 } }));
    await route.fulfill({ contentType: 'application/json', body: '{"state":"closed","finalized":true}' });
  });
  await page.route('**/api/session/ready', (route) => route.fulfill({ contentType: 'application/json', body: '{"ok":true}' }));
  await page.goto(origin);
  await page.locator('#server-status').filter({ hasText: '키 저장 안 함' }).waitFor();
  await page.click('#start');
  assert.match(await page.locator('#message').innerText(), /API 키를 입력/);
  assert.equal(creations, 0);
  assert.equal(await page.evaluate(() => window.__tracks.length), 0);
  report.tests.push('Missing key does not open microphone or create session');
  assert.equal(await page.locator('#api-key').getAttribute('type'), 'password');
  assert.equal(await page.locator('#api-key').getAttribute('autocomplete'), 'off');
  await page.fill('#api-key', syntheticKey);
  assert.equal((await page.locator('body').innerText()).includes(syntheticKey), false);
  await page.screenshot({ path: join(dir, 'browser-key-masked.png'), fullPage: true });
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(await context.cookies(), []);
  await page.click('#clear-key');
  assert.equal(await page.locator('#api-key').inputValue(), '');
  await page.fill('#api-key', syntheticKey);
  await page.reload();
  await page.locator('#server-status').filter({ hasText: '키 저장 안 함' }).waitFor();
  assert.equal(await page.locator('#api-key').inputValue(), '');
  report.tests.push('Password field masks input; clear/reload removes key; no web storage or cookies');
  await page.click('#manual');
  await page.locator('#manual-result').filter({ hasText: '언리얼이 연결되어 있지' }).waitFor();
  report.tests.push('Disconnected Unreal shows failure in UI');

  const unreal = new WebSocket(`ws://127.0.0.1:${port}/unreal`, { headers: { 'X-GPTLive-Bridge': '1' } });
  await once(unreal, 'open'); unreal.send('{"type":"hello","protocol":1}');
  await once(demo.broker, 'change');
  unreal.on('message', (data) => {
    const job = JSON.parse(data.toString());
    unreal.send(JSON.stringify({ type: 'result', job_id: job.job_id, text: job.text, ok: true, screen: true, logged: true }));
  });
  await page.fill('#text', '안녕하세요'); await page.click('#manual');
  await page.locator('#manual-result').filter({ hasText: '성공: 안녕하세요' }).waitFor();
  await page.screenshot({ path: join(dir, 'browser-ui.png'), fullPage: true });
  await page.fill('#text', '<img src=x onerror=alert(1)>'); await page.click('#manual');
  await page.locator('#manual-result').filter({ hasText: '성공: <img' }).waitFor();
  assert.equal(await page.locator('#jobs img').count(), 0);
  report.tests.push('Status and result rendering; printed text is never HTML');

  await page.fill('#api-key', syntheticKey);
  await page.evaluate(() => { window.__deny = true; }); await page.click('#start');
  await page.locator('#message').filter({ hasText: '마이크 권한이 거부' }).waitFor();
  assert.equal(await page.locator('#start').isEnabled(), true);
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(creations, 0);
  report.tests.push('Microphone permission rejection clears key and recovers controls without sending credentials');

  await page.fill('#api-key', syntheticKey);
  await page.evaluate(() => { window.__deny = false; }); await page.click('#start');
  await page.locator('#live-status').filter({ hasText: '연결됨' }).waitFor();
  assert.equal(await page.evaluate(() => window.__channelLabel), 'oai-events');
  assert.equal(await page.evaluate(() => window.__tracks.at(-1).readyState), 'live');
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(await page.locator('#api-key').isDisabled(), true);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  await page.click('#stop');
  await page.locator('#live-status').filter({ hasText: '종료됨' }).waitFor();
  assert.equal(await page.evaluate(() => window.__tracks.every((track) => track.readyState === 'ended')), true);
  assert.equal(await page.evaluate(() => window.__channel.readyState), 'closed');
  assert.equal(await page.evaluate(() => window.__peerClosed), true);
  assert.equal(await page.evaluate(() => document.getElementById('audio').srcObject), null);
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(await page.locator('#api-key').isEnabled(), true);
  report.tests.push('Stop after session.closed releases media tracks, data channel, peer and audio source');
  await page.click('#start');
  assert.match(await page.locator('#message').innerText(), /API 키를 입력/);
  assert.equal(creations, 1);
  report.tests.push('Key is sent only on creation, cleared immediately and required again after Stop');

  await page.fill('#api-key', syntheticKey);
  await page.evaluate(() => { window.__delay = true; }); await page.click('#start');
  await page.click('#stop');
  await page.waitForFunction(() => window.__tracks.length >= 2 && window.__tracks.every((track) => track.readyState === 'ended'));
  assert.equal(await page.locator('#start').isEnabled(), true);
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(creations, 1);
  report.tests.push('Stop during pending microphone permission prevents orphan tracks/session');
  await page.unroute('**/api/session');
  await page.route('**/api/session', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":"openai_http_401"}' }));
  await page.evaluate(() => { window.__delay = false; });
  await page.fill('#api-key', syntheticKey); await page.click('#start');
  await page.locator('#message').filter({ hasText: 'API 키 인증이 실패' }).waitFor();
  assert.equal(await page.locator('#api-key').inputValue(), '');
  assert.equal(await page.locator('#api-key').isEnabled(), true);
  assert.equal(await page.evaluate(() => window.__tracks.every((track) => track.readyState === 'ended')), true);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(await context.cookies(), []);
  report.tests.push('Invalid API key failure clears input and microphone; credentials are not persisted');
  for (const [status, code, expected, label] of [
    [503, 'openai_network_blocked', '서버 실행 환경에서 OpenAI로의 외부 연결이 차단', 'Blocked network shows actionable server-environment guidance, not an API key error'],
    [502, 'openai_http_502', 'OpenAI API가 HTTP 502 오류를 반환', 'Actual upstream HTTP 502 is shown separately from network permission errors'],
  ]) {
    await page.unroute('**/api/session');
    await page.route('**/api/session', (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: code }) }));
    await page.fill('#api-key', syntheticKey); await page.click('#start');
    await page.locator('#message').filter({ hasText: expected }).waitFor();
    assert.equal(await page.locator('#api-key').inputValue(), '');
    assert.equal(await page.locator('#start').isEnabled(), true);
    assert.equal(await page.evaluate(() => window.__tracks.every((track) => track.readyState === 'ended')), true);
    report.tests.push(label);
  }
  await page.unroute('**/api/session');
  await page.route('**/api/session', route => route.fulfill({ status: 201, contentType: 'application/json',
    body: JSON.stringify({ session: { id: 'mock_live' }, transport: { type: 'webrtc', sdp: 'mock-answer' } }) }));
  await page.evaluate(() => { window.__pausePermission = true; });
  await page.fill('#api-key', syntheticKey); await page.click('#start');
  await page.waitForFunction(() => window.__releasePermission);
  const status = (state, id) => page.evaluate(({ state, id }) => window.__statusEvents.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({ unreal: 'connected', recent: [], live: { state, id, error: 'old_connection_failed' } }),
  })), { state, id });
  await status('error', 'old_live'); await status('disconnected', 'old_live');
  assert.equal(await page.locator('#start').isDisabled(), true);
  assert.equal(await page.evaluate(() => window.__tracks.at(-1).readyState), 'live');
  await page.evaluate(() => { window.__pausePermission = false; window.__releasePermission(); });
  await page.locator('#live-status').filter({ hasText: '연결됨' }).waitFor();
  await status('error', 'old_live');
  assert.equal(await page.locator('#live-status').innerText(), '연결됨');
  await status('disconnected', 'mock_live');
  assert.equal(await page.locator('#start').isEnabled(), true);
  assert.equal(await page.evaluate(() => window.__tracks.every(track => track.readyState === 'ended')), true);
  report.tests.push('Previous session status cannot abort a new connection; current session disconnect still cleans media');
  assert.deepEqual(errors, []);
  report.ok = true;
  console.log(`PASS browser: ${report.tests.length} scenarios; Chrome ${report.browser}`);
} catch (error) {
  report.ok = false; report.error = error.message; process.exitCode = 1; console.error(error);
} finally {
  await browser?.close();
  await demo.close();
  await writeFile(join(dir, 'browser-report.json'), JSON.stringify(report, null, 2));
}

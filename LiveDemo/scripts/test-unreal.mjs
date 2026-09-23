// Actual Unreal + actual local HTTP/WebSocket; no OpenAI, no microphone, no fabricated Unreal ACKs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createDemoServer } from '../src/server.mjs';
import { verifyRender } from './verify-render.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidenceDir = join(root, 'Saved', 'GPTLiveDemo');
await mkdir(evidenceDir, { recursive: true });
const logPath = join(evidenceDir, `unreal-${Date.now()}.log`);
const executable = process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe';
const demo = createDemoServer({ port: 3001, env: {} });
const port = await demo.listen();
const origin = `http://127.0.0.1:${port}`;
const report = { date: new Date().toISOString(), mode: 'actual Unreal / simulated function input / no OpenAI or microphone', log: logPath, results: [] };
const engineEnv = { ...process.env };
delete engineEnv.OPENAI_API_KEY;
const child = spawn(executable, [join(root, 'CapstoneDesign.uproject'), '/Game/LiveDemo/L_GPTLiveDemo',
  '-game', '-windowed', '-ResX=1100', '-ResY=700', '-unattended', '-nosplash', '-nosound', '-NoLoadingScreen',
  '-GPTLivePort=3001', '-GPTLiveNoVoice', '-GPTLiveCapture', `-abslog=${logPath}`], { cwd: root, windowsHide: true, stdio: 'ignore', env: engineEnv });
let exited = false;
child.once('exit', () => { exited = true; });
child.once('error', (error) => { console.error('Unreal launch failed:', error.code); exited = true; });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    if (exited) throw new Error('Unreal exited before verification');
    await sleep(100);
  }
  throw new Error('Verification timed out');
}
async function raw(request) {
  return new Promise((resolve, reject) => {
    const socket = demo.broker.socket;
    const timer = setTimeout(() => { socket.off('message', receive); reject(new Error('raw ACK timeout')); }, 5000);
    function receive(data) {
      const message = JSON.parse(data.toString());
      if (message.type === 'result' && message.job_id === request.job_id) {
        clearTimeout(timer); socket.off('message', receive); resolve(message);
      }
    }
    socket.on('message', receive); socket.send(JSON.stringify(request));
  });
}

try {
  console.log('Waiting for the real Unreal game viewport (first run can compile shaders)...');
  await until(() => demo.broker.connected, 180000);
  const jobs = [];
  for (const text of ['안녕하세요', '테스트 123', '준비 완료']) {
    const response = await fetch(`${origin}/api/test-print`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'print_to_screen', arguments: JSON.stringify({ text }) }) });
    const result = await response.json();
    assert.equal(result.ok, true); assert.equal(result.text, text);
    jobs.push(result);
    report.results.push({ test: 'HTTP -> WebSocket -> Unreal -> ACK', ...result });
    const screenshot = join(evidenceDir, `${result.job_id}.png`);
    await until(async () => { try { await access(screenshot); return true; } catch { return false; } }, 15000);
    report.results.at(-1).screenshot = screenshot;
    console.log(`PASS actual Unreal: ${text} (${result.job_id})`);
  }
  const first = jobs[0];
  const duplicate = await raw({ type: 'print', job_id: first.job_id, text: first.text, deadline_unix_ms: Date.now() + 5000 });
  assert.equal(duplicate.duplicate, true); assert.equal(duplicate.ok, true);
  report.results.push({ test: 'same wire job ID is not printed twice', ...duplicate });
  const conflict = await raw({ type: 'print', job_id: first.job_id, text: '다른 문구', deadline_unix_ms: Date.now() + 5000 });
  assert.equal(conflict.error, 'job_id_conflict');
  const expired = await raw({ type: 'print', job_id: randomUUID(), text: '만료', deadline_unix_ms: Date.now() - 1000 });
  assert.equal(expired.error, 'expired');
  const invalid = await raw({ type: 'print', job_id: randomUUID(), text: '가'.repeat(201), deadline_unix_ms: Date.now() + 5000 });
  assert.equal(invalid.error, 'invalid_text');
  report.results.push({ test: 'changed payload / expired / oversized rejected', conflict, expired, invalid });
  const lastPrintAt = Date.now();
  const later = await demo.broker.execute({ name: 'print_to_screen', arguments: JSON.stringify({ text: first.text }), source: 'manual' });
  assert.equal(later.ok, true); assert.notEqual(later.job_id, first.job_id);
  report.results.push({ test: 'same phrase requested later is a new job', ...later });
  const finalScreenshot = join(evidenceDir, `${later.job_id}.png`);
  await until(async () => { try { await access(finalScreenshot); return true; } catch { return false; } }, 15000);
  const clearedScreenshot = join(evidenceDir, `cleared-${later.job_id}.png`);
  await until(async () => { try { await access(clearedScreenshot); return true; } catch { return false; } }, 15000);
  const elapsedMs = Date.now() - lastPrintAt;
  assert.ok(elapsedMs >= 9900 && elapsedMs < 15000);
  report.results.push({ test: '10-second display then screen cleared', elapsed_ms: elapsedMs,
    screenshot: finalScreenshot, cleared_screenshot: clearedScreenshot, ok: true });
  const log = await readFile(logPath, 'utf8');
  for (const job of [...jobs, later]) assert.equal(log.split(`[print job=${job.job_id}] ${job.text}`).length - 1, 1);
  report.results.push({ test: 'actual Output Log: exactly one print line per successful job', ok: true });
  const socket = demo.broker.socket;
  socket.close(); await once(socket, 'close');
  const disconnected = await demo.broker.execute({ name: 'print_to_screen', arguments: '{"text":"실패 시험"}', source: 'manual' });
  assert.equal(disconnected.error, 'unreal_disconnected');
  report.results.push({ test: 'actual Unreal disconnect -> failure', ...disconnected });
  await until(() => demo.broker.connected, 15000);
  report.results.push({ test: 'actual Unreal reconnect', ok: true });
  report.render_checks = await verifyRender(report);
  report.ok = true;
  console.log('PASS actual Unreal: dedup, conflict, deadline, validation, repeat, log, disconnect, reconnect');
} catch (error) {
  report.ok = false; report.error = error.message; process.exitCode = 1;
  console.error(error);
} finally {
  if (!exited) child.kill(); // only the isolated game process this script created
  await demo.close();
  await writeFile(join(evidenceDir, 'unreal-report.json'), JSON.stringify(report, null, 2));
  console.log(`Evidence: ${resolve(evidenceDir, 'unreal-report.json')}`);
}

// Real UE execution, fixed JSON inputs. No model or microphone is used here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createDemoServer } from '../src/server.mjs';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, 'Saved/GPTLiveDemo');
await mkdir(dir, { recursive: true });
const demo = createDemoServer({ port: 3003, env: {} });
await demo.listen();
const report = { date: new Date().toISOString(), mode: 'real Unreal / fixed JSON / no API or microphone', cases: [], ok: false };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(100); }
  throw new Error('verification_timeout');
}
async function raw(request) {
  const socket = demo.broker.socket;
  return new Promise((resolve, reject) => {
    const receive = (data) => {
      const result = JSON.parse(data.toString());
      if (result.type !== 'result' || result.job_id !== request.job_id) return;
      clearTimeout(timer); socket.off('message', receive); resolve(result);
    };
    const timer = setTimeout(() => { socket.off('message', receive); reject(new Error('raw_ack_timeout')); }, 5000);
    socket.on('message', receive); socket.send(JSON.stringify(request));
  });
}
let child;
try {
  for (const [name, screen, logged, flags, error] of [
    ['allowed', true, true, [], undefined],
    ['screen_locked', false, true, ['-GPTLiveLockScreen'], 'screen_output_locked'],
    ['console_locked', true, false, ['-GPTLiveLockConsole'], 'console_output_locked'],
    ['both_locked', false, false, ['-GPTLiveLockScreen', '-GPTLiveLockConsole'], 'outputs_locked'],
  ]) {
    const logPath = join(dir, `locks-${name}-${Date.now()}.log`);
    const env = { ...process.env }; delete env.OPENAI_API_KEY;
    child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe',
      [join(root, 'CapstoneDesign.uproject'), '/Game/LiveDemo/L_GPTLiveDemo', '-game', '-windowed', '-ResX=1100', '-ResY=700',
        '-nosplash', '-NoLoadingScreen', '-nosound', '-unattended', '-GPTLiveNoVoice', '-GPTLiveCapture', '-GPTLivePort=3003',
        `-abslog=${logPath}`, ...flags], { cwd: root, env, windowsHide: true, stdio: 'ignore' });
    const exit = once(child, 'exit');
    await until(() => { if (child.exitCode !== null) throw new Error('unreal_exited'); return demo.broker.connected; });
    const text = '잠금 검증';
    const result = await demo.broker.execute({ name: 'print_to_screen', arguments: JSON.stringify({ text }), source: 'lock_test' });
    assert.equal(result.screen, screen); assert.equal(result.logged, logged);
    assert.equal(result.ok, screen && logged); assert.equal(result.error, error); assert.equal(result.execution_confirmed, true);
    const shot = join(dir, `${result.job_id}.png`);
    await until(async () => { try { await access(shot); return true; } catch { return false; } }, 15000);
    const hasText = await page.evaluate(async base64 => {
      const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let white = 0;
      for (let y = 30; y < canvas.height; y++) for (let x = 20; x < canvas.width - 20; x++) {
        const p = (y * canvas.width + x) * 4;
        if (data[p] > 160 && data[p + 1] > 160 && data[p + 2] > 160) white++;
      }
      return white > 50;
    }, (await readFile(shot)).toString('base64'));
    assert.equal(hasText, screen, `Actual rendered text in ${name}`);
    const duplicate = await raw({ type: 'print', job_id: result.job_id, text, deadline_unix_ms: Date.now() + 5000 });
    assert.equal(duplicate.duplicate, true); assert.equal(duplicate.screen, screen); assert.equal(duplicate.logged, logged);
    // Lock mutation is not a wire command, even when a model/client tries to send one.
    demo.broker.socket.send(JSON.stringify({ type: 'set_locks', screen_locked: false, console_locked: false }));
    const fresh = await demo.broker.execute({ name: 'print_to_screen', arguments: JSON.stringify({ text }), jobId: randomUUID() });
    assert.equal(fresh.screen, screen); assert.equal(fresh.logged, logged);
    await sleep(700);
    const log = await readFile(logPath, 'utf8');
    assert.equal(log.split(`[print job=${result.job_id}] ${text}`).length - 1, logged ? 1 : 0);
    assert.equal(log.split(`[print job=${fresh.job_id}] ${text}`).length - 1, logged ? 1 : 0);
    report.cases.push({ name, result, duplicate, fresh, rendered_text: hasText, screenshot: shot, log: logPath, ok: true });
    console.log(`PASS ${name}: real pixels=${hasText}, real log=${logged}, duplicate + no wire unlock`);
    child.kill(); await exit; child = null;
    await until(() => !demo.broker.connected, 5000);
  }
  report.ok = true;
} catch (error) {
  report.error = error.message; process.exitCode = 1; console.error(error.message);
} finally {
  child?.kill(); await browser.close(); await demo.close();
  await writeFile(join(dir, 'output-locks-report.json'), JSON.stringify(report, null, 2));
  console.log('Evidence: Saved/GPTLiveDemo/output-locks-report.json');
}

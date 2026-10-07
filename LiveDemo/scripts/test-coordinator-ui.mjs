// Actual browser + mock world/model/executor. No microphone/API/gameplay claims.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createDemoServer } from '../src/server.mjs';

const demo = createDemoServer({ port: 0, env: { COORDINATOR_MODE: 'mock' } });
const port = await demo.listen();
const directory = new URL('../../Saved/Coordinator/', import.meta.url); await mkdir(directory, { recursive: true });
let browser;
const report = { evidence: 'actual headless Chrome, mock world/model/executor, no microphone or API', tests: [] };
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${port}/coordinator.html`);
  await page.locator('#mode').filter({ hasText: 'mock_world' }).waitFor();
  await page.click('#submit');
  await page.locator('#task-state').filter({ hasText: '엔진 접수' }).waitFor();
  assert.equal(demo.game.world.executions.length, 1); report.tests.push('confirmed text reaches one mock execution');
  await page.click('[data-phase=holding]');
  await page.locator('#task-state').filter({ hasText: '발판 접촉·유지' }).waitFor();
  assert.match(await page.locator('#task-state').innerText(), /진행 중/);
  await page.click('[data-phase=waiting_for_player]');
  await page.locator('#task-state').filter({ hasText: '플레이어 통과 대기' }).waitFor();
  report.tests.push('contact and waiting remain in progress');
  await page.screenshot({ path: fileURLToPath(new URL('coordinator-holding.png', directory)), fullPage: true });
  await page.click('[data-phase=player_passed]');
  await page.locator('#task-state').filter({ hasText: '완료' }).waitFor();
  report.tests.push('passage event is required for completion');
  await page.fill('#request', '그거 밟아줘'); await page.click('#submit');
  await page.locator('#task-state').filter({ hasText: '확인 질문' }).waitFor();
  report.tests.push('ambiguous request asks without executing');
  await page.fill('#request', '<img src=x onerror=alert(1)>'); await page.click('#submit');
  await page.locator('summary').click();
  await page.locator('#details').filter({ hasText: '<img' }).waitFor();
  assert.equal(await page.locator('#details img').count(), 0); assert.deepEqual(errors, []);
  report.tests.push('request content rendered as text');
  report.ok = true; console.log(`PASS coordinator UI: ${report.tests.length} scenarios`);
} catch (error) { report.ok = false; report.error = error.message; process.exitCode = 1; console.error(error); }
finally { await browser?.close(); await demo.close(); await writeFile(new URL('ui-report.json', directory), JSON.stringify(report, null, 2)); }

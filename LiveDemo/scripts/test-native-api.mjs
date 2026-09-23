// Explicit, billable smoke check. Uses an existing key file only when --key-file is supplied.
// Sends paced synthetic silence, NOT a real microphone or a spoken acceptance test.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { NativeLiveSession } from '../src/native-live-session.mjs';

const path = process.argv.find((arg) => arg.startsWith('--key-file='))?.slice('--key-file='.length);
if (!path) throw new Error('Pass --key-file=<local path>. Never pass the API key itself on the command line.');
const report = { date: new Date().toISOString(), mode: 'actual GPT-Live primary WebSocket / synthetic silence / no physical microphone',
  events: {}, ok: false };
let key = (await readFile(path, 'utf8')).trim();
const session = new NativeLiveSession({ broker: { execute: async () => ({ ok: false, error: 'unreal_disconnected' }) },
  onEvent: (event) => { report.events[event.type] = (report.events[event.type] || 0) + 1; } });
try {
  const creation = session.create(key); key = '';
  await creation;
  report.started = session.snapshot();
  for (let i = 0; i < 50; i++) {
    session.appendAudio(Buffer.alloc(960).toString('base64'));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  report.closed = await session.close();
  report.ok = report.started.state === 'connected' && report.closed.finalized === true;
} catch (error) {
  report.error = /^[a-z0-9_]+$/i.test(error.message) ? error.message : 'native_api_test_failed';
  await session.close(); process.exitCode = 1;
} finally {
  key = '';
  await mkdir(new URL('../../Saved/GPTLiveDemo/', import.meta.url), { recursive: true });
  await writeFile(new URL('../../Saved/GPTLiveDemo/native-api-report.json', import.meta.url), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

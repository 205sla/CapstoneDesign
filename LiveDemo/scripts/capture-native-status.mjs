// Read-only local snapshot for a user-driven microphone test. No key/audio/transcript recording.
import { mkdir, writeFile } from 'node:fs/promises';
const response = await fetch('http://127.0.0.1:3000/api/status');
if (!response.ok) throw new Error('local_status_unavailable');
const status = await response.json();
const report = { captured_at: new Date().toISOString(), mode: 'user-driven native UI / physical microphone; status evidence only', ...status };
const dir = new URL('../../Saved/GPTLiveDemo/', import.meta.url);
await mkdir(dir, { recursive: true });
const file = new URL(`human-native-${Date.now()}.json`, dir);
await writeFile(file, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ file: file.pathname, live: status.live, recent: status.recent }));

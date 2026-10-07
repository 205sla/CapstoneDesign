// Billable: actual Live + Responses + Unreal, with paced synthetic Korean speech.
// NOT a human-microphone test. Never sends a text transcript instead of audio.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';

const option = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const keyPath = option('key-file');
if (!keyPath) throw new Error('Pass --key-file=<path>; never pass a key in command-line arguments.');
const mode = option('case', 'normal');
const rounds = Number(option('rounds', '1'));
if (!['normal', 'screen_locked', 'console_locked', 'both_locked', 'disconnected'].includes(mode) || ![1, 2, 3].includes(rounds))
  throw new Error('invalid_test_options');
const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, 'Saved/GPTLiveDemo');
await mkdir(dir, { recursive: true });
const id = Date.now();
const report = { date: new Date().toISOString(), mode, input: 'local Korean SAPI synthesis / no physical microphone',
  api: 'actual GPT-Live + actual Responses', unreal: mode === 'disconnected' ? 'intentionally absent' : 'actual game',
  trials: [], ok: false, spoken_result_review: 'Read transcripts; automated assertions do not certify semantic correctness.' };
const demo = createDemoServer({ port: 3005, env: {} });
await demo.listen();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(100); }
  throw new Error('test_timeout');
}
function pcm(wav) {
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF'); assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  let format = false;
  for (let i = 12; i + 8 <= wav.length;) {
    const type = wav.toString('ascii', i, i + 4), length = wav.readUInt32LE(i + 4), start = i + 8;
    assert.ok(start + length <= wav.length);
    if (type === 'fmt ') {
      assert.equal(wav.readUInt16LE(start), 1); assert.equal(wav.readUInt16LE(start + 2), 1);
      assert.equal(wav.readUInt32LE(start + 4), 24000); assert.equal(wav.readUInt16LE(start + 14), 16); format = true;
    }
    if (type === 'data') { assert.ok(format); return wav.subarray(start, start + length); }
    i = start + length + (length % 2);
  }
  throw new Error('missing_pcm');
}
let child, sender, active, queued = Buffer.alloc(0), offset = 0, lastAudioAt = 0, lastTextAt = 0;
const session = new NativeLiveSession({ broker: { async execute(call) {
  const result = await demo.broker.execute(call);
  if (active) active.tool_result_at = Date.now();
  return result;
} }, onEvent(event) {
  if (event.type === 'audio.output') {
    const bytes = Buffer.from(event.audio, 'base64');
    let peak = 0;
    for (let i = 0; i < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
    // Live returns a continuous stream including silence, not an audio-done event.
    if (peak > 200) lastAudioAt = Date.now();
    if (active) { active.audio_bytes += bytes.length; if (peak > 200) active.first_audio_at ??= Date.now(); }
  }
  if (event.type === 'transcript' && active) {
    active[event.speaker === 'user' ? 'input_transcript' : 'output_transcript'] += event.delta;
    if (event.speaker === 'ai') {
      lastTextAt = Date.now();
      if (active.tool_result_at) active.after_result_transcript += event.delta;
    }
  }
} });
try {
  if (mode !== 'disconnected') {
    const flags = [];
    if (['screen_locked', 'both_locked'].includes(mode)) flags.push('-GPTLiveLockScreen');
    if (['console_locked', 'both_locked'].includes(mode)) flags.push('-GPTLiveLockConsole');
    const env = { ...process.env }; delete env.OPENAI_API_KEY;
    report.log = join(dir, `live-voice-${mode}-${id}.log`);
    child = spawn(process.env.UNREAL_EDITOR || 'C:/Program Files/Epic Games/UE_5.8/Engine/Binaries/Win64/UnrealEditor.exe',
      [join(root, 'CapstoneDesign.uproject'), '/Game/LiveDemo/L_GPTLiveDemo', '-game', '-windowed', '-ResX=1100', '-ResY=700',
        '-nosplash', '-NoLoadingScreen', '-nosound', '-unattended', '-GPTLiveNoVoice', '-GPTLivePort=3005', `-abslog=${report.log}`, ...flags],
      { cwd: root, env, windowsHide: true, stdio: 'ignore' });
    await until(() => { if (child.exitCode !== null) throw new Error('unreal_exited'); return demo.broker.connected; });
  }
  let key = (await readFile(keyPath, 'utf8')).trim();
  const creation = session.create(key); key = ''; await creation;
  sender = setInterval(() => {
    try {
      const frame = Buffer.alloc(960);
      if (offset < queued.length) {
        const length = Math.min(960, queued.length - offset);
        queued.copy(frame, 0, offset, offset + length); offset += length;
        if (offset === queued.length && active) active.input_end_at = Date.now();
      }
      session.appendAudio(frame.toString('base64'));
    } catch { report.stream_error = 'audio_send_failed'; }
  }, 20);
  await sleep(1800);
  const cases = mode === 'normal' ? [['greeting', null], ['hello', '안녕하세요'], ['test123', '테스트 123'], ['ready', '준비 완료']] : [['hello', '안녕하세요']];
  for (let round = 1; round <= rounds; round++) for (const [fixture, expected] of cases) {
    const before = demo.broker.jobs.size;
    active = { round, fixture, job_offset: before, input_transcript: '', output_transcript: '', after_result_transcript: '', audio_bytes: 0, started_at: Date.now() };
    report.trials.push(active);
    queued = pcm(await readFile(join(dir, 'speech', `${fixture}.wav`))); offset = 0;
    await until(() => offset === queued.length, 15000);
    await until(() => {
      if (session.error || report.stream_error) throw new Error(session.error || report.stream_error);
      const jobs = [...demo.broker.jobs.values()].slice(before);
      return active.output_transcript.trim() && active.first_audio_at && Date.now() - Math.max(lastAudioAt, lastTextAt) > 2500 &&
        Date.now() - active.input_end_at > 4000 && !session.executor.busy &&
        (!expected || (jobs.some(job => job.state !== 'pending') && active.after_result_transcript.trim() &&
          Date.now() - active.tool_result_at > 4000));
    }, 45000);
    active.jobs = demo.broker.recent.filter(job => [...demo.broker.jobs.keys()].slice(before).includes(job.job_id));
    active.first_audio_after_fixture_ms = active.first_audio_at - active.input_end_at;
    assert.equal(active.jobs.length, expected ? 1 : 0, 'Exactly one action per request, none for a greeting');
    if (expected) {
      const job = active.jobs[0]; assert.equal(job.text, expected);
      assert.equal(job.result.ok, mode === 'normal');
      if (mode !== 'normal') assert.equal(job.result.error, mode === 'both_locked' ? 'outputs_locked' : mode === 'disconnected' ? 'unreal_disconnected' : mode === 'screen_locked' ? 'screen_output_locked' : 'console_output_locked');
      active.execution_ms = job.duration_ms;
    }
    active.transport_assertions_pass = true;
    console.log(JSON.stringify({ round, fixture, input: active.input_transcript, response: active.output_transcript, jobs: active.jobs }));
    active = null;
  }
  report.ok = true;
} catch (error) {
  report.error = error.message; process.exitCode = 1;
  if (active) active.jobs = [...demo.broker.jobs.values()].slice(active.job_offset)
    .map(({ job_id, text, state, result, duration_ms }) => ({ job_id, text, state, result, duration_ms }));
  console.error('Voice acceptance check did not pass; see the local report.');
} finally {
  clearInterval(sender);
  report.closed = await session.close();
  report.backend_usage = [...session.backendUsage].map(([response_id, usage]) => ({ response_id, usage }));
  report.ok &&= report.closed.finalized === true;
  if (!report.ok) process.exitCode = 1;
  child?.kill(); await demo.close();
  await writeFile(join(dir, `live-voice-${mode}-${id}.json`), JSON.stringify(report, null, 2));
  console.log(`Evidence: Saved/GPTLiveDemo/live-voice-${mode}-${id}.json`);
}

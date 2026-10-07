// Manual native-UI integration fixture: actual UE microphone/output, simulated OpenAI.
// No API key or audio is persisted; no outbound network requests are made.
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createDemoServer } from '../src/server.mjs';
import { NativeLiveSession } from '../src/native-live-session.mjs';

const report = { mode: 'actual Unreal + physical microphone; simulated OpenAI events and tone',
  date: new Date().toISOString(), sessions: [] };
const target = new URL('../../Saved/GPTLiveDemo/native-mock-report.json', import.meta.url);
await mkdir(new URL('../../Saved/GPTLiveDemo/', import.meta.url), { recursive: true });
const save = () => writeFile(target, JSON.stringify(report, null, 2));

class MockPrimary extends EventEmitter {
  readyState = 0;
  bufferedAmount = 0;
  constructor() {
    super();
    this.result = { input_bytes: 0, output_bytes: 0, mute_count: 0, unmute_count: 0, finalized: false, tool_result: null };
    report.sessions.push(this.result);
    queueMicrotask(() => { this.readyState = 1; this.emit('open'); });
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  response(event) { this.receive({ type: 'response.event', delegation_id: 'mock_delegation', event }); }
  send(raw) {
    const event = JSON.parse(raw);
    if (event.type === 'session.start') {
      queueMicrotask(() => this.receive({ type: 'session.started', session: { id: `live_mock_${report.sessions.length}` } }));
    } else if (event.type === 'session.input_audio.append') {
      this.result.input_bytes += Buffer.from(event.audio, 'base64').length;
      if (!this.requested && this.result.input_bytes > 24000) {
        this.requested = true;
        this.receive({ type: 'session.input_transcript.delta', delta: '[모의 인식] 콘솔에 안녕하세요라고 적어 줘' });
        this.response({ type: 'response.created', response: { id: 'mock_response_1' } });
        this.response({ type: 'response.output_item.done', item: { type: 'function_call', call_id: 'mock_call_1', name: 'print_to_screen', arguments: '{"text":"안녕하세요"}' } });
        this.response({ type: 'response.completed', response: { id: 'mock_response_1', status: 'completed', output: [] } });
      }
    } else if (event.type === 'response.item.create') {
      this.result.tool_result = JSON.parse(event.item.output);
    } else if (event.type === 'response.create') {
      this.response({ type: 'response.created', response: { id: 'mock_response_2' } });
      this.response({ type: 'response.completed', response: { id: 'mock_response_2', status: 'completed', output: [] } });
      this.receive({ type: 'session.output_transcript.delta', delta: this.result.tool_result?.ok ?
        '[모의 응답] 안녕하세요라고 출력했어. 재생되는 소리는 테스트 신호야.' : '[모의 응답] 출력하지 못했어.' });
      // 0.5 s quiet 440 Hz tone, NOT fabricated GPT-Live speech.
      const pcm = Buffer.alloc(24000);
      for (let i = 0; i < 12000; i++) pcm.writeInt16LE(Math.round(1800 * Math.sin(2 * Math.PI * 440 * i / 24000)), i * 2);
      this.result.output_bytes += pcm.length;
      this.receive({ type: 'session.output_audio.delta', delta: pcm.toString('base64') });
      void save();
    } else if (event.type === 'session.input_audio.mute') this.result.mute_count++;
    else if (event.type === 'session.input_audio.unmute') this.result.unmute_count++;
    else if (event.type === 'session.close') {
      this.result.finalized = true;
      queueMicrotask(() => this.receive({ type: 'session.closed', usage: { mock: true } }));
      void save();
    }
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit('close'); }
  terminate() { this.close(); }
}

const demo = createDemoServer({ port: 3002, env: {}, nativeSessionFactory: (options) => new NativeLiveSession({
  ...options, socketFactory: (_url, config) => {
    if (config.headers.Authorization !== 'Bearer synthetic-native-test') throw new Error('use_synthetic_test_key_only');
    return new MockPrimary();
  },
}) });
await demo.listen();
console.log('MOCK ONLY :3002. Launch Unreal with -GPTLivePort=3002. Enter synthetic-native-test in its masked key field.');
let stopped = false;
async function stop() { if (stopped) return; stopped = true; clearTimeout(expiry); await demo.close(); await save(); }
const expiry = setTimeout(stop, 10 * 60 * 1000);
process.on('SIGINT', stop); process.on('SIGTERM', stop);

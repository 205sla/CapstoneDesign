import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { RealtimeTranscription, transcriptionConfig } from '../src/realtime-transcription.mjs';

class Socket extends EventEmitter {
  readyState = 1; bufferedAmount = 0; sent = [];
  send(raw) { this.sent.push(JSON.parse(raw)); }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  terminate() { this.readyState = 3; this.emit('close'); }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const voice = Buffer.alloc(960 * 8); for (let i = 0; i < voice.length; i += 2) voice.writeInt16LE(1200, i);
const silence = Buffer.alloc(960 * 40);

test('audio-only streaming overlaps capture without extra audio, commits or partial authority', async t => {
  const buffered = await fixture(t);
  const streaming = await fixture(t, {streamAudio:true});
  buffered.transcriber.push(voice); streaming.transcriber.push(voice);
  assert.equal(buffered.socket.sent.filter(e=>e.type==='input_audio_buffer.append').length,0);
  assert.ok(streaming.socket.sent.some(e=>e.type==='input_audio_buffer.append'));
  streaming.socket.receive({type:'conversation.item.input_audio_transcription.delta',item_id:'item1',content_index:0,delta:'당겨'});
  assert.deepEqual(streaming.events.map(e=>e.type),['speech_start']);
  buffered.transcriber.push(silence); streaming.transcriber.push(silence);
  const audio = f=>Buffer.concat(f.socket.sent.filter(e=>e.type==='input_audio_buffer.append').map(e=>Buffer.from(e.audio,'base64')));
  assert.deepEqual(audio(streaming),audio(buffered));
  assert.equal(streaming.socket.sent.filter(e=>e.type==='input_audio_buffer.commit').length,1);
  streaming.final('item1','당기지 마.');
  assert.equal(streaming.events.filter(e=>e.type==='transcript').length,0);
  streaming.commit('item1');
  assert.equal(streaming.events.at(-1).text,'당기지 마.');
});

test('audio-only streaming clears interrupted capture and rejects late pre-reset results', async t => {
  const f=await fixture(t,{streamAudio:true});
  f.transcriber.push(voice); f.transcriber.reset();
  assert.ok(f.socket.sent.some(e=>e.type==='input_audio_buffer.clear'));
  f.final('old','당겨');
  f.speak(); f.commit('new'); f.final('new','기다려');
  assert.deepEqual(f.events.filter(e=>e.type==='transcript').map(e=>e.text),['기다려']);
});

test('configurable silence preserves speech across short pauses and commits once at its boundary', async t => {
  const f=await fixture(t,{streamAudio:true,config:{silenceMs:500}});
  f.transcriber.push(voice); f.transcriber.push(Buffer.alloc(960*20));
  assert.equal(f.socket.sent.filter(e=>e.type==='input_audio_buffer.commit').length,0);
  f.transcriber.push(voice); f.transcriber.push(Buffer.alloc(960*24));
  assert.equal(f.socket.sent.filter(e=>e.type==='input_audio_buffer.commit').length,0);
  f.transcriber.push(Buffer.alloc(960));
  assert.equal(f.socket.sent.filter(e=>e.type==='input_audio_buffer.commit').length,1);
  for(const value of ['NaN','399','2001','450.5'])assert.throws(()=>transcriptionConfig({COMMAND_TRANSCRIPTION_SILENCE_MS:value}),/config_invalid/);
});
async function fixture(t, options = {}) {
  const socket = new Socket(), events = [], traces = [];
  let connection;
  const transcriber = new RealtimeTranscription({ onEvent: e => events.push(e), diagnose: (event, data) => traces.push({event, data}),
    socketFactory: (url, options) => { connection = { url, options }; return socket; }, ...options });
  const pending = transcriber.start('synthetic-test-key'); socket.emit('open');
  socket.receive({ type: 'session.updated', session: socket.sent[0].session }); await pending;
  t.after(() => transcriber.close());
  const speak = () => { transcriber.push(voice); transcriber.push(silence); };
  const commit = (id, previous = null) => socket.receive({ type: 'input_audio_buffer.committed', item_id: id, previous_item_id: previous });
  const final = (id, text) => socket.receive({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, content_index: 0, transcript: text });
  return { transcriber, socket, events, traces, connection, speak, commit, final };
}
test('transcription config is input-only Korean PCM without game/assistant context', async t => {
  const f = await fixture(t);
  assert.equal(f.connection.url, 'wss://api.openai.com/v1/realtime?intent=transcription');
  const input = f.socket.sent[0].session.audio.input;
  assert.deepEqual(input.format, {type: 'audio/pcm', rate: 24000}); assert.equal(input.turn_detection, null);
  assert.deepEqual(input.transcription.languages, ['ko']); assert.equal(input.transcription.model, 'gpt-live-transcribe');
  assert.equal(input.transcription.prompt, undefined); assert.equal(input.transcription.language, undefined);
  assert.doesNotMatch(JSON.stringify(f.transcriber.snapshot()), /synthetic-test-key/);
  assert.throws(() => transcriptionConfig({COMMAND_TRANSCRIPTION_MODEL: 'whisper-1'}), /config_invalid/);
});
test('only a matched completed item yields final text, once', async t => {
  const f = await fixture(t); f.speak(); assert.equal(f.events[0].type, 'speech_start');
  assert.equal(f.socket.sent.filter(e => e.type === 'input_audio_buffer.commit').length, 1);
  f.commit('item1');
  f.socket.receive({type: 'conversation.item.input_audio_transcription.delta', item_id: 'item1', content_index: 0, delta: '레버 당겨'});
  assert.equal(f.events.filter(e => e.type === 'transcript').length, 0);
  f.final('item1', '레버 당기지 마.'); f.final('item1', '레버 당겨.'); f.commit('item1');
  assert.equal(f.events.filter(e => e.type === 'transcript').length, 1);
  assert.equal(f.events.at(-1).text, '레버 당기지 마.'); assert.equal(f.events.at(-1).latest, true);
  assert.equal(f.events.at(-1).start_ms, 0); assert.equal(f.events.at(-1).end_ms, 160);
});
test('out-of-order final completions preserve microphone order and latest correction', async t => {
  const f = await fixture(t); f.speak(); f.commit('item1'); f.speak(); f.commit('item2', 'item1');
  f.final('item2', '아니 버튼 말고 레버.'); assert.equal(f.events.filter(e => e.type === 'transcript').length, 0);
  f.final('item1', '버튼 눌러줘.');
  const finals = f.events.filter(e => e.type === 'transcript');
  assert.deepEqual(finals.map(e => [e.id,e.latest]), [[1,false],[2,true]]);
  assert.equal(finals[1].text, '아니 버튼 말고 레버.');
});
test('completion before commit acknowledgement is held until its item is identified', async t => {
  const f = await fixture(t); f.speak(); f.final('item1', '멈춰.');
  assert.equal(f.events.filter(e => e.type === 'transcript').length, 0);
  f.commit('item1'); assert.equal(f.events.at(-1).text, '멈춰.');
});
test('unknown or assistant transcript events cannot become microphone authority', async t => {
  const f = await fixture(t);
  f.final('unknown', '레버 당겨.');
  f.socket.receive({ type: 'session.output_transcript.delta', delta: '레버 당겨.' });
  assert.deepEqual(f.events, []);
});
test('mute reset retains old ACK tombstones and discards old finals and failures', async t => {
  const f = await fixture(t); f.speak(); f.transcriber.reset(); f.speak();
  f.commit('old'); f.final('old', '이전 레버 지시');
  f.socket.receive({type: 'conversation.item.input_audio_transcription.failed', item_id: 'old', error: {code: 'old_failure'}});
  f.commit('new', 'old'); f.final('new', '버튼은 누르지 마.');
  assert.equal(f.events.filter(e => e.type === 'error').length, 0);
  assert.deepEqual(f.events.filter(e => e.type === 'transcript').map(e => e.text), ['버튼은 누르지 마.']);
  assert.equal(f.socket.sent.filter(e => e.type === 'input_audio_buffer.clear').length, 1);
});
test('ongoing newer speech marks an earlier final as non-latest', async t => {
  const f = await fixture(t); f.speak(); f.commit('item1'); f.transcriber.push(voice); f.final('item1', '레버 조작해줘.');
  assert.equal(f.events.at(-1).latest, false);
});
test('empty committed speech is rejected instead of submitted', async t => {
  const f = await fixture(t); f.speak(); f.commit('item1'); f.final('item1', ' ');
  assert.equal(f.events.at(-1).type, 'rejected'); assert.equal(f.events.at(-1).reason, 'no_recognized_speech');
});
test('short noise and silence cannot start a command or create a transcription bill', async t => {
  const f = await fixture(t); f.transcriber.push(voice.subarray(0,960)); f.transcriber.push(silence);
  assert.equal(f.events.length, 0); assert.equal(f.transcriber.metrics.committed_turns, 0);
});
test('overlong speech is rejected as a whole rather than executing a cut prefix', async t => {
  const f = await fixture(t);
  for(let i=0;i<100;i++) f.transcriber.push(voice);
  f.transcriber.push(silence);
  assert.ok(f.events.some(e => e.type === 'rejected' && e.reason === 'utterance_too_long'));
  assert.equal(f.transcriber.metrics.committed_turns, 0);
});
for (const mutate of [
  event => {event.transcript = 'x'.repeat(4001);},
  event => {event.content_index = 1;},
  event => {event.transcript = '\ud800';},
]) test('malformed final fails closed without fallback or a partial action', async t => {
  const f = await fixture(t); f.speak(); f.commit('item1');
  const event = {type:'conversation.item.input_audio_transcription.completed',item_id:'item1',content_index:0,transcript:'레버'};
  mutate(event); f.socket.receive(event);
  assert.equal(f.events.at(-1).code, 'transcription_invalid_result'); assert.equal(f.transcriber.closed,true);
  assert.equal(f.events.filter(e => e.type === 'transcript').length,0);
});
test('unexpected commit ancestry fails closed instead of swapping utterance identity', async t => {
  const f = await fixture(t); f.speak(); f.commit('item1', 'unowned');
  assert.equal(f.events.at(-1).code,'transcription_commit_identity_mismatch');
});
test('a final timeout and a disconnect close the service without Live-caption fallback', async t => {
  const f = await fixture(t,{timeoutMs:15}); f.speak(); f.commit('item1'); await pause(30);
  assert.equal(f.events.at(-1).code,'transcription_timeout'); assert.equal(f.transcriber.pending.size,0);
  const second = await fixture(t); second.socket.terminate(); assert.equal(second.events.at(-1).code,'transcription_disconnected');
});
test('closing during connection rejects startup and late configuration cannot revive it', async () => {
  const socket=new Socket(), events=[];
  const service=new RealtimeTranscription({onEvent:e=>events.push(e),socketFactory:()=>socket});
  const rejected=assert.rejects(service.start('synthetic-key'),/session_cancelled/); service.close();
  socket.receive({type:'session.updated',session:{type:'transcription',audio:{input:{transcription:{model:'gpt-live-transcribe'}}}}});
  await rejected; assert.equal(service.ready,false); assert.equal(events.length,0);
});
test('bounded pending turns fail closed under a stalled service', async t => {
  const f=await fixture(t);for(let i=0;i<4;i++)f.speak();
  assert.equal(f.events.at(-1).code,'transcription_capacity');assert.equal(f.transcriber.pending.size,0);
});

test('streaming partials precede commit, preserve complete PCM bytes and never become finals',async t=>{
  const f=await fixture(t,{streamPartials:true});f.transcriber.push(voice);
  assert.equal(f.socket.sent.some(e=>e.type==='input_audio_buffer.commit'),false);
  f.socket.receive({type:'conversation.item.input_audio_transcription.delta',item_id:'i1',content_index:0,delta:'잘했어'});
  assert.equal(f.events.at(-1).type,'partial_transcript');assert.equal(f.events.at(-1).id,1);
  f.transcriber.push(silence);
  const sent=Buffer.concat(f.socket.sent.filter(e=>e.type==='input_audio_buffer.append').map(e=>Buffer.from(e.audio,'base64')));
  assert.deepEqual(sent,Buffer.concat([voice,silence]));assert.equal(f.events.filter(e=>e.type==='transcript').length,0);
  f.commit('i1');f.final('i1','잘한 게 아니야.');assert.equal(f.events.at(-1).text,'잘한 게 아니야.');
});
test('streaming clear tombstones old partials; first fresh turn uses identified finals',async t=>{
  const f=await fixture(t,{streamPartials:true});const delta=(item_id)=>f.socket.receive({type:'conversation.item.input_audio_transcription.delta',item_id,content_index:0,delta:'과거'});
  f.transcriber.push(voice);delta('old');f.transcriber.reset();f.transcriber.push(voice);const n=f.events.length;
  delta('old');delta('unknown-old');assert.equal(f.events.length,n);
  f.transcriber.push(silence);f.commit('new');f.final('new','현재');assert.equal(f.events.at(-1).text,'현재');
  f.transcriber.push(voice);delta('newer');assert.equal(f.events.at(-1).id,3);
});
test('streaming overlong rejection clears buffered PCM without executing a prefix',async t=>{
  const f=await fixture(t,{streamPartials:true});f.transcriber.push(voice);
  f.socket.receive({type:'conversation.item.input_audio_transcription.delta',item_id:'rejected',content_index:0,delta:'부분'});
  for(let i=0;i<99;i++)f.transcriber.push(voice);
  assert.equal(f.socket.sent.filter(e=>e.type==='input_audio_buffer.commit').length,0);
  assert.equal(f.socket.sent.filter(e=>e.type==='input_audio_buffer.clear').length,1);
  assert.equal(f.events.at(-1).reason,'utterance_too_long');
  f.socket.receive({type:'conversation.item.input_audio_transcription.failed',item_id:'rejected',error:{code:'cancelled'}});
  assert.equal(f.transcriber.closed,false,'cleared partial failure cannot close the voice service');
});
test('provisional item mismatch revokes display without changing final command authority',async t=>{
  const f=await fixture(t,{streamPartials:true});f.transcriber.push(voice);
  f.socket.receive({type:'conversation.item.input_audio_transcription.delta',item_id:'provisional',content_index:0,delta:'표정'});
  f.transcriber.push(silence);f.commit('authoritative');assert.equal(f.events.at(-1).type,'partial_reset');
  f.final('authoritative','확정된 입력');assert.equal(f.events.at(-1).text,'확정된 입력');assert.equal(f.transcriber.closed,false);
});

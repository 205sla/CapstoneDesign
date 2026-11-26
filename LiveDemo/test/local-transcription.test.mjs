import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {LocalTranscription} from '../src/local-transcription.mjs';
import {transcriptionConfig} from '../src/realtime-transcription.mjs';

const loud=Buffer.alloc(960);for(let i=0;i<960;i+=2)loud.writeInt16LE(1000,i);
const audio=(m,n,voiced=true)=>{for(let i=0;i<n;i++)m.push(voiced?loud:Buffer.alloc(960));};
async function fixture(t){
  const jobs=[],events=[],child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.stdin=new Writable({write(bytes,_encoding,done){jobs.push(JSON.parse(bytes));done();}});
  child.kill=()=>{child.killed=true;};
  const local=new LocalTranscription({config:{python:'fixture',modelPath:'fixture',backend:'local_whisper',silenceMs:200,partialMs:200},
    streamPartials:true,onEvent:event=>events.push(event),spawnImpl:()=>child});
  t.after(()=>local.close());const started=local.start();local.receive({ready:true});await started;
  const reply=text=>local.receive({id:jobs.at(-1).id,text,ms:12});
  return {local,jobs,events,child,reply};
}

test('local hypotheses are deltas, rewrites revoke them, and only the final has authority',async t=>{
  const f=await fixture(t);audio(f.local,40);assert.equal(f.jobs.length,1);f.reply('노란 레버');
  audio(f.local,10);f.reply('노란 레버로');
  audio(f.local,10);f.reply('파란 레버로');
  assert.deepEqual(f.events.filter(e=>e.type==='partial_transcript').map(e=>e.text),['노란 레버','로','파란 레버로']);
  assert.equal(f.events.filter(e=>e.type==='partial_reset').length,1);
  assert.equal(f.events.filter(e=>e.type==='transcript').length,0);
  audio(f.local,10,false);f.reply('파란 레버로 가지 마.');
  assert.equal(f.events.filter(e=>e.type==='transcript').length,1);
  assert.equal(f.events.at(-1).text,'파란 레버로 가지 마.');
});

test('final decode takes precedence over superseded partials and includes all PCM',async t=>{
  const f=await fixture(t);audio(f.local,60);audio(f.local,10,false);
  assert.equal(f.jobs.length,1);f.reply('미완성');
  assert.equal(f.jobs.length,2);assert.equal(Buffer.from(f.jobs[1].pcm,'base64').length,70*960);
  f.reply('완성된 말');assert.equal(f.jobs.length,2);
});

test('reset discards in-flight audio without allowing stale results into a new turn',async t=>{
  const f=await fixture(t);audio(f.local,40);const old=f.jobs[0].id;
  f.local.reset();audio(f.local,45);f.local.receive({id:old,text:'이전 명령'});
  assert.equal(f.events.some(e=>e.text==='이전 명령'),false);
  assert.equal(f.jobs.length,2);f.reply('새 말');
  assert.equal(f.events.at(-1).id,2);
});

test('earlier final remains non-latest while the next speech is still open',async t=>{
  const f=await fixture(t);audio(f.local,20);audio(f.local,10,false);audio(f.local,20);
  f.reply('첫 말');assert.equal(f.events.at(-1).type,'transcript');assert.equal(f.events.at(-1).latest,false);
});

for(const value of ['',null,'bad\0text'])test('invalid or empty local final is rejected: '+JSON.stringify(value),async t=>{
  const f=await fixture(t);audio(f.local,10);audio(f.local,10,false);f.reply(value);
  assert.equal(f.events.at(-1).type,'rejected');assert.equal(f.events.some(e=>e.type==='transcript'),false);
});

test('short noise does not start local decoding and shutdown ignores late responses',async t=>{
  const f=await fixture(t);audio(f.local,3);audio(f.local,20,false);assert.equal(f.jobs.length,0);
  audio(f.local,40);f.local.close();const count=f.events.length;f.reply('늦은 말');
  assert.equal(f.events.length,count);assert.equal(f.child.killed,true);
});

test('local configuration is explicit and retains bounded silence/partial settings',()=>{
  assert.throws(()=>transcriptionConfig({COMMAND_TRANSCRIPTION_BACKEND:'local_whisper'}));
  const c=transcriptionConfig({COMMAND_TRANSCRIPTION_BACKEND:'local_whisper',COMMAND_LOCAL_ASR_PYTHON:'python',
    COMMAND_LOCAL_ASR_MODEL_PATH:'model',COMMAND_TRANSCRIPTION_SILENCE_MS:'400',COMMAND_LOCAL_ASR_PARTIAL_MS:'100'});
  assert.equal(c.silenceMs,400);assert.equal(c.partialMs,100);
  assert.equal(transcriptionConfig({}).model,'gpt-live-transcribe');
});

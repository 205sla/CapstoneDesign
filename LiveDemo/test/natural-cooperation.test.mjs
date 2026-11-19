import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { MicrophoneUtterances } from '../src/microphone-utterances.mjs';
import { isVoiceContinuation } from '../src/coordinator/voice-continuation.mjs';
import { dialogueGameFacts } from '../src/coordinator/dialogue-game-context.mjs';
const tick = () => new Promise(setImmediate);
async function until(fn) { for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,5));}assert.fail('condition timeout'); }
function action(input, name='move_to') {
  const c=input.observation.available_actions.find(c=>c.action===name);
  return {kind:'action',candidate_id:c.candidate_id,action:{action:c.action,target_id:c.target_id,arguments:c.arguments}};
}
function setup(t, decide = async input => action(input)) {
  const calls=[],sent=[],events=[];
  const r=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock'},diagnostics:{record:(event,data)=>events.push({event,data})},
    actionModel:{async decide(input){calls.push(input);return {
      ...Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]])),
      ...await decide(input)};}}});
  let d=r.createDialogue({timelineNow:()=>0,send:e=>{sent.push(e);queueMicrotask(()=>d.handle({type:e.type+'ed',client_event_id:e.event_id}));}});
  d.useCompletedTranscription();t.after(()=>r.close());
  const start=id=>d.transcriptionStarted({id:String(id)});
  const end=(text,id,latest=true)=>d.completedTranscript({id:String(id),text,start_ms:id*2000,end_ms:id*2000+1000,latest});
  const say=(text,id)=>{start(id);end(text,id);};
  return {r,c:r.coordinator,d,calls,sent,events,start,end,say};
}

test('new clear local sentence selects once, independent of Live captions and delegation',async t=>{
  const f=setup(t); f.say('파란 발판으로 이동해',1);
  await until(()=>f.r.world.executions.length===1);
  assert.deepEqual(f.calls.map(i=>i.request_phase),['selection']);
  assert.equal(f.calls[0].user_request.source,'voice_transcribed');
  assert.equal(f.calls[0].user_request.text,'파란 발판으로 이동해');
  assert.equal(f.sent.some(e=>JSON.stringify(e).includes('파란 발판으로 이동해')),false,
    'full command reaches action AI, never reinserted as Live thinking');
  f.d.handle({type:'session.input_transcript.delta',event_id:'clipped',delta:'파란 발판',start_ms:2000,end_ms:2500});
  f.d.handle({type:'session.delegation.created',delegation:{id:'late',target:'client'},offset_ms:3000});
  f.end('파란 발판으로 이동해',1);await tick();
  assert.equal(f.calls.length,1);assert.equal(f.r.world.executions.length,1);
});

for (const text of ['레버 당겨줘.','어, 어, 맞','응','네']) test(`inference survives repeat/ack ${text}`,async t=>{
  let finish;const f=setup(t,()=>new Promise(resolve=>finish=resolve));
  f.say('레버 당겨줘',1);await until(()=>finish);
  const task=f.c.task,epoch=f.c.epoch;
  f.start(2);finish(action(f.calls[0]));await tick();await tick();
  assert.equal(f.r.world.executions.length,0,'new speech holds dispatch, not inference');
  f.end(text,2);await until(()=>f.r.world.executions.length===1);
  assert.equal(f.calls.length,1);assert.equal(f.c.task,task);assert.equal(f.c.epoch,epoch);
  assert.equal(f.r.world.cancellations.length,0);
  const request=f.d.lastRequest;
  assert.equal(f.c.submit({command_id:request.request_id,text,source:'voice_transcribed'}).task_id,task.task_id,'alias retry retains exact submitted text');
  assert.equal(f.events.filter(e=>e.event==='request.continued').length,1);
});

test('recovered/delegated repeat is retained during admission, before any withdraw',async t=>{
  let finish;const f=setup(t,()=>new Promise(r=>finish=r));
  const first=f.c.submit({command_id:'initial',text:'레버 당겨줘',source:'voice_recovered'});
  await until(()=>finish);
  const same=f.c.submit({command_id:'repeat',text:'레버 당겨줘',source:'voice_delegated'});
  const ack=f.c.submit({command_id:'ack',text:'어, 맞아',source:'voice_recovered'});
  assert.equal(same.task_id,first.task_id);assert.equal(ack.task_id,first.task_id);
  finish({kind:'keep_current'});await until(()=>f.c.admission.state==='unchanged');assert.equal(f.calls.length,1);
});

test('repeat during execution does not cancel, but repeat AFTER completion is a fresh request',async t=>{
  const f=setup(t);f.say('레버 당겨줘',1);await until(()=>f.r.world.executions.length===1);
  f.say('레버 당겨줘',2);await tick();assert.equal(f.calls.length,1);assert.equal(f.r.world.cancellations.length,0);
  f.r.world.report('completed',null,{confirmed:true,arrived:true,detail:'fixture'});
  f.say('레버 당겨줘',3);await until(()=>f.r.world.executions.length===2);assert.equal(f.calls.length,2);
});

for(const text of ['아니, 하지 마','아니, 출구에서 기다려']) test(`complete correction invalidates held decision: ${text}`,async t=>{
  let finish;const f=setup(t,input=>f.calls.length===1?new Promise(r=>finish=r):text.includes('하지')?{kind:'keep_current'}:action(input,'wait'));
  f.say('레버 당겨줘',1);await until(()=>finish);f.start(2);finish(action(f.calls[0]));await tick();
  f.end(text,2);await until(()=>f.calls.length===2);await tick();await tick();
  assert.equal(f.calls[1].user_request.text,text);
  assert.deepEqual(f.calls[1].pending_user_turns.map(x=>x.text),['레버 당겨줘',text]);
  assert.equal(f.r.world.executions.length,text.includes('하지')?0:1);
  if(f.r.world.executions.length)assert.equal(f.r.world.executions[0].action.action,'wait');
});

test('explicit cancel during speech hold stops unsent work without another model call',async t=>{
  let finish;const f=setup(t,()=>new Promise(r=>finish=r));f.say('레버 당겨줘',1);await until(()=>finish);
  f.start(2);finish(action(f.calls[0]));await tick();f.end('멈춰',2);await tick();
  assert.equal(f.c.task.state,'cancelled');assert.equal(f.calls.length,1);assert.equal(f.r.world.executions.length,0);
  assert.equal(f.c.voiceInputs.size,0);
});

test('queued finals preserve trailing negation; mute and shutdown cannot release stale decisions',async t=>{
  const f=setup(t,()=>({kind:'keep_current'}));f.start(1);f.start(2);
  f.end('레버 당겨줘',1,false);await tick();assert.equal(f.calls.length,0);
  f.end('아니 당기지 마',2);await until(()=>f.calls.length===1);
  assert.deepEqual(f.calls[0].pending_user_turns.map(x=>x.text),['레버 당겨줘','아니 당기지 마']);
  assert.equal(f.r.world.executions.length,0);assert.equal(f.c.voiceInputs.size,0);
  for(const mode of ['mute','shutdown']) {
    let finish;const g=setup(t,()=>new Promise(r=>finish=r));g.say('레버 당겨줘',1);await until(()=>finish);
    g.start(2);finish(action(g.calls[0]));await tick();
    if(mode==='mute')g.d.discardPendingRequest('microphone_muted');else g.d.stopNewWork();
    await tick();assert.equal(g.r.world.executions.length,0);assert.equal(g.c.voiceInputs.size,0);
  }
});

test('terminal completion survives PIE disconnect and feedback keeps actual target/action',async t=>{
  const f=setup(t);f.say('레버 앞으로 가줘',1);await until(()=>f.r.world.executions.length===1);
  f.c.operation.target_label='BP_LabLever';
  f.r.world.report('completed',null,{confirmed:true,arrived:true,detail:'fixture'});
  const spoken=f.sent.filter(e=>e.type==='session.commentary.append').at(-1).content;
  assert.equal(spoken,'목표 지점에 도착했어.');assert.doesNotMatch(spoken,/버튼|조작/);
  for (const text of ['버튼 앞에 도착했어.','레버를 당겼어.']) {
    f.d.open.delete('assistant');f.d.groundingNotices.clear();
    f.d.handle({type:'session.output_transcript.delta',event_id:randomUUID(),delta:text,start_ms:4000,end_ms:5000});
    assert.ok(f.events.some(e=>e.event==='speech.ungrounded_claim'&&(e.data.target_mismatch||e.data.action_mismatch)));
    assert.match(f.sent.at(-1).content,/확인된 대상은 레버.*도착했어/);
    assert.doesNotMatch(f.sent.at(-1).content,/조작했|completed|요청|접수/);
  }
  f.c.disconnect();assert.equal(f.c.task.state,'completed');
});

test('continuation filter retains negation, new target, question and unknown suffix for the model',()=>{
  for(const text of ['어 맞아 아니 하지마','레버 말고 버튼','응 취소해','맞아? 아니야','레버 당기지 마','맞지? 왜 안 해'])
    assert.equal(isVoiceContinuation(text,'레버 당겨줘'),false,text);
  assert.equal(isVoiceContinuation('응','레버 당겨줘',[{text:'버튼 눌러줘'},{text:'응'}]),false);
  assert.equal(isVoiceContinuation('레버 당겨줘','응',undefined,[{text:'레버 당겨줘'},{text:'응'}]),true);
});

test('status question preserves in-flight inference and repeated completed queries never re-execute', async t => {
  let finish; const f = setup(t, () => new Promise(resolve => finish = resolve));
  f.say('앞으로 이동해줘', 1); await until(() => finish);
  const task = f.c.task, epoch = f.c.epoch;
  f.start(2); finish(action(f.calls[0])); await tick(); await tick();
  f.end('도착했어?', 2); await until(() => f.r.world.executions.length === 1);
  assert.equal(f.c.task, task); assert.equal(f.c.epoch, epoch); assert.equal(f.calls.length, 1);
  f.r.world.report('completed', null, { confirmed: true, arrived: true, detail: 'fixture' });
  for (const id of [3, 4]) {
    f.say('도착했어?', id); await until(() => f.d.speechNotice.notice.attempts === 1);
    assert.equal(f.d.speechNotice.notice.kind, 'arrived');
    f.d.open.delete('assistant');
    f.d.handle({ type: 'session.output_transcript.delta', event_id: randomUUID(), delta: '목표 지점에 도착했어.', start_ms: id*2000+1100, end_ms: id*2000+1500 });
  }
  assert.equal(f.calls.length, 1); assert.equal(f.r.world.executions.length, 1); assert.equal(f.c.epoch, epoch);
  assert.equal(f.events.filter(e => e.event === 'status.query').length, 3);
  assert.equal(f.events.filter(e => e.event === 'speech.ungrounded_claim').length, 0);
  assert.equal(f.d.turnBuffer.pending().length, 0);
});

test('a greeting during movement does not turn its later verified completion into an ungrounded claim', async t => {
  const f = setup(t); f.say('앞으로 이동해줘', 1); await until(() => f.r.world.executions.length === 1);
  f.say('안녕', 2); f.r.world.report('completed', null, { confirmed: true, arrived: true, detail: 'fixture' });
  f.d.handle({ type: 'session.output_transcript.delta', event_id: randomUUID(), delta: '목표 지점에 도착했어.', start_ms: 6000, end_ms: 7000 });
  assert.equal(f.events.filter(e => e.event === 'speech.ungrounded_claim').length, 0);
  assert.equal(f.calls.length, 1);
});

test('VAD preserves a 500ms mid-sentence pause and ignores keyboard clicks',()=>{
  const starts=[],ends=[];const frames=(ms,level=0)=>{const b=Buffer.alloc(ms*48);for(let i=0;i<b.length;i+=2)b.writeInt16LE(level,i);return b;};
  const s=new MicrophoneUtterances({onStart:e=>starts.push(e),onEnd:e=>ends.push(e)});
  s.push(frames(200,1200));s.push(frames(500));assert.equal(ends.length,0);
  s.push(frames(300,1200));s.push(frames(820));assert.equal(ends.length,1);assert.equal(ends[0].end_ms,1000);
  assert.equal(ends[0].silence_ms,800);
  s.push(frames(40,1200));s.push(frames(820));assert.equal(starts.length,1);
});

test('pending command followed by a status question retains the command as the only execution request', async t => {
  const f=setup(t); f.start(1); f.start(2);
  f.end('문 앞으로 이동해줘',1,false); f.end('끝났어?',2);
  await until(()=>f.r.world.executions.length===1);
  assert.equal(f.calls.length,1); assert.equal(f.calls[0].user_request.text,'문 앞으로 이동해줘');
  assert.equal(f.calls[0].user_request.utterance_ids.length,1);
  assert.equal(f.events.filter(e=>e.event==='status.query').length,1);
  assert.equal(f.d.speechNotice.notice.kind,'assessing','must not reuse a previous completed operation');
  assert.equal(f.d.turnBuffer.pending().length,0);
});

test('queued status questions do not create any task and a later cancel remains authoritative', async t => {
  const f=setup(t);f.start(1);f.start(2);f.end('도착했어?',1,false);f.end('끝났어?',2);
  await tick(); assert.equal(f.calls.length,0);assert.equal(f.r.world.executions.length,0);
  const g=setup(t);g.start(1);g.start(2);g.start(3);
  g.end('문 앞으로 이동해줘',1,false);g.end('멈춰',2,false);g.end('끝났어?',3);
  await tick();await tick(); assert.equal(g.r.world.executions.length,0);assert.equal(g.calls.length,0);
  assert.equal(g.d.turnBuffer.pending().length,0);
});

test('future promises while local ASR is pending are not misreported as unsupported execution', async t => {
  const f=setup(t,()=>({kind:'keep_current'}));f.say('주변에 뭐가 있어?',1);await until(()=>f.c.task?.state==='unchanged');
  f.start(2);
  for(const text of ['응, 지금 이동할게.','레버를 당길게.','버튼을 누를게.']) {
    f.d.open.delete('assistant');f.d.handle({type:'session.output_transcript.delta',event_id:randomUUID(),delta:text,start_ms:5000,end_ms:6000});
  }
  assert.equal(f.events.filter(e=>e.event==='speech.ungrounded_claim').length,0);
  assert.equal(f.r.world.executions.length,0);
});

test('status query links to its pending instruction but never proves completion', async t => {
  let finish; const f=setup(t,()=>new Promise(resolve=>finish=resolve));
  f.start(1); f.start(2); f.end('문 앞으로 이동해줘',1,false); f.end('끝났어?',2);
  await until(()=>finish);
  const speak=text=>{f.d.open.delete('assistant');f.d.handle({type:'session.output_transcript.delta',event_id:randomUUID(),delta:text,start_ms:6000,end_ms:7000});};
  speak('요청 접수했어.');
  assert.equal(f.events.filter(e=>e.event==='speech.ungrounded_claim').length,0);
  speak('도착했어.');
  assert.equal(f.events.filter(e=>e.event==='speech.ungrounded_claim'&&e.data.claim==='completed').length,1);
  finish(action(f.calls[0])); await until(()=>f.r.world.executions.length===1);
  assert.equal(f.calls.length,1);
});

test('unintelligible later speech cannot release a queued earlier instruction', async t => {
  const f=setup(t);f.start(1);f.start(2);f.end('문 앞으로 이동해줘',1,false);
  f.d.rejectTranscription({id:2,reason:'stt_failed'});await tick();
  assert.equal(f.calls.length,0);assert.equal(f.r.world.executions.length,0);assert.equal(f.d.turnBuffer.pending().length,0);
});

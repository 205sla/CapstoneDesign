import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { cooperationOpportunity } from '../src/coordinator/test1016-passage.mjs';
import { Test1016VoiceSession } from '../src/test1016-voice-session.mjs';
import { canDecideTest1016Turn, decideTest1016Turn } from '../src/coordinator/test1016-action.mjs';

function fixture(t, voice = {}) {
  const inputs = [], spoken = [];
  const runtime = new CoordinatorRuntime({ env: { COORDINATOR_MODE: 'mock', COORD_TEST1016_TURNS: '1', COORD_COOPERATIVE_PLAY: '1' },
    actionModel: { async cooperate(input) {
      inputs.push(input);
      return { intent: 'keep', basis: 'information', plan: null, proposal_id: null,
        evidence_ids: input.user_turns.map(u => u.utterance_id), question: '', release: false, next_step: null, turn_reply: 'quiet' };
    } } });
  const dialogue = runtime.createDialogue({ turnVoice: {
    reply: async () => ({ mode: 'reply', text: '반가워!' }),
    speak: async line => { spoken.push(line); return true; }, ...voice
  } });
  t.after(() => runtime.close());
  function final(id, text) { dialogue.completedTranscript({ id, text, start_ms: 50, end_ms: 1250 }); }
  return { c: runtime.coordinator, dialogue, inputs, spoken, final };
}

for (const enabled of [true,false]) test('Test1016 streams audio independently of presentation: '+enabled, async t=>{
  let settings;
  const session=new Test1016VoiceSession({env:{COMMAND_TRANSCRIPTION_STREAM_AUDIO:enabled?'1':'0',
    COMMAND_TRANSCRIPTION_SILENCE_MS:'500',TV_HEAD_EXPRESSIONS:'0'},
    speechFactory:options=>{settings=options;return {start:async()=>{},close(){},reset(){}};},
    clientFactory:()=>({})});
  session.createExecutor=()=>({dispose(){}});
  t.after(()=>session.close());
  await session.create('synthetic-key');
  assert.equal(settings.streamAudio,enabled);
  assert.equal(settings.streamPartials,false);
  assert.equal(settings.config.silenceMs,500);
});

test('slow assessment reports actual pending state once and never survives a new utterance', async t=>{
  const f=fixture(t);f.dialogue.assessmentDelayMs=10;
  f.dialogue.lastCommand='slow';f.c.admission={state:'assessing'};f.c.cooperation.busy=true;
  f.dialogue.scheduleAssessment('slow');await wait(30);
  assert.deepEqual(f.spoken,['부탁을 확인하고 있어. 아직 시작하진 않았어.']);
  f.dialogue.scheduleAssessment('slow');await wait(30);assert.equal(f.spoken.length,1);
  f.dialogue.lastCommand='later';f.dialogue.scheduleAssessment('later');
  f.dialogue.transcriptionStarted({id:'interrupt'});await wait(30);assert.equal(f.spoken.length,1);
  f.c.cooperation.busy=false;
});

test('streamed TTS starts before the whole sentence arrives and preserves split PCM samples', async () => {
  let emitNext, firstPacket;
  const next = new Promise(r=>{emitNext=r;}), first = new Promise(r=>{firstPacket=r;});
  const events=[], session=new Test1016VoiceSession({onEvent:e=>{events.push(e);if(e.type==='audio.output')firstPacket();}});
  const original=Buffer.alloc(2012,93);
  const body=async function*(){yield original.subarray(0,17);yield original.subarray(17,1921);await next;yield original.subarray(1921);};
  session.client={audio:{speech:{create:async()=>({body:body()})}}};
  const output=session.speak('같이 가자.',new AbortController().signal,()=>true);
  await first;
  assert.deepEqual(events.map(e=>e.type),['transcript','audio.output']);
  emitNext();assert.equal(await output,true);
  assert.deepEqual(Buffer.concat(events.filter(e=>e.type==='audio.output').map(e=>Buffer.from(e.audio,'base64'))),original);
  assert.equal(events.at(-1).cancelled,false);
  assert.deepEqual(events.at(-2),{type:'audio.output_end',source_id:events[1].source_id,cancelled:false});
  assert.equal(events[0].source_id,events[1].source_id);
});

test('quiet world and unfinished microphone turns never speak, a greeting plays once without action evaluation', async t => {
  const f = fixture(t);
  f.c.emit('update', { state: 'observing' });
  f.dialogue.transcriptionStarted({ id: 'one' });
  await wait(230);
  assert.deepEqual(f.spoken, []);
  f.final('one','안녕!');
  f.final('one','안녕!');
  await wait(380);
  assert.deepEqual(f.spoken, ['반가워!']);
  assert.deepEqual(f.inputs, []);
  assert.deepEqual([...f.c.cooperation.assistants], []);
  f.dialogue.transcriptionStarted({ id: 'one' });
  assert.equal(f.c.voiceInputs.size, 0);
});

test('a new onset interrupts synthesis and an unplayed offer grants no authority', async t => {
  let wake;
  const started = new Promise(r => { wake = r; });
  let signal;
  const f = fixture(t, { reply: async () => ({ mode:'offer', text:'내가 발판 맡을까?' }),
    speak: async (_line, s) => { signal=s; wake(); await new Promise(r => s.addEventListener('abort',r,{once:true})); return false; } });
  f.dialogue.converse('offer');
  await started;
  f.dialogue.transcriptionStarted({id:'two'});
  assert.ok(signal.aborted);
  await wait(10);
  assert.deepEqual(f.c.memory.utterances.map(u => u.speaker), []);
  assert.equal(f.c.cooperation.assistants.size, 0);
});

test('unresolved transcript segments dispatch in onset order and discard a failed prefix', async t => {
  const f = fixture(t);
  const requests = [];
  const submit = f.c.submit.bind(f.c);
  f.c.submit = request => { requests.push({...request}); return submit(request); };
  f.dialogue.transcriptionStarted({id:'a'}); f.dialogue.transcriptionStarted({id:'b'});
  f.final('b','아니 오른쪽 말이야.'); await wait(210);
  assert.equal(requests.length,0);
  f.final('a','왼쪽으로 가 줘.'); await wait(280);
  assert.equal(requests.length,1);
  const text = id => f.c.memory.utterances.find(u => u.utterance_id===id).text;
  assert.deepEqual(requests[0].utterance_ids.map(text), ['왼쪽으로 가 줘.','아니 오른쪽 말이야.']);
  f.dialogue.transcriptionStarted({id:'c'}); f.final('c','거기로 가.');
  f.dialogue.transcriptionStarted({id:'lost'}); f.dialogue.rejectTranscription({id:'lost',reason:'empty_transcript'});
  await wait(250);
  assert.equal(requests.length,1);
  assert.equal(f.c.voiceInputs.size,0);
});

test('only the current operation can announce an outcome, duplicate completion is silent', async t => {
  const f = fixture(t), c=f.c;
  c.epoch=1; c.task={command_id:'cmd',task_id:'t',task_epoch:1,state:'completed',source:'voice_transcribed'};
  c.operation={...c.context,task_id:'t',task_epoch:1,operation_id:'op',action:{action:'interact',target_id:'device',arguments:{}},
    target_kind:'lever',status:'completed',result:{confirmed:true,interaction_applied:true}};
  f.dialogue.lastCommand='cmd';
  c.emit('update',{...c.task,task_id:'stale'});c.emit('update',c.task);c.emit('update',c.task);
  await wait(5);assert.deepEqual(f.spoken,['당겼어.']);
  f.dialogue.transcriptionStarted({id:'query'});f.final('query','너 지금 가고 있어.');
  await wait(270);assert.doesNotMatch(f.spoken.at(-1),/가고 있어/);
  assert.equal(f.inputs.length,0);
  c.task.state='running';c.operation.status='running';c.operation.phase='moving';c.operation.result={confirmed:true};
  f.dialogue.transcriptionStarted({id:'moving'});f.final('moving','너는 지금 가고 있어.');
  await wait(260);assert.equal(f.spoken.at(-1),'응, 가고 있어.');
});

test('an arrival during speech synthesis replaces an unplayed moving answer with the current result', async t => {
  const heard=[];
  let c;
  const f=fixture(t,{speak:async (line,signal,valid)=>{
    if(line==='응, 가고 있어.'){
      c.task.state='completed';c.operation.status='completed';c.operation.phase=null;
      c.operation.result={confirmed:true,arrived:true};
    }
    if(signal.aborted||!valid())return false;
    heard.push(line);return true;
  }});
  c=f.c;c.epoch=2;c.task={task_id:'moving',task_epoch:2,state:'running'};
  c.operation={...c.context,task_id:'moving',task_epoch:2,operation_id:'op',action:{action:'move_to',target_id:'exit',arguments:{}},
    phase:'moving',status:'running',result:{confirmed:true}};
  await f.dialogue.sayFact('motion',true);
  assert.deepEqual(heard,['다 왔어.']);
});

test('a completed interaction lets a spoken role acknowledgment finish before announcing the result', async t=>{
  const lines=[];let release,started;
  const audible=new Promise(r=>{started=r;});
  const f=fixture(t,{speak:async(text,signal,valid,onStart)=>{
    if(!valid())return false;
    onStart?.();lines.push(text);
    if(text==='내가 맡을게.'){started();await new Promise(r=>{release=r;});}
    return !signal.aborted&&valid();
  }});
  const c=f.c;c.epoch=1;c.task={command_id:'action',task_id:'t',task_epoch:1,state:'running'};
  c.operation={...c.context,task_id:'t',task_epoch:1,operation_id:'op',target_kind:'lever',action:{action:'interact',target_id:'lever',arguments:{}},
    status:'running',phase:'moving',result:{confirmed:true}};
  f.dialogue.lastCommand='action';c.emit('update',c.task);await audible;
  c.operation.status='completed';c.operation.result={confirmed:true,interaction_applied:true};c.task.state='completed';c.emit('update',c.task);
  assert.deepEqual(lines,['내가 맡을게.']);release();await wait(10);
  assert.deepEqual(lines,['내가 맡을게.','당겼어.']);
});

test('a greeting attached to a request speaks immediately and retains the entire instruction for the action model',async t=>{
  const f=fixture(t);f.dialogue.transcriptionStarted({id:'mixed'});f.final('mixed','반가워! 다음 신호까지는 기다려 줘.');
  await wait(350);assert.equal(f.spoken[0],'반가워! 같이 해보자.');
  assert.ok(f.inputs.some(i=>i.user_turns.some(u=>u.text==='반가워! 다음 신호까지는 기다려 줘.')));
});

test('an on-time clarification survives inference past its deadline and a late reply does not revive it', t => {
  const {c}=fixture(t), coop=c.cooperation;
  c.holdVoiceInput('hold');
  coop.rememberClarification({command_id:'first',utterance_ids:[],question:'어느 쪽이야?'});
  const q=coop.openQuestion;
  c.submit({command_id:'answer',text:'내 왼쪽에 있는 거.'});
  q.createdAt-=coop.questionTtlMs+5;coop.expirePending();
  assert.equal(coop.openQuestion.id,q.id);
  c.submit({command_id:'late',text:'오른쪽도 봐줘.'});
  coop.expirePending();assert.equal(coop.openQuestion,null);
  c.releaseVoiceInput('hold');
});

test('single-step decisions consider related turns and require an available, distinct onward device', async () => {
  const input={trigger:'user',test1016_turns:true,ledger:{},user_turns:[{text:'다음 것 부탁해',utterance_id:'u'}],dialogue:[],
    observation:{objects:[{id:'old',label:'handle'},{id:'new',label:'switch'}],affordances:[{action:'interact',target_id:'old'}]},
    recent_results:[{status:'completed',result:{confirmed:true,interaction_applied:true},action:{action:'interact',target_id:'old'}}]};
  assert.ok(canDecideTest1016Turn(input));
  assert.ok(canDecideTest1016Turn({...input, user_turns:[...input.user_turns,{text:'건너편 말이야',utterance_id:'next'}]}));
  assert.ok(!canDecideTest1016Turn({...input,open_question:{id:'q'}}));
  const choose=(target,relation)=>decideTest1016Turn({},input,async()=>({kind:'interact',target,relation,question:''}),{});
  assert.equal((await choose(1,'onward')).intent,'ask');
  assert.equal((await choose(2,'specified')).intent,'ask');
  assert.equal((await choose(1,'repeat')).plan.steps[0].target_id,'old');
});

test('accepting a heard lever offer keeps the exact proposal and does not build a second plan', async () => {
  const input={trigger:'user',test1016_turns:true,heard_lever_offer:'offer-id',proposal_startable_steps:['s1'],
    ledger:{proposal:{id:'offer-id',goal:'내 쪽 레버 맡을까?',steps:[{key:'s1',target_id:'mine'}]}},
    user_turns:[{utterance_id:'yes',text:'응, 네 쪽 부탁해.'}],dialogue:[],
    observation:{objects:[{id:'yours'},{id:'mine'}],affordances:[{action:'interact',target_id:'mine'}]}};
  assert.ok(canDecideTest1016Turn(input));
  const decide=accept=>decideTest1016Turn({},input,async(_model,request)=>{
    assert.equal(request.name,'test1016_offer_reply');
    assert.equal(request.input.target.ref,2);
    return {accept};
  },{});
  const result=await decide(true);
  assert.equal(result.intent,'accept');assert.equal(result.plan,null);assert.equal(result.proposal_id,'offer-id');
  assert.equal(await decide(false),null);
  assert.ok(!canDecideTest1016Turn({...input,heard_lever_offer:'old-id'}));
  input.observation.affordances=[];
  assert.equal(await decide(true),null);
});

test('a newly reachable peer can resolve onward while an explicit repeat keeps its target',async()=>{
  const lever=(id,opened)=>({id,label:id,state:{kind:'lever',last_seen_scope:'B',color:'blue',newly_reachable:opened}});
  const input={user_turns:[{utterance_id:'x',text:'저 건너편도 부탁해'}],dialogue:[],
    observation:{objects:[lever('here',false),lever('there',true)],affordances:['here','there'].map(target_id=>({target_id,action:'interact'}))},
    recent_results:[{status:'completed',action:{action:'interact',target_id:'here'},result:{confirmed:true,interaction_applied:true}}]};
  const choose=relation=>decideTest1016Turn({},input,async()=>({kind:'interact',target:1,relation}),{});
  assert.equal((await choose('onward')).plan.steps[0].target_id,'there');
  assert.equal((await choose('repeat')).plan.steps[0].target_id,'here');
  input.operation_at_speech={operation_id:'walking',action:{action:'interact',target_id:'here'}};
  input.current_execution={...input.operation_at_speech,status:'completed'};
  assert.equal((await choose('specified')).turn_reply,'continuing');
  assert.equal((await choose('onward')).plan.steps[0].target_id,'there');
});

test('a named lever owner constrains the target, while pointing to a player lever explains the role',async()=>{
  const lever=(id,actor)=>({id,label:id,state:{kind:'lever',color:'green',interaction_actor:actor,last_seen_scope:'C'}});
  const input={user_turns:[{text:'동료 전용 초록색 부탁해',utterance_id:'u'}],dialogue:[],
    observation:{objects:[lever('player','player'),lever('partner','ai')],affordances:[{target_id:'partner',action:'interact'}]}};
  const choose=lever_owner=>decideTest1016Turn({},input,async()=>({kind:'interact',target:1,relation:'specified',lever_owner}),{});
  assert.equal((await choose('ai')).plan.steps[0].target_id,'partner');
  assert.match((await choose('player')).question,/네 쪽/);
  input.observation.objects.push(lever('another','ai'));
  assert.equal((await choose('ai')).intent,'ask');
});

test('initiative speech binds help to the current player device or blocked route and cannot offer it as AI work',async()=>{
  const scene={ai_targets:[],player_targets:['wheel'],blocked_targets:['ledge']};
  const voice = new Test1016VoiceSession({});
  for(const [mode,help,offered,ok] of [
    ['help','wheel',null,true], ['help','ledge',null,true],
    ['help','hidden',null,false], ['offer',null,'wheel',false], ['help','wheel','wheel',false]
  ]) {
    voice.client={chat:{completions:{create:async request=>{
      const schema=request.response_format.json_schema.schema;
      assert.deepEqual(schema.properties.mode.enum,['quiet','help']);
      return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({mode,text:'같이 확인해 줄래?',help_target:help,offered_lever:offered,evidence_ids:[],continuity:null})}}]};
    }}}};
    const result=voice.replyOnce({purpose:'initiative',initiative:scene,offerable_levers:[]});
    if(ok)assert.equal((await result).help_target,help);
    else await assert.rejects(result,/invalid_dialogue_target/);
  }
});

test('a device used during initiative inference yields no spoken request or executable offer',async t=>{
 let started,finish;
 const composing=new Promise(resolve=>{started=resolve;});
 const f=fixture(t,{reply:async()=>{started();return new Promise(resolve=>{finish=resolve;});}});
 const o=await f.c.observe();
 const device={id:'wheel',kind:'interactable',position:[0,0,0],visibility:'visible',label:'wheel',
   state:{kind:'lever',device_active:false,interaction_actor:'player'}};
 o.known_objects.push(device);
 f.c.observe=async()=>structuredClone(o);
 const pending=f.dialogue.converse('initiative',cooperationOpportunity(o));
 await composing;device.state.device_active=true;
 finish({mode:'help',help_target:'wheel',text:'그 바퀴를 살펴줄래?'});
 await pending;
 assert.deepEqual(f.spoken,[]);assert.equal(f.c.cooperation.memory.proposal,null);assert.equal(f.c.operation,null);
});

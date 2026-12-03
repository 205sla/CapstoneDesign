import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { CoordinatorRuntime } from '../src/coordinator/runtime.mjs';
import { Test1016Passage, cooperationOpportunity } from '../src/coordinator/test1016-passage.mjs';
import { Test1016VoiceSession } from '../src/test1016-voice-session.mjs';
import { canDecideTest1016Turn, decideTest1016Turn } from '../src/coordinator/test1016-action.mjs';
import {exchangeHandoffs} from '../src/coordinator/companion-context.mjs';
import {scopeOf} from '../src/coordinator/cooperative-memory.mjs';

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

test('single recall question reaches dialogue once without any action classification; mixed question submits the original turn',async t=>{
  let mode='reply';const payloads=[];
  const f=fixture(t,{reply:async p=>{payloads.push(p);return {mode,text:mode==='reply'?'노란 레버랑 주황 레버를 봤어.':''};}});
  const send=async(id,text)=>{f.dialogue.transcriptionStarted({id});f.final(id,text);f.dialogue.flush();await wait(80);};
  await send('recall','우리가 만난 레버가 뭐가 있었지?');
  assert.deepEqual(payloads.map(p=>p.purpose),['question']);assert.equal(f.inputs.length,0);
  assert.deepEqual(f.spoken,['노란 레버랑 주황 레버를 봤어.']);assert.equal(f.c.operation,null);
  mode='action_review';
  await send('mixed','발판이 어디지? 찾으면 네가 먼저 갈까?');
  assert.deepEqual(payloads.map(p=>p.purpose),['question','question']);
  assert.equal(f.inputs.length,1);assert.equal(f.inputs[0].user_turns.at(-1).text,'발판이 어디지? 찾으면 네가 먼저 갈까?');
  assert.equal(f.spoken.length,1);
});

test('after a door announcement is interrupted, only empty input and a still-walkable exit resume travel',async t=>{
  for(const outcome of ['empty','stop','closed','no-route','transcription_error']){
    const f=fixture(t,{speak:async(_line,signal)=>new Promise(resolve=>{
      signal.addEventListener('abort',()=>resolve(false),{once:true});
    })});
    const o=await f.c.observe(), moves=[];
    const gate={id:'side-exit',visibility:'visible',state:{'property.bDoorOpen':false,passage_walkable:true}};
    o.known_objects=[gate];o.available_actions=[{action:'move_to',target_id:gate.id}];
    f.c.cooperation.observe=async()=>o;
    f.c.cooperation.canStartPassage=()=>true;
    f.c.cooperation.startPassage=(_o,id)=>{moves.push(id);return true;};
    const passage=f.dialogue.passage=new Test1016Passage(f.dialogue);
    clearInterval(passage.timer);await new Promise(setImmediate);
    gate.state['property.bDoorOpen']=true;await passage.poll();
    f.dialogue.transcriptionStarted({id:'mic'});
    await passage.poll();assert.deepEqual(moves,[]);
    if(outcome==='stop'){
      f.final('mic','멈춰');f.dialogue.flush();
    }else{
      if(outcome==='closed')gate.state['property.bDoorOpen']=false;
      if(outcome==='no-route')o.available_actions=[];
      f.dialogue.rejectTranscription({id:'mic',reason:outcome==='transcription_error'?outcome:'no_recognized_speech'});
    }
    await passage.poll();await passage.poll();
    assert.deepEqual(moves,outcome==='empty'?[gate.id]:[],outcome);
  }
});

test('only present joint planning reaches the action AI, once, while a player hold persists across questions',async t=>{
  for(const [question,mode,paused,expected] of [
    ['지금은 어느 쪽부터 해볼까?','next_step',false,1],
    ['아까 어느 쪽부터 했지?','reply',false,0],
    ['움직이지 말고 순서만 설명해 줄 수 있어?','reply',false,0],
    ['이제 뭐부터 할까?','next_step',true,0]]){
    const f=fixture(t,{reply:async payload=>{
      assert.equal(payload.next_step_planning,true);
      assert.equal(payload.player_requested_wait,paused);
      return {mode,text:'앞쪽에 레버가 있어.'};
    }});
    f.c.actionModel.chooseIndependentAction=()=>{};
    f.c.cooperation.mapTravelPaused=paused;
    let calls=0;
    f.dialogue.passage={holdForSpeech(){},resumeAfterInformation(){},interrupt(){},close(){},planNextStep(){calls++;return true;}};
    f.dialogue.transcriptionStarted({id:'question'});
    f.final('question',question);f.dialogue.flush();
    await wait(30);
    assert.equal(calls,expected,question);
    assert.equal(f.c.cooperation.mapTravelPaused,paused);
    assert.equal(f.c.cooperation.memory.proposal,null);
  }
});

test('a possible exchange handoff follows past evidence, current ownership and both viewpoints',()=>{
  const scene={objects:[
    {id:'switch',state:{kind:'lever',color:'indigo',interaction_actor:'player'}},
    {id:'goal',state:{kind:'lever',interaction_actor:'ai',approach_route:'blocked',device_active:false}}],
    spatial:{subjects:[{id:'p',role:'player'},{id:'a',role:'agent'}],relations:[
      {target_id:'switch',from:[{subject_id:'p',distance_m:3}]},
      {target_id:'goal',from:[{subject_id:'a',distance_m:12},{subject_id:'p',distance_m:2}]}]}};
  const memory={witnessed_patterns:[{kind:'lever',color:'indigo',effect:'companions_exchanged_positions',example_ids:['old-room']}]};
  assert.equal(exchangeHandoffs(scene,memory)[0].blocked_ai_target,'goal');
  assert.deepEqual(exchangeHandoffs(scene,null),[]);
  scene.spatial.relations[1].from[1].distance_m=15;assert.deepEqual(exchangeHandoffs(scene,memory),[]);
  scene.spatial.relations[1].from[1].distance_m=2;scene.objects[0].state.interaction_actor='ai';
  assert.deepEqual(exchangeHandoffs(scene,memory),[]);
});

test('an answer about a door is regenerated when it opens during inference or before the first audio packet',async t=>{
 for(const phase of ['composition','synthesis']){
  let o,calls=0;const heard=[];
  const change=()=>{o.known_objects.at(-1).state['property.bDoorOpen']=true;o.observation_revision++;};
  const f=fixture(t,{reply:async payload=>{
    const open=payload.scene.objects.at(-1).state['property.bDoorOpen'];
    if(++calls===1 && phase==='composition')change();
    return {mode:'reply',text:open?'문 열렸어.':'아직 닫혔어.'};
  },speak:async(text,_signal,valid,first)=>{
    if(calls===1 && phase==='synthesis')change();
    if(!valid())return false;
    heard.push(text);first();return true;
  }});
  o=await f.c.observe();
  o.known_objects.push({id:'test-door',kind:'observed_object',visibility:'visible',state:{kind:'door','property.bDoorOpen':false}});
  f.c.observe=async()=>structuredClone(o);f.c.cooperation.lastObservation=o;
  f.dialogue.transcriptionStarted({id:'gate'});f.final('gate','저 문은 열려 있어?');f.dialogue.flush();
  await wait(40);assert.deepEqual(heard,['문 열렸어.'],phase);assert.equal(calls,2);
 }
});

test('an unheard answer supplies its question and actual delivery failure to the next turn',async t=>{
 const inputs=[],heard=[];
 const f=fixture(t,{reply:async payload=>{
   inputs.push(payload);return {mode:'reply',text:inputs.length===1?'먼저 길을 봤어.':'아까 답이 소리로 안 나갔어. 먼저 길을 봤어.'};
 },speak:async(text,_signal,_valid,first,caption)=>{
   caption();if(inputs.length===1)throw Error('speech_first_audio_timeout');
   first();heard.push(text);return true;
 }});
 const ask=async(id,text)=>{f.dialogue.transcriptionStarted({id});f.final(id,text);f.dialogue.flush();await wait(40);};
 await ask('before','아까 무엇을 봤어?');await ask('after','왜 말을 안 해?');
 assert.equal(inputs.length,2);assert.equal(inputs[1].unanswered_question,'아까 무엇을 봤어?');
 assert.equal(inputs[1].previous_delivery.reason,'speech_first_audio_timeout');
 assert.equal(inputs[1].previous_delivery.outcome,'not_started');
 assert.deepEqual(heard,['아까 답이 소리로 안 나갔어. 먼저 길을 봤어.']);
 assert.equal(f.inputs.length,0);assert.equal(f.c.operation,null);
});

test('a captioned question silently crossing an overlapping room is answered again as speech only',async t=>{
  const purposes=[],heard=[];let actions=0,o;
  const f=fixture(t,{reply:async p=>{
    purposes.push(p.purpose);
    return p.information_only?{mode:'reply',text:'지금 내 쪽 길이 열렸어.'}:{mode:'next_step',text:'내가 먼저 살펴볼게.'};
  },speak:async(text,_signal,valid,first,caption)=>{
    caption();
    if(purposes.length===1){
      o.agent_context.active_scope_ids=['동쪽'];o.observation_revision++;
      return valid();
    }
    if(!valid())return false;first();heard.push(text);return true;
  }});
  o=await f.c.observe();o.agent_context={...o.agent_context,active_scope_ids:['입구','동쪽']};
  f.c.observe=async()=>structuredClone(o);f.c.cooperation.lastObservation=o;
  f.c.actionModel.chooseIndependentAction=()=>{};
  f.dialogue.passage={holdForSpeech(){},resumeAfterInformation(){},interrupt(){},close(){},planNextStep(){actions++;}};
  f.dialogue.transcriptionStarted({id:'path'});f.final('path','여기서는 어떤 순서로 해볼까?');f.dialogue.flush();
  await wait(60);
  assert.deepEqual(purposes,['question','reply']);assert.deepEqual(heard,['지금 내 쪽 길이 열렸어.']);assert.equal(actions,1);
});

test('the spoken first step starts before a delayed action decision and keeps the voice channel while moving',async t=>{
  const started=Promise.withResolvers(), action=Promise.withResolvers(), audio=Promise.withResolvers(), order=[];
  const f=fixture(t,{reply:async()=>({mode:'next_step',text:'먼저 내가 초록 레버를 맡는 순서야.'}),
    speak:async(text,signal,_valid,first)=>{order.push(text);first();await audio.promise;return !signal.aborted;}});
  f.c.actionModel.chooseIndependentAction=()=>{};
  f.dialogue.passage={holdForSpeech(){},resumeAfterInformation(){},interrupt(){},close(){},
    async planNextStep(_o,_s,text){order.push(text);started.resolve();await action.promise;}};
  f.dialogue.transcriptionStarted({id:'go'});f.final('go','우리 먼저 뭘 하면 돼?');f.dialogue.flush();
  await started.promise;
  assert.equal(f.dialogue.planSpeech,f.dialogue.output);
  assert.deepEqual(order,['먼저 내가 초록 레버를 맡는 순서야.','먼저 내가 초록 레버를 맡는 순서야.']);
  audio.resolve();await wait(10);assert.equal(f.dialogue.output,null);action.resolve();
});

test('a follow-up receives the unanswered question and a respawn recomposes only speech from the current room',async t=>{
  const captured=[],third=Promise.withResolvers(), spoken=[];
  const f=fixture(t,{reply:async(p,signal)=>{
    captured.push(p);
    if(captured.length<3)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
    else third.resolve();
    return {mode:'reply',text:'먼저 네 쪽에서 길을 열 수 있는지 봐 줘.'};
  },speak:async(text,_s,_valid,first)=>{spoken.push(text);first();return true;}});
  let o=await f.c.observe();
  o.agent_context={...o.agent_context,active_scope_ids:['lab'],respawn_epoch:2};
  f.c.observe=async()=>structuredClone(o);
  const send=(id,q)=>{f.dialogue.transcriptionStarted({id});f.final(id,q);f.dialogue.flush();};
  send('first','누가 먼저 움직이면 돼?');await wait(25);
  send('again','왜 말을 안 해?');await wait(25);
  assert.equal(captured[1].unanswered_question,'누가 먼저 움직이면 돼?');
  f.dialogue.discardPendingRequest('stage_respawn');
  assert.equal(f.dialogue.resumeRespawnQuestion(o),false);
  o.agent_context.respawn_epoch++;
  assert.equal(f.dialogue.resumeRespawnQuestion(o),true);
  assert.equal(f.dialogue.resumeRespawnQuestion(o),false);
  await third.promise;await wait(10);
  assert.equal(captured[2].information_only,true);
  assert.equal(captured[2].unanswered_question,'누가 먼저 움직이면 돼?');
  assert.equal(f.inputs.length,0);
  assert.deepEqual(spoken,['먼저 네 쪽에서 길을 열 수 있는지 봐 줘.']);
});

test('empty microphone interruption recovers an unheard question, but changed rooms or real corrections supersede it',async t=>{
  for(const change of ['none','room','new-turn','mute','request','scene']){
    const started=Promise.withResolvers(),finish=Promise.withResolvers();let calls=0;
    const f=fixture(t,{reply:async(_p,signal)=>{
      if(++calls===1){started.resolve();await finish.promise;if(signal.aborted)throw new Error('aborted');}
      return change==='request'?{mode:'action_review',text:''}:{mode:'reply',text:'네 쪽에 있는 장치부터 봐.'};
    }});
    let o=await f.c.observe();
    f.c.observe=async()=>structuredClone(o);
    const send=(id,text)=>{f.dialogue.transcriptionStarted({id});f.final(id,text);f.dialogue.flush();};
    send('q','어느 쪽부터 볼까?');await started.promise;
    f.dialogue.transcriptionStarted({id:'barge'});
    if(change==='room')o={...o,map_instance_id:'new-place'};
    if(change==='scene')o.known_objects[0].position=[1,2,3];
    if(change==='mute')f.dialogue.discardPendingRequest('microphone_muted');
    if(change==='new-turn'){f.final('barge','안녕!');f.dialogue.flush();}
    else f.dialogue.rejectTranscription({id:'barge',reason:'no_recognized_speech'});
    finish.resolve();
    await wait(30);
    assert.equal(calls,change==='scene'?2:1,change);
    assert.equal(f.spoken.includes('네 쪽에 있는 장치부터 봐.'),['none','scene'].includes(change));
    assert.equal(f.inputs.length,0);
  }
});

test('an actionable answer to a question registers only a heard, still-available lever; route facts identify their observer',async t=>{
  for(const change of ['available','used_during_playback']){
    let o;const selected='my-switch';
    const f=fixture(t,{reply:async p=>{
      assert.ok(p.offerable_levers.some(l=>l.id===selected));
      const state=p.scene.objects.find(l=>l.id===selected).state;
      assert.equal(state.ai_approach_route,'walkable');assert.equal(state.approach_route,undefined);
      return {mode:'offer',text:'내가 초록 레버부터 당겨볼게.',offered_lever:selected};},
      speak:async(_line,_signal,_valid,start)=>{start?.();if(change!=='available')o.known_objects.at(-1).state.device_active=true;return true;}});
    o=await f.c.observe();
    o.known_objects.push({id:selected,label:'Lever',kind:'interactable',visibility:'visible',position:[0,0,0],
      state:{kind:'lever',interaction_actor:'ai',device_active:false,color:'green',approach_route:'walkable'}});
    o.available_actions.push({action:'interact',target_id:selected,arguments:{}});
    f.c.observe=async()=>structuredClone(o);
    f.dialogue.transcriptionStarted({id:'q'});f.final('q','우리 이제 어떻게 하면 돼?');f.dialogue.flush();
    await wait(40);
    assert.equal(f.c.cooperation.memory.proposal?.steps[0].target_id,change==='available'?selected:undefined);
    assert.equal(f.c.operation,null);
    if(change==='available'){
      const modelCalls=[];
      f.c.actionModel.cooperate=async input=>decideTest1016Turn({},input,async(_m,request)=>{modelCalls.push(request.name);return {accept:true};},{});
      const dispatched=[];f.c.cooperation.dispatch=step=>dispatched.push([step.action,step.target_id]);
      f.dialogue.transcriptionStarted({id:'confirm'});f.final('confirm','어, 해봐.');f.dialogue.flush();
      await wait(40);
      assert.deepEqual(modelCalls,['test1016_offer_reply']);assert.deepEqual(dispatched,[['interact',selected]]);
    }
  }
});

test('an immediate trip binds the selected deck, direction and party in one model call',async()=>{
  const input={trigger:'user',test1016_turns:true,ledger:{},user_turns:[{utterance_id:'u',text:'우리 같이 아래로 가자.'}],dialogue:[],
    observation:{objects:[{id:'other',state:{kind:'platform'}},{id:'deck',state:{kind:'platform',ai_aboard:true}}],
      affordances:[{action:'ride_lift',target_id:'other',arguments:{destination:'upper',party:'solo'}},
        {action:'ride_lift',target_id:'deck',arguments:{destination:'lower',party:'together'}}]}};
  let calls=0;
  const choose=(kind,target,trip)=>decideTest1016Turn({},input,async(_model,request)=>{
    calls++;assert.equal(request.input.targets[1].aboard,true);assert.equal(request.input.trips[1].destination,'lower');
    return {kind,target,trip,relation:'specified',question:''};
  },{});
  const ride=await choose('ride_lift',2,2);
  assert.equal(calls,1);assert.equal(ride.plan.steps[0].target_id,'deck');
  assert.deepEqual(ride.plan.steps[0].ride,{destination:'lower',party:'together'});
  assert.equal(await choose('ride_lift',1,2),null);assert.equal(await choose('ride_lift',2,3),null);
  assert.equal((await choose('talk',0,0)).plan,null);assert.equal(await choose('detailed',0,0),null);
});

test('an explicit joint goal and a feasible first solo lever can share one decision; blocked or partner work stays unselected',async()=>{
  const input={execution_intent_tracking:true,ledger:{},user_turns:[{utterance_id:'goal',text:'이번 방은 같이 풀어보자.'}],dialogue:[],
    observation:{execution_idle:true,objects:['ai','player'].map((actor,n)=>({id:'lever'+n,state:{kind:'lever',device_active:false,interaction_actor:actor,approach_route:'walkable'}})),
      affordances:[{action:'interact',target_id:'lever0',arguments:{}}]}};
  let calls=0;
  const select=target=>decideTest1016Turn({},input,async(_model,request)=>{
    calls++;return {kind:'objective_lever',target};
  },{});
  const answer=await select(1);
  assert.equal(calls,1);assert.deepEqual(answer.delegated_action,{action:'interact',target_id:'lever0'});
  assert.equal(await select(2),null);
  input.timing_targets=['lever0'];assert.equal(await select(1),null);input.timing_targets=[];
  input.observation.objects[0].state.approach_route='blocked';assert.equal(await select(1),null);
});

test('explicit open delegation starts one current role from user evidence before any assistant audio',async t=>{
  const f=fixture(t),coop=f.c.cooperation,obs=await f.c.observe(),sent=[];
  const a=obs.available_actions.find(a=>a.action==='move_to');
  const turn={speaker:'user',text:'지금 갈 만한 곳을 네가 골라서 가 줘.',utterance_id:'delegate',order:3};
  const answer={intent:'objective',basis:'direct',evidence_ids:['delegate'],plan:null,next_step:null,release:false,proposal_id:null,
    objective_goal:turn.text,delegated_action:{action:a.action,target_id:a.target_id}};
  coop.dispatch=s=>sent.push(s);
  assert.equal(coop.rememberObjective(answer,[turn],obs,{command_id:'grant',utterance_ids:['delegate']}),true);
  assert.equal(sent.length,1);assert.equal(sent[0].target_id,a.target_id);
  assert.equal(coop.objective.state,'consumed');assert.equal(coop.memory.agreement.accepted_by[0].utterance_id,'delegate');
  assert.equal(f.spoken.length,0);
});

test('the named rider resolves an open clarification, including an unavailable shared descent',async()=>{
 const input={ledger:{},dialogue:[],open_question:{question:'어느 발판이야?'},user_turns:[{utterance_id:'u',text:'내가 선 데서 같이 내려가자.'}],
   observation:{objects:[{id:'rider-deck',state:{kind:'platform',ai_aboard:false,player_aboard:true,approach_route:'blocked'}}],affordances:[]}};
 let choice={kind:'unavailable_lower_trip',target:1,clarification:'supersede'};
 const select=()=>decideTest1016Turn({},input,async(_m,r)=>{
   assert.equal(r.input.targets[0].player_aboard,true);assert.equal(r.input.targets[0].aboard,false);return choice;
 },{});
 const blocked=await select();assert.equal(blocked.blocked_target,'rider-deck');assert.equal(blocked.trip_destination,'lower');
 assert.equal(blocked.question_disposition,'supersede');assert.equal(blocked.plan,null);
 input.observation.affordances.push({action:'ride_lift',target_id:'rider-deck',arguments:{destination:'lower',party:'together'}});
 assert.equal(await select(),null);
 choice={kind:'ride_lift',target:1,trip:1,clarification:'answer'};
 assert.deepEqual((await select()).plan.steps[0].ride,{party:'together',destination:'lower'});
});

test('a trip lost between interpretation and dispatch reports the observed moving cabin',async t=>{
  const f=fixture(t),coop=f.c.cooperation,o=await f.c.observe();
  o.known_objects=[{id:'car',visibility:'visible',kind:'mechanism',label:'deck',position:[0,0,0],
    state:{kind:'platform',lift_route:'both stops observed','property.bMoving':'True',ai_aboard:true}}];
  o.available_actions=[];
  const turn=coop.receipt(f.c.memory.add({speaker:'user',text:'우리 아래로 가자.',source:'confirmed_text'}));
  const step={key:'s1',actor:'ai',action:'ride_lift',target_id:'car',ride:{destination:'lower',party:'together'},
    activation:'immediate',after:[],when:[],until:[],desired_active:null};
  const answer={intent:'request',basis:'direct',plan:{goal:turn.text,steps:[step]},next_step:'s1',proposal_id:null,
    evidence_ids:[turn.utterance_id],release:false};
  const task={command_id:'ride-request',utterance_ids:[turn.utterance_id]};
  await coop.applyAnswer({answer,input:coop.input('user',o,[turn],[]),turns:[turn],requests:[task],task,trigger:'user',fresh:o});
  assert.match(task.question,/발판이 벌써 움직여/);
  assert.equal(f.c.operation,null);assert.equal(coop.memory.agreement,null);
});

test('only an adjacent witnessed exchange retains the agreed goal and roles without execution authority',async t=>{
  const f=fixture(t),coop=f.c.cooperation,base=await f.c.observe();
  const user={speaker:'user',utterance_id:'role-turn',text:'내가 문을 볼게, 너는 출구 쪽으로 가 줘.',order:2};
  const exit=base.known_objects.find(o=>base.available_actions.some(a=>a.action==='move_to' && a.target_id===o.id));
  const step={key:'go',actor:'ai',action:'move_to',target_id:exit.id,activation:'immediate',after:[],when:[],until:[],desired_active:null};
  for(const [epoch,marker,session,keep] of [[5,5,'same',true],[5,null,'same',false],[6,6,'same',false],[5,5,'other',false]]){
    const before={...base,agent_context:{...base.agent_context,observation_session:'same',agent_id:'partner',respawn_epoch:4}};
    const after={...before,agent_context:{...before.agent_context,active_scope_ids:['new-room'],respawn_epoch:epoch,
      observation_session:session,position_exchange_epoch:marker}};
    coop.lastObservation=before;
    coop.memory.authorize({goal:'둘이 출구를 확인하기',steps:[step]},[user],before);
    coop.memory.recordRoleNote('사람이 문 관찰',[user],before);
    f.c.observe=async()=>after;
    await coop.observe();
    assert.equal(coop.memory.agreement,null);assert.equal(coop.memory.roles,null);assert.equal(f.c.operation,null);
    const context=coop.exchangeContext(after);
    assert.equal(Boolean(context),keep);
    if(keep){
      assert.deepEqual(context.commitments.map(p=>p.goal),['둘이 출구를 확인하기','사람이 문 관찰']);
      assert.equal(context.commitments[0].roles[0].actor,'ai');
      assert.equal(context.commitments[0].source_turns[0].utterance_id,'role-turn');
      assert.doesNotMatch(JSON.stringify(context),/target_id|guard_token|operation_id/);
      assert.ok(cooperationOpportunity({...after,known_objects:[],available_actions:[]},context));
      coop.cancel();assert.equal(coop.exchangeContext(after),null);
    }
  }
});

test('lift initiative registers only the fully heard boarding or exact shared trip on the current platform',async t=>{
  let selected=0,depart=false,frame;
  const f=fixture(t,{reply:async payload=>{
    const option=payload.initiative.lift_options[selected];
    return {mode:'offer',offered_lever:null,lift_option:selected,text:option.ride?'위로 같이 갈까?':'내가 먼저 올라서 기다릴까?'};
  },speak:async()=>{if(depart)frame.available_actions=[];return true;}});
  frame=await f.c.observe();
  const platform={id:'deck-north',label:'발판',kind:'mechanism',visibility:'visible',position:[0,0,0],
    state:{kind:'platform',movement_goal:'stand_on_platform',approach_route:'walkable',ai_aboard:false,lift_route:'observed'}};
  frame.known_objects=[platform];frame.available_actions=[
    {action:'move_to',target_id:platform.id,arguments:{}},
    ...['solo','together'].map(party=>({action:'ride_lift',target_id:platform.id,arguments:{destination:'upper',party}}))];
  f.c.observe=async()=>structuredClone(frame);
  const initial=cooperationOpportunity(frame);
  assert.deepEqual(initial.lifts.map(a=>a.action),['move_to','ride_lift']);
  const original=structuredClone(frame.available_actions);
  for(const index of [0,1]){
    selected=index;f.dialogue.lastKey=null;
    await f.dialogue.converse('initiative',initial);
    const proposal=f.c.cooperation.memory.proposal;
    assert.equal(proposal.steps[0].action,initial.lifts[index].action);
    assert.deepEqual(proposal.steps[0].ride,initial.lifts[index].ride);
    assert.equal(f.c.operation,null);assert.equal(f.c.cooperation.memory.agreement,null);
    f.c.cooperation.memory.clear();
  }
  platform.state.ai_aboard=true;assert.deepEqual(cooperationOpportunity(frame).lifts.map(a=>a.action),['ride_lift']);
  platform.state.ai_aboard=false;depart=true;f.dialogue.lastKey=null;
  await f.dialogue.converse('initiative',initial);
  assert.equal(f.c.cooperation.memory.proposal,null);assert.equal(f.c.operation,null);
  frame.available_actions=original;platform.visibility='remembered';assert.equal(cooperationOpportunity(frame),null);
});

test('a departed dock retires a heard offer even if it returns before the player answers',async t=>{
  const f=fixture(t),coop=f.c.cooperation,frame=await f.c.observe();
  const platform={id:'dock-west',visibility:'visible',kind:'mechanism',label:'서쪽 발판',position:[0,0,0],
    state:{kind:'platform',movement_goal:'stand_on_platform',approach_route:'walkable',ai_aboard:false}};
  frame.known_objects=[platform];
  frame.available_actions=[{action:'move_to',target_id:platform.id,arguments:{}}];
  f.c.observe=async()=>structuredClone(frame);
  const offer=cooperationOpportunity(frame).lifts[0];
  coop.rememberActionOffer(f.c.memory.add({speaker:'assistant',source:'confirmed_text',text:'먼저 탈까?'}),offer,frame);
  platform.state.approach_route='blocked';await coop.observe();
  assert.equal(coop.memory.proposal,null);assert.equal(coop.memory.archive.at(-1).retired_reason,'lift_offer_unavailable');
  platform.state.approach_route='walkable';await coop.observe();
  assert.equal(coop.memory.agreement,null);assert.equal(coop.memory.proposal,null);assert.equal(f.c.operation,null);
});

test('acceptance authorizes only the offered lift, destination and party on a fresh observation',async t=>{
  const target={id:'other-cabin',label:'아래쪽 발판',kind:'mechanism',visibility:'visible',position:[0,0,0],
    state:{kind:'platform',movement_goal:'stand_on_platform',approach_route:'walkable',ai_aboard:true,lift_route:'known stops'}};
  const action={action:'ride_lift',target_id:target.id,ride:{destination:'lower',party:'together'}};
  const candidate={action:action.action,target_id:target.id,arguments:action.ride};
  for(const [destination,party,ok] of [['upper','together',false],['lower','solo',false],['lower','together',true]]){
    const f=fixture(t),coop=f.c.cooperation,frame=await f.c.observe(),dispatched=[];
    frame.known_objects=[target];
    coop.dispatch=step=>dispatched.push(step);
    frame.available_actions=[candidate];
    const entry=f.c.memory.add({speaker:'assistant',source:'confirmed_text',text:'발판 타고 아래로 같이 갈까?'});
    coop.rememberActionOffer(entry,action,frame);
    const turn=coop.receipt(f.c.memory.add({speaker:'user',source:'confirmed_text',text:'응, 같이 내려가자.'}));
    const input=coop.input('user',frame,[turn],[]);
    const choose=accept=>decideTest1016Turn({},input,async(_model,req)=>{
      assert.deepEqual(req.input.ride,action.ride);return {accept};
    },{});
    assert.equal(await choose(false),null);
    const answer=await choose(true);
    assert.ok(answer,JSON.stringify({startable:input.proposal_startable_steps,offer:input.ledger.proposal,heard:input.heard_lever_offer,affordances:input.observation.affordances}));
    frame.available_actions=[{...candidate,arguments:{destination,party}}];
    const task={command_id:'reply',utterance_ids:[turn.utterance_id]};
    await coop.applyAnswer({trigger:'user',answer,input,turns:[turn],requests:[task],fresh:frame,task});
    assert.equal(Boolean(coop.memory.agreement),ok);
    assert.equal(dispatched.length,Number(ok));
    if(ok)assert.deepEqual(dispatched[0].ride,action.ride);
  }
});

test('slow assessment reports actual pending state once and never survives a new utterance', async t=>{
  const f=fixture(t);f.dialogue.assessmentDelayMs=10;
  f.dialogue.lastCommand='slow';f.c.admission={state:'assessing'};f.c.cooperation.busy=true;
  f.dialogue.scheduleAssessment('slow');await wait(30);
  assert.deepEqual(f.spoken,['잠깐, 생각 좀 해볼게.']);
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
    if(text.includes('당기러')){started();await new Promise(r=>{release=r;});}
    return !signal.aborted&&valid();
  }});
  const c=f.c;c.epoch=1;c.task={command_id:'action',task_id:'t',task_epoch:1,state:'running'};
  c.operation={...c.context,task_id:'t',task_epoch:1,operation_id:'op',target_kind:'lever',action:{action:'interact',target_id:'lever',arguments:{}},
    status:'running',phase:'moving',result:{confirmed:true}};
  f.dialogue.lastCommand='action';c.emit('update',c.task);await audible;
  c.operation.status='completed';c.operation.result={confirmed:true,interaction_applied:true};c.task.state='completed';c.emit('update',c.task);
  assert.deepEqual(lines,['레버를 당기러 갈게.']);release();await wait(10);
  assert.deepEqual(lines,['레버를 당기러 갈게.','당겼어.']);
});

test('a greeting attached to a request speaks immediately and retains the entire instruction for the action model',async t=>{
  const f=fixture(t);f.dialogue.transcriptionStarted({id:'mixed'});f.final('mixed','반가워! 다음 신호까지는 기다려 줘.');
  await wait(350);assert.equal(f.spoken[0],'반가워! 같이 해보자.');
  assert.ok(f.inputs.some(i=>i.user_turns.some(u=>u.text==='반가워! 다음 신호까지는 기다려 줘.')));
});

test('an accepted autonomous action preserves a playing reaction and voices its basis once if still active',async t=>{
 for(const outcome of ['running','interrupted']){
  const heard=[],gate=Promise.withResolvers();
  const f=fixture(t,{speak:async(text,signal,valid,onStart)=>{
   if(!valid())return false;onStart?.();heard.push(text);
   if(text==='다리가 생겼어!')await gate.promise;
   return !signal.aborted && valid();
  }});
  const c=f.c,o=await c.observe();
  o.known_objects.push({id:'target',visibility:'visible',state:{kind:'lever',interaction_actor:'ai',color:'yellow'}});
  c.cooperation.lastObservation=o;c.cooperation.memory.agreement={id:'task-plan',steps:[],
    map_event:{kind:'independent_action',basis:'이제 저쪽까지 길이 이어졌네.'}};
  c.task={command_id:'cmd',task_id:'test',task_epoch:1,state:'accepted',cooperative:{agreement_id:'task-plan'}};c.epoch=1;
  c.operation={...c.context,task_id:'test',task_epoch:1,operation_id:'act',target_kind:'lever',
    status:'accepted',action:{action:'interact',target_id:'target'}};
  const playing=f.dialogue.deliver('mechanism/new',()=>({text:'다리가 생겼어!'}));await new Promise(setImmediate);
  c.emit('update',c.task);assert.deepEqual(heard,['다리가 생겼어!']);
  if(outcome==='interrupted')f.dialogue.interrupt('user_speech');
  gate.resolve();await playing;await new Promise(setImmediate);
  if(outcome==='running'){
   c.emit('update',c.task);
   assert.deepEqual(heard,['다리가 생겼어!','이제 저쪽까지 길이 이어졌네. 노란 레버를 당겨 볼게.']);
  }else assert.deepEqual(heard,['다리가 생겼어!']);
  c.cooperation.memory.agreement=null;
 }
});

test('assignment clarification still names the lever if the operation finishes before first audio',async t=>{
  let c,attempts=0;const heard=[];
  const f=fixture(t,{speak:async(text,_signal,valid)=>{
    if(++attempts===1){c.operation.status='completed';c.operation.result={confirmed:true,interaction_applied:true};}
    if(!valid())return false;
    heard.push(text);return true;
  }});
  c=f.c;const o=await c.observe();o.known_objects.push({id:'switch',visibility:'visible',state:{kind:'lever',interaction_actor:'ai',color:'purple'}});
  c.observe=async()=>o;c.epoch=1;c.task={task_id:'t',task_epoch:1,state:'running'};
  c.operation={...c.context,task_id:'t',task_epoch:1,operation_id:'op',action:{action:'interact',target_id:'switch'},
    target_kind:'lever',status:'running',phase:'moving',result:{confirmed:true}};
  await f.dialogue.sayFact('assignment',true);
  assert.deepEqual(heard,['내 쪽 보라 레버를 당겼어.']);
});

test('the companion names the next player step while actually approaching its lever and omits it if already done',async t=>{
  for(const done of [false,true]){
    const f=fixture(t),c=f.c,o=await c.observe();
    o.known_objects.push({id:'mine',visibility:'visible',state:{kind:'lever',interaction_actor:'ai',color:'green'}},
      {id:'peer',visibility:'visible',state:{kind:'lever',interaction_actor:'player',device_active:done,color:'yellow'}});
    c.cooperation.lastObservation=o;
    const agreement={id:'pair',scope:scopeOf(o),steps:[],map_event:{kind:'independent_action',suggested_partner:'peer'}};
    c.cooperation.memory.agreement=agreement;
    c.epoch=1;c.task={command_id:'cmd',task_id:'t',task_epoch:1,state:'running',cooperative:{agreement_id:'pair'}};
    c.operation={...c.context,task_id:'t',task_epoch:1,operation_id:'op',target_kind:'lever',action:{action:'interact',target_id:'mine'},
      status:'running',phase:'moving',result:{confirmed:true}};
    c.emit('update',c.task);await new Promise(setImmediate);
    assert.equal(f.spoken[0],done?'내 쪽 초록 레버를 당기러 갈게.':'내 쪽 초록 레버부터 당길게. 그다음엔 네 쪽 노란 레버 부탁해.');
    c.cooperation.memory.agreement=null;
  }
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
  assert.equal((await choose('repeat')).plan.steps[0].target_id,'here');
  assert.equal((await choose('onward')).plan.steps[0].target_id,'there');
});

test('a running solo lever accepts a same-target acknowledgement even while its desired state is guarded',async()=>{
  const step={key:'activate',actor:'ai',action:'interact',target_id:'green',activation:'immediate',after:[]};
  const input={test1016_turns:true,trigger:'user',test1016_complex_agreement:true,self_started_action:true,
    ledger:{agreement:{status:'active',steps:[step]}},dialogue:[],user_turns:[{utterance_id:'u',text:'초록색 부탁해.'}],
    current_execution:{operation_id:'running',action:{action:'interact',target_id:'green'},status:'running'},
    observation:{objects:[{id:'green',state:{kind:'lever'}}],affordances:[{target_id:'green',action:'interact'}]}};
  assert.equal(canDecideTest1016Turn(input),true);
  const answer=await decideTest1016Turn({},input,async()=>({kind:'interact',target:1,relation:'specified'}),{});
  assert.equal(answer.turn_reply,'continuing');assert.equal(answer.plan,null);
  assert.equal(canDecideTest1016Turn({...input,self_started_action:false}),false);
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

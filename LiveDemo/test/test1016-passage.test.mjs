import test from 'node:test';
import assert from 'node:assert/strict';
import { Test1016Passage, cooperationOpportunity } from '../src/coordinator/test1016-passage.mjs';
import {JointExploration, explorationOptions} from '../src/coordinator/joint-exploration.mjs';
import {actionReasons, independentOptions, independentSceneKey} from '../src/coordinator/independent-action.mjs';
import {jointExitPlan,timingReason} from '../src/coordinator/joint-exit.mjs';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {stageIntroduction} from '../src/coordinator/stage-introduction.mjs';
import {MechanismReactions} from '../src/coordinator/mechanism-reaction.mjs';

test('only observed effects and current partner exposure require timing on unfamiliar devices',()=>{
 const lever={id:'dial',visibility:'visible',state:{kind:'lever',color:'amber',last_seen_scope:'loft',interaction_actor:'ai'}};
 const deck={id:'deck',visibility:'visible',position:[850,0,0],state:{kind:'platform',last_seen_scope:'loft',player_aboard:true}};
 const o={known_objects:[lever,deck],spatial_subjects:[{role:'player',position:[0,0,0]}]};
 const fact=effect=>[{kind:'lever',color:'amber',effect,example_ids:['witness']}];
 assert.equal(timingReason(o,'dial',[]),null);
 assert.match(timingReason(o,'dial',fact('platform.bMoving=true')),/발판/);
 deck.state.player_aboard=false;assert.equal(timingReason(o,'dial',fact('platform.bMoving=true')),null);
 assert.match(timingReason(o,'dial',fact('companions_exchanged_positions')),/자리/);
 assert.equal(timingReason(o,'dial',fact('bridge.bEffectActive=false')),null);
 const bridge={id:'span',visibility:'visible',position:[820,0,0],state:{kind:'bridge',last_seen_scope:'loft','property.bEffectActive':true}};
 o.known_objects.push(bridge);assert.equal(timingReason(o,'dial',fact('bridge.bEffectActive=false'),true),null);
 bridge.position=[120,0,0];assert.match(timingReason(o,'dial',fact('bridge.bEffectActive=false')),/건널 길/);
 const step={target_id:'dial'};
 assert.deepEqual(actionReasons(o,step),['이건 내 쪽에서만 당길 수 있어.']);
 assert.match(actionReasons(o,step,fact('bridge.bEffectActive=true'),true).join(' '),/길이 이어졌네.*아까.*다리가 생겼/);
 lever.visibility='remembered';assert.deepEqual(actionReasons(o,step,fact('bridge.bEffectActive=true')),[]);
});

test('when both need the exit the plan requires current roles, geometry, motion and witnessed exchange',()=>{
 const obj=(id,x,state)=>({id,visibility:'visible',position:[x,0,0],state:{last_seen_scope:'attic',...state}});
 const gate=obj('arch',1500,{kind:'door','property.bDoorOpen':true,passage_walkable:false});
 const swap=obj('switch',1350,{kind:'lever',color:'white',interaction_actor:'player'}), deck=obj('rail',10,{kind:'platform','property.bMoving':true});
 const o={known_objects:[gate,swap,deck],spatial_subjects:[{role:'agent',position:[0,0,0]},{role:'player',position:[1400,0,0]}]};
 const facts=[{kind:'lever',color:'white',effect:'companions_exchanged_positions',example_ids:['w1']}];
 const plan=()=>jointExitPlan(o,'arch',facts);
 assert.equal(plan().player_switch,'switch');assert.equal(plan().player_return_route_confirmed,false);
 assert.equal(jointExitPlan(o,'arch',[]),null);
 gate.state.passage_walkable=true;assert.equal(plan(),null);gate.state.passage_walkable=false;
 deck.visibility='remembered';assert.equal(plan(),null);deck.visibility='visible';
 swap.state.interaction_actor='ai';assert.equal(plan(),null);
});

test('a player turn invalidates a pending device reaction and the room overview excludes distant levers',()=>{
 const q=new MechanismReactions(),o=frame(false,true,'Stage_05');
 const deck={id:'deck',visibility:'visible',state:{kind:'platform','property.bMoving':false,last_seen_scope:'Stage_05'}};
 q.sample([deck],0);deck.state['property.bMoving']=true;q.sample([deck],500);const old=q.take(550);
 q.supersede(600);old.retry();assert.equal(old.valid(),false);assert.equal(q.take(650),null);
 o.spatial_subjects=[{role:'agent',position:[0,0,0]},{role:'player',position:[100,0,0]}];
 o.known_objects=[deck,...['green','purple'].map((color,i)=>({id:color,visibility:'visible',position:[i*11000,0,0],
   state:{kind:'lever',color,last_seen_scope:'Stage_05'}}))];
 assert.match(stageIntroduction(o,new Set()).text,/초록/);assert.doesNotMatch(stageIntroduction(o,new Set()).text,/보라/);
});

test('the action adapter selects its grounded reason in the same call and cannot borrow another option’s reason',async()=>{
 let index=1;
 const model=new ChatActionModel({url:'http://localhost:9991',model:'fixture',fetchImpl:async(_url,r)=>{
   const body=JSON.parse(r.body);assert.ok(body.response_format.json_schema.schema.required.includes('reason_index'));
   return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({choice:'0',reason_index:index})}}]}));
 }});
 const input={options:[{action:'interact',target_id:'A'},{action:'move_to',target_id:'B'}],
   option_reasons:[['role','route'],['route','goal','occupancy']],dialogue:[]};
 assert.deepEqual(await model.chooseIndependentAction(input,{}),{choice:'0',reason_index:1});
 index=2;assert.deepEqual(await model.chooseIndependentAction(input,{}),{choice:'0',reason_index:0});
});

test('a lift change waits through long speech, but a reversal or leaving the room discards the old reaction',()=>{
 for(const change of ['still-moving','stopped','gone']){
  const reactions=new MechanismReactions(),platform={id:'lift',visibility:'visible',state:{kind:'platform','property.bMoving':false}};
  reactions.sample([platform],0);platform.state['property.bMoving']=true;
  reactions.sample([platform],500,true);reactions.sample([platform],9000,true);
  if(change==='stopped')platform.state['property.bMoving']=false;
  reactions.sample(change==='gone'?[]:[platform],9300);
  assert.equal(reactions.take(9300)?.text,{'still-moving':'발판이 움직이기 시작했어!',stopped:'발판이 멈췄어!'}[change]);
 }
});

test('an unheard room introduction is eligible again after backoff and is counted once after playback',async t=>{
 const f=await fixture(t),o=frame(false,true,'Stage_06');
 o.known_objects.push({id:'lever',visibility:'visible',state:{last_seen_scope:'Stage_06',kind:'lever',color:'green'}});
 let calls=0;
 f.d.deliver=async(key,_compose,_valid,first)=>{f.d.lastKey=key;if(++calls===1)return false;first();return true;};
 await f.poll(o);await f.poll(o);assert.equal(calls,1);assert.equal(f.watcher.introduced.size,0);
 f.watcher.introRetryAt=0;await f.poll(o);await f.poll(o);
 assert.equal(calls,2);assert.equal(f.watcher.introduced.size,1);
});

test('room introductions use current devices, tolerate overlapping rooms and remember visits across respawn',()=>{
  const o=frame(false,true,'Stage_02'), seen=new Set();
  const obj=(id,room,state,visibility='visible')=>({id,visibility,state:{last_seen_scope:room,...state}});
  o.known_objects=[obj('mine','Stage_02',{kind:'lever',color:'green'}),obj('trap','Stage_03',{kind:'hazard'}),
    obj('span','Stage_02',{kind:'bridge','property.bEffectActive':false}),obj('purple','Stage_02',{kind:'lever',color:'purple'},'remembered')];
  o.agent_context.active_scope_ids.push('Stage_03');
  assert.equal(stageIntroduction(o,seen),null);
  o.spatial_subjects=[{role:'agent',position:[0,0,0]}];
  o.known_objects[0].position=[10,0,0];o.known_objects[1].position=[200,0,0];
  assert.equal(stageIntroduction(o,seen).room,'Stage_02');
  o.agent_context.active_scope_ids.pop();
  const first=stageIntroduction(o,seen);assert.match(first.text,/초록색/);assert.doesNotMatch(first.text,/다리|보라색|위험물/);
  seen.add(first.key);o.agent_context.active_scope_ids.push('Stage_03');
  assert.equal(stageIntroduction(o,seen,first.room),null);
  const next=stageIntroduction(o,seen);assert.match(next.text,/위험물/);assert.doesNotMatch(next.text,/초록색/);
  seen.add(next.key);o.agent_context.respawn_epoch++;assert.equal(stageIntroduction(o,seen),null);
});

test('the configured action adapter chooses an advertised step without a user command and rejects invented selections',async()=>{
 let selected='1';
 const model=new ChatActionModel({url:'http://localhost:9991',model:'fixture',fetchImpl:async(_url,request)=>{
   const body=JSON.parse(request.body);
   assert.deepEqual(body.response_format.json_schema.schema.properties.choice.enum,['wait','coordinate','0','1']);
   return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({choice:selected})}}]}));
 }});
 const scene={options:[{action:'move_to',target_id:'deck'},{action:'interact',target_id:'wheel'}],dialogue:[]};
 assert.equal(await model.chooseIndependentAction(scene,{}),'1');
 selected='10';await assert.rejects(model.chooseIndependentAction(scene,{}));
});

test('independent choices follow current access and player roles across devices, without starting a shared ride',()=>{
 const o=frame(false);
 const device=(id,kind,extra)=>({id,visibility:'visible',state:{kind,approach_route:'walkable',...extra}});
 o.known_objects.push(device('mine','lever',{interaction_actor:'ai',device_active:false}),
   device('yours','lever',{interaction_actor:'player',device_active:false}),
   device('deck','platform',{movement_goal:'stand_on_platform',ai_aboard:false}),device('marker','waypoint',{}));
 o.available_actions.push(...['mine','yours'].map(target_id=>({target_id,action:'interact'})),
   {target_id:'mine',action:'move_to'},
   {target_id:'deck',action:'move_to'},{target_id:'deck',action:'ride_lift'},{target_id:'marker',action:'move_to'});
 const choices=()=>independentOptions(o,{steps:[{actor:'player',target_id:'marker'}]});
 assert.deepEqual(choices(),[{action:'move_to',target_id:'deck'},{action:'interact',target_id:'mine'}]);
 const key=independentSceneKey(o,choices());o.observation_revision++;o.known_objects.reverse();
 assert.equal(independentSceneKey(o,choices()),key);
 o.known_objects.find(x=>x.id==='deck').state.ai_aboard=true;
 o.known_objects.find(x=>x.id==='mine').state.device_active=true;
 assert.deepEqual(choices(),[]);assert.notEqual(independentSceneKey(o,choices()),key);
});

test('the structured action response can bind one blocked follow-up only to a current interaction',async()=>{
 let choice='0',target='upper';
 const model=new ChatActionModel({url:'http://localhost:9991',model:'fixture',fetchImpl:async(_url,request)=>{
  const schema=JSON.parse(request.body).response_format.json_schema.schema;
  assert.deepEqual(schema.properties.when_reachable.enum,[null,'upper']);
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({choice,when_reachable:target})}}]}));
 }});
 const input={options:[{action:'interact',target_id:'lower'}],blocked_own_targets:['upper']};
 assert.deepEqual(await model.chooseIndependentAction(input,{}),{choice:'0',when_reachable:'upper'});
 choice='wait';assert.equal(await model.chooseIndependentAction(input,{}),'wait');
 choice='0';target='unseen';await assert.rejects(model.chooseIndependentAction(input,{}));
});

test('an idle action decision yields to a new player turn or lost access and can wait or coordinate without issuing work',async t=>{
 const o=explorationScene(),f=await fixture(t,o),c=f.d.coordinator,coop=f.cooperation;
 const target=o.known_objects.find(x=>x.id==='landing');target.state.approach_route='walkable';
 o.available_actions.push({action:'interact',target_id:target.id});
 let resolve;const calls=[],speech=[];
 c.actionModel={chooseIndependentAction:()=>new Promise(r=>{resolve=r;})};
 c.config={modelTimeoutMs:2000};c.bounded=(_stage,fn,_ms,signal)=>fn(signal);c.diagnose=()=>{};
 coop.memory={};coop.observe=async()=>o;coop.input=()=>({ledger:{},dialogue:[]});
 coop.startObservedAction=(obs,id,kind,goal,action)=>calls.push({id,action});
 f.d.converse=(purpose,op,current)=>{if(current())speech.push(purpose);};
 const op=cooperationOpportunity(o);f.watcher.opportunityKey=op.key;
 const begin=()=>f.watcher.decideOwnTurn(structuredClone(o),independentOptions(o),'k',op);
 let run=begin();f.watcher.holdForSpeech(++f.d.generation);resolve('0');await run;
 run=begin();target.state.approach_route='blocked';resolve('0');await run;
 target.state.approach_route='walkable';
 for(const choice of ['wait','coordinate','0']) {run=begin();resolve(choice);await run;}
 assert.deepEqual(speech,['initiative']);assert.deepEqual(calls,[{id:'landing',action:'interact'}]);
});

test('a selected lever survives unrelated player movement, but not a boarded platform, a used lever or loss of its route',async t=>{
  for(const change of ['player-moved','boarded','activated','route']){
    const o=explorationScene(), target=o.known_objects.find(x=>x.id==='landing');
    target.state.approach_route='walkable';o.available_actions.push({action:'interact',target_id:target.id});
    o.known_objects.push({id:'deck',visibility:'visible',state:{kind:'platform',player_aboard:false}});
    const f=await fixture(t,o),c=f.d.coordinator,coop=f.cooperation,calls=[];
    const fresh=structuredClone(o);
    fresh.known_objects.find(x=>x.id==='person').state.approach_route='blocked';
    if(change==='boarded')fresh.known_objects.at(-1).state.player_aboard=true;
    if(change==='activated')fresh.known_objects.find(x=>x.id==='landing').state.device_active=true;
    if(change==='route')fresh.available_actions=[];
    c.actionModel={chooseIndependentAction:async()=> '0'};c.config={modelTimeoutMs:1000};
    c.bounded=(_stage,fn)=>fn();c.diagnose=()=>{};
    coop.memory={};coop.input=()=>({ledger:{},dialogue:[]});coop.observe=async()=>fresh;
    coop.startObservedAction=(_o,id,_kind,_goal,action)=>calls.push([id,action]);
    await f.watcher.decideOwnTurn(o,independentOptions(o),'trial',cooperationOpportunity(o));
    assert.deepEqual(calls,change==='player-moved'?[['landing','interact']]:[],change);
  }
});

function explorationScene() {
  const o=frame(false);
  Object.assign(o.agent_context,{experience_sequence:10,observation_session:'observing',agent_id:'robot'});
  o.known_objects.push({id:'wheel',visibility:'visible',view_context:{player_distance_m:2},
    state:{kind:'lever',interaction_actor:'player',device_active:false}},
    {id:'landing',visibility:'visible',state:{kind:'lever',interaction_actor:'ai',device_active:false,approach_route:'blocked'}},
    {id:'person',visibility:'visible',state:{role:'player'}});
  return o;
}
function pull(o,id,seq,actor='person') {
  const action={entity_id:id,origin:'interaction',action_event_id:'observing:'+seq,instigator_id:actor};
  const detail={episode_id:'episode'+seq,semantics:'witnessed_action_window_not_causal_proof',action,
    action_result:{outcome:'accepted',entity_id:id,action_event_id:action.action_event_id}};
  o.agent_context.related_episodes=[{episode_id:detail.episode_id,trigger_sequence:seq,detail:JSON.stringify(detail)}];
}
test('joint experiment needs a new player pull of the selected device, stays put for a blocked route and expires on scope change',()=>{
  const o=explorationScene(),options=explorationOptions(o);
  assert.deepEqual(options,[{source:'wheel',destination:'landing'}]);
  const trial=new JointExploration(options[0],o,0);
  for (const [id,seq,actor] of [['wheel',9,'person'],['landing',12,'person'],['wheel',13,'robot']]) {
    pull(o,id,seq,actor);assert.equal(trial.sample(o,100),'waiting');
  }
  pull(o,'wheel',14);assert.equal(trial.sample(o,120),'waiting');
  assert.equal(trial.sample(o,2200),'blocked');
  o.agent_context.respawn_epoch++;assert.equal(trial.sample(o,2400),'expired');
  o.known_objects.find(x=>x.id==='wheel').view_context.player_distance_m=50;
  assert.deepEqual(explorationOptions(o),[]);
});

test('a planned follow-up needs a confirmed pull and a newly available own lever; speech playback does not gate dispatch',async t=>{
 for(const change of ['open','still-blocked','used','player-owned','reserved','failed','stop','respawn','player-boarded','new-input','info-question']){
  const o=explorationScene(), source='start', target='landing';
  o.known_objects.push({id:source,visibility:'visible',state:{kind:'lever',interaction_actor:'ai',device_active:false,approach_route:'walkable'}});
  o.available_actions.push({action:'interact',target_id:source});
  const f=await fixture(t,o),{coordinator:c}=f.d,coop=f.cooperation,calls=[];
  c.config={modelTimeoutMs:500};c.bounded=(_kind,fn)=>fn();c.diagnose=()=>{};
  coop.memory={};coop.observe=async()=>o;coop.input=()=>({ledger:{},dialogue:[]});
  c.actionModel={chooseIndependentAction:async input=>calls.length?'wait':{choice:'0',when_reachable:input.blocked_own_targets[0]}};
  coop.startObservedAction=(_o,id)=>{calls.push(id);c.task={task_id:'task-'+id};return true;};
  await f.poll(o);
  await f.watcher.decideOwnTurn(o,independentOptions(o),'trial',cooperationOpportunity(o));
  assert.deepEqual(calls,[source]);
  f.d.output={};f.d.lastKey='fact/completion';
  c.operation={status:change==='failed'?'failed':'completed',task_id:c.task.task_id,action:{target_id:source},
    result:{confirmed:true,interaction_applied:change!=='failed'}};
  o.known_objects.at(-1).state.device_active=true;
  const lever=o.known_objects.find(x=>x.id===target);
  if(change!=='still-blocked'){lever.state.approach_route='walkable';o.available_actions.push({action:'interact',target_id:target});}
  if(change==='used')lever.state.device_active=true;
  if(change==='player-owned')lever.state.interaction_actor='player';
  if(change==='reserved')coop.memory.roles={steps:[{actor:'player',target_id:target}]};
  if(change==='stop'){coop.mapTravelPaused=true;f.allow(false);}
  if(change==='respawn')o.agent_context.respawn_epoch++;
  if(change==='player-boarded')o.known_objects.push({id:'lift',visibility:'visible',state:{kind:'platform',player_aboard:true}});
  if(change==='new-input' || change==='info-question')f.watcher.holdForSpeech(++f.d.generation);
  if(change==='info-question')f.watcher.resumeAfterInformation();
  await f.poll(o);await f.poll(o);
  assert.deepEqual(calls,['open','info-question'].includes(change)?[source,target]:[source],change);
 }
});

test('a newly opened own route wakes the action model during a completion line even without an advance choice',async t=>{
 const o=explorationScene(), f=await fixture(t,o),c=f.d.coordinator,coop=f.cooperation,calls=[];
 c.config={modelTimeoutMs:500};c.bounded=(_kind,fn)=>fn();c.diagnose=()=>{};
 c.actionModel={chooseIndependentAction:async input=>{calls.push(input.options);return 'wait';}};
 coop.memory={};coop.input=()=>({ledger:{},dialogue:[]});coop.observe=async()=>o;
 f.d.output={};f.d.lastKey='fact/completion';await f.poll(o);
 f.watcher.nextInitiativeAt=Infinity;
 o.known_objects.find(x=>x.id==='landing').state.approach_route='walkable';
 o.available_actions.push({action:'interact',target_id:'landing'});
 await f.poll(o);await f.poll(o);
 assert.deepEqual(calls,[[{action:'interact',target_id:'landing'}]]);
});
test('a confirmed voice-directed arrival wakes the planner once during an information answer',async t=>{
 const o=explorationScene(),f=await fixture(t,o),c=f.d.coordinator,coop=f.cooperation,calls=[];
 c.config={modelTimeoutMs:500};c.bounded=(_kind,fn)=>fn();c.diagnose=()=>{};
 c.actionModel={chooseIndependentAction:async input=>{calls.push(input.newly_available_work);return 'wait';}};
 coop.memory={};coop.input=()=>({ledger:{},dialogue:[]});coop.observe=async()=>o;
 o.known_objects.find(x=>x.id==='landing').state.approach_route='walkable';
 o.available_actions.push({action:'interact',target_id:'landing'});
 f.d.readOnlyOutput=f.d.output={};f.d.lastKey='conversation/question';
 await f.poll(o);f.watcher.nextInitiativeAt=Infinity;
 c.task={task_id:'walk',source:'voice_transcribed'};
 c.operation={task_id:'walk',operation_id:'walk-1',status:'completed',action:{action:'move_to'},result:{arrived:true,confirmed:true}};
 await f.poll(o);await f.poll(o);
 assert.deepEqual(calls,[[{action:'interact',target_id:'landing'}]]);
});

test('player action plus a newly advertised route results in one walk and one reaction, with no second instruction',async t=>{
  const o=explorationScene(),f=await fixture(t,o),option=explorationOptions(o)[0];
  f.cooperation.startExplorationMove=(_obs,trial)=>{f.moves.push(trial.destination);return true;};
  f.watcher.beginExperiment(option,o);
  o.known_objects.find(x=>x.id==='landing').state.approach_route='walkable';
  o.available_actions.push({action:'move_to',target_id:'landing'});
  await f.poll(o);assert.deepEqual(f.moves,[]);
  pull(o,'wheel',11);await f.poll(o);await f.poll(o);
  assert.deepEqual(f.moves,['landing']);assert.deepEqual(f.speech,['어, 길 열렸어! 건너갈게.']);
});

test('a blocked path yields a scoped question only once and cancelled experiments never start walking',async t=>{
  const o=explorationScene(),f=await fixture(t,o),option=explorationOptions(o)[0];
  f.cooperation.startExplorationMove=()=>assert.fail('unexpected move');
  f.watcher.beginExperiment(option,o);pull(o,'wheel',11);
  await f.poll(o);f.watcher.experiment.witnessedAt-=2100;
  await f.poll(o);await f.poll(o);
  assert.deepEqual(f.speech,['내 쪽은 아직 길이 막혀 있어. 네 쪽은 어때?']);
  f.watcher.beginExperiment(option,o);f.cooperation.revocation=1;
  await f.poll(o);assert.equal(f.watcher.experiment,null);
});

function observation(open, route=true, scope='A', epoch=0) {
  return {map_instance_id:'game',observation_revision:3,execution_idle:true,agent_context:{active_scope_ids:[scope],respawn_epoch:epoch},
    known_objects:[{id:'gate',visibility:'visible',state:{kind:'door','property.bDoorOpen':String(open==='requested'?false:open),
      passage_walkable:route, 'component.property.bOpenRequested':open===true||open==='requested'}}],
    available_actions:route?[{action:'move_to',target_id:'gate'}]:[]};
}

test('observed device transitions speak without input, including simultaneous bridges and actual lift direction',async t=>{
  const o=frame(false);
  const obj=(id,kind,field,value)=>({id,visibility:'visible',position:[0,0,60],state:{kind,[field]:value}});
  const hazard=obj('wheel','hazard','property.bHazardRunning','True');
  const bridges=['span1','span2'].map(id=>obj(id,'bridge','property.bEffectActive',false));
  const lift=obj('deck','platform','property.bMoving',false);
  o.known_objects.push(hazard,...bridges,lift);
  const f=await fixture(t,o);
  hazard.state['property.bHazardRunning']='False';
  f.d.inputs.set('mic',{});await f.poll(o);assert.deepEqual(f.speech,[]);
  f.d.inputs.clear();await f.poll(o);await f.poll(o);
  for(const b of bridges)b.state['property.bEffectActive']=true;
  await f.poll(o);
  lift.position=[0,0,40];lift.state['property.bMoving']=true;
  await f.poll(o);
  assert.deepEqual(f.speech,['위험물이 멈췄어!','다리가 생겼어!','발판이 내려가고 있어!']);
  hazard.visibility='remembered';hazard.state['property.bHazardRunning']='True';await f.poll(o);
  hazard.visibility='visible';await f.poll(o);
  o.agent_context.respawn_epoch++;lift.state['property.bMoving']=false;await f.poll(o);
  assert.equal(f.speech.length,3);assert.deepEqual(f.moves,[]);
});

test('one independent model choice can coordinate a later player lever without dispatching a second action',async t=>{
  const o=explorationScene();
  const mine=o.known_objects.find(x=>x.id==='landing');
  mine.state.approach_route='walkable';o.available_actions.push({action:'interact',target_id:mine.id});
  const f=await fixture(t,o), coop=f.cooperation;
  const options=independentOptions(o);
  const op=cooperationOpportunity(o);
  let after='wheel';
  const model=new ChatActionModel({url:'http://localhost:9991',model:'fixture',fetchImpl:async(_url,r)=>{
    const schema=JSON.parse(r.body).response_format.json_schema.schema;
    assert.deepEqual(schema.properties.after_player.enum,[null,'wheel']);
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({choice:'0',after_player:after})}}]}));
  }});
  const c=f.d.coordinator;
  c.actionModel=model;c.config={modelTimeoutMs:1000};c.bounded=(_kind,fn)=>fn();
  coop.observe=async()=>o;coop.memory={};coop.input=()=>({ledger:{},dialogue:[]});
  const calls=[];coop.startObservedAction=(_obs,id,_kind,_goal,action,partner)=>calls.push([id,action,partner]);
  await f.watcher.decideOwnTurn(o,options,'key',op);
  assert.deepEqual(calls,[['landing','interact','wheel']]);
  after='offscreen';await assert.rejects(model.chooseIndependentAction({options,cooperation:op},{}),/invalid_schema/);
});
function frame(open,route=true,scope='A',epoch=0) {
  const o=observation(open,route,scope,epoch);
  o.known_objects[0].state['property.bDoorOpen']=open===true?'True':'False';
  return o;
}
async function fixture(t, first=frame(false)) {
  let current=first,allowed=true;const speech=[],moves=[];
  const cooperation={canStartPassage:()=>allowed,startPassage:(o,id)=>{moves.push(id);return true;}};
  const d={generation:1,inputs:new Map(),coordinator:{observe:async()=>current,cooperation},
    deliver:async(key,compose,valid)=>{if(valid&&!valid())return false;speech.push((await compose()).text);return true;},diagnose(){}};
  const watcher=new Test1016Passage(d);
  clearInterval(watcher.timer);t.after(()=>watcher.close());
  await new Promise(setImmediate);
  return {d,watcher,speech,moves,cooperation,allow:v=>{allowed=v;},
    poll:async o=>{current=o;await watcher.poll();await new Promise(setImmediate);}};
}
test('one witnessed opening leads to one invitation then a fresh walkable gate crossing',async t=>{
  const f=await fixture(t);
  await f.poll(frame('requested'));await f.poll(frame(true,false));assert.equal(f.speech.length,0);
  await f.poll(frame(true));assert.equal(f.speech.length,1);assert.equal(f.moves.length,0);
  await f.poll(frame(true));await f.poll(frame(true));assert.deepEqual(f.moves,['gate']);
  const second = open => {
    const o = frame(open,true,'B');
    o.known_objects[0].id = o.available_actions[0].target_id = 'next-door';
    return o;
  };
  await f.poll(second(false));await f.poll(second(true));await f.poll(second(true));
  assert.deepEqual(f.moves,['gate','next-door']);
  assert.deepEqual(f.speech,['문 열렸네. 다음 구역으로 가자!','여기도 열렸어. 같이 넘어가자!']);
});

test('a stalled invitation does not block a fresh crossing or dispatch it twice',async t=>{
  const f=await fixture(t);let finish;
  f.d.deliver=()=>new Promise(r=>{finish=r;});
  await f.poll(frame(true));f.d.output={};
  assert.deepEqual(f.moves,[]);
  await f.poll(frame(true));
  assert.deepEqual(f.moves,['gate']);
  finish(false);await f.poll(frame(true));assert.deepEqual(f.moves,['gate']);
});

test('an existing reply keeps the voice channel; a route read spanning a microphone turn cannot dispatch',async t=>{
  const f=await fixture(t);
  f.d.output={};
  await f.poll(frame(true));
  const read=Promise.withResolvers();
  f.cooperation.observe=()=>read.promise;
  const polling=f.watcher.poll();
  f.watcher.holdForSpeech(++f.d.generation);
  f.watcher.resumePendingCrossing();
  read.resolve(frame(true));await polling;
  assert.deepEqual(f.moves,[]);
  delete f.cooperation.observe;
  await f.poll(frame(true));await f.poll(frame(true));
  assert.deepEqual(f.moves,['gate']);assert.deepEqual(f.speech,[]);
});

test('a witnessed exchange gets one spontaneous reaction and yields to an active microphone',async t=>{
  const f=await fixture(t);
  f.cooperation.exchangeNotice={scope:f.watcher.scope,at:performance.now()};
  f.d.inputs.set('speech',{});await f.poll(frame(false));assert.deepEqual(f.speech,[]);
  f.d.inputs.clear();await f.poll(frame(false));await f.poll(frame(false));
  assert.deepEqual(f.speech,['어, 우리 자리 바뀌었어!']);assert.deepEqual(f.moves,[]);
});
test('open at startup, scope changes, respawn and closing before dispatch do not start travel',async t=>{
  const f=await fixture(t,frame(true));await f.poll(frame(true));await f.poll(frame(false));await f.poll(frame(true,true,'B'));
  await f.poll(frame(false,true,'B'));await f.poll(frame(true,true,'B',1));assert.equal(f.speech.length,0);
  await f.poll(frame(false));await f.poll(frame(true));await f.poll(frame(false));assert.equal(f.moves.length,0);
});
test('a player turn supersedes an invitation, and only confirmed read-only information can resume it',async t=>{
  const f=await fixture(t);await f.poll(frame(true));f.watcher.holdForSpeech(++f.d.generation);await f.poll(frame(true));
  assert.equal(f.moves.length,0);f.watcher.pending.expires=performance.now()-1;
  f.cooperation.busy=true;await f.poll(frame(true));assert.equal(f.moves.length,0);
  f.cooperation.busy=false;f.watcher.resumeAfterInformation();await f.poll(frame(true));assert.equal(f.moves.length,1);
  await f.poll(frame(false));await f.poll(frame(true));f.watcher.holdForSpeech(++f.d.generation);
  f.cooperation.mapTravelPaused=true;await f.poll(frame(true));f.cooperation.mapTravelPaused=false;await f.poll(frame(true));assert.equal(f.moves.length,1);
});
test('an observed opening survives slow admission and overlapping volumes, but cannot cross after leaving its room',async t=>{
  for(const leave of [false,true]){
    const o=frame(false);o.known_objects[0].state.last_seen_scope='A';
    const f=await fixture(t,o);const open=structuredClone(o);open.known_objects[0].state['property.bDoorOpen']=true;
    f.allow(false);await f.poll(open);
    f.watcher.pending.expires=performance.now()-1;
    f.cooperation.busy=true;await f.poll(open);
    const next=structuredClone(open);
    next.agent_context.active_scope_ids=leave?['B']:['A','B'];
    f.cooperation.busy=false;f.allow(true);
    await f.poll(next);await f.poll(next);await f.poll(next);
    assert.deepEqual(f.moves,leave?[]:['gate']);
  }
});
test('a held operation never yields to map travel and a missing engine affordance cannot authorize it',async t=>{
  const f=await fixture(t);f.allow(false);await f.poll(frame(true));await f.poll(frame(true));assert.equal(f.speech.length,0);
  f.allow(true);const o=frame(true);o.available_actions=[];await f.poll(o);assert.equal(f.moves.length,0);assert.equal(f.speech.length,0);
});
test('only current visible work enters an initiative, with separate AI and player roles',()=>{
 const o=frame(false);
 const lever=(id,owner,visibility='visible',active=false)=>({id,visibility,state:{kind:'lever',device_active:active,interaction_actor:owner}});
 o.known_objects.push(lever('mine','ai'),lever('theirs','player'),lever('far','ai'),lever('old','player','remembered'),lever('done','player','visible',true));
 o.available_actions.push({target_id:'mine',action:'interact'});
 const first=cooperationOpportunity(o);
 assert.deepEqual(first.ai,['mine']);assert.deepEqual(first.player,['theirs']);
 o.observation_revision++;o.known_objects.reverse();
 assert.equal(cooperationOpportunity(o).key,first.key);
 o.available_actions=[];assert.deepEqual(cooperationOpportunity(o).ai,[]);
});

test('the idle watcher takes the first turn once, yields to input, and notices changed work',async t=>{
 const f=await fixture(t);const offers=[];
 f.d.converse=(purpose,opportunity,current)=>{assert.equal(purpose,'initiative');offers.push({opportunity,current});};
 const o=frame(false);
 o.known_objects.push({id:'theirs',visibility:'visible',state:{kind:'lever',device_active:false,interaction_actor:'player'}});
 await f.poll(o);f.watcher.changedAt=-3000;
 f.d.inputs.set('voice',null);await f.poll(o);assert.equal(offers.length,0);
 f.d.inputs.clear();await f.poll(o);assert.equal(offers.length,1);
 f.watcher.nextInitiativeAt=0;await f.poll(o);assert.equal(offers.length,1);
 o.known_objects[1].state.device_active=true;await f.poll(o);assert.equal(offers[0].current(),false);
 o.known_objects.push({id:'new',visibility:'visible',state:{kind:'lever',device_active:false,interaction_actor:'ai'}});
 o.available_actions.push({action:'interact',target_id:'new'});await f.poll(o);f.watcher.changedAt=-3000;
 f.cooperation.voiceContinuation={};await f.poll(o);assert.equal(offers.length,1);
 f.cooperation.voiceContinuation=null;await f.poll(o);assert.deepEqual(offers[1].opportunity.ai,['new']);
 assert.deepEqual(f.moves,[]);
});

test('an interruption before the first audio does not consume the opportunity',async t=>{
 const f=await fixture(t);
 let finish, attempts=0;
 f.d.converse=()=>{attempts++;return new Promise(resolve=>{finish=resolve;});};
 const o=frame(false);
 o.known_objects.push({id:'ledge',visibility:'visible',state:{kind:'lever',device_active:false,interaction_actor:'ai',approach_route:'blocked'}});
 await f.poll(o);f.watcher.changedAt=-3000;await f.poll(o);
 assert.deepEqual(cooperationOpportunity(o).blocked,['ledge']);
 f.d.generation++;finish(false);await new Promise(setImmediate);
 f.watcher.nextInitiativeAt=0;await f.poll(o);
 assert.equal(attempts,2);finish(true);
});

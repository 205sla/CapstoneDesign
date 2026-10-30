import test from 'node:test';
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {attachExploration,explorationRuntime} from '../src/exploration/adapter.mjs';
import {CoordinatorRuntime} from '../src/coordinator/runtime.mjs';
import {publicObjects,validatePlan,ExplorationReasoner,compareConditions} from '../src/exploration/reasoning.mjs';
import {createExplorationServer} from '../src/exploration/server.mjs';

{
const delay=()=>new Promise(r=>setTimeout(r,10));
function setup({allow=true,model}={}) {
  const world=new MockWorld();let revision=1,color='brown',active=false;
  world.getObservation=async context=>{
    const obs=mockObservation(context,{revision});obs.map_id='puzzle_lab';
    obs.known_objects=[{id:'lever',label:'Lever',kind:'interactable',position:[0,0,0],visibility:'visible',state:{kind:'lever',color,interaction_actor:'both',device_active:active}}];
    obs.available_actions=[{candidate_id:'probe',action:'interact',target_id:'lever',arguments:{},guard_token:'g',depends_on:['lever']}];return obs;
  };
  const inputs=[];
  const actionModel={decide:async input=>{
    inputs.push(input);if(model)return model(input);
    const identity=Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));
    const candidate=input.observation.available_actions[0];return {...identity,kind:'action',candidate_id:candidate.candidate_id,action:{action:candidate.action,target_id:candidate.target_id,arguments:{}}};
  }};
  const c=new Coordinator({context:{session_id:'s',map_instance_id:'m',observer_id:'a'},observationProvider:world,actionExecutor:world,actionModel,config:coordinatorConfig({})});
  const events=[];
  const policy={version:1,policy_id:'test',allow:[{kinds:['lever'],colors:['brown'],target_ids:[],intents:allow?['observe','activate_once']:['observe']}],deny:[],budget:{max_steps:2,max_ms:30000,max_probes_per_target:1}};
  const reasoner={plan:async context=>{
    const decision=await actionModel.decide({request_phase:'selection',observation:{available_actions:context.candidates}});
    return {kind:decision.kind==='ask'?'ask':'experiment',candidate_id:decision.candidate_id??null,blocker_id:null,
      hypothesis:'장치의 효과를 시험한다.',expected_change:'관측 가능한 상태 변화',reason:'현재 관측을 확인한다.',evidence_ids:[],question:decision.question??null};
  }};
  const controller=attachExploration(c,{policy,reasoner,settleMs:0,onEvent:e=>events.push(e),intervalMs:60000});
  return {c,controller,world,events,inputs,reasoner,change(){revision++;active=true;},red(){color='red';revision++;},close(){controller.close();c.close();world.close();}};
}
test('player cancel pauses automatic exploration and uses existing engine cancellation',async()=>{
  const s=setup();try{s.controller.start();await delay();s.c.cancel();assert.equal(s.controller.enabled,false);await delay();assert.equal(s.world.cancellations.length,1);}finally{s.controller.close();s.close();}
});
test('unclassified recovered speech does not cancel an owned exploration movement',async()=>{
  const s=setup({model:async input=>{
    const identity=Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));
    return input.request_phase==='admission'?{...identity,kind:'ask',question:'말씀을 다시 알려 주세요.'}:
      {...identity,kind:'action',candidate_id:'probe',action:{action:'interact',target_id:'lever',arguments:{}}};
  }});
  try {
    s.controller.start();await delay();assert.equal(s.world.executions.length,1);
    s.world.report('running','moving');
    s.c.submit({command_id:'recovered-fragment',text:'agent\":\"<',source:'voice_recovered'});
    await delay();assert.equal(s.c.admission.state,'asking');
    assert.equal(s.world.cancellations.length,0);assert.equal(s.c.operation.status,'running');
    assert.equal(s.controller.enabled,false);
    s.change();s.world.report('completed',null,{confirmed:true,detail:'completed despite unrelated speech',interaction_applied:true,arrived:true});
    await s.controller.tick();assert.equal(s.controller.episodes[0].status,'completed');
  }finally{s.controller.close();s.close();}
});
test('preflight color change blocks a model decision after it returns',async()=>{
  let release;const pending=new Promise(r=>release=r);
  const s=setup({model:async input=>{await pending;const identity=Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));return {...identity,kind:'action',candidate_id:'probe',action:{action:'interact',target_id:'lever',arguments:{}}};}});
  try{s.controller.start();await delay();s.red();release();await delay();assert.equal(s.world.executions.length,0);}finally{s.controller.close();s.close();}
});
test('user request during model inference withdraws exploration, late decision cannot execute',async()=>{
  let release;const pending=new Promise(r=>release=r);const s=setup({model:async input=>{await pending;const identity=Object.fromEntries(['schema_version','session_id','map_instance_id','request_id','task_id','task_epoch','observation_revision'].map(k=>[k,input[k]]));return {...identity,kind:'ask',question:'확인해 주세요'};}});
  try{s.controller.start();await delay();s.c.submit({command_id:'human',text:'잠깐 상태 알려줘'});assert.equal(s.controller.enabled,false);release();await delay();assert.equal(s.world.executions.length,0);}finally{s.controller.close();s.close();}
});
test('separate controls deliver inquiry context through the existing Live adapter',async()=>{
  const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock'}});
  const policy={version:1,policy_id:'dialogue',allow:[{kinds:['plate'],colors:[],target_ids:[],intents:['observe']}],deny:[],budget:{max_steps:1,max_ms:30000,max_probes_per_target:1}};
  const exploration=explorationRuntime(runtime,policy,{reasoner:{plan:async()=>({kind:'ask',candidate_id:null,blocker_id:null,
    hypothesis:'발판을 함께 확인할 필요가 있다.',expected_change:'관측 범위 확인',reason:'실행 가능한 후보 없음',evidence_ids:[],question:'어느 방향으로 진행할까요?'})}});
  const sent=[];
  try {
    runtime.createDialogue({send:event=>sent.push(event)});
    exploration.control('start');await delay();
    assert.ok(sent.some(e=>e.type==='session.commentary.append'&&e.content.includes('탐색 가설')));
    assert.equal(exploration.controller.enabled,false);
    assert.equal(runtime.world.executions.length,0);
  }finally{exploration.close();runtime.close();}
});

test('ordinary request retains candidates, initial scene and human memory; detach restores methods',async()=>{
  const s=setup({allow:false});
  try {
    const scene={getInitialScene:async()=>({})};
    // The original provider descriptor is restored when the adapter is removed.
    s.controller.close();s.c.initialSceneProvider=scene;
    const originalSubmit=s.c.submit,originalObserve=s.c.observe,originalAdd=s.c.memory.add;
    s.controller=attachExploration(s.c,{reasoner:s.reasoner,policy:{version:1,policy_id:'none',allow:[{kinds:['lever'],colors:[],target_ids:[],intents:['observe']}],deny:[],budget:{max_steps:1,max_ms:30000,max_probes_per_target:1}}});
    assert.equal(s.c.initialSceneProvider,scene);
    s.c.initialSceneProvider.getInitialScene=async()=>{throw new Error('ordinary_scene_path_preserved');};
    s.c.submit({command_id:'human-normal',text:'레버를 사용해 줘'});await delay();
    assert.equal(s.c.task.stage,'initial_scene');
    assert.equal(s.c.memory.utterances[0].text,'레버를 사용해 줘');
    assert.equal((await s.c.observe(new AbortController().signal)).available_actions.length,1);
    s.controller.close();
    assert.equal(s.c.submit,originalSubmit);assert.equal(s.c.observe,originalObserve);assert.equal(s.c.memory.add,originalAdd);
    assert.equal(s.c.initialSceneProvider,scene);
  }finally{s.controller.close();s.close();}
});

test('exploration never requests the whole-level initial scene',async()=>{
  const s=setup();
  try {
    s.controller.close();let calls=0;
    s.c.initialSceneProvider={getInitialScene:async()=>{calls++;throw new Error('hidden_scene');}};
    s.controller=attachExploration(s.c,{reasoner:s.reasoner,policy:{version:1,policy_id:'probe',allow:[{kinds:['lever'],colors:[],target_ids:[],intents:['activate_once']}],deny:[],budget:{max_steps:1,max_ms:30000,max_probes_per_target:1}}});
    s.controller.start();await delay();assert.equal(calls,0);assert.equal(s.world.executions.length,1);
  }finally{s.controller.close();s.close();}
});
}

{
const delay=()=>new Promise(r=>setTimeout(r,15));
const policy={version:1,policy_id:'inquiry-test',allow:[{kinds:['lever','door'],colors:[],target_ids:[],intents:['observe','activate_once','approach']}],deny:[],budget:{max_steps:6,max_ms:30000,max_probes_per_target:3}};
const plan=(candidate='use-a',evidence=[])=>({kind:'experiment',candidate_id:candidate,blocker_id:'door',hypothesis:'이 장치가 문에 영향을 줄 수 있다.',expected_change:'문이 열리는지 관측한다.',reason:'이전 결과와 비교할 실험이다.',evidence_ids:evidence,question:null});
function setup(choose){
  const world=new MockWorld();let revision=1,open=false,session='session-1';const contexts=[];
  world.getObservation=async context=>({...mockObservation(context,{revision}),map_id:'puzzle_lab',
    known_objects:['a','b','door'].map((id,i)=>({id,label:`SECRET_SOLUTION_${id}`,kind:'interactable',position:[i,0,0],visibility:'visible',
      state:{kind:id==='door'?'door':'lever',color:'yellow',interaction_actor:'ai',...(id==='door'?{door_open:open}:{device_active:false}),bIsSatisfied:true}})),
    agent_context:{agent_id:'a',observation_session:session,active_scope_ids:[],experience_sequence:0,entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0,recent_experiences:[]},
    available_actions:['a','b'].map(id=>({candidate_id:`use-${id}`,action:'interact',target_id:id,arguments:{},guard_token:`g${id}`,depends_on:[id]}))});
  const c=new Coordinator({context:{session_id:'s',map_instance_id:'m',observer_id:'a'},observationProvider:world,actionExecutor:world,
    actionModel:{decide:async()=>{throw new Error('ordinary model should not handle exploration');}},config:coordinatorConfig({})});
  const controller=attachExploration(c,{policy,settleMs:0,intervalMs:60000,
    reasoner:{plan:async context=>{contexts.push(context);return choose(context);}}});
  return {c,world,controller,contexts,change(){open=true;revision++;},fresh(){revision++;},reset(){session='session-2';revision++;},
    finish(){world.report('completed',null,{confirmed:true,detail:'test world interaction',arrived:true,interaction_applied:true});},
    close(){controller.close();c.close();world.close();}};
}

test('second experiment can use a no-change result and a different same-color device',async()=>{
  const s=setup(context=>context.experiments.length?plan('use-b',['experiment-1']):plan());
  try{
    s.controller.start('닫힌 문을 열 방법을 찾아라');await delay();assert.equal(s.controller.lastEvent?.type==='exploration.error',false,JSON.stringify(s.controller.snapshot()));assert.equal(s.world.executions[0].action.target_id,'a');
    s.fresh();s.finish();await s.controller.tick();assert.deepEqual(s.controller.episodes[0].changes,[]);
    await s.controller.tick();await delay();assert.equal(s.world.executions[1].action.target_id,'b');
    assert.equal(s.contexts[1].experiments[0].causality,'not_established');
    assert.equal(s.contexts[1].objects.filter(o=>o.kind==='lever').length,2);
    assert.equal(JSON.stringify(s.contexts).includes('SECRET_SOLUTION'),false);
    s.change();s.finish();await s.controller.tick();
    assert.equal(s.controller.episodes[1].changes[0].fields.door_open.after,true);
    assert.equal(s.controller.episodes[1].causality,'not_established');
    assert.equal(s.c.memory.utterances.length,0);
  }finally{s.close();}
});

test('unknown evidence or a fabricated blocker never reaches the engine',async()=>{
  for(const bad of [{...plan(),blocker_id:'hidden-door'},plan('use-a',['previous-session-evidence'])]){
    const s=setup(()=>bad);try{s.controller.start();await delay();assert.equal(s.world.executions.length,0);assert.equal(s.c.task.state,'failed');}finally{s.close();}
  }
});

test('observation session reset drops all learned relationships and pauses',async()=>{
  const s=setup(()=>plan());try{
    s.controller.start();await delay();s.fresh();s.finish();await s.controller.tick();assert.equal(s.controller.episodes.length,1);
    s.reset();await s.controller.tick();assert.equal(s.controller.episodes.length,0);assert.equal(s.controller.plans.length,0);assert.equal(s.controller.enabled,false);
  }finally{s.close();}
});

test('player-only change at preflight prevents the planned experiment',async()=>{
  let release;const promise=new Promise(r=>release=r);const s=setup(async()=>{await promise;return plan();});
  try{
    s.controller.start();await delay();const original=s.world.getObservation;
    s.world.getObservation=async(...args)=>{const obs=await original(...args);obs.known_objects[0].state.interaction_actor='player';return obs;};
    release();await delay();assert.equal(s.world.executions.length,0);
  }finally{s.close();}
});

test('cooperation request stops automatic probing instead of inventing a hold command',async()=>{
  const s=setup(()=>({...plan(),kind:'ask',candidate_id:null,question:'발판을 밟고 있어 줄 수 있나요?'}));
  try{s.controller.start();await delay();assert.equal(s.c.task.state,'asking');assert.equal(s.controller.enabled,false);assert.equal(s.world.executions.length,0);}finally{s.close();}
});

test('public observations exclude hidden conditions, solution labels and old engine memory',()=>{
  const objects=publicObjects({known_objects:[{id:'d',label:'lever-a-opens-this-door',visibility:'visible',state:{kind:'door','component.Door.property.bDoorOpen':'True',bIsSatisfied:true,linked_lever:'a'}},{id:'old',visibility:'remembered',state:{kind:'door'}}]});
  assert.deepEqual(objects,[{id:'d',kind:'door',position:undefined,state:{kind:'door',door_open:true}}]);
  assert.throws(()=>validatePlan({...plan(),candidate_id:'not-a-candidate'},{objects:[{id:'door',kind:'door'}],experiments:[],candidates:[]}),/invalid_experiment_candidate/);
});

test('local model reply drains on interruption and is discarded',async()=>{
  const abort=new AbortController();let finished=false;
  const reasoner=new ExplorationReasoner({url:'http://127.0.0.1:1241/v1/chat/completions',model:'test',fetch:async()=>{
    abort.abort();await delay();finished=true;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(plan())}}]}));
  }});
  assert.equal(await reasoner.plan({objects:[],candidates:[],experiments:[]},{signal:abort.signal}),null);assert.equal(finished,true);
});

test('condition comparison reports changed plate and missing object without inventing a causal rule',()=>{
  const comparison=compareConditions({objects:[{id:'plate',state:{pressed:true}}],experiments:[{id:'e1',action:{action:'interact',target_id:'a'},changes:[],before:[{id:'plate',state:{pressed:false}},{id:'door',state:{door_open:false}}]}]})[0];
  assert.deepEqual(comparison.current_vs_experiment_before,[{object_id:'plate',field:'pressed',experiment_before:false,current:true}]);
  assert.deepEqual(comparison.unobserved_now,['door']);
  assert.equal('recommended_action' in comparison,false);
});

}

{
const policy={version:1,policy_id:'http-test',allow:[{kinds:['lever'],colors:[],target_ids:[],intents:['observe']}],deny:[],budget:{max_steps:1,max_ms:30000,max_probes_per_target:1}};
test('isolated HTTP control leaves shared routes and runtime shape unchanged',async()=>{
  const demo=createExplorationServer({port:0,controlPort:0,env:{COORDINATOR_MODE:'mock'},policy,actionModel:{url:'http://127.0.0.1:1241/v1/chat/completions',model:'offline-fixture',fetch:async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({kind:'ask',candidate_id:null,blocker_id:null,hypothesis:'추가 관측 필요',expected_change:'관측 범위 확인',reason:'실행할 후보 없음',evidence_ids:[],question:'어디로 갈까요?'})}}]}))}});
  try {
    const port=await demo.listen(),origin=`http://127.0.0.1:${demo.controlServer.address().port}`;
    assert.equal(typeof demo.game.controlExploration,'undefined');
    assert.equal('exploration' in demo.game.snapshot(),false);
    const shared=await fetch(`http://127.0.0.1:${port}/api/game/exploration`,{method:'POST',headers:{Origin:`http://127.0.0.1:${port}`,'Content-Type':'application/json'},body:'{"action":"start"}'});
    assert.equal(shared.status,404);
    const post=(action,originHeader=origin)=>fetch(`${origin}/api/game/exploration`,{method:'POST',headers:{Origin:originHeader,'Content-Type':'application/json'},body:JSON.stringify({action})});
    assert.equal((await post('start','https://other.example')).status,403);
    assert.equal(demo.exploration.controller,null);
    assert.equal((await (await post('start')).json()).enabled,true);
    assert.equal((await (await post('stop')).json()).enabled,false);
    assert.equal((await fetch(`${origin}/api/game/exploration`)).status,200);
    const old=demo.exploration.controller;
    demo.game.restart();
    await post('status');assert.equal(old.closed,true);assert.notEqual(demo.exploration.controller,old);
  }finally{await demo.close();}
});
}

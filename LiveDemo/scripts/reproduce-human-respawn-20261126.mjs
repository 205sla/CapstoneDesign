// Offline diagnostic reproduction, not a fix or a model accuracy test.
import assert from 'node:assert/strict';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function run(changeEpoch,refreshBeforeRequest){
  const context={session_id:'diagnostic',map_instance_id:'fixture',observer_id:'agent'},world=new MockWorld();
  let epoch=1,calls=0;
  const observationProvider={subscribe:()=>()=>{},getObservation:async()=>{
    const o=mockObservation(context);
    o.agent_context={agent_id:'agent',observation_session:'fixture',active_scope_ids:['room'],respawn_epoch:epoch,
      experience_sequence:0,entity_samples_omitted:0,omitted_remembered_objects:0,omitted_experiences:0,
      recent_experiences:[],related_episodes:[]};
    return o;
  }};
  const actionModel={cooperate:async input=>{calls++;return {intent:'keep',basis:'information',proposal_id:null,plan:null,
    evidence_ids:input.user_turns.map(t=>t.utterance_id),question:'',next_step:null,release:false};}};
  const c=new Coordinator({context,observationProvider,actionExecutor:world,actionModel,config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'})});
  try{
    await c.cooperation.observe();
    if(changeEpoch)epoch++;
    // Both changes happen BEFORE the new instruction. A current initial fence
    // distinguishes a stale physical plan from a new request at the new position.
    if(refreshBeforeRequest)await c.cooperation.observe();
    c.submit({command_id:'new-request',text:'지금 여기서 도와줘'});
    for(let i=0;i<100;i++){await pause(10);if(!c.cooperation.busy)break;}
    return {changeEpoch,refreshBeforeRequest,model_calls:calls,state:c.admission?.state,reason:c.admission?.reason??null};
  }finally{c.close();}
}
const results=[await run(false,false),await run(true,false),await run(true,true)];
assert.equal(results[0].model_calls,1);
assert.equal(results[1].model_calls,0);
assert.equal(results[1].state,'cancelled');
assert.equal(results[2].model_calls,1);
console.log(JSON.stringify({diagnostic:'existing code drops a post-relocation request when the last cooperative observation is stale',results},null,2));

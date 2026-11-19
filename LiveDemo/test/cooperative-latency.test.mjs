import test from 'node:test';
import assert from 'node:assert/strict';
import {cooperativeDecision} from '../src/coordinator/cooperative-model.mjs';
import {Coordinator} from '../src/coordinator/coordinator.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {MockWorld,mockObservation} from '../src/coordinator/mock.mjs';
import {GameDialogueAdapter} from '../src/coordinator/dialogue-adapter.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f){for(let n=0;n<500;n++){if(f())return;await pause(5);}assert.fail('latency test deadline');}
const keep={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};
const step={key:'s1',actor:'ai',action:'move_to',target_id:'fixture_exit',activation:'immediate',after:[],when:[],until:[],desired_active:null};
const requested=i=>({...keep,intent:'request',basis:'direct',plan:{goal:'Approach courtyard exit',steps:[step]},evidence_ids:[i.user_turns[0].utterance_id],next_step:'s1'});
function setup(t,decide){
 const context={session_id:'latency',map_instance_id:'courtyard',observer_id:'partner'},world=new MockWorld(),inputs=[],events=[];
 world.getObservation=async()=>{const o=mockObservation(context);o.available_actions[1].target_id='fixture_exit';o.available_actions[1].depends_on=['fixture_exit'];return o;};
 const c=new Coordinator({context,observationProvider:{getObservation:world.getObservation,subscribe:()=>()=>{}},actionExecutor:world,
  actionModel:{cooperate:async(i,o)=>{inputs.push(i);return decide(i,o);}},config:coordinatorConfig({COORD_COOPERATIVE_PLAY:'1'}),onDiagnostic:(event,data)=>events.push({event,data})});
 t.after(()=>c.close());return {c,world,inputs,events};
}
const flags={action_unchanged:true,target_unchanged:true,timing_unchanged:true,constraints_unchanged:true};
function input(){const u={utterance_id:'u0',speaker:'user',text:'Approach the courtyard exit.'},n={utterance_id:'u1',speaker:'user',text:'Yes, approach that exit.'};
 return {trigger:'user',question_tracking:true,reference_tracking:true,ledger:{},dialogue:[u,n],user_turns:[u,n],assistant_turns:[],invalidated:[],recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
  pending_request:{reusable:true,turn_ids:['u0'],source_turns:[u],plan:{goal:u.text,steps:[step]}},
  observation:{objects:[{id:'fixture_exit',label:'Courtyard exit',kind:'waypoint',state:{color:'teal'},position:[0,0,0]}],affordances:[]}};}
function modelFixture(responses){const calls=[];return {calls,model:{model:'fixture',backend:'local',reasoningEffort:null,diagnose:()=>{},timeoutMs:1000,
 fetch:async(_url,opts)=>{calls.push(JSON.parse(opts.body));const r=responses.shift();if(r instanceof Error)throw r;
 return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(r)}}]}),{status:200});},url:'http://127.0.0.1:1/v1/chat/completions'}};}
for(const relation of ['preserve_information','restated_instruction'])test(`small comparison ${relation} consumes newer turns only; no plan call`,async()=>{
 const {target_unchanged,...unchanged}=flags;
 const f=modelFixture([{relation,...unchanged,referred_target_id:relation==='preserve_information'?null:'fixture_exit'}]),a=await cooperativeDecision(f.model,input());
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].response_format.json_schema.name,'cooperative_followup');
 assert.deepEqual(JSON.parse(f.calls[0].messages[1].content).newer_user_turns.map(t=>t.utterance_id),['u1']);
 assert.equal(JSON.parse(f.calls[0].messages[1].content).public_targets[0].color,'teal');
 assert.deepEqual(a.evidence_ids,['u1']);assert.equal(a.pending_disposition,'retain');assert.equal(a.plan,null);
});
for(const mode of ['different_target','timeout','uncertain'])test(`comparison ${mode} falls back without authorizing the old plan`,async()=>{
 const frame={intent:'cancel',basis:'direct',timing:'none',meaning:'Cancel the request',question:'',evidence_ids:['u1'],next_step:null,candidate_ids:[],resolved_target_ids:[],pending_disposition:'withdraw'};
 const i=input();
 i.observation.objects.push({...i.observation.objects[0],id:'other',label:'Second exit'});
 const {target_unchanged,...unchanged}=flags;
 const r=mode==='timeout'?Error('transport timeout'):{relation:mode==='uncertain'?'reassess':'restated_instruction',...unchanged,referred_target_id:mode==='uncertain'?null:'other'};
 const f=modelFixture([r,frame]);if(mode==='timeout')f.model.isolatedStatelessRequests=true;
 const a=await cooperativeDecision(f.model,i);
 assert.equal(f.calls.length,2);assert.equal(a.intent,'cancel');assert.equal(a.pending_disposition,'withdraw');assert.equal(a.plan,null);
});
test('a same-ID restatement cannot override a changed timing or actor constraint',async()=>{
 for (const key of ['timing_unchanged','constraints_unchanged','action_unchanged']) {
  const {target_unchanged,...unchanged}=flags;
  const compare={relation:'restated_instruction',...unchanged,[key]:false,referred_target_id:'fixture_exit'};
  const f=modelFixture([compare]);
  const a=await cooperativeDecision(f.model,input(),{beforePlan:async()=>false});
  assert.equal(a,null);assert.equal(f.calls.length,1);
 }
});
test('conditional plans retain their full-plan comparison contract',async()=>{
 const i=input();i.pending_request.plan.steps=[{...step,activation:'user_signal'}];
 const f=modelFixture([{relation:'preserve_reaffirmation',...flags}]);
 const a=await cooperativeDecision(f.model,i);
 assert.equal(a.pending_disposition,'retain');
 assert.ok(f.calls[0].response_format.json_schema.schema.properties.target_unchanged);
});
test('an unreconciled remote comparison cannot start another model request',async()=>{
 const e=Object.assign(Error('unknown remote'),{remoteWorkUnconfirmed:true}),f=modelFixture([e]);
 await assert.rejects(()=>cooperativeDecision(f.model,input()),e=>e.code==='model_transport_unconfirmed');assert.equal(f.calls.length,1);
});
test('a third user turn during comparison is not consumed as part of its result',async t=>{
 let initial,comparison;const f=setup(t,(i)=>!initial?new Promise(r=>initial=()=>r(requested(i))):!comparison?new Promise(r=>comparison=()=>r({...keep,evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'retain'})):
  {...keep,intent:'cancel',basis:'direct',evidence_ids:[i.user_turns.at(-1).utterance_id],pending_disposition:'withdraw'});
 f.c.submit({command_id:'first',text:'Approach exit'});await until(()=>initial);
 f.c.submit({command_id:'repeat',text:'Yes, that exit'});initial();await until(()=>comparison);
 assert.equal(f.inputs[1].pending_request.reusable,true);
 f.c.submit({command_id:'cancel',text:'Actually stop'});comparison();await until(()=>!f.c.cooperation.busy&&f.c.cooperation.users.length===0);
 assert.equal(f.world.executions.length,0);assert.ok(f.inputs.at(-1).user_turns.some(t=>t.text==='Actually stop'));
});
for(const ignoresAbort of [false,true])test(`assistant preemption waits for actual settlement and ignores late authority (${ignoresAbort})`,async t=>{
 let started,finish,active=0,peak=0;
 const f=setup(t,async(i,{signal})=>{active++;peak=Math.max(peak,active);try{
  if(i.trigger!=='assistant')return requested(i);
  if(started)return {...keep,basis:'none'};
  started=true;return await new Promise((resolve,reject)=>{finish=()=>resolve({...keep,intent:'propose',basis:'none',plan:{goal:'late proposal',steps:[step]},evidence_ids:[i.assistant_turns[0].utterance_id]});
   if(!ignoresAbort)signal.addEventListener('abort',()=>reject(Object.assign(Error('yield'),{remoteWorkUnconfirmed:false})),{once:true});});
 }finally{active--;}});
 f.c.cooperation.assistant(f.c.memory.add({speaker:'assistant',text:'Shall I approach the courtyard exit?',status:'confirmed'}));f.c.cooperation.kick();await until(()=>started);
 f.c.submit({command_id:'user',text:'Approach exit'});
 if(ignoresAbort){await pause(30);assert.equal(f.inputs.length,1);assert.equal(f.c.modelUnsettled,true);finish();}
 await until(()=>f.world.executions.length===1);assert.equal(peak,1);assert.equal(f.c.cooperation.memory.proposal,null);
 assert.ok(f.events.some(e=>e.event==='cooperation.assistant_yielded'));
});
test('provisional target and its revocation reach dialogue without quoting the user',async t=>{
 let finish;const f=setup(t,i=>new Promise(r=>finish=()=>r(requested(i)))),sent=[];
 const d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:e=>sent.push(e)});t.after(()=>d.dispose());
 f.c.submit({command_id:'first',text:'Approach exit'});await until(()=>finish);f.c.holdVoiceInput('next');finish();await until(()=>f.c.cooperation.provisional);
 const p=sent.filter(e=>e.content?.startsWith('companion_request')).at(-1);
 assert.match(p.content,/provisional/); // target may be in a fragment for longer labels
 const fact=d.requestOutbox.get('first')?.fact??JSON.parse(d.requestFacts.get('first'));
 assert.equal(fact.targets[0].target,'fixture_exit');assert.equal(fact.targets[0].action,'move_to');
 const provisionalRevision=d.requestVersions.get('first');
 f.c.cooperation.dropProvisional('test_retired');assert.deepEqual(JSON.parse(d.requestFacts.get('first')).targets,[]);
 assert.ok(d.requestVersions.get('first')>provisionalRevision,'revocation supersedes any delayed provisional fact');
 assert.ok(sent.every(e=>!e.content.includes('"text":"Approach exit"')));
});
test('structured context overflow is rejected instead of silently truncated',t=>{
 const f=setup(t,()=>keep),sent=[];const d=new GameDialogueAdapter({coordinator:f.c,config:f.c.config,send:e=>sent.push(e)});t.after(()=>d.dispose());let accepted;
 d.append('session.thinking.append',null,'[game_spatial 1 complete]\n'+JSON.stringify({x:'x'.repeat(400)}),v=>accepted=v);
 assert.equal(accepted,false);assert.equal(sent.length,0);
});

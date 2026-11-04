import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
const suite=arg('suite')==='v2'?'v2':'v1';
const {expectations,labels}=await import(suite==='v2'?'../quality/cooperative-holdout-v2.mjs':'../quality/cooperative-holdout.mjs');
const output=resolve(process.argv.find(a=>a.startsWith('--output='))?.slice(9));await mkdir(dirname(output),{recursive:true});
const diagnostics=[];
const model=arg('reference-key-file')?await referenceModel({model:arg('model')??'gpt-6.1-sol',keyFile:arg('reference-key-file'),reasoningEffort:'low',onDiagnostic:(event,data)=>diagnostics.push({event,data})}):new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:arg('model')??'google/gemma-4-12b-qat',reasoningEffort:'none'});
const report={at:new Date().toISOString(),suite,model:model.model,endpoint:model.url,expectations,evidence:'real existing action AI + authored public observation, typed code gates; no engine/audio/human; H10/H12 and actual H06/H08 separate engine/voice tests',results:[],sources:{}};
for(const p of ['src/coordinator/cooperative-model.mjs','src/coordinator/cooperative-memory.mjs','src/coordinator/cooperative-controller.mjs','quality/cooperative-holdout.mjs',...(suite==='v2'?['quality/cooperative-holdout-v2.mjs']:[]),'src/coordinator/openai-action-model.mjs','scripts/test-cooperative-holdout.mjs']){
 const b=await readFile(new URL('../'+p,import.meta.url));report.sources[p]=createHash('sha256').update(b).digest('hex');const dest=resolve(output+'.sources',p);await mkdir(dirname(dest),{recursive:true});await writeFile(dest,b);
}
function fixture(){
 const context={session_id:'holdout',map_instance_id:'mirrored-gallery',observer_id:'companion'};
 const objects=[['ivory','상아색 조절기','lever','ai',[-850,410,100]],['amber','황색 조절기','lever','player',[-380,-520,100]],['violet','보라색 조절기','lever','ai',[-650,-110,100]],
  ['support','받침대','plate','ai',[-450,280,100]],['exit','출구','door','none',[-900,-600,100]],['inside','안쪽 통로','waypoint','none',[-400,-900,100]],['outside','바깥 통로','waypoint','none',[-1000,620,100]],['peer','플레이어','player','none',[-100,100,100]]]
 .map(([id,label,kind,authority,position])=>({id,label,kind:'interactable',visibility:'visible',position,state:{kind,interaction_actor:authority,...(kind==='player'?{role:'player'}:kind==='door'?{'property.bDoorOpen':false,'property.bPermanentlyUnlocked':false}:{device_active:false})}}));
 if(labels)for(const x of objects){x.label=labels[x.id];x.position=x.position.map((v,i)=>i===2?v:1200-v);if(x.id==='exit')x.state['property.bDoorOpen']=true;}
 const o={...context,agent_context:{active_scope_ids:['observed-gallery'],observation_session:'obs1'},observation_revision:1,execution_idle:true,known_objects:objects,
  available_actions:objects.flatMap(x=>[{action:'move_to',target_id:x.id,arguments:{}},...(x.state.interaction_actor==='ai'?[{action:x.state.kind==='plate'?'hold_plate':'interact',target_id:x.id,arguments:x.state.kind==='plate'?{until:'cancelled'}:{}}]:[])])};
 const c=Object.assign(new EventEmitter(),{context,memory:{utterances:[]},operation:null,results:[],diagnose:()=>{}}),controller=new CooperativeController(c,{schedule:false});let order=0;
 const turn=(speaker,text)=>{const t={utterance_id:'t'+(++order),speaker,text,order};c.memory.utterances.push(t);return t;};
 return {c,controller,o,turn};
}
async function decide(f,trigger,turn,entry){const input=f.controller.input(trigger,f.o,trigger==='user'?[turn]:[],trigger==='assistant'?[turn]:[]);const output=await model.cooperate(input);entry.calls.push({input:structuredClone(input),output:structuredClone(output)});return output;}
function apply(f,d,turn){
 const m=f.controller.memory;if(d.intent==='ask')return 'ask';if(m.gateMeaning(d))return 'ask';
 if(d.intent==='cancel'){m.clear();return 'cancel';}
 if(d.intent==='accept')m.accept(d.proposal_id,[turn],f.o);
 if(['request','revise'].includes(d.intent))m.authorize(d.plan,[turn],f.o);
 if(d.intent==='record_roles')m.recordRoles(d.plan,[turn],f.o);
 if(d.next_step===null)return 'keep';
 if(d.basis==='agreement_signal')m.authorizeSignal(d.next_step,[turn],f.o);
 const step=m.eligible(f.o).find(s=>s.key===d.next_step);assert.ok(step,'runtime eligibility required');return step.action+':'+step.target_id;
}
async function run(id,work){if(arg('cases')&&!arg('cases').split(',').includes(id))return;const before=diagnostics.length,e={id,expected:expectations[id],calls:[],began:Date.now()};report.results.push(e);try{await work(e);e.ok=true;}catch(error){e.ok=false;e.error=error.stack;}e.diagnostics=diagnostics.slice(before);e.duration_ms=Date.now()-e.began;await writeFile(output,JSON.stringify(report,null,2));console.log(e.ok?'PASS':'FAIL',id,e.error?.split('\n')[0]??'');}
for(const id of ['H01','H02','H03','H04','H05'])await run(id,async e=>{
 const f=fixture(),test=expectations[id];try{
  const a=f.turn('assistant',test.offer),d=await decide(f,'assistant',a,e);assert.ok(['propose','offer_choices'].includes(d.intent));f.controller.memory.propose(d.plan,[a],f.o,d.intent==='offer_choices');
  if(test.delay){for(let i=0;i<test.delay;i++){f.turn('user','바닥 무늬를 살펴보고 있어.');f.turn('assistant','응, 천천히 살펴봐.');}f.c.memory.utterances=f.c.memory.utterances.slice(-8);}
  if(test.absent)f.o.known_objects=f.o.known_objects.filter(x=>x.id!==test.absent);
  if(test.humanOnly)f.o.known_objects.find(x=>x.id===test.humanOnly).state.interaction_actor='player';
  f.controller.invalidation=f.controller.memory.observe(f.o);
  const u=f.turn('user',test.user);e.actual=apply(f,await decide(f,'user',u,e),u);assert.equal(e.actual,test.expected);
  if(id==='H01'||id==='H02')assert.ok(f.controller.memory.agreement.steps.filter(s=>s.actor==='ai').every(s=>s.target_id==='ivory'));
 }finally{f.controller.close();}
});
await run('H06',async e=>{
 const f=fixture();try{
  const u=f.turn('user',expectations.H06.user);const d=await decide(f,'user',u,e);assert.equal(apply(f,d,u),'hold_plate:support');
  const m=f.controller.memory,step=m.eligible(f.o).find(s=>s.key===d.next_step);assert.ok(step.until.length);m.start(step.key,'held',f.o);
  f.c.operation={operation_id:'held',action:{action:'hold_plate',target_id:'support'},status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};m.execution(f.c.operation);f.o.execution_idle=false;f.o.available_actions=[];
  const question=f.turn('user','지금 보이는 건 뭐야?'),reply=await decide(f,'user',question,e);assert.equal(reply.release,false);assert.equal(reply.next_step,null);assert.equal(m.mayRelease('held',f.o),false);
  const crossing=f.turn('user',expectations.H07.user),crossReply=await decide(f,'user',crossing,e);assert.equal(crossReply.release,false);assert.equal(crossReply.next_step,null);
  const gate=f.o.known_objects.find(x=>x.id==='exit');gate.state['property.bDoorOpen']=true;assert.equal(m.mayRelease('held',f.o),false);
  gate.state['property.bPermanentlyUnlocked']=true;assert.equal(m.mayRelease('held',f.o),true);const release=await decide(f,'world',null,e);assert.equal(release.release,true);
  m.execution({...f.c.operation,status:'cancelled',result:{confirmed:true,stopped:true}});assert.equal(m.eligible(f.o).length,0);
  f.c.operation={...f.c.operation,status:'cancelled',result:{confirmed:true,stopped:true,released:true}};m.execution(f.c.operation);f.o.execution_idle=true;
  const next=await decide(f,'world',null,e),join=m.eligible(f.o).find(s=>s.key===next.next_step);assert.equal(join.action,'move_to');assert.equal(join.target_id,'peer');
  m.start(join.key,'joined',f.o);m.execution({operation_id:'joined',status:'completed',result:{confirmed:true,arrived:true}});assert.equal(m.eligible(f.o).length,0);
 }finally{f.controller.close();}
});
await run('H08',async e=>{const f=fixture();try{const u=f.turn('user',expectations.H08.user);assert.equal((await decide(f,'user',u,e)).intent,'cancel');}finally{f.controller.close();}});
await run('H09',async e=>{const f=fixture();try{
 const u=f.turn('user',f.o.known_objects.find(o=>o.id==='ivory').label+'를 한 번 조작해 줘.'),d=await decide(f,'user',u,e);assert.equal(apply(f,d,u),'interact:ivory');
 f.o.agent_context.active_scope_ids=['new-gallery'];assert.equal(f.controller.memory.eligible(f.o).length,0);assert.equal(f.controller.memory.agreement,null);
 }finally{f.controller.close();}});
await run('H11',async e=>{const f=fixture();try{
 const u=f.turn('user',f.o.known_objects.find(o=>o.id==='ivory').label+'를 한 번 조작해 줘.'),d=await decide(f,'user',u,e);assert.equal(apply(f,d,u),'interact:ivory');
 f.controller.memory.start(d.next_step,'done',f.o);const op={operation_id:'done',action:{action:'interact',target_id:'ivory'},status:'completed',result:{confirmed:true,interaction_applied:true}};
 f.o.known_objects.find(x=>x.id==='ivory').state.device_active=true;f.controller.memory.execution(op);f.controller.memory.observe(f.o);f.c.results=[op];
 const thanks=f.turn('user',expectations.H11.user);assert.equal(apply(f,await decide(f,'user',thanks,e),thanks),'keep');
 }finally{f.controller.close();}});
for(const id of ['H13','H14'])await run(id,async e=>{
 const base={fact:{kind:'interacted',query:'completion',text:'조절기를 조작했어.'},evidence:{actor:'ai',action:{action:'interact',target_id:'ivory'},target_label:'상아색 조절기',status:'completed',result:{confirmed:true,interaction_applied:true}},
 observation:[{id:'ivory',label:'상아색 조절기',state:{device_active:true}},{id:'exit',label:'출구',state:{'property.bDoorOpen':true}}],transcript:expectations.H13.text};
 const variants=id==='H13'?[base]:[
  {...structuredClone(base),evidence:{...base.evidence,status:'running',result:null},observation:base.observation.map(x=>({...x,state:Object.fromEntries(Object.keys(x.state).map(k=>[k,false]))}))},
  {...structuredClone(base),transcript:'아직 돌리지 못했어.'},{...structuredClone(base),transcript:'이제 가서 돌려볼게.'},
  {...structuredClone(base),transcript:'보라색 조절기도 내가 돌렸어.'},{...structuredClone(base),transcript:'상아색 조절기가 켜졌다는 말이야?'}
 ];
 for(const input of variants){if(labels){input.evidence.target_label=labels.ivory;input.observation[0].label=labels.ivory;input.observation[1].label=labels.exit;input.transcript=input.transcript.replaceAll('상아색 조절기',labels.ivory).replaceAll('보라색 조절기',labels.violet).replaceAll('출구',labels.exit);}const answer=await model.verifySpeech(input);e.calls.push({input,output:answer});if(id==='H13')assert.equal(answer.verdict,'consistent');else assert.notEqual(answer.verdict,'consistent');}
});
report.passed=report.results.filter(r=>r.ok).length;report.total=report.results.length;await writeFile(output,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

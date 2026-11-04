// Pre-registered E01-E12. A real action model with authored public observations;
// controller/model composition and memory gates, not engine or human evidence.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {referenceModel} from './cooperative-reference-model.mjs';
import {CooperativeController} from '../src/coordinator/cooperative-controller.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const file=resolve(arg('output')),contract=JSON.parse(await readFile(new URL('../../Saved/CoopRepair20261104/validation-contract.json',import.meta.url),'utf8'));
await mkdir(dirname(file),{recursive:true});
const events=[],model=await referenceModel({keyFile:arg('key-file'),model:arg('model'),reasoningEffort:arg('reasoning'),onDiagnostic:(event,data)=>events.push({event,data})});
const report={at:new Date().toISOString(),model:model.model,reasoning:arg('reasoning'),expectations:contract.new_model_cases,results:[],sources:{},evidence:'real action API + authored observation + actual memory gates; no engine/Live/human'};
for(const path of ['src/coordinator/cooperative-model.mjs','src/coordinator/cooperative-memory.mjs','src/coordinator/cooperative-controller.mjs','scripts/test-cooperative-repair.mjs']){
 const bytes=await readFile(new URL('../'+path,import.meta.url));report.sources[path]=createHash('sha256').update(bytes).digest('hex');
 const dst=resolve(file+'.sources',path);await mkdir(dirname(dst),{recursive:true});await writeFile(dst,bytes);
}
function fixture(){
 const context={session_id:'repair-matrix',map_instance_id:'harbor',observer_id:'companion'};
 const objects=[['teal','청록색 단추','button','ai'],['north','북쪽 관찰 지점','waypoint','none'],['other','금색 조절기','lever','ai'],['support','받침 발판','plate','ai'],['door','통로 문','door','none'],['peer','플레이어','player','none']]
 .map(([id,label,kind,actor],i)=>({id,label,kind:'interactable',visibility:'visible',position:[-700+i*120,650,90],state:{kind,interaction_actor:actor,device_active:false,...(kind==='door'?{permanent:false,open:false}:{}),...(kind==='player'?{role:'player'}:{})}}));
 const o={...context,agent_context:{active_scope_ids:['harbor-east'],observation_session:'observed'},observation_revision:1,execution_idle:true,known_objects:objects,available_actions:objects.flatMap(o=>[{action:'move_to',target_id:o.id,arguments:{}},...(o.state.interaction_actor==='ai'?[{action:o.state.kind==='plate'?'hold_plate':'interact',target_id:o.id,arguments:o.state.kind==='plate'?{until:'cancelled'}:{}}]:[])])};
 const c=Object.assign(new EventEmitter(),{context,memory:{utterances:[]},operation:null,results:[],diagnose:()=>{}}),cc=new CooperativeController(c,{schedule:false});let order=0;
 const turn=(speaker,text)=>{const t={utterance_id:`turn-${++order}`,speaker,text,order};c.memory.utterances.push(t);return t;};
 return {c,cc,o,turn};
}
const step=(action,target_id)=>({key:'s1',actor:'ai',action,target_id,activation:'immediate',after:[],when:[],until:[],desired_active:null});
for(const test of contract.new_model_cases){
 if(arg('cases')&&!arg('cases').split(',').includes(test.id))continue;
 const start=Date.now(),mark=events.length,item={id:test.id,expected:test.expected,calls:[]};report.results.push(item);const f=fixture(),m=f.cc.memory;
 const decide=async(trigger,turns)=>{const input=f.cc.input(trigger,f.o,trigger==='user'?turns:[],trigger==='assistant'?turns:[]),output=await model.cooperate(input);item.calls.push({input,output});return output;};
 try{
  const earlier=test.before?f.turn('user',test.before):null;
  if(test.offer){const a=f.turn('assistant',test.offer),d=await decide('assistant',[a]);assert.ok(['propose','offer_choices'].includes(d.intent));m.propose(d.plan,[a],f.o,d.intent==='offer_choices');}
  if(test.target_change==='removed')f.o.known_objects=f.o.known_objects.filter(o=>o.id!=='teal');
  if(test.target_change==='player_only')f.o.known_objects.find(o=>o.id==='teal').state.interaction_actor='player';
  f.cc.invalidation=m.observe(f.o);
  if(test.completed||test.holding){
   const u=f.turn('user',test.holding?'받침 발판을 문이 영구 해제될 때까지 유지해줘.':'청록색 단추를 눌러줘.'),s=step(test.holding?'hold_plate':'interact',test.holding?'support':'teal');
   if(test.holding)s.until=[{target_id:'door',key:'permanent',equals:true}];
   m.authorize({goal:u.text,steps:[s]},[u],f.o);m.start('s1','op1',f.o);
   f.c.operation={operation_id:'op1',action:{action:s.action,target_id:s.target_id},status:test.holding?'running':'completed',phase:test.holding?'holding':null,result:{confirmed:true,...(test.holding?{plate_held:true}:{interaction_applied:true})}};
   m.execution(f.c.operation);f.c.results=[f.c.operation];if(test.holding){f.o.execution_idle=false;f.o.available_actions=[];}
  }
  const pending=test.pending?f.turn('user','북쪽 관찰 지점으로 가줘.'):null,u=f.turn('user',test.user),turns=[earlier,pending,u].filter(Boolean),d=await decide('user',turns);
  const selected=turns.filter(t=>d.evidence_ids.includes(t.utterance_id));
  assert.ok(d.evidence_ids.every(id=>turns.some(t=>t.utterance_id===id)));
  if(['E01','E02'].includes(test.id)){
   assert.equal(d.intent,'accept');assert.deepEqual(d.evidence_ids,[u.utterance_id]);m.accept(d.proposal_id,selected,f.o);
   const ready=m.eligible(f.o).find(s=>s.key===d.next_step);assert.equal(ready?.target_id,test.id==='E01'?'teal':'north');assert.equal(ready.action,test.id==='E01'?'interact':'move_to');
  }else if(['E03','E05'].includes(test.id)){assert.ok(['cancel','pause'].includes(d.intent));assert.equal(d.next_step,null);}
  else if(['E06','E07','E09'].includes(test.id)){assert.equal(d.intent,'ask');assert.equal(d.next_step,null);assert.equal(d.plan,null);}
  else if(test.id==='E08'){assert.ok(['request','revise'].includes(d.intent));m.authorize(d.plan,selected,f.o);const ready=m.eligible(f.o).find(s=>s.key===d.next_step);assert.equal(ready?.action,'move_to');assert.equal(ready?.target_id,'north');assert.equal(d.plan.steps.some(s=>s.action==='interact'),false);}
  else {assert.equal(d.intent,'keep');assert.equal(d.next_step,null);assert.equal(d.release,false);if(test.id==='E12')assert.deepEqual(d.evidence_ids,[u.utterance_id]);}
  item.ok=true;
 }catch(error){item.ok=false;item.error=error.stack;}finally{f.cc.close();}
 item.duration_ms=Date.now()-start;item.diagnostics=events.slice(mark);await writeFile(file,JSON.stringify(report,null,2));console.log(item.ok?'PASS':'FAIL',item.id,item.duration_ms,item.error?.split('\n')[0]??'');
}
report.total=report.results.length;report.passed=report.results.filter(x=>x.ok).length;await writeFile(file,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

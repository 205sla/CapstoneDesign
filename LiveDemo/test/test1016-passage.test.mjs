import test from 'node:test';
import assert from 'node:assert/strict';
import { Test1016Passage, cooperationOpportunity } from '../src/coordinator/test1016-passage.mjs';

function observation(open, route=true, scope='A', epoch=0) {
  return {map_instance_id:'game',observation_revision:3,execution_idle:true,agent_context:{active_scope_ids:[scope],respawn_epoch:epoch},
    known_objects:[{id:'gate',visibility:'visible',state:{kind:'door','property.bDoorOpen':String(open==='requested'?false:open),
      passage_walkable:route, 'component.property.bOpenRequested':open===true||open==='requested'}}],
    available_actions:route?[{action:'move_to',target_id:'gate'}]:[]};
}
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

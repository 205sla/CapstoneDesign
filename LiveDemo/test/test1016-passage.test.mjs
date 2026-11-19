import test from 'node:test';
import assert from 'node:assert/strict';
import { Test1016Passage, roomClue } from '../src/coordinator/test1016-passage.mjs';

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
test('lever clue compares currently visible available levers in their own room',()=>{
 const lever=(id,scope,route,visibility='visible')=>({id,visibility,state:{last_seen_scope:scope,kind:'lever',color:'orange',interaction_actor:'ai',approach_route:route}});
 const o={known_objects:[lever('local','B','walkable'),lever('far','B','blocked'),lever('other','A','walkable')],
   available_actions:[{target_id:'local',action:'interact'},{target_id:'other',action:'interact'}]};
 assert.match(roomClue(o),/하나야/);
 o.known_objects[1].visibility='remembered';assert.equal(roomClue(o),null);
 o.known_objects[1].visibility='visible';o.known_objects[1].state.approach_route='walkable';o.available_actions.push({target_id:'far',action:'interact'});
 assert.equal(roomClue(o),null);
});

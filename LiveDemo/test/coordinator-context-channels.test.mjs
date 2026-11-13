import test from 'node:test';
import assert from 'node:assert/strict';
import {DialogueGameContext} from '../src/coordinator/dialogue-game-context.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
async function until(fn) {
  for (let n=0;n<400;n++) { if (fn()) return; await pause(5); }
  assert.fail('condition not reached');
}
function fixture(t, age=200) {
  const sent=[], diagnostics=[], control={revision:0, append:()=>true};
  const coordinator={closed:false, context:{session_id:'channel-test',map_instance_id:'instance',observer_id:'ai'},
    bounded:async(_name,fn)=>fn(new AbortController().signal), observationProvider:{
      getObservation(context) {
        if(control.error) throw Error(control.error);
        const o=mockObservation(context,{revision:++control.revision});
        if(control.mutate) control.mutate(o);
        return o;
      },
      subscribe(fn) { control.disconnect=()=>fn({type:'disconnected'}); return ()=>{}; }
    }};
  const feed=new DialogueGameContext({coordinator,config:coordinatorConfig({COORD_OBSERVATION_MAX_AGE_MS:String(age)}),
    capacity:()=>31,canRefresh:()=>true,onChange:()=>{},diagnose:(event,data)=>diagnostics.push({event,...data}),
    append:async(content,priority)=>{sent.push({content,priority});return control.append(content);}});
  t.after(()=>feed.stop());
  const start=async()=>{feed.start();clearInterval(feed.timer);await until(()=>!feed.reading);};
  return {feed,control,sent,diagnostics,start};
}

test('queued spatial delivery samples the latest world once, including a state change, without recursive polling',async t=>{
  const {feed,control,start}=fixture(t,1000);await start();
  const ack=deferred();t.after(()=>ack.resolve(true));
  control.mutate=o=>{o.known_objects[0].position[0]=control.revision*100;};
  control.append=content=>content.startsWith('[game_spatial 2 complete]')?ack.promise:true;
  const updating=feed.refresh();await until(()=>feed.spatial.publication?.version>=2&&feed.spatial.publishing);
  await feed.refresh(); // A third, now queued observation arrives during ACK.
  assert.equal(control.revision,3);
  control.mutate=o=>{o.known_objects[0].position[0]=control.revision*100;o.known_objects[1].state.open=true;};
  ack.resolve(true);await updating;await until(()=>!feed.reading);
  assert.equal(control.revision,4,'one fresh read for the backlog; state delivery cannot start a read loop');
  assert.equal(feed.revision,4);assert.equal(feed.spatial.revision,4);
  assert.equal(feed.committedFacts.objects.find(o=>o.kind==='door').state.open,true);
  const plateRef=feed.committedFacts.objects.find(o=>o.kind==='pressure_plate').ref;
  assert.equal(feed.spatial.committedFacts.positions.find(([ref])=>ref===plateRef)[1],400);
});

test('continuous camera changes cannot expire unchanged door facts during slow state ACK',async t=>{
  const {feed,control,sent,diagnostics}=fixture(t,100),ack=deferred();
  t.after(()=>ack.resolve(true));
  control.mutate=o=>{o.known_objects[0].view_context={player_distance_m:4,player_right_m:control.revision,player_forward_m:2};};
  control.append=content=>content.startsWith('[game_context ')&&!content.includes('unavailable')?ack.promise:true;
  feed.start();await until(()=>sent.length>1);await pause(220);
  assert.ok(control.revision>=4);
  ack.resolve(true);await until(()=>!feed.publishing);
  assert.equal(feed.status,'accepted');
  assert.equal(diagnostics.some(e=>e.event==='game_context.unavailable'),false);
  assert.equal(diagnostics.filter(e=>e.event==='game_context.accepted').length,1);
  assert.equal('position' in feed.committedFacts.objects[0],false);
});

test('spatial expiry and failed delivery preserve state, including true then false changes',async t=>{
  const {feed,control,sent,start}=fixture(t,150);await start();
  const ack=deferred();t.after(()=>ack.resolve(false));
  control.append=content=>content.startsWith('[game_spatial ')&&!content.includes('unavailable')?ack.promise:true;
  control.mutate=o=>{o.known_objects[0].position[0]=control.revision*10;o.known_objects[1].state.open=true;};
  const updating=feed.refresh();await until(()=>feed.committedFacts.objects.some(o=>o.state.open===true));
  await pause(90);await feed.refresh();await pause(90);await feed.refresh();
  assert.equal(feed.status,'accepted');assert.equal(feed.spatial.status,'unavailable');
  control.mutate=o=>{o.known_objects[0].position[0]=control.revision*10;o.known_objects[1].state.open=false;};
  await feed.refresh();
  assert.equal(feed.committedFacts.objects.find(o=>o.kind==='door').state.open,false);
  assert.equal(sent.some(e=>e.content.startsWith('[game_context unavailable]')),false);
  ack.resolve(false);await updating;
});

test('catalog removal fences an old spatial complete ACK and removes missing view fields',async t=>{
  const {feed,control,sent,start}=fixture(t,1000);await start();
  const ack=deferred();t.after(()=>ack.resolve(true));
  control.mutate=o=>{o.known_objects[0].view_context={player_distance_m:2,player_right_m:1,player_forward_m:1};};
  control.append=content=>/^\[game_spatial \d+ complete\]/.test(content)?ack.promise:true;
  const updating=feed.refresh();await until(()=>feed.spatial.status==='sending');
  const oldScope=feed.committedFacts.scope;
  control.mutate=o=>{o.known_objects.pop();o.available_actions=[];};
  await feed.refresh();assert.notEqual(feed.committedFacts.scope,oldScope);
  ack.resolve(true);await updating;await until(()=>!feed.reading);
  assert.equal(feed.spatial.committedFacts.scope,feed.committedScope);
  assert.deepEqual(feed.spatial.committedFacts.views,[]);
  assert.equal(feed.spatial.committedFacts.positions.length,1);
  assert.ok(sent.some(e=>e.content.startsWith('[game_context unavailable]')));
});

test('spatial capacity deferral cannot prevent a compact state change from reaching dialogue',async t=>{
  const {feed,control,start}=fixture(t,1000);
  control.mutate=o=>{o.known_objects[1].state.open=true;};
  await start();
  const original=feed.spatial.capacity;feed.spatial.capacity=()=>0;
  control.mutate=o=>{o.known_objects[1].state.open=false;o.known_objects[0].position[0]=900;};
  await feed.refresh();
  assert.equal(feed.committedFacts.objects.find(o=>o.kind==='door').state.open,false);
  assert.equal(feed.status,'accepted');assert.equal(feed.spatial.status,'deferred');
  feed.spatial.capacity=original;
});

test('oversized geometry is explicitly unavailable without suppressing valid device state',async t=>{
  const {feed,control,diagnostics,start}=fixture(t,1000);
  control.mutate=o=>{
    for(let i=0;i<35;i++)o.known_objects.push({id:`cargo_${i}`,label:`Box ${i}`,kind:'cargo',visibility:'visible',
      position:[123456.7+i,234567.8+i,345678.9+i],state:{},view_context:{player_distance_m:34567.8,player_right_m:23456.7,player_forward_m:12345.6}});
    o.known_objects[1].state.open=true;
  };
  await start();assert.equal(feed.status,'accepted');assert.equal(feed.spatial.error,'dialogue_spatial_context_too_large');
  assert.equal(feed.committedFacts.objects.find(o=>o.kind==='door').state.open,true);
  await feed.refresh();
  assert.equal(diagnostics.filter(e=>e.event==='game_spatial.unavailable').length,1,'accepted invalidation is not repeatedly injected');
});

test('rejected spatial invalidation retries independently; stale invalidation ACK cannot undo recovery',async t=>{
  for(const lateAck of [false,true]) {
    const {feed,control,start}=fixture(t,1000);await start();
    let attempts=0;const ack=deferred();t.after(()=>ack.resolve(lateAck));
    control.append=content=>{
      if(content.startsWith('[game_spatial unavailable]')) {attempts++;return attempts===1?false:ack.promise;}
      return true;
    };
    await feed.spatial.unavailable('test_failure');
    assert.equal(feed.status,'accepted');await until(()=>attempts===2);
    control.mutate=o=>{o.known_objects[0].position[0]=800;};await feed.refresh();
    assert.equal(feed.spatial.status,'accepted');ack.resolve(lateAck);await pause(5);
    assert.equal(feed.spatial.status,'accepted');assert.equal(feed.spatial.retryTimer,null);
  }
});

test('read failure, disconnect and stop fence in-flight geometry',async t=>{
  for(const failure of ['read','disconnect','stop']) {
    const {feed,control,diagnostics,start}=fixture(t,1000);await start();
    const count=diagnostics.filter(e=>e.event==='game_spatial.accepted').length,ack=deferred();
    t.after(()=>ack.resolve(true));
    control.append=content=>content.startsWith('[game_spatial ')&&!content.includes('unavailable')?ack.promise:true;
    control.mutate=o=>{o.known_objects[0].position[0]=99;};
    const updating=feed.refresh();await until(()=>feed.spatial.publishing);
    if(failure==='read'){control.error='observation_unavailable';await feed.refresh();}
    else if(failure==='disconnect')control.disconnect();else feed.stop();
    ack.resolve(true);await updating;
    assert.equal(diagnostics.filter(e=>e.event==='game_spatial.accepted').length,count,failure);
    assert.notEqual(feed.spatial.status,'accepted',failure);
    feed.stop();
  }
});

test('same-catalog recovery and A-B-A scope flicker allocate new model-visible scope numbers',async t=>{
  const {feed,control,start}=fixture(t,1000);await start();
  const first=feed.committedScope,firstCatalog=feed.committedFacts.scope;
  await feed.unavailable('test_source_failure');await feed.refresh();
  assert.ok(feed.committedScope>first);assert.equal(feed.committedFacts.scope,firstCatalog);
  const recovered=feed.committedScope;
  control.mutate=o=>{o.known_objects.pop();o.available_actions=[];};await feed.refresh();
  const second=feed.committedScope;assert.ok(second>recovered);
  control.mutate=null;await feed.refresh();
  assert.ok(feed.committedScope>second);assert.equal(feed.committedFacts.scope,firstCatalog);
  assert.equal(feed.spatial.committedFacts.scope,feed.committedScope);
});

test('thrown invalidation appends do not leave either channel permanently invalidating',async t=>{
  const {feed,control,start}=fixture(t,1000);await start();
  control.append=()=>{throw Error('adapter_throw');};
  await feed.spatial.unavailable('test_spatial_failure');
  assert.equal(feed.spatial.invalidating,false);assert.ok(feed.spatial.retryTimer);assert.equal(feed.status,'accepted');
  await feed.unavailable('test_state_failure');
  assert.equal(feed.invalidating,false);assert.ok(feed.retryTimer);
  control.append=()=>true;await feed.refresh();
  assert.equal(feed.status,'accepted');assert.equal(feed.spatial.status,'accepted');
  assert.equal(feed.retryTimer,null);assert.equal(feed.spatial.retryTimer,null);
});

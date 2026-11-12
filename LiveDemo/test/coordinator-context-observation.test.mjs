import test from 'node:test';
import assert from 'node:assert/strict';
import {DialogueGameContext} from '../src/coordinator/dialogue-game-context.mjs';
import {coordinatorConfig} from '../src/coordinator/config.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function until(fn){for(let i=0;i<200;i++){if(fn())return;await pause(5);}assert.fail('condition not reached');}
function fixture(t,age=200){
 const sent=[],events=[],control={reads:0,append:()=>true};
 const coordinator={closed:false,context:{session_id:'s',map_instance_id:'m',observer_id:'ai'},
  bounded:async(_name,fn)=>fn(new AbortController().signal),observationProvider:{
   getObservation(context){control.reads++;if(control.error)throw Error(control.error);const o=mockObservation(context,{revision:control.reads});
    if(control.mutate)control.mutate(o);return o;},subscribe(fn){control.disconnect=()=>fn({type:'disconnected'});return ()=>{};}}};
 const feed=new DialogueGameContext({coordinator,config:coordinatorConfig({COORD_OBSERVATION_MAX_AGE_MS:String(age)}),
  capacity:()=>31,append:async(content,priority)=>{sent.push({content,priority});return control.append(content);},
  diagnose:(event,data)=>events.push({event,...data}),onChange:()=>{}});
 t.after(()=>feed.stop());return {feed,sent,events,control};
}
test('unchanged fresh observations renew validity locally without injecting repeated speech context',async t=>{
 const {feed,sent}=fixture(t,200);feed.start();await until(()=>feed.status==='accepted');clearInterval(feed.timer);
 const count=sent.length;await pause(120);await feed.refresh();
 assert.equal(sent.length,count,'an unchanged poll is not a model context update');
 await pause(110);assert.equal(feed.status,'accepted','new identical observation renews validity');
 await until(()=>feed.status==='unavailable');assert.match(sent.at(-1).content,/game_context unavailable/);
});
test('a slow context ACK does not stop reading fresh identical engine observations',async t=>{
 const {feed,sent,control}=fixture(t,80),ack=deferred();t.after(()=>ack.resolve(true));
 control.append=content=>content.includes('unavailable')?true:ack.promise;
 feed.start();await until(()=>sent.length>1);await pause(160);
 assert.ok(control.reads>=3,'observation sampling must continue while context delivery waits');
 ack.resolve(true);await until(()=>feed.status==='accepted');
 assert.equal(sent.some(x=>x.content.includes('unavailable')),false,'fresh identical facts must not expire solely because their delivery ACK was slow');
});
test('speech defers publication but still observes scope loss and invalidates obsolete facts',async t=>{
 const {feed,sent,control}=fixture(t,100);feed.start();await until(()=>feed.status==='accepted');
 const before=control.reads;feed.canRefresh=()=>false;
 control.mutate=o=>{o.known_objects.pop();o.available_actions=[];};
 await pause(160);
 assert.ok(control.reads>before,'speech cannot stop engine reads');
 assert.equal(feed.status,'unavailable');assert.match(sent.at(-1).content,/game_context unavailable/);
 feed.canRefresh=()=>true;await feed.refresh();assert.equal(feed.status,'accepted');
});
test('a failed engine read fences late fragment ACKs even while their old timestamp is still fresh',async t=>{
 const {feed,sent,control,events}=fixture(t,1000),ack=deferred();t.after(()=>ack.resolve(true));
 control.append=content=>content.includes('unavailable')?true:ack.promise;
 feed.start();await until(()=>sent.length>1);control.error='observation_unavailable';await feed.refresh();
 ack.resolve(true);await until(()=>!feed.publishing);
 assert.equal(feed.status,'unavailable');
 assert.equal(sent.some(x=>/complete\]/.test(x.content)),false);
 assert.equal(events.some(x=>x.event==='game_context.accepted'),false);
});

test('a deferred change that reverts to the published facts recovers without a network update',async t=>{
 const {feed,sent,control}=fixture(t,1000);feed.start();await until(()=>feed.status==='accepted');clearInterval(feed.timer);
 const count=sent.length;feed.capacity=()=>0;
 control.mutate=o=>{o.known_objects[0].state.pressed=true;};await feed.refresh();
 assert.equal(feed.status,'deferred');
 control.mutate=null;await feed.refresh();
 assert.equal(feed.status,'accepted');assert.equal(feed.error,null);assert.equal(sent.length,count);
});

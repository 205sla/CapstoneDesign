import test from 'node:test';
import assert from 'node:assert/strict';
import {cooperationTargets, witnessedInteraction, DiscoveryCursor} from '../src/coordinator/companion-context.mjs';
import {cooperativeDialogueLayers} from '../src/coordinator/dialogue-game-context.mjs';
import {spatialChunks} from '../src/coordinator/dialogue-context-layers.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';

function room() {
  const o = mockObservation({session_id:'game',map_instance_id:'room',observer_id:'ai'});
  o.map_id = 'puzzle_lab';
  o.agent_context = {agent_id:'ai',observation_session:'run',active_scope_ids:['garden'],experience_sequence:4};
  o.known_objects = Array.from({length:42}, (_,i) => ({
    id:'item'+i,label:'정원 장치 '+i,kind:'interactable',visibility:'visible',position:[i*50,0,10],
    state:{kind:'lever',description:'온실 장치의 공개 상태'.repeat(4)}
  }));
  o.available_actions = [];
  return o;
}
function episode(id, target='item1', changed='item3') {
  const action={entity_id:target,instigator_id:'ai',origin:'interaction',action_event_id:'run:'+id};
  const detail={episode_id:'e'+id,semantics:'witnessed_action_window_not_causal_proof',action,
    action_result:{entity_id:target,action_event_id:action.action_event_id,outcome:'accepted'},
    changes:[{entity_id:changed,before:{state:{'property.bMoving':'True'}},after:{state:{'property.bMoving':'False'}}}]};
  return {episode_id:detail.episode_id,trigger_sequence:id,last_sequence:id+1,scope_ids:['garden'],game_time_seconds:12,detail:JSON.stringify(detail)};
}
test('compact speech keeps role and condition targets, removes incomplete actions and preserves the complete action input',()=>{
  const o=room();
  o.available_actions=[{action:'hold_plate',target_id:'item40',arguments:{exit_id:'item38'},depends_on:['item40','item38']}];
  o.known_objects[41].state.role='player';
  const initial=structuredClone(o);
  const focus=cooperationTargets({cooperation:{memory:{agreement:{steps:[{target_id:'item40',until:[{target_id:'item39'}]}]}}}});
  const {layers}=cooperativeDialogueLayers(o,null,focus,true);
  const ids=new Set(layers.state.objects.map(v=>v.id));
  for(const id of ['item39','item40','item41'])assert.ok(ids.has(id));
  assert.equal(layers.state.omitted_objects,42-ids.size);
  assert.deepEqual(layers.state.available_actions,[]);
  assert.ok(spatialChunks(layers.spatial,360).length<=5);assert.deepEqual(o,initial);
});
test('recall prefers agreed targets and requires matched source session, outcome and two measured values',()=>{
  const o=room(),c=o.agent_context;c.related_episodes=[episode(6),episode(5,'item40')];
  const fact=witnessedInteraction(o,new Set(['item40']));
  assert.equal(fact.event,'e5');assert.equal(fact.by,'ai');assert.deepEqual(fact.also_observed,{target:'정원 장치 3',field:'moving',value:false});
  const before=cooperativeDialogueLayers(o,null,new Set(),false);
  assert.equal(before.layers.state.witnessed_history,undefined);
  const r=JSON.parse(c.related_episodes[0].detail);
  c.related_episodes=[c.related_episodes[0]];
  delete r.changes[0].before;c.related_episodes[0].detail=JSON.stringify(r);assert.equal(witnessedInteraction(o).also_observed,undefined);
  r.action_result.outcome='rejected';c.related_episodes[0].detail=JSON.stringify(r);assert.equal(witnessedInteraction(o),null);
  c.related_episodes=[episode(7)];c.observation_session='new';assert.equal(witnessedInteraction(o),null);
});
test('discovery never replays initial evidence, ordinary repeat reads, re-entry or delayed acknowledgements',()=>{
  const o=room(),c=o.agent_context,cursor=new DiscoveryCursor();
  c.related_episodes=[episode(3)];assert.equal(cursor.sample(o,witnessedInteraction(o)),null);
  c.related_episodes=[episode(6)];c.experience_sequence=7;
  const newEvent=cursor.sample(o,witnessedInteraction(o));assert.equal(cursor.consume(newEvent),true);
  assert.equal(cursor.consume(newEvent),false);assert.equal(cursor.sample(o,witnessedInteraction(o)),null);
  c.related_episodes=[episode(8)];c.experience_sequence=9;
  const inFlight=cursor.sample(o,witnessedInteraction(o));
  c.respawn_epoch=1;assert.equal(cursor.sample(o,witnessedInteraction(o)),null);assert.equal(cursor.consume(inFlight),false);
  c.active_scope_ids=['exit'];assert.equal(cursor.sample(o,null),null);
  c.active_scope_ids=['garden'];assert.equal(cursor.sample(o,witnessedInteraction(o)),null);
});

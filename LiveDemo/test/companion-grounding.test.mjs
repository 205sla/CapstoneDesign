import test from 'node:test';
import assert from 'node:assert/strict';
import { groundedArrival, playerSeparation } from '../src/coordinator/companion-grounding.mjs';
import { witnessedInteractions, transferHypotheses } from '../src/coordinator/companion-context.mjs';

function scene(distance=4200) {
  return {coordinate_frame:{unit:'cm'},agent_context:{agent_id:'robot',observation_session:'session',active_scope_ids:['new-room']},
    known_objects:[{id:'robot',visibility:'visible',position:[0,0,100],state:{}},
      {id:'human',visibility:'visible',position:[distance,0,100],state:{role:'player'}}]};
}
const arrival={kind:'arrived',text:'old success',key:'old'};
const rendezvous={action:{action:'move_to',target_id:'human'}};

test('a completed rendezvous cannot claim current arrival after either participant moves',()=>{
  const o=scene();
  const result=groundedArrival(arrival,rendezvous,o);
  assert.equal(result.kind,'current_location');assert.match(result.text,/42/);
  assert.notEqual(result.key,arrival.key);
  o.known_objects[0].position=[4000,0,100];
  assert.equal(playerSeparation(o).distance_m,2);
  assert.equal(groundedArrival(arrival,rendezvous,o).text,'지금 네 근처에 있어.');
  assert.equal(arrival.text,'old success');
});
test('missing, remembered or non-metric geometry cannot justify present proximity',()=>{
  const op={...rendezvous,result:{detail:'Arrived near player position sampled at dispatch'}};
  for(const o of [undefined,{},scene(),scene()]) {
    if(o?.known_objects)o.known_objects[1].visibility='remembered';
    assert.match(groundedArrival(arrival,op,o).text,/확인하지 못했어/);
  }
  const o=scene(0);o.coordinate_frame.unit='unknown';
  assert.equal(playerSeparation(o),null);
  assert.equal(groundedArrival({kind:'interacted'},op,o).kind,'interacted');
});
test('vertical separation counts and absent agent identity is not inferred from another pawn',()=>{
  const o=scene(0);o.known_objects[1].position[2]=1100;
  assert.equal(playerSeparation(o).distance_m,10);
  o.agent_context.agent_id='different';assert.equal(playerSeparation(o),null);
});

function episode(id,session='session',outcome='accepted') {
  const action={entity_id:'old-switch',origin:'interaction',instigator_id:'robot',action_event_id:session+':'+id};
  return {episode_id:id,game_time_seconds:12,scope_ids:['old-room'],detail:JSON.stringify({episode_id:id,
    semantics:'witnessed_action_window_not_causal_proof',action,target_metadata:{kind:'lever',color:'blue',valid:true},
    action_result:{entity_id:action.entity_id,action_event_id:action.action_event_id,outcome},
    changes:[{entity_id:'old-effect',before:{state:{'property.bMoving':'False'}},
      after:{metadata:{kind:'lift',color:'blue'},state:{'property.bMoving':'True'}}}]})};
}
test('cross-room recall preserves historical provenance without exposing unseen action candidates',()=>{
  const o=scene(),original=structuredClone(o);
  o.agent_context.related_episodes=[episode('past')];
  const facts=witnessedInteractions(o);
  assert.equal(facts.length,1);assert.equal(facts[0].event,'past');
  assert.equal(facts[0].color,'blue');assert.equal(facts[0].changes[0].before,false);
  assert.equal(facts[0].changes[0].after,true);assert.match(facts[0].semantics,/not_causal_proof_not_current_state/);
  assert.deepEqual(o.known_objects,original.known_objects);
});
test('foreign sessions, rejected results, mismatched action IDs and corrupt records cannot become recall',()=>{
  const o=scene(),bad=episode('mismatch');const record=JSON.parse(bad.detail);
  record.action_result.action_event_id='other';bad.detail=JSON.stringify(record);
  o.agent_context.related_episodes=[episode('foreign','elsewhere'),episode('rejected','session','rejected'),bad,{detail:'invalid'}];
  assert.deepEqual(witnessedInteractions(o),[]);
});

test('transfer provides sourced untested comparisons, never a fabricated connection or a different colour',()=>{
  const o=scene();o.agent_context.related_episodes=[episode('past')];
  o.known_objects.push({id:'new-switch',visibility:'visible',state:{kind:'lever',color:'blue'}},
    {id:'other-switch',visibility:'visible',state:{kind:'lever',color:'purple'}},
    {id:'hidden-switch',visibility:'remembered',state:{kind:'lever',color:'blue'}});
  const result=transferHypotheses(o,witnessedInteractions(o));
  assert.equal(result.length,1);assert.equal(result[0].target_id,'new-switch');
  assert.equal(result[0].status,'untested_on_this_target');assert.equal(result[0].examples[0].episode_id,'past');
  assert.equal(result[0].examples[0].observed_changes[0].field,'moving');
  assert.equal(result[0].connected_target_id,undefined);
  assert.deepEqual(transferHypotheses(o,[]),[]);
});

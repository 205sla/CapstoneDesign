import test from 'node:test';
import assert from 'node:assert/strict';
import {dialogueGameFacts} from '../src/coordinator/dialogue-game-context.mjs';
import {dialogueContextLayers,spatialChunks} from '../src/coordinator/dialogue-context-layers.mjs';
import {mockObservation} from '../src/coordinator/mock.mjs';
import {ContextStreamDecoder} from '../scripts/context-stream-decoder.mjs';
import {validateObservation} from '../src/coordinator/contracts.mjs';

function scene(map='orbital_workshop') {
  const o=mockObservation({session_id:'s',map_instance_id:'m',observer_id:'robot'});
  o.map_id=map;o.available_actions=[];
  o.known_objects=[
    {id:'robot',label:'Guide',kind:'agent',position:[0,0,0],visibility:'visible',state:{}},
    {id:'visitor',label:'Pilot',kind:'character',position:[50,0,0],visibility:'visible',state:{role:'player'}},
    {id:'cargo',label:'Container',kind:'cargo',position:[300,100,80],visibility:'visible',state:{sealed:true}},
    {id:'panel',label:'Console',kind:'panel',position:[100,-200,40],visibility:'visible',state:{active:false}},
  ];
  o.spatial_subjects=[{id:'robot',role:'agent',position:[0,0,0],forward:[1,0,0],direction_origin:[0,0,0],heading_source:'pawn_forward',moving:false},
    {id:'visitor',role:'player',position:[50,0,0],forward:[1,0,0],direction_origin:[50,0,60],heading_source:'player_camera',moving:false}];
  return o;
}
function roundTrip(facts,boundary) {
  const layers=dialogueContextLayers(facts,boundary),d=new ContextStreamDecoder();
  d.push('[game_context 1 complete]\n'+JSON.stringify(layers.state));
  d.push('[game_spatial 1 complete]\n'+JSON.stringify(layers.spatial));
  const {scope,spatial_schema,...joined}=d.scene();
  assert.deepEqual(joined,facts,'index encoding preserves every disclosed value, including null');
  return layers;
}
test('orbital_workshop: rotation and moving cargo leave device state stable; true/false remain distinct',()=>{
  const o=scene(),initial=roundTrip(dialogueGameFacts(o),o);let layers;
  for(let n=1;n<=16;n++) {
    const angle=n*.2;o.spatial_subjects[1].forward=[Math.cos(angle),Math.sin(angle),0];
    o.known_objects[2].position[0]+=13.7;
    layers=roundTrip(dialogueGameFacts(o),o);
    assert.deepEqual(layers.state,initial.state);
    assert.notDeepEqual(layers.spatial,initial.spatial);
  }
  o.known_objects[3].state.active=true;const on=roundTrip(dialogueGameFacts(o),o);
  o.known_objects[3].state.active=false;const off=roundTrip(dialogueGameFacts(o),o);
  assert.notDeepEqual(on.state,off.state);assert.deepEqual(off.state,initial.state);
  assert.equal(on.state.scope,off.state.scope);
});
test('garden_gate: target removal and unknown heading cannot reuse old indices or values',()=>{
  const o=scene('garden_gate');o.known_objects[2].view_context={player_distance_m:3,player_right_m:1,player_forward_m:2};
  const initial=roundTrip(dialogueGameFacts(o),o),d=new ContextStreamDecoder();
  o.spatial_subjects[1].forward=null;o.spatial_subjects[1].direction_origin=null;o.spatial_subjects[1].heading_source=null;
  validateObservation(o,{session_id:'s',map_instance_id:'m',observer_id:'robot'},32768);
  assert.deepEqual(roundTrip(dialogueGameFacts(o),o).state,initial.state,'loss of measured heading is spatial-only');
  o.known_objects.splice(2,1);
  const removed=roundTrip(dialogueGameFacts(o),o);
  assert.notEqual(initial.state.scope,removed.state.scope);
  d.push('[game_context 1 complete]\n'+JSON.stringify(removed.state));
  d.push('[game_spatial 1 complete]\n'+JSON.stringify(initial.spatial));
  assert.equal(d.scene().objects.some(x=>'position' in x),false,'old catalog cannot map positions onto different targets');
  d.push('[game_spatial 2 complete]\n'+JSON.stringify(removed.spatial));
  assert.deepEqual(removed.spatial.views,[]);
  assert.equal(d.scene().spatial.subjects[1].heading_known,false);
  assert.ok(d.scene().spatial.relations.every(r=>r.from[1].bearing_deg===null));
});
test('scope follows map instance, observer and public area even when object IDs are unchanged',()=>{
  const o=scene(),facts=dialogueGameFacts(o),base=dialogueContextLayers(facts,o).state.scope;
  assert.notEqual(dialogueContextLayers(facts,{...o,map_instance_id:'another'}).state.scope,base);
  assert.notEqual(dialogueContextLayers(facts,{...o,observer_id:'other'}).state.scope,base);
  const a={...o,agent_context:{agent_id:'robot',observation_session:'run',active_scope_ids:['a']}};
  const b={...a,agent_context:{...a.agent_context,active_scope_ids:['b']}};
  assert.notEqual(dialogueContextLayers(facts,a).state.scope,dialogueContextLayers(facts,b).state.scope);
});
test('spatial invalidation leaves device facts usable; state invalidation clears both',()=>{
  const layers=dialogueContextLayers(dialogueGameFacts(scene())),d=new ContextStreamDecoder();
  d.push('[game_context 1 complete]\n'+JSON.stringify(layers.state));
  d.push('[game_spatial 1 complete]\n'+JSON.stringify(layers.spatial));
  d.push('[game_spatial unavailable]');assert.equal(d.scene().objects[0].position,undefined);
  assert.deepEqual(d.scene().objects.find(o=>o.id==='cargo').state,{sealed:true});
  d.push('[game_context unavailable]');assert.equal(d.scene(),null);
});
test('legacy grid coordinates and remembered objects retain units and provenance',()=>{
  const o=scene();delete o.spatial_subjects;o.coordinate_frame={kind:'grid',unit:'cell',origin:[0,0,0],axes:{x:'column',y:'row',z:'floor'},handedness:'left',cell_size:[100,100,100]};
  o.known_objects[2].visibility='remembered';o.known_objects[2].position=[2,7,1];
  const layers=roundTrip(dialogueGameFacts(o),o);
  assert.equal(layers.state.coordinate_frame.unit,'cell');assert.equal(layers.state.spatial_schema,null);
});

test('explicit refs survive reordered dictionaries; spatial chunks preserve numeric tokens',()=>{
  const layers=dialogueContextLayers(dialogueGameFacts(scene())),d=new ContextStreamDecoder();
  layers.state.objects.reverse();layers.state.spatial_schema.subjects.reverse();
  d.push('[game_context 1 complete]\n'+JSON.stringify(layers.state));
  d.push('[game_spatial 1 complete]\n'+JSON.stringify(layers.spatial));
  assert.deepEqual(d.scene().objects.find(o=>o.id==='cargo').position,[300,100,80]);
  assert.equal(d.scene().spatial.subjects.find(s=>s.id==='visitor').heading_known,true);
  const parts=spatialChunks(layers.spatial,70);
  assert.equal(parts.join(''),JSON.stringify(layers.spatial));
  assert.ok(parts.every(part=>Buffer.byteLength(part)<=70));
  for(let i=0;i<parts.length-1;i++)assert.equal(/[\d.-]$/.test(parts[i]) && /^[\d.e+-]/.test(parts[i+1]),false);
});

test('relative dialogue projection retains both measured perspectives, unknowns and all public targets',()=>{
 const o=scene('new_courtyard');o.spatial_subjects[1].forward=null;
 const facts=dialogueGameFacts(o),layers=dialogueContextLayers(facts,o,{relativeOnly:true}),d=new ContextStreamDecoder();
 layers.state.objects.reverse();layers.state.spatial_schema.subjects.reverse();
 d.push('[game_context 1 complete]\n'+JSON.stringify(layers.state));d.push('[game_spatial 1 complete]\n'+JSON.stringify(layers.spatial));
 const joined=d.scene();assert.equal(layers.spatial.format,'relative_v2');
 assert.deepEqual(joined.spatial.relations,facts.spatial.relations);
 assert.deepEqual(joined.spatial.subjects.sort((a,b)=>a.id.localeCompare(b.id)),facts.spatial.subjects.sort((a,b)=>a.id.localeCompare(b.id)));
 assert.deepEqual(joined.objects.map(o=>o.id).sort(),facts.objects.map(o=>o.id).sort());
 assert.ok(joined.spatial.relations.every(r=>r.from.find(v=>v.subject_id==='visitor').bearing_deg===null));
 assert.ok(joined.objects.every(o=>!('position'in o)&&!('view_context'in o)),'no inferred absolute coordinates in dialogue');
 assert.ok(facts.objects.every(o=>Array.isArray(o.position)),'source geometry remains intact for other consumers');
 assert.ok(JSON.stringify(layers.spatial).length<JSON.stringify(dialogueContextLayers(facts,o).spatial).length);
});

test('relative projection explicitly falls back for grids without measured subjects',()=>{
 const o=scene();delete o.spatial_subjects;o.coordinate_frame={kind:'grid',unit:'cell',origin:[0,0,0],axes:{x:'column',y:'row',z:'floor'},handedness:'left',cell_size:[100,100,100]};
 const facts=dialogueGameFacts(o),layers=dialogueContextLayers(facts,o,{relativeOnly:true});
 assert.equal(layers.spatial.format,'refs_v1');assert.deepEqual(layers.spatial,dialogueContextLayers(facts,o).spatial);
});

test('agent-only subjects cannot discard legacy player camera measurements',()=>{
 const o=scene();o.spatial_subjects=o.spatial_subjects.filter(s=>s.role==='agent');
 o.known_objects[2].view_context={player_distance_m:3,player_right_m:1,player_forward_m:2};
 const facts=dialogueGameFacts(o),layers=dialogueContextLayers(facts,o,{relativeOnly:true});
 assert.equal(layers.spatial.format,'refs_v1');assert.deepEqual(layers.spatial,dialogueContextLayers(facts,o).spatial);
});

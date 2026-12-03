import test from 'node:test';
import assert from 'node:assert/strict';
import {AgenticPuzzleMemory,witnessedPatterns,memoryEvidenceIds} from '../src/coordinator/agentic-puzzle-memory.mjs';
import {Test1016VoiceSession} from '../src/test1016-voice-session.mjs';

test('room transfer preserves witnessed function across top-three eviction, without a fixed object count or an invented swap',()=>{
  const m=new AgenticPuzzleMemory({persist:false});
  const movement=(kind,before,after)=>({target_id:kind,kind,field:'actor.location',before,after});
  const note=(id,color,effects)=>({id,fact:{id,kind:'lever',color,effects},keywords:[],context:'',links:[]});
  const toggle=id=>({target_id:id,kind:'bridge',field:'property.bEffectActive',before:false,after:true});
  const entries=[note('one','silver',[movement('agent','A','B'),movement('character','B','A')]),
    note('two','umber',[toggle('one bridge'),toggle('second bridge')]),note('three','umber',[toggle('sole bridge')]),
    note('four','lime',[movement('agent','C','D'),movement('character','E','F')]),note('five','violet',[])];
  for(const n of entries)m.notes.set(n.id,n);
  const context=m.export('', ['five','four','three']);
  assert.equal(context.notes.some(n=>n.id==='one'),false);assert.ok(memoryEvidenceIds(context).includes('one'));
  assert.deepEqual(context.witnessed_patterns.map(p=>[p.color,p.effect,p.witness_count]),
    [['silver','companions_exchanged_positions',1],['umber','bridge.bEffectActive=true',2]]);
  assert.equal(context.witnessed_patterns[1].observed_target_count_varied,true);
  assert.deepEqual(witnessedPatterns([]),[]);
});

function episode(id=1,color='amber') {
  return {episode_id:'experience:'+id,trigger_sequence:id,last_sequence:id+1,game_time_seconds:id,
    scope_ids:['first-room'],closed_by:'window_elapsed',semantics:'witnessed_action_window_not_causal_proof',
    target_metadata:{kind:'lever',color,valid:true},
    action:{entity_id:'switch'+id,origin:'interaction',instigator_id:'agent',action_event_id:'run:'+id},
    action_result:{entity_id:'switch'+id,action_event_id:'run:'+id,outcome:'accepted'},
    changes:[{entity_id:'effect'+id,before:{metadata:{kind:'bridge'},state:{'property.bEffectActive':'False'}},
      after:{metadata:{kind:'bridge'},state:{'property.bEffectActive':'True'}}}]};
}
function scene(records=[]) {
  return {map_instance_id:'map',known_objects:[],available_actions:[],agent_context:{agent_id:'agent',
    observation_session:'run',experience_sequence:1000,active_scope_ids:['first-room'],
    related_episodes:records.map(e=>({episode_id:e.episode_id,detail:JSON.stringify(e)}))}};
}
const archive=records=>({session_id:'run',agent_id:'agent',action_episodes:records});

test('accepted witnesses become factual notes including hazard and geometry changes without changing source',()=>{
  const ep=episode(),raw=structuredClone(ep),m=new AgenticPuzzleMemory({persist:false});
  ep.changes[0].before.state['property.bHazardRunning']='True';ep.changes[0].after.state['property.bHazardRunning']='False';
  ep.changes[0].before.state['component.Platform.location']='0,0,0';ep.changes[0].after.state['component.Platform.location']='0,0,600';
  m.observe(scene([ep]));const note=m.export('').notes[0];
  assert.equal(note.fact.by,'ai');assert.equal(note.fact.effects.length,3);assert.equal(note.fact.causal_rule,false);
  assert.equal(note.fact.effects.find(e=>e.field==='property.bHazardRunning').after,false);
  assert.equal(ep.action.action_event_id,raw.action.action_event_id);assert.equal(ep.changes[0].before.state['property.bEffectActive'],'False');
  m.observe(scene([ep]));assert.equal(m.notes.size,1);assert.equal(m.notes.get(ep.episode_id).version,1);
});

test('same-observer archive recovers an older relevant experience beyond the engine top three and recent shortlist',async()=>{
  const records=Array.from({length:30},(_,i)=>episode(i+1));
  const m=new AgenticPuzzleMemory({persist:false,readArchive:async()=>archive(records)});
  let supplied;
  const result=await m.prepare(scene([records[29]]),{query:'지난 방에서 다리를 만든 경험',organize:async input=>{
    supplied=input;return {notes:[{id:'experience:1',context:'첫 방에서 레버 조작 뒤 다리가 활성화됐다.',
      keywords:['통로 연결','다리 생성'],links:['experience:2']}],selected_ids:['experience:1']};
  }});
  assert.equal(supplied.catalog.length,30);assert.equal(supplied.candidates.length,16);
  assert.equal(result.notes[0].id,'experience:1');assert.equal(result.notes[0].fact.effects[0].after,true);
  assert.equal(result.notes[0].version,2);assert.equal(result.notes[1].id,'experience:2');
  assert.ok(m.retrieve('다리 생성',1)[0].keywords.includes('다리 생성'));
});

test('new evidence evolves context and links but the model cannot edit engine facts or fabricate source IDs',async()=>{
  const e=episode(),m=new AgenticPuzzleMemory({persist:false,readArchive:async()=>archive([])}),o=scene([e]);
  const result=await m.prepare(o,{organize:async()=>({notes:[{id:e.episode_id,context:'공통 결과를 확인한 경험',
    keywords:['다리'],links:[],fact:{effects:[]}}],selected_ids:[e.episode_id]})});
  assert.equal(result.notes[0].fact.effects.length,1);
  await m.prepare(o,{organize:async()=>({notes:[{id:'invented',context:'invented',keywords:[],links:[]}],selected_ids:['invented']})});
  assert.equal(m.notes.has('invented'),false);
  await m.prepare(o,{organize:async()=>({notes:[{id:e.episode_id,context:'bad link',keywords:[],links:['missing']}],selected_ids:[]})});
  assert.notEqual(m.notes.get(e.episode_id).context,'bad link');
});

test('room transitions retain learned witnesses; a new map instance clears the old session memory',()=>{
  const m=new AgenticPuzzleMemory({persist:false}),o=scene([episode()]);m.observe(o);
  o.agent_context.active_scope_ids=['next-room'];o.agent_context.related_episodes=[];m.observe(o);
  assert.equal(m.export('').notes[0].id,'experience:1');assert.equal(m.export('').room_memories[0].episode_ids[0],'experience:1');
  o.map_instance_id='another-map';m.observe(o);assert.equal(m.notes.size,0);assert.equal(m.rooms.size,0);
});

test('foreign archives, rejected outcomes and evidence newer than the current observation stay out',async()=>{
  const o=scene(),future=episode(1100),rejected=episode(3);rejected.action_result.outcome='rejected';
  const m=new AgenticPuzzleMemory({persist:false,readArchive:async()=>archive([future,rejected])});
  await m.prepare(o);assert.equal(m.notes.size,0);
  const foreign=new AgenticPuzzleMemory({persist:false,readArchive:async()=>({...archive([episode()]),agent_id:'other-agent'})});
  await foreign.prepare(o);assert.equal(foreign.notes.size,0);
});

test('interruption and map change fence pending semantic edits and never grant actions',async()=>{
  const m=new AgenticPuzzleMemory({persist:false,readArchive:async()=>archive([])}),o=scene([episode()]);
  let release;const waiting=new Promise(r=>{release=r;});
  const pending=m.prepare(o,{organize:async()=>{await waiting;return {notes:[],selected_ids:['experience:1']};}});
  await new Promise(r=>setImmediate(r));
  m.observe({...scene(),map_instance_id:'new'});release();const result=await pending;
  assert.equal(result.notes.length,0);assert.equal(result.available_actions,undefined);
});

test('dialogue accepts only supplied memory evidence and explicitly distinguishes experienced past from new proposals',async()=>{
  const s=new Test1016VoiceSession({});let request;
  s.client={chat:{completions:{create:async body=>{request=body;return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({
    mode:'offer',text:'지난 방에서는 레버를 당긴 뒤 다리가 생겼어. 이번엔 내 쪽을 맡을까?',
    offered_lever:'current-switch',evidence_ids:['experience:1']})}}]};}}}};
  const data={witnessed_episodes:[],agentic_memory:{notes:[{id:'experience:1'}]},offerable_levers:[{id:'current-switch'}]};
  assert.equal((await s.reply(data)).evidence_ids[0],'experience:1');
  assert.match(request.messages[0].content,/이미 본 사실까지 모른다고 하지 않는다/);
  await assert.rejects(s.reply({...data,agentic_memory:{notes:[]}}),/invalid_dialogue_evidence/);
});

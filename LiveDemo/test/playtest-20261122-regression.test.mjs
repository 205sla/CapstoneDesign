import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {Test1016Dialogue} from '../src/coordinator/test1016-dialogue.mjs';
import {Test1016VoiceSession} from '../src/test1016-voice-session.mjs';
import {AgenticPuzzleMemory} from '../src/coordinator/agentic-puzzle-memory.mjs';
import {DialogueMemory} from '../src/coordinator/memory.mjs';
import {cooperativeDecision} from '../src/coordinator/cooperative-model.mjs';
import {CoordinatorRuntime} from '../src/coordinator/runtime.mjs';
import {routeExplanation,canDecideTest1016Turn} from '../src/coordinator/test1016-action.mjs';

async function until(f){for(let n=0;n<100;n++){if(f())return;await pause(5);}assert.fail('bounded regression wait');}
function episode(){return {episode_id:'experience:1',last_sequence:3,game_time_seconds:2,scope_ids:['atrium'],closed_by:'observation_gap',
 semantics:'witnessed_action_window_not_causal_proof',target_metadata:{kind:'lever',color:'purple',valid:true},
 action:{origin:'interaction',entity_id:'switch',instigator_id:'partner',action_event_id:'session:1'},
 action_result:{entity_id:'switch',action_event_id:'session:1',outcome:'accepted'},changes:[],physical_changes:[{
 entity_id:'partner',before:{metadata:{kind:'agent'},state:{'actor.location':'0,0,0'}},after:{metadata:{kind:'agent'},state:{'actor.location':'2000,400,100'}}}]};}
const scene=records=>({map_instance_id:'map',known_objects:[],agent_context:{agent_id:'partner',observation_session:'session',experience_sequence:20,
 active_scope_ids:['atrium'],related_episodes:records.map(r=>({episode_id:r.episode_id,detail:JSON.stringify(r)}))}});

test('a closed action retains witnessed relocation facts without a colour rule or execution authority',()=>{
 const ep=episode(),m=new AgenticPuzzleMemory({persist:false});m.observe(scene([ep]));
 assert.equal(m.notes.size,1);assert.equal(m.export('').notes[0].fact.effects[0].after,'2000,400,100');
 assert.equal(m.export('').notes[0].fact.causal_rule,false);
 const rejected=structuredClone(ep);rejected.episode_id='experience:2';rejected.action_result.outcome='rejected';
 m.observe(scene([rejected]));assert.equal(m.notes.size,1);
});

test('memory organization cannot delay retrieval or write into a new map',async()=>{
 const m=new AgenticPuzzleMemory({persist:false,readArchive:async()=>({})});let release;
 const o=scene([episode()]);const p=m.prepare(o,{query:'옮겨진 위치',background:true,organize:()=>new Promise(r=>release=r)});
 const retrieved=await p;assert.equal(retrieved.notes.length,1);await until(()=>release);
 const background=m.backgroundJob;m.observe({...scene([]),map_instance_id:'another-map'});
 release({notes:[{id:'experience:1',context:'old',keywords:[],links:[]}],selected_ids:['experience:1']});await background;
 assert.equal(m.notes.size,0);assert.equal(m.rooms.size,0);
});

test('an unbound request asks instead of allowing a second planner to invent its target',async()=>{
 const u={utterance_id:'u',speaker:'user',text:'가리킨 곳을 맡아줘',order:1};let calls=0;
 const input={trigger:'user',reference_tracking:true,identity:{},ledger:{},dialogue:[u],user_turns:[u],assistant_turns:[],
 invalidated:[],recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
 observation:{objects:[{id:'control',label:'장치',kind:'waypoint',state:{},position:[0,0,0]}],affordances:[]}};
 const model={model:'offline',reasoningEffort:null,diagnose:()=>{},timeoutMs:1000,url:'http://unused',
 fetch:async()=>{calls++;return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
 intent:'request',basis:'direct',meaning:'대상 미확정',timing:'now',evidence_ids:['u'],question:'',next_step:null,resolved_target_ids:[]})}}]}));}};
 const answer=await cooperativeDecision(model,input);assert.equal(answer.intent,'ask');assert.equal(answer.plan,null);assert.equal(calls,1);
});

for(const authorized of [false,true])test(`ordinary reply intent reaches the same action AI only with delegated authority: ${authorized}`,async()=>{
 let offers=0,kicks=0;const fake={closed:false,inputs:new Map(),generation:0,lastKey:null,diagnose:()=>{},
 coordinator:{memory:{add:x=>x},cooperation:{objective:authorized?{state:'available'}:null,receipt:()=>{},assistant:()=>offers++,kick:()=>kicks++}},
 turnVoice:{speak:async()=>true}};
 await Test1016Dialogue.prototype.deliver.call(fake,'reply',async()=>({mode:'reply',text:'먼저 확인할 수 있는 장치를 맡을게.'}));
 assert.equal(offers,Number(authorized));assert.equal(kicks,Number(authorized));
});

test('empty input does not repeat a question already started on the speaker',async()=>{
 const q={id:'one',question:'앞선 부탁을 계속할지 알려줘.'};let spoken=0;
 const f={closed:false,inputs:new Map(),seen:new Set(),operationsAtOnset:new Map(),generation:0,lastKey:null,
 config:{maxTranscriptEvents:100},diagnose:()=>{},coordinator:{operation:null,holdVoiceInput:()=>{},releaseVoiceInput:()=>{},
 memory:{add:x=>x},cooperation:{openQuestion:q,holdFailedInput:()=>{},receipt:()=>{}}},
 turnVoice:{speak:async(_text,_signal,_valid,onStart)=>{spoken++;onStart?.();return true;}}};
 for(const name of ['interrupt','transcriptionStarted','release','rejectTranscription','schedule','ask','deliver'])f[name]=Test1016Dialogue.prototype[name];
 for(let id=0;id<5;id++){f.transcriptionStarted({id});f.rejectTranscription({id,reason:'no_recognized_speech'});await pause(0);}
 assert.equal(spoken,1);
});

test('rejected speech is logged and regenerated once; Latin object labels in Korean remain valid',async()=>{
 const events=[],s=new Test1016VoiceSession({});let calls=0;
 s.executor={diagnose:(event,data)=>events.push({event,data})};
 s.client={chat:{completions:{create:async()=>{calls++;return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({
 mode:'reply',text:calls===1?'not a Korean reply':'Gate A는 아직 닫혀 있어.',offered_lever:null,evidence_ids:[],continuity:null})}}]};}}}};
 const line=await s.reply({});assert.equal(calls,2);assert.equal(line.text,'Gate A는 아직 닫혀 있어.');
 assert.equal(events[0].event,'turn_voice.reply_rejected');
 s.client.chat.completions.create=async()=>({choices:[{finish_reason:'stop',message:{content:'{"mode":"reply","text":"まだノ","evidence_ids":[]}'}}]});
 await assert.rejects(()=>s.reply({}),/invalid_dialogue_language/);
});

test('conversation continuity survives the rolling window but cannot invent source IDs or permissions',()=>{
 const m=new DialogueMemory({maxUtterances:4});const first=m.add({speaker:'user',text:'같이 출구까지 가자.'});
 m.rememberConversation({text:'사용자는 공동 도착을 원한다.',source_ids:[first.utterance_id]},[first]);
 for(let n=0;n<12;n++)m.add({speaker:'assistant',text:'장치를 확인 중이야.'});
 assert.equal(m.utterances.length,4);assert.match(m.conversationContext().text,/공동 도착/);
 m.rememberConversation({text:'made up',source_ids:['forged']},[]);assert.doesNotMatch(m.conversationContext().text,/made up/);
 m.rememberConversation({text:'',source_ids:[]},[]);assert.equal(m.conversationContext().text,'');
 m.clear();assert.equal(m.conversationContext(),null);
});

test('voice reconnect retains semantic handoff without resuming an old command',async t=>{
 const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock',COORD_TEST1016_TURNS:'1',COORD_COOPERATIVE_PLAY:'1'},
 actionModel:{cooperate:async i=>({intent:'keep',basis:'information',plan:null,proposal_id:null,evidence_ids:i.user_turns.map(u=>u.utterance_id),question:'',release:false,next_step:null})}});
 t.after(()=>runtime.close());const voice={reply:async()=>({mode:'quiet',text:''}),speak:async()=>true};
 const first=runtime.createDialogue({turnVoice:voice}),c=runtime.coordinator;
 c.memory.add({speaker:'user',text:'서로 담당을 나누자.'});
 c.cooperation.openQuestion={id:'pending',question:'어느 장치를 맡을까?',source_turns:[],candidate_ids:[],task:{command_id:'old'},createdAt:performance.now(),floor_order:0};
 first.dispose();assert.equal(c.cooperation.openQuestion,null);
 assert.equal(c.cooperation.voiceContinuation.question.question,'어느 장치를 맡을까?');
 runtime.createDialogue({turnVoice:voice});await pause(20);
 assert.equal(runtime.coordinator,c);assert.equal(c.memory.utterances[0].text,'서로 담당을 나누자.');
 assert.equal(c.operation,null);assert.match(c.cooperation.voiceContinuation.permission,/requires_new_user_confirmation/);
 assert.equal(canDecideTest1016Turn({test1016_turns:true,trigger:'user',user_turns:[{text:'이어가자'}],voice_resume_context:c.cooperation.voiceContinuation,ledger:{}}),false);
 c.cancel();assert.equal(c.cooperation.voiceContinuation,null);
});

test('speech input is refreshed after archive retrieval instead of reusing the old position',async t=>{
 let payload,reads=0;
 const runtime=new CoordinatorRuntime({env:{COORDINATOR_MODE:'mock',COORD_TEST1016_TURNS:'1',COORD_COOPERATIVE_PLAY:'1'},actionModel:{cooperate:async()=>null}});
 t.after(()=>runtime.close());const c=runtime.coordinator,observe=c.observe.bind(c);
 c.observe=async(...args)=>{const o=await observe(...args);reads++;o.known_objects[0].position=[reads*100,0,0];return o;};
 const d=runtime.createDialogue({turnVoice:{reply:async p=>{payload=p;return {mode:'reply',text:'현재 위치로 다시 확인했어.'};},speak:async()=>true}});
 c.cooperation.agentMemory={observe:()=>{},prepare:async()=>{await pause(10);return {notes:[]};},export:()=>({notes:[]}),cancelOrganization:()=>{}};
 d.converse('reply');await until(()=>payload);
 assert.ok(payload.scene.objects[0].position[0]>=200);
});

test('blocked reports an unconfirmed safe route rather than claiming an invisible path',()=>{
 const answer=routeExplanation({state:{kind:'lever',color:'red',interaction_actor:'ai',approach_route:'blocked'}});
 assert.match(answer,/경로를 확인하지 못/);assert.doesNotMatch(answer,/길이 안 보여/);
});

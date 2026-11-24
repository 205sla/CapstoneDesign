import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {cooperativeDecision} from '../../../../LiveDemo/src/coordinator/cooperative-model.mjs';
import {AgenticPuzzleMemory} from '../../../../LiveDemo/src/coordinator/agentic-puzzle-memory.mjs';
import {Test1016VoiceSession} from '../../../../LiveDemo/src/test1016-voice-session.mjs';
import {Test1016Dialogue} from '../../../../LiveDemo/src/coordinator/test1016-dialogue.mjs';
import {routeExplanation} from '../../../../LiveDemo/src/coordinator/test1016-action.mjs';
const out=path.resolve('Docs/Reports/20261122/PlaySession'),ev=path.join(out,'evidence'),rows=[];
for(const n of (await fs.readdir(ev)).filter(n=>/^events-/.test(n)).sort())for(const s of (await fs.readFile(path.join(ev,n),'utf8')).trim().split('\n'))rows.push(JSON.parse(s));
const results=[];
const record=(name,data)=>results.push({name,...data});

// Feed the recorded genuine responses through today's unchanged adapter. No model call.
const evalId='e052ab2e-fe32-495d-b4db-385cde6fc59d';
const input=rows.find(r=>r.event==='cooperation.evaluation_started'&&r.data.evaluation_id===evalId).data.input;
const calls=rows.filter(r=>r.event==='model.cooperative_request'&&r.data.evaluation_id===evalId);
const replies=calls.map(c=>({kind:c.data.kind,result:rows.find(r=>r.event==='model.cooperative_response'&&r.data.call_id===c.data.call_id).data.result}));
let index=0,error;
const model={backend:'openai',model:'offline-recorded',reasoningEffort:'high',timeoutMs:2000,maxBytes:2e6,
 diagnose:()=>{},fetch:async(_url,options)=>{const body=JSON.parse(options.body),reply=replies[index++];assert.equal(body.response_format.json_schema.name,reply.kind);return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(reply.result)}}]}));}};
try{await cooperativeDecision(model,structuredClone(input));}catch(e){error=e.code??e.message;}
assert.equal(error,'cooperation_referent_changed');
record('recorded_portfolio_request_replay',{expected:'cooperation_referent_changed',actual:error,calls:index,
 meaning_targets:replies.find(x=>x.kind==='cooperative_meaning').result.resolved_target_ids,
 planned_target:replies.find(x=>x.kind==='cooperative_plan').result.plan.steps[0].target_id});

// Compare the saved blue episodes with their actual accepted results re-associated only in RAM.
const archive=JSON.parse(await fs.readFile(path.join(ev,'agent-current-state-final.json'),'utf8'));
const details=JSON.parse(await fs.readFile(path.join(out,'details.json'),'utf8'));
const blue=archive.action_episodes.filter(e=>e.target_metadata.color==='blue');
const scene={map_instance_id:'offline',known_objects:[],agent_context:{agent_id:archive.agent_id,observation_session:archive.session_id,
 experience_sequence:archive.experience_sequence,active_scope_ids:[]}};
const a=new AgenticPuzzleMemory({persist:false}),b=new AgenticPuzzleMemory({persist:false});
for(const ep of blue){a.ingest(ep,scene);const raw=details.blue_actions.find(r=>r.type==='action_result'&&r.action_event_id===ep.action.action_event_id);assert.ok(raw);const withResult=structuredClone(ep);withResult.action_result={entity_id:raw.source_key,action_event_id:raw.action_event_id,outcome:raw.outcome,reason:raw.reason};b.ingest(withResult,scene);}
assert.equal(a.notes.size,0);assert.equal(b.notes.size,5);
record('blue_episode_result_join',{original_notes:a.notes.size,actual_result_reassociated_notes:b.notes.size,
 original_episodes:blue.map(e=>({id:e.episode_id,closed_by:e.closed_by,has_result:!!e.action_result,changes:e.changes.length})),
 limitation:'Result association alone does not restore missing before/after location effects; this is an in-memory diagnostic comparison, not a fix.'});

// Real delivery code routes a reply to history but never to offer/intent extraction.
const promised=rows.find(r=>r.sequence===2762).data;let assisted=0,kicked=0,receipts=0;
const fake={closed:false,inputs:new Map(),generation:0,lastKey:null,diagnose:()=>{},
 coordinator:{memory:{add:x=>({...x,utterance_id:'offline'})},cooperation:{receipt:()=>receipts++,assistant:()=>assisted++,kick:()=>kicked++}},
 turnVoice:{speak:async()=>true}};
await Test1016Dialogue.prototype.deliver.call(fake,promised.key,async()=>({text:promised.text,mode:promised.mode}));
assert.equal(receipts,1);assert.equal(assisted,0);assert.equal(kicked,0);
record('promise_in_reply_mode',{text:promised.text,mode:promised.mode,history_receipts:receipts,offer_or_intent_extractions:assisted,execution_kicks:kicked});

// Demonstrate output validation accepts the exact malformed phrase in the record.
const voice=new Test1016VoiceSession({});
voice.client={chat:{completions:{create:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({mode:'offer',text:'まだノ',offered_lever:null,evidence_ids:[]})}}]})}}};
const bad=await voice.reply({offerable_levers:[],witnessed_episodes:[]});assert.equal(bad.text,'まだノ');
record('malformed_language_validation',{accepted:bad,limitation:'Stubbed recorded text checks validation, not why the provider generated that text.'});

// Native move logs provide both dispatch destination and the physical arrival.
const log=await fs.readFile(path.join(ev,'CapstoneDesign.log'),'utf8');
const operation='9b94dbe7-b92f-45ca-96f7-e2ac8579e333';
const move=log.split('\n').find(x=>x.includes('PuzzleLabAI move:')&&x.includes(operation));
const arrived=log.split('\n').find(x=>x.includes('PuzzleLabAI arrival:')&&x.includes(operation));
const vector=(s,label)=>{const m=s.match(new RegExp(label+'=X=([-\\d.]+) Y=([-\\d.]+) Z=([-\\d.]+)'));assert.ok(m,label);return m.slice(1).map(Number);};
const destination=vector(move,'destination'),dispatchPlayer=vector(move,'target'),actual=vector(arrived,'pawn'),currentPlayer=vector(arrived,'goal');
const distance2=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
assert.ok(distance2(actual,destination)<1);assert.ok(distance2(actual,dispatchPlayer)<300);assert.ok(distance2(actual,currentPlayer)>300);
record('player_arrival_changes_goal',{operation,destination,dispatchPlayer,actual,currentPlayer,
 distance_to_dispatch_destination_cm:distance2(actual,destination),distance_to_dispatch_player_cm:distance2(actual,dispatchPlayer),
 distance_to_current_player_cm:distance2(actual,currentPlayer),threshold_cm:300,
 conclusion:'The pawn reached its commanded destination, but arrival was checked against the moved player.'});

// Examine asset bytes without importing or saving them in Unreal.
const assetPaths=[...new Set(log.split('\n').filter(s=>s.includes('Invalid value for PACKAGE_FILE_TAG')).map(s=>s.match(/Package is unloadable: (.+?)\. Reason:/)?.[1]).filter(Boolean))];
const assets=[];for(const file of assetPaths){const bytes=await fs.readFile(file);assets.push({file,bytes:bytes.length,zero_prefix_bytes:bytes.findIndex(x=>x!==0),all_zero:bytes.every(x=>x===0),first_four_hex:bytes.subarray(0,4).toString('hex')});}
for(const asset of assets){const relative=path.relative(process.cwd(),asset.file).replaceAll('\\','/');
 const pointer=execFileSync('git',['show','HEAD:'+relative],{encoding:'utf8'});asset.expected_lfs_sha256=pointer.match(/oid sha256:(\w+)/)?.[1];
 asset.actual_sha256=createHash('sha256').update(await fs.readFile(asset.file)).digest('hex');asset.matches_committed_lfs=asset.actual_sha256===asset.expected_lfs_sha256;}
record('unloadable_asset_bytes',{assets,limitation:'Physical zero bytes and committed LFS hash mismatch are confirmed; the write/download operation that caused them is not recorded.'});

const fixed=routeExplanation({state:{kind:'lever',interaction_actor:'ai',color:'green',approach_route:'blocked'}});
assert.ok(fixed.includes('걸어갈 길이 안 보여'));
record('blocked_becomes_visual_claim',{actual:fixed,source:'deterministic routeExplanation; no dialogue model needed'});

// The coordinator suppresses its repeat notification; the voice adapter asks again anyway.
const question={id:'same-question',question:'마지막 말을 잘 듣지 못했어. 앞서 부탁한 일을 이어 할지, 바꿀지 알려줘.'};let spokenQuestions=0;
const repeat={closed:false,inputs:new Map(),seen:new Set(),operationsAtOnset:new Map(),generation:0,lastKey:null,
 config:{maxTranscriptEvents:100},diagnose:()=>{},
 coordinator:{operation:null,holdVoiceInput:()=>{},releaseVoiceInput:()=>{},memory:{add:x=>({...x,utterance_id:'offline-question'})},
  cooperation:{openQuestion:question,holdFailedInput:()=>{},receipt:()=>{}}},turnVoice:{speak:async()=>{spokenQuestions++;return true;}}};
for(const name of ['interrupt','transcriptionStarted','release','rejectTranscription','schedule','ask','deliver'])repeat[name]=Test1016Dialogue.prototype[name];
for(let id=1;id<=5;id++){repeat.transcriptionStarted({id:String(id)});repeat.rejectTranscription({id:String(id),reason:'no_recognized_speech'});await new Promise(resolve=>setImmediate(resolve));}
assert.equal(spokenQuestions,5);record('same_question_repeated_after_empty_input',{failures:5,question_ids:1,spokenQuestions});

await fs.writeFile(path.join(out,'root-cause-probes.json'),JSON.stringify({network_calls:0,product_edits:0,checks:results},null,2));
console.log(JSON.stringify({checks:results.length,results},null,2));

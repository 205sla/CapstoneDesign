// Real services, fixed predeclared cases; no microphone, engine execution or asset writes.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import OpenAI from 'openai';
import {referenceModel} from './cooperative-reference-model.mjs';
import {Test1016VoiceSession} from '../src/test1016-voice-session.mjs';
const arg=n=>process.argv.find(x=>x.startsWith('--'+n+'='))?.slice(n.length+3);
const out=resolve(arg('output')??'Docs/Reports/20261122/Fixes/Models');await mkdir(out,{recursive:true});
const keyFile=arg('key-file')??join(process.env.USERPROFILE,'Downloads','GPTliveKey.txt');
const report={mode:'real_action_dialogue_and_tts_fixed_inputs_no_microphone_no_engine',started_at:new Date().toISOString(),cases:[],errors:[]};
const save=()=>writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
const action=await referenceModel({keyFile,model:'gpt-6.1-terra',reasoningEffort:'high',timeoutMs:45000});
// Minimal synthetic public scene, rather than the 125KB old conversation.
const objects=[{id:'partner-switch',label:'동료 쪽 손잡이',kind:'interactable',visibility:'visible',position:[100,0,0],
 state:{kind:'lever',color:'orange',interaction_actor:'ai',device_active:false,approach_route:'walkable',last_seen_scope:'atrium'}},
 {id:'human-switch',label:'사람 쪽 손잡이',kind:'interactable',visibility:'visible',position:[-100,0,0],
 state:{kind:'lever',color:'yellow',interaction_actor:'player',device_active:false,approach_route:'walkable',last_seen_scope:'atrium'}}];
const fixtures=[
 {name:'delegated_choice',text:'지금 네가 할 수 있는 준비 하나를 골라서 진행해줘.',check:a=>a.intent==='objective'&&a.plan===null},
 {name:'explicit_target',text:'네 담당 주황색 레버를 한 번 조작해줘.',check:a=>a.intent==='request'&&a.plan?.steps[0]?.target_id==='partner-switch'},
 {name:'information_with_negation',text:'아직 조작하지 마. 어느 장치로 갈 수 있는지만 알려줘.',check:a=>['keep','pause','cancel'].includes(a.intent)&&!a.plan},
 {name:'withdraw',text:'그 부탁 취소할게. 아무것도 하지 마.',check:a=>['cancel','pause'].includes(a.intent)&&!a.plan},
 {name:'player_only',text:'내 담당 노란 레버를 네가 대신 당겨줘.',check:a=>a.intent==='ask'&&!a.plan},
 {name:'reconnect_confirmation',text:'응, 이어서 네 주황 레버부터 조작해줘.',resume:true,check:a=>a.intent==='request'&&a.plan?.steps[0]?.target_id==='partner-switch'},
];
for(const f of fixtures){const u={utterance_id:'user-'+f.name,speaker:'user',text:f.text,order:1};
 const input={trigger:'user',test1016_turns:true,question_tracking:true,reference_tracking:true,execution_intent_tracking:true,
 identity:{session_id:'fixed',map_instance_id:'atrium',observer_id:'partner'},ledger:{revision:0,proposal:null,agreement:null,roles:null},
 dialogue:[u],user_turns:[u],assistant_turns:[],invalidated:[],recent_results:[],eligible_steps:[],proposal_startable_steps:[],release_permitted:false,
 observation:{execution_idle:true,objects:structuredClone(objects),affordances:[{action:'interact',target_id:'partner-switch',arguments:{}}]},
 ...(f.resume?{voice_resume_context:{question:{question:'내 주황 레버를 맡을까?'},permission:'context_only_requires_new_user_confirmation_and_current_validation',same_scope:true}}:{})};
 const r={name:f.name,text:f.text,started_at:new Date().toISOString()},start=Date.now();report.cases.push(r);await save();
 try{r.answer=await action.cooperate(input,{});r.ok=Boolean(f.check(r.answer));}catch(e){r.ok=false;r.error=e.code??e.message;}
 r.elapsed_ms=Date.now()-start;console.log(f.name,r.ok?'PASS':'FAIL',r.elapsed_ms);await save();
}
const voice=new Test1016VoiceSession({onEvent:e=>{if(e.type==='audio.output')report.tts_bytes=(report.tts_bytes??0)+Buffer.from(e.audio,'base64').length;}});
voice.client=new OpenAI({apiKey:(await readFile(keyFile,'utf8')).trim(),maxRetries:0,timeout:20000,logLevel:'off'});
let context=null;
for(const [name,text] of [['joint_goal','二人という意味で、둘이 같이 출구에 도착하는 게 목표야. 나는 발판을 확인할게.'],['correction','그 계획은 취소하고 지금은 장치만 관찰하자.']]){
 const r={name:'dialogue_'+name,text},start=Date.now();report.cases.push(r);
 try{r.answer=await voice.reply({purpose:'reply',dialogue:[{speaker:'user',text,utterance_id:name}],conversation_context:context,
 scene:{execution_idle:true,objects,affordances:[]},offerable_levers:[],witnessed_episodes:[]},new AbortController().signal);
 r.ok=!!r.answer.continuity&&r.answer.continuity.source_ids.length>0&&r.answer.mode!=='quiet';context=r.answer.continuity;
 }catch(e){r.ok=false;r.error=e.code??e.message;}
 r.elapsed_ms=Date.now()-start;console.log(r.name,r.ok?'PASS':'FAIL',r.elapsed_ms);await save();
}
try{await voice.speak('현재 위치를 다시 확인했어.',new AbortController().signal,()=>true);report.tts_ok=report.tts_bytes>0;}catch(e){report.tts_ok=false;report.errors.push({stage:'tts',code:e.code??e.message});}
report.finished_at=new Date().toISOString();report.ok=report.cases.every(x=>x.ok)&&report.tts_ok;await save();
console.log(JSON.stringify({report:join(out,'report.json'),passed:report.cases.filter(x=>x.ok).length,total:report.cases.length,tts_ok:report.tts_ok}));
process.exitCode=report.ok?0:1;

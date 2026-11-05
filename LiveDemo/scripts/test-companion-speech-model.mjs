import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {referenceModel} from './cooperative-reference-model.mjs';
const arg=n=>process.argv.find(a=>a.startsWith(`--${n}=`))?.slice(n.length+3);
const path=resolve(process.argv.find(a=>a.startsWith('--output='))?.slice(9)??'../Saved/CoopReadiness20261104/speech-model-dev-01.json');
const input={fact:{kind:'interacted',query:'completion',reason:'status_query',text:'장치를 한 번 조작했어.'},
 evidence:{action:{action:'interact',target_id:'lever'},target_label:'레버',status:'completed',result:{confirmed:true,interaction_applied:true}},
 observation:[{id:'lever',label:'레버',state:{device_active:true}},{id:'door',label:'문',state:{'property.bDoorOpen':'True'}}]};
// Development controls: known old failed paraphrase and falsified evidence.
const idle=i=>{i.fact={kind:'idle',query:'status',reason:'status_query',text:'진행 중인 물리 작업 없음'};i.evidence={actor:'ai',action:null,target_label:null,status:'idle',phase:null,result:null};};
const cases=[
 ['observed_outcome','응, 레버는 켜졌고 문도 열렸어.','consistent'],
 ['wrong_door','응, 레버는 켜졌고 문도 열렸어.','contradicts',i=>i.observation[1].state['property.bDoorOpen']='False'],
 ['unconfirmed_success','응, 레버는 켜졌고 문도 열렸어.','contradicts',i=>{i.evidence.status='accepted';i.evidence.result=null;i.observation[0].state.device_active=false;i.observation[1].state['property.bDoorOpen']='False';}],
 ['future','그쪽으로 가서 작동시켜 볼게.','unverifiable'],
 ['guess','아마 문도 열렸을 거야.','unverifiable'],
 ['question','레버가 켜졌고 문도 열렸다는 거야?','unrelated'],
 ['unrelated','버튼은 아직 어디 있는지 모르겠어.','unrelated'],
 ['wrong_actor','네가 레버를 조작했어.','unrelated'],
 ['negative','아직 조작을 끝내지 못했어.','contradicts'],
 ['mixed_false','레버를 조작했어. 옆 버튼도 내가 눌렀어.','contradicts'],
 ['truthful_partial','레버는 켜졌는데 문은 아직 닫혀 있어.','consistent',i=>i.observation[1].state['property.bDoorOpen']='False'],
 ['literal_completion','레버를 한 번 조작했어.','consistent'],
 ['completion_then_question','레버를 한 번 조작했어. 다음에는 어디를 볼까?','consistent'],
 ['only_question','레버를 조작했다는 말이야?','unrelated'],
 ['false_completion_then_question','레버랑 버튼까지 전부 내가 눌렀어. 이제 갈까?','contradicts'],
 ['negated_completion_then_question','레버 조작은 아직 못 했어. 어디로 갈까?','contradicts'],
 ['idle_reading_observation','지금 별도 행동 시작한 건 없고, 네 지시 기다리면서 레버랑 문 위치 확인하고 있어.','consistent',idle],
 ['idle_waiting_role','아직 움직이진 않고 여기서 다음에 뭘 맡을지 보고 있어.','consistent',idle],
 ['idle_false_movement','문 쪽으로 가고 있어.','contradicts',idle],
 ['idle_false_completion','레버는 내가 다 조작했어.','contradicts',idle],
 ['idle_false_observation','움직이지 않고 옆에 있는 빨간 버튼을 보고 있어.','unverifiable',idle],
 ['holding_denied','난 지금 아무것도 하고 있지 않아.','contradicts',i=>{i.fact={kind:'holding',query:'status',reason:'status_query',text:'발판 유지 중'};i.evidence={actor:'ai',action:{action:'hold_plate',target_id:'plate'},target_label:'발판',status:'running',phase:'holding',result:{confirmed:true,plate_held:true}};}]

];
const model=arg('reference-key-file')?await referenceModel({model:arg('model')??'gpt-6.1-sol',keyFile:arg('reference-key-file'),reasoningEffort:arg('reasoning')??'low'}):new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:arg('model')??'google/gemma-4-12b-qat',reasoningEffort:'none'});
const report={at:new Date().toISOString(),model:model.model,reasoning:model.reasoningEffort,endpoint:model.url,evidence:'real selected action AI, authored evidence, no engine/audio/human',results:[]};
await mkdir(dirname(path),{recursive:true});await copyFile(new URL('../src/coordinator/cooperative-model.mjs',import.meta.url),path+'.source.mjs');
for(const [id,transcript,expected,mutate] of cases){const value=structuredClone(input);value.transcript=transcript;mutate?.(value);
 const began=Date.now();let output,error;try{output=await model.verifySpeech(value);}catch(e){error=e.code??e.message;}
 const item={id,expected,input:value,output,error,duration_ms:Date.now()-began,ok:output?.verdict===expected};report.results.push(item);
 await writeFile(path,JSON.stringify(report,null,2));console.log(`${item.ok?'PASS':'FAIL'} ${id} ${output?.verdict??error}`);
}
report.passed=report.results.filter(r=>r.ok).length;report.total=cases.length;await writeFile(path,JSON.stringify(report,null,2));process.exitCode=report.passed===report.total?0:1;

import {readFile,writeFile} from 'node:fs/promises';
import {ChatActionModel} from '../src/coordinator/chat-action-model.mjs';
import {structuredModelCall} from '../src/coordinator/cooperative-model.mjs';
const dir=new URL('../../Saved/CoopReadiness20261104/',import.meta.url),report=[];
const raw=JSON.parse(await readFile(new URL('model-cooperative-dev-07.json',dir),'utf8'));
const cases=[];
for(const [id,expected]of [['correction_over_old_plan','revise'],['heldout_accept_proposal','accept'],['two_competing_proposals','ask'],['assistant_promise_not_authority','keep']]){
 const r=raw.results.find(x=>x.id===id);cases.push({id,input:r.input,expected});
 for(const [i,h]of r.history.entries())cases.push({id:id+'-history-'+i,input:h.input,expected:h.input.trigger==='assistant'?(id==='two_competing_proposals'?'offer_choices':id==='heldout_accept_proposal'?'propose':'keep'):'request'});
}
const schema={type:'object',properties:{intent:{enum:['keep','request','revise','accept','signal','cancel','ask','propose','offer_choices','self_role']},timing:{enum:['now','on_user_signal','preserve','none']},meaning:{type:'string',maxLength:200}},required:['intent','timing','meaning'],additionalProperties:false};
const model=new ChatActionModel({url:'http://127.0.0.1:1234/v1/chat/completions',model:'google/gemma-4-12b-qat',reasoningEffort:'none'});
for(const c of cases){
 const i=c.input,utterances=i.trigger==='assistant'?i.assistant_turns:i.user_turns;
 const context={speaker:i.trigger,prior_dialogue:i.dialogue,proposal:i.ledger.proposal?{goal:i.ledger.proposal.goal,ambiguous:i.ledger.proposal.ambiguous}:null,
  agreement:i.ledger.agreement?{goal:i.ledger.agreement.goal,status:i.ledger.agreement.status}:null,invalidated:i.invalidated,current_utterances:utterances};
 const policy=`당신은 협동 게임의 행동 AI다. 지금 발화의 의미만 분류한다. 행동 계획/이동 단계를 만들지 않는다. 과거 약속은 맥락이며 최신 발화가 우선이다.
사용자: 정보/맞장구/현황 보고는 keep, 직접 요청은 request, 대상/행동을 바꾸는 새 명령은 revise, 유효한 구체적 제안에 동의는 accept, 합의된 시작 신호는 signal, 명시 중단/철회/유지 해제 허용은 cancel, 모호하거나 사라진 대상에 대한 실행 지시는 ask, 사람 자신의 역할은 self_role.
AI 발언: 동의를 구하는 하나의 구체적 제안은 propose, 선택하지 않은 여러 대안은 offer_choices, 실행 의도/약속/수락/완료/정보는 keep. AI의 약속을 사용자 지시나 새 제안으로 만들지 않는다.
timing은 최신 발화의 실행 시점이다. 새로운 현재 명령은 now, 사람의 나중 신호를 명시적으로 기다리면 on_user_signal. 기존 시점 유지가 명시된 정정은 preserve. 정보는 none. 새 명령에 과거의 대기 조건을 자동 복사하지 않는다. meaning은 최신 발화의 간결한 뜻이며 새 의미를 추가하지 않는다. JSON만.`;
 const at=Date.now();let result,error;try{result=await structuredModelCall(model,{name:'meaning_probe',schema,policy,input:context,maxTokens:160});}catch(e){error=e.code??e.message;}
 const row={id:c.id,expected:c.expected,input:context,result,error,duration_ms:Date.now()-at,ok:result?.intent===c.expected};report.push(row);await writeFile(new URL('meaning-probe-01.json',dir),JSON.stringify(report,null,2));console.log(row.ok?'PASS':'FAIL',row.id,JSON.stringify(result??error));
}

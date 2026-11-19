import {randomUUID} from 'node:crypto';
import {roleToolForContext,validateRoleIntent} from '../coordinator/structured-role.mjs';
import {validateShape} from '../coordinator/contracts.mjs';
import {clarification,JevActionModel} from './decision.mjs';

const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const intentForAct={request_ai_action:'assign',human_intention:'self_role',ask_information:'keep',report_state:'keep',social:'keep',acknowledge:'keep',cancel_ai_task:'cancel',start_agreed_task:'signal',clarification_needed:'ask'};
export function decisionSchema(context){
 const role=structuredClone(roleToolForContext(context).parameters);
 // No verbatim copying or clause coverage. Enumerate assigned AI tasks so code
 // can reject unsupported cardinality instead of silently running a prefix.
 const shared={understanding:{type:'string',minLength:1,maxLength:250}};
 const reply=Object.fromEntries(['response_need','question'].map(k=>[k,role.properties[k]]));
 return {anyOf:[object({...shared,user_act:{enum:['request_ai_action']},
  ai_tasks:{type:'array',maxItems:8,items:object({goal:{enum:['approach','activate_once','maintain_contact']},target_id:{enum:[null,...context.objects.map(o=>o.id)]}})},
  ...Object.fromEntries(['activation','release_on','join_player_id','release_current_hold','hold_purpose'].map(k=>[k,role.properties[k]])),...reply}),
  object({...shared,user_act:{enum:Object.keys(intentForAct).filter(k=>k!=='request_ai_action'&&(k!=='start_agreed_task'||role.properties.intent.enum.includes('signal')))},...reply})]};
}

export const localDecisionPolicy=`한국어 협동 게임에서 현재 사용자 발화를 행동 의도로 해석한다. 마지막 사용자 메시지만 이번 지시다. reference_context와 reference_history는 지칭과 기존 합의를 이해하기 위한 자료다. 이전 요청을 이번 행동에 더하지 않는다. 원문을 출력하거나 절로 나누지 않는다.
understanding에 현재 발화의 의미를 짧게 풀어 쓴다: 누가 무엇을 해야 하는지, 단순 질문/보고인지, 행동이 여러 개인지, 시작 조건이 있는지를 먼저 구별한다. 사용자는 사람이고 대화 상대인 너는 AI다. 목적어나 이동 목적지로 등장하는 사람을 행동 주체로 혼동하지 않는다. 명령/부탁에서 생략된 주어는 대화 상대인 AI다. 이 요약은 실행 명령이나 원문 인용이 아니다.
user_act는 사용자의 발화 종류다. request_ai_action=AI에게 행동을 맡김. human_intention=사람 자신이 할 일을 정함. ask_information=사용자가 정보/능력/가정에 대한 답을 요구함. report_state=상태나 이미 한 일 보고. social=인사/연결 확인. acknowledge=맞장구 또는 새 행동 없이 현상 유지. cancel_ai_task=기존 AI 요청 철회. start_agreed_task=실제 시작 신호 대기 합의의 신호. clarification_needed=대상/필수 조건/뜻이 불분명하여 AI가 사람에게 확인해야 함. 사용자의 정보 질문 자체는 clarification_needed가 아니다. 정중한 행동 부탁과 능력 질문을 의미로 구별한다.
ai_tasks에는 이번 발화에서 AI에게 맡긴 행동을 빠짐없이 순서대로 넣는다. 사람 자신이 할 일과 이미 끝난 일은 AI의 작업이 아니므로 넣지 않는다. 사람의 역할/보고와 AI 지시가 함께 있으면 request_ai_action이며 AI 작업만 넣는다. 독립된 AI 행동이 여럿이면 여러 항목으로 표현한다. 현재 정정으로 철회된 과거 지시는 넣지 않는다. AI 지시가 없으면 빈 배열이다.
goal: approach는 이동만 한다. activate_once는 장치를 한 번 조작한다(대상까지 접근도 포함한다). maintain_contact는 발판을 밟고 유지한다. 장치의 동작/작동을 요청했다면 단순 이동으로 바꾸지 않는다. 사람에게 오거나 따라오라는 요청은 request_ai_action/approach이며 대상은 role=player인 사람이다. 사람의 위치로 접근한다.
target_id는 현재 공개 객체 중 하나. 사용자가 특정한 대상은 권한이 없더라도 다른 대상으로 대체하지 않는다. 같은 범주 중 선택을 맡긴 경우에는 가능한 하나를 선택한다. 이동+같은 장치 조작은 activate_once 하나이고, 조작 후 다른 곳 이동이나 서로 다른 두 조작은 ai_tasks의 별도 항목이다.
activation은 별도 시작 신호를 기다리라는 요청일 때만 user_signal, 나머지는 immediate. 유지 후 조건 충족시 해제/합류는 maintain_contact 하나로 release_on/hold_purpose/join_player_id에 표현한다. 조건은 제공된 ID만 사용한다. 미래 해제 조건과 지금 해제 허락을 구분한다. release_current_hold는 지금 놓아도 된다는 명시적 허락만 true. hold_purpose는 description,completion_on,safe_release_on이며 안전 해제는 접촉을 끝내도 성립할 근거가 필요하다. 기존 합의의 조건은 변경하지 않는 한 보존한다.
request_ai_action은 행동 필드를 포함한다. 다른 user_act는 understanding,user_act,response_need,question 네 필드만 출력한다. clarification_needed일 때만 AI가 물을 구체적인 확인 질문을 question에 넣고 response_need=coordination. 나머지 question은 빈 문자열이다(사용자의 질문을 복사하지 않는다). response_need는 사용자의 정보 질문 information, 인사/연결확인 social, 그 외 none. 명확한 행동 지시에 추가 허락을 묻지 않는다. JSON만 출력한다.`;

// This verifies representation consistency, not the truth of model semantics.
// No keyword matching, expected-answer oracle, or new permission question.
export function validateDecision(value,{text,context}){
 validateShape(decisionSchema(context),value,'local_decision');
 const {user_act,ai_tasks=[],activation='immediate',release_on=[],join_player_id=null,release_current_hold=false,response_need,question,hold_purpose=null}=value;
 const intent=intentForAct[user_act];
 if((intent==='assign')!==(ai_tasks.length>0))throw Error('local_task_intent_conflict');
 if(ai_tasks.length>1)return clarification(context,text,'unsupported_sequence');
 const {goal='none',target_id=null}=ai_tasks[0]??{};
 const bounded=s=>Array.from(s).slice(0,300).join('');
 if(intent!=='ask'&&question)throw Error('local_unexpected_question');
 if(intent==='ask'&&response_need!=='coordination')throw Error('local_question_response_conflict');
 const role={...clarification(context,text),intent,goal,target_ids:target_id?[target_id]:[],activation,release_on,
  join_player_id,release_current_hold,response_need,question,hold_purpose,reply:response_need==='none'?'quiet':'answer',
  // Source attribution is code-owned. This is not a model-generated quote or
  // clause annotation; mixed instructions remain intact in memory/meaning.
  turn_parts:{user_report:intent==='self_role'?bounded(text):null,
   ai_request:['assign','cancel','signal'].includes(intent)?bounded(text):null}};
 validateRoleIntent(role,context);
 return role;
}

export class LocalChatDecisionClient {
 constructor({url='http://127.0.0.1:1234/v1',model,timeoutMs=30000,maxTokens=2200,diagnose=()=>{}}={}){
  const u=new URL(url);
  if(u.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.search||u.hash)throw Error('local_model_requires_loopback');
  if(!model||typeof model!=='string')throw Error('local_model_id_required');
  Object.assign(this,{url:url.replace(/\/$/,''),model,timeoutMs,maxTokens,diagnose,backend:'live_local_chat'});
 }
 async probe(){
  const r=await fetch(this.url+'/models',{signal:AbortSignal.timeout(3000)});
  if(!r.ok)throw Error('local_model_unavailable');
  const body=await r.json();if(!body.data?.some(x=>x.id===this.model))throw Error('local_model_not_loaded');
  return {ok:true,model:this.model,backend:this.backend};
 }
 async json(input,schema,policy,{signal,turnId=null}={}){
  signal?.throwIfAborted();const callId=randomUUID(),start=performance.now();
  this.diagnose('local.model_started',{turn_id:turnId,call_id:callId,model:this.model});
  try{
   const r=await fetch(this.url+'/chat/completions',{method:'POST',headers:{'content-type':'application/json'},
    signal:AbortSignal.any([AbortSignal.timeout(this.timeoutMs),...(signal?[signal]:[])]),
    body:JSON.stringify({model:this.model,temperature:0,max_tokens:this.maxTokens,stream:false,
     messages:localDecisionMessages(input,policy,schema),
     response_format:{type:'json_schema',json_schema:{name:'local_decision',strict:true,schema}}})});
   if(!r.ok)throw Error('local_model_http_'+r.status);
   const raw=await r.json(),choice=raw.choices?.[0];
   if(choice?.finish_reason!=='stop'||typeof choice.message?.content!=='string')throw Error('local_model_incomplete');
   const value=JSON.parse(choice.message.content);validateShape(schema,value,'local_model');
   this.diagnose('local.model_returned',{turn_id:turnId,call_id:callId,model:this.model,duration_ms:performance.now()-start,usage:raw.usage??null,value});return value;
  }catch(e){this.diagnose('local.model_failed',{turn_id:turnId,call_id:callId,duration_ms:performance.now()-start,reason:signal?.aborted?'aborted':e.message});throw e;}
 }
 async interpret({text,context,history=[],pending,onPending},{signal}={}){
  if(!text.trim()||text.length>4000)return clarification(context,text,'input_budget');
  const deadline=AbortSignal.any([AbortSignal.timeout(this.timeoutMs),...(signal?[signal]:[])]);
  let repair=null;
  for(let attempt=0;attempt<2;attempt++){
   deadline.throwIfAborted();let value;
   try{
    value=await this.decide({text,context,history,pending},repair,{signal:deadline,turnId:context.turn_id});
    const {pending_action,resumed,...decision}=value;
    const requestText=resumed?pending.text:text;
    deadline.throwIfAborted();const role=validateDecision(decision,{text:requestText,context});
    if(role.intent==='assign'&&this.requiresAssignmentReview){
     const review=await this.reviewAssignment({text:requestText,context,history,role},{signal:deadline});
     deadline.throwIfAborted();
     this.diagnose('local.assignment_reviewed',{turn_id:context.turn_id,review});
     if(review.ai_action_count>1)return clarification(context,text,'unsupported_sequence');
     if(review.ai_action_count!==1)throw Object.assign(Error('local_assignment_mismatch'),{detail:review});
    }
    onPending?.({action:pending_action?{...pending_action,text,scope:context.scope}:undefined,resumed});
    return role;
   }catch(e){
    if(deadline.aborted)throw e;
    const reason=e.code??e.message;
    if(reason==='local_prompt_budget')return clarification(context,text,'input_budget');
    // A real permission boundary is not a representation repair. Never ask the
    // model to select a different legal object for a specifically forbidden one.
    if(reason==='dialogue_target_forbidden'){
     this.diagnose('local.permission_rejected',{turn_id:context.turn_id,reason,value});
     return clarification(context,text,'forbidden_target');
    }
    const representation=e instanceof SyntaxError||reason==='invalid_schema'||reason.startsWith('dialogue_')||['local_assignment_mismatch','local_task_intent_conflict','local_unexpected_question','local_question_response_conflict'].includes(reason);
    if(!representation)throw e;
    this.diagnose('local.representation_rejected',{turn_id:context.turn_id,attempt:attempt+1,reason,value});
    if(attempt===1)throw Object.assign(Error('local_decision_invalid'),{code:'local_decision_invalid',cause:e});
    repair={reason,review:e.detail??null,invalid_candidate:value??null,instruction:'표현의 모순만 한 번 수정한다. current_user_text만 이번 발화로 읽고 과거 요청을 추가하지 않는다. 정보 질문은 ask_information이며 question은 빈 문자열이다. 정말 확인이 필요할 때만 clarification_needed와 구체적인 질문을 사용한다. 사람 자신의 행동을 ai_tasks에 넣지 않는다. 권한이나 근거를 만들지 않는다.'};
    this.diagnose('local.repair_started',{turn_id:context.turn_id,reason});
   }
  }
 }
 async decide(body,repair,options){
  return this.json({...localDecisionInput(body),...(repair?{representation_repair:repair}:{})},
   decisionSchema(body.context),localDecisionPolicy,options);
 }
 get requiresAssignmentReview(){return true;}
 async reviewAssignment({text,context,history},options){
  // The same local action AI checks coverage before code grants execution.
  // This is model evidence, not a deterministic proof of semantic correctness.
  // Do not show the proposed action: that anchored the small model to approving
  // an incomplete prefix. Independently count the user's actual assignments.
  return this.json({assignment_review:true,current_utterance:text,reference_history:history.slice(-6)},
   object({reason:{type:'string',maxLength:200},ai_action_count:{type:'integer',minimum:0,maximum:8}}),
   `사용자는 사람이고 대화 상대 너는 AI다. 현재 발화에서 AI에게 새로 맡긴 행동들을 reason에 짧게 나열한 뒤, ai_action_count에 그 개수를 정수로 쓴다. 과거 대화는 지칭 참고용이며 새 지시에 합치지 않는다. 사람 자신이 하겠다는 일, 이미 한 일, 금지한 일, 취소한 일, 정보/능력/가정 질문은 0개다. AI에게 부탁한 이동과 조작은 각각 행동이다. 같은 장치를 조작하기 위해 접근하는 것은 조작 하나로 합친다. 장치를 조작한 뒤 다른 대상이나 사람에게 이동하는 것은 두 행동이다. 서로 다른 두 장치를 조작하는 것도 두 행동이다. 발판 유지→조건 충족 후 해제→합류는 지원되는 유지 역할 하나로 센다. 시작 신호를 기다리는 것은 추가 행동이 아니다. JSON만 출력한다.`,
   {...options,turnId:context.turn_id});
 }
}

// Keep one source text; do not concatenate old utterances into the instruction.
export function localDecisionInput({text,context,history=[]}){
 return {current_user_text:text,history:history.slice(-6),context};
}

export function localDecisionMessages(input,policy,schema){
 // A decoding grammar constrains tokens but does not explain the output
 // contract to the model. Give it the same schema used by the validator.
 if(schema)policy+='\nOutput JSON schema:\n'+JSON.stringify(schema);
 if(typeof input.current_user_text!=='string'||!input.context)return [{role:'system',content:policy},{role:'user',content:JSON.stringify(input)}];
 return [{role:'system',content:policy},
  {role:'user',content:JSON.stringify({reference_context:input.context,reference_history:input.history??[]})},
  ...(input.representation_repair?[{role:'user',content:JSON.stringify({representation_repair:input.representation_repair})}]:[]),
  {role:'user',content:JSON.stringify({current_user_text:input.current_user_text})}];
}

// Reuse the existing single selected-target binding and release lifecycle.
// The local model chose the role; this adapter adds no semantic model/ranking.
export class LocalBoundActionModel extends JevActionModel {
 constructor(client){super(client);this.model=client.model;}
 async assessHoldPurpose(input,options){
  return this.client.json(input,object({supported:{type:'boolean'},question:{type:'string',maxLength:300}}),
   'Check only public evidence: purpose completion must imply the desired outcome; safe release must remain supported independently after contact stops. Open now or proximity alone is insufficient. If unsupported, ask a specific Korean clarification. Do not invent facts.',options);
 }
}

import {randomUUID} from 'node:crypto';
import {LocalChatDecisionClient,localDecisionInput,localDecisionPolicy,localDecisionMessages,decisionSchema} from './local-chat-decision.mjs';
import {validateShape} from '../coordinator/contracts.mjs';

const initialPolicy=localDecisionPolicy+'\n첫 판단에서는 완료/해제 조건을 별도로 처리한다. 발판을 계속 밟는 요청도 maintain_contact로 분류하고, release_on=[], hold_purpose=null, join_player_id=null로 둔다.';
const conditionPolicy=localDecisionPolicy+'\ncondition_catalog는 조건 ID별 상태다. 각 배열은 [대상 객체 ID, 속성, 기대값, 현재 충족 여부] 또는 [대상 객체 ID, 플레이어 ID, 거리(cm), 현재 충족 여부]다. initial_action의 행동과 대상을 유지하면서 필요한 조건만 연결한다. 조건을 확인할 수 없으면 clarification_needed로 답한다.';

const pendingPolicy='\n명확한 단일 이동 또는 즉시 1회 조작 요청에서 대상만 모호하면 defer_target으로 행동과 실제 선택 후보를 기록하고, 플레이어가 구분할 수 있는 말로 질문한다. 조건부·여러 행동은 이 형식을 쓰지 않는다. pending_request가 있고 이번 발화가 그 확인 질문에 답하여 대상을 지정하면 resolve_target을 사용한다. 이번 발화에 동사가 없어도 이전 행동을 이어간다. view_context의 player_forward_m과 player_right_m은 플레이어 시점 기준이다. 새 행동, 정정, 취소, 정보 질문, 맞장구는 기존 user_act로 판단한다. 대상이 여전히 모호하면 clarification_needed로 묻는다.';
const objectSchema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const pendingText={type:'string',maxLength:250};
const directionSchema={enum:['none','front','behind','left','right']};
const spatialPolicy='\nplayer_direction은 사용자가 대상을 지정한 플레이어 기준 방향이며 명시되지 않았거나 다른 기준이면 none이다. 후보 목록에는 종류·색이 맞는 대상을 모두 포함한다. 방향 필터는 코드가 적용한다.';
const relativeTargetPolicy='\n플레이어 위치나 시선을 기준으로 단일 즉시 이동·조작 대상이 지정되면 spatial_task로 답한다. “여기 있는”, “내 근처”, “이쪽”, “내 앞”, “내 오른쪽”처럼 대상의 위치를 말하는 경우다. 공간 조건이 대상이 아닌 이동 후 위치나 행동 조건을 설명하면 사용하지 않는다. object_kind는 대상의 state.kind(없으면 kind)이며, color는 명시된 색 또는 null이다. direction은 플레이어 기준 방향이고, 근접 표현만 있으면 none이다. 개별 객체 ID는 고르지 않는다. 특정 이름이 명시되거나 여러 독립 행동이 있으면 기존 형식으로 답한다.';
const objectKind=object=>object.state?.kind&&object.state.kind!=='unknown'?object.state.kind:object.kind;
function matchesDirection(object,direction){
 if(!direction||direction==='none')return true;
 const view=object?.view_context;
 const axis=['front','behind'].includes(direction)?view?.player_forward_m:view?.player_right_m;
 return Number.isFinite(axis)&&(['front','right'].includes(direction)?axis>0:axis<0);
}

function matchesRelativeDirection(object,direction){
 if(direction==='none')return true;
 const {player_forward_m:forward,player_right_m:right}=object.view_context??{};
 if(!Number.isFinite(forward)||!Number.isFinite(right))return false;
 const along={front:forward,behind:-forward,left:-right,right}[direction];
 const across=['front','behind'].includes(direction)?right:forward;
 return along>0&&along>=Math.abs(across);
}

function immediateDecision(ai_tasks){
 return {user_act:'request_ai_action',understanding:'request_ai_action',ai_tasks,
  activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,hold_purpose:null,response_need:'none',question:''};
}

function resolveRelativeTarget({action,object_kind,color,direction},objects,diagnose,turn_id){
 const candidates=objects.filter(object=>objectKind(object)===object_kind&&
  (color===null||object.state?.color===color)&&matchesRelativeDirection(object,direction))
  .map(object=>({id:object.id,distance:object.view_context?.player_distance_m}));
 const distancesKnown=candidates.every(({distance})=>Number.isFinite(distance)&&distance>=0);
 if(distancesKnown)candidates.sort((a,b)=>a.distance-b.distance);
 const [closest,next]=candidates;
 const separated=distancesKnown&&closest&&(!next||next.distance-closest.distance>=1);
 diagnose('local.spatial_target_resolved',{turn_id,object_kind,color,direction,candidates,selected_id:separated?closest.id:null});
 if(separated)return immediateDecision([{goal:action,target_id:closest.id}]);
 const question='어느 대상을 말하는지 구분하기 어려워. 이름이나 위치를 더 알려줄래?';
 const candidate_ids=candidates.map(candidate=>candidate.id);
 return {user_act:'clarification_needed',response_need:'coordination',question,understanding:'공간 기준 대상 확인',
  ...(candidate_ids.length>=2?{pending_action:{goal:action,candidate_ids,question,direction}}:{})};
}

function compactDecision(body,{conditions=false,initialAction}={}){
 const {context}=body;
 const {archive,...ledger}=context.ledger??{};
 const objects=context.objects.map(({id,label,kind,position,state={},view_context},index)=>({
  id,number:index+1,label,kind,position,view_context,state:Object.fromEntries(Object.entries(state).filter(([key])=>
   ['kind','color','role','interaction_actor','device_active','open','permanently_open','npc_reachability'].includes(key)))
 }));
 const catalog=conditions?context.condition_catalog:[];
 const condition_catalog=catalog.length?Object.fromEntries(catalog.map(({id,condition,holds})=>[id,
  Object.hasOwn(condition,'subject_id')?[condition.target_id,condition.subject_id,condition.within_cm,holds]:
   [condition.target_id,condition.key,condition.equals,holds]])):undefined;
 const schema=decisionSchema({...context,condition_catalog:catalog});
 const ids=objects.map(o=>o.id);
 const pending=body.pending;
 // Keep visible references even when the action is forbidden. The existing
 // role validator must reject that target instead of picking a different one.
 const eligible=pending?ids.filter(id=>pending.candidate_ids.includes(id)):[];
 if(!conditions&&ids.length>=2)schema.anyOf.push(objectSchema({
  user_act:{enum:['defer_target']},goal:{enum:['approach','activate_once']},
  candidate_ids:{type:'array',minItems:2,maxItems:ids.length,items:{enum:ids}},question:pendingText,understanding:pendingText
 }));
 if(!conditions&&eligible.length)schema.anyOf.push(objectSchema({
  user_act:{enum:['resolve_target']},target_id:{enum:eligible},understanding:pendingText
 }));
 if(!conditions)for(const branch of schema.anyOf){
  if(branch.properties.ai_tasks||['defer_target','resolve_target'].includes(branch.properties.user_act.enum[0])){
   branch.properties.player_direction=directionSchema;
   branch.required.push('player_direction');
  }
 }
 if(!conditions&&ids.length)schema.anyOf.unshift(objectSchema({
  immediate_tasks:{type:'array',minItems:1,maxItems:8,items:objectSchema({
   action:{enum:['approach','activate_once']},number:{type:'integer',minimum:1,maximum:ids.length},
   direction:directionSchema
  })}
 }));
 const kinds=[...new Set(objects.map(objectKind).filter(kind=>kind&&kind!=='unknown'))];
 if(!conditions&&kinds.length&&objects.some(object=>Number.isFinite(object.view_context?.player_distance_m))){
  const colors=[...new Set(objects.map(object=>object.state.color).filter(color=>color&&color!=='unknown'))];
  schema.anyOf.unshift(objectSchema({spatial_task:objectSchema({
   action:{enum:['approach','activate_once']},object_kind:{enum:kinds},color:{enum:[null,...colors]},direction:directionSchema
  })}));
 }
 for(const branch of schema.anyOf){
  delete branch.properties.understanding;
  branch.required=branch.required.filter(k=>k!=='understanding');
 }
 return {
  input:localDecisionInput({...body,context:{objects,ledger,execution_idle:context.execution_idle,condition_catalog,
   initial_action:initialAction,pending_request:pending?{...pending,eligible_ids:eligible}:undefined}}),
  schema,
  policy:(conditions?conditionPolicy:initialPolicy+pendingPolicy+spatialPolicy)+'\n설명은 생략한다. 조건이나 대기, 해제, 합류, 별도 응답이 없는 즉시 이동/조작 요청은 immediate_tasks에 독립 행동 전체를 순서대로 넣는다. 같은 장치로 가서 조작하는 것은 조작 하나이며, 조작한 뒤 다른 곳으로 이동하는 것은 두 행동이다. 여러 행동 중 첫 행동만 반환하지 않는다. 미결 질문에 답할 때는 resolve_target을 쓴다.'
   +(schema.anyOf.some(branch=>branch.properties.spatial_task)?relativeTargetPolicy:'')
 };
}

// Explicit llama.cpp transport, never assume OpenAI max_tokens=0 means prefill.
// Slot 0 belongs to this session. Partial outputs are discarded, not decisions.
export class LlamaPrefillDecisionClient extends LocalChatDecisionClient {
 constructor({prefill=true,prefillDelayMs=600,contextSize,...options}={}){
  super(options);
  if(!this.url.endsWith('/v1'))throw Error('llama_url_requires_v1');
  this.nativeUrl=this.url.slice(0,-3);this.prefillEnabled=prefill;
  this.prefillDelayMs=prefillDelayMs;this.decisions=0;
  this.contextSize=contextSize;
 }
 async post(path,body,signal){
  const r=await fetch(this.nativeUrl+path,{method:'POST',headers:{'content-type':'application/json'},
   signal,body:JSON.stringify(body)});
  if(!r.ok)throw Error('llama_http_'+r.status+'_'+path.slice(1));
  return r.json();
 }
 async prompt(input,policy,signal,schema,reserve=this.maxTokens){
  // The grammar still gets the full enum. The prompt already contains the IDs
  // alongside their meanings, so it only needs the response shape.
  const promptSchema=input.context?JSON.parse(JSON.stringify(schema,(key,value)=>
   key==='enum'&&Array.isArray(value)&&value.some(id=>typeof id==='string'&&/^(entity-|p\d+$)/.test(id))
    ?value.filter(id=>id===null).concat('<reference ID>'):value)):schema;
  const render=async candidate=>{
   const result=await this.post('/apply-template',{messages:localDecisionMessages(candidate,policy,promptSchema)},signal);
   if(typeof result.prompt!=='string')throw Error('llama_template_missing');
   return result.prompt;
  };
  let prompt=await render(input);
  if(!this.contextSize)return prompt;
  const fits=async()=>{
   const {tokens}=await this.post('/tokenize',{content:prompt,add_special:true,parse_special:true},signal);
   if(!Array.isArray(tokens))throw Error('llama_tokenize_missing');
   return tokens.length+reserve<=this.contextSize;
  };
  if(await fits())return prompt;
  if(input.history?.length>2){
   prompt=await render({...input,history:input.history.slice(-2)});
   if(await fits())return prompt;
  }
  throw Error('local_prompt_budget');
 }
 async decide(body,repair,options){
  const run=({input,schema,policy})=>this.json({...input,...(repair?{representation_repair:repair}:{})},schema,policy,options);
  const first=compactDecision(body);
  let initial=await run(first);
  if(initial.spatial_task)return resolveRelativeTarget(initial.spatial_task,body.context.objects,this.diagnose,body.context.turn_id);
  if(initial.immediate_tasks){
   const ai_tasks=initial.immediate_tasks.map(({action,number,direction})=>{
    const target=body.context.objects[number-1];
    if(!target||!matchesDirection(target,direction))throw Error('dialogue_target_direction_mismatch');
    return {goal:action,target_id:target.id};
   });
   return immediateDecision(ai_tasks);
  }
  initial.understanding??=initial.user_act;
  if(initial.user_act==='clarification_needed'&&first.schema.anyOf.some(b=>b.properties.candidate_ids)){
   // Recover structured action evidence before emitting a generic question.
   const branches=first.schema.anyOf.filter(b=>b.properties.candidate_ids);
   branches.push(objectSchema({user_act:{enum:['other_clarification']}}));
   const reviewed=await run({...first,schema:{anyOf:branches},policy:first.policy+'\n현재 요청을 재검사한다. 즉시 수행할 단일 행동이 명확하고 대상만 미정이면 defer_target, 그 밖에는 other_clarification이다.'});
   if(reviewed.user_act==='defer_target')initial={...reviewed,understanding:reviewed.user_act};
  }
  const {player_direction,...semantic}=initial;
  initial=semantic;
  const direction=player_direction==='none'||!player_direction?
   (initial.user_act==='resolve_target'?body.pending?.direction:undefined):player_direction;
  const allowed=id=>matchesDirection(body.context.objects.find(o=>o.id===id),direction);
  if(initial.user_act==='defer_target'){
   const candidate_ids=[...new Set(initial.candidate_ids)].filter(id=>body.context.objects.some(o=>o.id===id)&&allowed(id));
   if(direction&&direction!=='none'&&candidate_ids.length===1)return {
    user_act:'request_ai_action',understanding:initial.understanding,ai_tasks:[{goal:initial.goal,target_id:candidate_ids[0]}],
    activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,hold_purpose:null,response_need:'none',question:''
   };
   return {user_act:'clarification_needed',response_need:'coordination',question:initial.question,understanding:initial.understanding,
    ...(candidate_ids.length>=2?{pending_action:{goal:initial.goal,candidate_ids,question:initial.question,direction}}:{})};
  }
  if(initial.user_act==='resolve_target'&&!allowed(initial.target_id)||
   initial.ai_tasks?.length===1&&!allowed(initial.ai_tasks[0].target_id))throw Error('dialogue_target_direction_mismatch');
  if(initial.user_act==='resolve_target')return {
   user_act:'request_ai_action',understanding:initial.understanding,ai_tasks:[{goal:body.pending.goal,target_id:initial.target_id}],
   activation:'immediate',release_on:[],join_player_id:null,release_current_hold:false,hold_purpose:null,
   response_need:'none',question:'',resumed:true
  };
  const tasks=initial.ai_tasks??[];
  if(tasks.length!==1||tasks[0].goal!=='maintain_contact'||!body.context.condition_catalog.length)return initial;
  const resolved=await run(compactDecision(body,{conditions:true,initialAction:tasks[0]}));
  resolved.understanding??=resolved.user_act;
  if(resolved.user_act==='clarification_needed')return resolved;
  if(resolved.ai_tasks?.length!==1||resolved.ai_tasks[0].goal!==tasks[0].goal||resolved.ai_tasks[0].target_id!==tasks[0].target_id)
   throw Error('dialogue_condition_action_mismatch');
  return resolved;
 }
 get requiresAssignmentReview(){return false;}
 queuePrefill(body){
  if(!this.prefillEnabled||this.decisions||body.text.length>4000)return;
  // Coalesce all deltas while busy: one in flight and one latest input only.
  this.queued=structuredClone(body);
  if(!this.timer&&!this.warming)this.timer=setTimeout(()=>{this.timer=null;this.runPrefill();},this.prefillDelayMs);
 }
 runPrefill(){
  if(!this.prefillEnabled){this.queued=null;return;}
  if(!this.queued||this.decisions)return;
  const body=this.queued;this.queued=null;
  const abort=new AbortController();this.warmAbort=abort;
  const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(3000)]),start=performance.now();
  const callId=randomUUID(),turnId=body.context.turn_id;
  this.warming=(async()=>{
   this.diagnose('local.prefill_started',{turn_id:turnId,call_id:callId,input_chars:body.text.length});
   try{
    const {input,policy,schema}=compactDecision(body);
    const prompt=await this.prompt(input,policy,signal,schema);
    const raw=await this.post('/completion',{prompt,n_predict:0,temperature:0,cache_prompt:true,id_slot:0},signal);
    // LM Studio runtime 2.73 returns one sampled token even with n_predict=0.
    // Never parse/use it. Disable warming if a different server exceeds this cap.
    if(!Number.isInteger(raw.tokens_predicted)||raw.tokens_predicted<0||raw.tokens_predicted>1){
     this.prefillEnabled=false;throw Error('llama_prefill_output_limit');
    }
    this.diagnose('local.prefill_returned',{turn_id:turnId,call_id:callId,duration_ms:performance.now()-start,
     discarded_output_tokens:raw.tokens_predicted,timings:raw.timings??null});
   }catch(e){this.diagnose('local.prefill_failed',{turn_id:turnId,call_id:callId,reason:abort.signal.aborted?'cancelled':e.message});}
  })().finally(()=>{
   this.warming=null;this.warmAbort=null;
   if(this.queued&&!this.decisions)this.timer=setTimeout(()=>{this.timer=null;this.runPrefill();},this.prefillDelayMs);
  });
 }
 stopPrefill(){clearTimeout(this.timer);this.timer=null;this.queued=null;this.warmAbort?.abort();}
 async json(input,schema,policy,{signal,turnId=null}={}){
  signal?.throwIfAborted();this.decisions++;
  this.stopPrefill();
  const callId=randomUUID(),start=performance.now();
  this.diagnose('local.model_started',{turn_id:turnId,call_id:callId,model:this.model});
  try{
   await this.warming;signal?.throwIfAborted();
   const deadline=AbortSignal.any([AbortSignal.timeout(this.timeoutMs),...(signal?[signal]:[])]);
   const prompt=await this.prompt(input,policy,deadline,schema);
   const raw=await this.post('/completion',{prompt,n_predict:this.maxTokens,temperature:0,
    cache_prompt:this.prefillEnabled,id_slot:0,json_schema:schema},deadline);
   if(!['eos','word'].includes(raw.stop_type)||typeof raw.content!=='string'||raw.truncated)throw Error('local_model_incomplete');
   const value=JSON.parse(raw.content);validateShape(schema,value,'local_model');
   this.diagnose('local.model_returned',{turn_id:turnId,call_id:callId,model:this.model,duration_ms:performance.now()-start,
    usage:{prompt_tokens:raw.tokens_evaluated,completion_tokens:raw.tokens_predicted},timings:raw.timings??null,value});
   return value;
  }catch(e){this.diagnose('local.model_failed',{turn_id:turnId,call_id:callId,duration_ms:performance.now()-start,reason:signal?.aborted?'aborted':e.message});throw e;}
  finally{this.decisions--;}
 }
}

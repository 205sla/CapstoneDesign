import { fail, validateShape } from './contracts.mjs';
import { publicConditionCatalog, structuredModelCall } from './cooperative-model.mjs';
import { scopeOf } from './cooperative-memory.mjs';

const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const text = maxLength => ({type:'string',minLength:1,maxLength});
const nullable = schema => ({anyOf:[schema,{type:'null'}]});
const predicateIds = {type:'array',items:text(100),minItems:1,maxItems:6};
// A dialogue interpretation, never an engine command or a room solution.
export const roleIntentSchema = object({
  turn_id:text(100),context_id:text(100),
  intent:{enum:['assign','keep','cancel','signal','ask','self_role']},
  goal:{enum:['approach','activate_once','maintain_contact','none']},
  target_ids:{type:'array',items:text(100),maxItems:8},
  activation:{enum:['immediate','user_signal']},
  release_on:{type:'array',items:text(100),maxItems:6},
  join_player_id:nullable(text(100)),
  release_current_hold:{type:'boolean'},
  meaning:text(300),question:{type:'string',maxLength:300}
});
// Optional to read old stored v1 turns; new dialogue tools always supply these.
roleIntentSchema.properties.turn_parts = object({
  user_report:nullable(text(300)),
  ai_request:nullable(text(300)),
});
roleIntentSchema.properties.turn_parts.description='A single object with user_report and ai_request (each string or null), never an array.';
roleIntentSchema.properties.reply = {enum:['answer','quiet']};
roleIntentSchema.properties.target_selection = {enum:['specific','any_matching'],
  description:'specific: a particular referent (one target). any_matching: the user authorizes choosing one matching object; target_ids are alternatives, never a request to operate all of them. Non-assign turns use specific.'};
roleIntentSchema.properties.response_need = {enum:['social','information','coordination','none'],
  description:'Whether this turn calls for social contact, an informational answer, coordination, or no spoken reply. Independent of action intent: keep can require an answer.'};
roleIntentSchema.properties.hold_purpose = nullable(object({
  description:text(300), completion_on:predicateIds, safe_release_on:predicateIds,
}));
export const roleTool = {type:'function',name:'interpret_cooperative_turn',
  description:'현재 사람 발화의 의도와 맡긴 역할을 전달한다. 실행/완료를 선언하지 않는다. 여러 target_ids는 사람이 어느 것을 골라도 된다고 허용했을 때만 사용한다. 모호한 지시는 ask.',
  parameters:{...roleIntentSchema,properties:{turn_parts:roleIntentSchema.properties.turn_parts,...roleIntentSchema.properties},required:Object.keys(roleIntentSchema.properties)}};
// Bind opaque identity in code; the model only returns semantic fields.
delete roleTool.parameters.properties.turn_id;delete roleTool.parameters.properties.context_id;
roleTool.parameters.required=roleTool.parameters.required.filter(k=>!['turn_id','context_id'].includes(k));

export function pendingSignalSteps(context) {
  const agreement=context?.ledger?.agreement;
  if(!agreement||agreement.status!=='active'||agreement.scope!==context.scope||!Number.isFinite(agreement.expires_at)||agreement.expires_at<=Date.now())return [];
  return agreement.steps.filter(s=>s.actor==='ai'&&s.status==='pending'&&s.activation==='user_signal'&&
    s.after.every(key=>['completed','released'].includes(agreement.steps.find(p=>p.key===key)?.status)));
}

export function roleToolForContext(context) {
  if(!context)return roleTool;
  const tool=structuredClone(roleTool),p=tool.parameters.properties;
  if(!pendingSignalSteps(context).length)p.intent.enum=p.intent.enum.filter(i=>i!=='signal');
  const bind=(schema,ids)=>ids.length?{...schema,items:{enum:ids}}:{...schema,maxItems:0};
  p.target_ids=bind(p.target_ids,context.objects.map(o=>o.id));
  p.join_player_id={enum:[null,...context.objects.filter(o=>o.state?.role==='player').map(o=>o.id)]};
  const predicates=context.condition_catalog.map(c=>c.id);
  p.release_on=bind(p.release_on,predicates);
  if(!predicates.length)p.hold_purpose={type:'null'};
  else for(const key of ['completion_on','safe_release_on'])p.hold_purpose.anyOf[0].properties[key]=bind(predicateIds,predicates);
  return tool;
}

export function roleContext(observation, ledger) {
  const objects=observation.known_objects.filter(o=>o.visibility==='visible');
  return {scope:scopeOf(observation),observation_revision:observation.observation_revision,
    execution_idle:observation.execution_idle,objects,
    condition_catalog:publicConditionCatalog({observation:{objects}}),ledger};
}
export function validateRoleIntent(value,context) {
  validateShape(roleIntentSchema,value,'dialogue_role');
  if(value.context_id!==context.context_id||value.turn_id!==context.turn_id)fail('dialogue_stale_turn');
  // The dialogue model identifies clauses; code only checks its own fields
  // agree. Reports cannot swallow a request the same model already extracted.
  if(value.turn_parts?.ai_request&&['keep','self_role'].includes(value.intent))fail('dialogue_request_intent_conflict');
  if(value.turn_parts&&value.intent==='assign'&&!value.turn_parts.ai_request)fail('dialogue_request_intent_conflict');
  if(value.response_need&&value.response_need!=='none'&&value.reply==='quiet')fail('dialogue_reply_conflict');
  if(value.intent==='signal'&&!pendingSignalSteps(context).length)fail('dialogue_no_pending_signal');
  if(new Set(value.target_ids).size!==value.target_ids.length||new Set(value.release_on).size!==value.release_on.length)fail('dialogue_duplicate_reference');
  if(value.intent==='assign') {
    if(value.goal==='none'||!value.target_ids.length)fail('dialogue_missing_role');
    if(value.target_selection==='specific'&&value.target_ids.length!==1)fail('dialogue_ambiguous_target');
    let permitted=0;
    for(const id of value.target_ids){
      const o=context.objects.find(o=>o.id===id);if(!o)fail('dialogue_target_not_public');
      const forbidden=value.goal!=='approach'&&['player','none'].includes(o.state?.interaction_actor);
      if(forbidden&&value.target_selection!=='any_matching')fail('dialogue_target_forbidden');
      if(!forbidden)permitted++;
      if(value.goal==='maintain_contact'&&!['plate','pressure_plate'].includes(o.state?.kind??o.kind))fail('dialogue_role_mismatch');
    }
    if(!permitted)fail('dialogue_target_forbidden');
    if(value.release_on.some(id=>!context.condition_catalog.some(p=>p.id===id)))fail('dialogue_predicate_not_public');
    if(value.hold_purpose) {
      if(value.goal!=='maintain_contact')fail('dialogue_invalid_purpose');
      const p=value.hold_purpose, ids=[...p.completion_on,...p.safe_release_on];
      if(!p.completion_on.length||!p.safe_release_on.length||new Set(ids).size>6)fail('dialogue_unresolved_purpose');
      if(ids.some(id=>!context.condition_catalog.some(c=>c.id===id)))fail('dialogue_predicate_not_public');
      // Mere proximity can describe a rendezvous, never independent support.
      if(p.safe_release_on.some(id=>Object.hasOwn(context.condition_catalog.find(c=>c.id===id).condition,'subject_id')))
        fail('dialogue_unverified_release_safety');
    }
    if(value.goal!=='maintain_contact'&&(value.release_on.length||value.join_player_id))fail('dialogue_invalid_followup');
    if(value.join_player_id&&(!(value.release_on.length||value.hold_purpose)||!context.objects.some(o=>o.id===value.join_player_id&&o.state?.role==='player')))fail('dialogue_invalid_join');
  } else if(value.goal!=='none'||value.target_ids.length||value.release_on.length||value.join_player_id||value.release_current_hold||value.hold_purpose)fail('dialogue_nonaction_has_role');
  if(value.intent==='ask'&&!value.question.trim())fail('dialogue_missing_question');
  return value;
}

export function roleRejectionEvidence(reason,role,context) {
  const targets=(Array.isArray(role?.target_ids)?role.target_ids:[]).map(id=>context?.objects?.find(o=>o.id===id)).filter(Boolean);
  if(reason==='dialogue_target_forbidden')return {category:'actor_permission',goal:role.goal,
    targets:targets.filter(o=>['player','none'].includes(o.state?.interaction_actor)).map(o=>({id:o.id,label:o.label,interaction_actor:o.state.interaction_actor,
      permission:o.state.interaction_actor==='player'?'user_only':'no_actor',
      reason:o.state.interaction_actor==='player'?'사용자만 조작할 수 있는 대상':'사용자와 AI 모두 조작할 수 없는 대상',occupant:'not_established',path:'not_evaluated'})),
    explanation:'각 대상의 reason이 확인된 거부 이유다. 현재 점유/활성 여부나 이동 경로는 이 판정의 근거가 아니다. 접근과 조작은 구별한다.'};
  if(reason==='dialogue_target_not_public')return {category:'observation',explanation:'요청 대상을 현재 공개 관측에서 확인할 수 없다. 물리적으로 없거나 막혔다고 단정하지 않는다.'};
  if(reason==='dialogue_role_mismatch')return {category:'action_kind',explanation:'요청한 유지 행동과 관측된 대상 종류가 맞지 않는다.'};
  if(['dialogue_invalid_join','dialogue_invalid_followup'].includes(reason))return {category:'role_fields',explanation:'join_player_id는 유지 역할의 미래 해제 조건 뒤 합류에만 쓴다. 지금 유지 역할을 끝내고 이동하라는 요청은 approach와 목적지 target_ids, release_current_hold=true로 표현하고 join_player_id=null,release_on=[],hold_purpose=null이다. 현재 사용자 요청에 없는 미래 합류를 추가하지 않는다.'};
  if(reason==='dialogue_nonaction_has_role')return {category:'role_fields',intent:role?.intent??null,explanation:`${role?.intent??'비행동'} 해석에 실행 대상/행동 필드가 섞여 일관성 검사가 실패했다. 실제 새 행동 요청이면 assign과 해당 역할 필드를 사용한다. 비행동 해석이면 goal=none,target_ids=[],release_on=[],join_player_id=null,release_current_hold=false,hold_purpose=null이어야 한다. 이 오류는 사용자의 취소 지시나 물리적 실행 실패라는 뜻이 아니다.`};
  if(reason==='dialogue_no_pending_signal')return {category:'role_fields',explanation:'현재 합의에 시작 신호를 기다리는 역할이 없다. 이전 대화의 대상에 행동하라는 요청은 현재 공개 대상과 연결하여 assign으로 다시 해석한다. 대상이 정말 불명확하면 ask로 필요한 정보만 질문한다. 실행 허락을 다시 요구하지 않는다.'};
  if(reason==='dialogue_ambiguous_target')return {category:'role_fields',explanation:'특정 대상 지정에는 하나의 target_id만 사용한다. 사용자가 범주 안에서 하나를 골라도 된다고 맡겼을 때만 any_matching과 대안 목록을 사용한다. 코드가 의미를 대신 선택하지 않는다.'};
  return {category:'unverified_request',explanation:'요청 해석을 검증하지 못했다. 대상 위치나 게임 상태가 원인이라고 확인된 것은 아니다. 물리적 원인을 추측하지 말고 필요하면 요청을 다시 확인한다.'};
}

const actionFor={approach:'move_to',activate_once:'interact',maintain_contact:'hold_plate'};
const empty = {intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:[],question:'',next_step:null,release:false};

// Hard feasibility/authority is computed before scoring. The small utility is
// public travel cost only; it contains no puzzle wiring, target name or seed.
export function roleCandidates(role,observation) {
  const origin=observation.coordinate_frame?.unit==='cm'?observation.known_objects.find(o=>o.id===(observation.agent_context?.agent_id??observation.observer_id)&&o.visibility==='visible')?.position:null;
  return observation.available_actions.filter(a=>a.action===actionFor[role.goal]&&role.target_ids.includes(a.target_id)&&
    (a.action!=='hold_plate'||a.arguments.until==='cancelled')).map(a=>{
      const target=observation.known_objects.find(o=>o.id===a.target_id&&o.visibility==='visible');
      if(!target)return null;
      if(role.goal!=='approach'&&['player','none'].includes(target.state?.interaction_actor))return null;
      const distance=origin&&target.position?Math.hypot(...origin.map((v,i)=>v-target.position[i])):null;
      return {...a,target_label:target.label,state:Object.fromEntries(Object.entries(target.state).filter(([key])=>! /scope|session|omitted|last_seen|movement_mode/.test(key))),
        utility:distance===null?0:1/(1+distance/100),utility_basis:distance===null?'distance_unavailable':'public_distance',distance_cm:distance};
    }).filter(Boolean);
}
export function chooseScoredCandidate(candidates,scores) {
  if(scores.length!==candidates.length||new Set(scores.map(s=>s.candidate_id)).size!==scores.length)fail('action_score_coverage');
  const ranked=scores.map(s=>{
    const c=candidates.find(c=>c.candidate_id===s.candidate_id);
    if(!c||!Number.isFinite(s.suitability)||s.suitability<0||s.suitability>100)fail('action_invalid_score');
    return {...s,utility:c.utility,total:s.suitability+5*c.utility};
  }).filter(s=>s.suitable).sort((a,b)=>b.total-a.total||a.candidate_id.localeCompare(b.candidate_id));
  return {selected:ranked[0]?.candidate_id??null,ranking:ranked};
}
export async function scoreRoleCandidates(model,input,options) {
  const schema=object({scores:{type:'array',minItems:input.candidates.length,maxItems:input.candidates.length,items:object({
    candidate_id:{enum:input.candidates.map(c=>c.candidate_id)},suitable:{type:'boolean'},suitability:{type:'number',minimum:0,maximum:100}
  })}});
  return structuredModelCall(model,{name:'role_candidate_scores',schema,maxTokens:800,
    policy:'You are the action selection AI. The dialogue AI has already interpreted the user. Do not reinterpret speech, create a plan, invent conditions, speak to the user or claim execution. Goal definitions: approach means move_to the assigned object or person (no interaction). activate_once means interact once, including the approach. maintain_contact means hold_plate until cancelled by the coordinator. Moving to a person is a supported movement action. Candidate availability, permissions, scope and path admission are owned by code, not inferred from missing metadata. Score EVERY supplied currently legal candidate for the structured role, using public state. suitable=false means the action does not serve the role, not that code omitted a field. suitability is your ordinal judgement (0..100), NOT a calibrated probability. Code combines it with a small public travel-cost utility. If no candidate fits the role, mark all unsuitable. Return only JSON.',input},options);
}

export async function structuredRoleDecision(model,envelope,input,observation,options) {
  const {role,context}=envelope;
  validateRoleIntent(role,context);
  if(scopeOf(observation)!==context.scope)fail('dialogue_scope_changed');
  const result={...empty,evidence_ids:envelope.utterance_ids};
  if(role.intent==='ask')return {...result,intent:'ask',basis:'ambiguous_reference',question:role.question};
  if(role.intent==='cancel')return {...result,intent:'cancel',basis:'direct'};
  if(role.intent==='self_role')return {...result,intent:'record_roles',basis:'direct',role_note:role.meaning};
  if(role.intent==='signal'){
    const eligible=input.eligible_steps.filter(key=>pendingSignalSteps(context).some(s=>s.key===key));
    return eligible.length===1?{...result,basis:'agreement_signal',next_step:eligible[0]}:
      {...result,intent:'ask',basis:'ambiguous_reference',question:'어느 대기 역할을 시작할지 알려줘.'};
  }
  if(role.intent==='keep')return result;
  let purpose=null;
  if(role.hold_purpose) {
    const resolve=ids=>ids.map(id=>structuredClone(context.condition_catalog.find(p=>p.id===id).condition));
    purpose={description:role.hold_purpose.description,completion:resolve(role.hold_purpose.completion_on),safety:resolve(role.hold_purpose.safe_release_on)};
    if(typeof model.assessHoldPurpose!=='function')fail('purpose_evaluator_not_configured');
    const assessment=await model.assessHoldPurpose({review_mode:'future_conditional_contract_not_release_now',purpose,
      role:{target_ids:role.target_ids,meaning:role.meaning},
      // This call checks meaning of a future contract. Present truth is checked
      // by mayRelease, never by this model. Avoid conflating false-now with an
      // invalid future predicate; expose the public vocabulary and its types.
      public_state_schema:observation.known_objects.filter(o=>o.visibility==='visible').map(o=>({id:o.id,label:o.label,kind:o.state.kind??o.kind,
        fields:Object.entries(o.state).map(([key,value])=>({key,type:['True','False'].includes(value)?'boolean':typeof value}))})),
      ongoing_commitment:input.ongoing_commitment},options);
    if(options.signal?.aborted)return null;
    model.diagnose?.('action.hold_purpose_review',{purpose,assessment,evaluation_id:options.evaluationId});
    if(assessment?.supported!==true)return {...result,intent:'ask',basis:'ambiguous_reference',
      question:assessment?.question||'어떤 상태가 확인되면 발판을 놓아도 될까?'};
  }
  const candidates=roleCandidates(role,observation);
  const sameHold=input.ongoing_commitment&&role.goal==='maintain_contact'&&role.target_ids.length===1&&role.target_ids[0]===input.ongoing_commitment.target_id;
  let target,selected=null;
  if(sameHold||role.activation==='user_signal') {
    if(role.target_ids.length!==1)return {...result,intent:'ask',basis:'ambiguous_reference',question:'어느 대상을 맡아 기다리면 될까?'};
    target=role.target_ids[0];
  } else {
    if(!candidates.length)return {...result,intent:'ask',basis:'ambiguous_reference',question:'맡긴 행동을 지금 실행할 수 없어. 현재 역할을 유지할까?'};
    if(typeof model.scoreRoleCandidates!=='function')fail('action_selector_not_configured');
    const response=await model.scoreRoleCandidates({role:{goal:role.goal,target_ids:role.target_ids},candidates},options);
    if(!response||options.signal?.aborted)return null;
    const decision=chooseScoredCandidate(candidates,response.scores);
    model.diagnose?.('action.role_ranking',{...decision,evaluation_id:options.evaluationId});
    selected=candidates.find(c=>c.candidate_id===decision.selected);
    if(!selected)return {...result,intent:'ask',basis:'ambiguous_reference',question:'지금 실행할 적절한 행동을 고르지 못했어. 역할을 다시 정할까?'};
    target=selected.target_id;
  }
  const releaseIds=[...new Set([...role.release_on,...(role.hold_purpose?.completion_on??[]),...(role.hold_purpose?.safe_release_on??[])])];
  if(releaseIds.length>6)fail('dialogue_too_many_release_conditions');
  const step={key:'s1',actor:'ai',action:actionFor[role.goal],target_id:target,activation:role.activation,
    after:[],when:[],until:releaseIds.map(id=>structuredClone(context.condition_catalog.find(p=>p.id===id).condition)),desired_active:null};
  const steps=[step];
  if(role.join_player_id)steps.push({key:'s2',actor:'ai',action:'move_to',target_id:role.join_player_id,activation:'immediate',after:['s1'],when:[],until:[],desired_active:null});
  return {...result,intent:'request',basis:'direct',plan:{goal:role.meaning,steps},reactive_hold:true,
    hold_purpose:purpose,
    next_step:role.activation==='immediate'&&!sameHold?'s1':null,
    hold_transition:role.release_current_hold?'release_explicit':'retain',
    ...(selected?{selection:{candidate_id:selected.candidate_id,action:{action:selected.action,target_id:selected.target_id,arguments:selected.arguments}}}:{})};
}

export async function assessHoldPurpose(model,input,options) {
  // Check each implication separately: naming unverified predicates "safety"
  // and showing a valid sibling condition can bias a small model to approve.
  const checks=[
    {kind:'completion',claim:`The desired world outcome of this purpose has occurred (whether the AI has stopped its action is irrelevant): ${input.purpose.description}`,premises:input.purpose.completion},
    {kind:'independence',claim:'The premises express persistent or independently maintained availability, rather than only a currently active/open state.',premises:input.purpose.safety},
  ],assessments=[];
  for(const check of checks){
    const result=await structuredModelCall(model,{name:'hold_purpose_review',schema:object({
      premise_meaning:{type:'string',maxLength:250},entailed:{type:'boolean'},question:{type:'string',maxLength:300}}),maxTokens:500,
      policy:'You check the meaning of a future conditional contract. Assume the premises become true. Write their literal meaning briefly, then entailed=true only if the claim follows. Unknown is false. Judge the world outcome of a purpose, NOT whether the AI has stopped executing yet: a purpose to support someone UNTIL an outcome is fulfilled when that outcome occurs. Availability alone does not mean a person arrived or crossed. Current activation/opening alone does not establish persistence. Permanent unlocking and independent support express persistence by definition; do not additionally demand hidden causal wiring or current execution evidence. Do not invent missing events. If false, ask one short Korean clarification in question; otherwise question is empty. Return JSON.',
      input:{claim:check.claim,premises:check.premises,
        // Other objects and fields cannot establish this implication. Keeping
        // them out also bounds local-model context and planning latency.
        public_state_schema:input.public_state_schema.filter(o=>check.premises.some(p=>p.target_id===o.id||p.subject_id===o.id))
          .map(o=>({...o,fields:o.fields.filter(f=>check.premises.some(p=>p.target_id===o.id&&p.key===f.key))}))}},options);
    if(!result)return null;
    assessments.push({kind:check.kind,...result});
  }
  return {supported:assessments.every(a=>a.entailed),question:assessments.find(a=>!a.entailed)?.question??'',assessments};
}

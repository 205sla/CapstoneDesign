import { fail, validateShape } from './contracts.mjs';
import { publicConditionCatalog, structuredModelCall } from './cooperative-model.mjs';
import { scopeOf } from './cooperative-memory.mjs';

const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const text = maxLength => ({type:'string',minLength:1,maxLength});
const nullable = schema => ({anyOf:[schema,{type:'null'}]});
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
export const roleTool = {type:'function',name:'interpret_cooperative_turn',
  description:'현재 사람 발화의 의도와 맡긴 역할을 전달한다. 실행/완료를 선언하지 않는다. 여러 target_ids는 사람이 어느 것을 골라도 된다고 허용했을 때만 사용한다. 모호한 지시는 ask.',
  parameters:roleIntentSchema};

export function roleContext(observation, ledger) {
  const objects=observation.known_objects.filter(o=>o.visibility==='visible');
  return {scope:scopeOf(observation),observation_revision:observation.observation_revision,
    execution_idle:observation.execution_idle,objects,
    condition_catalog:publicConditionCatalog({observation:{objects}}),ledger};
}
export function validateRoleIntent(value,context) {
  validateShape(roleIntentSchema,value,'dialogue_role');
  if(value.context_id!==context.context_id||value.turn_id!==context.turn_id)fail('dialogue_stale_turn');
  if(new Set(value.target_ids).size!==value.target_ids.length||new Set(value.release_on).size!==value.release_on.length)fail('dialogue_duplicate_reference');
  if(value.intent==='assign') {
    if(value.goal==='none'||!value.target_ids.length)fail('dialogue_missing_role');
    for(const id of value.target_ids){
      const o=context.objects.find(o=>o.id===id);if(!o)fail('dialogue_target_not_public');
      if(value.goal!=='approach'&&['player','none'].includes(o.state?.interaction_actor))fail('dialogue_target_forbidden');
      if(value.goal==='maintain_contact'&&!['plate','pressure_plate'].includes(o.state?.kind??o.kind))fail('dialogue_role_mismatch');
    }
    if(value.release_on.some(id=>!context.condition_catalog.some(p=>p.id===id)))fail('dialogue_predicate_not_public');
    if(value.goal!=='maintain_contact'&&(value.release_on.length||value.join_player_id))fail('dialogue_invalid_followup');
    if(value.join_player_id&&(!value.release_on.length||!context.objects.some(o=>o.id===value.join_player_id&&o.state?.role==='player')))fail('dialogue_invalid_join');
  } else if(value.goal!=='none'||value.target_ids.length||value.release_on.length||value.join_player_id||value.release_current_hold)fail('dialogue_nonaction_has_role');
  if(value.intent==='ask'&&!value.question.trim())fail('dialogue_missing_question');
  return value;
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
  if(role.intent==='signal')return input.eligible_steps.length===1?{...result,basis:'agreement_signal',next_step:input.eligible_steps[0]}:
    {...result,intent:'ask',basis:'ambiguous_reference',question:'어느 역할을 지금 시작하면 될까?'};
  if(role.intent==='keep')return result;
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
  const step={key:'s1',actor:'ai',action:actionFor[role.goal],target_id:target,activation:role.activation,
    after:[],when:[],until:role.release_on.map(id=>structuredClone(context.condition_catalog.find(p=>p.id===id).condition)),desired_active:null};
  const steps=[step];
  if(role.join_player_id)steps.push({key:'s2',actor:'ai',action:'move_to',target_id:role.join_player_id,activation:'immediate',after:['s1'],when:[],until:[],desired_active:null});
  return {...result,intent:'request',basis:'direct',plan:{goal:role.meaning,steps},reactive_hold:true,
    next_step:role.activation==='immediate'&&!sameHold?'s1':null,
    hold_transition:role.release_current_hold?'release_explicit':'retain',
    ...(selected?{selection:{candidate_id:selected.candidate_id,action:{action:selected.action,target_id:selected.target_id,arguments:selected.arguments}}}:{})};
}

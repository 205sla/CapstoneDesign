import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fail } from './contracts.mjs';

const terminal = new Set(['completed', 'released', 'failed', 'cancelled']);
const visible = (o, id) => o.known_objects.find(x => x.id === id && x.visibility === 'visible');
export const scopeOf = o => JSON.stringify([o.map_instance_id, o.agent_context?.observation_session ?? null,
  [...(o.agent_context?.active_scope_ids ?? [])].sort(), o.agent_context?.respawn_epoch ?? 0]);
const publicValue = v => v === 'True' ? true : v === 'False' ? false : v;
export function conditionHolds(condition, observation) {
  const object = visible(observation, condition.target_id);
  if (Object.hasOwn(condition,'subject_id')) {
    const subject=visible(observation,condition.subject_id);
    return Boolean(object&&subject&&Math.hypot(...subject.position.map((v,i)=>v-object.position[i]))<=condition.within_cm);
  }
  if (!object || !Object.hasOwn(object.state, condition.key)) return false;
  return isDeepStrictEqual(publicValue(object.state[condition.key]), condition.equals);
}
export function conditionsHold(conditions, observation) {
  return conditions.length > 0 && conditions.every(c => conditionHolds(c, observation));
}
function validateCondition(c, observation) {
  if(c && Object.hasOwn(c,'subject_id')) {
    if(Object.keys(c).sort().join()!=='subject_id,target_id,within_cm' || ![200,400].includes(c.within_cm) ||
        !visible(observation,c.target_id) || visible(observation,c.subject_id)?.state?.role!=='player')fail('cooperation_invalid_spatial_condition');
    return;
  }
  if (!c || Object.keys(c).sort().join() !== 'equals,key,target_id' ||
      !['boolean','string','number'].includes(typeof c.equals)) fail('cooperation_invalid_condition');
  const object = visible(observation, c.target_id);
  if (!object || !Object.hasOwn(object.state, c.key)) fail('cooperation_condition_not_public');
  const current = publicValue(object.state[c.key]);
  if (typeof current !== typeof c.equals || (typeof c.equals === 'string' && c.equals.length > 300)) fail('cooperation_condition_type');
  // Runtime provenance and authority are not puzzle outcome predicates.
  if (/scope|session|sequence|omitted|interaction_actor|kind|color/.test(c.key)) fail('cooperation_condition_not_game_state');
}
function checkTarget(step, observation) {
  const object = visible(observation, step.target_id);
  if (!object) fail('cooperation_target_unobserved');
  if (step.action === 'ride_lift') {
    if (step.actor !== 'ai' || object.state?.kind !== 'platform' || !object.state.lift_route ||
        !['upper','lower'].includes(step.ride?.destination) || !['solo','together'].includes(step.ride?.party) ||
        Object.keys(step.ride).length !== 2) fail('cooperation_lift_unavailable');
    return object;
  }
  if (step.action !== 'move_to' && (object.state?.interaction_actor === 'none' ||
      (step.actor === 'ai' && object.state?.interaction_actor === 'player') ||
      (step.actor === 'player' && object.state?.interaction_actor === 'ai')))
    fail('cooperation_target_forbidden');
  const kind = object.state?.kind ?? object.kind;
  if (step.action === 'hold_plate' && !['plate','pressure_plate'].includes(kind)) fail('cooperation_affordance_mismatch');
  if (step.action === 'interact' && !['lever','button'].includes(kind) &&
      !observation.available_actions.some(a => a.target_id === step.target_id && a.action === 'interact')) fail('cooperation_affordance_mismatch');
  return object;
}

/** Structured agreement storage, NOT a language interpreter or puzzle solver.
 * Authorizations survive dialogue-window eviction, but never scope/restart/revocation.
 * Model-authored progress is deliberately not accepted: only engine evidence updates it.
 */
export class CooperativeMemory {
  constructor({ now = Date.now, proposalTtlMs = 120000, agreementTtlMs = 900000, signalTtlMs = 60000 } = {}) {
    Object.assign(this, { now, proposalTtlMs, agreementTtlMs, signalTtlMs });
    this.revision = 0; this.archive = []; this.proposal = null; this.agreement = null; this.roles = null;
  }
  snapshot() { return structuredClone({ revision: this.revision, proposal: this.proposal, agreement: this.agreement, roles:this.roles, archive: this.archive.slice(-8) }); }
  priorExecutionEvidence(operationId, observation) {
    if(!operationId)return [];
    const plan=[this.agreement,...this.archive.toReversed()].find(p=>p&&['active','completed'].includes(p.status)&&
      p.scope===scopeOf(observation)&&this.now()<p.expires_at&&p.steps.some(s=>s.operation_id===operationId));
    if(!plan)return [];
    const current=plan.steps.find(s=>s.operation_id===operationId),ancestors=new Set();
    const visit=step=>{for(const key of step.after){if(ancestors.has(key))continue;ancestors.add(key);const parent=plan.steps.find(s=>s.key===key);if(parent)visit(parent);}};
    visit(current);
    return structuredClone(plan.steps.filter(s=>ancestors.has(s.key)&&s.actor==='ai'&&
      ['completed','released'].includes(s.status)&&s.result?.confirmed===true).map(s=>({
      operation_id:s.operation_id,actor:'ai',action:{action:s.action,target_id:s.target_id},target_label:s.target_label,
      status:s.status==='released'?'cancelled':'completed',result:s.result})));
  }
  retire(slot, reason) {
    const value = this[slot]; if (!value) return;
    this.archive.push({ ...value, status: reason === 'completed' ? reason : reason === 'cancelled' ? reason : 'expired', retired_reason: reason, retired_at: this.now() });
    this.archive = this.archive.slice(-32); this[slot] = null; this.revision++;
  }
  clear(reason = 'cancelled') { this.retire('proposal', reason); this.retire('agreement', reason); this.retire('roles',reason); }
  observe(observation, postResultOperationId = null) {
    const scope = scopeOf(observation), invalid = [];
    for (const slot of ['proposal','agreement','roles']) {
      const plan = this[slot]; if (!plan) continue;
      let reason = scope !== plan.scope ? 'scope_changed' : this.now() >= plan.expires_at ? 'expired' : null;
      if (!reason) for (const step of plan.steps.filter(s => !terminal.has(s.status))) {
        try { checkTarget(step, observation); } catch (e) { reason = e.code; break; }
      }
      if (reason) { invalid.push({ id: plan.id, reason }); this.retire(slot, reason); }
    }
    if (this.agreement?.status === 'active') for (const step of this.agreement.steps) {
      if (step.actor === 'player' && step.status === 'pending' && step.after.every(k=>['completed','released'].includes(this.agreement.steps.find(s=>s.key===k)?.status)) && conditionsHold(step.when, observation)) {
        step.status = 'completed'; step.result = { observed_conditions: structuredClone(step.when), observation_revision: observation.observation_revision }; this.revision++;
      }
    }
    if(this.agreement)for(const step of this.agreement.steps.filter(s=>s.status==='verifying')){
      const floor = step.result.observation_revision_floor;
      if (floor === undefined && postResultOperationId !== step.operation_id) continue;
      if (observation.observation_revision <= (floor ?? step.dispatch_revision)) continue;
      const object=visible(observation,step.target_id);
      if (typeof object?.state.device_active !== 'boolean') continue;
      if(object?.state.device_active===step.desired_active){step.status='completed';step.result.observed_goal_satisfied=true;this.revision++;}
      else {step.status='failed';step.result.reason='goal_not_observed';this.agreement.status='suspended';this.revision++;}
    }
    this.finish();return invalid;
  }
  validatePlan(plan, observation) {
    if (!plan || Object.keys(plan).sort().join() !== 'goal,steps' || typeof plan.goal !== 'string' ||
        !plan.goal.trim() || plan.goal.length > 300 || !Array.isArray(plan.steps) || !plan.steps.length || plan.steps.length > 8)
      fail('cooperation_invalid_plan');
    const ids = new Set();
    for (const step of plan.steps) {
      const expectedKeys = step.action === 'ride_lift' ? 'action,activation,actor,after,desired_active,key,ride,target_id,until,when' : 'action,activation,actor,after,desired_active,key,target_id,until,when';
      if (Object.keys(step).sort().join() !== expectedKeys ||
          !/^[a-zA-Z0-9_-]{1,40}$/.test(step.key) || ids.has(step.key) || !['ai','player'].includes(step.actor) ||
          !['move_to','interact','hold_plate','ride_lift'].includes(step.action) ||
          !['immediate','user_signal'].includes(step.activation) ||
          !Array.isArray(step.after) || !Array.isArray(step.when) || !Array.isArray(step.until) ||
          step.after.length > 8 || step.when.length > 6 || step.until.length > 6 ||
          (step.desired_active !== null && typeof step.desired_active !== 'boolean')) fail('cooperation_invalid_step');
      // A DAG in declaration order. Conditions bind to public state, never hidden wiring.
      if (step.after.some(id => !ids.has(id))) fail('cooperation_invalid_dependency');
      if(step.after.some(id=>{const p=plan.steps.find(s=>s.key===id);return p.actor==='player'&&!p.when.length;}))fail('cooperation_unobservable_dependency');
      ids.add(step.key); checkTarget(step, observation);
      if(step.action==='ride_lift' && !observation.available_actions.some(a=>a.action==='ride_lift' && a.target_id===step.target_id && isDeepStrictEqual(a.arguments,step.ride))) fail('cooperation_lift_unavailable');
      if (step.action !== 'interact' && step.desired_active !== null) fail('cooperation_invalid_goal');
      if (step.action !== 'hold_plate' && step.until.length) fail('cooperation_invalid_release');
      for (const c of [...step.when, ...step.until]) validateCondition(c, observation);
    }
  }
  propose(plan, evidence, observation, ambiguous = false) {
    const unresolved=ambiguous&&plan&&Object.keys(plan).sort().join()==='goal,steps'&&typeof plan.goal==='string'&&plan.goal.trim()&&plan.goal.length<=300&&Array.isArray(plan.steps)&&plan.steps.length===0;
    if(!unresolved)this.validatePlan(plan, observation);
    if (!evidence.length || evidence.some(e => e.speaker !== 'assistant' || !e.utterance_id || !e.text)) fail('cooperation_proposal_evidence');
    this.retire('proposal', 'superseded');
    this.proposal = {...this.make(plan, evidence, observation, 'proposed'),ambiguous}; this.revision++;
    return this.proposal;
  }
  make(plan, evidence, observation, status) {
    const at = this.now();
    return { id: randomUUID(), status, goal: plan.goal, scope: scopeOf(observation), created_at: at,
      expires_at: at + (status === 'proposed' ? this.proposalTtlMs : this.agreementTtlMs),
      provenance: structuredClone(evidence), accepted_by: [],
      steps: plan.steps.map(s => ({ ...structuredClone(s), target_label: visible(observation, s.target_id)?.label,
        status: s.actor==='player'&&!s.when.length?'declared':'pending', operation_id: null, result: null })) };
  }
  accept(id, evidence, observation) {
    this.observe(observation);
    if (!this.proposal || this.proposal.id !== id) fail('cooperation_stale_proposal');
    if (this.proposal.ambiguous) fail('cooperation_ambiguous_proposal');
    if (!evidence.length || evidence.some(e => e.speaker !== 'user' || !e.utterance_id || !e.text)) fail('cooperation_acceptance_evidence');
    if(evidence.some(e=>!Number.isSafeInteger(e.order))||this.proposal.provenance.some(e=>!Number.isSafeInteger(e.order))||
      Math.min(...evidence.map(e=>e.order))<=Math.max(...this.proposal.provenance.map(e=>e.order)))fail('cooperation_acceptance_precedes_proposal');
    this.retire('agreement', 'superseded');
    const plan = this.proposal; this.proposal = null;
    plan.status = 'active'; plan.accepted_by = structuredClone(evidence); plan.expires_at = this.now() + this.agreementTtlMs;
    this.agreement = plan; this.revision++;
    return plan;
  }
  acceptDelegated(id, objective, observation) {
    // Deliberately separate from accept(): user consent predates this proposal.
    // The controller owns the single-use grant; neither AI can mint or renew it.
    this.observe(observation);
    const plan=this.proposal;
    if(!plan||plan.id!==id||plan.ambiguous)fail('cooperation_stale_proposal');
    if(objective?.state!=='available'||objective.scope!==scopeOf(observation)||this.now()>=objective.expires_at)
      fail('cooperation_delegation_expired');
    const consent=objective.source_turns;
    if(!consent?.length||consent.some(e=>e.speaker!=='user'||!e.text||!Number.isSafeInteger(e.order))||
       plan.provenance.some(e=>!Number.isSafeInteger(e.order)||e.order<=Math.max(...consent.map(t=>t.order))))
      fail('cooperation_delegation_evidence');
    const step=plan.steps[0];
    if(plan.steps.length!==1||step.actor!=='ai'||!['move_to','interact'].includes(step.action)||
       step.activation!=='immediate'||step.after.length||step.when.length||step.until.length)
      fail('cooperation_delegation_requires_single_step');
    if(this.agreement&&this.agreement.status!=='completed')fail('cooperation_existing_agreement');
    if(this.roles&&(!this.roles.steps.length||this.roles.steps.some(s=>s.target_id===step.target_id)))
      fail('cooperation_delegation_role_conflict');
    if(!observation.execution_idle||!observation.available_actions.some(a=>a.target_id===step.target_id&&a.action===step.action))
      fail('cooperation_delegation_unavailable');
    this.retire('agreement','superseded');this.proposal=null;
    plan.status='active';plan.accepted_by=structuredClone(consent);plan.delegated_objective_id=objective.id;
    plan.expires_at=this.now()+this.agreementTtlMs;this.agreement=plan;this.revision++;
    return plan;
  }
  authorize(plan, evidence, observation) {
    this.validatePlan(plan, observation);
    if (!evidence.length || evidence.some(e => e.speaker !== 'user' || !e.utterance_id || !e.text)) fail('cooperation_request_evidence');
    this.clear('superseded');
    this.agreement = this.make(plan, evidence, observation, 'active');
    this.agreement.accepted_by = structuredClone(evidence); this.revision++;
    return this.agreement;
  }
  recordRoles(plan,evidence,observation) {
    this.validatePlan(plan,observation);
    if(plan.steps.some(s=>s.actor!=='player')||!evidence.length||evidence.some(e=>e.speaker!=='user'))fail('cooperation_human_role_authority');
    this.retire('roles','superseded');this.roles=this.make(plan,evidence,observation,'active');this.revision++;
  }
  recordRoleNote(description,evidence,observation){
    if(typeof description!=='string'||!description.trim()||description.length>300||!evidence.length||evidence.some(e=>e.speaker!=='user'))fail('cooperation_human_role_evidence');
    this.retire('roles','superseded');this.roles={...this.make({goal:description,steps:[]},evidence,observation,'declared'),
      actor:'player',target_id:null,completion:'unverified'};this.revision++;
  }
  pause(evidence){
    this.retire('proposal','withdrawn');
    if(!this.agreement)return;
    this.agreement.status='paused';this.agreement.pause_evidence=structuredClone(evidence);
    for(const s of this.agreement.steps){delete s.signal_evidence;delete s.signal_at;}this.revision++;
  }
  resume(evidence,observation){
    this.observe(observation);if(this.agreement?.status!=='paused')fail('cooperation_no_paused_agreement');
    this.agreement.status='active';this.agreement.resume_evidence=structuredClone(evidence);this.revision++;
  }
  eligible(observation, { includeSignals = false, includePaused = false } = {}) {
    this.observe(observation);
    const plan = this.agreement;
    if (!plan || (plan.status !== 'active'&&!(includePaused&&plan.status==='paused'))) return [];
    return plan.steps.filter(s => s.actor === 'ai' && s.status === 'pending' &&
      (s.activation !== 'user_signal' || (s.signal_evidence?.length&&this.now()-s.signal_at<=this.signalTtlMs) || includeSignals) &&
      s.after.every(key => ['completed','released'].includes(plan.steps.find(p => p.key === key)?.status)) &&
      (!s.when.length || conditionsHold(s.when, observation)));
  }
  authorizeSignal(key,evidence,observation) {
    const step=this.eligible(observation,{includeSignals:true}).find(s=>s.key===key);
    if(!step || !evidence.length || evidence.some(e=>e.speaker!=='user'))fail('cooperation_signal_not_authorized');
    step.signal_at=this.now();step.signal_evidence=structuredClone(evidence);this.revision++;
  }
  gateMeaning(answer) {
    if(answer.intent==='cancel'&&answer.basis!=='direct')return 'clarify_authority';
    if(['ambiguous_reference','unknown_reference'].includes(answer.basis))return 'clarify_reference';
    if(answer.intent==='accept' && (answer.basis!=='proposal_acceptance'||!this.proposal||this.proposal.ambiguous))return 'clarify_proposal';
    if(['request','revise'].includes(answer.intent)&&answer.basis!=='direct')return 'clarify_authority';
    if(answer.basis==='agreement_signal' && answer.next_step!==null && (!['active','paused'].includes(this.agreement?.status)||!['keep','resume'].includes(answer.intent)))return 'clarify_agreement';
    if(['information','none'].includes(answer.basis)&&(answer.next_step!==null||answer.release))return 'no_action_authority';
    return null;
  }
  start(key, operationId, observation) {
    const step = this.eligible(observation).find(s => s.key === key);
    if (!step || this.agreement.steps.some(s => ['active','holding','releasing','verifying'].includes(s.status))) fail('cooperation_step_not_authorized');
    step.status = 'active'; step.operation_id = operationId;
    step.public_baseline=observation.known_objects.filter(o=>o.visibility==='visible').map(o=>({id:o.id,label:o.label,state:structuredClone(o.state)}));
    step.dispatch_revision=observation.observation_revision;
    step.dispatched_at=this.now();this.revision++;
  }
  currentCommitment(op, observation) {
    if(!op||op.status!=='running'||op.phase!=='holding'||!op.result?.confirmed||!op.result.plate_held)return null;
    const identity=scope=>{const [map,session,,epoch]=JSON.parse(scope);return JSON.stringify([map,session,epoch??0]);};
    const plan=[this.agreement,...this.archive.toReversed()].find(p=>p&&identity(p.scope)===identity(scopeOf(observation))&&p.steps.some(s=>s.operation_id===op.operation_id));
    const step=plan?.steps.find(s=>s.operation_id===op.operation_id);
    if(!step)return null;
    const {public_baseline, ...fact}=step;
    return structuredClone({...fact,status:'holding',result:op.result,agreement_id:plan.id,
      authority_current:plan===this.agreement&&plan.scope===scopeOf(observation)&&plan.status==='active',
      observed_effects:(step.observed_effects??[]).map(effect=>({...effect,current:visible(observation,effect.target_id)?.state?.[effect.key]??null}))});
  }
  observeHoldEffects(op, observation) {
    const step=[this.agreement,...this.archive.toReversed()].filter(Boolean).flatMap(p=>p.steps).find(s=>s.operation_id===op?.operation_id);
    if(!step||op?.phase!=='holding'||!op.result?.confirmed||!op.result?.plate_held)return;
    step.contact_observed_at??=this.now();step.observed_effects??=[];
    // A bounded temporal association, never authored wiring or causal proof.
    if(this.now()-step.dispatched_at>10000||this.now()-step.contact_observed_at>1500)return;
    for(const before of step.public_baseline??[]) {
      const after=visible(observation,before.id);if(!after||before.id===step.target_id)continue;
      for(const [key,value] of Object.entries(before.state)) {
        if(/scope|session|sequence|omitted|interaction_actor|kind|color/.test(key))continue;
        const a=publicValue(value),b=publicValue(after.state[key]);
        if(typeof a==='boolean'&&typeof b==='boolean'&&a!==b&&step.observed_effects.length<8&&
          !step.observed_effects.some(e=>e.target_id===after.id&&e.key===key))
          step.observed_effects.push({target_id:after.id,label:after.label,key,before:a,during:b,source:'observed_near_hold_contact',causal_proof:false});
      }
    }
  }
  carryExecution(operationId,step) {
    const previous=this.archive.toReversed().flatMap(p=>p.steps).find(s=>s.operation_id===operationId);
    if(!previous)fail('cooperation_missing_execution');
    for(const key of ['operation_id','status','result','public_baseline','dispatched_at','contact_observed_at','observed_effects'])
      if(previous[key]!==undefined)step[key]=structuredClone(previous[key]);
  }
  mayRelease(operationId, observation) {
    const plan = this.agreement;
    if (!plan || plan.status!=='active' || plan.scope !== scopeOf(observation) || this.now() >= plan.expires_at) return false;
    const step = plan.steps.find(s => s.operation_id === operationId && s.status === 'holding');
    return Boolean(step && conditionsHold(step.until, observation));
  }
  finish(){
    const plan=this.agreement;if(plan?.status==='active'&&plan.steps.every(s=>['completed','released'].includes(s.status)))this.retire('agreement','completed');
  }
  execution(op) {
    if (!op) return false;
    // Execution facts outlive scope-limited authorization. Updating archived
    // facts never revives its pending steps, signals or release permission.
    const plan = [this.agreement,...this.archive.toReversed()].find(p=>p?.steps.some(s=>s.operation_id===op.operation_id)), step = plan?.steps.find(s => s.operation_id === op.operation_id);
    if (!step || !['active','holding','releasing'].includes(step.status)) return false;
    let state = step.status;
    if (op.status === 'running' && op.phase === 'holding' && op.result?.confirmed && op.result.plate_held) state = 'holding';
    if (op.result?.confirmed) {
      if (op.status === 'completed' && step.action === 'ride_lift' && op.result.ai_boarded && op.result.ai_disembarked &&
          (step.ride.party !== 'together' || (op.result.pair_boarded && op.result.pair_at_stop))) state='completed';
      if (op.status === 'completed' && ((step.action === 'move_to' && op.result.arrived) || (step.action === 'interact' && op.result.interaction_applied))) state = step.action==='interact'&&step.desired_active!==null?'verifying':'completed';
      if (op.status === 'cancelled' && step.action === 'hold_plate' && op.result.stopped && op.result.released) state = 'released';
      if (op.status === 'failed') state = 'failed';
    }
    if (state === step.status) return false;
    step.status = state; step.result = structuredClone(op.result); this.revision++;
    if (state === 'failed'&&plan===this.agreement) plan.status = 'suspended';
    this.finish();
    return true;
  }
}

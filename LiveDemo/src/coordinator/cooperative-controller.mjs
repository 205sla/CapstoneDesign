import { randomUUID } from 'node:crypto';
import { fail, stableJSON, liftDockIdentity } from './contracts.mjs';
import { CooperativeMemory, scopeOf, conditionsHold } from './cooperative-memory.mjs';
import { auditCompanionClaims } from './companion-claims.mjs';
import { cooperationTargets, witnessedInteraction, witnessedInteractions, transferHypotheses, liftRoutes } from './companion-context.mjs';
import {AgenticPuzzleMemory} from './agentic-puzzle-memory.mjs';
import { spatialFacts } from './spatial-context.mjs';
import { confirmedMotion } from './execution-speech.mjs';

const readOnly = a => a?.intent==='keep'&&a.basis==='information'&&a.plan===null&&a.proposal_id===null&&a.next_step===null&&!a.release;
import { passageCandidate, liftOfferAvailable } from './test1016-passage.mjs';
import {explorationRoute} from './joint-exploration.mjs';
import {actionReasons,independentOptions} from './independent-action.mjs';
import {timingReason} from './joint-exit.mjs';
import { routeExplanation } from './test1016-action.mjs';
const terminal = op => !op || ['completed','cancelled','failed'].includes(op.status);
const evidence = turns => turns.map(({utterance_id,speaker,text,order}) => ({utterance_id,speaker,text,order}));
// Runtime operations also own timer handles; only immutable public evidence is
// serializable and relevant to the speech boundary.
const executionEvidence=op=>op?structuredClone(Object.fromEntries(['operation_id','action','target_label','status','phase','result','cancelRequested'].map(k=>[k,op[k]??null]))):null;
const planDigest=plan=>plan?{id:plan.id,status:plan.status,goal:plan.goal,...(Object.hasOwn(plan,'ambiguous')?{ambiguous:plan.ambiguous}:{}),
  steps:plan.steps.map(({key,actor,action,target_id,target_label,activation,status,after,ride})=>({key,actor,action,target_id,target_label,activation,status,after,...(ride?{ride}:{})}))}:null;
const holdSafetyEvidence=input=>({operation:input.current_execution?.operation_id,
  effects:input.ongoing_commitment?.observed_effects,
  conditions:(input.ongoing_commitment?.until??[]).map(c=>({condition:c,object:input.observation.objects.find(o=>o.id===c.target_id)})),
  people:input.observation.objects.filter(o=>o.state?.role==='player').map(o=>({id:o.id,position:o.position,state:o.state}))});

/** Schedules the SAME action AI; stores/validates its interpretation, never parses intent itself. */
export class CooperativeController {
  constructor(coordinator,{schedule=true}={}) {
    this.c = coordinator; this.memory = new CooperativeMemory(); this.generation = 0;
    if(coordinator.config?.agenticMemory && coordinator.config.companionRecall)
      this.agentMemory=new AgenticPuzzleMemory({diagnose:(event,data)=>coordinator.diagnose(event,data),persist:coordinator.config.mode==='unreal'});
    this.users = []; this.assistants = new Map(); this.processedAssistants = new Map(); this.worldDirty = false;
    this.auditOnlyAssistants=new Map();this.lastAssistantMeaningOrder=0;
    this.provisional=null;this.openQuestion=null;this.provisionalTtlMs=45000;this.questionTtlMs=60000;this.auditedAssistants=new Map();
    this.receipts=new Map();this.sequence=0;this.deferred=null;this.revocation=0;this.voiceOrders=new Map();this.offerAuthorityFloor=0;
    this.objective=null;this.delegatedOffer=null;this.objectiveTtlMs=120000;
    this.busy = false; this.closed = false; this.lastObservation = null; this.invalidation = [];
    this.onResult = () => { if (this.memory.execution(this.c.operation)) this.publish('progress'); this.changed(); };
    this.c.on('execution_result', this.onResult);
    this.c.on('update', this.onResult);
    this.onVoiceSettled = () => this.kick(); this.c.on('voice_input_settled', this.onVoiceSettled);
    // Native v1 currently answers snapshots but does not emit world-change
    // notifications. Poll public state while a scoped agreement/proposal exists.
    // Eligibility/fingerprint gates below avoid polling the model itself.
    if(schedule){this.observationTimer=setInterval(()=>{
      if(this.memory.agreement||this.memory.proposal||this.memory.roles||this.deferred||this.openQuestion||this.provisional||this.objective?.state==='available')this.changed();
    },500);this.observationTimer.unref?.();}
  }
  snapshot() { return { ...this.memory.snapshot(), delegated_objective:this.objectiveInput(), generation:this.generation, busy:this.busy, pending_user_count:this.users.length,open_question:this.openQuestion?this.questionInput():null,provisional:Boolean(this.provisional) }; }
  captureVoiceContinuation() {
    const data={question:this.openQuestion ? {question:this.openQuestion.question,source_turns:this.openQuestion.source_turns,candidate_ids:this.openQuestion.candidate_ids} : null,
      objective:this.objective?.state==='available'?{goal:this.objective.goal,source_turns:this.objective.source_turns}:null,
      proposal:planDigest(this.memory.proposal),agreement:planDigest(this.memory.agreement),roles:planDigest(this.memory.roles),
      requests:this.users.filter(t=>t.source?.startsWith('voice')).map(t=>({text:t.text,utterance_ids:t.utterance_ids})).slice(-4)};
    if(!data.question&&!data.objective&&!data.proposal&&!data.agreement&&!data.roles&&!data.requests.length)return;
    this.voiceContinuation=structuredClone({...data,identity:this.c.context,scope:this.lastObservation?scopeOf(this.lastObservation):null,
      expires_at:Date.now()+600000,permission:'context_only_requires_new_user_confirmation_and_current_validation'});
    this.c.diagnose('cooperation.voice_continuation_saved',{scope:this.voiceContinuation.scope,has_question:!!data.question,requests:data.requests.length});
  }
  objectiveInput() {
    const d=this.objective;if(!d)return null;
    const candidates=d.state==='available'?(this.lastObservation?.available_actions??[])
      .filter(a=>['move_to','interact'].includes(a.action)).map(a=>{
        const o=this.lastObservation.known_objects.find(o=>o.id===a.target_id&&o.visibility==='visible');
        return o?{action:a.action,target_id:o.id,label:o.label,kind:o.state.kind??o.kind,color:o.state.color??null,actor:o.state.interaction_actor??null}:null;
      }).filter(Boolean):[];
    return structuredClone({id:d.id,state:d.state,goal:d.goal,source_turns:d.source_turns,expires_at:d.expires_at,reason:d.reason??null,limit:'one_immediate_ai_step',
      candidates:candidates.slice(0,8),omitted_candidates:Math.max(0,candidates.length-8)});
  }
  revokeObjective(reason) {
    this.delegatedOffer=null;
    if(this.objective?.state!=='available')return;
    Object.assign(this.objective,{state:'revoked',reason});
    this.c.admissionNotice('cancelled',{reason},this.objective.task);this.publish('objective_revoked');
  }
  rememberObjective(answer,selected,fresh,task) {
    if(answer.basis!=='direct'||!selected.length||answer.plan!==null||answer.next_step!==null||answer.release||answer.proposal_id!==null||
       typeof answer.objective_goal!=='string'||!answer.objective_goal.trim()||answer.objective_goal.length>300)
      fail('cooperation_objective_contract');
    this.revokeObjective('superseded');
    if(!terminal(this.c.operation)||!fresh.execution_idle||this.memory.agreement&&this.memory.agreement.status!=='completed'){
      this.c.admissionNotice('asking',{question:'지금 맡은 일을 어떻게 이어갈지 먼저 정해 줘.'},task);return;
    }
    this.memory.retire('proposal','superseded');
    this.offerAuthorityFloor=Math.max(this.offerAuthorityFloor,...selected.map(t=>t.order));
    this.objective={id:randomUUID(),state:'available',goal:answer.objective_goal,source_turns:evidence(selected),task,
      scope:scopeOf(fresh),revocation:this.revocation,created_at:Date.now(),expires_at:Date.now()+this.objectiveTtlMs};
    const chosen=answer.delegated_action;
    const target=chosen && fresh.known_objects.find(o=>o.id===chosen.target_id && o.visibility==='visible');
    if(this.c.config.test1016Turns && !this.memory.roles && target && (chosen.action==='move_to' ||
       (chosen.action==='interact' && target.state?.device_active===false && !this.sharedTiming(fresh,target.id))) &&
       fresh.available_actions.some(a=>a.action===chosen.action && a.target_id===target.id && !Object.keys(a.arguments??{}).length)){
      const step={key:'s1',actor:'ai',action:chosen.action,target_id:target.id,activation:'immediate',
        after:[],when:[],until:[],desired_active:chosen.action==='interact'?true:null};
      const plan=this.memory.authorize({goal:answer.objective_goal,steps:[step]},evidence(selected),fresh);
      plan.delegated_objective_id=this.objective.id;
      plan.map_event={kind:'delegated_action',id:target.id,basis:actionReasons(fresh,step,this.agentMemory?.export('').witnessed_patterns,
        this.leverRoutes?.get(target.id)?.opened)[0]};
      Object.assign(this.objective,{state:'consumed',reason:'chosen_from_user_delegation',agreement_id:plan.id});
      this.publish('objective_consumed');this.dispatch(plan.steps[0],fresh,task);return true;
    }
    this.c.admissionNotice('awaiting_intent',{},task);this.publish('objective_available');
  }
  async acceptDelegatedOffer() {
    const p=this.delegatedOffer,d=this.objective;if(!p)return false;
    if(this.users.length||this.c.voiceInputs.size||this.openQuestion||this.provisional||this.deferred)return false;
    const fresh=await this.observe();
    if(this.users.length||this.c.voiceInputs.size||this.openQuestion||this.provisional||this.deferred)return false;
    if(this.delegatedOffer!==p)return false;
    this.delegatedOffer=null;
    try {
      if(d!==this.objective||d?.state!=='available'||d.id!==p.objective_id||d.revocation!==this.revocation||
         Date.now()>=d.expires_at||Date.now()-p.created_at>30000||scopeOf(fresh)!==d.scope)fail('cooperation_delegation_expired');
      if(!terminal(this.c.operation)||!fresh.execution_idle)fail('cooperation_execution_busy');
      if(p.turns.some(t=>this.assistants.get(t.utterance_id)?.text!==t.text||t.order<=this.offerAuthorityFloor))
        fail('cooperation_delegation_speech_changed');
      if(p.turns.some(t=>Date.now()-t.received_at>30000)||[...this.assistants.values()].some(t=>
        t.order>Math.max(...p.turns.map(s=>s.order))))fail('cooperation_delegation_speech_superseded');
      if(p.turns.some(t=>t.idle_at_speech!==true||!terminal(t.execution_at_speech)))fail('cooperation_delegation_execution_echo');
      const current=this.decisionEvidence(this.input('assistant',fresh,[],p.turns),fresh);
      if(this.decisionFingerprint(current,p.answer)!==p.fingerprint)fail('cooperation_delegation_evidence_changed');
      const step=this.memory.proposal?.steps?.[0];
      if(this.c.config.test1016Turns && step?.action==='interact' && this.sharedTiming(fresh,step.target_id))return false;
      const plan=this.memory.acceptDelegated(p.proposal_id,d,fresh);
      // Consume before dispatch, including failure/no-op. Later AI commentary
      // cannot retry a toggle or grant another autonomous step.
      Object.assign(d,{state:'consumed',reason:'accepted',agreement_id:plan.id});
      this.publish('objective_consumed');this.dispatch(plan.steps[0],fresh,d.task);return true;
    } catch(error) {
      this.c.diagnose('cooperation.delegation_rejected',{code:error.code,objective_id:d?.id,proposal_id:p.proposal_id});
      this.revokeObjective(error.code??'invalid_proposal');
      return false;
    }
  }
  diagnosticState() {
    return {generation:this.generation,intent_generation:this.c.intentGeneration,busy:this.busy,model_unsettled:this.c.modelUnsettled,
      pending_voice_ids:[...this.c.voiceInputs],pending_requests:this.users.map(t=>({command_id:t.command_id,task_id:t.task_id,
        utterance_ids:t.utterance_ids,age_ms:Math.round(performance.now()-t.received_at_ms)})),
      ledger_revision:this.memory.revision,proposal_id:this.memory.proposal?.id??null,agreement_id:this.memory.agreement?.id??null,
      operation_id:this.c.operation?.operation_id??null,evaluation_id:this.currentEvaluationId??null};
  }
  publish(reason) {
    const value = {reason,...this.snapshot()}; this.c.diagnose('cooperation.changed',value);
    this.c.emit('cooperation_update',structuredClone(value));
  }
  receipt(entry) {
    // Preserve arrival order outside the rolling language window. No clock comparison.
    for(const turn of this.c.memory.utterances)if(!this.receipts.has(turn.utterance_id))this.receipts.set(turn.utterance_id,++this.sequence);
    if(!this.receipts.has(entry.utterance_id))this.receipts.set(entry.utterance_id,++this.sequence);
    while(this.receipts.size>256)this.receipts.delete(this.receipts.keys().next().value);
    return {...entry,order:this.receipts.get(entry.utterance_id)};
  }
  beginVoice(id) { if(!this.voiceOrders.has(id))this.voiceOrders.set(id,++this.sequence); }
  bindVoice(id,entry) { const order=this.voiceOrders.get(id);if(order!==undefined)this.receipts.set(entry.utterance_id,order); }
  rememberSpeakingOperation(utteranceId,operation) {
    if (!operation) return;
    this.speakingOperations ??= new Map();
    this.speakingOperations.set(utteranceId,operation);
    if (this.speakingOperations.size>64) this.speakingOperations.delete(this.speakingOperations.keys().next().value);
  }
  observeLeverRoutes(o) {
    if (!this.c.config?.test1016Turns) return;
    const epoch = JSON.stringify([o.map_instance_id,o.agent_context?.respawn_epoch]);
    if (this.routeEpoch===epoch && this.routeRevision>=o.observation_revision) return;
    const routes = new Map();
    for (const item of o.known_objects) {
      if (item.visibility!=='visible' || !item.state?.approach_route) continue;
      const previous = this.routeEpoch===epoch && this.leverRoutes?.get(item.id);
      const blocked = item.state.approach_route==='blocked';
      routes.set(item.id,{blocked,opened:!blocked && Boolean(previous?.blocked || previous?.opened)});
    }
    this.leverRoutes=routes;
    this.routeEpoch=epoch;
    this.routeRevision=o.observation_revision;
  }
  endVoice(id) { this.voiceOrders.delete(id); }
  sameRequests(requests) { return this.users.length===requests.length&&requests.every(r=>this.users.includes(r)); }
  decisionEvidence(input,observation) {
    // Capture before inference. Once the model binds an entity ID, unrelated
    // movement cannot retarget it; resume compares its dependencies below.
    return stableJSON({scope:scopeOf(observation),identity:this.c.context,ledger:input.ledger,
      operation:executionEvidence(this.c.operation),objects:input.observation.objects,
      affordances:input.observation.affordances,hold:holdSafetyEvidence(input),holding:input.current_execution?.phase==='holding',
      plan_dependencies:{proposal:this.memory.proposal?.steps,agreement:this.memory.agreement?.steps},offer_floor:this.offerAuthorityFloor});
  }
  decisionFingerprint(captured,answer) {
    const value=JSON.parse(captured),ids=new Set(answer.candidate_ids??[]);
    if(answer.delegated_action)ids.add(answer.delegated_action.target_id);
    const steps=answer.plan?.steps??(answer.intent==='accept'?value.plan_dependencies.proposal:answer.next_step?value.plan_dependencies.agreement:[])??[];
    for(const step of steps){if(step.target_id)ids.add(step.target_id);
      for(const c of [...(step.when??[]),...(step.until??[])]){if(c.target_id)ids.add(c.target_id);if(c.subject_id)ids.add(c.subject_id);}}
    value.objects=value.objects.filter(o=>ids.has(o.id));
    // A resolved plan binds entity IDs at interpretation time. Looking around
    // afterwards cannot retarget those IDs. Real positions/state/affordances
    // remain dependencies; unresolved spatial questions still retain the view.
    if(steps.length&&answer.intent!=='ask')value.objects=value.objects.map(({view_context,...object})=>object);
    const rideOnly = new Set(steps.filter(s=>s.action==='ride_lift').map(s=>s.target_id));
    for (const s of steps) {
      if (s.action!=='ride_lift') rideOnly.delete(s.target_id);
      for (const c of [...(s.when??[]),...(s.until??[])]) {rideOnly.delete(c.target_id);rideOnly.delete(c.subject_id);}
    }
    if (rideOnly.size) value.objects=value.objects.map(o=>rideOnly.has(o.id)?liftDockIdentity(o):o);
    value.affordances=value.affordances.filter(a=>ids.has(a.target_id));
    if(!value.holding||answer.hold_transition==='retain')delete value.hold;
    delete value.plan_dependencies;
    return stableJSON(value);
  }
  provisionalInvalid(p,observation) {
    if (this.c.config?.test1016Turns && p.input?.open_question?.id !== this.openQuestion?.id) return 'question_changed';
    if(p.revocation!==this.revocation||p.capturedScope!==scopeOf(observation))return 'scope_changed';
    if(performance.now()-p.returnedAt>=this.provisionalTtlMs)return 'expired';
    if(!p.requests.every(r=>this.users.includes(r)))return 'request_withdrawn';
    if(p.turns.some(t=>this.c.memory.utterances.find(u=>u.utterance_id===t.utterance_id)?.text!==t.text))return 'transcript_changed';
    const now=this.input('user',observation,p.turns,[]);
    if(this.decisionFingerprint(this.decisionEvidence(now,observation),p.answer)!==this.decisionFingerprint(p.capturedEvidence,p.answer))return 'public_or_execution_changed';
    return null;
  }
  planAnswersCurrentQuestion() {
    const p=this.provisional;
    return this.c.config.test1016Turns && this.openQuestion && p?.input.open_question?.id===this.openQuestion.id &&
      ['answer','supersede'].includes(p.answer.question_disposition);
  }
  storeProvisional(context) {
    this.dropProvisional('replaced');
    this.provisional={...context,answer:structuredClone(context.answer),turns:structuredClone(context.turns),returnedAt:performance.now()};
    this.c.diagnose('cooperation.provisional_stored',{evaluation_id:context.evaluationId,answer:context.answer,request_ids:context.requests.map(r=>r.command_id),
      ...this.diagnosticState(),captured_generation:context.generation,current_generation:this.generation,
      reasons:[...(context.generation!==this.generation?['generation_changed']:[]),...(this.c.voiceInputs.size?['voice_input_pending']:[])]});
    const steps=context.answer.plan?.steps??[];
    const targets=steps.filter(s=>s.actor==='ai').flatMap(s=>{
      const o=context.input.observation.objects.find(o=>o.id===s.target_id);
      return o?[{target:s.target_id,action:s.action,label:o.label,kind:o.state.kind??o.kind,color:o.state.color??null}]:[];
    });
    this.c.admissionNotice('provisional',{targets},context.task);
  }
  dropProvisional(reason,retire=false) {
    const p=this.provisional;if(!p)return;
    this.provisional=null;
    this.c.diagnose('cooperation.provisional_discarded',{evaluation_id:p.evaluationId,reason});
    this.c.admissionNotice('assessing',{targets:[],reason},p.task);
    if(retire)for(const r of p.requests){this.users=this.users.filter(t=>t!==r);this.c.admissionNotice('cancelled',{reason},r);}
  }
  consumeInformation({answer,turns,requests,task}) {
    if(answer.evidence_ids.some(id=>!turns.some(t=>t.utterance_id===id)))fail('cooperation_invalid_evidence');
    const consumed=requests.filter(r=>r===task||r.utterance_ids.some(id=>answer.evidence_ids.includes(id)));
    this.users=this.users.filter(r=>!consumed.includes(r));
    if(answer.turn_reply==='blocked_route' && this.openQuestion && task.replyToQuestion===this.openQuestion.id &&
        ['answer','supersede'].includes(answer.question_disposition))this.clearQuestion(answer.question_disposition);
    for(const r of consumed)this.c.admissionNotice(r===task?'unchanged':'merged',
      r===task && (answer.turn_reply || this.c.config?.test1016Turns) ?
        {turn_reply:answer.turn_reply??'talk',continued_operation_id:answer.continued_operation_id,
          ...(answer.blocked_target?{blocked_target:answer.blocked_target,trip_destination:answer.trip_destination}:{})} : {},r);
    this.c.diagnose('cooperation.information_consumed',{request_ids:consumed.map(r=>r.command_id),provisional_retained:Boolean(this.provisional)});
  }
  questionInput() {
    const q=this.openQuestion;if(!q)return null;
    return structuredClone({id:q.id,question:q.question,candidate_ids:q.candidate_ids,candidate_domain:'previous_interpretation_not_user_constraint',source_turns:q.source_turns,floor_order:q.floor_order,
      ...(q.input_failure?{reason:q.input_failure.kind}:{})});
  }
  holdFailedInput(event,bufferedTurns=[],{recognized=false,throughOrder=null}={}) {
    // The failed item's onset order, not its delayed callback, separates the
    // old request from a genuine later clarification (which may already exist).
    const previous=this.openQuestion,order=throughOrder??this.voiceOrders.get(event.id)??this.sequence;
    const delegated=this.objective?.state==='available'&&this.objective.source_turns.every(t=>t.order<=order)?this.objective:null;
    const turnsOf=r=>r.utterance_ids.map(id=>this.c.memory.utterances.find(u=>u.utterance_id===id)).filter(Boolean).map(t=>this.receipt(t));
    const parked=this.users.filter(r=>{const turns=turnsOf(r);return turns.length&&turns.every(t=>t.order<=order);});
    if(delegated){parked.push(delegated.task);this.revokeObjective('uncertain_input');}
    const prefix=bufferedTurns.map(t=>this.receipt({...t,speaker:'user'})).filter(t=>t.order<=order);
    const waitingAgreement=this.memory.agreement?.steps.some(s=>s.actor==='ai'&&s.status==='pending');
    if(!previous&&!parked.length&&!prefix.length&&!this.deferred&&!waitingAgreement)return false;
    this.parkUndispatched();
    const sourceTurns=[...(previous?.source_turns??[]),...(delegated?.source_turns??[]),...parked.flatMap(turnsOf),...prefix,
      ...(waitingAgreement?this.memory.agreement.accepted_by:[])].filter((t,n,a)=>a.findIndex(u=>u.utterance_id===t.utterance_id)===n);
    // One owner: a question holds the original request, not a runnable queue
    // entry plus a second independent permission. Saved decisions are evidence
    // only; answering the question must revalidate/compile against fresh state.
    const tasks=[...(previous?.tasks??[]),...parked].filter((t,n,a)=>a.indexOf(t)===n);
    const task=previous?.task??parked.at(-1)??{task_id:randomUUID(),task_epoch:this.c.epoch+1,command_id:randomUUID(),
      text:sourceTurns.map(t=>t.text).join('\n'),source:'voice_uncertain',utterance_ids:sourceTurns.map(t=>t.utterance_id),received_at_ms:performance.now()};
    const question=previous?.question??(recognized && this.c.config.test1016Turns ? '어느 쪽부터 맡으면 될지 헷갈렸어. 하나만 짚어 줄래?' :
      recognized?'방금 말은 들었지만 처리하지 못했어. 어떻게 이어갈지 다시 알려줘.':'마지막 말을 잘 듣지 못했어. 앞서 부탁한 일을 이어 할지, 바꿀지 알려줘.');
    this.openQuestion={...previous,id:previous?.id??randomUUID(),question,candidate_ids:previous?.candidate_ids??[],
      source_turns:structuredClone(evidence(sourceTurns)),tasks,task,floor_order:Math.max(previous?.floor_order??0,order),
      scope:previous?.scope??(this.lastObservation?scopeOf(this.lastObservation):null),createdAt:previous?.createdAt??performance.now(),
      attempts:previous?.attempts??0,input_failure:{id:event.id,reason:event.reason,kind:recognized?'input_unprocessed':'input_uncertain'},
      saved_decision:this.provisional?structuredClone(this.provisional.answer):previous?.saved_decision??null};
    this.users=this.users.filter(t=>!parked.includes(t));this.generation++;this.c.intentGeneration++;
    this.dropProvisional('parked_into_question');
    for(const t of tasks)Object.assign(t,{state:'asking',question,question_id:this.openQuestion.id});
    Object.assign(task,{state:'asking',question,question_id:this.openQuestion.id});
    this.c.diagnose('cooperation.input_held',{...this.questionInput(),failed_input_id:event.id,request_ids:tasks.map(t=>t.command_id)});
    // Repeated failures update the floor without resetting TTL/attempts or
    // repeatedly asking aloud. The ordinary asking route handles real answers.
    if(!previous?.input_failure)this.c.emit('request_update',structuredClone({...this.c.context,...task}));
    this.publish('uncertain_input');return true;
  }
  rememberClarification(task) {
    const previous=this.openQuestion;
    const sourceTurns=(this.currentRequests??[]).includes(task)?this.currentInput?.user_turns??[]:
      (task.utterance_ids??[]).map(id=>this.c.memory.utterances.find(t=>t.utterance_id===id)).filter(Boolean).map(t=>this.receipt(t));
    const candidates=[...new Set((task.candidate_ids??[]).filter(id=>this.lastObservation?.known_objects.some(o=>o.id===id&&o.visibility==='visible')))];
    const narrowed=previous && candidates.length>0 && candidates.length<previous.candidate_ids.length &&
      candidates.every(id=>previous.candidate_ids.includes(id));
    const attempts=(previous?.attempts??0)+1;
    const unchangedAttempts=narrowed?1:(previous?.unchangedAttempts??0)+1;
    if(unchangedAttempts>2){
      this.dropProvisional('clarification_exhausted',true);this.retireDeferred();this.clearQuestion('exhausted');
      Object.assign(task,{state:'failed',reason:'clarification_exhausted',question:null});return;
    }
    this.openQuestion={id:randomUUID(),question:task.question,candidate_ids:candidates,unchangedAttempts,
      source_turns:structuredClone([...(previous?.source_turns??[]),...sourceTurns].filter((t,n,a)=>a.findIndex(u=>u.utterance_id===t.utterance_id)===n)),
      floor_order:this.sequence,scope:this.lastObservation?scopeOf(this.lastObservation):null,createdAt:previous?.createdAt??performance.now(),attempts,task,
      ...(previous?.input_failure?{input_failure:previous.input_failure,tasks:[...new Set([...(previous.tasks??[]),previous.task])],saved_decision:previous.saved_decision}:{})};
    task.question_id=this.openQuestion.id;
    this.c.diagnose('cooperation.clarification_opened',{...this.questionInput(),attempts});
  }
  clearQuestion(reason) {
    const q=this.openQuestion;if(!q)return;
    this.openQuestion=null;
    if(q.input_failure){
      this.retireDeferred();
      const resolved=['answer','supersede','withdraw'].includes(reason);
      const state=resolved&&reason!=='withdraw'?'merged':['expired','exhausted'].includes(reason)?'failed':'cancelled';
      for(const task of new Set([...(q.tasks??[]),q.task]))this.c.admissionNotice(state,{reason:resolved?'clarification_resolved':reason},task);
      if(!resolved){
        if(this.memory.agreement?.steps.some(s=>s.actor==='ai'&&s.status==='pending')){
          this.memory.agreement.status='suspended';this.memory.revision++;
        }
      }
    }
    this.c.diagnose('cooperation.clarification_closed',{id:q.id,reason});
    this.c.emit('clarification_update',{id:q.id,command_id:q.task.command_id,state:'closed',reason});
  }
  retireDeferred() {
    if(this.deferred&&this.memory.agreement?.id===this.deferred.agreement_id){this.memory.agreement.status='suspended';this.memory.revision++;}
    this.deferred=null;
  }
  expirePending() {
    if(this.voiceContinuation && (Date.now()>=this.voiceContinuation.expires_at ||
        Object.keys(this.voiceContinuation.identity).some(k=>this.voiceContinuation.identity[k]!==this.c.context[k]))) this.voiceContinuation=null;
    if(this.objective?.state==='available'&&Date.now()>=this.objective.expires_at)this.revokeObjective('expired');
    if(this.provisional&&performance.now()-this.provisional.returnedAt>=this.provisionalTtlMs)this.dropProvisional('expired',true);
    if(this.openQuestion && this.users.at(-1)?.replyToQuestion!==this.openQuestion.id &&
        performance.now()-this.openQuestion.createdAt>=this.questionTtlMs){
      const q=this.openQuestion;this.dropProvisional('clarification_expired',true);this.retireDeferred();
      this.clearQuestion('expired');if(!q.input_failure)this.c.admissionNotice('failed',{reason:'clarification_expired'},q.task);
    }
  }
  resolveQuestion(answer,turns,fresh,task) {
    const q=this.openQuestion;
    if(!q)return true;
    if(answer.intent==='ask')return true;
    const selected=turns.filter(t=>answer.evidence_ids.includes(t.utterance_id));
    const recent=selected.length&&selected.every(t=>t.speaker==='user'&&t.order>q.floor_order);
    const disposition=answer.question_disposition;
    const intent=answer.intent;
    const targets=(answer.plan??this.memory.proposal)?.steps.filter(s=>s.actor==='ai').map(s=>s.target_id)??[];
    const valid=recent&&((disposition==='withdraw'&&['cancel','pause'].includes(intent))||
      (disposition==='supersede'&&['request','revise'].includes(intent))||
      (disposition==='answer'&&['request','revise','accept'].includes(intent)&&
        (!q.candidate_ids.length||targets.length&&q.candidate_ids.includes(targets[0]))));
    if(valid){
      if(disposition==='supersede'&&targets.some(id=>!q.candidate_ids.includes(id)))
        this.c.diagnose('cooperation.clarification_premise_revised',{id:q.id,previous_candidates:q.candidate_ids,target_ids:targets,evidence_ids:answer.evidence_ids});
      this.clearQuestion(disposition);return true;
    }
    if(disposition==='retain'&&intent==='record_roles'&&answer.next_step===null&&!answer.release)return true;
    this.c.diagnose('cooperation.clarification_resolution_rejected',{id:q.id,answer});
    this.users=this.users.filter(r=>!(this.currentRequests??[]).includes(r));
    this.c.admissionNotice('asking',{question:q.question,candidate_ids:q.candidate_ids},task);
    return false;
  }
  parkUndispatched() {
    const task=this.c.task,a=task?.cooperative;
    if(!a || !this.c.current(task) || !['received','observing','deciding','checking','blocked'].includes(task.state) || !terminal(this.c.operation))return;
    if(this.memory.agreement?.map_event){
      this.c.invalidate(task);this.c.pending=false;this.memory.retire('agreement','user_interrupted_passage');
      this.c.notice('cancelled',{reason:'user_interrupted_passage'},task);return;
    }
    this.deferred={key:a.step_key,agreement_id:a.agreement_id,revocation:this.revocation,task};
    this.c.invalidate(task);this.c.pending=false;task.state='parked';
    this.c.diagnose('cooperation.step_parked',{agreement_id:a.agreement_id,step_key:a.step_key,revocation:this.revocation});
  }
  withdraw(commandId) {
    if(this.objective?.state==='available'&&this.objective.task.command_id===commandId){
      const task=this.objective.task;this.revokeObjective('withdrawn');return task;
    }
    const held=this.openQuestion?.input_failure&&[...this.openQuestion.tasks,this.openQuestion.task].find(t=>t.command_id===commandId);
    if(held){this.evaluationController?.abort();this.dropProvisional('withdrawn');this.clearQuestion('withdrawn');
      this.generation++;this.revocation++;this.c.intentGeneration++;return held;}
    const removed=this.users.filter(t=>t.command_id===commandId);
    if(!removed.length)return null;
    this.users=this.users.filter(t=>t.command_id!==commandId);
    if(this.provisional?.requests.some(t=>t.command_id===commandId))this.dropProvisional('withdrawn');
    this.generation++;this.c.intentGeneration++;
    this.c.diagnose('cooperation.queue_changed',{reason:'withdraw',command_id:commandId,...this.diagnosticState()});
    return removed[0];
  }
  submit(request) {
    if(this.users.length>=8)fail('cooperation_pending_capacity');
    this.generation++; this.c.intentGeneration++;this.parkUndispatched();
    // Speech changes applicability, not the lifetime of read-only inference.
    // Explicit revocation still aborts; no result can dispatch across unresolved input.
    const task={task_id:randomUUID(),task_epoch:this.c.epoch+1,command_id:request.command_id,text:request.text,
      source:request.source,utterance_ids:[...request.utterance_ids],state:'assessing',received_at_ms:performance.now()};
    if(request.source==='text') task.utterance_ids.push(this.c.memory.add({speaker:'user',text:request.text}).utterance_id);
    if(this.c.config.test1016Turns && this.openQuestion && task.received_at_ms < this.openQuestion.createdAt + this.questionTtlMs)
      task.replyToQuestion=this.openQuestion.id;
    this.c.memory.bind(task.utterance_ids,task.task_id);
    this.c.commands.set(task.command_id,task);
    this.c.commandSubmissions.set(task.command_id,{text:task.text,turns:structuredClone(request.pending_user_turns??null)});
    this.users.push(task);
    // Read-only assistant analysis yields to a real user request. bounded()
    // retains the model slot until the adapter actually settles; late results
    // are fenced below, and the original statement remains queued for audit.
    if(this.busy&&this.currentTrigger==='assistant'&&(this.objective?.state!=='available'||this.currentInput?.audit_only)&&this.evaluationController){
      this.yieldedAssistantEvaluation=this.currentEvaluationId;
      this.evaluationController.abort();
      this.c.diagnose('cooperation.assistant_yielded',{evaluation_id:this.currentEvaluationId,reason:'user_request'});
    }
    for(const id of task.utterance_ids){const turn=this.c.memory.utterances.find(u=>u.utterance_id===id);if(turn)this.receipt(turn);}
    this.c.admission=task; this.c.admissionNotice('assessing',{},task);
    this.c.diagnose('cooperation.queue_changed',{reason:'submit',command_id:task.command_id,...this.diagnosticState()});
    this.kick(); return structuredClone(task);
  }
  rememberLeverOffer(entry,target,observation) {
    this.rememberActionOffer(entry,{action:'interact',target_id:target},observation);
  }
  rememberActionOffer(entry,action,observation) {
    // A completed utterance creates a proposal. Only a later player turn can accept it.
    const step={...action,key:'s1',actor:'ai',activation:'immediate',
      after:[],when:[],until:[],desired_active:action.action==='interact'?true:null};
    const heard=this.receipt(entry);
    const proposal=this.memory.propose({goal:entry.text.slice(0,300),steps:[step]},evidence([heard]),observation);
    if(action.action!=='interact')proposal.lift_offer=structuredClone(action);
    this.offerAuthorityFloor=Math.max(this.offerAuthorityFloor,heard.order);
    this.heardLeverOffer=proposal.id;
    this.c.diagnose('cooperation.offer_heard',{proposal_id:proposal.id,utterance_id:entry.utterance_id,action:action.action,target_id:action.target_id});
    this.publish('proposed');
  }
  assistant(entry) {
    if(this.closed || entry.speaker!=='assistant')return;
    const previous=this.assistants.get(entry.utterance_id);
    // Receipt order is immutable; text revision is a separate validity check.
    this.assistants.set(entry.utterance_id,{...structuredClone(this.receipt(entry)),
      received_at:previous?.received_at??Date.now(),
      captured_scope:this.lastObservation?scopeOf(this.lastObservation):null,map_instance_id:this.c.context.map_instance_id,
      settle_at:entry.status==='confirmed'?performance.now():performance.now()+1100,
      execution_at_speech:previous?previous.execution_at_speech:executionEvidence(this.c.operation),
      execution_at_last_delta:executionEvidence(this.c.operation),
      public_at_speech:previous?.public_at_speech??structuredClone(this.lastObservation?.known_objects??[]),
      public_at_last_delta:structuredClone(this.lastObservation?.known_objects??[]),
      idle_at_speech:previous?previous.idle_at_speech:this.lastObservation?.execution_idle===true,
      results_at_speech:previous?previous.results_at_speech:structuredClone(this.c.results.slice(-4))});
    while(this.assistants.size>32){const id=this.assistants.keys().next().value,turn=this.assistants.get(id);
      if(this.auditedAssistants.get(id)!==turn.text)this.c.diagnose('speech.audit_skipped',{utterance_id:id,reason:'history_capacity'});
      this.assistants.delete(id);this.processedAssistants.delete(id);this.auditedAssistants.delete(id);this.auditOnlyAssistants.delete(id);}
    clearTimeout(this.assistantTimer);
    this.assistantSettleAt=performance.now()+1100;
    this.assistantTimer=setTimeout(()=>this.kick(),1100); this.assistantTimer.unref?.();
  }
  changed() {
    if(this.closed)return;
    this.worldDirty=true;
    // Bounded coalescing: continuous native observations cannot postpone forever.
    if(!this.worldTimer){this.worldTimer=setTimeout(()=>{this.worldTimer=null;this.kick();},700);this.worldTimer.unref?.();}
  }
  cancel(reason='cancelled') {
    this.exchangeNotice=null;
    this.exchangeContinuation=null;
    this.voiceContinuation=null;
    if(reason==='cancelled') this.mapTravelPaused=true;
    this.revokeObjective(reason);
    this.evaluationController?.abort();
    this.dropProvisional(reason);this.clearQuestion(reason);
    this.generation++;this.revocation++; this.deferred=null; for(const task of this.users)this.c.admissionNotice('cancelled',{reason},task);
    this.users.length=0; this.assistants.clear();this.auditedAssistants.clear();this.auditOnlyAssistants.clear();this.lastAssistantMeaningOrder=0; this.memory.clear(reason);
    this.worldDirty=false; this.publish(reason);
    this.c.diagnose('cooperation.queue_changed',{reason,...this.diagnosticState()});
  }
  detachDialogue() {
    this.agentMemory?.cancelOrganization();
    this.revokeObjective('dialogue_detached');
    this.evaluationController?.abort();
    this.dropProvisional('dialogue_detached');this.clearQuestion('dialogue_detached');
    this.generation++;this.revocation++;this.deferred=null;this.c.intentGeneration++;
    for(const task of this.users.filter(t=>t.source?.startsWith('voice')))this.c.admissionNotice('cancelled',{reason:'voice_stopped'},task);
    this.users=this.users.filter(t=>!t.source?.startsWith('voice'));this.assistants.clear();this.auditedAssistants.clear();this.auditOnlyAssistants.clear();this.lastAssistantMeaningOrder=0;
    this.memory.retire('proposal','dialogue_closed');this.publish('dialogue_closed_hold_preserved');this.changed();
    this.c.diagnose('cooperation.queue_changed',{reason:'dialogue_detached',...this.diagnosticState()});
  }
  async observe(signal) {
    // Older adapters have no engine revision fence. Only a read started after this
    // operation completed can resolve its postcondition; cached eligible() reads cannot.
    const verifying = this.memory.agreement?.steps.find(step => step.status === 'verifying');
    const observation=await this.c.observe(signal);
    this.agentMemory?.observe(observation);
    if (this.lastObservation && (this.lastObservation.agent_context?.respawn_epoch ?? 0) !== (observation.agent_context?.respawn_epoch ?? 0)) {
      const before=this.lastObservation, previous=before.agent_context, next=observation.agent_context;
      const exchange=before.map_instance_id===observation.map_instance_id && previous?.observation_session &&
        previous.observation_session===next?.observation_session && previous.agent_id && previous.agent_id===next.agent_id &&
        next.respawn_epoch===previous.respawn_epoch+1 && next.position_exchange_epoch===next.respawn_epoch;
      const context=exchange ? this.captureExchangeContext(before,observation) : null;
      this.cancel(exchange?'position_exchange':'stage_respawn');
      this.exchangeContinuation=context;
      this.exchangeNotice=exchange?{scope:scopeOf(observation),at:performance.now()}:null;
      this.recentExchange=exchange?{scope:scopeOf(observation),at:performance.now()}:null;
      if(context)this.c.diagnose('cooperation.exchange_context_saved',{scope:context.scope,source_ids:context.commitments.map(p=>p.id)});
    } else if(this.lastObservation&&scopeOf(this.lastObservation)!==scopeOf(observation)){this.exchangeContinuation=null;this.revokeObjective('scope_changed');this.revocation++;this.deferred=null;this.evaluationController?.abort();this.dropProvisional('scope_changed',true);this.clearQuestion('scope_changed');}
    this.lastObservation=observation;
    const offer=this.memory.proposal;
    if(offer?.lift_offer && !liftOfferAvailable(observation,offer.lift_offer)){
      this.memory.retire('proposal','lift_offer_unavailable');
      this.c.diagnose('cooperation.offer_withdrawn',{proposal_id:offer.id,reason:'lift_offer_unavailable',
        offered_turn_ids:offer.provenance.map(t=>t.utterance_id)});
      this.publish('lift_offer_unavailable');
    }
    this.memory.observeHoldEffects(this.c.operation,observation);
    const previousRevision = this.memory.revision;
    const invalid=this.memory.observe(observation, verifying?.operation_id);
    if(invalid.length){this.invalidation=invalid;this.publish('invalidated');}
    else if (this.memory.revision !== previousRevision) this.publish(this.memory.agreement ? 'progress' : 'completed');
    return observation;
  }
  captureExchangeContext(before,after) {
    const commitments=[];
    for(const plan of [this.memory.agreement,this.memory.roles,this.objective]) {
      if(!plan || plan.scope!==scopeOf(before) || plan.expires_at<=Date.now())continue;
      const interrupted=plan.status==='suspended' && this.c.operation?.error==='position_exchange' &&
        plan.steps.some(s=>s.operation_id===this.c.operation.operation_id);
      if(!interrupted && !['active','declared','paused'].includes(plan.status) && plan.state!=='available')continue;
      const sources=[...(plan.provenance??[]),...(plan.accepted_by??[]),...(plan.source_turns??[])];
      if(!sources.some(t=>t.speaker==='user'))continue;
      commitments.push({id:plan.id,goal:plan.goal,status:plan.status??plan.state,...(plan.actor?{actor:plan.actor}:{}),
        roles:(plan.steps??[]).filter(s=>!['completed','released','cancelled'].includes(s.status))
          .map(s=>({actor:s.actor,action:s.action,label:s.target_label,activation:s.activation,...(s.ride?{ride:s.ride}:{})})),
        source_turns:[...new Map(sources.map(t=>[t.utterance_id,{utterance_id:t.utterance_id,speaker:t.speaker,text:t.text}])).values()]});
    }
    if(!commitments.length){
      const pending=this.exchangeContext(before);
      return pending?{...pending,scope:scopeOf(after)}:null;
    }
    return {scope:scopeOf(after),agent:after.agent_context.agent_id,expires_at:Date.now()+this.memory.proposalTtlMs,
      permission:'context_only_requires_new_confirmation',commitments};
  }
  exchangeContext(observation) {
    const context=this.exchangeContinuation;
    return context && context.expires_at>Date.now() && context.scope===scopeOf(observation) &&
      context.agent===observation.agent_context?.agent_id ? context : null;
  }
  input(trigger,observation,turns,assistantTurns) {
    this.observeLeverRoutes(observation);
    this.agentMemory?.observe(observation);
    const witnessed = this.c.config?.companionRecall && witnessedInteraction(observation, cooperationTargets(this.c));
    const episodes = this.c.config?.companionRecall ? witnessedInteractions(observation) : [];
    const agentic=this.agentMemory?.export(turns.map(t=>t.text).join(' '));
    const userFloor = Math.max(-Infinity,...turns.map(t=>t.order));
    return {trigger,test1016_turns:this.c.config?.test1016Turns===true,question_tracking:true,reference_tracking:true,execution_intent_tracking:true,delegated_objective:this.objectiveInput(),...(this.openQuestion?{open_question:this.questionInput()}:{}),
      conversation_context:this.c.memory.conversationContext?.()??null,
      exchange_context:this.exchangeContext(observation),
      ...(this.voiceContinuation?{voice_resume_context:{...this.voiceContinuation,same_scope:this.voiceContinuation.scope===scopeOf(observation)}}:{}),
      ...(witnessed ? {witnessed_history:witnessed} : {}),
      ...(episodes.length ? {witnessed_episodes:episodes,transfer_hypotheses:transferHypotheses(observation,episodes)} : {}),
      ...(agentic ? {agentic_memory:agentic} : {}),
      ...(trigger==='user' && this.c.config?.test1016Turns?{timing_targets:observation.available_actions
        .filter(a=>a.action==='interact' && this.sharedTiming(observation,a.target_id,agentic?.witnessed_patterns??[])).map(a=>a.target_id)}:{}),
      lift_routes:liftRoutes(observation),
      ...(this.provisional?{pending_request:{evaluation_id:this.provisional.evaluationId,turn_ids:this.provisional.turns.map(t=>t.utterance_id),
        source_turns:evidence(this.provisional.turns),intent:this.provisional.answer.intent,plan:this.provisional.answer.plan}}:{}),identity:{...this.c.context},ledger:{revision:this.memory.revision,proposal:planDigest(this.memory.proposal),agreement:planDigest(this.memory.agreement),roles:planDigest(this.memory.roles)},invalidated:this.invalidation,
      user_turns:evidence(turns),assistant_turns:evidence(assistantTurns),
      heard_lever_offer: this.memory.proposal && this.memory.proposal.id===this.heardLeverOffer ? this.heardLeverOffer : null,
      operation_at_speech:this.speakingOperations?.get(turns.at(-1)?.utterance_id),
      ...(this.memory.agreement?.map_event?.kind==='independent_action' &&
          this.memory.agreement.id===this.c.task?.cooperative?.agreement_id &&
          this.memory.agreement.steps.length===1 ? {self_started_action:true} : {}),
      ...(this.c.config?.test1016Turns && this.memory.agreement?.status!=='completed' &&
        this.memory.agreement?.steps.some(s=>s.when?.length || s.until?.length || s.desired_active!=null) ?
        {test1016_complex_agreement:true} : {}),
      dialogue:this.c.memory.utterances.filter(u=>trigger!=='user'||u.speaker!=='assistant'||this.receipts.get(u.utterance_id)<userFloor)
        .slice(-24).sort((a,b)=>Number.isFinite(a.start_ms)&&Number.isFinite(b.start_ms)?a.start_ms-b.start_ms:0).map(u=>({utterance_id:u.utterance_id,speaker:u.speaker,text:u.text})),
      observation:{execution_idle:observation.execution_idle,coordinate_frame:observation.coordinate_frame,spatial:spatialFacts(observation),objects:observation.known_objects.filter(o=>o.visibility==='visible')
        .map(({id,label,kind,state,position,view_context})=>({id,label,kind,state:this.leverRoutes?.get(id)?.opened ? {...state,newly_reachable:true} : state,position,view_context})),
        affordances:observation.available_actions.map(({action,target_id,arguments:args})=>({action,target_id,arguments:args}))},
      current_execution:this.c.operation?{operation_id:this.c.operation.operation_id,action:this.c.operation.action,status:this.c.operation.status,
        phase:this.c.operation.phase,result:this.c.operation.result,replaceable_by_user:true}:null,
      ongoing_commitment:this.memory.currentCommitment(this.c.operation,observation),
      pending_offers:[...this.assistants.values()].filter(t=>(this.processedAssistants.get(t.utterance_id)!==t.text||this.auditOnlyAssistants.get(t.utterance_id)===t.text)&&
        t.map_instance_id===this.c.context.map_instance_id&&(!t.captured_scope||t.captured_scope===scopeOf(observation))&&
        t.order>this.offerAuthorityFloor&&Date.now()-t.received_at<this.memory.proposalTtlMs&&
        t.order<userFloor).map(({utterance_id,speaker,text,order})=>({utterance_id,speaker,text,order})),
      recent_results:this.c.results.slice(-4),eligible_steps:this.memory.eligible(observation,{includeSignals:trigger==='user',includePaused:trigger==='user'}).map(s=>s.key),
      proposal_startable_steps:(this.memory.proposal?.ambiguous?[]:this.memory.proposal?.steps??[]).filter(s=>s.actor==='ai'&&s.activation==='immediate'&&!s.after.length&&(!s.when.length||conditionsHold(s.when,observation))).map(s=>s.key),
      release_permitted:this.memory.mayRelease(this.c.operation?.operation_id,observation)};
  }
  kick() {
    if(this.closed || this.busy || this.c.closed || this.c.modelUnsettled || this.c.pumping || this.c.voiceInputs.size){
      if(this.users.length&&performance.now()-(this.lastBlockedDiagnosticAt??-Infinity)>=5000){
        this.lastBlockedDiagnosticAt=performance.now();
        this.c.diagnose('cooperation.queue_blocked',{...this.diagnosticState(),controller_closed:this.closed,coordinator_closed:this.c.closed,pumping:this.c.pumping});
      }
      return;
    }
    this.busy=true;
    this.running=this.drain().catch(error=>{
      this.c.diagnose('cooperation.error',{code:error.code??'cooperation_failed',trigger:this.currentTrigger,...this.diagnosticState()});
      if(this.currentTrigger==='user')for(const task of this.currentRequests??[]){
        this.users=this.users.filter(r=>r!==task);this.c.admissionNotice('failed',{error:error.code??'cooperation_failed',
          reason_class:error.code?.startsWith('model_')?'model_unavailable':'decision_unverified'},task);
      }
    }).finally(()=>{
      this.busy=false;
      this.currentEvaluationId=null;
      if(!this.closed && (this.users.length || this.worldDirty))setTimeout(()=>this.kick(),100).unref?.();
    });
  }
  async drain() {
    while(!this.closed && !this.c.closed && !this.c.voiceInputs.size && !this.c.modelUnsettled && !this.c.pumping) {
      this.expirePending();
      if(this.delegatedOffer&&await this.acceptDelegatedOffer())return;
      if(this.deferred&&this.c.operation?.status==='unknown'){
        if(this.deferred.task)this.c.admissionNotice('failed',{error:'release_unconfirmed'},this.deferred.task);
        this.deferred=null;if(this.memory.agreement)this.memory.agreement.status='suspended';this.publish('release_unconfirmed');
      }
      if(this.deferred&&!this.openQuestion&&!this.users.length&&terminal(this.c.operation)){
        const d=this.deferred;this.deferred=null;
        if(d.revocation===this.revocation&&this.memory.agreement?.id===d.agreement_id){
          const fresh=await this.observe(),step=this.memory.eligible(fresh).find(s=>s.key===d.key);
          if(step){this.dispatch(step,fresh,d.task);return;}
        }
        if(d.task)this.c.admissionNotice('failed',{error:'cooperation_deferred_authority_expired'},d.task);
      }
      if(this.provisional&&(!this.openQuestion||this.provisional.answer.intent==='ask'||this.planAnswersCurrentQuestion())&&this.sameRequests(this.provisional.requests)){
        const p=this.provisional,fresh=await this.observe();
        if(this.c.voiceInputs.size)return;
        const reason=this.provisionalInvalid(p,fresh);
        if(reason)this.dropProvisional(reason);
        else if(this.provisional===p&&this.sameRequests(p.requests)){
          this.provisional=null;this.c.diagnose('cooperation.provisional_resumed',{evaluation_id:p.evaluationId});
          this.currentRequests=p.requests;this.currentTrigger='user';
          if(await this.applyAnswer({...p,answer:structuredClone(p.answer),trigger:'user',fresh}))return;
          continue;
        }
      }
      const pendingAssistants=[...this.assistants.values()].filter(t=>this.processedAssistants.get(t.utterance_id)!==t.text).sort((a,b)=>b.order-a.order);
      const userOrder=r=>Math.min(...r.utterance_ids.map(id=>this.receipts.get(id)??Infinity));
      const firstAssistant=pendingAssistants[0];
      // The SAME model resolves any needed preceding offer together with user
      // meaning. Routine commentary cannot occupy every slot ahead of a request.
      // User meaning/recovery owns the next free slot. Audits run when that
      // queue is empty, once per stable text, without a second audit-only pass.
      const assistantFirst=firstAssistant&&!this.users.length;
      const assistantTurns=assistantFirst?[firstAssistant]:[];
      const olderAuditTurns=assistantFirst?pendingAssistants.slice(1).filter(t=>performance.now()>=t.settle_at).slice(0,3):[];
      const requests=assistantFirst?[]:this.users.slice().sort((a,b)=>userOrder(a)-userOrder(b)),task=requests.at(-1);
      // Fresh public progress of an accepted role must not wait behind an
      // unbounded stream of our own commentary. User/offer ordering stays intact.
      const urgentWorld=this.worldDirty&&this.memory.agreement&&!this.users.length&&!this.openQuestion;
      const trigger=urgentWorld?'world':assistantFirst?'assistant':task?'user':this.worldDirty&&!this.openQuestion&&(this.memory.agreement||this.memory.proposal||this.memory.roles)?'world':null;
      if(trigger==='assistant'&&performance.now()<firstAssistant.settle_at)return;
      if(trigger!=='user'&&(this.c.speechVerificationActive||this.c.speechVerificationUntil>performance.now())){setTimeout(()=>this.kick(),100).unref?.();return;}
      if(!trigger){this.worldDirty=false;return;}
      this.currentTrigger=trigger;this.currentRequests=requests;
      const generation=this.generation,revocation=this.revocation;
      const observation=await this.observe();
      if(generation!==this.generation || this.c.voiceInputs.size){
        this.c.diagnose('cooperation.observation_discarded',{trigger,captured_generation:generation,...this.diagnosticState()});continue;
      }
      if(trigger==='assistant'){
        const stale=[...assistantTurns,...olderAuditTurns].filter(t=>t.map_instance_id!==this.c.context.map_instance_id||(t.captured_scope&&t.captured_scope!==scopeOf(observation)));
        if(stale.length){
          for(const t of stale){this.processedAssistants.set(t.utterance_id,t.text);this.auditOnlyAssistants.delete(t.utterance_id);
            this.c.diagnose('speech.audit_skipped',{utterance_id:t.utterance_id,reason:'captured_scope_changed'});}
          this.c.diagnose('cooperation.stale_proposal',{reason:'captured_scope_changed',utterance_ids:stale.map(t=>t.utterance_id)});continue;
        }
      }
      const owned=this.memory.agreement?.steps.some(s=>s.operation_id===this.c.operation?.operation_id);
      if(trigger==='world' && !terminal(this.c.operation) && (!owned||this.c.operation.phase!=='holding')) {this.worldDirty=false;continue;}
      const turns=task?requests.flatMap(r=>r.utterance_ids.map(id=>this.c.memory.utterances.find(u=>u.utterance_id===id)).filter(Boolean).map(t=>this.receipt(t))):[];
      if(trigger==='user'&&this.provisional){
        // A question drafted during an interruption has not been asked. Read
        // the user's accumulated clues together; there is no plan to authorize.
        const reason=this.provisional.answer.intent==='ask'&&!this.sameRequests(this.provisional.requests)
          ? 'newer_input_before_question' : this.provisionalInvalid(this.provisional,observation);
        if(reason)this.dropProvisional(reason);
      }
      const input=this.input(trigger,observation,turns,assistantTurns);
      if(trigger==='user'&&this.provisional&&(!this.openQuestion||this.planAnswersCurrentQuestion())&&this.provisional.answer.plan?.steps.length)
        input.pending_request.reusable=true;
      if(trigger==='assistant'){
        const lastUserOrder=Math.max(0,...this.c.memory.utterances.filter(t=>t.speaker==='user').map(t=>this.receipts.get(t.utterance_id)??0));
        input.audit_only=Boolean(this.openQuestion)||firstAssistant.order<Math.max(lastUserOrder,this.lastAssistantMeaningOrder)||Date.now()-firstAssistant.received_at>30000;
        input.audit_turns=evidence(olderAuditTurns);
        this.c.diagnose('cooperation.assistant_batch',{candidate_id:input.audit_only?null:firstAssistant.utterance_id,
          audit_ids:[...(input.audit_only?assistantTurns:[]),...olderAuditTurns].map(t=>t.utterance_id),
          oldest_age_ms:Math.max(...[...assistantTurns,...olderAuditTurns].map(t=>Date.now()-t.received_at))});
      }
      this.currentInput=input;
      const fingerprint=stableJSON({ledger:input.ledger.revision,objects:input.observation.objects.map(o=>({id:o.id,state:o.state,
        ...(o.state.role==='player'?{position:o.position.map(v=>Math.round(v/100))}:{})})),execution:input.current_execution});
      this.worldDirty=false;
      if(trigger==='world' && fingerprint===this.lastFingerprint)continue;
      if(trigger==='world'){this.lastFingerprint=fingerprint;if(!input.eligible_steps.length&&!input.release_permitted)continue;}
      const evaluationId=randomUUID(),evaluatedAt=performance.now(),capturedScope=scopeOf(observation);
      const capturedEvidence=this.decisionEvidence(input,observation);
      this.currentEvaluationId=evaluationId;
      this.c.diagnose('cooperation.evaluation_started',{evaluation_id:evaluationId,trigger,captured_generation:generation,captured_scope:capturedScope,
        ...this.diagnosticState(),input:structuredClone(input)});
      let answer;
      const controller=this.evaluationController=new AbortController();
      const current=()=>!this.closed&&!this.c.closed&&revocation===this.revocation&&
        (trigger!=='world'||(generation===this.generation&&!this.c.voiceInputs.size));
      const beforePlan=async()=>{
        if(!current())return false;
        if(trigger==='user'&&!requests.every(r=>this.users.includes(r)))return false;
        if(this.c.voiceInputs.size||generation!==this.generation||(trigger==='assistant'&&this.users.length)){
          this.c.diagnose('cooperation.plan_yielded',{evaluation_id:evaluationId,trigger,reason:'newer_user_input'});return false;
        }
        const now=await this.observe();return current()&&scopeOf(now)===capturedScope&&generation===this.generation&&!this.c.voiceInputs.size&&
          (trigger!=='user'||requests.every(r=>this.users.includes(r)))&&(trigger!=='assistant'||!this.users.length);
      };
      try {answer=await this.c.bounded('model',signal=>this.c.actionModel.cooperate(input,{signal,evaluationId,current,beforePlan}),
        Math.min(this.c.config.modelTimeoutMs,this.c.config.cooperativeModelTimeoutMs??30000,
          trigger==='assistant'&&this.objective?.state!=='available'?this.c.config.assistantModelTimeoutMs:Infinity),controller.signal);}
      catch(error){
        if(trigger==='assistant'&&this.yieldedAssistantEvaluation===evaluationId){
          this.c.diagnose('cooperation.evaluation_retired',{evaluation_id:evaluationId,trigger,code:'user_request_preempted'});continue;
        }
        if(!current()){
          this.c.diagnose('cooperation.evaluation_retired',{evaluation_id:evaluationId,trigger,code:error.code??'aborted'});continue;
        }
        if(trigger==='user'&&error.code==='model_timeout'){
          // Preserve only the captured requests. A later explicit reply already
          // in the queue remains eligible; no replay or concurrent model call.
          this.holdFailedInput({reason:'model_timeout'},turns,{recognized:true,throughOrder:Math.max(...turns.map(t=>t.order))});
          this.c.diagnose('cooperation.model_wait_held',{evaluation_id:evaluationId,request_ids:requests.map(t=>t.command_id)});continue;
        }
        if(trigger!=='assistant')throw error;
        for(const t of [...assistantTurns,...olderAuditTurns]){this.processedAssistants.set(t.utterance_id,t.text);this.auditOnlyAssistants.set(t.utterance_id,t.text);
          this.c.diagnose('speech.audit_skipped',{utterance_id:t.utterance_id,reason:error.code??'model_failed'});}
        this.c.diagnose('cooperation.offer_unplanned',{evaluation_id:evaluationId,code:error.code??'model_failed',remote_work_unconfirmed:this.c.modelRemoteUnconfirmed});
        continue;
      }
      const outcome={evaluation_id:evaluationId,trigger,generation,captured_generation:generation,elapsed_ms:Math.round(performance.now()-evaluatedAt)};
      this.c.diagnose('cooperation.evaluation_returned',{...outcome,answer:answer?structuredClone(answer):null,...this.diagnosticState()});
      if(!current()||!answer){this.c.diagnose('cooperation.stale_response',{...outcome,reason:'revoked_or_empty'});continue;}
      const fresh=await this.observe();
      if(!current()||scopeOf(fresh)!==capturedScope){this.c.diagnose('cooperation.stale_response',{...outcome,reason:'scope_changed'});continue;}
      const context={answer,input,turns,requests,task,observation,evaluationId,capturedScope,revocation,capturedEvidence,generation};
      if(trigger==='user'){
        if(!requests.every(r=>this.users.includes(r))){
          const held=this.openQuestion?.input_failure&&requests.some(r=>this.openQuestion.tasks.includes(r));
          if(held){this.openQuestion.saved_decision=structuredClone(answer);this.c.diagnose('cooperation.decision_held',{...outcome,reason:'parked_into_question',question_id:this.openQuestion.id});}
          else this.c.diagnose('cooperation.stale_response',{...outcome,reason:'request_withdrawn'});
          continue;
        }
        if(input.pending_request&&this.provisional){
          const disposition=answer.pending_disposition;
          const oldIds=new Set(this.provisional.turns.map(t=>t.utterance_id));
          const retain=disposition==='retain'&&readOnly(answer)&&!answer.evidence_ids.some(id=>oldIds.has(id));
          const replace=disposition==='supersede'&&['request','revise','accept'].includes(answer.intent);
          const withdraw=disposition==='withdraw'&&['cancel','pause'].includes(answer.intent);
          if(!retain){
            this.dropProvisional(replace?'superseded':withdraw?'withdrawn':'followup_unresolved');
            if(!replace&&!withdraw&&!(disposition==='unresolved'&&answer.intent==='ask')){
              this.c.diagnose('cooperation.disposition_rejected',{...outcome,answer});continue;
            }
          }
        }
        // Information bookkeeping is durable even if another turn is arriving.
        // It cannot publish authority, ask, release, or dispatch.
        if(readOnly(answer)){
          this.consumeInformation(context);continue;
        }
        if(generation!==this.generation||this.c.voiceInputs.size){
          this.storeProvisional(context);continue;
        }
      }else if(trigger==='world'&&(generation!==this.generation||this.c.voiceInputs.size))continue;
      if(trigger==='assistant') {
        if(assistantTurns.some(t=>this.assistants.get(t.utterance_id)?.text!==t.text)){
          this.c.diagnose('cooperation.stale_proposal',{...outcome,reason:'transcript_revision',
            revisions:assistantTurns.filter(t=>this.assistants.get(t.utterance_id)?.text!==t.text).map(t=>({utterance_id:t.utterance_id,
              captured_order:t.order,current_order:this.assistants.get(t.utterance_id)?.order??null,captured_text:t.text,current_text:this.assistants.get(t.utterance_id)?.text??null}))});continue;
        }
        const assessedTurns=[...assistantTurns,...olderAuditTurns].filter(t=>this.assistants.get(t.utterance_id)?.text===t.text);
        const auditTurns=assessedTurns.filter(t=>this.auditedAssistants.get(t.utterance_id)!==t.text);
        for(const turn of assessedTurns){this.processedAssistants.set(turn.utterance_id,turn.text);
          if(input.audit_only||olderAuditTurns.includes(turn))this.auditOnlyAssistants.set(turn.utterance_id,turn.text);else this.auditOnlyAssistants.delete(turn.utterance_id);}
        if(!input.audit_only)this.lastAssistantMeaningOrder=Math.max(this.lastAssistantMeaningOrder,firstAssistant.order);
        for(const claim of [...(answer.role_claims??[]),...(answer.state_claims??[])])
          if(![...assistantTurns,...olderAuditTurns].some(t=>t.utterance_id===claim.utterance_id))fail('cooperation_invalid_claim_evidence');
        const corrections=[];
        for(const turn of auditTurns)for(const verdict of auditCompanionClaims({
          role_claims:(answer.role_claims??[]).filter(c=>c.utterance_id===turn.utterance_id),
          state_claims:(answer.state_claims??[]).filter(c=>c.utterance_id===turn.utterance_id)},turn)){
          this.c.diagnose('speech.public_claim',{...verdict,text:turn.text,evaluation_id:evaluationId});
          // Missing referents are uncertain, not evidence that a role is wrong.
          // Keep the diagnostic, but never announce a false factual correction.
          if(verdict.verdict==='contradicts')corrections.push({...verdict,text:turn.text,evaluation_id:evaluationId});
        }
        for(const claim of answer.physical_claims??[]){
          const turn=[...assistantTurns,...olderAuditTurns].find(t=>t.utterance_id===claim.utterance_id);if(!turn)fail('cooperation_invalid_claim_evidence');
          if(!auditTurns.includes(turn))continue;
          const matches=op=>op?.action?.target_id===claim.target_id&&op.action.action===(claim.action==='release_hold'?'hold_plate':claim.action);
          const op=turn.execution_at_speech;
          // A turn crossing a physical state transition cannot be assigned to
          // the later state wholesale. The temporal completion verifier handles
          // that boundary; this audit reports uncertainty instead of rewriting it.
          if(stableJSON(op)!==stableJSON(turn.execution_at_last_delta)){
            this.c.diagnose('speech.unverifiable_claim',{claim,text:turn.text,reason:'execution_changed_during_speech',evaluation_id:evaluationId});continue;
          }
          // Confirmed capsule contact proves arrival at that same plate even
          // when navigation was a substep of hold_plate, not a standalone move.
          // An accepted/moving hold or another target never supplies that proof.
          const contactArrival=op=>claim.action==='move_to'&&op?.action?.target_id===claim.target_id&&
            op.action.action==='hold_plate'&&op.status==='running'&&op.phase==='holding'&&
            op.result?.confirmed===true&&op.result.plate_held===true;
          const confirmed=op=>contactArrival(op)||(matches(op)&&op.result?.confirmed===true&&
            (claim.action==='move_to'?op.result.arrived===true:claim.action==='interact'?op.result.interaction_applied===true:claim.action==='ride_lift'?op.result.ai_disembarked===true:claim.action==='release_hold'?op.result.stopped===true&&op.result.released===true:op.result.plate_held===true));
          const movingToTarget=confirmedMotion(op) && (claim.target_id===null || claim.target_id===op.action.target_id);
          const progress=claim.action==='move_to'?movingToTarget:
            matches(op)&&op?.status==='running'&&op.phase!=='moving'&&op.result?.confirmed===true&&!op.cancelRequested;
          const grounded=claim.phase==='in_progress'?progress:
            confirmed(op)||(turn.results_at_speech??[]).some(confirmed);
          const globallyIdle=turn.idle_at_speech===true&&terminal(op)&&op?.status!=='unknown';
          if(!grounded){const data={claim,text:turn.text,execution_at_speech:op,evaluation_id:evaluationId,globally_idle:globallyIdle};
            // An unresolved reference is insufficient to assert a contradiction.
            // Keep its evidence visible, without inventing an opposite completion claim.
            if(claim.target_id===null&&!(claim.phase==='in_progress'&&globallyIdle))this.c.diagnose('speech.unverifiable_claim',data);
            else {this.c.diagnose('speech.ungrounded_claim',data);corrections.push(data);}}
        }
        // One spoken correction for this assessment, retaining every distinct
        // claim's own source/operation evidence in the quiet context.
        if(corrections.length)this.c.emit('speech_ungrounded',{...corrections[0],corrections});
        for(const turn of auditTurns)this.auditedAssistants.set(turn.utterance_id,turn.text);
        if(input.audit_only||this.openQuestion)continue;
        if(['propose','offer_choices'].includes(answer.intent)) {
          const selected=assistantTurns.filter(t=>answer.evidence_ids.includes(t.utterance_id));
          if(selected.some(t=>t.order<=this.offerAuthorityFloor))continue;
          if(answer.next_step!==null || answer.release || answer.proposal_id!==null)fail('cooperation_proposal_execution_forbidden');
          try{
            const proposal=this.memory.propose(answer.plan,evidence(selected),fresh,answer.intent==='offer_choices');this.publish('proposed');
            if(answer.intent==='propose'&&answer.self_committed===true&&answer.objective_id&&
               input.delegated_objective?.state==='available'&&answer.objective_id===input.delegated_objective.id&&
               this.objective?.state==='available'&&this.objective.id===answer.objective_id){
              this.delegatedOffer={proposal_id:proposal.id,objective_id:answer.objective_id,created_at:Date.now(),turns:selected,answer,
                fingerprint:this.decisionFingerprint(this.decisionEvidence(this.input('assistant',fresh,[],selected),fresh),answer)};
            }
          }
          catch(e){this.c.diagnose('cooperation.proposal_rejected',{code:e.code});}
        } else if(answer.intent!=='keep')fail('cooperation_assistant_authority');
        continue;
      }
      if(await this.applyAnswer({...context,trigger,fresh}))return;
    }
  }
  async applyAnswer({answer,input,turns,requests,task,fresh,trigger}) {
    this.currentInput=input;
    if(trigger==='user'&&input.open_question){
      this.expirePending();
      if(this.openQuestion?.id!==input.open_question.id){
        this.users=this.users.filter(r=>!requests.includes(r));
        this.c.admissionNotice('failed',{reason:'clarification_expired_or_replaced'},task);return false;
      }
    }
    if(trigger==='user'&&!this.resolveQuestion(answer,turns,fresh,task))return false;
    if(trigger==='user' && ['cancel','pause'].includes(answer.intent)) this.mapTravelPaused=true;
    if(trigger==='user' && ['request','revise','resume','accept','objective'].includes(answer.intent)) this.mapTravelPaused=false;
      if(trigger==='world' && (answer.intent!=='keep' || answer.plan!==null || answer.proposal_id!==null || answer.evidence_ids.length))fail('cooperation_world_authority');
      if(trigger==='user') {
        if(answer.turn_reply)task.turn_reply=answer.turn_reply;
        if(['propose','offer_choices'].includes(answer.intent))fail('cooperation_user_proposal_contract');
        const selected=turns.filter(t=>answer.evidence_ids.includes(t.utterance_id));
        if(['objective','accept','request','revise','record_roles','pause','resume','cancel'].includes(answer.intent) && !selected.length)fail('cooperation_missing_user_evidence');
        if(answer.evidence_ids.some(id=>!turns.some(t=>t.utterance_id===id)))fail('cooperation_invalid_evidence');
        // A read-only latest turn does not withdraw an earlier unexecuted instruction.
        const consumed=answer.intent==='keep'&&answer.basis==='information'
          ?requests.filter(r=>r===task||r.utterance_ids.some(id=>answer.evidence_ids.includes(id))):requests;
        this.users=this.users.filter(r=>!consumed.includes(r));
        for(const r of consumed)if(r!==task)this.c.admissionNotice('merged',{},r);
        if(['objective','request','revise','accept','cancel','pause','resume'].includes(answer.intent))this.voiceContinuation=null;
        if(['objective','request','revise','accept','cancel','pause','resume','record_roles'].includes(answer.intent))this.exchangeContinuation=null;
        if(answer.intent==='objective')return this.rememberObjective(answer,selected,fresh,task)===true;
        if(!readOnly(answer))this.revokeObjective('new_user_direction');
        if(answer.compiled_offer){
          const offer=input.pending_offers.find(t=>t.utterance_id===answer.compiled_offer.utterance_id);
          const current=this.assistants.get(offer?.utterance_id);
          try {
            if(answer.intent!=='accept'||answer.basis!=='proposal_acceptance'||!offer||current?.text!==offer.text||
              Date.now()-current.received_at>=this.memory.proposalTtlMs||
              !selected.length||selected.some(t=>t.order<=offer.order))fail('cooperation_invalid_offer_acceptance');
            this.memory.propose(answer.plan,evidence([offer]),fresh);
            answer.proposal_id=this.memory.proposal.id;answer.plan=null;
          }catch(e){this.c.diagnose('cooperation.offer_acceptance_rejected',{code:e.code});
            this.c.admissionNotice('asking',{question:'그 제안의 대상이나 역할을 지금 확인할 수 없어. 어떻게 맡으면 될까?'},task);return false;}
        }
        const gate=this.memory.gateMeaning(answer);
        if(gate){this.c.diagnose('cooperation.meaning_rejected',{reason:gate,answer});
          this.c.admissionNotice('asking',{question:answer.question||'어느 쪽을 어떻게 맡으면 될까?',candidate_ids:answer.candidate_ids??[]},task);return false;}
        if(answer.intent==='ask'){this.c.admissionNotice('asking',{question:answer.question,candidate_ids:answer.candidate_ids??[]},task);this.publish('clarification');return false;}
        if(answer.intent==='cancel'){
          const physicallyIdle=terminal(this.c.operation);this.cancel();
          if(physicallyIdle){this.c.admissionNotice('unchanged',{},task);return false;}
          this.c.stopOwnedTask();return true;
        }
        if(['accept','request','revise','pause','resume','record_roles'].includes(answer.intent))
          this.offerAuthorityFloor=Math.max(this.offerAuthorityFloor,...selected.map(t=>t.order));
        try {
          if(answer.hold_transition==='replace_safe'&&stableJSON(holdSafetyEvidence(input))!==
              stableJSON(holdSafetyEvidence(this.input('user',fresh,turns,[]))))fail('cooperation_hold_evidence_changed');
          if(answer.intent==='pause'||answer.intent==='resume'){
            if(answer.intent==='pause')this.memory.pause(evidence(selected));else this.memory.resume(evidence(selected),fresh);
            this.publish(answer.intent);this.changed();
            if(answer.intent==='pause'||answer.next_step===null){this.c.admissionNotice('unchanged',{},task);return false;}
            this.memory.authorizeSignal(answer.next_step,evidence(selected),fresh);
          }
          if(answer.intent==='record_roles'){
            if(answer.plan)this.memory.recordRoles(answer.plan,evidence(selected),fresh);
            else this.memory.recordRoleNote(answer.role_note,evidence(selected),fresh);
            this.publish('roles');this.c.admissionNotice('unchanged',
              !answer.plan && this.c.config?.test1016Turns ? {turn_reply:'talk'} : {},task);return false;
          }
          if(answer.intent==='accept') {
            if(answer.plan!==null)fail('cooperation_acceptance_rewrite');
            const depended=this.memory.currentCommitment(this.c.operation,fresh);
            const same=depended&&this.memory.proposal?.steps.find(s=>s.actor==='ai'&&s.action===depended.action&&s.target_id===depended.target_id);
            if(depended&&!same&&(depended.until.length||depended.observed_effects.length)&&!this.memory.mayRelease(this.c.operation.operation_id,fresh)&&
              !['release_explicit','replace_safe'].includes(answer.hold_transition))fail('cooperation_dependency_still_active');
            if(same&&answer.next_step!==null&&answer.next_step!==same.key)fail('cooperation_conflicting_active_role');
            const proposal=this.memory.proposal;
            if(proposal?.lift_offer && !liftOfferAvailable(fresh,proposal.lift_offer)){
              this.c.diagnose('cooperation.offer_withdrawn',{proposal_id:proposal.id,reason:'lift_offer_unavailable',
                offered_turn_ids:proposal.provenance.map(t=>t.utterance_id),reply_turn_ids:selected.map(t=>t.utterance_id)});
              this.memory.retire('proposal','lift_offer_unavailable');fail('cooperation_lift_unavailable');
            }
            this.memory.accept(answer.proposal_id,evidence(selected),fresh);
            this.c.diagnose('cooperation.proposal_accepted',{proposal_id:answer.proposal_id,
              offered_turn_ids:proposal.provenance.map(t=>t.utterance_id),accepted_turn_ids:selected.map(t=>t.utterance_id)});
            if(same){this.memory.carryExecution(depended.operation_id,this.memory.agreement.steps.find(s=>s.key===same.key));
              if(answer.next_step===same.key)answer.next_step=null;}
          } else if(['request','revise'].includes(answer.intent)){
            const held=this.memory.currentCommitment(this.c.operation,fresh);
            const same=held&&answer.plan?.steps.find(s=>s.actor==='ai'&&s.action===held.action&&s.target_id===held.target_id);
            if(held&&!same&&(held.until.length||held.observed_effects.length)&&!['release_explicit','replace_safe'].includes(answer.hold_transition))
              fail('cooperation_dependency_still_active');
            if(same&&answer.next_step!==null&&answer.next_step!==same.key)fail('cooperation_conflicting_active_role');
            if(!terminal(this.c.operation)&&!same&&answer.next_step===null)fail('cooperation_unresolved_existing_role');
            this.memory.authorize(answer.plan,evidence(selected),fresh);
            if(same){const step=this.memory.agreement.steps.find(s=>s.key===same.key);this.memory.carryExecution(held.operation_id,step);
              // Already physically holding this exact device. Carry ownership
              // into the revised scope, never dispatch it a second time.
              if(answer.next_step===same.key)answer.next_step=null;}
          }
          else if(answer.plan!==null || answer.proposal_id!==null)fail('cooperation_unaccepted_plan');
        }catch(e){
          const ride=(answer.plan?.steps??input.ledger?.proposal?.steps??[]).find(s=>s.action==='ride_lift');
          const cabin=e.code==='cooperation_lift_unavailable' && ride ?
            fresh.known_objects.find(o=>o.id===ride.target_id && o.visibility==='visible') : null;
          const rideFailure=e.code==='cooperation_lift_unavailable' && ride ? {
            destination:ride.ride?.destination,party:ride.ride?.party,visible:Boolean(cabin),
            moving:[true,'True'].includes(cabin?.state?.['property.bMoving']),route_reason:cabin?.state?.route_reason??null,
            available:fresh.available_actions.filter(a=>a.action==='ride_lift'&&a.target_id===ride.target_id).map(a=>a.arguments)
          }:null;
          this.c.diagnose('cooperation.authorization_rejected',{code:e.code,answer,...(rideFailure?{ride:rideFailure}:{})});
          const evidenceProblem=['cooperation_acceptance_precedes_proposal','cooperation_missing_user_evidence','cooperation_invalid_evidence'].includes(e.code);
          const dependency=['cooperation_dependency_still_active','cooperation_hold_evidence_changed'].includes(e.code);
          this.c.admissionNotice('asking',{reason_class:evidenceProblem?'consent_uncertain':dependency?'dependent_hold':'scope_or_target',
            question:rideFailure?(rideFailure.moving?(cabin?.state?.ai_aboard?'어, 발판이 벌써 움직여! 난 타고 있어. 너도 탔어?':'발판이 벌써 움직여! 다음에 멈출 때 같이 탈까?'):
              rideFailure.visible?'지금은 이 발판으로 그 층까지 갈 수 없어. 어느 쪽에서 다시 탈까?':'아까 그 발판이 여기선 안 보여. 어디서 탈까?'):
              evidenceProblem?'방금 제안한 일을 내가 맡으면 될까?':dependency?'지금 맡은 곳을 놓아도 되는지 아직 확인되지 않았어. 계속 유지할게.':'약속한 대상이나 조건을 지금 확인할 수 없어. 어떻게 이어갈까?'},task);return false;
        }
        this.publish(answer.intent);
      }
      if(answer.release) {
        if(!this.memory.mayRelease(this.c.operation?.operation_id,fresh))fail('cooperation_release_not_authorized');
        this.c.diagnose('cooperation.release_requested',{agreement_id:this.memory.agreement.id,operation_id:this.c.operation.operation_id});
        await this.c.cancelOperation(); return true;
      }
      if(answer.next_step!==null) {
        const step=this.memory.eligible(fresh,{includeSignals:trigger==='user'&&answer.basis==='agreement_signal'}).find(s=>s.key===answer.next_step);
        if(!step)fail('cooperation_step_not_authorized');
        if(!terminal(this.c.operation)) {
          // A fresh user request can change their assigned role. World events
          // may only release a dependent hold through its agreed predicate.
          if(trigger!=='user' || !['accept','request','revise'].includes(answer.intent)){
            this.c.diagnose('cooperation.replacement_refused',{trigger});
            if(task)this.c.admissionNotice('asking',{question:'지금 맡은 곳을 유지하고 있어. 이걸 놓고 가도 될까?'},task);
            return false;
          }
          this.deferred={key:step.key,agreement_id:this.memory.agreement.id,revocation:this.revocation,task};
          await this.c.cancelOperation();return true;
        }
        if(trigger==='user'&&answer.basis==='agreement_signal')this.memory.authorizeSignal(answer.next_step,evidence(turns),fresh);
        this.dispatch(step,fresh,task);return true;
      }
      if(task&&trigger==='user'){this.c.admissionNotice('unchanged',{},task);this.worldDirty=Boolean(this.memory.agreement);}
      if(trigger==='world')return true;
    return false;
  }

  canStartPassage() {
    const c=this.c, ledger=this.memory;
    return c.config?.test1016Turns && !this.closed && !c.closed && !this.mapTravelPaused && !this.busy &&
      !c.pumping && !c.modelUnsettled && !c.voiceInputs.size && !this.users.length && !this.deferred && !this.provisional &&
      !this.openQuestion && !ledger.proposal && (!ledger.agreement || ledger.agreement.status==='completed') &&
      terminal(c.operation);
  }
  sharedTiming(o,id,patterns=this.agentMemory?.export('',[]).witnessed_patterns??[]) {
    return timingReason(o,id,patterns,this.recentExchange?.scope===scopeOf(o) && performance.now()-this.recentExchange.at<20000);
  }
  startPassage(observation,id) {
    if (!this.canStartPassage() || !observation.execution_idle || !passageCandidate(observation,id)) return false;
    return this.startObservedAction(observation,id,'door_opened','열린 문을 지나 다음 구역으로 합류');
  }
  startExplorationMove(observation,trial) {
    if (!trial.event || trial.scope!==scopeOf(observation) || !this.canStartPassage() ||
        !observation.execution_idle || explorationRoute(observation,trial.destination)!=='walkable') return false;
    return this.startObservedAction(observation,trial.destination,'exploration_route_open','함께 확인한 길을 따라 이동');
  }
  startObservedAction(observation,id,kind,goal,action='move_to',suggestedPartner=null,continuedFrom=null,basis=null) {
    const step={key:action==='move_to'?'cross':'activate',actor:'ai',action,target_id:id,activation:'immediate',
      after:[],when:[],until:[],desired_active:action==='interact'?true:null};
    const plan={goal,steps:[step]};
    this.memory.validatePlan(plan,observation);
    this.memory.retire('agreement','completed_before_passage');
    const agreement=this.memory.make(plan,[],observation,'active');
    agreement.map_event={kind,id,observation_revision:observation.observation_revision};
    if(basis)agreement.map_event.basis=basis;
    if(suggestedPartner)agreement.map_event.suggested_partner=suggestedPartner;
    if(continuedFrom)agreement.map_event.continued_from=continuedFrom;
    this.memory.agreement=agreement;this.memory.revision++;
    const event=kind==='door_opened'?'passage.started':kind==='independent_action'?'cooperation.independent_action':'exploration.move_started';
    this.c.diagnose(event,agreement.map_event);
    this.dispatch(agreement.steps[0],observation);
    return true;
  }
  dispatch(step,observation,userTask=null) {
    if(step.action==='interact' && step.desired_active!==null && observation.known_objects.find(o=>o.id===step.target_id)?.state.device_active===step.desired_active) {
      step.status='completed';step.result={observed_goal_satisfied:true};this.memory.revision++;this.publish('already_satisfied');this.memory.finish();
      if(userTask)this.c.admissionNotice('unchanged',{},userTask);this.changed();return;
    }
    const candidate=observation.available_actions.find(a=>a.action===step.action && a.target_id===step.target_id &&
      (step.action!=='ride_lift'||(a.arguments.destination===step.ride.destination && a.arguments.party===step.ride.party)) &&
      (step.action!=='hold_plate'||a.arguments.until==='cancelled'));
    if(!candidate){
      this.memory.agreement.status='suspended';this.publish('candidate_unavailable');
      const object=observation.known_objects.find(o=>o.id===step.target_id && o.visibility==='visible');
      if(userTask)this.c.admissionNotice('asking',{question:(this.c.config.test1016Turns && routeExplanation(object)) ||
        '맡은 대상에 지금 접근하거나 조작할 수 없어. 다른 방법을 같이 볼까?'},userTask);
      return;
    }
    if((step.attempts??0)>=2){this.memory.agreement.status='suspended';this.publish('dispatch_exhausted');
      if(userTask)this.c.admissionNotice('failed',{error:'cooperation_dispatch_exhausted'},userTask);return;}
    const authorization={agreement_id:this.memory.agreement.id,step_key:step.key,revocation:this.revocation,
      observation:structuredClone(observation),candidate:structuredClone(candidate)};
    this.c.startCooperativeStep(authorization,userTask);
  }
  authorizeDispatch(task,fresh,operationId) {
    const a=task.cooperative;
    if(!a || this.openQuestion || a.revocation!==this.revocation || this.users.length || this.c.voiceInputs.size || this.memory.agreement?.id!==a.agreement_id)fail('cooperation_stale_authority');
    if(this.memory.agreement.map_event?.continued_from && (!fresh.known_objects.some(x=>x.id===a.candidate.target_id &&
        x.visibility==='visible' && x.state?.interaction_actor==='ai' && ['walkable','in_reach'].includes(x.state.approach_route)) ||
        fresh.known_objects.some(x=>x.visibility==='visible' && x.state?.player_aboard===true)))fail('cooperation_stale_authority');
    if(this.c.config.test1016Turns && (this.memory.agreement.map_event?.kind==='independent_action' || this.memory.agreement.delegated_objective_id) &&
        a.candidate.action==='interact' && this.sharedTiming(fresh,a.candidate.target_id))
      fail('cooperation_stale_authority');
    if(this.memory.agreement.map_event?.kind==='independent_action' &&
        (this.mapTravelPaused || scopeOf(fresh)!==this.memory.agreement.scope ||
         !independentOptions(fresh,this.memory.roles).some(x=>x.action===a.candidate.action && x.target_id===a.candidate.target_id)))
      fail('cooperation_stale_authority');
    const step=this.memory.agreement.steps.find(s=>s.key===a.step_key);if(step)step.attempts=(step.attempts??0)+1;
    this.memory.start(a.step_key,operationId,fresh);this.publish('started');
  }
  close() {
    this.agentMemory?.cancelOrganization();
    this.exchangeContinuation=null;
    this.voiceContinuation=null;
    this.revokeObjective('session_closed');
    this.evaluationController?.abort();
    this.dropProvisional('session_closed');this.clearQuestion('session_closed');
    this.closed=true;this.generation++;this.revocation++;this.deferred=null;clearTimeout(this.assistantTimer);clearTimeout(this.worldTimer);clearInterval(this.observationTimer);
    this.memory.clear('session_closed');this.c.off('execution_result',this.onResult);this.c.off('update',this.onResult);
    this.c.off('voice_input_settled',this.onVoiceSettled);
  }
}

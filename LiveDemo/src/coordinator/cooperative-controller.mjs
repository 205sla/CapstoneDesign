import { randomUUID } from 'node:crypto';
import { fail, stableJSON, revalidateDecision } from './contracts.mjs';
import { structuredRoleDecision, validateRoleIntent } from './structured-role.mjs';
import { CooperativeMemory, scopeOf, conditionsHold } from './cooperative-memory.mjs';
import { auditCompanionClaims } from './companion-claims.mjs';

const availableAction=(step,observation)=>observation.available_actions.find(a=>a.action===step.action&&a.target_id===step.target_id&&
  (step.action!=='hold_plate'||a.arguments.until==='cancelled'));

const terminal = op => !op || ['completed','cancelled','failed'].includes(op.status);
const evidence = turns => turns.map(({utterance_id,speaker,text,order}) => ({utterance_id,speaker,text,order}));
// Runtime operations also own timer handles; only immutable public evidence is
// serializable and relevant to the speech boundary.
const executionEvidence=op=>op?structuredClone(Object.fromEntries(['operation_id','action','target_label','status','phase','result'].map(k=>[k,op[k]??null]))):null;
const planDigest=plan=>plan?{id:plan.id,status:plan.status,goal:plan.goal,...(Object.hasOwn(plan,'ambiguous')?{ambiguous:plan.ambiguous}:{}),
  steps:plan.steps.map(({key,actor,action,target_id,target_label,activation,status,after})=>({key,actor,action,target_id,target_label,activation,status,after}))}:null;
const holdSafetyEvidence=input=>({operation:input.current_execution?.operation_id,
  effects:input.ongoing_commitment?.observed_effects,
  conditions:(input.ongoing_commitment?.until??[]).map(c=>({condition:c,object:input.observation.objects.find(o=>o.id===c.target_id)})),
  people:input.observation.objects.filter(o=>o.state?.role==='player').map(o=>({id:o.id,position:o.position,state:o.state}))});

/** Schedules the SAME action AI; stores/validates its interpretation, never parses intent itself. */
export class CooperativeController {
  constructor(coordinator,{schedule=true}={}) {
    this.c = coordinator; this.memory = new CooperativeMemory(); this.generation = 0;
    this.users = []; this.assistants = new Map(); this.processedAssistants = new Map(); this.worldDirty = false;
    this.receipts=new Map();this.sequence=0;this.deferred=null;this.revocation=0;this.voiceOrders=new Map();this.offerAuthorityFloor=0;
    this.busy = false; this.closed = false; this.lastObservation = null; this.invalidation = [];
    this.onResult = () => { if (this.memory.execution(this.c.operation)) this.publish('progress'); this.changed(); };
    this.c.on('execution_result', this.onResult);
    this.c.on('update', this.onResult);
    this.onVoiceSettled = () => this.kick(); this.c.on('voice_input_settled', this.onVoiceSettled);
    // Native v1 currently answers snapshots but does not emit world-change
    // notifications. Poll public state while a scoped agreement/proposal exists.
    // Eligibility/fingerprint gates below avoid polling the model itself.
    if(schedule){this.observationTimer=setInterval(()=>{
      if(this.memory.agreement||this.memory.proposal||this.memory.roles||this.deferred)this.changed();
    },500);this.observationTimer.unref?.();}
  }
  snapshot() { return { ...this.memory.snapshot(), generation:this.generation, busy:this.busy, pending_user_count:this.users.length }; }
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
  endVoice(id) { this.voiceOrders.delete(id); }
  invalidateEvaluation(reason) {
    this.generation++;this.evaluationController?.abort();
    this.c.diagnose('cooperation.evaluation_invalidated',{reason,...this.diagnosticState()});
  }
  parkUndispatched() {
    const task=this.c.task,a=task?.cooperative;
    if(!a || !this.c.current(task) || !['received','observing','deciding','checking','blocked'].includes(task.state) || !terminal(this.c.operation))return;
    this.deferred={key:a.step_key,agreement_id:a.agreement_id,revocation:this.revocation,task};
    this.c.invalidate(task);this.c.pending=false;task.state='parked';
    this.c.diagnose('cooperation.step_parked',{agreement_id:a.agreement_id,step_key:a.step_key,revocation:this.revocation});
  }
  withdraw(commandId) {
    const removed=this.users.filter(t=>t.command_id===commandId);
    if(!removed.length)return null;
    this.users=this.users.filter(t=>t.command_id!==commandId);this.generation++;this.c.intentGeneration++;
    this.c.diagnose('cooperation.queue_changed',{reason:'withdraw',command_id:commandId,...this.diagnosticState()});
    return removed[0];
  }
  submit(request) {
    // Only a validated role from the dialogue AI can take this path. It has no
    // action fields and does not amend the pending action's authority.
    const informational=request.structured_role?.role.intent==='keep';
    if(informational)validateRoleIntent(request.structured_role.role,request.structured_role.context);
    if(!informational&&this.users.length>=8)fail('cooperation_pending_capacity');
    if(!informational){this.generation++; this.c.intentGeneration++;this.parkUndispatched();}
    // Retire interpretation, not the owned physical action. Keep all queued
    // user evidence (an information question may preserve the old request).
    // A read-only offer is allowed to finish for an overlapping acceptance.
    if(!informational&&this.currentTrigger!=='assistant')this.evaluationController?.abort();
    const task={task_id:randomUUID(),task_epoch:this.c.epoch+1,command_id:request.command_id,text:request.text,
      source:request.source,utterance_ids:[...request.utterance_ids],state:'assessing',received_at_ms:performance.now()};
    if(request.structured_role)task.structured_role=structuredClone(request.structured_role);
    if(request.source==='text') task.utterance_ids.push(this.c.memory.add({speaker:'user',text:request.text}).utterance_id);
    this.c.memory.bind(task.utterance_ids,task.task_id);
    this.c.commands.set(task.command_id,task);
    this.c.commandSubmissions.set(task.command_id,{text:task.text,turns:structuredClone(request.pending_user_turns??null)});
    for(const id of task.utterance_ids){const turn=this.c.memory.utterances.find(u=>u.utterance_id===id);if(turn)this.receipt(turn);}
    if(informational){
      // Keep the active request visible to status questions. Preserve this
      // turn's evidence and single-use receipt without scheduling another AI.
      if(!this.users.length&&!this.busy)this.c.admission=task;
      this.c.admissionNotice('unchanged',{},task);
      this.c.diagnose('cooperation.information_preserved',{command_id:task.command_id,...this.diagnosticState()});
      this.kick();return structuredClone(task);
    }
    this.users.push(task);
    this.c.admission=task; this.c.admissionNotice('assessing',{},task);
    this.c.diagnose('cooperation.queue_changed',{reason:'submit',command_id:task.command_id,...this.diagnosticState()});
    this.kick(); return structuredClone(task);
  }
  submitRole(envelope) {
    validateRoleIntent(envelope.role,envelope.context);
    if(this.c.closed||this.closed)fail('session_closed');
    if(this.c.operation?.status==='unknown'&&envelope.role.intent!=='keep')fail('execution_outcome_unknown');
    const command_id=`role-${envelope.role.turn_id}`;
    if(this.c.commands.has(command_id))fail('dialogue_turn_already_consumed');
    if(this.c.commands.size>=this.c.config.maxCommands)fail('session_command_capacity');
    if(!envelope.utterance_ids.length||envelope.utterance_ids.some(id=>!this.c.memory.utterances.some(u=>u.utterance_id===id&&u.speaker==='user')))fail('cooperation_missing_user_evidence');
    return this.submit({command_id,text:envelope.role.meaning,source:'voice_structured',utterance_ids:envelope.utterance_ids,structured_role:envelope});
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
    while(this.assistants.size>32){const id=this.assistants.keys().next().value;this.assistants.delete(id);this.processedAssistants.delete(id);}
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
    this.evaluationController?.abort();
    this.generation++;this.revocation++; this.deferred=null; for(const task of this.users)this.c.admissionNotice('cancelled',{reason},task);
    this.users.length=0; this.assistants.clear(); this.memory.clear(reason);
    this.worldDirty=false; this.publish(reason);
    this.c.diagnose('cooperation.queue_changed',{reason,...this.diagnosticState()});
  }
  detachDialogue() {
    this.evaluationController?.abort();
    this.generation++;this.revocation++;this.deferred=null;this.c.intentGeneration++;
    for(const task of this.users.filter(t=>t.source?.startsWith('voice')))this.c.admissionNotice('cancelled',{reason:'voice_stopped'},task);
    this.users=this.users.filter(t=>!t.source?.startsWith('voice'));this.assistants.clear();
    this.memory.retire('proposal','dialogue_closed');this.publish('dialogue_closed_hold_preserved');this.changed();
    this.c.diagnose('cooperation.queue_changed',{reason:'dialogue_detached',...this.diagnosticState()});
  }
  async observe() {
    const observation=await this.c.observe();
    if(this.lastObservation&&scopeOf(this.lastObservation)!==scopeOf(observation)){this.revocation++;this.deferred=null;}
    this.lastObservation=observation;
    this.memory.observeHoldEffects(this.c.operation,observation);
    const invalid=this.memory.observe(observation);
    if(invalid.length){this.invalidation=invalid;this.publish('invalidated');}
    return observation;
  }
  input(trigger,observation,turns,assistantTurns) {
    return {trigger,identity:{...this.c.context},ledger:{revision:this.memory.revision,proposal:planDigest(this.memory.proposal),agreement:planDigest(this.memory.agreement),roles:planDigest(this.memory.roles)},invalidated:this.invalidation,
      user_turns:evidence(turns),assistant_turns:evidence(assistantTurns),
      dialogue:this.c.memory.utterances.slice(-24).sort((a,b)=>Number.isFinite(a.start_ms)&&Number.isFinite(b.start_ms)?a.start_ms-b.start_ms:0).map(u=>({utterance_id:u.utterance_id,speaker:u.speaker,text:u.text})),
      observation:{execution_idle:observation.execution_idle,objects:observation.known_objects.filter(o=>o.visibility==='visible')
        .map(({id,label,kind,state,position,view_context})=>({id,label,kind,state,position,view_context})),
        affordances:observation.available_actions.map(({action,target_id,arguments:args})=>({action,target_id,arguments:args}))},
      current_execution:this.c.operation?{operation_id:this.c.operation.operation_id,action:this.c.operation.action,status:this.c.operation.status,
        phase:this.c.operation.phase,result:this.c.operation.result,replaceable_by_user:true}:null,
      ongoing_commitment:this.memory.currentCommitment(this.c.operation,observation),
      pending_offers:[...this.assistants.values()].filter(t=>this.processedAssistants.get(t.utterance_id)!==t.text&&
        t.map_instance_id===this.c.context.map_instance_id&&(!t.captured_scope||t.captured_scope===scopeOf(observation))&&
        t.order>this.offerAuthorityFloor&&Date.now()-t.received_at<this.memory.proposalTtlMs&&
        t.order<Math.max(-Infinity,...turns.map(t=>t.order))).map(({utterance_id,speaker,text,order})=>({utterance_id,speaker,text,order})),
      recent_results:this.c.results.slice(-4),eligible_steps:this.memory.eligible(observation,{includeSignals:trigger==='user',includePaused:trigger==='user'}).map(s=>s.key),
      proposal_startable_steps:(this.memory.proposal?.ambiguous?[]:this.memory.proposal?.steps??[]).filter(s=>s.actor==='ai'&&s.activation==='immediate'&&!s.after.length&&
        (!s.when.length||conditionsHold(s.when,observation))&&(!this.memory.proposal.reactive_hold||availableAction(s,observation))).map(s=>s.key),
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
      if(this.deferred&&this.c.operation?.status==='unknown'){
        if(this.deferred.task)this.c.admissionNotice('failed',{error:'release_unconfirmed'},this.deferred.task);
        this.deferred=null;if(this.memory.agreement)this.memory.agreement.status='suspended';this.publish('release_unconfirmed');
      }
      if(this.deferred&&!this.users.length&&terminal(this.c.operation)){
        const d=this.deferred;this.deferred=null;
        if(d.revocation===this.revocation&&this.memory.agreement?.id===d.agreement_id){
          const fresh=await this.observe(),step=this.memory.eligible(fresh).find(s=>s.key===d.key);
          if(step){this.dispatch(step,fresh,d.task);return;}
        }
        if(d.task)this.c.admissionNotice('failed',{error:'cooperation_deferred_authority_expired'},d.task);
      }
      const pendingAssistants=[...this.assistants.values()].filter(t=>this.processedAssistants.get(t.utterance_id)!==t.text).sort((a,b)=>a.order-b.order);
      const userOrder=r=>Math.min(...r.utterance_ids.map(id=>this.receipts.get(id)??Infinity));
      const firstAssistant=pendingAssistants[0];
      // The SAME model resolves any needed preceding offer together with user
      // meaning. Routine commentary cannot occupy every slot ahead of a request.
      const assistantFirst=firstAssistant&&!this.users.length;
      const assistantTurns=assistantFirst?[firstAssistant]:[];
      const requests=assistantFirst?[]:this.users.slice().sort((a,b)=>userOrder(a)-userOrder(b)),task=requests.at(-1);
      // Fresh public progress of an accepted role must not wait behind an
      // unbounded stream of our own commentary. User/offer ordering stays intact.
      const urgentWorld=this.worldDirty&&this.memory.agreement&&!this.users.length;
      const trigger=urgentWorld?'world':assistantFirst?'assistant':task?'user':this.worldDirty&&(this.memory.agreement||this.memory.proposal||this.memory.roles)?'world':null;
      if(trigger==='assistant'&&performance.now()<firstAssistant.settle_at)return;
      if(trigger!=='user'&&(this.c.speechVerificationActive||this.c.speechVerificationUntil>performance.now())){setTimeout(()=>this.kick(),100).unref?.();return;}
      if(!trigger){this.worldDirty=false;return;}
      this.currentTrigger=trigger;this.currentRequests=requests;
      const generation=this.generation,revocation=this.revocation;
      const observation=await this.observe();
      if(generation!==this.generation || this.c.voiceInputs.size){
        this.c.diagnose('cooperation.observation_discarded',{trigger,captured_generation:generation,...this.diagnosticState()});continue;
      }
      if(trigger==='assistant'&&assistantTurns.some(t=>t.map_instance_id!==this.c.context.map_instance_id||(t.captured_scope&&t.captured_scope!==scopeOf(observation)))){
        for(const t of assistantTurns)this.processedAssistants.set(t.utterance_id,t.text);
        this.c.diagnose('cooperation.stale_proposal',{reason:'captured_scope_changed'});continue;
      }
      const owned=this.memory.agreement?.steps.some(s=>s.operation_id===this.c.operation?.operation_id);
      if(trigger==='world' && !terminal(this.c.operation) && (!owned||this.c.operation.phase!=='holding')) {this.worldDirty=false;continue;}
      const turns=task?requests.flatMap(r=>r.utterance_ids.map(id=>this.c.memory.utterances.find(u=>u.utterance_id===id)).filter(Boolean).map(t=>this.receipt(t))):[];
      const input=this.input(trigger,observation,turns,assistantTurns);
      if(this.c.config.dialogueBackend==='realtime_roles'&&trigger==='user'&&!task.structured_role)fail('structured_dialogue_required');
      // Replacement selection waits for real stop/release. No unavailable
      // candidates are manufactured while the executor owns a physical action.
      const role=task?.structured_role?.role;
      if(trigger==='user'&&role?.intent==='assign'&&!terminal(this.c.operation)&&
          !(input.ongoing_commitment&&role.goal==='maintain_contact'&&role.target_ids.length===1&&role.target_ids[0]===input.ongoing_commitment.target_id)) {
        if(input.ongoing_commitment&&!role.release_current_hold){
          this.users=this.users.filter(r=>r!==task);this.c.admissionNotice('asking',{question:'지금 발판을 놓고 새 역할을 맡으면 될까?'},task);continue;
        }
        if(!task.stop_requested){task.stop_requested=true;await this.c.cancelOperation();}
        return;
      }
      const reactiveAgreement=trigger==='world'&&this.memory.agreement?.reactive_hold?this.memory.agreement.id:null;
      const fingerprint=stableJSON({ledger:input.ledger.revision,objects:input.observation.objects.map(o=>({id:o.id,state:o.state,
        ...(o.state.role==='player'?{position:o.position.map(v=>Math.round(v/100))}:{})})),execution:input.current_execution,
        ...(reactiveAgreement?{affordances:input.observation.affordances}:{})});
      this.worldDirty=false;
      if(trigger==='world' && fingerprint===this.lastFingerprint)continue;
      if(trigger==='world'){this.lastFingerprint=fingerprint;if(!input.eligible_steps.length&&!input.release_permitted)continue;}
      const evaluationId=randomUUID(),evaluatedAt=performance.now(),capturedScope=scopeOf(observation);
      this.currentEvaluationId=evaluationId;
      this.c.diagnose('cooperation.evaluation_started',{evaluation_id:evaluationId,trigger,captured_generation:generation,captured_scope:capturedScope,
        task_id:task?.task_id??null,utterance_ids:task?.utterance_ids??[],
        ...this.diagnosticState(),input:structuredClone(input)});
      let answer;
      const controller=this.evaluationController=new AbortController();
      const retainDuringSpeech=trigger==='user'&&task?.structured_role?.role.intent==='assign';
      const current=()=>!this.closed&&!this.c.closed&&revocation===this.revocation&&
        (trigger==='assistant'||(generation===this.generation&&(retainDuringSpeech||!this.c.voiceInputs.size)));
      const beforePlan=async()=>{
        if(!current())return false;
        const now=await this.observe();return current()&&scopeOf(now)===capturedScope;
      };
      try {if(!reactiveAgreement)answer=await this.c.bounded('model',signal=>task?.structured_role&&trigger==='user'
        ?structuredRoleDecision(this.c.actionModel,task.structured_role,input,observation,{signal,evaluationId,current,beforePlan})
        :this.c.actionModel.cooperate(input,{signal,evaluationId,current,beforePlan}),
        trigger==='assistant'?Math.min(this.c.config.modelTimeoutMs,this.c.config.assistantModelTimeoutMs):this.c.config.modelTimeoutMs,controller.signal);}
      catch(error){
        if(!current()){
          this.c.diagnose('cooperation.evaluation_retired',{evaluation_id:evaluationId,trigger,code:error.code??'aborted'});continue;
        }
        if(trigger!=='assistant')throw error;
        for(const t of assistantTurns)this.processedAssistants.set(t.utterance_id,t.text);
        this.c.diagnose('cooperation.offer_unplanned',{evaluation_id:evaluationId,code:error.code??'model_failed',remote_work_unconfirmed:this.c.modelRemoteUnconfirmed});
        continue;
      }
      const outcome={evaluation_id:evaluationId,trigger,generation,captured_generation:generation,elapsed_ms:Math.round(performance.now()-evaluatedAt)};
      if(!reactiveAgreement)this.c.diagnose('cooperation.evaluation_returned',{...outcome,answer:answer?structuredClone(answer):null,...this.diagnosticState()});
      // A speech onset stops playback immediately, but its meaning is unknown.
      // Retain at most this one result until interpretation settles; never
      // dispatch during speech. A replacing/cancelling turn aborts this wait.
      if(retainDuringSpeech&&current()&&this.c.voiceInputs.size){
        this.c.diagnose('cooperation.evaluation_waiting_for_intent',{...outcome,...this.diagnosticState()});
        await this.c.waitForVoiceInput(AbortSignal.any([controller.signal,this.c.shutdown.signal]));
      }
      if(this.closed || revocation!==this.revocation || (trigger!=='assistant'&&(generation!==this.generation || this.c.voiceInputs.size))){this.c.diagnose('cooperation.stale_response',{
        ...this.diagnosticState(),...outcome,current_generation:this.generation,controller_closed:this.closed,
        reasons:[...(this.closed?['controller_closed']:[]),...(generation!==this.generation?['generation_changed']:[]),...(this.c.voiceInputs.size?['voice_input_pending']:[])]});continue;}
      let fresh=await this.observe();
      // Speech can begin while the fresh snapshot is in flight as well.
      while(retainDuringSpeech&&current()&&this.c.voiceInputs.size){
        await this.c.waitForVoiceInput(AbortSignal.any([controller.signal,this.c.shutdown.signal]));
        if(!current())break;
        fresh=await this.observe();
      }
      if(revocation!==this.revocation || (trigger!=='assistant'&&generation!==this.generation) || scopeOf(fresh)!==scopeOf(observation)) {
        this.c.diagnose('cooperation.stale_response',{...this.diagnosticState(),...outcome,current_generation:this.generation,reason:'scope_or_intent_changed',
          captured_scope:capturedScope,current_scope:scopeOf(fresh),reasons:[...(generation!==this.generation?['generation_changed']:[]),...(scopeOf(fresh)!==capturedScope?['scope_changed']:[])]});continue;
      }
      if(reactiveAgreement&&this.memory.agreement?.id===reactiveAgreement){
        const release=this.memory.mayRelease(this.c.operation?.operation_id,fresh);
        const candidates=terminal(this.c.operation)?this.memory.eligible(fresh).filter(s=>availableAction(s,fresh)):[];
        answer={intent:'keep',basis:'none',plan:null,proposal_id:null,evidence_ids:[],question:'',release,
          next_step:candidates.length===1?candidates[0].key:null};
        this.c.diagnose('cooperation.evaluation_returned',{...outcome,source:'reactive_hold',answer,...this.diagnosticState()});
      }
      if(!answer)continue;
      if(answer.selection)revalidateDecision(answer.selection,observation,fresh);
      if(trigger==='assistant') {
        if(assistantTurns.some(t=>this.assistants.get(t.utterance_id)?.text!==t.text)){
          this.c.diagnose('cooperation.stale_proposal',{...outcome,reason:'transcript_revision',
            revisions:assistantTurns.filter(t=>this.assistants.get(t.utterance_id)?.text!==t.text).map(t=>({utterance_id:t.utterance_id,
              captured_order:t.order,current_order:this.assistants.get(t.utterance_id)?.order??null,captured_text:t.text,current_text:this.assistants.get(t.utterance_id)?.text??null}))});continue;
        }
        for(const turn of assistantTurns)this.processedAssistants.set(turn.utterance_id,turn.text);
        for(const claim of [...(answer.role_claims??[]),...(answer.state_claims??[])])
          if(!assistantTurns.some(t=>t.utterance_id===claim.utterance_id))fail('cooperation_invalid_claim_evidence');
        for(const turn of assistantTurns)for(const verdict of auditCompanionClaims({
          role_claims:(answer.role_claims??[]).filter(c=>c.utterance_id===turn.utterance_id),
          state_claims:(answer.state_claims??[]).filter(c=>c.utterance_id===turn.utterance_id)},turn)){
          this.c.diagnose('speech.public_claim',{...verdict,text:turn.text,evaluation_id:evaluationId});
          if(verdict.verdict==='contradicts'||verdict.kind==='role'&&verdict.verdict==='unverifiable')
            this.c.emit('speech_ungrounded',{...verdict,text:turn.text,evaluation_id:evaluationId});
        }
        for(const claim of answer.physical_claims??[]){
          const turn=assistantTurns.find(t=>t.utterance_id===claim.utterance_id);if(!turn)fail('cooperation_invalid_claim_evidence');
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
            (claim.action==='move_to'?op.result.arrived===true:claim.action==='interact'?op.result.interaction_applied===true:claim.action==='release_hold'?op.result.stopped===true&&op.result.released===true:op.result.plate_held===true));
          const grounded=claim.phase==='in_progress'?matches(op)&&op.status==='running'&&op.result?.confirmed===true:
            confirmed(op)||(turn.results_at_speech??[]).some(confirmed);
          const globallyIdle=turn.idle_at_speech===true&&terminal(op)&&op?.status!=='unknown';
          if(!grounded){const data={claim,text:turn.text,execution_at_speech:op,evaluation_id:evaluationId,globally_idle:globallyIdle};
            // An unresolved reference is insufficient to assert a contradiction.
            // Keep its evidence visible, without inventing an opposite completion claim.
            if(claim.target_id===null&&!(claim.phase==='in_progress'&&globallyIdle))this.c.diagnose('speech.unverifiable_claim',data);
            else {this.c.diagnose('speech.ungrounded_claim',data);this.c.emit('speech_ungrounded',data);}}
        }
        if(['propose','offer_choices'].includes(answer.intent)) {
          const selected=assistantTurns.filter(t=>answer.evidence_ids.includes(t.utterance_id));
          if(selected.some(t=>t.order<=this.offerAuthorityFloor))continue;
          if(answer.next_step!==null || answer.release || answer.proposal_id!==null)fail('cooperation_proposal_execution_forbidden');
          try{const proposal=this.memory.propose(answer.plan,evidence(selected),fresh,answer.intent==='offer_choices');
            if(answer.reactive_hold)proposal.reactive_hold=true;
            this.publish('proposed');}
          catch(e){this.c.diagnose('cooperation.proposal_rejected',{code:e.code});}
        } else if(answer.intent!=='keep')fail('cooperation_assistant_authority');
        continue;
      }
      if(trigger==='world' && (answer.intent!=='keep' || answer.plan!==null || answer.proposal_id!==null || answer.evidence_ids.length))fail('cooperation_world_authority');
      if(trigger==='user') {
        if(['propose','offer_choices'].includes(answer.intent))fail('cooperation_user_proposal_contract');
        const selected=turns.filter(t=>answer.evidence_ids.includes(t.utterance_id));
        if(['accept','request','revise','record_roles','pause','resume','cancel'].includes(answer.intent) && !selected.length)fail('cooperation_missing_user_evidence');
        if(answer.evidence_ids.some(id=>!turns.some(t=>t.utterance_id===id)))fail('cooperation_invalid_evidence');
        // A read-only latest turn does not withdraw an earlier unexecuted instruction.
        const consumed=answer.intent==='keep'&&answer.basis==='information'
          ?requests.filter(r=>r===task||r.utterance_ids.some(id=>answer.evidence_ids.includes(id))):requests;
        this.users=this.users.filter(r=>!consumed.includes(r));
        for(const r of consumed)if(r!==task)this.c.admissionNotice('merged',{},r);
        if(answer.compiled_offer){
          const offer=input.pending_offers.find(t=>t.utterance_id===answer.compiled_offer.utterance_id);
          const current=this.assistants.get(offer?.utterance_id);
          try {
            if(answer.intent!=='accept'||answer.basis!=='proposal_acceptance'||!offer||current?.text!==offer.text||
              Date.now()-current.received_at>=this.memory.proposalTtlMs||
              !selected.length||selected.some(t=>t.order<=offer.order))fail('cooperation_invalid_offer_acceptance');
            const proposal=this.memory.propose(answer.plan,evidence([offer]),fresh);
            if(answer.reactive_hold)proposal.reactive_hold=true;
            answer.proposal_id=this.memory.proposal.id;answer.plan=null;
          }catch(e){this.c.diagnose('cooperation.offer_acceptance_rejected',{code:e.code});
            this.c.admissionNotice('asking',{question:'그 제안의 대상이나 역할을 지금 확인할 수 없어. 어떻게 맡으면 될까?'},task);continue;}
        }
        const gate=this.memory.gateMeaning(answer);
        if(gate){this.c.diagnose('cooperation.meaning_rejected',{reason:gate,answer});
          this.c.admissionNotice('asking',{question:answer.question||'어느 쪽을 어떻게 맡으면 될까?'},task);continue;}
        if(answer.intent==='ask'){this.c.admissionNotice('asking',{question:answer.question},task);this.publish('clarification');continue;}
        if(answer.intent==='cancel'){
          const physicallyIdle=terminal(this.c.operation);this.cancel();
          if(physicallyIdle){this.c.admissionNotice('unchanged',{},task);continue;}
          this.c.stopOwnedTask();return;
        }
        if(['accept','request','revise','pause','resume','record_roles'].includes(answer.intent))
          this.offerAuthorityFloor=Math.max(this.offerAuthorityFloor,...selected.map(t=>t.order));
        try {
          if(answer.hold_transition==='replace_safe'&&stableJSON(holdSafetyEvidence(input))!==
              stableJSON(holdSafetyEvidence(this.input('user',fresh,turns,[]))))fail('cooperation_hold_evidence_changed');
          if(answer.intent==='pause'||answer.intent==='resume'){
            if(answer.intent==='pause')this.memory.pause(evidence(selected));else this.memory.resume(evidence(selected),fresh);
            this.publish(answer.intent);this.changed();
            if(answer.intent==='pause'||answer.next_step===null){this.c.admissionNotice('unchanged',{},task);continue;}
            this.memory.authorizeSignal(answer.next_step,evidence(selected),fresh);
          }
          if(answer.intent==='record_roles'){
            if(answer.plan)this.memory.recordRoles(answer.plan,evidence(selected),fresh);
            else this.memory.recordRoleNote(answer.role_note,evidence(selected),fresh);
            this.publish('roles');this.c.admissionNotice('unchanged',{},task);continue;
          }
          if(answer.intent==='accept') {
            if(answer.plan!==null)fail('cooperation_acceptance_rewrite');
            const depended=this.memory.currentCommitment(this.c.operation,fresh);
            const same=depended&&this.memory.proposal?.steps.find(s=>s.actor==='ai'&&s.action===depended.action&&s.target_id===depended.target_id);
            if(depended&&!same&&(depended.until.length||depended.observed_effects.length)&&!this.memory.mayRelease(this.c.operation.operation_id,fresh)&&
              !['release_explicit','replace_safe'].includes(answer.hold_transition))fail('cooperation_dependency_still_active');
            if(same&&answer.next_step!==null&&answer.next_step!==same.key)fail('cooperation_conflicting_active_role');
            this.memory.accept(answer.proposal_id,evidence(selected),fresh);
            if(same){this.memory.carryExecution(depended.operation_id,this.memory.agreement.steps.find(s=>s.key===same.key));
              if(answer.next_step===same.key)answer.next_step=null;}
          } else if(['request','revise'].includes(answer.intent)){
            const held=this.memory.currentCommitment(this.c.operation,fresh);
            const same=held&&answer.plan?.steps.find(s=>s.actor==='ai'&&s.action===held.action&&s.target_id===held.target_id);
            if(held&&!same&&(held.until.length||held.observed_effects.length)&&!['release_explicit','replace_safe'].includes(answer.hold_transition))
              fail('cooperation_dependency_still_active');
            if(same&&answer.next_step!==null&&answer.next_step!==same.key)fail('cooperation_conflicting_active_role');
            if(!terminal(this.c.operation)&&!same&&answer.next_step===null)fail('cooperation_unresolved_existing_role');
            const agreement=this.memory.authorize(answer.plan,evidence(selected),fresh);
            if(answer.reactive_hold)agreement.reactive_hold=true;
            if(answer.hold_purpose)agreement.hold_purpose=structuredClone(answer.hold_purpose);
            if(same){const step=agreement.steps.find(s=>s.key===same.key);this.memory.carryExecution(held.operation_id,step);
              // Already physically holding this exact device. Carry ownership
              // into the revised scope, never dispatch it a second time.
              if(answer.next_step===same.key)answer.next_step=null;}
          }
          else if(answer.plan!==null || answer.proposal_id!==null)fail('cooperation_unaccepted_plan');
        }catch(e){
          this.c.diagnose('cooperation.authorization_rejected',{code:e.code,answer});
          const evidenceProblem=['cooperation_acceptance_precedes_proposal','cooperation_missing_user_evidence','cooperation_invalid_evidence'].includes(e.code);
          const dependency=['cooperation_dependency_still_active','cooperation_hold_evidence_changed'].includes(e.code);
          this.c.admissionNotice('asking',{reason_class:evidenceProblem?'consent_uncertain':dependency?'dependent_hold':'scope_or_target',
            question:evidenceProblem?'방금 제안한 일을 내가 맡으면 될까?':dependency?'지금 맡은 곳을 놓아도 되는지 아직 확인되지 않았어. 계속 유지할게.':'약속한 대상이나 조건을 지금 확인할 수 없어. 어떻게 이어갈까?'},task);continue;
        }
        this.publish(answer.intent);
      }
      if(answer.release) {
        if(!this.memory.mayRelease(this.c.operation?.operation_id,fresh))fail('cooperation_release_not_authorized');
        this.c.diagnose('cooperation.release_requested',{agreement_id:this.memory.agreement.id,operation_id:this.c.operation.operation_id});
        await this.c.cancelOperation(); return;
      }
      if(answer.next_step!==null) {
        const step=this.memory.eligible(fresh,{includeSignals:trigger==='user'&&answer.basis==='agreement_signal'}).find(s=>s.key===answer.next_step);
        if(!step)fail('cooperation_step_not_authorized');
        if(this.memory.agreement?.reactive_hold&&!availableAction(step,fresh)){
          if(terminal(this.c.operation)&&trigger==='user'&&answer.basis==='agreement_signal')
            this.memory.authorizeSignal(step.key,evidence(turns),fresh);
          if(task)this.c.admissionNotice('unchanged',{},task);
          this.worldDirty=true;continue;
        }
        if(!terminal(this.c.operation)) {
          // A fresh user request can change their assigned role. World events
          // may only release a dependent hold through its agreed predicate.
          if(trigger!=='user' || !['accept','request','revise'].includes(answer.intent)){
            this.c.diagnose('cooperation.replacement_refused',{trigger});
            if(task)this.c.admissionNotice('asking',{question:'지금 맡은 곳을 유지하고 있어. 이걸 놓고 가도 될까?'},task);
            continue;
          }
          this.deferred={key:step.key,agreement_id:this.memory.agreement.id,revocation:this.revocation,task};
          await this.c.cancelOperation();return;
        }
        if(trigger==='user'&&answer.basis==='agreement_signal')this.memory.authorizeSignal(answer.next_step,evidence(turns),fresh);
        this.dispatch(step,fresh,task,answer.selection?.candidate_id);return;
      }
      if(task&&trigger==='user'){this.c.admissionNotice('unchanged',{},task);this.worldDirty=Boolean(this.memory.agreement);}
      if(trigger==='world')return;
    }
  }
  dispatch(step,observation,userTask=null,selectedCandidateId=null) {
    if(step.action==='interact' && step.desired_active!==null && observation.known_objects.find(o=>o.id===step.target_id)?.state.device_active===step.desired_active) {
      step.status='completed';step.result={observed_goal_satisfied:true};this.memory.revision++;this.publish('already_satisfied');this.memory.finish();
      if(userTask)this.c.admissionNotice('unchanged',{},userTask);this.changed();return;
    }
    const candidate=selectedCandidateId?observation.available_actions.find(a=>a.candidate_id===selectedCandidateId&&a.action===step.action&&a.target_id===step.target_id):availableAction(step,observation);
    if(!candidate){
      this.memory.agreement.status='suspended';this.publish('candidate_unavailable');
      if(userTask)this.c.admissionNotice('asking',{question:'맡은 대상에 지금 접근하거나 조작할 수 없어. 다른 방법을 같이 볼까?'},userTask);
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
    if(!a || a.revocation!==this.revocation || this.users.length || this.c.voiceInputs.size || this.memory.agreement?.id!==a.agreement_id)fail('cooperation_stale_authority');
    const step=this.memory.agreement.steps.find(s=>s.key===a.step_key);if(step)step.attempts=(step.attempts??0)+1;
    this.memory.start(a.step_key,operationId,fresh);this.publish('started');
  }
  close() {
    this.evaluationController?.abort();
    this.closed=true;this.generation++;this.revocation++;this.deferred=null;clearTimeout(this.assistantTimer);clearTimeout(this.worldTimer);clearInterval(this.observationTimer);
    this.memory.clear('session_closed');this.c.off('execution_result',this.onResult);this.c.off('update',this.onResult);
    this.c.off('voice_input_settled',this.onVoiceSettled);
  }
}

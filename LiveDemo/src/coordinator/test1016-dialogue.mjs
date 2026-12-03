import { randomUUID } from 'node:crypto';
import { fail } from './contracts.mjs';
import { scopeOf } from './cooperative-memory.mjs';
import { currentMotion, executionSpeech, executionStatusQuestion } from './execution-speech.mjs';
import { Test1016Passage, cooperationOpportunity, liftOfferAvailable } from './test1016-passage.mjs';
import { cancelText } from './voice-turn-buffer.mjs';
import { groundedArrival, playerSeparation } from './companion-grounding.mjs';
import { witnessedInteractions, transferHypotheses, exchangeHandoffs } from './companion-context.mjs';
import {memoryEvidenceIds} from './agentic-puzzle-memory.mjs';
import {routeExplanation} from './test1016-action.mjs';

const greetingWords = /^(?:(?:어|응|아)[,\s]+)?(?:(?:안녕(?:하세요)?|반가워(?:요)?|hello|hi)(?:[,.!?。！？\s]+|$))+/iu;
const finished = new Set(['completed', 'failed', 'cancelled', 'unknown']);
const colors={red:'빨간',yellow:'노란',orange:'주황',green:'초록',blue:'파란',purple:'보라',indigo:'남색'};

function leverName(observation,id) {
  const target=observation?.known_objects.find(o=>o.id===id && o.visibility==='visible' && o.state?.kind==='lever');
  if(!target)return '레버';
  return [target.state.interaction_actor==='ai'?'내 쪽':null,colors[target.state.color],'레버'].filter(Boolean).join(' ');
}

function canOfferLever(o,id) {
  return o.known_objects.some(x=>x.id===id && x.visibility==='visible' && x.state?.kind==='lever' &&
    x.state.device_active===false && x.state.approach_route!=='blocked' && x.state.interaction_actor!=='player') &&
    o.available_actions.some(a=>a.action==='interact' && a.target_id===id);
}

function answerState(c,o) {
  const devices=o.known_objects.filter(x=>x.visibility==='visible' && x.state?.kind).map(({id,state:s})=>
    [id,s.device_active,s.approach_route,s['property.bDoorOpen'],s['property.bHazardRunning'],
      s['property.bMoving'],s['property.bEffectActive'],s.ai_aboard,s.player_aboard]).sort((a,b)=>a[0].localeCompare(b[0]));
  return JSON.stringify([executionSpeech(c).key,scopeOf(o),devices]);
}

// ASR supplies its own punctuation. An explicitly addressed report of the
// companion's motion is also read-only, even when transcribed with a period.
function statusQuery(text) {
  if (/^(?:너(?:는)?\s*)?(?:지금\s*)?(?:뭐\s*해|뭐\s*하는\s*중이야|무슨\s*일\s*하고\s*있어)[?？.!\s]*$/u.test(text)) return 'status';
  if (/^(?:너(?:는)?\s*)?(?:(?:뭘|무엇을|어떤\s*(?:일|역할)을?)\s*맡(?:아|았어|는데|은\s*거야|으?냐고)|네\s*역할이\s*뭐야)[?？.!\s]*$/u.test(text)) return 'assignment';
  const explicitAddressee = /^너(?:는)?\s*(.*)$/u.exec(text);
  return executionStatusQuestion(text) || (explicitAddressee &&
    executionStatusQuestion(explicitAddressee[1].replace(/[.!?。！？\s]+$/u, '') + '?'));
}

// The dialogue model decides whether the complete utterance is read-only.
// Direct requests in question form normally stay on the action path.
function questionCandidate(text) {
  const value=text.trim();
  if (/[?？]$/u.test(value)) return !/(?:줄래|줄래요|주시겠어요|주겠니|해줄래)[?？]$/u.test(value);
  return /(?:뭐|뭘|무엇|어디|어떤|어느|어떻|어떡|어떻게|왜|몇|무슨|언제|기억|봤|였지|있었|볼까)/u.test(value) &&
    /(?:야|지|돼|까|나요|니|예요|이에요|냐고|는데)[.!]?$/u.test(value);
}

function partnerSequence(c, observed) {
  const ledger=c.cooperation.memory;
  const agreement=[ledger?.agreement,...(ledger?.archive??[]).slice(-8).reverse()]
    .find(plan=>plan && plan.id===c.task?.cooperative?.agreement_id);
  const event=agreement?.map_event;
  if (!observed || !event?.suggested_partner || c.task?.cooperative?.agreement_id!==agreement.id ||
      scopeOf(observed)!==agreement.scope) return null;
  const targets=observed.known_objects.filter(o=>o.visibility==='visible' && o.state?.kind==='lever' &&
    o.state.interaction_actor==='player' && o.state.device_active===false);
  const partner=targets.find(o=>o.id===event.suggested_partner);
  if(!partner || targets.some(o=>o!==partner && o.state.color===partner.state.color))return null;
  const color=colors[partner.state.color];
  if(!color && targets.length>1)return null;
  return '그다음엔 네 쪽 '+(color?color+' ':'')+'레버 부탁해.';
}

// This adapter owns the microphone turn, not the game operation. The coordinator
// still owns requests, corrections, observation fences and Unreal acknowledgements.
export class Test1016Dialogue {
  constructor({ coordinator, turnVoice, diagnose = () => {}, onChange = () => {},
    onDispose = () => {}, onInvalidated = () => {}, config }) {
    Object.assign(this, { coordinator, turnVoice, diagnose, onChange, onDispose, onInvalidated, config });
    this.inputs = new Map();
    this.operationsAtOnset = new Map();
    this.seen = new Set();
    this.generation = 0;
    this.announcedQuestions = new Set();
    this.requestListener = event => this.requestUpdate(event);
    this.executionListener = event => this.executionUpdate(event);
    coordinator.on('request_update', this.requestListener);
    coordinator.on('update', this.executionListener);
    if (config.mode === 'unreal' && config.test1016Turns) this.passage = new Test1016Passage(this);
  }

  snapshot() {
    return { mode: 'automatic', transcript_authority: 'gpt_live_transcribe', draft: null, error: this.error ?? null };
  }
  confirm() { fail('invalid_draft'); }
  fail(code) { this.error = code; this.diagnose('dialogue.error', { code }); this.onChange(); }

  clearUnanswered() {
    this.unanswered?.draft?.controller.abort();
    this.unanswered=null;
  }
  interrupt(reason) {
    const cut=this.activeDelivery;
    if(reason==='user_speech' && cut?.question_id)this.interruptedQuestion={id:cut.question_id,scope:cut.scope,informationOnly:true};
    if(reason!=='user_speech')this.interruptedQuestion=null;
    if(reason!=='user_speech')this.clearUnanswered();
    this.respawnQuestion=null;
    if(reason!=='user_speech')this.priorQuestion=null;
    clearTimeout(this.timer);
    clearTimeout(this.assessmentTimer);
    this.pendingCompletion=null;
    this.pendingReason=null;
    this.generation++;
    if (reason === 'user_speech') this.passage?.holdForSpeech(this.generation);
    else this.passage?.interrupt();
    this.output?.abort(reason);
    this.output = null;
    this.lastKey = null;
    this.lastCommand = null;
  }
  transcriptionStarted({ id }) {
    if (this.closed || this.seen.has(id) || this.inputs.has(id)) return;
    this.interrupt('user_speech');
    const op=this.coordinator.operation;
    if (op && ['accepted','running'].includes(op.status) && ['move_to','interact','ride_lift'].includes(op.action?.action))
      this.operationsAtOnset.set(id,{operation_id:op.operation_id,action:{action:op.action.action,target_id:op.action.target_id,
        ...(op.action.action==='ride_lift'?{arguments:structuredClone(op.action.arguments)}:{})},
        target_kind:op.target_kind,goal:this.coordinator.task?.task_id===op.task_id ? this.coordinator.task.text : undefined});
    this.inputs.set(id, null);
    this.coordinator.holdVoiceInput(id);
  }
  completedTranscript(event) {
    if (this.closed || !this.inputs.has(event.id) || this.inputs.get(event.id)) return;
    try {
      const entry = this.coordinator.memory.add({ speaker: 'user', text: event.text.trim(),
        source: 'live_transcript', start_ms: event.start_ms, end_ms: event.end_ms });
      this.priorQuestion=this.unanswered?.id??this.interruptedQuestion?.id??this.coordinator.cooperation.voiceDelivery?.question_id??null;
      this.interruptedQuestion=null;
      this.clearUnanswered();
      this.inputs.set(event.id, entry);
      this.passage?.reactions?.supersede(performance.now());
      this.coordinator.cooperation.bindVoice(event.id, entry);
      this.coordinator.cooperation.rememberSpeakingOperation(entry.utterance_id,this.operationsAtOnset.get(event.id));
      this.schedule();
    } catch (error) { this.rejectTranscription({ id: event.id, reason: error.code ?? 'invalid_transcript' }); }
  }
  release(id) {
    this.operationsAtOnset.delete(id);
    this.inputs.delete(id);
    this.seen.add(id);
    if (this.seen.size > this.config.maxTranscriptEvents) this.seen.delete(this.seen.values().next().value);
    this.coordinator.releaseVoiceInput(id);
  }
  rejectTranscription(event) {
    if (this.closed || !this.inputs.has(event.id)) return;
    const prefix = [];
    for (const item of this.inputs) {
      prefix.push(item);
      if (item[0] === event.id) break;
    }
    this.coordinator.cooperation.holdFailedInput(event, prefix.map(([,entry]) => entry).filter(Boolean));
    for (const [id] of prefix) this.release(id);
    this.diagnose('transcription.authority_held', { id: event.id, reason: event.reason });
    const q = this.coordinator.cooperation.openQuestion;
    const pending=this.unanswered??this.interruptedQuestion;
    if(!this.inputs.size)this.interruptedQuestion=null;
    if (event.reason !== 'no_recognized_speech' || q || prefix.some(([,entry]) => entry))
      this.passage?.interrupt();
    else if (!this.inputs.size)
      this.passage?.resumePendingCrossing();
    if(q || event.reason!=='no_recognized_speech')this.clearUnanswered();
    if (!this.inputs.size && q) this.ask(q);
    else if (!this.inputs.size && event.reason==='no_recognized_speech' && pending?.scope &&
        pending.id===this.coordinator.memory.utterances.findLast(u=>u.speaker==='user')?.utterance_id) {
      this.diagnose('turn_voice.question_resumed',{utterance_id:pending.id});
      // A rejected input can restore an unanswered question, never an execution request.
      void this.answerQuestion(pending.id,undefined,pending.scope,pending.draft,pending.informationOnly);
    }
    this.schedule();
  }
  schedule() {
    clearTimeout(this.timer);
    if (!this.inputs.size || ![...this.inputs.values()].every(Boolean)) return;
    if (this.coordinator.cooperation.openQuestion) this.flush();
    else this.timer = setTimeout(() => this.flush(), 180);
  }
  flush() {
    if (this.closed || !this.inputs.size) return;
    const cohort = [...this.inputs];
    if (cohort.some(([,entry]) => !entry)) return;
    const c = this.coordinator, last = cohort.at(-1)[1], text = last.text;
    const salutation = cohort[0][1].text.match(greetingWords)?.[0];
    const submit = () => {
      this.lastCommand = randomUUID();
      const ids = cohort.map(([,entry]) => entry.utterance_id);
      c.submit({command_id:this.lastCommand,source:'voice_transcribed',text,utterance_ids:ids});
      this.diagnose('request.auto_submitted',{command_id:this.lastCommand,utterance_ids:ids});
    };
    let afterRelease;
    try {
      if (cancelText.test(text)) {
        this.passage?.interrupt();
        c.cancel();
        afterRelease = () => this.deliver('stop/'+last.utterance_id,()=>({text:'알겠어, 여기서 기다릴게.'}),
          ()=>Boolean(c.cooperation.mapTravelPaused));
      } else if (cohort.length === 1 && statusQuery(text)) {
        this.passage?.resumeAfterInformation();
        afterRelease = () => this.sayFact(statusQuery(text), true);
      } else if (cohort.length === 1 && !c.cooperation.openQuestion && !c.cooperation.users.length &&
          !c.cooperation.deferred && !c.cooperation.provisional && !c.cooperation.memory.proposal &&
          !c.cooperation.voiceContinuation && !c.cooperation.busy && c.cooperation.objective?.state !== 'available' &&
          (questionCandidate(text) || (this.priorQuestion && salutation!==text))) {
        afterRelease = () => this.answerQuestion(last.utterance_id,()=>{submit();this.scheduleAssessment(this.lastCommand);});
      } else if (cohort.length === 1 && salutation === text && !c.cooperation.openQuestion &&
          !c.cooperation.users.length && !c.cooperation.objective) {
        this.passage?.resumeAfterInformation();
        afterRelease = () => this.deliver('greeting', () => ({text:'반가워!'}));
      } else {
        submit();
        if (salutation) afterRelease = () => this.deliver('greeting', () => ({text:'반가워! 같이 해보자.'}));
      }
    } catch (error) { this.fail(error.code ?? 'turn_submit_failed'); }
    finally { for (const [id] of cohort) this.release(id); }
    afterRelease?.();
    if (this.lastCommand) this.scheduleAssessment(this.lastCommand);
  }
  scheduleAssessment(command) {
    clearTimeout(this.assessmentTimer);
    const generation=this.generation;
    this.assessmentTimer=setTimeout(()=>{
      if (this.closed || this.inputs.size || this.output || generation!==this.generation || this.lastCommand!==command ||
          this.coordinator.admission?.state!=='assessing' ||
          !(this.coordinator.cooperation.busy || this.coordinator.modelUnsettled)) return;
      if(performance.now()-(this.lastAssessmentAt??-Infinity)<30000)return;
      this.lastAssessmentAt=performance.now();
      this.deliver('assessing/'+command,()=>({text:'잠깐, 생각 좀 해볼게.'}),
        ()=>this.coordinator.admission?.state==='assessing' && this.lastCommand===command);
    },this.assessmentDelayMs??8000);
    this.assessmentTimer.unref?.();
  }
  ask(q) {
    const identity = JSON.stringify([q.id, q.question]);
    if (this.announcedQuestions?.has(identity)) return;
    this.announcedQuestions ??= new Set();
    this.announcedQuestions.add(identity);
    if (this.announcedQuestions.size > 64) this.announcedQuestions.delete(this.announcedQuestions.values().next().value);
    let began=false;
    void this.deliver('question/' + q.id, () => ({ text: q.question }),
      () => this.coordinator.cooperation.openQuestion?.id === q.id,()=>{began=true;}).then(played => {
        // A question interrupted before delivery may be asked once again.
        if (!played && !began) this.announcedQuestions.delete(identity);
      });
  }
  requestUpdate(event) {
    if (this.closed || this.inputs.size || !this.lastCommand) return;
    const q = this.coordinator.cooperation.openQuestion;
    if (event.command_id !== this.lastCommand) {
      if (event.state==='asking' && q?.input_failure?.reason==='model_timeout' && event.question_id===q.id &&
          !this.output && this.coordinator.cooperation.users.some(r=>r.command_id===this.lastCommand))
        this.deliver('timeout/'+q.id,()=>({text:'아까 부탁은 아직 해결 못 했어. 방금 말한 것부터 볼게.'}),
          ()=>this.coordinator.cooperation.openQuestion?.id===q.id);
      return;
    }
    clearTimeout(this.assessmentTimer);
    if (event.state==='assessing') this.scheduleAssessment(this.lastCommand);
    if (['asking','failed','awaiting_intent'].includes(event.state)) this.passage?.interrupt();
    if (event.state === 'unchanged' && ['quiet','talk','status','continuing'].includes(event.turn_reply)) this.passage?.resumeAfterInformation();
    if (event.state === 'asking' && q) this.ask(q);
    else if (event.state === 'asking' && event.question)
      this.deliver('question/' + event.command_id, () => ({ text: event.question }));
    else if (event.state === 'failed')
      this.deliver('failed/' + event.command_id, () => ({ text: '이번 부탁은 처리하지 못했어.' }));
    else if (event.state === 'awaiting_intent') this.converse('offer');
    else if (event.state === 'unchanged' && event.reason !== 'clarification_resolved') {
      if (event.turn_reply === 'continuing') {
        if (this.coordinator.operation?.operation_id!==event.continued_operation_id) return;
        this.lastCommand=this.coordinator.task?.command_id;
        this.sayFact('status',true);
      } else if (event.turn_reply === 'retained') {
        const task=this.coordinator.cooperation.provisional?.task;
        if (task) this.lastCommand=task.command_id;
      } else if(event.turn_reply==='blocked_route'){
        const c=this.coordinator;
        this.deliver('route/'+event.command_id,async signal=>{
          const o=await c.observe(signal);
          const obj=o.known_objects.find(x=>x.visibility==='visible' && x.id===event.blocked_target);
          if(!obj)return {text:'그쪽이 지금 내 시야에서 벗어났어.'};
          if(event.trip_destination && !o.available_actions.some(a=>a.action==='ride_lift' && a.target_id===obj.id &&
              a.arguments?.destination===event.trip_destination && a.arguments?.party==='together'))
            return {text:routeExplanation(obj)??'그 발판은 지금 둘이 같이 '+(event.trip_destination==='lower'?'내려갈':'올라갈')+' 수 있는 상태가 아니야.'};
          return {text:routeExplanation(obj)??'방금 길이 바뀌었어. 지금은 다시 접근할 수 있겠어.'};
        });
      } else if (event.turn_reply === 'status') this.converse('status');
      else if (event.turn_reply === 'talk' && event.utterance_ids?.length) {
        this.answerQuestion(event.utterance_ids.at(-1),undefined,undefined,undefined,true);
      } else if (event.turn_reply !== 'quiet') this.converse('reply');
    }
  }
  executionUpdate(event) {
    const c = this.coordinator;
    const independent=c.task?.cooperative?.agreement_id && c.task.cooperative.agreement_id===c.cooperation.memory.agreement?.id &&
        ['independent_action','delegated_action'].includes(c.cooperation.memory.agreement.map_event?.kind);
    if (this.closed || this.inputs.size || !c.task || event.task_id !== c.task.task_id ||
        event.task_epoch !== c.task.task_epoch || (!independent && (!this.lastCommand || c.task.command_id !== this.lastCommand))) return;
    if(this.output && (this.unanswered || this.activeDelivery?.question_id || this.planSpeech===this.output) &&
        !['failed','cancelled','unknown'].includes(event.state)){
      if(event.state==='completed' && c.operation?.result?.confirmed)this.pendingCompletion=c.operation.operation_id;
      return;
    }
    const moving = currentMotion(c);
    const op=c.operation;
    const basis=independent && c.cooperation.memory.agreement.map_event.basis;
    if(basis && this.output && /^(mechanism|exchange|stage)\//u.test(this.lastKey) &&
        op?.task_id===event.task_id && op.task_epoch===event.task_epoch &&
        ['accepted','running','completed'].includes(op.status) && this.announcedOperation!==op.operation_id){
      this.pendingReason=op.operation_id;
      if(op.status==='completed')this.pendingCompletion=op.operation_id;
      return;
    }
    if(op?.action?.action==='ride_lift' && op.status==='running' && op.result?.confirmed && op.result.ai_boarded &&
        !op.cancelRequested && op.task_id===event.task_id && op.task_epoch===event.task_epoch && this.announcedRide!==op.operation_id){
      this.announcedRide=op.operation_id;
      this.announcedOperation=op.operation_id;
      const direction=op.action.arguments.destination==='lower'?'아래로':'위로';
      const text=op.action.arguments.party==='together'?(op.result.pair_boarded?'둘 다 탔네. '+direction+' 가자!':'난 탔어. 같이 '+direction+' 가자.'):'난 탔어. '+direction+' 갈게.';
      void this.deliver('ride/'+op.operation_id,()=>({text}),()=>c.operation?.operation_id===op.operation_id &&
        c.operation.status==='running' && !c.operation.cancelRequested && c.operation.result?.ai_boarded===true);
      return;
    }
    if (event.state === 'received') this.passage?.interrupt();
    if (this.output && (this.planSpeech===this.output || independent && this.lastKey==='conversation/reply') &&
        !['failed','cancelled','unknown'].includes(event.state)) return;
    const accepted=basis && op?.task_id===event.task_id && op.task_epoch===event.task_epoch &&
      ['accepted','running'].includes(op.status) && !op.cancelRequested;
    if ((moving || accepted) && this.announcedOperation !== op.operation_id) {
      this.announcedOperation = op.operation_id;
      const role = op.action.action === 'interact' && op.target_kind === 'lever';
      const opened = role && c.cooperation.leverRoutes?.get(op.action.target_id)?.opened;
      const own=c.cooperation.memory?.agreement?.map_event?.kind==='independent_action';
      const target=role && leverName(c.cooperation.lastObservation,op.action.target_id);
      let text=role?target+'를 당기러 갈게.':own?'나 먼저 가 있을게.':'응, 가고 있어.';
      if(opened)text=role?'길 열렸네. '+text:'이제 저쪽까지 갈 수 있네. 내가 갈게.';
      const sequence=role && own && partnerSequence(c,c.cooperation.lastObservation);
      if(sequence)text=target+'부터 당길게. '+sequence;
      if(basis)text=basis+' '+(role?target.replace(/^내 쪽 /u,'')+(sequence?'부터 당길게. '+sequence:'를 당겨 볼게.'):'내가 먼저 가 볼게.');
      const line = {operation:op.operation_id,started:false,basis};
      if (role || basis) this.roleLine=line;
      line.done=this.deliver('moving/'+op.operation_id, () => ({text}), () =>
        (!sequence || line.started || partnerSequence(c,c.cooperation.lastObservation)===sequence) &&
        (basis && c.operation?.operation_id===line.operation && !c.operation.cancelRequested &&
          ['accepted','running'].includes(c.operation.status) || currentMotion(c)?.operation_id === line.operation ||
        (role && line.started && c.operation?.operation_id === line.operation && c.operation.status === 'completed')),
        () => { line.started=true; if(sequence)this.sequenceAnnounced=line.operation; });
    } else if (finished.has(event.state)) {
      const generation=this.generation, line=this.roleLine;
      if (event.state === 'completed' && line?.started && line.operation === c.operation?.operation_id && this.output)
        void line.done.then(() => { if (this.generation === generation && c.operation?.operation_id === line.operation) this.sayFact('operation_event'); });
      else this.sayFact(event.state==='completed'?'operation_event':'status');
    }
  }
  async sayFact(query, refresh = false, retry = true) {
    const c = this.coordinator;
    const generationAtRead = this.generation;
    let observed;
    try { observed = await c.observe(); }
    catch { /* Missing current geometry must not resurrect a past arrival. */ }
    if (this.closed || this.inputs.size || generationAtRead !== this.generation) return;
    const original = executionSpeech(c, query);
    const fact = groundedArrival(original, c.operation, observed);
    const generation = this.generation, key = 'fact/' + fact.key;
    let text = fact.text;
    const mapEvent=c.cooperation.memory.agreement?.id===c.task?.cooperative?.agreement_id && c.cooperation.memory.agreement?.map_event;
    const missedBasis=!refresh && mapEvent?.basis && c.operation?.task_id===c.task?.task_id &&
      (this.announcedOperation!==c.operation.operation_id || this.roleLine?.operation===c.operation.operation_id && !this.roleLine.started)
      ? mapEvent.basis+' ' : '';
    const target=fact.evidence_scope==='operation' && c.operation?.target_kind==='lever' &&
      c.operation.action?.action==='interact' && leverName(observed,c.operation.action.target_id);
    const describeRole=refresh && target && ['assignment','status'].includes(query);
    if(describeRole && fact.kind==='moving')text=target+'를 당기러 가고 있어.';
    if(describeRole && ['running','ready'].includes(fact.kind))text=target+' 조작을 맡았어.';
    if (fact.kind === 'interacted' && c.operation?.target_kind === 'lever') {
      const sequence=!refresh && this.sequenceAnnounced!==c.operation.operation_id && partnerSequence(c,observed);
      const passage=this.passage;
      if(!refresh && !sequence && observed && passage?.reactions && scopeOf(observed)===passage.scope && !this.output){
        passage.reactions.sample(observed.known_objects,performance.now());
        const effect=passage.reactions.take(performance.now());
        if(effect){
          const heard=await this.deliver('mechanism/'+passage.scope+'/'+observed.observation_revision+'/'+effect.text,
            ()=>({text:missedBasis+effect.text}),()=>scopeOf(observed)===passage.scope && effect.valid());
          if(heard)effect.heard();else effect.retry();
          return;
        }
      }
      text = sequence?'내 쪽은 당겼어. '+sequence:describeRole?target+'를 당겼어.':'당겼어.';
      text=missedBasis+text;
    }
    if (fact.kind === 'arrived') text = missedBasis+'다 왔어.';
    if(refresh && query==='status' && observed?.execution_idle && ['interacted','arrived'].includes(fact.kind))
      text='지금은 멈춰 있어. '+text;
    if (fact.kind === 'failed' && c.operation?.error==='movement_failed') text = '이동이 중단됐어. 무엇이 막았는지는 아직 확인하지 못했어.';
    if (fact.kind === 'failed' && c.operation?.error==='route_unavailable') text = '지금 위치에서는 안전하게 갈 경로를 확인하지 못했어. 다른 접근 방법을 같이 확인하자.';
    if (fact.kind === 'failed' && c.operation?.error==='arrival_not_confirmed') text = '이동은 끝났지만 목표 지점 도착을 확인하지 못했어.';
    if (fact.kind === 'failed' && c.operation?.error==='passage_unavailable') text = '문 앞까지 길은 보이는데, 건너편에 설 자리를 못 찾겠어.';
    const played = await this.deliver(key, () => ({ text }), () => executionSpeech(c, query).key === original.key);
    if (retry && refresh && !played && !this.closed && generation === this.generation && this.lastKey === key &&
        !this.output && executionSpeech(c, query).key !== original.key) await this.sayFact(query,true,false);
  }
  answerQuestion(id,submitAction,resumeScope,draft,informationOnly=false) {
    const pending=this.unanswered={id,scope:resumeScope??null,draft,informationOnly,prior:this.priorQuestion};
    const generation=this.generation;
    const finish=()=>{if(this.unanswered===pending)this.clearUnanswered();};
    const handoff=submitAction && (()=>{finish();submitAction();});
    return this.converse(informationOnly?'reply':'question',undefined,undefined,finish,false,handoff,resumeScope)
      .then(played=>{
        if(played || informationOnly || this.unanswered!==pending || !pending.captioned || this.closed ||
            this.output || this.inputs.size || this.generation!==generation)return played;
        const observed=this.coordinator.cooperation.lastObservation;
        if(!observed || !pending.scope || scopeOf(observed)===pending.scope)return played;
        const [map,session,rooms,epoch]=JSON.parse(pending.scope),now=observed.agent_context;
        if(map!==observed.map_instance_id || session!==(now?.observation_session??null) ||
            epoch!==(now?.respawn_epoch??0) || !rooms.some(room=>now?.active_scope_ids?.includes(room)))return played;
        // Crossing an overlapping observation boundary can invalidate the spoken plan
        // while its action is already under way. Explain the current state once.
        this.diagnose('turn_voice.question_resumed',{utterance_id:id,reason:'overlapping_room_before_audio'});
        return this.answerQuestion(id,undefined,scopeOf(observed),undefined,true);
      })
      .finally(()=>{if(!this.inputs.size)finish();});
  }
  converse(purpose, opportunity, current = () => true, onStart, coordinating = false, submitAction, resumeScope) {
    const c = this.coordinator;
    let scope, executionKey;
    const compose=async (signal,refresh=true) => {
      let observed = await c.observe(signal);
      scope = scopeOf(observed);
      if(signal.aborted || (resumeScope && scope!==resumeScope))return null;
      const pendingTurn=this.unanswered;
      if(pendingTurn)pendingTurn.scope=scope;
      const dialogue = c.memory.utterances.slice(-10).map(({speaker,text,utterance_id}) => ({speaker,text,utterance_id}));
      const witnessed = this.config.companionRecall ? witnessedInteractions(observed) : [];
      const agentic = c.cooperation.agentMemory ? await c.cooperation.agentMemory.prepare(observed,{
        query:dialogue.filter(t=>t.speaker==='user').slice(-2).map(t=>t.text).join(' '),signal,
        organize:this.turnVoice.organizeMemory?.bind(this.turnVoice), background:true}) : null;
      // Archive retrieval may yield. Never send its input-time position as current.
      observed = await c.observe(signal);
      if (signal.aborted || scopeOf(observed) !== scope) return null;
      const original=executionSpeech(c);
      const execution=groundedArrival(original,c.operation,observed);
      executionKey=original.key;
      const baseline=answerState(c,observed);
      const freshContext = c.cooperation.input('user', observed, [], []);
      const freshLevers = freshContext.observation.objects.filter(o => o.state?.kind==='lever' && canOfferLever(observed,o.id));
      const exchange=c.cooperation.exchangeContext?.(observed);
      if (opportunity && cooperationOpportunity(observed,exchange)?.key !== opportunity.key) return null;
      const liftOptions=(opportunity?.lifts??[]).filter(a=>!coordinating || a.action==='ride_lift');
      const cooperationState=c.cooperation.snapshot();
      const questionPlanner=purpose==='question' && this.passage && typeof c.actionModel?.chooseIndependentAction==='function';
      if (purpose==='question' && cooperationState.archive) {
        cooperationState.archive=cooperationState.archive.map(({goal,status,steps})=>({goal,status,
          steps:steps?.map(({actor,action,target_id,status})=>({actor,action,target_id,status}))}));
      }
      const scene={...freshContext.observation,objects:freshContext.observation.objects.map(o=>{
        if(!o.state?.approach_route)return o;
        const {approach_route,route_reason,...state}=o.state;
        return {...o,state:{...state,ai_approach_route:approach_route,ai_route_reason:route_reason}};
      })};
      const prior=dialogue.find(t=>t.utterance_id===this.priorQuestion);
      const previous=c.cooperation.voiceDelivery;
      const payload = { purpose, dialogue, ...(prior?{unanswered_question:prior.text}:{}),
        ...(previous?.scope===scope?{previous_delivery:previous}:{}),
        ...(pendingTurn?.informationOnly?{information_only:true}:{}),
        joint_exit:opportunity?.joint_exit??this.passage?.exitPlan?.(observed)??null,
        ...(opportunity ? {initiative:{ai_targets:opportunity.timing?[opportunity.timing.id]:coordinating?[]:opportunity.ai,
          timing:opportunity.timing,player_targets:opportunity.joint_exit?[...new Set([...opportunity.player,opportunity.joint_exit.player_switch])]:opportunity.player, blocked_targets:opportunity.blocked,lift_options:liftOptions,experiments:opportunity.experiments,coordinating}} : {}), scene,
        exchange_context:exchange??null,
        conversation_context: c.memory.conversationContext?.() ?? null,
        cooperation_state: cooperationState,
        ...(questionPlanner?{next_step_planning:true,player_requested_wait:Boolean(c.cooperation.mapTravelPaused)}:{}),
        voice_resume_context: c.cooperation.voiceContinuation ?? null,
        offerable_levers: ((coordinating && !opportunity?.timing) || (purpose==='reply' && c.actionModel?.chooseIndependentAction) ||
          (purpose==='question' && (!observed.execution_idle || cooperationState.proposal || cooperationState.agreement?.status==='active')) ? [] : freshLevers)
          .map(o => ({id:o.id, color:o.state.color, owner:o.state.interaction_actor})),
        execution: { kind: execution.kind, text: execution.text,
          ...(execution.evidence_scope==='operation' && c.operation?.target_kind==='lever'?{lever:leverName(observed,c.operation.action.target_id)}:{}) },
        current_player_separation:playerSeparation(observed),
        recent_observation_events:(observed.agent_context?.recent_experiences??[]).filter(e=>e.type==='observation_gap').slice(-2),
        witnessed: freshContext.witnessed_history, witnessed_episodes:witnessed,
        ...(agentic ? {agentic_memory:agentic} : {}),
        possible_role_handoffs:exchangeHandoffs(freshContext.observation,agentic),
        transfer_hypotheses:transferHypotheses(observed,witnessed),
        lift_routes: freshContext.lift_routes };
      const episodeIds=[...new Set([...witnessed.map(e=>e.event),...memoryEvidenceIds(agentic)])];
      this.diagnose('turn_voice.context',{purpose,observation_revision:observed.observation_revision,
        episode_ids:episodeIds,payload_bytes:Buffer.byteLength(JSON.stringify(payload)),payload});
      let line;
      try {
        const pending=purpose==='question' && this.unanswered;
        if(pending){
          // Keep text generation across a tentative microphone onset. Audio and
          // execution still stop immediately. A real transcript revokes the draft.
          const key=JSON.stringify([scope,executionKey,scene.execution_idle,scene.objects,scene.affordances,scene.spatial?.subjects,
            scene.spatial?.relations,payload.current_player_separation,payload.witnessed_episodes,cooperationState.revision,
            payload.offerable_levers,payload.player_requested_wait,payload.conversation_context,dialogue]);
          if(pending.draft?.key!==key){
            pending.draft?.controller.abort();
            const controller=new AbortController();
            pending.draft={key,controller,promise:this.turnVoice.reply(payload,controller.signal)};
          }else this.diagnose('turn_voice.question_draft_reused',{utterance_id:pending.id});
          const draft=pending.draft;
          const revoke=()=>{if(signal.reason!=='user_speech')draft.controller.abort();};
          signal.addEventListener('abort',revoke,{once:true});
          try{line=await draft.promise;}finally{signal.removeEventListener('abort',revoke);}
        }else line=await this.turnVoice.reply(payload,signal);
      }
      catch (error) {
        if (!submitAction || signal.aborted) throw error;
        this.diagnose('turn_voice.question_fallback',{reason:error.code??error.message});
        line={mode:'action_review'};
      }
      this.diagnose('turn_voice.evidence',{purpose,offered_episode_ids:episodeIds,used_episode_ids:line.evidence_ids??[]});
      if (signal.aborted || line.mode === 'quiet') return null;
      const latest = await c.observe(signal);
      if (signal.aborted || scopeOf(latest) !== scope) return null;
      const informational=(purpose==='question' || pendingTurn?.informationOnly) && ['reply','next_step','status'].includes(line.mode);
      if(informational && answerState(c,latest)!==baseline){
        this.diagnose('turn_voice.answer_refreshed',{reason:'state_changed_during_composition'});
        if(refresh)return compose(signal,false);
        line={mode:'reply',text:groundedArrival(executionSpeech(c),c.operation,latest).text,informationOnly:true};
      }
      if(informational){
        const atDelivery=answerState(c,latest), operationKey=executionSpeech(c).key;
        line={...line,questionId:pendingTurn?.id,scope,
          currentBeforeAudio:()=>executionSpeech(c).key===operationKey && (!c.cooperation.lastObservation ||
            c.cooperation.lastObservation.observation_revision<latest.observation_revision ||
            answerState(c,c.cooperation.lastObservation)===atDelivery)};
      }
      if(pendingTurn?.informationOnly)return line.mode==='reply'?{...line,informationOnly:true}:null;
      if (submitAction) {
        if (line.mode === 'action_review') { submitAction(); return null; }
        this.passage?.resumeAfterInformation();
      }
      if(line.mode==='action_review')return null;
      if(line.mode==='next_step'){
        return {...line,mode:'reply',startPlan:questionPlanner && submitAction && !c.cooperation.mapTravelPaused
          ? ()=>this.passage.planNextStep(latest,signal,line.text) : undefined};
      }
      if (opportunity) {
        if (!current() || cooperationOpportunity(latest,c.cooperation.exchangeContext?.(latest))?.key !== opportunity.key) return null;
        if(opportunity.joint_exit)return line.mode==='help' && line.help_target===opportunity.joint_exit.player_switch?line:null;
        if(opportunity.timing)return line.mode==='offer' && line.offered_lever===opportunity.timing.id && canOfferLever(latest,line.offered_lever)
          ? {...line,offerObservation:latest}:null;
        if (line.mode==='reply' && (exchange || coordinating))return line;
        if (line.mode==='explore' && Number.isInteger(line.experiment) && opportunity.experiments?.[line.experiment])
          return {...line,experimentOption:opportunity.experiments[line.experiment],offerObservation:latest};
        if (line.mode==='offer' && Number.isInteger(line.lift_option) && liftOptions[line.lift_option] && line.offered_lever==null)
          return {...line,offerAction:liftOptions[line.lift_option],offerObservation:latest};
        if (!coordinating && line.mode === 'offer' && opportunity.ai.includes(line.offered_lever))
          return {...line, offerObservation:latest};
        if (line.mode === 'help' && (opportunity.player.includes(line.help_target) || opportunity.blocked.includes(line.help_target))) return line;
        return null;
      }
      if (line.continuity) c.memory.rememberConversation?.(line.continuity, dialogue);
      if (line.mode === 'status') { this.sayFact('status', true); return null; }
      if (line.mode === 'offer' && (purpose==='question' || line.offered_lever!=null))return payload.offerable_levers.some(o=>o.id===line.offered_lever) && canOfferLever(latest,line.offered_lever)
        ? {...line,offerObservation:latest} : null;
      return line;
    };
    return this.deliver('conversation/' + purpose + (opportunity ? '/' + opportunity.key : ''),compose,
      () => current() && (purpose==='question' || purpose==='reply' || !executionKey || executionSpeech(c).key === executionKey) &&
      (!scope || !c.cooperation.lastObservation || scopeOf(c.cooperation.lastObservation) === scope), onStart);
  }
  async deliver(key, compose, current = () => true, onStart) {
    if (this.closed || this.inputs.size || this.lastKey === key || !current()) return;
    this.output?.abort('superseded');
    const output = new AbortController(), generation = this.generation;
    this.output = output;
    this.lastKey = key;
    const valid = () => !this.closed && generation === this.generation && !output.signal.aborted && current();
    let delivery,began=false;
    try {
      let line = await compose(output.signal);
      if (!line?.text?.trim() || !valid()) {
        this.diagnose('turn_voice.not_delivered',{key,reason:output.signal.aborted?'interrupted':
          !current()?'context_changed':'empty_or_quiet'});
        return;
      }
      let startedPlan=false;
      const startPlan=()=>{
        if(startedPlan || !line.startPlan || !valid())return;
        startedPlan=true;
        this.planSpeech=output;
        void line.startPlan();
      };
      let played=false;
      for(let attempt=0;attempt<2 && valid();attempt++){
        this.diagnose('turn_voice.selected', { key, text: line.text, mode: line.mode ?? 'fact' });
        delivery={text:line.text,question_id:line.questionId,scope:line.scope??this.passage?.scope};
        this.activeDelivery=delivery;
        const voiceValid=()=>valid() && (began || startedPlan || !line.currentBeforeAudio || line.currentBeforeAudio());
        played=await this.turnVoice.speak(line.text,output.signal,voiceValid,()=>{
          began=true;
          this.diagnose('turn_voice.audio_started',{key});
          if(line.experimentOption)this.passage?.beginExperiment(line.experimentOption,line.offerObservation);
          onStart?.();
          startPlan();
        },()=>{
          this.diagnose('turn_voice.caption_sent',{key});
          if(line.questionId && this.unanswered?.id===line.questionId)this.unanswered.captioned=true;
          if(line.questionId && !line.startPlan)this.readOnlyOutput=output;
          startPlan();
        });
        if(played || began || startedPlan || !valid() || !line.currentBeforeAudio || line.currentBeforeAudio() || attempt===1)break;
        this.diagnose('turn_voice.answer_refreshed',{reason:'state_changed_before_audio'});
        line=await compose(output.signal,false);
        if(!line?.text || !valid())return;
      }
      if (!played || !valid()) return;
      startPlan();
      const entry = this.coordinator.memory.add({ speaker: 'assistant', source: 'confirmed_text', text: line.text });
      this.coordinator.cooperation.receipt(entry);
      // A user-delegated objective may be accepted in ordinary reply wording.
      // Only the same action AI may turn that speech into one validated step.
      if (line.mode === 'offer' || (!line.informationOnly && this.coordinator.cooperation.objective?.state === 'available')) {
        if (line.offerAction) {
          const fresh=await this.coordinator.observe(output.signal);
          if(valid() && scopeOf(fresh)===scopeOf(line.offerObservation) && liftOfferAvailable(fresh,line.offerAction))
            this.coordinator.cooperation.rememberActionOffer(entry,line.offerAction,fresh);
          else this.diagnose('cooperation.offer_withdrawn',{utterance_id:entry.utterance_id,reason:'context_changed_during_playback'});
        } else if (line.offerObservation) {
          const fresh=await this.coordinator.observe(output.signal);
          if(valid() && scopeOf(fresh)===scopeOf(line.offerObservation) && canOfferLever(fresh,line.offered_lever))
            this.coordinator.cooperation.rememberLeverOffer(entry,line.offered_lever,fresh);
        }
        else this.coordinator.cooperation.assistant(entry);
        this.coordinator.cooperation.kick();
      }
      this.diagnose('turn_voice.played', { key, utterance_id: entry.utterance_id });
      if(key.startsWith('conversation/') || this.coordinator.cooperation.voiceDelivery?.text===line.text)
        this.coordinator.cooperation.voiceDelivery=null;
      return true;
    } catch (error) {
      if (!output.signal.aborted && !this.closed) {
        const code=error.code??error.message??'companion_speech_failed';
        if(delivery)this.coordinator.cooperation.voiceDelivery={...delivery,outcome:began?'partial':'not_started',reason:code};
        this.fail(code);
        if(!key.startsWith('conversation/initiative/') && /^invalid_dialogue|^incomplete_dialogue/.test(code) && valid()) {
          const text='대답을 제대로 만들지 못했어. 방금 부탁을 다시 확인해 줄래?';
          this.diagnose('turn_voice.selected',{key:key+'/error',text,mode:'fact',reason:code});
          try {await this.turnVoice.speak(text,output.signal,valid);}catch{/* Original failure remains visible. */}
        }
      }
    } finally {
      if(output.signal.aborted && delivery && (!this.activeDelivery || this.activeDelivery===delivery))
        this.coordinator.cooperation.voiceDelivery={...delivery,outcome:began?'partial':'not_started',reason:output.signal.reason};
      if(this.activeDelivery===delivery)this.activeDelivery=null;
      if(this.readOnlyOutput===output)this.readOnlyOutput=null;
      if(this.planSpeech===output)this.planSpeech=null;
      if (output.signal.aborted) this.diagnose('turn_voice.interrupted', { key, reason: output.signal.reason });
      if (this.output === output) {
        this.output=null;
        const op=this.pendingCompletion;
        const reason=this.pendingReason;
        this.pendingReason=null;
        this.pendingCompletion=null;
        if(op && !this.closed && !this.inputs.size && this.coordinator.operation?.operation_id===op &&
            this.coordinator.operation.status==='completed')void this.sayFact('operation_event');
        else if(reason && !this.closed && !this.inputs.size && this.coordinator.operation?.operation_id===reason &&
            this.coordinator.task && !output.signal.aborted)this.executionUpdate(this.coordinator.task);
      }
    }
  }
  discardPendingRequest(reason) {
    const pending=this.unanswered;
    const recover=reason==='stage_respawn' && pending?.scope && !this.inputs.size;
    this.interrupt(reason);
    if(recover)this.respawnQuestion={id:pending.id,scope:pending.scope,prior:pending.prior};
    for (const id of [...this.inputs.keys()]) this.release(id);
  }
  resumeRespawnQuestion(observation) {
    const coop=this.coordinator.cooperation;
    const reconnect=coop.disconnectedQuestion;
    if(reconnect && !this.output){
      coop.disconnectedQuestion=null;
      if(!this.inputs.size && reconnect.scope===scopeOf(observation) &&
        reconnect.id===this.coordinator.memory.utterances.findLast(t=>t.speaker==='user')?.utterance_id){
        this.diagnose('turn_voice.question_resumed',{utterance_id:reconnect.id,reason:'voice_reconnected'});
        void this.answerQuestion(reconnect.id,undefined,reconnect.scope,undefined,true);
        return true;
      }
    }
    const q=this.respawnQuestion;
    if(!q || this.inputs.size || this.output)return false;
    const [map,session,rooms,epoch]=JSON.parse(q.scope);
    const now=observation.agent_context;
    if(map!==observation.map_instance_id || session!==(now?.observation_session??null) ||
        !rooms.some(room=>now?.active_scope_ids?.includes(room))){this.respawnQuestion=null;return false;}
    if((now?.respawn_epoch??0)<=epoch)return false;
    this.respawnQuestion=null;
    this.priorQuestion=q.prior;
    this.diagnose('turn_voice.question_resumed',{utterance_id:q.id,reason:'stage_respawn'});
    void this.answerQuestion(q.id,undefined,scopeOf(observation),undefined,true);
    return true;
  }
  invalidate(code) { if (!this.closed) { this.error = code; this.dispose(); this.onInvalidated(code); } }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.passage?.close();
    const c = this.coordinator;
    const pending=this.unanswered??(this.activeDelivery?.question_id?{id:this.activeDelivery.question_id,scope:this.activeDelivery.scope}:null);
    if(pending?.scope && !this.inputs.size)c.cooperation.disconnectedQuestion={id:pending.id,scope:pending.scope};
    c.off('request_update', this.requestListener);
    c.off('update', this.executionListener);
    if (!c.closed) {
      const op = c.operation;
      const held = op?.status === 'running' && op.phase === 'holding' && op.result?.confirmed && op.result.plate_held &&
        ['session_id','map_instance_id','observer_id'].every(k => op[k] === c.context[k]);
      const ownsPassage = c.task?.cooperative?.agreement_id && c.task.cooperative.agreement_id === c.cooperation.memory.agreement?.id &&
        ['door_opened','exploration_route_open','independent_action'].includes(c.cooperation.memory.agreement.map_event?.kind);
      c.cooperation.captureVoiceContinuation?.();
      const continuation=c.cooperation.voiceContinuation;
      if (!held && (c.task?.source?.startsWith('voice') || ownsPassage) && !finished.has(c.task.state)) c.cancel();
      c.cooperation.voiceContinuation=continuation;
      c.cooperation.detachDialogue();
    }
    this.discardPendingRequest('dialogue_closed');
    this.onDispose();
  }
}

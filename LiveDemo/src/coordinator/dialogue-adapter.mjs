import { randomUUID } from 'node:crypto';
import { fail } from './contracts.mjs';
import { diagnosticCode } from '../diagnostics.mjs';
import { DialogueGameContext, publicLabKind } from './dialogue-game-context.mjs';
import { VoiceTurnBuffer } from './voice-turn-buffer.mjs';
import { currentMotion, executionStatusQuestion, executionSpeech } from './execution-speech.mjs';
import { SpeechNotice } from './speech-notice.mjs';
import { companionFactMessages } from './companion-facts.mjs';

const greeting = /^(안녕(?:하세요)?|반가워(?:요)?|고마워(?:요)?|감사합니다|hi|hello|thanks)[.!?\s]*$/i;
// A standalone social opening can be answered before the map is published.
// A greeting followed by a question or an assignment takes the normal route.
const socialOpening = text => {
  const words = text.trim().split(/[\s,.!?。！？]+/u).filter(Boolean);
  return words.length > 0 && words.every(word => greeting.test(word));
};
// Only a standalone, affirmative cancellation bypasses action-model selection.
// Negations and compound movement requests still go through the normal model.
const cancelText = /^(?:(?:작업|행동|이동)(?:을)?\s*)?(?:취소(?:해\s*(?:줘|주세요)?)?|멈춰(?:\s*(?:줘|주세요))?|정지(?:해\s*(?:줘|주세요)?)?|cancel|stop)[.!?\s]*$/i;
// This detects an unfulfilled spoken promise, never the user's intent. Recovery
// always asks the existing action AI; it cannot select an action or fast-cancel.
const promisesAction = text => (/밟|이동|움직|가서|기다|멈|취소|정지|처리|시작|진행|실행|작동|누르|누를|눌러|닫|열|당/.test(text) &&
  /할게|갈게|있을게|기다릴게|멈출게|누를게|눌러\s*줄게|작동시킬게|움직일게|닫을게|열게|당길게|(?:처리|시작|이동|취소|정지)하겠|밟겠|기다리겠|누르겠|작동시키겠/.test(text)) ||
  /(?:요청|작업|행동)[^.?!。！？]{0,20}(?:접수|시작|처리)(?:했|됐|되었|하겠)/.test(text) ||
  /(?:요청|지시)[^.?!。！？]{0,20}(?:전달(?:할게|하겠|했)|넘길게)/.test(text);
// A routing hint for the bounded watchdog, NOT authorization or action choice.
// The same action AI must admit even an apparently explicit recovered command.
const requestHint = /(?:(?:밟아|밟고\s*(?:기다려|있어)|이동해|움직여|올라가|올려|내려|가|기다려|눌러|닫아|열어|당겨|작동시켜|상호작용해|멈춰|취소해|정지해|중단해)(?:\s*(?:줘|주세요|봐|보세요))?|이동|취소|하지\s*마)[.!。！\s]*$/i;
// These patterns diagnose unsupported spoken claims; they never authorize an
// action. The generic settled-utterance watchdog below does not depend on them.
function spokenClaim(text) {
  const sentence = text.trim().replace(/[.!。！]+$/, '').split(/[.!。！]/).at(-1).trim();
  if (!sentence || /[?？]|아직|않|못|안\s|없|전이|전입|기다리/.test(sentence)) return null;
  if (/(?:요청|지시)[^.!?。！？]{0,20}(?:전달|접수)(?:했|됐|되었)(?:어(?:요)?|습니다|다)(?:\s|,|$)/.test(sentence)) return 'submitted';
  if (/(?:도착했|도착하였|이동(?:을)?\s*완료했|작동시켰|눌렀|닫았|열었|당겼|밟았)(?:어(?:요)?|습니다|다)(?:\s|,|$)/.test(sentence)) return 'completed';
  if (/움직일게|닫을게|열게|당길게|(?:이동|작동|실행|진행)할게|누를게|밟고\s*있을게/.test(sentence)) return 'promised';
  if (/움직이고\s*있|이동\s*중/.test(sentence)) return 'executing';
  return null;
}
// A Live delta can end inside a word, or contain only its leading space.
// Reopen a possible correction early; the action model still decides its
// meaning after a fresh delegation. withdraw() never stops an owned execution.
const correctionPrefixes = ['아니', '말고', '하지', '취소하지', '멈추지'];
const startsCorrection = delta => {
  const text = delta.trimStart();
  return correctionPrefixes.some(prefix => prefix.startsWith(text) || text.startsWith(prefix));
};
const brief = (value) => {
  let text = '', bytes = 0;
  for (const character of String(value).toWellFormed()) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 400) break;
    text += character; bytes += size;
  }
  return text;
};
const labels = { received: '어떻게 도울지 살펴보고 있어.', observing: '주변을 살펴보고 있어.', deciding: '어떻게 도울지 살펴보고 있어.',
  checking: '지금 할 수 있는지 살펴보고 있어.', dispatching: '이제 시작하려고 해.',
  accepted: '이제 시작하려고 해.', running: '아직 하고 있어.',
  completed: '끝냈어.', failed: '하려던 걸 끝내지 못했어.',
  unknown: '어디까지 됐는지 확인하지 못했어.', cancelling: '멈추려고 하고 있어. 아직 멈춘 건 확인하지 못했어.',
  cancelled: '그건 하지 않을게.', blocked: '아직 다음 일을 시작할 수 없어.', unchanged: '지금 하던 대로 할게.' };

/** Official client delegation + settled transcript submits automatically. */
export class GameDialogueAdapter {
  constructor({ coordinator, send, onChange = () => {}, onDispose = () => {}, onInvalidated = () => {}, config, diagnose = () => {}, timelineNow = null,
    audioNow = () => null, outputAudioAvailable = false,
    clock = { now: () => performance.now(), setTimeout, clearTimeout } }) {
    Object.assign(this, { coordinator, send, onChange, onDispose, onInvalidated, config });
    this.clock = clock;
    this.diagnose = (event, data) => { try { diagnose(event, data); } catch { /* logging cannot change dialogue */ } };
    this.audioNow = audioNow;
    this.speechNotice = new SpeechNotice({ clock, diagnose: this.diagnose, onChange, requireAudio: outputAudioAvailable,
      send: (type, content, settle) => this.append(type, null, content, settle, true),
      current: notice => !this.closed && !this.stopping && !coordinator.closed && executionSpeech(coordinator, notice.query).key === notice.key,
      canSpeak: () => !this.transcriptionPending?.size,
      verify: coordinator.config?.cooperativePlay && typeof coordinator.actionModel?.verifySpeech==='function'
        ? (notice,transcript)=>coordinator.verifySpeech(notice,transcript) : null });
    this.turnBuffer = new VoiceTurnBuffer({ now: () => this.clock.now(), diagnose: this.diagnose, historyLimit: config.maxUtterances });
    this.seen = new Set(); this.delegations = new Set(); this.taskDelegations = new Map(); this.pending = new Map();
    this.fragments = []; this.open = new Map(); this.generation = 0; this.lastConfirmed = -1;
    this.pendingDelegation = null; this.lastDelegationOffset = -1;
    this.draft = null; this.closed = false; this.stopping = false; this.error = null; this.delivery = null;
    this.submitTimer = null; this.delegationTimer = null; this.lastRequest = null;
    this.recoveryAttempts = new Set();
    this.groundingNotices = new Set();
    const createdAt = this.clock.now();
    this.timelineNow = timelineNow ?? (() => this.clock.now() - createdAt);
    this.audioCutoff = -1; this.latestTimeline = 0;this.speechBoundaries=[];this.assistantSegments=new Map();
    this.listener = (event) => this.update(event); coordinator.on('update', this.listener);
    this.requestListener = (event) => {
      if (this.closed || this.stopping) return;
      this.requestFact(event);
      if(event.state==='merged'||event.reason==='superseded')return;
      if (this.submittingDelegation) this.taskDelegations.set(event.task_id, this.submittingDelegation);
      if (this.transcriptionAuthority && event.state === 'asking' && event.question_id) {
        this.askOnce(event); return;
      }
      if (this.transcriptionAuthority && !['asking', 'failed'].includes(event.state)) { this.onChange(); return; }
      const active = this.coordinator.operation && !['completed', 'failed', 'cancelled'].includes(this.coordinator.operation.status);
      const content = event.state === 'cancelled' ? (event.reason === 'cancel_requested' ?
        '멈추려고 하고 있어. 아직 멈춘 건 확인하지 못했어.' : '시작하기 전이라 그건 하지 않을게.') :
        event.reason === 'execution_already_finished' ? '이미 끝난 일이야. 다시 하지는 않을게.' :
        event.state === 'asking' ? event.question : event.state === 'unchanged' ?
        (active ? '지금 하던 대로 계속하고 있어.' : '새로 시작한 건 없어.') : event.state === 'failed' ?
          (event.reason_class==='model_unavailable'?(active?'다음 일을 살펴보는 데 시간이 걸리고 있어. 지금 맡은 곳은 유지하고 있어.':'어떻게 할지 아직 판단을 마치지 못했어. 아직 시작하지 않았어.') : active ? '어떻게 바꿔야 할지 판단하지 못했어. 하던 일은 유지하고 있어.' : '어떻게 도울지 판단하지 못해서 시작하지 않았어.') :
          (active ? '하던 일은 유지하면서 네 말을 살펴보고 있어.' : '어떻게 도울지 살펴보고 있어. 아직 시작하지 않았어.');
      this.append(event.state === 'asking' || event.state === 'failed' ? 'session.commentary.append' : 'session.thinking.append',
        this.taskDelegations.get(event.task_id) ?? null, content);
      this.onChange();
    };
    coordinator.on('request_update', this.requestListener);
    this.questionListener=event=>this.requestFact({...event,state:'clarification_closed'});
    coordinator.on('clarification_update',this.questionListener);
    this.cooperationListener = data => {
      if (this.closed || this.stopping) return;
      if(this.transcriptionAuthority&&this.config.deferInitialContext&&!this.gameContext?.started)return;
      const finished = data.reason === 'completed' && data.archive?.at(-1)?.status === 'completed' ? data.archive.at(-1) : null;
      const plan = data.agreement ?? finished ?? data.proposal;
      const conditionFact=(step,phase,c)=>({step:step.key,phase,
        target:this.coordinator.cooperation?.lastObservation?.known_objects.find(o=>o.id===c.target_id)?.label,
        ...(c.subject_id?{subject:'player',within_cm:c.within_cm}:{key:c.key,equals:c.equals})});
      const scope={revision:data.revision,agreement_id:plan?.id??null};
      const facts = plan ? [ ['companion_agreement', {...scope,state:plan.status,goal:plan.goal}],
        ...plan.steps.flatMap(step=>[['companion_role',{...scope,step:step.key,actor:step.actor,action:step.action,target:step.target_label,
          state:step.status,proof:step.result?.observed_conditions?'condition_observed':step.result?.observed_goal_satisfied?'state_observed':step.result?.confirmed?'engine':null,
          after:step.after,activation:step.activation}],
          ...step.when.map(c=>['companion_condition',{...scope,...conditionFact(step,'start_or_player_completion',c)}]),
          ...step.until.map(c=>['companion_condition',{...scope,...conditionFact(step,'release',c)}])]) ] :
        [['companion_agreement',{...scope,state:data.reason,goal:null}]];
      if(data.roles)facts.push(['companion_human_role',{revision:data.revision,role_id:data.roles.id,actor:'player',state:data.roles.status,goal:data.roles.goal,completed:false}]);
      if(data.delegated_objective){
        const {id,state,goal,reason,limit,candidates=[],omitted_candidates=0}=data.delegated_objective;
        facts.push(['companion_objective',{id,state,goal,reason,limit,omitted_candidates}]);
        for(const {target_id,label,...candidate} of candidates)
          facts.push(['companion_objective_candidate',{id,...candidate,target:label}]);
      }
      for (const [type,fact] of facts) {
        const key=JSON.stringify([plan?.id,type,fact]);
        if (this.cooperationFacts?.has(key))continue;
        this.cooperationFacts ??= new Set();this.cooperationFacts.add(key);
        for(const message of companionFactMessages(type,fact))this.append('session.thinking.append',null,message);
      }
      if(this.cooperationFacts.size>100)this.cooperationFacts.clear();
    };
    coordinator.on('cooperation_update',this.cooperationListener);
    this.claimListener=event=>{
      if(this.closed||this.stopping)return;
      // Never attach the latest unrelated operation's success to an old claim.
      for(const claim of event.corrections??[event]){
      const fact={utterance_id:claim.claim?.utterance_id??null,kind:claim.kind??'execution',
        verdict:claim.verdict??'unsupported',reason:claim.reason??'no_matching_execution_at_speech',
        target_id:claim.claim?.target_id??null,
        ...(claim.kind==='role'?{target:claim.target,allowed_actor:claim.allowed_actor}:{}),
        ...(claim.kind==='world'?{target:claim.target,key:claim.claim.key,actual_value:claim.actual_value}:{}),
        ...(claim.execution_at_speech?{actual_status:claim.execution_at_speech.status,actual_phase:claim.execution_at_speech.phase,
          actual_action:claim.execution_at_speech.action??null,result:claim.execution_at_speech.result??null}: {})};
      for(const message of companionFactMessages('companion_correction',fact))
        this.append('session.thinking.append',null,message,()=>{},true);
      }
      this.append('session.commentary.append',null,'앞선 발언의 근거가 맞지 않아. 방금 전달된 정정 근거에 해당하는 부분만 짧고 자연스럽게 바로잡아줘. 다른 작업의 완료로 대신 설명하지 마.',()=>{},true);
    };
    coordinator.on('speech_ungrounded',this.claimListener);
    this.gameContext = new DialogueGameContext({ coordinator, config,
      canRefresh: () => this.speechNotice.backgroundAllowed(),
      // A changing camera is not a reply. Keep sampling; the normal expiry
      // still invalidates stale directions and game-state changes still flow.
      canPublishSpatial: () => !this.awaitedReplyId || this.awaitedReplyId!==coordinator.cooperation?.openQuestion?.id,
      onDiscovery: event => {
        if (!this.userHasSpoken || this.stopping || this.closed || coordinator.voiceInputs.size ||
            coordinator.cooperation?.openQuestion || !this.speechNotice.backgroundAllowed() || this.pending.size >= 30) return;
        this.append('session.thinking.append', null, 'companion_discovery ' + JSON.stringify({event}));
      },
      append: (content, priority = false) => new Promise((resolve) => this.append('session.thinking.append', null, content, resolve, priority)),
      capacity: () => 31 - this.pending.size, diagnose: this.diagnose, onChange });
  }
  start() {
    if(this.transcriptionAuthority&&this.config.deferInitialContext&&!this.gameContext.started&&this.config.cooperativePlay){
      // Sending a scene in response to a greeting invites Live to narrate it.
      // The first substantive transcript starts observation without waiting
      // for a second recognizer's final delta or an additional debounce.
      if(!this.firstSceneTurn)return;
    }else if(this.transcriptionAuthority&&this.config.deferInitialContext&&!this.gameContext.started){
      if(!this.firstLiveInputSeen||!this.firstCompletedInputSeen||this.transcriptionPending?.size)return;
      const remaining=1000-(this.clock.now()-this.firstLiveInputAt);
      if(remaining>0){this.clock.clearTimeout(this.initialContextTimer);this.initialContextTimer=this.clock.setTimeout(()=>this.start(),remaining);this.initialContextTimer?.unref?.();return;}
    }
    if (!this.closed && !this.stopping && (!this.transcriptionAuthority || this.userHasSpoken)) {
      const initial=!this.gameContext.started;this.gameContext.start();
      if(initial&&this.config.deferInitialContext){
        if(this.coordinator.cooperation)this.cooperationListener({...this.coordinator.cooperation.snapshot(),reason:'dialogue_current_state'});
        if(this.coordinator.task)this.update(this.coordinator.task);
        else this.append('session.thinking.append',null,`companion_execution ${JSON.stringify({actor:'ai',action:null,target:null,status:'idle',phase:null,fact:'idle'})}`);
      }
    }
  }
  snapshot() { return { mode: 'automatic', transcript_authority: this.transcriptionAuthority ? 'gpt_live_transcribe' : 'live', draft: this.draft ? structuredClone(this.draft) : null,
    last_request: this.lastRequest ? structuredClone(this.lastRequest) : null, error: this.error,
    delivery: this.delivery, pending_appends: this.pending.size, game_context: this.gameContext.snapshot(),
    voice_turns: this.turnBuffer.snapshot(), execution_feedback: this.speechNotice.snapshot() }; }
  observeOutputAudio() { this.speechNotice.observeAudio(); }
  handle(event, { outputSuppressed = false } = {}) {
    const beforeDraftId = this.draft?.draft_id ?? null;
    const beforeDelegationId = this.pendingDelegation?.id ?? null;
    if (['session.input_transcript.delta', 'session.output_transcript.delta', 'session.delegation.created',
      'session.commentary.appended', 'session.thinking.appended', 'session.instructions.appended', 'error'].includes(event.type)) {
      this.diagnose('live.event', { type: event.type, event_id: event.event_id, delta: event.delta,
        start_ms: event.start_ms, end_ms: event.end_ms, offset_ms: event.offset_ms,
        delegation_id: event.delegation?.id, delegation_target: event.delegation?.target,
        client_event_id: event.client_event_id ?? event.error?.client_event_id, code: event.error?.code,
        closed: this.closed, stopping: this.stopping });
    }
    const receipt = ['session.commentary.appended', 'session.thinking.appended', 'session.instructions.appended', 'error'].includes(event.type);
    if (this.closed || (this.stopping && !receipt)) return;
    if(this.transcriptionAuthority && event.type==='session.input_transcript.delta' && typeof event.delta==='string' && event.delta.trim()) {
      this.firstLiveInputSeen=true;this.firstLiveInputAt=this.clock.now();this.start();
    }
    if (outputSuppressed && event.type === 'session.output_transcript.delta') {
      // Retain raw diagnostics above, not dialogue memory or correction speech:
      // the user never heard this startup output.
      this.diagnose('transcript.ignored', { reason: 'startup_output_suppressed', event_id: event.event_id }); return;
    }
    if (this.transcriptionAuthority && ['session.input_transcript.delta', 'session.delegation.created'].includes(event.type)) {
      this.diagnose('transcript.ignored', { reason: 'local_transcript_authority', event_id: event.event_id }); return;
    }
    try {
      if (['session.input_transcript.delta', 'session.output_transcript.delta'].includes(event.type)) this.transcript(event);
      else if (event.type === 'session.delegation.created' && event.delegation?.target === 'client') this.propose(event);
      else if (['session.commentary.appended', 'session.thinking.appended', 'session.instructions.appended'].includes(event.type)) {
        const pending = this.pending.get(event.client_event_id);
        if (pending) { this.clock.clearTimeout(pending.timer); this.pending.delete(event.client_event_id); pending.settle(true); this.delivery = 'context_accepted'; this.onChange(); }
      } else if (event.type === 'error') {
        const id = event.client_event_id ?? event.error?.client_event_id, pending = this.pending.get(id);
        if (pending) { this.clock.clearTimeout(pending.timer); this.pending.delete(id); pending.settle(false); this.delivery = 'context_rejected'; this.onChange(); }
      }
    } catch (error) {
      this.diagnose('dialogue.event_rejected', { type: event.type, event_id: event.event_id,
        code: diagnosticCode(error), draft_id: beforeDraftId, pending_delegation_id: beforeDelegationId });
      if (event.type === 'session.input_transcript.delta') {
        this.clearSubmission(); this.clearRecovery(); this.inputIncomplete = true; this.draft = null; this.clearDelegation();
        this.turnBuffer.discard(diagnosticCode(error));
      }
      this.error = error.code || 'dialogue_event_invalid'; this.onChange();
    }
  }
  transcript(event) {
    if (typeof event.event_id !== 'string' || typeof event.delta !== 'string' || !event.delta.length ||
        !Number.isFinite(event.start_ms) || !Number.isFinite(event.end_ms) || event.start_ms < 0 || event.end_ms < event.start_ms) fail('invalid_transcript');
    if (this.seen.has(event.event_id)) { this.diagnose('transcript.ignored', { reason: 'duplicate_event', event_id: event.event_id }); return; }
    if (this.seen.size >= this.config.maxTranscriptEvents) fail('transcript_capacity');
    this.seen.add(event.event_id);
    const speaker = event.type === 'session.input_transcript.delta' ? 'user' : 'assistant';
    this.latestTimeline = Math.max(this.latestTimeline, event.end_ms);
    if (speaker === 'user' && event.start_ms <= this.audioCutoff) {
      this.diagnose('transcript.ignored', { reason: 'superseded_audio', event_id: event.event_id, cutoff_ms: this.audioCutoff });
      return;
    }
    if (speaker === 'user') this.gameContext.onUserSpeech();
    const boundary=speaker==='assistant'&&this.transcriptionAuthority&&this.coordinator.cooperation
      ?this.speechBoundaries.filter(b=>b.at===null||event.start_ms>=b.at).at(-1)?.id??'initial':null;
    const previous = boundary!==null?this.assistantSegments.get(boundary):this.open.get(speaker);
    if (previous && event.start_ms < previous.end_ms) { this.draft = null; fail('transcript_out_of_order'); }
    let entry = previous;
    // Live may backchannel while the user is still speaking. Keep the user's
    // sentence intact across overlapping assistant fragments, including its
    // target and trailing negation. A later conversational reply starts a turn.
    const assistant = this.open.get('assistant');
    const greetingContinuation = previous && greeting.test(previous.text + event.delta);
    const overlappingBackchannel = speaker === 'user' && previous && assistant &&
      (!/[.!?。！？]\s*$/.test(previous.text) || (assistant.text.length <= 12 && /^\s*(?:아니|말고|하지)/.test(event.delta))) &&
      (!greeting.test(previous.text) || greetingContinuation) &&
      (assistant.start_ms <= previous.end_ms || assistant.end_ms >= event.start_ms) &&
      event.start_ms - previous.end_ms <= 800;
    const correction = !this.transcriptionAuthority && speaker === 'user' && previous?.status === 'confirmed' &&
      this.lastRequest?.utterance_ids?.includes(previous.utterance_id) &&
      (event.start_ms <= this.lastRequest.delegation_offset_ms ||
        (event.start_ms - previous.end_ms <= 800 && startsCorrection(event.delta)));
    if (correction) {
      this.coordinator.withdraw(this.lastRequest.request_id);
      previous.status = 'fragment';
      const first = this.fragments.find(f => f.utterance_id === previous.utterance_id);
      this.lastConfirmed = first ? first.index - 1 : this.lastConfirmed;
      this.diagnose('request.revised', { request_id: this.lastRequest.request_id, utterance_id: previous.utterance_id });
    }
    if (!entry || !this.coordinator.memory.utterances.includes(entry) ||
        (this.lastSpeaker !== speaker && boundary===null && !overlappingBackchannel && !correction) || entry.status === 'confirmed' ||
        (speaker==='assistant' && this.coordinator.cooperation && event.start_ms-entry.end_ms>1200)) {
      if (!event.delta.trim()) { this.diagnose('transcript.ignored', { reason: 'whitespace_only', event_id: event.event_id }); return; }
      entry = this.coordinator.memory.add({ speaker, text: event.delta, source: 'live_transcript', status: 'fragment',
        task_id: this.coordinator.task?.task_id ?? null, start_ms: event.start_ms, end_ms: event.end_ms });
      this.open.set(speaker, entry);
      if(boundary!==null){this.assistantSegments.set(boundary,entry);while(this.assistantSegments.size>32)this.assistantSegments.delete(this.assistantSegments.keys().next().value);}
    } else {
      if (entry.text.length + event.delta.length > 4000) { this.draft = null; fail('utterance_capacity'); }
      entry.text += event.delta; entry.end_ms = event.end_ms;
    }
    this.lastSpeaker = speaker;
    this.fragments.push({ speaker, text: event.delta, utterance_id: entry.utterance_id, start_ms: event.start_ms, end_ms: event.end_ms, index: ++this.generation });
    this.diagnose('transcript.linked',{event_id:event.event_id,speaker,utterance_id:entry.utterance_id,
      appended_to_existing:entry===previous,previous_utterance_id:previous?.utterance_id??null,
      start_ms:event.start_ms,end_ms:event.end_ms,fragment_index:this.generation,utterance_characters:entry.text.length});
    if (speaker === 'user') this.turnBuffer.touch(entry, this.generation, event.event_id);
    // maxUtterances counts whole turns, not the many ~200 ms Live deltas in each
    // turn. Evict whole old turns: only the latest user turn becomes a draft.
    // Never drop the beginning (including negations) of the current request.
    // Per-utterance length and maxTranscriptEvents still bound retained data.
    const utteranceIds = [...new Set(this.fragments.map((f) => f.utterance_id))];
    if (utteranceIds.length > this.config.maxUtterances) {
      const retained = new Set(utteranceIds.slice(-this.config.maxUtterances));
      this.turnBuffer.settle(this.turnBuffer.pending().filter(t => !retained.has(t.utterance_id)).map(t => t.utterance_id), 'discarded', 'history_capacity');
      const before = this.fragments.length;
      this.fragments = this.fragments.filter((f) => retained.has(f.utterance_id));
      this.diagnose('transcript.history_trimmed', { utterances: utteranceIds.length - retained.size,
        fragments: before - this.fragments.length });
    }
    if (speaker === 'user') {
      this.lastInputAt = this.clock.now(); this.clearRecovery();
      this.clearSubmission();
      if (this.draft) this.diagnose('draft.invalidated', { reason: 'new_user_fragment', draft_id: this.draft.draft_id,
        event_id: event.event_id, text: this.draft.text });
      this.draft = null; // Any new fragment invalidates the pending automatic submission.
      // offset_ms marks when delegation occurred, not when its transcript ends.
      // A fragment spanning that point still belongs to the current request;
      // speech starting after it needs a fresh delegation, not an old ID.
      if (this.pendingDelegation && event.start_ms > this.pendingDelegation.offset_ms) {
        this.diagnose('delegation.discarded', { reason: 'speech_after_delegation', delegation_id: this.pendingDelegation.id,
          offset_ms: this.pendingDelegation.offset_ms, fragment_start_ms: event.start_ms, event_id: event.event_id });
        this.lastConfirmed = Math.max(this.lastConfirmed, this.pendingDelegation.greetingThrough ?? -1);
        this.clearDelegation();
      }
      this.refreshDraft();
    } else if (this.draft && !this.submitTimer) {
      // A real delegation can be emitted just after the user's last delta.
      // Later output is a stream-progress cue, not a transcript-done event.
      this.scheduleSubmission();
    }
    if (speaker === 'assistant') {
      this.speechNotice.observeTranscript({...event,utterance_id:entry.utterance_id,utterance_text:entry.text}); if(!this.coordinator.cooperation)this.checkSpokenState();
      this.coordinator.cooperation?.assistant(entry);
    }
    if (!this.transcriptionAuthority) this.watchDelegation();
    this.onChange();
  }
  currentUserFragments() {
    const ids = new Set(this.turnBuffer.pending().map(t => t.utterance_id));
    const fragments = this.fragments.filter(f => f.speaker === 'user' && f.index > this.lastConfirmed && ids.has(f.utterance_id));
    return fragments.filter(f => f.utterance_id === fragments.at(-1)?.utterance_id);
  }
  pendingTurnContext() {
    const turns = this.turnBuffer.context();
    return { utterance_ids: turns.map(t => t.utterance_id), ...(turns.length > 1 ? { pending_user_turns: turns } : {}) };
  }
  useCompletedTranscription() {
    this.transcriptionAuthority = true; this.transcriptionSeen = new Set(); this.transcriptionPending = new Set();
    this.transcriptionRejected = new Set();
    this.clearRecovery(); this.clearSubmission(); this.clearDelegation();
  }
  transcriptionStarted({ id, start_ms = null }) {
    if (!this.transcriptionAuthority || this.closed || this.stopping) return;
    if (this.awaitedReplyId) {
      this.awaitedReplyId=null;
      this.gameContext.onUserSpeech();
    }
    this.speechNotice.cancel('user_speech');
    // Audio timestamps and immutable receipt order serve different purposes.
    // Late pre-onset output remains in its old turn; post-onset output cannot revise that offer.
    if(!this.speechBoundaries.some(b=>b.id===id)){
      this.speechBoundaries.push({id,at:Number.isFinite(start_ms)?start_ms:this.audioNow()});
      this.speechBoundaries=this.speechBoundaries.slice(-32);
      if(this.config.cooperativePlay){
        // The audio model hears the user before the completed transcript reaches
        // action selection. A new turn cannot borrow the previous turn's target.
        const moving = currentMotion(this.coordinator);
        this.updateMotionInstruction(moving);
        const body = moving ? {motion:'moving',operation_id:moving.operation_id,target:moving.target_label} :
          {motion:'no_confirmed_movement'};
        const turn = {speaker:'player',new_action_target:null,new_action_started:false,body};
        for (const message of companionFactMessages('companion_turn',turn)) this.append('session.thinking.append',null,message);
      }
    }
    // start() applies the configured initial scene policy for this session.
    if (!this.userHasSpoken) { this.userHasSpoken = true; this.start(); }
    this.transcriptionPending.add(id); this.coordinator.holdVoiceInput(id);
    this.clearSubmission(); this.clearRecovery();
    // Keep inference running. The completed transcript determines whether its
    // result is retained or invalidated before it can reach the executor.
  }
  settleTranscription(id) { this.transcriptionPending?.delete(id); this.coordinator.releaseVoiceInput(id); }
  completedTranscript(event) {
    if (!this.transcriptionAuthority || this.closed || this.stopping || this.transcriptionSeen.has(event.id)) return;
    this.failedSubmissionTurnIds=null;
    try {
      this.transcriptionSeen.add(event.id);
      if (this.transcriptionSeen.size > this.config.maxTranscriptEvents) fail('completed_transcript_capacity');
      if (event.end_ms <= this.audioCutoff) return;
      this.firstCompletedInputSeen=true;
      if (!this.firstSceneTurn && event.text?.trim() && !socialOpening(event.text)) {
        this.firstSceneTurn=true;
        if(this.config.cooperativePlay)this.start();
      }
      this.open.delete('user');
      this.transcript({ type: 'session.input_transcript.delta', event_id: `transcribed-${event.item_id ?? event.id}`,
        delta: event.text, start_ms: event.start_ms, end_ms: event.end_ms });
      const userEntry=this.open.get('user');if(userEntry)this.coordinator.cooperation?.bindVoice(event.id,userEntry);
      if (!event.latest) return;
      const last = this.currentUserFragments().at(-1);
      if (!last) return;
      if ((greeting.test(event.text) || (this.config.cooperativePlay && !this.firstSceneTurn && socialOpening(event.text))) && this.turnBuffer.context().length === 1) {
        this.turnBuffer.settle([last.utterance_id], 'ignored', 'greeting'); return;
      }
      const query = executionStatusQuestion(event.text);
      if (query) {
        // A later status question has no execution authority. Submit any older
        // unsettled instruction with its own text/IDs, preserving corrections
        // and standalone cancellation. Never join the question into that text.
        const turns = this.turnBuffer.context();
        const queries = turns.filter(t => executionStatusQuestion(t.text));
        this.turnBuffer.settle(queries.map(t => t.utterance_id), 'handled', 'status_query');
        const intent = this.turnBuffer.pending().at(-1);
        if (intent) this.submitTranscribedRequest(intent.text, intent.through_index, intent.end_ms);
        // A read-only query must not replace a task, restart selection, or
        // repeat a completed action. Compound requests still use the model.
        const fact = executionSpeech(this.coordinator, query);
        this.lastConfirmed = last.index;
        this.coordinator.memory.bind(queries.map(t => t.utterance_id), this.coordinator.task?.task_id ?? null);
        this.statusLink = { utterance_id: last.utterance_id, request_id: this.lastRequest?.request_id };
        this.diagnose('status.query', { id: event.id, query, ...fact });
        this.speechNotice.announce(fact, { reason: 'status_query', sinceAudioMs: event.audio_end_ms, audioNowMs: this.audioNow() });
        return;
      }
      this.submitTranscribedRequest(event.text, last.index, last.end_ms);
      this.diagnose('transcription.submitted', { id: event.id, request_id: this.lastRequest.request_id, text: event.text });
    } catch (error) {
      this.error = diagnosticCode(error);
      this.diagnose('transcription.rejected', { id: event.id, code: this.error });
      // The words are known. An admission/capacity error is not missing audio
      // and must not be presented as a request to repeat an unheard fragment.
      const ids=this.failedSubmissionTurnIds??[];
      const held=this.coordinator.cooperation?.holdFailedInput({...event,reason:this.error},[...this.turnBuffer.pending(),
        ...ids.map(id=>this.coordinator.memory.utterances.find(t=>t.utterance_id===id)).filter(Boolean)],{recognized:true});
      if(!this.coordinator.cooperation)this.withdrawPendingVoice();
      this.turnBuffer.hold(this.error,ids);
      if(!held)this.append('session.commentary.append',null,'방금 말은 들었지만 처리하지 못했어. 잠깐 뒤에 다시 부탁해 줘.');
    } finally { this.settleTranscription(event.id); this.start(); this.onChange(); }
  }
  submitTranscribedRequest(text, through_index, end_ms) {
      this.speechNotice.cancel('new_request');
      // Live already heard the microphone. Reinjecting the user's sentence as
      // assistant thinking can make it speak that sentence in the user's role.
      // Keep the completed microphone text in coordinator input/memory and UI only; return
      // grounded action results to Live through the normal lifecycle updates.
      this.draft = { draft_id: randomUUID(), delegation_id: null, generation: this.generation,
        text, kind: cancelText.test(text) ? 'cancel' : 'request', ...this.pendingTurnContext(),
        through_index, transcript_end_ms: end_ms, delegation_offset_ms: end_ms,
        submission_evidence: 'microphone_completed_transcription' };
      this.submitDraft(this.draft.draft_id, 'voice_transcribed');
  }
  withdrawPendingVoice() {
    const c = this.coordinator, pending = c.admission?.state === 'assessing' ? c.admission : c.task;
    if (pending?.source?.startsWith('voice_')) c.withdraw(pending.command_id);
  }
  rejectTranscription(event) {
    if (this.closed || this.stopping) return;
    if(this.transcriptionAuthority&&!this.transcriptionPending.has(event.id)){
      this.diagnose('transcription.rejection_ignored',{id:event.id,reason:'input_already_settled'});return;
    }
    if(this.transcriptionRejected?.has(event.id))return;
    this.transcriptionRejected?.add(event.id);
    if(this.transcriptionRejected?.size>this.config.maxTranscriptEvents)this.transcriptionRejected.delete(this.transcriptionRejected.values().next().value);
    const legacy=this.coordinator.admission?.state==='assessing'?this.coordinator.admission:this.coordinator.task;
    const pending=this.coordinator.cooperation?.users.filter(t=>t.source?.startsWith('voice'))??
      (legacy?.source?.startsWith('voice')?[legacy]:[]);
    const buffered=this.turnBuffer.pending().filter(t=>!greeting.test(t.text));
    const ids=pending.flatMap(t=>t.utterance_ids),hadPending=buffered.length||pending.length;
    const cooperative=this.coordinator.cooperation;
    if(cooperative)cooperative.holdFailedInput(event,buffered);
    this.turnBuffer.hold(event.reason,ids);
    if(!cooperative)for(const task of pending)this.coordinator.withdraw(task.command_id);
    // Preserve a physical hold, but do not resume an undispatched agreement on
    // a timer when the lost fragment could have been a correction/cancellation.
    this.clearSubmission();this.clearRecovery();this.settleTranscription(event.id);
    this.error = event.reason;
    this.diagnose('transcription.authority_held',{id:event.id,reason:event.reason,retained_utterance_ids:ids});
    if(!cooperative&&hadPending)
      this.append('session.commentary.append', null, '마지막 말을 잘 듣지 못했어. 어떻게 이어갈지 알려줘.');
    this.onChange();
  }
  checkSpokenState() {
    const reply = this.open.get('assistant');
    if (!reply) return;
    const claim = spokenClaim(reply.text);
    if (!claim) return;
    const user = this.open.get('user'), operation = this.coordinator.operation;
    const submitted = user && this.lastRequest &&
      (this.lastRequest.utterance_ids.includes(user.utterance_id) && this.lastRequest.text === user.text.trim() ||
       this.statusLink?.utterance_id === user.utterance_id && this.statusLink.request_id === this.lastRequest.request_id) &&
      this.coordinator.commands.has(this.lastRequest.request_id);
    const notice = this.speechNotice.notice;
    const statusCurrent = notice && notice.state !== 'cancelled' &&
      notice.key === executionSpeech(this.coordinator, notice.query).key;
    // Cooperative continuation belongs to an engine task, not necessarily the
    // latest ASR request (a question or a new fragment can follow it).
    const cooperativeOwned = this.coordinator.task?.cooperative && operation &&
      ['session_id','map_instance_id','observer_id'].every(k=>operation[k]===this.coordinator.context[k]) &&
      operation.task_epoch===this.coordinator.task.task_epoch;
    const currentRequest = (submitted && this.coordinator.task?.task_id === this.lastRequest.task_id || statusCurrent || cooperativeOwned) &&
      operation?.task_id === this.coordinator.task?.task_id;
    // A promise during ASR/admission is not a claim of physical execution.
    // Keep detecting unsolicited promises when no request or task is pending.
    const pendingWork = this.transcriptionPending?.size || this.turnBuffer.pending().length || this.coordinator.admission?.state === 'assessing' ||
      (this.coordinator.task && !['completed', 'failed', 'cancelled', 'unchanged'].includes(this.coordinator.task.state));
    if (claim === 'promised' && (pendingWork || currentRequest)) return;
    const sentence = reply.text.trim().replace(/[.!。！]+$/, '').split(/[.!。！]/).at(-1);
    const claimedTypes = [['레버','lever'],['버튼','button'],['발판','plate']].filter(([word])=>sentence.includes(word)).map(([,kind])=>kind);
    const actualType = operation?.target_kind && operation.target_kind !== 'unknown' ? operation.target_kind : publicLabKind(operation?.target_label ?? '', null);
    const targetMismatch = currentRequest && claimedTypes.length === 1 && actualType && claimedTypes[0] !== actualType;
    const actionMismatch = currentRequest && /눌렀|당겼|작동시켰|조작(?:을|은)?\s*(?:한\s*번\s*)?했/.test(sentence) && operation.action.action !== 'interact';
    const fact=executionSpeech(this.coordinator);
    const verified = !targetMismatch && !actionMismatch && (claim === 'submitted' ? submitted : currentRequest && (claim === 'completed' ?
      ['arrived','interacted','occupied','passed','waited'].includes(fact.kind) :
      claim === 'executing' ? Boolean(currentMotion(this.coordinator)) : operation.status === 'running'));
    if (verified) return;
    const key = `${user?.utterance_id ?? 'no-user'}:${claim}`;
    if (this.groundingNotices.has(key)) return;
    this.groundingNotices.add(key);
    if (this.groundingNotices.size > this.config.maxUtterances * 2) this.groundingNotices.delete(this.groundingNotices.values().next().value);
    this.diagnose('speech.ungrounded_claim', { claim, text: reply.text, task_id: this.coordinator.task?.task_id ?? null,
      execution_status: operation?.status ?? null, current_request: !!currentRequest, target_mismatch: !!targetMismatch, action_mismatch: !!actionMismatch });
    if (targetMismatch || actionMismatch) {
      const name = ({lever:'레버',button:'버튼',plate:'발판'})[actualType] ?? operation.target_label;
      this.append('session.commentary.append', null, `방금 내가 잘못 말했어. 확인된 대상은 ${name}. ${executionSpeech(this.coordinator).text}`, () => {}, true);
      return;
    }
    // Verified application state, not an interrupting instruction. Do not stop
    // audio mid-word or mistake the append ACK for a spoken correction.
    this.append('session.commentary.append', null, claim === 'submitted' ?
      '방금은 내가 잘못 말했어. 아직 무엇을 할지 확정하지 못했어.' : claim === 'completed' ?
      '방금 끝냈다고 한 건 잘못 말했어. 아직 도착하거나 끝낸 게 확인되지 않았어.' :
      '방금은 내가 앞서 말했어. 실제로 시작했는지는 아직 확인되지 않았어.', () => {}, true);
  }
  watchDelegation() {
    if (this.closed || this.stopping || this.inputIncomplete || this.pendingDelegation) return;
    const current = this.currentUserFragments(), last = current.at(-1);
    const text = current.map(f => f.text).join('').trim();
    if (!last || (greeting.test(text) && this.turnBuffer.context().length <= 1)) return;
    // Live can acknowledge while the user is finishing the sentence. Keep the
    // whole overlapping reply, not just its suffix after the final input delta.
    const reply = this.fragments.filter(f => f.speaker === 'assistant' && f.start_ms >= current[0].start_ms)
      .map(f => f.text).join('');
    const promised = promisesAction(reply);
    // Every settled non-greeting is admitted by the same action AI eventually.
    // A finite verb list cannot recognize free speech or a truncated command.
    // Hints only shorten the initial wait; admission still handles questions,
    // negation and incomplete speech without selecting or cancelling anything.
    const hinted = requestHint.test(text);
    if (this.recovery) {
      if (this.recovery.requested || this.recovery.promised || !promised) return;
      // A later spoken promise can shorten the no-response wait, but never
      // restart a retry that was already sent or extend its original deadline.
      this.clearRecovery();
    }
    const key = `${last.utterance_id}:${last.index}`;
    if (this.recoveryAttempts.has(key)) return;
    const recovery = this.recovery = { utterance_id: last.utterance_id, through_index: last.index, requested: false, promised };
    this.recoveryTimer = this.clock.setTimeout(() => {
      if (this.recovery !== recovery || this.pendingDelegation || this.closed || this.stopping) return;
      recovery.requested = true; this.recoveryAttempts.add(key);
      if (this.recoveryAttempts.size > this.config.maxUtterances) this.recoveryAttempts.delete(this.recoveryAttempts.values().next().value);
      this.diagnose('delegation.recovery_requested', { ...recovery,
        reason: promised ? 'spoken_promise_without_delegation' : hinted ? 'request_without_delegation' : 'settled_utterance_without_delegation' });
      // Report backend state quietly. instructions.append can interrupt the
      // current speech; the session's existing delegation policy is sufficient.
      // The same bounded Qwen admission below still handles a missing handoff.
      this.append('session.thinking.append', null,
        '[game_task unsubmitted] No backend task has been submitted for the latest user request. No execution or cancellation has been accepted. The app is still waiting for client delegation.');
      this.recoveryTimer = this.clock.setTimeout(() => {
        if (this.recovery !== recovery || this.closed || this.stopping) return;
        this.recoverRequest(recovery);
      }, Math.min(1200, this.config.voiceTranscriptWaitMs));
    }, Math.max(0, (promised || hinted ? 1200 : Math.max(1200, this.config.voiceTranscriptWaitMs)) - (this.clock.now() - this.lastInputAt)));
  }
  clearRecovery() {
    this.clock.clearTimeout(this.recoveryTimer); this.recoveryTimer = null; this.recovery = null;
  }
  recoverRequest(recovery) {
    const current = this.currentUserFragments(), last = current.at(-1);
    if (this.inputIncomplete || this.pendingDelegation || !last || last.utterance_id !== recovery.utterance_id ||
        last.index !== recovery.through_index) { this.clearRecovery(); return; }
    // The Live retry was bounded; use the SAME action AI on the retained user
    // sentence, not the assistant's promise. No synthetic delegation/confirm.
    // A cancellation goes through model admission too, preserving owned work.
    this.draft = { draft_id: randomUUID(), delegation_id: null, generation: this.generation,
      text: current.map(f => f.text).join('').trim(), kind: 'request', ...this.pendingTurnContext(),
      through_index: last.index, transcript_end_ms: last.end_ms, delegation_offset_ms: last.end_ms,
      submission_evidence: recovery.promised ? 'unreceived_promise_after_live_retry' : 'settled_utterance_after_live_retry' };
    try { this.submitDraft(this.draft.draft_id, 'voice_recovered'); }
    catch (error) {
      this.error = diagnosticCode(error); this.clearRecovery(); this.draft = null;
      this.diagnose('request.recovery_rejected', { code: this.error });
      this.append('session.commentary.append', null, '방금 말한 대로 이어가지 못했어.');
      this.onChange();
    }
  }
  propose(event) {
    if (this.inputIncomplete) fail('incomplete_transcript_use_text');
    const id = event.delegation.id;
    if (typeof id !== 'string' || id.length > 100 || !Number.isFinite(event.offset_ms) || event.offset_ms < 0) fail('invalid_delegation');
    if (this.delegations.has(id)) { this.diagnose('delegation.ignored', { reason: 'duplicate_id', delegation_id: id }); return; }
    if (this.delegations.size >= this.config.maxCommands) fail('delegation_capacity');
    this.delegations.add(id);
    if (event.offset_ms < this.lastDelegationOffset) {
      this.diagnose('delegation.ignored', { reason: 'old_offset', delegation_id: id, offset_ms: event.offset_ms,
        latest_offset_ms: this.lastDelegationOffset }); return;
    }
    if (event.offset_ms <= this.audioCutoff) {
      this.diagnose('delegation.ignored', { reason: 'superseded_audio', delegation_id: id, cutoff_ms: this.audioCutoff });
      return;
    }
    this.lastDelegationOffset = event.offset_ms;
    this.clearSubmission();
    // A new ID for the same pending audio point cannot renew its wait budget.
    const receivedAt = this.pendingDelegation?.offset_ms === event.offset_ms ? this.pendingDelegation.receivedAt : this.clock.now();
    this.clearDelegation();
    // A genuine handoff may follow Live's spoken acknowledgment before our
    // watchdog fires. Keep its current-utterance evidence too; another spoken
    // response after delegation is neither guaranteed nor required.
    const recovery = this.recovery?.requested || this.recovery?.promised ? this.recovery : null;
    const delegation = this.pendingDelegation = { id, offset_ms: event.offset_ms, receivedAt, recovery };
    this.clearRecovery();
    delegation.alreadyRecovered = !this.currentUserFragments().length && this.lastRequest?.source === 'voice_recovered'
      ? this.lastRequest.request_id : null;
    // Arm before inspecting transcript: empty input, greetings and an already
    // answered turn need the same finite wait as a partially received request.
    this.armDelegationDeadline();
    if (this.draft) this.diagnose('draft.invalidated', { reason: 'new_delegation', draft_id: this.draft.draft_id });
    this.draft = null;
    this.refreshDraft();
    this.onChange();
  }
  armDelegationDeadline() {
    if (!this.pendingDelegation || this.delegationTimer !== null) return;
    const delegation = this.pendingDelegation, { id, receivedAt, alreadyRecovered } = delegation;
    this.delegationTimer = this.clock.setTimeout(() => {
      if (this.pendingDelegation !== delegation || this.closed || this.stopping) return;
      // A genuine but late delegation cannot run the recovered utterance twice
      // or raise a missing-transcript error for a request already handed off.
      // Keep the wait window so an early delegation for NEW speech still works.
      if (alreadyRecovered === this.lastRequest?.request_id && !this.currentUserFragments().length) {
        this.diagnose('delegation.ignored', { reason: 'already_recovered', delegation_id: id });
        this.clearDelegation(); return;
      }
      this.discardPendingRequest('incomplete_transcript');
      this.error = 'voice_transcript_incomplete';
      this.append('session.commentary.append', id, '말끝을 놓쳤어. 마지막 부분만 다시 말해줄래?');
      this.onChange();
    }, Math.max(1, this.config.voiceTranscriptWaitMs - (this.clock.now() - receivedAt)));
  }
  refreshDraft() {
    if (!this.pendingDelegation || this.inputIncomplete) return;
    // New input can invalidate previously sufficient evidence after its timer
    // was cleared. Restore the original deadline; never renew the wait budget.
    this.armDelegationDeadline();
    const { id, offset_ms } = this.pendingDelegation;
    const pendingIds = new Set(this.turnBuffer.pending().map(t => t.utterance_id));
    const unconfirmed = this.fragments.filter((f) => f.speaker === 'user' && f.index > this.lastConfirmed && pendingIds.has(f.utterance_id));
    if (!unconfirmed.length) {
      this.diagnose('draft.waiting', { reason: 'awaiting_transcript', delegation_id: id });
      return; // Keep metadata pending until its transcript arrives.
    }
    // Live can delegate at the start of its final transcript delta. Keep that
    // whole delta (including negations), but never reuse the ID for newer speech.
    if (unconfirmed.some((f) => f.start_ms > offset_ms)) {
      this.diagnose('delegation.discarded', { reason: 'unconfirmed_speech_after_delegation', delegation_id: id,
        offset_ms, fragment_start_ms: unconfirmed.find((f) => f.start_ms > offset_ms).start_ms });
      this.clearDelegation(); return;
    }
    // Previous conversation remains in memory, but is not part of this command.
    // Keep all fragments of the latest user utterance, including negations and
    // corrections; testing only its last delta would misclassify compound speech.
    const current = unconfirmed.filter((f) => f.utterance_id === unconfirmed.at(-1).utterance_id);
    const recovery = this.pendingDelegation.recovery;
    const recovered = recovery?.utterance_id === current.at(-1).utterance_id && recovery?.through_index === current.at(-1).index;
    const assistant = this.open.get('assistant');
    if (!recovered && assistant && assistant.start_ms >= current.at(-1).end_ms && assistant.end_ms < offset_ms) {
      this.diagnose('draft.waiting', { reason: 'previous_turn_answered', delegation_id: id });
      return;
    }
    const text = current.map((f) => f.text).join('').trim();
    delete this.pendingDelegation.greetingThrough;
    if (!text || greeting.test(text)) {
      this.diagnose('draft.skipped', { reason: 'greeting_or_empty', delegation_id: id, text });
      // More covered deltas can extend a greeting ("안녕" + "하세요"). Keep
      // that utterance intact until newer speech moves beyond this delegation.
      this.pendingDelegation.greetingThrough = current.at(-1)?.index;
      return;
    }
    if (text.length > 4000) fail('utterance_capacity');
    this.draft = { draft_id: randomUUID(), delegation_id: id, generation: this.generation,
      text, kind: cancelText.test(text) ? 'cancel' : 'request',
      ...this.pendingTurnContext(), through_index: current.at(-1).index,
      transcript_end_ms: current.at(-1).end_ms, delegation_offset_ms: offset_ms, recovered };
    this.diagnose('draft.created', { ...this.draft });
    this.scheduleSubmission();
    this.onChange();
  }
  submissionEvidence() {
    const draft = this.draft;
    if (!draft) return null;
    if (draft.transcript_end_ms > draft.delegation_offset_ms) return 'input_covers_delegation';
    // Live can hand off exactly at the last input delta's endpoint and then
    // remain silent awaiting the backend. Equality is covered input, but give
    // delayed trailing corrections the longer settle window below.
    if (draft.transcript_end_ms === draft.delegation_offset_ms) return 'input_ends_at_delegation';
    if (draft.recovered) return this.pendingDelegation?.recovery?.requested ?
      'live_redelegated_current_utterance' : 'live_delegated_after_spoken_handoff';
    // offset_ms identifies the delegation, not the user's speech endpoint.
    // Accept a nearby, post-speech delegation only after the output transcript
    // has also passed that point. Allow extra time for delayed input/corrections.
    // Silence alone, a distant old turn, or an early backchannel is insufficient.
    if (draft.delegation_offset_ms - draft.transcript_end_ms <= 1000 &&
        this.fragments.some(f => f.speaker === 'assistant' && f.start_ms >= draft.transcript_end_ms &&
          f.end_ms > draft.delegation_offset_ms)) return 'nearby_delegation_with_output';
    return null;
  }
  scheduleSubmission() {
    const evidence = this.submissionEvidence();
    if (!evidence || this.submitTimer) return;
    this.draft.submission_evidence = evidence;
    // Evidence arrived in time. Let it settle even near the wait deadline.
    this.clock.clearTimeout(this.delegationTimer); this.delegationTimer = null;
    if (['voice_transcript_incomplete', 'voice_delegation_missing'].includes(this.error)) this.error = null;
    const draftId = this.draft.draft_id, id = this.draft.delegation_id;
    this.submitTimer = this.clock.setTimeout(() => {
      this.submitTimer = null;
      if (this.closed || this.stopping || this.inputIncomplete || this.draft?.draft_id !== draftId) return;
      try { this.submitDraft(draftId, 'voice_delegated'); }
      catch (error) {
        this.error = diagnosticCode(error);
        this.diagnose('request.auto_rejected', { draft_id: draftId, code: this.error });
        this.append('session.commentary.append', id, '방금 말한 대로 이어가지 못했어.');
        this.onChange();
      }
    }, evidence === 'input_covers_delegation' ? this.config.voiceSettleMs : Math.max(1200, this.config.voiceSettleMs));
  }
  clearSubmission() { this.clock.clearTimeout(this.submitTimer); this.submitTimer = null; }
  clearDelegation() {
    this.clock.clearTimeout(this.delegationTimer); this.delegationTimer = null; this.pendingDelegation = null;
  }
  discardPendingRequest(reason) {
    this.speechNotice.cancel(reason);
    if (this.transcriptionPending?.size) this.withdrawPendingVoice();
    for (const id of this.transcriptionPending ?? []) this.settleTranscription(id);
    this.turnBuffer.discard(reason);
    if (this.draft) this.diagnose('draft.invalidated', { reason, draft_id: this.draft.draft_id, text: this.draft.text });
    this.clearSubmission(); this.clearRecovery(); this.draft = null; this.clearDelegation();
    // Session time, not the last delivered delta: packets for audio already
    // spoken may arrive after the UI cancellation or typed replacement.
    this.audioCutoff = Math.max(this.audioCutoff, this.latestTimeline, this.lastDelegationOffset, this.timelineNow());
    this.diagnose('voice.barrier', { reason, cutoff_ms: this.audioCutoff });
    this.lastConfirmed = this.generation; this.open.delete('user'); this.onChange();
  }
  // Compatibility with older clients; current UIs never require confirmation.
  confirm({ draft_id }) {
    return this.submitDraft(draft_id, 'voice_confirmed');
  }
  submitDraft(draft_id, source) {
    if (this.closed || this.stopping) fail('dialogue_closed');
    const draft = this.draft;
    if (!draft || draft.draft_id !== draft_id) fail('stale_voice_draft');
    if (source === 'voice_delegated' && !this.submissionEvidence()) fail('voice_transcript_incomplete');
    this.clearSubmission();
    // The app issues draft_id; retransmission cannot produce another task.
    this.draft = null; this.clearDelegation(); this.clearRecovery(); this.lastConfirmed = draft.through_index;
    this.submittingDelegation = draft.delegation_id;
    try {
      let result;
      if (draft.kind === 'cancel' && source !== 'voice_recovered') {
        this.coordinator.memory.bind(draft.utterance_ids, this.coordinator.task?.task_id ?? null);
        result = this.coordinator.cancel();
        this.turnBuffer.settle(draft.utterance_ids.slice(0, -1), 'discarded', 'explicit_voice_cancel', draft.draft_id);
      } else result = this.coordinator.submit({ command_id: draft.draft_id, text: draft.text, source, utterance_ids: draft.utterance_ids,
        ...(draft.pending_user_turns ? { pending_user_turns: draft.pending_user_turns } : {}) });
      this.turnBuffer.settle(draft.kind === 'cancel' && source !== 'voice_recovered' ? draft.utterance_ids.slice(-1) : draft.utterance_ids, 'submitted', source, draft.draft_id);
      this.diagnose(source === 'voice_confirmed' ? 'draft.confirmed' : 'request.auto_submitted', { ...draft, source });
      this.lastRequest = { request_id: draft.draft_id, text: draft.text, kind: draft.kind, source,
        task_id: result?.task_id ?? result?.task?.task_id ?? null,
        delegation_id: draft.delegation_id, utterance_ids: draft.utterance_ids,
        ...(draft.pending_user_turns ? { pending_user_turns: structuredClone(draft.pending_user_turns) } : {}),
        delegation_offset_ms: draft.delegation_offset_ms, submitted_at: new Date().toISOString() };
      if (['voice_transcript_incomplete', 'voice_delegation_missing'].includes(this.error)) this.error = null;
      return result;
    } catch (error) {
      this.failedSubmissionTurnIds=[...draft.utterance_ids];
      this.turnBuffer.settle(draft.utterance_ids, 'discarded', diagnosticCode(error));
      throw error;
    } finally { this.submittingDelegation = null; this.onChange(); }
  }
  requestFact(event) {
    if(!this.coordinator.cooperation||this.closed||this.stopping)return;
    this.requestRefs??=new Map();this.requestFacts??=new Map();this.requestOutbox??=new Map();
    const id=event.command_id??event.task_id;if(!id)return;
    if(!this.requestRefs.has(id))this.requestRefs.set(id,this.requestRefSequence=(this.requestRefSequence??0)+1);
    const states={unchanged:'no_action',received:'authorized',observing:'authorized',deciding:'authorized',checking:'authorized',accepted:'dispatching'};
    const state=states[event.state]??event.state;
    const waiting=state==='asking'&&Boolean(event.question_id);
    const fact={ref:this.requestRefs.get(id),state,...(state==='assessing'?{new_action_target:null}:{}),
      ...(waiting?{turn_owner:'player'}:event.question?{question:event.question}:{}),
      ...(Array.isArray(event.targets)?{targets:event.targets}:{}),
      ...(event.question_id||event.id?{question_id:event.question_id??event.id}:{}),
      ...(event.candidate_ids?.length?{candidates:event.candidate_ids.map(id=>{
        const o=this.coordinator.cooperation.lastObservation?.known_objects.find(o=>o.id===id);
        return {target:id,label:o?.label,color:o?.state.color,actor:o?.state.interaction_actor,position:o?.position,view:o?.view_context};})}:{}),
      ...(event.reason?{reason:event.reason}:{})};
    const key=JSON.stringify(fact);if(this.requestFacts.get(id)===key)return;
    this.requestVersions??=new Map();fact.revision=(this.requestVersions.get(id)??0)+1;this.requestVersions.set(id,fact.revision);
    this.requestOutbox.set(id,{key,fact});
    while(this.requestOutbox.size>16)this.requestOutbox.delete(this.requestOutbox.keys().next().value);
    this.flushRequestFacts();
  }
  flushRequestFacts() {
    this.clock.clearTimeout(this.requestFactTimer);
    if(this.closed||this.stopping)return;
    for(const [id,{key,fact}] of this.requestOutbox??[]){
      const messages=companionFactMessages('companion_request',fact);
      if(messages.length>31-this.pending.size)break;
      this.requestOutbox.delete(id);this.requestFacts.set(id,key);
      for(const message of messages)this.append('session.thinking.append',null,message);
    }
    if(this.requestOutbox?.size){this.requestFactTimer=this.clock.setTimeout(()=>this.flushRequestFacts(),250);this.requestFactTimer?.unref?.();}
    if(this.requestRefs?.size>128){const oldest=this.requestRefs.keys().next().value;this.requestRefs.delete(oldest);this.requestFacts.delete(oldest);this.requestVersions?.delete(oldest);}
  }
  askOnce(event, delegationId = null) {
    if (!event.question_id) return this.append('session.commentary.append',delegationId,event.question);
    if (this.lastAskedId === event.question_id) return;
    if (this.coordinator.cooperation?.openQuestion?.id !== event.question_id) return;
    // Reserve before sending: synchronous transports can acknowledge inline.
    this.lastAskedId = event.question_id;
    this.awaitedReplyId = event.question_id;
    this.append('session.commentary.append',delegationId,event.question,accepted=>{
      if (!accepted && this.lastAskedId===event.question_id) {
        this.lastAskedId=null; this.awaitedReplyId=null;
      }
    },true);
  }
  updateMotionInstruction(moving) {
    const operationId=moving?.operation_id??null;
    if (this.motionInstruction === operationId) return;
    this.motionInstruction=operationId;
    // Only trusted physical transitions can grant this speaking permission.
    // A rejected append is retried with the current state on the next turn.
    const instruction=moving
      ? '지금 내 캐릭터가 실제로 걷고 있다. 이번 이동에 관해 상대가 물으면 짧게 답해도 된다. 이 지시 때문에 먼저 말하지 않는다.'
      : '지금 내 발걸음이 확인된 작업은 없다. 다음 출발 확인 전에는 내가 어딘가로 가고 있다고 말하지 않는다. 질문이나 대화는 평소처럼 이어간다. 이 지시를 소리 내어 읽거나 먼저 설명하지 않는다.';
    this.append('session.instructions.append',null,instruction,accepted=>{
      if (!accepted && this.motionInstruction===operationId) {
        this.motionInstruction=undefined;
        this.diagnose('speech.motion_instruction_unconfirmed',{moving:!!moving});
      }
    },true);
  }
  update(event, { settledProgress = false } = {}) {
    if(this.transcriptionAuthority&&this.config.deferInitialContext&&!this.gameContext.started)return;
    if (this.closed || this.stopping) return;
    if (this.submittingDelegation) this.taskDelegations.set(event.task_id, this.submittingDelegation);
    if (this.taskDelegations.size > this.config.maxHistory) this.taskDelegations.delete(this.taskDelegations.keys().next().value);
    if (event.task_id !== this.coordinator.task?.task_id || event.task_epoch !== this.coordinator.epoch) return;
    if(['received','dispatching','asking','cancelled','failed'].includes(event.state))this.requestFact(event);
    if (this.speechNotice.pending && !this.speechNotice.valid()) this.speechNotice.cancel('state_changed');
    if(event.reason==='superseded_before_dispatch'&&
      (this.coordinator.cooperation?.users.length||this.coordinator.voiceInputs.size))return;
    const id = this.taskDelegations.get(event.task_id) ?? null;
    const op = this.coordinator.operation;
    if (this.transcriptionAuthority && this.coordinator.config?.cooperativePlay) this.updateMotionInstruction(currentMotion(this.coordinator));
    if (op?.task_id === event.task_id && op.task_epoch === event.task_epoch) {
      // A quiet fact gives Live the selected intention before physical progress.
      // Repeated holding heartbeats must not become repeated conversational turns.
      const fact = executionSpeech(this.coordinator);
      const key = JSON.stringify([op.operation_id, event.state, op.phase, fact.kind]);
      if(this.progressContextKey!==key){this.clock.clearTimeout(this.progressContextTimer);this.progressContextKey=null;}
      // Short motion phases can finish before Live speaks their quiet update.
      // Coalesce ONLY routine transient progress; action/engine logs and all
      // actual output remain intact. Queries still read the immediate state.
      if(this.transcriptionAuthority&&this.coordinator.config?.cooperativePlay&&event.state==='running'&&fact.kind!=='ready'&&
          !['holding','waiting_for_player'].includes(op.phase)&&!settledProgress){
        if(this.lastCompanionContext!==key&&this.progressContextKey!==key){
          this.progressContextKey=key;
          this.progressContextTimer=this.clock.setTimeout(()=>{
            this.progressContextKey=null;
            if(this.coordinator.operation===op&&op.status==='running'&&op.phase===event.phase)
              this.update(event,{settledProgress:true});
          },1200);this.progressContextTimer?.unref?.();
        }
        return;
      }
      if (this.lastCompanionContext !== key) {
        const data = { operation_id:op.operation_id,task_epoch:op.task_epoch,actor:'ai', action: op.action.action, target: op.target_label, kind: op.target_kind ?? null,
          status: event.state, phase: op.phase==='moving' && !currentMotion(this.coordinator)?null:op.phase ?? null, fact: fact.kind,
          motion:currentMotion(this.coordinator)?'moving':'no_confirmed_movement' };
        if(event.state==='running' && !['holding','waiting_for_player','waiting_rider','waiting_lift'].includes(op.phase))
          data.speak_on='user_status_query';
        if(op.action.action==='ride_lift') Object.assign(data,{...op.action.arguments,
          ai_boarded:op.result?.ai_boarded===true,ai_disembarked:op.result?.ai_disembarked===true,
          pair_boarded:op.result?.pair_boarded===true,pair_at_stop:op.result?.pair_at_stop===true});
        for(const message of companionFactMessages('companion_execution',data))this.append('session.thinking.append',id,message);
        this.lastCompanionContext = key;
      }
      if (!['asking','completed','failed','unknown','cancelled'].includes(event.state)) return;
    }
    if (this.transcriptionAuthority) {
      if (event.state === 'asking') this.askOnce(event, id);
      else if (['completed', 'failed', 'unknown', 'cancelled'].includes(event.state)) {
        const fact = executionSpeech(this.coordinator);
        if (this.speechNotice.notice?.key !== fact.key) this.speechNotice.announce(fact, { audioNowMs: this.audioNow() });
      }
      // Routine inference/dispatch transitions are not conversational turns.
      // They used to produce stale progress speech after fast completion.
      return;
    }
    const spoken = ['asking', 'completed', 'failed', 'unknown', 'cancelled'].includes(event.state);
    let content = event.state === 'asking' ? event.question : labels[event.state] || event.state;
    if (['completed', 'failed', 'unknown', 'cancelled'].includes(event.state) || event.phase === 'holding' || event.phase === 'waiting_for_player')
      content = executionSpeech(this.coordinator).text;
    // Full machine errors remain in diagnostics; conversation uses grounded facts.
    this.append(spoken ? 'session.commentary.append' : 'session.thinking.append', id, content);
  }
  append(type, delegation_id, content, settle = () => {}, priority = false) {
    if (this.closed || this.stopping) { settle(false); return; }
    // Structured snapshots must fail intact. Truncating valid JSON can leave
    // the model with a silently corrupted scope or target dictionary.
    if(/^\[game_(?:context|spatial) /.test(String(content))&&brief(content)!==content){
      this.diagnose('context.rejected',{reason:'structured_content_too_large',type,bytes:Buffer.byteLength(content)});
      settle(false);return;
    }
    if (this.pending.size >= (priority ? 32 : 31)) { this.diagnose('context.dropped', { reason: 'append_capacity', type, delegation_id }); this.error = 'dialogue_append_capacity'; settle(false); return; }
    const event_id = randomUUID();
    const timer = this.clock.setTimeout(() => {
      this.diagnose('context.timeout', { type, event_id, delegation_id });
      this.pending.delete(event_id); settle(false); this.delivery = 'context_unconfirmed'; this.onChange();
    }, this.config.appendTimeoutMs);
    this.pending.set(event_id, { timer, settle });
    try {
      this.send({ type, event_id, delegation_id, content: brief(content) });
      if (this.pending.has(event_id)) this.delivery = 'context_sent';
      this.diagnose('context.sent', { type, event_id, delegation_id, content: brief(content) });
    } catch {
      this.diagnose('context.send_failed', { type, event_id, delegation_id });
      this.clock.clearTimeout(timer); this.pending.delete(event_id); settle(false); this.delivery = 'context_unconfirmed';
    }
  }
  // Voice shutdown drains already-sent context ACKs, never model or game work.
  get busy() { return this.stopping && this.pending.size > 0; }
  fail(code) { this.diagnose('dialogue.error', { code }); this.error = code; this.onChange(); }
  stopNewWork() {
    this.clock.clearTimeout(this.initialContextTimer);
    this.clock.clearTimeout(this.progressContextTimer);this.progressContextKey=null;
    if (this.stopping || this.closed) return;
    this.speechNotice.cancel('voice_stopped');
    this.turnBuffer.discard('voice_stopped');
    this.diagnose('dialogue.stopping'); this.stopping = true; this.clearSubmission(); this.clearRecovery(); this.gameContext.stop();
    this.clock.clearTimeout(this.delegationTimer); this.delegationTimer = null;
    // Stop game work immediately, independently of the voice context ACK drain.
    // Keep the coordinator alive so late engine/model results remain tracked.
    const c = this.coordinator;
    const keepOwnedHold=!c.closed&&c.task?.cooperative&&c.operation?.status==='running'&&c.operation.phase==='holding'&&
      c.operation.result?.confirmed&&c.operation.result.plate_held&&
      ['session_id','map_instance_id','observer_id'].every(k=>c.operation[k]===c.context[k]);
    if(keepOwnedHold)c.cooperation.detachDialogue();
    else if (!c.closed && (c.admission?.state === 'assessing' ||
        (c.task && !['completed', 'failed', 'cancelled', 'unchanged'].includes(c.task.state)))) c.cancel();
    for (const id of this.transcriptionPending ?? []) this.settleTranscription(id);
  }
  invalidate(code) {
    if (this.closed) return;
    this.error = code;
    this.dispose();
    this.onInvalidated(code);
  }
  dispose() {
    if (this.closed) return;
    this.stopNewWork();
    this.diagnose('dialogue.closed', { error: this.error, draft_id: this.draft?.draft_id ?? null,
      pending_delegation_id: this.pendingDelegation?.id ?? null, pending_appends: this.pending.size,
      fragments: this.fragments.length, delegations_received: this.delegations.size });
    this.closed = true; this.clearSubmission(); this.gameContext.stop(); this.coordinator.off('update', this.listener);
    this.coordinator.off('request_update', this.requestListener);
    this.coordinator.off('clarification_update',this.questionListener);
    this.clock.clearTimeout(this.requestFactTimer);this.requestOutbox?.clear();
    this.coordinator.off('cooperation_update',this.cooperationListener);
    this.coordinator.off('speech_ungrounded',this.claimListener);
    for (const pending of this.pending.values()) { this.clock.clearTimeout(pending.timer); pending.settle(false); }
    this.pending.clear(); this.seen.clear(); this.delegations.clear(); this.taskDelegations.clear(); this.recoveryAttempts.clear(); this.groundingNotices.clear();
    this.fragments.length = 0; this.open.clear(); this.draft = null; this.pendingDelegation = null; this.onDispose();
  }
}

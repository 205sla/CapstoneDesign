import { randomUUID } from 'node:crypto';
import { fail } from './contracts.mjs';
import { scopeOf } from './cooperative-memory.mjs';
import { currentMotion, executionSpeech, executionStatusQuestion } from './execution-speech.mjs';
import { Test1016Passage, cooperationOpportunity } from './test1016-passage.mjs';
import { cancelText } from './voice-turn-buffer.mjs';
import { groundedArrival, playerSeparation } from './companion-grounding.mjs';
import { witnessedInteractions, transferHypotheses } from './companion-context.mjs';

const greetingWords = /^(?:(?:안녕(?:하세요)?|반가워(?:요)?|hello|hi)(?:[,.!?。！？\s]+|$))+/iu;
const finished = new Set(['completed', 'failed', 'cancelled', 'unknown']);

// ASR supplies its own punctuation. An explicitly addressed report of the
// companion's motion is also read-only, even when transcribed with a period.
function statusQuery(text) {
  const explicitAddressee = /^너(?:는)?\s*(.*)$/u.exec(text);
  return executionStatusQuestion(text) || (explicitAddressee &&
    executionStatusQuestion(explicitAddressee[1].replace(/[.!?。！？\s]+$/u, '') + '?'));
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
    return { mode: 'automatic', transcript_authority: this.config.transcriptionAuthority ?? 'gpt_live_transcribe', draft: null, error: this.error ?? null };
  }
  confirm() { fail('invalid_draft'); }
  fail(code) { this.error = code; this.diagnose('dialogue.error', { code }); this.onChange(); }

  interrupt(reason) {
    clearTimeout(this.timer);
    clearTimeout(this.assessmentTimer);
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
    if (op && ['accepted','running'].includes(op.status) && ['move_to','interact'].includes(op.action?.action))
      this.operationsAtOnset.set(id,{operation_id:op.operation_id,action:{action:op.action.action,target_id:op.action.target_id},
        target_kind:op.target_kind,goal:this.coordinator.task?.task_id===op.task_id ? this.coordinator.task.text : undefined});
    this.inputs.set(id, null);
    this.coordinator.holdVoiceInput(id);
  }
  completedTranscript(event) {
    if (this.closed || !this.inputs.has(event.id) || this.inputs.get(event.id)) return;
    try {
      const entry = this.coordinator.memory.add({ speaker: 'user', text: event.text.trim(),
        source: 'live_transcript', start_ms: event.start_ms, end_ms: event.end_ms });
      this.inputs.set(event.id, entry);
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
    if (!this.inputs.size && q) this.ask(q);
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
    let afterRelease;
    try {
      if (cancelText.test(text)) {
        this.passage?.interrupt();
        c.cancel();
        afterRelease = () => this.sayFact('status');
      } else if (cohort.length === 1 && statusQuery(text)) {
        this.passage?.resumeAfterInformation();
        afterRelease = () => this.sayFact(statusQuery(text), true);
      } else if (cohort.length === 1 && salutation === text && !c.cooperation.openQuestion &&
          !c.cooperation.users.length && !c.cooperation.objective) {
        this.passage?.resumeAfterInformation();
        afterRelease = () => this.deliver('greeting', () => ({text:'반가워!'}));
      } else {
        this.lastCommand = randomUUID();
        const ids = cohort.map(([,entry]) => entry.utterance_id);
        c.submit({ command_id: this.lastCommand, source: 'voice_transcribed', text, utterance_ids: ids });
        this.diagnose('request.auto_submitted', { command_id: this.lastCommand, utterance_ids: ids });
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
      this.deliver('assessing/'+command,()=>({text:'부탁을 확인하고 있어. 아직 시작하진 않았어.'}),
        ()=>this.coordinator.admission?.state==='assessing' && this.lastCommand===command);
    },this.assessmentDelayMs??3000);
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
    if (event.state === 'unchanged' && ['quiet','talk','status'].includes(event.turn_reply)) this.passage?.resumeAfterInformation();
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
      } else if (event.turn_reply === 'status') this.converse('status');
      else if (event.turn_reply !== 'quiet') this.converse('reply');
    }
  }
  executionUpdate(event) {
    const c = this.coordinator;
    if (this.closed || this.inputs.size || !c.task || event.task_id !== c.task.task_id ||
        event.task_epoch !== c.task.task_epoch || !this.lastCommand || c.task.command_id !== this.lastCommand) return;
    const moving = currentMotion(c);
    if (event.state === 'received') this.passage?.interrupt();
    if (moving && this.announcedOperation !== moving.operation_id) {
      this.announcedOperation = moving.operation_id;
      const role = moving.action.action === 'interact' && moving.target_kind === 'lever';
      const opened = role && c.cooperation.leverRoutes?.get(moving.action.target_id)?.opened;
      const text = opened ? '이제 저쪽까지 갈 수 있네. 내가 갈게.' : role ? '내가 맡을게.' : '응, 가고 있어.';
      const line = {operation:moving.operation_id,started:false};
      if (role) this.roleLine=line;
      line.done=this.deliver('moving/'+moving.operation_id, () => ({text}), () =>
        currentMotion(c)?.operation_id === line.operation ||
        (role && line.started && c.operation?.operation_id === line.operation && c.operation.status === 'completed'),
        () => { line.started=true; });
    } else if (finished.has(event.state)) {
      const generation=this.generation, line=this.roleLine;
      if (event.state === 'completed' && line?.started && line.operation === c.operation?.operation_id && this.output)
        void line.done.then(() => { if (this.generation === generation && c.operation?.operation_id === line.operation) this.sayFact('status'); });
      else this.sayFact('status');
    }
  }
  async sayFact(query, refresh = false) {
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
    if (fact.kind === 'interacted' && c.operation?.target_kind === 'lever') text = '당겼어.';
    if (fact.kind === 'arrived') text = '다 왔어.';
    if (fact.kind === 'failed' && c.operation?.error==='movement_failed') text = '이동이 중단됐어. 무엇이 막았는지는 아직 확인하지 못했어.';
    if (fact.kind === 'failed' && c.operation?.error==='route_unavailable') text = '지금 위치에서는 안전하게 갈 경로를 확인하지 못했어. 다른 접근 방법을 같이 확인하자.';
    if (fact.kind === 'failed' && c.operation?.error==='arrival_not_confirmed') text = '이동은 끝났지만 목표 지점 도착을 확인하지 못했어.';
    if (fact.kind === 'failed' && c.operation?.error==='passage_unavailable') text = '문 앞까지 길은 보이는데, 건너편에 설 자리를 못 찾겠어.';
    const played = await this.deliver(key, () => ({ text }), () => executionSpeech(c, query).key === original.key);
    if (refresh && !played && !this.closed && generation === this.generation && this.lastKey === key &&
        !this.output && executionSpeech(c, query).key !== original.key) await this.sayFact(query);
  }
  converse(purpose, opportunity, current = () => true, onStart) {
    const c = this.coordinator;
    let scope, executionKey;
    return this.deliver('conversation/' + purpose + (opportunity ? '/' + opportunity.key : ''), async signal => {
      let observed = await c.observe(signal);
      scope = scopeOf(observed);
      const original = executionSpeech(c);
      const execution = groundedArrival(original,c.operation,observed);
      executionKey = original.key;
      const dialogue = c.memory.utterances.slice(-10).map(({speaker,text,utterance_id}) => ({speaker,text,utterance_id}));
      const witnessed = this.config.companionRecall ? witnessedInteractions(observed) : [];
      const agentic = c.cooperation.agentMemory ? await c.cooperation.agentMemory.prepare(observed,{
        query:dialogue.filter(t=>t.speaker==='user').slice(-2).map(t=>t.text).join(' '),signal,
        organize:this.turnVoice.organizeMemory?.bind(this.turnVoice), background:true}) : null;
      // Archive retrieval may yield. Never send its input-time position as current.
      observed = await c.observe(signal);
      if (signal.aborted || scopeOf(observed) !== scope) return null;
      const freshContext = c.cooperation.input('user', observed, [], []);
      const freshLevers = freshContext.observation.objects.filter(o => o.state?.kind === 'lever' && o.state.device_active === false &&
        freshContext.observation.affordances.some(a => a.action === 'interact' && a.target_id === o.id));
      if (opportunity && cooperationOpportunity(observed)?.key !== opportunity.key) return null;
      const payload = { purpose, dialogue, ...(opportunity ? {initiative:{ai_targets:opportunity.ai, player_targets:opportunity.player, blocked_targets:opportunity.blocked}} : {}), scene: freshContext.observation,
        conversation_context: c.memory.conversationContext?.() ?? null,
        cooperation_state: c.cooperation.snapshot(),
        voice_resume_context: c.cooperation.voiceContinuation ?? null,
        offerable_levers: freshLevers.map(o => ({id:o.id, color:o.state.color, owner:o.state.interaction_actor})),
        execution: { kind: execution.kind, text: execution.text },
        current_player_separation:playerSeparation(observed),
        recent_observation_events:(observed.agent_context?.recent_experiences??[]).filter(e=>e.type==='observation_gap').slice(-2),
        witnessed: freshContext.witnessed_history, witnessed_episodes:witnessed,
        ...(agentic ? {agentic_memory:agentic} : {}),
        transfer_hypotheses:transferHypotheses(observed,witnessed),
        lift_routes: freshContext.lift_routes };
      this.diagnose('turn_voice.context',{purpose,observation_revision:observed.observation_revision,
        episode_ids:[...new Set([...witnessed.map(e=>e.event),...(agentic?.notes??[]).map(n=>n.id)])],payload_bytes:Buffer.byteLength(JSON.stringify(payload)),payload});
      const line = await this.turnVoice.reply(payload, signal);
      this.diagnose('turn_voice.evidence',{purpose,offered_episode_ids:[...new Set([...witnessed.map(e=>e.event),...(agentic?.notes??[]).map(n=>n.id)])],used_episode_ids:line.evidence_ids??[]});
      if (signal.aborted || line.mode === 'quiet') return null;
      const latest = await c.observe(signal);
      if (scopeOf(latest) !== scope) return null;
      if (opportunity) {
        if (!current() || cooperationOpportunity(latest)?.key !== opportunity.key) return null;
        if (line.mode === 'offer' && opportunity.ai.includes(line.offered_lever))
          return {...line, offerObservation:latest};
        if (line.mode === 'help' && (opportunity.player.includes(line.help_target) || opportunity.blocked.includes(line.help_target))) return line;
        return null;
      }
      if (line.continuity) c.memory.rememberConversation?.(line.continuity, dialogue);
      if (line.mode === 'status') { this.sayFact('status', true); return null; }
      if (line.mode === 'offer' && freshLevers.some(o => o.id === line.offered_lever))
        return {...line, offerObservation:observed};
      return line;
    }, () => current() && (!executionKey || executionSpeech(c).key === executionKey) &&
      (!scope || !c.cooperation.lastObservation || scopeOf(c.cooperation.lastObservation) === scope), onStart);
  }
  async deliver(key, compose, current = () => true, onStart) {
    if (this.closed || this.inputs.size || this.lastKey === key || !current()) return;
    this.output?.abort('superseded');
    const output = new AbortController(), generation = this.generation;
    this.output = output;
    this.lastKey = key;
    const valid = () => !this.closed && generation === this.generation && !output.signal.aborted && current();
    try {
      const line = await compose(output.signal);
      if (!line?.text?.trim() || !valid()) {
        this.diagnose('turn_voice.not_delivered',{key,reason:output.signal.aborted?'interrupted':
          !current()?'context_changed':'empty_or_quiet'});
        return;
      }
      this.diagnose('turn_voice.selected', { key, text: line.text, mode: line.mode ?? 'fact' });
      const played = await this.turnVoice.speak(line.text, output.signal, valid, () => {
        this.diagnose('turn_voice.audio_started',{key});
        onStart?.();
      });
      if (!played || !valid()) return;
      const entry = this.coordinator.memory.add({ speaker: 'assistant', source: 'confirmed_text', text: line.text });
      this.coordinator.cooperation.receipt(entry);
      // A user-delegated objective may be accepted in ordinary reply wording.
      // Only the same action AI may turn that speech into one validated step.
      if (line.mode === 'offer' || this.coordinator.cooperation.objective?.state === 'available') {
        if (line.offerObservation)
          this.coordinator.cooperation.rememberLeverOffer(entry,line.offered_lever,line.offerObservation);
        else this.coordinator.cooperation.assistant(entry);
        this.coordinator.cooperation.kick();
      }
      this.diagnose('turn_voice.played', { key, utterance_id: entry.utterance_id });
      return true;
    } catch (error) {
      if (!output.signal.aborted && !this.closed) {
        const code=error.code??error.message??'companion_speech_failed';
        this.fail(code);
        if(!key.startsWith('conversation/initiative/') && /^invalid_dialogue|^incomplete_dialogue/.test(code) && valid()) {
          const text='대답을 제대로 만들지 못했어. 방금 부탁을 다시 확인해 줄래?';
          this.diagnose('turn_voice.selected',{key:key+'/error',text,mode:'fact',reason:code});
          try {await this.turnVoice.speak(text,output.signal,valid);}catch{/* Original failure remains visible. */}
        }
      }
    } finally {
      if (output.signal.aborted) this.diagnose('turn_voice.interrupted', { key, reason: output.signal.reason });
      if (this.output === output) this.output = null;
    }
  }
  discardPendingRequest(reason) {
    this.interrupt(reason);
    for (const id of [...this.inputs.keys()]) this.release(id);
  }
  invalidate(code) { if (!this.closed) { this.error = code; this.dispose(); this.onInvalidated(code); } }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    this.passage?.close();
    const c = this.coordinator;
    c.off('request_update', this.requestListener);
    c.off('update', this.executionListener);
    if (!c.closed) {
      const op = c.operation;
      const held = op?.status === 'running' && op.phase === 'holding' && op.result?.confirmed && op.result.plate_held &&
        ['session_id','map_instance_id','observer_id'].every(k => op[k] === c.context[k]);
      const ownsPassage = c.task?.cooperative?.agreement_id && c.task.cooperative.agreement_id === c.cooperation.memory.agreement?.id &&
        c.cooperation.memory.agreement.map_event?.kind === 'door_opened';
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

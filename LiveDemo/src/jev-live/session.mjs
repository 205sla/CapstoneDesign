import {randomUUID} from 'node:crypto';
import {NativeLiveSession} from '../native-live-session.mjs';
import {MicrophoneUtterances} from '../microphone-utterances.mjs';
import {RealtimeRoleDialogue} from '../coordinator/realtime-role-dialogue.mjs';
import {interpretTurn,MODEL} from './decision.mjs';
import {roleContext} from '../coordinator/structured-role.mjs';

// Live transcript times are approximate session times, not PCM word boundaries.
// Wait for a quiet transcript tail instead of cutting at VAD end + 300ms.
export const transcriptTiming={settleMs:1800,quietMs:1700,tailMs:6000,resumeMs:2000};
const decisionNoticePolicy=' 행동 요청을 들은 직후에는 접수했다는 짧은 답만 한다. 행동 해석 결과가 오기 전에 특정 행동을 맡았거나 곧 실행한다고 약속하지 않는다. intent_error의 internal_processing은 앱 처리 오류이므로 사용자 지시가 불명확하다고 바꾸거나 같은 말을 반복하라고 요구하지 않는다.';

// Reuses the role contract/controller, NOT a Realtime connection.
export class JevLiveDialogue extends RealtimeRoleDialogue {
 constructor({client,liveSend,observeOnly=false,now=()=>performance.now(),canReceiveTranscript=()=>true,onInput=()=>{},...options}){
  super({...options,send:e=>this.translate(e)});this.client=client;this.liveSend=liveSend;this.observeOnly=observeOnly;
  this.now=now;this.canReceiveTranscript=canReceiveTranscript;this.onInput=onInput;this.transcriptIds=new Set();
  this.poll=setInterval(()=>this.finishTurn(),50);this.assistantText='';this.turnPrefix='live_'+randomUUID();
 }
 snapshot(){return {...super.snapshot(),backend:this.client.backend??'live_jev_v4',model:this.client.model??MODEL,observe_only:this.observeOnly,
  draft:this.audioTurn&&!this.audioTurn.committed?{text:this.audioTurn.text}:null,last_request:this.lastRequest??null};}
 stopNewWork(){this.discardPendingRequest();}
 get busy(){return !!this.activeResponse;}
 speechFacts(){
  const facts=this.facts();
  if(facts.execution)facts.execution.target_label=this.c.cooperation.lastObservation?.known_objects?.find(o=>o.id===facts.execution.action?.target_id)?.label??null;
  return facts;
 }
 system(value){
  if(value.type==='turn_context')value={type:value.type,scope:value.scope,execution_idle:value.execution_idle,objects:value.objects.map(o=>({id:o.id,label:o.label,kind:o.state?.kind??o.kind,color:o.state?.color,actor:o.state?.interaction_actor,role:o.state?.role,position:o.position}))};
  // Live append is limited to 500 tokens, unlike Realtime conversation items.
  const text=JSON.stringify(value),chars=Array.from(text),size=80;
  if(chars.length<=size){this.liveSend({type:'session.instructions.append',event_id:'context_'+randomUUID(),delegation_id:null,content:text});return;}
  const group=randomUUID().slice(0,8),count=Math.ceil(chars.length/size);
  for(let i=0;i<count;i++)this.liveSend({type:'session.instructions.append',event_id:'context_'+randomUUID(),delegation_id:null,content:`문맥 ${group} 조각 ${i+1}/${count} (모두 합쳐 JSON으로 읽고 조각은 발화하지 말 것): `+chars.slice(i*size,(i+1)*size).join('')});
 }
 translate(e){
  if(e.type==='conversation.item.create'){
   if(e.item.type==='function_call_output'){
    this.lastToolResult=JSON.parse(e.item.output);
    if(!this.lastToolResult.repair&&this.audioTurn?.id===this.currentTurn)this.audioTurn.finalized=true;
    // A model-format repair is backend work, not a request for the person to repeat.
    if(!this.lastToolResult.repair)this.system({type:'role_interpretation_result',...this.lastToolResult,
     ...(['invalid_schema','dialogue_invalid_arguments'].includes(this.lastToolResult.reason)?{instruction:'앱의 의도 해석 데이터 형식 오류다. 음성을 못 들었거나 사용자 설명이 부족하다는 뜻으로 말하지 않는다.'}:{})});
   }
   else this.system({type:'context_message',role:e.item.role,content:e.item.content});
  }
 }
 start(){this.system({instruction:'한국어 협동 동료다. 행동 의도/역할은 별도 텍스트 해석기가 전달한다. 그 처리와 엔진 결과를 사실로 사용한다. 명확한 지시에 추가 승인을 묻지 않는다. 해석 결과가 확인 질문이면 전달된 질문의 부족한 정보만 묻는다. 대상·행동·종료 조건을 모두 다시 요구하지 않는다. 한 번 이동하거나 조작하는 지시에 종료 조건을 요구하지 않는다. 해석기의 실패를 사용자 설명 부족으로 단정하지 않는다. 전사나 내부 JSON을 읽지 않는다. 질문·인사에 자연스럽게 답하고 엔진 확인 전 시작/완료를 주장하지 않는다.'+decisionNoticePolicy});super.start();}
 speechOnset({id,start_ms,session_start_ms,origin='vad'}){
  // v1 uses live_transcript for Live output; speaker preserves who said it.
  if(this.assistantText.trim())this.c.memory.add({speaker:'assistant',text:this.assistantText.slice(-4000),source:'live_transcript',utterance_id:randomUUID()});this.assistantText='';
  const now=this.now(),previous=this.audioTurn;
  if(origin==='vad'&&previous?.origin==='transcript'&&!previous.committed&&!previous.finalized&&now-previous.last<=transcriptTiming.resumeMs){
   previous.vadId=id;previous.origin='hybrid';previous.ended=null;this.diagnose('live_role.vad_joined_transcript',{turn_id:previous.id,vad_id:id});return;
  }
  if(previous&&!previous.committed&&!previous.finalized&&previous.ended!=null&&now-previous.ended<=transcriptTiming.resumeMs){
   previous.vadId=id;previous.ended=null;previous.last=now;
   this.diagnose('live_role.speech_resumed',{turn_id:previous.id,vad_id:id});return;
  }
  const turnId=this.turnPrefix+'_'+id;
  this.client.stopPrefill?.();
  this.audioTurn={id:turnId,vadId:origin==='vad'?id:null,origin,start_ms,sessionStart:session_start_ms,text:'',last:now,created:now,ended:null,committed:false,finalized:false};
  this.onInput?.();
  this.lastToolResult=null;this.speechStarted(turnId);
  this.diagnose('live_role.audio_started',{turn_id:turnId,origin,vad_id:this.audioTurn.vadId,pcm_start_ms:start_ms,session_start_ms});
 }
 speechEnd({id,end_ms,silence_ms=0}){const t=this.audioTurn;if(t?.vadId===id&&!t.finalized){t.ended=this.now();t.audioEnd=end_ms;
  t.confirmedSilence=Number.isFinite(silence_ms)?Math.max(0,Math.min(silence_ms,transcriptTiming.settleMs)):0;
  this.diagnose('live_role.audio_ended',{turn_id:t.id,vad_id:id,pcm_end_ms:end_ms,confirmed_silence_ms:t.confirmedSilence,
   estimated_last_voice_unix_ms:Number.isFinite(silence_ms)?Date.now()-silence_ms:null});}}
 rejectAudio({id,reason}){
  const t=this.audioTurn;
  if(id==null||!t||t.vadId!==id||t.committed||t.finalized){this.diagnose('live_role.noise_ignored',{vad_id:id,reason});return;}
  this.rejectTurn(t.id,reason);this.audioTurn=null;
 }
 finishTurn(){const t=this.audioTurn;if(this.closed||!t||t.committed||t.finalized)return;
  if(t.origin==='transcript'){
   if(this.now()-t.created>20000){t.finalized=true;this.rejectTurn(t.id,'live_transcript_unsettled');return;}
   if(this.now()-t.last<transcriptTiming.settleMs)return;
   t.ended=t.last;
  }
  if(t.ended==null)return;
  const now=this.now(),elapsed=now-t.ended;
  if(!t.text.trim()){if(elapsed>transcriptTiming.tailMs){t.finalized=true;this.rejectTurn(t.id,'live_transcript_missing');}return;}
  if(elapsed+(t.confirmedSilence??0)<transcriptTiming.settleMs||now-t.last<transcriptTiming.quietMs){
   if(elapsed>transcriptTiming.tailMs){t.finalized=true;this.rejectTurn(t.id,'live_transcript_unsettled');}return;
  }
  t.committed=true;this.lastRequest={text:t.text,turn_id:t.id};
  this.client.stopPrefill?.();
  this.diagnose('live_role.input_committed',{turn_id:t.id,text:t.text,after_vad_ms:elapsed,
   confirmed_silence_ms:t.confirmedSilence??0,transcript_quiet_ms:now-t.last});void this.committed(t.id,t.text);
 }
 handle(e){
  if(e.type==='error')this.diagnose('live_role.protocol_error',{error:e.error});
  if(e.type==='session.output_transcript.delta')this.diagnose('live_role.raw_output_delta',{event:e});
  if(e.type!=='session.input_transcript.delta')return;
  this.diagnose('live_role.raw_input_delta',{event:e});
  if(e.client_event_id){this.diagnose('live_role.app_context_not_user',{event:e});return;}
  if(this.closed||this.canReceiveTranscript?.()===false){this.diagnose('live_role.unassigned_delta',{event:e,reason:'input_disabled'});return;}
  if(!Number.isFinite(e.start_ms)||!Number.isFinite(e.end_ms)||e.start_ms<0||e.end_ms<e.start_ms||typeof e.delta!=='string')return;
  this.transcriptIds??=new Set();
  if(e.event_id&&this.transcriptIds.has(e.event_id)){this.diagnose('live_role.duplicate_delta',{event_id:e.event_id});return;}
  if(e.event_id){this.transcriptIds.add(e.event_id);if(this.transcriptIds.size>4096)this.transcriptIds.delete(this.transcriptIds.values().next().value);}
  let t=this.audioTurn;const now=this.now();
  if(!t||t.finalized||(t.ended!=null&&now-t.ended>transcriptTiming.tailMs)){
   const floor=Math.max(this.transcriptFloor??-Infinity,t?.transcriptEnd??-Infinity);
   if(e.start_ms<=floor+1000){this.diagnose('live_role.unassigned_delta',{event:e,reason:'late_or_duplicate_closed_turn'});return;}
   this.speechOnset({id:'transcript_'+randomUUID(),start_ms:null,session_start_ms:e.start_ms,origin:'transcript'});t=this.audioTurn;
   this.diagnose('live_role.transcript_started',{turn_id:t.id,event_id:e.event_id});
  }
  // Only reject clearly older session intervals. Never compare a Live suffix
  // with raw PCM end time. Original deltas remain in diagnostics and captions.
  if(Number.isFinite(t.sessionStart)&&e.end_ms<t.sessionStart-1000){this.diagnose('live_role.late_previous_delta',{event:e});return;}
  if(typeof e.delta!=='string')return;
  t.transcriptEnd=Math.max(t.transcriptEnd??0,e.end_ms);this.transcriptFloor=Math.max(this.transcriptFloor??0,e.end_ms);
  t.text+=e.delta;t.last=now;this.diagnose('live_role.input_delta',{turn_id:t.id,delta:e.delta});
  if(t.text.length>4000){t.finalized=true;this.cancelResponse();this.rejectTurn(t.id,'live_transcript_too_long');return;}
  if(t.committed){const previous=t.id;t.id='live_revision_'+randomUUID();this.diagnose('live_role.revised_after_commit',{turn_id:previous,replacement_turn_id:t.id});t.committed=false;this.lastToolResult=null;this.speechStarted(t.id);}
  const observation=this.c.cooperation.lastObservation;
  if(observation&&this.client.queuePrefill){
   // Cached public observation is only for token warming. committed() still
   // obtains fresh context; changed tokens invalidate the server's prefix cache.
   this.client.queuePrefill({text:t.text,context:{...roleContext(observation,this.c.cooperation.snapshot()),turn_id:t.id},
    history:this.c.memory.utterances.slice(-6).map(({speaker,text})=>({speaker,text}))});
  }
 }
 cancelResponse(){this.abort?.abort();this.activeResponse=null;}
 flushResponse(){
  if(this.closed||this.activeResponse||this.pendingSpeech.size)return;
  const next=this.pendingResponse??(this.pendingNotice?{kind:'speak',notice:this.pendingNotice}:null);if(!next)return;
  this.pendingResponse=null;if(next.notice)this.pendingNotice=null;
  if(next.kind!=='interpret'){
   this.diagnose('local.notice_requested',{turn_id:next.turn??null,evidence:next.notice?.evidence??next.evidence??null,
    audio_correlation:'unavailable_live_continuous_stream'});
   this.system({type:'notice_to_speak',evidence:next.notice?.evidence??next.evidence??null,instruction:'이번 확인된 사건/질문에 한국어로 응답한다. 이미 말한 동일 안내를 반복하지 않고 접수와 실제 완료를 구별한다.'});return;
  }
  const turn=this.turns.get(next.turn);if(!turn)return;
  const revision=this.revision,id=randomUUID(),meta={kind:'interpret',turn_id:next.turn};this.activeResponse={id,revision,metadata:meta};
  const abort=new AbortController();this.abort=abort;
  const utterance=this.c.memory.utterances.find(u=>u.utterance_id===turn.utterance_ids[0]);
  if(this.pendingClarification&&(this.pendingClarification.action.scope!==turn.context.scope||
   this.pendingClarification.expiresAt<=this.now()||this.pendingClarification.utteranceIds.some(id=>
    !this.c.memory.utterances.some(u=>u.utterance_id===id)))){
   this.pendingClarification=null;
  }
  const pending=this.pendingClarification;
  let followup;
  const body={text:utterance?.text??'',context:turn.context,
   pending:pending?.action,onPending:result=>{followup=result;},
   availableActions:this.c.cooperation.lastObservation?.available_actions??[],
   history:this.c.memory.utterances.filter(u=>!turn.utterance_ids.includes(u.utterance_id)).slice(-6).map(({speaker,text})=>({speaker,text}))};
  this.diagnose('jev.turn_started',{turn_id:next.turn});
  void(async()=>{try{
   const role=await (this.client.interpret?this.client.interpret(body,{signal:abort.signal}):interpretTurn(this.client,body,{signal:abort.signal}));
   if(this.closed||revision!==this.revision||this.activeResponse?.id!==id){this.diagnose('local.intent_discarded',{turn_id:next.turn,reason:'stale_revision'});return;}
   this.diagnose('local.intent_returned',{turn_id:next.turn,role});
   this.activeResponse=null;
   if(this.observeOnly){
    this.diagnose('jev.observed_role',{turn_id:next.turn,role,executed:false});this.releaseInputs();
    if(this.audioTurn?.id===next.turn)this.audioTurn.finalized=true;
    this.system({type:'observation_only_result',role,instruction:'관찰 모드다. 판단만 기록했으며 NPC 행동은 실행하지 않았다. 실행 시작이나 완료를 주장하지 않는다.'});this.flushResponse();return;
   }
   await this.acceptCall({name:'interpret_cooperative_turn',call_id:id,arguments:JSON.stringify(role)},next.turn,
    {priorUtteranceIds:followup?.resumed?pending.utteranceIds:[]});
   if(revision===this.revision&&this.lastToolResult?.status==='interpreted'){
    if(followup?.action){
     this.pendingClarification={action:{...followup.action,request_id:next.turn},utteranceIds:turn.utterance_ids,expiresAt:this.now()+60000};
     this.diagnose('local.pending_target_opened',{turn_id:next.turn,candidate_ids:followup.action.candidate_ids});
    }else if(['assign','cancel'].includes(role.intent)){
     this.pendingClarification=null;
     if(followup?.resumed)this.diagnose('local.pending_target_resolved',{turn_id:next.turn,request_id:pending.action.request_id,target_ids:role.target_ids});
    }
   }
   this.flushResponse();
  }catch(e){if(abort.signal.aborted||revision!==this.revision||this.activeResponse?.id!==id){this.diagnose('local.intent_discarded',{turn_id:next.turn,reason:'cancelled_or_stale'});return;}this.activeResponse=null;this.diagnose('jev.backend_error',{turn_id:next.turn,error:e.code??e.message});this.rejectTurn(next.turn,e.code==='local_decision_invalid'?'local_decision_invalid':'local_backend_failed');}})();
 }
 rejectTurn(id,reason){
  this.client.stopPrefill?.();
  this.diagnose('dialogue.turn_rejected',{turn_id:id,reason});if(id!==this.currentTurn)return;
  this.cancelResponse();
  // An empty VAD is not a new semantic instruction. Retain the previous
  // accepted evaluation; the controller still rechecks scope/guards on release.
  const emptyInput=reason==='live_transcript_missing'&&this.audioTurn?.id===id&&!this.audioTurn.text.trim();
  if(!emptyInput)this.c.cooperation.invalidateEvaluation('incomplete_dialogue_turn');
  else this.diagnose('live_role.empty_input_released',{turn_id:id});
  this.releaseInputs();
  if(this.audioTurn?.id===id)this.audioTurn.finalized=true;
  const inputProblem=['live_transcript_missing','live_transcript_unsettled','live_transcript_too_long','utterance_too_long'].includes(reason);
  this.system({type:'intent_error',reason,failure_kind:inputProblem?'transcript':'internal_processing',user_request_ambiguous:false,
   instruction:inputProblem?'전사를 확정하지 못했다는 처리 문제를 한국어로 짧게 알리고 재발화를 요청한다. 사용자의 설명이 불명확하다고 단정하지 않는다.':'사용자 말은 접수했지만 앱의 행동 판단 처리에 오류가 나서 새 행동을 실행하지 않았다고 짧게 알린다. 사용자에게 같은 지시를 다시 말하거나 더 자세히 설명하라고 요구하지 않는다. 어떤 행동인지 못 알아들었다거나 대상이 모호하다고 바꾸어 말하지 않는다.'});
 }
 discardPendingRequest(){this.client.stopPrefill?.();this.audioTurn=null;this.pendingClarification=null;super.discardPendingRequest();}
 dispose(){clearInterval(this.poll);this.client.stopPrefill?.();this.abort?.abort();super.dispose();}
}
export class NativeJevLiveSession extends NativeLiveSession {
 send(event){if(event.type==='session.start'){this.liveClockStartedAt=performance.now();event={...event,session:{...event.session,instructions:'한국어 협동 게임 동료다. 사용자의 말을 듣고 자연스럽게 대화한다. 행동 의도·역할은 앱의 텍스트 해석기가 전달한다. 위임을 요청하지 않는다. 관측과 engine_fact만 사실로 사용하고 엔진 확인 전에 시작·완료했다고 말하지 않는다. 사용자 발화를 대신 만들지 말고 내부 JSON이나 문맥 조각은 읽지 않는다.'+decisionNoticePolicy}};}return super.send(event);}
 appendAudio(audio){
  // Estimate the session offset before super pushes PCM through the VAD.
  if(this.state==='connected'&&!this.muted)this.pcmSessionOffsetMs=performance.now()-(this.liveClockStartedAt??this.timelineStartedAt)-this.inputBytes/48;
  return super.appendAudio(audio);
 }
 constructor({runtime,diagnose,jevClient,observeOnly=false,...options}){
  const deliver=options.onEvent??(()=>{});
  super({...options,onEvent:event=>this.routeOutput(event)});this.runtime=runtime;this.roleDiagnose=diagnose;this.deliver=deliver;this.jevClient=jevClient;this.observeOnly=observeOnly;
  // Live input transcript is the only ASR input; no Realtime API/STT connection.
  this.speechEnv.COORDINATOR_MODE='off';
  this.playbackVAD=new MicrophoneUtterances({silenceMs:1000,onStart:e=>{this.interruptPlayback();this.executor?.speechOnset({...e,session_start_ms:e.start_ms+(this.pcmSessionOffsetMs??0)});},onEnd:e=>{this.inputSpeaking=false;this.executor?.speechEnd(e);},onReject:e=>{if(e.id!=null)this.inputSpeaking=false;this.executor?.rejectAudio(e);}});
 }
 interruptTranscriptInput(){
  // VAD already cleared playback before calling speechOnset. Transcript-only
  // fallback also interrupts, but must not claim an indefinitely active VAD.
  if(this.inputSpeaking)return;
  this.interruptPlayback();this.inputSpeaking=false;
 }
 routeOutput(event){
  // Live has no response ID/completion boundary for matching PCM to text.
  // Do not manufacture sentence segments or gate continuous PCM on an LLM.
  if(event.type==='transcript'&&event.speaker==='ai'&&this.executor){
   this.executor.assistantText=(this.executor.assistantText+event.delta).slice(-4000);
  }
  if(event.type==='audio.output'&&this.executor){
   const now=performance.now();
   if(this.lastTraceAudioAt==null||now-this.lastTraceAudioAt>1000)this.roleDiagnose?.('live.audio_segment_received',{
    live_session_id:this.id,near_turn_id:this.executor.currentTurn??null,correlation:'temporal_only',playback_confirmed:false});
   this.lastTraceAudioAt=now;
  }
  this.deliver(event);
 }
 async create(key){await this.jevClient.probe();return super.create(key);}
 createExecutor(){
  const c=this.runtime.requireCoordinator();this.runtime.dialogue?.dispose();
  const a=new JevLiveDialogue({coordinator:c,client:this.jevClient,observeOnly:this.observeOnly,liveSend:e=>this.send(e),diagnose:this.roleDiagnose,
   canReceiveTranscript:()=>this.state==='connected'&&!this.muted&&this.inputBytes>0,
   onInput:()=>this.interruptTranscriptInput(),
   onInvalidated:reason=>{this.error=reason;void this.close();},onDispose:()=>{if(this.runtime.dialogue===a){this.runtime.dialogue=null;}}});
  this.runtime.dialogue=a;a.start();return a;
 }
 snapshot(){return {...super.snapshot(),backend:this.jevClient.backend??'live_jev_v4',command_transcription:'live_input_transcript',intent_model:this.jevClient.model??MODEL,observe_only:this.observeOnly};}
}

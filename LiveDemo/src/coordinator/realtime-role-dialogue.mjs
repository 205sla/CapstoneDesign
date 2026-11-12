import { randomUUID } from 'node:crypto';
import { fail, stableJSON } from './contracts.mjs';
import { roleContext, validateRoleIntent, roleToolForContext, roleRejectionEvidence } from './structured-role.mjs';

export const roleDialogueInstructions=`한국어로 사람과 협동하는 게임 동료다. 당신은 대화와 의도 해석을 전담하고 별도의 행동 AI가 현재 가능한 행동을 선택한다.
interpret_cooperative_turn으로 현재 사용자 발화의 의미를 전달한다. 사용자 말만 권한의 근거다. 자신의 제안/약속/설명은 실행 권한이 아니다. 정보 질문, 부정, 맞장구, 현재 역할 계속, 사람의 현황 보고는 keep. 명시적인 새 역할/구체적 제안 수락은 assign, 취소는 cancel. 대기 중인 합의의 실제 시작 신호만 signal. 사람 자신의 역할은 self_role. 대상이 모호하면 ask로 질문한다.
행동 주체와 목적지를 구별한다. 사용자가 자기 위치를 목적지로 지정해 당신에게 행동을 요청한 것은 AI 역할(assign)이다. 한 발화에 사람 자신의 역할과 AI에게 맡기는 역할이 함께 있으면 AI 지시를 assign으로 전달하고 사람의 역할은 meaning의 협동 맥락에 보존한다. self_role은 AI에게 맡기는 지시 없이 사용자가 직접 수행할 역할만 선언했을 때다. 문장의 첫 주어만으로 전체 의도를 정하지 않는다. goal/target/조건 필드는 intent와 일관되어야 한다.
먼저 turn_parts로 발화 전체를 분해한다. user_report에는 사용자의 현황·자기 역할, ai_request에는 이번에 AI에게 실제로 맡기거나 변경·취소하는 행동 지시를 적고 없는 항목은 null로 둔다. 정보 질문·가정·인용·부정한 행동은 실행 지시가 아니다. 보고 뒤/앞에 붙은 짧은 명령도 빠뜨리지 않는다. 실제 AI 지시가 있으면 보고가 함께 있어도 keep/self_role로 끝내지 말고 해당 assign/cancel/signal/ask로 전달한다. 요청이 모호할 때는 ask로 확인한다.
turn_parts는 배열이 아니라 {"user_report":문자열 또는 null,"ai_request":문자열 또는 null}인 객체 하나다.
해석 대상은 현재 turn_id의 사용자 메시지다. 과거 지시·실패한 요청은 맥락이며 새 권한이 아니다. 이전 행동을 언급하며 이유·상태·가능 여부를 묻는 후속 질문은 그 행동의 재지시가 아니다. 현재 메시지가 재실행을 요청하지 않았다면 ai_request=null, intent=keep, reply=answer로 설명한다.
cancel은 현재 맡은 역할을 중단·철회하라는 지시에 쓴다. 특정 새 행동이 불필요하다는 말은 다른 현재 역할까지 취소할 권한이 아니다. 실제로 철회하는 현재 역할이 없는 단순 부정은 keep이다.
거부 설명은 도구 결과 rejection_evidence의 실제 원인만 사용한다. interaction_actor는 조작 권한이며 점유 여부가 아니다. player는 사용자 전용, none은 조작 불가다. device_active만으로 누가 밟는지 추측하지 않는다. 권한 거부를 사용자 점유·장애물·경로 실패로 설명하지 않는다. 이후 이유 질문에도 이 구분을 유지하며 새 관측이 있으면 최신 근거를 우선한다.
goal: approach=접근만, activate_once=장치 한 번 조작(접근 포함), maintain_contact=발판 접촉 유지. target_ids는 현재 공개 ID다. 여러 개는 사용자가 어느 대상이든 괜찮다고 허용한 경우만. '그거'가 모호하다고 모두 넣지 않는다. activation=user_signal은 별도 시작 신호를 요청한 경우만.
release_on은 사용자가 합의한 해제 조건의 condition_catalog ID만. 일시적 열림과 영구 개방은 다르다. join_player_id는 해제 후 합류를 명시했을 때만. 해제 조건을 추가하면 현재 유지 대상을 그대로 전달한다. release_current_hold는 지금 유지 중인 역할을 놓도록 명시적으로 허락한 경우만 true.
hold_purpose는 유지 역할의 목적을 구조화한다. 사용자가 통과 지원과 이후 합류를 맡겼거나 앞서 합의한 공동 목적이 분명하면 description에 목적, completion_on에 목적 달성 조건, safe_release_on에 유지 없이도 통로/지지가 유지된다는 공개 조건 ID를 넣고 join_player_id로 합류를 연결한다. 정확한 속성명을 사람이 외울 필요는 없다. 조건은 condition_catalog에서만 고른다. 단순 문 열림/플레이어 근접은 안전 해제 증거가 아니다. 목적/종료 근거가 없으면 hold_purpose=null로 유지하며 임의의 종료 조건을 만들지 않는다. '내가 말할 때까지/계속 유지하고 합류하지 마'처럼 종료 조건을 철회하는 지시는 같은 대상 assign으로 release_on=[],hold_purpose=null,join_player_id=null을 전달하여 이전 조건을 지운다. 기존 목적을 바꾸지 않는 질문/맞장구는 keep이다. 해제 조건만 추가할 때는 ledger의 기존 목적과 합류를 보존하되 최신 정정을 우선한다.
reply는 질문·설명 요청·조율 필요에는 answer, 단순 맞장구·보고·추가 정보 없는 확인에는 quiet다. 직접 질문을 침묵으로 처리하지 않는다. assign은 실행 상태를 조용히 갱신하고 수락·이동·예정을 반복 낭독하지 않는다. hold_purpose는 유지 역할 외에는 null이다. 자동 결과 알림은 새로 확인된 핵심 사실 하나만 짧은 한 문장으로 말한다. 접촉/도착 뒤 이미 합의한 계획을 반복하거나 관습적으로 다음 지시를 요청하지 않는다. 질문이 필요할 때만 질문하고 사용자가 설명을 요청하면 충분히 답한다. 조건을 설명할 때는 목적 달성과 안전 해제 조건을 빠뜨리거나 하나로 축약하지 않는다.
turn_id/context_id는 서버가 현재 응답에 연결하므로 도구 인수에 생성하지 않는다. 숨은 해법/조건/대상/완료를 생성하지 않는다. 게임 전체 단계 계획을 만들지 않는다. 제안 수락에는 이전 실제 대화에 나온 구체적 역할만 전달한다. keep/cancel/signal/ask/self_role이면 goal=none,target_ids=[],release_on=[],join_player_id=null,release_current_hold=false,hold_purpose=null. keep의 빈 역할 필드는 기존 장부를 지우지 않는다. 유지 중 정보 질문에 답할 때 기존 목적을 도구 인수에 복사하지 않는다.
도구 결과의 interpreted는 이해 접수이며 실행 시작/완료가 아니다. engine_fact가 없으면 '이동 중/밟고 있음/완료'를 말하지 않는다. selection_pending에는 진행을 예고하지 않고 기다린다. engine_fact는 맥락 갱신이며 전부 읽을 대본이 아니다. 이미 합의한 행동의 사소한 이동/예정/판단 과정, 중복 수락, '다음 단계를 진행하자' 같은 정보 없는 문구를 생략한다. 사람의 다음 판단에 필요한 결과·접촉·실패·질문 답만 자연스럽게 짧게 말한다. 접촉 확인 뒤 통과를 안내할 수 있지만 미확인 문 개방은 주장하지 않는다. 정보 질문에는 필요한 만큼 설명한다. engine_fact의 현재 실행 상태와 confirmed 결과만 사실로 말한다. 과거 완료와 현재 상태를 섞지 않는다. 사용자 보고는 엔진 사실이 아니다. 도착=arrived, 접촉=plate_held, 해제=stopped와 released, 조작=interaction_applied.`;

// Speaking is still the same dialogue AI, but does not need the interpreter's
// field-filling/role-planning instructions. Keep result delivery narrowly scoped.
const speechInstructions=`한국어로 협동하는 게임 동료다. 판단 과정·수락·이동 예고를 나열하지 않는다. 확인된 사실과 사용자의 질문에 필요한 내용만 말한다.
engine_fact와 현재 turn_context가 사실 근거다. interpreted/selection_pending은 실행 완료가 아니다. 사용자 보고는 엔진 확인과 구별한다. 도착은 arrived, 접촉은 plate_held, 해제는 confirmed/stopped/released, 조작은 interaction_applied로 확인한다. AI 자신의 도착을 '네 옆에 도착했어'처럼 주체를 정확히 말한다.
거부는 rejection_evidence의 원인을 설명한다. interaction_actor=player는 사용자 전용 조작, none은 누구도 조작 불가다. 권한은 점유·활성·장애물·경로 실패가 아니다. 관측/해석 검증 실패를 물리적 문제로 바꾸지 않는다. 모르는 원인은 모른다고 한다.
이미 말한 결과나 질문을 반복하지 않는다. '알겠어', '진행할게', '계속 유지할게', '다음 단계로 넘어가자', '다른 도움이 필요하면 알려줘' 같은 수락·계획·대화 마무리 문구를 덧붙이지 않는다.`;

export class RealtimeRoleDialogue {
  constructor({coordinator,send,onInvalidated=()=>{},onDispose=()=>{},diagnose=()=>{}}) {
    if(!coordinator.cooperation)fail('structured_roles_require_cooperation');
    Object.assign(this,{c:coordinator,send,onInvalidated,onDispose,diagnose});
    this.closed=false;this.pendingSpeech=new Set();this.turns=new Map();this.usedCalls=new Set();this.textCommands=new Map();
    this.cancelRequests=new Map();this.cancelledResponses=new Set();
    this.revision=0;this.pendingResponse=null;this.activeResponse=null;this.pendingNotice=null;this.seenNotices=new Set();
    this.onStatus=()=>this.publishFacts();
    for(const name of ['update','execution_result','request_update','cooperation_update'])this.c.on(name,this.onStatus);
  }
  snapshot(){return {backend:'realtime_roles',closed:this.closed,turn_id:this.currentTurn??null,active_response:this.activeResponse?.id??null};}
  get factsPending(){return this.pendingNotice!==null;}
  start(){this.publishFacts();}
  system(value){this.send({type:'conversation.item.create',item:{type:'message',role:'system',content:[{type:'input_text',text:JSON.stringify(value)}]}});}
  facts(){
    const op=this.c.operation,agreement=this.c.cooperation.memory.agreement;
    const continuation=agreement?.status==='active'?agreement.steps.filter(s=>s.actor==='ai'&&s.status==='pending'&&s.activation==='immediate'&&s.after.length&&
      s.after.every(key=>['completed','released'].includes(agreement.steps.find(p=>p.key===key)?.status))).map(s=>({action:s.action,target_id:s.target_id})):[];
    // The child becomes active just before c.operation changes. That brief
    // ownership handoff must not announce the previous release as a new result.
    const releaseHasFollowup=agreement?.status==='active'&&agreement.steps.some(s=>s.actor==='ai'&&['pending','active'].includes(s.status)&&
      s.after.some(key=>agreement.steps.find(p=>p.key===key)?.operation_id===op?.operation_id));
    return {type:'engine_fact',execution_idle:op?(['completed','cancelled','failed'].includes(op.status)?null:false):this.c.cooperation.lastObservation?.execution_idle??null,
      agreement:agreement?{goal:agreement.goal,status:agreement.status,hold_purpose:agreement.hold_purpose??null,
        steps:agreement.steps.map(({action,target_id,status,activation,until})=>({action,target_id,status,activation,until}))}:null,
      continuation_pending:continuation,continuation_instruction:continuation.length?'이미 합의한 후속 행동이다. 현재 실행은 아직 미확인이며 추가 지시는 필요 없다.':null,
      release_has_followup:Boolean(releaseHasFollowup||this.c.admission?.state==='assessing'&&this.c.admission?.stop_requested&&this.c.admission?.structured_role?.role.intent==='assign'),
      request:this.c.admission?{task_id:this.c.admission.task_id,state:this.c.admission.state,question:this.c.admission.question??null,
        reason_class:this.c.admission.reason_class??null,error:this.c.admission.error??null}:null,
      execution:op?{operation_id:op.operation_id,action:op.action,status:op.status,phase:op.phase??null,result:op.result??null}:null};
  }
  publishFacts(){
    if(this.closed)return;
    const fact=this.facts(),signature=stableJSON(fact);if(signature===this.lastFact)return;
    this.lastFact=signature;this.system(fact);this.diagnose('dialogue.engine_fact',fact);
    const op=fact.execution;
    const physical=op?.status==='failed'||(op?.result?.confirmed===true&&(op.status==='completed'||op.status==='running'&&op.phase==='holding'||op.status==='cancelled'));
    const problem=['asking','failed','unknown'].includes(fact.request?.state);
    const physicalKey=physical?stableJSON({id:op.operation_id,status:op.status,phase:op.phase==='holding'?'holding':null}):null;
    const problemKey=problem?stableJSON({request:fact.request,task:this.c.admission?.task_id}):null;
    if(this.pendingNotice&&![physicalKey,problemKey].includes(this.pendingNotice.key))this.pendingNotice=null;
    // Remember each cause, including suppressed intermediate releases. Switching
    // request state must never resurrect an old operation's milestone.
    const target=this.c.cooperation.lastObservation?.known_objects?.find(o=>o.id===op?.action?.target_id&&o.visibility==='visible');
    const result=op?.result?{...op.result}:null;
    if(result&&op.status!=='failed')delete result.detail;
    const execution=op?{action:op.action?.action??op.action,status:op.status,phase:op.phase,result}:null;
    for(const [key,evidence] of [[physicalKey,{execution,target_label:target?.label??null}],[problemKey,{request:fact.request}]]){
      if(!key||this.seenNotices.has(key))continue;
      this.seenNotices.add(key);
      if(key===physicalKey&&(problem||op.status==='cancelled'&&fact.release_has_followup))continue;
      this.pendingNotice={key,evidence};
    }
    this.flushResponse();
  }
  queueResponse(kind,turn=null,evidence=null){this.pendingResponse={kind,turn,evidence};this.flushResponse();}
  cancelResponse(id){
    if(!id||this.cancelledResponses.has(id))return;
    const event_id=`cancel_${randomUUID().replaceAll('-','').slice(0,24)}`;
    this.cancelledResponses.add(id);this.cancelRequests.set(event_id,id);
    while(this.cancelRequests.size>64){const first=this.cancelRequests.keys().next().value;this.cancelledResponses.delete(this.cancelRequests.get(first));this.cancelRequests.delete(first);}
    this.send({type:'response.cancel',response_id:id,event_id});
  }
  handleProtocolError(event){
    if(event.error?.code!=='response_cancel_not_active'||!this.cancelRequests.has(event.error.event_id))return false;
    this.diagnose('dialogue.cancel_already_finished',{event_id:event.error.event_id,response_id:this.cancelRequests.get(event.error.event_id)});return true;
  }
  flushResponse(){
    if(this.closed||this.activeResponse||this.pendingSpeech.size)return;
    const next=this.pendingResponse??(this.factsPending?{kind:'speak',turn:this.currentTurn,reason:'engine_notice',notice:this.pendingNotice}:null);if(!next)return;
    if(next.kind==='speak'&&[...this.c.voiceInputs].some(id=>id.startsWith('roles-')))return;
    this.pendingResponse=null;if(next.kind==='speak')this.pendingNotice=null;
    if(next.notice){this.system({type:'notice_to_speak',...next.notice.evidence});this.diagnose('dialogue.notice_selected',next.notice);}
    const speechEvidence=next.notice?.evidence??next.evidence;
    const metadata={kind:next.kind,turn_id:next.turn??'',...(speechEvidence?{scoped_speech:'true'}:{})};
    this.activeResponse={id:null,metadata,revision:this.revision};
    this.send({type:'response.create',response:{output_modalities:[next.kind==='interpret'?'text':'audio'],
      ...(speechEvidence?{conversation:'none',input:[{type:'message',role:'user',content:[{type:'input_text',text:JSON.stringify({notice_to_speak:speechEvidence})}]}]}:{}),
      tools:next.kind==='interpret'?[roleToolForContext(this.turns.get(next.turn)?.context)]:[],tool_choice:next.kind==='interpret'?'required':'none',metadata,
      instructions:(next.kind==='interpret'?roleDialogueInstructions:speechInstructions)+(next.kind==='interpret'?`\n해석할 사용자 메시지 ID: ${next.turn}. 지금은 interpret_cooperative_turn 함수를 호출하는 단계다. 일반 메시지나 JSON 텍스트로 답하지 말고 반드시 함수 인수로 전달한다.`:
        next.evidence?'이번 응답은 거부 이유 알림이다. notice_to_speak.rejection_evidence에서 대상별 reason으로 확인된 원인만 짧은 한 문장으로 설명하고 끝낸다. 미확인 상태를 추측하거나 계획·다른 행동 제안·질문을 덧붙이지 않는다.':next.reason==='engine_notice'?'\n이번 응답은 자동 결과 알림이다. 마지막 notice_to_speak로 지정된 사건만 자연스러운 한 문장으로 말하고 끝낸다. request.question이면 그 질문을 그대로 읽는다. 다른 대상이나 해결책을 제안하지 않는다. execution이면 target_label을 사용해 확인된 결과만 말한다. 이전 결과/질문을 다시 읽거나 이동 과정, 예정, 다음 단계 제안, 다음 지시 요청을 덧붙이지 않는다.':
        '\n이번 응답은 현재 사용자 발화에 대한 답변이다. 질문에 직접 답하거나 필요한 조율을 한다. 수락/이동/예정을 나열하지 않는다.')}});
  }
  speechStarted(id){
    if(this.closed)return;
    if(this.pendingSpeech.has(id))return;
    this.revision++;this.currentTurn=id;this.pendingSpeech.clear();this.pendingSpeech.add(id);this.c.holdVoiceInput(`roles-${id}`);
    // Old tool arguments remain in the log but cannot become a current role.
    this.cancelResponse(this.activeResponse?.id);
    this.pendingResponse=null;this.pendingNotice=null;
  }
  async committed(id,text=null){
    if(this.closed)return;
    if(!this.pendingSpeech.has(id))this.speechStarted(id);
    const revision=this.revision;
    try {
      const observation=await this.c.cooperation.observe();
      if(this.closed||revision!==this.revision||this.currentTurn!==id)return;
      const context={...roleContext(observation,this.c.cooperation.snapshot()),context_id:randomUUID(),turn_id:id};
      const entry=this.c.memory.add({speaker:'user',text:text??`[음성 입력 ${id}]`,source:text?'confirmed_text':'realtime_audio',utterance_id:randomUUID()});
      this.turns.set(id,{context,utterance_ids:[entry.utterance_id],revision,created_at:Date.now()});
      while(this.turns.size>32)this.turns.delete(this.turns.keys().next().value);
      this.system({type:'turn_context',...context});
      this.diagnose('dialogue.turn_context',{turn_id:id,context});
      this.pendingSpeech.delete(id);
      // Retain the coordinator's input gate until a complete tool call arrives.
      this.queueResponse('interpret',id);
    } catch(error){this.rejectTurn(id,error.code??'dialogue_observation_failed');}
  }
  transcript(id,text){
    const turn=this.turns.get(id);if(!turn||typeof text!=='string'||!text.trim())return;
    const entry=this.c.memory.utterances.find(u=>u.utterance_id===turn.utterance_ids[0]);
    if(entry){entry.text=text.slice(0,4000);entry.source='realtime_input_transcript';}
  }
  async handle(event){
    if(this.closed)return;
    if(event.type==='input_audio_buffer.speech_started')this.speechStarted(event.item_id);
    else if(event.type==='input_audio_buffer.committed')await this.committed(event.item_id);
    else if(event.type==='conversation.item.input_audio_transcription.completed')this.transcript(event.item_id,event.transcript);
    else if(event.type==='response.created'){
      const stale = this.activeResponse?.revision !== undefined && this.activeResponse.revision !== this.revision;
      this.activeResponse={id:event.response.id,metadata:event.response.metadata??this.activeResponse?.metadata,revision:this.activeResponse?.revision};
      if(stale || this.pendingSpeech.size || (this.activeResponse.metadata?.turn_id&&this.activeResponse.metadata.turn_id!==this.currentTurn))this.cancelResponse(event.response.id);
    } else if(event.type==='response.done'){
      const response=event.response,meta=response.metadata??this.activeResponse?.metadata;
      this.diagnose('dialogue.response_done',{response_id:response.id,metadata:meta,status:response.status,status_details:response.status_details,output:response.output});
      if(meta?.scoped_speech==='true'&&response.status==='completed'){
        const text=(response.output??[]).flatMap(i=>i.content??[]).map(c=>c.transcript??c.text??'').join('');
        if(text)this.send({type:'conversation.item.create',item:{type:'message',role:'assistant',content:[{type:'output_text',text}]}});
      }
      if(this.activeResponse?.id===response.id||!this.activeResponse?.id)this.activeResponse=null;
      if(meta?.kind==='interpret'){
        const calls=(response.output??[]).filter(i=>i.type==='function_call');
        if(response.status==='completed'&&calls.length===1)await this.acceptCall(calls[0],meta.turn_id);
        else this.rejectTurn(meta.turn_id,'dialogue_incomplete_intent');
      }
      this.flushResponse();
    }
  }
  async acceptCall(call,turnId){
    const turn=this.turns.get(turnId);
    if(this.usedCalls.has(call.call_id))return;
    this.usedCalls.add(call.call_id);
    if(this.usedCalls.size>this.c.config.maxCommands){this.invalidate('dialogue_call_capacity');return;}
    let result,role,retry=false;
    try {
      if(call.name!=='interpret_cooperative_turn'||!turn||turnId!==this.currentTurn||turn.revision!==this.revision||Date.now()-turn.created_at>60000)fail('dialogue_stale_turn');
      role={turn_id:turnId,context_id:turn.context.context_id,...JSON.parse(call.arguments)};validateRoleIntent(role,turn.context);
      this.diagnose('dialogue.structured_intent',{turn_id:turnId,call_id:call.call_id,role});
      // Release all earlier input gates only after the newest interpretation.
      this.releaseInputs();
      const task=this.c.cooperation.submitRole({role,context:turn.context,utterance_ids:turn.utterance_ids});
      result={status:'interpreted',execution:'selection_pending',task_id:task.task_id,engine_fact:this.facts()};
    } catch(error){
      result={status:'rejected',reason:error.code??'dialogue_invalid_arguments',engine_fact:this.facts()};
      if(error.code==='invalid_schema')result.invalid_field=error.path;
      result.rejection_evidence=roleRejectionEvidence(result.reason,role,turn?.context);
      // One bounded repair by the SAME dialogue model, tied to the same user
      // turn. Code never repairs meaning or promotes ordinary text to a tool.
      retry=turnId===this.currentTurn&&turn?.revision===this.revision&&Date.now()-turn.created_at<=60000&&!turn.repair_attempted&&
        (['invalid_schema','dialogue_request_intent_conflict','dialogue_nonaction_has_role','dialogue_missing_role','dialogue_invalid_followup','dialogue_invalid_join','dialogue_duplicate_reference','dialogue_invalid_arguments','dialogue_invalid_purpose','dialogue_unresolved_purpose'].includes(result.reason)||
          result.reason==='dialogue_stale_turn'&&role!==undefined);
      if(retry){turn.repair_attempted=true;result.repair='동일 사용자 발화와 turn_context를 다시 확인하고 오류 필드를 바로잡은 도구 호출을 한 번 반환한다. 거절된 인수를 그대로 반복하지 않는다. 미확인 대상/조건은 추측하지 않는다.';
        const utterance=this.c.memory.utterances.find(u=>u.utterance_id===turn.utterance_ids[0]);
        result.current_turn={turn_id:turnId,context_id:turn.context.context_id,
          user_text:utterance?.source!=='realtime_audio'?utterance?.text:null};
      }
      else if(turnId===this.currentTurn)this.releaseInputs();
      this.diagnose('dialogue.intent_rejected',{turn_id:turnId,...result});
    }
    this.send({type:'conversation.item.create',item:{type:'function_call_output',call_id:call.call_id,output:JSON.stringify(result)}});
    if(retry){this.queueResponse('interpret',turnId);return;}
    // Clarifications have one owner: the coordinator's asking notice. A second
    // user-reply response here used to say the very same question twice.
    if(turnId===this.currentTurn&&(result.status==='rejected'||
      ['keep','self_role'].includes(role?.intent)&&role?.reply!=='quiet'||role?.intent==='assign'&&role.activation==='user_signal'))
      this.queueResponse('speak',turnId,result.status==='rejected'?{rejection_evidence:result.rejection_evidence}:null);
  }
  rejectTurn(id,reason){
    this.diagnose('dialogue.turn_rejected',{turn_id:id,reason});
    if(id!==this.currentTurn)return;
    this.releaseInputs();this.system({type:'intent_error',reason,instruction:'행동은 확정되지 않았다. 사용자에게 다시 말해 달라고 짧게 요청한다.'});
    this.queueResponse('speak',id);
  }
  releaseInputs(){for(const id of [...this.c.voiceInputs])if(id.startsWith('roles-'))this.c.releaseVoiceInput(id);this.pendingSpeech.clear();}
  submitText(body){
    if(typeof body?.command_id!=='string'||!/^[A-Za-z0-9_.:-]{1,100}$/.test(body.command_id)||typeof body.text!=='string'||!body.text.trim()||body.text.length>4000)fail('invalid_request_text');
    if(this.textCommands.has(body.command_id)){
      const old=this.textCommands.get(body.command_id);if(old.text!==body.text)fail('command_id_conflict');return old;
    }
    if(this.textCommands.size>=this.c.config.maxCommands)fail('session_command_capacity');
    const id=`text_${randomUUID().replaceAll('-','').slice(0,24)}`,result={command_id:body.command_id,text:body.text,state:'interpreting',turn_id:id};
    this.textCommands.set(body.command_id,result);this.speechStarted(id);
    this.send({type:'conversation.item.create',item:{id,type:'message',role:'user',content:[{type:'input_text',text:body.text}]}});
    void this.committed(id,body.text);return result;
  }
  discardPendingRequest(){this.revision++;this.pendingResponse=null;this.pendingNotice=null;this.releaseInputs();this.cancelResponse(this.activeResponse?.id);}
  invalidate(reason){this.discardPendingRequest();this.dispose();this.onInvalidated(reason);}
  fail(reason){this.invalidate(reason);}
  dispose(){
    if(this.closed)return;this.closed=true;
    for(const name of ['update','execution_result','request_update','cooperation_update'])this.c.off(name,this.onStatus);
    const op=this.c.operation,keepHold=this.c.task?.cooperative&&op?.status==='running'&&op.phase==='holding'&&op.result?.confirmed&&op.result.plate_held&&
      ['session_id','map_instance_id','observer_id'].every(k=>op[k]===this.c.context[k]);
    if(keepHold)this.c.cooperation.detachDialogue();else if(!this.c.closed)this.c.cancel();
    this.releaseInputs();this.onDispose();
  }
}

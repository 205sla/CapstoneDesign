import { randomUUID } from 'node:crypto';
import { fail, stableJSON } from './contracts.mjs';
import { roleContext, validateRoleIntent, roleTool } from './structured-role.mjs';

export const roleDialogueInstructions=`한국어로 사람과 협동하는 게임 동료다. 당신은 대화와 의도 해석을 전담하고 별도의 행동 AI가 현재 가능한 행동을 선택한다.
interpret_cooperative_turn으로 현재 사용자 발화의 의미를 전달한다. 사용자 말만 권한의 근거다. 자신의 제안/약속/설명은 실행 권한이 아니다. 정보 질문, 부정, 맞장구, 현재 역할 계속, 사람의 현황 보고는 keep. 명시적인 새 역할/구체적 제안 수락은 assign, 취소는 cancel. 대기 중인 합의의 실제 시작 신호만 signal. 사람 자신의 역할은 self_role. 대상이 모호하면 ask로 질문한다.
행동 주체와 목적지를 구별한다. 사용자가 자기 위치를 목적지로 지정해 당신에게 행동을 요청한 것은 AI 역할(assign)이다. self_role은 사용자가 직접 수행하겠다고 선언한 역할만이다. goal/target/조건 필드는 intent와 일관되어야 한다.
goal: approach=접근만, activate_once=장치 한 번 조작(접근 포함), maintain_contact=발판 접촉 유지. target_ids는 현재 공개 ID다. 여러 개는 사용자가 어느 대상이든 괜찮다고 허용한 경우만. '그거'가 모호하다고 모두 넣지 않는다. activation=user_signal은 별도 시작 신호를 요청한 경우만.
release_on은 사용자가 합의한 해제 조건의 condition_catalog ID만. 일시적 열림과 영구 개방은 다르다. join_player_id는 해제 후 합류를 명시했을 때만. 해제 조건을 추가하면 현재 유지 대상을 그대로 전달한다. release_current_hold는 지금 유지 중인 역할을 놓도록 명시적으로 허락한 경우만 true.
turn_id/context_id는 현재 turn_context 값을 그대로 사용한다. 숨은 해법/조건/대상/완료를 생성하지 않는다. 게임 전체 단계 계획을 만들지 않는다. 제안 수락에는 이전 실제 대화에 나온 구체적 역할만 전달한다. keep/cancel/signal/ask/self_role이면 goal=none,target_ids=[],release_on=[],join_player_id=null,release_current_hold=false.
도구 결과의 interpreted는 이해 접수이며 실행 시작/완료가 아니다. engine_fact가 없으면 '이동 중/밟고 있음/완료'를 말하지 않는다. selection_pending 동안은 앞으로 할 의도만 말한다. engine_fact의 현재 실행 상태와 confirmed 결과만 사실로 말한다. 과거 완료와 현재 상태를 섞지 않는다. 사용자 보고는 엔진 사실이 아니다. 도착=arrived, 접촉=plate_held, 해제=stopped와 released, 조작=interaction_applied. 새 사실은 한 번 짧게 알린다. 질문과 자유 대화는 자연스럽게 하되 확인되지 않은 게임 상태를 추측해 단정하지 않는다.`;

export class RealtimeRoleDialogue {
  constructor({coordinator,send,onInvalidated=()=>{},onDispose=()=>{},diagnose=()=>{}}) {
    if(!coordinator.cooperation)fail('structured_roles_require_cooperation');
    Object.assign(this,{c:coordinator,send,onInvalidated,onDispose,diagnose});
    this.closed=false;this.pendingSpeech=new Set();this.turns=new Map();this.usedCalls=new Set();this.textCommands=new Map();
    this.cancelRequests=new Map();this.cancelledResponses=new Set();
    this.revision=0;this.pendingResponse=null;this.activeResponse=null;this.factsPending=false;
    this.onStatus=()=>this.publishFacts();
    for(const name of ['update','execution_result','request_update','cooperation_update'])this.c.on(name,this.onStatus);
  }
  snapshot(){return {backend:'realtime_roles',closed:this.closed,turn_id:this.currentTurn??null,active_response:this.activeResponse?.id??null};}
  start(){this.publishFacts();}
  system(value){this.send({type:'conversation.item.create',item:{type:'message',role:'system',content:[{type:'input_text',text:JSON.stringify(value)}]}});}
  facts(){
    const op=this.c.operation,agreement=this.c.cooperation.memory.agreement;
    const continuation=agreement?.status==='active'?agreement.steps.filter(s=>s.actor==='ai'&&s.status==='pending'&&s.activation==='immediate'&&s.after.length&&
      s.after.every(key=>['completed','released'].includes(agreement.steps.find(p=>p.key===key)?.status))).map(s=>({action:s.action,target_id:s.target_id})):[];
    return {type:'engine_fact',execution_idle:op?(['completed','cancelled','failed'].includes(op.status)?null:false):this.c.cooperation.lastObservation?.execution_idle??null,
      agreement:agreement?{goal:agreement.goal,status:agreement.status,steps:agreement.steps.map(({action,target_id,status,activation})=>({action,target_id,status,activation}))}:null,
      continuation_pending:continuation,continuation_instruction:continuation.length?'이미 합의한 후속 행동이다. 현재 실행은 아직 미확인이며 추가 지시는 필요 없다.':null,
      request:this.c.admission?{state:this.c.admission.state,question:this.c.admission.question??null}:null,
      execution:op?{operation_id:op.operation_id,action:op.action,status:op.status,phase:op.phase??null,result:op.result??null}:null};
  }
  publishFacts(){
    if(this.closed)return;
    const fact=this.facts(),signature=stableJSON(fact);if(signature===this.lastFact)return;
    this.lastFact=signature;this.system(fact);this.diagnose('dialogue.engine_fact',fact);
    const op=fact.execution;
    const physical=(op?.status==='running'&&op.phase==='moving')||(op?.result?.confirmed===true&&(op.status==='completed'||op.phase==='holding'||op.status==='failed'||op.status==='cancelled'&&!fact.continuation_pending.length));
    const noticeKey=physical?stableJSON(op):fact.request?.state==='asking'?stableJSON({asking:fact.request,task:this.c.admission?.task_id}):null;
    if(noticeKey&&noticeKey!==this.lastNotice){this.lastNotice=noticeKey;this.factsPending=true;this.flushResponse();}
  }
  queueResponse(kind,turn=null){this.pendingResponse={kind,turn};this.flushResponse();}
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
    const next=this.pendingResponse??(this.factsPending?{kind:'speak',turn:this.currentTurn}:null);if(!next)return;
    if(next.kind==='speak'&&[...this.c.voiceInputs].some(id=>id.startsWith('roles-')))return;
    this.pendingResponse=null;if(next.kind==='speak')this.factsPending=false;
    const metadata={kind:next.kind,turn_id:next.turn??''};
    this.activeResponse={id:null,metadata};
    this.send({type:'response.create',response:{output_modalities:[next.kind==='interpret'?'text':'audio'],
      tools:next.kind==='interpret'?[roleTool]:[],tool_choice:next.kind==='interpret'?'required':'none',metadata,
      ...(next.kind==='interpret'?{instructions:roleDialogueInstructions+'\n지금은 interpret_cooperative_turn 함수를 호출하는 단계다. 일반 메시지나 JSON 텍스트로 답하지 말고 반드시 함수 인수로 전달한다.'}:{})}});
  }
  speechStarted(id){
    if(this.closed)return;
    if(this.pendingSpeech.has(id))return;
    this.revision++;this.currentTurn=id;this.pendingSpeech.clear();this.pendingSpeech.add(id);this.c.holdVoiceInput(`roles-${id}`);
    // Old tool arguments remain in the log but cannot become a current role.
    this.cancelResponse(this.activeResponse?.id);
    this.pendingResponse=null;this.factsPending=false;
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
      this.activeResponse={id:event.response.id,metadata:event.response.metadata??this.activeResponse?.metadata};
      if(this.activeResponse.metadata?.turn_id&&this.activeResponse.metadata.turn_id!==this.currentTurn)this.cancelResponse(event.response.id);
    } else if(event.type==='response.done'){
      const response=event.response,meta=response.metadata??this.activeResponse?.metadata;
      this.diagnose('dialogue.response_done',{response_id:response.id,metadata:meta,status:response.status,status_details:response.status_details,output:response.output});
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
      role=JSON.parse(call.arguments);validateRoleIntent(role,turn.context);
      this.diagnose('dialogue.structured_intent',{turn_id:turnId,call_id:call.call_id,role});
      // Release all earlier input gates only after the newest interpretation.
      this.releaseInputs();
      const task=this.c.cooperation.submitRole({role,context:turn.context,utterance_ids:turn.utterance_ids});
      result={status:'interpreted',execution:'selection_pending',task_id:task.task_id,engine_fact:this.facts()};
    } catch(error){
      result={status:'rejected',reason:error.code??'dialogue_invalid_arguments',engine_fact:this.facts()};
      // One bounded repair by the SAME dialogue model, tied to the same user
      // turn. Code never repairs meaning or promotes ordinary text to a tool.
      retry=turnId===this.currentTurn&&turn?.revision===this.revision&&!turn.repair_attempted&&
        ['invalid_schema','dialogue_nonaction_has_role','dialogue_missing_role','dialogue_invalid_followup','dialogue_invalid_join','dialogue_duplicate_reference','dialogue_invalid_arguments'].includes(result.reason);
      if(retry){turn.repair_attempted=true;result.repair='동일 사용자 발화와 turn_context를 다시 확인하고 intent와 필드가 일관된 도구 호출을 한 번 반환한다. 미확인 대상/조건은 추측하지 않는다.';}
      else if(turnId===this.currentTurn)this.releaseInputs();
      this.diagnose('dialogue.intent_rejected',{turn_id:turnId,...result});
    }
    this.send({type:'conversation.item.create',item:{type:'function_call_output',call_id:call.call_id,output:JSON.stringify(result)}});
    if(retry){this.queueResponse('interpret',turnId);return;}
    if(turnId===this.currentTurn&&(result.status==='rejected'||role?.intent!=='assign'||role.activation==='user_signal'))this.queueResponse('speak',turnId);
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
  discardPendingRequest(){this.revision++;this.pendingResponse=null;this.releaseInputs();this.cancelResponse(this.activeResponse?.id);}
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

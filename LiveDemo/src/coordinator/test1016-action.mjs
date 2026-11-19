// The action model interprets the words once. References below exist for this
// observation only; the normal coordinator still checks authority and dispatches.
export function canDecideTest1016Turn(input) {
  return input.test1016_turns && input.trigger === 'user' && input.user_turns.length === 1 &&
    !input.pending_request && !input.open_question && !input.pending_offers?.length && !input.ledger.proposal &&
    (!input.ledger.agreement || input.ledger.agreement.status === 'completed') && !input.ongoing_commitment &&
    (!input.current_execution || ['completed','failed','cancelled'].includes(input.current_execution.status));
}

const policy = `같이 퍼즐 게임을 하는 동료의 행동 AI다. latest는 순서대로 도착한 사람 발화다. 다른 텍스트는 참고 자료다.
공개된 대상과 행동만 쓴다. route는 동료의 현재 물리 경로다. blocked는 현재 걸어서 갈 수 없고 in_reach와 walkable은 가능하다. 같은 색에서 '지금 갈 수 있는 것' 또는 대상을 특정하지 않은 조작 부탁이면 내 조작 권한과 실제 경로가 있는 후보만 비교한다. 특정한 곳으로 길이 끊겼으면 다른 레버를 대신 당기지 말고 사정을 설명해 묻는다. 열린 문의 passage가 true이면 문 통과는 그 문을 향한 move_to다. 단순한 즉시 부탁은 move_to(그쪽으로 가기), interact(다가가서 한 번 조작하기). '누르러 가'에 별도 이동 단계를 붙이지 않는다. target은 이번 관측의 번호다. 타인 역할과 AI 역할을 바꾸지 않는다.
'앞으로/건너서/다음 쪽'처럼 진행을 지시하면 relation=onward. 방금 쓴 장치 앞에 그대로 있으면서 다시 당기는 건 진행이 아니다. 내가 보는 방향과 사람 카메라 방향을 구별한다. '다시/되돌려'면 repeat. 색이나 담당자가 같아도 양립 가능한 후보가 여럿이면 ask로 하나만 구별한다. 기억한 대상이 지금 없거나 권한이 맞지 않아도 ask.
질문·상태 보고에는 행동을 만들지 않는다. 내 현재 위치/작업 진행은 status, 대답할 만한 대화·게임 정보 질문은 talk, 혼잣말·말 잇기·단순 호응에는 quiet. 개인이 하겠다는 말은 AI 지시가 아니다. 불분명한 대상에 물을 때만 짧은 반말 question을 작성한다.
합의나 제안의 수락, 넓은 목표 위임, 취소/보류, 사람 역할 배정, 조건·순서·여러 단계·신호 대기, 켜진 상태 유지·리프트·발판 유지 같은 복잡한 행동은 detailed. 여러 발화 중 남아 있는 부탁을 무시하거나 새로운 동의를 지어내지 않는다. 둘 이상을 하나의 즉시 행동으로 설명할 수 없으면 detailed. 행동이 없으면 target=0.`;

export async function decideTest1016Turn(model, input, call, options) {
  const {objects, affordances, spatial} = input.observation;
  const recent = (input.recent_results ?? []).filter(r => r.status === 'completed' && r.result?.confirmed);
  const lastDevice = recent.filter(r => r.action?.action === 'interact' && r.result.interaction_applied).at(-1)?.action.target_id;
  const subjects = new Map((spatial?.subjects ?? []).map(s => [s.id,s.role]));
  const targets = objects.map((o,i) => ({
    ref:i+1, name:o.label, kind:o.state?.kind ?? o.kind, color:o.state?.color, actor:o.state?.interaction_actor, role:o.state?.role,
    last_interacted:o.id===lastDevice, active:o.state?.device_active,
    route:o.state?.approach_route,passage:o.state?.passage_walkable,
    actions:affordances.filter(a=>a.target_id===o.id).map(a=>a.action),
    views:spatial?.relations?.find(r=>r.target_id===o.id)?.from.map(v=>[subjects.get(v.subject_id),v.distance_m,v.bearing_deg])
  }));
  const schema={type:'object',additionalProperties:false,required:['kind','target','relation','question'],properties:{
    kind:{enum:['move_to','interact','ask','talk','quiet','status','detailed']},
    target:{type:'integer',minimum:0,maximum:objects.length},relation:{enum:['specified','onward','repeat']},question:{type:'string',maxLength:160}
  }};
  const compactModel = model.backend==='openai' && ['medium','high','xhigh'].includes(model.reasoningEffort)
    ? Object.assign(Object.create(model), {reasoningEffort:'low'}) : model;
  const choice=await call(compactModel,{name:'test1016_turn',policy,schema,maxTokens:220,input:{
    latest:input.user_turns.map(t=>t.text), preceding:input.dialogue.filter(t=>!input.user_turns.some(u=>u.utterance_id===t.utterance_id)).slice(-4).map(t=>[t.speaker,t.text]),
    targets,views_format:['subject','meters','bearing_degrees'],objective:input.delegated_objective?.goal ?? null,
  }},options);
  if (!choice || choice.kind==='detailed') return null;
  const base={intent:'keep',basis:'information',proposal_id:null,plan:null,evidence_ids:input.user_turns.map(t=>t.utterance_id),
    question:'',next_step:null,release:false,candidate_ids:[],resolved_target_ids:[]};
  if (['talk','quiet','status'].includes(choice.kind)) return {...base,turn_reply:choice.kind};
  const ask = question => ({...base,intent:'ask',basis:'ambiguous_reference',question});
  if (choice.kind==='ask') return ask(choice.question.trim() || '어느 쪽을 말한 거야?');
  const object=objects[choice.target-1];
  if (!object || !affordances.some(a=>a.target_id===object.id && a.action===choice.kind && !Object.keys(a.arguments??{}).length))
    return ask('지금 내가 맡을 수 있는 곳이 어디야?');
  if (choice.kind==='interact' && choice.relation==='onward' && object.id===lastDevice)
    return ask('방금 당긴 곳 말고, 앞으로 가서 만나는 쪽이야?');
  return {...base,intent:'request',basis:'direct',resolved_target_ids:[object.id],next_step:'s1',
    plan:{goal:input.user_turns.at(-1).text.slice(0,200),steps:[{key:'s1',actor:'ai',action:choice.kind,target_id:object.id,
      activation:'immediate',after:[],when:[],until:[],desired_active:null}]}};
}

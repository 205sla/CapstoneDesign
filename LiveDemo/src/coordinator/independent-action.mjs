import {scopeOf} from './cooperative-memory.mjs';
import {structuredModelCall} from './cooperative-model.mjs';

// Publish actual one-step work. Riding or changing an already active device
// can move the partner or remove their route and stays in coordinated play.
export function independentOptions(o,roles) {
  const visible=new Map(o.known_objects.filter(x=>x.visibility==='visible').map(x=>[x.id,x]));
  const reserved=new Set(roles?.steps?.filter(s=>s.actor==='player').map(s=>s.target_id));
  const options=[];
  const operable=new Set(o.available_actions.filter(a=>a.action==='interact').map(a=>a.target_id));
  for(const a of o.available_actions) {
    const obj=visible.get(a.target_id), s=obj?.state;
    if(!s || reserved.has(obj.id) || s.approach_route==='blocked')continue;
    const lever=s.kind==='lever' && ['ai','both','either'].includes(s.interaction_actor) && s.device_active===false;
    if(a.action==='interact' && lever || a.action==='move_to' && s.approach_route==='walkable' &&
        ((lever && !operable.has(obj.id)) || s.kind==='platform' && s.movement_goal==='stand_on_platform' && s.ai_aboard===false ||
          s.kind==='waypoint')) options.push({action:a.action,target_id:obj.id});
  }
  return options.sort((a,b)=>a.target_id.localeCompare(b.target_id)||a.action.localeCompare(b.action));
}

// This is the public evidence the action selector gets for each option. Carry
// the selected entry to speech, so a later speaker need not guess why it acted.
export function actionReasons(observation,step,patterns=[],opened=false) {
  const state=observation.known_objects.find(x=>x.visibility==='visible' && x.id===step.target_id)?.state;
  if(!state)return [];
  const reasons=opened?['이제 저쪽까지 길이 이어졌네.']:[];
  if(state.kind==='lever'){
    const effects=patterns.filter(p=>p.kind==='lever' && p.color===state.color && p.example_ids?.length).map(p=>p.effect);
    const past={
      'bridge.bEffectActive=true':'아까 이 색 레버를 당기니까 다리가 생겼잖아.',
      'bridge.bEffectActive=false':'아까 이 색 레버를 당기니까 다리가 사라졌어.',
      'door.bDoorOpen=true':'아까 이 색 레버를 쓰니까 문이 열렸어.',
      'door.bDoorOpen=false':'아까 이 색 레버를 쓰니까 문이 닫혔어.',
      'platform.bMoving=true':'아까 이 색 레버를 당기니까 발판이 움직였어.',
      'platform.bMoving=false':'아까 이 색 레버를 당기니까 발판이 멈췄어.',
      'hazard.bHazardRunning=false':'아까 이 색 레버로 위험물이 멈췄잖아.',
      'hazard.bHazardRunning=true':'아까 이 색 레버를 쓰니까 위험물이 움직였어.'
    };
    for(const effect of new Set(effects))if(past[effect])reasons.push(past[effect]);
    reasons.push(state.interaction_actor==='ai'?'이건 내 쪽에서만 당길 수 있어.':'여기선 내가 갈 수 있어.');
  }
  else if(state.kind==='platform')reasons.push('지금 여기서 발판에 올라갈 수 있어.');
  else if(state.approach_route==='walkable')reasons.push('저쪽으로 길이 이어져 있어.');
  return reasons;
}

// Changes in task state wake the planner. Camera jitter and new observation
// revision numbers alone must not trigger more model calls.
export function independentSceneKey(o,options) {
  const state=o.known_objects.filter(x=>x.visibility==='visible' && x.state?.kind).map(({id,state:s={},view_context:v})=>
    [id,s.device_active,s.approach_route,s.ai_aboard,s.player_aboard,s['property.bMoving'],
      s['property.bEffectActive'],s['property.bDoorOpen'],s['property.bHazardRunning'],
      s.kind==='lever' && s.device_active===false && s.interaction_actor==='player' &&
        Number.isFinite(v?.player_distance_m) && v.player_distance_m<=3])
    .sort((a,b)=>a[0].localeCompare(b[0]));
  return JSON.stringify([scopeOf(o),options,state]);
}

// Partner occupancy, moving machinery and actual device changes can invalidate
// a solo choice. The path to a walking player is not the path to the chosen lever.
export function independentWorldState(o) {
  return JSON.stringify(o.known_objects.filter(x=>x.visibility==='visible' &&
    ['lever','platform','hazard','bridge','door'].includes(x.state?.kind)).map(({id,state:s})=>
    [id,s.device_active,s.ai_aboard,s.player_aboard,s['property.bMoving'],s['property.bEffectActive'],
      s['property.bDoorOpen'],s['property.bHazardRunning']]).sort((a,b)=>a[0].localeCompare(b[0])));
}

export async function chooseIndependentAction(model,input,options) {
  const values=['wait','coordinate',...input.options.map((_,i)=>String(i))];
  if(input.joint_exit)values.push('exit_sequence');
  const partners=input.cooperation?.player??[];
  const properties={choice:{type:'string',enum:values}};
  if(input.option_reasons?.some(r=>r.length>1))properties.reason_index={type:'integer',minimum:0,maximum:Math.max(...input.option_reasons.map(r=>r.length))-1};
  if(partners.length)properties.after_player={enum:[null,...partners]};
  const later=input.blocked_own_targets??[];
  if(later.length)properties.when_reachable={enum:[null,...later]};
  const stepModel=model.backend==='openai' && ['medium','high','xhigh'].includes(model.reasoningEffort)
    ? Object.assign(Object.create(model),{reasoningEffort:'low'}) : model;
  const result=await structuredModelCall(stepModel,{name:'independent_coop_action',maxTokens:128,
    schema:{type:'object',additionalProperties:false,required:Object.keys(properties),properties},
    policy:'너는 협동 퍼즐의 행동 AI다. 누가 시키기를 기다리지 말고 공동 목표에 도움이 되는 네 다음 행동 하나를 options의 번호로 선택한다. 자기 레버 조작에는 접근도 포함된다. 과거 실제 결과와 현재 위치, 상대가 이미 맡았거나 하고 있는 일을 고려한다. 역할이 분명하면 사전 허락은 필요 없다. 사람의 최근 대기·취소·조건·거절을 존중한다. 상대가 탈 발판을 출발시키거나 상대의 발밑 길을 바꾸는 등 준비가 필요한 조작은 먼저 조율한다. 상대의 도움·타이밍이나 정보가 꼭 필요하면 coordinate, 할 일이 없거나 기다리기로 했으면 wait. 단순히 시간이 지났다는 이유로 움직이거나 방금 끝낸 행동을 되풀이하지 마. 숨은 연결을 단정하지 않는다. '+
      'spoken_plan이 있으면 상대가 이미 듣고 있는 제안이다. 그 순서와 일치하는 지금 가능한 내 단계만 고른다. 현재 상대 차례거나 조율이 필요하면 coordinate, 제안을 실행할 수 없으면 wait. 순서를 맞출 근거가 있고 내 조작이 먼저라면 interact를 고르고 이어서 상대에게 부탁할 레버를 after_player에 고른다. 혼자 할 일이나 순서가 불명확하면 null. '+
      'blocked_own_targets 중 길이 열리면 이어서 내가 맡을 레버가 분명하면 when_reachable로 지정한다. 실제로 길이 열려야 실행한다. 상대의 준비가 더 필요하거나 다음 역할이 불명확하면 null. after_player와 함께 쓰지 않는다.',
    input:{...input,...(properties.reason_index?{reason_guidance:'지금 그 행동을 하는 이유로 상대에게 전할 관측 하나를 option_reasons[choice]에서 고른다. 그 목록 안의 0부터 시작하는 번호가 reason_index다. 행동이 없으면 0.'}:{}), ...(input.joint_exit?{exit_guidance:'목표는 두 사람 모두 출구 도착이다. 제시된 교환·동료의 출구 이동·플레이어의 발판 복귀 순서가 현재 배치에 맞으면 exit_sequence로 먼저 제안한다. 두 사람의 자리만 바꾸고 끝내지 않는다. 명시적 보류나 더 최근 정정이 있으면 wait.'}:{}),
      ...(input.newly_available_work?.length?{route_guidance:'지금 열린 후보와 맡은 역할이 맞으면 바로 그 일을 고른다. 사람이 먼저 할 구체적 이유가 있을 때만 조율한다. 정보 전달이나 음성 재촉 자체는 기다리라는 뜻이 아니다.'}:{})}},options);
  if (!result)return null;
  if (!values.includes(result.choice))throw new Error('invalid_independent_choice');
  // Coordination and waiting grant no device authority, including optional future steps.
  if(result.choice==='wait' || result.choice==='coordinate' || result.choice==='exit_sequence')return result.choice;
  const reason=properties.reason_index?{reason_index:input.option_reasons[result.choice]?.[result.reason_index]?result.reason_index:0}:{};
  if(result.when_reachable!=null){
    if(result.after_player!=null || !later.includes(result.when_reachable) || input.options[result.choice]?.action!=='interact')
      throw new Error('invalid_independent_sequence');
    return {choice:result.choice,...reason,when_reachable:result.when_reachable};
  }
  if(result.after_player!=null) {
    if(!partners.includes(result.after_player) || input.options[result.choice]?.action!=='interact')
      throw new Error('invalid_independent_sequence');
    return {choice:result.choice,...reason,after_player:result.after_player};
  }
  return properties.reason_index?{choice:result.choice,...reason}:result.choice;
}

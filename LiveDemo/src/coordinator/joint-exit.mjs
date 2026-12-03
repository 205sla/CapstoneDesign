// Past effects identify candidates; reach and partner position come from the current observation.
function distance(o,object,role) {
  const who=o.spatial_subjects?.find(x=>x.role===role);
  if(who?.position && object.position)return Math.hypot(...object.position.map((v,i)=>v-who.position[i]))/100;
  if(role==='player')return object.view_context?.player_distance_m??Infinity;
  return Infinity;
}

export function timingReason(o,id,patterns,afterExchange=false) {
  const object=o.known_objects.find(x=>x.id===id && x.visibility==='visible');
  if(object?.state?.kind!=='lever')return null;
  const effects=patterns.filter(p=>p.kind==='lever' && p.color===object.state.color && p.example_ids?.length).map(p=>p.effect);
  if(effects.includes('companions_exchanged_positions'))return '서로 자리가 바뀔 수 있어';
  const exposed=o.known_objects.filter(x=>x.visibility==='visible' && x.state?.last_seen_scope===object.state.last_seen_scope);
  if(effects.some(e=>e.startsWith('platform.')) && exposed.some(x=>x.state.kind==='platform' &&
      (x.state.player_aboard===true || distance(o,x,'player')<=3)))return '네가 타려는 발판이 움직일 수 있어';
  if(effects.includes('bridge.bEffectActive=false') && exposed.some(x=>{
    if(x.state?.kind!=='bridge' || ![true,'True'].includes(x.state['property.bEffectActive']))return false;
    const metres=distance(o,x,'player');
    return metres<=5 || afterExchange && !Number.isFinite(metres);
  }))return '네가 건널 길이 바뀔 수 있어';
  return null;
}

export function jointExitPlan(o,doorId,patterns) {
  const door=o.known_objects.find(x=>x.id===doorId && x.visibility==='visible' && x.state?.kind==='door');
  if(!door || ![true,'True'].includes(door.state['property.bDoorOpen']) || door.state.passage_walkable!==false ||
      !(distance(o,door,'player')+3<distance(o,door,'agent')))return null;
  const visible=o.known_objects.filter(x=>x.visibility==='visible' && x.state?.last_seen_scope===door.state.last_seen_scope);
  const colors=new Set(patterns.filter(p=>p.kind==='lever' && p.effect==='companions_exchanged_positions' &&
    p.example_ids?.length).map(p=>p.color));
  const swap=visible.filter(x=>x.state.kind==='lever' && x.state.interaction_actor==='player' &&
    colors.has(x.state.color) && distance(o,x,'player')<=4).sort((a,b)=>distance(o,a,'player')-distance(o,b,'player'))[0];
  const platform=visible.filter(x=>x.state.kind==='platform' && [true,'True'].includes(x.state['property.bMoving']) &&
    distance(o,x,'agent')<distance(o,x,'player')).sort((a,b)=>distance(o,a,'agent')-distance(o,b,'agent'))[0];
  if(!swap || !platform)return null;
  return {door:door.id,player_switch:swap.id,return_platform:platform.id,
    order:['player_operates_exchange_when_ready','ai_crosses_when_walkable','player_tries_return_platform_to_join'],
    player_return_route_confirmed:false};
}

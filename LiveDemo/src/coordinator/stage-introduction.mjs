const colors={yellow:'노란색',orange:'주황색',red:'빨간색',green:'초록색',blue:'파란색',indigo:'남색',purple:'보라색'};
const on=v=>v===true || v==='True';
const off=v=>v===false || v==='False';

// At a shared boundary, prefer the newly entered volume. On a direct spawn
// in an overlap use the nearest disclosed puzzle device, excluding doorways.
export function stageIntroduction(o,introduced,enteredRoom) {
  const rooms=(o.agent_context?.active_scope_ids??[]).filter(id=>/^Stage_\d+$/.test(id));
  const key=id=>JSON.stringify([o.map_instance_id,o.agent_context?.observation_session,id]);
  let room=enteredRoom;
  if(!rooms.includes(room)){
    const unseen=rooms.filter(id=>!introduced.has(key(id)));
    if(unseen.length===1)room=unseen[0];
    else if(unseen.length>1){
      const pos=o.spatial_subjects?.find(s=>s.role==='agent')?.position;
      if(pos)room=o.known_objects.filter(x=>x.visibility==='visible' && ['lever','platform','hazard'].includes(x.state?.kind) &&
        unseen.includes(x.state.last_seen_scope) && x.position).map(x=>({room:x.state.last_seen_scope,
        distance:Math.hypot(...x.position.map((v,i)=>v-pos[i]))})).sort((a,b)=>a.distance-b.distance)[0]?.room;
    }
  }
  if(!room || introduced.has(key(room)))return null;
  const devices=o.known_objects.filter(x=>{
    if(x.visibility!=='visible' || x.state?.last_seen_scope!==room)return false;
    const distances=(o.spatial_subjects??[]).filter(s=>['agent','player'].includes(s.role) && s.position && x.position)
      .map(s=>Math.hypot(...x.position.map((v,i)=>v-s.position[i]))/100);
    if(Number.isFinite(x.view_context?.player_distance_m))distances.push(x.view_context.player_distance_m);
    return !distances.length || Math.min(...distances)<=50;
  }).map(x=>x.state);
  const levers=devices.filter(s=>s.kind==='lever');
  const kinds=new Set(devices.map(s=>s.kind));
  const names=Object.keys(colors).filter(color=>levers.some(s=>s.color===color)).map(color=>colors[color]);
  const pair=levers.length===2 && names.length===1 && levers[0].color===levers[1].color &&
    levers.some(s=>s.interaction_actor==='player') && levers.some(s=>s.interaction_actor==='ai');
  const lines=[];
  if(pair)lines.push('우리 쪽에 '+names[0]+' 레버가 하나씩 있어.');
  else if(levers.length)lines.push(names.length?'여긴 '+names.join(', ')+' 레버가 보여.':'여기 레버가 보여.');
  const landmarks=[];
  if(kinds.has('platform'))landmarks.push('발판');
  if(kinds.has('hazard'))landmarks.push('위험물');
  if(devices.some(s=>s.kind==='bridge' && on(s['property.bEffectActive'])))landmarks.push('다리');
  if(landmarks.length)lines.push(landmarks.join(', ')+(lines.length?'도 보여.':' 쪽이 보여.'));
  if(!landmarks.length && devices.some(s=>s.kind==='door' && off(s['property.bDoorOpen'])))lines.push('저 문은 닫혀 있네.');
  if(pair && levers.every(s=>s.device_active===false))lines.push('우리 하나씩 맡아 보자.');
  return lines.length?{room,key:key(room),text:lines.join(' ')}:null;
}

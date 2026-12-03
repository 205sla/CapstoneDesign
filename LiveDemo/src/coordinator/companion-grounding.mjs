// A completed operation is a historical event, not proof of current proximity.
export function playerSeparation(observation) {
  if (observation?.coordinate_frame?.unit !== 'cm') return null;
  const agent = observation.agent_context?.agent_id;
  const player = observation.known_objects?.find(o => o.visibility === 'visible' && o.state?.role === 'player');
  const subject = observation.spatial_subjects?.find(s => s.id === agent && s.role === 'agent');
  const self = observation.known_objects?.find(o => o.id === agent && o.visibility === 'visible');
  const from = subject?.position ?? self?.position;
  const to = player?.position;
  if (![from,to].every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) return null;
  return {player_id:player.id,distance_m:Math.round(Math.hypot(...to.map((v,i)=>v-from[i])))/100};
}

export function groundedArrival(fact, operation, observation) {
  if (fact.kind !== 'arrived') return fact;
  const target = observation?.known_objects?.find(o => o.id === operation?.action?.target_id);
  // Only player rendezvous has a public, unambiguous proximity criterion.
  const playerTarget = target?.state?.role === 'player' ||
    operation?.result?.detail?.includes('player position sampled at dispatch') ||
    operation?.result?.detail==='Arrived near the current player position';
  if (!playerTarget) return fact;
  const separation = playerSeparation(observation);
  const text = !separation ? '아까 이동은 끝났지만, 지금 네 옆에 있는지는 확인하지 못했어.' :
    separation.distance_m > 3 ? `아까 목표로 잡은 곳에는 도착했지만, 지금은 너와 ${Math.round(separation.distance_m)}미터 떨어져 있어.` : '지금 네 근처에 있어.';
  return {...fact,kind:'current_location',text,key:JSON.stringify([fact.key,text]),separation};
}

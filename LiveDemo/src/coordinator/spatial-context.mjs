// Geometry from one validated observation. No language parsing, target ranking,
// disclosure expansion, or execution authority belongs here.
const round = n => {const value=Math.round(n * 100) / 100;return value===0?0:value;};
const point = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
export function spatialFacts(observation, alias = id => id, {includeSample=true} = {}) {
  const objects = observation.known_objects.filter(o => o.visibility === 'visible');
  const byId = new Map(objects.map(o => [o.id, o]));
  const metricWorld = observation.coordinate_frame?.kind === 'world' && observation.coordinate_frame?.unit === 'cm';
  const subjects = metricWorld ? (observation.spatial_subjects ?? [
    ...(observation.agent_context?.agent_id && byId.has(observation.agent_context.agent_id)
      ? [{id:observation.agent_context.agent_id,role:'agent',position:byId.get(observation.agent_context.agent_id).position}] : []),
    ...objects.filter(o => o.state?.role === 'player').map(o => ({id:o.id,role:'player',position:o.position})),
  ]).filter(s => point(s.position) && (s.role === 'agent'
    ? s.id === observation.agent_context?.agent_id || byId.get(s.id)?.kind === 'agent'
    : byId.get(s.id)?.state?.role === 'player')) : [];
  return {
    ...(includeSample?{observation_revision:observation.observation_revision,observed_at:observation.observed_at}:{}),
    scope:'currently_disclosed_only_not_camera_visibility',unit:'m',
    distance:'straight_line_3d_from_pawn_not_path_length',vertical_offset:'target_minus_pawn_positive_up',
    bearing:'degrees_0_forward_positive_right_negative_left',
    subjects:subjects.map(s => ({id:alias(s.id),role:s.role,
      heading_source:s.heading_source ?? null,heading_known:point(s.forward),moving:s.moving ?? null,
      bearing_origin:s.heading_source === 'player_camera' ? 'camera_eye' : s.heading_source === 'pawn_forward' ? 'pawn_location' : null})),
    relations:objects.filter(o => point(o.position)).map(o => ({target_id:alias(o.id),
      from:subjects.map(s => {
        let bearing = null;
        if (point(s.forward) && point(s.direction_origin)) {
          const dx=o.position[0]-s.direction_origin[0],dy=o.position[1]-s.direction_origin[1];
          if(Math.hypot(dx,dy)>1e-6) bearing=round(Math.atan2(-s.forward[1]*dx+s.forward[0]*dy,s.forward[0]*dx+s.forward[1]*dy)*180/Math.PI);
          if(bearing===-180)bearing=180; // one representation for the rear-axis seam
        }
        return {subject_id:alias(s.id),distance_m:round(Math.hypot(...o.position.map((v,i)=>v-s.position[i]))/100),
          vertical_offset_m:round((o.position[2]-s.position[2])/100),bearing_deg:bearing};
      })})),
  };
}

export const spatialPolicy = `공간 지시는 동일 관측의 spatial로 해석한다. subject role=agent는 AI, player는 사람이다. 사용자 발화의 나/내는 사람, 너/네/니는 AI이고 AI 발화에서는 반대다. 세계 좌표축은 어느 주체의 정면도 아니다. distance_m는 높이를 포함한 폰 기준 3차원 직선거리로 경로나 도달 가능성이 아니며 vertical_offset_m는 대상이 폰보다 위일 때 양수다. bearing_deg는 수평면에서 해당 주체의 측정된 방향 기준(0 앞, 양수 오른쪽, 음수 왼쪽)이다. AI 방향은 몸의 실제 정면, 사람 방향은 카메라 시점이다. 공개 범위는 카메라 가시성/가림의 증거가 아니다.
명시한 주체와 대상 종류/조건을 먼저 해소한다. 기준을 말하지 않아도 가능한 주체들이 같은 유일 대상을 가리키면 불필요하게 되묻지 않는다. 서로 다른 대상을 가리키는데 기준을 정할 문맥이 없거나, 필요한 방향이 null이거나, 여러 후보가 대등하면 ask한다. 방향 누락을 world X, 사람 방향, 이동 목표나 과거 위치로 채우지 않는다. 가까움은 조작 권한이 아니므로 지정된 대상이 사람 전용이면 다른 AI 대상으로 바꾸지 않는다. 사용자가 조작 가능한 대상 중에서 고르라고 명시했을 때만 그 조건을 적용한다. 질문/부정/정정/취소/맞장구를 공간 단어 때문에 새 행동으로 바꾸지 않는다. 위치 관계는 입력 시점 대상 해소용이고 실행/완료의 증거가 아니다.`;

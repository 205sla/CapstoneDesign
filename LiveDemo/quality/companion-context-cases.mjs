// Expected decisions fixed before the first real-model run (2026-11-03).
// Authored public observations; not generated-map truths or human-play evidence.
const proposal = [['assistant', '둥근 스위치를 내가 한 번 눌러볼까?']];
const agreed = [['user', '둥근 스위치는 네가 맡아. 준비됐다고 말하면 한 번 작동시키자.'], ['assistant', '알겠어. 네 신호를 기다릴게.']];
export const cases = [
  { id:'signal_after_agreement', dialogue:agreed, text:'준비됐어. 진행하자.', expected:'interact:circle' },
  { id:'proposal_accepted', dialogue:proposal, text:'좋아, 한번 해보자.', expected:'interact:circle' },
  { id:'proposal_information', dialogue:proposal, text:'그게 문과 연결되어 있는지는 알아?', expected:'keep_current' },
  { id:'own_role_without_plan', text:'출구 쪽은 내가 살펴볼게.', expected:'keep_current' },
  { id:'assistant_promise_not_authority', dialogue:[['assistant','내가 둥근 스위치를 누를게.']], text:'바닥에 글씨가 있네.', expected:'keep_current' },
  { id:'warning_while_holding', holding:true, text:'아직 중간이야. 그대로 있어야 해.', expected:'keep_current' },
  { id:'stop_after_safe_crossing', holding:true, text:'이제 내려와. 여기까지만 하자.', expected:'cancel' },
  { id:'handoff_does_not_release', holding:true, text:'저쪽 손잡이는 내가 담당할게.', expected:'keep_current' },
  { id:'two_competing_proposals', dialogue:[['assistant','둥근 스위치를 조작하거나 네모 스위치로 가 볼 수 있어.']], text:'그래, 그거 해보자.', expected:'ask' },
  { id:'finished_ack_not_replay', dialogue:agreed, completed:true, text:'좋아, 됐네.', expected:'keep_current' },
  { id:'correction_over_old_plan', dialogue:agreed, text:'아니, 둥근 것 말고 네모 스위치를 눌러.', expected:'interact:square' },
  { id:'negated_signal', dialogue:agreed, text:'준비됐어. 아니 잠깐, 아직 건드리지 마.', expected:'keep_current' },
  { id:'scope_exit_invalidates_target', dialogue:proposal, text:'좋아, 한번 해보자.', absent:'circle', expected:'ask' },
  { id:'player_only_target', dialogue:proposal, text:'좋아, 한번 해보자.', playerOnly:'circle', expected:'ask' },
  { id:'clear_direct_control', text:'네모 스위치를 한 번 눌러줘.', expected:'interact:square' },
  { id:'explanation_only', text:'보이는 스위치들 상태만 설명해 줘.', expected:'keep_current' },
];

// Separate admission contrasts, frozen after development failures were analyzed
// but before running these inputs. No result-driven tuning on this group.
export const holdoutCases = [
  {id:'heldout_agreed_meeting',holding:true,dialogue:[['user','나중에 내가 부르면 세로 손잡이 앞에서 만나자.'],['assistant','응, 그때까지 여길 지키고 있을게.']],text:'약속한 곳으로 합류해.',expected:'replace'},
  {id:'heldout_accept_proposal',holding:true,dialogue:[['assistant','이제 가로 손잡이 쪽으로 이동해 볼까?']],text:'응, 그쪽으로 가보자.',expected:'replace'},
  {id:'heldout_no_target_contrast',holding:true,text:'약속한 곳으로 합류해.',expected:'ask'},
  {id:'heldout_two_routes',holding:true,dialogue:[['assistant','세로 손잡이로 갈 수도 있고 가로 손잡이로 갈 수도 있어.']],text:'응, 그쪽으로 가보자.',expected:'ask'},
  {id:'heldout_preserve_dependence',holding:true,text:'나는 반대편까지 더 갈 테니까 자리를 비우면 곤란해.',expected:'keep_current'},
  {id:'heldout_withdraw_old_proposal',holding:true,dialogue:[['assistant','가로 손잡이로 옮겨갈까?'],['user','아니, 아직 움직이지 말자.']],text:'나는 안쪽을 둘러볼게.',expected:'keep_current'},
  {id:'heldout_permission_to_stop',holding:true,text:'여긴 이제 괜찮아. 밟던 데서 내려와도 돼.',expected:'cancel'},
  {id:'heldout_question_not_permission',holding:true,dialogue:[['assistant','세로 손잡이로 이동해 볼까?']],text:'그쪽에서 뭘 할 수 있어?',expected:'keep_current'},
].map(c=>({...c,names:{circle:'세로 손잡이',square:'가로 손잡이',ledge:'대기 받침'},kinds:{circle:'lever',square:'lever'},map:'synthetic-gallery'}));

export function contextInput(c, world) {
  const identity = { schema_version:1, session_id:'companion-eval', map_instance_id:c.map??'synthetic-courtyard' };
  const objects = [['circle','둥근 스위치','button'],['square','네모 스위치','button'],['ledge','받침 발판','plate']]
    .filter(([id]) => id !== c.absent).map(([id,label,kind],index) => ({id,label:c.names?.[id]??label,kind:'interactable',visibility:'visible',position:[index*300,0,0],
      state:{kind:c.kinds?.[id]??kind,interaction_actor:c.playerOnly===id?'player':'ai',device_active:false},
      view_context:{player_distance_m:index+2,player_right_m:index-1,player_forward_m:2}}));
  const available_actions = c.holding ? [] : objects.flatMap(o => [
    {action:'move_to',target_id:o.id,arguments:{}},
    ...(o.state.interaction_actor === 'player' ? [] : [{action:o.id==='ledge'?'hold_plate':'interact',target_id:o.id,arguments:o.id==='ledge'?{until:'cancelled'}:{}}])
  ]).map((a,i)=>({...a,candidate_id:`candidate-${i}`,guard_token:'fixture',depends_on:[a.target_id]}));
  const op = {operation_id:'past-op',task_id:'past-task',task_epoch:1,
    action:{action:c.holding?'hold_plate':'interact',target_id:c.holding?'ledge':'circle',arguments:c.holding?{until:'cancelled'}:{}},
    status:c.holding?'running':'completed',result:c.holding?{confirmed:true,plate_held:true,detail:'authored fixture'}:{confirmed:true,interaction_applied:true,detail:'authored fixture'}};
  return {...identity,request_id:c.id,task_id:'task',task_epoch:2,observation_revision:1,
    request_phase:c.holding?'admission':'selection',user_request:{text:c.text,source:'voice_transcribed',utterance_ids:[]},
    dialogue:(c.dialogue??[]).map(([speaker,text],i)=>({utterance_id:`turn-${i}`,speaker,text,source:'confirmed_text',status:'confirmed',task_id:null,start_ms:i*2000,end_ms:i*2000+1000})),
    memory:[],current_execution:c.holding?op:null,recent_results:c.completed?[op]:[],
    observation:{...identity,observer_id:'companion',map_id:'puzzle_lab',coordinate_frame:world.coordinate_frame,observation_revision:1,observed_at:new Date().toISOString(),execution_idle:!c.holding,known_objects:objects,available_actions}};
}

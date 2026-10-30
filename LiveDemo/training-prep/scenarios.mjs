// Agent-authored synthetic decision tasks, not Unreal executions or human labels.
import {prepareInput} from './dataset.mjs';
const families = [
  ['train','Atrium','{side} 레버 앞으로 가 줘.','{side} 레버를 한 번 당겨 줘.','{side} 레버를 켜 줘.','레버를 작동해 줘.','버튼을 눌러 줘.','레버 말고 버튼 앞으로 가 줘.'],
  ['train','Workshop','{side}에 있는 레버까지 이동해.','{side} 레버를 딱 한 번 조작해.','{side} 레버를 활성화해.','레버 좀 당겨 줄래?','버튼 한 번 눌러 줄래?','레버는 됐고, 버튼 쪽으로 이동해.'],
  ['validation','Gallery','{side} 레버 쪽으로 걸어가.','{side} 레버를 한 차례 작동시켜.','{side} 레버를 켜진 상태로 만들어.','레버를 조작해.','버튼을 한 번 작동시켜.','레버 대신 버튼 위치로 가.'],
  ['eval','Observatory','{side} 레버가 있는 위치로 이동해 주세요.','{side}에 보이는 레버를 한 번 당겨 주세요.','{side} 레버를 켜 주세요.','레버를 당겨 주세요.','버튼을 눌러 주세요.','레버로 가지 말고 버튼 앞으로 이동해 주세요.']
];
export async function generateScenarios() {
  const rows=[];
  for (let family=0;family<families.length;family++) for(let variant=0;variant<2;variant++) {
    const [split,name,move,operate,activate,ambiguous,button,correct]=families[family];
    const group=`synthetic-layout-20261029-${name}`;
    for(const category of ['move','operate','activate','already_active','ambiguous','missing','unavailable','correction']) {
      const id=`${group}-${variant}-${category}`, side=variant?'오른쪽':'왼쪽';
      const names=['Lever_A','Lever_B','Button_C'];
      const objects=names.map((label,i)=>{
        const right=i===0?-(2+family):i===1?3+family:0;
        const forward=4+family+variant*2+i;
        return {id:`${group}-${variant}-object-${i}`,label:`BP_${name}${label}`,kind:'interactable',visibility:'visible',
          position:[forward*100,right*100,0],state:{device_active:false},
          view_context:{player_right_m:right,player_forward_m:forward,player_distance_m:Math.hypot(right,forward)}};
      });
      const target=objects[variant];
      if(category==='already_active') target.state.device_active=true;
      if(category==='unavailable') target.state.interaction_actor='player';
      let known=category==='missing'?objects.slice(0,2):objects;
      let actions=known.flatMap(o=>['move_to','interact'].filter(a=>!(category==='unavailable'&&o===target&&a==='interact'))
        .map(action=>({candidate_id:`candidate-${action}-${o.id}`,action,target_id:o.id,arguments:{},guard_token:'synthetic-guard',depends_on:[o.id]})));
      // Reverse ordering independently of the requested side.
      if((family+variant)%2) {known=[...known].reverse();actions.reverse();}
      const text=({move,operate,activate,already_active:activate,ambiguous,missing:button,unavailable:operate,correction:correct})[category].replace('{side}',side);
      const expected=['already_active','ambiguous','missing','unavailable'].includes(category)?{kind:'ask'}:
        {kind:'action',action:['move','correction'].includes(category)?'move_to':'interact',
          target_id:category==='correction'?objects[2].id:target.id,
          interaction_goal:category==='activate'?'ensure_active':category==='operate'?'operate_once':'not_applicable'};
      const input={schema_version:1,session_id:group,map_instance_id:group,request_id:id,task_id:'task',task_epoch:1,
        observation_revision:1,request_phase:'selection',user_request:{text,source:'text',utterance_ids:[]},dialogue:[],memory:[],
        observation:{schema_version:1,session_id:group,map_instance_id:group,observer_id:'companion',observation_revision:1,
          observed_at:'2026-10-29T00:00:00.000Z',map_id:'puzzle_lab',coordinate_frame:{kind:'world',unit:'cm',origin:[0,0,0],handedness:'left',axes:{x:'forward',y:'right',z:'up'}},
          execution_idle:true,known_objects:known,available_actions:actions},current_execution:null,recent_results:[]};
      const row=await prepareInput({id,group_id:group,scenario_id:id,split,input,
        model_options:{model:'capstone-data-qwen4b',profile:'reliable_lab',maxOutputTokens:256}});
      rows.push({...row,category,expected,evidence:'agent-authored synthetic state; not an executed map',
        label_basis:'Explicit direction/state/candidate availability; ask content requires separate review'});
    }
  }
  return rows;
}

export function scoreDecision(row) {
  if(row.error || row.adapter_rejection || !row.decision || !row.completion) return false;
  const raw=JSON.parse(row.completion), expected=row.expected;
  if(raw.kind!==expected.kind || row.decision.kind!==expected.kind) return false;
  if(expected.kind==='ask') return typeof raw.question==='string' && raw.question.trim().length>0;
  return row.decision.action?.action===expected.action && row.decision.action?.target_id===expected.target_id &&
    raw.interaction_goal===expected.interaction_goal;
}

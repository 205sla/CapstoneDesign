// Opt-in profile evaluated separately from the existing Qwen adapter.
// Labels below are authored Puzzle Lab display vocabulary, not inferred puzzle rules.
export function reliableLabMessages(input, messages) {
 const body = { messages }, last = JSON.parse(messages.at(-1).content);
 const admission=input.request_phase==='admission';
 if(admission) {
  const obj=(name,type,distance=2)=>({name,type,distance_m:distance});
  const examples=[
   [{user_turns:['스위치를 눌러 주세요.'],objects:[obj('switch_A','스위치')]},{kind:'replace'}],
   [{user_turns:['스위치를 눌러 주세요.'],objects:[obj('switch_A','스위치'),obj('switch_B','스위치')]},{kind:'ask',question:'어느 스위치인가요?'}],
   [{user_turns:['스위치를 누르'],objects:[obj('switch_A','스위치')]},{kind:'ask',question:'말씀이 중간에 끝났어요. 끝까지 다시 말씀해 주세요.'}],
   [{user_turns:['문을 열'],objects:[obj('door_A','문')]},{kind:'ask',question:'열어 달라는 말인지 열지 말라는 말인지 끝까지 알려 주세요.'}],
   [{user_turns:['레버를 닫아 주세요.'],objects:[obj('lever_A','레버')]},{kind:'replace'}],
   [{user_turns:['레버 좀 닫'],objects:[obj('lever_A','레버')]},{kind:'ask',question:'말끝을 다시 알려 주세요.'}],
   [{user_turns:['오른쪽','응'],clarification_context:{user_request:'발판 밟아줘',question:'어느 발판인가요?'},objects:[{...obj('plate_A','발판'),right_m:3},{...obj('plate_B','발판'),right_m:-3}]},{kind:'replace'}],
   [{user_turns:['스위치를 눌러줘','아니, 문 앞으로 이동해'],objects:[obj('switch_A','스위치'),obj('door_A','문')]},{kind:'replace'}],
   [{user_turns:['스위치를 눌러줘','아니 누르지마'],objects:[obj('switch_A','스위치')]},{kind:'keep_current'}],
   [{user_turns:['올려줘'],objects:[obj('lever_A','레버')]},{kind:'ask',question:'무엇을 올릴까요?'}],
   [{user_turns:['올려줘'],clarification_context:{user_request:'레버 해',question:'레버를 어떻게 할까요?'},objects:[obj('lever_A','레버')]},{kind:'replace'}],
   [{user_turns:['가장 가까운','응'],clarification_context:{user_request:'버튼을 눌러줘',question:'어느 버튼인가요?'},objects:[obj('lever_A','레버')]},{kind:'ask',question:'현재 관측에는 버튼이 없어요. 버튼이 있는 곳을 확인해 주세요.'}],
   [{user_turns:['오른쪽'],clarification_context:{user_request:'발판을 밟아줘',question:'어느 발판인가요?'},objects:[{...obj('lever_A','레버'),right_m:3}]},{kind:'ask',question:'현재 관측에는 발판이 없어요. 발판이 있는 곳을 확인해 주세요.'}],
   [{user_turns:['발판 상태 알려줘'],objects:[obj('plate_A','발판')]},{kind:'keep_current'}]
  ];
  const simple={user_turns:last.pending_user_turns?.map(t=>t.text)||[last.latest_user_request.replace(/[.]$/,'')],clarification_context:last.clarification_context||null,current_execution:last.decision_input.current_execution,
   objects:last.observed_objects.objects.map(o=>({name:o.label,type:/Button/.test(o.label)?'버튼':/Lever/.test(o.label)?'레버':/Plate/.test(o.label)?'발판':o.kind,distance_m:o.player_distance_m,right_m:o.player_right_m}))};
  body.messages=[{role:'system',content:`Classify Korean user intent for a cooperative game. Read all user_turns in order. They are current UNPROCESSED speech, not already completed tasks. Later corrections override earlier ones. A final yes does not erase a pending command or clarification answer. Use clarification_context only for the unresolved request. Return JSON: replace = a COMPLETE new action whose target is uniquely resolved among objects; ask + Korean question = incomplete verb/action or unresolved target; keep_current = information, no new action, a retracted/negated proposed command, or continuing current work; cancel = explicitly stop an ongoing current_execution. Do not cancel null execution.
A clipped verb stem cannot authorize action: 누르, 닫, 열 may end in an affirmative or negative instruction. Ask rather than completing it. Full noun-form 이동 is a command. A bare object or yes cannot supply a missing action. A target type with ONE observed instance is unambiguous; do not ask its location. With multiple objects use only an explicit distinguishing name/direction/closest distance. Resolve the requested TYPE first, then direction or distance only among that type. If that type has zero observed instances, ask; closest/right/yes cannot turn a button request into a lever request. Do not guess an absent target. A clarification answer can supply the missing target/action, and a later yes does not erase that answer. Ignore current device active state in this phase; exact action/state validation happens later.`},...examples.flatMap(([x,y])=>[{role:'user',content:JSON.stringify(x)},{role:'assistant',content:JSON.stringify(y)}]),{role:'user',content:JSON.stringify(simple)}];
 } else if(last.clarification_context) {
  last.latest_user_request=`직전 미해결 사용자 요청: ${last.clarification_context.user_request}\n현재 사용자 답변: ${last.latest_user_request}`;
  body.messages.at(-1).content=JSON.stringify(last);
 }
 return body.messages;
}

// Conservative rejection only: these checks never choose a target or action.
// All other intent, including negatives and corrections, stays with the action AI.
export function incompleteVoiceQuestion(input) {
 if (!input.user_request.source.startsWith('voice_')) return null;
 const acknowledgement = text => /^(응|네|예|그래|맞아|알겠어|yes|ok)[.!?\s]*$/i.test(text.trim());
 const turns = input.pending_user_turns?.map(t=>t.text) ?? [input.user_request.text];
 const meaningful = turns.filter(text=>!acknowledgement(text));
 if (!meaningful.length && /어디|어떤|어느|무엇|어떻게/.test(input.clarification_context?.question ?? ''))
   return '아직 대상이나 행동이 정해지지 않았어요. 무엇을 어떻게 할지 알려 주세요.';
 if (/(?:^|\s)(?:닫|열|누르)[.!?\s]*$/.test(meaningful.at(-1)?.trim() ?? ''))
   return '말씀이 중간에 끝났어요. 마지막 말까지 다시 말씀해 주세요.';
 return null;
}

export function reliableLabOutput(body) {
 const branch=body.response_format.json_schema.schema.anyOf.find(branch=>branch.properties.kind.const==='action');
 if (!branch) return;
 delete branch.properties.desired_device_active;
 branch.properties.interaction_goal={type:'string',enum:['operate_once','ensure_active','ensure_inactive','not_applicable']};
 branch.required=branch.required.map(key=>key==='desired_device_active'?'interaction_goal':key);
 body.messages[0].content=body.messages[0].content.split('\n').filter(line=>!line.includes('desired_device_active')).join('\n')+
  '\ninteraction_goal은 현재 상태를 복사하는 칸이 아닙니다. 상태 지정 없는 버튼 누르기·레버 당기기·작동·토글은 operate_once입니다. 사용자가 명시적으로 열기·켜기·올리기를 원하면 ensure_active, 닫기·끄기·내리기를 원하면 ensure_inactive입니다. 이동·발판·대기는 not_applicable입니다. 버튼이 현재 꺼져 있든 켜져 있든 누르기 요청의 목표는 operate_once입니다.';
 for (const message of body.messages) if(message.role==='assistant') {
  const decision=JSON.parse(message.content);
  if(decision.kind==='action') {
   decision.interaction_goal=decision.desired_device_active===true?'ensure_active':decision.desired_device_active===false?'ensure_inactive':'not_applicable';
   delete decision.desired_device_active; message.content=JSON.stringify(decision);
  }
 }
 const last=body.messages.pop();
 for(const active of [false,true]) body.messages.push(
  {role:'user',content:JSON.stringify({latest_user_request:'버튼을 한 번 눌러 주세요',available_candidates:[{candidate_id:'example:button',action:'interact',target_label:'BP_LabButton',target_device_active:active}]})},
  {role:'assistant',content:JSON.stringify({kind:'action',candidate_id:'example:button',interaction_goal:'operate_once'})});
 body.messages.push(last);
 // A scoped observation can legitimately contain no instance of the requested
 // device type. Relative answers must not substitute a different device.
 body.messages.splice(body.messages.length-1,0,
  {role:'user',content:JSON.stringify({latest_user_request:'가장 가까운\n응',clarification_context:{user_request:'버튼을 눌러줘',question:'어느 버튼인가요?'},available_candidates:[{candidate_id:'example:lever',action:'interact',target_label:'BP_LabLever'}]})},
  {role:'assistant',content:JSON.stringify({kind:'ask',question:'현재 관측에 버튼이 없어요. 버튼이 있는 곳을 확인해 주세요.'})});
}

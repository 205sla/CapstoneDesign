import {isDeepStrictEqual} from 'node:util';
import {pendingSignalSteps,validateRoleIntent} from '../coordinator/structured-role.mjs';

export const MODEL='Jev-Style-2B-Decision-v4';
export const REVISION='d87ecdef4d0df0c98a459eed8a99e238e6d403e0';
const choice=(ins,crit)=>({t:'choice',ins,crit});
const yesno=ins=>choice(ins,{no:'아니다. 근거가 없거나 불확실하다.',yes:'그렇다. 명확한 근거가 있다.'});
const bounded=s=>Array.from(s).slice(0,300).join('');
const actions={approach:'move_to',activate_once:'interact',maintain_contact:'hold_plate'};
// Translate public metadata, never user phrases or private engine state.
const colors={yellow:'노란색',red:'빨간색',blue:'파란색',green:'초록색',orange:'주황색',purple:'보라색',indigo:'남색',gray:'회색',grey:'회색',white:'흰색',black:'검은색',mint:'민트색'};
const kinds={lever:'레버',button:'버튼',plate:'발판',pressure_plate:'발판',door:'문',agent:'AI 동료'};
const targetLabel=o=>o.state?.role==='player'?'사용자':
 o.state?.color&&kinds[o.state?.kind??o.kind]?`${colors[o.state.color]??o.state.color} ${kinds[o.state?.kind??o.kind]}`:o.label;
function targetDescription(o,objects){
 const label=targetLabel(o);
 if(objects.filter(p=>targetLabel(p)===label).length<2)return label;
 const actor={ai:'AI 조작용',player:'사용자 조작용',both:'공동 조작용',none:'조작 불가'}[o.state?.interaction_actor];
 return `${label}${actor?' ('+actor+')':''} [${o.label}]`;
}

export class JevClient {
 constructor({url='http://127.0.0.1:18186',timeoutMs=45000,diagnose=()=>{}}={}) {
  const u=new URL(url);if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('jev_requires_loopback');
  Object.assign(this,{url,timeoutMs,diagnose,model:MODEL});
  this.probe=async()=>{const r=await fetch(this.url+'/health',{signal:AbortSignal.timeout(3000)});if(!r.ok)throw Error('jev_unavailable');const v=await r.json();this.checkVersion(v);return {ok:true,...v};};
 }
 checkVersion(v){if(v.model!==MODEL||v.revision!==REVISION||v.integrity?.ok!==true)throw Error('jev_release_mismatch');}
 async choose(state,questions,{signal}={}) {
  signal?.throwIfAborted();const start=performance.now();
  const response=await fetch(this.url+'/decide',{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({state:JSON.stringify(state),questions}),signal:AbortSignal.any([AbortSignal.timeout(this.timeoutMs),...(signal?[signal]:[])])});
  if(!response.ok)throw Error('jev_http_'+response.status);
  const raw=await response.json();this.checkVersion(raw);
  if(!Array.isArray(raw.results)||raw.results.length!==questions.length)throw Error('jev_result_count');
  const answers=raw.results.map((r,i)=>{
   const ids=Object.keys(questions[i].crit),p=r.probabilities;
   if(!ids.includes(r.answer)||!p||Object.keys(p).length!==ids.length||
    ids.some(k=>!Number.isFinite(p[k])||p[k]<0||p[k]>1)||Math.abs(ids.reduce((s,k)=>s+p[k],0)-1)>0.001||
    ids.some(k=>p[k]>p[r.answer]+1e-6))throw Error('jev_invalid_choice');
   return r.answer;
  });
  this.diagnose('jev.decision',{state,questions,response:raw,roundtrip_ms:performance.now()-start});return answers;
 }
}

// Semantic possibilities are not engine commands. In-flight replacement and
// deferred roles are checked against fresh available_actions by the controller.
export function roleCatalogue(context,availableActions=[]) {
 const entries=[{key:'keep',intent:'keep',description:'새 행동 지시 없음: 질문, 인사, 맞장구, 현황 보고. 기존 역할 유지.'},
  {key:'ask',intent:'ask',description:'대상이나 요청이 불명확하거나 선택지로 모두 표현할 수 없어 확인 질문 필요.'},
  {key:'self_role',intent:'self_role',description:'사용자가 자기 역할만 정함. AI에게 맡기는 행동은 없음.'},
  {key:'cancel',intent:'cancel',description:'AI가 현재 하던 일을 그만두거나 취소하라는 명령.'}];
 if(pendingSignalSteps(context).length)entries.push({key:'signal',intent:'signal',description:'이미 합의해서 시작 신호를 기다리는 AI 역할을 지금 시작하라는 신호.'});
 for(const o of context.objects){
  const kind=o.state?.kind??o.kind;
  const goals=['approach'];
  if(!['player','none'].includes(o.state?.interaction_actor)){
   if(['plate','pressure_plate'].includes(kind))goals.push('maintain_contact');
   if(['button','lever'].includes(kind)||availableActions.some(a=>a.target_id===o.id&&a.action==='interact'))goals.push('activate_once');
  }
  for(const goal of goals)entries.push({key:'a'+entries.length,intent:'assign',goal,target_id:o.id,
   description:goal==='approach'?`${targetLabel(o)}에게 이동만`:goal==='activate_once'?`${targetLabel(o)} 한 번 조작`:`${targetLabel(o)} 밟고 유지`});
 }
 if(entries.length>255)throw Error('jev_catalogue_overflow');return entries;
}
export function clarification(context,text,reason='unsupported_contract') {
 const questions={
  input_budget:'요청을 한 번에 처리하지 못했어. 이번에 맡길 행동을 짧게 말해 줄래?',
  unsupported_contract:'맡길 행동을 해석하지 못했어. 내가 어떤 행동을 하면 될까?',
  unresolved_target:'어느 대상을 말하는지 구분하지 못했어. 대상의 이름이나 위치를 알려줄래?',
  forbidden_target:'그 대상은 내가 조작할 수 없는 대상으로 표시돼 있어. 다른 대상을 말한 걸까?',
  unresolved_conditions:'유지하던 행동을 어떤 상태에서 끝내면 될까?',
  unsupported_sequence:'그 행동 순서를 아직 한 번에 처리할 수 없어. 우선 어느 행동을 맡길까?',
  invalid_contract:'요청을 실행 가능한 역할로 정리하지 못했어. 이번에 맡길 행동을 다시 말해 줄래?',
  interpretation_mismatch:'내가 정리한 행동이 요청과 맞는지 판단하지 못했어. 이번에 맡길 행동을 다시 말해 줄래?'
 };
 return {turn_id:context.turn_id,context_id:context.context_id,intent:'ask',goal:'none',target_ids:[],activation:'immediate',
  release_on:[],join_player_id:null,release_current_hold:false,meaning:bounded(text)||'요청 확인',
  question:questions[reason]??questions.invalid_contract,
  turn_parts:{user_report:null,ai_request:null},reply:'answer',target_selection:'specific',response_need:'coordination',hold_purpose:null};
}
function existingHold(context,target){
 const a=context.ledger?.agreement;
 if(!a||a.status!=='active'||a.scope!==context.scope||a.expires_at<=Date.now())return null;
 const step=a.steps.find(s=>s.actor==='ai'&&s.action==='hold_plate'&&s.target_id===target&&['pending','active'].includes(s.status));
 if(!step)return null;
 const ids=conditions=>conditions.map(c=>context.condition_catalog.find(p=>isDeepStrictEqual(p.condition,c))?.id);
 const until=ids(step.until),p=a.hold_purpose;
 const purpose=p?{description:p.description,completion_on:ids(p.completion),safe_release_on:ids(p.safety)}:null;
 const join=a.steps.find(s=>s.action==='move_to'&&s.actor==='ai'&&s.after.includes(step.key)&&['pending','active'].includes(s.status));
 if([...until,...(purpose?.completion_on??[]),...(purpose?.safe_release_on??[])].some(x=>!x))throw Error('jev_old_condition_not_public');
 return {release_on:until,hold_purpose:purpose,join_player_id:join?.target_id??null};
}

export async function interpretTurn(client,{text,context,availableActions=[],history=[]},options={}) {
 const ask=(reason='unsupported_contract',details={})=>{
  client.diagnose?.('jev.clarification',{turn_id:context.turn_id,reason,...details});
  return clarification(context,text,reason);
 };
 if(!text.trim()||Array.from(text).length>300)return ask('input_budget');
 const catalogue=roleCatalogue(context,availableActions);
 const state={current_user_text:text,history:history.slice(-6),
  objects:context.objects.map(o=>({id:o.id,label:o.label,state:o.state,position:o.position})),
  conditions:context.condition_catalog,agreement:context.ledger?.agreement??null};
 const language={current_user_text:text,...(state.history.length?{history:state.history}:{}),...(state.agreement?{current_agreement:state.agreement}:{})};
 const [speechAct,selectedResponse]=await client.choose(language,[choice('Classify the communicative intent of this utterance, not its topic.',{
  request:'The human tells or asks the AI to perform or change an action.',
  question:'The human asks for information, a status, or an explanation; an answer is wanted, not a new action.',
  report:'The human reports their own state OR commits to doing an action themself; this does not assign it to the AI.',
  cancel:'The human explicitly revokes or stops the AI current task.',
  social:'The human greets or acknowledges the AI, without assigning a concrete action.',
  ...(pendingSignalSteps(context).length?{signal:'Giving the agreed start signal'}:{})}),
  choice('What conversational response does the human seek?',{none:'An action instruction, a report, or acknowledgement; no information question to answer.',social:'A greeting or checking whether the AI can hear or respond.',information:'An answer about a fact, status, reason, or explanation.'})],options);
 const responseNeed=speechAct==='question'&&selectedResponse==='none'?'information':selectedResponse;
 const kind={request:'assign',question:'keep',report:'self_role',cancel:'cancel',social:'keep',signal:'signal'}[speechAct];
 let key=kind;
 if(kind==='assign'){
  let [goal,sequence]=await client.choose(language,[choice('What action does the human ask the AI to perform?',{
   approach:'Move to a person, object or place, without operating a device.',
   activate_once:'Operate a lever or button once. Approaching that device to operate it is part of this action.',
   maintain_contact:'Stand on and keep holding a pressure plate, or change the conditions of that hold.',
   unsupported:'A different action, or no identifiable action for the AI.'}),
   choice('사용자가 말한 행동들의 순서는?',{
    single:'하나의 행동. 조작할 대상으로 접근하는 이동도 포함.',
    hold_join:'발판을 유지하다 조건이 되면 해제하고 합류.',
    other_sequence:'조작 후 다른 대상으로 이동하는 등 여러 독립 행동.',
    none:'행동 요청이 아님.'})],options);
  // One bounded re-evaluation with the original short action definitions.
  // Both views retain unsupported; recovery still needs target, condition,
  // whole-request and execution checks. Never retry until a positive answer.
  if(goal==='unsupported'&&sequence!=='other_sequence'&&sequence!=='none'){
   [goal]=await client.choose(language,[choice('사용자가 AI에게 맡기는 행동은? 조작할 대상에 접근하는 이동은 그 조작에 포함한다.',{
    approach:'사람이나 장소로 이동만',activate_once:'장치 한 번 조작',
    maintain_contact:'발판을 밟고 유지하거나 그 유지 조건 변경',unsupported:'그 외 행동 또는 불명확'})],options);
   client.diagnose?.('jev.goal_reassessment',{turn_id:context.turn_id,original:'unsupported',reassessed:goal});
  }
  if(sequence==='other_sequence'||sequence==='hold_join'&&goal!=='maintain_contact')return ask('unsupported_sequence');
  if(sequence==='none')return ask('interpretation_mismatch');
  if(goal==='unsupported')return ask();
  const entries=catalogue.filter(e=>e.goal===goal||e.key==='ask');
  // Keep forbidden referents visible for meaning selection; never silently
  // substitute a different operable object for the one the human named.
  const blocked=context.objects.filter(o=>['player','none'].includes(o.state?.interaction_actor)&&
   (goal==='activate_once'?['lever','button'].includes(o.state?.kind??o.kind):goal==='maintain_contact'&&['plate','pressure_plate'].includes(o.state?.kind??o.kind)));
  const targetChoices=Object.fromEntries(entries.map(e=>{
   const o=context.objects.find(o=>o.id===e.target_id);
   return [e.key,e.key==='ask'?'The target is missing or cannot be uniquely identified.':targetDescription(o,context.objects)];
  }));
  blocked.forEach((o,i)=>targetChoices['blocked'+i]=targetDescription(o,context.objects));
  if(Object.keys(targetChoices).length<2)return ask('unresolved_target');
  const targetQuestion=choice('Which target did the human name for this action?',targetChoices);
  [key]=await client.choose({...language,selected_action:goal},[targetQuestion],options);
  if(key==='ask'){
   // Resolve once against additional public spatial evidence before asking
   // the person. Keep the unresolved option; never force a target choice.
   const publicPositions=Object.fromEntries(context.objects.filter(o=>Array.isArray(o.position)).map(o=>[targetDescription(o,context.objects),o.position]));
   [key]=await client.choose({...language,selected_action:goal,public_positions:publicPositions},[targetQuestion],options);
   client.diagnose?.('jev.target_reassessment',{turn_id:context.turn_id,reassessed:key});
  }
  if(key.startsWith('blocked'))return ask('forbidden_target');
 }
 const selected=catalogue.find(e=>e.key===key);if(!selected||key==='ask')return ask('unresolved_target');
 const role={...clarification(context,text),intent:selected.intent,goal:selected.goal??'none',target_ids:selected.target_id?[selected.target_id]:[],question:'',
  turn_parts:{user_report:selected.intent==='self_role'?text:null,ai_request:['assign','cancel','signal'].includes(selected.intent)?text:null},
  response_need:responseNeed,reply:responseNeed==='none'?'quiet':'answer'};
 if(role.intent==='assign'){
  const hold=role.goal==='maintain_contact';
  const questions=[choice('행동을 시작할 시점은?',{immediate:'지금 시작하라는 요청. 별도 시작 신호를 기다리라는 조건 없음.',user_signal:'지금 시작하지 말고 나중에 따로 시작 신호를 줄 때까지 기다리라는 요청.'}),
   yesno('현재 사용자가 AI의 기존 유지 행동을 지금 즉시 놓아도 된다고 명시했는가? 미래 조건부 해제는 해당하지 않는다.')];
  if(hold)questions.push(choice('발판 유지의 종료 조건을 어떻게 정해야 하는가?',{preserve:'종료 조건을 새로 정하지 않았다. 기존 합의가 있으면 보존하고 없으면 계속 유지.',clear:'기존 종료 조건과 합류를 철회하고 추가 지시까지 계속 유지하라고 했다.',replace:'특정 상태가 되면 놓거나 목적을 마친 뒤 놓으라는 조건을 새로 정했다.'}),
   choice('발판에서 내려온 뒤 명시적으로 누구에게 합류하라고 했는가?',{none:'합류하라는 새로운 지시 없음',...Object.fromEntries(context.objects.filter(o=>o.state?.role==='player').map(o=>[o.id,`${o.label}에게 합류하라는 지시`]))}));
  const [activation,release,mode,join]=await client.choose(language,questions,options);
  role.activation=activation;role.release_current_hold=release==='yes';
  if(hold){
   const old=existingHold(context,selected.target_id);
   if(mode==='preserve'&&old)Object.assign(role,old);
   if(join&&join!=='none')role.join_player_id=join;
   if(mode==='replace'){
    const predicates=context.condition_catalog;
    if(!predicates.length||predicates.length>253)return ask('unresolved_conditions');
    const crit={none:'이 종류의 조건 없음',unsupported:'필요한 조건을 공개 상태로 표현할 수 없음',...Object.fromEntries(predicates.map(p=>[p.id,JSON.stringify(p)]))};
    // Two slots per group are a bounded representation, not arbitrary planning.
    // A separate full-coverage decision below must reject omitted clauses.
    const groups=['release','completion','safety'];
    const descriptions={release:'사용자가 명시한 해제 조건',completion:'협동 지원 목적의 달성 조건',safety:'발판을 놓아도 유지되는 영구적 개방이나 독립적 지지 조건. 단순 열림·활성·근접은 아님'};
    const qs=groups.flatMap(group=>[0,1].map(slot=>choice(`${descriptions[group]}에 해당하는 ${slot===0?'첫 번째':'두 번째 별개의'} 공개 조건은? 목록 순서로 고른다. 요청에 없으면 none. 목적을 임의로 만들지 않는다.`,crit)));
    const answers=await client.choose(state,qs,options);
    if(answers.includes('unsupported'))return ask('unresolved_conditions');
    const sets=groups.map((_,i)=>[...new Set(answers.slice(i*2,i*2+2).filter(x=>x!=='none'))]);
    role.release_on=sets[0];
    if(sets[1].length||sets[2].length){
     if(!sets[1].length||!sets[2].length)return ask('unresolved_conditions');
     role.hold_purpose={description:text,completion_on:sets[1],safe_release_on:sets[2]};
    }
    // A condition amendment preserves an existing agreed follow-up/purpose;
    // explicit withdrawals are selected as clear. Review catches contradictions.
    if(old){if(!role.join_player_id)role.join_player_id=old.join_player_id;if(!role.hold_purpose)role.hold_purpose=old.hold_purpose;}
    if(!role.release_on.length&&!role.hold_purpose)return ask('unresolved_conditions');
   }
   if(mode==='clear'){role.release_on=[];role.hold_purpose=null;role.join_player_id=null;}
  }
 }
 try{validateRoleIntent(role,context);}catch(e){return ask(role.goal==='maintain_contact'?'unresolved_conditions':'invalid_contract',{validation_error:e.code??e.message});}
 // These classifications cannot issue or alter an engine command. Do not ask
 // for action targets/end conditions merely to answer a question or report.
 if(['keep','self_role'].includes(role.intent))return role;
 const label=id=>{const o=context.objects.find(o=>o.id===id);return o?targetDescription(o,context.objects):id;};
 const condition=id=>context.condition_catalog.find(p=>p.id===id)?.description??JSON.stringify(context.condition_catalog.find(p=>p.id===id)?.condition);
 const actionText={approach:'move to',activate_once:'approach if needed and operate once',maintain_contact:'stand on and keep holding'};
 const interpretation=role.intent==='assign'?[
  `The human asks the AI to ${actionText[role.goal]} ${label(role.target_ids[0])}.`,
  role.activation==='immediate'?'Start now.':'Wait for a separate start signal from the human.',
  role.release_current_hold?'The human explicitly permits releasing the current hold now.':'No permission to release a different ongoing hold now.',
  ...(role.goal==='maintain_contact'?[
   role.release_on.length?`Release when: ${role.release_on.map(condition).join('; ')}.`:'No explicit release condition.',
   ...(role.hold_purpose?[`Purpose completion: ${role.hold_purpose.completion_on.map(condition).join('; ')}. Safe release: ${role.hold_purpose.safe_release_on.map(condition).join('; ')}.`]:[]),
   role.join_player_id?`After release, join ${label(role.join_player_id)}.`:'No follow-up movement.'
  ]:['Stop after this single action; no additional action is scheduled.'])
 ].join(' '):{cancel:'The human explicitly asks the AI to cancel its current task.',signal:'The human gives the agreed signal to start the pending AI task.'}[role.intent];
 const [covered]=await client.choose({current_user_text:text,interpretation},[yesno('Does this interpretation cover the ENTIRE user request accurately, without missing a condition, adding an instruction, or doing a follow-up too early?')],options);
 if(covered!=='yes')return ask('interpretation_mismatch',{interpretation});
 // Punctuation segmentation is language-neutral; Jev still interprets each
 // sentence. A later clause must not hide an earlier instruction/condition.
 const sentences=text.split(/(?<=[.!?。！？])\s*/u).filter(s=>s.trim());
 if(sentences.length>1){
  if(sentences.length>8)return ask('input_budget');
  for(const sentence of sentences){
   const [compatible]=await client.choose({current_user_text:sentence,proposed_complete_plan:interpretation},[
    choice('Is this sentence compatible with the plan? Check every AI instruction or condition in this sentence. Human self-reports need no AI action. Extra plan details may come from other sentences.',{
     yes:'Every AI instruction and condition in this sentence is included in the plan; nothing contradicts it.',
     no:'The plan omits or contradicts an AI instruction or condition in this sentence.'})],options);
   if(compatible!=='yes')return ask('interpretation_mismatch',{interpretation,sentence});
  }
 }
 return role;
}

export class JevActionModel {
 constructor(client){this.client=client;this.model=MODEL;this.url=client.url;this.probe=client.probe;this.diagnose=client.diagnose;}
 async scoreRoleCandidates({role,candidates}){
  // Compatibility with the existing v1 controller: binary admission, NOT a
  // second LLM ranking or a claimed confidence measurement.
  const legal=candidates.length===1&&role.target_ids.length===1&&candidates[0].target_id===role.target_ids[0]&&candidates[0].action===actions[role.goal];
  this.diagnose('jev.code_candidate_binding',{legal,count:candidates.length,role});
  return {scores:candidates.map(c=>({candidate_id:c.candidate_id,suitable:legal,suitability:legal?100:0}))};
 }
 async assessHoldPurpose(input,options){
  const answers=await this.client.choose(input,[yesno('Assuming only purpose.completion predicates become true, does the desired world outcome in purpose.description follow? Availability is not proof a person crossed.'),
   yesno('Do purpose.safety predicates express persistent or independently maintained availability after stopping contact? Mere currently open/active state or proximity does not establish this.')],options);
  return {supported:answers.every(a=>a==='yes'),question:answers.every(a=>a==='yes')?'':'목적을 마쳤고 발판을 놓아도 된다는 것을 어떤 상태로 확인하면 될까?'};
 }
 async cooperate(){throw Error('jev_requires_bound_user_turn');}
 async decide(){throw Error('jev_requires_bound_user_turn');}
}

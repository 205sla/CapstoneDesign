// Read-only status answers from coordinator-owned execution evidence. No map,
// object-name, candidate-selection or puzzle-rule knowledge belongs here.
export function executionStatusQuestion(text) {
  const value = text.trim().replace(/[.!?。！？\s]+$/u, '').replace(/\s+/gu, '');
  const asking = /[?？]\s*$/u.test(text) || /(?:니|나요)$/u.test(value);
  if (asking && /^(?:너|지금|아직|계속)*(?:(?:오는중|가는중|이동중|움직이는중)(?:이야|이니|인가요|이에요)?|(?:오고|가고|움직이고)있(?:어|니|나요|어요))$/u.test(value)) return 'motion';
  if (/^(?:(?:너|지금|이제))?(?:도착했(?:어|니|나요|어요)|도착한거야|다왔(?:어|니))$/u.test(value)) return 'arrival';
  if (/^(?:지금|이제)?(?:(?:조작|이동|작업|행동|요청한거|시킨거)(?:은|는|을|를|도)?)?(?:끝났(?:어|니|나요|어요)|다했(?:어|니|나요|어요)|완료됐(?:어|니|나요|어요))$/u.test(value)) return 'completion';
  if (/^(?:(?:너|지금))?(?:뭐하고있(?:어|니|나요|어요)|어디까지됐(?:어|니|나요|어요)|진행상태(?:는|알려줘)?)$/u.test(value)) return 'status';
  return null;
}

export function confirmedMotion(op) {
  return op?.status === 'running' && op.phase === 'moving' && op.result?.confirmed === true && !op.cancelRequested;
}

export function currentMotion(coordinator) {
  const { operation, task, context, epoch } = coordinator;
  if (!confirmedMotion(operation) || coordinator.closed || !task ||
      ['cancelling','cancelled','completed','failed','unknown'].includes(task.state)) return null;
  if (operation.task_id !== task.task_id || operation.task_epoch !== task.task_epoch ||
      (epoch !== undefined && epoch !== operation.task_epoch)) return null;
  return ['session_id', 'map_instance_id', 'observer_id'].every(k => operation[k] === context[k]) ? operation : null;
}

export function executionSpeech(coordinator, query = 'status') {
  const c = coordinator, task = c.task, admission = c.admission;
  const owned = c.operation && ['session_id', 'map_instance_id', 'observer_id'].every(k => c.operation[k] === c.context[k]);
  const op = owned ? c.operation : null;
  const persistent = op?.action.action === 'hold_plate' && op.action.arguments?.until === 'cancelled';
  const releaseProved = op?.result?.confirmed === true && op.result.stopped === true && op.result.released === true;
  let kind, text;
  const set = (k, t) => { kind = k; text = t; };
  if (c.closed) set('unknown', '지금은 내 상태를 확인할 수 없어.');
  else if (c.operation && !owned) set('unknown', '지금 내가 어디까지 했는지 확인할 수 없어.');
  else if (query==='motion' && currentMotion(c)) set('moving','응, 가고 있어.');
  else if(c.cooperation?.openQuestion) set('asking', '아직 확인할 게 있어. 새로 시작하진 않았어.');
  else if (query!=='operation_event' && ['assessing','provisional'].includes(admission?.state)) set('assessing', '지금 상황을 살펴보고 있어.');
  else if (['received','observing','deciding','checking','blocked'].includes(task?.state) && op?.task_id !== task.task_id)
    set('assessing', '어떻게 도울지 살펴보고 있어. 아직 시작하진 않았어.');
  else if (task?.state === 'cancelling' || (op?.cancelRequested && !['completed','cancelled','failed'].includes(op.status)))
    set('cancelling', '멈추려고 하고 있어. 아직 멈춘 건 확인하지 못했어.');
  else if (task?.state === 'asking') set('asking', '아직 확인할 게 있어. 새로 시작하진 않았어.');
  else if (task?.state === 'failed' && op?.task_id !== task.task_id) set('failed', '이번엔 시작하지 못했어.');
  else if (task?.state === 'cancelled' && op?.task_id !== task.task_id) set('cancelled', '그건 하지 않을게. 해냈다고 확인된 건 없어.');
  else if (persistent && ['completed','cancelled','failed'].includes(op.status) && (op.status === 'completed' || !releaseProved))
    set('unknown', '발판에서 내려왔는지는 아직 확인하지 못했어.');
  // A user cancellation advances the task epoch, while its validated stop ACK
  // still belongs to the owned operation's original epoch.
  else if (op?.task_id === task?.task_id && op?.cancelRequested && op.status === 'cancelled' && op.result?.confirmed && op.result?.stopped)
    set('stopped', op.result.released === true ? '멈췄어. 발판에서도 내려왔어.' : '멈췄어.');
  else if (op && (op.task_id !== task?.task_id || op.task_epoch !== task?.task_epoch))
    set('unknown', '지금 하려던 일이 어디까지 됐는지 확인하지 못했어.');
  else if (op?.status === 'completed' && op.result?.confirmed === true) {
    const r = op.result, action = op.action.action;
    if (action === 'move_to' && r.arrived === true) set('arrived', '목표 지점에 도착했어.');
    else if (action === 'ride_lift' && r.ai_boarded && r.ai_disembarked) set('disembarked',
      r.pair_at_stop && r.pair_boarded ? '우리 둘이 탄 채로 도착했고, 나는 내렸어.' : '리프트를 타고 목적지에서 내렸어.');
    else if (action === 'interact' && r.interaction_applied === true) set('interacted', '장치를 한 번 조작했어.');
    else if (action === 'occupy_plate' && r.plate_held === true) set('occupied', '발판에 올라서 자리를 잡았어.');
    else if (action === 'hold_plate' && op.action.arguments?.until !== 'cancelled' && r.player_passed === true && r.held_until_passage === true) set('passed', '네가 통과할 때까지 발판을 유지했어. 통과한 것도 확인했어.');
    else if (action === 'wait') set('waited', '기다리기로 한 시간만큼 기다렸어.');
    else set('unknown', '끝났는지는 아직 확인하지 못했어.');
    // A finished interaction does not prove a separate movement request arrived.
    if (query === 'arrival' && !['arrived','disembarked','unknown'].includes(kind))
      set(kind, text + ' 따로 도착 여부가 확인된 이동 결과는 없어.');
  } else if (op?.status === 'cancelled' && op.result?.confirmed === true && op.result?.stopped === true)
    set('stopped', op.result.released === true ? '멈췄어. 발판에서도 내려왔어.' : '멈췄어.');
  else if (op?.status === 'failed' && op.result?.confirmed === true) {
    const why = ({ move_request_failed: '가는 길을 확인하지 못해서', movement_failed: '이동이 중단돼서',
      interaction_precondition_failed: '거리나 시야 조건이 맞지 않아서', interaction_rejected: '장치가 조작을 받지 않아서',
      stage_respawn: '둘 다 복귀 지점으로 돌아와서', interaction_not_allowed: '내가 조작할 수 없는 대상이라서', target_changed: '대상이 도중에 바뀌어서',
      position_exchange: '서로 자리가 바뀌어서',
      device_changed: '장치 상태가 도중에 바뀌어서' })[op.error];
    set('failed', `${why ? why + ' ' : ''}하려던 걸 끝내지 못했어.`);
  }
  else if (['unknown', 'completed', 'cancelled', 'failed'].includes(op?.status)) set('unknown', '어디까지 됐는지 아직 확인하지 못했어.');
  else if (['accepted','running'].includes(op?.status)) {
    if (op.action.action === 'ride_lift' && op.result?.confirmed) {
      if (op.phase === 'waiting_rider' && op.result.ai_boarded) set('waiting_rider','나는 탔어. 네가 타기를 기다리고 있어.');
      else if (op.phase === 'leaving_lift') set('leaving_lift','리프트가 도착했어. 이제 내릴게.');
      else if (op.result.ai_boarded) set('riding_lift',op.result.pair_boarded?'같이 탔어.':'나는 리프트에 탔어.');
      else set('boarding_lift',op.phase==='waiting_lift'?'리프트가 돌아오길 기다리고 있어.':'리프트에 타려고 해.');
    } else if (['holding','waiting_for_player'].includes(op.phase) && op.result?.plate_held === true)
      set('holding', '발판을 계속 밟고 있어.');
    else if (op.status === 'accepted') set('ready', op.action.action === 'move_to' ? '이제 가려고 해.' : '이제 해볼게.');
    else if (currentMotion(c)) set('moving', '응, 가고 있어.');
    else if (op.action.action === 'move_to' || op.phase === 'moving' || op.phase == null)
      set('ready', '아직 움직이는 건 확인이 안 돼.');
    else set('running', '하고 있어. 아직 끝나지는 않았어.');
  } else if (op?.status === 'dispatching') set('dispatching', '이제 시작하려고 해.');
  else if (task?.state === 'cancelled') set('cancelled', '그건 하지 않을게. 해냈다고 확인된 건 없어.');
  else if (task?.state === 'unknown') set('unknown', '어디까지 됐는지 아직 확인하지 못했어.');
  else set('idle', query === 'motion' ? '아직 여기 있어.' : '지금은 아무것도 하고 있지 않아.');
  const key = JSON.stringify([c.context.session_id, c.context.map_instance_id, c.context.observer_id,
    task?.task_id, task?.task_epoch, admission?.task_id, op?.operation_id, kind, text]);
  // Task-level facts must never borrow the most recently retained operation.
  // A confirmed stop is the one deliberate epoch transition: the engine ACK
  // still belongs to the cancelled operation's original task epoch.
  const sameTask=op&&task&&op.task_id===task.task_id;
  const operationOwned=sameTask&&(op.task_epoch===task.task_epoch||
    (op.cancelRequested&&['cancelling','stopped','unknown'].includes(kind)));
  return { key, kind, text, query, task_id: task?.task_id ?? null, task_epoch:task?.task_epoch??null,
    evidence_scope:operationOwned?'operation':'task', operation_id:operationOwned?op.operation_id:null };
}

// Conservative transcript evidence for a bounded notification retry, not a
// general semantic judge or proof of physical speaker playback.
export function spokenExecutionFact(kind, text, context = {}) {
  // Elliptical answers are meaningful only for a matching yes/no status query
  // whose current engine evidence is already terminal. Never turn an ACK into
  // success, or use these shortcuts for unsolicited completion notifications.
  if (context.reason === 'status_query' && !/[?？]|아직|않|못|안\s|없|예정|할게|하면|되면/u.test(text)) {
    const parts = text.split(/[.!。！\n]/u).map(s => s.trim());
    if (context.query === 'completion' && ['arrived','interacted','occupied','passed','waited'].includes(kind) &&
        parts.some(s => /^(?:(?:응|네|예|맞아|맞아요)[,\s]*)?(?:(?:이미|방금)\s*)?(?:끝났(?:어|어요|습니다)|다\s*했(?:어|어요|습니다)|완료(?:됐|했)(?:어|어요|습니다))$/u.test(s))) return true;
    if (context.query === 'arrival' && kind === 'arrived' &&
        parts.some(s => /^(?:응|네|예|맞아|맞아요)[,\s]*(?:(?:지금|이미)\s*)?(?:여기|거기)(?:에|서|에서)?\s*(?:(?:그대로|계속|가만히)\s*)?(?:(?:서|와)\s*)?있(?:어|습니다)$/u.test(s))) return true;
  }
  const sentences = text.split(/[.!。！\n]/u).map(t => t.trim()).filter(Boolean);
  return sentences.some(s => {
    if (/[?？]/u.test(s)) return false;
    if (kind === 'moving' && /않|아니|(?:안|못)\s*(?:가|오|움직|걷|이동)/u.test(s)) return false;
    if (kind === 'idle' && context.query === 'motion' &&
        /(?:움직이|출발하)(?:지|진)\s*않|(?:여기|거기)(?:서|에|에서)?\s*(?:그대로\s*)?(?:기다리고\s*)?있/u.test(s)) return true;
    if (['arrived','interacted','occupied','passed','waited','stopped'].includes(kind) && /아직|않|못|안\s|없|예정|할게|하면|되면/u.test(s)) return false;
    if (kind === 'arrived' && /(?:너|네가|플레이어)(?:는|가|도)?\s/u.test(s)) return false;
    if (kind === 'failed' && /아직|예정|할게|하면|되면|수도|것\s*같|실패하지\s*않|(?:못한|안\s*된)\s*(?:건|게)\s*아니|말할\s*수\s*없|지만.*(?:성공|완료)/u.test(s)) return false;
    const patterns = {
      arrived: /도착했|도착해\s*있|도착해서[^.!?]{0,30}있(?:어|습니다)|도착한\s*상태|(?:앞|지점|목표|여기)(?:에|까지|으로)\s*(?:왔|와\s*있)|다\s*왔|이동.*(?:완료(?:했|됐|되었)|끝났|마쳤|끝냈)|(?:앞|목표\s*지점|목적지)(?:이야|입니다|(?:에|에서)\s*(?:(?:지금|이미|계속|그대로)\s*)?(?:(?:서|와)\s*)?있(?:어|습니다))/u,
      interacted: /(?:조작|상호작용)(?:을|은|는)?\s*(?:(?:한\s*번|방금|이미|다)\s*){0,3}했|작동시켰|작동했|눌렀|당겼|(?:조작|상호작용).*?(?:완료(?:됐|되었|했)|마쳤|끝났|끝냈)/u,
      occupied: /자리.*잡았|점유했|밟고\s*있/u, passed: /통과.*(?:확인|마쳤|완료)|유지.*(?:마쳤|완료)/u,
      waited: /대기.*(?:끝났|완료|마쳤)|기다렸/u, stopped: /멈췄|정지.*확인|멈춘.*확인/u,
      moving: /(?:이동\s*중|(?:가고|오고|움직이고)\s*있)(?!지\s*않)/u, running: /진행\s*중|아직.*(?:완료.*않|끝나지)/u,
      holding: /유지.*있|밟고\s*있/u, assessing: /확인.*있|살펴보고\s*있|판단\s*중|아직.*시작.*않/u,
      dispatching: /시작.*확인.*(?:기다|않)|시작하려고/u, ready: /시작할게|이제\s*(?:가려고|해볼게)|아직.*(?:시작|움직).*?(?:않|못|안\s*돼)/u, cancelling: /멈추는\s*중|멈추려고|정지.*기다/u,
      cancelled: /취소됐|취소했|하지\s*않을게/u, failed: /못\s*했|실패\s*했|안\s*됐|안\s*되었|(?:완료|처리|작동|조작)(?:가|이|는|를)?\s*되지\s*않았|하지\s*못/u, unknown: /확인.*(?:못|없|않)|근거.*부족/u,
      idle: /진행.*없|아무.*안|작업.*없/u, asking: /확인.*필요|아직.*시작.*않/u,
    };
    return patterns[kind]?.test(s) ?? false;
  });
}

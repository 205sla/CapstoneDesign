// Read-only status answers from coordinator-owned execution evidence. No map,
// object-name, candidate-selection or puzzle-rule knowledge belongs here.
export function executionStatusQuestion(text) {
  const value = text.trim().replace(/[.!?。！？\s]+$/u, '').replace(/\s+/gu, '');
  if (/^(?:(?:너|지금|이제))?(?:도착했(?:어|니|나요|어요)|도착한거야|다왔(?:어|니))$/u.test(value)) return 'arrival';
  if (/^(?:지금|이제)?(?:(?:조작|이동|작업|행동|요청한거|시킨거)(?:은|는|을|를|도)?)?(?:끝났(?:어|니|나요|어요)|다했(?:어|니|나요|어요)|완료됐(?:어|니|나요|어요))$/u.test(value)) return 'completion';
  if (/^(?:(?:너|지금))?(?:뭐하고있(?:어|니|나요|어요)|어디까지됐(?:어|니|나요|어요)|진행상태(?:는|알려줘)?)$/u.test(value)) return 'status';
  return null;
}

export function executionSpeech(coordinator, query = 'status') {
  const c = coordinator, task = c.task, admission = c.admission;
  const owned = c.operation && ['session_id', 'map_instance_id'].every(k => c.operation[k] === c.context[k]);
  const op = owned ? c.operation : null;
  let kind, text;
  const set = (k, t) => { kind = k; text = t; };
  if (c.closed) set('unknown', '지금은 작업 상태를 확인할 수 없어.');
  else if (c.operation && !owned) set('unknown', '현재 세션의 실행 결과가 아직 확인되지 않았어.');
  else if (admission?.state === 'assessing') set('assessing', '새 요청을 확인하고 있어.');
  else if (['received','observing','deciding','checking','blocked'].includes(task?.state) && op?.task_id !== task.task_id)
    set('assessing', '요청을 확인하고 있어. 아직 새 행동은 시작하지 않았어.');
  else if (task?.state === 'cancelling' || (op?.cancelRequested && !['completed','cancelled','failed'].includes(op.status)))
    set('cancelling', '멈추는 중이야. 정지가 확인되면 알려줄게.');
  else if (task?.state === 'asking') set('asking', '아직 확인이 필요한 내용이 있어. 행동은 시작하지 않았어.');
  else if (task?.state === 'failed' && op?.task_id !== task.task_id) set('failed', '이번 요청을 실행하지 못했어.');
  else if (task?.state === 'cancelled' && op?.task_id !== task.task_id) set('cancelled', '요청은 취소됐어. 확인된 실행 완료 결과는 없어.');
  // A user cancellation advances the task epoch, while its validated stop ACK
  // still belongs to the owned operation's original epoch.
  else if (op?.task_id === task?.task_id && op?.cancelRequested && op.status === 'cancelled' && op.result?.confirmed && op.result?.stopped)
    set('stopped', '멈춘 것을 확인했어.');
  else if (op && (op.task_id !== task?.task_id || op.task_epoch !== task?.task_epoch))
    set('unknown', '현재 작업의 실행 결과가 아직 확인되지 않았어.');
  else if (op?.status === 'completed' && op.result?.confirmed === true) {
    const r = op.result, action = op.action.action;
    if (action === 'move_to' && r.arrived === true) set('arrived', '목표 지점에 도착했어.');
    else if (action === 'interact' && r.interaction_applied === true) set('interacted', '요청한 대상을 한 번 조작했어.');
    else if (action === 'occupy_plate' && r.plate_held === true) set('occupied', '요청한 지점에 들어가서 자리를 잡았어.');
    else if (action === 'hold_plate' && r.player_passed === true && r.held_until_passage === true) set('passed', '네가 통과할 때까지 유지하는 작업을 마쳤어.');
    else if (action === 'wait') set('waited', '요청한 대기가 끝났어.');
    else set('unknown', '완료 보고는 받았지만 실제 결과를 확인할 근거가 부족해.');
    // A finished interaction does not prove a separate movement request arrived.
    if (query === 'arrival' && kind !== 'arrived' && kind !== 'unknown')
      set(kind, text + ' 따로 도착 여부가 확인된 이동 결과는 없어.');
  } else if (op?.status === 'cancelled' && op.result?.confirmed === true && op.result?.stopped === true)
    set('stopped', '멈춘 것을 확인했어.');
  else if (op?.status === 'failed' && op.result?.confirmed === true) {
    const why = ({ move_request_failed: '가는 길을 확인하지 못해서', movement_failed: '이동이 중단돼서',
      interaction_precondition_failed: '거리나 시야 조건이 맞지 않아서', interaction_rejected: '장치가 조작을 받지 않아서',
      interaction_not_allowed: '내가 조작할 수 없는 대상이라서', target_changed: '대상이 도중에 바뀌어서',
      device_changed: '장치 상태가 도중에 바뀌어서' })[op.error];
    set('failed', `${why ? why + ' ' : ''}요청한 행동을 완료하지 못했어.`);
  }
  else if (['unknown', 'completed', 'cancelled', 'failed'].includes(op?.status)) set('unknown', '실행 결과가 아직 확인되지 않았어.');
  else if (['accepted','running'].includes(op?.status)) {
    if (['holding','waiting_for_player'].includes(op.phase) && op.result?.plate_held === true)
      set('holding', '요청한 자리를 유지하고 있어. 아직 전체 작업은 끝나지 않았어.');
    else if (op.action.action === 'move_to') set('moving', '아직 이동 중이야. 도착하면 알려줄게.');
    else set('running', '요청한 행동을 진행 중이야. 아직 완료되지는 않았어.');
  } else if (op?.status === 'dispatching') set('dispatching', '행동을 요청했고 시작 확인을 기다리고 있어.');
  else if (task?.state === 'cancelled') set('cancelled', '요청은 취소됐어. 확인된 실행 완료 결과는 없어.');
  else if (task?.state === 'unknown') set('unknown', '실행 결과가 아직 확인되지 않았어.');
  else set('idle', '지금 진행 중인 행동이나 확인된 완료 결과는 없어.');
  const key = JSON.stringify([c.context.session_id, c.context.map_instance_id, c.context.observer_id,
    task?.task_id, task?.task_epoch, admission?.task_id, op?.operation_id, kind, text]);
  return { key, kind, text, query, task_id: task?.task_id ?? null, operation_id: op?.operation_id ?? null };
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
    if (['arrived','interacted','occupied','passed','waited','stopped'].includes(kind) && /아직|않|못|안\s|없|예정|할게|하면|되면/u.test(s)) return false;
    if (kind === 'arrived' && /(?:너|네가|플레이어)(?:는|가|도)?\s/u.test(s)) return false;
    if (kind === 'failed' && /아직|예정|할게|하면|되면|수도|것\s*같|실패하지\s*않|(?:못한|안\s*된)\s*(?:건|게)\s*아니|말할\s*수\s*없|지만.*(?:성공|완료)/u.test(s)) return false;
    const patterns = {
      arrived: /도착했|도착해\s*있|도착해서[^.!?]{0,30}있(?:어|습니다)|도착한\s*상태|(?:앞|지점|목표|여기)(?:에|까지|으로)\s*(?:왔|와\s*있)|다\s*왔|이동.*(?:완료(?:했|됐|되었)|끝났|마쳤|끝냈)|(?:앞|목표\s*지점|목적지)(?:이야|입니다|(?:에|에서)\s*(?:(?:지금|이미|계속|그대로)\s*)?(?:(?:서|와)\s*)?있(?:어|습니다))/u,
      interacted: /(?:조작|상호작용)(?:을|은|는)?\s*(?:(?:한\s*번|방금|이미|다)\s*){0,3}했|작동시켰|작동했|눌렀|당겼|(?:조작|상호작용).*?(?:완료(?:됐|되었|했)|마쳤|끝났|끝냈)/u,
      occupied: /자리.*잡았|점유했|밟고\s*있/u, passed: /통과.*(?:확인|마쳤|완료)|유지.*(?:마쳤|완료)/u,
      waited: /대기.*(?:끝났|완료|마쳤)|기다렸/u, stopped: /멈췄|정지.*확인|멈춘.*확인/u,
      moving: /이동\s*중|아직.*(?:가고|도착.*않)/u, running: /진행\s*중|아직.*(?:완료.*않|끝나지)/u,
      holding: /유지.*있|밟고\s*있/u, assessing: /확인.*있|판단\s*중|아직.*시작.*않/u,
      dispatching: /시작.*확인.*기다|접수.*기다/u, cancelling: /멈추는\s*중|정지.*기다/u,
      cancelled: /취소됐|취소했/u, failed: /못\s*했|실패\s*했|안\s*됐|안\s*되었|(?:완료|처리|작동|조작)(?:가|이|는|를)?\s*되지\s*않았|하지\s*못/u, unknown: /확인.*(?:못|없|않)|근거.*부족/u,
      idle: /진행.*없|아무.*안|작업.*없/u, asking: /확인.*필요|아직.*시작.*않/u,
    };
    return patterns[kind]?.test(s) ?? false;
  });
}

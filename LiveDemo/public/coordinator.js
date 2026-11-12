const el = (id) => document.getElementById(id);
const names = { received: '접수', observing: '최신 관측 조회', deciding: '행동 판단 중', checking: '실행 조건 확인',
  dispatching: '실행 전송·접수 미확인', accepted: '엔진 접수', running: '진행 중', asking: '확인 질문', awaiting_intent: '다음 행동 선택 중',
  completed: '실제 결과 확인·완료', failed: '실패', unknown: '결과 미확인', cancelling: '취소 확인 대기', cancelled: '취소', blocked: '이전 작업 확인 대기', unchanged: '새 행동 요청 없음' };
const phases = { moving: '이동', holding: '발판 접촉·유지', waiting_for_player: '발판 유지·플레이어 통과 대기', waiting: '대기' };
const deliveryNames = { context_sent: '전달 중', context_accepted: '문맥 수신 확인', context_rejected: '문맥 전달 거부', context_unconfirmed: '문맥 수신 미확인' };
async function post(path, body = {}) {
  el('error').textContent = '';
  try {
    const result = await fetch(`/api/game/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await result.json(); if (!result.ok) throw new Error(data.error);
  } catch (error) { el('error').textContent = error.message; }
}
el('request-form').addEventListener('submit', async (event) => {
  event.preventDefault(); el('submit').disabled = true;
  try { await post('request', { command_id: crypto.randomUUID(), text: el('request').value }); }
  finally { el('submit').disabled = false; }
});
el('cancel').onclick = () => post('cancel');
el('restart').onclick = () => post('restart');
for (const button of document.querySelectorAll('[data-phase]')) button.onclick = () => post('mock-event', { phase: button.dataset.phase });
const events = new EventSource('/api/events');
events.onmessage = ({ data }) => {
  const game = JSON.parse(data).game; if (!game) return;
  const task = game.state?.task, draft = game.dialogue?.draft;
  el('mode').textContent = `모드: ${game.mode} · 관측/실행: ${game.evidence} · 행동 모델: ${game.model}`;
  el('task-state').textContent = task ? `${names[task.state] || task.state}${task.phase ? ' · ' + phases[task.phase] : ''}${task.question ? ': ' + task.question : ''}${task.error ? ' · ' + task.error : ''}` : '작업 없음';
  const proposed = game.state?.proposed_request;
  if (proposed && proposed.state !== 'asking') el('task-state').textContent += proposed.state === 'assessing' ?
    ' · 새 요청 확인 중' : proposed.state === 'awaiting_intent' ? ' · 다음 행동 선택 중' : proposed.state === 'failed' ? ' · 새 요청 판단 실패, 기존 행동 유지' : ' · 기존 행동 유지';
  el('mock-controls').hidden = game.mode !== 'mock';
  const request = game.dialogue?.last_request;
  el('draft').textContent = draft ? `듣고 있습니다: ${draft.text}` : request ? `전달한 지시: ${request.text}` : '음성 지시를 기다리고 있습니다.';
  el('delivery').textContent = game.dialogue?.delivery ? `음성 문맥 전달: ${deliveryNames[game.dialogue.delivery]} (음성 재생 완료와 별도)` : '';
  el('events').textContent = (game.state?.history || []).map((e) => `${e.at} ${e.task_id.slice(0, 8)} ${names[e.state] || e.state} ${phases[e.phase] || ''} ${e.error || ''}`).join('\n');
  el('details').textContent = JSON.stringify(game.state, null, 2);
};
events.onerror = () => { el('error').textContent = '서버 연결이 끊겼습니다. 실행 결과를 확인해야 합니다.'; };
window.addEventListener('pagehide', () => events.close());

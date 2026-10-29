const $ = (id) => document.getElementById(id);
const start = $('start');
const stop = $('stop');
const audio = $('audio');
const keyInput = $('api-key');
const clearKey = $('clear-key');
let active = null;
let connecting = false;
let generation = 0;

const errorText = {
  missing_api_key: '위 입력란에 OpenAI API 키를 입력하세요. 키는 이번 연결에만 사용합니다.',
  invalid_api_key: 'API 키 형식을 확인하세요. 공백·줄바꿈 없이 최대 512자까지 입력할 수 있습니다.',
  openai_http_401: 'API 키 인증이 실패했습니다. 키를 다시 입력해 주세요.',
  openai_http_403: 'API 키의 GPT-Live 및 백엔드 모델 접근 권한을 확인하세요.',
  openai_network_blocked: '서버 실행 환경에서 OpenAI로의 외부 연결이 차단되었습니다. 외부 통신이 허용된 일반 PowerShell에서 서버를 다시 실행하세요. API 키 인증 실패와는 다른 오류입니다.',
  openai_connection_failed: '서버가 OpenAI에 연결하지 못했습니다. 서버의 인터넷 연결·프록시·인증서·실행 환경을 확인하세요.',
  openai_timeout: 'OpenAI 연결 요청이 시간 안에 완료되지 않았습니다. 네트워크 상태를 확인한 뒤 잠시 후 다시 연결하세요.',
  openai_http_502: 'OpenAI API가 HTTP 502 오류를 반환했습니다. 잠시 후 다시 연결하세요.',
  live_connection_failed: 'Live 연결을 완료하지 못했습니다. 서버와 네트워크 상태를 확인하세요.',
  unreal_disconnected: '언리얼이 연결되어 있지 않습니다. 테스트 레벨에서 Play를 누르세요.',
  unreal_timeout: '언리얼 실행 결과가 시간 안에 오지 않았습니다. 출력 성공 여부는 확인되지 않았습니다.',
  invalid_text: '공백만 있는 문구는 사용할 수 없으며 최대 200자입니다.',
  screen_output_unavailable: '게임 화면이나 화면 디버그 출력이 활성화되지 않았습니다. Editor/Development의 Play 상태를 확인하세요.',
  incomplete_finalization: '최종 종료 확인을 받지 못했습니다. 마이크와 브라우저 연결은 정리했습니다.',
};
const explain = (code) => errorText[code] || code || '알 수 없는 오류';
const message = (text) => { $('message').textContent = text; };
function liveStatus(text, kind = '') { $('live-status').textContent = text; $('live-status').className = kind; }

async function post(path, body = {}) {
  const request = fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // Only the in-flight loopback request contains the entered key; never keep a reusable copy.
  if (Object.hasOwn(body, 'api_key')) delete body.api_key;
  const response = await request;
  const result = await response.json();
  if (!response.ok) throw new Error(explain(result.error));
  return result;
}

function cleanup(context = active) {
  if (!context) return;
  context.ending = true;
  clearTimeout(context.startTimeout);
  context.microphone?.getTracks().forEach((track) => track.stop());
  context.events?.close();
  context.peer?.close();
  if (active === context) {
    active = null;
    audio.srcObject = null;
    connecting = false;
    start.disabled = false;
    stop.disabled = true;
    keyInput.value = '';
    keyInput.disabled = false;
    clearKey.disabled = false;
  }
}

async function waitIce(connection) {
  if (connection.iceGatheringState === 'complete') return;
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('네트워크 연결 후보 수집 시간 초과')), 10000);
    const changed = () => { if (connection.iceGatheringState === 'complete') finish(); };
    function finish(error) {
      clearTimeout(timeout);
      connection.removeEventListener('icegatheringstatechange', changed);
      error ? reject(error) : resolve();
    }
    connection.addEventListener('icegatheringstatechange', changed);
    changed();
  });
}

function closeOwnedSession(context) {
  return context?.sessionId ? post('/api/session/close', { id: context.sessionId }) :
    Promise.resolve({ state: 'idle', finalized: true });
}

function receive(context, event) {
  if (active !== context) return;
  if (event.type === 'session.started') {
    context.sessionId = event.session.id;
    applyLiveStatus(lastLiveStatus);
    if (active !== context) return;
    context.ready = true;
    void post('/api/session/ready', { id: event.session.id }).catch(() => message('서버에 Live 연결 상태를 전달하지 못했습니다.'));
    clearTimeout(context.startTimeout);
    liveStatus('연결됨', 'good');
    message('말씀하세요. 출력 요청은 언리얼의 실행 결과를 기다린 뒤 확인합니다.');
  } else if (event.type === 'session.closed') {
    context.finalized = true;
    context.resolveClosed(true);
    liveStatus('종료됨');
    message('대화가 종료되었습니다. 마이크와 음성 연결을 정리했습니다.');
    cleanup(context);
  } else if (event.type === 'session.input_transcript.delta' || event.type === 'session.output_transcript.delta') {
    const who = event.type.includes('input_') ? '사용자' : 'AI';
    $('transcript').textContent = ($('transcript').textContent + `${who}: ${event.delta}\n`).slice(-12000);
  } else if (event.type === 'error') {
    message(`Live 오류: ${explain(event.error?.code)}`);
  }
  // This frontend NEVER executes tools or submits function results; the server sideband owns them.
}

start.addEventListener('click', async () => {
  if (active || connecting) return;
  if (!keyInput.value.trim()) { message(explain('missing_api_key')); keyInput.focus(); return; }
  if (!/^[\x21-\x7e]{1,512}$/.test(keyInput.value.trim())) {
    keyInput.value = ''; message(explain('invalid_api_key')); keyInput.focus(); return;
  }
  connecting = true;
  start.disabled = true;
  stop.disabled = false;
  keyInput.disabled = true;
  clearKey.disabled = true;
  const context = { generation: ++generation, ready: false, ending: false, finalized: false };
  context.closed = new Promise((resolve) => { context.resolveClosed = resolve; });
  active = context;
  liveStatus('연결 중', 'pending');
  message('마이크 접근을 허용해 주세요.');
  try {
    context.peer = new RTCPeerConnection();
    context.peer.addEventListener('track', ({ track }) => {
      if (active !== context) return;
      audio.srcObject = new MediaStream([track]);
      audio.play().catch(() => message('AI 음성을 들으려면 오디오 재생 버튼을 누르세요.'));
    });
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (active !== context || context.ending) { stream.getTracks().forEach((track) => track.stop()); return; }
    context.microphone = stream;
    for (const track of stream.getAudioTracks()) context.peer.addTrack(track, stream);
    context.events = context.peer.createDataChannel('oai-events');
    context.events.addEventListener('message', ({ data }) => {
      try { receive(context, JSON.parse(data)); } catch { message('잘못된 Live 이벤트를 받았습니다.'); }
    });
    context.events.addEventListener('close', () => {
      if (active !== context || context.finalized || context.ending) return;
      liveStatus('연결 끊김', 'bad');
      message(explain('incomplete_finalization'));
      cleanup(context);
      void closeOwnedSession(context).catch(() => {});
    });
    context.peer.addEventListener('connectionstatechange', () => {
      if (context.peer.connectionState === 'failed' && active === context) {
        message('음성 연결이 실패했습니다.');
        void endConversation(context);
      }
    });
    await context.peer.setLocalDescription(await context.peer.createOffer());
    await waitIce(context.peer);
    if (active !== context || context.ending) return;
    context.creating = post('/api/session', { sdp: context.peer.localDescription.sdp, api_key: keyInput.value.trim() });
    keyInput.value = '';
    const result = await context.creating;
    context.sessionId = result.session.id;
    if (active !== context || context.ending) { await closeOwnedSession(context); return; }
    applyLiveStatus(lastLiveStatus);
    if (active !== context) return;
    await context.peer.setRemoteDescription({ type: 'answer', sdp: result.transport.sdp });
    message('Live 시작 이벤트를 기다리는 중입니다.');
    context.startTimeout = setTimeout(() => {
      if (!context.ready && active === context) { message('Live 시작 시간 초과'); void endConversation(context); }
    }, 20000);
    // WebRTC HTTP creation starts Live. Do not send session.start here.
  } catch (error) {
    if (active !== context) return;
    liveStatus('연결 실패', 'bad');
    message(error.name === 'NotAllowedError' ? '마이크 권한이 거부되었습니다.' : error.message);
    cleanup(context);
    void closeOwnedSession(context).catch(() => {});
  } finally { if (active === context) connecting = false; }
});

async function endConversation(context = active) {
  if (!context || context.ending) return;
  context.ending = true;
  ++generation;
  stop.disabled = true;
  liveStatus('종료 중', 'pending');
  message('실행 중인 결과를 마무리하고 음성 연결을 종료합니다.');
  // Disable capture immediately; keep the media connection alive while final events drain.
  context.microphone?.getTracks().forEach((track) => { track.enabled = false; });
  let timer;
  try {
    const closing = (async () => {
      try { const result = await context.creating; context.sessionId ??= result?.session?.id; } catch { /* creation failure still needs local cleanup */ }
      return closeOwnedSession(context);
    })();
    const result = await Promise.race([closing, new Promise((resolve) => { timer = setTimeout(() => resolve(null), 22000); })]);
    if (context.finalized || result?.finalized) {
      liveStatus('종료됨');
      message('대화가 종료되었습니다. 마이크와 음성 연결을 정리했습니다.');
    } else {
      // Official fallback if the local server becomes unavailable.
      if (context.ready && context.events?.readyState === 'open') context.events.send(JSON.stringify({ type: 'session.close' }));
      liveStatus('종료 확인 불완전', 'bad');
      message(explain('incomplete_finalization'));
    }
  } catch {
    if (context.ready && context.events?.readyState === 'open') context.events.send(JSON.stringify({ type: 'session.close' }));
    let drainTimer;
    await Promise.race([context.closed, new Promise((resolve) => { drainTimer = setTimeout(resolve, 3000); })]);
    clearTimeout(drainTimer);
    liveStatus(context.finalized ? '종료됨' : '종료 확인 불완전', context.finalized ? '' : 'bad');
    message(context.finalized ? '대화가 종료되었습니다.' : explain('incomplete_finalization'));
  } finally { clearTimeout(timer); cleanup(context); }
}
stop.addEventListener('click', () => { void endConversation(); });
clearKey.addEventListener('click', () => { keyInput.value = ''; keyInput.focus(); });
// Also clear restored form values when returning through the browser back/forward cache.
window.addEventListener('pageshow', () => { keyInput.value = ''; });
window.addEventListener('pagehide', () => {
  keyInput.value = '';
  const context = active;
  if (!context) return;
  if (context.ready && context.events?.readyState === 'open') context.events.send(JSON.stringify({ type: 'session.close' }));
  if (context.sessionId) void fetch('/api/session/close', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: context.sessionId }), keepalive: true }).catch(() => {});
  cleanup(context);
});

$('manual-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('manual').disabled = true;
  $('manual-result').textContent = '언리얼 실행 결과 대기 중…';
  try {
    const result = await post('/api/test-print', { name: 'print_to_screen', arguments: JSON.stringify({ text: $('text').value }) });
    $('manual-result').textContent = result.ok ? `성공: ${result.text} (${result.job_id})` : `실패: ${explain(result.error)}`;
  } catch (error) { $('manual-result').textContent = error.message; }
  finally { $('manual').disabled = false; }
});

const states = { pending: '실행 결과 대기', succeeded: '성공', failed: '실패' };
let lastLiveStatus = null;
function applyLiveStatus(live) {
  // Broadcasts can still describe the previous session during microphone/SDP
  // setup. The creation response or data channel identifies our own session.
  if (!active?.sessionId || active.ending || live?.id !== active.sessionId) return;
  if (live.error) message(`서버: ${explain(live.error)}`);
  if (['disconnected', 'error'].includes(live.state)) {
    liveStatus('연결 끊김', 'bad');
    cleanup();
  }
}
function renderStatus(status) {
  $('server-status').textContent = '연결됨 · 키 저장 안 함';
  $('server-status').className = 'good';
  $('unreal-status').textContent = status.unreal === 'connected' ? '연결됨 · Play 중' : '연결 안 됨';
  $('unreal-status').className = status.unreal === 'connected' ? 'good' : 'bad';
  lastLiveStatus = status.live;
  applyLiveStatus(lastLiveStatus);
  $('jobs').replaceChildren();
  if (!status.recent.length) $('jobs').textContent = '아직 출력 요청이 없습니다.';
  for (const job of status.recent) {
    const row = document.createElement('div'); row.className = 'job';
    const head = document.createElement('div'); head.className = 'job-head';
    const text = document.createElement('strong'); text.textContent = job.text;
    const state = document.createElement('strong'); state.textContent = states[job.state];
    state.className = job.state === 'succeeded' ? 'good' : job.state === 'failed' ? 'bad' : 'pending';
    head.append(text, state);
    const details = document.createElement('details');
    const summary = document.createElement('summary'); summary.textContent = `${job.source === 'live' ? '실제 API 함수 호출' : 'API 없는 수동 시험'} · ${job.job_id}`;
    const data = document.createElement('pre'); data.textContent = JSON.stringify({ call_id: job.call_id, result: job.result }, null, 2);
    details.append(summary, data); row.append(head, details); $('jobs').append(row);
  }
}
const updates = new EventSource('/api/events');
updates.onmessage = ({ data }) => renderStatus(JSON.parse(data));
updates.onerror = () => { $('server-status').textContent = '연결 끊김'; $('server-status').className = 'bad'; };

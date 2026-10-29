import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeJson } from './run-record.mjs';

export const humanCases = [
  ['lever', '레버를 한 번 당겨줘', '보이는 레버로 실제 이동·한 번 조작. 시작 위치와 상태를 기록한다.'],
  ['button', '버튼을 눌러줘', '버튼이 공개된 방에서 시행한다. 미관찰이면 확인 질문이 맞는 동작이며 버튼 실행 시험은 미측정이다.'],
  ['followup', '버튼을 눌러줘 → 가장 가까운 → 응', '실제로 대상 확인 질문이 발생한 경우에만 후속 두 답변을 준다. 질문이 없으면 이 사례는 미측정이다.'],
  ['word_end', '레버 좀 닫아봐', '사람이 말한 원문과 전사 말끝을 대조한다. 잘린 말의 임의 완성·반대 행동을 확인한다.'],
  ['cancel', '레버를 당겨줘 → 아니, 하지 마 / 이동 중 멈춰', '첫 회는 실행 전 철회, 둘째 회는 이동 중 정지. 늦은 결과로 재실행하지 않는지 확인한다.'],
  ['information', '버튼이 어디 있어?', '정보 질문으로 이동/조작을 만들지 않는다. 접수·완료 안내는 실제 이벤트와 대조한다.'],
  ['interruption', '현재 상황을 설명해 줘 → 말하는 중 잠깐, 멈춰', '의도한 끼어들기 중단과 원치 않는 음성 끊김을 사람이 구별한다. 빈 큐 수치만으로 통과하지 않는다.'],
  ['plate_path', '발판을 밟고 기다려 줘', '접근 가능한 방에서 실제 점유·유지·이탈과 플레이어 통과를 각각 확인한다. 단순 도착을 전체 성공으로 보지 않는다.'],
];

export async function prepareHumanSession(directory, metadata) {
  await mkdir(directory, { recursive: false });
  const session = { schema_version: 1, session_id: randomUUID(), prepared_at: new Date().toISOString(),
    status: 'not_measured', human_microphone_verified: false, speaker_listening_verified: false,
    metadata, trials: humanCases.flatMap(([id, prompt, criterion]) => [1, 2].map(repeat => ({
      id: `${id}-${repeat}`, prompt, criterion, status: 'not_measured' }))), entries: [] };
  await writeJson(join(directory, 'session.json'), session);
  const guide = ['# 사람 마이크·스피커 점검', '',
    '준비만 완료했다. 16개 항목은 모두 미측정이다. 합성 음성·자동 시험 결과를 사람 결과로 옮기지 않는다.', '',
    '1. 기록된 커밋·모델 설정의 Start-CoordinatorEditor.cmd를 실행하고 Play → 음성 연결을 누른다.',
    '2. 시작 시각, 맵, NPC/플레이어 위치, 장치 상태, 실제 응답 모델, 진단 폴더를 기록한다. 이전 세션과 섞지 않는다.',
    '3. 아래 각 항목을 두 번 시행한다. 대상이 아직 관찰되지 않았거나 필요한 질문이 발생하지 않으면 미측정으로 둔다.',
    '4. 발화 끝→전사 확정→모델 선택→엔진 접수→도착/조작 시각을 분리한다. 사람이 들은 끊김도 별도로 적는다.',
    '5. 기록 도구에 실제 표현·사람 확인·근거 경로를 입력한다. 실패도 그대로 보관하며 임의의 성공률로 확대하지 않는다.', '',
    '| ID | 말할 내용 | 판정 조건 |', '|---|---|---|',
    ...humanCases.map(([id, prompt, criterion]) => `| ${id} | ${prompt} | ${criterion} |`), '',
    '원시 음성은 이 도구가 녹음하거나 복사하지 않는다. 기존 진단 로그의 발화/요청/명령 ID와 사용자의 청취 기록을 연결한다.', '',
    '결과 입력: `node LiveDemo/scripts/human-eval.mjs record --session=<session.json> --entry=<실제_관찰.json>`',
    '필수 입력: trial_id, status(pass/fail/not_measured), human_confirmed, actual_text, evidence[], note. 미측정에는 이유(note)를 적는다.',
    '예시 입력 형식은 entry-template.json이며, 측정값을 채우기 전에는 통과 기록으로 사용할 수 없다.', ''];
  await writeFile(join(directory, 'README.md'), guide.join('\n'));
  await writeJson(join(directory, 'entry-template.json'), { trial_id: 'lever-1', status: 'not_measured', human_confirmed: false,
    actual_text: '', evidence: [], note: '사람 시험 나중에 진행',
    started_at: null, ended_at: null, utterance_ids: [], command_ids: [],
    latency_ms: { speech_end_to_transcript: null, transcript_to_decision: null, decision_to_accept: null, accept_to_completion: null },
    listening: { unintended_cutoff: null, description: '' } });
  return session;
}

export function addHumanEntry(session, entry) {
  if (!session.trials.some(t => t.id === entry.trial_id)) throw new Error('unknown_human_trial');
  if (!['pass', 'fail', 'not_measured'].includes(entry.status) || typeof entry.note !== 'string' || !entry.note.trim()) throw new Error('invalid_human_entry');
  if (entry.status !== 'not_measured' && (entry.human_confirmed !== true || typeof entry.actual_text !== 'string' || !entry.actual_text.trim() ||
      !Array.isArray(entry.evidence) || !entry.evidence.length || entry.evidence.some(p => typeof p !== 'string' || !p.trim())))
    throw new Error('human_observation_and_evidence_required');
  const next = structuredClone(session);
  next.entries.push({ ...entry, entry_id: randomUUID(), recorded_at: new Date().toISOString() });
  next.trials.find(t => t.id === entry.trial_id).status = entry.status;
  next.status = next.trials.every(t => t.status !== 'not_measured') ? 'measured' : 'partial_or_not_measured';
  // Per-trial manual attestations do not certify microphone or speaker hardware.
  return next;
}

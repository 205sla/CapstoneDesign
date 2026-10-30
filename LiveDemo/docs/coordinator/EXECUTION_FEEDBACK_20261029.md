# 공통 실행 상태 조회와 완료 음성 안내

2026-10-29, S-172 / T-022. 22:36 사람 시험(S-171)의 도착 안내 누락·상태 질문 무응답을 수정했다. 새 경로는 맵·Blueprint·레버 이름을 판정에 사용하지 않는다. 대화 AI와 행동 AI 두 개의 구조를 유지하며, 상태 조회·안내 추적은 일반 코드다.

## 동작

- `execution-speech.mjs`는 현재 세션·맵 인스턴스·작업·epoch에 속한 실행 결과를 읽는다. `move_to + confirmed + arrived`, `interact + confirmed + interaction_applied` 등 기존 행동 계약의 실제 근거로 짧은 문장을 만든다. 완료 플래그만으로 도착·조작·퍼즐 성공을 추측하지 않는다. 새 요청 판단 중에는 이전 완료를 새 요청의 성공으로 답하지 않는다.
- 로컬 확정 전사의 단독 “도착했어?”, “끝났어?”, “지금 뭐 하고 있어?”는 읽기 전용 조회로 처리한다. 작업 ID·epoch를 바꾸거나 행동 AI를 다시 호출하지 않는다. 복합 지시·새 대상·부정은 기존 행동 AI 경로를 사용한다. 사용자의 원문을 Live의 thinking에 다시 넣지 않는다.
- `speech-notice.mjs`는 안내 접수 ACK와 실제 생성된 응답을 분리한다. 기본 commentary를 보낸 뒤 약 5초 동안 확인되지 않으면 검증된 앱 사실만 담은 instructions를 한 번 더 보낸다. 최대 2회 전송이며 재시도는 게임 행동을 재실행하지 않는다. 사람이 말을 시작하거나 작업이 바뀌거나 음소거·종료되면 후속 재시도를 취소한다. 이미 전송된 원격 음성을 되감거나 회수하는 기능은 아니다.
- 응답 자막의 의미와 유성 출력 PCM을 함께 관찰한 경우 `speech_observed`로 기록한다. ACK만 오거나 무관한 말만 생성되면 성공으로 집계하지 않는다. 브라우저처럼 PCM 관찰이 없는 경로는 자막 관찰만 표시한다. 이 판정은 실제 스피커 재생·사람 청취 인증이 아니다.
- 로컬 전사 도중 이미 생성된 해당 질문의 답은 최근 출력에서 확인해 중복 안내를 줄인다. 한국어 정상 표현 “조작은 완료됐어”도 인정하고, 질문·부정·완료 약속은 제외한다. 범용 의미 판정 AI가 아니라 제한된 표현 검사이므로 다양한 자유 표현의 오검출·누락은 사람 시험에서 계속 확인한다.
- 로컬 음성 경로의 추론·접수·진행 중간 안내를 줄이고, 안내 전송 직후 정기 맵 갱신을 1.6초 미룬다. 관측 만료·연결 종료에 따른 무효화는 계속 동작한다. 특정 thinking이 발화 누락의 유일한 원인이라고 확정한 것은 아니다.

공식 계약: [Live delegation](https://developers.openai.com/api/docs/guides/live-delegation#send-the-right-kind-of-update), 2026-10-29 확인. commentary는 말할 결과, thinking은 조용한 맥락, instructions는 신뢰된 앱 제어다. ACK를 음성 재생 완료로 취급하지 않는다.

## 맵 교체 범위

새 모듈에는 Puzzle Lab 이름, 좌표, 대상 종류별 한국어 이름 표가 없다. 현재 실행이 소유한 공통 결과만 사용하므로 다른 맵에서도 동일한 계약으로 연결할 수 있다. forest·warehouse·임의 미래 맵 이름과 임의 대상 이름으로 모의 검증했다. 실제 다른 맵 통합을 수행한 것은 아니다.

기존의 게임 관측 어댑터·테스트 픽스처·행동 모델 프로필에 남은 Puzzle Lab 규칙까지 전부 일반화한 변경은 아니다. 새 맵은 기존 어댑터 경계에서 관측과 행동 결과를 제공해야 하며, 새 행동 종류를 추가하면 계약과 상태 설명을 함께 확장한다. v1을 v2로 자동 전환하지 않는다.

## 진단과 검증

`execution_feedback` 스냅샷 및 `status.query`, `speech.notice_sent`, `speech.notice_ack`, `speech.notice_outcome`으로 읽기 전용 조회·접수·발화 관찰·미확인·취소를 따로 추적한다. `analyze-voice-session.mjs` 보고서에도 상태 질문과 안내 결과를 표시한다.

최종 전체 Node 343/343, 인터페이스 31/31. 실제 Live·로컬 Whisper·Gemma·Unreal 시험은 학기 기록 S-172의 회차별 보고서·소스 해시를 기준으로 한다. `--execution-feedback`는 완료 안내 및 두 번의 도착 질문에서 자막+유성 PCM, 동일 작업 유지, 추가 모델 호출·게임 실행 0을 검사한다. `--drop-first-feedback`는 첫 완료 commentary만 소켓 앞에서 누락시키며 실제 모델 답이나 엔진 결과를 조작하지 않는다.

실행 예:

```powershell
node LiveDemo/scripts/test-puzzle-lab.mjs --key-file=C:/tmp/gpt-live-api-key.txt --voice-only --conversation-boundaries --execution-feedback --drop-first-feedback --model=google/gemma-4-12b-qat --profile=reliable_lab --reasoning=none --max-tokens=512 --replans=1 --voice-cases=feedback-move:move_to,arrival-question:status,arrival-repeat:status,lever-operate:interact,completion-question:status --run=<새-회차명>
```

합성 PCM 시험이며 실제 마이크·스피커와 자유 대화의 자연스러움은 새 사람 시험으로 확인한다. 모델 선택 자체의 수초 지연은 이번 수정으로 해결했다고 주장하지 않는다. 연구 하네스 F1–F6 및 병합 보류는 별도 후속이다.

## 사람 재시험

C++·맵 자산 변경이 없어 재빌드가 필요하지 않다. 기존 워크트리 에디터에서 이전 Play를 끝낸 뒤 새 Play와 음성 연결을 시작해야 Node 중계가 새 코드를 읽는다. 이미 열려 있는 에디터를 중복 실행하지 않는다.

1. 연결 후 20초 동안 말하지 않는다. AI가 먼저 질문하거나 맵을 읽지 않아야 한다.
2. “안녕” 다음 “레버 앞으로 가줘”. 실제 이동 후 도착 안내까지 기다린다.
3. “도착했어?”를 묻고 답을 들은 뒤 같은 질문을 한 번 더 한다. 두 번 모두 짧게 답하고 다시 이동하지 않아야 한다.
4. “레버 조작해줘” 후 완료 안내와 실제 장치 변화를 확인하고 “끝났어?”라고 묻는다. 상태 질문으로 추가 조작하지 않아야 한다.
5. 새 이동 요청 중 “응, 맞아”를 말해 기존 판단이 이어지는지 보고, 다른 회차에서 “멈춰”를 말해 정지 후 오래된 완료 안내가 반복되지 않는지 확인한다.

마지막 발화 후 답변·행동 결과를 받을 때까지 Play를 유지한다. 이상하면 대략적인 시각과 실제로 들린 문장을 남긴다. 녹화는 음향·화면 확인에 유용하고, 접수·실행·안내 상태는 로그로 별도 점검한다.

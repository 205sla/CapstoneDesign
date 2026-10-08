# 사람 플레이 진단 로그

2026-10-08 사용자 요청으로 추가했다. AI가 “요청해볼게”라고 말한 뒤 작업이 접수되지 않는 경우와 확정 버튼이 사라지는 경우를, 다음 플레이의 실제 이벤트로 구분하기 위한 기록이다. 기록기 추가 당시에는 요청 후보·확정·실행 규칙과 팀원 C++·맵을 바꾸지 않았다. 이후 수집한 20:34 실제 로그로 [전사 조각 보관 버그를 확인하고 수정](VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md)했다.

## 실행과 저장 위치

- `npm start`와 Unreal이 자동 시작하는 Node 서버에서 기본 활성화된다. 기존 서버가 실행 중이면 종료 후 다시 시작해야 한다. 엔진 재빌드는 필요 없다.
- 저장 위치: 저장소 루트의 `Saved/GameplayDiagnostics/<서버 실행별 폴더>/events-001.jsonl`.
- 서버를 다시 실행할 때 고유 폴더를 만든다. 서버를 공유한 여러 PIE/음성 연결은 같은 폴더 안에서 세션 ID로 구분한다.
- 이벤트마다 즉시 파일에 쓴다. 게임·서버를 종료한 뒤에도 파일이 남는다. 기존 파일을 덮어쓰거나 자동 삭제하지 않는다.
- `/api/status`의 `diagnostics`에서 폴더, 현재 파일, 기록 수, `error`, `capped`, `truncated_events`를 확인한다. 서버 시작 콘솔에도 폴더를 출력한다.
- 비밀 정보가 아닌 설정 `COORD_DIAGNOSTICS=0`으로 끌 수 있다. 설정을 생략하거나 `1`로 두면 켜진다. `createDemoServer`를 라이브러리로 직접 호출하는 시험은 명시적으로 기록기를 전달해야 한다.

문제를 재현하면 **영상과 문제 시각, 해당 실행 폴더**를 함께 확인한다. 원본 영상은 자동 복사하지 않는다. `Saved`는 Git 제외 임시 위치이므로 중요한 시험 결과는 필요한 부분과 해시를 학기 문서의 날짜별 근거 폴더에 선별 보존한다.

## 기록하는 정보

| 단계 | 주요 이벤트 | 확인할 내용 |
|---|---|---|
| 연결과 수신 | `connection.state`, `session.heartbeat`, `live.event` | 연결/오류, 입력·출력 바이트 수, 사용자 인식 문장·AI 답변, 위임 시각/ID |
| 확정 후보 | `draft.created`, `draft.invalidated`, `draft.waiting`, `draft.skipped` | 후보 문장·토큰, 새 발화/위임으로 지워졌는지, 전사 대기·인사 제외 |
| 위임·전사 거절 | `delegation.discarded`, `delegation.ignored`, `dialogue.event_rejected` | 위임보다 늦은 발화, 중복/역순, 용량 제한과 오류 코드 |
| 대화 보관 정리 | `transcript.history_trimmed` | 발화 한도를 넘겨 통째로 정리한 과거 발화·조각 수. 현재 요청이 잘리거나 오류로 차단됐다는 뜻은 아님 |
| 사용자 확정/입력 | `client.request`, `request.confirm_received`, `draft.confirmed`, `request.*_rejected`, `game.input` | 서버가 확정 버튼 요청을 받았는지, 오래된 토큰 거절, 텍스트/Tab 경로 입력 |
| 모델 판단 | `coordinator.decision_input`, `model.call_*`, `coordinator.decision_response` | 전달한 대화·현재 관측·초기 정보, 호출 소요 시간, 파싱/변환된 응답·실패, 취소 뒤 늦은 응답 |
| 실제 실행 경로 | `coordinator.execution_command`, `engine.event`, `engine.world`, `coordinator.execution_result`, `coordinator.update` | 엔진에 보낸 명령, 엔진 보고, 작업 단계·실패/취소/종료 |
| 대화로 상태 전달 | `context.sent`, `context.timeout`, `context.send_failed`, `live.event` | 앱 상태를 Live에 전달한 내용, 수신 확인/거절/미확인 |
| 종료 | `dialogue.closed`, `game.closed`, `server.stopping`, `diagnostics.closed` | 후보·위임이 남은 채 종료됐는지, 미확인 모델 작업 |

각 줄은 독립적인 JSON이며 `schema_version`, 실행 ID, 순번, UTC `at`, 한국 시각 `at_kst`, 서버 시작 이후 `elapsed_ms`를 담는다. 음성 이벤트에는 별도의 Live 상대 시각 `start_ms/end_ms/offset_ms`가 있다. 관련 이벤트는 게임 세션·맵·대화·위임·후보·작업·모델 요청·실행 ID로 연결한다. 시작 기록에는 Node 버전과 주요 소스·프롬프트·잠금 파일의 SHA-256을 넣는다.

## 나중에 판별하는 방법

1. 영상의 시각과 `at_kst`를 맞추고 `dialogue_id`/`live_session_id`를 고른다.
2. 사용자 전사 뒤 `session.delegation.created`가 들어왔는지 확인한다. AI가 요청한다고 말한 자막만으로 위임·접수를 인정하지 않는다.
3. `draft.created` 이후 `draft.invalidated`/`delegation.discarded`/`dialogue.event_rejected`와 이유·시각을 확인한다.
4. `client.request`의 `task.confirm` 또는 HTTP `game.confirm`, `request.confirm_received`, `draft.confirmed`를 순서대로 찾는다. 버튼이 눌려 보였다는 영상과 서버 수신 여부를 구분한다.
5. 접수된 작업의 `decision_input`→`model.call_*`→명령→엔진 보고를 따라가면 모델 대기·응답 거절·이동/실행 실패를 나눌 수 있다.

로그에 이벤트가 없다는 판단은 먼저 기록 시작/종료, 파일 전체, `capped`/쓰기 오류/생략을 확인한 뒤 내린다. 서버 기록은 UI가 실제로 렌더링했거나 사용자가 음성을 들었다는 증거는 아니므로 영상과 대조한다. 기존 19:31 영상의 누락 이벤트를 소급 복원하지는 못한다.

## 기록 범위와 제한

- **사용자 인식 문장·AI 답변·게임 상태·모델 입력/파싱된 응답은 디스크에 남는다.** 모델 HTTP 응답의 원문 전체를 수집하는 기능은 아니다.
- API 키, 인증 헤더, `.env`, SDP, 마이크/출력 PCM은 기록 대상에서 제외한다. 선택한 필드만 전달하고, 추가로 비밀/미디어 필드명과 키·Bearer 문자열을 제거한다. 원음 대신 누적 입력/출력 바이트 수만 남긴다.
- 파일당 5 MiB, 서버 실행당 최대 4개(약 20 MiB). 초과 시 `diagnostics.limit_reached`를 쓰고 해당 실행의 추가 기록을 멈춘다. 새 서버 실행에서 새 폴더를 만든다. 과거 실행 폴더의 전체 용량을 자동 정리하지 않는다.
- 한 레코드는 최대 128 KiB. 초과하면 `diagnostics.record_truncated`에 원래 이벤트명·크기를 남긴다. 개별 문자열·배열·중첩에도 상한을 둔다.
- 쓰기 실패는 `diagnostics.error`와 서버 경고로 남기고 게임 요청을 실패시키지 않는다. 정상 종료 시 파일을 동기화한다. 강제 프로세스 종료 후 보존은 확인했으며 전원 장애까지 보장하는 저장 장치는 아니다.
- 기능은 두 AI에 새 모델을 추가하지 않는 일반 코드다. 기본 `off` 출력 데모의 모든 대화를 수집하는 기능이 아니라 조정기 대화 연결부를 추적한다.

## 이번 검증

- `npm test`: **113개 통과 / 실패 0**, 기존 107개와 새 진단 6개.
- 후보 폐기·오래된 확정 토큰 거절·위임 없는 진행 발언·역순 전사를 서로 구분하는 로그를 확인했다. 이 재현은 모의 Live 이벤트이며 기존 처리 규칙을 수정하지 않았다.
- 실제 로컬 native WebSocket/HTTP와 모의 Live·모델·게임으로 확정→판단→실행→완료→정상 종료를 확인했다. 시험용 키와 입출력 PCM이 파일에 없는 것도 검사했다.
- 별도 Node CLI를 기본 설정으로 시작해 모의 작업을 접수한 뒤 그 시험 프로세스만 강제 종료했다. 종료 전후 **17개 레코드, 13,508바이트, SHA-256 동일**을 확인했다. CLI 기본 활성화와 종료 전 즉시 기록을 검증한 것이다.
- 파일 회전/상한·큰 레코드 생략·기록 해제·쓰기 실패·예외를 던지는 기록기에서도 게임 실행 유지를 확인했다.
- Live API·Qwen·실제 Unreal/사람 마이크 재시험은 이번 범위에서 수행하지 않았다. C++ 재빌드·Git 커밋/푸시도 하지 않았다.

원본 검증 자료는 `Saved/GameplayDiagnosticsImplementation20261008`이며, 선별 보존·현재 과제는 [학기 기록](../../../../게임캡스톤디자인/진행기록/20261008_음성확정버튼진단/02_진단로그구현.md)에 연결한다.

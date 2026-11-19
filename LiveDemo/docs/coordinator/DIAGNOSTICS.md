# 사람 플레이 진단 로그

**2026-11-12 두 채널:** `game_context`는 장치 상태, `game_spatial`은 위치·방향이다. 각각 accepted/unavailable과 관측 시각·revision을 확인한다. 상태 아래 `spatial` 상태를 별도로 표시하며 scope가 같은 관측만 결합한다. 전역 unavailable은 둘 다 무효화한다. [계약·크기/만료·재현·실패 구분](CONTEXT_CHANNELS_20261112.md).

**2026-10-16 요청별 보고:** `voice.turn`의 명시적 처리 결과, `model.wire_request`의 실제 입력·지문, `model.decoded_decision`, `execution.preflight_rejected`, `model.replan_requested`를 기록한다. `npm run voice:report -- --input=<회차 폴더>`로 JSON·Markdown을 만든다. 구형 로그의 입력 대장 부재·잘린 로그는 unknown/incomplete이며 누락 0으로 표시하지 않는다. [문제 대장·명령·검증 범위](VOICE_RELIABILITY.md).

**2026-10-15 네이티브 재생 계측:** 정상 음성 세션은 `Saved/VoiceDiagnostics/<guid>/playback-timing.jsonl`에 최대 10분간 출력 패킷의 경과 시각·크기·신호 최대값·큐 잔량·재생/공급 속도·빈 큐 콜백·마지막 유성 샘플 바이트 위치를 기록한다. 입력 음성, 출력 PCM, 전사, 키는 포함하지 않는다. `starved`·`starvation_refill` 로그로 실제 고갈과 복구를 구분하며 `quiet_refills`와 별도로 센다. 원시 PCM은 기존 `-GPTLiveAudioTrace` 명시 시에만 저장한다. [보정과 검증](VOICE_CLOCK_FIX_20261015.md).

**2026-10-12 음성 연속성 수정:** 맵 시간 문자열의 전사 혼입과 반복 전송, 강한 복구 지시, 재생 버퍼 고갈, 인사·위임 시각 경계를 수정했다. Node **199/199**, Chrome **21/21**, Unreal native **4/4**, Qwen 의도 **10/10**·실제 Unreal 경계 **6/6**, Editor/Game 빌드 통과. 최종 긴 Live 기록의 엔진 FIFO 빈 큐 **108→0회**. 실제 위임 누락 3건의 복구·문 통과와 기능 12개를 통과했지만 맵 설명의 추정 표현 1건은 미통과로 남긴다. 두 AI·버튼 없는 음성·기존 변경 유지, 커밋·푸시 없음. [원인·실패 포함 검증·학기 근거](VOICE_CONTINUITY_FIX_20261012.md). 이 PC 빌드 완료, Unreal·Node 재시작과 새 음성 연결로 적용한다. 아래 기록은 각 작성 시점 기준이다.

최신 진단: Node output_timing은 패킷 수·최대 수신 간격, Unreal Playback은 queued_ms·empty_queue_callbacks·quiet_refills를 기록한다. PCM·키는 저장하지 않는다. 맵 ACK의 full/delta/heartbeat·inline·content_bytes와 함께 본다. 숫자만으로 사람의 청취 공백을 확정하지 않는다.


**2026-10-12 12:48–12:51 사람 재시험 분석:** 복구 instructions 2회는 마지막 출력 전사 뒤에 주입됐고, 그 전에도 전사 겹침·발화 전환이 관찰됐다. 프롬프트를 전체 끊김의 원인으로 확정하지 않는다. 최신 맵 ACK 32회·만료 0, Qwen API 연결 실패 2회. 현재 기록에는 PCM 수신 간격·재생 큐 계측이 없으므로 전사 공백과 청취 공백을 구분한다. [시각 대조·코드·한계](VOICE_INTERRUPTION_ANALYSIS_20261012.md). 제품 수정·새 Live 시험 없음.

**2026-10-12 맵 갱신 회귀 기준:** 정상 연결의 실제 전체 시험은 game_context.unavailable 0회, 모든 조각 ACK 후 complete 전송, observed_at 기준 5초 이내 ACK를 검사한다. --map-motion은 실제 플레이어 위치·시점 변경과 맵/문 음성 질문을 추가한다. report.json의 map_context_events·map_context_health·map_questions로 전달과 답변 판정을 구분한다. 실패 회차도 보존하며 accepted만으로 맵 답변 성공을 판정하지 않는다. [사람 로그 경합 수정·검증](MAP_CONTEXT_EXPIRY_FIX_20261012.md).

**2026-10-12 누락 복구 추가:** `delegation.recovery_requested`는 같은 Live에 재평가를 요청한 시점이다. ACK는 접수 확인이며 실제 재위임·행동 완료 증거가 아니다. 이후 `request.auto_submitted`의 `voice_recovered`와 `delegation_id: null`은 위임 없이 같은 행동 AI의 admission으로 넘긴 복구 요청이다. 진짜 위임의 `voice_delegated`와 구분한다. `submission_evidence`로 말끝 뒤 위임·재위임·복구를 구별하며, `delegation.ignored`의 `already_recovered`는 복구 완료 발화의 중복 위임을 버린 경우다. [원인·재현·전체 검증](LIVE_DELEGATION_FIX_20261012.md).

**2026-10-11 추가:** 대화 AI로 맵 정보를 전송하는 `game_context.accepted`(맵·revision·객체 수·조각 수), `game_context.unavailable`(실패 코드), `game_context.prior_unavailable`(초기 관계 조회 실패)를 기록한다. `/api/game/status`의 `dialogue.game_context`에서도 최신 수신 상태를 확인한다. `accepted`는 API 수신 확인이며 실제 답변 품질은 별도로 검사한다. [변경·검증](MAP_CONTEXT_FIX_20261011.md).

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
| 자동 음성 지시 | `request.auto_submitted`, `request.auto_rejected` | 10/11부터 기본 경로. 위임·전사 문장, `voice_delegated`/`voice_recovered` 출처, 위임 ID·제출 근거·시각/실패 코드. 구형 confirm 이벤트와 구분 |
| 모델 판단 | `coordinator.decision_input`, `model.call_*`, `coordinator.decision_response` | 전달한 대화·현재 관측·초기 정보, 호출 소요 시간, 파싱/변환된 응답·실패, 취소 뒤 늦은 응답 |
| 실제 실행 경로 | `coordinator.execution_command`, `engine.event`, `engine.world`, `coordinator.execution_result`, `coordinator.update` | 엔진에 보낸 명령, 엔진 보고, 작업 단계·실패/취소/종료 |
| 대화로 상태 전달 | `context.sent`, `context.timeout`, `context.send_failed`, `live.event` | 앱 상태를 Live에 전달한 내용, 수신 확인/거절/미확인 |
| 종료 | `dialogue.closed`, `game.closed`, `server.stopping`, `diagnostics.closed` | 후보·위임이 남은 채 종료됐는지, 미확인 모델 작업 |

각 줄은 독립적인 JSON이며 `schema_version`, 실행 ID, 순번, UTC `at`, 한국 시각 `at_kst`, 서버 시작 이후 `elapsed_ms`를 담는다. 음성 이벤트에는 별도의 Live 상대 시각 `start_ms/end_ms/offset_ms`가 있다. 관련 이벤트는 게임 세션·맵·대화·위임·후보·작업·모델 요청·실행 ID로 연결한다. 시작 기록에는 Node 버전과 주요 소스·프롬프트·잠금 파일의 SHA-256을 넣는다.

## 나중에 판별하는 방법

1. 영상의 시각과 `at_kst`를 맞추고 `dialogue_id`/`live_session_id`를 고른다.
2. 사용자 전사 뒤 `session.delegation.created`가 들어왔는지 확인한다. AI가 요청한다고 말한 자막만으로 위임·접수를 인정하지 않는다.
3. `draft.created` 이후 `draft.invalidated`/`delegation.discarded`/`dialogue.event_rejected`와 이유·시각을 확인한다.
4. 현재 음성 경로는 `request.auto_submitted`와 출처·위임 ID를 확인한다. 누락 복구는 `delegation.recovery_requested` → `voice_recovered` → admission 순서다. 구형 confirm 경로는 `task.confirm`/`game.confirm` → `request.confirm_received` → `draft.confirmed`로 별도 추적한다.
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

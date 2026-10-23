# 조정기와 대화 연결 — 임시 계약 v1

**2026-10-21 방 사이 관련 경험:** `agent_context.related_episodes`와 `omitted_episodes`를 선택 필드로 추가했다. 현재 방 태그와 관련된 이전 조작의 직전 상태/관찰 변화를 행동 AI에 제공한다. 엔진과 Node 계약을 함께 갱신하고 서버를 재시작한다. [저장·검색 상한·BP 설정·시험](../../../Docs/AgentVolumeMemory_20261016.md). Node 139개 통과, Unreal 빌드·실제 추론 검증은 미실행이다.

**최신 — 2026-10-08 I 키 패널 연결:** 일반 `.uproject` 실행에서도 `LV_Kyungmin`의 **Play → I**로 조정기를 활성화한다. 이후 I는 패널만 숨기거나 다시 표시한다. Editor/Game 빌드, PIE 패널 시험과 기존 네이티브 3개(총 4개), Node 117개, 기존 옵션 경로의 실제 엔진 회귀 10개 통과. 20:58 사용자 로그에서 확정→발판 점유→문 통과 완료를 확인했다. 질문의 행동 오분류와 플레이 종료 시 완료 상태 덮어쓰기는 후속으로 기록했다. [사용법·변경·검증·로그](PANEL_SHORTCUT_20261008.md). 팀원 원본·맵은 유지했다. 사용자 요청으로 진단 로그·전사 수정·패널 변경을 함께 공유하며 [PC별 설정](../../NATIVE.md)을 따른다. 아래 게시 전·사람 재검증 미완료 표기는 각 기록 시점 기준이다.

**최신 — 2026-10-08 20:34 사람 플레이 로그로 원인 확정·수정:** 전사 조각 61개째에 발화 보관 제한이 잘못 적용돼 이후 위임을 거절하는 버그를 고쳤다. 오래된 발화는 통째로 정리하고 현재 요청의 앞부분·부정 표현은 보존한다. 실제 수신 이벤트 175개 재생에서 거절 **33회→0회**, Node **117개**, 긴 대화 뒤 실제 Live·Qwen·Unreal **9개 항목 통과**. 합성 음성·자동 확정 시험이며 수정 후 사람 재검증은 남아 있다. [원인·수정·근거·적용 방법](VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md). 로컬 변경이며 main 게시 전이다.

**2026-10-08 사람 플레이 진단 로그 추가:** 다음 서버 실행부터 인식/AI 자막·위임·후보 생성/폐기 사유·확정·모델 호출·실행 결과를 `Saved/GameplayDiagnostics/<실행별 폴더>/events-*.jsonl`에 자동 기록한다. 키·녹음은 제외한다. **Node 113개 통과**, 실제 CLI 강제 종료 후 기록 보존 확인. [저장 위치·사용법·검증 범위](DIAGNOSTICS.md). 늦은 전사로 후보가 사라지는 기존 처리 규칙은 유지했으며, [이전 영상의 세부 원인](VOICE_CONFIRM_DIAGNOSIS_20261008.md)은 새 사람 플레이 로그로 확인해야 한다. 이번 로그 코드는 로컬 변경이며 main 게시 전이다.

**최신 — 2026-10-08 Opus 5.5 최대 추론 검토 후 수정:** 통신 수명·질문 길이·진행 알림·취소 확인/재요청·음성 재연결을 우리 코드에서 보완했다. **Node 107개·실제 Qwen+Unreal 24개·브라우저 12개·네이티브 자동화 3개·Editor/Game 빌드 통과.** 팀원 원본·맵 추가 변경 없음. 앞선 시점 정보·문자 경계 수정도 포함한다. [판정·변경·검증](OPUS55_REVIEW_20261008.md), [갱신할 연결 규칙](INTEGRATION.md)을 따르고 Node/브라우저와 우리 플러그인을 함께 갱신·재빌드한다. 아래는 앞선 단계의 결과다.

**2026-10-08 두 문제 수정(앞선 단계):** 전체 재검토에서 남긴 시점·거리 변화 시 정상 지시 거부와 이모지 절단을 재현하고 우리 연결부에서 수정했다. 실행 안전 검사는 유지하며 Node 96개·실제 Qwen+Unreal 24개·Editor/Game 빌드가 통과했다. 팀원 원본 코드·맵은 추가 변경하지 않았다. 당시 로컬 미커밋 상태로 검증했으며 [판단·변경·검증·실행 방법](VIEW_CONTEXT_FIXES_20261008.md)을 따른다.

**2026-10-08 전체 재검토:** main에 공유한 `9753177`의 소스·시험·설정 111개 파일을 Claude CLI로 검토하고 지적을 코드·재현과 대조했다. P0/P1 확정 결함은 없었으며 시점·거리 변화 시 명확한 요청도 실패하는 실행 전 검사(P2), 안내 끝의 이모지 절단(P3)을 기록했다. 기존 회귀 20개는 다시 통과했다. 이번 제품 코드 변경은 없으며 [채택 판단·근거·후속 범위](CLAUDE_FULL_REVIEW_20261008.md)를 따른다.

**최신 — 2026-10-08 키 갱신 재시험:** 실제 GPT Live·Qwen·Unreal 자동 음성 왕복 8개, Node 92개 통과. 전사 시각 경계와 Qwen 예시 ID 반환을 우리 연결부에서 수정했다. 팀원 C++·맵은 유지했다. 합성 음성·자동 확정/플레이어 입력이며 사람 마이크·청취는 후속이다. [현재 결과·수정·한계](LIVE_GAMEPLAY_TEST.md). 아래는 앞선 검토·통합 단계의 기록이다.

**2026-10-08 검토 후 수정:** Claude의 지적을 대조해 우리 조정기·대화 연결부와 시험 코드에서 음성 종료·게임 재접속·대화 뒤 취소·전사 순서·동기 ACK 문제를 수정했다. Node 89개, 실제 Qwen+엔진 19개, 브라우저 5개 통과. 이번 후속 수정에서 팀원 코드 변경은 없으며 실제 Live 음성 왕복은 미검증이다. [수정 판단·동작·팀원별 전달 요약·검증](REVIEW_FIXES_20261008.md), [검토 당시 원문 판정](CLAUDE_REVIEW_20261008.md).

**2026-10-08 Live 실플레이 시험:** 실제 맵 연결 후 기존 시험 키가 Live 인증에서 HTTP 401로 거절됐다. 인증 오류 보존·한국어 취소 표현을 수정했고 Node 79개가 통과했다. 음성 전체 왕복은 유효한 키로 재시험해야 한다. [결과·수정·재실행 방법](LIVE_GAMEPLAY_TEST.md).

**최신 — 2026-10-08 준영 연결:** main `26aeae8`을 반영한 우리 브랜치에서 Tab·숫자 1·조정기 입력을 단일 경로로 연결했다. 실제 Qwen 판단과 준영 NPC 실행기를 사용하며 준영 코드 수정은 연결부 두 파일에 한정했다. [설정·함수별 수정 기록·검증 범위](SJY_INTEGRATION.md)를 먼저 읽는다. 실제 검증 후 사용자 요청으로 main에 반영하는 변경이며 아래 경민 연결·SJY 원본 병합 이후 단계다.

**최신 연결 상태 — 2026-10-08:** 경민 `LV_Kyungmin`에 실제 초기 JSON·현재 관측·이동/유지/취소·출구 완료를 연결했다. 경민의 Exporter는 캐시/getter만 추가하고 맵·Blueprint는 유지했다. [실행 방법과 실제 검증 범위](KYUNGMIN_CONNECTION.md)를 먼저 확인한다. Node 70개와 실제 엔진 시나리오 12개를 통과했으며 실제 행동 모델·음성 통합은 남아 있다. 아래 날짜별 과거 설명은 당시 상태다.

작성일: 2026-09-30. 팀원과 합의 완료한 명세가 아니라 **현재 코드에서 검증하는 연결 초안**이다. 경민의 퍼즐과 준영의 모델 주소/예제는 현재 체크아웃에 없으며, 사용자가 나중에 쉽게 교체하도록 구현해 달라고 확인했다.

**2026-10-07 후속:** 경민의 GitHub main `7d46381`에 있는 초기 JSON Exporter를 직접 확인했다. `initial_only` v2 그래프를 현재 관측과 구분해 `decision_input.initial_scene`로 전달하는 선택형 연결부를 추가했다. [호환 분석·설정·남은 범위](KYUNGMIN_COMPATIBILITY.md)를 따른다. 위 첫 문장의 자료 부재는 9/30 당시 상태이며, 실제 생성 JSON·게임 실행·모델 통합은 여전히 미검증이다.

사용자 지시 → 최신 관측 → 관련 대화·기억 → 행동 모델 하나 → 응답 검사 → 재관측/실행 전제 검사 → 실행 → 실제 상태 이벤트를 연결한다. 조정기·기억·상태 안내는 일반 코드다. 게임 모드의 GPT-Live는 **client delegation**이고 기존 Responses 출력 백엔드를 함께 켜지 않는다. 기존 출력 데모는 기본 `off` 모드로 보존한다.

## 바로 실행

**사람이 경민 맵을 플레이하려면:** 기존 에디터를 저장하고 닫은 뒤 [Start-CoordinatorEditor.cmd](../../../Start-CoordinatorEditor.cmd)를 실행하고 **Play**를 누른다. 맵·조정기 실행 옵션을 함께 지정하므로 `.uproject`만 열었을 때 AI 패널이 나오지 않는 문제를 피할 수 있다. 진단 로그도 Play에서 서버가 시작되면 자동 기록된다. 아래 `mock` 예제와 구분한다.

설치된 의존성을 사용한다. 새 언어·DB·서비스·패키지를 추가하지 않았다. 아래는 PowerShell이다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
npm test
npm run demo:coordinator
$env:COORDINATOR_MODE = 'mock'
npm start
```

[조정기 화면](http://127.0.0.1:3000/coordinator.html)을 연다. 기본 문장을 **지시 전달**하면 접수까지 진행한다. **이동 중 → 발판 접촉·유지 → 통과 대기·유지 → 플레이어 통과**를 누르면 모의 전체 작업이 완료된다. “그거 밟아줘”는 질문이 된다. **행동 취소**는 실행 제어이며 음성 끼어들기와 별개다. 같은 command_id 재전송은 같은 작업이고, 충돌한 문장은 거부한다.

`mock`은 실제 맵/추론/이동 증거가 아니다. `demo:coordinator`는 완전한 입력·응답·실행 이벤트를 `Saved/Coordinator/mock-roundtrip.json`에 저장한다. 로그의 세션·request·task·epoch·operation ID로 한 왕복을 추적한다. 10/8 추가한 [자동 진단 로그](DIAGNOSTICS.md)는 일반 서버 실행에서도 조정기 모드의 대화 텍스트와 선택한 게임 이벤트를 디스크에 기록한다.

```powershell
# 기존 문자 출력 데모 회귀 모드
$env:COORDINATOR_MODE = 'off'
npm start
```

처음 연결하는 팀원은 [연결부 5종 사용 안내](TEAM_USAGE.md)에서 담당별 입력·출력과 구현 함수를 확인한다. 세부 규칙은 [팀원 연결 안내](INTEGRATION.md)를 따른다. 실제 주소를 추측해서 넣지 않는다. `unreal` 모드에서 게임 어댑터가 없으면 `game_not_connected`, 모델 설정이 없으면 `action_model_not_configured`로 멈춘다.

## 파일과 책임

| 위치 | 책임 |
|---|---|
| `src/coordinator/contracts.mjs` | 단일 스키마 원본, 버전/동일성/허용 행동/대상/인수 검증 |
| `src/coordinator/coordinator.mjs` | 요청 수명, 최신 관측, 판단 직렬화, 실행·취소·실제 결과 |
| `src/coordinator/memory.mjs` | 화자/출처/작업별 발화와 제한된 관련 맥락 선택 |
| `src/coordinator/adapters.mjs` | 계약 HTTP, 선택형 Responses 모델, 공유 Unreal 소켓, 기존 enum 매핑 |
| `src/coordinator/initial-scene.mjs` | 경민 초기 JSON v2 읽기·명시적 퍼즐 선택·관계 범위 검사. 현재 관측을 대신하지 않음 |
| `src/coordinator/dialogue-adapter.mjs` | 공식 GPT-Live 전사/위임, 요청 후보 확정, 결과 append/접수 추적 |
| `src/coordinator/runtime.mjs` | 서버의 의존성 주입, 모드 선택, 세션 교체와 자원 정리 |
| `src/coordinator/mock.mjs` | 별도 표시한 모의 관측·결정·실행기 |
| `src/server.mjs`, `src/native-controller.mjs` | localhost HTTP·SSE·native 프로토콜 진입점 |
| `src/live-session.mjs`, `src/native-live-session.mjs` | 기존 WebRTC/primary WebSocket 전송, 모드별 위임 선택 |
| `public/coordinator.*` | 확정 텍스트·음성 후보·취소·단계별 상태 개발 화면 |
| `Plugins/GPTLiveBridge/.../GPTLiveGameComponent.*` | 실제 게임 함수가 연결할 선택형 Unreal 어댑터 |

핵심은 WebSocket, HTTP, SDK, 액터/맵/색상/좌표/모델 주소를 모른다. 모의 맵의 “파란 발판”은 fixture에만 있다. 행동은 관측에 들어온 후보의 ID와 정확한 인수 중에서 선택한다. 자연어 함수명이나 코드를 실행하지 않는다.

## 계약과 ID

기계 판독 스키마, 정상/거부 샘플은 [contracts](contracts)에 있다. `npm run contracts:export`로 원본에서 다시 생성한다. 테스트가 내보낸 스키마와 런타임 정의의 일치까지 검사한다.

| 계약 | 필수 내용 / ID |
|---|---|
| `observation` | schema/session/map instance, revision/time/observer/map, 좌표계, 공개 객체·상태, 행동 후보, execution_idle |
| `decision_input` | schema/session/map instance, request/task/epoch/revision, 확정 요청, 화자별 대화, 기억, 관측 본문, 현재 실행, 최근 실제 결과 |
| `decision_response` | 같은 판단 ID/버전 모두 echo. `kind=action` + candidate_id + action 객체 또는 `kind=ask` + question |
| `execution_command` | 판단 ID/버전 + operation_id, 재검사한 revision, candidate/action/guard, 실행 접수 기한 |
| `execution_event` | schema/session/map instance, task/epoch/operation, sequence, status/phase, 실제 result/error. 판단 request_id는 불필요 |

| ID/버전 | 발급과 수명 |
|---|---|
| `schema_version=1` | 애플리케이션 계약 버전. 다른 버전은 `unsupported_schema_version` |
| `session_id` | Node 앱이 게임/대화 문맥을 시작할 때 발급. 새 세션에는 새 UUID |
| `map_instance_id` | Unreal 컴포넌트 BeginPlay가 발급. 모의 모드에서는 앱 발급. 같은 맵을 재시작해도 다름 |
| `observer_id` / 객체 `id` | 게임 앱/필터가 발급·관리하는 안정적인 식별자. 모델이 발급하지 않음 |
| `command_id` | 개발 UI/호출 앱의 요청 재전송 키. 사용자 입력/모델이 추측한 ID가 아님. 동일 키에 다른 문장 거부 |
| `utterance_id` / `draft_id` | 앱이 발급. 발화 후보와 확정 토큰. 음성 API가 발화 ID나 완료 이벤트를 준다고 가정하지 않음 |
| `request_id` | 앱이 매 관측 조회/매 판단에 별도 발급. 관측 전송 ID와 판단 ID는 다른 수명 |
| `task_id` | 앱이 확정 지시 하나에 발급. 변경은 새 작업, 취소는 epoch 갱신 |
| `task_epoch` | 세션 내 증가. 새 지시/수정/취소/연결 무효화 때 증가. 실행 이벤트는 원래 실행의 epoch 유지 |
| `observation_revision` | 게임 필터가 인스턴스 내 단조 증가. 판단 응답은 입력 revision을 echo |
| `operation_id` | 앱이 실행 직전에 발급. 모델/엔진이 바꾸지 않음. 실제 명령 한 번과 모든 결과·취소에 동일 |
| `sequence` | 실행기가 operation별 증가시키는 이벤트 번호. 중복/역순 번호와 종결 후 이벤트 무시 |

모든 계약은 현재 strict 객체다. 알 수 없는 필드/종류/인수는 거부한다. v1에서 선택 필드를 추가하려면 소비자 검증기를 먼저 배포한 뒤 생산자가 전송한다. 기존 필드의 의미·필수 여부 변경은 새 schema_version과 어댑터 협의가 필요하다. 추가 필드를 임의로 무시해 숨은 게임 데이터가 모델에 전달되는 정책을 쓰지 않는다.

## 행동과 사실의 의미

임시 행동은 `move_to`(target_id, 빈 arguments), `hold_plate`(target_id, `until=player_passed`, `exit_id`), `wait`(target_id=null, duration_ms)다. 모두 관측의 **정확한 후보**여야 한다. `available_actions`에는 candidate_id, guard_token, depends_on과 구체적인 허용 인수가 있다. 모델의 인수를 후보와 다시 비교한다. 범용 다단계 계획과 임의 조건식은 지원하지 않는다.

`depends_on`은 대상/통과 지점과 관련 객체 ID, `guard_token`은 필터가 관리하는 실행 전제 버전이다. 경로 차단/규칙 등 객체 스냅샷 밖의 관련 전제가 바뀌어도 토큰을 바꿔야 한다. 실행 직전 최신 관측의 후보·의존 객체·좌표계를 비교한다. 무관한 revision 변경은 허용하고, 대상/조건 변화·관측 역행·세션/맵 불일치는 실행하지 않는다. 마지막 원자적 검사는 **Unreal 게임 스레드의 CanExecuteGameAction**이 맡는다.

관측의 모든 객체는 AI에게 공개된 정보여야 한다. 숨은 대상이 행동 후보나 exit_id/depends_on으로 새는 입력도 거부한다. 과거 관측인 remembered 객체를 현재 실행 후보에 사용하지 않는다. 필터의 state/label에 이미 누출된 정보까지 Node가 알아낼 수는 없으므로 생산자의 공개 범위 검사가 필수다.

AI 발언은 `speaker=assistant`, `source=live_transcript`로 보관한다. 발언을 엔진 사실로 승격하지 않는다. 기억은 현재 사용자 요청을 포함하며, 최근 실제 엔진 결과는 `recent_results`에 별도로 넣는다. 현재 작업 연결·최근 8개 발화·요청 단어 관련성을 순서대로 사용해 문자 한도 내에서 선택한다. 별도 요약 LLM은 없다.

## 작업, 실패, 동시 처리

- received/observing/deciding/checking/dispatching은 앱 진행이다. accepted는 엔진 접수, running은 실제 실행 상태다. completed/failed/cancelled는 `result.confirmed=true`인 엔진 결과를 요구한다. 실행 전 취소만 `execution_confirmed=false`로 로컬 완료한다.
- hold_plate는 arrived만으로 완료하지 않는다. holding/waiting_for_player에는 plate_held=true가 필요하며, 완료에는 player_passed=true와 held_until_passage=true가 모두 필요하다.
- 새 지시는 즉시 epoch를 바꾼다. 이전 응답은 적용하지 않는다. 기존 실행이 있으면 취소 요청 후 **정지 결과를 기다린다**. 접수나 취소 전송만으로 다음 이동을 시작하지 않는다.
- 모델 요청은 기본 한 건. AbortSignal로 가능한 중단을 요청하되, 무시하는 모델은 응답/로컬 timeout까지 기다린다. timeout 뒤에도 원래 promise가 미해결이면 다음 판단을 보류한다.
- HTTP/SDK의 로컬 abort는 원격 계산 종료 증거가 아니다. `cancellation='local_only'` 호출이 abort로 끝나면 모델 슬롯을 미확인 상태로 잠근다. 서버 종료를 실제 보장하는 팀원 어댑터만 `cancellation='acknowledged'`를 선언할 수 있다. 미확인 모델 작업이 있으면 새 세션 시작도 거부한다. 서비스 측 종료/재시작을 확인하고 relay를 새로 시작해야 한다. 자동 재호출하지 않는다.
- 관측 실패/관측 timeout은 모델 호출 전 실패다. 모델 실패/형식 오류/timeout은 실행 전 실패다. 실행 전송 오류/연결 단절/진행·취소 timeout은 결과 미확인이다. 결과 미확인 실행은 같은 문구라도 새 ID로 자동 재시도하지 않는다. 같은 operation의 늦은 실제 종결 결과로만 해소할 수 있다.
- 오래된 작업의 결과는 실행 장부를 정리할 수 있지만, 새 작업의 완료 안내로 사용하지 않는다. 결과 event의 원래 task/epoch와 현재 작업을 비교한다.
- 엔진 실행·모델 promise는 오디오 루프와 별개다. 발화·오디오를 await 뒤에 묶지 않는다. 말 끊기 자체는 행동 취소가 아니다. 실제 음향적 끼어들기/에코와 음성 자연스러움은 별도 실제 시험 범위다.
- 게임 조정기 종료 시 타이머/구독/후보/발화/작업 기록을 비운다. 음성만 종료하면 음성 후보·구독을 정리하고 현재 작업의 취소를 요청하되, 게임 조정기·기록·정지 ACK/모델 종료 추적과 텍스트 지시는 유지한다. 원격/엔진 취소를 요청한 것만으로 정지 성공을 주장하지 않는다. 엔진의 execution_idle은 이전 연결에서 남은 동작도 반영해야 한다.

발화/완료 기록은 설정 한도만큼 보관한다. 중복방지 장부는 세션/맵 인스턴스 동안 상한까지만 보관하고, 상한에서는 새 요청을 거부한다. 오래된 중복방지 ID를 지워 같은 명령을 다시 실행하지 않는다.

## 음성 연결에서 실제로 지원하는 것

설치 SDK `openai@7.15.0`의 `resources/live/live.d.ts`와 [공식 GPT-Live delegation 문서](https://developers.openai.com/api/docs/guides/live-delegation)를 대조했다. client delegation은 생성 시 `{type:'client'}`이며 대화 중 모드 전환 대신 새 Live 세션이 필요하다.

입력은 `session.input_transcript.delta`, 출력은 `session.output_transcript.delta`다. event_id 중복을 거르고 start_ms/end_ms를 보존하며 화자별로 누적한다. SDK는 **transcript-done/완성된 턴 이벤트가 없다고 명시**한다. speaker 변경은 앱의 표시 그룹일 뿐 언어적 완료가 아니다. 조각·침묵 타이머로 작업을 확정하지 않는다.

`session.delegation.created`에는 지시문이 없다. 전사와 offset_ms를 연결해 **요청 후보**를 만든다. 최신 사용자 발화 그룹을 현재 요청으로 쓰고 이전 대화는 맥락에 남긴다. 위임이 먼저 오면 최신 위임 1개를 대기시켜 해당 범위의 늦은 전사로 후보를 갱신한다. 새 조각은 이전 확정 토큰을 무효화하며, offset을 넘는 새 요청은 새 위임이 필요하다. 화면의 **게임 요청 확정** 또는 웹 화면의 **요청 확정**이 앱의 명시적 확정 경계다. 순서 오류·누락·상한 초과는 실행을 막고 확정 텍스트 입력으로 복구한다. 인사는 행동 모델에 보내지 않으며 후보 생성 자체로 행동 판단을 시작하지 않는다.

게임 소켓이 재접속되면 기존 음성 세션을 `game_reconnected` 사유로 종료한다. 새 게임의 텍스트 지시는 계속 사용할 수 있고, 음성은 **음성 연결**을 다시 눌러 시작한다. 이전 후보와 음성 세션의 위임 ID는 새 게임에 재사용하지 않는다.

상태는 코드로 짧게 만든 뒤 공식 `session.thinking.append` 또는 `session.commentary.append`로 보내며 delegation_id 또는 null과 event_id를 포함한다. 400 UTF-8 bytes 이하로 제한해 문서의 500-token 제한보다 보수적으로 보낸다. `*.appended.client_event_id`는 **문맥 접수**이며 발화/재생 완료가 아니다. `context_unconfirmed`는 별도 표시한다. 일반 Realtime API 이벤트나 문서의 내부 의사 메시지를 공식 명령으로 보내지 않는다.

현재 음성만으로 완전 자동 실행하는 UX는 의도적으로 미구현이다. 안전한 발화 완료 기준/확정 UX를 팀과 정한 뒤 DialogueAdapter만 교체할 수 있다. 새 어댑터도 수정·부정·모호한 대상을 확정 조각으로 오인하지 않아야 한다.

## 설정과 API

[.env.example](../../.env.example)과 `src/coordinator/config.mjs`에 모드, 모델 주소, 단계별 timeout, 관측 신선도/크기, 요청 크기, 기억/작업 수 한도가 있다. 기본 timeout은 개발용 운영값이며 합의된 지연 목표나 측정 성능이 아니다. API 키는 기존 가려진 세션 입력만 사용한다. 모델 어댑터를 직접 주입할 때도 키를 로그/URL/샘플에 넣지 않는다.

모든 HTTP 쓰기에는 로컬 Origin이 필요하다. 서버는 127.0.0.1만 바인딩하며 native/Unreal 소켓의 전용 헤더 제한을 유지한다. 로컬 사용자 간 인증 시스템을 새로 추가한 것은 아니다.

| 엔드포인트 | 내용 |
|---|---|
| GET `/api/game/status` | 조정기/모의 여부/작업/결과/음성 후보. **관측 API가 아님** |
| POST `/api/game/request` | `{command_id,text}` 확정된 텍스트. 즉시 202, 완료는 후속 상태 |
| POST `/api/game/confirm` | `{draft_id}` 서버가 발급한 현재 음성 후보 확정 |
| POST `/api/game/cancel` | 명시적 작업 취소. 정지 확인 전 cancelling |
| POST `/api/game/restart` | 음성 종료 및 남은 모델/실행 해소 후 새 세션 |
| POST `/api/game/mock-event` | mock 모드에서만 `{phase}` 테스트 이벤트 |

원래 `/api/status`도 연결/음성/출력 상태이며 게임 관측으로 사용하지 않는다. `game` 필드는 조정기 상태를 추가한 것이다.

검증의 실제/모의 범위와 재현 절차는 [검증 기록](TEST_RESULTS.md)에 분리했다.

# 팀원 연결 안내 — 2026-09-30 초안

**2026-10-23 독립 v2 인터페이스:** 새 행동 통일은 [공통 계약·검사](ACTION_CONTRACT.md)와 [담당자 적용](MIGRATION.md)을 따른다. 아래는 기존 v1 안내이며 v2는 명시적 연결 전까지 적용되지 않는다.

**2026-10-21 관련 조작 경험 확장:** `agent_context.related_episodes`(최대 3개)와 `omitted_episodes`(이번 입력에 없는 경험 수)가 추가되었다. 항목은 `episode_id`, `trigger_sequence`, `last_sequence`, `game_time_seconds`, `scope_ids`, `detail`(최대 10,000자)이며 엔진은 상세 합계 14,000자도 제한한다. `detail`은 관찰 창의 JSON 문자열이고 인과 규칙이 아니다. 색상/종류 검색에 따라 관련성 순서로 전달하므로 에피소드 배열 자체가 시간순일 필요는 없다. 두 필드가 모두 없는 구형 입력은 유지한다. 증거 어댑터는 중복·미래·외부/내부 식별자 불일치를 거절하고 전역 로그로 대체하지 않는다. 원시 상세를 지시로 실행하거나 과거 ID를 후보로 추가하지 않는다. [BP·문 상태·검색/전송 제한](../../../Docs/AgentVolumeMemory_20261016.md).

**2026-10-16 Puzzle Lab 공간별 기억:** 선택 필드 `observation.agent_context`가 있는 관측은 AI별 현재 Volume·마지막 관찰·직접 본 경험만 전달한다. 이 경우 전역 `initial_scene` 주입과 전역 사건 로그 fallback은 금지한다. remembered 객체는 실행 후보가 될 수 없다. [설정·계약·수명·검증 범위](../../../Docs/AgentVolumeMemory_20261016.md). Node 135개 통과, 이번 Unreal 빌드·실플레이는 미실행.

**2026-10-15 Puzzle Lab 코드 추가:** [별도 연결부·배치·검증 범위](../../../Docs/CausalJsonDiscovery.md). 새 행동 두 개를 추가했으며 기존 맵 경로는 유지한다. Unreal 빌드·실플레이는 아직 하지 않았다.

**2026-10-08 패널 실행 경로 갱신:** `LV_Kyungmin` Play 중 I를 누르면 우리 World Subsystem이 브리지를 처음 생성한다. 첫 I 전에는 기존 NPC 명령 경로를 유지하며, 이후 Tab·숫자 1도 기존 interceptor를 통해 조정기로 전달한다. I 재입력은 UI 표시만 바꾸고 세션/작업을 종료하지 않는다. `-GPTLiveCoordinator` 즉시 생성과 `-GPTLiveNoVoice` 시험 옵션은 유지한다. 게임 어댑터가 있는 브리지의 자동 서버에는 `--coordinator-unreal`을 전달한다. Node와 C++을 함께 갱신·재빌드하며 [패널 사용·시험 기록](PANEL_SHORTCUT_20261008.md)을 따른다.

**최신 — 2026-10-08 Opus 5.5 검토 후 보완:** 모델 통신 종료 판정, 질문 길이, 진행 알림 중복, 취소 확인/재요청, 음성 재연결을 우리 코드에서 보완했다. 아래 수명 규칙과 [검토·수정 기록](OPUS55_REVIEW_20261008.md)을 따른다. Node와 브라우저를 갱신하고 `GPTLiveBridge` 플러그인을 재빌드한다. 팀원 원본·맵은 이번에 추가 변경하지 않았다.

**최신 — 2026-10-08 시점 정보 분리:** 관측에 선택형 `view_context`를 추가하고 우리 Node와 C++의 실행 전 검사를 맞췄다. 아래 관측 규칙과 [수정·검증 기록](VIEW_CONTEXT_FIXES_20261008.md)을 따른다. 새 관측을 구형 Node에 보내지 않도록 양쪽을 함께 갱신하고 C++을 재빌드한다. 경민·준영의 원본 코드·맵은 추가 변경하지 않았다.

**2026-10-08 검토 후 수정:** 음성 종료·게임 재접속·취소/전사 순서의 경계 문제를 우리 Node 코드에서 보완했다. 팀원 연결 계약·C++·맵은 유지한다. 게임 재접속 시 기존 음성 세션은 종료되므로 다시 **음성 연결**을 눌러야 한다. [수정 내역과 실제 검증](REVIEW_FIXES_20261008.md).

**최신 — 2026-10-08 준영 통합:** [SJY 연결 안내](SJY_INTEGRATION.md)에 실제 Qwen API, 모델 ID 설정, Tab/정지/숫자 1 전달, 준영 이동기 재사용과 최소 수정 두 파일을 기록했다. 아래 날짜별 미연결 설명은 당시 상태다. 실제 모델과 경민 맵을 통한 텍스트 실행을 검증했으며 새 게임 경로의 음성 통합은 남아 있다.

**2026-10-08 후속 연결:** 사용자 허용으로 경민 Exporter에 읽기 전용 캐시/getter를 최소 추가했다. `LV_Kyungmin/two_plate_door`의 실제 관측과 AIController·접촉·출구 이벤트는 우리 `CoordinatorPuzzleBridge`에서 연결했다. [현재 실행 방법·매핑·취소 의미·검증](KYUNGMIN_CONNECTION.md)을 따른다. 아래 일반 함수 경계는 유지하며, 이 맵의 기본 연결은 구현/실제 엔진 검증 완료, 준영 모델/API·실제 음성은 미검증이다.

현재 확정된 팀 역할을 유지한다. 아래 함수/JSON/행동 이름은 구현한 임시 경계다. 경민의 `LV_Kyungmin`, 준영의 RedCube 이동/API는 회의록에만 있으며 이 체크아웃에서는 찾지 못했다. 사용자도 현재 연결 정보를 갖고 있지 않아, 연결부 교체가 쉽도록 작성했다. **모의 통과를 팀원 게임·모델 연결 성공으로 취급하지 않는다.**

처음 읽는 팀원은 [연결부 5종 사용 안내](TEAM_USAGE.md)를 먼저 본다. 2026-10-01 현재 코드에 맞춰 경민·준영·영호의 담당, 입력·출력, Unreal 함수와 발판 유지 예제를 정리했다. 아래는 세부 기술 규칙이다.

**2026-10-07 실제 경민 코드 대조:** 초기 JSON 생성기는 GitHub main `7d46381`에서 확인했다. 이 파일은 아래의 실시간 observation과 다르다. 경민 코드를 바꾸지 않고 우리 쪽 `InitialSceneFileProvider`로 읽어 선택 필드 `decision_input.initial_scene`에 넣는다. [호환 분석·설정](KYUNGMIN_COMPATIBILITY.md)을 먼저 확인한다. 아래의 실시간 관측·실행 함수는 후속 연결 경계이며, 초기 JSON Exporter가 이미 구현한 기능이라는 뜻이 아니다.

## 바뀌는 것별 수정 위치

| 이후 변경 | 주 수정 위치 | 조정기 핵심 |
|---|---|---|
| 맵·색·액터 이름/배치 | 게임 필터의 공개 객체/후보, 실행기 객체 ID 매핑 | 수정 불필요 |
| 모델 주소 | `ACTION_MODEL_URL` | 수정 불필요 |
| API 응답 모양/모델 종류 | `HttpActionModel` 대신 `decide` 어댑터 주입 | 수정 불필요 |
| 관측의 Blueprint 필드명 | `BuildGameObservation`에서 공통 계약으로 변환 | 수정 불필요 |
| 기존 행동 enum 표현 | `mapKyungminState` 또는 Unreal 경계 매핑 | 수정 불필요 |
| 지원 행동 추가 | contracts의 행동 스키마 + 관측 후보 + 실행 allowlist/실제 매핑 + 샘플/테스트 | 수명 정책이 같으면 수정 불필요 |
| 음성 확정 UX | `GameDialogueAdapter` 및 UI | 수정 불필요 |
| 다단계 계획/동시 실행 | 후속 범위. 수명 정책까지 설계해야 함 | 별도 설계 필요 |

## 영호의 공통 코드 호출 경계

```js
new Coordinator({
  context: { session_id, map_instance_id, observer_id }, config,
  observationProvider: {
    getObservation: async (context, { signal }) => observation,
    subscribe: (onWorldEvent) => unsubscribe, // 선택. 현재는 단절/맵 변경 무효화
  },
  actionModel: {
    // 실제 원격 취소 확인을 구현했을 때만 'acknowledged'. HTTP abort만으로 선언 금지.
    cancellation: 'local_only',
    decide: async (decisionInput, { signal }) => decisionResponse,
  },
  actionExecutor: {
    execute: async (command, { signal }) => { /* 전송; 성공/완료의 뜻이 아님 */ },
    cancel: async (operationIdentity, { signal }) => { /* 취소 전송 */ },
    subscribe: (onExecutionEvent) => unsubscribe,
  },
});
```

`runtime.mjs`가 실제 서버의 조립 위치다. 모듈 직접 통합은 위 함수를 주입한다. 별도 서비스를 만들 필요 없다. 같은 Unreal 소켓을 쓰더라도 `observationProvider`와 `actionExecutor`는 서로 다른 역할 객체다. 테스트는 이 경계만 바꿔 다른 ID·모델로 동작시킨다.

## 방경민 — 관측 함수와 게임 이벤트

1. 기존 퍼즐의 GPTLivePrintBridge Actor에 **UGPTLiveGameComponent의 Blueprint/C++ 서브클래스**를 추가한다. `bEnabled=true`, 고유 ObserverId를 설정한다. 기본 출력 데모 레벨에는 이 컴포넌트를 임의로 추가하지 않았다.
2. `BuildGameObservation(ContextJson)`을 구현한다. Context에는 Node 발급 session_id, 컴포넌트 BeginPlay 발급 map_instance_id, observer_id, schema_version이 있다. [정상 관측 예제](contracts/observation.valid.json)의 형식을 만들어 반환한다. 미구현 시 `observation_not_implemented`로 실패하며 빈 관측으로 실행하지 않는다.
3. 현재 게임 스레드에서 빠르게 관측 가능한 상태만 수집한다. 대화는 넣지 않는다. 관측 호출 자체에서 NavMesh 검색/네트워크/모델 응답을 동기 대기하지 않는다.
4. 위치·장애물·발판 점유·문 열림·플레이어 통과 등 판단에 필요한 공개 사실을 state와 후보에 넣는다. 숨은 문/발판/목표는 known_objects뿐 아니라 candidate/depends_on/exit_id에서도 제외한다. 모름은 `null` 또는 명시적 `unknown`으로 표현하고 false로 꾸미지 않는다.
5. `observation_revision`은 같은 인스턴스에서 단조 증가, `observed_at`은 조회 시점 UTC ISO8601이다. 이전 관측 캐시를 현재 시각만 바꿔 최신이라고 보내지 않는다. 실행 전제나 길이 바뀌면 후보 guard_token도 바꾼다.
6. 선택형 변화 알림은 공유 소켓에 `{type:'game.observation.changed', schema_version:1, session_id, map_instance_id, observation_revision}`를 보낸다. C++에서는 소유 Bridge의 `SendGameMessage()`를 사용한다. 현재 조정기는 이 이벤트를 매 프레임 추론 트리거로 사용하지 않는다. 새 맵은 새 hello/인스턴스로 연결한다. 범용 조건부 예약은 후속 범위다.

**좌표·객체 기준:** 예제는 Unreal 월드 좌표/cm/왼손 좌표계/X 전방/Y 오른쪽/Z 위/원점 [0,0,0]이다. 실제 맵 원점과 rebasing 여부를 반영해야 한다. 그리드면 셀 단위, cell_size, 원점, 축, 층 z 의미를 함께 합의한다. 서로 다른 표현을 같은 revision/좌표계로 보내지 않는다. 객체 ID는 표시명·색·매번 변하는 런타임 Actor 이름 대신 맵 정의의 고유 태그나 명시적 ID 표를 사용한다. 위치/표시색 변경에도 ID가 유지되고 같은 ID가 두 액터를 가리키지 않아야 한다. 새 플레이 인스턴스는 map_instance_id로 구분한다.

`execution_idle`은 새 실행을 받아도 되는 실제 엔진 상태다. 기존 BeginPlay MoveTo, 이전 소켓의 미확인 동작까지 포함한다. 컴포넌트도 자기 장부에 미종결 실행이 있으면 이 필드를 false로 덮어쓴다. 기존 자동 이동과 새 실행기가 동시에 캐릭터를 조종하지 않게 연결해야 한다.

**10/8 선택형 시점 정보:** `known_objects[].view_context`는 `player_distance_m`(0 이상), `player_right_m`, `player_forward_m`(각각 유한 수치) 세 필드를 담는다. 존재하면 세 필드가 모두 필요하며 다른 필드는 허용하지 않는다. 현재 어댑터의 거리는 플레이어 몸체→접근 위치, 좌우·전방 투영은 카메라 시점→접근 위치이며 단위는 미터다. 월드 `position`의 cm 단위와 구분한다.

이 값은 판단 입력 시점에 “오른쪽/앞쪽” 같은 표현을 특정 후보 ID로 해석하는 참고 정보다. 이후 회전/이동이 선택한 ID를 바꾸지 않는다. 불명확하면 모델이 질문하고 새 정정은 새 지시로 처리한다. Node와 C++ guard는 `view_context`만 조건 비교에서 제외하며 객체 ID·공개 범위·접근 위치·실제 상태·후보·인수·좌표계·실행 idle을 계속 검사한다. `state`에 들어 있는 거리 값까지 이름으로 제외하지 않는다. 기존 `view_context` 없는 관측은 새 Node에서 유효하지만, 새 관측은 구형 Node의 엄격한 스키마에서 거부될 수 있다.

경민이 제공/합의할 것: 퍼즐 브랜치·커밋·레벨 경로, AI/플레이어/발판/문 ID 표, 좌표계, 공개 범위, 관측 샘플(이동 전/유지/통과), revision/guard 갱신 조건, 통과를 판정하는 실제 이벤트.

## 서준영 — 모델 입출력

기본 `HttpActionModel`은 **확인된 정확한 endpoint**에 decision_input JSON을 POST하고 decision_response JSON을 받는다. `/v1/chat/completions`, `/responses`, 임의 모델명/포트를 추측하지 않는다. URL에는 인증정보/쿼리를 넣지 않으며 redirect를 따르지 않는다. 프로젝트 키 처리 원칙상 인증이 필요하면 명시적으로 주입한 클라이언트/헤더 어댑터에서 관리한다.

```powershell
$env:COORDINATOR_MODE = 'unreal'
# ACTION_MODEL_URL에는 실제 받은 주소를 설정한다.
npm start
```

모델 API가 이미 다른 형태면 **새 어댑터의 decide(input,{signal})만 구현**한다. 실제 API 프롬프트에 `input.user_request`, `input.dialogue`, `input.memory`, `input.observation`, `input.current_execution`, `input.recent_results`를 함께 넣고 반환을 공통 응답으로 변환한다. `input.initial_scene`가 있으면 초기 사전 정보로 별도 포함하고 현재 상태·실행 허가로 사용하지 않는다. 모델에 관측 ID만 주고 본문을 빠뜨리지 않는다. 요청/응답 ID는 앱이 발급한 것을 wrapper에서 검증하고 복사하며, 다른 호출의 결과를 현재 요청 ID로 재포장하지 않는다.

선택형 `ResponsesActionModel({client,model})`도 있다. SDK의 standalone `client.responses.create`를 사용한다. 이 어댑터는 행동 모델 자리 하나이며 Live의 managed Responses 백엔드는 켜지 않는다. client와 model은 호출자가 명시적으로 주입한다. 현재 코드가 사용자 키나 모델명을 자동 탐색하지 않는다. 실제 이 어댑터의 API 호출은 이번 작업에서 검증하지 않았다.

모델 취소 확인 지원 여부, 서버의 timeout/연결 종료 후 계산 정책을 알려 달라. 단순 fetch abort를 원격 계산 종료로 볼 수 없어 현재 HTTP 어댑터는 그 상태에서 후속 판단을 보류한다. 자동 재시도는 없다.

**10/8 HTTP 종료 판정 보완:** `ChatActionModel`과 `HttpActionModel`은 응답 본문을 끝까지 받은 경우와 전송 중 끊긴 경우를 구분한다. 연결 단절·본문 중단·어댑터 시간 초과·응답 크기 제한으로 읽기를 중단하면 `remoteWorkUnconfirmed=true`를 가진 오류를 조정기에 전달한다. 조정기는 모델 작업을 미확인 상태로 유지해 다음 판단과 세션 재시작을 막는다. 서버 작업이 실제 종료됐는지 확인하고 Node 런타임을 다시 시작해야 하며, 앱이 임의로 원격 종료를 확정하지 않는다.

초기 접속 거절·DNS 실패·연결 수립 시간 초과처럼 요청이 모델에 전달되지 않았음이 명확한 오류는 `model_connection_failed`로 처리해 서버를 시작한 뒤 새 요청을 허용한다. 완전히 받은 HTTP 오류 응답·JSON/후보 검증 실패도 다음 요청을 허용한다. 각 호출의 자동 재전송은 하지 않는다. 주입한 다른 모델 어댑터도 결과를 못 받은 것이 원격 계산 종료를 뜻하지 않으면 오류에 `remoteWorkUnconfirmed=true`를 명시할 수 있다.

명시적인 boolean `remoteWorkUnconfirmed`가 있으면 로컬 취소 신호보다 우선한다. `false`는 요청 미전송 또는 응답 수신 완료를 어댑터가 확인했을 때만 사용한다. 여러 주소를 시도한 `AggregateError`는 하위 오류가 **모두 connect 단계**일 때만 미전송으로 판정한다. 읽기 시간 초과를 접속 실패로 간주하지 않는다.

확인 질문의 모델 디코딩 스키마와 공통 응답 계약은 같은 `questionSchema`를 사용한다. 최대 길이는 Unicode 코드 포인트 300개이며, 공통 문자열 스키마의 길이 검사도 코드 포인트 기준이다. 잘못된 UTF-16·NUL·전체 payload 바이트 검사는 유지한다. Live에 전달하는 안내는 별도로 400바이트 이내로 자른다.

## 서준영 — 실제 이동·상호작용

- `CanExecuteGameAction(CommandJson)`: **기본 false**. candidate_id/guard_token/target_id/arguments를 현재 관측과 ID→액터 매핑으로 다시 검사한다. 객체 생존·접근·발판/문 조건과 담당 실행기의 idle까지 게임 스레드에서 확인한다. 이 검사 직후 `ExecuteGameAction`이 같은 스레드에서 호출된다.
- `ExecuteGameAction(OperationId,CommandJson)`: 허용된 move_to/hold_plate/wait만 기존 AIController/MoveTo/유지 로직으로 연결한다. 코드 문자열/콘솔 명령/임의 UFunction 호출로 일반화하지 않는다.
- `ReportGameAction(OperationId,Status,Phase,ResultJson,ErrorCode)`: 실제 엔진 이벤트를 보고한다. 컴포넌트가 저장한 session/map/task/epoch/operation과 증가 sequence를 붙인다. 모델의 “성공” 문장을 result로 사용하지 않는다.
- `CancelGameAction(OperationId)`: MoveTo·유지 작업을 실제로 정지/해제하고 나서 cancelled + confirmed=true를 보고한다. 취소 수신만으로 완료 이벤트를 만들지 않는다. EndPlay도 미종결 작업에 취소를 요청한다.

동일 operation_id는 다시 실행하지 않는다. 컴포넌트의 인스턴스당 장부 상한은 2,000이다. 상한/중복/잘못된 envelope는 거부하며, 애플리케이션에서 접수를 확인할 수 없으면 unknown이 된다. 임의 재발급·재실행하지 않는다.

### 기존 enum을 바꾸지 않는 매핑

| 기존 값 | 공통 status/phase | 필요한 실제 증거 |
|---|---|---|
| Idle | 실행 중 작업 없는 상태. 완료로 변환하지 않음 | idle 여부 |
| MovingToPlate | running / moving | 이동 시작/진행 |
| HoldingPlate | running / holding | `plate_held=true`, 실제 접촉 |
| WaitingForPlayer | running / waiting_for_player | `plate_held=true`, 발판 계속 유지 |
| Completed | completed / null | hold 작업이면 `player_passed=true`, `held_until_passage=true` |
| Failed | failed / null | `confirmed=true`, 실제 실패 사유 |

accepted는 공통 실행 수신 단계다. 기존 enum에 추가하도록 강제하지 않는다. cancelled와 unknown도 기존 enum을 임의로 바꾼 값이 아니라 **경계에서 협의할 실행 수명 초안**이다. unknown은 앱의 미확인 상태이므로 엔진 status 목록에는 없다. 실패/취소/부분 실행의 실제 의미는 세 사람이 확인해야 한다.

**10/8 진행·취소 수명 보완:** 같은 status/phase/result/error의 heartbeat도 sequence 검증과 실행 생존 타이머 갱신에 사용하지만, 이력·화면·대화 AI에 같은 알림을 반복하지 않는다. 취소 대기 중 heartbeat는 취소 확인 기한을 연장하지 않는다. 취소 확인 시간이 초과되면 반복 취소로 `unknown`을 숨기지 않으며, 동일 작업/실행 ID의 늦은 실제 정지 확인이 오면 `cancelled`로 갱신한다. 취소 대기 중 **새 command_id**로 같은 문장을 제출하면 별도 요청으로 대기하고 실제 정지 확인 후 한 번 실행한다. 같은 command_id의 재전송은 계속 중복 제거한다.

음성 재연결에서는 브라우저가 생성 응답/데이터 채널의 세션 ID와 상태 방송의 ID를 대조한다. 새 세션 생성 전의 오류는 HTTP 실패 경로로 정리한다. 네이티브 UI는 `voice.start` 뒤 서버가 순서대로 보내는 새 `connecting` 상태를 기다리며 그 이전의 종료 상태는 무시한다. 명시적 시작 실패 응답과 새 세션의 오류·단절은 계속 마이크/재생을 정리한다.

### 공유 소켓 envelope

기존 hello의 protocol:1과 print/result 메시지는 그대로다. 게임 컴포넌트가 활성화되면 hello에 `game:{schema_version:1,map_instance_id,observer_id}`가 붙는다.

| Node → Unreal | Unreal → Node |
|---|---|
| `{type:'game.observation.request',request_id,context}` | `{type:'game.observation',request_id,observation}` 또는 error |
| `{type:'game.action.execute',command}` | `{type:'game.execution.event',event}` (accepted 후 running/terminal) |
| `{type:'game.action.cancel',command:{schema_version,session_id,map_instance_id,task_id,task_epoch,operation_id}}` | 같은 operation의 cancelled 또는 실제 실패/완료 |

## 합의가 필요한 항목과 통합 시연

**2026-10-08 전사 보관 수정:** `COORD_MAX_UTTERANCES`는 전사 조각 수가 아닌 발화 단위에 적용한다. 연결부는 오래된 발화의 조각을 함께 정리하며, 현재 요청의 앞부분을 잘라서 후보로 만들지 않는다. 4,000자 발화 제한·세션 전사 이벤트 상한·실제 역순/누락 시 거절·명시적 확정 원칙은 유지한다. 긴 일반 대화나 AI 답변만으로 이후 위임이 영구 차단되던 문제를 [실제 로그 재생과 Live 시험](VOICE_TRANSCRIPT_RETENTION_FIX_20261008.md)으로 수정했다.

공통으로 계약 필드/행동 이름, 확인 질문과 수정 UX, 관측/실행 한도·timeout, 결과 미확인 재조회 방식, 취소 확정 근거, 출력 잠금과 게임 행동 간 관계를 합의해야 한다. 임의 지연 목표를 정하지 않았다. 게임 모드에서 print 도구를 행동 모델에 추가하지 않았고 수동 출력 회귀 경로만 유지한다.

1. 실제 모듈로 개발 화면의 확정 텍스트 “내가 문을 통과할 때까지 파란 발판을 밟고 있어”를 입력한다. 실제 맵의 이름/ID/규칙에 맞게 문장을 바꾼다.
2. 동일 request_id에 대해 조정기의 decision_input 로그와 모델 서버 수신 로그를 함께 확보한다. session/map/task/epoch/revision도 확인한다.
3. 동일 operation_id로 엔진 접수 → MoveTo 진행 → 실제 발판 접촉·유지 → 플레이어 통과 → 완료를 남긴다. 시작/도착/완료 시각을 분리한다.
4. 최신 관측 실패, 모호한 대상, 모델 응답 오류, 취소, 느린 이전 응답, 연결 단절을 각각 확인한다.
5. 실제 Live 세션·마이크로 같은 흐름을 시험한다. Unreal 패널의 음성 후보 확인, 이동/판단 중 질문과 답변, actual output PCM과 사람의 청취, 취소/끼어들기를 별도 확인한다. API 문맥 접수, 음성 데이터 수신, 실제 스피커 재생을 서로 대체하지 않는다.

2026-10-08부터 서버 CLI는 [진단 기록기](DIAGNOSTICS.md)를 기본 연결한다. `decision_input`, `decision_response`, `execution_command`, `execution_result`와 음성 전사·위임·후보 변경을 `Saved/GameplayDiagnostics`에 자동 기록한다. 크기 한도에 걸린 레코드는 명시적인 생략 이벤트를 남긴다. 실험 문장/게임 상태는 저장되며 키·인증 헤더·원본 마이크는 제외한다. `COORD_DIAGNOSTICS=0`이면 기록을 끈다. `scripts/demo-coordinator.mjs`의 기존 모의 보고서도 별도로 유지한다.

## 2026-10-15 추가: Puzzle Lab 선택형 연결

`PuzzleLabAIBridge`는 기존 LV_Kyungmin 어댑터와 별개다. [구현·에디터 배치·검증 한계](../../../Docs/CausalJsonDiscovery.md)의 2026-10-15 항목을 따른다. 기존 문서의 `hold_plate` 의미는 바뀌지 않는다.

- 새 후보 `interact(target_id, {})`: 장치 API가 한 번 수락했을 때만 완료, `result.interaction_applied=true` 필수. 문 변화의 인과 증거/레벨 완료는 아니다.
- 새 후보 `occupy_plate(target_id, {})`: 실제 해당 AI 점유를 확인한 시점에 완료, `result.plate_held=true` 필수. 문 통과까지 유지 완료를 뜻하지 않는다. 이후 새 이동 전까지 그 위치에 남는다.
- 둘 다 현재 observation의 정확한 candidate/guard/dependency 검사와 기존 작업 중복/취소 규칙을 따른다. Node와 Unreal 공유 허용 목록·결과 검사를 함께 갱신했다. 기존 생산자는 새 후보를 생성하지 않으므로 기존 경로에는 새 실행 권한이 생기지 않는다. 새 생산자는 구버전 소비자와 혼용하지 않는다.
- Lab은 initial_scene 정답 관계를 보내지 않는다. 자동 Volume 현재 샘플을 행동 입력으로 축약하며 기록 원본의 대체가 아니다. 대화/최근 실행 결과 외에 과거 관찰 파일을 학습 기억으로 적재하는 기능은 아직 없다.
- 40개 선택 Node 시험 통과. 전체 소켓 통합은 ws 의존성 부재로 미검증, Unreal 빌드·실플레이 미실행. 과거 성공 기록과 구분한다.

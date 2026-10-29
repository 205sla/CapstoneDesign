# 팀원별 연결부 5종 사용 안내

**2026-10-23 행동 v2:** 새 작업은 [공통 계약·자체 검사](ACTION_CONTRACT.md) → [담당자 적용](MIGRATION.md) 순서로 읽는다. 계약 도구만 제공됐으며 실제 연결은 각 담당자가 수행한다. 아래는 기존 v1 사용 안내다.

**2026-10-08 갱신:** 경민 맵의 초기 JSON·현재 관측·실제 이동/유지/취소/통과 연결을 구현하고 엔진에서 검증했다. [현재 연결 사용법](KYUNGMIN_CONNECTION.md)을 먼저 본다. 아래 담당 구분과 계약 5종은 유지하며 실제 행동 모델/API·음성 연결은 남아 있다.

작성일: 2026-10-01. 경민은 **게임 상태를 제공**하고, 준영은 **행동 모델과 실제 동작을 연결**하며, 영호는 **요청부터 결과까지 조정**한다. 이 문서는 각자 기존 코드에서 무엇을 붙이면 되는지 설명한다.

여기서 5개는 한 작업에서 주고받는 **JSON 데이터 형식**이다. Unreal 쪽은 기존 `/unreal` 소켓을 공유하고, 기본 모델 어댑터는 확인된 HTTP 주소 하나를 사용한다. 현재 구현 기준은 `869708e`이며, 데이터 규격은 팀 합의 전 임시 v1이다. 실제 팀원 맵·모델을 연결한 시험은 남아 있다.

## 5개가 사용되는 순서

예시 지시는 “내가 문을 통과할 때까지 파란 발판을 밟고 있어”다. 발판 이름과 ID는 설명용이며 실제 맵에 맞게 바꾼다.

| 번호와 이름 | 누가 만들어 누구에게 주나 | 담는 내용과 사용 방법 | 전체 JSON 예제 |
|---|---|---|---|
| ① `observation` 관측 | 경민의 게임 필터 → 영호의 조정기 | 보이는 발판·문, 위치·상태, 지금 가능한 행동을 보낸다. 조정기는 판단 전과 실행 직전에 조회한다. | [관측](contracts/observation.valid.json) |
| ② `decision_input` 판단 요청 | 영호의 조정기 → 준영의 행동 모델 | 사용자 지시 + 관련 대화·기억 + ① 관측 본문 + 실행·결과 기록을 묶는다. 준영은 이를 실제 모델 입력으로 변환한다. | [판단 입력](contracts/decision_input.valid.json) |
| ③ `decision_response` 판단 응답 | 준영의 모델 어댑터 → 영호의 조정기 | 관측에 제시된 행동 중 하나를 선택하거나 확인 질문을 돌려준다. 예: 해당 발판을 통과할 때까지 유지. | [행동 선택](contracts/decision_response.valid.json) · [질문](contracts/decision_response.ask.json) |
| ④ `execution_command` 실행 명령 | 영호의 조정기 → 준영의 Unreal 실행기 | 응답 검사와 최신 상태 재검사를 통과한 행동에 실행 ID·조건·접수 기한을 붙인다. 준영은 이를 기존 이동·유지 함수로 연결한다. | [실행 명령](contracts/execution_command.valid.json) |
| ⑤ `execution_event` 실행 결과 | 준영의 Unreal 실행기 → 영호의 조정기 | 실제 이동·접촉·유지·통과·실패·정지를 보고한다. 조정기는 화면과 대화 AI에 상태를 전달한다. | [진행 이벤트](contracts/execution_event.valid.json) · [실패](contracts/execution_event.failed.json) |

사용자가 말한 내용은 영호가 ②에 합친다. 경민의 ①은 게임에서 관측 가능한 사실만 다룬다. 준영의 모델이 ③을 반환하면 조정기를 거쳐 ④가 나오고, 게임에서 확인한 결과가 ⑤로 돌아온다. **발판 도착이나 유지 시작만으로 작업을 완료하지 않는다.**

## 경민이 연결할 부분

핵심은 **기존 퍼즐 상태를 ① 관측 형식으로 반환하는 함수 하나**다. 준영과 객체 ID 및 실제 통과 이벤트도 공유한다.

1. 퍼즐의 `GPTLivePrintBridge` Actor에 `UGPTLiveGameComponent`의 Blueprint/C++ 서브클래스를 추가한다. 게임 연결을 준비한 뒤 `bEnabled=true`와 해당 AI의 `ObserverId`를 설정한다. 같은 연결에서 관측과 실행이 이 컴포넌트를 함께 쓴다.
2. `BuildGameObservation(ContextJson)`을 구현한다. 전달받은 `schema_version`, `session_id`, `map_instance_id`, `observer_id`를 사용해 [관측 예제](contracts/observation.valid.json) 형태의 JSON 문자열을 반환한다.
3. `known_objects`에 공개된 객체의 고유 ID·위치·상태를 넣고, `available_actions`에 실제 실행 가능한 후보를 넣는다. 현재 행동은 `move_to`, `hold_plate`, `wait`다. 후보의 대상과 의존 객체도 공개 범위에 있어야 한다.
4. 실제 스냅샷에 `observed_at`과 단조 증가하는 `observation_revision`을 붙인다. 행동의 전제가 바뀌면 해당 후보의 `guard_token`도 바꾼다. `execution_idle`은 이전 연결이나 기존 자동 이동까지 포함한 실제 실행 가능 상태다.
5. 준영에게 **객체 ID → Actor 매핑, 발판 접촉·해제, 플레이어 통과 이벤트**를 전달한다. 두 사람이 같은 객체·조건을 기준으로 실행 직전 검사와 완료 판단을 해야 한다.

영호에게 전달할 최소 자료는 **브랜치·커밋·레벨 경로, 객체 ID 표, 좌표 기준, 이동 전·유지 중·통과 후 관측 JSON 3개**다. 월드 좌표 예제는 cm 단위이며 그리드 표현을 쓰면 원점·축·셀 크기를 함께 맞춘다. 아직 없는 값은 임의로 만들어 실제 정보처럼 채우지 않는다.

## 준영이 행동 모델에 연결할 부분

핵심은 **②를 받아 실제 모델에 넣고 ③으로 돌려주는 변환**이다. 대화나 기억을 별도로 수집할 필요 없이 조정기가 묶어 준 입력을 사용한다.

1. `decision_input`의 `user_request`, `dialogue`, `memory`, `observation`, `current_execution`, `recent_results`를 모델 입력에 포함한다. 관측 ID만 보내지 말고 관측 본문과 행동 후보도 포함한다. 10/7 추가한 선택 필드 `initial_scene`는 [경민 JSON 연결 안내](KYUNGMIN_COMPATIBILITY.md)에 따라 초기 사전 정보로 별도 포함한다. 그 안의 행동 이름 목록은 실행 후보가 아니다.
2. 모델이 행동을 선택하면 `kind: "action"`, 선택한 `candidate_id`, 해당 후보와 동일한 `action` 객체를 반환한다. 대상이 모호하면 [질문 예제](contracts/decision_response.ask.json)처럼 `kind: "ask"`와 `question`을 반환한다.
3. 다음 값은 **그 응답을 만든 입력에서 그대로 복사**한다: `schema_version`, `session_id`, `map_instance_id`, `request_id`, `task_id`, `task_epoch`, `observation_revision`. 다른 요청의 결과를 현재 요청 ID로 바꾸어 보내지 않는다.

기존 API를 연결하는 방식은 다음 둘 중 하나다.

| 현재 API 형태 | 연결 방법 |
|---|---|
| ② JSON을 POST로 받고 ③ JSON을 직접 반환할 수 있음 | 실제 endpoint를 `ACTION_MODEL_URL`에 설정한다. 기본 `HttpActionModel`을 그대로 사용한다. |
| 채팅 API 등 기존 요청·응답 형식을 유지해야 함 | `decide(input, {signal})` 어댑터에서 입력과 응답을 변환한다. 영호가 `CoordinatorRuntime`의 `actionModel` 인수에 주입한다. |

모델이 임의의 Actor 이름이나 실행 코드를 출력하게 하지 말고 **이번 관측의 후보 중에서 선택**하게 한다. 행동 모델은 이 자리 하나를 교체한다. 실제 endpoint·모델 식별자·실행 명령·요청/응답 예제 1쌍과 취소 지원 여부를 영호에게 주면 연결할 수 있다. HTTP 요청 취소만으로 서버의 계산 종료를 확정할 수 없으므로 원격 취소 의미도 함께 알려 준다.

## 준영이 Unreal 동작에 연결할 부분

실제 함수 선언은 [GPTLiveGameComponent.h](../../../Plugins/GPTLiveBridge/Source/GPTLiveBridge/Public/GPTLiveGameComponent.h)에서 확인한다.

| 함수 | 연결 담당 | 기존 코드에 붙일 내용 |
|---|---|---|
| `BuildGameObservation(ContextJson)` | 경민 | ① 현재 게임 상태를 반환한다. |
| `CanExecuteGameAction(CommandJson)` | 준영·경민 | ④의 대상·후보·guard·조건·실행 가능 상태를 게임 스레드에서 최종 확인한다. 기본값은 `false`다. |
| `ExecuteGameAction(OperationId, CommandJson)` | 준영 | ④의 `action`을 기존 AIController 이동·발판 유지·대기에 연결한다. 전달된 `OperationId`를 보관한다. |
| `CancelGameAction(OperationId)` | 준영 | 해당 실행을 실제로 정지·해제한 뒤 취소 결과를 보고한다. |
| `ReportGameAction(OperationId, Status, Phase, ResultJson, ErrorCode)` | 준영 | 실제 엔진 사건이 발생했을 때 호출한다. 컴포넌트가 ⑤의 ID와 증가하는 `sequence`를 붙여 전송한다. |

위 표는 C++/Blueprint 함수 5개다. 앞의 데이터 형식 5개와 구분해서 보면 된다. `Build`, `CanExecute`, `Execute`, `Cancel`은 게임별 구현을 붙이고, `Report`는 제공된 함수를 호출한다. 경민은 게임 사실과 이벤트를 제공하고 준영은 진행 중인 `OperationId`와 연결한다.

발판 유지 작업에서는 아래처럼 보고한다. `Phase`가 없는 때는 함수 인수에 빈 문자열을 넣으면 전송 JSON에서 `null`이 된다. 결과가 있는 경우 `ResultJson`에는 `confirmed: true`와 실제 상황을 설명하는 `detail`이 필요하다.

| 실제로 일어난 일 | `Status` / `Phase` | 결과에 담을 사실 |
|---|---|---|
| 실행 전 검사 통과 | `accepted` / 없음 | 컴포넌트가 자동 전송한다. 직접 중복 보고할 필요 없다. |
| 캐릭터 이동 시작 | `running` / `moving` | 이동 시작 사실. 아직 도착·완료로 표시하지 않는다. |
| 실제 발판 접촉·유지 | `running` / `holding` | `plate_held: true` |
| 발판을 유지하며 통과 대기 | `running` / `waiting_for_player` | `plate_held: true` |
| 플레이어 통과까지 유지 확인 | `completed` / 없음 | `player_passed: true`, `held_until_passage: true` |
| 경로 실패 등 실제 실패 | `failed` / 없음 | 실패 사실과 `ErrorCode` |
| 취소 후 실제 정지·해제 확인 | `cancelled` / 없음 | 정지 확인 사실 |

예를 들어 실제 통과와 유지가 확인된 시점의 `ResultJson` 인수는 다음과 같다. 이 객체는 ⑤ 전체가 아니라 `ReportGameAction`에 넘길 결과 부분이다.

```json
{
  "confirmed": true,
  "detail": "플레이어 통과까지 발판을 유지함",
  "player_passed": true,
  "held_until_passage": true
}
```

이 결과를 기존 `OperationId`, `Status="completed"`, 빈 `Phase`와 `ErrorCode`로 보고한다. 같은 실행의 이동·유지·완료·취소에 같은 ID를 사용한다. 연결 단절로 결과를 모르거나 취소 요청만 받은 상태에서는 완료·취소 확인을 만들어 보내지 않는다.

## 영호가 맡는 연결과 함께 확인할 순서

영호는 확정 요청과 대화·기억을 모으고, ①을 조회해 ②를 만들고, ③을 검사한 뒤 재관측하여 ④를 보낸다. ⑤를 받아 작업 상태와 대화 문맥을 갱신하며, 중복 실행·이전 요청의 늦은 응답·실패·취소를 관리한다. 팀원 API나 맵 표현이 바뀌면 이 양끝의 어댑터를 수정한다.

1. 각자 [모의 데모 실행 안내](README.md#바로-실행)로 다섯 형식과 상태 변화를 확인한다. 모의 실행에서 실제 행동 모델 주소가 선택되지 않도록 `ACTION_MODEL_URL`은 비워 둔다.
2. 경민의 실제 관측 JSON과 준영의 실제 모델 응답을 [공통 계약](contracts)에 맞춰 대조한다. 샘플 파일은 형식 참고용이다. 예제의 고정 ID·관측 시각·접수 기한을 실제 요청에 그대로 재사용하지 않는다.
3. 실제 게임 컴포넌트와 모델 어댑터를 연결하고 `COORDINATOR_MODE=unreal`로 실행한다. 팀원 모델 서버는 실행 중인 Node에서 접근 가능해야 한다. 기본 Node relay는 `127.0.0.1`에 열리므로 처음에는 같은 PC에서 Node와 Unreal을 실행한다.
4. [개발 화면](http://127.0.0.1:3000/coordinator.html)에서 확정 텍스트 한 건을 보낸다. 같은 `request_id`로 모델 입력·응답을, 같은 `operation_id`로 엔진 접수·이동·유지·통과 완료를 연결해 확인한다.
5. 모호한 대상, 이동 실패, 취소 후 정지, 늦은 응답을 확인한다. 실제 음성 시연은 텍스트 왕복 뒤에 별도로 진행한다.

세부 규칙과 메시지 봉투는 [통합 안내](INTEGRATION.md), 검증한 범위는 [시험 결과](TEST_RESULTS.md)를 참고한다. 현재 완료된 것은 공통 코드와 모의 검증이며, 위 절차의 실제 팀원 통합은 후속 작업이다.

# 개입 기반 퍼즐 관계 JSON 추출

## 2026-10-14 02:13 KST — OR 플레이어 단독 관찰 및 비교 현황

사용자 제공 OR 맵 `exp-0001`(2026-10-13T17:13:18.330Z)은 player_plate Enter, 집계 유효, 제외 사유 없음이다. 두 발판/문 false에서 플레이어 발판만 true로 변하고 OR 문 bDoorOpen false→true, 좌우 패널 각각 150cm 이동이 관찰됐다. 후보 4개는 문 열림/플레이어 입력 상태/좌우 패널 이동이다. 사본은 `Docs/Evidence/OR20261014_021318_PlayerOnly/`에 로컬 보존했다.

현재 확보한 유효 사용자 플레이 근거: AND AI 단독=닫힘, AND 플레이어 단독=닫힘, AND AI 유지 후 플레이어 추가=열림; OR AI 단독=열림, OR 플레이어 단독=열림. 각 조건의 결과는 해당 규칙 가설과 부합하지만 일반 관찰 JSON을 프로그램이 통합해 AND/OR로 분류한 것은 아니다. 정식 무행동 대조, OR 복합 조건의 유효 기록, 역순/반복 실험이 남아 있다. 다음 구현 제안은 불필요한 엔진 정보 필터링, 실행 간 누적과 환경 구분, 제한된 규칙 후보 비교 결과 JSON이다. 이 제안의 코드는 아직 수정하지 않았다.

## 2026-10-14 02:11 KST — AND AI 유지 후 플레이어 추가, 유효 순차 관찰

사용자 제공 `LV_Kyungmin_1014` 출력에서 exp-0001(ai_plate Enter, 17:11:19.288Z)과 exp-0002(player_plate Enter, 17:11:28.462Z)가 모두 유효하며 제외 사유가 없다. 첫 관찰은 두 발판 false/문 false에서 AI 발판 및 문 내부 AI 입력 상태만 true로 바뀌고 문은 닫힘 유지. 두 번째 관찰의 before_state는 AI 발판 true/플레이어 발판 false/문 false이며, 플레이어 진입 후 문 true와 좌우 패널 각각 150cm 이동이 기록됐다. 그래프 후보는 총 5개이며 문 열림 후보의 source는 player_plate, 근거는 exp-0002다. 이는 AI가 이미 누르고 있는 시작 조건 아래의 변화이며 플레이어 단독 원인이나 완전한 AND 규칙 확정을 의미하지 않는다. 앞선 각각의 단독 관찰과 함께 AND 가설과 부합하지만 역순/대조/반복 및 규칙 자동 비교는 별도 과제다. 파일은 `Docs/Evidence/AND20261014_021119_AIThenPlayer/`에 로컬 보존했고 원본을 유지했다. 다음 최소 비교 조건은 OR 맵의 플레이어 단독 관찰이다.

## 2026-10-14 02:09 KST — AND 플레이어 발판 단독 유효 관찰

사용자 플레이 `LV_Kyungmin_1014`의 `exp-0001`(2026-10-13T17:09:16.675Z)은 player_plate Enter, valid_for_aggregation=true, 제외 사유 없음이다. 시작 시 두 발판 및 문은 false였고 변화는 player_plate.bIsPressed와 door_01.bPlayerOnPlate의 false→true 두 개다. AI 발판/문 열림/패널 이동 변화는 없다. 그래프의 후보 한 개는 입력 전달 상태 bPlayerOnPlate이며 문 열림이 아니다. 사본은 `Docs/Evidence/AND20261014_020916_PlayerOnly/`에 로컬 보존했다. AND의 두 단독 조건은 각각 1회 유효 관찰됐으며 복합 조건의 유효 관찰은 아직 없다. 다음 안내는 새 플레이에서 AI 발판 진입 후 관찰 종료까지 기다린 뒤 AI가 계속 점유한 상태에서 플레이어 발판에 진입하는 순차 조건부 관찰이다. 이는 같은 초기 상태에서 두 입력을 동시에 개입한 실험과 구분하며 순서/누적 효과 및 완전한 AND 판별을 배제하지 않는다.

## 2026-10-14 02:07 KST — AND AI 발판 단독 유효 관찰, OR와 비교

사용자 플레이 `LV_Kyungmin_1014`의 `exp-0001`(2026-10-13T17:07:43.247Z)은 ai_plate Enter, valid_for_aggregation=true, 제외 사유 없음이다. 시작 시 두 발판 및 bDoorOpen은 false. 변화는 ai_plate.bIsPressed와 door_01.bAIOnPlate의 false→true 두 개뿐이며 플레이어 발판, 문 열림 및 패널 위치 변화는 없다. 관찰 종료 시 문은 닫힘 상태를 유지한 것으로 확인된다. 그래프 후보 한 개는 입력 전달 상태 bAIOnPlate에 관한 것으로 문 열림을 뜻하지 않는다. 앞서 보존한 OR AI 단독 관찰은 문 열림/패널 이동을 기록했다. 따라서 같은 AI 단독 입력에 대한 두 환경의 다른 결과가 실제 관찰 JSON으로 확보됐다. 각각 1회이며 대조/반복/복합 조건 전체 검증이나 자동 AND/OR 분류 완료는 아니다. 사본은 `Docs/Evidence/AND20261014_020743_AIOnly/`에 로컬 보존했고 Saved 원본은 유지했다. 다음 독립 조건은 AND 플레이어 발판 단독 관찰이다.

## 2026-10-14 02:06 KST — AND 두 입력 변화, 중첩 관찰로 집계 제외

사용자 제공 결과 확인: 최신 InitialGameState는 `LV_Kyungmin_1014`, 관찰 대상은 원본 `BP_PuzzleDoubleDoor_C`다. `exp-0001`(2026-10-13T17:06:01.342Z)은 AI 발판 Enter로 시작했고 약 0.61초 뒤 다른 관찰 호출로 `overlapping_intervention`, 집계 무효 처리됐다. 시작 시 두 발판/문이 false였고 종료 시 두 발판과 bDoorOpen이 true, 좌우 패널이 약 60.46cm 이동했다. AI 단독 시험이 아니라 두 입력이 변한 기록이다. CausalGraph.edges는 비어 있다. 직전 실행 로그에는 AI 발판 관찰과 플레이어 발판 관찰의 완료 행이 있지만 상세 JSON은 최신 플레이로 덮어써져 이전의 전체 상태를 확정할 수 없다. 현 출력은 `Docs/Evidence/AND20261014_020601_Overlapping/`에 로컬 보존했다. 독립 시험마다 다음 실행 전에 결과를 보존해야 한다. 코드/에셋은 수정하지 않았다.

## 2026-10-14 — OR 단독 관찰의 수집 잡음 진단(미수정)

보존된 `OR20261014_015900_AIOnly/InterventionLog.json` 첫 관찰의 before_state를 계산하면 Actor 40개, state 항목 1,074개다. 핵심 발판 두 개와 문 외에 GameMode/GameState/GameSession/HUD/WorldSettings, 내비게이션 데이터, GameplayDebugger, BuoyancyManager, 조명/안개/구름, 정적 지형 등이 들어 있다. `IsObservableActor`는 일부 타입/태그만 제외하고 Volume 영역으로 선정하며, 초기 장면 추출의 AutoIncludeClasses 선택을 적용하지 않는다. `CaptureActor`는 상속 프로퍼티까지 열거하므로 BlueprintVisible인 엔진 기본 네트워크/수명/LOD 등의 스칼라도 들어간다.

시작 스냅샷이 관찰 로그와 그래프 contexts에 중복 저장되고, BuildContextKey가 전체 수집 상태를 정확히 비교하므로 무관한 상태 변화도 실험 그룹을 분리할 수 있다. 후보 4개 중 bAIOnPlate는 입력 상태 복제, 좌우 패널 이동은 문 열림의 물리적 근거이므로 결과 요약에서 그룹화할 여지가 있다. 단, 내부 변수/위치/가시성/충돌을 일괄 삭제하면 다른 퍼즐의 실제 상태를 놓칠 수 있다. 엔진 관리 정보 제외, 정적 메타데이터 분리, 디버그 원시 기록과 핵심 결과 분리를 권장하며 필터/스키마/코드 수정은 하지 않았다.

## 2026-10-14 01:59 KST — OR AI 발판 단독 관찰 유효 기록

사용자 플레이 출력의 `exp-0001`(2026-10-13T16:59:00.694Z)은 `ai_plate / Enter`, `valid_for_aggregation=true`, 제외 사유 없음으로 확인됐다. 시작 시 두 발판과 문이 false였고, 종료까지 AI 발판만 true로 변했으며 플레이어 발판의 상태 변화는 없었다. OR 문 bDoorOpen false→true, bAIOnPlate false→true, 좌우 패널 각각 150cm 이동이 기록됐다. 총 변화 5개(입력 발판 자체 포함), CausalGraph 관계 후보 4개(문 상태/AI 입력 상태/좌우 패널)다. 근거는 유효 개입 1회, 대조 실험 0회이며 상태는 candidate다. 이는 AI 단독 입력 시 문 열림을 관찰한 결과이지 OR 규칙의 자동 판별이나 인과 확정은 아니다. 다음은 플레이 재시작 후 플레이어 발판 단독 관찰이다. 출력 사본은 `Docs/Evidence/OR20261014_015900_AIOnly/`에 로컬 보존했으며 Saved 원본은 유지했다.

## 2026-10-14 01:57 KST — OR 관찰 출력 확인, 중첩 관찰 제외

사용자 제공 JSON 세 파일을 분석했다. 최신 초기 상태의 `door_01`은 한 개이며 관찰 대상 클래스는 `BP_PuzzleDoubleDoor_OR_C`다. `exp-0001`은 AI 발판 Enter로 시작했고 시작 시 두 발판과 문은 false였다. 약 1초 관찰 동안 두 발판 모두 true, 문 bDoorOpen도 true로 변했으며 좌우 문 패널이 각각 150cm 이동했다. 단, 로그에서 첫 관찰 약 0.21초 후 두 번째 관찰 호출을 확인했고 `valid_for_aggregation=false`, `invalid_reasons=[overlapping_intervention]`로 집계 제외됐다. 따라서 `CausalGraph.edges=[]`는 저장 실패가 아니라 현 정책에 따른 결과다. 이 기록만으로 AI 단독 효과나 OR 규칙 판별 성공을 주장할 수 없다.

다음 시험은 플레이 재시작 후 다른 발판을 밟지 않은 채 하나의 발판만 활성화하고 관찰 종료까지 기다려 각각 보존한다. 기존 일반 관찰 경로는 두 입력의 동시 개입 시험을 지원하지 않으므로, 동시 조건을 정식 비교하려면 복합 실험을 한 회차로 시작/완료하는 연결이 필요하다. 단순히 입력 간 시간을 벌리면 두 번째 관찰의 시작 상태가 달라져 동시 조건 시험과 같지 않다. 실제 출력 사본은 `Docs/Evidence/OR20261014_015726/`에 로컬 보존했다. 원본 Saved 파일은 유지했다.

## 2026-10-14 01:52 KST — OR 플레이에서 관찰 JSON 미생성 진단

사용자 실행 결과 `Saved/AI/InitialGameState.json`(`generated_at_utc=2026-10-13T16:52:37.608Z`, OR 맵)의 entities에 `door_01`이 두 번 존재한다. 같은 실행 로그 16:52:40/41 UTC에 `Duplicate causal actor ID 'door_01'; observation rejected.`가 기록됐다. `StartObservation`은 중복 ID 발견 시 관찰 시작 전에 반환하므로 InterventionLog/CausalGraph가 생성되지 않는다. 초기 상태 추출은 별도 경로여서 파일 생성 자체가 관찰 성공을 뜻하지 않는다.

로그에는 OR 문 인스턴스 배치 이력이 있지만 읽기 전용으로 다시 로드한 디스크의 OR 맵에는 원본 문만 있다. 따라서 저장된 맵과 사용자 에디터의 최근 플레이 상태가 다르며, 디스크 조사만으로 현재 남아 있는 중복 인스턴스 이름을 확정하지 않는다. 권장 조치는 에디터에서 OR 문 한 개와 올바른 참조를 유지하고 불필요한 원본/중복 문을 정리한 뒤 맵 저장 및 재시험하는 것이다. 실제로 서로 다른 문을 의도했다면 각각 고유 EntityId가 필요하다. 에셋 수정과 수정 후 플레이 검증은 수행하지 않았다.

## 2026-10-14 — 저장된 BP/맵 구조 직접 확인

UnrealEditor-Cmd의 PythonScriptPlugin과 ObjectExporterT3D로 저장된 에셋을 읽었다. 아래는 그래프 연결 확인 결과이며 실제 플레이 검증은 아니다. 원본 BP/맵은 저장하지 않았고 문·발판 BP 및 두 맵의 내보내기 전후 SHA-256 일치를 확인했다. 임시 원문은 `Saved/BlueprintAudit20261014/`에 있으며 Git 보존 대상이 아니다.

- `BP_PuzzlePressurePlate.UpdatePressedState`: `ActorsOnPlate.Length > 0`을 `bIsPressed`에 기록하고, `TargetDoor.SetPlateState(PlateType, bIsPressed)`를 호출한다. `TargetDoor`는 `BP_PuzzleDoubleDoor` 타입이다.
- `BP_PuzzleDoubleDoor.SetPlateState`: Player/AI 타입별로 `bPlayerOnPlate` 또는 `bAIOnPlate`를 갱신한 뒤 `EvalueateDoorState`를 호출한다. 함수 이름의 철자는 실제 에셋 그대로다.
- `EvalueateDoorState`: 두 상태의 Boolean AND가 참이고 아직 문이 닫혀 있을 때 `bDoorOpen=true`와 `Open`을 실행한다. AND가 거짓인 실행 핀은 연결되어 있지 않다. 별도의 false 설정/Close 노드는 있으나 진입 실행 핀이 연결되지 않았다. 따라서 이 조건 경로는 열림을 유지하는 구조이며, 독립 조건 비교에는 초기화 또는 플레이 재시작이 필요하다.
- `Open`/`Close`는 `TL_Door`의 Play/Reverse를 사용한다. `LeftClosedLocation`/`RightClosedLocation`은 이미 BeginPlay에서 저장한다.
- `LV_Kyungmin_1014`와 `LV_Kyungmin_OR`는 모두 원본 `BP_PuzzleDoubleDoor` 클래스를 사용한다. OR 맵의 두 발판도 해당 맵의 같은 문 인스턴스를 참조한다. 맵 이름만으로 OR 규칙이 구현된 것은 아니다.
- `BP_CasualExperimentRunner`의 `Reset Experiment`, `Apply Experiment Condition` 그래프는 입력/반환 및 실행 구현이 없는 별도 빈 함수로 저장되어 있다. C++의 `ResetExperiment`, `ApplyExperimentCondition` Override가 구현된 상태가 아니다. 배치만으로 통제 실험을 실행할 수 없다.

권장 다음 편집은 원본 문 BP를 유지하고 그 자식 BP에 OR 판정 함수를 Override하여 OR 맵에서 사용하는 것이다. 문 교체 시 두 발판을 포함한 기존 문 참조를 갱신해야 한다. 이는 아직 실행하지 않은 편집 안내다. 사용자와 논의한 기존 행동 경로 중심 관찰 및 플레이 재시작 간 기록 누적 통합도 아직 구현되지 않았다. 아래 실행기 연결 절차는 **선택 가능한 통제 실험 경로**이며 그 통합이 완료되었다는 의미가 아니다.

## 2026-10-14 — 통제 실험 실행기와 Boolean 규칙 후보 비교

`ACausalExperimentRunner`를 추가했다. 기존 v2 관찰 API/JSON 계약, 초기 JSON, 조정기 및 사용자 맵/BP는 변경하지 않는다. 아래는 이번 구현 계약이며, 하단 v1/v2의 '다음 작업'은 당시 기록이다.

### 이번 구현 범위

- 하나의 `PuzzleContextVolume`과 1~2개 입력 장치를 지정한다. 입력은 장치 Actor와 실제 bool 상태 변수 이름만 갖는다. 결과 대상 Actor, 정답 관계, AND/OR 규칙은 전달하지 않는다.
- `초기화 요청 → 대기 → 실제 입력 off 확인 → 관찰 시작 상태 일치 확인 → 조건 실행(또는 무행동) → 대기 → 실제 입력 상태 확인 → 변화/가설 JSON 저장`을 반복한다.
- 2개 입력의 mask는 `0=무행동, 1=A, 2=B, 3=A+B`다. 기본 3회 반복, 총 12회이며 순서는 `0,1,2,3`을 반복한다. 1개 입력이면 0/1 두 조건이다.
- 입력 Actor 이외에서 실제 변경된 Boolean 속성을 결과 후보로 자동 발견한다. 위치 등 다른 변화도 원시 기록에는 남지만 규칙 비교는 Boolean 결과에 한정한다. 관찰 대상 수집은 기존 v2 필터/상태 캡처를 재사용한다.
- 후보 집합은 `input_A / input_B / AND / OR / always / never`(1개 입력이면 A/always/never)다. LLM 가설 생성이나 능동 실험 선택은 아니다.
- 매 회차의 시작 상태를 첫 번째 초기화 완료 상태와 정확히 비교한다. 복원 불일치, 객체 생성/소실, 중복 ID, 미구현 실행/초기화 어댑터는 거부하거나 실패로 기록한다. 관찰된 시작 상태 일치가 숨은 타이머·Timeline·외부 상태까지 일치함을 보장하지 않는다.
- 요청한 입력 상태와 실제 관찰된 상태가 다르면 해당 실험은 기록하되 분석에서 제외한다. 실험 진행 중 일반 `BeginIntervention`/대조 관찰 호출이 들어오면 예상 밖 상호작용으로 처리한다.
- 조건당 요구된 유효 반복 횟수가 충족되고 모순이 없는 후보만 `supported_within_tested_scope`다. 그 전에는 `candidate`, 모순은 `rejected_by_observations`다. 모든 후보가 탈락하면 `model_mismatch`이며 억지로 AND/OR를 선택하지 않는다.

### 사용자가 연결할 BP — 기존 맵 대신 별도 시험 구역부터

1. C++ 재빌드 후 부모 클래스를 `CausalExperimentRunner`로 하는 `BP_CausalExperimentRunner`를 만든다.
2. 독립 시험 구역 3개(단일 원인/AND/OR)를 구성한다. 같은 장치 BP를 사용하되 게임 규칙은 BP 내부에만 구현한다. 구역별 `PuzzleContextVolume`에 고유 PuzzleId를 주고 다른 구역의 Actor가 섞이지 않도록 한다. `Relations`는 실험 분석에서 읽지 않는다.
3. 실행기를 구역마다 하나 배치한다. `Observation Volume`, `Inputs`를 지정한다. Inputs[0]은 A, Inputs[1]은 B이고 State Property는 발판의 실제 변수 이름 `bIsPressed`처럼 입력한다. 같은 Actor를 두 입력으로 쓰지 않는다.
4. `Reset Experiment` 함수를 Override한다. 문·장치 상태, 점유 목록, 관련 Timer/Timeline, 누적 플래그를 복원하고 필요하면 캐릭터를 장치 밖으로 옮긴다. 초기화 요청이 가능하면 true를 반환한다. 기본 구현은 false라 연결하지 않으면 실행이 실패한다.
5. `Apply Experiment Condition(Active Mask)` 함수를 Override한다. `ActiveMask & 1 != 0`이면 A, `ActiveMask & 2 != 0`이면 B를 활성화한다. 반드시 기존 게임 로직/실제 상호작용 경로를 사용한다. 문의 결과 변수를 직접 써서 정답을 만들지 않는다. 실행 요청 성공 여부를 반환한다. 0은 호출하지 않으며 실행기가 아무 행동도 하지 않고 기다린다.
6. 실험 어댑터가 실행하는 초기화/장치 호출은 기존 단일 관찰 `BeginIntervention`을 중복 호출하지 않도록 분리한다. 예: 장치 공통 함수의 `bRecordObservation` 인자를 일반 플레이에서는 true, 실험 어댑터에서는 false로 전달한다. **실험 중이라는 이유로 모든 외부 플레이 이벤트 알림을 꺼서는 안 된다.** 외부 입력까지 무시하면 개입 오염을 검출할 수 없다.
7. 테스트 키 또는 버튼에서 한 실행기의 `Start Experiment`를 호출한다. 반환값과 `Last Error`를 확인한다. 월드당 하나만 실행 가능하다. `On Experiment Finished`로 종료 여부/출력 경로를 받고 `Get Experiment Json`으로 내용도 확인할 수 있다.
8. 기본 Reset Settle/Observation은 각각 1초다. 이동·문 애니메이션이 더 걸리면 충분히 늘린다. 시간 종료 때 입력 상태를 읽으므로 캐릭터가 아직 발판에 도착하지 않았다면 유효 실험이 아니다.

BP의 물리적 초기화와 실제 상호작용 연결은 사용자가 수행해야 한다. C++은 임의 BP의 내부 의미나 초기화 방법을 추측하지 않는다. `StartExperiment`/종료 성공은 일정 실행 완료이지 인과 증명 성공이 아니다. 유효 회차 수와 후보 assessment를 함께 확인한다.

### JSON 계약 및 시연 기준

`Saved/AI/Experiments/<실행별 GUID>.json`에 누적 기록을 저장한다. 새 세션은 새 GUID를 사용하여 이전 결과를 덮어쓰지 않으며, 기존 `InitialGameState.json`, `InterventionLog.json`, `CausalGraph.json`과 분리한다. 실행 중 회차마다 저장하고 종료/취소 시 최종 상태를 갱신한다. Saved는 임시 결과이므로 보고 근거는 별도 보존해야 한다.

| 필드 | 의미 |
|---|---|
| session_id / puzzle_id / scope_id | 실행과 퍼즐 구역 구분 |
| baseline / inputs | 첫 초기화 상태와 입력 장치·실제 상태 변수 |
| trials[].active_mask / trial_type | 요청 조건, 무행동 또는 개입 |
| trials[].actual_inputs_at_end | 종료 시 실제 입력 상태. 명령 성공을 관찰 성공으로 대신하지 않음 |
| trials[].before_state / after_state / changes | 원시 전후 상태와 유의미한 변화 |
| valid_for_analysis / invalid_reason | 유효성 및 제외 이유 |
| valid_trials_per_mask / all_conditions_repeated | 조건별 유효 실험 수와 반복 충족 여부 |
| discovered_boolean_effects | 입력 장치 외에서 발견한 Boolean 변화 |
| hypotheses[].consistent_trial_ids / contradicting_trial_ids | 가설에 부합하거나 모순되는 실험 ID |
| remaining_candidates / assessment | 살아남은 후보, 범위 내 지지·불충분·모형 불일치 등 |

가설은 '결과 Boolean이 baseline_value에서 effect_value로 바뀌는가'를 예측한다. true로 바뀌는 효과뿐 아니라 false로 바뀌는 효과도 가능하다. 이 의미를 무조건 '문이 열린다'로 번역하지 않는다. 아무 행동 없이도 같은 효과가 발생하면 always 후보가 남아 `not_action_specific`으로 표시될 수 있다.

시연 목표는 각 구역의 실제 플레이 화면 + 같은 실행기가 출력한 조건별 기록/후보/근거 ID다. 후보를 맞혔는지는 사람이 별도로 관리하는 정답 규칙과 비교한다. 추출기에 정답을 주지 않는다.

### 한계와 검증 구분

- 유한 후보의 전수 비교다. 자유로운 인과 그래프 학습, ADAM 전체, LLM 연결, 최적 실험 선택, 통계적 인과 효과 추정은 구현하지 않았다.
- 시작과 종료 두 시점을 관찰한다. 입력이 관찰 시간 내내 유지됐는지는 보장하지 않으며 중간 변화·순서·지연·우연한 동시 변화는 별도 과제다. 동일한 실행 순서에서만 맞는 순서 규칙도 AND와 구분되지 않을 수 있다.
- 관계의 일반화/확정 확률을 출력하지 않는다. 전혀 변하지 않은 결과에서는 후보를 생성하지 않는다. 입력 Actor 자체의 효과는 비교 대상에서 제외한다.
- 비용은 입력 n개, 반복 r회에서 r×2^n회이며 현재 n≤2로 제한했다. 월드 하나에서 동시 실험, 세션 간 증거 병합, 자동 재시도, 취소 후 자동 복원은 지원하지 않는다. 취소 후에는 BP로 안전하게 초기화한다.
- `CausalExperimentTests.cpp`는 합성 C++ 어댑터와 별도 테스트 월드를 사용한다. 실제 사용자 BP/맵, 음성/NPC 전체 경로 검증과 구분한다. 사용자 Saved/AI의 기존 세 파일을 덮어쓰지 않는다.
- 2026-10-14 현재 형제 학기 지식관리 폴더가 이 PC에 없다. 코드 인접 실행·검증 문서만 갱신하며 학기 문서 동기화/외부 제출로 표현하지 않는다.

### 직접 검증 — 2026-10-14 (한국 시간)

- 이 PC 설치 엔진을 재확인: UE **5.8.2 / CL 56702186**, MSVC 14.44.35228, Windows SDK 10.0.22621.0. 이전 문서의 5.8.3을 현재 환경으로 가정하지 않았다.
- 최종 소스의 Editor/Game Win64 Development 빌드 모두 성공. 첫 Editor 링크는 사용 중 DLL 잠금으로 실패했으나 사용자가 에디터 저장·종료 후 재빌드해 성공했다. 기본 UBA 경로 지연은 `-NoUBA`로 우회했다.
- `Capstone.CausalDiscovery.ControlledExperiments` 성공(오류/경고 0). 합성 상태로 A/B 단일 원인, AND, OR, XOR 후보 불일치, 무행동에서도 발생하는 변화, 초기화 불일치, 입력 불일치, 예상 밖 개입, 실행 잠금, 취소/재시작/불충분 근거를 확인했다.
- 기존 `Capstone.CausalDiscovery.JsonEvidence` 회귀 성공. 예상된 중복 개입 거절 경고 1개이며 오류 0이다.
- 테스트 월드에서 엔진 타이머를 시뮬레이션 프레임으로 진행한다. 최초 실행은 테스트용 WorldContext 누락으로 실패했으며 테스트 초기화 보완 후 위 두 테스트가 성공했다. 실제 BP/물리적 이동/사람 음성 테스트가 아니다.
- 기존 사용자 Saved/AI 세 JSON의 SHA-256이 실행 전후 동일하다. 기존 BP/맵은 수정하지 않았으며 사용자가 만든 `LV_Kyungmin_1014.umap`도 그대로 보존했다.
- 임시 원본은 `Saved/CausalExperimentTests20261014_Retry/index.json` 및 `Saved/Logs/CausalExperimentTests20261014_Retry.log`, 지속 보존할 요약·해시는 [검증 근거 JSON](Evidence/CausalExperimentTests20261014.json)에 기록했다. 원시 전체 보고서를 외부 백업한 것은 아니다.

재현 명령(에디터 종료 후 빌드하고 실행):

```powershell
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Build\BatchFiles\Build.bat' CapstoneDesignEditor Win64 Development 'D:\Unreal Projects\CapstoneDesign\CapstoneDesign.uproject' -WaitMutex -NoHotReloadFromIDE -NoUBA
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Binaries\Win64\UnrealEditor-Cmd.exe' 'D:\Unreal Projects\CapstoneDesign\CapstoneDesign.uproject' /Engine/Maps/Entry -unattended -nop4 -nosound -NullRHI '-ExecCmds=Automation RunTests Capstone.CausalDiscovery' '-TestExit=Automation Test Queue Empty' '-ReportExportPath=D:\Unreal Projects\CapstoneDesign\Saved\CausalExperimentTests20261014_Rerun'
```

## 2026-10-09 — v2 변경 (아래 v1 예시보다 우선)

이번 범위는 관찰 잡음 제거, 시작 조건 보존, 조건별 집계, 대조 관찰이다. AND/순서 추론, 자동 Reset, LLM 연결, 인과 효과 추정은 구현하지 않는다. 기존 BP 호출 핀과 InitialGameState.json은 유지한다. 사용자 BP/맵을 수정하지 않는다.

새 InterventionLog.json과 CausalGraph.json의 schema_version은 2다. 이전 v1 파일을 읽어서 합치지 않는다. PIE마다 메모리 집계는 새로 시작하고 첫 관찰 완료 시 두 파일을 덮어쓴다. 필요한 이전 결과는 재실험 전에 별도 보관한다. 여러 PIE/네트워크 월드의 파일 동시 기록은 아직 미지원이다.

### 관찰 필터

- Pawn, Controller(플레이어/AI), PlayerCameraManager, PuzzleContextVolume 자체를 제외한다.
- 위치 차이 > 5cm, quaternion 회전 각거리 > 2도, 실수 Property 차이 > 0.01을 적용한다. bool/enum/integer/name/string은 값이 다르면 변화다.
- 시작 시 Actor 집합을 고정해 범위 밖으로 이동한 객체도 종료 시 관찰한다. Actor가 파괴되면 해당 기록은 집계에서 제외한다. 생성/삭제 관계는 미지원이다.
- 시작/종료 두 시점만 관찰한다. 중간 변화 후 원상 복귀는 검출하지 못한다.
- Volume IgnoredActors/AdditionalActors/IgnoreCausalDiscovery 태그를 존중한다. 겹치는 Volume은 경로 순 첫 범위를 선택하고 scope_id를 저장한다. EntityId가 중복되면 관찰을 거절한다.

### 조건별 JSON과 집계

원시 기록에 `trial_type`(intervention/control), `context_id`, `before_state`, `observation_window_seconds`, `elapsed_game_seconds`, `valid_for_aggregation`, `invalid_reasons`를 추가한다. before_state는 Actor별 name/class/state이며 값은 문자열이다.

context_id는 scope/puzzle/source/action/관찰시간과 정렬된 전체 관찰 시작 상태의 정확한 일치 기준이다. 시작 숫자나 좌표가 조금 달라도 다른 조건으로 분리될 수 있다. 변화 임계값은 diff에만 적용한다. 숨은 Timer/Timeline 상태까지 같은 실험임을 보장하지 않는다.

그래프의 `contexts[context_id].before_state`에서 다른 발판의 시작 상태를 읽는다. 이는 관측 조건이며 필수 원인으로 판정한 것은 아니다. 간선에는 같은 context_id와 근거 실험 ID를 기록한다.

- `evidence.intervention_ids`: 동일 조건의 모든 유효 개입 (후보 발견 전 무변화 실험 포함)
- `evidence.observed_change_ids`: 그중 해당 전이가 발생한 실험
- `evidence.control_ids`, `control_change_ids`: 같은 조건의 대조 실험과 해당 변화
- `observed_change_rate = observed_changes / interventions`: 경험적 변화 재현율
- `control_change_rate`: 일치하는 대조군의 변화율. 대조 기록이 없으면 0이 아니라 null

v1의 confidence 필드와 probable 승격은 제거한다. **v2는 항상 candidate**이며 재현율을 인과 확률로 해석하지 않는다. 대조 관찰만으로 간선을 만들거나 인과 효과를 확정하지 않는다.

예: exp-0001 대조 무변화, exp-0002 개입 무변화, exp-0003 개입 문 열림이 같은 조건이면 분모=2, 분자=1, observed_change_rate=0.5, control_change_rate=0.0이다. observed_change_ids에는 exp-0003, intervention_ids에는 exp-0002/0003이 들어간다.

관찰 중 다른 Begin 호출은 거절하면서 현재 실험을 overlapping_intervention으로 표시한다. 게임 로직은 계속될 수 있으므로 해당 실험의 관측은 보존하되 집계에서 제외한다. 너무 이른 Complete 호출도 제외한다.

### 대조 관찰 BP 사용법

테스트용 키/이벤트에서 `Begin Control Observation`을 호출한다.

```text
Target = Get World Subsystem: CausalDiscoverySubsystem
Source Actor = 비교할 발판
Compared Action Name = Enter
Observation Window Seconds = 1.0
```

이후 Enter/AddUnique/UpdatePressedState를 실행하지 말고 관찰 시간 동안 상호작용 없이 기다린다. 대조 시작 함수는 게임 행동을 실행하지 않는다. 통지된 중복 행동은 제외하지만 통지되지 않은 행동은 검출하지 못하므로 수동으로 실험을 통제해야 한다.

기존 발판 연결은 `Cast 성공 -> Begin Intervention(Self, Enter, 1.0) -> Add Unique -> UpdatePressedState`로 유지한다. 첫 발판을 밟고 관찰 시간이 끝난 뒤 두 번째 발판을 밟는다.

### 재검증과 한계

에디터 재시작 후 v2 JSON의 필터 결과, before_state, context_id와 evidence ID를 확인한다. 같은 PIE에서 동일 초기 상태로 수동 복원 후 대조/개입을 비교한다. PIE 재시작 간 기록 병합은 아직 없다. 자동화 테스트는 독립 C++ 테스트 월드에서 수행하며 사용자 Saved/AI를 덮어쓰지 않는다. 실제 LV_Kyungmin BP 재플레이 검증과 구분한다. 형제 학기 지식관리 폴더가 이 PC에 없어 이번 결과는 이 실행 문서에 기록한다.

### 직접 검증 — 2026-10-09 (한국 시간)

- Unreal 5.8 Editor/Game Win64 Development 빌드 성공. 최초 Editor 링크는 실행 중 에디터의 DLL 잠금으로 실패했고, 종료 후 재빌드에 성공했다.
- `Capstone.CausalDiscovery.JsonEvidence` 자동화 시나리오 1개 성공. 별도 Game 타입 테스트 월드에서 필터/임계값, 1/2 재현율, 대조군 분리, 조건/관찰시간 분리, 근거 ID, 중복 개입/조기 종료 제외, Volume 이탈 Actor 추적, JSON 역직렬화를 검사했다.
- 테스트는 관찰 시간 충족을 내부 테스트 시각으로 모사한다. 실제 BP Overlap이나 1초 타이머 대기의 종단 검증은 아니며 사용자 재플레이가 남아 있다.
- `Saved/CausalJsonTests20261009/index.json`, `Saved/Logs/CausalJsonTests20261009.log`에 임시 결과가 있다. 중복 개입 경고 1개는 거절 동작을 의도적으로 시험한 결과다.
- 사용자 기존 Saved/AI 두 JSON과 BP 에셋은 수정하지 않았다. `InitialGameState.json` 및 조정기 계약도 변경하지 않았다.

---

아래는 2026-10-08 v1 계약과 최초 연결 기록이다. 현재 스키마·집계·필터는 위 v2 설명을 따른다.

## 목표와 범위

이 구현의 목표는 Blueprint에 이미 작성된 게임 로직을 재구성하는 것이 아니라, 실행 중 상호작용 전후의 월드 상태 차이를 관찰하여 관계 후보를 JSON으로 남기는 것이다.

- 개발자는 버튼·발판 등 기존 Blueprint의 상호작용 직전에 **소스 Actor와 행동 이름만** 알린다.
- 대상 Actor, 변경 Property, 소스와 대상의 관계는 지정하지 않는다.
- `PuzzleContextVolume`은 관계 목록이 아니라 관찰할 실험 공간의 경계로 사용한다.
- 한 번의 전후 차이는 인과관계의 증명이 아니므로 출력은 `causes_state_change_candidate`로 표기한다.
- 대조 실험과 상태 초기화가 추가되기 전에는 `confirmed`를 출력하지 않는다.

현재 C++ 구현은 `InitialGameState.json`의 기존 계약을 변경하지 않는다. 실행 중 결과는 별도 파일로 저장한다.

```text
Saved/AI/InitialGameState.json   기존 시작 상태
Saved/AI/InterventionLog.json   개별 개입과 관찰된 모든 변화
Saved/AI/CausalGraph.json       반복 관찰을 집계한 관계 후보
```

## Blueprint 연결

상호작용이 실제 상태를 바꾸기 **직전**에 다음 호출을 한 번 추가한다.

```text
Get World Subsystem (CausalDiscoverySubsystem)
  -> Begin Intervention
       Source Actor = Self
       Action Name = Activate
       Observation Window Seconds = 0.75
  -> 기존 Blueprint 상호작용 로직
```

발판은 실제 겹침이 시작되는 시점에 `Enter`, 끝나는 시점에 `Leave`를 사용할 수 있다. 동일 시간에 다른 개입이 이미 진행 중이면 `BeginIntervention`은 `false`를 반환하며 기존 개입을 덮어쓰지 않는다.

필수 조건:

1. 소스 Actor가 `PuzzleContextVolume` 안에 있어야 한다.
2. 효과를 관찰할 Actor도 같은 Volume 안에 있어야 한다.
3. Volume의 `IgnoredActors`에 들어 있거나 `IgnoreCausalDiscovery` 태그가 붙은 Actor는 제외된다.
4. `Relations`, 대상 문, 변경 Property를 BP에서 입력하지 않는다.

관찰 범위는 같은 Volume 안의 모든 비-Pawn Actor다. Actor 및 PrimitiveComponent의 위치·회전·가시성·Collision과 Blueprint에 노출된 bool/number/enum/name/string Property를 기록한다. 특정 Button 또는 Door 클래스를 하드코딩하지 않는다.

## 출력 예시

`InterventionLog.json`은 추론 전 원시 근거다.

```json
{
  "schema_version": 1,
  "record_type": "intervention_observations",
  "interventions": [
    {
      "id": "exp-0001",
      "puzzle_id": "two_plate_door",
      "source_id": "button_01",
      "source_name": "BP_Button_2",
      "action": "Activate",
      "changes": [
        {
          "target_id": "door_01",
          "target_name": "BP_Door_1",
          "property": "property.bDoorOpen",
          "before": "False",
          "after": "True"
        }
      ]
    }
  ]
}
```

`CausalGraph.json`은 같은 전이를 집계한다.

```json
{
  "schema_version": 1,
  "representation": "bounded_puzzle_causal_candidates",
  "discovery_method": "lightweight_intervention_based_state_diff",
  "edges": [
    {
      "source_id": "button_01",
      "action": "Activate",
      "target_id": "door_01",
      "relation": "causes_state_change_candidate",
      "effect": {
        "property": "property.bDoorOpen",
        "before": "False",
        "after": "True"
      },
      "status": "candidate",
      "confidence": 0.6666666667,
      "evidence": {
        "interventions": 1,
        "observed_changes": 1,
        "method": "pre_post_state_diff"
      }
    }
  ]
}
```

신뢰도는 한 번의 성공을 확정으로 과장하지 않도록 Laplace smoothing을 사용한다.

```text
confidence = (observed_changes + 1) / (interventions + 2)
```

동일한 초기 전이에서 5회 이상 관찰되고 신뢰도가 0.75 이상이면 `probable`이 된다. 현재 구현은 자연 변화가 없는 대조군을 아직 측정하지 않으므로 `confirmed` 상태는 사용하지 않는다.

## 첫 검증 절차

1. `LV_Kyungmin`에서 단일 소스와 단일 결과를 고른다. 첫 검증은 버튼 또는 발판 하나와 문 하나가 적절하다.
2. 두 Actor가 같은 `PuzzleContextVolume` 안에 있는지 확인한다.
3. 기존 수동 `Relations` 값은 이 검증의 근거로 사용하지 않는다.
4. 소스 BP의 기존 상태 변경 직전에 `BeginIntervention(Self, Activate, 0.75)`를 호출한다.
5. PIE에서 상호작용하고 `Saved/AI/InterventionLog.json`을 확인한다.
6. 소스 자신 이외의 변화가 `CausalGraph.json` 간선으로 생성됐는지 확인한다.
7. 레벨 또는 퍼즐을 같은 초기 상태로 되돌린 뒤 동일 실험을 반복한다.

첫 성공 기준은 다음과 같다.

```text
관계 미지정
-> 소스 행동 시작만 통지
-> 다른 Actor의 상태 변화 자동 발견
-> 원시 근거와 집계 후보를 JSON으로 저장
```

## 다음 C++ 작업

현재 MVP 다음 순서는 아래로 고정한다.

1. 초기 상태 복원 또는 레벨 재시작을 포함한 반복 실험 자동화
2. 아무 행동도 하지 않는 대조 관찰 추가
3. 개입군과 대조군 차이로 `estimated_causal_effect` 계산
4. 단일 후보가 안정화된 뒤 AND 및 순서 관계 지원
5. 최종 인과 JSON을 행동 AI의 목표 역추적 입력으로 연결

LLM의 가설 생성과 NPC의 자율 실험 선택은 JSON 관찰·집계가 실제 BP에서 검증된 후 진행한다.

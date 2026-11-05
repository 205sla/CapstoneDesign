# 기존 레버·문 BP에 오늘 만든 노란 협동 규칙 연결

2026-11-05 후속. **BP_LabLever와 BP_LabDoor를 모두 유지**하고, 오늘 만든 노란 협동 판정을 `Rainbow Coop Door` 컴포넌트로 기존 문에 붙인다. 앞선 이 문서의 “새 문 BP 생성” 안내를 대체한다. 새로운 문 BP 생성 경로는 `RainbowEditorSetup_20261105.md`의 선택 사항이다.

## 1. 사용자 빌드 및 기존 BP 확인

에디터를 닫고 사용자가 C++ 빌드 후 다시 연다. 새 UCLASS가 추가돼 있으므로 기존 실행 파일만으로는 컴포넌트가 나타나지 않는다. 이번 작업에서 빌드·UHT·PIE는 실행하지 않았다.

- 레버: `Content/Kyungmin/BP/BP_LabLever`의 부모, 메시, CanUse, TryInteract, E 입력을 유지한다.
- 문: `Content/Kyungmin/BP/BP_LabDoor`의 부모 BP_PuzzleDoubleDoor, DoorLeft/Right, TL_Door, 기존 Open/Close를 유지한다.
- 저장 에셋의 이름/부모 참조 및 과거 그래프 자료를 확인했다. 현재 에디터의 핀 연결은 도구 접근이 허용되지 않아 확인하지 못했다. 아래는 사용자가 연결할 절차이며 현재 BP가 이미 이대로 연결됐다는 뜻은 아니다.

## 2. 기존 레버 두 개 설정

기존 Device는 하나만 유지하고 Mode=Toggle로 설정한다. 성공 경로는 `Device.Interact(InstigatorActor=실제 조작 Pawn)`를 한 번 호출해야 한다. bool만 직접 변경하면 실제 조작자 정보가 남지 않는다.

레벨에 기존 BP_LabLever 두 개를 배치하고 Actor Tags를 지정한다. Component Tags가 아니다. Color와 Use는 각각 하나만 유지한다.

| 레버 라벨 예시 | Actor Tags |
|---|---|
| S01_Yellow_Player | Observation.Kind.Lever / Observation.Color.Yellow / Observation.Use.Player |
| S01_Yellow_AI | Observation.Kind.Lever / Observation.Color.Yellow / Observation.Use.AI |

실제 노란 재질은 기존 Mesh에 설정한다. 기존 BP에는 새 Rainbow 레버의 Color/Allowed User 필드가 없으므로 이 경로에서는 태그를 사용한다.

기존 E 입력의 `Cast To BP_LabLever → TryInteract(Interactor=플레이어 Pawn)`를 유지한다. AI가 조작할 때는 실제 AI Pawn이 전달돼야 한다. 기존 거리·권한 검사를 제거하지 않는다.

## 3. 기존 문에 컴포넌트 추가

1. BP_LabDoor를 연다.
2. Components → Add → `Rainbow Coop Door` 검색 → 하나만 추가한다.
3. 이름을 `RainbowDoor`로 지정한다.
4. 기존 `Condition` 등 PuzzleConditionComponent를 각각 선택한다. 상속된 `PuzzleCondition`도 있다면 포함한다.
5. Details에서 `Evaluation Enabled`를 검색해 **해제**한다. BP Class Defaults만이 아니라 맵 인스턴스에서 따로 덮어쓴 값도 확인한다.

이 설정은 기존 Condition의 판정·이벤트·Reset 통지를 멈춘다. 컴포넌트 삭제는 필요 없다. `Auto Activate`나 Tick만 끄는 것으로 대체하지 않는다. 기본값은 true이므로 다른 문의 기존 동작은 자동 변경되지 않는다.

상속 컴포넌트가 수정 불가능한 경우, BP_LabDoor의 BeginPlay에서 해당 Condition 참조 → `Set Evaluation Enabled(false)`를 호출한다. 기존 부모 BeginPlay와 문의 닫힌 위치 초기화는 보존한다. 새 컴포넌트의 첫 판정은 다음 틱에 실행된다. 이 대안에서는 에디터 Check Setup이 아직 활성으로 경고할 수 있으므로 PIE에서 Configuration Valid가 true가 되는지 확인한다.

## 4. 기존 Open/Close에 이벤트 연결

1. Components에서 `RainbowDoor`를 선택한다.
2. Details → Events → `On Door Command`의 `+`를 누른다.
3. Event Graph에 생긴 이벤트의 흰 실행 핀을 기존 변수 `Set bDoorOpen`에 연결한다.
4. 이벤트의 빨간 `Open` bool 핀을 Set bDoorOpen의 값 핀에 연결한다.
5. Set bDoorOpen 실행 출력 → Branch.
6. 같은 이벤트의 Open bool 핀 → Branch의 Condition.
7. Branch True → 기존 `Open` 호출(Target=Self).
8. Branch False → 기존 `Close` 호출(Target=Self).

```text
On Door Command (RainbowDoor)
    실행 → Set bDoorOpen → Branch
    Open ──→ 값            ├ True  → Open (Self)
         └→ Condition      └ False → Close (Self)
```

문 BP의 우클릭 검색에서 기존 함수/이벤트 호출 Open과 Close를 선택한다. 새 이름의 Custom Event를 중복 생성하지 않는다. 부모의 함수가 검색되지 않으면 My Blueprint의 상속 항목 표시를 켜고 기존 호출 노드를 확인한다.

기존 `EvalueateDoorState`는 발판 bool을 읽는 과거 경로일 수 있으므로 이 이벤트와 연결하지 않는다. 기존 Condition의 OnConditionChanged는 평가가 꺼져 있어 실행되지 않는다. 별도 Tick/Overlap/레벨 BP가 직접 Open/Close를 반복 호출하는 배선이 있다면 이번 문에서는 그 호출을 해제해 RainbowDoor만 상태를 결정하게 한다. 부모 BeginPlay, 문 위치 초기화, TL_Door 애니메이션은 보존한다.

처음에는 Close 요청을 한 번 전달하고, 협동 조건 달성 시 Open 요청을 한 번 전달한다. 매 0.1초마다 Open을 재호출해 애니메이션을 재시작하지 않는다. Compile → Save.

## 5. 레벨의 기존 문에 레버 지정

레벨의 BP_LabDoor 인스턴스를 선택한 뒤 Details의 컴포넌트 목록에서 RainbowDoor를 선택한다.

| 항목 | 지정 |
|---|---|
| Player Lever | S01_Yellow_Player 인스턴스 |
| AI Lever | S01_Yellow_AI 인스턴스 |

스포이트로 실제 맵의 레버를 선택한다. Class Defaults에서는 인스턴스를 지정하지 않는다. 이 컴포넌트는 노란 문 전용이므로 Effect Color, Control Lever, Partner Lever 설정은 없다. 기존 Condition의 Inputs도 새 판정에 사용하지 않는다.

`Check Setup`을 실행해 Output Log의 `[RainbowCoopDoor]`를 확인한다. 두 레버·태그·단일 Toggle Device·기존 Condition 비활성 상태를 검사한다. 성공은 참조 설정 검사이며 BP 이벤트 핀/문 애니메이션/충돌까지 보증하지 않는다. 컴포넌트 버튼이 보이지 않으면 PIE에서 Configuration Valid와 Configuration Error를 확인한다.

## 6. 판정과 시험

```text
기존 BP_LabLever → Device.Interact(실제 Pawn)
                           ↓
RainbowDoor: 두 노란 레버 ON + 실제 Player/AI 역할 확인
                           ↓ OnDoorCommand(true)
기존 BP_LabDoor.Open → 기존 TL_Door → 문 이동
```

- 플레이어만 자기 레버 조작 → 문은 닫혀 있어야 한다.
- AI가 자기 레버 조작 → 둘 다 ON이면 기존 애니메이션으로 문이 열려야 한다.
- AI가 먼저, 플레이어가 나중에 조작해도 결과는 같다. **정확히 동시에 누르는 규칙이 아니라 두 레버가 함께 ON인 조건**이다.
- 한 플레이어가 두 레버의 실제 조작자로 기록되면 태그만 맞아도 열리지 않는다. 반대 역할의 조작은 기존 CanUse에서도 거절돼야 한다.
- 열린 후 레버를 다시 꺼도 문은 열린 상태를 유지한다. 이 컴포넌트의 새 시험은 PIE를 종료하고 재시작한다.
- Open Requested=true는 열기 요청이다. 실제 문 이동·통로 충돌·두 캐릭터의 통과는 별도로 확인한다. 요청 상태만으로 스테이지 완료를 통지하지 않는다.

AI Pawn에 AIController가 실제 Possess돼 있어야 한다. 처음에는 기존 레버의 상호작용 거리 안에서 기믹 배선을 시험한다. 이후 모델 시험에는 같은 PuzzleContextVolume에 AI·레버·문을 포함하고 NavMesh 경로를 연결한다. 기믹 배선 성공과 AI의 판단 성공을 구분한다.

## 변경 및 검증 기록

- 새 `RainbowCoopDoorComponent.h/cpp`: 기존 문에 붙이는 판정/이벤트 컴포넌트. ARainbowPuzzleMechanism의 노란 규칙도 동일한 함수를 공유한다.
- `PuzzleConditionComponent.h/cpp`: 기본값 true인 Evaluation Enabled 추가. false에서 Evaluate/Reset/통지를 멈춰 두 제어기의 충돌을 방지한다.
- `RainbowPuzzleTests.cpp`: 기존 Actor+Device, 실제 역할, AI 먼저 조작, 열린 상태 유지, 기존 Condition 비활성 및 복구, 참조 정보 비공개 회귀를 추가했다. 네이티브 테스트는 작성만 했으며 미실행이다.
- 기존 BP/맵 파일과 사용자의 미커밋 변경은 편집하지 않았다. 빌드·실제 BP 핀·애니메이션·PIE·이번 Unreal JSON/trace는 사용자 검증 대기다.
- 이번 변경 후 `npm run test:interface` 31/31 통과, `git diff --check -- Source Docs README.md` 통과. 이는 C++ 컴파일이나 실제 BP 실행 성공을 뜻하지 않는다. 설치된 UE 5.8 헤더에서 사용한 다음 틱 타이머와 컴포넌트 BeginPlay 조회 API를 확인했다.
- 형제 학기 문서 폴더가 현재 경로에 없어 이 저장소의 본 실행 안내와 README에 기록한다. 학기 문서 폴더를 대체 생성하지 않는다.

## LV_Test1016에 그대로 연결하는 경우 — 같은 날 맵 확인 후 정정

저장된 `Content/Maps/LV_Test1016.umap`에는 BP_LabLever와 BP_LabBridge 외에 **BP_PuzzleDoubleDoor의 두 인스턴스 참조**가 있다. BP_LabDoor를 맵에서 사용 중이라고 단정하면 안 된다. 저장 에셋의 참조 확인이며 현재 미저장 핀 연결/실제 인스턴스 개수의 라이브 검증은 아니다. 사용자 요청은 이 맵에 이어 붙이는 것이다.

기존 문 BP 전체에 영향을 주지 않으려면 맵의 해당 문 인스턴스에만 Rainbow Coop Door를 추가하고 Level Blueprint에서 연결한다. 이 경로에서는 위 3~4절의 BP_LabDoor 클래스 편집을 대신한다.

1. LV_Test1016에서 첫 문을 선택하고 Details → Add Component → Rainbow Coop Door 추가. 이름 RainbowDoor. 해당 문에 있는 모든 PuzzleConditionComponent의 Evaluation Enabled를 해제한다.
2. RainbowDoor의 Player Lever/AI Lever에 첫 방의 기존 노란 레버 인스턴스 두 개를 지정한다. Actor Tags와 Device Toggle은 위와 같다.
3. 문을 선택한 채 Level Blueprint를 열어 Create a Reference to 선택한 문으로 참조 노드를 만든다. 문 참조 → Get Component by Class, Component Class=RainbowCoopDoorComponent.
4. 반환 컴포넌트에서 Bind Event to On Door Command를 만든다. BeginPlay에서 기존 초기화와 함께 Sequence의 별도 Then으로 이 Bind를 한 번 실행한다. Target은 Get Component 결과.
5. Bind의 빨간 Event 핀에서 드래그 → Add Custom Event. 이벤트 이름 S01_DoorCommand, 자동 생성된 bool Open을 Branch의 Condition에 연결한다.
6. 이벤트 실행 → Branch, True → 문 참조의 기존 Open, False → 문 참조의 기존 Close. Target은 Level Blueprint Self가 아니라 선택한 문 참조다. 이 경로는 bDoorOpen 변수를 요구하지 않는다.
7. 같은 문에 대한 기존 레벨 BP의 AND/발판/레버 판정 → Open/Close 호출은 해제한다. 다른 문/다리 연결, 문 자체의 BeginPlay·Timeline은 유지한다. 기존 BP_StageRouteTest 자동 실행과 레벨 BP Start Test 호출도 수동/모델 시험 시 끈다.
8. Compile/Save, 첫 방에서 한쪽만 조작 시 닫힘, 실제 P+AI가 각각 조작 시 열림을 확인한다. 마지막 문도 전환하려면 해당 문과 해당 방 레버로 별도 Bind/Custom Event를 만든다. 첫 문 참조를 재사용하지 않는다.

그 뒤 현재 마지막 출구 뒤에 새 구간을 만든다. 기존 BP_LabLever를 복제해 Observation.Color.Red/Orange/Green/Blue/Indigo/Purple 및 Use 권한을 지정하고, 새 RainbowPuzzleMechanism 기반 기믹의 Control Lever에 연결한다. 레버를 RainbowPuzzleLever로 교체하거나 기존 E 입력을 수정할 필요는 없다. 새 기믹은 현재 갈색 BP_LabBridge를 자동 전환하지 않는다.

소스의 7색 효과는 작성돼 있지만 엔진 빌드/PIE 완료, 빨간 위험의 복귀 BP, 이동 발판의 자동 탑승 계획, 스테이지 배치/클리어 구성까지 완료됐다는 의미는 아니다. 이번 확인/안내에서는 소스·BP·맵 및 실행 상태를 변경하지 않았다.

# 기존 BP_LabLever로 새 노란 협동 문 연결

2026-11-05. 레버를 새로 만들지 않고 기존 BP의 메시·권한 함수·E 입력을 사용하는 경로다. 오늘 추가한 기믹 쪽만 기존 Actor 기반 레버를 받을 수 있도록 확장했다. 빌드·에셋 변경·PIE는 실행하지 않았다.

## 확인 범위

- 저장된 `Content/Kyungmin/BP/BP_LabLever.uasset`의 부모 클래스 메타데이터는 `/Script/Engine.Actor`다. 저장 식별자에서 `Device/PuzzleDeviceComponent`, `BaseMesh`, `HandleMesh`, `HandleMesh1`, `CanUse`, `TryInteract`, `LogRejectedAttempt`, `GetDistanceTo`, 사용 권한 태그와 `OnStateChanged`를 확인했다.
- 이름 테이블은 지워진 이름을 포함할 수 있으므로 HandleMesh와 HandleMesh1이 모두 현재 활성 컴포넌트라고 단정하지 않는다. 현재 노드의 핀 연결은 확인하지 못했다. 에디터 화면 접근이 도구에서 허용되지 않았으며, 과거 첨부 그래프의 역할은 `LevelObservationBlueprintSteps.md`와 대조했다. 저장되지 않은 에디터 변경은 이번 확인에 포함되지 않는다.
- `BP_LabDoor.uasset`에는 기존 `Condition/PuzzleConditionComponent`, `bDoorOpen`, `OnConditionChanged` 식별자가 있다. 새 문은 그 Condition을 경유하지 않고 레버 Device에 직접 연결한다.
- 최초 Rainbow 소스는 레버를 `ARainbowPuzzleLever`로 제한했다. 현재는 `AActor` 참조 + 단일 Toggle Device + 유효한 Kind/Color/Use 태그 검사로 확장했으므로 기존 BP와 새 Rainbow 레버 모두 연결할 수 있다.

## 1. 소스 반영

사용자가 에디터를 닫고 CapstoneDesignEditor를 다시 빌드한 뒤 연다. 이번 호환 변경은 참조 타입을 바꾸므로 재시작한 에디터로 확인한다. BP_LabLever의 부모 클래스는 Actor 그대로 유지한다.

## 2. 기존 레버 유지

1. 콘텐츠 브라우저 `Content/Kyungmin/BP/BP_LabLever`를 연다.
2. Components에서 기존 Device를 선택하고 Mode=Toggle인지 확인한다. Device를 추가로 넣지 않는다.
3. 기존 CanUse, TryInteract, LogRejectedAttempt와 손잡이 시각 반응은 유지한다. 성공 경로가 `Device.Interact(InstigatorActor=실제 조작자)`를 한 번 호출해야 한다. 상태 bool만 수동 변경해서는 새 문의 조작자 증거가 생기지 않는다.
4. 기존 E 입력의 `Cast To BP_LabLever → TryInteract(Interactor=플레이어 Pawn)`를 유지한다. 앞선 새 Rainbow 레버용 Cast로 바꿨다면 이 기존 BP 경로를 사용한다.
5. 새 레벨에 BP_LabLever를 2개 배치한다. 추천 라벨: `S01_Yellow_Player`, `S01_Yellow_AI`.

## 3. 배치 인스턴스의 Actor Tags

레버 Actor 자체를 선택해 Details의 Actor Tags 배열을 설정한다. Component Tags가 아니다. 각 레버는 Color 하나, Use 하나만 가져야 한다. 이전 Use.Both/다른 Color 태그를 중복으로 남기지 않는다. 퍼즐과 무관한 일반 태그는 유지한다.

| S01_Yellow_Player | S01_Yellow_AI |
|---|---|
| Observation.Kind.Lever | Observation.Kind.Lever |
| Observation.Color.Yellow | Observation.Color.Yellow |
| Observation.Use.Player | Observation.Use.AI |

두 레버의 실제 노란 재질은 기존 Mesh에 설정한다. 기존 BP에는 새 Color/Allowed User 프로퍼티가 없으며 이 경로는 태그가 기준이다.

## 4. 새 문 BP만 생성

1. Blueprint Class → All Classes → RainbowPuzzleMechanism → `BP_YellowCoopDoor` 생성. 이미 만들었다면 그 BP 사용.
2. Class Defaults → Rainbow/Wiring → Effect Color=Yellow.
3. Components의 MechanismMesh가 문 본체다. 기본 Cube 기준 Location=(0,0,200), Scale=(0.3,3,4), Rotation=(0,0,0)으로 두면 두께30×너비300×높이400cm다.
4. MechanismMesh는 Movable, Simulate Physics OFF, Pawn=Block, Simple Collision 있는 메시로 설정한다.
5. SafetyVolume은 Location=(0,0,200), Box Extent=(100,180,220)부터 시작해 문 공간을 감싼다. 문 개방용 Overlap 이벤트는 연결하지 않는다.
6. Compile/Save. 레벨에 배치하고 `S01_Door`로 라벨을 지정한다. 이번 통로를 기존 BP_LabDoor의 별도 문 메시가 동시에 막고 있지 않게 구성한다.

## 5. 새 문의 배치 인스턴스에서 연결

| 항목 | 지정 |
|---|---|
| Effect Color | Yellow |
| Control Lever | S01_Yellow_Player (기존 BP_LabLever 인스턴스) |
| Partner Lever | S01_Yellow_AI (기존 BP_LabLever 인스턴스) |
| Power Source | None |

스포이트로 맵 인스턴스를 선택한다. Class Defaults에서는 지정하지 않는다. Check Setup을 눌러 Output Log의 `[RainbowPuzzle]` 결과를 확인한다. 목록에서 기존 레버를 선택할 수 없으면 이번 참조 타입 변경을 반영한 빌드/에디터가 아닌지 확인한다.

Event Graph나 Level Blueprint에 별도 AND/문 열기 노드를 만들 필요 없다. 새 문은 BeginPlay에서 두 레버의 Device.OnStateChanged를 구독한다.

```text
기존 E 입력 → BP_LabLever.TryInteract(플레이어 Pawn)
               → 기존 권한/거리 검사 → Device.Interact
                                                 │
                                                 ├→ 새 문이 상태 확인
AI 기존 실행 경로 → AI 레버 Device.Interact(AI Pawn)│
                                                 ▼
                       둘 다 ON + 실제 P/AI 조작자 확인
                                                 ▼
                         MechanismMesh 숨김 + 충돌 제거
```

기존 레버의 시각 반응은 기존 Device 이벤트로 계속 동작한다. 새 문은 개방 후 유지한다. 정확히 같은 순간에 조작할 필요는 없다.

## 6. 시험

1. AI를 자기 레버의 기존 TryInteract 거리 제한 안에 배치하고 실제 AIController가 Possess하도록 한다. 기존 BP 거리 제한은 새 Rainbow 레버의 250 설정과 별개다.
2. 플레이어가 자기 레버에 E → 레버만 ON, 문은 닫힘.
3. 조정기로 AI 레버 조작을 요청하거나, 충돌하지 않는 임시 키에서 AI 레버의 **기존 TryInteract**를 호출한다. Interactor에는 레벨의 AI 캐릭터 참조를 넣는다. Get Player Pawn을 넣지 않는다.
4. 두 레버 모두 ON → 문이 숨겨지고 실제 통과 가능해야 한다. 반대 역할의 레버를 E로 조작하면 기존 CanUse가 거절해야 한다.
5. 다시 시험하려면 Play를 종료하고 재시작한다. 문이 열렸다는 사실만으로 스테이지 완료를 통지하지 않는다.

모델 시험에는 같은 PuzzleContextVolume에 AI·레버·문이 포함되고 레버까지 NavMesh가 연결돼 있어야 한다. 기믹 배선 시험과 AI의 자율 판단 성공은 구분한다.

## 변경 및 검증

수정: RainbowPuzzleMechanism.h/cpp의 참조 타입·Device 검색·태그 검증, 노란 문의 실제 조작자 역할 검증, RainbowPuzzleTests.cpp의 기존 Actor+Device 호환 회귀. 기존 uasset 및 맵은 수정하지 않았다. `git diff --check` 및 `npm run test:interface` 31/31 통과. C++ 빌드와 네이티브/PIE 검증은 사용자 진행 대기다. 이번 실제 Unreal JSON/trace는 수집하지 않았으며 인터페이스 검사 통과가 BP 연결 성공을 뜻하지 않는다.

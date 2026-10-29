# 레벨 관찰을 위한 Unreal 설정과 Blueprint 연결 순서

2026-10-16. 현재 소스의 함수와 설치 엔진의 Blueprint 노드 생성을 확인한 설정 안내다. 같은 날 함수 이름 충돌 수정 후 **사용자가 빌드 성공을 보고했고, 이후 태그 설정 후 조작 성공과 문 열림도 보고했다.** 아래 이동 후 조작 경로는 아직 미검증이다. 아래 에셋명은 시험용 BP를 만들 때의 예시이며 사용자의 기존 에셋을 실제로 변경한 것은 아니다.

이 안내는 **PuzzleDeviceComponent를 쓰는 레버**를 주 경로로 한다. 컴포넌트를 쓰지 않는 기존 BP의 기록 연결은 마지막에 별도로 설명한다. 두 기록 방식을 같은 성공 경로에 동시에 넣지 않는다.

## 0 빈 레벨에서 시작하는 경우와 첨부 BP 점검

**02:11 실행 기록 후속:** 사용자 보고인 “두 레버 모두 조작 거절”을 세션 `611A673B-49FE-97CD-E8DD-EB994E012A44`에서 확인했다. BP_LabLever 2회·BP_LabLever2 2회는 out_of_range, BP_LabLever2의 마지막 1회는 permission_denied였다. 같은 세션의 레버 3개 모두 public_metadata의 kind/color/interaction_actor가 unknown이었다. E키 입력과 거절 결과 기록은 도달했으며 unresolved_action_count=0이다. 이전 첨부 그래프의 카메라 트레이스 300cm와 Actor 원점 간 조작 거리 220cm는 별도 검사다. 플레이어 전용 인스턴스의 Actor Tags에 Kind.Lever/Color.Yellow/Use.Player를 지정하고 220cm 안에서 재시험해야 한다. Component Tags에 설정했는지 또는 태그가 누락됐는지는 기록만으로 구분하지 못한다. [선별 근거와 원본 SHA256](Evidence/ObservationAudit20261016/lever_rejections_0211.json)을 보존했으며 BP 에셋은 수정하지 않았다.

2026-10-16 사용자가 레벨을 처음부터 구성한다고 명시했다. 첨부한 BP_LabLever의 LogRejectedAttempt / CanUse / TryInteract 텍스트를 정적으로 점검했다. 실제 에셋·레벨은 수정하지 않았다. 첨부가 그래프 일부만 복사한 것일 수 있으므로 아래 판정은 첨부된 노드와 핀 연결에 한정한다.

- CanUse: Is Valid 성공 출력이 Allowed=false Return으로, Is Not Valid 출력이 Cast To Pawn으로 연결돼 있다. 성공은 Cast, 실패는 false Return으로 바꾼다.
- CanUse: 태그 수 == 1 결과를 곧바로 Allowed로 반환하고 있다. 이는 태그 구성이 정상인지 확인할 뿐 조작자의 권한 판정이 아니다. == 1을 Branch 조건에 넣고 true 경로에서 Pawn의 Is Player Controlled / AIController 검사를 수행해야 한다. Use.None은 항상 false다.
- TryInteract: Interactor 유효성 실패, 거리 초과, CanUse=false의 실행 출력이 연결되지 않았다. 각 경로에 LogRejectedAttempt와 Return Accepted=false를 연결한다. 성공 경로의 Device Target·InstigatorActor·반환 bool 연결은 첨부상 맞다.
- LogRejectedAttempt: Source=Self, Interactor 전달, Origin=interaction, Accepted=false, Reason 전달은 맞다. ActionId는 첨부상 멤버 변수이므로 함수 지역 String 변수로 바꾼다. 빈 ID·Subsystem 실패 표시와 결과 반환 확인을 추가한다.

처음에는 노란 레버 두 개와 문으로 구성된 1단계 맵을 완성한다. 그다음 2단계 맵에 갈색 레버·다리·경로 변화 시험을 추가한다. 하나의 방에서 전부 처음 연결하면서 실패 원인을 섞지 않는다.

### 첫 맵의 기본 배치 예시

1. File → New Level에서 작은 시험용 Basic 또는 Empty Level을 선택하고, 사용하지 않는 이름 `LV_LeverStage01`로 Content/Maps에 저장한다. Basic의 기본 바닥은 아래 Floor 하나로 대체한다. 기존 LV_PuzzleLab·LV_Test1016을 덮어쓰거나 삭제하지 않는다.
2. Empty라면 Directional Light와 Sky Light를 추가해 조명을 준비한다. 이동 중 확인은 Lit 뷰에서 한다.
3. 아래 좌표는 cm이며 바닥·벽·문은 기본 100cm Cube 기준이다. 모두 회전 0을 사용하고 바닥 윗면을 Z=0에 맞춘다.

| 객체 | Location X,Y,Z | Scale X,Y,Z |
|---|---|---|
| Floor | 0,0,-50 | 20,20,1 |
| 왼쪽 측벽 | 0,-1000,200 | 20,0.2,4 |
| 오른쪽 측벽 | 0,1000,200 | 20,0.2,4 |
| 문 옆 벽 1 | 650,-625,200 | 0.2,7.5,4 |
| 문 옆 벽 2 | 650,625,200 | 0.2,7.5,4 |
| Player Start | -650,300,110 | 1,1,1 |
| AI Character | -100,-350,110 | 1,1,1 |
| L01 레버 | 0,-350,0 | 메시 크기에 맞춤 |
| L02 레버 | 0,350,0 | 메시 크기에 맞춤 |
| Door Actor | 650,0,0 | 1,1,1 |
| P01 TargetPoint | 850,0,20 | 1,1,1 |

DoorMesh의 상대 위치는 0,0,200, 상대 Scale은 0.2,5,4로 둔다. 문 옆 벽과 문이 바닥의 폭을 막는다. 레버의 Z는 기존 BP 피벗에 따라 조정하며 바닥 밑에 묻히지 않게 한다. AI와 레버의 초기 위치가 충돌하면 AI 위치를 조정하되 220cm 조작 거리 안에 둔다.

4. 프로젝트에 있는 FirstPerson/Blueprints/BP_FirstPersonGameMode를 새 BP_LeverStageGameMode로 복제하고 Default Pawn Class가 BP_FirstPersonCharacter인지 확인한다. 이 맵 World Settings의 GameMode Override로 지정한다. 플레이어는 Player Start에서 생성하고 별도 플레이어 Character를 추가 배치하지 않는다.
5. Kyungmin/BP_AICharacter를 배치하고 Auto Possess Player=Disabled, Auto Possess AI=Placed in World or Spawned, AI Controller Class가 유효한 AIController 계열인지 확인한다. 자동 이동 코드가 있는지는 이 가이드에서 확인하지 않았으므로 시험 중 임의 이동이 생기면 해당 입력을 점검한다.
6. PuzzleContextVolume을 중심 0,0,200 부근에 배치하고 Bounds Box Extent를 1300,1300,600 정도로 설정한다(Actor Scale=1 기준). Automatic Observation=true. 실제 캐릭터·레버·문·P01의 원점이 포함되는지 확인한다.
7. NavMeshBoundsVolume이 바닥과 캐릭터 높이를 덮도록 크기를 조절하고 P로 녹색 바닥을 확인한다. P01에는 Observation.NavTarget와 Observation.Kind.Waypoint 태그를 지정한다. 첫 맵의 문 뒤 경로는 문이 닫혔을 때와 열린 뒤를 비교할 수 있다.
8. BP_LabLever의 첨부 오류를 수정한 뒤 L01/L02의 태그와 Device Mode=Toggle을 지정한다. 문에는 PuzzleCondition Mode=All, Inputs=[L01,L02]를 연결한다. 실제 노드는 아래 3~6절을 따른다.
9. Level Blueprint에서 테스트 키 T Pressed → L01.TryInteract(배치된 AI Pawn 참조), Y Pressed → L02.TryInteract(Get Player Pawn(0))를 연결한다. 플레이어를 L02 근처로 이동시킨 뒤 시험한다. 거절 시험 키는 L01.TryInteract(Get Player Pawn(0))를 호출하고 플레이어도 L01의 거리 안에 둔다. 이 키 입력은 수동 시험이며 AI의 자율 판단 증거가 아니다.
10. 한 레버만 켜졌을 때 문 닫힘, 둘 모두 켜졌을 때 문 열림, 한 레버를 다시 껐을 때 문 닫힘, 권한 거절 기록을 확인한다. 스테이지 통지는 9절, JSON 확인은 11절을 따른다. 첫 맵이 동작하면 2단계 맵에 7절의 갈색 레버·다리를 추가한다.

## 1 빌드 후 사용할 맵과 객체 준비

성공한 빌드가 반영되도록 에디터를 새로 연다. 아래 BP를 편집할 때마다 Compile → Save한다. 기존 맵을 보존하고 시험 맵에서 다음 객체를 준비한다.

| 객체 | 예시 라벨 | 구성 |
|---|---|---|
| 노란 레버 1 | L01 | AI 전용, Toggle |
| 노란 레버 2 | L02 | Player 전용, Toggle |
| 갈색 레버 | L03 | 우선 Player 전용, Toggle |
| 문 | D01 | 노란 레버 두 개의 활성 상태가 모두 true일 때 열림 |
| 다리 | B01 | 갈색 레버 활성 상태에 따라 통행면 표시·충돌 활성 |
| 플레이어와 AI Character | 기존 캐릭터 | 실제 Pawn과 Controller가 있어야 주체 분류 가능 |
| 경로 확인 지점 | P01 | 다리 건너편 실제 바닥 위 TargetPoint |
| 관찰 영역 | PuzzleContextVolume | 위 객체와 변화가 발생할 위치를 포함 |

Toggle 예시는 두 레버의 **활성 상태가 함께 true**여야 한다. 정확히 동시에 손잡이를 당기는 기믹이나 지속 점유 기믹은 아니다. 첫 검증에서는 시간 제한을 추가하지 않는다.

첫 시험은 시작 바닥에 L03, 끊긴 구간에 B01, 건너편 바닥에 P01·L01·L02·D01, 문 뒤에 출구를 배치한다. L03은 시작 바닥에서 접근할 수 있어야 한다. 먼저 노란 레버만 있는 방에서 문을 검증한 뒤 같은 구성을 다리 건너편에 두면 된다. 이 안내에서는 다리를 미리 배치하고 표시·충돌을 켜는 경로를 기본으로 한다.

## 2 관찰 Volume과 NavMesh 배치

1. Content Browser의 C++ Classes → CapstoneDesign에서 `PuzzleContextVolume`을 찾아 레벨에 배치한다. Place Actors 검색으로 클래스가 표시되면 그 경로로 배치해도 된다.
2. Details에서 `Automatic Observation=true`를 확인한다. `Bounds` 크기 또는 Actor Scale로 관찰 영역을 늘린다.
3. 플레이어와 AI, 레버, 문, 다리, 경로 확인 지점, 런타임에 다리가 생길 위치의 **Actor 원점**까지 포함한다.
4. 처음에는 한 Volume으로 시험한다. Puzzle Id는 기본값으로 두어도 자동 ID가 생긴다. Relations, Declared Next Puzzle Ids, Auto Include Classes, Additional Actors는 기본 빈 값으로 둔다. 관찰을 위해 장치마다 PuzzleContextComponent를 붙일 필요는 없다.
5. `NavMeshBoundsVolume`을 배치해 시작 바닥·끊긴 구간·건너편 바닥을 모두 덮는다. 관찰 Volume과 NavMeshBoundsVolume은 별개다.
6. Project Settings → Navigation Mesh → Runtime → Runtime Generation을 `Dynamic`으로 설정한다. 배치된 RecastNavMesh에 별도 설정이 있다면 실제 값도 확인한다.
7. 바닥과 다리의 메시에는 보행 가능한 충돌을 설정하고 `Can Ever Affect Navigation`을 켠다. 장식용 레버 메시가 접근 위치 전체를 막지 않도록 한다.
8. 레벨 뷰포트에서 P로 NavMesh를 확인한다. 시작 상태에는 양쪽 바닥에 경로가 있고 다리가 없을 때 가운데가 끊겨 있어야 한다.

새로 나타나는 바닥에 NavMesh를 생성하는 구성은 Dynamic 기준이다. Dynamic Modifiers Only는 새 NavMesh 표면을 생성하지 않는다. [Epic 공식 안내](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-how-to-modify-the-navigation-mesh-in-unreal-engine).

## 3 레버 BP와 Actor Tags 설정

기존 레버 BP가 있으면 복제본에서 진행한다. 새로 만든다면 Actor 기반 `BP_ObservedLever`를 만든다.

1. Components에 몸체·손잡이 Static Mesh와 **Puzzle Device** 컴포넌트 하나를 추가한다. 이름은 `Device`로 둔다.
2. Device 선택 → Details → Mode=`Toggle`. Hold와 TimedPulse는 이번 시험에 사용하지 않는다.
3. 레벨에 세 인스턴스를 놓고 노란색 2개, 갈색 1개 재질을 설정한다.
4. 각 레버 인스턴스를 선택하고 Details에서 Actor의 Tags를 찾아 아래 값을 넣는다. Component Tags나 Gameplay Tags가 아니다.

손잡이 컴포넌트는 Mobility=Movable, Simulate Physics=false로 두고 회전축이 손잡이 축에 맞는지 확인한다. 맞지 않으면 Scene Component를 축 위치에 추가하고 손잡이를 그 아래에 붙여 Scene Component를 회전시킨다. 레버 Actor의 Auto Receive Input은 Disabled로 두고 캐릭터나 시험용 Level Blueprint 한 곳에서 입력을 처리한다.

| 인스턴스 | Actor Tags |
|---|---|
| L01 | `Observation.Kind.Lever`, `Observation.Color.Yellow`, `Observation.Use.AI` |
| L02 | `Observation.Kind.Lever`, `Observation.Color.Yellow`, `Observation.Use.Player` |
| L03 | `Observation.Kind.Lever`, `Observation.Color.Brown`, `Observation.Use.Player` |

부모 BP의 Class Defaults에 이미 태그가 있으면 최종 인스턴스의 색상·주체 태그가 중복되지 않게 정리한다. Both를 쓰려면 Use.Both 하나만 넣는다. AI와 Player를 동시에 넣는 방식이 아니다. 재질 색상과 태그는 자동 동기화되지 않는다.

여기에 문을 연다거나 길을 만든다는 효과 태그를 넣지 않는다. 레벨의 게임 로직에는 실제 대상 참조가 필요하지만 관찰 Volume의 Relations에는 정답 연결을 넣지 않는다.

## 4 레버의 공통 상호작용 입구 만들기

BP에 **함수** `TryInteract`를 만든다. 순수 함수가 아닌 실행 핀이 있는 함수로 만들고 입력 `Interactor`는 Actor Object Reference, 출력 `Accepted`는 Boolean으로 둔다. 이 함수 안에는 Delay나 Timeline을 넣지 않는다. 손잡이 연출은 다음 단계의 상태 변경 이벤트에서 실행한다.

실제 조작한 캐릭터 Pawn을 Interactor에 전달한다. 레버 Self나 PlayerController를 전달하지 않는다. 상호작용이 발생할 때마다 `Get Player Character`로 덮어쓰면 AI의 행동도 플레이어 행동으로 잘못 기록된다.

### 권한 판정 함수

`CanUse` 함수를 따로 만들고 입력 Interactor와 bool 출력을 둔다.

1. `Is Valid(Interactor)` → 실패하면 false.
2. `Cast To Pawn(Interactor)` → 실패하면 false.
3. Self의 `Actor Has Tag`로 Use.AI / Use.Player / Use.Both / Use.None을 읽는다.
4. 주체 태그가 정확히 하나인지 확인한다. 노드로 구현할 때 각 bool을 `Select Int(A=1, B=0, Pick A=태그 bool)`로 바꿔 더한 뒤 `== 1`로 검사한다. 아니면 false.
5. Player이면 Pawn의 `Is Player Controlled`를 반환한다.
6. AI이면 Pawn의 `Get Controller` → `Cast To AIController` 성공 여부를 반환한다. Is Player Controlled=false만으로 AI라고 처리하지 않는다.
7. Both이면 위 Player 또는 AI 판정이 참일 때 true. None이면 false.

CanUse의 출력 이름을 Allowed로 정했다면 실패 실행선마다 Return Node(Allowed=false), 성공 실행선마다 Return Node(Allowed=true)를 둔다. TryInteract는 별도 순서로 Is Valid → 거리 검사 → CanUse를 실행한다. 유효성 확인 전에 Interactor의 함수에 접근하는 순수 bool AND 배선은 피한다.

캐릭터의 기존 거리·시야 검사도 유지한다. 별도 검사가 없는 시험용 입구에는 `Get Distance To(Interactor) <= 220`을 추가할 수 있다. 이 값은 시험용 범위이며 벽 너머 조작 방지까지 구현하는 것은 아니다.

### TryInteract의 실행선

```text
TryInteract(Interactor)
  → 유효성·거리·CanUse 검사
  → Branch
       허용: Device → Interact(Instigator Actor = Interactor)
                → 반환 bool을 Accepted 출력으로 반환

       거절: Get Puzzle Observation Subsystem
                → Record Action
                → 반환 Action ID를 함수의 지역 String 변수에 보관
                → Record Action Result(Accepted=false)
                → Accepted=false 반환
```

거절 경로 Record Action의 핀:

| 핀 | 연결 |
|---|---|
| Target | `Get Puzzle Observation Subsystem` 반환값 |
| Source | Self, 즉 레버 Actor |
| Action | Name 리터럴 `Interact` |
| Instigator Actor | 함수 입력 Interactor |
| Origin | Name 리터럴 `interaction` |
| Related Action Id | 빈 문자열 |

거절 경로 Record Action Result의 핀은 Target=같은 Subsystem, Action Id=위 지역 변수, Accepted=false, Reason=`permission_denied` 또는 `out_of_range` 등 실제 거절 이유다. Subsystem이 없거나 Action ID가 빈 문자열이면 기록 연결 오류를 표시하고 거절 반환을 유지한다.

거절 기록의 중복 배선을 줄이려면 `LogRejectedAttempt` 함수(입력 Interactor: Actor, Reason: Name)를 만들고 위 두 Record 노드를 그 안에 둔다. 지역 변수 ActionId는 String이다. TryInteract의 유효성 실패에서는 invalid_instigator, 거리 실패에서는 out_of_range, CanUse 실패에서는 permission_denied로 이 함수를 호출한 뒤 Accepted=false를 반환한다.

**허용 경로에는 수동 Record Action / Record Action Result를 붙이지 않는다. Device.Interact가 이미 둘 다 기록한다.** Interact의 반환값은 활성 상태가 아니라 호출 수락 여부다. 활성 상태는 Device의 `Device Active`를 읽는다.

### Subsystem 노드 찾기

Event Graph 또는 위 함수에서 우클릭해 `Get Puzzle Observation Subsystem`을 검색한다. 엔진은 서브시스템 클래스별 `Get <ClassName>` 노드를 생성한다. 반환 핀에서 드래그해 `Record Action`, `Record Action Result`, `Sample Now`, `Record Stage Event`, `Is Recording`, `Get Session Directory`를 검색한다. 화면의 이름은 C++ 이름에 공백이 추가된 형태다.

### 플레이어와 AI 입력 연결의 현재 제한

플레이어 캐릭터의 기존 상호작용 입력에서 찾은 레버를 `BP_ObservedLever`로 Cast하고, Target=그 레버, Interactor=플레이어 캐릭터 Self로 `TryInteract`를 호출한다. 입력 이벤트 자체는 기존 프로젝트의 것을 사용한다. 모든 레버에 E 키 입력을 따로 활성화하면 중복 호출될 수 있으므로 캐릭터 입력 한 곳에서 선택된 레버를 호출한다.

추출 시험용으로 AI Pawn을 해당 레버 근처에 둔 뒤, 테스트 이벤트가 `TryInteract(실제 AI Pawn 참조)`를 호출할 수 있다. AI Pawn은 AIController에 Possess되어 있어야 한다. 이것은 수동 시험 입력이며 자율 AI 판단의 검증이나 사람 시연 데이터로 혼합하지 않는다.

아직 상호작용 입력이 없다면 시험 맵의 Level Blueprint에서 임시 키를 연결할 수 있다. 레벨에서 L01을 선택한 뒤 Level Blueprint 그래프 우클릭 → Create a Reference to L01로 참조를 만든다. 배치한 AI Pawn도 같은 방법으로 참조를 만든다. 사용하지 않는 키 T의 Pressed → L01.TryInteract(Target=L01, Interactor=AI Pawn 참조)로 연결한다. L02에는 키 Y → TryInteract(Interactor=Get Player Pawn(0)), L03에는 키 U → 같은 플레이어 Pawn을 연결한다. 실제 Pawn을 레버의 허용 거리 안에 둬야 한다. T/Y/U가 기존 입력과 겹치면 다른 키를 선택한다. 정상 입력을 연결한 뒤 이 임시 키 경로는 제거한다.

**현재 `PuzzleLabAIBridge.cpp`는 `Device.Interact(AI Pawn)`을 직접 호출한다. 위 TryInteract를 거치지 않으므로 BP에 만든 권한 검사를 우회한다.** 이 안내의 권한 시험은 TryInteract를 통하는 입력으로 진행한다. 실제 AI 자율 실행까지 권한을 강제하려면 후속으로 권한 검사를 C++ Device 실행부에 넣거나 AI 실행기를 공통 입구로 연결해야 한다. 플레이어 BP만 수정해서 완전한 권한 제한이 끝났다고 판단하지 않는다.

### 최신 T키 시험: AI가 조작 가능한 가장 가까운 레버 선택

2026-10-16 사용자가 고정 레버 참조 대신 CanUse(AI)로 후보를 거르고 가까운 레버를 선택하도록 요청했다. 아래는 Blueprint 수동 연결 안내이며 실제 BP 에셋 수정·실행은 하지 않았다. 이동 목적지는 사용자가 요청한 레버 Actor 자체다. 기존 TargetPoint 안내는 접근 위치가 필요할 때의 대안으로 남긴다.

Level Blueprint 변수: SelectedLever(BP_LabLever Object Reference, 기본 None), BestDistance(Float). T Pressed → Do Once → AI Pawn Is Valid → Set SelectedLever(None) → Set BestDistance(1000000000) → Get All Actors Of Class(Actor Class=BP_LabLever) → For Each Loop. AI 유효성 실패는 메시지를 출력하고 Do Once.Reset으로 연결한다. 검색은 T 입력 때만 수행한다.

Out Actors를 For Each Loop.Array에 연결한다. Loop Body에서 Array Element를 Target으로 CanUse(Interactor=배치한 AI Pawn)를 호출한다. Array Element가 Actor 타입으로 남으면 Cast To BP_LabLever를 거치고, 이미 BP_LabLever 타입이면 그대로 호출한다. Allowed가 true일 때만 AI Pawn.GetDistanceTo(Other Actor=현재 레버)를 계산한다. 거리 < BestDistance이면 BestDistance=현재 거리, SelectedLever=현재 레버를 순서대로 저장한다. false 경로는 비워 두며 루프 입구로 다시 연결하거나 첫 허용 후보에서 Break하지 않는다.

For Each Loop.Completed → Is Valid(SelectedLever) → AI MoveTo(Pawn=AI Pawn, Target Actor=SelectedLever, Destination 미연결, Acceptance Radius=150, Stop on Overlap=false). 후보가 없으면 메시지 후 Do Once.Reset. Loop Body에서 MoveTo를 호출하지 않는다. On Success에서 AI Pawn과 SelectedLever가 여전히 유효한지 검사한 후 TryInteract(Target=SelectedLever, Interactor=AI Pawn)를 호출한다. Accepted에 따라 메시지 출력 후 Reset, On Fail이나 유효성 실패도 메시지 후 Reset이다. 같은 Do Once로 검색부터 이동·조작 종료까지 중복 입력을 막는다.

선택 기준은 AI 원점과 레버 원점 사이의 직선 거리다. CanUse가 허용하는 Use.AI와 Use.Both가 후보이며, 플레이어 전용·None·태그 오류는 제외한다. 경로 도달성·시야·관찰 Volume·색상·장치 활성 상태는 선택 필터가 아니다. 현재 로드된 월드의 레버를 검색하는 시험용 일반 코드이며 LLM의 판단이나 관측 기반 최종 입력 계약으로 취급하지 않는다. 가장 가까운 레버가 막혀 있으면 이동 실패를 표시하며 다음 후보 자동 재시도는 하지 않는다. Toggle은 완료 뒤 다시 T를 누르면 같은 레버를 꺼 버릴 수 있다.

검증 순서: 가까운 Player 전용 레버와 더 먼 AI 전용 레버를 두고 AI 전용을 선택하는지 확인 → AI 전용 두 개의 거리를 바꿔 가까운 것을 고르는지 확인 → AI/Both 후보가 없을 때 이동하지 않는지 확인 → 도착 후에도 TryInteract가 현재 권한·거리를 다시 검사하는지 확인. [Epic Get All Actors Of Class](https://dev.epicgames.com/documentation/en-us/unreal-engine/BlueprintAPI/Actor/GetAllActorsOfClass).

### 앞선 원거리 명령 시험: 고정 접근 지점으로 이동 후 TryInteract

2026-10-16 사용자 확정: 멀리서 명령하면 AI가 레버까지 이동한 뒤 조작한다. 현재 T키 시험 경로에 AI MoveTo를 추가하며 거리·권한 검사는 유지한다. GPT Live나 행동 AI의 자율 선택을 검증한 것은 아니다. Blueprint 에셋 변경은 사용자가 수행한다.

1. AI 전용 레버 앞의 빈 바닥에 Target Point를 배치하고 `TP_AILeverApproach`라고 라벨을 지정한다. 레버에서 수평 약 100~150cm 앞을 시작값으로 하되 도착한 Pawn 원점과 레버 원점 사이 거리가 실제 TryInteract 허용 거리 안이어야 한다. 메시·벽 안에 두지 않고 P로 보이는 녹색 NavMesh 위에 둔다. 이 이동용 지점에는 Observation.NavTarget 태그가 필수가 아니다.
2. AI 시작점부터 이 지점까지 NavMesh가 연결돼 있어야 한다. AIController Possess와 CharacterMovement가 유효해야 한다. 다른 이동 명령이나 Behavior Tree가 같은 AI의 이동을 덮어쓰지 않게 시험한다.
3. Level Blueprint에서 AI Pawn, AI 전용 레버, TP_AILeverApproach 세 참조를 만든다. 기존 T Pressed → TryInteract 실행선을 끊되 TryInteract의 Target=레버, Interactor=AI Pawn 연결은 유지한다.
4. Event Graph에 AI MoveTo를 추가한다. Pawn=AI Pawn, Destination=TP_AILeverApproach.GetActorLocation, Target Actor=미연결, Acceptance Radius=50, Stop on Overlap=false. Simple Move to Location 대신 On Success/On Fail 핀이 있는 AI MoveTo를 사용한다.
5. T Pressed → Do Once(처음에는 닫히지 않음) → AI MoveTo 실행 입력. On Success → 기존 TryInteract → Branch(Accepted) → 수락/거절 메시지. On Fail → 이동 실패 메시지. 이동 요청 직후의 일반 실행 출력에 TryInteract를 연결하거나 고정 Delay로 기다리지 않는다.
6. 성공·조작 거절·이동 실패의 Print String 뒤 실행선은 모두 같은 Do Once의 Reset으로 연결한다. 이동 중 T 중복 입력을 막고 실패 뒤에는 다시 시도할 수 있게 한다.
7. 이동 성공은 조작 수락과 별개다. 도착 후 TryInteract가 권한·거리·장치 수락 여부를 다시 검사하며, 이동 실패에서는 레버를 작동시키지 않는다. 이 단순 시험에서 이동 경로가 레버까지 연결되는지와 실제 도착 위치를 확인한다. 도착 지점이 틀렸다면 거리 제한을 없애지 말고 지점 위치를 수정한다.

시험: AI를 같은 NavMesh의 먼 지점에 놓고 T 한 번 → 이동 → 레버 조작 → 플레이어가 E로 다른 레버 조작 → 문 열림을 확인한다. Toggle 레버는 완료 후 T를 다시 누르면 꺼진다. 최종 AI 실행기로 통합할 때는 시험용 직접 MoveTo 경로와 동시에 실행하지 않는다. [Epic AI MoveTo 핀 설명](https://dev.epicgames.com/documentation/en-us/unreal-engine/BlueprintAPI/AI/AIMoveTo).

## 5 레버 연출은 상태 변경 이벤트에 연결

Device 컴포넌트를 선택하고 Details의 Events에서 `On State Changed` 옆 +를 누른다. 반환 bool 핀은 Active 또는 bActive로 표시될 수 있다.

흰 실행 핀은 Branch 실행 입력으로, Active bool 핀은 Branch의 Condition으로 연결한다. 손잡이가 기본 회전 (0,0,0)인 시험 메시라면 True에서 Set Relative Rotation(Pitch=-45,Yaw=0,Roll=0), False에서 (0,0,0)으로 시작할 수 있다. 실제 메시의 회전축과 기본 회전에 맞춰 값을 조정한다.

```text
On State Changed(Active)
  → Branch(Active)
       True  → 손잡이 작동 위치로 회전
       False → 손잡이 원래 위치로 회전
```

Set Relative Rotation으로 즉시 움직이거나 별도 Timeline으로 연출한다. 애니메이션 이벤트에서 Device.Interact를 다시 호출하면 토글이 두 번 일어나므로 호출하지 않는다. C++ Device 상태와 손잡이 연출이 함께 변하게 만드는 연결이다.

## 6 노란 레버 두 개와 문 연결

기존 문 제어가 있으면 입력이 두 번 연결되지 않도록 시험용 문에서 진행한다. 간단한 새 Actor BP `BP_ObservedDoor`를 만들 경우:

1. `DoorMesh` StaticMeshComponent를 추가한다. 초기 Visible=true, Collision Preset=BlockAll, Collision Enabled=Query and Physics로 둔다. 실제 이동 연출을 사용할 때 Mobility=Movable로 설정한다.
2. **Puzzle Condition** 컴포넌트를 하나 추가하고 이름을 `Condition`으로 둔다.
3. Condition의 Mode=`All`, Latch Until Reset=false로 둔다.
4. 문 인스턴스를 레벨에 배치한 뒤 Condition의 Inputs 배열에 L01과 L02 두 **Actor**를 지정한다. Device 컴포넌트를 배열에 넣는 것이 아니다.
5. 각 입력 Actor에는 PuzzleDeviceComponent가 정확히 하나 있어야 한다.
6. BP에서 Condition 선택 → Events → `On Condition Changed` +를 누르고 다음처럼 연결한다.

```text
On Condition Changed(Active)
  → Branch(Active)
       True  → DoorMesh.Set Visibility(false)
               → DoorMesh.Set Collision Enabled(No Collision)
               → Observer.Sample Now
       False → DoorMesh.Set Visibility(true)
               → DoorMesh.Set Collision Enabled(Query and Physics)
               → Observer.Sample Now
```

여기서 Observer는 Get Puzzle Observation Subsystem 반환값이다. 간단한 시험에서는 문을 보이지 않게 하고 충돌을 제거한다. 실제 문 이동·회전 함수가 있다면 각 분기에서 그것을 호출해도 된다. 짧은 순간 변화가 있으면 상태 전환 직후 Sample Now를 호출한다. 일반적인 긴 애니메이션은 주기적 관찰로도 중간 위치가 기록된다.

문 Actor의 선택적 태그는 `Observation.Kind.Door`다. 문이 열릴 때 Stage Completed를 호출하지 않는다. Condition의 입력 참조는 게임을 작동시키는 배선이며, 관찰 JSON에 인과 정답 그래프로 넘기는 작업이 아니다.

## 7 갈색 레버와 다리 연결

**2026-10-16 구현 추가:** C++ 부모 `PuzzleBridgePlatform`으로 바로 다리를 구성하는 [새 설정 순서](BrownLeverBridge_20261016.md)를 추가했다. 새 클래스는 기본적으로 한 번 만든 길을 유지한다. 아래 기존 순수 BP 방법과 선택 관계이며 두 방법의 이벤트를 같은 다리에 중복 연결하지 않는다. 새 C++ 빌드는 아직 실행하지 않았다.

첫 시험에서는 이미 배치한 다리의 표시·충돌을 켜는 방식으로 경로 변화를 확인하면 연결이 간단하다. **이 방식은 새로운 Actor 생성은 아니다.** Actor 생성 자체까지 검사하려면 아래 Spawn 대안을 사용한다.

1. Actor BP `BP_ObservedBridge`에 바닥용 `BridgeMesh` StaticMeshComponent를 추가한다.
2. 통행할 실제 크기·충돌을 가진 메시를 지정하고, 양쪽 바닥과 충분히 이어지도록 레벨에 배치한다.
3. BridgeMesh 기본값은 Visible=false, Collision Enabled=No Collision. Can Ever Affect Navigation=true로 둔다. 초기 비활성 설정을 BeginPlay에 늦게 적용하는 대신 기본값에 둔다.
4. Puzzle Condition 컴포넌트 하나를 추가한다. Mode=All, Latch Until Reset=false.
5. 레벨 인스턴스에서 Condition.Inputs에 L03 갈색 레버 Actor 하나를 지정한다.
6. Condition의 On Condition Changed에 아래를 연결한다.

```text
On Condition Changed(Active)
  → Branch(Active)
       True  → BridgeMesh.Set Visibility(true)
               → BridgeMesh.Set Collision Enabled(Query and Physics)
               → Observer.Sample Now
       False → BridgeMesh.Set Visibility(false)
               → BridgeMesh.Set Collision Enabled(No Collision)
               → Observer.Sample Now
```

Collision Preset에서 Pawn을 Block하는지도 확인한다. Set Visibility만 바꾸면 보이지 않는 다리 위를 걷거나, 보이는 다리에서 떨어지는 상태가 될 수 있다. NavMesh 갱신은 비동기일 수 있으므로 Sample Now 직후 reachable을 강제로 기록하거나 고정 Delay 한 번으로 성공을 판정하지 않는다. 약 0.5초마다 경로 결과가 다시 수집된다.

충돌 기본값을 편집할 때 먼저 BlockAll 프리셋을 선택한 뒤 Collision Enabled만 No Collision로 바꾼다. 프리셋 표시는 Custom으로 바뀔 수 있다. Pawn 응답은 Block으로 남아 있어야 한다. 레벨의 초기 문은 보임·충돌 켜짐, 다리는 숨김·충돌 꺼짐으로 직접 지정한다. Condition 이벤트는 상태가 달라질 때만 발생하므로 초기 false 이벤트에 초기화를 의존하지 않는다.

### 실제 Actor 생성으로 시험하려면

위의 미리 배치한 다리를 쓰지 않고, Level Blueprint에서 L03의 Device에 `Bind Event to On State Changed`를 연결하는 별도 방식을 사용할 수 있다. Spawn할 `BP_SpawnedBridge`는 메시가 처음부터 Visible=true, 충돌 활성, Nav 영향=true인 Actor로 만든다. Spawn 위치는 별도 TargetPoint 참조로 지정하고 관찰 Volume과 NavMeshBoundsVolume 안에 둔다.

```text
L03 Device.On State Changed(Active)
  → True:  SpawnedBridge 변수가 유효하지 않을 때만
              Spawn Actor from Class(BP_SpawnedBridge, SpawnPoint.GetActorTransform)
              → 반환 Actor를 SpawnedBridge 변수에 저장
              → Is Valid 성공 시 Sample Now
  → False: SpawnedBridge가 유효할 때
              Destroy Actor(SpawnedBridge)
              → 변수 비우기
              → Sample Now
```

실패한 Spawn을 성공으로 처리하지 않고 반환 Actor 유효성을 확인한다. Spawn 충돌 처리 때문에 생성이 거절되거나 위치가 달라질 수 있으므로 바닥 연결과 캡슐 겹침을 확인한다. 두 다리 방식을 동시에 연결하지 않는다.

## 8 경로 확인 지점 배치

1. Place Actors에서 Target Point를 배치한다. 위치는 끊긴 구간 너머의 실제 바닥, 문 앞처럼 명확한 곳으로 잡는다.
2. Actor Tags에 `Observation.NavTarget`을 넣는다. 선택적으로 `Observation.Kind.Waypoint`를 추가한다.
3. 관찰 Volume 안에 있어야 한다. NavMesh에도 투영 가능한 위치여야 한다.
4. 처음에는 한 지점으로 시험하고, 이후 출구 안쪽 등을 추가한다.

AI와 플레이어의 Pawn별 경로가 각각 기록된다. `unknown`은 Nav 준비·갱신·시작점/목표점 문제일 수 있으므로 끊긴 길의 증거로 단정하지 않는다. `partial`도 완전한 도착 경로가 아니다. 다리가 켜진 뒤 실제 캐릭터가 통과하는 시험을 함께 한다.

## 9 스테이지 시작과 완료 기록

Actor BP `BP_StageObserver`를 하나 만든다. 변수는 StageId(Name, 예: stage_01), Started(bool=false), Completed(bool=false), StartupTimer(Timer Handle), StartupAttempts(Integer=0)를 둔다.

BeginPlay에서 `Set Timer by Event(Time=0.1, Looping=true)`로 `TryStartStage` 커스텀 이벤트를 반복 호출하고 반환 핸들을 StartupTimer에 저장한다.

```text
TryStartStage
  → StartupAttempts + 1
  → Get Puzzle Observation Subsystem → Is Valid → Is Recording
       True → Record Stage Event(Stage Id=StageId, Completed=false)
                → 반환 bool이 true일 때 Started=true
                → Clear and Invalidate Timer by Handle(StartupTimer)
       False → 재시도
  → 성공 없이 50회가 되면 Timer 해제 + Print String으로 설정 오류 표시
```

이유는 Volume의 자동 관찰 시작이 BeginPlay 다음 틱이기 때문이다. 시작 사건 때문에 레버 BP마다 Start Recording을 호출하거나 기록 세션을 재시작하지 않는다. 같은 맵 안에 여러 스테이지가 있다면 모든 StageObserver가 BeginPlay에 시작을 기록하게 만들지 말고 실제 스테이지 진입 때 이 절차를 시작한다.

기존 게임의 실제 클리어 판정 이벤트에서 다음을 호출한다.

```text
실제 스테이지 클리어
  → Started AND NOT Completed 검사
  → Record Stage Event(StageId, Completed=true)
  → 반환 bool이 true이면 Completed=true
```

클리어 판정이 없다면 시험용으로 출구에 Box Collision을 두고 두 캐릭터의 통과를 기록할 수 있다. On Component Begin Overlap의 Other Actor를 플레이어 또는 지정한 AI Pawn 참조와 비교하고, 캐릭터의 CapsuleComponent 겹침만 처리한다. PlayerPassed / AIPassed를 각각 true로 만든 뒤 둘 다 true이고 Completed=false일 때 완료 통지를 보낸다. 두 캐릭터 모두 통과를 요구하는 것은 이 시험의 규칙 예시다. 실제 게임의 완료 조건이 다르면 그 판정 이벤트를 사용한다.

맵 전환 전에 완료 사건을 기록한다. 문 열림과 스테이지 완료를 같은 이벤트로 처리하지 않는다.

## 10 기존 BP가 PuzzleDeviceComponent를 쓰지 않는 경우

기존 상호작용 로직을 유지하며 기록만 추가할 때에는 위 Device 경로 대신 다음을 사용한다.

```text
기존 Interact(실제 Interactor)
  → Record Action(Self, Interact, Interactor, interaction)
  → 반환 ID를 해당 호출의 지역 변수에 저장
  → 기존 권한·거리·게임 조건 검사
       거절 → Record Action Result(ID, false, 실제 사유)
       수락 → 기존 레버 상태·기믹 동작 적용
                → Record Action Result(ID, true, device_applied)
```

즉시 처리면 함수의 지역 변수에 ID를 둔다. 비동기 작업은 호출별 ID를 보관하고 작업 종료 때 같은 ID로 통지한다. 모든 호출이 하나의 LastActionId 변수를 덮어쓰게 두면 연속 입력의 결과가 뒤섞일 수 있다. 거절을 포함해 모든 반환 경로에 결과가 있어야 한다.

이 경로에서는 PuzzleConditionComponent가 임의의 BP bool을 자동 입력으로 읽지 않는다. 기존 문·다리 로직을 그대로 사용한다. 현재 PuzzleLab AI 실행기는 PuzzleDeviceComponent 없는 임의 BP의 Interact를 자동 호출하지 않으므로 실제 AI 연결에는 별도 실행 어댑터가 필요하다.

## 11 순서대로 시험하고 파일 확인

1. Play 직후 Subsystem의 Get Session Directory를 Print String으로 출력해 이번 실행 폴더를 확인한다. 새 실행마다 GUID 폴더가 바뀐다.
2. 아무것도 조작하지 않고 초기 색상·주체·장치 상태를 확인한다.
3. L01 하나만 작동: 문이 닫힌 상태인지 확인한다.
4. L02도 작동: 문이 열리는지 확인한다. 새 실행에서 역순도 시험한다.
5. TryInteract를 통해 권한 없는 캐릭터로 조작: 실제 상태가 바뀌지 않고 rejected가 남는지 확인한다.
6. 갈색 레버 작동: 다리의 표시·충돌 또는 새 Actor 생성, 경로 조회, 실제 통과를 차례로 확인한다.
7. 출구 통과: 실제 클리어 규칙에 맞을 때만 stage_completed가 한 번 남는지 확인한다.
8. PIE를 정지하고 CurrentState.json과 Observations.jsonl을 검사한다.

CurrentState에서 sample_valid=true, validation_error와 io_error가 빈 문자열, entities_with_metadata_issues=0, unresolved_action_count=0인지 확인한다. 각 레버의 public_metadata 색상·주체, navigation.queries의 상태를 확인한다. Observations에는 action과 해당 action_result가 한 번씩 연결되어 있어야 한다. 한 행동 사이의 state_delta 여러 개는 중복 행동과 다르다.

저장소 루트의 터미널에서 읽기 전용 재생 검사를 실행한다.

```powershell
python Tools/validate_observation.py "Saved/AI/Sessions/<이번 실행 GUID>" --strict
```

`action_source_not_observed`이면 우선 레버 원점의 Volume 포함 여부, IgnoreCausalDiscovery 태그, IgnoredActors와 Source 핀을 확인한다. `unresolved_action_count`가 늘면 결과 호출 누락이나 자동·수동 기록 중복을 확인한다. `unknown` 경로가 계속되면 Pawn 소유 Controller, NavMeshBoundsVolume, 바닥 충돌, Runtime Generation, TargetPoint 위치와 개별 reason을 확인한다.

현재 색상·권한·경로 정보는 추출 파일에 저장하는 단계다. GPT Live의 권한 답변, AI의 색상별 기억과 순서 제안, AI 직접 실행의 권한 강제는 후속 연결 범위다. [추출 계약과 검증 범위](LevelObservationSetup.md)를 함께 참고한다.

# 갈색 레버와 길 생성 — 2026-10-16

## 이번 구현

`PuzzleBridgePlatform` C++ Actor를 추가했다. 기존 `BP_LabLever`의 `PuzzleDeviceComponent`와 기존 `PuzzleConditionComponent`를 사용한다. 다리 Actor를 미리 배치하고, 플레이 시작 때 메시를 숨기고 충돌을 꺼 둔다. 지정한 레버가 활성화되면 표시와 물리 충돌을 켜고 해당 컴포넌트의 내비게이션 갱신을 요청한다. 조작할 때마다 Actor를 중복 Spawn하지 않는다.

기본은 **한 번 만든 길 유지**다. `Activation → Latch Until Reset`을 끄면 레버를 끌 때 다리도 사라진다. 갈색이라는 태그를 보고 다리를 자동으로 찾는 코드가 아니다. 게임 제작자가 연결을 지정하고 AI는 같은 관찰 Volume에서 결과를 경험한다. 노란 레버와 문 연결은 기존 구성을 유지한다.

사용자가 빌드하기로 했으므로 이번 C++ 빌드·에디터 실행·실플레이는 수행하지 않았다. 레벨/BP `.uasset`도 수정하지 않았다. 아래 배치와 인스턴스 연결은 빌드 후 에디터에서 진행한다.

## 1. 먼저 다리 BP 만들기

사용자 확정 진행 순서: **AI 갈색 ① → 플레이어 갈색 ② → AI 갈색 ③ → AI/플레이어 노란 레버 두 개 → 문**. 갈색마다 다리 인스턴스 하나를 연결하고, 다음 레버는 앞 단계 다리를 건너야 도착하는 위치에 둔다. 별도의 시간 순서 잠금은 구현하지 않았다.

| 레벨 Actor 이름 예시 | Color / Use 태그 | 연결 |
|---|---|---|
| L_Brown_01_AI | Brown / AI | B_01.Activation.Inputs[0] |
| L_Brown_02_Player | Brown / Player | B_02.Activation.Inputs[0] |
| L_Brown_03_AI | Brown / AI | B_03.Activation.Inputs[0] |
| L_Yellow_AI | Yellow / AI | 마지막 문의 AI 입력 |
| L_Yellow_Player | Yellow / Player | 마지막 문의 플레이어 입력 |

다리 BP는 하나만 만들고 레벨에 B_01~B_03 세 인스턴스를 둔다. Inputs는 `EditInstanceOnly`이므로 BP 클래스 기본값이 아니라 **레벨에 배치한 다리의 Activation 컴포넌트 Details**에서 지정한다. 기존 거리순 T 테스트는 생성된 다리 뒤에도 첫 레버를 다시 고를 수 있으므로 기믹 연결 검증에서는 이동 명령의 대상 레버를 각각 명시한다. 이 수동 시험을 행동 AI의 순서 판단으로 평가하지 않는다.

1. 에디터를 저장하고 닫은 뒤 `CapstoneDesignEditor / Development / Win64`를 빌드한다.
2. 에디터를 다시 열고 Content Browser에서 우클릭 → **Blueprint Class → All Classes**.
3. `PuzzleBridgePlatform`을 검색하고 부모로 선택한다. 새 이름은 `BP_LabBridge`로 한다. 기존 같은 이름의 BP가 있으면 다른 이름으로 만든다.
4. BP를 열면 `SceneRoot`, `BridgeMesh`, `Activation`이 이미 있다. Device/Condition을 추가로 붙이지 않는다.
5. `BridgeMesh` 기본 메시와 충돌 설정을 유지한다. 엔진 Cube를 쓰며 기본 크기는 길이 600cm, 폭 300cm, 두께 30cm다. 시각적 재질은 바꿔도 된다.
6. `Activation` 선택 → `Mode=All`, `Latch Until Reset=true` 확인 → Compile/Save.

Event Graph는 비어 있어도 된다. 이벤트 연결은 부모 C++가 수행한다. 이전 순수 BP 다리 안내의 SetVisibility/SetCollision 그래프를 이 BP에 중복 연결하지 않는다.

## 2. 바닥과 빈 구간 배치

1. 시작 바닥과 도착 바닥을 같은 높이에 두고 사이에 빈 구간을 만든다. 아래에 큰 바닥이나 보이지 않는 충돌이 남아 있으면 실제로 길이 끊긴 것이 아니므로 확인한다.
2. 첫 시험의 틈은 약 400cm, 다리는 기본 길이 600cm로 두면 양쪽 바닥에 각각 약 100cm 겹칠 수 있다.
3. `BP_LabBridge`를 틈 가운데에 배치한다. Actor Scale은 처음에는 `(1,1,1)`로 둔다. 길이 방향은 로컬 X축이다.
4. **다리 윗면**을 양쪽 바닥 윗면과 맞춘다. 기본 두께가 30cm이고 피벗이 가운데이므로 바닥 윗면이 Z=0이면 다리 Actor Z=-15가 예시다.
5. 에디터에서 다리가 보이는 것은 위치 확인용이다. Play하면 아직 레버가 꺼져 있을 때 사라져야 한다. 다리 아래에서 시작하지 않는다.

다리 폭은 AI 캡슐보다 충분히 넓게 잡는다. 첫 시험은 기본 Cube의 단순 충돌을 유지한다. 커스텀 메시로 바꾸면 해당 메시의 충돌 유무와 실제 크기를 다시 확인해야 한다.

## 3. 갈색 레버 연결

1. 시작 바닥의 접근 가능한 위치에 기존 `BP_LabLever`를 하나 배치한다. 기존 노란 레버 인스턴스를 복제해도 된다.
2. 이 **인스턴스**의 재질을 갈색으로 바꾼다. 모든 노란 레버의 공통 재질/클래스 기본값을 바꾸지 않는다.
3. Actor Tags는 다음처럼 둔다. 복제했다면 기존 Yellow와 다른 Use 태그를 제거하고 각각 하나만 남긴다.

```text
Observation.Kind.Lever
Observation.Color.Brown
Observation.Use.AI
```

위 태그는 첫 번째/세 번째 갈색 레버용이다. 두 번째 갈색 레버만 `Observation.Use.AI`를 `Observation.Use.Player`로 **교체**한다. 첫 번째/세 번째는 AI 이동 후 TryInteract 경로, 두 번째는 기존 플레이어 E 키로 시험한다. 권한은 기존 `CanUse → TryInteract` 경로에서 확인한다. 서로 다른 Use 태그를 함께 넣지 않는다.

4. 갈색 레버의 `Device` 컴포넌트에서 `Mode=Toggle`을 확인한다.
5. 레벨에서 **다리 인스턴스**를 선택한다. Details의 컴포넌트 목록에서 `Activation`을 선택한다.
6. `Puzzle → Condition → Inputs` 배열의 `+`를 눌러 원소 하나를 만든다.
7. `Inputs[0]` 스포이트로 **이번 갈색 레버 Actor**를 선택한다. Device 컴포넌트나 노란 레버가 아니다.
8. `Latch Until Reset=true`를 유지하고 레벨을 저장한다.

레벨 블루프린트에 새로운 Bind 노드는 필요 없다. 내부 실행 흐름은 다음과 같다.

```text
기존 E / AI 이동 후 TryInteract
  → CanUse 및 거리 검사
  → 갈색 레버 Device.Interact
  → Device.OnStateChanged(true)
  → 다리 Activation.EvaluateCondition
  → Activation.OnConditionChanged(true)
  → 다리 표시 + Query and Physics 충돌 활성
  → 변경 컴포넌트의 내비게이션 갱신 요청
```

BP의 `TryInteract`를 사용하는 기존 시험 경로에 대한 설명이다. `PuzzleLabAIBridge`의 기존 Device 직접 호출은 BP `CanUse`를 우회할 수 있다는 기존 한계를 유지한다. 그 경로까지 주체별 권한 검증이 완료됐다고 표현하지 않는다.

## 4. NavMesh와 관찰 Volume

1. `NavMeshBoundsVolume`으로 시작 바닥, 틈, 다리, 도착 바닥을 모두 덮는다.
2. Project Settings → Navigation Mesh → Runtime → **Runtime Generation=Dynamic**을 확인한다. 현재 `Config/DefaultEngine.ini`에도 Dynamic이 설정돼 있다. 레벨의 RecastNavMesh 인스턴스에 별도 값이 있으면 실제 적용 값을 확인한다.
3. `BridgeMesh`의 `Can Ever Affect Navigation=true`, `Mobility=Movable`, `Simulate Physics=false`를 유지한다. 기본 생성 시 적용돼 있다.
4. 시작·도착 바닥도 충돌과 내비게이션 참여가 켜져 있어야 한다. 다리 위를 `NavModifierVolume`의 차단 영역이 덮고 있지 않은지 확인한다.
5. 이 스테이지의 `PuzzleContextVolume`은 AI·갈색 레버·다리 Actor 원점·건너편 노란 레버를 모두 포함하도록 둔다. 같은 스테이지의 끊긴 바닥 때문에 관찰 Volume까지 둘로 나눌 필요는 없다. AI별 공개 범위는 [Volume 기억 안내](AgentVolumeMemory_20261016.md)를 따른다.

새 바닥의 내비게이션 표면을 런타임에 만들기 때문에 Dynamic을 사용한다. Dynamic Modifiers Only는 새 표면을 생성하지 않는다. [Epic 공식 설명](https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-how-to-modify-the-navigation-mesh-in-unreal-engine).

NavMesh는 비동기로 갱신된다. 레버를 당긴 같은 프레임의 AI MoveTo 성공을 가정하거나 고정 Delay 하나를 완료 증거로 사용하지 않는다. 메시 표시, 충돌 활성, 경로 생성, 실제 통과를 각각 확인한다. `bBridgeDeployed=true`는 다리 활성 상태이고 NavMesh 완료/스테이지 완료 선언이 아니다.

## 5. 확인 순서

첫 문부터 갈색 AI ① → 플레이어 ② → AI ③ → 마지막 노란 레버와 출구까지 이어서 시험하려면 새 [순서 고정 실행기 설정](ScriptedStageTest_20261016.md)을 따른다. 아래는 개별 다리 확인 절차다.

1. Play 직후 다리가 보이지 않는지 확인한다. P 또는 콘솔 `show Navigation`으로 양쪽 경로 사이가 끊겨 있는지 본다.
2. AI가 첫 번째 갈색 레버에 접근해 TryInteract를 호출하게 한다. 첫 레버는 AI 전용이므로 플레이어 E 조작 거절은 정상이다. 두 번째 갈색 레버는 플레이어 E로 조작한다.
3. 다리가 나타나면 플레이어가 건널 수 있는지 확인한다. 초록 NavMesh가 다리 위로 이어지는지도 별도로 확인한다.
4. NavMesh가 이어진 뒤 기존 이동 시험으로 AI를 **건너편 레버 BP**까지 보낸다. 이동용 TargetPoint를 추가할 필요는 없다.
5. AI가 실제로 건넌 뒤 기존 노란 레버 두 개와 문 동작을 시험한다.
6. 갈색 레버를 다시 끈다. 기본 latch 설정이면 다리는 남아야 한다. 레버와 다리를 함께 끄는 기믹이 필요하면 다음 실행 전에 `Latch Until Reset=false`로 설정한다.

막힐 때 확인:

| 현상 | 확인할 곳 |
|---|---|
| 조작해도 다리가 안 나타남 | 다리 Activation.Inputs[0]이 실제 갈색 레버인지, 레버 Device가 정확히 하나인지 |
| 보이지만 통과하면 떨어짐 | BridgeMesh 메시 충돌, 다른 BP에서 충돌을 다시 끄는지 |
| 사람은 건너지만 AI는 못 건넘 | Dynamic 적용 값, NavMeshBoundsVolume 범위, 바닥 높이·겹침·폭, AI 에이전트 설정 |
| 레버 조작 전에 이미 건널 수 있음 | 틈을 메우는 다른 바닥/충돌, 잘못 배치한 Nav Link, 입력의 초기 활성 상태 |
| 경로는 생겼는데 AI 명령 후보가 없음 | AI와 건너편 대상이 같은 현재 PuzzleContextVolume 관찰 범위에 있는지 |

선택적 리셋 키를 만들려면 레벨 BP에서 두 인스턴스 참조를 만든다.

```text
리셋 키 Pressed
  → 갈색 레버 참조 → Get Device → Reset Device
  → 다리 참조 → Reset Bridge
```

흰 실행 핀을 이 순서로 잇는다. 입력이 켜진 상태에서 Reset Bridge만 호출하면 조건이 다시 충족되어 다리가 바로 생긴다. 초기 시험은 Play를 다시 시작해도 된다.

## 관찰 기록·검증 범위

2026-10-16 충돌 문의 후속: 저장된 관찰 세션 `1C40843A-4646-103E-9241-CE9CB3716953/CurrentState.json`을 읽었다. 해당 스냅샷의 BP_LabBridge2는 Activation.bIsSatisfied=True, bBridgeDeployed=True, BridgeMesh.collision=QueryAndPhysics였다. BP_LabBridge와 BP_LabBridge3는 조건 False/미배치/NoCollision이었다. 이는 저장 시점의 활성 상태 확인이며 실제 메시의 단순 충돌 형상·Pawn 응답·캐릭터 통과 성공은 증명하지 않는다. 보이는 다리를 통과한다면 BridgeMesh의 Pawn=Block, Actor 충돌 활성, 실제 Static Mesh 에셋의 단순 충돌을 확인한다. 직육면체 메시에는 Static Mesh Editor → Collision → Add Box Simplified Collision을 사용할 수 있다. 기존 단순 충돌이 있으면 중복 추가하지 않는다. 레버 활성 전 NoCollision은 의도된 동작이다. 에셋 수정·빌드·플레이 재검증은 수행하지 않았다.

2026-10-16 사용자 빌드 오류 후속: UnrealBuildTool 최신 로그에서 `PuzzleBridgePlatformTests.cpp(26)`의 C2672를 확인했다. UE 5.8의 `GetStaticMesh()` 반환형이 `TObjectPtr<UStaticMesh>`인데 `TestNotNull`은 원시 포인터 템플릿 인수를 요구하므로 `.Get()`을 붙여 수정했다. 같은 로그에서 `PuzzleBridgePlatform.cpp`와 모듈 소스 컴파일 단계는 완료됐으나 전체 빌드는 실패했다. 수정 후 빌드는 사용자 진행 대기이며 성공으로 판정하지 않는다.

관찰기는 레버 조작, 다리 `bBridgeDeployed`, `Activation.bIsSatisfied`, 메시 표시·충돌 등의 지원 속성 변화를 기록한다. 입력 레버 참조와 latch 설정을 정답 인과관계로 AI에 내보내지 않는다. AI가 같은 Volume에 있었다면 해당 변화가 AI별 기억에도 반영된다. 경로 변화는 기존 전역 경로 질의에서 별도로 확인하며, 모든 전역 경로 질의가 AI 입력에 연결됐다는 뜻은 아니다.

설치된 UE 5.8.2 헤더에서 사용한 `UpdateComponentInNavOctree`, 충돌·내비게이션 API를 확인했다. `NavigationSystem` 모듈 의존성과 Dynamic 설정은 기존 것을 사용했다. 코드 공백 검사 수행. `Capstone.Puzzle.BridgePlatform` 네이티브 시험은 초기 비활성/충돌, 활성, latch 유지, 비래치 해제, 리셋, 입력 누락을 검사하도록 추가했지만 **사용자 빌드 방침에 따라 컴파일·시험 실행하지 않았다**. 실제 NavMesh 재생성과 사람·AI 통과는 위 수동 확인이 필요하다. 이전 Node 135개 통과는 이번 C++ 다리 구현의 검증 결과가 아니다.

형제 학기 지식관리 폴더는 이 PC에 없어 결과와 설정을 이 저장소에 기록했다. 기존 사용자 맵·BP·설정 변경을 보존했고 새로 편집하지 않았다.

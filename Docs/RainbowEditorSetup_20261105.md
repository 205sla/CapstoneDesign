# 7색 기믹 C++ 구현 · 에디터 연결 안내

2026-11-05. **이번 작업에서는 빌드·UHT·Unreal 실행·BP/맵 수정·커밋을 하지 않았다.** 아래 클래스는 사용자가 C++ 빌드 후 에디터를 다시 열어 사용한다. 스테이지별 담당자·동선은 [15개 스테이지 제작안](RainbowStagePlan_20261105.md)에 있다.

**같은 날 기존 BP 연결 후속:** 기존 `BP_LabLever`와 `BP_LabDoor`를 모두 유지할 때는 [기존 문에 Rainbow Coop Door 연결](RainbowExistingLeverStage01_20261105.md)을 먼저 따른다. 새 컴포넌트가 오늘의 노란 규칙을 공유하고 기존 문의 Open/Close를 이벤트로 호출하도록 연결한다. 기존 Condition의 Evaluation Enabled는 끈다. 아래 새 Rainbow BP 생성 경로는 선택 사항이다. 기존 레버는 Actor Tags와 단일 Toggle PuzzleDevice를 사용하며 Color/Allowed User 필드가 새로 생기는 것은 아니다. 사용자 재빌드가 필요하다.

## 1. 추가한 클래스와 기존 코드 연결

| 클래스 / 파일 | 담당 |
|---|---|
| `ARainbowPuzzleLever` / `RainbowPuzzleLever.h·cpp` | 색·사용 권한·거리·가림 검사, 태그 자동 부여, Toggle 장치, 플레이어 `TryInteract` |
| `URainbowLeverDeviceComponent` / 같은 파일 | 기존 AI 브리지가 호출하는 `PuzzleDeviceComponent.Interact`에서도 동일 검사를 적용 |
| `ARainbowPuzzleMechanism` / `RainbowPuzzleMechanism.h·cpp` | 같은 색 레버 참조에 따라 7종 실제 효과, 전원, 상태, 이동·안전 처리 |
| `URainbowCoopDoorComponent` / `RainbowCoopDoorComponent.h·cpp` | 기존 문 BP에 붙이는 노란 협동 판정, 기존 Open/Close로 연결할 이벤트 |
| `RainbowPuzzleTests.cpp` | 다음 빌드 후 실행할 네이티브 회귀 시험 `Capstone.Puzzle.Rainbow.Gameplay` |

모든 소스는 `Source/CapstoneDesign/`에 있다. 기존 `BP_LabLever`, `PuzzleBridgePlatform`, 고정 시험 실행기와 조정기 v1을 자동 교체하지 않는다. 새 BP를 만들어 새 스테이지에서 사용한다.

`PuzzleDeviceComponent`에는 **기본값으로 아무것도 거부하지 않는 가상 검사 함수**와 마지막 성공 조작자 조회만 추가했다. 기존 장치의 승인 기준은 그대로이며 새 Rainbow Device가 이 검사를 재정의한다. 남색 `Observation.Color.Indigo`는 관찰 메타데이터와 별도 탐색 정책의 색상 목록에 추가했다.

## 2. 먼저 만들 BP 두 종류

### 2-1. 레버 BP

1. 콘텐츠 브라우저 → Blueprint Class → All Classes → **RainbowPuzzleLever** → `BP_RainbowLever` 생성.
2. Components에 `SceneRoot`, `LeverMesh`, `Device`가 이미 있다. **PuzzleDevice/NPCCommand/CommandTarget을 추가하지 않는다.**
3. `LeverMesh`를 원하는 레버 메시에 교체하고 재질을 지정한다. 메시의 Simple Collision을 확인한다. 근처로 접근할 공간을 남긴다.
4. Class Defaults → `Rainbow > Lever`: `Interaction Distance = 250`, `Require Line Of Sight = true`.
5. Device의 `Mode`는 **Toggle**을 유지한다. Hold/TimedPulse로 바꾸면 이 새 레버는 조작을 거부한다.
6. 이 BP의 자식 BP를 7개 만든다. 각 자식의 `Color`와 눈에 보이는 재질을 함께 지정한다.

| 자식 BP 예시 | Color | 시각 색 |
|---|---|---|
| `BP_Lever_Red` | Red | 빨강 |
| `BP_Lever_Orange` | Orange | 주황 |
| `BP_Lever_Yellow` | Yellow | 노랑 |
| `BP_Lever_Green` | Green | 초록 |
| `BP_Lever_Blue` | Blue | 파랑 |
| `BP_Lever_Indigo` | Indigo | 남색 |
| `BP_Lever_Purple` | Purple | 보라 |

**Color 설정은 태그를 만들지만 재질을 자동 착색하지 않는다.** 에디터에서 레버를 배치한 뒤 인스턴스의 `Allowed User`를 Player / AI / Both 중 지정한다. Both는 한 명만 조작해도 된다는 의미다.

태그는 Construction/BeginPlay와 `Refresh Observation Tags`로 자동 정리된다. 예: 노랑 AI는 `Observation.Kind.Lever`, `Observation.Color.Yellow`, `Observation.Use.AI`. Tags를 수동으로 중복 추가하지 말고 Color/Allowed User를 변경한다. 다른 종류의 일반 Actor Tag는 보존한다.

### 2-2. 기믹 BP

1. Blueprint Class → All Classes → **RainbowPuzzleMechanism** → `BP_RainbowMechanism` 생성.
2. Components에 `SceneRoot`, `MechanismMesh`, `SafetyVolume`이 있다. 추가 Device/Condition은 필요 없다.
3. 자식 BP 7개를 만든 후 `Rainbow > Wiring > Effect Color`를 고정한다.

| 자식 BP 예시 | Effect Color | 실제 동작 |
|---|---|---|
| `BP_RedHazard` | Red | 위험 영역 작동/정지, 시각 메시 회전 |
| `BP_OrangeBridge` | Orange | 다리 메시 표시·충돌 생성/회수 |
| `BP_YellowCoopDoor` | Yellow | 서로 다른 P·AI 레버 둘이 ON이면 문 숨김·충돌 제거, 이후 열린 상태 유지 |
| `BP_GreenPlatform` | Green | 로컬 XY 오프셋을 따라 왕복 |
| `BP_BlueRotator` | Blue | 로컬 수직축으로 0°↔90° 왕복 |
| `BP_IndigoPower` | Indigo | 전원 출력 상태 제공 |
| `BP_PurpleLift` | Purple | 로컬 Z 높이를 따라 왕복 |

기본 Mesh는 엔진 Cube이고 600×300×30cm 크기다. 문·위험 장치·전원 표시 장치는 용도에 맞게 Mesh/Scale을 바꾼다. **Actor는 Pitch/Roll=0, 양수 Scale**을 유지한다. 방향은 Yaw로 돌린다. 그래야 초록이 수평, 보라가 수직으로 유지된다.

`MechanismMesh`: Movable, Simulate Physics OFF. 다리·문·발판·회전 통로에는 Simple Collision과 Pawn=Block이 필요하다. 메시를 바꾼 후에는 Static Mesh Editor에서 콜리전도 확인한다. Check Setup은 참조·일부 수치·Simple Collision 유무를 검사하지만 실제 통과 가능한 형상까지 보증하지 않는다.

## 3. 플레이어 E 입력 연결

기존 E 매핑을 그대로 사용한다. 현재 상호작용 대상 선택(Trace/Overlap) 뒤의 새 레버 분기를 다음과 같이 연결한다.

```text
E Pressed 또는 IA_Interact Started
  → 기존 Trace/Overlap로 대상 Actor 획득
  → Cast To RainbowPuzzleLever (Object = 대상 Actor)
      성공 → Try Interact
                 Target = Cast 결과
                 Interacting Pawn = 실제 플레이어 Character(Self)
               → Branch(Return Value)
                   True  → 필요하면 성공 UI
                   False → Get Denial Reason(같은 Pawn) → To String → Print String
      실패 → 기존 BP_LabLever 등 기존 상호작용 분기
```

- 입력 처리가 PlayerController에 있다면 `Get Controlled Pawn`을 전달한다. AI 캐릭터나 레버 Self를 넘기지 않는다.
- Enhanced Input의 매 프레임 `Triggered`에 Toggle을 연결하지 않는다. 한 번 누를 때 한 번만 실행되게 `Started`를 사용한다.
- 성공 후 기존 Device.Interact를 한 번 더 호출하지 않는다. 두 번 호출하면 ON→OFF로 돌아간다.
- 대표 거부 사유: `interaction_actor_not_allowed`(권한), `out_of_range`(거리), `interaction_obstructed`(벽), `invalid_lever_metadata`(태그 불일치), `invalid_lever_device`(Device 중복/Mode).

선택: 레버 손잡이 애니메이션은 `Event On Lever Visual Changed(bActive)` → Select Rotator → 손잡이 Mesh `Set Relative Rotation`으로 만든다. **Actor 원점은 움직이지 않는다.** 이 이벤트에서 다시 TryInteract를 호출하지 않는다.

## 4. 레벨에 배치한 기믹의 Details 연결

`Control Lever`, `Partner Lever`, `Power Source`는 **맵에 배치한 인스턴스**에서 지정한다. 클래스 기본값에서 다른 맵 Actor를 고르려고 하지 않는다. 참조를 지정한 뒤 Details의 **Check Setup** 버튼을 누르고 Output Log의 `[RainbowPuzzle]`를 확인한다.

### 4-1. 주황 — 가장 먼저 단일 연결 시험

1. 주황 레버와 `BP_OrangeBridge` 배치. 레버 Allowed User를 이번 역할로 설정.
2. 다리 Details: `Effect Color=Orange`, `Control Lever=해당 주황 레버`, `Partner Lever=None`, `Power Source=None`.
3. 다리를 구멍에 맞춰 배치. 처음에는 편집을 위해 Mesh가 보이고, **Play 시작 시 숨김·충돌 없음**이 된다.
4. `SafetyVolume`을 다리 전체와 그 위 캐릭터 공간에 맞춘다. 다리 회수/생성 시 이 영역 안에 Pawn이 있으면 `bBlocked=true`로 대기한다.
5. ON이면 생성, OFF이면 회수. 막혀 있던 영역을 비우면 현재 레버 상태를 다시 반영한다. ‘거절 후 영구 취소’가 아니라 **안전해질 때까지 대기**다.

### 4-2. 노랑 — 마지막 문은 항상 두 역할

1. 노란 레버 두 개와 `BP_YellowCoopDoor` 배치.
2. 첫 레버 `Allowed User=Player`, 두 번째 `Allowed User=AI`.
3. 문: `Control Lever=Player 노란 레버`, `Partner Lever=AI 노란 레버`, `Power Source=None`.
4. 문 Mesh를 문틀에 맞춘다. 문 양옆 레버 둘 다 닫힌 문 앞쪽에서 접근 가능하게 둔다.
5. `SafetyVolume`은 문틀과 출입 공간을 덮게 한다. 이는 명시적 Reset 때 닫히는 위치에 Pawn이 없는지 검사하는 데 사용된다.
6. 첫 레버만 ON이면 닫혀 있음 → 두 번째도 ON이면 `bEffectActive=true`, 문 숨김·충돌 OFF. 다시 레버를 OFF로 해도 문은 열려 있다.

문과 레버에 별도 AND Branch나 기존 PuzzleCondition을 추가할 필요 없다. 코드가 같은 색, 서로 다른 레버, Player·AI 전용, 서로 다른 실제 성공 조작자를 확인한다. Both 레버/같은 레버 2회 참조/빈 참조는 설정 오류다.

### 4-3. 빨강 — 위험 장치 정지

**2026-11-06 사용자 확정 — LV_Test1016에서는 내부 HitBox 접촉으로 복귀:** 아래 SafetyVolume/OnHazardContact 설명은 C++ 기본 동작이다. 현재 제작 방식에서는 `HitBox.BeginOverlap → Branch(bHazardRunning) → Cast To Pawn(OtherActor) → HandleHazardContact(Pawn=AsPawn)`으로 연결하고, 전달된 Pawn을 Checkpoint 위치로 이동시킨다. 사람과 AI 모두 대상이며 IsPlayerControlled 제한을 넣지 않는다. SafetyVolume 진입만으로 복귀하지 않도록 `OnHazardContact`의 복귀 바인딩은 해제하고 ContactDamage=0으로 둔다. HitBox는 Query Only, Pawn=Overlap, Generate Overlap Events를 켜며 회전 메시를 따라야 하면 MechanismMesh에 부착한다. BeginOverlap 방식은 이미 겹쳐 있는 상태에서 장치가 재가동될 때 즉시 복귀시키는 기능을 포함하지 않는다. 이는 사용자 요청과 연결 안내 기록이며 최종 저장 BP의 모든 핀 및 PIE 성공을 검증한 기록은 아니다.

1. `BP_RedHazard.Control Lever`에 빨강 레버 연결.
2. `MechanismMesh`는 회전하는 시각 장치다. 플레이 중 충돌을 끄며, **위험 판정은 SafetyVolume**으로 한다. 멈춘 시각 메시가 통로를 가로막거나 캐릭터를 밀지 않는다.
3. SafetyVolume을 실제 위험 구역에 맞춘다. 바닥은 별도의 고정 바닥으로 만든다. 레버는 이 구역 밖에 둔다.
4. 빨강 OFF + 전원 있음 → 회전·위험 접촉 활성. 빨강 ON → 둘 다 정지.
5. BP에서 Components/Details의 `On Hazard Contact` 이벤트를 추가한다. Pawn 출력은 실제 그 구역 안의 Pawn이다.

권장 체크포인트 복귀 연결:

```text
On Hazard Contact(Pawn)
  → 해당 Pawn의 체크포인트 Transform 조회
  → Stop Movement Immediately (해당 Pawn의 CharacterMovement)
  → Set Actor Location and Rotation / Teleport (Target=Pawn, 체크포인트 위치)
```

체크포인트 위치는 사용자 맵에서 지정한다. `Get Player Character(0)`로 대상을 바꾸면 AI가 닿았는데 사람만 이동하는 오류가 생기므로 **이벤트의 Pawn**을 그대로 사용한다.

기존 체력 시스템을 사용한다면 `Contact Damage > 0`으로 설정하고 Pawn의 `Event AnyDamage`에서 체력을 처리한다. 기본값 0은 이벤트만 보낸다. 체력·죽음·복귀 시스템은 임의로 덮어쓰지 않는다. 접촉은 `Contact Interval`(기본 0.5초)마다 구역 내 Pawn별로 전달되며, 멈춘 상태에서는 보내지 않는다. 이벤트와 ApplyDamage를 동시에 복귀에 연결해 이중 처리하지 않는다.

### 4-4. 파랑 — 90° 회전 통로

1. 파랑 레버와 `BP_BlueRotator` 배치. `Control Lever` 연결, `Travel Seconds=4`로 시작.
2. **Actor/SceneRoot 원점이 회전 축**이다. 중앙 회전이면 Mesh 중심을 원점에, 한쪽 끝 회전이면 Mesh를 Components에서 옆으로 이동시켜 축을 맞춘다.
3. SafetyVolume은 **전체 90° 회전 궤적**을 덮는 사각 영역으로 설정한다. Mesh만 좁게 감싸면 안 된다.
4. 레버와 기다리는 발코니는 이 SafetyVolume 밖에 둔다. 안에 Pawn이 있으면 회전이 대기한다.
5. ON→+90°, OFF→0°. 회전 경로에는 벽/기둥을 두지 않는다. Unreal 회전 Sweep은 병진 Sweep처럼 모든 회전 충돌을 해결하지 않으므로 공간을 확보한다.
6. `bAtEnd`가 true가 된 다음 통과한다. 발판 위에 탄 채 회전하는 용도로 사용하지 않는다.

### 4-5. 초록 — 수평 발판

1. 초록 레버와 `BP_GreenPlatform` 배치. `Control Lever` 연결.
2. `Horizontal Offset=(1200,0,0)`, `Travel Seconds=4`부터 시작. 위젯/벡터의 Z는 반드시 0.
3. 두 사람 동승용 바닥은 예를 들어 800×600×30cm로 키운다. SafetyVolume도 바닥 위 두 사람을 덮도록 별도로 키운다. 기본 크기를 그대로 믿지 않는다.
4. 시작·도착 바닥과 발판의 윗면을 맞추고, 정거장에서 걸어 탈 수 있도록 좁은 간격을 유지한다.
5. 제어 레버를 발판 중앙 쪽에 두고 **MechanismMesh에 부착**한다. 아래 부착 방법을 따른다.
6. 모두 탑승 후 한 번 ON → 수평 이동. OFF → 출발 정거장으로 복귀. 이동 중 재조작하면 현재 위치에서 방향을 바꾼다.

### 4-6. 보라 — 수직 승강기

1. 보라 레버와 `BP_PurpleLift` 배치. `Control Lever` 연결.
2. `Lift Height=600`, `Travel Seconds=4`부터 시작. 높이는 양수다.
3. 하층에서 편집한 Mesh 위치가 출발점이고, 그 위치 + LiftHeight가 상층이다. Actor Scale이 1이 아니면 실제 월드 이동 거리도 달라진다.
4. 두 층의 승강장과 캐릭터 머리 위 여유 공간, 상층 하차 공간을 마련한다. 주변 난간/벽이 이동 Sweep을 막지 않게 한다.
5. 보라 레버를 **MechanismMesh에 부착**한다. 모두 탑승 후 ON=상층, OFF=하층.

초록/보라는 기하학 이동 Sweep으로 벽·장애물을 검사하고, 자기 바닥을 Movement Base로 삼은 승객은 바닥의 이동 Sweep에서 제외한다. Unreal Character의 이동 바닥 기능을 이용하며 별도의 텔레포트 동승 코드는 넣지 않았다. **실제 프로젝트 캐릭터가 안정적으로 동승하는지 PIE에서 확인해야 한다.**

### 4-7. 남색 — 전원

1. 남색 레버와 `BP_IndigoPower` 배치. `Control Lever` 연결. 남색 장치 자신의 `Power Source`는 항상 None.
2. 전원을 받을 장치 인스턴스의 `Power Source`에 **레버가 아닌 BP_IndigoPower 인스턴스**를 지정한다.
3. 표시등 BP: `On Mechanism Changed` → `bEffectActive` → Branch → 표시 Mesh의 ON/OFF 재질 선택.
4. 전원 OFF에서도 개별 레버는 조작할 수 있다. 명령 상태가 저장되고 전원 ON 때 그 상태를 반영한다.
5. 이동 중 차단하면 현재 위치에 정지, 복구하면 현재 레버가 가리키는 정거장으로 재개. 생성된 다리와 이미 열린 노란 문은 차단으로 사라지지 않는다.
6. 남색→남색 연쇄 전원/순환 참조는 이번 버전에서 허용하지 않는다. 한 남색 출력에 여러 장치를 연결하는 것은 가능하다.

## 5. 이동 발판에 레버 부착하는 BP 노드

맵에 놓인 레버와 발판을 선택해 Level Blueprint에 각각 Reference를 만든다. 한 레버/발판 쌍마다:

```text
Event BeginPlay
  → Attach Actor To Component
       Target = 맵의 초록/보라 레버 인스턴스
       Parent = 해당 발판 Reference → Get Mechanism Mesh
       Socket Name = None
       Location Rule = Keep World
       Rotation Rule = Keep World
       Scale Rule = Keep World
       Weld Simulated Bodies = false
```

레버를 미리 발판 위 올바른 높이에 배치한 후 부착한다. SceneRoot나 Actor 루트에 붙이면 바닥 Mesh가 이동해도 레버는 남으므로 **Parent를 MechanismMesh로 지정**한다. 레버 Actor 원점은 손잡이 조작 위치 근처로 둔다. 레버가 중앙에 있어도 실제 접근점이 바닥 밖에서 잡히지 않는지 확인한다.

## 6. AI, Volume, NavMesh

1. 기존 AI 캐릭터/`PuzzleLabAIBridge.Companion` 연결을 유지한다. AI를 하나 더 만들거나 중복 NPCCommand/LLMAction을 추가하지 않는다.
2. 자연어 시험에서는 기존 StageRouteTest 자동 실행을 끈다. 순서표를 실행기에 하드코딩하지 않는다.
3. 스테이지마다 `PuzzleContextVolume` 하나, `PuzzleId=S01` 등 서로 다른 ID 지정. Automatic Observation=true.
4. Volume이 레버, 기믹, 출구와 이동 발판의 **전체 이동 구간**을 포함하도록 한다. `Expected Observed Actors`에 핵심 액터를 넣어 `Validate Observation Setup`으로 확인한다.
5. 동적 생성/이동 영역을 포함하도록 `NavMeshBoundsVolume` 배치. 사용 중인 RecastNavMesh의 Runtime Generation을 **Dynamic**으로 설정한다. 정적 생성만 사용하면 길이 생겨도 새 경로가 없을 수 있다.
6. 초록·보라·파랑은 이동 중 NavMesh 기여를 끄고 정거장/회전 끝에서 다시 켠다. 재생성 요청과 경로 준비 완료는 같은 사건이 아니다. `P`로 내비게이션 표시와 실제 도착 후 경로를 확인한다.
7. AI는 기존 `move_to` / `interact`로 새 레버를 선택할 수 있다. **이동 발판에 스스로 탑승·대기·하차하는 새 상위 계획기는 구현하지 않았다.** 첫 시험은 정거장에서 AI가 레버 쪽으로 이동해 발판 위에 선 것을 확인하고 조작한다.
8. ‘레버 조작 완료’는 요청 수락이며, 이동 발판 도착은 `bAtStart/bAtEnd`, 문 열림은 `bEffectActive`, 클리어는 두 사람 출구 진입으로 따로 확인한다.

관찰 대상으로 읽히는 것은 `bLeverActive`, Device의 `bDeviceActive`, 기믹의 `bPowered`, `bEffectActive`, `bMoving`, `bBlocked`, `bAtStart`, `bAtEnd`, `TravelAlpha`, 실제 Mesh 상태/좌표 등이다. `ControlLever/PartnerLever/PowerSource/EffectColor`는 자동 상태 추출 대상이 아니므로 배선 정답을 관찰 상태로 직접 넣지 않는다. 이 변경만으로 색상 규칙을 모델이 학습했다는 뜻은 아니다.

## 7. 출구 클리어 BP — 두 사람 도착

출구에 Box Collision을 두고, Level BP 또는 출구 BP에서 다음 공통 함수를 만든다.

```text
CheckExit
  ExitBox → Get Overlapping Actors (Class Filter=Pawn)
  → Contains(실제 PlayerPawn) AND Contains(Companion)
  → AND 해당 스테이지 추가 조건
  → Branch
      True AND 아직 bCompleted=false
        → Set bCompleted=true
        → Get World Subsystem(PuzzleObservationSubsystem)
        → Record Stage Event(StageId=S01 등, Completed=true)
        → 사용자 레벨 전환/완료 UI
```

ExitBox BeginOverlap와 EndOverlap 둘 다 CheckExit를 호출한다. 11/05 후속 사용자 확정으로 모든 스테이지 마지막에 노란 협동 문을 둔다. ExitBox는 실제 문 뒤에 배치해 두 Pawn의 통과를 확인한다. 새 Rainbow 문은 `bEffectActive`, 기존 문+RainbowCoopDoor는 `bOpenRequested`를 보조 조건으로 읽을 수 있지만, 후자는 열기 요청일 뿐 실제 애니메이션 완료 증거가 아니다. 13은 남색 장치 `bEffectActive`도 확인한다. 출구 안에서 전원 상태가 바뀔 수 있으면 OnMechanismChanged에서도 CheckExit를 호출한다. 자동 클리어 타이머를 넣지 않는다.

## 8. 시험 순서와 Reset

1. **노랑**: P만 ON → 닫힘, AI까지 ON → 열림. 잘못된 Pawn으로 반대 레버 조작 → 거부. 두 레버를 같은 참조/같은 권한으로 설정 → CheckSetup 오류.
2. **주황**: 생성·회수와 충돌 확인. Pawn이 다리 위에 있을 때 OFF → `bBlocked`, 나가면 회수. SafetyVolume 밖으로 빠져나오는 안전 바닥 확보.
3. **빨강**: OFF에서 접촉 이벤트, ON에서는 없음. AI/Pawn 각각 체크포인트 복귀 대상 확인.
4. **파랑**: 두 끝 각도, 회전 영역에 Pawn이 있으면 정지·대기, 영역을 비우면 재개. 벽과의 회전 여유 공간 수동 확인.
5. **초록·보라**: 혼자 이동 → 두 사람 동승 → 방향 전환 → 정거장 도착 → AI 하차. 막히면 `bBlocked`와 콜리전 확인.
6. **남색**: 전원 OFF에서 이동 없음 → ON 후 이동 → 중간 차단 정지 → 복구 재개. 위험 장치는 전원 OFF에서 정지.
7. 08·10에서 각각 나뉜 두 사람이 되돌아오거나 합류할 수 있는지 확인한 뒤 15 전체 진행.

`ResetMechanism`은 시험용이다. 연결 레버 Device의 `ResetDevice`로 OFF를 만든 다음 호출한다. 설정이 유효하지 않거나 입력이 켜져 있거나, 현재 위치/복귀 위치의 SafetyVolume에 Pawn이 있으면 false를 반환한다. 초록/보라는 입력 OFF로 바꾸면 자동 복귀하려 하므로 테스트 리셋은 **먼저 승객을 안전 바닥으로 이동시키고** 수행한다. 새 PIE 실행은 초기 상태에서 시작한다.

## 9. 이번 변경의 검증 상태

- 사용자 요청에 따라 C++ 빌드, UHT, 네이티브 시험, PIE, 모델·음성 시험은 실행하지 않음.
- 제공한 네이티브 시험은 사용자가 빌드 후 Session Frontend → Automation → `Capstone.Puzzle.Rainbow.Gameplay`로 실행 가능. 권한 우회, 노란 두 역할/래치, 잘못된 색 연결, 전원과 이동, 색별 축, 관찰 배선 비노출을 검사하도록 작성했다. **아직 통과 결과가 아니다.**
- Node/인터페이스 검사 결과는 아래 실행 결과에 기록한다. 이 검사는 실제 캐릭터 동승이나 물리·NavMesh를 보증하지 않는다.
- 실행 결과: `LiveDemo`에서 `npm run test:interface` **31/31 통과**, `node --test test/exploration-policy.test.mjs test/puzzle-lab-actions.test.mjs` **19/19 통과**. 남색 허용, Player 전용 조작 제한, 잘못된 색/알 수 없는 색 거부와 기존 v1 후보/계약 회귀를 포함한다. 실제 Unreal 관찰 JSON/trace는 빌드·PIE를 하지 않아 아직 수집하지 않았다.
- 형제 학기 문서 폴더 `../게임캡스톤디자인`이 현재 없어 구현 원본과 안내는 이 저장소 Docs에 보관했다. 별도 학기 문서 폴더를 중복 생성하지 않았다.

기존 BP 호환 후속에서는 일반 Actor+Device 시험을 추가했다. 태그만 AI 전용인 레버를 사람이 직접 Device 호출로 활성화해도 새 노란 문은 열리지 않도록 실제 마지막 조작자의 Controller 역할까지 확인한다. 기존 BP의 E 입력·CanUse·거리 검사 자체를 대체하지 않으며, 다른 색 기믹에서도 기존 조작 경로의 권한 검사를 유지해야 한다. 기존 BP 에셋을 로드한 실행 시험이 아니라 네이티브 계약 시험 코드이며 아직 실행하지 않았다.

### 2026-11-05 사용자 빌드 오류 후속

사용자가 실행한 빌드의 `C:/Users/kevin/AppData/Local/UnrealBuildTool/Log.txt`(11:02:01 수정)를 확인했다. UHT는 처리됐으나 `RainbowPuzzleMechanism.cpp(97,5): error C2181`로 전체 빌드는 실패했다. `CheckSetup`의 중괄호 없는 `if/else`에 `UE_LOG` 매크로를 직접 연결한 것이 원인이며, 양쪽 분기를 명시적인 `{ }` 블록으로 수정했다. 추가한 Rainbow 소스의 같은 패턴과 변경 공백을 확인했다. 요청에 따라 재빌드는 실행하지 않았으며 수정 후 빌드 성공·PIE 여부는 아직 미확인이다.

### 2026-11-05 main 업데이트 통합 검증

사용자 요청으로 `kyungmin`의 `f895718`에 원격 main `24592ad`(생성형 협동 맵, 협동 수명·신뢰성 처리, 재현 시험)를 병합했다. README의 양쪽 기록을 모두 유지했다. `PuzzleDeviceComponent.Interact` 충돌은 Rainbow 가상 권한 검사와 main의 `AProceduralCoopDevice.CanUse` 검사를 모두 통과해야 상태를 변경하도록 해결했다. main의 Hold 점유 권한 검사와 이번 마지막 조작자 기록/초기화도 유지했다. 들어온 시험 파일의 마지막 빈 줄 하나를 정리했다.

- 통합 트리에서 `node --test --test-timeout=30000 test/*.test.mjs`: **565/565 통과**, 실패·취소·생략 0, 종료 코드 0, 약 63.9초. localhost 모의 서버 권한을 허용한 실행이며 실제 외부 모델/게임 실행 시험이 아니다.
- `npm run test:interface`: **31/31 통과**. 전체 Node 묶음과 중복되는 별도 계약 검사다.
- `npm run test:cooperative:inputs`: 고정 입력 18개 파일(35개 JSON 사례 + 14개 합성 WAV 및 전사 자료) 무결성 검사 통과.
- 원본 임시 로그: `Saved/merge-main-20261105-node-tests.log`, SHA-256 `bd2c1eaa3d88644f4441ea85f08960d490c582e765608282150b81ce4b021305`. 숫자·조건·원본 식별자를 여기 선별 보존한다.
- Unreal 빌드·네이티브/PIE·실제 모델 및 새 엔진 JSON/trace 검증은 하지 않았다. 기존 사용자 요청에 따라 빌드는 사용자 진행이며, Node 통과를 물리 기믹 통합 성공으로 해석하지 않는다.

### 2026-11-06 에디터 작업 저장

- 현재 작업 브랜치 kyungmin, 작업 전 HEAD 1415109. 레버 7종을 Content/Kyungmin/BP/Rainbow로 이동한 변경, 같은 폴더의 기믹 BP 6종, LV_Test1016 맵 변경을 커밋 대상으로 확인했다. C++ 소스는 이번 작업 트리에서 변경되지 않았다.
- Content/Maps/_GENERATED/kevin/Box_9DBD5950.uasset은 LV_Test1016 저장 파일에서 참조를 확인했으므로 맵 의존 에셋으로 함께 보관한다. 이름에 _GENERATED가 있어도 임시 파일로 제외하지 않는다.
- 사용자 제작 방향: LV_Test1016에서 개별 기능부터 시험하고 빨강+주황+노랑 조합을 구성한다. 모든 스테이지의 마지막 문은 노란 P/AI 레버 두 개이며 주요 기믹도 한쪽만 전담하지 않게 설계한다. 이번 맵의 실제 완성·클리어 여부는 미검증이다.
- 별도로 수정된 Content/Platformer_8_Underworld/Maps/Demonstration.umap은 이번 기믹 작업과의 연관이 확인되지 않아 수정 상태를 보존하고 커밋에서 제외한다.
- npm run test:interface 31/31 통과. Unreal 빌드·PIE 및 새 JSON/trace 수집은 이번 커밋 작업에서 하지 않았다. 형제 학기 문서 폴더는 현재 경로에 없어 이 실행 안내에 기록한다.

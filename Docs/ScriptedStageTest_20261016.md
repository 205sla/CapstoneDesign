# 첫 문부터 갈색 레버 스테이지 출구까지: 순서 고정 시험

2026-10-16 사용자 선택: **정해진 순서로 AI를 움직여 기믹 연결부터 검증한다. 플레이어 전용 레버는 사람이 E로 조작한다.**

`PuzzleStageTestRunner` C++ Actor를 추가했다. 아래 설정 뒤 실행할 수 있도록 만든 상태이며, 이번 C++ 빌드·네이티브 시험·실제 맵 클리어는 아직 실행하지 않았다. 빌드는 사용자가 진행한다. 사용자 맵과 BP 바이너리는 수정하지 않았다.

이 실행기는 일반 코드로 작성한 통합 시험 도구다. 행동 AI가 순서를 추론하거나 학습한 결과가 아니다. 기존 대화 AI + 행동 AI 구조는 유지한다. 이번 시험에는 모델 서버가 필요 없다.

## 1. 전체 배치와 통과 순서

동일한 맵 안에 두 공간이 이어지는 구성이다. Open Level로 맵을 교체하는 시험은 지원하지 않는다.

```text
첫 번째 Volume
  AI 노란 레버 + 플레이어 노란 레버(E)
             ↓ 첫 문 열림
두 번째 Volume 입구 [시험 실행기 Actor의 원점]
  AI 갈색 ① → 다리 ①
             ↓ AI가 다리를 건너 이동
  플레이어 갈색 ②(E) → 다리 ②
             ↓
  AI 갈색 ③ → 다리 ③
             ↓
  AI 노란 레버 + 플레이어 노란 레버(E)
             ↓ 마지막 문 열림
  ExitZone: AI와 플레이어 모두 도착 → 완료
```

갈색 레버는 자신이 만드는 다리의 **앞쪽 바닥**에 둔다. 다음 레버는 그 다리를 건너야 갈 수 있는 바닥에 둔다. 두 번째 Volume은 입구부터 세 다리, 다섯 레버, 마지막 문 뒤 출구까지 모두 포함한다. Volume 경계는 바닥 표면만이 아니라 캐릭터의 원점 높이도 포함해야 한다.

## 2. 빌드 후 실행기 BP 생성

1. 에디터를 닫고 `CapstoneDesignEditor / Development / Win64`로 빌드한다. 새 UCLASS가 있으므로 이번에는 Live Coding만으로 갱신하지 않는다.
2. 에디터를 다시 연다. 콘텐츠 브라우저에서 우클릭 → **Blueprint Class → All Classes**.
3. `PuzzleStageTestRunner` 검색 → 선택 → 이름을 `BP_StageRouteTest`로 만든다.
4. BP를 열면 `SecondStageEntry` 루트와 `ExitZone` Box가 있다. 실행 순서는 부모 C++에 구현되어 있어 Event Graph에 이동 노드를 추가할 필요가 없다.
5. Compile → Save 하고 레벨에 하나 배치한다.
6. **배치한 Actor 전체의 위치를 두 번째 방 입구 바닥 위로 옮긴다.** 첫 문 뒤, 첫 갈색 레버로 가기 전이며 첫 번째 틈보다 앞쪽인 위치다. AI가 첫 문을 통과해 여기로 이동한다. 두 번째 Volume의 경계에서 최소 150cm 이상 안쪽, NavMesh가 생기는 바닥으로 잡는다.

레버 이동 대상은 지정한 레버 BP다. 레버마다 TargetPoint를 만들지 않는다. 실행기의 원점만 스테이지 진입을 위한 시험용 목적지다. 이 위치는 개발자가 지정하는 경로이며 AI의 미방문 공간 추론 결과로 해석하지 않는다.

## 3. 레버 태그와 Device

레벨에서 **각 레버 인스턴스**를 선택 → Details → Actor → Tags. Component Tags가 아니다. 같은 분류의 태그가 겹치지 않도록 기존 태그를 교체한다.

모든 레버에 `Observation.Kind.Lever`를 넣고 아래 색상·주체 태그를 각각 하나씩 넣는다. 레버의 `PuzzleDeviceComponent`는 정확히 하나, **Mode=Toggle**이어야 한다. 첫 실행은 모두 비활성으로 시작한다.

| 위치·역할 | 색상 태그 | 조작 주체 태그 |
|---|---|---|
| 첫 방 AI 노란 레버 | `Observation.Color.Yellow` | `Observation.Use.AI` |
| 첫 방 플레이어 노란 레버 | `Observation.Color.Yellow` | `Observation.Use.Player` |
| 두 번째 방 갈색 ① | `Observation.Color.Brown` | `Observation.Use.AI` |
| 두 번째 방 갈색 ② | `Observation.Color.Brown` | `Observation.Use.Player` |
| 두 번째 방 갈색 ③ | `Observation.Color.Brown` | `Observation.Use.AI` |
| 마지막 문 AI 노란 레버 | `Observation.Color.Yellow` | `Observation.Use.AI` |
| 마지막 문 플레이어 노란 레버 | `Observation.Color.Yellow` | `Observation.Use.Player` |

각 레버 원점은 해당 Volume 안에 있어야 한다. `AdditionalActors`에만 넣어서는 AI의 현재 관찰 범위가 되지 않는다. 레버를 `IgnoredActors`에 넣거나 `IgnoreCausalDiscovery` 태그를 붙이지 않는다.

## 4. 두 문과 다리 세 개 연결

첫 문이 이미 노란 레버 두 개로 열렸다면 그 연결을 그대로 사용한다. 두 번째 문은 그 문 BP의 인스턴스를 새로 배치하고 **마지막 노란 레버 둘**을 입력으로 지정한다. 첫 방 레버 참조를 복사한 상태로 남기지 않는다.

`PuzzleConditionComponent`를 쓰는 문이라면 레벨의 문 인스턴스 선택 → Condition 컴포넌트 선택 → Details에서:

- Mode=`All`
- Inputs 개수=2
- 첫 문 Inputs=[첫 AI 노란 레버, 첫 플레이어 노란 레버]
- 마지막 문 Inputs=[마지막 AI 노란 레버, 마지막 플레이어 노란 레버]

기존 문이 Level Blueprint의 상태 이벤트 바인딩으로 작동한다면 마지막 문에도 같은 연결을 만들되 참조를 마지막 문과 그 노란 레버 둘로 바꾼다. 문이 열릴 때 이동하는 메시 또는 비활성화한 충돌이 실제 통로를 비우는지 확인한다.

갈색 다리는 [BP_LabBridge 생성·메시·노드 설정](BrownLeverBridge_20261016.md)을 먼저 적용한다. 다리 세 인스턴스의 `Activation`을 선택해 입력을 각각 연결한다.

| 다리 인스턴스 | Activation.Inputs[0] | 권장 Latch Until Reset |
|---|---|---|
| Bridge_01 | 갈색 ① AI 레버 | true |
| Bridge_02 | 갈색 ② 플레이어 레버 | true |
| Bridge_03 | 갈색 ③ AI 레버 | true |

각 입력은 하나다. 세 레버를 모든 다리의 Inputs에 함께 넣지 않는다. 다리 양 끝을 바닥에 충분히 겹치고, AI 캡슐이 지날 폭을 확보한다. 레버 주변에는 대략 150cm 떨어져 설 수 있는 평평한 공간을 둔다.

시험 실행기의 AI 조작은 현재 Volume·AI/Both 태그·Toggle·거리·가림 검사를 통과한 뒤 `Device.Interact(Companion)`를 호출한다. **BP의 `TryInteract` 함수 자체를 호출하지 않는다.** 따라서 레버 애니메이션, 다리·문 연동은 공통 상태 이벤트에 연결한다.

```text
BP_LabLever의 Device 컴포넌트 선택
  → Details → Events → On State Changed의 +
  → On State Changed(Active)
      → 기존 레버 애니메이션/표시 갱신
```

Device 상태 변경으로 기존 Condition 이벤트도 실행된다. BP TryInteract에만 추가한 별도 잠금 규칙·연출이 있다면 이 실행기에 자동 반영되지는 않는다. 플레이어 E 입력은 기존 BP TryInteract를 계속 사용한다. 상태 이벤트 안에서 다시 Interact를 호출하면 토글이 되돌아가므로 연결하지 않는다.

## 5. 실행기에 레벨 참조 지정

**레벨에 배치한 `BP_StageRouteTest` 인스턴스**를 선택한다. 아래 참조는 BP Class Defaults가 아니라 레벨 인스턴스의 Details에서 지정한다. 검색어 `Test Route` 또는 개별 속성명을 사용한다.

| 속성 | 지정 대상 |
|---|---|
| Companion | 첫 방에 배치된 AI 캐릭터 Pawn |
| Player | 배치형이면 플레이어 Pawn. PlayerStart에서 생성된다면 비워 둠: 시작 시 PlayerController 0의 Pawn 사용 |
| First Volume | 첫 노란 레버 방의 PuzzleContextVolume |
| Second Volume | 갈색 레버 스테이지 전체의 PuzzleContextVolume |
| First AI Lever | 첫 방 AI 노란 레버 |
| First Player Lever | 첫 방 플레이어 노란 레버 |
| Brown AI1 | 갈색 ① AI 레버 |
| Brown Player | 갈색 ② 플레이어 레버 |
| Brown AI3 | 갈색 ③ AI 레버 |
| Final AI Lever | 마지막 문 AI 노란 레버 |
| Final Player Lever | 마지막 문 플레이어 노란 레버 |
| Auto Start | true |
| Movement Timeout Seconds | 우선 60 |

Unreal의 표시명에서 AI1이 `AI 1` 등으로 띄어 보일 수 있다. 내부 속성명은 `BrownAI1`, `BrownAI3`이다.

AI Pawn은 첫 번째 Volume 안에서 시작하고 AIController가 빙의되어 있어야 한다. Pawn의 Auto Possess AI는 `Placed in World or Spawned`, AI Controller Class는 프로젝트에서 사용하던 AIController로 설정한다. 두 Volume의 Automatic Observation은 true, Puzzle Id는 각각 `stage_01`, `stage_02`처럼 서로 다르게 둔다.

## 6. ExitZone을 마지막 문 뒤에 배치

1. 레벨의 `BP_StageRouteTest`를 선택한다.
2. Details의 컴포넌트 목록에서 **ExitZone만** 선택한다. 루트 Actor 전체를 옮기면 두 번째 방 입구 위치까지 바뀌므로 주의한다.
3. 컴포넌트의 상대 Location을 조절해 Box 중심을 마지막 문 뒤의 안전한 바닥 위로 옮긴다. Actor 회전 0, Scale 1이라면 `ExitZone 상대 위치 = 원하는 출구 월드 위치 - 실행기 Actor 월드 위치`다.
4. 중심 Z는 캐릭터 원점 높이에 맞추고 Box Extent는 예를 들어 X=200, Y=250, Z=200으로 둔다. Box는 반길이 설정이므로 실제 너비는 이 값의 2배다.
5. Box 중심이 두 번째 Volume 안에 있고 AI와 플레이어가 나란히 들어갈 만큼 넓은지 확인한다. 마지막 문 앞쪽까지 Box가 넘어오지 않게 한다.
6. AI는 Box 중심으로 이동한다. 플레이어는 옆에 들어서면 된다. 필요하면 출구 바닥에 색 재질을 줘 게임 중 목적지가 보이게 한다. 초록 Box는 에디터 배치용 표시다.

ExitZone의 NoCollision/Generate Overlap Events=false는 정상이다. 실행기는 두 Pawn의 원점이 Box 내부에 있는지를 직접 확인한다. BeginOverlap 노드를 연결할 필요가 없다.

## 7. NavMesh와 명령 충돌 정리

- NavMeshBoundsVolume이 두 방, 첫 문 통로, 세 다리, 마지막 문 뒤 출구를 모두 덮게 한다.
- Project Settings → Navigation Mesh → Runtime Generation=`Dynamic`. 현재 프로젝트 설정에도 적용돼 있다. 레벨의 RecastNavMesh 인스턴스가 별도 값으로 덮어쓰는지도 확인한다.
- 기존 T/Y/U 키 등의 AI MoveTo/즉시 조작 시험 실행 핀은 이번 시험에서 분리한다. 플레이어 E 입력은 유지한다.
- 같은 AI를 조작하는 Behavior Tree, 순찰 Tick, Live 조정기 브리지를 이번 시험 맵에서 함께 실행하지 않는다. `PuzzleLabAIBridge`가 동일 Companion을 참조하면 실행기가 시작을 거절한다. 시험 맵 복사본에서 해당 브리지를 제외하는 방법을 권장한다.
- 문 열림·다리 생성 후 완전한 경로가 확인될 때까지 실행기가 1초 간격으로 재시도한다. 부분 경로로 출발하지 않는다. 60초를 넘기면 실패 표시한다. 고정 Delay를 추가할 필요는 없다.
- 플레이어 레버 조작 대기에는 시간 제한을 두지 않는다. 이미 켜진 AI 레버를 다시 꺼 버리지 않는다. 재시험은 Play를 종료하고 다시 시작해 초기 상태부터 진행한다.

## 8. Play에서 사람이 할 일

1. Play. AI가 첫 방의 AI 노란 레버로 걸어가 조작하는지 본다.
2. 플레이어 노란 레버 앞에서 E를 한 번 눌러 켠다. 첫 문이 열리면 플레이어도 두 번째 방으로 이동한다.
3. AI가 첫 문을 통과해 **두 번째 Volume 안으로 실제 진입**하고, 플레이어도 들어올 때까지 기다리는지 본다.
4. 둘 다 들어오면 AI가 갈색 ①을 조작한다. 다리 ①이 생기고 AI는 갈색 ② 근처로 이동한다.
5. 플레이어가 다리 ①을 건너 갈색 ②를 E로 켠다. AI가 다리 ②를 건너 갈색 ③을 켠다.
6. 다리 ③이 생기면 AI가 마지막 AI 노란 레버를 켠다. 플레이어도 건너와 마지막 플레이어 노란 레버를 E로 켠다.
7. 마지막 문이 열리면 AI가 출구 Box 중심으로 이동한다. 플레이어도 출구 구역 안에 선다.
8. 화면/Output Log에 `두 캐릭터 출구 도착 — 스테이지 순서 고정 시험 완료`가 나오고 실행기의 Phase가 `Completed`인지 확인한다.

AI가 레버를 조작하고 문·다리가 반응하는 장면부터 양쪽 캐릭터 출구 도착까지 확인해야 이번 통합 시험 완료다. 메시 표시나 문 열림만으로 완료했다고 기록하지 않는다.

## 9. 수동 시작 또는 완료 UI 노드(선택)

Auto Start=true이면 추가 Level Blueprint 노드는 필요 없다. 입력으로 시작하고 싶으면 Auto Start=false로 바꾸고 다음만 연결한다. F8은 PIE 빙의 해제 키이므로 여기서는 사용하지 않는다.

```text
Level Blueprint
  배치한 BP_StageRouteTest 선택 → 우클릭 → Create a Reference to BP_StageRouteTest
  사용하지 않는 키 Pressed
    → Start Test (Target=그 실행기 참조)
       Return Value → Branch.Condition
       실행 출력 → Branch
          False → 실행기 Get Last Status → Print String
```

완료 UI가 필요하면 Auto Start=false로 둔 뒤 완료 이벤트를 먼저 바인딩하고 시작한다. 기존 BeginPlay가 있으면 Sequence의 새 Then 출력에 이어 붙인다.

```text
Event BeginPlay
  → Bind Event to On Finished (Target=실행기 참조)
      Event 핀에서 드래그 → Add Custom Event
          생성된 이벤트의 Detail → Print String.In String
          생성된 이벤트의 실행 출력 → Print String
          bCleared=true일 때만 클리어 UI를 띄워도 됨
  → Start Test (Target=실행기 참조)
      false이면 Get Last Status → Print String
```

`Start Test`의 설정 오류는 false로 반환되고 Last Status에 이유가 남는다. 실행 도중 완료·실패·Stop Test는 On Finished로 전달된다. Stop Test는 자신의 이동만 중단하고 레버·다리 상태는 초기화하지 않는다.

## 10. 막혔을 때

2026-10-16 첫 레버 이동 대기 후속: 기존 코드는 NavMesh 미생성, 목적지 투영 실패, 경로 없음/부분 경로, MoveTo 거절 시 시작 문구를 유지한 채 재시도했다. 이를 원인별 `이동 대기` 표시로 나누고 실제 요청 수락 시 `AI 이동 중`을 표시하도록 수정했다. 대기 시간 초과에는 마지막 원인을 남긴다. 최근 로그에 RecastNavMesh 없음 경고가 있었으나 PIE 종료 시점이므로 그 경고만으로 현재 실행의 실패 원인을 확정하지 않는다. 맵에서 NavMeshBoundsVolume이 AI 발밑과 레버 주변 바닥을 포함하는지, P로 녹색 경로가 이어지는지 먼저 확인한다. 설치 UE 헤더의 NavData 조회 API 확인·소스 공백 검사만 수행했으며 이번 수정 재빌드·실플레이는 미실행이다.

2026-10-16 배치 오류 안내 보완: 기존 `첫 Volume 안에 AI, 두 번째 Volume 안에 실행기 원점과 ExitZone 중심을 배치하세요` 문구는 참조 미지정/중복, 다른 World, Automatic Observation 꺼짐, 컴포넌트 누락, 실제 위치 범위 실패를 함께 표시했다. 현재는 각 설정 오류를 구분한다. 위치 범위 실패는 해당 지점·Volume 이름·월드 좌표·Box 로컬 좌표·Box Extent를 표시하며 여러 지점이 잘못됐으면 함께 표시한다. 이번 수정은 진단 표시 개선이며 사용자의 실제 배치 원인이 확정된 것은 아니다. 빌드·실플레이는 미실행이다.

위 문구를 본 경우 먼저 실행기 인스턴스의 First Volume/Second Volume이 서로 다른 올바른 방의 Actor인지, 두 Volume의 Automatic Observation이 체크돼 있는지 확인한다. 위치 판정은 **PuzzleBounds의 X/Y/Z 3축**을 사용한다. 위에서 봤을 때 안쪽이더라도 Z가 밖일 수 있다. 실행기 원점(SecondStageEntry)과 ExitZone은 서로 다른 지점이며, ExitZone만 옮겨도 실행기 원점은 따라 옮겨지지 않는다. 수정 버전으로 재빌드하면 Output Log의 `ScriptedStageTest` 검색으로 정확한 실패 조건을 볼 수 있다.

| 화면/상태 | 확인 |
|---|---|
| AI/플레이어 Pawn 지정 확인 | Companion이 AI Pawn인지, 플레이어 빙의가 끝났는지. 지연 생성 플레이어라면 Auto Start=false로 수동 시작 |
| 레버 7개 / 태그 확인 | 중복 참조·누락, Device Mode=Toggle, 각 Actor의 Kind/Color/Use 태그 |
| 목표 레버가 현재 관찰 Volume에 없음 | 캐릭터와 해당 레버 원점이 같은 Volume 안인지, 관찰 제외 설정이 있는지 |
| 첫 문 통과에서 이동 시간 초과 | 문 시각 효과 뒤에도 충돌이 통로를 막는지, 실행기 원점이 첫 갈색 틈 너머에 있는지 |
| 갈색 ②/③/마지막 노란 레버 이동 시간 초과 | 해당 다리 입력, 충돌, 높이·폭, 양쪽 바닥 접속, Dynamic NavMesh |
| 도착 후 거리/가림 실패 | 레버를 벽·큰 메시·바닥 속에 두지 않았는지. 접근 방향 150cm 주변에 설 공간을 확보 |
| 플레이어 조작했는데 대기 지속 | 그 레버가 다시 꺼진 상태인지, 실행기에 다른 인스턴스를 지정했는지, 현재 Volume의 관찰 범위 |
| 마지막 출구 대기 | Box가 문 뒤 바닥에 있는지, 높이가 두 Pawn 원점을 포함하는지, 플레이어가 Box 안에 있는지 |
| 다른 시스템 이동 / 소유 상태 변경 | 기존 키/Behavior Tree/조정기 이동이 동시에 실행되는지 |

## 기록과 검증 상태

2026-10-16 빌드 오류 후속: 04:19:26 시작 UnrealBuildTool 로그에서 `PuzzleStageTestRunner.cpp(62)`의 C2668을 확인했다. `GetUniqueID()`의 uint32 반환값이 `AddOnScreenDebugMessage`의 int32/uint64 두 오버로드 사이에서 모호하므로 `static_cast<uint64>`로 호출을 명확히 했다. 같은 로그에서 UHT 처리와 `PuzzleStageTestRunnerTests.cpp` 컴파일 단계는 완료됐지만 전체 빌드는 실패했다. 수정 후 재빌드·네이티브 시험·실플레이는 아직 미실행이다.

- 실행 소스: `Source/CapstoneDesign/PuzzleStageTestRunner.h/.cpp`.
- 현재 Volume 조회와 퇴장 후 기억은 기존 `PuzzleAgentMemoryComponent`를 사용한다. 없으면 AI Pawn에 자동으로 추가한다. 실행기 자체는 `IgnoreCausalDiscovery`로 제외해 시험 참조·순서를 관찰 데이터에 공개하지 않는다.
- 전역 기록에는 `scripted_stage_01`, `scripted_stage_02` 시작/완료 사건을 남긴다. 1단계 완료는 두 캐릭터의 두 번째 Volume 진입, 2단계 완료는 두 캐릭터의 ExitZone 도착이다. 연구용 전역 기록과 AI별 관찰 기록은 계속 구분된다.
- `[ScriptedStageTest]` Output Log, 실행기의 `Phase`/`LastStatus`, AI별 기억 파일로 진행 지점을 확인할 수 있다. 실제 성공 로그는 아직 생성하지 않았다.
- 설치된 UE 5.8 헤더에서 AI 이동 요청·완료 델리게이트·내비게이션 함수 시그니처를 확인했다. `git diff --check`와 새 소스 공백 검사를 수행했다.
- `Capstone.Puzzle.ScriptedStageTest` 네이티브 시험을 추가했다. 현재 공간 제한, AI/플레이어 권한, 반복 조작 방지, 사람 입력·진입 대기, 원격 조작 거절, 출구 양쪽 도착, 다른 이동 결과 무시, 중단·시간 초과·기록 중단을 검사하도록 작성했다. **시험 파일 컴파일 단계는 위 로그에서 확인했지만 전체 빌드 성공·시험 실행은 아직 확인하지 않았다.** 도착 상태를 모사하는 단위 시험이며 실제 경로/다리 생성 통과 검증을 대체하지 않는다.
- 기존 Node 시험 결과를 이번 C++ 실행기나 실제 맵 클리어의 성공 근거로 사용하지 않는다.
- 형제 학기 지식관리 폴더가 현재 PC에 없어 이번 결정·설정·검증 상태는 이 문서와 README에 기록했다. 외부 공유·백업·제출은 수행하지 않았다.

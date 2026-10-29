# 개입 기반 퍼즐 관계 JSON 추출

## 2026-10-16 컴파일 오류 후속 — 브리지 함수 이름 충돌

**후속 사용자 보고:** 수정 후 빌드 성공. 아래 미검증 표기는 수정 직후 기준이며, 현재 남은 검증은 네이티브 시험과 실제 BP·레벨 실행이다. 상세 설정 안내는 [Blueprint 연결 순서](LevelObservationBlueprintSteps.md)에 반영했다.

사용자가 `PuzzleLabAI::Field/Parse/Json/Point/ValidId/Action` 호출 모호성, 문자열 연산 오류, 빌드 종료 코드 6을 보고했다. 생성된 `Intermediate/Build/Win64/x64/UnrealEditor/Development/CapstoneDesign/Module.CapstoneDesign.cpp`에서 `CoordinatorPuzzleBridge.cpp`와 `PuzzleLabAIBridge.cpp`가 같은 번역 단위로 포함됨을 직접 확인했다. 두 파일의 전역 `using namespace`로 동일 이름의 보조 함수가 함께 검색되는 충돌이 있었다.

두 브리지의 전역 using 지시문을 제거하고 외부 보조 함수 호출과 상수 참조를 각각 `CoordinatorPuzzle::`, `PuzzleLabAI::`로 명시했다. 생성 파일이나 빌드 설정은 수정하지 않았다. 소스 정적 검사와 `git diff --check`만 수행했으며, 사용자가 빌드를 담당하므로 **수정 후 C++ 빌드·실행은 미검증**이다. 문자열 연산 오류가 모두 이 충돌의 연쇄 오류인지는 재빌드에서 확인해야 한다. 이 PC에 형제 학기 문서 폴더가 없어 후속 기록은 이 구현 문서에 보관한다.

## 2026-10-16 레벨 관찰 계약 확장

[레벨 구성·태그·BP 연결·검증 안내](LevelObservationSetup.md). 색상/조작 주체의 제한된 Actor 태그, 객체 크기·충돌·컴포넌트 상태, 선택한 지점의 Nav 경로 조회, 행동 수락/거절과 실제 스테이지 통지, 기록 재생 검사기를 추가했다. 기존 schema_version=2에 observation_extensions_version=1을 더한다. **C++ 빌드·실플레이는 미검증이며 AI 전달과 권한 강제는 별도 작업이다.** Python 검사기 13개 시험 통과, 변경 전 로그 26개에서 정상 20개·미종료 1개·기존 관찰 대상 오류 5개를 구분했다.

**2026-10-16 회의 후속 설계안:** [레버 기반 협력 퍼즐 회의 기록과 설계 제안](LeverPuzzleDesign_20261016.md). 노란 레버 두 개의 협력 개방을 먼저 경험하고, 다음 스테이지에서 갈색 레버의 길 생성과 조합하는 사용자 진행안을 기록했다. 색상별 기믹 기억·권한 확인·AI의 순서 제안과 현재 구현의 차이를 구분한다. 다른 기믹과 시간 조건 등은 기획 중이며 구현 계약을 변경한 것은 아니다.

**2026-10-15 실제 Live 후속 완료:** 사용자 전송 승인 후 최종 발판 회차 **13/13**, 음성 대기·레버·버튼/비행동 대조군 **8/8** 통과. 실제 위임 없는 세 요청도 같은 Qwen admission→selection으로 한 번씩 복구했다. 발판 중복 후보·좌우 대상 연결·대화 이력 초과를 추가 수정했고 Node **221/221**, Unreal **5/5**, Editor 재빌드를 통과했다. [실패 포함 결과·범위](../LiveDemo/docs/coordinator/PUZZLE_LAB_VOICE_RETEST_20261015.md). 사람 장치와 자유 발화 품질, 설명의 인과 추정은 후속이다. 최신 맵을 다시 열고 Unreal·Node·음성을 재시작한다. 커밋·푸시 없음.

## 2026-10-15 — Lab 오류 수정 후속

동적 이동망·발판 관측 구역·발판 이탈 연결과 음성 누락 복구를 수정했다. 반복 시험에서 드러난 발판 후보 중복은 점유를 확인하는 `occupy_plate` 하나로 정리했다. 발판으로 이동만 요청해도 물리 접촉이 생기므로 이 후보를 사용한다. 일반 장치와 플레이어 접근에는 `move_to`가 유지된다. Qwen에는 현재 요청·관측과 후보를 전달하되 중복 후보/전송용 식별자를 빼고 과거 대화 6항목·2,000자, 과거 결과 4개까지 전달하며 생략 여부를 명시한다. 전체 실행 검증과 원본 이력은 조정기에 유지한다. [수정·최신 검증](../LiveDemo/docs/coordinator/PUZZLE_LAB_FIX_20261015.md)을 따른다. 아래는 각 작성 시점의 기록이다.

## 2026-10-15 — 실제 Puzzle Lab·Qwen·Live 시험: 부분 동작

원본 Lab 맵에서 로컬 대기·레버 및 음성 이동·레버 성공을 확인했다. 버튼은 문을 연 뒤에도 NavMesh 경로가 끊기고, 발판은 관측 범위에서 누락돼 잘못된 레버 이동이 선택됐다. 실제 음성에는 전사 후 위임이 빠지는 회차도 있었다. 합성 음성·NullRHI 시험이며 사람 마이크·게임 음성 재생·외형은 미검증이다. 제품 코드와 에셋은 이번에 수정하지 않았다. [회차별 결과·원인·시험 판정 정정](../LiveDemo/docs/coordinator/PUZZLE_LAB_TEST_20261015.md)을 참고한다. 아래 5개 C++ 자동 시험 통과와 실제 맵 전체 성공은 구분한다.

## 2026-10-15 — 현재 작업 PC의 main 수신·병합 후 검증

main `cdc1b15`를 기존 음성 조정기의 미커밋 작업과 함께 반영했다. 행동 모델의 기존 admission/selection 구분, 음성 복구 시 과거 대화 제외, 정정·취소 처리를 유지하면서 Puzzle Lab의 후보·응답 예시와 `interact`/`occupy_plate` 완료 검사를 합쳤다. 아래의 빌드 미실행 표기는 원격 코드 작성 당시 기록이다.

첫 Editor 빌드에서는 두 브리지의 전역 `using namespace` 때문에 통합 컴파일 시 `Field`·`Json` 등 같은 이름의 함수가 모호해지는 오류가 발생했다. `PuzzleLabAIBridge.cpp`의 전역 using 지시문을 제거하고 보조 함수·상수를 `PuzzleLabAI::`로 명시했다. 게임 규칙과 실행 동작은 바꾸지 않았다.

현재 PC의 UE **5.8.3 / CL 58210709**에서 Editor Win64 Development 재빌드 성공, Node **212/212**, `Capstone.CausalDiscovery` C++ 자동 시험 **5/5**를 확인했다. Node는 로컬 대역을 포함한 자동 시험이며, C++ 시험은 별도 테스트 월드의 관찰·시간 장치·Volume·Lab 계약 검증이다. 실제 Lab Blueprint/맵 플레이, Live·Qwen·음성·NPC 전체 연결과 Game 대상 빌드는 이번 범위에서 실행하지 않았다. [병합·수정·검증 근거](../../게임캡스톤디자인/진행기록/20261015_main변경수신/02_PuzzleLab추가수신.md)를 따르며 새 작업 커밋·푸시는 수행하지 않았다.

## 2026-10-15 — Puzzle Lab 전용 AI 연결 (코드 작성, Unreal 빌드·실플레이 미검증)

**동일 날짜 빌드 오류 후속:** 사용자 빌드의 UnrealBuildTool `Log.txt`(00:59:58)에서 `PuzzleLabAIBridge.cpp` 기존 214/237행의 C2672 두 건을 확인했다. 설치 UE 5.8의 JSON Values 키는 `TSharedString<TCHAR>`이므로 `GetKeys(TArray<FString>)`와 호환되지 않았다. 두 위치를 키 순회 → `FString` 명시적 복사 → 정렬로 수정했다. 설치 엔진 `SharedString.h`의 `operator*()`가 반환하는 `const TCHAR*`를 사용한다. 헤더/API 대조 및 공백 검사는 수행했지만, 사용자가 빌드를 담당한다는 지시에 따라 수정 후 재빌드·실행은 하지 않았다. 앞선 Node 테스트 통과는 C++ 빌드 성공을 뜻하지 않는다.

사용자 요청: 기존 음성·행동 코드를 참고하되 새 스크립트로 AI 연결을 만들기. `PuzzleLabAIBridge.h/.cpp`에 별도 Actor/컴포넌트를 추가했다. 기존 `CoordinatorPuzzleBridge`의 LV_Kyungmin 경로와 사용자 BP/레벨 에셋은 수정하지 않았다. 공유 프로토콜에는 새 행동 두 개와 완료 근거만 추가했으며 기존 `hold_plate`의 통과 완료 의미는 유지한다.

### 연결 범위

- `APuzzleLabAIBridge`: 레벨에 하나 배치하고 Companion에 기존 AI Pawn을 지정한다. 기존 GPTLivePrintBridge/Voice 패널·서버 연결을 상속한다. 이 맵은 Play 시 패널을 표시하며 기존 맵의 I 키 자동 생성은 사용하지 않는다.
- `UPuzzleLabAIComponent`: 자동 Volume의 **현재 유효 샘플**을 읽어 조정기 observation으로 변환한다. 최신 entity ID로만 Actor를 해석한다. 옛 `two_plate_door`, `ai_plate`, TriggerBox 이름이나 InitialGameState의 수동 관계를 가져오지 않는다.
- 기존 `UNPCCommandComponent`의 명령 가로채기와 `StartCoordinatedMove/CancelCoordinatedMove`를 재사용한다. 기존 NPC의 `ULLMActionComponent` 주소/모델 설정을 hello로 전달한다. 별도 모델 서버나 세 번째 AI를 만들지 않는다.
- 장치에 CommandTarget을 수동 부착하지 않는다. 이동 때만 임시 이동 정보 객체를 만들며 장치 BP/Actor의 컴포넌트 목록에 추가하거나 저장하지 않는다. **실행 가능한 장치는 현재 PuzzleDeviceComponent 기반 장치와 플레이어 접근뿐이다.** 다른 게임도 Volume만으로 수집할 수 있다는 목표와, 다른 게임의 임의 상호작용까지 자동 실행한다는 주장은 다르다. 새로운 게임의 실행 API는 별도 어댑터가 필요하다.

| 행동 | 실행과 완료 의미 |
|---|---|
| `move_to` | 장치 접근 지점 또는 플레이어 근처로 이동. 버튼/레버 API는 호출하지 않지만 발판으로 걸어가면 물리 접촉으로 작동할 수 있다. |
| `occupy_plate` | 발판 원점 부근 이동 후 **해당 AI의 실제 점유와 Actor 겹침**을 확인해야 완료. SetOccupant를 직접 호출해 점유를 만들지 않는다. `plate_held=true`는 완료 시점의 점유이며 문 열림/플레이어 통과/영구 유지 증거는 아니다. 이후 새 이동 전까지 그 위치에 남는다. |
| `interact` | 장치 120cm 앞 접근 지점을 탐색하고, 최종 수평 거리 220cm/높이 차 180cm/Visibility 차폐 검사를 통과하면 `Interact(AI Pawn)`을 정확히 한 번 호출. `interaction_applied=true`는 호출 수락이며 다른 문의 변화나 레벨 완료 증거가 아니다. |
| `wait` | 현재 위치에서 1초 대기. 다른 이동이 개입하면 실패. |

완전한 NavMesh 경로를 요구하고 부분 경로는 거절한다. 대상 소멸/범위 이탈/이동, 접근 중 장치 상태 변경, 타 실행 개입, 연결 단절·60초 이동 제한은 실패로 처리한다. 이동 취소는 이 연결부의 요청 ID만 취소하며 이미 누른 버튼·레버나 물리적 발판 점유를 되돌리지 않는다. 대상/인수/guard를 실행 직전에 다시 검사한다. Node와 Unreal 양쪽에서 단순 도착만으로 interact/occupy_plate를 완료 처리하지 않는다.

AI 입력은 장치·Condition 보유 Actor·Pawn·프로젝트 클래스 Actor 중 공개된 객체로 축약한다. 숨김 Actor와 일반 장식용 엔진 geometry는 행동 입력에서 제외하지만 원본 관찰 JSON에는 기존 정책대로 남는다. 상태는 지원 속성 최대 24개 및 누락 개수, 현재 device_active 등이다. 객체 60개/후보 100개/전송 크기 상한을 넘으면 조용히 대상을 잘라 실행하지 않고 오류로 중지한다. `visible`은 Volume 공개 범위이며 카메라 인식 성과가 아니다. Inputs/Mode/PulseSeconds/TargetDoor를 정답 관계로 전달하지 않는다. 편집자가 붙인 라벨 자체에 정답을 적으면 이름으로 누설될 수 있으므로 중립적인 이름을 쓴다.

### 에디터에서 할 일

1. 작업 저장 후 에디터를 닫고 사용자가 **Development Editor / Win64 / CapstoneDesignEditor 전체 빌드**한다. 새 UCLASS가 있으므로 Live Coding만으로 반영하지 않는다. 아래 네이티브 테스트도 빌드 후 실행할 수 있다.
2. `LV_PuzzleLab`을 연다. 기존 `BP_AICharacter` 인스턴스를 시작 위치에 배치한다. 이 Pawn에 **NPCCommandComponent**, AIController, CharacterMovement가 있는지 확인한다. NPCCommandComponent가 없다면 AI BP에만 Add Component로 추가한다. `Auto Possess AI = Placed in World or Spawned` 확인. 다른 BP/BehaviorTree가 동시에 MoveTo를 실행하는 상태로 시험하지 않는다.
3. **C++ Classes → CapstoneDesign → PuzzleLabAIBridge**를 레벨에 하나 배치한다. Details의 **Puzzle Lab | AI → Companion**에서 위 AI 인스턴스를 선택한다. 기존 CoordinatorPuzzleBridge/GPTLivePrintBridge를 이 맵에 중복 배치하지 않는다.
4. 기존 PuzzleContextVolume의 **Automatic Observation=true**를 확인하고 AI/플레이어와 시험 장치·문 원점을 포함한다. 장치마다 Zone/EntityId/관찰 알림 노드를 새로 연결하지 않는다.
5. **NavMeshBoundsVolume**이 시작점에서 모든 장치까지 덮도록 한다. P로 녹색 이동 영역을 확인한다. 발판 중앙과 버튼/레버 앞쪽에도 이동 가능한 공간이 있어야 한다. 장치 메시가 중앙을 NavMesh에서 막으면 점유에 실패할 수 있으므로 메시의 Can Ever Affect Navigation/충돌과 Capsule·Trigger 크기를 점검한다. 기존 게임에 필요한 충돌을 일괄 끄지 않는다.
6. 발판의 Begin/End Overlap이 플레이어 전용 Cast가 아니라 **Character + 그 Character의 CapsuleComponent** 기준으로 `SetOccupant`를 호출하는지 확인한다. 그래야 AI도 점유한다. 레버 Toggle/버튼 TimedPulse 및 문 Condition 연결은 기존 게임 로직 그대로 사용한다.
7. 서로 구분할 중립적 라벨(예: `Lever_01`, `Button_01`, `Plate_Left`, `Plate_Right`)을 Outliner에서 지정한다. PIE에서는 라벨이 제공되지만 패키지에서는 Actor 이름으로 달라질 수 있다. 이름만으로 AND/OR/지연 규칙을 알려주지 않는다.

### 이 PC의 서버 준비와 첫 시험

2026-10-15 확인: `LiveDemo/node_modules/ws`와 기본 `C:/Program Files/nodejs/node.exe`가 없다. Codex 도구용 Node는 있지만 Unreal 자동 시작의 기본 경로가 아니다. **코드 작성만으로 현재 PC가 즉시 실행 준비된 것은 아니다.** 의존성을 임의 설치하거나 모델/음성/Unreal을 실행하지 않았다.

1. Node.js 22.17 이상을 설치한 후 `LiveDemo` 폴더에서 `npm ci`로 기존 lockfile의 의존성을 준비한다. 다른 Node 설치를 사용할 경우 배치한 Bridge의 GPTLiveVoice 컴포넌트 `Node Executable`에 실제 node.exe 경로를 지정한다. 임의 모델 URL/키는 추가하지 않았다.
2. 기존 [로컬 AI 설정](../LiveDemo/NATIVE.md)에 따라 행동 모델을 로드하고 로컬 API를 켠다. 실제 서버의 모델 ID와 NPC의 LLMActionComponent 또는 `ACTION_MODEL_ID`를 맞춘다. 수동 서버는 `COORDINATOR_MODE=unreal`, 모델 자동 발견은 `ACTION_MODEL_PROTOCOL=auto`를 사용한다. 다른 모드로 실행 중인 서버를 재사용하지 않는다. 과거 맵의 `COORD_INITIAL_SCENE_PATH/SHA256/PUZZLE_IDS`를 별도 환경 설정으로 지정했다면 Lab 시험에서는 사용하지 않는다.
3. Play 후 자동 패널이 뜨면 연결 상태를 확인한다. **먼저 Tab 텍스트 명령**으로 `Lever_01과 한 번 상호작용해`, `Plate_Left를 밟아줘`처럼 한 단계씩 시험한다. 발판에서 나오게 할 때는 플레이어가 관찰 Volume 안에서 발판 밖에 선 뒤 `내 옆으로 와`를 요청한다. 정지 명령은 발판에서 내려오라는 뜻이 아니다.
4. 텍스트 동작을 확인한 뒤 패널의 기존 음성 연결을 사용한다. 키는 가려진 입력칸에만 입력하고 **게임 요청 확정**으로 실행을 확정한다. 키·대화 음성은 코드나 Git에 넣지 않는다.
5. 두 발판 시험은 AI가 한쪽 발판에 진입한 다음 플레이어가 다른 발판을 밟는다. 최종 버튼+레버는 우선 플레이어가 레버를 조작하고 AI에게 버튼 1회 상호작용을 시킨다. 정확한 제한 시간 내 자율 계획이나 자동 연속 실행은 이번 구현이 아니다.
6. `Saved/AI/Sessions/<GUID>/CurrentState.json`, `Observations.jsonl`에서 AI instigator의 action과 상태 변화 기록을 확인한다. 매 Play 새 세션이며 과거 파일을 삭제할 필요 없다. 이동 자체는 별도 인과 action을 꾸며 기록하지 않으며 실제 장치 상호작용은 기존 Device 통지가 기록한다.

**아직 안 한 것:** 전체 Observations.jsonl/과거 CausalGraph를 모델 기억에 자동 적재, 세션 간 지식 통합, AND/OR/시간 규칙 자동 판별, 연속 자율 실험·복합 레벨 자동 클리어. 현재 모델 입력은 최신 관측·기존 대화/최근 실행 결과이며, 관찰 파일 전체의 자동 누적 학습이 아니다. 기존 발판 정답을 단정하는 모델 프롬프트는 Lab에서 적용하지 않도록 분기했다.

### 검증 및 기록

- Node.js v24.19.0에서 `puzzle-lab-actions.test.mjs`, `coordinator-sjy.test.mjs`, `coordinator.test.mjs` **40개 통과**. 모의 fetch/loopback HTTP 및 메모리 게임 시험이며 실제 모델·Unreal 검증이 아니다. 새 행동의 정확한 후보/인수 검사, 상태 변경 거부, 프롬프트의 과거 정답 제거, 점유/상호작용 완료 근거 및 생성 Schema 일치 검증을 포함한다.
- `coordinator-integration.test.mjs`는 `ws` 미설치로 로드 실패했다. 전체 Node 테스트/소켓 통합 통과라고 주장하지 않는다. 기존 생성 스크립트로 JSON Schema를 갱신한다.
- `Capstone.CausalDiscovery.PuzzleLabAIContract` 네이티브 시험을 작성했으나 **미빌드·미실행**이다. 소켓/모델/게임 BeginPlay 없이 격리 월드에서 후보/guard/관측 조회를 검사하도록 작성했다. 실제 이동·Trigger·음성은 빌드 후 사용자 맵에서 검증해야 한다.
- 코드·문서 경로의 `git diff --check` 통과. 기존 Content 변경은 사용자 작업으로 보존했다. 형제 학기 문서 폴더가 이 PC에 없어 이 구현 문서에 기록한다. 커밋/push/외부 백업은 수행하지 않았다.

## 2026-10-14 후속 — Volume만 배치하는 자동 관찰 (코드 작성, 빌드·실행 미검증)

**현재 작업 기준은 이 항목이다. 아래의 장치 컴포넌트 연결 가이드는 선택적인 실험 장치 제작법이며, JSON 추출의 필수 설정이 아니다.** 사용자 요구는 기존 게임 BP를 그대로 사용하고 관찰 영역만 배치하여 경험을 JSON으로 누적하는 것이다. 장치의 의미·인과 규칙을 자동 확정하거나 대화/행동 AI를 새로 구현하는 요청은 아니다.

### 코드 변경

- PuzzleContextVolume의 `Automatic Observation` 기본값=true. BeginPlay 다음 틱에 월드 관찰기를 한 번 시작한다. Recorder Actor, Level BP 호출, 장치별 BeginIntervention/RecordAction 노드는 필요하지 않다. false는 기존 수동 선택/통제 실험용이며 별도 Recorder 또는 API로 시작한다.
- 자동 Volume에서는 Context/Device/Condition, AutoIncludeClasses/AdditionalActors를 필수로 요구하지 않는다. Actor 원점이 영역 안에 있고, 프로젝트 클래스/프로젝트 컴포넌트 또는 관측할 PrimitiveComponent가 있으면 수집한다. 따라서 정적 바닥·벽도 최초 상태에 포함될 수 있다. 이는 의미 기반 퍼즐 자동 인식이 아니라 구조 기반 수집이다. 카메라·Controller·AInfo 관리 객체·EditorOnly·관찰 Volume·IgnoreCausalDiscovery는 제외한다. 제외 개수/이유는 `excluded_in_scope_counts`에 기록한다. IgnoredActors는 해당 Volume에서만 제외한다.
- 자동 Volume의 PuzzleId가 None/DefaultPuzzle이면 경로 기반 구역 ID를 자동 생성한다. 명시한 ID는 존중하지만 중복이면 오류다. BP의 오래된 PuzzleId/복제된 EntityId는 자동 수집을 막지 않는다. 객체 ID는 PIE 접두사를 제거한 Actor 경로의 UTF-8 해시로 만들며 구역 이동/겹침과 무관하다. 이름 변경·재생성·레벨 변경까지 영구 동일성을 보장하지 않는다. 자동 ID의 `stable_id=false`는 이 한계를 뜻한다.
- 자동 Volume이 겹쳐도 객체는 한 번 수집하고 `scope_ids`에 모든 소속을 기록한다. `puzzle_id`는 정렬된 첫 소속의 호환용 대표값이지 인과적 소속이 아니다. 자동/수동 Volume에 동시에 포함되면 자동 경로를 우선한다. 모든 영역을 떠나면 최신 관측 집합에서 제거되며, 이 사실이 객체 파괴를 뜻하지는 않는다.
- 자동 속성 필터는 프로젝트 descriptor와 프로젝트 플러그인의 모듈/콘텐츠 경로를 사용한다. `/Script/CapstoneDesign` 하드코딩은 기존 수동 경로에만 남긴다. 프로젝트/BP의 BlueprintVisible bool·숫자·enum을 읽고 문자열·이름·참조·배열·구조체는 자동 덤프하지 않는다. 엔진 기본 속성 전체를 읽지 않고 위치/회전/가시성/충돌은 명시적으로 수집한다. Pawn은 이동·가시성·충돌만 수집하고 커스텀 내부 변수는 제외한다. 일반 문자열이나 타깃 참조를 수집하지 않는 것은 정보 과수집과 정답 배선 유출을 줄이기 위한 제한이다.
- `CurrentState.json` / `Observations.jsonl` 계약은 **schema_version=2**. 초기 전체 객체, 이후 상태 차이와 생성/제거, 소속·속성 집합 변경 시 `updated_entities` 전체 upsert, 각 delta의 layout을 제공한다. 재구성은 removed_entity_keys 제거 → added_entities 삽입 → changes 적용 → updated_entities 전체 교체 순서이며, layout은 해당 delta 값으로 교체한다. 기존 root InitialGameState/InterventionLog/CausalGraph 형식·소비 경로는 이번 변경에서 교체하지 않는다.
- 행동 알림 없는 변화는 `state_delta`이고 attribution은 미지정이다. action 이벤트를 추측해서 만들지 않는다. 기존 알림 API는 선택적으로 유지한다. 자동 수집에서도 기존 BP가 알림을 호출하면 action이 추가로 존재할 수 있다. 역할/가능한 행동의 기존 메타데이터가 없으면 unknown/빈 배열이며 BP 함수 이름을 보고 임의 실행하지 않는다.

### 사용자 에디터 작업 — 가장 작은 시험부터

1. 에디터를 닫은 상태에서 **CapstoneDesignEditor / Development Editor / Win64 전체 빌드**를 수행한다. 새 코드와 Projects 모듈 의존성이 있으므로 Live Coding만으로 반영하지 않는다. assistant는 사용자 요청에 따라 빌드·Unreal 실행을 하지 않았다.
2. 빌드 성공 후 `LV_PuzzleLab` 또는 기존 시험 맵의 복사본을 연다. 기존 게임 동작이 있는 발판/문을 먼저 사용한다. 새 Device/Condition 컴포넌트로 교체할 필요가 없다.
3. PuzzleContextVolume 한 개를 배치하고 장치와 문의 Actor 원점까지 Bounds 안에 넣는다. Details의 **Automatic Observation=true** 확인. PuzzleId는 기본값 유지, AutoIncludeClasses/AdditionalActors/Relations/DeclaredNextPuzzleIds는 비워도 된다. 기존 맵에 들어 있던 수동 설정을 원본에서 일괄 삭제하지 않는다.
4. PuzzleObservationRecorder나 CausalExperimentRunner는 추가하지 않는다. BP에 zone/EntityId/Context를 추가하거나 BeginIntervention/RecordAction/SampleNow를 연결할 필요도 없다. 이미 있는 Recorder는 중복 세션을 만들지 않지만, 최소 배치 검증에는 새로 넣지 않는다.
5. Play 후 초기 샘플이 만들어질 시간을 두고 발판 밟기/내려오기, 문 열림/닫힘을 시험한다. **게임 자체가 닫히도록 구현되지 않았다면 관찰기가 문을 닫아주지는 않는다.** 기존 래치 문에서 닫힘 변화가 없는 것은 수집 오류와 구분한다.
6. Output Log의 `Puzzle observation session:` 뒤 경로를 연다. `Saved/AI/Sessions/<GUID>/CurrentState.json`의 sample_valid=true, io_error/validation_error 비어 있음, 객체 name과 상태를 확인한다. `Observations.jsonl`의 state_delta에 변화가 있는지 본다. 행동 알림이 없는 BP라면 action이 없어도 정상이다. root의 예전 세 JSON만 확인해서 자동 관찰 실패로 판단하지 않는다.
7. 새 실행은 새 세션 디렉터리다. 기존 Saved/AI를 지우지 않아도 된다. 보고용으로 사용할 때 필요한 결과를 별도 근거 디렉터리에 선별 보존한다.

### 검증 구분과 한계

- 이번 변경은 **코드 작성 및 정적 검토만 수행**했다. 아래 앞선 3개 테스트/빌드 성공은 이 후속 자동 수집 변경 전 결과이며 이번 변경의 성공 근거가 아니다.
- `Capstone.CausalDiscovery.VolumeOnly` 테스트를 추가했다. 기본 Volume 두 개, 관찰 컴포넌트 없는 엔진 Actor, 자동 시작/구역 ID/겹침/이동/재진입/주기적 상태 변화/컴포넌트 추가·제거/제외/지연 생성 Volume/한글 객체 ID/알림 없는 action 미생성을 검사하도록 작성했다. 기존 TemporalDevices는 명시적 수동 모드로 유지했다. **테스트는 미실행**이며 사용자 빌드 후 `Automation RunTests Capstone.CausalDiscovery`로 회귀 시험할 수 있다.
- 엄격한 합격 기준은 **관찰 컴포넌트와 관찰 알림 노드가 없는 실제 BP 장치에서도 동일 관찰 코드가 동작하는지**다. 기존 Context가 있는 맵만으로는 이 기준을 증명하지 못한다. 다른 프로젝트의 C++ 모듈/패키지에서도 실제 검증은 아직 없다.
- 기본 0.1초 주기 사이에 발생 후 원복되는 변화, UPROPERTY로 노출되지 않는 내부값, 지원하지 않는 자료형, 재질 내부 값 등은 누락될 수 있다. 최초 BeginPlay 직후보다 앞선 행동도 복원하지 않는다. 주기적 기록 시각은 샘플 시각이지 정확한 원인 발생 시각이 아니다.
- 매 샘플 월드 Actor/범위/지원 속성을 확인한다. 대형 레벨의 성능·로그 용량은 아직 측정하지 않았다. 먼저 퍼즐 단위 Volume으로 시험한다. 기록 자동화가 인과 확정·AI 누적 학습·음성 협동 클리어까지 구현됐다는 뜻은 아니다.
- README와 BP/맵 에셋은 수정하지 않았다. 사용자 신규 LV_PuzzleLab과 기존 미커밋 변경을 보존했다. 형제 학기 지식관리 폴더가 이 PC에 없어 이 문서에 기록한다. 커밋/push/외부 제출은 하지 않았다.

## 2026-10-14 — 단일 레벨·시간 변화 관찰: 구현 및 에디터 연결

아래는 새 C++ 경로의 사용 계약이다. 실제 사용자 BP/맵 연결은 사용자가 에디터에서 수행한다. 빌드/자동화 검증 결과는 별도 결과 항목을 확인한다. AI 대화·추론·행동 정책은 구현 범위가 아니다. README에는 이 내용을 추가하지 않는다.

### 변경과 출력 계약

- 기존 `InitialGameState.json` 형식과 소비 경로는 그대로다. 기존 `InterventionLog.json`/`CausalGraph.json`은 v2이며 루트 파일 덮어쓰기 동작을 유지한다. 이제 해당 두 파일은 추가로 `Saved/AI/LegacySessions/<GUID>/`에도 실행 단위로 보존한다. 이 폴더는 초기 JSON 세트가 아니라 기존 관찰 두 파일의 보존본이다.
- 관찰 대상으로 PuzzleContextComponent가 있는 객체, Volume.AutoIncludeClasses에 해당하는 객체, Volume.AdditionalActors 객체만 선택한다. IgnoreCausalDiscovery/IgnoredActors 및 기존 Pawn/Controller 제외가 우선한다. 클래스 추가는 관찰 범위 설정이지 관계 정답 지정이 아니다. 프로젝트/BP의 BlueprintVisible 스칼라만 읽고 엔진 상속 네트워크·렌더 설정 등은 제외한다. 프로젝트 컴포넌트의 상태도 읽는다. 충돌/가시성/위치는 물리적 근거로 유지한다. 메타데이터 없는 장치까지 완전 자동 발견하는 구현은 아니다.
- 레벨에 `PuzzleObservationRecorder` 한 개를 배치하면 BeginPlay 다음 틱부터 모든 퍼즐 구역을 관찰한다. `Sample Interval` 기본 0.1초. `Saved/AI/Sessions/<GUID>/CurrentState.json`은 최신 상태, `Observations.jsonl`은 덮어쓰지 않고 추가하는 시간순 이벤트다. JSONL은 **한 줄마다 독립된 JSON 객체**이며 전체를 하나의 JSON 객체로 파싱하지 않는다. Stop→Play마다 새 폴더를 만든다. 아직 세션 간 지식을 자동 병합/학습하지 않는다.
- 최신 상태: level_id/session_id/state_revision, 구역별 layout, entities(퍼즐ID+객체ID의 충돌 없는 조합 키), 가능한 행동, 관측 상태, sample_valid/오류/관측 범위. available_actions와 role은 작성된 메타데이터/공통 장치 API이며 학습 결과가 아니다. state 값은 기존 방식과 호환되는 문자열로 제공한다(Boolean은 대소문자 무시 파싱). 현재 위치는 5cm 등 기존 변화 임계값 기준의 보고 값이다.
- 관찰 이력: session_started, action, state_delta, checkpoint, validation_error, session_ended. 첫 state_delta에 전체 선택 객체를 넣고 이후에는 속성 변화/객체 추가·제거만 기록한다. state_revision으로 action의 시작 상태를 역추적한다. 마지막 상태를 재구성하려면 첫 이벤트부터 순서대로 적용한다. action과 이후 변화의 시간적 근접성을 **인과 확정으로 표시하지 않는다**. 여러 행동이 겹쳐도 모두 기록하며, 자동 분석에서 원인을 단일 행동으로 임의 배정하지 않는다.
- 1초 간격 checkpoint는 무변화 구간 확인용이다. 무행동 대조 실험이나 지속 효과가 영원히 유지된다는 증명은 아니다. 비동기 변화는 0.1초 샘플 사이에 발생했다가 원복되면 놓칠 수 있다. 공통 장치의 동기 변화는 동작 직후 SampleNow로 추가 기록한다. 타이머 이벤트는 관련 action ID와 origin=timer로 실행기에서 알린 사실이며, 타이머 규칙을 AI가 발견했다는 뜻이 아니다. PulseSeconds/Mode/Condition.Inputs 등의 정답 구현 설정은 관찰 상태에 내보내지 않는다.
- 기존 BP의 BeginIntervention 호출은 새 recorder가 켜져 있으면 action 이력에도 연결된다. 기존 1초 단일 개입 경로의 중첩 제한은 그대로이며, 새 시간 이력과 혼동하지 않는다. 기존 API에는 행동 주체 입력이 없으므로 instigator_id=unknown이다. 새 장치는 Interact/SetOccupant에 실제 주체를 전달한다.
- 새 공통 장치의 주 출력은 CurrentState/Observations다. 그것만으로 기존 CausalGraph가 자동 갱신되거나 AND/OR/시간 규칙이 자동 판별되지는 않는다. 새 경로는 AI 추론에 제공할 사실/조건/시간 근거를 보존하는 역할이다. 기존 JSON 소비자는 그대로 유지하며, 새 출력의 소비 측 연결과 실제 음성 AI의 새 장치 사용은 이번에 검증하지 않았다.
- 고유하지 않은 PuzzleId, 같은 구역의 EntityId 중복, 다중 Volume에 걸린 무소속 객체는 오류 이벤트 및 sample_valid=false로 표시한다. 오류 중 최신 상태는 마지막 유효 상태이므로 현재 상태로 신뢰하면 안 된다. 복구 뒤 after_observation_gap=true로 표시한다. 역할·장치 이름을 단서로 숨은 게임 규칙을 확정하는 처리는 없다.

### 0. 빌드 이후 준비

1. 에디터가 열려 있다면 저장하고 종료한 뒤 전체 C++ 빌드를 반영하고 다시 연다. 새 UCLASS/UENUM을 추가했으므로 Live Coding만으로 반영하려 하지 않는다.
2. 기존 두 테스트 맵은 그대로 보존한다. 콘텐츠 브라우저에서 새 맵 `LV_PuzzleLab`을 만들거나 테스트 맵을 다른 이름으로 저장해 사용한다. 이 문서는 에셋을 자동 생성하지 않는다.
3. C++ Classes → CapstoneDesign에서 `PuzzleObservationRecorder`를 레벨에 **한 개** 드래그한다. Sample Interval=0.1. 기존 CausalExperimentRunner는 이 경로에 필요하지 않다. 자동 실험 실행기와 일반 플레이 관찰은 목적이 다르다.
4. 구역마다 PuzzleContextVolume을 놓고 Bounds로 해당 장치와 문을 포함한다. Actor 원점 기준으로 포함 여부를 판정한다. 원점이 밖인 필수 장치는 Additional Actors에 추가한다. 서로 겹치지 않는 구역을 권장한다.
5. 각 Volume의 Puzzle Id: `zone_and`, `zone_lever`, `zone_button`, `zone_mixed`. 장치와 문의 PuzzleContext에서도 같은 Puzzle Id를 지정한다. Entity Id는 `plate_a`, `plate_b`, `lever`, `button`, `door`처럼 지정한다. 같은 구역 내 중복은 금지한다. 다른 구역에서 같은 로컬 ID는 새 관찰 경로가 구분하지만 기존 초기 JSON 소비자는 전역 ID를 기대할 수 있으므로 **팀 통합용은 `and_plate_a`, `mixed_door`처럼 레벨 전체에서 유일하게 지정하는 것을 권장**한다.
6. Volume의 Declared Next Puzzle Ids는 선택 사항이다. 예: zone_and→zone_lever. 작성한 공간 연결 메타데이터이지 자동 추론·통과 보장 정보가 아니다. 입력한 ID의 구역이 실제로 있어야 한다. Relations는 새 시간 관찰에서 읽지 않는다. 새 실험 레벨의 Volume/장치 Relations는 비워서 초기 JSON에도 정답 배선이 들어가지 않도록 한다. 원래 초기 JSON의 Relations는 작성된 관계로 별도 취급하며 기존 시험 맵의 설정을 소급 삭제하지 않는다. 플레이어/AI 시작 위치는 발판 밖에 둔다.

### 1. 레버 BP: `BP_LabLever`

1. Blueprint Class → Actor로 생성한다. Components에 StaticMesh(시각물), **Puzzle Context**, **Puzzle Device**를 추가한다. Puzzle Device 컴포넌트 이름은 `Device`로 두면 읽기 쉽다.
2. Device를 선택하고 Details → Mode=`Toggle`. Puzzle Context는 Role=`Interactable`, Affordances에 `interact` 추가. Entity/Puzzle Id는 레벨 인스턴스마다 지정한다.
3. Event Graph에서 Custom Event `InteractDevice`를 만들고 입력 `InstigatorActor` 타입을 Actor Object Reference로 추가한다.
4. Device를 그래프에 Get으로 꺼낸 뒤 핀에서 `Interact` 호출을 추가한다. Target=Device, Instigator Actor=커스텀 이벤트 입력. 흰 실행선을 InteractDevice→Interact로 연결한다. 반환 bool은 요청 수락 여부이며 활성 상태가 아니다. 활성 상태는 Device의 `Device Active`(C++ bDeviceActive)다.
5. 이 호출만으로 false→true→false 토글이 된다. 별도 FlipFlop/Delay/Set bool을 중복 연결하지 않는다. 상태 변화 기록도 컴포넌트가 처리하므로 BeginIntervention을 또 호출하지 않는다.
6. 외형 변경은 Device 선택 → Details Events → **On State Changed**의 +로 이벤트를 추가한다. bActive→Branch. True에서 레버 켜짐 외형, False에서 꺼짐 외형을 적용한다. 예: 레버 손잡이 StaticMesh의 SetRelativeRotation을 True=(0,0,35), False=(0,0,-35)로 연결(모델 축에 맞게 조정). 실제 문 연결은 아래 공통 문 BP에서 처리한다.

### 2. 시간제 버튼 BP: `BP_LabButton`

1. BP_LabLever를 Duplicate해 이름을 BP_LabButton으로 바꾸고 버튼 메쉬를 사용한다. 부모/원본을 편집하는 것이 아니라 복제 에셋임을 확인한다.
2. Device.Mode=`TimedPulse`, Pulse Seconds=5.0(시연용 제안값). InteractDevice→Device.Interact 연결은 동일하다.
3. 누르면 Device Active=true, 5게임초 뒤 false다. 켜진 중 다시 누르면 **마지막 누름 기준으로 5초를 다시 센다**. 지금 구현의 재입력 정책이며 필요하면 나중에 변경한다.
4. 외형은 On State Changed→Branch로 버튼 눌림/복귀 위치나 색을 설정한다. 자동 복귀에 BP Delay를 추가하지 않는다. C++ 타이머가 이벤트를 발생시킨다.
5. false로 돌아올 때 문 닫힘도 관찰하려면 공통 문 BP의 False→Close를 반드시 연결한다. 닫히지 않는 기존 래치 문과 구분한다.

### 3. 새 발판 BP: `BP_LabPlate`

기존 BP_PuzzlePressurePlate는 이전 맵 보존을 위해 수정하지 않는다. 새 Actor BP에 StaticMesh, Box Collision(`TriggerBox`), Puzzle Context, Puzzle Device(`Device`)를 넣는다.

1. Device.Mode=`Hold`. PuzzleContext.Role=PressurePlate, Affordances에 `occupy` 추가. TriggerBox는 Pawn을 Overlap, Generate Overlap Events=true. 메쉬는 바닥처럼 캐릭터를 받치는 충돌로 설정하고 TriggerBox를 메쉬 위에 배치한다.
2. BeginOverlap: OtherActor→Cast To Character. 캐스트 성공 후 OtherComp와 해당 Character의 Get Capsule Component를 `Equal(Object)`로 비교→Branch. **True에서만** Device.Set Occupant 호출. Occupant=OtherActor, Present=true. 흰 실행선을 캐스트 성공→Branch→Set Occupant 순서로 연결한다. Mesh 등 다른 컴포넌트의 중복 겹침은 무시한다.
3. EndOverlap도 같은 캐스트와 캡슐 비교 후 Set Occupant(Occupant=OtherActor, Present=false)를 호출한다. 캡슐의 GenerateOverlapEvents가 켜져 있어야 한다.
4. 발판을 플레이어/AI 전용으로 만들려면 Cast To Character 대신 각각 실제 BP_FirstPersonCharacter/BP_AICharacter 캐스트를 사용한다. 둘 중 누구나 허용하려면 공통 Character 캐스트 그대로다.
5. 배열·bIsPressed를 추가로 관리하지 않는다. 공통 컴포넌트가 중복 Actor 진입을 무시하고 여러 점유자 중 마지막이 나갈 때만 false로 바꾼다. 점유자가 파괴되는 경우도 정리한다.
6. 선택 사항: On State Changed로 메쉬 눌림 외형 연결. 기존 TargetDoor/SetPlateState/BeginIntervention을 추가로 연결하지 않는다. 실제 조건 배선은 공통 문 Inputs에 한 번만 지정한다.

### 4. 공통 문 BP: `BP_LabDoor`

1. **기존 BP_PuzzleDoubleDoor의 Child Blueprint Class**로 만든다. 원본과 OR 자식은 바꾸지 않는다.
2. Functions → Override → `EvalueateDoorState`(원본 철자 그대로)를 선택하고 빈 구현으로 둔다. Parent 호출은 제거한다. 이 새 문은 아래 Condition 컴포넌트로만 제어한다.
3. Components에 **Puzzle Condition**을 추가하고 이름을 `Condition`으로 한다. 부모의 PuzzleContext가 이미 있으므로 또 추가하지 않는다. 레벨에서 그 기존 컴포넌트의 Entity/Puzzle Id를 지정한다.
4. Condition 선택 → Events → **On Condition Changed** +. bActive→Branch.
5. True 실행: `Set bDoorOpen`(체크=true) → 부모의 `Open` 호출(Target=Self).
6. False 실행: `Set bDoorOpen`(체크=false) → 부모의 `Close` 호출(Target=Self).
7. 부모 Event BeginPlay는 덮어쓰지 않는다. 기존 LeftClosedLocation/RightClosedLocation 저장과 TL_Door Play/Reverse를 사용한다. 기본 문은 조건이 해제되면 닫히는 **비래치 동작**이며, 이전 AND 시연의 열린 상태 유지와 다르다. Start 위치는 문 닫힘 상태로 배치한다. 최종 출구처럼 한 번 열리면 유지할 문은 Condition의 **Latch Until Reset=true**를 설정한다. 이때 조건 해제만으로 닫히지 않는다. 다시 시험하려면 입력 장치들을 Reset Device한 뒤 Reset Condition하거나 Play를 재시작한다.
8. Compile/Save. 레벨에 배치된 문을 선택→Condition 컴포넌트 선택→Details의 **Inputs**에 장치 Actor 인스턴스들을 넣는다. 각 장치 Actor에는 PuzzleDeviceComponent가 정확히 하나 있어야 한다.
9. Condition.Mode=`All`이면 모두 활성, `Any`이면 하나 이상 활성이다. 빈 입력/삭제된 입력/중복 입력은 false 처리한다. 이 배선은 퍼즐 자체의 정답 구현이다. 관찰 모듈은 Inputs/Mode를 읽어 인과관계로 출력하지 않는다.

### 5. 버튼/레버를 실제로 누르는 입력 연결

기존 상호작용 입력이 있다면 아래 마지막 Interact 호출만 연결한다. 없으면 **플레이어 캐릭터 BP에서 시험용 키**를 연결한다. 개별 장치에 Enable Input을 넣으면 여러 장치가 같은 키에 반응할 수 있으므로 사용하지 않는다.

1. 플레이어의 기존 Enhanced Input 상호작용 액션(없으면 시험용 E 키 **Pressed**, 또는 새 액션의 Started)을 사용한다. Triggered로 매 프레임 토글하지 않는다. 기존 E 키 용도와 충돌하면 빈 시험 키를 사용한다.
2. 실행선: 입력 이벤트→Line Trace By Channel. Start=플레이어 카메라 GetWorldLocation. End=Start + (카메라 GetForwardVector × 300). Trace Channel=Visibility, Ignore Self=true.
3. Trace 반환 bool→Branch. True→Break Hit Result→Hit Actor→Get Component By Class(PuzzleDeviceComponent)→Is Valid(실행형).
4. Is Valid의 유효 실행선→해당 컴포넌트의 **Interact**. Target=찾은 PuzzleDeviceComponent, Instigator Actor=플레이어 Self. Hold 모드는 Interact 요청을 거절하므로 발판은 밟기로만 작동한다.
5. 버튼/레버 메쉬가 Visibility 채널을 Block해야 선 추적에 맞는다. 실제 거리 300cm 이내인지 확인한다. 이 경로는 곧바로 컴포넌트를 호출하므로 InteractDevice 커스텀 이벤트를 거칠 필요는 없다. 둘 다 호출하면 레버가 두 번 토글되므로 하나만 사용한다.
6. AI 실행 담당에게는 동일한 `PuzzleDeviceComponent.Interact(실제 AI Actor)`와 발판의 실제 이동/점유 경로를 전달한다. 여기서는 기존 행동 AI의 지원 액션/도착 로직을 임의로 변경하지 않는다. 새 BP를 기존 음성 이동 대상으로 등록하는 통합은 소비 측 계약에 맞춰 별도 확인해야 한다.

### 6. 한 레벨 구성 예시와 테스트 순서

| 구역 | 장치 배치 | 문 Condition | 관찰할 내용 |
|---|---|---|---|
| zone_and | 새 발판 2개 | All, Inputs=[두 발판] | 단독 false, 둘 다 true, 하나 해제 시 false |
| zone_lever | 레버 1개 | All, Inputs=[레버] | 켜짐 유지, 재조작 시 꺼짐 |
| zone_button | 버튼 1개 | All, Inputs=[버튼] | 켜짐 후 자동 해제, 재누름 시 만료 연장 |
| zone_mixed | 레버+버튼+발판 2개 | All, Inputs=[네 장치] | 켜진 레버/버튼 시간/두 점유 조건의 조합 |

처음에는 모두 접근 가능한 시험 구역으로 검증하고 이후 통로를 연결한다. 마지막 구역은 두 캐릭터가 양쪽 발판을 밟을 수 있고, 한 캐릭터가 발판을 유지한 채 버튼을 누를 수 있도록 버튼을 근처에 놓는다. 비래치 문은 발판을 떠나면 닫히므로 **문 열림과 두 캐릭터의 실제 통과 가능성은 별도**다. 이번 제안은 최종 문에만 Latch Until Reset=true를 설정하여 레버+버튼+두 발판을 동시에 만족한 뒤 두 캐릭터가 발판을 떠나 통과할 수 있게 하는 것이다. 일반 시험 구역은 false로 두어 해제 반응을 관찰한다. 충분한 버튼 시간, NavMesh, 통로/문 충돌, 탈출 동선을 실제 플레이로 확인한다. 최종 도착 감지는 아래 BP_Goal 예시로 기록할 수 있다.

최종 도착 기록(선택): Actor BP `BP_LabGoal`에 Box Collision과 PuzzleContext(Role=Goal, 고유 EntityId/PuzzleId)를 추가하고 bool 변수 `bReached`를 만든다. BeginOverlap→Cast To BP_FirstPersonCharacter→Branch(bReached)→False에서 Get World Subsystem(PuzzleObservationSubsystem)의 Record Action(Source=Self, Action=ReachGoal, InstigatorActor=OtherActor, Origin=interaction)→Set bReached=true→같은 Subsystem의 Sample Now를 연결한다. 앞선 관찰 알림이 실패하더라도 게임 동작을 막는 분기는 넣지 않는다. Box는 Pawn Overlap으로 설정한다. 이 목표는 플레이어 도착을 뜻하며 두 캐릭터 모두 도착해야 한다면 둘의 점유/통과 여부를 별도로 구현해야 한다. 자동으로 팀 전체 클리어를 주장하지 않는다.

검증 체크리스트:

- 원래 세 JSON의 이전 증거는 Docs/Evidence에 보존되어 있는지 확인.
- 새 레벨 Play 후 로그의 `Puzzle observation session:` 경로 확인. CurrentState.sample_valid=true, 장치/문 ID와 구역이 맞는지 확인.
- 레버를 누르고 5초 기다린 뒤 다시 누르기. action→state_delta→checkpoint→action→state_delta 기록 확인.
- 버튼을 누른 뒤 가만히 기다려 timer/AutoDeactivate와 false 변화가 기록되는지 확인. 중간에 다시 눌러 만료 연장 확인.
- 발판의 Enter/Leave, AI·플레이어 순차/근접 입력을 시험. 새 Observations.jsonl에 행동이 모두 남는지 확인. 기존 v2 그래프에서 중첩 제외가 생겨도 두 출력을 혼동하지 않기.
- 한 구역을 조작했을 때 다른 구역 객체 ID와 혼동되지 않는지 확인. 구역을 가로지르는 실제 효과가 있다면 global timeline에 해당 대상 구역 변화가 함께 남는다. 그것만으로 인과 확정하지 않기.
- Stop→Play 후 새 세션 폴더 생성 및 이전 파일 보존 확인. validation_error가 나오면 ID/Volume을 먼저 고치고 오류 구간을 근거로 사용하지 않기.
- 코드 자동화는 모의 게임 객체로 검증한다. 사용자가 만든 BP의 외형/충돌/입력/실제 맵 클리어 성공은 이 체크리스트로 별도 검증한다.

### 직접 검증 결과 — 2026-10-14

- Unreal Engine 5.8.2에서 CapstoneDesignEditor / CapstoneDesign, Win64 Development 전체 빌드 성공. 기존 초기 JSON 내보내기의 지역 변수 이름 세 곳은 Unity 빌드 이름 충돌 방지를 위해 변경했으며 출력 계약은 변경하지 않았다.
- `Capstone.CausalDiscovery` 자동화 3개(ControlledExperiments, JsonEvidence, TemporalDevices) 모두 Success, 오류 0. 경고 3개는 의도적으로 시험한 개입 중첩·동일 구역 객체 ID 중복·모호한 관찰 구역 거부에서 발생했다.
- 새 시험은 합성 C++ 월드에서 Toggle 유지/재조작, Hold 진입/해제/점유자 파괴, TimedPulse 만료/재입력, AND/OR/래치, 다중 구역, 연속 행동, 오류 복구, 세션별 파일 보존을 확인했다. **실제 사용자 BP 연결이나 레벨 클리어 검증이 아니다.**
- [자동화 원본 보고서](Evidence/PuzzleTemporal20261014/AutomationReport.json), [합성 최신 상태](Evidence/PuzzleTemporal20261014/CurrentState.json), [합성 시간순 관찰](Evidence/PuzzleTemporal20261014/Observations.jsonl)을 저장소 안에 보존했다. 보고서 SHA-256: `259AAA9E397ECCB3F5561ED51248C2471CEAF20D7A158006E28CD4FFC427FD23`.
- 기존 Saved/AI의 InitialGameState / InterventionLog / CausalGraph는 시험 전후 SHA-256 일치로 보존을 확인했다. 기존 BP·맵 에셋과 README는 수정하지 않았다. 커밋/원격 push는 수행하지 않았다.
- 형제 학기 지식관리 폴더가 이 PC에 없어 이번 구현·검증 기록은 이 코드 인접 문서에 남긴다. 외부 백업·팀 공유·제출 완료를 뜻하지 않는다.

## 2026-10-14 — 사용자 확정 개발 범위: 퍼즐 레벨과 AI 입력 JSON

우리 담당 산출물은 **대화·추론 AI가 사용할 수 있는 JSON과 퍼즐 레벨**이다. AI의 대화 생성, 행동 계획/실험 선택, 음성 협동 정책, 자동 따라오기 자체를 이번 개발 범위로 확장하지 않는다. 기존 대화 AI + 행동 AI 구조와 실행 연결은 유지하며, 소비 측 계약을 확인하지 않고 변경하지 않는다.

- 레벨 목표: 한 레벨에서 AND 발판, 시간 후 비활성화되는 버튼, 재상호작용까지 상태가 유지되는 On/Off 레버를 단계적으로 경험하고 마지막에 조합 퍼즐을 제공한다. 버튼의 구체 시간/재입력 처리와 레벨 연결 규칙은 아직 설계값이 확정되지 않았다.
- JSON 목표: 안정적인 레벨/퍼즐/객체/세션 ID, 현재 상태, 실행 가능한 상호작용, 시작 조건, 행동 및 시각, 상태 변화와 지연/유지/해제 관찰, 무변화 결과, 근거 ID, 유효성/불확실성을 제공한다. 장치 상태 변화와 퍼즐 진행/접근 가능 관계를 구분한다.
- 관찰에서 만든 관계/규칙 후보와 개발자가 작성한 레벨 정보는 출처를 구분한다. 미관찰 규칙이나 숨은 BP 연결을 발견한 사실처럼 출력하지 않는다. 결과 JSON은 AI가 활용할 자료이지 AI 추론/클리어 성공 자체의 증거가 아니다.
- 우선 개발 순서(계획): 수집 잡음/중복 정리와 핵심 데이터 계약 → 구역 구분 및 실행별 기록 보존 → 버튼/레버의 공통 관찰과 시간 변화 기록 → 단일 레벨의 혼합 퍼즐 검증. 기존 초기 JSON 소비자 호환성을 확인하고 필요한 경우 버전/별도 요약 출력을 사용한다.
- 역할: 사용자는 BP 게임 동작과 레벨 제작, assistant는 C++ 추출/기록/검증을 담당한다. 각 BP마다 정답 관계를 추출기에 연결하는 방식으로 되돌아가지 않는다.

이 항목은 당시 범위/계획 기록이며 구현 내역은 상단 후속 항목을 따른다. 형제 학기 문서 폴더가 현재 PC에 없어 이 저장소의 기술 문서에 기록했다. README의 담당 범위 추가 문단은 사용자의 요청으로 제거했다.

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

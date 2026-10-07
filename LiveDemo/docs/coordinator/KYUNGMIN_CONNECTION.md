# 경민 맵과 조정기 연결 — 2026-10-08

사용자 후속 요청: “그 연결부만 경민이 코드 최소한으로 수정해서 연결해줘.” 기준 코드는 GitHub main `7d46381`이며 로컬에 fast-forward한 후 작업했다. 기존 미커밋 파일을 보존했다. 최초 구현은 미커밋으로 검증했으며, 이후 사용자가 수정 내역 기록과 우리 작업의 main 반영을 요청했다.

## 변경 범위

- 경민의 `InitialLevelStateExporterSubsystem.h/.cpp`: 시작 시 생성한 JSON 문자열을 월드 인스턴스 안에 보관하고 읽기 전용 getter로 제공한다. 기존 v2 JSON 구조·파일 저장·수집 규칙은 유지한다. 두 파일 합계 추가 7줄/삭제 2줄이다.
- 게임 `CapstoneDesign.Build.cs`: 연결 클래스에 필요한 `GPTLiveBridge`, `AIModule` 의존성을 추가했다.
- 새 [CoordinatorPuzzleBridge](../../../Source/CapstoneDesign/CoordinatorPuzzleBridge.cpp): 우리 쪽 현재 관측·명령 검사·기존 AIController 호출·결과 연결 코드다. 게임 규칙이나 별도 AI를 추가하지 않는다.
- 우리 `GPTLiveGameComponent`: 실행/취소 함수를 C++와 Blueprint 모두 구현할 수 있는 NativeEvent로 바꾸고 hello를 확장 가능하게 했다. 기본 구현은 여전히 실행을 허가하지 않는다.
- Node는 hello로 받은 초기 그래프를 같은 게임 인스턴스의 `initial_scene`으로 전달한다. 별도 모델을 호출하지 않는다.

`Content`의 맵·Blueprint·enum과 퍼즐 컴포넌트/볼륨 코드는 수정하지 않았다. 준영의 SJY 브랜치나 모델 구현도 수정하지 않았다.

## 경민 기존 코드 수정 내역

아래 세 파일이 기존 게임 코드의 수정 범위다. 기준은 main `7d46381`과의 차이다.

| 파일 | 수정 전 → 수정 후 | 필요한 이유 |
|---|---|---|
| [InitialLevelStateExporterSubsystem.h](../../../Source/CapstoneDesign/InitialLevelStateExporterSubsystem.h) | `InitialStateJson` 문자열 멤버와 `const FString& GetInitialStateJson() const`를 추가. 내부 `ExportInitialState` 함수의 `const` 제거 | 같은 월드에서 시작 시 만든 JSON을 연결부가 읽고, 다른 실행이 덮어쓸 수 있는 Saved 파일에 의존하지 않도록 함 |
| [InitialLevelStateExporterSubsystem.cpp](../../../Source/CapstoneDesign/InitialLevelStateExporterSubsystem.cpp) | 함수 정의의 `const` 제거. JSON 직렬화 성공 후 기존 저장 코드 앞에 `InitialStateJson = JsonText;` 한 줄 추가 | 원래 생성한 문자열을 그대로 보관. 수집 대상·v2 형식·한 번만 파일에 저장하는 동작은 유지 |
| [CapstoneDesign.Build.cs](../../../Source/CapstoneDesign/CapstoneDesign.Build.cs) | 기존 모듈 목록에 `GPTLiveBridge`, `AIModule` 추가 | 새 연결 클래스가 기존 WebSocket 컴포넌트와 AIController를 사용해 빌드되도록 함 |

Exporter 두 파일은 **+7/-2줄**, Build.cs는 **+2/-1줄**이다. 줄 수에는 선언·주석·구분 줄을 포함한다. 기존 퍼즐 조건·발판 종류·문 열림·AI enum·에셋의 변경은 없다.

실시간 JSON 변환과 동작 코드는 새 `CoordinatorPuzzleBridge.h/.cpp` 및 우리 플러그인·LiveDemo에서 구현했다. `PlayerPassedDoor`나 Blueprint의 다른 변수를 강제로 대입하지 않는다. 기존 문 통과 신호의 호환 보완도 새 연결부의 이벤트 구독으로 처리한다.

경민님 쪽에서 이 변경을 가져오면 C++를 다시 빌드하면 된다. 기존 초기 JSON을 읽던 코드나 Blueprint를 수정할 필요는 없다. 연결 시험은 아래 `-GPTLiveCoordinator` 실행 옵션으로 켠다. 이후 맵·ID·출구 액터가 바뀌면 이 어댑터 매핑도 함께 갱신한다.

## 현재 맵에 맞춘 연결

지원 범위는 `/Game/Maps/LV_Kyungmin`의 `two_plate_door` 퍼즐이다. 다른 맵에 일반화한 연결이 아니다.

| 원본 | 연결한 의미 |
|---|---|
| 초기 Exporter v2 | 시작 시점의 사전 정보. 현재 상태로 사용하지 않음 |
| PuzzleContextVolume + 초기 그래프의 ID | 공개 대상 범위. 현재도 볼륨에 포함되고 제외되지 않은 객체만 조회 |
| `ai_plate`, `player_plate`의 `bIsPressed` | 현재 발판 눌림 |
| `PlateType`, `ActorsOnPlate` | AI용 발판 여부와 실제 AI 접촉 확인 |
| `door_01`의 `bDoorOpen`, `bAIOnPlate`, `bPlayerOnPlate` | 기존 Blueprint가 판정한 현재 문·접촉 상태 |
| 기존 AIController의 MoveTo/완료 delegate | 실제 이동 시작·도착·실패·취소 |
| `TriggerBox_6` / 에디터 이름 `Trigger_DoorExit` | 플레이어 출구 진입 이벤트 |

기존 레벨의 `PlayerPassedDoor`를 읽는 첫 연결에서는 **새 발판으로 문이 열려도 완료 값이 갱신되지 않았다**. `Trigger_PlayerPlate2`와 새 `BP_PlayerPlate`의 위치도 서로 다르다. 기존 레벨 변수를 강제로 쓰지 않고, 우리 연결부가 이미 배치된 출구의 플레이어 겹침 이벤트를 구독한다. 출구 이름이 바뀌면 이 어댑터의 매핑을 갱신해야 한다. 출구를 찾지 못하면 `hold_plate`를 제공하지 않는다.

현재 관측의 `visible`은 **작성자가 공개 대상으로 설정한 퍼즐 영역에서 현재 조회됨**을 뜻한다. 카메라 시야·가림 판정이나 영상 인식을 수행했다는 뜻은 아니다. `state.observation_scope=authored_puzzle_volume`로 출처를 표시한다. 실제 모델 비교에서는 이 정보 제공 수준을 고정하거나 별도 조건으로 구분해야 한다.

## 행동과 결과

- `wait`: 현재 제공 후보는 1초 대기다. 다른 게임 이동이 끼어들면 실패한다.
- `move_to`: 이 맵에서 AI용 발판만 목적지로 제공한다. 기존 AIController의 완전한 경로 요청을 사용하며 부분 경로를 성공으로 취급하지 않는다.
- `hold_plate`: AI용 발판에 이동한 뒤 `bIsPressed`와 `ActorsOnPlate`의 실제 AI 포함을 확인한다. 유지 중 문 열림을 확인하고, 실제 플레이어 출구 진입 시까지 접촉이 유지됐을 때만 완료한다. 문 열림·도착만으로 완료하지 않는다. 접촉 이탈·외부 이동은 실패다.
- 취소: 해당 operation의 이동 요청만 중단하고 유지 감시를 종료한다. 다른 Blueprint가 대체한 이동 요청을 중단하지 않는다. 캐릭터를 발판 밖으로 순간 이동시키지 않으므로 취소 후에도 물리적 눌림은 남을 수 있다. 현재 관측에는 그 상태가 그대로 나타난다.

후보·인수·guard를 실제 게임 스레드에서 다시 검사한다. 초기 Exporter의 `hold_switch`, `follow_player`, `interact` 등을 검증 없이 실행 별칭으로 바꾸지 않았다. 인스턴스 내 중복 operation 방지, 기존 세션에서 남은 동작의 busy 처리와 실제 결과 조건은 기존 공통 컴포넌트가 유지한다. 이 연결부는 이동/유지를 최대 115초 감시하고 기한 초과 시 자신이 시작한 이동을 정지한 뒤 실패를 보고한다.

## 실행

먼저 에디터 타깃을 빌드한다. 사용하는 PC의 Unreal 설치 경로에 맞춘다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Build\BatchFiles\Build.bat' CapstoneDesignEditor Win64 Development '-Project=C:\Users\young\prg\School\CapstoneDesign\CapstoneDesign.uproject' -WaitMutex -NoHotReloadFromIDE
cd LiveDemo
$env:COORDINATOR_MODE = 'unreal'
# ACTION_MODEL_URL에는 실제 행동 모델 계약 서버 주소를 설정한다.
npm start
```

서버를 유지한 채 다른 PowerShell에서 게임을 실행한다.

```powershell
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Binaries\Win64\UnrealEditor.exe' 'C:\Users\young\prg\School\CapstoneDesign\CapstoneDesign.uproject' /Game/Maps/LV_Kyungmin -game -GPTLiveCoordinator -GPTLiveNoVoice
```

`-GPTLiveCoordinator`가 이 맵에서 연결 액터를 자동 생성한다. 기존 연결 액터가 있으면 중복 생성하지 않는다. 기본 맵과 `.uproject` 설정을 바꾸지 않는다. `-GPTLiveNoVoice`는 텍스트 연결 검증용이며 음성 통합 시험에서는 별도로 설정한다. 조정기 화면은 [로컬 개발 화면](http://127.0.0.1:3000/coordinator.html)이다.

직접 연결에서는 `COORD_INITIAL_SCENE_PATH/SHA256/PUZZLE_IDS` 설정이 필요 없다. hello의 `game.initial_scene`, `game.initial_scene_puzzle_ids`를 검증해 사용한다. `source_sha256`는 받은 JSON을 정규화한 값의 해시다. 수동 파일 연결 설정을 명시하면 기존 파일 방식이 우선하고 이때 해시는 실제 파일 바이트 기준이다. Node 세션을 재시작해도 새 provider가 같은 월드의 원본 사전 정보를 사용한다.

모델 주소가 없으면 실제 모델 추론은 `action_model_not_configured`로 중단된다. 게임 연결 성공을 준영 모델/API·마이크·음성 전체 통합 성공으로 해석하지 않는다.

## 검증 재현과 한계

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
npm test
npm run test:coordinator-unreal
npm run test:coordinator-unreal -- --with-player-fixture
```

실제 Unreal 5.8.3 에디터/게임 Development 빌드와 Node 70개 시험을 통과했다. 실제 엔진 시험은 **현재 맵·AIController·충돌/Blueprint·HTTP/WebSocket·조정기**를 사용하며, 행동 선택만 정해진 후보를 반환하는 시험 코드다. 모델/API·마이크는 사용하지 않는다.

`--with-player-fixture`는 별도 게임 프로세스에서만 Python을 켜고 플레이어·AI 위치를 옮겨 이탈·문 열림·출구 이벤트를 발생시킨다. 완료 ACK나 눌림/통과 bool을 조작하지 않는다. 자연스러운 플레이어 보행·문을 통과할 시간의 충분함·실제 음성 UX 검증은 아니다. 에셋을 저장하거나 다른 실행 중인 에디터를 종료하지 않는다. Python 시험 입력은 게임 프로토콜에 포함되지 않는다.

실행 보고서·로그는 `Saved/CoordinatorConnection20261008/`에 있다. 보존 근거와 세부 결과는 [TEST_RESULTS](TEST_RESULTS.md), [학기 연결 기록](../../../../게임캡스톤디자인/진행기록/20261008_경민맵조정기연결/00_연결기록.md)을 따른다.

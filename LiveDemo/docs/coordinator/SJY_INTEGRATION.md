# 준영 행동 모델·실행기와 조정기 연결 — 2026-10-08

기준: GitHub main `26aeae8b534d9bb77f6bc519d83b9af67377abc0`. 우리 브랜치 `codex/kyungmin-coordinator-connection`은 이미 같은 main을 반영한 상태였고, 여기서 수정·검증했다. 검증 이후 사용자가 준영 코드 수정 기록과 우리 작업의 main 반영을 요청했다. 실제 게시 커밋과 원격 대조 결과는 [학기 연결 기록](../../../../게임캡스톤디자인/진행기록/20261008_준영조정기연결/00_연결기록.md)에 보존한다.

## 동작 경로

Tab 입력창 / 숫자 1 / 조정기 웹 화면 → 조정기의 대화·기억·현재 관측 결합 → 준영 코드와 같은 LM Studio chat-completions API의 행동 모델 하나 → 후보 검사·재관측 → **준영의 NPCCommandComponent 이동 실행기** → 실제 이동·접촉·문 통과 결과.

`LV_Kyungmin/two_plate_door`에서 **Play → I** 또는 `-GPTLiveCoordinator`로 활성화한다(10/8 패널 단축키 추가). 일반 실행에서 첫 I 전에는 준영의 기존 Tab → LLMActionComponent → NPCCommandComponent 경로가 유지된다. 활성화 후 서버가 끊기면 직접 모델 호출로 우회하지 않고 소유한 이동을 중단하며 연결 오류를 표시한다. [PC별 설정과 준영 기본값 비교](../../NATIVE.md#팀원-pc에서-처음-실행할-때).

준영의 `ULLMActionComponent.OnActionReceived`를 그대로 구독하면 모델 응답이 조정기 검사 전에 NPC에서 실행될 수 있다. 그래서 우리 Node 어댑터가 같은 모델 API를 사용하면서 입력과 후보 선택 결과를 변환한다. 별도의 행동 AI를 추가하지 않는다.

## 준영 코드의 최소 변경

기준 HEAD와 비교한 직접 변경은 **2개 파일, +36/-5줄**이다. 준영 모델·위젯·대상 컴포넌트와 게임 퍼즐·Blueprint 에셋은 이번에 수정하지 않았다.

| 파일 | 변경과 이유 |
|---|---|
| `Source/CapstoneDesign/NPCCommandComponent.h` (+8/-1) | 선택형 입력 delegate, 조정기용 이동 시작/소유 요청 취소 함수 선언, MoveToTarget의 결과 반환형 선언 |
| `Source/CapstoneDesign/NPCCommandComponent.cpp` (+28/-4) | SubmitCommand·StopCommand·숫자 1 진입점의 연결 delegate 호출. 기존 NavMesh·완전 경로·접촉 검사와 실제 이동은 재사용하며 결과/요청 ID를 반환. 취소는 자기 요청 ID가 현재 이동과 같을 때만 수행 |

대부분의 변경은 우리 `CoordinatorPuzzleBridge`, `GPTLiveBridge` 확장부와 `LiveDemo/src/coordinator`에 있다. 중복 실행 방지·재관측·유지 완료 조건을 가진 핵심 `coordinator.mjs`의 정책은 변경하지 않았다.

### 함수별 수정 기록

원본 파일: [NPCCommandComponent.h](../../../Source/CapstoneDesign/NPCCommandComponent.h), [NPCCommandComponent.cpp](../../../Source/CapstoneDesign/NPCCommandComponent.cpp).

| 수정 지점 | 수정 전 → 수정 후 | 연결이 없을 때 |
|---|---|---|
| `CommandInterceptor` | 없음 → 일반 C++ delegate 한 개 추가. 텍스트 또는 숫자 1의 대상 액터를 조정기로 전달하고 처리 여부 반환 | 연결되지 않으면 기존 함수 본문 실행 |
| `SubmitCommand` | 모델에 직접 전달 → 비어 있지 않은 입력을 delegate에 먼저 전달 | 기존 모델 호출 그대로 |
| `StopCommand` | 즉시 로컬 실행 중지 → delegate에 `stop` 전달 | 기존 모델 취소·이동 중지 그대로 |
| `MoveCooperativeNPC` | 숫자 1이 바로 이동 → 대상 액터를 delegate로 전달 | 기존 이동 그대로 |
| `StartCoordinatedMove` (추가) | 유효·활성·같은 월드 대상 검사, 기존 모델 요청/보충질문 정리, 대상 목록 갱신 후 원래 `MoveToTarget` 호출. 새 이동 알고리즘은 없음 | 조정기가 명시적으로 호출할 때만 사용 |
| `CancelCoordinatedMove` (추가) | 요청 ID·컴포넌트 이동 상태·실제 PathFollowing 요청 ID가 모두 맞을 때 기존 `CancelMovement` 호출. 다른 코드가 시작한 대체 이동을 취소하지 않음 | 기존 정지 진입점은 그대로 |
| `MoveToTarget` | `void` → `FPathFollowingRequestResult` 반환. 사전 실패는 기본 Failed, 이동 후 엔진 결과/요청 ID 반환 | 기존 호출자는 반환값을 무시해 같은 동작 유지 |

NavMesh 투영 범위, 완전 경로 검사, 수용 거리, 부분 경로 금지, `FinishMove`의 접촉 판정과 AI 상태 전환은 변경하지 않았다. 기존 모델/위젯 코드에 조정기 정책을 옮기거나 BP 에셋을 다시 저장하지 않았다. 단독 경로 자동화 2개와 실제 조정기+Qwen 17개로 두 경로를 따로 검증했다.

## 대상·행동

- 공개 범위는 초기 그래프와 현재 `PuzzleContextVolume`의 교집합이다. 준영 실행기가 아는 모든 월드 액터를 모델에 보내지 않는다. 범위 밖 `Trigger_PlayerPlate2`는 자동 공개하지 않는다.
- 공개된 `CommandTargetComponent`의 이름·설명·역할·접근 위치·수용 거리·겹침 요구·플레이어 방향/거리 정보를 연결했다. `visible`은 작성자가 공개한 범위이며 영상 인식 결과가 아니다.
- 활성 대상에 `move_to`를 제공한다. 플레이어 발판도 방문할 수 있지만 AI가 누르는 발판으로 취급하지 않는다. 협동 `hold_plate`는 AI 발판만 제공한다.
- 이동은 준영 실행기의 실제 NavMesh 검사와 MoveTo를 사용한다. 접촉이 필요한 대상은 겹침까지 확인해야 도착으로 보고한다.
- 유지 성공은 AI 점유가 끊기지 않은 상태에서 문 열림과 실제 플레이어 출구 진입을 확인한 때다. 도착·문 열림만으로 협동 완료를 보고하지 않는다.
- `wait`는 현재 후보의 1초 대기다. 완료 후 새 지시가 없으면 NPC가 그 위치에 머무른다. 범용 다단계 계획을 추가한 것은 아니다.

## 모델 설정과 실행

**10/8 실제 음성 시험 후 보완:** 우리 `ChatActionModel`은 현재 후보 ID만 허용하는 `response_format: json_schema`를 전달한다. 같은 실패 입력에서 Qwen이 예시 ID를 복사하던 문제를 해결했고 후보 ID 교체·모호한 지시도 실제 검증했다. 사용하는 chat-completions 서버는 이 구조화 출력 기능을 지원해야 한다. 응답 후 후보 검사와 실행 전 재관측도 유지한다. 준영 모델 C++는 수정하지 않았다. [실제 결과·수정·한계](LIVE_GAMEPLAY_TEST.md).

사용자가 설치한 실제 API ID는 **`qwen/qwen3-4b-2507`**이다. 준영 소스 기본값 `qwen3-4b-instruct-2507`과 달라 **우리 `ACTION_MODEL_ID` 설정으로 덮어쓴다**. 준영 소스/Blueprint 모델 설정은 바꾸지 않았다. 이 PC의 Git 제외 `LiveDemo/.env`에 아래 비밀 값 없는 설정을 반영했다.

```dotenv
COORDINATOR_MODE=unreal
ACTION_MODEL_PROTOCOL=auto
ACTION_MODEL_ID=qwen/qwen3-4b-2507
COORD_MODEL_TIMEOUT_MS=120000
```

`auto`는 Unreal hello의 실제 NPC 모델 URL/프로토콜을 사용한다. 모델 ID만 덮어쓸 수 있다. 자동 URL은 loopback만 허용한다. 명시적 `ACTION_MODEL_URL`은 기존 계약 HTTP 형식을 유지하며 chat-completions 주소를 직접 지정할 때는 `ACTION_MODEL_PROTOCOL=chat_completions`도 설정한다. `.env.example`을 참고한다.

LM Studio에서 Qwen을 로드하고 API 서버를 localhost:1234로 시작한다. 이번에는 사용자가 로드한 Qwen을 사용했고, API 서버만 `lms server start --port 1234 --bind 127.0.0.1`로 시작했다. C++ 변경 후 Editor 타깃을 빌드하고 다음을 실행한다.

```powershell
cd C:\Users\young\prg\School\CapstoneDesign\LiveDemo
npm start
```

다른 PowerShell에서:

```powershell
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Binaries\Win64\UnrealEditor.exe' 'C:\Users\young\prg\School\CapstoneDesign\CapstoneDesign.uproject' /Game/Maps/LV_Kyungmin -game -GPTLiveCoordinator -GPTLiveNoVoice
```

Tab을 열고 “AI 발판으로 이동해”, “내가 문을 통과할 때까지 AI 발판을 밟고 기다려”를 입력한다. 숫자 1도 조정기를 거친다. 기존 정지 버튼과 “멈춰”·“정지”·`stop`은 모델 판단 없이 조정기 취소를 요청한다. 웹 상태는 [조정기 화면](http://127.0.0.1:3000/coordinator.html)에서 볼 수 있다.

## 취소·질문·실패

모델은 정확한 후보 ID 또는 확인 질문만 반환한다. 실제 명령의 대상·인수·버전·ID는 우리 어댑터가 원래 후보/입력에서 복사하고 조정기가 재검증한다. 잘못된 JSON·추측한 후보·추가 필드·출력 잘림은 실행하지 않는다.

HTTP 연결 해제만으로 원격 추론 취소를 확정할 수는 없다. 새 지시/취소가 오면 기존 응답을 끝까지 받아 버린 뒤 다음 판단을 시작한다. 추론 종료를 확인하기 전에 통신이 끊기면 기존의 미확정 잠금을 유지한다. 동시에 새 모델 판단을 덧붙이거나 HTTP 취소를 NPC 실행 완료로 보고하지 않는다.

첫 실제 Qwen 시험에서 “그 발판”을 AI 발판으로 추측했다. 보완 중에는 명확한 최신 지시에도 과거의 모호한 요청을 다시 질문한 실패가 있었다. 현재 요청을 마지막에 분명히 표시하고 질문·이동·유지 예시를 넣어 재시험했다. 실패 기록도 보존한다. 통과한 시나리오가 모든 자연어 표현의 정확도를 보장하지는 않는다.

## 검증 근거와 한계

최종 실제 Qwen + 실제 Unreal 시험 **17개**, Node **77개**를 통과했다. 세부 결과는 [검증 기록](TEST_RESULTS.md)의 2026-10-08 SJY 연결 절을 따른다. 엔진은 nullrhi 게임 프로세스로 실행했다. 입력 함수·위젯 상태 전달은 확인했지만 실제 화면 클릭/렌더링, 마이크·대화 AI·음성 전체 왕복, Shipping 패키징은 이번에 검증하지 않았다. 플레이어 발판/출구 진입은 시험용 위치 이동으로 유도했고 Blueprint의 실제 접촉·문 열림·출구 이벤트로 판정했다.

원본은 `Saved/SJYCoordinator20261008`, 보고용 사본/해시는 학기 문서 `진행기록/20261008_준영조정기연결/근거`에 보관한다. 같은 디스크의 사본이며 원격 게시·외부 백업을 뜻하지 않는다.

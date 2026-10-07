# SJY 작업의 main 통합 — 2026-10-08

## 기준과 범위

- 병합 전 main: `1eaf2319c5db386fd837d0b3e4745aca87e80be9`.
- 원격 SJY: `40a3302644bd4a7d7bd1e8a2af7d9a6dc233f68a`. fetch 후에도 이전 확인과 같았으며 추가 커밋은 없었다.
- `main...SJY`는 4/10, 공통 조상은 `869708e`. 깨끗한 작업 폴더에서 로컬 `SJY`로 이동해 최신 main을 병합했다.
- 준영의 작업을 main에 올리는 범위다. 기존 조정기 구현·계약·모델 어댑터는 그대로 유지하고 후속 연결은 별도로 진행한다.

## 충돌과 처리 근거

Git 충돌은 **98개: 에셋 95개, C++/빌드 파일 3개**였다.

| 항목 | 확인과 처리 |
|---|---|
| 공통 에셋 93개 | SJY 파일이 과거 경민 커밋 `aaa5fef`와 동일했다. 최신 main의 메시·애니메이션·발판·문·입력 에셋을 유지했다. |
| `BP_AICharacter`, `LV_Kyungmin` | SJY `4912b2c`에서 LFS 포인터 충돌 표시가 에셋 내용으로 커밋돼 있었다. 실제 크기는 각각 251/253바이트로 Unreal 패키지가 아니었다. 이전 정상 `9c3ace5`의 연결 의도와 소스를 확인하고, 최신 main 패키지 위에 자연어 연결만 다시 설치했다. |
| 초기 JSON exporter .h/.cpp | main의 읽기 전용 초기 JSON 캐시 접근을 유지했다. SJY의 원래 수집·직렬화 코드는 동일했다. |
| `CapstoneDesign.Build.cs` | 쉼표 없는 중복 의존성 줄을 제거했다. HTTP·JsonUtilities·NavigationSystem·UMG·Slate/SlateCore와 main의 GPTLiveBridge·AIModule 의존성을 함께 보존했다. |
| `.uproject` | SJY의 Editor 도구 모듈·AdditionalDependencies를 보존하고 GPTLiveBridge 활성화를 명시했다. |
| `L_Main.umap` | Git 충돌은 없었지만 SJY가 준영 수정 없는 구형 경민 파일로 되돌릴 수 있어 기존 main 버전을 유지했다. 교체 전 사본과 SHA-256도 보관했다. |

준영의 `BasicLLMNPC`, `LLMActionComponent`, 입력 위젯, `TestLevel` 및 새 에셋은 가져왔다. LFS 내용의 패키지 헤더를 검사한 결과 병합 작업 폴더의 **1,009개 에셋 모두 정상 헤더**였다. 이는 에셋 전체 기능 시험을 뜻하지 않는다.

## 추가로 수정한 연결부

| 파일 | 변경 내용 |
|---|---|
| `Source/CapstoneDesign/CapstoneActorAuditCommandlet.cpp` | `GetActorLabel()`을 `GetActorNameOrLabel()`로 교체. Editor에서만 존재하는 함수 때문에 실패하던 Game 빌드를 수정했다. |
| `Source/CapstoneDesign/NPCCommandComponent.h/.cpp` | `ObserveCooperativePassage`를 추가. 플레이어의 출구 진입 + 실제 문 열림 + NPC의 AI 발판 접촉을 확인한 경우 기존 완료 함수를 호출한다. 모델 호출·응답 형식·이동 코드는 유지했다. |
| `Source/CapstoneDesignTools/NaturalLanguageSetupCommandlet.cpp` | `-Configure -CurrentPuzzle` 경로 추가. 현재 노드·엔티티·enum을 확인하고 캐릭터 컴포넌트, 발판 3개, 숫자 1 이동, 출구 이벤트를 연결한다. 기존 구형 맵 설정 경로는 보존한다. |
| `Source/CapstoneDesignTools/NaturalLanguageTests.cpp` | 오래된 레벨 변수 대신 실제 문 BP·출구 겹침을 검사한다. 닫힌 문과 NPC 출구 진입이 잘못 완료되지 않는지도 검사한다. |
| `Content/Kyungmin/BP_AICharacter.uasset` | 기존 부모·메시·AnimBP·AIController·PuzzleContext를 유지하고 `LocalActionModel`, `NaturalLanguageCommands` 추가. |
| `Content/Maps/LV_Kyungmin.umap` | 기존 퍼즐 액터·문 규칙 유지. `BP_AIPlate`, `BP_PlayerPlate`, `Trigger_PlayerPlate2`에 명령 대상 추가. 숫자 1을 기존 준영 실행기로 연결하고 `Trigger_DoorExit`에 완료 검사 연결. |

이전 SJY 문서의 구형 트리거 기반 퍼즐과 최신 경민 BP 퍼즐은 구조가 다르다. 구형 `PuzzleActivated`·자동 귀환·통과 뒤 지연 닫기 그래프를 덮어쓰지 않았다. 현재 문 규칙은 경민의 최신 BP가 결정한다.

## 검증

환경: UE **5.8.3 / CL 58210709**, Win64 Development, MSVC 14.44.35225, Windows SDK 10.0.22621.0.

| 검사 | 결과·범위 |
|---|---|
| Editor / Game 빌드 | 둘 다 성공. 초기 Game 빌드 오류를 수정한 뒤 다시 성공. Shipping 패키징은 미실행. |
| 맵 연결 저장 | 컴파일/저장 성공, commandlet 요약 오류 0·경고 0. 종료 때 별도 CrowdManager NavMesh 경고 발생. |
| 자연어 자동화 2개 | Validation + CooperativePIE 성공, 오류 0. PIE의 NavMesh build lock/종료 경고 2개 보존. |
| 실제 PIE 동작 | 3개 목표의 고유 ID, 이동, wait/stop, 점유 유지, 두 발판으로 문 열림, 플레이어 통과 완료, 다른 발판으로 재이동, 모델 요청 취소 확인. 플레이어 위치는 자동화가 이동시켰다. |
| 기존 조정기 | Node 70개 / 실제 엔진 시나리오 12개 통과. 기존 소스 변경 없음. |
| 준영 `TestLevel` | 실제 에디터 맵 로더로 액터 10개·BP_LLMNPC 1개 로딩 확인. |
| 에셋 헤더 | 1,009개 중 비정상 0개. |

실제 행동 모델의 추론·한국어 정확도·응답 지연, 사람의 UI/마이크 조작, 조정기→준영 모델/실행기 전체 왕복은 이번 검증에 포함하지 않는다. 자연어 시험의 요청 취소 검사는 응답 서버가 없는 loopback 포트 1을 사용했다. 두 실행 경로가 동시에 같은 NPC를 지휘하는 상황의 정책은 후속 조정기 통합에서 다룬다.

## 재현과 근거

일반 사용은 [자연어 명령 안내](NaturalLanguageCommands.md)를 따른다. 복구된 에셋은 저장소에 포함되므로 사용자가 설정 도구를 다시 실행할 필요는 없다.

```powershell
# 읽기 전용 그래프 조사
UnrealEditor-Cmd.exe CapstoneDesign.uproject -run=NaturalLanguageSetup -nullrhi -unattended

# 확인된 현재 맵의 연결을 다시 설치할 때만 사용: 두 에셋을 저장함
UnrealEditor-Cmd.exe CapstoneDesign.uproject -run=NaturalLanguageSetup -Configure -CurrentPuzzle -nullrhi -unattended

# 엔진 자동화
UnrealEditor-Cmd.exe CapstoneDesign.uproject -nullrhi -unattended -ExecCmds="Automation RunTests Capstone.NaturalLanguage" -TestExit="Automation Test Queue Empty"

# LiveDemo 폴더에서 조정기 회귀
node --test test/*.test.mjs
node scripts/test-coordinator-unreal.mjs --with-player-fixture
```

임시 원본은 `Saved/SJYMerge20261008/`, 선별한 로그·보고서·수정 diff·환경·해시는 학기 문서의 `진행기록/20261008_SJY병합/근거/`에 보존한다. 학기 기록은 로컬 문서이며 GitHub에 함께 업로드한 것으로 해석하지 않는다. GitHub main 게시 커밋과 최종 원격 검증은 해당 날짜별 기록에 남긴다.

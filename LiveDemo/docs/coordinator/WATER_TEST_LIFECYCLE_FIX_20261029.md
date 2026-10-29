# Water 충돌 원인과 네이티브·PIE 혼합 시험 수정

2026-10-29 KST. 기준 `f0b7be8ad508759193b7cf4770354756743d1b9c`, UE **5.8.3 / CL 58210709**, Win64 Development Editor. [PR #1 검토](https://github.com/205sla/CapstoneDesign/blob/f0b7be8ad508759193b7cf4770354756743d1b9c/LiveDemo/docs/coordinator/PR1_REVIEW_20261029.md)에 남았던 혼합 실행 충돌을 재현하고 수정했다. Water를 활성화한 동일 프로세스에서 전체 **21/21**, 두 번째 회차도 **21/21** 통과했고 두 프로세스 모두 종료 코드 0이었다.

## 원인

프로젝트의 `VolumeOnly`, `ObservationContract`, `TemporalDevices` 시험은 격리 월드를 만든 뒤 액터 초기화 없이 `NotifyBeginPlay()`를 직접 호출했다. 이때 Water가 자동 생성한 부력 관리자도 시작되지만 `bActorInitialized`는 설정되지 않는다. 종료 시 `AActor::RouteEndPlay()`가 이 액터의 `EndPlay()`를 건너뛰면서 물리 콜백의 출력 핸들이 정리되지 않았다. 물리 월드가 먼저 해제되고 다음 PIE 맵 로딩의 GC에서 관리자를 삭제할 때 이미 해제된 콜백을 참조해 접근 위반이 발생했다.

다음 근거를 함께 대조했다.

- 수정 전 최소 조합 `VolumeOnly + PanelShortcutPIE`에서도 재현했다. 첫 시험은 성공하고 `LV_Kyungmin` 로딩 직후 충돌했다.
- 설치 엔진 `World.cpp`의 `InitializeActorsForPlay` → `Actor.cpp`의 `PostInitializeComponents`가 액터 초기화 상태를 설정한다. `WorldSettings.cpp`의 `NotifyBeginPlay`는 이를 대신하지 않는다. `RouteEndPlay`는 초기화된 액터에만 `EndPlay`를 전달한다.
- Water `BuoyancyManager.cpp`의 `BeginPlay`는 Chaos 콜백을 등록하며, `EndPlay`가 `PendingOutputs`·`LatestOutput`을 비운 뒤 콜백을 해제한다. `Chaos/SimCallbackObject.h`의 출력 핸들 소멸은 해당 콜백을 호출한다.
- 설치 Water DLL의 export/disassembly에서 충돌 오프셋 `0x38f20`을 `ABuoyancyManager` 소멸자의 간접 호출 복귀 지점과 연결했다. 소스의 종료 경로 누락과 일치한다. 설치 DLL SHA-256은 `C615D00A88A30B801EC7A14EAEF454BB60B77C6DAE68270ADBA2B017E5BDF411`이다.

## 수정

위 세 시험에서 `NotifyBeginPlay()` 전에 `World->InitializeActorsForPlay(FURL())`를 호출한다. `VolumeOnly`에는 시작한 액터가 초기화됐는지, 월드 종료를 전달했는지, 물리 월드 해제 전에 모든 유효 액터의 BeginPlay 상태가 해제됐는지 검사도 추가했다. 게임의 GameMode/초기 장면 exporter를 실행하지 않는 기존 시험 조건은 유지한다.

엔진·Water 플러그인·게임 런타임·맵·v1/v2 계약은 변경하지 않았다. 플러그인 비활성화나 GC 억제로 우회하지 않는다.

## 직접 실행 결과

| 회차 | 결과 | 범위 |
|---|---|---|
| 수정 전 최소 재현 | Water 접근 위반 | VolumeOnly 성공 후 PIE 맵 로딩 중 충돌 |
| Editor 재빌드 | 성공 | 수정한 C++ 3개 컴파일·링크 |
| 수정 후 최소 재현 | 2/2, 종료 0 | 동일 조합·동일 실행 옵션, Water 로드 확인 |
| 전체 혼합 1회 | 21/21, 종료 0 | 성공 16·경고 포함 성공 5, 실패/미실행/진행 중 0, 시험 시간 17.770초 |
| 전체 혼합 2회 | 21/21, 종료 0 | 성공 16·경고 포함 성공 5, 실패/미실행/진행 중 0, 시험 시간 17.680초 |

두 전체 회차는 각각 하나의 Editor 프로세스에서 네이티브 시험 → 패널 PIE → 협력 행동 PIE → 나머지 네이티브 시험을 연속 실행했다. **실제 PIE 시험은 2개이고, 나머지 19개는 PIE를 시작하지 않는 시험**이다. 앞선 보고서의 “별도 PIE 3개”는 PIE 두 개와 순수 파서 검사 `NaturalLanguage.Validation` 한 개를 묶은 실행 그룹을 가리켰다. 총 21개 통과 수는 같고 이번에 분류를 명확히 했다.

경고 14건/회는 의도적으로 잘못된 관측 입력을 넣은 검사, 시험 맵의 기대 액터 목록 미설정, NavMesh/탐색 빌드 잠금에서 나왔다. 자동화 결과의 오류는 0이다. 엔진 시작 전반의 기존 `LogAutomationTest: Error: Condition failed` 출력은 별도로 남아 있어 전체 로그의 모든 Error 문자열이 없다는 뜻은 아니다. 시작 이후 해당 프로젝트 시험의 결과와 정상 종료로 판정했다.

최초 수정 중 잘못된 `Engine/URL.h` include로 빌드가 한 번 실패했다. 그 직후 잘못 시작한 `minimal-after`는 이전 DLL을 사용했으므로 수정 후 증거에서 제외했다. 올바른 `Engine/EngineBaseTypes.h`로 빌드 성공을 확인한 뒤의 `minimal-fixed`, `mixed-fixed-01`, `mixed-fixed-02`만 최종 결과로 사용한다.

## 재실행

수정한 Editor 타깃을 빌드한 뒤 PowerShell에서 실행한다. `$Project`는 이 소스가 있는 `.uproject`의 절대 경로다. 포트는 시험 전용으로 비어 있어야 한다.

```powershell
$Project = Join-Path (Get-Location) 'CapstoneDesign.uproject'
$Evidence = Join-Path (Get-Location) 'Saved\WaterMixedRetest'
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
& 'C:\Program Files\Epic Games\UE_5.8\Engine\Binaries\Win64\UnrealEditor-Cmd.exe' $Project /Engine/Maps/Entry `
  -unattended -nop4 -nullrhi -nosound -nosplash -GPTLivePort=31279 `
  '-ExecCmds=Automation RunTests Capstone.+GPTLive.Native' `
  '-TestExit=Automation Test Queue Empty' `
  "-ReportExportPath=$Evidence\report" "-abslog=$Evidence\mixed.log"
```

종료 코드와 `report/index.json`의 전체 21개 Success·실패/미실행 0을 함께 확인한다. Water DLL 로드와 두 PIE의 실행도 로그에서 확인한다.

원본은 `Saved/WaterCrashReview20261029/`에 있으며, 선택한 로그·보고서·충돌 스택·바이너리 분석·소스/환경 해시는 학기 기록 `진행기록/20261029_Water혼합시험충돌수정/근거/`에 보존한다. NullRHI 자동화로 월드/PIE 수명을 검증했으며 렌더링·물 표면 품질·사람 장치는 시험하지 않았다. 이번 변경에는 새 Live/Gemma 호출이 필요하지 않아 이전 음성 통합을 재실행하지 않았다.

# 음성 연결 전 시작 스테이지 지정 — 2026-11-24

경민 버전은 [PR #9](https://github.com/205sla/CapstoneDesign/pull/9)로 원격 main에 병합했다. main 기준은 `a60a2690fcc99e908635750a9600b37d1d84b73c`이며 파일 트리는 경민 `33b9489`와 같다. 이 문서의 새 기능은 그 main에서 만든 **로컬 브랜치 `codex/debug-start-stage-20261124`**의 변경이다. 새 기능은 main에 추가 병합하거나 원격 푸시하지 않았다.

## 사용 방법

1. 이 브랜치 작업 폴더의 `Start-Test1016.cmd`로 에디터를 열고 Play한다.
2. 필요하면 Shift+F1로 마우스를 풀고, 오른쪽 음성 패널의 **디버그 시작 스테이지**에서 1~7 중 하나를 선택한다.
3. **적용**을 누르면 플레이어와 동료가 해당 스테이지의 기존 시작점으로 이동한다. 적용 완료 문구를 확인한 다음 **음성 연결**을 누른다.

선택·적용하지 않으면 기존 시작 위치를 유지한다. 음성 연결을 시작하기 전에는 다시 선택할 수 있다. 음성 연결을 한 번 시작하면 종료·연결 오류 후에도 같은 Play에서는 잠긴다. 다시 바꾸려면 Stop → Play한다. 연결 전 키/마이크 검증 자체에서 시작이 거절되면 잠기지 않는다.

## 구현 경계

- `PuzzleContextVolume.PuzzleId`와 각각 연결된 `PlayerRespawnPoint`, `AIRespawnPoint`를 사용한다. 특정 맵 좌표를 코드에 넣거나 맵 자산을 수정하지 않는다. ID가 중복되거나 시작점 두 개가 없거나 같은 점이면 목록에서 제외하고 직접 호출도 거절한다.
- 기존 리스폰 경로를 공유해 이동 명령·속도·이동 기반을 정리하고 캡슐 높이를 반영한다. 마커의 방향으로 회전하고 `CurrentStage`와 리스폰 epoch도 갱신한다.
- 레버·문·기억을 초기화하거나 앞 스테이지를 해결한 것으로 만들지 않는다. 이전 시도를 완전히 초기화하려면 새 Play를 사용한다. 다른 스테이지로 이동한 뒤 기억에 남은 관측과 현재 관측은 기존 정책으로 구분된다.
- 음성 플러그인은 일반적인 사전 설정 위젯 슬롯만 제공한다. 맵·스테이지 의존성은 게임 모듈의 `PuzzleDebugStage.cpp`에 있다. UI와 실제 이동 API 양쪽에서 연결 상태를 검사한다.
- Shipping에서는 목록·이동을 비활성화한다. 밝은 맵 위에서도 선택·연결 항목을 읽도록 음성 패널의 배경 브러시를 명시했다.
- 로그에는 `PuzzleDebugStart: stage=... voice_started=0 puzzle_state=unchanged`가 남는다. 해당 로그는 위치 적용 결과이며 음성/행동 AI 성공을 뜻하지 않는다.

## 직접 검증

UE 5.8.3, Win64 Development Editor 빌드 성공. 인터페이스 31/31, 네이티브 4/4:
`Capstone.Puzzle.DebugStartStage`, `GPTLive.Native.VoiceStatus`, `Capstone.Coordinator.InputLifecycle`, `Capstone.CausalDiscovery.PuzzleLabAIContract`.

새 네이티브 검사는 기본 위치 보존, 잘못된 ID·중복·누락 마커 거절, 두 캐릭터 배치/속도/방향, 장치 상태 보존, epoch, 낙하 복귀, 역순 변경을 확인한다. VoiceStatus 검사는 연결 중 잠금, 연결 종료/오류 후 잠금 유지, 새 Play에서 해제를 확인한다. 실제 마이크나 API는 사용하지 않았다.

실제 Test1016을 별도 게임 프로세스로 실행해 **3→7→2→6→1→5→4** 순서로 검사했다. 이동·착지 7/7, 잘못된 ID 무변경, 4구역 낙하 후 두 캐릭터 복귀를 확인했다. 전체 61개 판정 중 **56 통과·5 불일치**이며, 불일치 다섯 개는 아래의 “선택 구역만 관측” 기대다. 전체 통합 검사를 통과로 표기하지 않는다.

| 선택 | 시작점에서 실제 관측 구역 |
|---|---|
| 1 | 1 |
| 2 | 1, 2 |
| 3 | 2, 3 |
| 4 | 4 |
| 5 | 4, 5 |
| 6 | 5, 6 |
| 7 | 6, 7 |

이는 main과 동일한 맵의 시작점·관측 박스가 겹친 결과다. 예를 들어 3구역 시작점 Y=38090은 2구역 박스 Y=36496.02~46163.98와 3구역 박스 Y=30937.83~38382.17에 모두 포함된다. 선택 기능에서 관측 결과를 덮어쓰거나 숨기지 않았다. 스테이지를 완전히 분리한 행동 시험에는 맵 경계 검토가 필요하다.

검사 개발 중 실패도 보존했다. 첫 빌드는 테스트 private 접근·FName 초기화 오류, 첫 네이티브 검사는 격리 월드의 플레이어 컨트롤러 미등록으로 실패했다. Python 검사는 bool/out 반환 형식, 비공개 Blueprint 마커 속성명, 벡터 비교 API를 보완했다. 마커 Z=170은 실제 바닥 높이가 아니므로 “착지 후 마커 Z와 일치” 기대를 “이동 직후 마커+캡슐 높이 일치, 이후 실제 바닥에 착지”로 바로잡았다. 이 과정에서 사용한 사례는 미사용 검증 사례로 세지 않는다. 단일 구역 기대는 낮추지 않고 다섯 불일치를 그대로 남겼다.

## 재실행·근거

- 네이티브: `UnrealEditor-Cmd.exe <uproject> -unattended -nullrhi -nosound -ExecCmds="Automation RunTests Capstone.Puzzle.DebugStartStage+GPTLive.Native.VoiceStatus+Capstone.Coordinator.InputLifecycle+Capstone.CausalDiscovery.PuzzleLabAIContract" -TestExit="Automation Test Queue Empty" -ReportExportPath=<고유 결과 폴더>`
- 실제 맵: `CAPSTONE_DEBUG_STAGE_TEST_DIR`를 고유 결과 폴더로 지정하고 `UnrealEditor-Cmd.exe <uproject> /Game/Maps/LV_Test1016 -game -nullrhi -unattended -nosound -NoSaveConfig -GPTLiveNoVoice -GPTLivePort=18197 -EnablePlugins=PythonScriptPlugin -ExecCmds="py '<프로젝트>/LiveDemo/scripts/test-debug-start-stage.py'"`로 실행한다. 해당 포트에는 서버가 없어야 한다. 최종 판정은 종료 코드 대신 `engine.json`의 `passed` 및 개별 `checks`를 확인한다.
- 이번 원본: `Saved/DebugStartStage20261124/`의 빌드 로그, `native-final/index.json`, `engine-run6/engine.json`, 실행 로그 및 앞선 실패 회차.
- 지속 보관: 학기 문서 `진행기록/20261124_경민원격변경확인/06_main반영과시작스테이지디버그.md`와 `근거/시작스테이지디버그/`의 선택 근거·해시 목록.

기존 사람 시험의 **옛 확인 질문 + 새 제안의 정상 수락 보류** 문제는 이번 작업에서 수정하지 않았다. main 병합과 시작점 지정 구현을 해당 문제의 해결로 해석하지 않는다. 실제 음성을 연결한 사람 시험은 후속이다.

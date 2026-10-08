# I 키 조정기 패널과 20:58 사용자 로그 확인

2026-10-08. 검증 당시 기준 HEAD `bd92d2f65d5801d51dda78a4924bf1a4f5ebc615`, 브랜치 `codex/kyungmin-coordinator-connection`. 아래 시험은 앞선 진단/전사 보관 수정과 함께 로컬 미커밋 상태에서 실행한 기록이다. 이후 사용자 요청으로 main 반영 대상으로 묶었으며 [팀원 PC 설정과 실행 방법](../../NATIVE.md)을 함께 제공한다.

## 사용 방법

1. 갱신된 C++을 빌드하고 `CapstoneDesign.uproject`에서 `LV_Kyungmin`을 연다.
2. Play 후 게임 화면을 클릭하고 **I**를 누른다. 조정기·음성 패널이 켜지고 로컬 서버가 연결된다. 마이크는 음성 연결을 누를 때만 시작한다.
3. 다시 I 또는 **숨기기**를 누르면 패널만 숨긴다. 음성/마이크/작업은 계속된다. I를 누르면 같은 패널과 자막이 복원된다.
4. 입력칸에서는 I를 문자로 취급한다. 게임 화면으로 포커스를 옮긴 뒤 단축키를 사용한다. 준영 Tab 명령창이 열려 있으면 Tab/Esc로 먼저 닫는다.

레벨 편집 화면이나 Simulate의 단축키가 아니다. `Start-CoordinatorEditor.cmd` 또는 `-GPTLiveCoordinator` 실행은 Play 시작 시 바로 패널을 표시하며 계속 지원한다. `-GPTLiveNoVoice`에서는 음성 패널과 I 단축키를 등록하지 않는다.

## 원인과 변경 범위

기존 `ShouldCreateSubsystem()`이 `-GPTLiveCoordinator`를 요구했기 때문에 일반 `.uproject` 실행에는 패널을 만들 Actor 자체가 없었다.

- 우리 `CoordinatorPuzzleBridge`의 World Subsystem을 tick 가능하게 바꿔 로컬 PlayerController가 준비되면 I 입력을 등록한다. 첫 I에서 브리지를 생성하고, 이미 있다면 재사용한다. 기존 옵션은 즉시 생성한다. 월드 종료/컨트롤러 교체 시 입력을 해제한다.
- 첫 I 전에는 준영 원래 NPC 입력 경로를 유지한다. 활성화 후에는 기존 `BindCommands()`가 모델 직접 호출을 중단하고 Tab/숫자 1을 조정기 경로로 연결한다.
- 우리 `GPTLiveVoiceComponent`에 패널 표시/숨김을 추가했다. 위젯을 파괴하거나 음성/작업을 종료하지 않는다. 커서와 게임 입력을 복원하고 입력칸의 I는 가로채지 않는다. 재열기 키가 없는 기존 문자 출력 데모에는 숨기기 버튼을 노출하지 않는다.
- 게임 어댑터가 자동 시작하는 Node에는 `--coordinator-unreal`을 전달한다. 부모 환경이나 `.env`가 off여도 이 프로세스만 unreal로 실행한다. 이미 수동 실행된 off 서버는 임의 변경/종료하지 않고 패널에 안내한다.
- 우리 Editor 시험 모듈에 실제 PIE 입력 시험을 추가했다. 경민/준영의 원본 C++·Blueprint·맵·모델 코드는 수정하지 않았다.

## 이번 검증

| 검증 | 결과와 한계 |
|---|---|
| Editor/Game Win64 Development | UE 5.8.3, 두 대상 빌드 성공 |
| `Capstone.Coordinator.PanelShortcutPIE` | 실제 경민 맵, 일반 실행에서 키 입력 주입. 초기 브리지 없음→I로 1개 생성→숨김→복원, 커서/자막/연결 유지, 입력칸 보호 통과 |
| 기존 `GPTLive.Native` | RuntimeKey/StreamingPCM/VoiceStatus 3개 통과 |
| 자동 서버 | 부모 `COORDINATOR_MODE=off`, 자동 Node의 `server.listening.coordinator_mode=unreal`, 실제 `game.started` 확인 |
| Node 회귀 | 117개 통과 |
| 기존 옵션 경로 | `test-coordinator-unreal.mjs --run=panel-shortcut` 10개 통과. 실제 엔진·준영 실행기, 결정은 테스트 selector, 모델/음성 API 없음 |

PIE 시험은 NullRHI이며 픽셀 모양이나 물리 키보드/마이크 시험은 아니다. 패널 시험에 RecastNavMesh 탐색 경고 1개가 있었다. 이 시험은 NPC 이동을 하지 않으며 별도 기존 옵션 회귀에서 실제 이동/발판 접촉을 확인했다. 보고서 기준 실패 0개, 성공 4개(경고 포함 성공 1개)다. 엔진 초기화 전의 `Condition failed` 로그는 이번 4개 시험 시작 전에 발생했고, 시험별 보고서의 errors는 모두 0이다.

근거: `Saved/CoordinatorPanel20261008/{build-editor.txt,build-game.txt,node-tests.txt,unreal.log,automation/index.json,auto-relay-status.json,eager-bridge-regression.txt}`. 자동 서버 진단은 `Saved/GameplayDiagnostics/2026-10-08T12-11-32-388Z-12228-2b9b6f4a`, 기존 옵션 회귀는 `Saved/CoordinatorConnection20261008/bridge-panel-shortcut/unreal-report.json`. `/api/status` 별도 스냅샷은 PIE 종료 직후라 disconnected이며, 실제 연결은 PIE 시험과 자동 서버의 `game.started` 이벤트로 확인한다.

## 20:58 사람 플레이 로그에서 확인한 사실

원본: `Saved/GameplayDiagnostics/2026-10-08T11-58-03-671Z-14616-ebbbec05/events-001.jsonl` (349개 레코드, Live 이벤트 224개). 사용자 플레이의 기존 로그를 분석했으며 이번에 새 음성 호출을 하지는 않았다.

- **20:58:48.292** 첫 요청 수동 확정. 20:58:49.559 Qwen이 `hold_plate(ai_plate)`를 선택했고 엔진이 발판 점유/플레이어 대기를 보고했다. 앞선 전사 용량 거절은 재발하지 않았다.
- **20:59:06.766** “그러면 발판 밟는 거 말고 네가 또 할 수 있는 행동이 있어”라는 질문도 확정됐다. 새 요청이 기존 작업을 취소했고 Qwen은 다시 `hold_plate`를 선택했다. 실행 능력을 묻는 질문이 실제 행동으로 분류되는 문제가 남아 있다. 이번 패널 수정은 의미 분류를 변경하지 않는다.
- **20:59:17.433** 엔진이 문 열림 이후 AI의 연속 발판 점유와 플레이어 출구 통과를 확인해 `completed`를 보고했다.
- **20:59:25.380** PIE 종료/브리지 연결 해제 시 완료된 작업 상태가 `observation_disconnected`의 `failed`로 덮였다. 종료 전 성공을 뒤집을 게임 실행 근거는 없으며 조정기의 종료 상태 표기 문제로 기록한다. 이번 변경에서는 수정하지 않았다.

질문/명령 구분, 종료 후 상태 보존, 엄격한 늦은 전사 후보 폐기 UX는 후속 T-006에서 추적한다. 이 한 차례의 사람 로그를 전체 음성 UX 검증 완료로 확대하지 않는다.

학기 기록과 선별 근거는 [04_I키패널연결](../../../../게임캡스톤디자인/진행기록/20261008_음성확정버튼진단/04_I키패널연결.md)에 보존한다. 로컬 사본이며 외부 백업/원격 공유가 아니다.

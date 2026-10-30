# 2026-10-30 팀원 변경 통합

## 기준과 범위

- GitHub `origin/main` 기준: `35850cb1827a7051717edbfce38fe1cea7d22b62`.
- GitHub 경민 `90a2e0e`, 정영 `0b0746d` 및 탐색·학습 준비 `8cce30a`는 이미 이 기준에 포함되어 있다. 최신 플레이어 위치 관측과 탐색 모듈을 유지했다.
- Azure 경민 `8c3f5b0778c976f602d1ac73a344211e39d5d4b0`의 버튼·회전 플랫폼·상태 기록 프레임워크는 별도로 남아 있어 병합했다. Azure에는 쓰지 않는다.
- 두 기존 작업 트리의 미커밋 변경은 파일 사본, 바이너리 diff, 전체 추적 파일 해시와 Git bundle로 먼저 보존했다. 이 단계는 팀원 변경만 통합하며 개인 작업 통합·음성 경로 교체 결과는 후속 기록에서 구분한다.

## 바이너리 충돌 해결

세 버전의 Blueprint 그래프·핀·기본값·컴포넌트와 맵 액터를 Unreal에서 읽고 비교했다. 파일 전체를 한쪽으로 선택하지 않고 아래 내용으로 저장·컴파일했다.

- `BP_FirstPersonCharacter`: 최신 레버 E 입력을 유지하고 Azure의 `IA_Interact` 버튼 누름·해제 노드 19개, `ActiveButton`, 거리 기본값 300을 추가했다. `IA_Interact`의 입력 소비를 꺼 기존 E 처리와 공존시켰다.
- `IMC_Default`: 기존 매핑에 `IA_Interact → E`를 추가한 Azure 버전이다.
- `BP_PuzzlePressurePlate`: 최신 개입 관측 노드를 유지하고 실제 `bIsPressed` 변경을 AdvancedPuzzleContext에 기록한다. 하드코딩된 `plate_player` 식별자를 공용 클래스에 넣지 않아 두 발판의 식별자가 구분된다.
- `LV_Kyungmin`: Azure의 확장 방 배치와 버튼을 유지하고 최신 협동 이동·출구 완료 그래프, 발판 태그, 대상 컴포넌트 연결을 복구했다. 저장 후 기존 `NaturalLanguageSetup -Configure -CurrentPuzzle`로 현재 대상 어댑터를 재설정했다.
- AdvancedPuzzle의 authored 조건/효과는 별도 기능이다. 행동 AI에 숨은 정답 배선을 관측값으로 제공하지 않으며 기존 v1 실행 계약을 바꾸지 않았다.

## 직접 검증

- Node 기준 검사: 최신 main 336/336, 이전 개인 작업 트리 354/354. 이것은 각 기준의 검사이며 최종 통합 전체 수치가 아니다.
- Editor Development 빌드 성공.
- `Capstone.+GPTLive.Native`: **23 성공, 0 실패** (이 중 경고가 있는 성공 6). 기존 협동 PIE 및 신규 `Capstone.Integration.LegacyButtonPIE` 포함. 신규 검사는 실제 Blueprint의 누름·해제 상태 변화, 두 발판의 게시 상태와 서로 다른 식별자를 확인한다. 물리 키보드 E 입력 검사는 아니다.
- 플레이어 위치 단위 검사에는 초기화되지 않은 격리 World의 테스트 컨트롤러 등록을 추가했다. 실제 게임의 관측 구현을 완화하지 않았다.
- 첫 혼합 검사 22개 중 3개 실패도 보존했다. 원인은 격리 테스트 컨트롤러 미등록, 음성 패널을 끄는 잘못된 실행 플래그, 맵의 최신 대상 컴포넌트 연결 누락이었다. 수정 후 23개 검사로 재실행했다.
- 경고는 의도된 관측 거부/중복·모호성 시나리오, 테스트 맵 체크리스트 공백, PIE 시작 시 NavMesh 생성 순서에 관한 것이다. 실패 판정은 프로세스 exit code 대신 Automation JSON의 `failed`/`notRun`을 확인했다.

근거 원본: 원래 구현 작업 폴더의 `Saved/MainIntegration20261030/`에 `baseline-main-node.log`, `baseline-prior-node.log`, `asset-audit/`, `asset-merge2.log`, `asset-current-adapters.log`, `team-native/`, `team-native2/`, `team-editor-build2.log`를 보존했다. 최종 보고용 선별 사본은 학기 문서의 날짜별 진행기록으로 옮겨 보존하며 원본은 삭제하지 않는다. 임시 자산 병합 commandlet은 제품 소스에서 제거하고 근거 폴더에만 남긴다.

Game Development 타깃도 빌드 성공했다. 근거: team-game-build.log.
